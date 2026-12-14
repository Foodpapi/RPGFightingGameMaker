/* =========================================================================
   In-game pause menu (party, items, skills, equipment, save, quit) and the
   shop screen. Both are DOM overlays on the game frame.
   ========================================================================= */

import { EquipItem, EquipSlot, Item, Project, ShopGood, Skill, StatBlock } from '../data/types';
import { getFaceDataUrl } from '../data/art';
import { clamp } from '../util';
import {
  button, confirmDialog, formatRelative, h, icon, iconButton, openModal,
} from '../ui';
import { GameAudio } from './audio';
import { GameSession, PartyEntry } from './state';
import { getSaveStore } from './save';

export interface MenuHost {
  project: Project;
  session: GameSession;
  audio: GameAudio;
  toast(text: string): void;
  saveToSlot(slot: number): boolean;
  loadFromSlot(slot: number): void;
  quitToTitle(): void;
  onClose(): void;
  close(): void;
  /** Open the controls screen over the menu. */
  openControls?: () => void;
}

export interface ShopHost {
  project: Project;
  session: GameSession;
  audio: GameAudio;
  toast(text: string): void;
  close(): void;
}

type MenuTab = 'party' | 'items' | 'skills' | 'equip' | 'controls' | 'save' | 'quit';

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

export class PauseMenu {
  private host: MenuHost;
  private overlay: HTMLElement | null = null;
  private panel: HTMLElement | null = null;
  private body: HTMLElement | null = null;
  private tab: MenuTab = 'party';
  private selectedActor: number | null = null;
  private pendingItem: Item | null = null;
  private pendingSkill: { actorId: number; skill: Skill } | null = null;
  private equipActorId: number | null = null;
  private equipSlot: EquipSlot | null = null;
  private notice = '';
  /** Set once Escape has been released since the menu opened. */
  private escapeArmed = false;
  private onKeyUp: ((event: KeyboardEvent) => void) | null = null;
  private resolve: (() => void) | null = null;

  constructor(host: MenuHost) {
    this.host = host;
  }

  get project(): Project {
    return this.host.project;
  }

  get session(): GameSession {
    return this.host.session;
  }

  open(): Promise<void> {
    return new Promise((resolve) => {
      this.resolve = resolve;
      const overlay = h('div', { class: 'game-pause' });
      const panel = h('div', { class: 'pause-panel' });
      const head = h('div', { class: 'pause-head' },
        h('h2', { text: this.project.system.terms.status || 'Menu' }),
        iconButton('close', 'Close menu', () => this.close()),
      );
      const tabs = h('div', { class: 'pause-tabs' });
      for (const tab of this.tabDefs()) {
        tabs.append(h('button', {
          class: `pause-tab ${this.tab === tab.id ? 'active' : ''}`,
          on: { click: () => { this.tab = tab.id; this.pendingItem = null; this.pendingSkill = null; this.equipSlot = null; this.notice = ''; this.render(); } },
        }, tab.label));
      }
      this.body = h('div', { class: 'pause-body' });
      const foot = h('div', { class: 'pause-foot' },
        h('span', { text: 'Esc to return' }),
        h('span', { text: `${this.session.formatPlaytime()} · ${this.session.gold} ${this.project.system.currency}` }),
      );
      panel.append(head, tabs, this.body, foot);
      overlay.append(panel);
      overlay.addEventListener('keydown', (event) => event.stopPropagation());
      document.body.append(overlay);
      this.overlay = overlay;
      this.panel = panel;
      this.render();
      this.escapeArmed = false;
      this.onKeyUp = (event: KeyboardEvent): void => {
        if (event.key === 'Escape') this.escapeArmed = true;
      };
      window.addEventListener('keyup', this.onKeyUp, true);
      this.onKey = (event: KeyboardEvent): void => {
        /* A modal opened from here (the controls screen) sits above the menu in
           the DOM but not in the listener chain, and this listener is in the
           capture phase on `window` - it would fire first and close the menu
           too. Let the innermost layer handle the key. */
        if (document.querySelector('.modal-overlay')) return;
        if (event.key === 'Escape') {
          /* The press that opened the menu is still down. A player holds Escape
             a moment, and the event that opened the menu can be seen twice by
             this listener, so closing on it would make the menu flicker open
             and shut. Wait until the key has actually been let go. */
          if (!this.escapeArmed) return;
          event.preventDefault();
          event.stopPropagation();
          this.close();
        }
      };
      window.addEventListener('keydown', this.onKey, true);
    });
  }

  private onKey: ((event: KeyboardEvent) => void) | null = null;

  private tabDefs(): { id: MenuTab; label: string }[] {
    const terms = this.project.system.terms;
    return [
      { id: 'party', label: terms.status || 'Party' },
      { id: 'items', label: terms.items || 'Items' },
      { id: 'skills', label: terms.skills || 'Skills' },
      { id: 'equip', label: terms.equip || 'Equip' },
      { id: 'controls', label: 'Controls' },
      { id: 'save', label: terms.save || 'Save' },
      { id: 'quit', label: 'Quit' },
    ];
  }

  private close(): void {
    if (this.onKey) {
      window.removeEventListener('keydown', this.onKey, true);
      this.onKey = null;
    }
    if (this.onKeyUp) {
      window.removeEventListener('keyup', this.onKeyUp, true);
      this.onKeyUp = null;
    }
    this.overlay?.remove();
    this.overlay = null;
    this.panel = null;
    this.body = null;
    this.host.close();
    this.host.onClose();
    this.resolve?.();
    this.resolve = null;
  }

  private render(): void {
    if (!this.panel || !this.body) return;
    const tabs = this.panel.querySelector('.pause-tabs');
    if (tabs) {
      tabs.querySelectorAll('.pause-tab').forEach((node, index) => {
        node.classList.toggle('active', this.tabDefs()[index]?.id === this.tab);
      });
    }
    this.body.replaceChildren();
    if (this.notice) {
      this.body.append(h('div', { class: 'menu-notice', text: this.notice }));
      this.notice = '';
    }
    switch (this.tab) {
      case 'party': this.renderParty(); break;
      case 'items': this.renderItems(); break;
      case 'skills': this.renderSkills(); break;
      case 'equip': this.renderEquip(); break;
      case 'controls': this.renderControls(); break;
      case 'save': this.renderSave(); break;
      case 'quit': this.renderQuit(); break;
    }
  }

  /* --------------------------------- party -------------------------------- */

  private renderParty(): void {
    if (!this.body) return;
    if (this.selectedActor !== null) {
      this.renderActorDetail(this.selectedActor);
      return;
    }
    this.body.append(h('p', { class: 'menu-hint', text: 'Choose a companion to inspect their fighting stats and equipment.' }));
    for (const { entry, actor } of this.session.partyMembers()) {
      const stats = this.session.stats(actor.id);
      this.body.append(h('button', {
        class: 'menu-row',
        on: { click: () => { this.selectedActor = actor.id; this.render(); } },
      },
        h('span', { class: 'party-avatar' },
          h('img', { src: actor.faceAssetId ? this.assetSrc(actor.faceAssetId) ?? getFaceDataUrl(actor.characterId) : getFaceDataUrl(actor.characterId), alt: '' }),
        ),
        h('span', { class: 'party-copy' },
          h('strong', { text: actor.name }),
          h('small', { text: `Lv ${entry.level} · ${stats.mhp} ${this.project.system.terms.hp}` }),
        ),
        h('span', { class: `hp-chip ${entry.hp <= 0 ? 'down' : entry.hp < stats.mhp * 0.3 ? 'low' : ''}`, text: `${entry.hp}/${stats.mhp}` }),
        icon('chevron', 14),
      ));
    }
  }

  private renderActorDetail(actorId: number): void {
    if (!this.body) return;
    const actor = this.session.actorOf(actorId);
    const entry = this.session.entryOf(actorId);
    if (!actor || !entry) return;
    const stats = this.session.stats(actorId);
    const cls = this.session.classOf(actor.classId);
    const face = actor.faceAssetId ? this.assetSrc(actor.faceAssetId) ?? getFaceDataUrl(actor.characterId) : getFaceDataUrl(actor.characterId);
    const next = this.session.expToNext(actorId);
    this.body.append(
      h('div', { class: 'party-detail-head' },
        h('img', { src: face, alt: actor.name }),
        h('div', null,
          h('h3', { text: actor.name }),
          h('p', { text: `${cls?.name ?? 'Adventurer'} · Level ${entry.level}` }),
          h('div', { class: 'meter' },
            h('div', { class: 'meter-fill', style: { width: `${clamp(entry.hp / Math.max(1, stats.mhp) * 100, 0, 100)}%` } }),
          ),
          h('small', { text: `${entry.hp} / ${stats.mhp} ${this.project.system.terms.hp} · ${entry.mp} / ${stats.mmp} ${this.project.system.terms.mp}` }),
          h('small', { text: `${this.project.system.terms.exp}: ${entry.exp} / ${next}` }),
        ),
        button('Back', { icon: 'chevron', variant: 'ghost', small: true, onClick: () => { this.selectedActor = null; this.render(); } }),
      ),
      h('div', { class: 'db-section' },
        h('h3', { text: 'Combat Stats' }),
        h('div', { class: 'stat-grid-2' },
          ...STAT_KEYS.map((stat) => h('div', { class: 'stat-row', style: { display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderBottom: '1px solid rgba(255,255,255,0.05)' } },
            h('span', { style: { color: '#93a3bd' }, text: stat.label }),
            h('span', { text: String(stats[stat.key]) }),
          )),
        ),
      ),
      h('div', { class: 'db-section' },
        h('h3', { text: this.project.system.terms.equip || 'Equipment' }),
        ...(['weapon', 'armor', 'accessory'] as EquipSlot[]).map((slot) => {
          const item = this.session.equipmentOf(actorId, slot);
          return h('div', { class: 'stat-row', style: { display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderBottom: '1px solid rgba(255,255,255,0.05)' } },
            h('span', { style: { color: '#93a3bd', text: slot[0].toUpperCase() + slot.slice(1) } }),
            h('span', { text: item?.name ?? '—' }),
          );
        }),
        h('div', { class: 'stat-row', style: { display: 'flex', justifyContent: 'space-between', padding: '5px 0' } },
          h('span', { style: { color: '#93a3bd' }, text: 'States' }),
          h('span', { text: entry.states.length ? entry.states.map((state) => this.session.stateName(state.stateId)).join(', ') : 'None' }),
        ),
      ),
      h('div', { class: 'db-section' },
        h('h3', { text: this.project.system.terms.skills || 'Skills' }),
        ...this.session.skillsFor(actorId).map((skill) => h('div', { class: 'stat-row', style: { display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderBottom: '1px solid rgba(255,255,255,0.05)' } },
          h('span', { text: skill.name }),
          h('span', { style: { color: '#93a3bd', fontSize: '11px' }, text: `${skill.mpCost} MP · ${skill.description || skill.kind}` }),
        )),
        this.session.skillsFor(actorId).length === 0 ? h('p', { class: 'menu-hint', text: 'No skills learned yet.' }) : null,
      ),
    );
  }

  /* --------------------------------- items -------------------------------- */

  private renderItems(): void {
    if (!this.body) return;
    if (this.pendingItem) {
      this.renderItemTargets(this.pendingItem);
      return;
    }
    const items = this.project.items
      .map((item) => ({ item, count: this.session.countItem('item', item.id) }))
      .filter((entry) => entry.count > 0);
    if (items.length === 0) {
      this.body.append(h('p', { class: 'menu-hint', text: 'Your pack is empty.' }));
      return;
    }
    for (const { item, count } of items) {
      const usable = item.occasion !== 'battle';
      this.body.append(h('button', {
        class: `menu-row ${usable ? '' : 'disabled'}`,
        disabled: !usable,
        on: { click: () => { if (usable) { this.pendingItem = item; this.render(); } } },
      },
        h('span', { class: 'menu-glyph' }, icon('database', 16)),
        h('span', { class: 'party-copy' },
          h('strong', { text: `${item.name} ×${count}` }),
          h('small', { text: item.description || (usable ? 'Use outside battle.' : 'Battle item only.') }),
        ),
        h('span', { class: 'shop-price', text: `${item.price} G` }),
      ));
    }
  }

  private renderItemTargets(item: Item): void {
    if (!this.body) return;
    const needsTarget = item.scope === 'oneAlly' || item.scope === 'allAllies';
    if (!needsTarget) {
      this.useItem(item, null);
      return;
    }
    this.body.append(
      h('div', { class: 'inline-row', style: { justifyContent: 'space-between', marginBottom: '8px' } },
        h('strong', { text: `Use ${item.name} on…` }),
        button('Back', { icon: 'chevron', variant: 'ghost', small: true, onClick: () => { this.pendingItem = null; this.render(); } }),
      ),
    );
    for (const { entry, actor } of this.session.partyMembers()) {
      const stats = this.session.stats(actor.id);
      this.body.append(h('button', { class: 'menu-row', on: { click: () => this.useItem(item, actor.id) } },
        h('span', { text: actor.name }),
        h('span', { style: { color: '#93a3bd', fontSize: '11px' }, text: `${entry.hp}/${stats.mhp} HP · ${entry.mp}/${stats.mmp} MP` }),
      ));
    }
  }

  private useItem(item: Item, actorId: number | null): void {
    const targets = actorId === null
      ? item.scope === 'allAllies' ? this.session.partyMembers().map((pair) => pair.actor.id) : [this.session.leader()?.actorId].filter((id): id is number => Boolean(id))
      : [actorId];
    const lines: string[] = [];
    for (const id of targets) lines.push(...this.session.applyEffects(id, item.effects));
    if (item.consumable) this.session.removeItem('item', item.id, 1);
    this.host.audio.playSe(/heal|recover/.test(item.animation) ? 'heal' : 'item');
    this.notice = lines.slice(0, 2).join(' ') || `${item.name} was used.`;
    this.pendingItem = null;
    this.render();
    this.host.toast(this.notice);
  }

  /* --------------------------------- skills ------------------------------- */

  private renderSkills(): void {
    if (!this.body) return;
    if (this.pendingSkill) {
      this.renderSkillTargets();
      return;
    }
    const members = this.session.partyMembers();
    if (members.length === 0) {
      this.body.append(h('p', { class: 'menu-hint', text: 'No party members.' }));
      return;
    }
    if (this.equipActorId === null || !members.some((pair) => pair.actor.id === this.equipActorId)) {
      this.equipActorId = members[0].actor.id;
    }
    this.body.append(h('div', { class: 'menu-actor-strip' },
      ...members.map(({ actor }) => h('button', {
        class: `menu-actor-chip ${this.equipActorId === actor.id ? 'active' : ''}`,
        on: { click: () => { this.equipActorId = actor.id; this.render(); } },
      }, actor.name)),
    ));
    const actorId = this.equipActorId;
    const actor = this.session.actorOf(actorId);
    const entry = this.session.entryOf(actorId);
    if (!actor || !entry) return;
    const skills = this.session.skillsFor(actorId);
    if (skills.length === 0) {
      this.body.append(h('p', { class: 'menu-hint', text: `${actor.name} has not learned any skills yet.` }));
      return;
    }
    this.body.append(h('p', { class: 'menu-hint', text: `${actor.name} · ${entry.mp} / ${this.session.maxMp(actorId)} ${this.project.system.terms.mp}` }));
    for (const skill of skills) {
      const canUse = skill.occasion !== 'battle' && entry.mp >= skill.mpCost
        && (skill.kind === 'heal' || skill.kind === 'revive' || skill.kind === 'buff' || skill.kind === 'special');
      this.body.append(h('button', {
        class: `menu-row ${canUse ? '' : 'disabled'}`,
        disabled: !canUse,
        on: { click: () => { this.pendingSkill = { actorId, skill }; this.render(); } },
      },
        h('span', { class: 'menu-glyph' }, icon('sparkles', 16)),
        h('span', { class: 'party-copy' },
          h('strong', { text: skill.name }),
          h('small', { text: skill.description || (skill.occasion === 'battle' ? 'Used in battle preparation.' : `${skill.kind} skill.`) }),
        ),
        h('span', { class: 'shop-price', text: `${skill.mpCost} MP` }),
      ));
    }
  }

  private renderSkillTargets(): void {
    if (!this.body || !this.pendingSkill) return;
    const { actorId, skill } = this.pendingSkill;
    this.body.append(
      h('div', { class: 'inline-row', style: { justifyContent: 'space-between', marginBottom: '8px' } },
        h('strong', { text: `${skill.name} — choose a target` }),
        button('Back', { icon: 'chevron', variant: 'ghost', small: true, onClick: () => { this.pendingSkill = null; this.render(); } }),
      ),
    );
    this.body.append(h('button', {
      class: 'menu-row',
      on: { click: () => this.useSkill(actorId, skill, actorId) },
    }, h('span', { text: `Self` }), h('span', { style: { color: '#93a3bd', fontSize: '11px' }, text: `${this.session.entryOf(actorId)?.hp ?? 0} HP` })));
    for (const { actor } of this.session.partyMembers()) {
      if (actor.id === actorId) continue;
      this.body.append(h('button', { class: 'menu-row', on: { click: () => this.useSkill(actorId, skill, actor.id) } },
        h('span', { text: actor.name }),
      ));
    }
  }

  private useSkill(userId: number, skill: Skill, targetId: number): void {
    const entry = this.session.entryOf(userId);
    if (!entry || entry.mp < skill.mpCost) {
      this.host.toast('Not enough MP.');
      return;
    }
    entry.mp -= skill.mpCost;
    const lines = this.session.applyEffects(targetId, skill.effects, { battle: false });
    this.host.audio.playSe(skill.animation === 'none' ? 'sparkle' : skill.animation);
    this.notice = lines.slice(0, 2).join(' ') || `${skill.name} was used.`;
    this.pendingSkill = null;
    this.render();
    this.host.toast(this.notice);
  }

  /* --------------------------------- equip -------------------------------- */

  private renderEquip(): void {
    if (!this.body) return;
    const members = this.session.partyMembers();
    if (members.length === 0) return;
    if (this.equipActorId === null || !members.some((pair) => pair.actor.id === this.equipActorId)) {
      this.equipActorId = members[0].actor.id;
    }
    const actorId = this.equipActorId;
    this.body.append(h('div', { class: 'menu-actor-strip' },
      ...members.map(({ actor }) => h('button', {
        class: `menu-actor-chip ${actorId === actor.id ? 'active' : ''}`,
        on: { click: () => { this.equipActorId = actor.id; this.equipSlot = null; this.render(); } },
      }, actor.name)),
    ));
    const slots: { slot: EquipSlot; label: string }[] = [
      { slot: 'weapon', label: 'Weapon' },
      { slot: 'armor', label: 'Armor' },
      { slot: 'accessory', label: 'Accessory' },
    ];
    if (!this.equipSlot) {
      for (const slot of slots) {
        const item = this.session.equipmentOf(actorId, slot.slot);
        this.body.append(h('button', { class: 'menu-row', on: { click: () => { this.equipSlot = slot.slot; this.render(); } } },
          h('span', { class: 'party-copy' },
            h('strong', { text: slot.label }),
            h('small', { text: item?.name ?? 'Empty' }),
          ),
          h('span', { style: { color: '#93a3bd', fontSize: '11px' }, text: item ? this.statSummary(item) : '—' }),
          icon('chevron', 14),
        ));
      }
      return;
    }
    const slot = this.equipSlot;
    this.body.append(
      h('div', { class: 'inline-row', style: { justifyContent: 'space-between', marginBottom: '8px' } },
        h('strong', { text: slot[0].toUpperCase() + slot.slice(1) }),
        button('Back', { icon: 'chevron', variant: 'ghost', small: true, onClick: () => { this.equipSlot = null; this.render(); } }),
      ),
    );
    this.body.append(h('button', { class: 'menu-row', on: { click: () => { this.session.equip(actorId, slot, 0); this.host.audio.playSe('equip'); this.render(); } } },
      h('span', { text: 'Remove equipment' }),
    ));
    const owned = this.session.ownedEquipment(slot);
    if (owned.length === 0) this.body.append(h('p', { class: 'menu-hint', text: 'No spare equipment in the pack.' }));
    for (const item of owned) {
      this.body.append(h('button', {
        class: 'menu-row',
        on: {
          click: () => {
            const ok = this.session.equip(actorId, slot, item.id);
            this.host.audio.playSe(ok ? 'equip' : 'buzz');
            if (ok) this.equipSlot = null;
            this.render();
          },
        },
      },
        h('span', { class: 'party-copy' }, h('strong', { text: item.name }), h('small', { text: item.description || 'Equipment' })),
        h('span', { style: { color: '#93a3bd', fontSize: '11px' }, text: this.statSummary(item) }),
      ));
    }
  }

  /* ---------------------------------- save -------------------------------- */

  private renderSave(): void {
    if (!this.body) return;
    const store = getSaveStore();
    const saves = store.list(this.project.id);
    this.body.append(h('p', { class: 'menu-hint', text: this.project.system.saveEnabled ? 'Choose a slot to record your journey.' : 'Saving is disabled in this project.' }));
    const body = this.body;
    saves.forEach((save, index) => {
      const slot = index + 1;
      body.append(h('div', { class: 'save-slot', style: { marginBottom: '8px' } },
        h('div', { class: 'slot-no', text: String(slot) }),
        h('div', { class: 'slot-meta' },
          h('strong', { text: save ? `${this.project.name}` : 'Empty Slot' }),
          h('span', { text: save ? `${save.savedAt ? formatRelative(save.savedAt) : ''} · ${formatPlaytime(save.playtime)} · Lv ${save.party[0]?.level ?? 1}` : 'No data' }),
        ),
        button('Save', {
          icon: 'save', small: true, variant: 'ghost',
          disabled: !this.project.system.saveEnabled,
          onClick: () => {
            if (!this.host.saveToSlot(slot)) {
              this.host.toast('Could not write the save slot.');
              return;
            }
            this.host.audio.playSe('save');
            this.notice = `Saved to slot ${slot}.`;
            this.render();
          },
        }),
        save ? button('Load', {
          small: true, variant: 'ghost',
          onClick: () => {
            void (async () => {
              if (!(await confirmDialog('Load this save? Unsaved progress will be lost.', { title: 'Load Game', confirmLabel: 'Load' }))) return;
              this.host.loadFromSlot(slot);
              this.close();
            })();
          },
        }) : null,
      ));
    });
  }

  /* ---------------------------------- quit -------------------------------- */

  private renderControls(): void {
    if (!this.body) return;
    this.body.append(
      h('p', { class: 'menu-hint', text:
        'Rebind anything you like - including a controller. Changes apply straight away and are '
        + 'remembered for this game on this device.' }),
      h('div', { class: 'menu-list' },
        button('Change Controls', {
          icon: 'grid',
          variant: 'primary',
          onClick: () => this.host.openControls?.(),
        }),
      ),
    );
  }

  private renderQuit(): void {
    if (!this.body) return;
    this.body.append(
      h('p', { class: 'menu-hint', text: 'Your journey is saved automatically? No — use a save slot before leaving.' }),
      h('div', { class: 'menu-list' },
        button('Return to Game', { icon: 'play', variant: 'primary', onClick: () => this.close() }),
        button('Back to Title', {
          icon: 'undo', variant: 'ghost',
          onClick: () => {
            void (async () => {
              if (!(await confirmDialog('Return to the title screen? Unsaved progress will be lost.', { title: 'Return to Title', confirmLabel: 'Return' }))) return;
              this.close();
              this.host.quitToTitle();
            })();
          },
        }),
      ),
    );
  }

  /* -------------------------------- helpers ------------------------------- */

  private assetSrc(assetId: string): string | null {
    return this.project.assets.find((asset) => asset.id === assetId)?.dataUrl ?? null;
  }

  private statSummary(item: EquipItem): string {
    return Object.entries(item.stats)
      .filter(([, value]) => value)
      .map(([key, value]) => `${abbrevStat(key)}${value! >= 0 ? '+' : ''}${value}`)
      .join(' ') || '—';
  }
}

function abbrevStat(key: string): string {
  const map: Record<string, string> = { mhp: 'HP', mmp: 'MP', atk: 'ATK', def: 'DEF', mat: 'MAG', mdf: 'SPR', agi: 'AGI', luk: 'LUK' };
  return map[key] ?? key.toUpperCase();
}

function formatPlaytime(seconds: number): string {
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/* ================================== shop ================================= */

export function openShop(host: ShopHost, goods: ShopGood[], purchaseOnly: boolean): Promise<void> {
  return new Promise((resolve) => {
    let mode: 'buy' | 'sell' = 'buy';
    let notice = '';
    const overlay = h('div', { class: 'game-pause' });
    const body = h('div', { class: 'pause-body' });
    const goldLabel = h('span', { text: '' });
    const panel = h('div', { class: 'pause-panel' });
    const tabs = h('div', { class: 'pause-tabs' });

    const finish = (): void => {
      window.removeEventListener('keydown', onKey, true);
      overlay.remove();
      host.close();
      resolve();
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish();
      }
    };
    const priceOf = (kind: ShopGood['kind'], id: number, override?: number): number => {
      if (override !== undefined) return override;
      if (kind === 'item') return host.project.items.find((item) => item.id === id)?.price ?? 0;
      if (kind === 'weapon') return host.project.weapons.find((item) => item.id === id)?.price ?? 0;
      return host.project.armors.find((item) => item.id === id)?.price ?? 0;
    };
    const nameOf = (kind: ShopGood['kind'], id: number): string => {
      if (kind === 'item') return host.project.items.find((item) => item.id === id)?.name ?? 'Item';
      if (kind === 'weapon') return host.project.weapons.find((item) => item.id === id)?.name ?? 'Weapon';
      return host.project.armors.find((item) => item.id === id)?.name ?? 'Armor';
    };

    const render = (): void => {
      goldLabel.textContent = `${host.session.gold} ${host.project.system.currency}`;
      tabs.replaceChildren(
        h('button', { class: `pause-tab ${mode === 'buy' ? 'active' : ''}`, on: { click: () => { mode = 'buy'; render(); } } }, 'Buy'),
        ...(purchaseOnly ? [] : [h('button', { class: `pause-tab ${mode === 'sell' ? 'active' : ''}`, on: { click: () => { mode = 'sell'; render(); } } }, 'Sell')]),
      );
      body.replaceChildren();
      if (notice) body.append(h('div', { class: 'menu-notice', text: notice }));
      if (mode === 'buy') {
        if (goods.length === 0) body.append(h('p', { class: 'menu-hint', text: 'Nothing for sale.' }));
        for (const good of goods) {
          const price = priceOf(good.kind, good.id, good.priceOverride);
          body.append(h('button', {
            class: 'menu-row',
            on: {
              click: () => {
                if (host.session.gold < price) {
                  host.audio.playSe('buzz');
                  notice = 'Not enough gold.';
                  render();
                  return;
                }
                host.session.gold -= price;
                host.session.addItem(good.kind, good.id, 1);
                host.audio.playSe('buy');
                notice = `Bought ${nameOf(good.kind, good.id)}.`;
                render();
              },
            },
          },
            h('span', { class: 'party-copy' },
              h('strong', { text: nameOf(good.kind, good.id) }),
              h('small', { text: good.kind === 'item' ? 'Item' : good.kind === 'weapon' ? 'Weapon' : 'Armor' }),
            ),
            h('span', { class: 'shop-price', text: `${price} G` }),
          ));
        }
      } else {
        const entries: { kind: ShopGood['kind']; id: number; count: number }[] = [];
        for (const [key, count] of Object.entries(host.session.items)) {
          if (count > 0) entries.push({ kind: 'item', id: Number(key), count });
        }
        for (const [key, count] of Object.entries(host.session.weapons)) {
          if (count > 0) entries.push({ kind: 'weapon', id: Number(key), count });
        }
        for (const [key, count] of Object.entries(host.session.armors)) {
          if (count > 0) entries.push({ kind: 'armor', id: Number(key), count });
        }
        if (entries.length === 0) body.append(h('p', { class: 'menu-hint', text: 'Nothing to sell.' }));
        for (const entry of entries) {
          const sell = Math.max(1, Math.floor(priceOf(entry.kind, entry.id) / 2));
          body.append(h('button', {
            class: 'menu-row',
            on: {
              click: () => {
                host.session.removeItem(entry.kind, entry.id, 1);
                host.session.gold += sell;
                host.audio.playSe('buy');
                notice = `Sold ${nameOf(entry.kind, entry.id)} for ${sell} G.`;
                render();
              },
            },
          },
            h('span', { class: 'party-copy' },
              h('strong', { text: `${nameOf(entry.kind, entry.id)} ×${entry.count}` }),
              h('small', { text: entry.kind }),
            ),
            h('span', { class: 'shop-price', text: `${sell} G` }),
          ));
        }
      }
    };

    const head = h('div', { class: 'pause-head' },
      h('h2', { text: 'Market' }),
      h('div', { class: 'inline-row' }, goldLabel, iconButton('close', 'Leave shop', () => finish())),
    );
    panel.append(head, tabs, body, h('div', { class: 'pause-foot' }, h('span', { text: 'Click an entry to trade. Escape leaves.' })));
    overlay.append(panel);
    document.body.append(overlay);
    window.addEventListener('keydown', onKey, true);
    render();
    host.audio.playSe('cursor');
    void openModal;
  });
}
