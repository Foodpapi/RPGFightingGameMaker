/* =========================================================================
   Fight Lab: fighter and stage galleries, fighter workshop, stage builder,
   versus testing and MUGEN imports.
   ========================================================================= */

import { Fighter, FightStage, StageLayer } from '../data/types';
import { DEFAULT_STAGE_ZOOM, getBuiltinStage, StageTheme } from '../data/art';
import {
  createNativeFighter, FIGHTER_PALETTES, FIGHTER_STYLES,
} from '../fight/nativeArt';
import { filesFromBrowser, importMugenFighter, importMugenStage, MugenFile } from '../fight/mugen/import';
import { bundledSamples, loadBundledSample } from '../fight/mugen/samples';
import { nextStringId, uid } from '../util';
import {
  button, confirmDialog, field, h, icon, iconButton, numberInput, openModal,
  selectInput, textArea, textInput, toast,
} from '../ui';
import { EditorContext } from './context';

type LabTab = 'fighters' | 'stages';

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

    const body = h('div', { class: 'form-stack' },
      h('div', { class: 'form-grid' }, field('Name', name), field('Display Name', displayName)),
      h('div', { class: 'form-grid' }, field('Author', author), field('Archetype', archetype)),
      isNative ? field('Palette', palette) : null,
      field('Description', description),
      nativeNotice,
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
          ai,
          stats,
        });
        if (existing) {
          rebuilt.createdAt = existing.createdAt;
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
      canvas.width = 320;
      canvas.height = 240;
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
   * Thumbnail of a stage, framed the way the fight camera frames it.
   *
   * The preview used to assume `zoom = 1` and a fixed 320-unit view, so a stage
   * edited to zoom out still read as tightly cropped here. It now mirrors the
   * renderer: the visible world width is `320 / zoom`, the floor line is the
   * fixed point, and sky is stretched upward when a zoomed-out view reaches
   * above the artwork.
   */
  private drawStagePreview(canvas: HTMLCanvasElement, stage: FightStage): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#070a10';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const zoom = Math.max(0.5, Math.min(2, stage.zoom || 1));
    const viewWidth = 320 / zoom;
    const cameraLeft = Math.max(0, Math.min(stage.width - viewWidth, (stage.width - viewWidth) / 2));
    const cameraCenter = cameraLeft + viewWidth / 2;
    const scale = (canvas.width / 320) * zoom;
    const layers = [...stage.layers].filter((layer) => layer.layerNo === 0).sort((a, b) => a.z - b.z);
    for (const layer of layers) {
      const frame = layer.frames[0];
      if (!frame?.src) continue;
      const image = new Image();
      image.onload = () => {
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity));
        if (layer.blend === 'add') ctx.globalCompositeOperation = 'lighter';
        const w = image.naturalWidth * scale;
        const h = image.naturalHeight * scale;
        const baseX = (layer.x - cameraLeft * layer.deltaX) * scale;
        const baseY = (stage.floorY - 60) * scale + (layer.y - stage.floorY - (cameraCenter - 160) * layer.deltaY * 0.2) * scale;
        /* Sky above the floor line is stretched to the canvas top, as in the
           renderer, so the preview does not show a crop that the fight does not. */
        const tileH = layer.tileY || layer.y < stage.floorY ? Math.max(h, canvas.height) : h;
        if (layer.tileX) {
          let startX = baseX % w;
          if (startX > 0) startX -= w;
          for (let x = startX; x < canvas.width; x += w) {
            if (layer.tileY) {
              let startY = baseY % tileH;
              if (startY > 0) startY -= tileH;
              for (let y = startY; y < canvas.height; y += tileH) ctx.drawImage(image, x, y, w, tileH);
            } else {
              ctx.drawImage(image, x, baseY, w, tileH);
            }
          }
        } else {
          ctx.drawImage(image, baseX, baseY, w, tileH);
        }
        ctx.restore();
      };
      image.src = frame.src;
    }
  }

  private openStageDialog(existing?: FightStage): void {
    const name = textInput(existing?.name ?? 'New Stage');
    const author = textInput(existing?.author ?? 'RPG Fighting Game Maker');
    const bgm = textInput(existing?.bgm ?? '');
    const theme = selectInput('verdant', STAGE_THEMES.map((t) => ({ value: t.id, label: t.name })) as { value: string; label: string }[]);
    const floorY = numberInput(existing?.floorY ?? 176, { min: 100, max: 260 });
    const width = numberInput(existing?.width ?? 900, { min: 320, max: 3000 });
    const zoom = numberInput(existing?.zoom ?? DEFAULT_STAGE_ZOOM, { min: 0.5, max: 1.5, step: 0.05 });
    const body = h('div', { class: 'form-stack' },
      h('div', { class: 'form-grid' }, field('Name', name), field('Author', author)),
      existing ? null : field('Built-in Theme', theme, 'A new stage is generated from one of the four procedural themes. You can tune its dimensions below.'),
      h('div', { class: 'form-grid-3' }, field('Floor Y', floorY), field('Stage Width', width), field('Camera Zoom', zoom)),
      field('Battle Music', bgm, 'A track name passed to the game audio system, e.g. battle, ruins, snow.'),
      existing ? h('p', { class: 'field-hint', text: `${existing.layers.length} imported/generated layers. Editing preserves the existing artwork.` }) : null,
    );
    const save = (): void => {
      this.ctx.checkpoint();
      const stageName = name.value.trim() || 'New Stage';
      if (existing) {
        existing.name = stageName;
        existing.author = author.value;
        existing.bgm = bgm.value;
        existing.floorY = Number(floorY.value);
        existing.width = Math.max(320, Number(width.value));
        existing.leftBound = 24;
        existing.rightBound = Math.max(24, existing.width - 24);
        existing.zoom = Number(zoom.value);
        existing.updatedAt = new Date().toISOString();
        this.stageId = existing.id;
      } else {
        const built = getBuiltinStage(theme.value as StageTheme);
        const id = nextStringId(this.ctx.project.stages, 'stage');
        const now = new Date().toISOString();
        const layers: StageLayer[] = built.layers.map((layer) => ({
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
        const stage: FightStage = {
          id,
          name: stageName,
          author: author.value,
          source: 'native',
          width: Number(width.value) || built.width,
          floorY: Number(floorY.value) || built.floorY,
          leftBound: 24,
          rightBound: Math.max(48, (Number(width.value) || built.width) - 24),
          zoom: Number(zoom.value) || DEFAULT_STAGE_ZOOM,
          layers,
          bgm: bgm.value,
          warnings: [],
          createdAt: now,
          updatedAt: now,
        };
        this.ctx.project.stages.push(stage);
        this.stageId = id;
      }
      this.ctx.touch();
      modal.close();
      this.mount();
      toast(existing ? 'Stage updated.' : 'Stage created.', 'success');
    };
    const modal = openModal({
      title: existing ? `Edit ${existing.name}` : 'Create a Stage',
      subtitle: 'Layered parallax arenas with a configurable floor and camera.',
      body,
      wide: true,
      actions: [
        button('Cancel', { variant: 'ghost', onClick: () => modal.close() }),
        button(existing ? 'Save Stage' : 'Create Stage', { variant: 'primary', onClick: save }),
      ],
    });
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
      h('div', { class: 'field-hint', text: 'Player 1: arrows + JKL / UIO. Player 2: WASD + FGH / RTY. The test overlay can switch the opponent between CPU and a second player.' }),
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
