/* =========================================================================
   System editor: presentation, starting state, battle rules and terminology.
   ========================================================================= */

import { Project } from '../data/types';
import {
  button, checkbox, confirmDialog, field, h, numberInput, selectInput,
  slider, textArea, textInput, toast,
} from '../ui';
import {
  normalizeCadenceSettings, resolveCadenceSettings, withQualityPreset,
} from '../cadencev6/settings';
import type { CadenceGrade, CadenceQuality, CadenceSettings } from '../cadencev6/settings';
import {
  ACTION_LABELS, BindingMap, DEFAULT_BINDINGS, DEFAULT_BINDINGS_P2,
  REBINDABLE_ACTIONS, cloneBindings, describeBinding,
} from '../input/bindings';
import { InputDevice } from '../input/device';
import { projectBindings, toBindingsData } from '../input/resolve';
import { openControlsScreen } from '../input/controlsScreen';
import { EditorContext } from './context';

export class SystemEditorView {
  private root: HTMLElement;
  private ctx: EditorContext;

  constructor(root: HTMLElement, ctx: EditorContext) {
    this.root = root;
    this.ctx = ctx;
    this.mount();
  }

  mount(): void {
    this.root.replaceChildren();
    const project = this.ctx.project;
    const system = project.system;
    const images = project.assets.filter((a) => a.type === 'image');
    this.root.append(
      h('div', { class: 'page-head' },
        h('div', null,
          h('h1', { class: 'page-title', text: 'System' }),
          h('p', { class: 'page-sub', text: 'Set the title screen, starting party, battle rules and the words your game uses for its systems.' }),
        ),
        h('div', { class: 'page-toolbar' },
          button('Export Project', {
            icon: 'download', variant: 'ghost',
            onClick: () => void this.ctx.saveNow().then(async () => {
              const storage = (await import('../storage')).getStorage();
              if (await storage.exportProject(project)) toast('Project exported.', 'success');
            }),
          }),
          button('Save Now', { icon: 'save', variant: 'primary', onClick: () => void this.ctx.saveNow() }),
        ),
      ),
    );

    const grid = h('div', { class: 'system-grid' });
    grid.append(
      this.identityCard(project, images),
      this.startCard(project),
      this.battleCard(project),
      this.cadenceCard(project),
      this.controlsCard(project),
      this.audioCard(system),
      this.termsCard(project),
      this.statsCard(project),
    );
    this.root.append(grid);
  }

  private card(title: string, ...children: HTMLElement[]): HTMLElement {
    return h('div', { class: 'card' },
      h('h3', { class: 'card-title', text: title }),
      h('div', { class: 'card-body' }, ...children),
    );
  }

  private cadenceCard(project: Project): HTMLElement {
    let settings = resolveCadenceSettings(project.system.cadence);
    const update = (patch: Partial<CadenceSettings>, remount = false): void => {
      settings = normalizeCadenceSettings({ ...settings, ...patch });
      project.system.cadence = settings;
      this.touch();
      if (remount) this.mount();
    };
    const qualities: { value: CadenceQuality; label: string }[] = [
      { value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High' }, { value: 'ultra', label: 'Ultra' },
    ];
    const grades: { value: CadenceGrade; label: string }[] = [
      { value: 'none', label: 'None' }, { value: 'aces', label: 'ACES-like' },
      { value: 'warm', label: 'Warm' }, { value: 'cool', label: 'Cool' },
    ];
    return this.card('Cadence V6 · 2D presentation',
      field('Quality preset', selectInput(settings.quality, qualities, (value) => {
        update(withQualityPreset(settings, value), true);
      })),
      field('Internal resolution', slider(settings.resolutionScale, 0.5, 1, 0.05, (value) => {
        update({ resolutionScale: value });
      }), 'Scales the offscreen fight canvas; CSS size stays unchanged.'),
      field('Color grade', selectInput(settings.colorGrade, grades, (value) => {
        update({ colorGrade: value });
      })),
      field('Exposure', slider(settings.exposure, 0.25, 3, 0.05, (value) => update({ exposure: value }))),
      field('Height fog approximation', slider(settings.fogDensity, 0, 1, 0.05, (value) => update({ fogDensity: value }))),
      field('Floor reflection approximation', slider(settings.reflection, 0, 1, 0.05, (value) => update({ reflection: value }))),
      field('Motion blur approximation', slider(settings.motionBlur, 0, 1, 0.02, (value) => update({ motionBlur: value }))),
      field('Translucent rim approximation', slider(settings.subsurface, 0, 1, 0.02, (value) => update({ subsurface: value }))),
      checkbox(settings.contactAO, (value) => update({ contactAO: value }), 'Contact AO approximation'),
      checkbox(settings.convolutionReverb, (value) => update({ convolutionReverb: value }), 'Convolution reverb (procedural impulse response)'),
      field('Reverb decay', slider(settings.reverbDecay, 0.1, 8, 0.1, (value) => update({ reverbDecay: value })), 'Seconds of synthesized convolution tail.'),
      h('p', { class: 'field-hint', text: 'These are honest Canvas2D approximations, not HDR/PBR, SSR, TAA, DLSS, or volumetric rendering. Adaptive resolution, positional HRTF, input buffering, particles, haptics, culling, streaming, and the performance overlay remain standalone; their reserved settings are normalized off.' }),
    );
  }

  private identityCard(project: Project, images: { id: string; name: string }[]): HTMLElement {
    const system = project.system;
    return this.card('Game Identity',
      field('Game Title', textInput(system.title, {
        onInput: (value) => { system.title = value; this.touch(); },
      })),
      h('div', { class: 'form-grid' },
        field('Version', textInput(system.versionLabel, { onInput: (v) => { system.versionLabel = v; this.touch(); } })),
        field('Author', textInput(system.author, { onInput: (v) => { system.author = v; this.touch(); } })),
      ),
      field('Description', textArea(system.description, { rows: 3, onInput: (v) => { system.description = v; this.touch(); } })),
      field('Title Background', selectInput(system.titleBackgroundAssetId ?? '', [
        { value: '', label: 'Generated title art' },
        ...images.map((asset) => ({ value: asset.id, label: asset.name })),
      ], (v) => { system.titleBackgroundAssetId = v || undefined; this.touch(); })),
      h('div', { class: 'form-grid' },
        field('Currency Name', textInput(system.currency, { onInput: (v) => { system.currency = v; this.touch(); } })),
        field('Starting Gold', numberInput(system.startingGold, { min: 0, onInput: (v) => { system.startingGold = v; this.touch(); } })),
      ),
      h('div', { class: 'form-grid' },
        field('Window Color', h('input', {
          class: 'input', type: 'color', value: system.windowColor,
          on: { input: (event) => { system.windowColor = (event.target as HTMLInputElement).value; this.touch(); } },
        })),
        field('Window Opacity', numberInput(system.windowOpacity, { min: 0, max: 100, onInput: (v) => { system.windowOpacity = v; this.touch(); } })),
      ),
    );
  }

  private startCard(project: Project): HTMLElement {
    const system = project.system;
    const map = project.maps.find((m) => m.id === system.startMapId) ?? project.maps[0];
    return this.card('Start & Party',
      h('div', { class: 'form-grid' },
        field('Start Map', selectInput(system.startMapId, project.maps.map((m) => ({ value: m.id, label: m.name })), (v) => {
          system.startMapId = v;
          const target = project.maps.find((m) => m.id === v);
          if (target) {
            system.startX = Math.min(system.startX, target.width - 1);
            system.startY = Math.min(system.startY, target.height - 1);
          }
          this.touch();
          this.mount();
        })),
        field('Start X', numberInput(system.startX, { min: 0, max: Math.max(0, (map?.width ?? 1) - 1), onInput: (v) => { system.startX = v; this.touch(); } })),
        field('Start Y', numberInput(system.startY, { min: 0, max: Math.max(0, (map?.height ?? 1) - 1), onInput: (v) => { system.startY = v; this.touch(); } })),
        field('Encounters Every N Steps', numberInput(system.encounterSteps, { min: 0, max: 999, onInput: (v) => { system.encounterSteps = v; this.touch(); } }), '0 disables random encounters globally.'),
      ),
      h('div', null,
        h('span', { class: 'field-label', text: 'Starting Party' }),
        h('div', { class: 'form-stack', style: { marginTop: '8px' } },
          ...project.actors.map((actor) => checkbox(system.partyActorIds.includes(actor.id), (checked) => {
            if (checked) {
              if (!system.partyActorIds.includes(actor.id)) system.partyActorIds.push(actor.id);
            } else {
              system.partyActorIds = system.partyActorIds.filter((id) => id !== actor.id);
            }
            this.touch();
          }, actor.name)),
        ),
      ),
      h('div', { class: 'form-stack' },
        checkbox(system.menuEnabled, (v) => { system.menuEnabled = v; this.touch(); }, 'Menu enabled'),
        checkbox(system.saveEnabled, (v) => { system.saveEnabled = v; this.touch(); }, 'Saving enabled'),
        checkbox(system.showFps, (v) => { system.showFps = v; this.touch(); }, 'Show FPS in playtest'),
      ),
      field('On Game Over', selectInput(system.gameOver, [
        { value: 'title', label: 'Return to title' },
        { value: 'map', label: 'Return to last map' },
        { value: 'event', label: 'Let the event continue' },
      ], (v) => { system.gameOver = v as Project['system']['gameOver']; this.touch(); })),
    );
  }

  private battleCard(project: Project): HTMLElement {
    const system = project.system;
    return this.card('Fighting Battles',
      h('p', { class: 'field-hint', text: 'Every encounter is a 1-on-1 duel. A troop with several members becomes a sequential gauntlet.' }),
      h('div', { class: 'form-grid' },
        field('Default Stage', selectInput(system.defaultStageId, project.stages.map((s) => ({ value: s.id, label: s.name })), (v) => { system.defaultStageId = v; this.touch(); })),
        field('Rounds to Win', numberInput(system.battleRounds, { min: 1, max: 5, onInput: (v) => { system.battleRounds = v; this.touch(); } }), 'Round wins needed per opponent.'),
        field('Timer (seconds)', numberInput(system.battleTimer, { min: 10, max: 999, onInput: (v) => { system.battleTimer = v; this.touch(); } })),
        field('Difficulty', selectInput(system.fightDifficulty, [
          { value: 'easy', label: 'Easy' }, { value: 'normal', label: 'Normal' }, { value: 'hard', label: 'Hard' },
        ], (v) => { system.fightDifficulty = v as Project['system']['fightDifficulty']; this.touch(); })),
      ),
      h('p', { class: 'field-hint', text: 'Actor HP, attack and defence scale the fighter lifebar, damage and resistance. Enemy stats do the same for their side.' }),
    );
  }

  /**
   * Default controls for the games this project exports.
   *
   * Two layers meet here, and the card is careful to say which is which: what
   * the maker sets becomes the project default, while whatever a player rebinds
   * in-game is their own saved preference and is never written back into the
   * project. "Clear" therefore restores the engine defaults rather than
   * touching anyone's saved controls.
   */
  private controlsCard(project: Project): HTMLElement {
    const system = project.system;
    const p1 = projectBindings(system.bindings, 1);
    const p2 = projectBindings(system.bindings, 2);
    const changed = Boolean(system.bindings?.player1 || system.bindings?.player2);
    const summary = (bindings: BindingMap, actions: typeof REBINDABLE_ACTIONS): HTMLElement =>
      h('div', { class: 'controls-list' },
        ...actions.map((action) => h('div', { class: 'controls-row' },
          h('div', { class: 'controls-action', text: ACTION_LABELS[action] }),
          h('div', { class: 'controls-keys' },
            ...(bindings[action] ?? []).map((binding) => h('span', {
              class: 'controls-chip',
              text: describeBinding(binding),
            })),
            (bindings[action] ?? []).length === 0
              ? h('span', { class: 'controls-unbound', text: 'Unbound' })
              : null,
          ),
        )),
      );

    /* The editor device listens only while the dialog is open; it exists so a
       pad press can be captured here too, not just in the exported game. */
    const device = new InputDevice({ bindings: p1 });
    const edit = (player: 1 | 2): void => {
      const current = player === 1 ? p1 : p2;
      const fallback = player === 1 ? DEFAULT_BINDINGS : DEFAULT_BINDINGS_P2;
      openControlsScreen({
        current,
        projectDefault: cloneBindings(fallback),
        /* No project id: this screen edits the project, so it must not read or
           write the player-level preference. */
        projectId: '',
        player,
        device,
        onChange: (bindings) => {
          system.bindings = {
            ...(system.bindings ?? {}),
            [player === 1 ? 'player1' : 'player2']: toBindingsData(bindings),
          };
          this.touch();
          this.mount();
        },
      });
    };

    return this.card('Default Controls',
      h('p', { class: 'field-hint', text:
        'What every player starts with. They can rebind anything in-game, and those changes stay '
        + 'on their own device.' }),
      h('div', { class: 'form-stack' },
        h('span', { class: 'field-label', text: 'Player 1' }),
        summary(p1, REBINDABLE_ACTIONS),
        h('div', { class: 'form-row' },
          button('Edit Player 1', { icon: 'gear', variant: 'ghost', small: true, onClick: () => edit(1) }),
          button('Edit Player 2', { icon: 'user', variant: 'ghost', small: true, onClick: () => edit(2) }),
        ),
        h('span', { class: 'field-label', text: 'Player 2' }),
        summary(p2, ['confirm', 'cancel', 'punchLight', 'punchHeavy', 'kickLight', 'kickHeavy', 'specialA', 'specialB']),
      ),
      h('p', { class: 'field-hint', text: changed
        ? 'This project ships custom defaults. Players who never open the controls screen get exactly these.'
        : 'This project uses the built-in defaults. Editing above stores your own.' }),
      h('div', { class: 'form-row' },
        button('Reset Both to Engine Defaults', {
          icon: 'undo', variant: 'ghost', small: true,
          disabled: !changed,
          onClick: () => {
            void (async () => {
              if (!(await confirmDialog(
                'Discard this project\'s control defaults and use the built-in ones?',
                { title: 'Reset Controls', confirmLabel: 'Reset' },
              ))) return;
              system.bindings = { player1: {}, player2: {} };
              this.touch();
              this.mount();
              toast('Controls reset to engine defaults.', 'success');
            })();
          },
        }),
      ),
    );
  }

  private audioCard(system: Project['system']): HTMLElement {
    return this.card('Music & Audio',
      h('p', { class: 'field-hint', text: 'Tracks are procedural: the runtime synthesizes a looping theme from the track name. Use names such as village, forest, ruins, snow, battle or boss.' }),
      field('Title Theme', textInput(system.titleBgm, { onInput: (v) => { system.titleBgm = v; this.touch(); } })),
      field('Battle Theme', textInput(system.battleBgm, { onInput: (v) => { system.battleBgm = v; this.touch(); } })),
      field('Victory Theme', textInput(system.victoryBgm, { onInput: (v) => { system.victoryBgm = v; this.touch(); } })),
      field('Game Over Theme', textInput(system.gameOverBgm, { onInput: (v) => { system.gameOverBgm = v; this.touch(); } })),
    );
  }

  private termsCard(project: Project): HTMLElement {
    const terms = project.system.terms;
    const fields: { key: keyof typeof terms; label: string }[] = [
      { key: 'level', label: 'Level' }, { key: 'hp', label: 'HP' }, { key: 'mp', label: 'MP' }, { key: 'tp', label: 'TP' },
      { key: 'exp', label: 'EXP' }, { key: 'gold', label: 'Gold' }, { key: 'attack', label: 'Attack' }, { key: 'defense', label: 'Defense' },
      { key: 'magic', label: 'Magic' }, { key: 'spirit', label: 'Spirit' }, { key: 'agility', label: 'Agility' }, { key: 'luck', label: 'Luck' },
      { key: 'items', label: 'Items' }, { key: 'skills', label: 'Skills' }, { key: 'equip', label: 'Equip' }, { key: 'status', label: 'Status' },
      { key: 'save', label: 'Save' }, { key: 'gameEnd', label: 'Game End' },
    ];
    return this.card('Terminology',
      h('p', { class: 'field-hint', text: 'Rename the systems of your game. These labels appear throughout the menus and battle HUD.' }),
      h('div', { class: 'form-grid-3' },
        ...fields.map(({ key, label }) => field(label, textInput(terms[key], {
          onInput: (value) => { terms[key] = value; this.touch(); },
        }))),
      ),
    );
  }

  private statsCard(project: Project): HTMLElement {
    const rows: [string, string | number][] = [
      ['Maps', project.maps.length],
      ['Common Events', project.commonEvents.length],
      ['Actors', project.actors.length],
      ['Classes', project.classes.length],
      ['Skills', project.skills.length],
      ['Items', project.items.length],
      ['Enemies', project.enemies.length],
      ['Troops', project.troops.length],
      ['Fighters', project.fighters.length],
      ['Stages', project.stages.length],
      ['Assets', project.assets.length],
      ['Switches', project.switches.length],
      ['Variables', project.variables.length],
      ['Created', new Date(project.createdAt).toLocaleDateString()],
    ];
    return this.card('Project Summary',
      h('div', null,
        ...rows.map(([label, value]) => h('div', { class: 'stat-row', style: { display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid var(--border-soft)', fontSize: '12.5px' } },
          h('span', { style: { color: 'var(--muted)' }, text: label }),
          h('span', { text: String(value) }),
        )),
      ),
      h('div', { class: 'field-hint', text: `Project ID: ${project.id}` }),
    );
  }

  private touch(): void {
    this.ctx.touch();
  }
}
