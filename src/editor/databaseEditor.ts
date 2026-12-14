/* =========================================================================
   Database editor: actors, classes, skills, items, equipment, enemies,
   troops, states, switches, variables and tilesets.
   ========================================================================= */

import {
  Actor, ClassDef, Effect, Enemy, EquipItem, EquipTrait, Item, Project,
  Skill, StateEffect, StatBlock, Troop, Tileset,
} from '../data/types';
import { deepClone, nextId } from '../util';
import {
  button, checkbox, confirmDialog, field, h, icon, iconButton, numberInput,
  openModal, selectInput, textArea, textInput,
} from '../ui';
import { EditorContext } from './context';
import {
  classMechanicsSection, classMechanicsSummary, classMovesSection, ClassDesignerServices, presetOptions,
} from './classDesigner';
import { CLASS_PRESETS, presetMechanics } from '../data/mechanics';
import { socketNotation } from '../data/classMoves';

type DbKind =
  | 'actors' | 'classes' | 'skills' | 'items' | 'weapons' | 'armors'
  | 'enemies' | 'troops' | 'states' | 'switches' | 'variables' | 'tilesets';

const KINDS: { id: DbKind; name: string; icon: string }[] = [
  { id: 'actors', name: 'Actors', icon: 'user' },
  { id: 'classes', name: 'Classes', icon: 'star' },
  { id: 'skills', name: 'Skills', icon: 'sparkles' },
  { id: 'items', name: 'Items', icon: 'database' },
  { id: 'weapons', name: 'Weapons', icon: 'sword' },
  { id: 'armors', name: 'Armor', icon: 'star' },
  { id: 'enemies', name: 'Enemies', icon: 'stop' },
  { id: 'troops', name: 'Troops', icon: 'user' },
  { id: 'states', name: 'States', icon: 'sparkles' },
  { id: 'switches', name: 'Switches', icon: 'gear' },
  { id: 'variables', name: 'Variables', icon: 'gear' },
  { id: 'tilesets', name: 'Tilesets', icon: 'grid' },
];

const STAT_KEYS: { key: keyof StatBlock; label: string }[] = [
  { key: 'mhp', label: 'Max HP' },
  { key: 'mmp', label: 'Max MP' },
  { key: 'atk', label: 'Attack' },
  { key: 'def', label: 'Defense' },
  { key: 'mat', label: 'Magic' },
  { key: 'mdf', label: 'Spirit' },
  { key: 'agi', label: 'Agility' },
  { key: 'luk', label: 'Luck' },
];

const DEFAULT_STATS: StatBlock = { mhp: 400, mmp: 40, atk: 40, def: 40, mat: 30, mdf: 30, agi: 40, luk: 30 };

export class DatabaseEditorView {
  private root: HTMLElement;
  private ctx: EditorContext;
  private kind: DbKind = 'actors';
  private selected: Partial<Record<DbKind, number>> = {};
  private entriesHost: HTMLElement | null = null;
  private detailHost: HTMLElement | null = null;
  private typeHost: HTMLElement | null = null;

  constructor(root: HTMLElement, ctx: EditorContext) {
    this.root = root;
    this.ctx = ctx;
    this.mount();
  }

  mount(): void {
    this.root.replaceChildren();
    this.root.append(
      h('div', { class: 'page-head' },
        h('div', null,
          h('h1', { class: 'page-title', text: 'Database' }),
          h('p', { class: 'page-sub', text: 'The rules of your world: who fights, what they can do, and what they carry into battle.' }),
        ),
        h('div', { class: 'page-toolbar' },
          h('span', { class: 'badge accent', text: 'Autosaved' }),
        ),
      ),
    );
    const layout = h('div', { class: 'db-layout' });
    this.typeHost = h('div', { class: 'db-types' });
    const entriesPanel = h('div', { class: 'db-entries' });
    this.entriesHost = h('div', { class: 'db-entry-list' });
    entriesPanel.append(
      h('div', { class: 'db-entries-head' },
        h('span', { text: 'Entries' }),
        iconButton('plus', 'Add entry', () => this.addEntry(), { small: true }),
      ),
      this.entriesHost,
    );
    this.detailHost = h('div', { class: 'db-detail' });
    layout.append(this.typeHost, entriesPanel, this.detailHost);
    this.root.append(layout);
    this.renderTypes();
    this.ensureSelection();
    this.renderEntries();
    this.renderDetail();
  }

  /* ------------------------------- selection ------------------------------ */

  private listFor(kind: DbKind): { id: number }[] {
    return this.ctx.project[kind] as unknown as { id: number }[];
  }

  private ensureSelection(): void {
    const list = this.listFor(this.kind);
    if (list.length === 0) { delete this.selected[this.kind]; return; }
    if (!list.some((entry) => entry.id === this.selected[this.kind])) {
      this.selected[this.kind] = list[0].id;
    }
  }

  private get selectedEntry(): { id: number } | undefined {
    const id = this.selected[this.kind];
    return this.listFor(this.kind).find((entry) => entry.id === id);
  }

  private renderTypes(): void {
    if (!this.typeHost) return;
    this.typeHost.replaceChildren();
    for (const type of KINDS) {
      const count = this.listFor(type.id).length;
      this.typeHost.append(h('button', {
        class: `db-type ${this.kind === type.id ? 'active' : ''}`,
        on: {
          click: () => {
            this.kind = type.id;
            this.ensureSelection();
            this.renderTypes();
            this.renderEntries();
            this.renderDetail();
          },
        },
      }, icon(type.icon, 14), h('span', { text: type.name }), h('span', { class: 'db-type-count', text: String(count) })));
    }
  }

  private renderEntries(): void {
    if (!this.entriesHost) return;
    this.entriesHost.replaceChildren();
    const list = this.listFor(this.kind) as unknown as { id: number; name: string }[];
    for (const entry of list) {
      this.entriesHost.append(h('div', {
        class: `db-entry ${this.selected[this.kind] === entry.id ? 'active' : ''}`,
        on: {
          click: () => {
            this.selected[this.kind] = entry.id;
            this.renderEntries();
            this.renderDetail();
          },
        },
      },
        h('span', { class: 'id-chip', text: String(entry.id) }),
        h('span', { class: 'entry-name', text: entry.name || '(unnamed)' }),
        this.kind === 'classes'
          ? h('span', { class: 'entry-sub', text: classMechanicsSummary(entry as ClassDef, this.ctx.project.fighters) })
          : null,
      ));
    }
    if (list.length === 0) {
      this.entriesHost.append(h('div', { style: { padding: '24px 12px', textAlign: 'center', color: 'var(--muted-2)', fontSize: '12px' }, text: 'Nothing here yet.' }));
    }
  }

  private touch(): void {
    this.ctx.touch();
  }

  private refreshLabels(): void {
    const active = this.selectedEntry as unknown as { id: number; name?: string } | undefined;
    if (!active) return;
    this.entriesHost?.querySelectorAll('.db-entry').forEach((node) => {
      const chip = node.querySelector('.id-chip')?.textContent;
      if (chip === String(active.id)) {
        const nameEl = node.querySelector('.entry-name');
        if (nameEl) nameEl.textContent = active.name || '(unnamed)';
      }
    });
  }

  /* --------------------------------- CRUD --------------------------------- */

  private defaultEntry(kind: DbKind): unknown {
    const project = this.ctx.project;
    const id = nextId(this.listFor(kind));
    switch (kind) {
      case 'actors':
        return {
          id, name: `Actor ${id}`, nickname: '', classId: project.classes[0]?.id ?? 1, characterId: 'hero',
          fighterId: project.fighters[0]?.id ?? '', faceAssetId: 'asset_face_hero',
          initialLevel: 1, maxLevel: 50, baseStats: { ...DEFAULT_STATS }, growth: { mhp: 30, mmp: 3, atk: 4, def: 4, mat: 2, mdf: 2, agi: 3, luk: 2 },
          equips: { weaponId: 0, armorId: 0, accessoryId: 0 }, skills: [], description: '', note: '',
        } as Actor;
      case 'classes':
        /* A new class starts with the Brawler inputs rather than nothing: an
           empty class teaches no moves at all, which reads as a bug to a maker
           who has just created one. Every slot is editable or deletable, and
           the preset buttons in the designer swap the whole set. */
        return {
          id, name: `Class ${id}`, description: '', bonusStats: {}, growthBonus: {},
          expBase: 30, expGrowth: 22, skills: [], mechanics: presetMechanics('brawler'),
        } as ClassDef;
      case 'skills':
        return {
          id, name: `Skill ${id}`, description: '', mpCost: 10, tpCost: 0, scope: 'oneEnemy', occasion: 'battle',
          kind: 'damage', power: 100, variance: 10, hitType: 'physical', element: '', effects: [{ type: 'hp', amount: -100, percent: false }],
          message: '', animation: 'flash',
        } as Skill;
      case 'items':
        return {
          id, name: `Item ${id}`, description: '', price: 50, consumable: true, occasion: 'always', scope: 'oneAlly',
          effects: [{ type: 'hp', amount: 100, percent: false }], animation: 'heal',
        } as Item;
      case 'weapons':
        return { id, name: `Weapon ${id}`, description: '', price: 100, slot: 'weapon', stats: { atk: 10 }, traits: [], animation: 'none' } as EquipItem;
      case 'armors':
        return { id, name: `Armor ${id}`, description: '', price: 100, slot: 'armor', stats: { def: 10 }, traits: [], animation: 'none' } as EquipItem;
      case 'enemies':
        return {
          id, name: `Enemy ${id}`, description: '', fighterId: project.fighters[0]?.id ?? '', level: 1,
          stats: { ...DEFAULT_STATS }, exp: 15, gold: 10, drops: [], aiDifficulty: 'normal',
        } as Enemy;
      case 'troops':
        return { id, name: `Troop ${id}`, members: [], stageId: project.system.defaultStageId, bgm: '' } as Troop;
      case 'states':
        return {
          id, name: `State ${id}`, description: '', iconColor: '#f0a23a', duration: 3,
          modifiers: {}, hpRegen: 0, mpRegen: 0, removeOnVictory: true, removeByDamage: false,
        } as StateEffect;
      case 'switches':
      case 'variables':
        return { id, name: `${kind === 'switches' ? 'Switch' : 'Variable'} ${id}` };
      case 'tilesets':
        return {
          id, name: `Tileset ${id}`, imageAssetId: project.assets.find((a) => a.type === 'image')?.id ?? '',
          tileSize: 48, columns: 8, flags: [], note: '',
        } as Tileset;
    }
  }

  private addEntry(): void {
    /* Classes get a choice of starting mechanics: a brand-new class defaulting
       to the brawler inputs would quietly make every class a shoto. */
    if (this.kind === 'classes') {
      this.openClassPresetDialog();
      return;
    }
    this.ctx.checkpoint();
    const entry = this.defaultEntry(this.kind) as { id: number };
    (this.ctx.project[this.kind] as unknown as unknown[]).push(entry);
    this.selected[this.kind] = entry.id;
    this.touch();
    this.renderTypes();
    this.renderEntries();
    this.renderDetail();
  }

  /**
   * Pick the mechanics a new class starts with.
   *
   * The preset is only a starting point - every socket stays editable and
   * deletable afterwards - but choosing it here means a maker building a
   * grappler does not first have to delete a shoto's quarter circles.
   */
  private openClassPresetDialog(): void {
    const id = nextId(this.listFor('classes'));
    let chosen = CLASS_PRESETS[0].id;
    const cards = h('div', { class: 'preset-grid' });
    const paint = (): void => {
      cards.replaceChildren();
      for (const preset of CLASS_PRESETS) {
        cards.append(h('div', {
          class: `preset-card ${chosen === preset.id ? 'active' : ''}`,
          on: { click: () => { chosen = preset.id; paint(); } },
        },
          h('div', { class: 'preset-card-head' },
            h('strong', { text: preset.name }),
            chosen === preset.id ? h('span', { class: 'badge accent', text: 'Selected' }) : null,
          ),
          h('p', { class: 'preset-card-sub', text: preset.description }),
          h('div', { class: 'class-movelist' },
            ...preset.mechanics.map((mechanic) => h('div', {
              class: 'class-movelist-line',
              text: `${mechanic.name} — ${socketNotation(mechanic) || 'button only'}`,
            })),
          ),
        ));
      }
    };
    paint();
    /* The handle is assigned before any action can run: the buttons are only
       clicked once the modal is on screen. */
    const modal = openModal({
      title: 'New Class',
      subtitle: 'Choose the inputs this class teaches. Every mechanic stays editable afterwards.',
      body: cards,
      actions: [
        button('Cancel', { variant: 'ghost', onClick: () => modal.close() }),
        button('Create Class', {
          variant: 'primary',
          onClick: () => {
            this.ctx.checkpoint();
            const preset = CLASS_PRESETS.find((candidate) => candidate.id === chosen) ?? CLASS_PRESETS[0];
            const entry: ClassDef = {
              id, name: `Class ${id}`, description: preset.description, bonusStats: {}, growthBonus: {},
              expBase: 30, expGrowth: 22, skills: [], mechanics: presetMechanics(preset.id),
            };
            this.ctx.project.classes.push(entry);
            this.selected.classes = entry.id;
            this.touch();
            this.renderTypes();
            this.renderEntries();
            this.renderDetail();
            modal.close();
          },
        }),
      ],
    });
  }

  private duplicateEntry(): void {
    const entry = this.selectedEntry;
    if (!entry) return;
    this.ctx.checkpoint();
    const copy = deepClone(entry) as Record<string, unknown>;
    copy.id = nextId(this.listFor(this.kind));
    if (typeof copy.name === 'string') copy.name = `${copy.name} Copy`;
    (this.ctx.project[this.kind] as unknown as Record<string, unknown>[]).push(copy);
    this.selected[this.kind] = copy.id as number;
    this.touch();
    this.renderTypes();
    this.renderEntries();
    this.renderDetail();
  }

  private async deleteEntry(): Promise<void> {
    const entry = this.selectedEntry as unknown as { id: number; name?: string } | undefined;
    if (!entry) return;
    if (!(await confirmDialog(`Delete “${entry.name ?? entry.id}”? References to it will fall back gracefully.`, {
      title: 'Delete Entry', confirmLabel: 'Delete', danger: true,
    }))) return;
    this.ctx.checkpoint();
    const list = this.ctx.project[this.kind] as unknown as { id: number }[];
    (this.ctx.project as unknown as Record<string, unknown>)[this.kind] = list.filter((item) => item.id !== entry.id);
    delete this.selected[this.kind];
    this.ensureSelection();
    this.touch();
    this.renderTypes();
    this.renderEntries();
    this.renderDetail();
  }

  /* -------------------------------- detail -------------------------------- */

  private renderDetail(): void {
    if (!this.detailHost) return;
    this.detailHost.replaceChildren();
    const entry = this.selectedEntry;
    if (!entry) {
      this.detailHost.append(h('div', { class: 'empty-state' },
        h('div', { class: 'empty-icon' }, icon('database', 30)),
        h('h3', { text: 'No entry selected' }),
        h('p', { text: 'Add an entry to begin shaping your game.' }),
        button('Add Entry', { icon: 'plus', variant: 'primary', onClick: () => this.addEntry() }),
      ));
      return;
    }
    const title = (entry as unknown as { name?: string }).name ?? 'Entry';
    const head = h('div', { class: 'db-detail-head' },
      h('div', null,
        h('h2', { text: title }),
        h('p', { text: `${KINDS.find((k) => k.id === this.kind)?.name ?? this.kind} · ID ${(entry as { id: number }).id}` }),
      ),
      h('div', { class: 'db-detail-actions' },
        iconButton('plus', 'Duplicate', () => this.duplicateEntry()),
        iconButton('trash', 'Delete', () => void this.deleteEntry(), { danger: true }),
      ),
    );
    this.detailHost.append(head);
    const form = h('div');
    this.detailHost.append(form);
    switch (this.kind) {
      case 'actors': this.actorForm(form, entry as Actor); break;
      case 'classes': this.classForm(form, entry as ClassDef); break;
      case 'skills': this.skillForm(form, entry as Skill); break;
      case 'items': this.itemForm(form, entry as Item); break;
      case 'weapons':
      case 'armors': this.equipForm(form, entry as EquipItem); break;
      case 'enemies': this.enemyForm(form, entry as Enemy); break;
      case 'troops': this.troopForm(form, entry as Troop); break;
      case 'states': this.stateForm(form, entry as StateEffect); break;
      case 'switches':
      case 'variables': this.namedForm(form, entry as { id: number; name: string }); break;
      case 'tilesets': this.tilesetForm(form, entry as Tileset); break;
    }
  }

  /* --------------------------------- forms -------------------------------- */

  private section(title: string, ...children: HTMLElement[]): HTMLElement {
    return h('div', { class: 'db-section' }, h('h3', { text: title }), ...children);
  }

  private nameField(entry: { name: string }): HTMLElement {
    return field('Name', textInput(entry.name, {
      onInput: (value) => { entry.name = value; this.touch(); this.refreshLabels(); },
    }));
  }

  private statGrid(target: Partial<StatBlock>, onSet?: () => void): HTMLElement {
    const grid = h('div', { class: 'form-grid' });
    for (const stat of STAT_KEYS) {
      const input = numberInput(target[stat.key] ?? 0, {
        min: 0,
        onInput: (value) => { target[stat.key] = value; this.touch(); onSet?.(); },
      });
      grid.append(field(stat.label, input));
    }
    return grid;
  }

  private actorForm(host: HTMLElement, actor: Actor): void {
    const project = this.ctx.project;
    const images = project.assets.filter((a) => a.type === 'image');
    host.append(
      this.section('Identity',
        this.nameField(actor),
        h('div', { class: 'form-grid' },
          field('Nickname', textInput(actor.nickname, { onInput: (v) => { actor.nickname = v; this.touch(); } })),
          field('Class', selectInput(actor.classId, project.classes.map((c) => ({ value: c.id, label: c.name })), (v) => { actor.classId = v; this.touch(); })),
          field('Walk Character', selectInput(actor.characterId, [
            ...['hero', 'heroine', 'villager', 'elder', 'merchant', 'guard', 'child', 'blacksmith', 'innkeeper', 'mage', 'ranger', 'monk'].map((id) => ({ value: id, label: id })),
          ], (v) => { actor.characterId = v; this.touch(); })),
          field('Fighter', selectInput(actor.fighterId, project.fighters.map((f) => ({ value: f.id, label: f.displayName })), (v) => { actor.fighterId = v; this.touch(); })),
          field('Face Image', selectInput(actor.faceAssetId ?? '', [{ value: '', label: 'Generated portrait' }, ...images.map((a) => ({ value: a.id, label: a.name }))], (v) => { actor.faceAssetId = v || undefined; this.touch(); })),
          field('Battler Image', selectInput(actor.battlerAssetId ?? '', [{ value: '', label: 'None' }, ...images.map((a) => ({ value: a.id, label: a.name }))], (v) => { actor.battlerAssetId = v || undefined; this.touch(); })),
        ),
        h('div', { class: 'form-grid' },
          field('Initial Level', numberInput(actor.initialLevel, { min: 1, max: 99, onInput: (v) => { actor.initialLevel = v; this.touch(); } })),
          field('Max Level', numberInput(actor.maxLevel, { min: 1, max: 99, onInput: (v) => { actor.maxLevel = v; this.touch(); } })),
        ),
        field('Description', textArea(actor.description, { rows: 2, onInput: (v) => { actor.description = v; this.touch(); } })),
        field('Note', textInput(actor.note, { onInput: (v) => { actor.note = v; this.touch(); } })),
      ),
      this.section('Base Stats', this.statGrid(actor.baseStats)),
      this.section('Growth per Level', this.statGrid(actor.growth)),
      this.section('Starting Equipment',
        h('div', { class: 'form-grid' },
          field('Weapon', selectInput(actor.equips.weaponId, [{ value: 0, label: 'None' }, ...project.weapons.map((w) => ({ value: w.id, label: w.name }))], (v) => { actor.equips.weaponId = v; this.touch(); })),
          field('Armor', selectInput(actor.equips.armorId, [{ value: 0, label: 'None' }, ...project.armors.filter((a) => a.slot === 'armor').map((w) => ({ value: w.id, label: w.name }))], (v) => { actor.equips.armorId = v; this.touch(); })),
          field('Accessory', selectInput(actor.equips.accessoryId, [{ value: 0, label: 'None' }, ...project.armors.filter((a) => a.slot === 'accessory').map((w) => ({ value: w.id, label: w.name }))], (v) => { actor.equips.accessoryId = v; this.touch(); })),
        ),
      ),
      this.section('Skills Learned', this.skillLevels(actor.skills)),
    );
  }

  private classForm(host: HTMLElement, cls: ClassDef): void {
    host.append(
      this.section('Identity',
        this.nameField(cls),
        field('Description', textArea(cls.description, { rows: 2, onInput: (v) => { cls.description = v; this.touch(); } })),
        h('div', { class: 'form-grid' },
          field('EXP Base', numberInput(cls.expBase, { min: 1, onInput: (v) => { cls.expBase = v; this.touch(); } })),
          field('EXP Growth', numberInput(cls.expGrowth, { min: 0, onInput: (v) => { cls.expGrowth = v; this.touch(); } })),
        ),
      ),
      this.section('Stat Bonuses', this.statGrid(cls.bonusStats)),
      this.section('Growth Bonuses', this.statGrid(cls.growthBonus)),
      this.section('Skills Learned', this.skillLevels(cls.skills)),
      /* Mechanics come last because they are the deepest decision: a maker sets
         the numbers first, then decides what the class can actually *do*.
         Both are plain sections rather than dialogs so the class reads as one
         document - what it grants, and who fills its sockets. */
      classMechanicsSection(this.designer(), cls),
      classMovesSection(this.designer(), cls),
    );
  }

  /** What the class designer needs from the editor: the project and a save. */
  private designer(): ClassDesignerServices {
    return {
      project: {
        classes: this.ctx.project.classes,
        fighters: this.ctx.project.fighters,
        actors: this.ctx.project.actors,
      },
      touch: () => this.touch(),
    };
  }

  private skillLevels(list: { level: number; skillId: number }[]): HTMLElement {
    const host = h('div', { class: 'db-embed-table' });
    const render = (): void => {
      host.replaceChildren();
      list.forEach((entry, index) => {
        host.append(h('div', { class: 'db-embed-row', style: { gridTemplateColumns: '90px 1fr 34px' } },
          numberInput(entry.level, { min: 1, max: 99, onInput: (v) => { entry.level = v; this.touch(); } }),
          selectInput(entry.skillId, this.ctx.project.skills.map((s) => ({ value: s.id, label: s.name })), (v) => { entry.skillId = v; this.touch(); }),
          iconButton('trash', 'Remove', () => { list.splice(index, 1); this.touch(); render(); }, { small: true, danger: true }),
        ));
      });
      host.append(h('div', { class: 'db-embed-add' }, button('Add Skill', {
        icon: 'plus', small: true, variant: 'subtle',
        onClick: () => {
          list.push({ level: 1, skillId: this.ctx.project.skills[0]?.id ?? 1 });
          this.touch();
          render();
        },
      })));
    };
    render();
    return host;
  }

  private skillForm(host: HTMLElement, skill: Skill): void {
    host.append(
      this.section('Identity',
        this.nameField(skill),
        field('Description', textArea(skill.description, { rows: 2, onInput: (v) => { skill.description = v; this.touch(); } })),
        h('div', { class: 'form-grid' },
          field('MP Cost', numberInput(skill.mpCost, { min: 0, onInput: (v) => { skill.mpCost = v; this.touch(); } })),
          field('TP Cost', numberInput(skill.tpCost, { min: 0, onInput: (v) => { skill.tpCost = v; this.touch(); } })),
          field('Scope', selectInput(skill.scope, [
            { value: 'oneEnemy', label: 'One enemy' }, { value: 'allEnemies', label: 'All enemies' },
            { value: 'oneAlly', label: 'One ally' }, { value: 'allAllies', label: 'All allies' },
            { value: 'user', label: 'User' }, { value: 'none', label: 'None' },
          ], (v) => { skill.scope = v as Skill['scope']; this.touch(); })),
          field('Occasion', selectInput(skill.occasion, [
            { value: 'always', label: 'Always' }, { value: 'battle', label: 'Battle only' }, { value: 'menu', label: 'Menu only' },
          ], (v) => { skill.occasion = v as Skill['occasion']; this.touch(); })),
          field('Kind', selectInput(skill.kind, [
            { value: 'damage', label: 'Damage' }, { value: 'heal', label: 'Heal' }, { value: 'revive', label: 'Revive' },
            { value: 'buff', label: 'Buff' }, { value: 'escape', label: 'Escape' }, { value: 'special', label: 'Special' },
          ], (v) => { skill.kind = v as Skill['kind']; this.touch(); })),
          field('Hit Type', selectInput(skill.hitType, [
            { value: 'physical', label: 'Physical' }, { value: 'magical', label: 'Magical' }, { value: 'none', label: 'None' },
          ], (v) => { skill.hitType = v as Skill['hitType']; this.touch(); })),
          field('Power', numberInput(skill.power, { min: 0, onInput: (v) => { skill.power = v; this.touch(); } })),
          field('Variance', numberInput(skill.variance, { min: 0, max: 100, onInput: (v) => { skill.variance = v; this.touch(); } })),
          field('Element', textInput(skill.element, { placeholder: 'fire, ice, …', onInput: (v) => { skill.element = v; this.touch(); } })),
          field('Animation', selectInput(skill.animation, ['none', 'flash', 'sparkle', 'fire', 'ice', 'thunder', 'heal'].map((v) => ({ value: v, label: v })), (v) => { skill.animation = v as Skill['animation']; this.touch(); })),
          field('Fighter Move State', numberInput(skill.fighterMoveState ?? 0, { min: 0, onInput: (v) => { skill.fighterMoveState = v || undefined; this.touch(); } }), 'Optional state ID unlocked on the fighter.'),
        ),
        field('Battle Message', textInput(skill.message, { placeholder: '{actor} uses {skill}!', onInput: (v) => { skill.message = v; this.touch(); } })),
      ),
      this.section('Effects', this.effectsTable(skill.effects)),
    );
  }

  private itemForm(host: HTMLElement, item: Item): void {
    host.append(
      this.section('Identity',
        this.nameField(item),
        field('Description', textArea(item.description, { rows: 2, onInput: (v) => { item.description = v; this.touch(); } })),
        h('div', { class: 'form-grid' },
          field('Price', numberInput(item.price, { min: 0, onInput: (v) => { item.price = v; this.touch(); } })),
          field('Scope', selectInput(item.scope, [
            { value: 'oneEnemy', label: 'One enemy' }, { value: 'allEnemies', label: 'All enemies' },
            { value: 'oneAlly', label: 'One ally' }, { value: 'allAllies', label: 'All allies' },
            { value: 'user', label: 'User' }, { value: 'none', label: 'None' },
          ], (v) => { item.scope = v as Item['scope']; this.touch(); })),
          field('Occasion', selectInput(item.occasion, [
            { value: 'always', label: 'Always' }, { value: 'battle', label: 'Battle only' }, { value: 'menu', label: 'Menu only' },
          ], (v) => { item.occasion = v as Item['occasion']; this.touch(); })),
          field('Animation', selectInput(item.animation, ['none', 'flash', 'sparkle', 'fire', 'ice', 'thunder', 'heal'].map((v) => ({ value: v, label: v })), (v) => { item.animation = v as Item['animation']; this.touch(); })),
        ),
        checkbox(item.consumable, (v) => { item.consumable = v; this.touch(); }, 'Consumable'),
      ),
      this.section('Effects', this.effectsTable(item.effects)),
    );
  }

  private equipForm(host: HTMLElement, equip: EquipItem): void {
    host.append(
      this.section('Identity',
        this.nameField(equip),
        field('Description', textArea(equip.description, { rows: 2, onInput: (v) => { equip.description = v; this.touch(); } })),
        h('div', { class: 'form-grid' },
          field('Price', numberInput(equip.price, { min: 0, onInput: (v) => { equip.price = v; this.touch(); } })),
          field('Slot', selectInput(equip.slot, [
            { value: 'weapon', label: 'Weapon' }, { value: 'armor', label: 'Armor' }, { value: 'accessory', label: 'Accessory' },
          ], (v) => { equip.slot = v as EquipItem['slot']; this.touch(); })),
          field('Animation', selectInput(equip.animation, ['none', 'flash', 'sparkle', 'fire', 'ice', 'thunder', 'heal'].map((v) => ({ value: v, label: v })), (v) => { equip.animation = v as EquipItem['animation']; this.touch(); })),
        ),
        h('div', { class: 'inline-row' },
          checkbox(Boolean(equip.twoHanded), (v) => { equip.twoHanded = v; this.touch(); }, 'Two-handed'),
          checkbox(Boolean(equip.lockParty), (v) => { equip.lockParty = v; this.touch(); }, 'Locked to party'),
        ),
      ),
      this.section('Stat Modifiers', this.statGrid(equip.stats)),
      this.section('Traits', this.traitsTable(equip.traits)),
    );
  }

  private enemyForm(host: HTMLElement, enemy: Enemy): void {
    const project = this.ctx.project;
    host.append(
      this.section('Identity',
        this.nameField(enemy),
        field('Description', textArea(enemy.description, { rows: 2, onInput: (v) => { enemy.description = v; this.touch(); } })),
        h('div', { class: 'form-grid' },
          field('Fighter', selectInput(enemy.fighterId, project.fighters.map((f) => ({ value: f.id, label: f.displayName })), (v) => { enemy.fighterId = v; this.touch(); })),
          field('Level', numberInput(enemy.level, { min: 1, max: 99, onInput: (v) => { enemy.level = v; this.touch(); } })),
          field('AI Difficulty', selectInput(enemy.aiDifficulty, [
            { value: 'easy', label: 'Easy' }, { value: 'normal', label: 'Normal' }, { value: 'hard', label: 'Hard' },
          ], (v) => { enemy.aiDifficulty = v as Enemy['aiDifficulty']; this.touch(); })),
          field('Stage Override', selectInput(enemy.stageId ?? '', [{ value: '', label: 'Use troop / map / default' }, ...project.stages.map((s) => ({ value: s.id, label: s.name }))], (v) => { enemy.stageId = v || undefined; this.touch(); })),
          field('EXP Reward', numberInput(enemy.exp, { min: 0, onInput: (v) => { enemy.exp = v; this.touch(); } })),
          field('Gold Reward', numberInput(enemy.gold, { min: 0, onInput: (v) => { enemy.gold = v; this.touch(); } })),
        ),
        field('Portrait Tint (optional)', h('input', {
          class: 'input', type: 'color', value: enemy.paletteTint ?? '#c05050',
          on: { input: (event) => { enemy.paletteTint = (event.target as HTMLInputElement).value; this.touch(); } },
        })),
      ),
      this.section('Fighting Stats', this.statGrid(enemy.stats)),
      this.section('Drops', this.dropsTable(enemy.drops)),
    );
  }

  private troopForm(host: HTMLElement, troop: Troop): void {
    const project = this.ctx.project;
    const membersHost = h('div', { class: 'db-embed-table' });
    const renderMembers = (): void => {
      membersHost.replaceChildren();
      troop.members.forEach((member, index) => {
        const enemy = project.enemies.find((e) => e.id === member.enemyId);
        membersHost.append(h('div', { class: 'db-embed-row', style: { gridTemplateColumns: '32px 1fr 70px 34px' } },
          h('span', { style: { color: 'var(--muted-2)' }, text: String(index + 1) }),
          selectInput(member.enemyId, project.enemies.map((e) => ({ value: e.id, label: e.name })), (v) => { member.enemyId = v; this.touch(); renderMembers(); }),
          h('span', { class: 'badge', text: enemy ? `Lv ${enemy.level}` : '—' }),
          iconButton('trash', 'Remove', () => { troop.members.splice(index, 1); this.touch(); renderMembers(); }, { small: true, danger: true }),
        ));
      });
      membersHost.append(h('div', { class: 'db-embed-add' }, button('Add Opponent', {
        icon: 'plus', small: true, variant: 'subtle',
        onClick: () => {
          troop.members.push({ enemyId: project.enemies[0]?.id ?? 1 });
          this.touch();
          renderMembers();
        },
      })));
    };
    renderMembers();
    host.append(
      this.section('Identity',
        this.nameField(troop),
        h('div', { class: 'form-grid' },
          field('Stage', selectInput(troop.stageId ?? '', [{ value: '', label: 'Map / default stage' }, ...project.stages.map((s) => ({ value: s.id, label: s.name }))], (v) => { troop.stageId = v || undefined; this.touch(); })),
          field('Battle Music', textInput(troop.bgm ?? '', { placeholder: 'battle', onInput: (v) => { troop.bgm = v; this.touch(); } })),
        ),
        field('Victory Text', textInput(troop.victoryText ?? '', { placeholder: 'Victory!', onInput: (v) => { troop.victoryText = v; this.touch(); } })),
        field('Defeat Text', textInput(troop.defeatText ?? '', { placeholder: 'Defeat…', onInput: (v) => { troop.defeatText = v; this.touch(); } })),
      ),
      this.section('Opponents (fought in order)', membersHost),
    );
  }

  private stateForm(host: HTMLElement, state: StateEffect): void {
    host.append(
      this.section('Identity',
        this.nameField(state),
        field('Description', textArea(state.description, { rows: 2, onInput: (v) => { state.description = v; this.touch(); } })),
        h('div', { class: 'form-grid' },
          field('Icon Color', h('input', {
            class: 'input', type: 'color', value: state.iconColor,
            on: { input: (event) => { state.iconColor = (event.target as HTMLInputElement).value; this.touch(); } },
          })),
          field('Duration (turns)', numberInput(state.duration, { min: 0, max: 99, onInput: (v) => { state.duration = v; this.touch(); } })),
          field('HP Regen / Turn', numberInput(state.hpRegen, { onInput: (v) => { state.hpRegen = v; this.touch(); } })),
          field('MP Regen / Turn', numberInput(state.mpRegen, { onInput: (v) => { state.mpRegen = v; this.touch(); } })),
        ),
        h('div', { class: 'inline-row' },
          checkbox(state.removeOnVictory, (v) => { state.removeOnVictory = v; this.touch(); }, 'Remove after victory'),
          checkbox(state.removeByDamage, (v) => { state.removeByDamage = v; this.touch(); }, 'Remove when damaged'),
        ),
      ),
      this.section('Stat Modifiers', this.statGrid(state.modifiers)),
    );
  }

  private namedForm(host: HTMLElement, entry: { id: number; name: string }): void {
    host.append(this.section('Entry', this.nameField(entry)));
  }

  private tilesetForm(host: HTMLElement, tileset: Tileset): void {
    const images = this.ctx.project.assets.filter((a) => a.type === 'image');
    host.append(
      this.section('Identity',
        this.nameField(tileset),
        h('div', { class: 'form-grid' },
          field('Image', selectInput(tileset.imageAssetId, images.map((a) => ({ value: a.id, label: a.name })), (v) => { tileset.imageAssetId = v; this.touch(); })),
          field('Tile Size', numberInput(tileset.tileSize, { min: 8, max: 128, onInput: (v) => { tileset.tileSize = v; this.touch(); } })),
          field('Columns', numberInput(tileset.columns, { min: 1, max: 32, onInput: (v) => { tileset.columns = v; this.touch(); } })),
        ),
        field('Note', textArea(tileset.note, { rows: 2, onInput: (v) => { tileset.note = v; this.touch(); } })),
      ),
      this.section('Tile Passability', this.tilesetFlags(tileset)),
    );
  }

  private tilesetFlags(tileset: Tileset): HTMLElement {
    const grid = h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(128px, 1fr))', gap: '6px' } });
    for (let index = 0; index < tileset.columns * 8; index++) {
      const flag = tileset.flags[index] ?? { passable: false, terrain: 0, ladder: false, bush: false };
      tileset.flags[index] = flag;
      grid.append(h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', border: '1px solid var(--border-soft)', borderRadius: '6px', padding: '4px 7px' } },
        h('span', { style: { fontSize: '10px', color: 'var(--muted-2)', width: '20px' }, text: String(index) }),
        checkbox(flag.passable, (v) => { flag.passable = v; this.touch(); }, 'Pass'),
        h('input', {
          class: 'input input-sm', type: 'number', value: String(flag.terrain), title: 'Terrain tag', style: { width: '48px', padding: '2px 4px' },
          on: { input: (event) => { flag.terrain = Number((event.target as HTMLInputElement).value) || 0; this.touch(); } },
        }),
      ));
    }
    return grid;
  }

  /* ------------------------------- embedded ------------------------------- */

  private effectsTable(effects: Effect[]): HTMLElement {
    const host = h('div', { class: 'db-embed-table' });
    const project = this.ctx.project;
    const defaults: Record<Effect['type'], () => Effect> = {
      hp: () => ({ type: 'hp', amount: -100, percent: false }),
      mp: () => ({ type: 'mp', amount: -20, percent: false }),
      tp: () => ({ type: 'tp', amount: 10 }),
      addState: () => ({ type: 'addState', stateId: project.states[0]?.id ?? 1, chance: 100 }),
      removeState: () => ({ type: 'removeState', stateId: project.states[0]?.id ?? 1 }),
      buff: () => ({ type: 'buff', stat: 'atk', amount: 25, duration: 3 }),
      revive: () => ({ type: 'revive', percent: 50 }),
      escape: () => ({ type: 'escape' }),
      gold: () => ({ type: 'gold', amount: 100 }),
    };
    const render = (): void => {
      host.replaceChildren();
      effects.forEach((effect, index) => {
        let detail: HTMLElement;
        switch (effect.type) {
          case 'hp':
          case 'mp': {
            detail = h('div', { class: 'inline-row' },
              numberInput(effect.amount, { onInput: (v) => { effect.amount = v; this.touch(); } }),
              checkbox(effect.percent, (v) => { effect.percent = v; this.touch(); }, 'percent'),
            );
            break;
          }
          case 'tp':
          case 'gold':
            detail = numberInput(effect.amount, { onInput: (v) => { effect.amount = v; this.touch(); } });
            break;
          case 'addState':
            detail = h('div', { class: 'inline-row' },
              selectInput(effect.stateId, project.states.map((s) => ({ value: s.id, label: s.name })), (v) => { effect.stateId = v; this.touch(); }),
              numberInput(effect.chance, { min: 0, max: 100, onInput: (v) => { effect.chance = v; this.touch(); } }),
              h('span', { style: { fontSize: '10px', color: 'var(--muted-2)' }, text: '%' }),
            );
            break;
          case 'removeState':
            detail = selectInput(effect.stateId, project.states.map((s) => ({ value: s.id, label: s.name })), (v) => { effect.stateId = v; this.touch(); });
            break;
          case 'buff':
            detail = h('div', { class: 'inline-row' },
              selectInput(effect.stat, STAT_KEYS.map((s) => ({ value: s.key, label: s.label })), (v) => { effect.stat = v; this.touch(); }),
              numberInput(effect.amount, { onInput: (v) => { effect.amount = v; this.touch(); } }),
              numberInput(effect.duration, { min: 0, onInput: (v) => { effect.duration = v; this.touch(); } }),
            );
            break;
          case 'revive':
            detail = h('div', { class: 'inline-row' },
              numberInput(effect.percent, { min: 0, max: 100, onInput: (v) => { effect.percent = v; this.touch(); } }),
              h('span', { style: { fontSize: '10px', color: 'var(--muted-2)' }, text: '% HP' }),
            );
            break;
          default:
            detail = h('span', { style: { color: 'var(--muted-2)', fontSize: '11px' }, text: 'No options' });
        }
        host.append(h('div', { class: 'db-embed-row', style: { gridTemplateColumns: '100px 1fr 34px' } },
          selectInput(effect.type, [
            { value: 'hp', label: 'HP' }, { value: 'mp', label: 'MP' }, { value: 'tp', label: 'TP' },
            { value: 'addState', label: 'Add State' }, { value: 'removeState', label: 'Remove State' },
            { value: 'buff', label: 'Buff' }, { value: 'revive', label: 'Revive' }, { value: 'escape', label: 'Escape' },
            { value: 'gold', label: 'Gold' },
          ], (value) => { effects[index] = defaults[value as Effect['type']](); this.touch(); render(); }),
          detail,
          iconButton('trash', 'Remove', () => { effects.splice(index, 1); this.touch(); render(); }, { small: true, danger: true }),
        ));
      });
      host.append(h('div', { class: 'db-embed-add' }, button('Add Effect', {
        icon: 'plus', small: true, variant: 'subtle',
        onClick: () => { effects.push(defaults.hp()); this.touch(); render(); },
      })));
    };
    render();
    return host;
  }

  private dropsTable(drops: Enemy['drops']): HTMLElement {
    const host = h('div', { class: 'db-embed-table' });
    const project = this.ctx.project;
    const render = (): void => {
      host.replaceChildren();
      drops.forEach((drop, index) => {
        const list = drop.kind === 'item' ? project.items : drop.kind === 'weapon' ? project.weapons : project.armors;
        host.append(h('div', { class: 'db-embed-row', style: { gridTemplateColumns: '100px 1fr 80px 34px' } },
          selectInput(drop.kind, [{ value: 'item', label: 'Item' }, { value: 'weapon', label: 'Weapon' }, { value: 'armor', label: 'Armor' }], (v) => { drop.kind = v as typeof drop.kind; this.touch(); render(); }),
          selectInput(drop.id, list.map((entry) => ({ value: entry.id, label: entry.name })), (v) => { drop.id = v; this.touch(); }),
          numberInput(drop.chance, { min: 0, max: 100, onInput: (v) => { drop.chance = v; this.touch(); } }),
          iconButton('trash', 'Remove', () => { drops.splice(index, 1); this.touch(); render(); }, { small: true, danger: true }),
        ));
      });
      host.append(h('div', { class: 'db-embed-add' }, button('Add Drop', {
        icon: 'plus', small: true, variant: 'subtle',
        onClick: () => { drops.push({ kind: 'item', id: project.items[0]?.id ?? 1, chance: 25 }); this.touch(); render(); },
      })));
    };
    render();
    return host;
  }

  private traitsTable(traits: EquipTrait[]): HTMLElement {
    const host = h('div', { class: 'db-embed-table' });
    const render = (): void => {
      host.replaceChildren();
      traits.forEach((trait, index) => {
        host.append(h('div', { class: 'db-embed-row', style: { gridTemplateColumns: '130px 1fr 70px 34px' } },
          selectInput(trait.type, [
            { value: 'resist', label: 'Resist Element' }, { value: 'boostElement', label: 'Boost Element' },
            { value: 'stateImmunity', label: 'State Immunity' }, { value: 'special', label: 'Special' },
          ], (v) => { trait.type = v as EquipTrait['type']; this.touch(); }),
          textInput(trait.value, { onInput: (v) => { trait.value = v; this.touch(); } }),
          numberInput(trait.amount, { onInput: (v) => { trait.amount = v; this.touch(); } }),
          iconButton('trash', 'Remove', () => { traits.splice(index, 1); this.touch(); render(); }, { small: true, danger: true }),
        ));
      });
      host.append(h('div', { class: 'db-embed-add' }, button('Add Trait', {
        icon: 'plus', small: true, variant: 'subtle',
        onClick: () => { traits.push({ type: 'resist', value: 'fire', amount: 25 }); this.touch(); render(); },
      })));
    };
    render();
    return host;
  }
}

export type { Project };

export const DATABASE_STATS = STAT_KEYS;
