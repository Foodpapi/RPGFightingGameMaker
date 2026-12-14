/* =========================================================================
   Runtime game state. Wraps a party, inventory, switches, variables and the
   player's place in the world, and translates RPG stats into fighting-game
   multipliers.
   ========================================================================= */

import {
  Actor, ActorStateSave, ClassDef, Effect, EquipItem, EquipSlot, GameMap,
  GameSave, Item, Project, Skill, StatBlock, Troop,
} from '../data/types';
import { clamp, weightedChoose } from '../util';

export interface EquipmentIds {
  weaponId: number;
  armorId: number;
  accessoryId: number;
}

export interface PartyEntry {
  actorId: number;
  level: number;
  exp: number;
  hp: number;
  mp: number;
  tp: number;
  states: { stateId: number; turns: number }[];
  equipment: EquipmentIds;
}

export interface ItemRef {
  kind: 'item' | 'weapon' | 'armor';
  id: number;
}

export interface BattleScales {
  life: number;
  attackScale: number;
  defenceScale: number;
}

const ZERO_STATS: StatBlock = { mhp: 0, mmp: 0, atk: 0, def: 0, mat: 0, mdf: 0, agi: 0, luk: 0 };

function str(id: number): string {
  return String(id);
}

export class GameSession {
  project: Project;
  party: PartyEntry[] = [];
  gold = 0;
  items: Record<string, number> = {};
  weapons: Record<string, number> = {};
  armors: Record<string, number> = {};
  switches: Record<string, boolean> = {};
  variables: Record<string, number> = {};
  selfSwitches: Record<string, boolean> = {};
  mapId = 1;
  playerX = 0;
  playerY = 0;
  playerDirection: 2 | 4 | 6 | 8 = 2;
  playtime = 0;
  encounters = 0;
  systemFlags: Record<string, number> = {};

  constructor(project: Project, save?: GameSave, startMapId?: number) {
    this.project = project;
    if (save) this.applySave(save);
    else this.newGame(startMapId);
  }

  /* -------------------------------- creation ------------------------------ */

  newGame(startMapId?: number): void {
    const system = this.project.system;
    this.party = [];
    this.items = {};
    this.weapons = {};
    this.armors = {};
    this.switches = {};
    this.variables = {};
    this.selfSwitches = {};
    this.gold = Math.max(0, system.startingGold);
    this.playtime = 0;
    this.encounters = 0;
    this.systemFlags = {};

    const ids = system.partyActorIds.length ? system.partyActorIds : this.project.actors.slice(0, 1).map((actor) => actor.id);
    for (const id of ids) {
      const actor = this.actorOf(id);
      if (!actor) continue;
      this.party.push({
        actorId: id,
        level: Math.max(1, actor.initialLevel),
        exp: 0,
        hp: 1,
        mp: 1,
        tp: 0,
        states: [],
        equipment: {
          weaponId: actor.equips.weaponId,
          armorId: actor.equips.armorId,
          accessoryId: actor.equips.accessoryId,
        },
      });
    }
    // A small starting pack makes the demo immediately playable.
    const firstHealingItem = this.project.items.find((item) =>
      item.consumable && item.effects.some((effect) => effect.type === 'hp' && effect.amount > 0));
    if (firstHealingItem) this.items[str(firstHealingItem.id)] = 2;

    const map = this.project.maps.find((entry) => entry.id === (startMapId ?? system.startMapId))
      ?? this.project.maps[0];
    this.mapId = map?.id ?? 1;
    this.playerX = clamp(system.startX, 0, Math.max(0, (map?.width ?? 1) - 1));
    this.playerY = clamp(system.startY, 0, Math.max(0, (map?.height ?? 1) - 1));
    this.playerDirection = 2;
    this.clampParty();
  }

  private clampParty(): void {
    for (const entry of this.party) {
      entry.level = Math.max(1, Math.min(this.actorOf(entry.actorId)?.maxLevel ?? 99, entry.level));
      entry.exp = Math.max(0, entry.exp);
      entry.hp = clamp(entry.hp, 0, this.maxHp(entry.actorId));
      entry.mp = clamp(entry.mp, 0, this.maxMp(entry.actorId));
      entry.tp = clamp(entry.tp, 0, 100);
    }
  }

  /* --------------------------------- lookups ------------------------------ */

  get map(): GameMap | undefined {
    return this.project.maps.find((map) => map.id === this.mapId);
  }

  actorOf(id: number): Actor | undefined {
    return this.project.actors.find((actor) => actor.id === id);
  }

  classOf(id: number): ClassDef | undefined {
    return this.project.classes.find((cls) => cls.id === id);
  }

  entryOf(actorId: number): PartyEntry | undefined {
    return this.party.find((entry) => entry.actorId === actorId);
  }

  leader(): PartyEntry | undefined {
    return this.party.find((entry) => entry.hp > 0) ?? this.party[0];
  }

  isAlive(actorId: number): boolean {
    const entry = this.entryOf(actorId);
    return Boolean(entry && entry.hp > 0);
  }

  partyMembers(): { entry: PartyEntry; actor: Actor }[] {
    return this.party
      .map((entry) => ({ entry, actor: this.actorOf(entry.actorId) }))
      .filter((pair): pair is { entry: PartyEntry; actor: Actor } => Boolean(pair.actor));
  }

  /* --------------------------------- stats -------------------------------- */

  private equipStats(entry: PartyEntry): Partial<StatBlock> {
    const stats: Partial<StatBlock> = {};
    const equip = this.findEquip('weapon', entry.equipment.weaponId)
      ?? this.findEquip('armor', entry.equipment.armorId)
      ?? this.findEquip('armor', entry.equipment.accessoryId);
    void equip;
    for (const id of [entry.equipment.weaponId, entry.equipment.armorId, entry.equipment.accessoryId]) {
      if (!id) continue;
      const item = this.project.weapons.find((weapon) => weapon.id === id)
        ?? this.project.armors.find((armor) => armor.id === id);
      if (!item) continue;
      for (const [key, value] of Object.entries(item.stats)) {
        const statKey = key as keyof StatBlock;
        stats[statKey] = (stats[statKey] ?? 0) + (value ?? 0);
      }
    }
    for (const state of entry.states) {
      const def = this.project.states.find((s) => s.id === state.stateId);
      if (!def) continue;
      for (const [key, value] of Object.entries(def.modifiers)) {
        const statKey = key as keyof StatBlock;
        stats[statKey] = (stats[statKey] ?? 0) + (value ?? 0);
      }
    }
    return stats;
  }

  stats(actorId: number): StatBlock {
    const actor = this.actorOf(actorId);
    const entry = this.entryOf(actorId);
    if (!actor || !entry) return { ...ZERO_STATS };
    const cls = this.classOf(actor.classId);
    const stats: StatBlock = { ...ZERO_STATS };
    const keys: (keyof StatBlock)[] = ['mhp', 'mmp', 'atk', 'def', 'mat', 'mdf', 'agi', 'luk'];
    const levels = Math.max(0, entry.level - 1);
    for (const key of keys) {
      let value = actor.baseStats[key] ?? 0;
      value += (cls?.bonusStats[key] ?? 0);
      value += (actor.growth[key] ?? 0) * levels;
      value += (cls?.growthBonus[key] ?? 0) * levels;
      value += (this.equipStats(entry)[key] ?? 0);
      stats[key] = Math.max(0, Math.round(value));
    }
    stats.mhp = Math.max(1, stats.mhp);
    return stats;
  }

  maxHp(actorId: number): number {
    return this.stats(actorId).mhp;
  }

  maxMp(actorId: number): number {
    return this.stats(actorId).mmp;
  }

  expToNext(actorId: number): number {
    const actor = this.actorOf(actorId);
    const entry = this.entryOf(actorId);
    if (!actor || !entry) return 1;
    const cls = this.classOf(actor.classId);
    const base = Math.max(1, cls?.expBase ?? 30);
    const growth = Math.max(1.01, cls?.expGrowth ?? 1.32);
    return Math.max(1, Math.round(base * Math.pow(growth, entry.level - 1)));
  }

  /** Add EXP to every living party member. Returns level-up messages. */
  awardExp(amount: number): string[] {
    const messages: string[] = [];
    for (const pair of this.partyMembers()) {
      if (pair.entry.hp <= 0) continue;
      if (amount <= 0) continue;
      pair.entry.exp += Math.round(amount);
      while (pair.entry.level < pair.actor.maxLevel) {
        const needed = this.expToNext(pair.actor.id);
        if (pair.entry.exp < needed) break;
        pair.entry.exp -= needed;
        const oldHp = this.maxHp(pair.actor.id);
        const oldMp = this.maxMp(pair.actor.id);
        pair.entry.level++;
        const newHp = this.maxHp(pair.actor.id);
        const newMp = this.maxMp(pair.actor.id);
        pair.entry.hp = clamp(pair.entry.hp + (newHp - oldHp), 0, newHp);
        pair.entry.mp = clamp(pair.entry.mp + (newMp - oldMp), 0, newMp);
        messages.push(`${pair.actor.name} reached level ${pair.entry.level}!`);
      }
      if (pair.entry.level >= pair.actor.maxLevel) {
        pair.entry.exp = Math.min(pair.entry.exp, 9_999_999);
      }
    }
    return messages;
  }

  skillsFor(actorId: number): Skill[] {
    const actor = this.actorOf(actorId);
    const entry = this.entryOf(actorId);
    if (!actor || !entry) return [];
    const ids = new Set<number>();
    for (const learned of actor.skills) if (learned.level <= entry.level) ids.add(learned.skillId);
    const cls = this.classOf(actor.classId);
    for (const learned of cls?.skills ?? []) if (learned.level <= entry.level) ids.add(learned.skillId);
    return [...ids]
      .map((id) => this.project.skills.find((skill) => skill.id === id))
      .filter((skill): skill is Skill => Boolean(skill));
  }

  /* ------------------------------- inventory ------------------------------ */

  countItem(kind: ItemRef['kind'], id: number): number {
    const bag = kind === 'item' ? this.items : kind === 'weapon' ? this.weapons : this.armors;
    return bag[str(id)] ?? 0;
  }

  addItem(kind: ItemRef['kind'], id: number, amount = 1): void {
    if (amount === 0) return;
    const bag = kind === 'item' ? this.items : kind === 'weapon' ? this.weapons : this.armors;
    const key = str(id);
    bag[key] = Math.max(0, (bag[key] ?? 0) + amount);
    if (bag[key] === 0) delete bag[key];
  }

  removeItem(kind: ItemRef['kind'], id: number, amount = 1): boolean {
    if (this.countItem(kind, id) < amount) return false;
    this.addItem(kind, id, -amount);
    return true;
  }

  itemOf(id: number): Item | undefined {
    return this.project.items.find((item) => item.id === id);
  }

  findEquip(kind: ItemRef['kind'], id: number): EquipItem | undefined {
    if (!id) return undefined;
    if (kind === 'weapon') return this.project.weapons.find((weapon) => weapon.id === id);
    return this.project.armors.find((armor) => armor.id === id);
  }

  equipmentOf(actorId: number, slot: EquipSlot): EquipItem | undefined {
    const entry = this.entryOf(actorId);
    if (!entry) return undefined;
    const id = slot === 'weapon' ? entry.equipment.weaponId : slot === 'armor' ? entry.equipment.armorId : entry.equipment.accessoryId;
    return this.findEquip(slot === 'weapon' ? 'weapon' : 'armor', id);
  }

  equip(actorId: number, slot: EquipSlot, itemId: number): boolean {
    const entry = this.entryOf(actorId);
    if (!entry) return false;
    const current = slot === 'weapon' ? entry.equipment.weaponId : slot === 'armor' ? entry.equipment.armorId : entry.equipment.accessoryId;
    if (current === itemId) return false;
    if (itemId !== 0) {
      const item = this.findEquip(slot === 'weapon' ? 'weapon' : 'armor', itemId);
      if (!item) return false;
      if (this.countItem(item.slot === 'weapon' ? 'weapon' : 'armor', itemId) <= 0) return false;
      if (item.slot !== slot) return false;
      this.removeItem(item.slot === 'weapon' ? 'weapon' : 'armor', itemId, 1);
    }
    if (current !== 0) {
      const old = this.findEquip(slot === 'weapon' ? 'weapon' : 'armor', current);
      if (old) this.addItem(old.slot === 'weapon' ? 'weapon' : 'armor', current, 1);
    }
    if (slot === 'weapon') entry.equipment.weaponId = itemId;
    else if (slot === 'armor') entry.equipment.armorId = itemId;
    else entry.equipment.accessoryId = itemId;
    this.clampParty();
    return true;
  }

  ownedEquipment(slot: EquipSlot): EquipItem[] {
    const list = slot === 'weapon' ? this.project.weapons : this.project.armors;
    const kind: ItemRef['kind'] = slot === 'weapon' ? 'weapon' : 'armor';
    return list.filter((item) => item.slot === slot && this.countItem(kind, item.id) > 0);
  }

  /* --------------------------------- flags -------------------------------- */

  switchValue(id: number): boolean {
    return Boolean(this.switches[str(id)]);
  }

  setSwitch(id: number, value: boolean): void {
    this.switches[str(id)] = value;
  }

  variableValue(id: number): number {
    return this.variables[str(id)] ?? 0;
  }

  setVariable(id: number, value: number): void {
    this.variables[str(id)] = Math.round(value);
  }

  selfKey(mapId: number, eventId: number, letter: string): string {
    return `${mapId}:${eventId}:${letter}`;
  }

  selfSwitch(mapId: number, eventId: number, letter: string): boolean {
    return Boolean(this.selfSwitches[this.selfKey(mapId, eventId, letter)]);
  }

  setSelfSwitch(mapId: number, eventId: number, letter: string, value: boolean): void {
    this.selfSwitches[this.selfKey(mapId, eventId, letter)] = value;
  }

  /* -------------------------------- effects ------------------------------- */

  /**
   * Apply a list of effects to an actor. Returns human-readable lines.
   * `battle` enables buffs and permits offensive effects on enemies.
   */
  applyEffects(actorId: number, effects: Effect[], opts: { battle?: boolean } = {}): string[] {
    const entry = this.entryOf(actorId);
    const actor = this.actorOf(actorId);
    if (!entry || !actor) return [];
    const lines: string[] = [];
    for (const effect of effects) {
      switch (effect.type) {
        case 'hp': {
          const max = this.maxHp(actorId);
          const delta = effect.percent ? Math.round(max * effect.amount / 100) : effect.amount;
          const before = entry.hp;
          if (entry.hp <= 0 && delta > 0) {
            entry.hp = 0;
            lines.push(`${actor.name} is unconscious.`);
            break;
          }
          entry.hp = clamp(entry.hp + delta, 0, max);
          const changed = entry.hp - before;
          if (changed > 0) lines.push(`${actor.name} recovered ${changed} ${this.project.system.terms.hp}.`);
          else if (changed < 0) lines.push(`${actor.name} took ${-changed} damage.`);
          break;
        }
        case 'mp': {
          const max = this.maxMp(actorId);
          const delta = effect.percent ? Math.round(max * effect.amount / 100) : effect.amount;
          const before = entry.mp;
          entry.mp = clamp(entry.mp + delta, 0, max);
          const changed = entry.mp - before;
          if (changed > 0) lines.push(`${actor.name} recovered ${changed} ${this.project.system.terms.mp}.`);
          else if (changed < 0) lines.push(`${actor.name} lost ${-changed} ${this.project.system.terms.mp}.`);
          break;
        }
        case 'tp': {
          const before = entry.tp;
          entry.tp = clamp(entry.tp + effect.amount, 0, 100);
          const changed = entry.tp - before;
          if (changed !== 0) lines.push(`${actor.name} gained ${changed} ${this.project.system.terms.tp}.`);
          break;
        }
        case 'addState': {
          if (Math.random() * 100 >= effect.chance) {
            lines.push(`It had no effect on ${actor.name}.`);
            break;
          }
          if (!entry.states.some((state) => state.stateId === effect.stateId)) {
            const def = this.project.states.find((state) => state.id === effect.stateId);
            entry.states.push({ stateId: effect.stateId, turns: def?.duration ?? 3 });
            if (def) lines.push(`${actor.name} is now ${def.name}.`);
          }
          break;
        }
        case 'removeState': {
          const def = this.project.states.find((state) => state.id === effect.stateId);
          const had = entry.states.some((state) => state.stateId === effect.stateId);
          entry.states = entry.states.filter((state) => state.stateId !== effect.stateId);
          if (def && had) lines.push(`${actor.name} is no longer ${def.name}.`);
          break;
        }
        case 'revive': {
          if (entry.hp > 0) break;
          entry.hp = Math.max(1, Math.round(this.maxHp(actorId) * clamp(effect.percent, 1, 100) / 100));
          lines.push(`${actor.name} returns to the fight!`);
          break;
        }
        case 'buff': {
          if (opts.battle) {
            lines.push(`${actor.name} feels a surge of power.`);
          } else {
            lines.push(`${actor.name} feels a brief surge, but it fades outside battle.`);
          }
          break;
        }
        case 'gold': {
          this.gold = Math.max(0, this.gold + effect.amount);
          lines.push(`${effect.amount >= 0 ? 'Gained' : 'Lost'} ${Math.abs(effect.amount)} ${this.project.system.currency}.`);
          break;
        }
        case 'escape': {
          lines.push('A chance to escape appears.');
          break;
        }
      }
    }
    this.clampParty();
    return lines;
  }

  recoverAll(actorId: number): void {
    const entry = this.entryOf(actorId);
    if (!entry) return;
    entry.hp = this.maxHp(actorId);
    entry.mp = this.maxMp(actorId);
    entry.states = [];
  }

  /**
   * Add or remove a party member at runtime (the `partyMember` event command).
   * A new member joins at their starting level with full HP/MP and their
   * default equipment; the party list is what saves carry, so this persists.
   */
  addPartyMember(actorId: number): boolean {
    if (this.entryOf(actorId)) return false;
    const actor = this.actorOf(actorId);
    if (!actor) return false;
    this.party.push({
      actorId,
      level: Math.max(1, actor.initialLevel),
      exp: 0,
      hp: 1,
      mp: 1,
      tp: 0,
      states: [],
      equipment: {
        weaponId: actor.equips.weaponId,
        armorId: actor.equips.armorId,
        accessoryId: actor.equips.accessoryId,
      },
    });
    const entry = this.entryOf(actorId)!;
    entry.hp = this.maxHp(actorId);
    entry.mp = this.maxMp(actorId);
    return true;
  }

  removePartyMember(actorId: number): boolean {
    const before = this.party.length;
    this.party = this.party.filter((entry) => entry.actorId !== actorId);
    return this.party.length !== before;
  }

  setPartyMember(actorId: number, join: boolean): boolean {
    return join ? this.addPartyMember(actorId) : this.removePartyMember(actorId);
  }

  recoverAllMembers(): void {
    for (const entry of this.party) this.recoverAll(entry.actorId);
  }

  /** Heal a fraction of every living member's max HP after a duel. */
  healAfterDuel(fraction: number): void {
    for (const entry of this.party) {
      if (entry.hp <= 0) continue;
      entry.hp = clamp(entry.hp + Math.round(this.maxHp(entry.actorId) * fraction), 0, this.maxHp(entry.actorId));
    }
  }

  /* -------------------------------- fighting ------------------------------ */

  fighterScales(actorId: number): BattleScales {
    const stats = this.stats(actorId);
    return {
      life: Math.round(480 + stats.mhp * 1.15),
      attackScale: clamp(stats.atk / 62, 0.4, 2.6),
      defenceScale: clamp(stats.def / 62, 0.4, 2.6),
    };
  }

  enemyScales(enemyId: number, difficulty: 'easy' | 'normal' | 'hard'): BattleScales {
    const enemy = this.project.enemies.find((entry) => entry.id === enemyId);
    if (!enemy) {
      return { life: 900, attackScale: 1, defenceScale: 1 };
    }
    const mult = difficulty === 'easy' ? 0.82 : difficulty === 'hard' ? 1.18 : 1;
    return {
      life: Math.round(420 + enemy.stats.mhp * 1.1),
      attackScale: clamp((enemy.stats.atk / 62) * mult, 0.35, 3),
      defenceScale: clamp(enemy.stats.def / 62, 0.35, 3),
    };
  }

  /* ------------------------------- encounters ----------------------------- */

  randomTroop(): Troop | null {
    const map = this.map;
    if (!map || !map.encounterEnabled) return null;
    const options = map.encounters
      .map((entry) => ({ weight: Math.max(0, entry.weight), item: this.project.troops.find((troop) => troop.id === entry.troopId) }))
      .filter((option): option is { weight: number; item: Troop } => Boolean(option.item));
    if (options.length === 0) return null;
    return weightedChoose(options) ?? options[0].item;
  }

  /* ---------------------------------- save -------------------------------- */

  toSave(slot: number): GameSave {
    const party: ActorStateSave[] = this.party.map((entry) => ({
      actorId: entry.actorId,
      level: entry.level,
      exp: entry.exp,
      hp: entry.hp,
      mp: entry.mp,
      states: entry.states.map((state) => ({ ...state })),
    }));
    return {
      version: 1,
      projectId: this.project.id,
      projectUpdatedAt: this.project.updatedAt,
      slot,
      savedAt: new Date().toISOString(),
      playtime: Math.round(this.playtime),
      mapId: this.mapId,
      playerX: this.playerX,
      playerY: this.playerY,
      playerDirection: this.playerDirection,
      gold: this.gold,
      party,
      items: { ...this.items },
      weapons: { ...this.weapons },
      armors: { ...this.armors },
      equipment: Object.fromEntries(this.party.map((entry) => [String(entry.actorId), { ...entry.equipment }])),
      switches: { ...this.switches },
      variables: { ...this.variables },
      selfSwitches: { ...this.selfSwitches },
      encounters: this.encounters,
      systemFlags: { ...this.systemFlags },
    };
  }

  applySave(save: GameSave): void {
    this.gold = save.gold;
    this.mapId = save.mapId;
    this.playerX = save.playerX;
    this.playerY = save.playerY;
    this.playerDirection = save.playerDirection;
    this.playtime = save.playtime;
    this.encounters = save.encounters;
    this.items = { ...save.items };
    this.weapons = { ...save.weapons };
    this.armors = { ...save.armors };
    this.switches = { ...save.switches };
    this.variables = { ...save.variables };
    this.selfSwitches = { ...save.selfSwitches };
    this.systemFlags = { ...save.systemFlags };
    this.party = [];
    for (const saved of save.party) {
      const actor = this.actorOf(saved.actorId);
      if (!actor) continue;
      const equipment = save.equipment?.[String(saved.actorId)] ?? actor.equips;
      this.party.push({
        actorId: saved.actorId,
        level: saved.level,
        exp: saved.exp,
        hp: saved.hp,
        mp: saved.mp,
        tp: 0,
        states: saved.states.map((state) => ({ ...state })),
        equipment: { ...equipment },
      });
    }
    const map = this.project.maps.find((entry) => entry.id === this.mapId) ?? this.project.maps[0];
    if (map) {
      this.mapId = map.id;
      this.playerX = clamp(this.playerX, 0, map.width - 1);
      this.playerY = clamp(this.playerY, 0, map.height - 1);
    }
    this.clampParty();
  }

  /* ------------------------------- utilities ------------------------------ */

  addPlaytime(seconds: number): void {
    this.playtime += Math.max(0, seconds);
  }

  formatPlaytime(): string {
    const total = Math.floor(this.playtime);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  }

  stateName(stateId: number): string {
    return this.project.states.find((state) => state.id === stateId)?.name ?? 'State';
  }
}
