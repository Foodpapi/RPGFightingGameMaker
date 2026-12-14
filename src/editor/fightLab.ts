/* =========================================================================
   Fight Lab: fighter and stage galleries, fighter workshop, stage builder,
   versus testing and MUGEN imports.
   ========================================================================= */

import { Fighter, FightStage, StageLayer, StageLayerScaleMode } from '../data/types';
import {
  DEFAULT_FLOOR_LINE, DEFAULT_STAGE_ZOOM, getBuiltinStage, getFloorPresets,
  FloorPresetId, StageTheme,
} from '../data/art';
import { MAX_FLOOR_LINE, MIN_FLOOR_LINE, VIEW_HEIGHT, VIEW_TOP } from '../fight/framing';
import {
  ANIMAL_SPECIES, createNativeFighter, FIGHTER_PALETTES, FIGHTER_STYLES,
} from '../fight/nativeArt';
import { filesFromBrowser, importMugenFighter, importMugenStage, MugenFile } from '../fight/mugen/import';
import { bundledSamples, loadBundledSample } from '../fight/mugen/samples';
import { nextStringId, uid } from '../util';
import { classMovelist } from '../data/classMoves';
import {
  button, checkbox, confirmDialog, field, h, icon, iconButton, numberInput, openModal,
  selectInput, slider, textArea, textInput, toast,
} from '../ui';
import { EditorContext } from './context';
import { paintStageThumbnail, pickImageFile, preloadStageImages } from './stageThumb';

type LabTab = 'fighters' | 'stages';

/**
 * Keep only the override values that actually do something.
 *
 * A fighter with no tweaks must not carry `{ scale: 1, scaleX: undefined,
 * mirror: false }` in every save: an absent override means "as imported", and
 * writing the defaults out would make a re-import compare unequal.
 */
function cleanOverrides(raw: Fighter['overrides']): Fighter['overrides'] {
  if (!raw) return undefined;
  const clean: NonNullable<Fighter['overrides']> = {};
  if (raw.scale !== undefined && Math.abs(raw.scale - 1) > 1e-6) clean.scale = raw.scale;
  if (raw.scaleX !== undefined) clean.scaleX = raw.scaleX;
  if (raw.scaleY !== undefined) clean.scaleY = raw.scaleY;
  if (raw.offsetX) clean.offsetX = raw.offsetX;
  if (raw.offsetY) clean.offsetY = raw.offsetY;
  if (raw.mirror) clean.mirror = true;
  return Object.keys(clean).length > 0 ? clean : undefined;
}

/** Clamp a number a maker typed into the form. */
function clampNum(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

const LAYER_SCALE_MODES: { value: StageLayerScaleMode; label: string; hint: string }[] = [
  { value: 'native', label: 'Natural Size', hint: 'Keep the artwork at its authored pixel size, anchored on the floor line.' },
  { value: 'stretch', label: 'Stretch to Fit', hint: 'Fill the whole view, even if that changes the aspect ratio.' },
  { value: 'fill', label: 'Stretch to Fill (crop)', hint: 'Fill the view uniformly, cropping whatever overflows the edges.' },
  { value: 'fit', label: 'Fit Inside (letterbox)', hint: 'Show the whole image, centred, keeping its proportions.' },
];

const STAGE_THEMES: { id: StageTheme; name: string }[] = [
  { id: 'verdant', name: 'Verdant Cliffs' },
  { id: 'ruins', name: 'Moonlit Ruins' },
  { id: 'dojo', name: 'Temple Courtyard' },
  { id: 'snow', name: 'Frostreach Pass' },
];

export class FightLabView {
  private root: HTMLElement;
  private ctx: EditorContext;
  private tab: LabTab = 'fighters';
  private p1: string;
  private p2: string;
  private stageId: string;
  private galleryHost: HTMLElement | null = null;
  private sideHost: HTMLElement | null = null;

  constructor(root: HTMLElement, ctx: EditorContext) {
    this.root = root;
    this.ctx = ctx;
    this.p1 = ctx.project.fighters[0]?.id ?? '';
    this.p2 = ctx.project.fighters.find((f) => f.id !== this.p1)?.id ?? this.p1;
    this.stageId = ctx.project.stages[0]?.id ?? '';
    this.mount();
  }

  mount(): void {
    this.root.replaceChildren();
    const project = this.ctx.project;
    if (project.fighters.length === 0 || project.stages.length === 0) {
      this.root.append(h('div', { class: 'page-head' },
        h('div', null, h('h1', { class: 'page-title', text: 'Fight Lab' }), h('p', { class: 'page-sub', text: 'Design fighters and stages, then put them through their paces.' })),
      ));
      this.root.append(this.importPanel());
      return;
    }
    this.root.append(
      h('div', { class: 'page-head' },
        h('div', null,
          h('h1', { class: 'page-title', text: 'Fight Lab' }),
          h('p', { class: 'page-sub', text: 'Build native fighters, import MUGEN characters, and test any matchup on any stage. Every RPG battle uses these files.' }),
        ),
        h('div', { class: 'page-toolbar' },
          button(this.tab === 'fighters' ? 'New Fighter' : 'New Stage', {
            icon: 'plus', variant: 'primary',
            onClick: () => this.tab === 'fighters' ? this.openFighterDialog() : this.openStageDialog(),
          }),
          button('Import MUGEN', { icon: 'upload', variant: 'ghost', onClick: () => this.openImportDialog() }),
        ),
      ),
      h('div', { class: 'fight-lab-tabs' },
        h('button', { class: `lab-tab ${this.tab === 'fighters' ? 'active' : ''}`, on: { click: () => { this.tab = 'fighters'; this.mount(); } } }, icon('user', 15), h('span', { text: `Fighters · ${project.fighters.length}` })),
        h('button', { class: `lab-tab ${this.tab === 'stages' ? 'active' : ''}`, on: { click: () => { this.tab = 'stages'; this.mount(); } } }, icon('image', 15), h('span', { text: `Stages · ${project.stages.length}` })),
      ),
    );
    const layout = h('div', { class: 'fight-layout' });
    this.galleryHost = h('div');
    this.sideHost = h('div');
    layout.append(this.galleryHost, this.sideHost);
    this.root.append(layout);
    if (this.tab === 'fighters') this.renderFighters();
    else this.renderStages();
    this.renderSide();
  }

  /* -------------------------------- fighters ------------------------------ */

  private renderFighters(): void {
    if (!this.galleryHost) return;
    const fighters = this.ctx.project.fighters;
    const header = h('div', { class: 'section-head', style: { marginBottom: '12px' } },
      h('div', null,
        h('h3', { text: 'Fighter Roster' }),
        h('span', { text: 'Click a fighter to make them Player 1. Native fighters can be regenerated with a new palette.' }),
      ),
    );
    const grid = h('div', { class: 'fighter-grid' });
    for (const fighter of fighters) {
      const card = h('div', {
        class: `fighter-card ${this.p1 === fighter.id ? 'active' : ''}`,
        on: {
          click: () => { this.p1 = fighter.id; this.mount(); },
        },
      },
        h('span', { class: `card-badge badge ${fighter.source === 'mugen' ? 'purple' : 'accent'}`, text: fighter.source.toUpperCase() }),
        h('img', { class: 'fighter-preview', src: fighter.portrait ?? '', alt: fighter.displayName, style: { objectFit: 'cover' } }),
        h('div', { class: 'fighter-card-body' },
          h('h4', { text: fighter.displayName }),
          h('p', { text: `${fighter.name} · ${fighter.states.length} states · ${fighter.animations.length} anims` }),
          h('div', { class: 'inline-row', style: { marginTop: '7px', justifyContent: 'flex-end' } },
            h('button', {
              class: 'btn btn-subtle btn-sm', title: 'Edit fighter',
              on: { click: (event) => { event.stopPropagation(); this.openFighterDialog(fighter); } },
            }, icon('gear', 12), h('span', { text: 'Edit' })),
            iconButton('trash', 'Delete fighter', () => void this.deleteFighter(fighter), { small: true, danger: true }),
          ),
        ),
      );
      grid.append(card);
    }
    this.galleryHost.append(header, grid);
  }

  /**
   * Draw a fighter at their idle pose on a small stand, with the editor's
   * overrides applied the same way the renderer applies them.
   *
   * The point of the preview is honesty: it shows what the fight will show.
   * A fighter scaled to 1.4 is drawn 1.4 times as large here, against the same
   * floor line, so a maker can see an imported character's head clip the top of
   * the frame before saving it.
   */
  private drawFighterPreview(canvas: HTMLCanvasElement, draft: Fighter): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const width = canvas.width;
    const height = canvas.height;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#0d1119';
    ctx.fillRect(0, 0, width, height);
    /* A faint horizon and grid so scale changes read as changes in size rather
       than as the camera moving. */
    const floor = height * 0.86;
    ctx.strokeStyle = 'rgba(120, 150, 200, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, floor);
    ctx.lineTo(width, floor);
    ctx.stroke();
    for (let i = 1; i <= 3; i++) {
      const x = (width / 4) * i;
      ctx.beginPath();
      ctx.moveTo(x, floor - 14);
      ctx.lineTo(x, floor + 14);
      ctx.stroke();
    }
    const animation = draft.animations.find((a) => a.id === 0) ?? draft.animations[0];
    const frame = animation?.frames[0];
    const sprite = frame ? draft.sprites[frame.sprite] : undefined;
    if (!frame || !sprite) {
      ctx.fillStyle = 'rgba(180, 200, 230, 0.6)';
      ctx.font = '12px sans-serif';
      ctx.fillText('No artwork', 12, height / 2);
      return;
    }
    const overrides = draft.overrides ?? {};
    const base = overrides.scale ?? 1;
    /* The preview is drawn at the fighter's natural 320x240 proportion: a
       112px sprite is 1/3 of the 960px canvas, so one world unit is three
       preview pixels - the same ratio the fight renderer uses. */
    const px = width / 320;
    const sx = (overrides.scaleX ?? base) * px;
    const sy = (overrides.scaleY ?? base) * px;
    const image = new Image();
    image.onload = () => {
      ctx.imageSmoothingEnabled = false;
      ctx.save();
      ctx.translate(
        width / 2 + (overrides.offsetX ?? 0) * px,
        floor + (overrides.offsetY ?? 0) * px,
      );
      ctx.scale(overrides.mirror ? -sx : sx, sy);
      ctx.drawImage(image, -sprite.ax + frame.offsetX, -sprite.ay + frame.offsetY, sprite.w, sprite.h);
      ctx.restore();
    };
    image.src = sprite.src;
  }

  private openFighterDialog(existing?: Fighter): void {
    const project = this.ctx.project;
    const paletteKeys = Object.keys(FIGHTER_PALETTES);
    const name = textInput(existing?.name ?? 'New Fighter', { placeholder: 'Internal name' });
    const displayName = textInput(existing?.displayName ?? 'New Fighter', { placeholder: 'Display name' });
    const author = textInput(existing?.author ?? 'RPG Fighting Game Maker');
    const description = textArea(existing?.description ?? 'A fighter built in the Fight Lab.', { rows: 2 });
    const palette = selectInput(
      paletteKeys[Math.min(paletteKeys.length - 1, project.fighters.length % paletteKeys.length)] ?? 'azure',
      paletteKeys.map((key) => ({ value: key, label: key.replace(/^./, (c) => c.toUpperCase()) })),
    );
    const archetype = selectInput('brawler', FIGHTER_STYLES.map((style) => ({ value: style.id, label: style.name })) as { value: string; label: string }[]);
    const species = selectInput(existing?.species ?? 'humanoid', [
      { value: 'humanoid', label: 'Humanoid' },
      ...ANIMAL_SPECIES.map((entry) => ({ value: entry.id, label: entry.name })),
    ]);
    const isNative = !existing || existing.source === 'native';
    const aggression = numberInput(existing?.ai.aggression ?? 0.55, { min: 0, max: 1, step: 0.05 });
    const comboChance = numberInput(existing?.ai.comboChance ?? 0.5, { min: 0, max: 1, step: 0.05 });
    const blockChance = numberInput(existing?.ai.blockChance ?? 0.35, { min: 0, max: 1, step: 0.05 });
    const jumpChance = numberInput(existing?.ai.jumpChance ?? 0.25, { min: 0, max: 1, step: 0.05 });
    const reaction = numberInput(existing?.ai.reactionFrames ?? 10, { min: 1, max: 60 });
    const life = numberInput(existing?.stats.life ?? 1000, { min: 100, max: 5000 });
    const attack = numberInput(existing?.stats.attack ?? 100, { min: 10, max: 500 });
    const defence = numberInput(existing?.stats.defence ?? 100, { min: 10, max: 500 });
    const walkFwd = numberInput(existing?.stats.walkFwd ?? 2.5, { min: 0.5, max: 10, step: 0.1 });
    const walkBack = numberInput(existing?.stats.walkBack ?? 2.1, { min: 0.5, max: 10, step: 0.1 });
    const jump = numberInput(existing?.stats.jumpNeutral ?? 7.8, { min: 1, max: 20, step: 0.1 });

    const nativeNotice = isNative
      ? h('p', { class: 'field-hint', text: 'Native fighters are assembled from procedural sprites and the shared fighting state machine. Changing the palette or archetype rebuilds their art and moveset.' })
      : h('p', { class: 'field-hint', text: 'This is an imported MUGEN fighter. Editing here updates metadata and fighting stats but keeps the imported sprites, states and animations untouched.' });

    /* ---- Visual overrides -------------------------------------------------
       These are stored on the fighter as a separate `overrides` record, never
       written into the sprites or states. An imported character keeps its
       original DEF/SFF data no matter how far these sliders are pushed, so the
       same import can be re-used in a project with a different art scale. */
    const overrides = existing?.overrides ?? {};
    const artScale = numberInput(overrides.scale ?? 1, { min: 0.25, max: 4, step: 0.05 });
    const artScaleX = numberInput(overrides.scaleX ?? overrides.scale ?? 1, { min: 0.25, max: 4, step: 0.05 });
    const artScaleY = numberInput(overrides.scaleY ?? overrides.scale ?? 1, { min: 0.25, max: 4, step: 0.05 });
    const artOffsetX = numberInput(overrides.offsetX ?? 0, { min: -80, max: 80, step: 1 });
    const artOffsetY = numberInput(overrides.offsetY ?? 0, { min: -120, max: 120, step: 1 });
    const artMirror = checkbox(overrides.mirror === true, () => undefined, 'Mirror artwork (changes the drawing only, not the fighter’s facing)');
    const linkAxes = checkbox(overrides.scaleX === undefined && overrides.scaleY === undefined, () => undefined, 'Keep width and height linked');

    const visualPreview = h('canvas', { class: 'fighter-visual-preview' });
    visualPreview.width = 220;
    visualPreview.height = 220;
    const draft = (): Partial<Fighter> => ({
      ...(existing ?? {}),
      source: existing?.source ?? 'native',
      overrides: {
        scale: clampNum(Number(artScale.value), 0.1, 8),
        scaleX: linkAxes.querySelector('input')?.checked ? undefined : clampNum(Number(artScaleX.value), 0.1, 8),
        scaleY: linkAxes.querySelector('input')?.checked ? undefined : clampNum(Number(artScaleY.value), 0.1, 8),
        offsetX: Number(artOffsetX.value) || 0,
        offsetY: Number(artOffsetY.value) || 0,
        mirror: artMirror.querySelector('input')?.checked === true,
      },
    });
    const refreshPreview = (): void => this.drawFighterPreview(visualPreview, draft() as Fighter);

    const visualsHint = existing
      ? h('p', { class: 'field-hint', text: `${existing.source === 'mugen' ? 'Imported' : 'Native'} artwork is preserved exactly as it is. These values are stored as editor overrides, so re-importing the original fighter only discards the presentation tweaks below.` })
      : h('p', { class: 'field-hint', text: 'Optional. Leave the scale at 1 to draw the new fighter at the normal size.' });
    const visualSection = h('div', { class: 'db-section' },
      h('h3', { text: 'Visual Scale & Offsets' }),
      visualsHint,
      h('div', { class: 'fighter-visual-row' },
        visualPreview,
        h('div', { class: 'form-stack', style: { flex: '1' } },
          h('div', { class: 'form-grid-3' },
            field('Scale', artScale),
            field('Scale X', artScaleX),
            field('Scale Y', artScaleY),
          ),
          linkAxes,
          h('div', { class: 'form-grid' }, field('Offset X', artOffsetX), field('Offset Y', artOffsetY)),
          artMirror,
        ),
      ),
    );
    for (const input of [artScale, artScaleX, artScaleY, artOffsetX, artOffsetY]) {
      input.addEventListener('input', () => {
        // With the axes linked, the uniform scale drives both numbers.
        if (input === artScale) {
          artScaleX.value = artScale.value;
          artScaleY.value = artScale.value;
        }
        refreshPreview();
      });
    }
    artMirror.addEventListener('change', refreshPreview);
    requestAnimationFrame(refreshPreview);

    const body = h('div', { class: 'form-stack' },
      h('div', { class: 'form-grid' }, field('Name', name), field('Display Name', displayName)),
      h('div', { class: 'form-grid' }, field('Author', author), field('Archetype', archetype)),
      isNative ? h('div', { class: 'form-grid' }, field('Palette', palette), field('Body', species)) : null,
      field('Description', description),
      nativeNotice,
      visualSection,
      h('div', { class: 'db-section' },
        h('h3', { text: 'Fighting Stats' }),
        h('div', { class: 'form-grid-3' },
          field('Life', life), field('Attack', attack), field('Defence', defence),
          field('Walk Forward', walkFwd), field('Walk Back', walkBack), field('Jump', jump),
        ),
      ),
      h('div', { class: 'db-section' },
        h('h3', { text: 'AI Personality' }),
        h('div', { class: 'form-grid-3' },
          field('Aggression', aggression), field('Combo Chance', comboChance), field('Block Chance', blockChance),
          field('Jump Chance', jumpChance), field('Reaction Frames', reaction),
        ),
      ),
    );

    const save = (): void => {
      const ai = {
        aggression: Number(aggression.value),
        comboChance: Number(comboChance.value),
        blockChance: Number(blockChance.value),
        jumpChance: Number(jumpChance.value),
        reactionFrames: Math.max(1, Number(reaction.value)),
      };
      const stats = {
        life: Number(life.value), attack: Number(attack.value), defence: Number(defence.value),
        walkFwd: Number(walkFwd.value), walkBack: Number(walkBack.value), jumpNeutral: Number(jump.value),
      };
      const nameValue = name.value.trim() || 'Fighter';
      const displayValue = displayName.value.trim() || nameValue;
      const visual = cleanOverrides(draft().overrides);
      this.ctx.checkpoint();
      if (isNative) {
        const rebuilt = createNativeFighter({
          id: existing?.id ?? nextStringId(project.fighters, 'fighter'),
          name: nameValue,
          displayName: displayValue,
          author: author.value,
          description: description.value,
          palette: palette.value as keyof typeof FIGHTER_PALETTES,
          archetype: archetype.value as 'brawler' | 'mystic' | 'brute' | 'duelist',
          species: species.value === 'humanoid' ? undefined : species.value as Fighter['species'],
          ai,
          stats,
        });
        rebuilt.overrides = visual;
        if (existing) {
          rebuilt.createdAt = existing.createdAt;
          rebuilt.overrides = visual;
          const index = project.fighters.findIndex((f) => f.id === existing.id);
          if (index >= 0) project.fighters[index] = rebuilt;
          if (this.p1 === existing.id) this.p1 = rebuilt.id;
          if (this.p2 === existing.id) this.p2 = rebuilt.id;
        } else {
          project.fighters.push(rebuilt);
          this.p1 = rebuilt.id;
          if (project.fighters.length > 1) this.p2 = project.fighters.find((f) => f.id !== rebuilt.id)?.id ?? rebuilt.id;
        }
      } else if (existing) {
        existing.name = nameValue;
        existing.displayName = displayValue;
        existing.author = author.value;
        existing.description = description.value;
        existing.stats = { ...existing.stats, ...stats };
        existing.ai = { ...existing.ai, ...ai, preferredRange: existing.ai.preferredRange };
        /* Overrides live beside the imported data, never inside it. */
        existing.overrides = visual;
        existing.updatedAt = new Date().toISOString();
      }
      this.ctx.touch();
      modal.close();
      this.mount();
      toast(existing ? 'Fighter updated.' : 'Fighter created.', 'success');
    };

    const modal = openModal({
      title: existing ? `Edit ${existing.displayName}` : 'Create a Fighter',
      subtitle: 'Every RPG battle is a duel. These stats decide how your fighters feel.',
      body,
      wide: true,
      actions: [
        button('Cancel', { variant: 'ghost', onClick: () => modal.close() }),
        button(existing ? 'Save Fighter' : 'Create Fighter', { variant: 'primary', onClick: save }),
      ],
    });
  }

  private async deleteFighter(fighter: Fighter): Promise<void> {
    const project = this.ctx.project;
    const usedBy = [
      ...project.actors.filter((a) => a.fighterId === fighter.id).map((a) => `actor ${a.name}`),
      ...project.enemies.filter((e) => e.fighterId === fighter.id).map((e) => `enemy ${e.name}`),
    ];
    const warning = usedBy.length ? ` It is used by ${usedBy.join(', ')}; those battles will fall back to another fighter.` : '';
    if (!(await confirmDialog(`Delete “${fighter.displayName}”?${warning}`, { title: 'Delete Fighter', confirmLabel: 'Delete', danger: true }))) return;
    this.ctx.checkpoint();
    project.fighters = project.fighters.filter((f) => f.id !== fighter.id);
    if (this.p1 === fighter.id) this.p1 = project.fighters[0]?.id ?? '';
    if (this.p2 === fighter.id) this.p2 = project.fighters.find((f) => f.id !== this.p1)?.id ?? this.p1;
    this.ctx.touch();
    this.mount();
  }

  /* --------------------------------- stages ------------------------------- */

  private renderStages(): void {
    if (!this.galleryHost) return;
    const stages = this.ctx.project.stages;
    this.galleryHost.append(h('div', { class: 'section-head', style: { marginBottom: '12px' } },
      h('div', null,
        h('h3', { text: 'Stage Gallery' }),
        h('span', { text: 'Stages are layered parallax scenes. The camera follows the fighters across the stage width.' }),
      ),
    ));
    const grid = h('div', { class: 'stage-grid' });
    for (const stage of stages) {
      const canvas = h('canvas', { class: 'stage-preview' });
      /* 16:9, the fight camera's own frame: a 4:3 thumbnail would crop the
         sides and make a wide stage look narrower than it plays. */
      canvas.width = 320;
      canvas.height = 180;
      this.drawStagePreview(canvas, stage);
      const card = h('div', {
        class: `stage-card ${this.stageId === stage.id ? 'active' : ''}`,
        on: { click: () => { this.stageId = stage.id; this.mount(); } },
      },
        canvas,
        h('div', { class: 'stage-card-body' },
          h('div', { class: 'inline-row', style: { justifyContent: 'space-between' } },
            h('h4', { text: stage.name }),
            h('span', { class: `badge ${stage.source === 'mugen' ? 'purple' : 'blue'}`, text: stage.source.toUpperCase() }),
          ),
          h('p', { text: `${stage.layers.length} layers · ${stage.width}px wide · floor ${stage.floorY}` }),
          h('div', { class: 'inline-row', style: { marginTop: '7px', justifyContent: 'flex-end' } },
            h('button', {
              class: 'btn btn-subtle btn-sm',
              on: { click: (event) => { event.stopPropagation(); this.openStageDialog(stage); } },
            }, icon('gear', 12), h('span', { text: 'Edit' })),
            iconButton('trash', 'Delete stage', () => void this.deleteStage(stage), { small: true, danger: true }),
          ),
        ),
      );
      grid.append(card);
    }
    this.galleryHost.append(grid);
  }

  /**
   * Thumbnail of a stage, framed exactly the way the fight camera frames it.
   *
   * Painting goes through the renderer's own stage painter, so a stage cannot
   * look one way in the gallery and another in a fight - and a maker editing
   * the floor line sees the result here immediately.
   */
  private drawStagePreview(canvas: HTMLCanvasElement, stage: FightStage): void {
    const paint = (): void => paintStageThumbnail(canvas, stage, paint);
    preloadStageImages(stage);
    paint();
  }

  /**
   * Stage editor.
   *
   * Three things a maker can change without touching a single stage file:
   *
   *  - **Framing** - the floor line (a fraction of the screen, 85% by default)
   *    and the camera zoom.
   *  - **Layers** - each backdrop layer's size mode (`stretch`, `fill`,
   *    `fit` or natural) and an extra scale, one row per layer.
   *  - **The floor itself** - a generated ground strip or an imported image,
   *    with its own thickness, drawn under everything else.
   *
   * Every control edits a *draft* of the stage and repaints a live preview, so
   * Cancel really does discard and Save writes one checked stage back.
   */
  private openStageDialog(existing?: FightStage): void {
    const name = textInput(existing?.name ?? 'New Stage');
    const author = textInput(existing?.author ?? 'RPG Fighting Game Maker');
    const bgm = textInput(existing?.bgm ?? '');
    const theme = selectInput('verdant', STAGE_THEMES.map((t) => ({ value: t.id, label: t.name })) as { value: string; label: string }[]);
    const width = numberInput(existing?.width ?? 900, { min: 320, max: 3000 });
    const zoom = numberInput(existing?.zoom ?? DEFAULT_STAGE_ZOOM, { min: 0.5, max: 1.5, step: 0.05 });

    /* ---- draft stage ----------------------------------------------------
       Built from the existing stage (or a fresh native one) and mutated by the
       controls. Nothing is written to the project until Save, so Cancel and
       the modal's Escape key are always safe. */
    const buildLayers = (): StageLayer[] => {
      if (existing) return existing.layers.map((layer) => ({ ...layer, frames: layer.frames.map((frame) => ({ ...frame })) }));
      const built = getBuiltinStage(theme.value as StageTheme);
      return built.layers.map((layer) => ({
        name: layer.name,
        frames: [{ src: layer.src, ticks: 8 }],
        x: layer.x,
        y: layer.y,
        deltaX: layer.deltaX,
        deltaY: layer.deltaY,
        tileX: layer.tileX,
        tileY: layer.tileY,
        opacity: layer.opacity,
        blend: layer.blend,
        z: layer.z,
        layerNo: layer.layerNo,
      }));
    };

    const draft: FightStage = existing
      ? {
        ...existing,
        layers: buildLayers(),
        floor: { ...(existing.floor ?? { src: '', line: DEFAULT_FLOOR_LINE, thickness: 80 }) },
      }
      : (() => {
        const built = getBuiltinStage(theme.value as StageTheme);
        const now = new Date().toISOString();
        return {
          id: 'draft',
          name: 'New Stage',
          author: author.value,
          source: 'native' as const,
          width: Number(width.value) || built.width,
          floorY: built.floorY,
          floor: { src: '', line: built.floorLine ?? DEFAULT_FLOOR_LINE, thickness: 80 },
          leftBound: 24,
          rightBound: Math.max(48, (Number(width.value) || built.width) - 24),
          zoom: Number(zoom.value) || DEFAULT_STAGE_ZOOM,
          layers: buildLayers(),
          bgm: '',
          warnings: [],
          createdAt: now,
          updatedAt: now,
        };
      })();

    /* The preview is 16:9, the same shape as the fight canvas, so a stretched
       layer or an off-centre floor line reads exactly as it will in a fight. */
    const preview = h('canvas', { class: 'stage-edit-preview' });
    preview.width = 480;
    preview.height = 270;
    const repaint = (): void => paintStageThumbnail(preview, draft, repaint);

    /* The camera zoom is a stage property the fight engine reads, so it lives
       in the draft too; the preview follows it immediately. */
    zoom.addEventListener('input', () => {
      draft.zoom = clampNum(Number(zoom.value) || 1, 0.5, 2);
      repaint();
    });
    width.addEventListener('input', () => {
      draft.width = Math.max(320, Number(width.value) || 320);
      draft.rightBound = Math.max(48, draft.width - 24);
      repaint();
    });
    theme.addEventListener('change', () => {
      if (existing) return;
      /* Swapping the theme of a new stage swaps its art wholesale: the layer
         overrides the maker set were for the previous theme's layers, which no
         longer exist. The floor line is preserved, because that is the
         framing the maker chose, not part of the artwork. */
      draft.layers = buildLayers();
      draft.floorY = VIEW_TOP + (draft.floor?.line ?? DEFAULT_FLOOR_LINE) * VIEW_HEIGHT;
      renderLayerRows();
      repaint();
    });

    /* ---- floor framing -------------------------------------------------- */
    const floorLineValue = draft.floor?.line ?? DEFAULT_FLOOR_LINE;
    const floorLine = slider(floorLineValue, MIN_FLOOR_LINE, MAX_FLOOR_LINE, 0.005, () => undefined);
    const floorLineLabel = h('span', { class: 'field-hint', text: `${Math.round(floorLineValue * 100)}% down` });
    const setFloorLine = (line: number): void => {
      const next = clampNum(line, MIN_FLOOR_LINE, MAX_FLOOR_LINE);
      const floor = draft.floor ?? { src: '', thickness: 80 };
      draft.floor = { ...floor, line: next };
      draft.floorY = VIEW_TOP + next * VIEW_HEIGHT;
      floorLine.value = String(next);
      floorLineLabel.textContent = `${Math.round(next * 100)}% down`;
      repaint();
    };
    floorLine.addEventListener('input', () => setFloorLine(Number(floorLine.value)));

    /* The floor strip is *separate* from the stage's [BG] layers: whichever
       art a maker picks here is drawn under all of them, starting exactly on
       the floor line, so it can never float away from the fighters' feet. */
    const presets = getFloorPresets();
    const floorSource = selectInput<'none' | 'preset' | 'image' | 'layer'>(
      existing?.floor?.src ? 'preset' : 'none',
      [
        { value: 'none', label: 'None (use the stage art)' },
        { value: 'preset', label: 'Built-in floor preset' },
        { value: 'image', label: 'Imported image…' },
        { value: 'layer', label: 'Reuse a stage layer' },
      ] as { value: 'none' | 'preset' | 'image' | 'layer'; label: string }[],
    );
    const presetSelect = selectInput<FloorPresetId>(
      presets[0]!.id,
      presets.map((preset) => ({ value: preset.id, label: preset.name })),
    );
    const thickness = numberInput(draft.floor?.thickness ?? 80, { min: 8, max: 400, step: 4 });
    const floorThumb = h('img', { class: 'floor-thumb', alt: 'Floor artwork' });
    const floorStatus = h('span', { class: 'field-hint', text: 'No floor art. The stage draws only its own layers.' });

    const syncFloorArt = (): void => {
      const src = draft.floor?.src ?? '';
      if (src) {
        floorThumb.src = src;
        floorThumb.style.display = '';
        floorStatus.textContent = 'Floor art drawn from the start of the floor line down.';
      } else {
        floorThumb.removeAttribute('src');
        floorThumb.style.display = 'none';
        floorStatus.textContent = 'No floor art. The stage draws only its own layers.';
      }
      repaint();
    };
    const setFloorSrc = (src: string): void => {
      draft.floor = { src, line: draft.floor?.line ?? DEFAULT_FLOOR_LINE, thickness: Number(thickness.value) || 80 };
      syncFloorArt();
    };
    const presetRow = field('Floor Preset', presetSelect, 'Grassy, stone, courtyard, dirt or snow. Generated artwork, so nothing to import.');
    const imageButton = button('Import Floor Image…', {
      icon: 'upload',
      small: true,
      variant: 'ghost',
      onClick: () => {
        void pickImageFile(960).then((picked) => {
          if (!picked) return;
          setFloorSrc(picked.dataUrl);
          toast('Floor image imported.', 'success');
        }).catch((error: unknown) => {
          toast(error instanceof Error ? error.message : 'Could not read that image.', 'error');
        });
      },
    });
    const layerRow = field(
      'Floor Layer',
      selectInput(existing?.layers.find((layer) => layer.tileX)?.name ?? draft.layers[0]?.name ?? '', draft.layers.map((layer) => ({ value: layer.name, label: layer.name })), (value) => {
        const layer = draft.layers.find((item) => item.name === value);
        if (layer) setFloorSrc(layer.frames[0]?.src ?? '');
      }),
      'Take the artwork from one of this stage’s own layers, so the floor is always the stage’s own ground.',
    );
    for (const row of [presetRow, layerRow]) row.style.display = 'none';
    imageButton.style.display = 'none';
    if (existing?.floor?.src) presetSelect.value = presets[0]!.id;

    const applyFloorSource = (mode: 'none' | 'preset' | 'image' | 'layer'): void => {
      presetRow.style.display = mode === 'preset' ? '' : 'none';
      layerRow.style.display = mode === 'layer' ? '' : 'none';
      imageButton.style.display = mode === 'image' ? '' : 'none';
      if (mode === 'preset') setFloorSrc(getFloorPresets().find((preset) => preset.id === presetSelect.value)?.src ?? '');
      else if (mode === 'none') setFloorSrc('');
      else if (mode === 'layer') {
        const layer = draft.layers.find((item) => item.name === draft.layers.find((l) => l.tileX)?.name);
        if (layer) setFloorSrc(layer.frames[0]?.src ?? '');
      }
    };
    presetSelect.addEventListener('change', () => setFloorSrc(presets.find((preset) => preset.id === presetSelect.value)?.src ?? ''));
    floorSource.addEventListener('change', () => applyFloorSource(floorSource.value as 'none' | 'preset' | 'image' | 'layer'));
    thickness.addEventListener('input', () => {
      const floor = draft.floor ?? { src: '', line: DEFAULT_FLOOR_LINE };
      draft.floor = { ...floor, thickness: Math.max(8, Number(thickness.value) || 80) };
      repaint();
    });
    requestAnimationFrame(syncFloorArt);

    /* ---- per-layer size ------------------------------------------------ */
    const layerList = h('div', { class: 'layer-size-list' });
    function renderLayerRows(): void {
      layerList.replaceChildren();
      /* Layer 1 art is drawn in front of the fighters; it is listed last so the
         order on screen reads top-to-bottom the same way it does in a fight. */
      const rows = [...draft.layers].sort((a, b) => (a.layerNo - b.layerNo) || (a.z - b.z));
      for (const layer of rows) {
        const mode = selectInput<StageLayerScaleMode>(
          layer.scaleMode ?? 'native',
          LAYER_SCALE_MODES.map((entry) => ({ value: entry.value, label: entry.label })),
          (value) => {
            layer.scaleMode = value === 'native' ? undefined : value;
            repaint();
          },
        );
        const scaleInput = numberInput(layer.scale ?? 1, { min: 0.1, max: 4, step: 0.05 });
        scaleInput.addEventListener('input', () => {
          const next = clampNum(Number(scaleInput.value), 0.1, 4);
          layer.scale = next === 1 ? undefined : next;
          repaint();
        });
        const hint = LAYER_SCALE_MODES.find((entry) => entry.value === (layer.scaleMode ?? 'native'))?.hint ?? '';
        layerList.append(h('div', { class: 'layer-size-row' },
          h('div', { class: 'layer-size-head' },
            h('strong', { text: layer.name }),
            h('span', { class: 'badge', text: layer.layerNo === 1 ? 'FRONT' : `Z ${layer.z}` }),
          ),
          h('div', { class: 'form-grid' }, field('Size', mode), field('Scale', scaleInput)),
          h('p', { class: 'field-hint', text: hint }),
        ));
      }
    }
    renderLayerRows();

    const body = h('div', { class: 'form-stack' },
      h('div', { class: 'form-grid' }, field('Name', name), field('Author', author)),
      existing ? null : field('Built-in Theme', theme, 'A new stage is generated from one of the four procedural themes. You can tune its framing and layers below.'),
      h('div', { class: 'stage-edit-row' },
        preview,
        h('div', { class: 'form-stack', style: { flex: '1' } },
          field('Floor Line', h('div', { class: 'slider-row' }, floorLine, floorLineLabel),
            'Where the fighters stand. 85% down leaves a little ground below their feet and gives the sky room above.'),
          h('div', { class: 'form-grid-3' },
            field('Floor Y', h('span', { class: 'field-hint', text: `${Math.round(VIEW_TOP + (draft.floor?.line ?? DEFAULT_FLOOR_LINE) * VIEW_HEIGHT)} (follows the line)` })),
            field('Stage Width', width), field('Camera Zoom', zoom),
          ),
        ),
      ),
      h('div', { class: 'db-section' },
        h('h3', { text: 'Floor' }),
        h('p', { class: 'field-hint', text: 'A floor layer is drawn separately from the stage art, starting exactly on the floor line. It is not part of the imported [BG] layers, so the stage keeps its own artwork intact.' }),
        h('div', { class: 'form-grid' }, field('Floor Art', floorSource), field('Thickness', thickness)),
        presetRow,
        layerRow,
        h('div', { class: 'inline-row' }, imageButton, floorStatus),
        h('div', { class: 'floor-thumb-row' }, floorThumb),
      ),
      h('div', { class: 'db-section' },
        h('h3', { text: 'Layer Size & Stretch' }),
        h('p', { class: 'field-hint', text: 'Each layer is sized on its own. “Stretch to Fit” fills the frame whatever the aspect ratio, “Stretch to Fill” covers it without distorting, and “Fit Inside” shows the whole image. The extra Scale multiplies the result.' }),
        layerList,
      ),
      field('Battle Music', bgm, 'A track name passed to the game audio system, e.g. battle, ruins, snow.'),
      existing ? h('p', { class: 'field-hint', text: `${existing.layers.length} layers. Changing their size never alters the source artwork on disk.` }) : null,
    );

    const save = (): void => {
      const stageName = name.value.trim() || 'New Stage';
      draft.name = stageName;
      draft.author = author.value;
      draft.bgm = bgm.value;
      draft.width = Math.max(320, Number(width.value) || draft.width);
      draft.rightBound = Math.max(48, draft.width - 24);
      draft.zoom = clampNum(Number(zoom.value) || DEFAULT_STAGE_ZOOM, 0.5, 2);
      draft.floorY = VIEW_TOP + (draft.floor?.line ?? DEFAULT_FLOOR_LINE) * VIEW_HEIGHT;
      draft.updatedAt = new Date().toISOString();
      this.ctx.checkpoint();
      if (existing) {
        const index = this.ctx.project.stages.findIndex((stage) => stage.id === existing.id);
        if (index >= 0) this.ctx.project.stages[index] = draft;
      } else {
        draft.id = nextStringId(this.ctx.project.stages, 'stage');
        draft.createdAt = new Date().toISOString();
        this.ctx.project.stages.push(draft);
      }
      this.stageId = draft.id;
      preloadStageImages(draft);
      this.ctx.touch();
      modal.close();
      this.mount();
      toast(existing ? 'Stage updated.' : 'Stage created.', 'success');
    };

    const modal = openModal({
      title: existing ? `Edit ${existing.name}` : 'Create a Stage',
      subtitle: 'Frame the arena, size each backdrop, and give the floor its own artwork.',
      body,
      wide: true,
      tall: true,
      actions: [
        button('Cancel', { variant: 'ghost', onClick: () => modal.close() }),
        button(existing ? 'Save Stage' : 'Create Stage', { variant: 'primary', onClick: save }),
      ],
    });
    requestAnimationFrame(repaint);
  }

  private async deleteStage(stage: FightStage): Promise<void> {
    const project = this.ctx.project;
    const usedBy = [
      ...project.maps.filter((m) => m.battleStageId === stage.id).map((m) => `map ${m.name}`),
      ...project.troops.filter((t) => t.stageId === stage.id).map((t) => `troop ${t.name}`),
      ...project.enemies.filter((e) => e.stageId === stage.id).map((e) => `enemy ${e.name}`),
    ];
    if (project.stages.length <= 1) { toast('A project needs at least one stage.', 'error'); return; }
    const warning = usedBy.length ? ` It is referenced by ${usedBy.join(', ')}; those battles will use another stage.` : '';
    if (!(await confirmDialog(`Delete “${stage.name}”?${warning}`, { title: 'Delete Stage', confirmLabel: 'Delete', danger: true }))) return;
    this.ctx.checkpoint();
    project.stages = project.stages.filter((s) => s.id !== stage.id);
    if (this.stageId === stage.id) this.stageId = project.stages[0]?.id ?? '';
    this.ctx.touch();
    this.mount();
  }

  /* ---------------------------------- side -------------------------------- */

  private renderSide(): void {
    if (!this.sideHost) return;
    const project = this.ctx.project;
    const p1 = project.fighters.find((f) => f.id === this.p1) ?? project.fighters[0];
    const p2 = project.fighters.find((f) => f.id === this.p2) ?? project.fighters.find((f) => f.id !== p1?.id) ?? project.fighters[0];
    const stage = project.stages.find((s) => s.id === this.stageId) ?? project.stages[0];
    this.sideHost.replaceChildren();
    this.sideHost.append(h('div', { class: 'fight-side-card' },
      h('div', { class: 'inline-row', style: { justifyContent: 'space-between' } },
        h('strong', { style: { fontSize: '13px' }, text: 'Versus Test' }),
        h('span', { class: 'badge accent', text: 'F7' }),
      ),
      h('div', { class: 'fight-vs' },
        h('div', { class: 'fighter-mini' },
          p1?.portrait ? h('img', { src: p1.portrait, alt: '' }) : null,
          h('span', { text: p1?.displayName ?? 'Player 1' }),
        ),
        h('span', { class: 'vs-badge', text: 'VS' }),
        h('div', { class: 'fighter-mini' },
          p2?.portrait ? h('img', { src: p2.portrait, alt: '' }) : null,
          h('span', { text: p2?.displayName ?? 'Player 2' }),
        ),
      ),
      field('Player 1', selectInput(this.p1, project.fighters.map((f) => ({ value: f.id, label: f.displayName })), (value) => { this.p1 = value; this.renderSide(); })),
      field('Opponent', selectInput(this.p2, project.fighters.map((f) => ({ value: f.id, label: f.displayName })), (value) => { this.p2 = value; this.renderSide(); })),
      field('Stage', selectInput(this.stageId, project.stages.map((s) => ({ value: s.id, label: s.name })), (value) => { this.stageId = value; this.renderSide(); })),
      button('Start Fight', {
        icon: 'sword', variant: 'primary', disabled: !p1 || !p2 || !stage,
        onClick: () => {
          if (!p1 || !p2 || !stage) return;
          this.ctx.testFight({ fighterId: p1.id, opponentId: p2.id, stageId: stage.id });
        },
      }),
      h('div', { class: 'field-hint', text: 'Player 1: arrows + JKL / UIO. P2: WASD + FGH / RTY. The test overlay can switch the opponent between CPU and a second player.' }),
      this.classSummary(p1),
    ));
    this.sideHost.append(h('div', { class: 'fight-side-card', style: { marginTop: '12px' } },
      h('strong', { style: { fontSize: '13px' }, text: 'Import MUGEN Content' }),
      h('p', { class: 'field-hint', text: 'Drop a character or stage folder, or browse for its files. SFF, AIR, CNS, CMD, DEF and ACT are supported.' }),
      this.importZone(),
      h('button', { class: 'btn btn-ghost btn-sm btn-block', onClick: () => this.openImportDialog() }, icon('upload', 13), h('span', { text: 'Open Import Dialog' })),
    ));
    this.sideHost.append(h('div', { class: 'fight-side-card', style: { marginTop: '12px' } },
      h('strong', { style: { fontSize: '13px' }, text: 'Fight Lab Stats' }),
      h('div', { class: 'stat-row' }, h('span', { text: 'Fighters' }), h('span', { text: String(project.fighters.length) })),
      h('div', { class: 'stat-row' }, h('span', { text: 'Native' }), h('span', { text: String(project.fighters.filter((f) => f.source === 'native').length) })),
      h('div', { class: 'stat-row' }, h('span', { text: 'Imported' }), h('span', { text: String(project.fighters.filter((f) => f.source === 'mugen').length) })),
      h('div', { class: 'stat-row' }, h('span', { text: 'Stages' }), h('span', { text: String(project.stages.length) })),
    ));
  }

  /**
   * What this fighter's class actually installs, in a fight.
   *
   * A maker who fits a move in the Database needs to see the result next to the
   * fighter it belongs to - otherwise the only way to discover that a socket is
   * empty is to lose a match and wonder which input did nothing.
   */
  private classSummary(fighter: Fighter | undefined): HTMLElement {
    if (!fighter) return h('div');
    const project = this.ctx.project;
    const actor = project.actors.find((candidate) => candidate.fighterId === fighter.id);
    const cls = actor ? project.classes.find((candidate) => candidate.id === actor.classId) : undefined;
    if (!cls) {
      return h('div', { class: 'field-hint', text: 'No class: this fighter fights with its own movelist only. Assign a class to an actor in the Database to give it class inputs.' });
    }
    const list = classMovelist(cls, fighter.moves);
    return h('div', { style: { marginTop: '10px' } },
      h('div', { class: 'inline-row', style: { justifyContent: 'space-between' } },
        h('strong', { style: { fontSize: '12px' }, text: `${cls.name} mechanics` }),
        h('span', { class: 'badge', text: `${list.length} move${list.length === 1 ? '' : 's'}` }),
      ),
      list.length === 0
        ? h('p', { class: 'field-hint', text: `${fighter.displayName} has no moves fitted to ${cls.name}. Open Database → Classes to fit them.` })
        : h('div', { class: 'class-movelist' }, ...list.map((line) => h('div', { class: 'class-movelist-line', text: line }))),
    );
  }

  /* --------------------------------- import ------------------------------- */

  private importPanel(): HTMLElement {
    return h('div', { class: 'fight-side-card', style: { maxWidth: '560px', marginTop: '20px' } },
      h('strong', { text: 'Start with MUGEN' }),
      h('p', { class: 'field-hint', text: 'Import a complete character or stage to begin building your fighting game.' }),
      this.importZone(),
      h('button', { class: 'btn btn-primary', onClick: () => this.openImportDialog() }, icon('upload', 14), h('span', { text: 'Import MUGEN Files' })),
    );
  }

  private importZone(): HTMLElement {
    const input = h('input', { type: 'file', multiple: true, style: { display: 'none' } });
    input.setAttribute('webkitdirectory', '');
    const zone = h('div', { class: 'import-zone' },
      h('div', { class: 'import-icon' }, icon('upload', 26)),
      h('div', { text: 'Drop a folder here' }),
      h('small', { text: 'or click to browse — DEF, SFF, AIR, CNS, CMD, ACT' }),
    );
    zone.addEventListener('click', () => input.click());
    let dropped: FileList | null = null;
    input.addEventListener('change', () => {
      if (input.files?.length) void this.importFiles(input.files);
    });
    zone.addEventListener('dragover', (event) => {
      event.preventDefault();
      zone.classList.add('dragover');
    });
    zone.addEventListener('dragleave', () => zone.classList.remove('dragover'));
    zone.addEventListener('drop', (event) => {
      event.preventDefault();
      zone.classList.remove('dragover');
      dropped = event.dataTransfer?.files ?? null;
      if (dropped?.length) void this.importFiles(dropped);
    });
    return zone;
  }

  private async importFiles(fileList: FileList | File[]): Promise<void> {
    try {
      const files = await filesFromBrowser(fileList);
      if (files.length === 0) { toast('No files selected.', 'error'); return; }
      this.showImportDialog(files);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not read the selected files.', 'error');
    }
  }

  private openImportDialog(): void {
    const input = h('input', { type: 'file', multiple: true, style: { display: 'none' } });
    input.setAttribute('webkitdirectory', '');
    input.addEventListener('change', async () => {
      if (!input.files?.length) return;
      try {
        const files = await filesFromBrowser(input.files);
        modal.close();
        this.showImportDialog(files);
      } catch (error) {
        toast(error instanceof Error ? error.message : 'Could not read the selected files.', 'error');
      }
    });
    // Complete character folders that ship with the maker, so a fresh install
    // has something real to import without hunting for MUGEN content.
    const samples = bundledSamples();
    const sampleRows = samples.map((sample) => h('button', {
      class: 'list-row',
      style: { textAlign: 'left', width: '100%' },
      on: {
        click: async () => {
          try {
            modal.close();
            toast(`Loading ${sample.name}…`, 'info');
            const files = await loadBundledSample(sample);
            this.showImportDialog(files);
          } catch (error) {
            toast(error instanceof Error ? error.message : 'Could not load the sample.', 'error');
          }
        },
      },
    },
      h('div', { class: 'list-row-main' },
        h('strong', { text: sample.name }),
        h('small', { text: sample.description }),
      ),
      icon('upload', 15),
    ));

    const modal = openModal({
      title: 'Import MUGEN Content',
      subtitle: 'Select a character or stage folder from your MUGEN installation.',
      body: h('div', { class: 'form-stack' },
        h('div', { class: 'import-zone', on: { click: () => input.click() } },
          h('div', { class: 'import-icon' }, icon('upload', 26)),
          h('div', { text: 'Choose a folder' }),
          h('small', { text: 'The importer reads the DEF file and every referenced asset.' }),
        ),
        samples.length > 0
          ? h('div', { class: 'form-stack' },
            h('div', { class: 'field-label', text: 'Bundled samples' }),
            ...sampleRows,
          )
          : null,
        h('p', { class: 'field-hint', text: 'MUGEN content belongs to its original authors. Import only characters and stages you have permission to use.' }),
      ),
      actions: [button('Cancel', { variant: 'ghost', onClick: () => modal.close() })],
    });
    input.click();
  }

  private showImportDialog(files: MugenFile[]): void {
    let kind: 'fighter' | 'stage' = files.some((f) => /\.air$/i.test(f.path)) ? 'fighter' : 'stage';
    // Characters and stages legitimately ship several DEF files (shared/common
    // definitions live next to the main one), so let the author pick.
    let preferredDef: string | undefined = files.find((f) => /\.def$/i.test(f.path))?.path;
    const resultHost = h('div');
    const warningsHost = h('div');
    const importButton = button('Import', {
      icon: 'upload', variant: 'primary',
      onClick: () => {
        try {
          this.ctx.checkpoint();
          if (kind === 'fighter') {
            const result = importMugenFighter(files, preferredDef);
            const fighter = result.value;
            if (this.ctx.project.fighters.some((f) => f.id === fighter.id)) fighter.id = uid('fighter');
            this.ctx.project.fighters.push(fighter);
            this.p1 = fighter.id;
            if (!this.ctx.project.fighters.some((f) => f.id === this.p2) || this.p2 === fighter.id) {
              this.p2 = this.ctx.project.fighters.find((f) => f.id !== fighter.id)?.id ?? fighter.id;
            }
            this.tab = 'fighters';
            warningsHost.replaceChildren(this.warningList(result.warnings));
            resultHost.replaceChildren(h('p', { class: 'field-hint', text: `Imported ${fighter.displayName} with ${fighter.animations.length} animations, ${fighter.states.length} states and ${Object.keys(fighter.sprites).length} sprites.` }));
          } else {
            const result = importMugenStage(files, preferredDef);
            const stage = result.value;
            if (this.ctx.project.stages.some((s) => s.id === stage.id)) stage.id = uid('stage');
            this.ctx.project.stages.push(stage);
            this.stageId = stage.id;
            this.tab = 'stages';
            warningsHost.replaceChildren(this.warningList(result.warnings));
            resultHost.replaceChildren(h('p', { class: 'field-hint', text: `Imported ${stage.name} with ${stage.layers.length} background layers.` }));
          }
          this.ctx.touch();
          importButton.disabled = true;
          kindSelect.disabled = true;
          this.mount();
          toast('MUGEN content imported.', 'success');
        } catch (error) {
          resultHost.replaceChildren(h('p', { style: { color: 'var(--red)', fontSize: '12px', lineHeight: '1.5' }, text: error instanceof Error ? error.message : 'Import failed.' }));
        }
      },
    });
    const kindSelect = selectInput(kind, [
      { value: 'fighter', label: 'Character' },
      { value: 'stage', label: 'Stage' },
    ], (value) => { kind = value as 'fighter' | 'stage'; });
    const modal = openModal({
      title: 'MUGEN Import',
      subtitle: `${files.length} file${files.length === 1 ? '' : 's'} selected`,
      body: h('div', { class: 'form-stack' },
        field('Import As', kindSelect),
        this.defPicker(files, (path) => { preferredDef = path; }),
        h('div', { class: 'import-file-list' }, ...files.slice(0, 60).map((file) => h('div', { text: file.path })), files.length > 60 ? h('div', { text: `…and ${files.length - 60} more` }) : null),
        resultHost,
        warningsHost,
      ),
      wide: true,
      actions: [
        button('Close', { variant: 'ghost', onClick: () => modal.close() }),
        importButton,
      ],
    });
  }

  /** Pick which DEF file to import when a folder contains more than one. */
  private defPicker(files: MugenFile[], onChange: (path: string) => void): HTMLElement | null {
    const defs = files.filter((file) => /\.def$/i.test(file.path)).map((file) => file.path.replace(/\\/g, '/'));
    if (defs.length <= 1) return null;
    const preferred = defs.find((path) => /chars\//i.test(path)) ?? defs[0];
    const select = selectInput(preferred, defs.map((path) => ({ value: path, label: path })), (value) => onChange(value));
    return field('Definition File', select);
  }

  private warningList(warnings: string[]): HTMLElement {
    if (warnings.length === 0) return h('p', { class: 'field-hint', text: 'No warnings. The import is complete.' });
    return h('div', { class: 'import-warnings' },
      h('strong', { text: `${warnings.length} warning${warnings.length === 1 ? '' : 's'}` }),
      ...warnings.slice(0, 18).map((warning) => h('div', { text: `• ${warning}` })),
      warnings.length > 18 ? h('div', { text: `…and ${warnings.length - 18} more` }) : null,
    );
  }

  destroy(): void {
    this.galleryHost = null;
    this.sideHost = null;
  }
}
