/* =========================================================================
   Project factory. Builds the default/demo game: maps, database, fighters,
   stages, assets and a complete playable quest line.
   ========================================================================= */

import {
  DEFAULT_FLOOR_LINE, DEFAULT_STAGE_ZOOM, getBuiltinStage, getFaceDataUrl,
  getTilesetForTheme, makeTitleBackground, T,
} from './art';
import {
  Actor, Asset, ClassDef, Command, CommonEvent, Enemy, EquipItem, EventPage,
  Fighter, FightStage, GameMap, Item, MapEvent, PageGraphic, Project, ShopGood,
  Skill, StateEffect, SystemData, Terms, Tileset, Troop,
} from './types';
import { mechanicKeyFor, presetMechanics } from './mechanics';
import { createNativeFighter } from '../fight/nativeArt';
import { uid } from '../util';

/* ------------------------------- helpers -------------------------------- */

const now = (): string => new Date().toISOString();

function baseTerms(): Terms {
  return {
    level: 'Level', hp: 'HP', mp: 'MP', tp: 'TP', exp: 'EXP', gold: 'Gold',
    attack: 'Attack', defense: 'Defense', magic: 'Magic', spirit: 'Spirit',
    agility: 'Agility', luck: 'Luck', items: 'Items', skills: 'Skills',
    equip: 'Equip', status: 'Status', save: 'Save', gameEnd: 'The End',
  };
}

function blankLayer(width: number, height: number, fill = 0): number[][] {
  return Array.from({ length: height }, () => Array<number>(width).fill(fill));
}

function paint(layer: number[][], x: number, y: number, tile: number): void {
  if (y < 0 || y >= layer.length || x < 0 || x >= layer[0].length) return;
  layer[y][x] = tile + 1;
}

function fillRect(layer: number[][], x: number, y: number, w: number, h: number, tile: number): void {
  for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) paint(layer, xx, yy, tile);
}

function borderTrees(layer: number[][], width: number, height: number, openings: [number, number][] = []): void {
  const open = new Set(openings.map(([x, y]) => `${x},${y}`));
  for (let x = 0; x < width; x++) {
    if (!open.has(`${x},0`)) paint(layer, x, 0, T.tree);
    if (!open.has(`${x},${height - 1}`)) paint(layer, x, height - 1, T.tree);
  }
  for (let y = 0; y < height; y++) {
    if (!open.has(`0,${y}`)) paint(layer, 0, y, T.tree);
    if (!open.has(`${width - 1},${y}`)) paint(layer, width - 1, y, T.tree);
  }
}

function building(layer: number[][], x: number, y: number, w: number, h: number, door = true): void {
  fillRect(layer, x, y, w, 2, T.roof);
  fillRect(layer, x, y + 1, w, 1, T.roofDark);
  for (let yy = y + 2; yy < y + h; yy++) fillRect(layer, x, yy, w, 1, T.wall);
  // foundation line
  fillRect(layer, x, y + h - 1, w, 1, T.wallTop);
  if (door) paint(layer, x + Math.floor(w / 2), y + h - 1, T.door);
  paint(layer, x + 1, y + 2, T.window);
  paint(layer, x + w - 2, y + 2, T.window);
}

function text(speaker: string, body: string, extra: Partial<Extract<Command, { type: 'text' }>> = {}): Command {
  return { type: 'text', text: body, speaker, position: 'bottom', windowStyle: 'normal', ...extra };
}

function graphic(characterId: string, direction: 2 | 4 | 6 | 8 = 2): PageGraphic {
  return { type: 'character', characterId, index: 0, direction, pattern: 0, opacity: 255 };
}

function tileGraphic(tileId: number): PageGraphic {
  return { type: 'tile', tileId, index: 0, direction: 2, pattern: 0, opacity: 255 };
}

function blankGraphic(): PageGraphic {
  return { type: 'none', index: 0, direction: 2, pattern: 0, opacity: 255 };
}

function page(commands: Command[], options: Partial<EventPage> = {}): EventPage {
  return {
    conditions: {},
    graphic: blankGraphic(),
    trigger: 'action',
    priority: 'same',
    movement: { type: 'fixed', speed: 3, frequency: 3, route: [], repeat: false, skippable: false, wait: false },
    flags: { through: false, directionFix: false, walkAnime: true, stepAnime: false, alwaysOnTop: false },
    commands,
    ...options,
  };
}

function mapEvent(id: number, name: string, x: number, y: number, pages: EventPage[]): MapEvent {
  return { id, name, x, y, pages };
}

function transfer(mapId: number, x: number, y: number, direction: 2 | 4 | 6 | 8 = 8): Command {
  return { type: 'transfer', mapId, x, y, direction, fade: true };
}

function chance(percent: number): number {
  return percent;
}

/* ------------------------------ database -------------------------------- */

function makeAssets(): Asset[] {
  const assets: Asset[] = [];
  for (const theme of ['verdant', 'town', 'dungeon', 'snow']) {
    const tileset = getTilesetForTheme(theme);
    assets.push({
      id: `asset_tiles_${theme}`,
      name: `${theme[0].toUpperCase()}${theme.slice(1)} Tiles`,
      type: 'image',
      dataUrl: tileset.src,
      createdAt: now(),
    });
  }
  const faces: [string, string][] = [
    ['hero', 'Ari'], ['mage', 'Mira'], ['knight', 'Cade'],
    ['cleric', 'Sera'], ['villager', 'Villager'], ['merchant', 'Merchant'],
    ['elder', 'Elder'], ['guard', 'Guard'], ['ninja', 'Fenn'],
  ];
  for (const [characterId, name] of faces) {
    assets.push({
      id: `asset_face_${characterId}`,
      name: `${name} Portrait`,
      type: 'image',
      dataUrl: getFaceDataUrl(characterId),
      width: 192,
      height: 192,
      createdAt: now(),
    });
  }
  return assets;
}

function makeTilesets(): Tileset[] {
  const themes = ['verdant', 'town', 'dungeon', 'snow'];
  return themes.map((theme, index) => {
    const { flags } = getTilesetForTheme(theme);
    return {
      id: index + 1,
      name: theme[0].toUpperCase() + theme.slice(1),
      imageAssetId: `asset_tiles_${theme}`,
      tileSize: 48,
      columns: 8,
      flags,
      note: '',
    };
  });
}

function makeClasses(): ClassDef[] {
  return [
    {
      id: 1, name: 'Vanguard', description: 'Balanced frontline fighter with reliable damage.',
      bonusStats: { mhp: 120, mmp: 10, atk: 12, def: 12, agi: 8 },
      growthBonus: { mhp: 26, atk: 2.6, def: 2.2, agi: 1.2 },
      expBase: 30, expGrowth: 1.32,
      skills: [{ level: 1, skillId: 3 }, { level: 6, skillId: 6 }],
      // Shoto fundamentals: fireball, rising uppercut, spinning kick.
      mechanics: presetMechanics('brawler'),
    },
    {
      id: 2, name: 'Arcanist', description: 'Fragile spellcaster with powerful magic.',
      bonusStats: { mhp: 60, mmp: 90, mat: 18, mdf: 14, agi: 6 },
      growthBonus: { mhp: 12, mmp: 16, mat: 3.4, mdf: 2.4 },
      expBase: 34, expGrowth: 1.35,
      skills: [{ level: 1, skillId: 1 }, { level: 3, skillId: 2 }, { level: 8, skillId: 7 }],
      // A caster speaks quarter circles and charges; what each socket fires is
      // the character's business, not the class's.
      mechanics: presetMechanics('caster'),
    },
    {
      id: 3, name: 'Sentinel', description: 'Armored knight that weathers punishment.',
      bonusStats: { mhp: 170, atk: 14, def: 20, agi: 2 },
      growthBonus: { mhp: 34, atk: 2.8, def: 3.4 },
      expBase: 38, expGrowth: 1.34,
      skills: [{ level: 1, skillId: 4 }, { level: 5, skillId: 6 }],
      // Patient spacing: everything is held, then released.
      mechanics: presetMechanics('charge'),
    },
    {
      id: 4, name: 'Luminary', description: 'Healer whose light mends wounds and wards allies.',
      bonusStats: { mhp: 80, mmp: 70, mat: 10, mdf: 18, agi: 5 },
      growthBonus: { mhp: 16, mmp: 12, mat: 2, mdf: 3 },
      expBase: 32, expGrowth: 1.33,
      skills: [{ level: 1, skillId: 2 }, { level: 4, skillId: 5 }, { level: 9, skillId: 8 }],
      // A grappler is built around full circles that end in a throw.
      mechanics: presetMechanics('grappler'),
    },
  ];
}

function makeSkills(): Skill[] {
  const base = {
    iconAssetId: undefined,
    occasion: 'always' as const,
    variance: 12,
    hitType: 'magical' as const,
    element: '',
    effects: [] as Skill['effects'],
    animation: 'none' as const,
  };
  return [
    {
      ...base, id: 1, name: 'Fireball', description: 'Calls down a searing orb of flame.',
      mpCost: 6, tpCost: 0, scope: 'oneEnemy', kind: 'damage', power: 150,
      hitType: 'magical', element: 'fire', animation: 'fire', message: 'casts Fireball!',
      effects: [{ type: 'addState', stateId: 2, chance: 30 }],
    },
    {
      ...base, id: 2, name: 'Mend', description: 'Restores a light wound with gentle light.',
      mpCost: 5, tpCost: 0, scope: 'oneAlly', kind: 'heal', power: 220,
      hitType: 'none', animation: 'heal', message: 'channels Mend.',
      effects: [],
    },
    {
      ...base, id: 3, name: 'Power Strike', description: 'A heavy blow that rattles the target.',
      mpCost: 3, tpCost: 0, scope: 'oneEnemy', kind: 'damage', power: 180,
      hitType: 'physical', animation: 'flash', message: 'delivers a Power Strike!',
      effects: [{ type: 'buff', stat: 'def', amount: -20, duration: 3 }],
    },
    {
      ...base, id: 4, name: 'Bulwark', description: 'Braces for impact, raising defense.',
      mpCost: 2, tpCost: 0, scope: 'user', kind: 'buff', power: 0,
      hitType: 'none', animation: 'sparkle', message: 'raises a Bulwark.',
      effects: [{ type: 'buff', stat: 'def', amount: 35, duration: 4 }],
    },
    {
      ...base, id: 5, name: 'Blessing', description: 'Bathes the party in restorative light.',
      mpCost: 12, tpCost: 0, scope: 'allAllies', kind: 'heal', power: 140,
      hitType: 'none', animation: 'heal', message: 'invokes a Blessing.',
      effects: [],
    },
    {
      ...base, id: 6, name: 'Rally', description: 'A rousing shout that sharpens attack.',
      mpCost: 4, tpCost: 0, scope: 'allAllies', kind: 'buff', power: 0,
      hitType: 'none', animation: 'sparkle', message: 'sounds the Rally!',
      effects: [{ type: 'buff', stat: 'atk', amount: 20, duration: 4 }],
    },
    {
      ...base, id: 7, name: 'Cinder Storm', description: 'A whirl of embers scours the foe.',
      mpCost: 16, tpCost: 0, scope: 'oneEnemy', kind: 'damage', power: 290,
      hitType: 'magical', element: 'fire', animation: 'fire', message: 'unleashes the Cinder Storm!',
      effects: [{ type: 'addState', stateId: 2, chance: 60 }],
    },
    {
      ...base, id: 8, name: 'Radiant Ward', description: 'A shield of light that turns away harm.',
      mpCost: 10, tpCost: 0, scope: 'allAllies', kind: 'buff', power: 0,
      hitType: 'none', animation: 'sparkle', message: 'weaves a Radiant Ward.',
      effects: [{ type: 'buff', stat: 'mdf', amount: 30, duration: 5 }],
    },
  ];
}

function makeItems(): Item[] {
  return [
    {
      id: 1, name: 'Potion', description: 'Restores 150 HP to one ally.', price: 50,
      consumable: true, occasion: 'always', scope: 'oneAlly',
      effects: [{ type: 'hp', amount: 150, percent: false }], animation: 'heal',
    },
    {
      id: 2, name: 'Hi-Potion', description: 'Restores 500 HP to one ally.', price: 180,
      consumable: true, occasion: 'always', scope: 'oneAlly',
      effects: [{ type: 'hp', amount: 500, percent: false }], animation: 'heal',
    },
    {
      id: 3, name: 'Healing Herb', description: 'A bitter herb that restores 60 HP.', price: 20,
      consumable: true, occasion: 'always', scope: 'oneAlly',
      effects: [{ type: 'hp', amount: 60, percent: false }], animation: 'heal',
    },
    {
      id: 4, name: 'Mana Tonic', description: 'Restores 40 MP to one ally.', price: 90,
      consumable: true, occasion: 'always', scope: 'oneAlly',
      effects: [{ type: 'mp', amount: 40, percent: false }], animation: 'sparkle',
    },
    {
      id: 5, name: 'Antidote', description: 'Cures poison and burn.', price: 40,
      consumable: true, occasion: 'always', scope: 'oneAlly',
      effects: [{ type: 'removeState', stateId: 1 }, { type: 'removeState', stateId: 2 }], animation: 'sparkle',
    },
    {
      id: 6, name: 'Smoke Bomb', description: 'Allows escape from a fight.', price: 120,
      consumable: true, occasion: 'always', scope: 'user',
      effects: [{ type: 'escape' }], animation: 'flash',
    },
  ];
}

function makeWeapons(): EquipItem[] {
  return [
    {
      id: 1, name: 'Bronze Sword', description: 'A dependable village-forged blade.', price: 120,
      slot: 'weapon', stats: { atk: 14 }, traits: [], animation: 'flash',
    },
    {
      id: 2, name: 'Iron Blade', description: 'Sharper, heavier, and built to last.', price: 340,
      slot: 'weapon', stats: { atk: 32 }, traits: [], animation: 'flash',
    },
    {
      id: 3, name: 'Oak Staff', description: 'Focuses a mage\'s mana.', price: 150,
      slot: 'weapon', stats: { mat: 16, mmp: 10 }, traits: [], animation: 'sparkle',
    },
    {
      id: 4, name: 'Emberfang', description: 'A relic blade that smoulders in the hand.', price: 900,
      slot: 'weapon', stats: { atk: 52, mat: 8 }, traits: [{ type: 'boostElement', value: 'fire', amount: 15 }], animation: 'fire',
    },
  ];
}

function makeArmors(): EquipItem[] {
  return [
    {
      id: 5, name: 'Traveler\'s Vest', description: 'Light padding for long roads.', price: 100,
      slot: 'armor', stats: { def: 10, mdf: 6 }, traits: [], animation: 'none',
    },
    {
      id: 6, name: 'Chain Mail', description: 'Interlocked steel rings.', price: 300,
      slot: 'armor', stats: { def: 26, mdf: 10 }, traits: [], animation: 'none',
    },
    {
      id: 7, name: 'Mage Robe', description: 'Woven with warding threads.', price: 220,
      slot: 'armor', stats: { def: 8, mdf: 24 }, traits: [], animation: 'none',
    },
    {
      id: 8, name: 'Knight\'s Plate', description: 'Heavy plate bearing the old sigil.', price: 720,
      slot: 'armor', stats: { def: 42, mdf: 18 }, traits: [{ type: 'resist', value: 'physical', amount: 10 }], animation: 'none',
    },
    {
      id: 9, name: 'Lucky Charm', description: 'A small trinket that tips the scales.', price: 260,
      slot: 'accessory', stats: { luk: 15, agi: 6 }, traits: [], animation: 'sparkle',
    },
  ];
}

function makeStates(): StateEffect[] {
  return [
    {
      id: 1, name: 'Poison', description: 'Loses HP each turn.', iconColor: '#7fbf5f',
      duration: 5, modifiers: { agi: -10 }, hpRegen: -20, mpRegen: 0,
      removeOnVictory: true, removeByDamage: false,
    },
    {
      id: 2, name: 'Burn', description: 'Seared flesh saps vitality.', iconColor: '#ee7b3c',
      duration: 3, modifiers: { atk: -10 }, hpRegen: -35, mpRegen: 0,
      removeOnVictory: true, removeByDamage: false,
    },
    {
      id: 3, name: 'Regen', description: 'Slowly recovers HP.', iconColor: '#5fd39a',
      duration: 4, modifiers: {}, hpRegen: 60, mpRegen: 0,
      removeOnVictory: true, removeByDamage: false,
    },
    {
      id: 4, name: 'Silence', description: 'Prevents the use of magic.', iconColor: '#b48cff',
      duration: 3, modifiers: { mat: -60 }, hpRegen: 0, mpRegen: 0,
      removeOnVictory: true, removeByDamage: false,
    },
  ];
}

function makeActors(fighters: Fighter[]): Actor[] {
  const byName = (name: string) => fighters.find((f) => f.displayName === name)?.id ?? '';
  return [
    {
      id: 1, name: 'Ari', nickname: 'Emberheart', classId: 1, characterId: 'hero',
      fighterId: byName('Ari'), faceAssetId: 'asset_face_hero',
      initialLevel: 4, maxLevel: 50,
      baseStats: { mhp: 620, mmp: 80, atk: 78, def: 72, mat: 40, mdf: 52, agi: 66, luk: 55 },
      growth: { mhp: 52, mmp: 6, atk: 7, def: 6, mat: 3, mdf: 4, agi: 5, luk: 3 },
      equips: { weaponId: 1, armorId: 5, accessoryId: 0 },
      skills: [{ level: 1, skillId: 3 }, { level: 6, skillId: 6 }],
      description: 'A young fighter who answers the call of adventure.',
      note: 'Starting hero.',
    },
    {
      id: 2, name: 'Mira', nickname: 'Starweaver', classId: 2, characterId: 'mage',
      fighterId: byName('Mira'), faceAssetId: 'asset_face_mage',
      initialLevel: 4, maxLevel: 50,
      baseStats: { mhp: 380, mmp: 260, atk: 38, def: 42, mat: 104, mdf: 82, agi: 54, luk: 60 },
      growth: { mhp: 26, mmp: 30, atk: 3, def: 3, mat: 11, mdf: 8, agi: 4, luk: 4 },
      equips: { weaponId: 3, armorId: 7, accessoryId: 0 },
      skills: [{ level: 1, skillId: 1 }, { level: 3, skillId: 2 }, { level: 8, skillId: 7 }],
      description: 'A scholar of the Ember Academy with a talent for fire.',
      note: '',
    },
    {
      id: 3, name: 'Cade', nickname: 'The Unbroken', classId: 3, characterId: 'knight',
      fighterId: byName('Cade'), faceAssetId: 'asset_face_knight',
      initialLevel: 5, maxLevel: 50,
      baseStats: { mhp: 780, mmp: 40, atk: 86, def: 104, mat: 20, mdf: 58, agi: 34, luk: 42 },
      growth: { mhp: 68, mmp: 2, atk: 8, def: 11, mat: 1, mdf: 5, agi: 2, luk: 2 },
      equips: { weaponId: 2, armorId: 6, accessoryId: 9 },
      skills: [{ level: 1, skillId: 4 }, { level: 5, skillId: 6 }],
      description: 'Sworn shield of Emberfall, gruff but unfailingly loyal.',
      note: '',
    },
    {
      id: 4, name: 'Sera', nickname: 'Dawnkeeper', classId: 4, characterId: 'cleric',
      fighterId: byName('Sera'), faceAssetId: 'asset_face_cleric',
      initialLevel: 4, maxLevel: 50,
      baseStats: { mhp: 440, mmp: 210, atk: 42, def: 50, mat: 86, mdf: 96, agi: 50, luk: 62 },
      growth: { mhp: 32, mmp: 24, atk: 3, def: 4, mat: 9, mdf: 10, agi: 4, luk: 4 },
      equips: { weaponId: 3, armorId: 7, accessoryId: 0 },
      skills: [{ level: 1, skillId: 2 }, { level: 4, skillId: 5 }, { level: 9, skillId: 8 }],
      description: 'A wandering healer whose lantern never goes dark.',
      note: '',
    },
  ];
}

function makeEnemies(fighters: Fighter[], stages: FightStage[]): Enemy[] {
  const fighterId = (name: string) => fighters.find((f) => f.displayName === name)?.id ?? '';
  const stage = (theme: string) => stages.find((s) => s.name.toLowerCase().includes(theme))?.id;
  return [
    {
      id: 1, name: 'Bog Slime', description: 'A wobbling mass of marsh muck.',
      fighterId: fighterId('Bog Slime'), level: 2,
      stats: { mhp: 320, mmp: 30, atk: 44, def: 38, mat: 30, mdf: 26, agi: 26, luk: 20 },
      exp: 24, gold: 18, drops: [{ kind: 'item', id: 3, chance: 45 }],
      stageId: stage('verdant'), aiDifficulty: 'easy', paletteTint: '#8fd06a',
    },
    {
      id: 2, name: 'Dust Bandit', description: 'A road thief with more nerve than skill.',
      fighterId: fighterId('Dust Bandit'), level: 3,
      stats: { mhp: 460, mmp: 40, atk: 62, def: 44, mat: 24, mdf: 32, agi: 52, luk: 38 },
      exp: 38, gold: 42, drops: [{ kind: 'item', id: 1, chance: 30 }],
      stageId: stage('verdant'), aiDifficulty: 'normal',
    },
    {
      id: 3, name: 'Gloomwolf', description: 'A lean predator that hunts in the dark.',
      fighterId: fighterId('Gloomwolf'), level: 4,
      stats: { mhp: 520, mmp: 20, atk: 78, def: 42, mat: 18, mdf: 30, agi: 74, luk: 30 },
      exp: 52, gold: 30, drops: [],
      stageId: stage('verdant'), aiDifficulty: 'normal',
    },
    {
      id: 4, name: 'Cinder Sentinel', description: 'Ember Keep\'s hollow watchman.',
      fighterId: fighterId('Cinder Sentinel'), level: 7,
      stats: { mhp: 900, mmp: 60, atk: 104, def: 94, mat: 52, mdf: 60, agi: 40, luk: 35 },
      exp: 120, gold: 140, drops: [{ kind: 'weapon', id: 4, chance: 20 }],
      stageId: stage('moonlit'), aiDifficulty: 'hard',
    },
    {
      id: 5, name: 'Malachar', description: 'The ashen warlord who silenced the keep.',
      fighterId: fighterId('Malachar'), level: 10,
      stats: { mhp: 1500, mmp: 160, atk: 128, def: 108, mat: 120, mdf: 92, agi: 62, luk: 40 },
      exp: 420, gold: 620, drops: [],
      stageId: stage('moonlit'), aiDifficulty: 'hard', paletteTint: '#b07cff',
    },
  ];
}

function makeTroops(enemies: Enemy[], stages: FightStage[]): Troop[] {
  const enemyId = (name: string) => enemies.find((e) => e.name === name)?.id ?? 1;
  const ruins = stages.find((s) => s.name.includes('Ruins'))?.id;
  return [
    {
      id: 1, name: 'Bog Slime', members: [{ enemyId: enemyId('Bog Slime') }],
      stageId: stages.find((s) => s.name.includes('Verdant'))?.id,
      victoryText: 'The slime dissolves into a harmless puddle.',
    },
    {
      id: 2, name: 'Dust Bandit', members: [{ enemyId: enemyId('Dust Bandit') }],
      stageId: stages.find((s) => s.name.includes('Verdant'))?.id,
      victoryText: 'The bandit flees into the brush.',
    },
    {
      id: 3, name: 'Gloomwolf Pack', members: [{ enemyId: enemyId('Gloomwolf') }, { enemyId: enemyId('Gloomwolf') }],
      stageId: stages.find((s) => s.name.includes('Verdant'))?.id,
      victoryText: 'The wolves melt back into the shadows.',
    },
    {
      id: 4, name: 'Cinder Sentinel', members: [{ enemyId: enemyId('Cinder Sentinel') }],
      stageId: ruins, victoryText: 'The sentinel collapses into cooling cinders.',
    },
    {
      id: 5, name: 'Malachar', members: [{ enemyId: enemyId('Malachar') }],
      stageId: ruins, victoryText: 'Malachar staggers, his ashen crown cracking.',
      defeatText: 'Darkness closes in...',
    },
  ];
}

/**
 * The demo roster, with each fighter's class moves fitted.
 *
 * The class owns the input; the fighter owns the state. Ari (a Vanguard) fires
 * the native fireball on a quarter circle and leaps into the uppercut on
 * forward + quarter circle; Mira (an Arcanist) answers the same quarter-circle
 * socket with her own fireball. Same mechanics, different moves - which is the
 * whole point of splitting them.
 *
 * The state ids are the native fighting state machine's: 1000 is the fireball
 * (a `Projectile` controller) and 1100 the rising uppercut. A class move with no
 * state behind it would be a socket that fires and does nothing, so these are
 * fitted deliberately rather than left empty.
 */
function makeFighters(): Fighter[] {
  return [
    {
      ...createNativeFighter({
        id: 'fighter_ari', name: 'Ari', displayName: 'Ari', palette: 'azure', archetype: 'brawler',
        description: 'An agile brawler with a heroic heart.',
        ai: { aggression: 0.62, comboChance: 0.55, blockChance: 0.3, jumpChance: 0.3 },
      }),
      moves: [
        { mechanicKey: mechanicKeyFor('qcf', 'punch'), button: 'x', name: 'Ember Palm', state: 1000, enabled: true },
        { mechanicKey: mechanicKeyFor('qcf', 'punch'), button: 'y', name: 'Greater Ember Palm', state: 1000, enabled: true },
        { mechanicKey: mechanicKeyFor('qcfForward', 'punch'), button: 'x', name: 'Rising Star', state: 1100, enabled: true },
        { mechanicKey: mechanicKeyFor('qcb', 'kick'), button: 'a', name: 'Traveling Gale', state: 1000, enabled: true },
      ],
    },
    {
      ...createNativeFighter({
        id: 'fighter_mira', name: 'Mira', displayName: 'Mira', palette: 'amethyst', archetype: 'mystic',
        description: 'A fire mage who dances around her opponents.',
        ai: { aggression: 0.48, comboChance: 0.6, blockChance: 0.35, jumpChance: 0.25, preferredRange: 74 },
      }),
      moves: [
        { mechanicKey: mechanicKeyFor('qcf', 'punch'), button: 'x', name: 'Cinder Bolt', state: 1000, enabled: true },
        { mechanicKey: mechanicKeyFor('chargeBack', 'punch'), button: 'x', name: 'Charged Cinder', state: 1000, enabled: true },
      ],
    },
    createNativeFighter({
      id: 'fighter_cade', name: 'Cade', displayName: 'Cade', palette: 'gold', archetype: 'brute',
      description: 'A towering knight who hits like a falling gate.',
      stats: { life: 1150, attack: 108, defence: 112, walkFwd: 2.2, walkBack: 1.9 },
      ai: { aggression: 0.58, comboChance: 0.3, blockChance: 0.55, jumpChance: 0.08, preferredRange: 62 },
    }),
    createNativeFighter({
      id: 'fighter_sera', name: 'Sera', displayName: 'Sera', palette: 'frost', archetype: 'mystic',
      description: 'A cleric whose light cuts as readily as it heals.',
      ai: { aggression: 0.44, comboChance: 0.5, blockChance: 0.45, jumpChance: 0.18 },
    }),
    createNativeFighter({
      id: 'fighter_slime', name: 'Bog Slime', displayName: 'Bog Slime', palette: 'emerald', archetype: 'brute',
      description: 'Slow, squishy, and surprisingly stubborn.',
      stats: { life: 620, attack: 72, defence: 80, walkFwd: 1.7, walkBack: 1.3, jumpNeutral: 6.2 },
      ai: { aggression: 0.35, comboChance: 0.2, blockChance: 0.1, jumpChance: 0.05, reactionFrames: 18, preferredRange: 48 },
    }),
    createNativeFighter({
      id: 'fighter_bandit', name: 'Dust Bandit', displayName: 'Dust Bandit', palette: 'crimson', archetype: 'duelist',
      description: 'A quick-handed highway robber.',
      stats: { life: 820, attack: 92, defence: 74 },
      ai: { aggression: 0.7, comboChance: 0.45, blockChance: 0.2, jumpChance: 0.3, reactionFrames: 9 },
    }),
    createNativeFighter({
      id: 'fighter_wolf', name: 'Gloomwolf', displayName: 'Gloomwolf', palette: 'shadow', archetype: 'brute',
      description: 'A feral shadow that lunges without warning.',
      stats: { life: 700, attack: 96, defence: 66, walkFwd: 3.2, jumpFwd: 9 },
      ai: { aggression: 0.85, comboChance: 0.35, blockChance: 0.08, jumpChance: 0.42, reactionFrames: 7, preferredRange: 42 },
    }),
    createNativeFighter({
      id: 'fighter_sentinel', name: 'Cinder Sentinel', displayName: 'Cinder Sentinel', palette: 'ember', archetype: 'duelist',
      description: 'A suit of armor animated by a coal-black will.',
      stats: { life: 1350, attack: 116, defence: 120, walkFwd: 2.0 },
      ai: { aggression: 0.55, comboChance: 0.4, blockChance: 0.6, jumpChance: 0.05, reactionFrames: 8, preferredRange: 66 },
    }),
    createNativeFighter({
      id: 'fighter_malachar', name: 'Malachar', displayName: 'Malachar', palette: 'shadow', archetype: 'mystic',
      description: 'The ashen warlord of Ember Keep.',
      stats: { life: 1800, attack: 132, defence: 118, walkFwd: 2.6, runFwd: 5.2 },
      ai: { aggression: 0.78, comboChance: 0.7, blockChance: 0.5, jumpChance: 0.2, reactionFrames: 6, preferredRange: 70 },
    }),
  ];
}

function makeStages(): FightStage[] {
  const themes: [string, 'verdant' | 'ruins' | 'dojo' | 'snow', string, string][] = [
    ['stage_verdant', 'verdant', 'Verdant Cliffs', 'stage_verdant'],
    ['stage_ruins', 'ruins', 'Moonlit Ruins', 'stage_ruins'],
    ['stage_dojo', 'dojo', 'Temple Courtyard', 'stage_dojo'],
    ['stage_snow', 'snow', 'Frostreach Pass', 'stage_snow'],
  ];
  return themes.map(([id, theme, displayName, sourceInfo]) => {
    const builtin = getBuiltinStage(theme);
    return {
      id,
      name: displayName,
      author: 'RPG Fighting Game Maker',
      source: 'native',
      sourceInfo,
      width: builtin.width,
      floorY: builtin.floorY,
      /* Native stages carry an explicit floor: a strip the editor can swap for
         an imported image, and the line it sits on. The stage's `[BG]` art keeps
         its own ground layer, so this defaults to none - the framing is what
         matters, and a maker who wants a floor strip picks one in the editor. */
      floor: { src: '', line: builtin.floorLine ?? DEFAULT_FLOOR_LINE, thickness: 80 },
      leftBound: 16,
      rightBound: builtin.width - 16,
      zoom: DEFAULT_STAGE_ZOOM,
      layers: builtin.layers.map((layer) => ({ ...layer, frames: [{ src: layer.src, ticks: 12 }] })),
      bgm: theme === 'verdant' ? 'verdant' : theme === 'ruins' ? 'ruins' : theme === 'dojo' ? 'dojo' : 'snow',
      warnings: [],
      createdAt: now(),
      updatedAt: now(),
    };
  });
}

/* ------------------------------- maps ----------------------------------- */

function villageMap(): GameMap {
  const width = 32;
  const height = 22;
  const ground = blankLayer(width, height, T.grass);
  const deco = blankLayer(width, height);
  const over = blankLayer(width, height);

  // roads
  fillRect(ground, 0, 10, width, 2, T.road);
  fillRect(ground, 15, 8, 2, height - 8, T.road);
  fillRect(ground, 13, 12, 6, 6, T.stoneFloor);

  // pond
  fillRect(ground, 3, 16, 6, 4, T.water);
  paint(ground, 3, 16, T.waterEdge);
  fillRect(deco, 2, 15, 8, 1, T.sand);
  fillRect(deco, 2, 16, 1, 4, T.sand);
  fillRect(deco, 9, 19, 1, 2, T.sand);

  // buildings
  building(ground, 4, 2, 7, 5);
  building(ground, 21, 2, 7, 5);
  building(ground, 4, 13, 6, 5);

  // decoration
  const rand = (i: number) => ((i * 73 + 17) % 97) / 97;
  for (let i = 0; i < 70; i++) {
    const x = 1 + Math.floor(rand(i) * (width - 2));
    const y = 1 + Math.floor(rand(i + 41) * (height - 2));
    if (ground[y][x] !== 0) continue;
    if (y >= 9 && y <= 12) continue;
    const pick = i % 7;
    if (pick === 0) paint(deco, x, y, T.flowers);
    else if (pick === 1) paint(deco, x, y, T.flowers2);
    else if (pick === 2) paint(over, x, y, T.bush);
    else if (pick === 3) paint(deco, x, y, T.grass2);
  }
  for (const [x, y] of [[1, 7], [1, 8], [2, 8], [29, 6], [30, 6], [30, 7], [29, 17], [30, 17], [22, 18], [23, 18], [22, 19], [8, 19], [9, 19], [10, 19]]) {
    paint(over, x, y, T.tree);
  }
  // fences by the pond
  for (let x = 10; x <= 12; x++) paint(over, x, 16, T.fence);
  for (let y = 17; y <= 20; y++) paint(over, 11, y, T.fence);

  // border
  borderTrees(ground, width, height, [
    [31, 10], [31, 11],
  ]);

  const npcPage = (commands: Command[], options: Partial<EventPage> = {}) => page(commands, {
    graphic: graphic('villager'),
    ...options,
  });

  const events: MapEvent[] = [
    mapEvent(1, 'Elder Rowan', 8, 18, [
      page([
        text('Elder Rowan', 'The east road to Ember Keep lies dark these days. If you mean to walk it, young Ari, sharpen that blade of yours first.'),
        text('Elder Rowan', 'Speak to the merchant by the eastern shop if you need supplies. And rest at the inn when the road wears you thin.'),
      ], { graphic: graphic('elder', 8) }),
      page([
        text('Elder Rowan', 'Malachar\'s sentinels still patrol the keep. Steel yourself before you go.'),
      ], { graphic: graphic('elder', 8), conditions: { switch1: { id: 1, value: true } } }),
    ]),
    mapEvent(2, 'Inn Door', 7, 6, [
      page([transfer(2, 8, 10, 8)], { trigger: 'action', priority: 'below' }),
    ]),
    mapEvent(3, 'Merchant Wren', 24, 8, [
      page([
        text('Merchant Wren', 'Finest goods this side of the Emberfall! Take a look.'),
        {
          type: 'shop', purchaseOnly: false,
          goods: [
            { kind: 'item', id: 1 }, { kind: 'item', id: 4 }, { kind: 'item', id: 5 },
            { kind: 'weapon', id: 1 }, { kind: 'armor', id: 5 }, { kind: 'armor', id: 9 },
          ],
        },
      ], { graphic: graphic('merchant', 4) }),
    ]),
    mapEvent(4, 'East Road Sign', 19, 9, [
      page([
        text('', 'EAST: Whispering Woods and Ember Keep.\nWEST: Emberfall Village Square.'),
      ], { graphic: tileGraphic(T.sign), priority: 'below' }),
    ]),
    mapEvent(5, 'Old Chest', 29, 14, [
      page([
        text('', 'You open the old chest and find 100 gold and three Healing Herbs.'),
        { type: 'changeGold', operation: 'add', amount: 100 },
        { type: 'changeItem', kind: 'item', id: 3, operation: 'add', amount: 3 },
        { type: 'playSe', name: 'chest', volume: 80 },
        { type: 'selfSwitch', letter: 'A', value: true },
      ], { graphic: tileGraphic(T.crate), priority: 'below' }),
      page([
        text('', 'The chest is empty.'),
      ], { graphic: tileGraphic(T.crate), priority: 'below', conditions: { selfSwitch: 'A' } }),
    ]),
    mapEvent(6, 'Villager', 12, 9, [
      npcPage([
        text('Villager', 'The festival bonfire is tonight! I heard the elder is looking for you.'),
        text('Villager', 'Oh, and if you see a slime out in the woods... stomp it for me, would you?'),
      ], { movement: { type: 'random', speed: 2, frequency: 2, route: [], repeat: false, skippable: false, wait: false } }),
    ]),
    mapEvent(7, 'Festival Child', 18, 13, [
      npcPage([
        text('Child', 'Are you really going to fight the Ash King? My brother says nobody comes back from the keep.'),
        text('Ari', 'Then I\'ll just have to be the first.'),
      ], { graphic: graphic('child', 6) }),
    ]),
    mapEvent(8, 'Guard Brann', 26, 12, [
      page([
        text('Guard Brann', 'The woods are crawling with slimes and worse. Keep your guard up and hold BACK to block.'),
        text('Guard Brann', 'Rumor has it a Gloomwolf lairs near the old oak. Watch the tall grass.'),
      ], { graphic: graphic('guard', 4) }),
    ]),
    mapEvent(9, 'East Exit', 31, 10, [
      page([transfer(3, 1, 10, 6)], { trigger: 'touch', priority: 'below' }),
    ]),
    mapEvent(10, 'East Exit', 31, 11, [
      page([transfer(3, 1, 10, 6)], { trigger: 'touch', priority: 'below' }),
    ]),
    mapEvent(11, 'Elder House Door', 6, 17, [
      page([
        text('', 'The door is locked. A note reads: "Gone to the square. — Rowan"'),
      ], { priority: 'below' }),
    ]),
    mapEvent(12, 'Festival Banner', 20, 13, [
      page([text('', 'A hand-painted banner reads: HARVEST FESTIVAL — TONIGHT!')], { graphic: tileGraphic(T.banner), priority: 'below' }),
    ]),
  ];

  return {
    id: 1,
    name: 'Emberfall Village',
    width,
    height,
    tilesetId: 2,
    layers: [ground, deco, over],
    events,
    encounters: [],
    encounterSteps: 0,
    encounterEnabled: false,
    bgm: 'village',
    battleStageId: 'stage_dojo',
    note: 'The starting town. Talk to Elder Rowan, then head east.',
    scrollType: 'none',
    parallaxX: 0,
    parallaxY: 0,
  };
}

function innMap(): GameMap {
  const width = 17;
  const height = 13;
  const ground = blankLayer(width, height, T.woodFloor);
  const walls = blankLayer(width, height);
  fillRect(walls, 0, 0, width, 3, T.wall);
  for (let y = 3; y < height; y++) {
    paint(walls, 0, y, T.woodWall);
    paint(walls, width - 1, y, T.woodWall);
  }
  fillRect(walls, 0, height - 1, width, 1, T.woodWall);
  paint(walls, 8, height - 1, T.door);

  fillRect(ground, 1, 3, width - 2, height - 3, T.woodFloor);
  const deco = blankLayer(width, height);
  fillRect(deco, 2, 4, 2, 2, T.bed);
  fillRect(deco, 5, 4, 2, 2, T.bed);
  fillRect(deco, 11, 4, 3, 2, T.table);
  fillRect(deco, 3, 8, 2, 1, T.crate);
  paint(deco, 12, 8, T.barrel);
  fillRect(deco, 7, 7, 4, 3, T.rugGold);
  paint(deco, 8, 3, T.torch);
  paint(deco, 2, 3, T.torch);
  paint(deco, 14, 3, T.torch);

  const events: MapEvent[] = [
    mapEvent(1, 'Innkeeper Elin', 8, 5, [
      page([
        text('Innkeeper Elin', 'Welcome to the Hearth & Home! A warm bed and a hot meal, twenty gold.'),
        {
          type: 'choices',
          prompt: 'Rest for 20 gold?',
          cancelOption: 1,
          options: [
            {
              text: 'Rest (20 Gold)',
              commands: [
                {
                  type: 'conditional',
                  condition: { kind: 'gold', op: '>=', value: 20 },
                  then: [
                    { type: 'changeGold', operation: 'sub', amount: 20 },
                    { type: 'recoverAll', actorId: 1 },
                    { type: 'recoverAll', actorId: 2 },
                    { type: 'recoverAll', actorId: 3 },
                    { type: 'recoverAll', actorId: 4 },
                    { type: 'flashScreen', color: 'white', duration: 40 },
                    text('Innkeeper Elin', 'There now, good as new. Sleep well, heroes.'),
                  ],
                  else: [text('Innkeeper Elin', 'Oh dear, you haven\'t the coin for it. Come back when you do.')],
                },
              ],
            },
            { text: 'Leave', commands: [] },
          ],
        },
      ], { graphic: graphic('villager', 2) }),
    ]),
    mapEvent(2, 'Inn Exit', 8, 12, [
      page([transfer(1, 7, 7, 8)], { trigger: 'touch', priority: 'below' }),
      page([text('', 'The Hearth & Home Inn.')], { priority: 'below' }),
    ]),
    mapEvent(3, 'Regular', 12, 9, [
      page([
        text('Townsman', 'I hear the old chest by the shop still has something in it. Nobody\'s dared open it in years.'),
      ], { graphic: graphic('villager', 8) }),
    ]),
  ];

  return {
    id: 2,
    name: 'Hearth & Home Inn',
    width,
    height,
    tilesetId: 2,
    layers: [ground, walls, deco],
    events,
    encounters: [],
    encounterSteps: 0,
    encounterEnabled: false,
    bgm: 'village',
    battleStageId: 'stage_dojo',
    note: 'Rest and healing.',
    scrollType: 'none',
    parallaxX: 0,
    parallaxY: 0,
  };
}

function forestMap(): GameMap {
  const width = 32;
  const height = 22;
  const ground = blankLayer(width, height, T.grass);
  const deco = blankLayer(width, height);
  const over = blankLayer(width, height);

  // winding path
  fillRect(ground, 0, 9, 12, 3, T.dirtPath);
  fillRect(ground, 9, 9, 3, 6, T.dirtPath);
  fillRect(ground, 9, 13, 10, 3, T.dirtPath);
  fillRect(ground, 17, 6, 3, 10, T.dirtPath);
  fillRect(ground, 17, 6, 14, 3, T.dirtPath);
  fillRect(ground, 28, 6, 3, 6, T.dirtPath);

  // stream
  fillRect(ground, 24, 12, 2, 10, T.water);
  paint(ground, 24, 12, T.waterEdge);

  // tall grass patches for encounters
  const patches: [number, number, number, number][] = [
    [3, 4, 5, 3], [13, 9, 4, 3], [20, 15, 6, 4],
    [22, 2, 5, 3], [3, 14, 4, 3], [14, 18, 7, 2],
  ];
  for (const [x, y, w, h] of patches) fillRect(deco, x, y, w, h, T.tallGrass);

  // trees
  const treeSpots: [number, number][] = [
    [2, 3], [3, 3], [7, 4], [8, 4], [6, 6], [11, 4], [13, 2], [14, 2], [15, 2],
    [20, 4], [21, 7], [23, 8], [19, 11], [21, 12], [14, 12], [5, 12], [4, 16], [2, 18],
    [7, 17], [8, 18], [10, 18], [25, 4], [27, 4], [28, 3], [29, 16], [28, 18], [25, 17],
    [19, 20], [12, 20], [3, 20], [13, 15], [22, 10], [26, 9],
  ];
  for (const [x, y] of treeSpots) paint(over, x, y, T.tree);

  // rocks and foliage
  for (const [x, y] of [[6, 8], [16, 8], [23, 17], [27, 13], [11, 16], [15, 4], [30, 8], [30, 10]]) {
    paint(over, x, y, x % 2 === 0 ? T.rock : T.bush);
  }
  paint(deco, 9, 20, T.mushroom);
  paint(deco, 18, 17, T.mushroom);
  paint(deco, 26, 6, T.sign);

  borderTrees(ground, width, height, [
    [0, 9], [0, 10], [0, 11],
    [30, 9], [31, 9], [30, 10], [31, 10],
  ]);
  // carve the cave mouth
  fillRect(ground, 29, 9, 2, 2, T.caveFloor);
  paint(over, 29, 8, T.caveWall);
  paint(over, 31, 8, T.caveWall);
  paint(over, 31, 11, T.caveWall);

  const events: MapEvent[] = [
    mapEvent(1, 'West Exit', 0, 10, [
      page([transfer(1, 30, 10, 4)], { trigger: 'touch', priority: 'below' }),
    ]),
    mapEvent(2, 'West Exit', 0, 11, [
      page([transfer(1, 30, 10, 4)], { trigger: 'touch', priority: 'below' }),
    ]),
    mapEvent(3, 'Cave Mouth', 30, 9, [
      page([
        text('', 'The path descends into Ember Keep. A hot wind rises from below.'),
        {
          type: 'choices', prompt: 'Enter Ember Keep?', cancelOption: 1,
          options: [
            { text: 'Enter', commands: [transfer(4, 12, 13, 8)] },
            { text: 'Not yet', commands: [] },
          ],
        },
      ], { priority: 'below' }),
    ]),
    mapEvent(4, 'Trail Sign', 26, 7, [
      page([
        text('', 'WHISPERING WOODS\n← Emberfall Village\n→ Ember Keep'),
      ], { graphic: tileGraphic(T.sign), priority: 'below' }),
    ]),
    mapEvent(5, 'Mossy Chest', 14, 16, [
      page([
        text('', 'Inside the mossy chest you find an Iron Blade!'),
        { type: 'changeItem', kind: 'weapon', id: 2, operation: 'add', amount: 1 },
        { type: 'playSe', name: 'chest', volume: 80 },
        { type: 'selfSwitch', letter: 'A', value: true },
      ], { graphic: tileGraphic(T.crate), priority: 'below' }),
      page([
        text('', 'The mossy chest is empty.'),
      ], { graphic: tileGraphic(T.crate), priority: 'below', conditions: { selfSwitch: 'A' } }),
    ]),
    mapEvent(6, 'Ranger Lyra', 7, 12, [
      page([
        text('Ranger Lyra', 'You\'re headed for the keep, aren\'t you? The sentinels there don\'t tire. End fights quickly.'),
        text('Ranger Lyra', 'If the wolves corner you, block low and counter. Their bite is worse than their bark.'),
      ], { graphic: graphic('ninja', 6) }),
    ]),
    mapEvent(7, 'Wandering Slime', 11, 15, [
      page([
        text('', 'A bog slime blocks the path!'),
        {
          type: 'battle', troopId: 1, canEscape: true, canLose: false,
          victory: [text('Ari', 'That was... squishy.')],
          defeat: [], escape: [],
        },
      ], { graphic: tileGraphic(T.mushroom), priority: 'below' }),
    ]),
  ];

  const encounters = [
    { troopId: 1, weight: 5, regionSet: [] },
    { troopId: 2, weight: 3, regionSet: [] },
    { troopId: 3, weight: 2, regionSet: [] },
  ];

  return {
    id: 3,
    name: 'Whispering Woods',
    width,
    height,
    tilesetId: 1,
    layers: [ground, deco, over],
    events,
    encounters,
    encounterSteps: 26,
    encounterEnabled: true,
    bgm: 'forest',
    battleStageId: 'stage_verdant',
    note: 'Field map with random encounters.',
    scrollType: 'none',
    parallaxX: 0,
    parallaxY: 0,
  };
}

function keepMap(): GameMap {
  const width = 24;
  const height = 16;
  const ground = blankLayer(width, height, T.caveFloor);
  const walls = blankLayer(width, height);
  const deco = blankLayer(width, height);

  fillRect(walls, 0, 0, width, 2, T.caveWall);
  fillRect(walls, 0, height - 2, width, 2, T.caveWall);
  fillRect(walls, 0, 0, 2, height, T.caveWall);
  fillRect(walls, width - 2, 0, 2, height, T.caveWall);
  fillRect(ground, 2, 2, width - 4, height - 4, T.caveFloor);

  // lava channels
  fillRect(deco, 4, 4, 5, 1, T.lava);
  fillRect(deco, 15, 4, 5, 1, T.lava);
  fillRect(deco, 4, 12, 5, 1, T.lava);
  fillRect(deco, 15, 12, 5, 1, T.lava);
  // rug/altar approach
  fillRect(deco, 10, 5, 4, 8, T.rugGold);
  fillRect(deco, 9, 3, 6, 2, T.stoneFloor);
  paint(deco, 11, 3, T.altar);
  fillRect(walls, 2, 2, 1, 2, T.pillar);
  fillRect(walls, 21, 2, 1, 2, T.pillar);
  fillRect(walls, 2, 12, 1, 2, T.pillar);
  fillRect(walls, 21, 12, 1, 2, T.pillar);
  for (const [x, y] of [[2, 4], [21, 4], [2, 10], [21, 10], [6, 7], [17, 7]]) paint(deco, x, y, T.torch);
  paint(deco, 5, 9, T.bones);
  paint(deco, 19, 9, T.bones);
  paint(walls, 12, 15, T.stairs);

  const events: MapEvent[] = [
    mapEvent(1, 'Malachar', 12, 5, [
      page([
        text('Malachar', 'So the little ember walks into the fire. I burned this keep to ash and you think to reclaim it?'),
        text('Ari', 'You silenced the village\'s heart. I\'m here to relight it.'),
        text('Malachar', 'Then come. Let us see whose flame goes out first.'),
        {
          type: 'battle', troopId: 5, canEscape: false, canLose: false,
          victory: [
            { type: 'playBgm', name: 'victory', volume: 80, loop: false },
            text('Malachar', 'Impossible... a spark... should not... burn so bright...'),
            { type: 'flashScreen', color: 'gold', duration: 70 },
            text('', 'The ashen crown shatters. Light floods back into Ember Keep.'),
            { type: 'switch', id: 3, value: true },
            { type: 'changeGold', operation: 'add', amount: 500 },
            { type: 'changeItem', kind: 'weapon', id: 4, operation: 'add', amount: 1 },
            text('Ari', 'It\'s over. Let\'s go home.'),
            { type: 'transfer', mapId: 1, x: 16, y: 13, direction: 2, fade: true },
            { type: 'playBgm', name: 'village', volume: 75, loop: true },
            text('Elder Rowan', 'You did it, Ari. Emberfall is in your debt. Tonight, we celebrate!'),
            { type: 'flashScreen', color: 'gold', duration: 90 },
            text('', 'EMBERFALL CHRONICLE\n~ Fin ~', { position: 'middle' }),
          ],
          defeat: [],
          escape: [],
        },
      ], { graphic: graphic('ninja', 2) }),
      page([
        text('', 'The throne room is quiet. Only ash remains.'),
      ], { graphic: blankGraphic(), conditions: { switch1: { id: 3, value: true } } }),
    ]),
    mapEvent(2, 'Keep Exit', 12, 15, [
      page([transfer(3, 29, 10, 4)], { trigger: 'touch', priority: 'below' }),
    ]),
    mapEvent(3, 'Cinder Sentinel', 12, 9, [
      page([
        text('', 'A Cinder Sentinel clanks to life, blocking the throne!'),
        {
          type: 'battle', troopId: 4, canEscape: true, canLose: false,
          victory: [text('Cade', 'That one will not be getting up again.')],
          defeat: [], escape: [],
        },
        { type: 'selfSwitch', letter: 'A', value: true },
      ], { graphic: tileGraphic(T.statue), priority: 'below' }),
      page([
        text('', 'A pile of cooling armor.'),
      ], { graphic: tileGraphic(T.statue), priority: 'below', conditions: { selfSwitch: 'A' } }),
    ]),
    mapEvent(4, 'Cracked Pillar', 4, 7, [
      page([text('', 'Old runes crawl across the pillar: "The flame remembers what the ash forgets."')], { graphic: tileGraphic(T.pillar), priority: 'below' }),
    ]),
  ];

  return {
    id: 4,
    name: 'Ember Keep',
    width,
    height,
    tilesetId: 3,
    layers: [ground, walls, deco],
    events,
    encounters: [],
    encounterSteps: 0,
    encounterEnabled: false,
    bgm: 'ruins',
    battleStageId: 'stage_ruins',
    note: 'Final dungeon.',
    scrollType: 'none',
    parallaxX: 0,
    parallaxY: 0,
  };
}

/* ---------------------------- project shells ---------------------------- */

function baseSystem(title: string): SystemData {
  return {
    title,
    partyActorIds: [1, 2, 3, 4],
    startMapId: 1,
    startX: 16,
    startY: 12,
    startingGold: 150,
    currency: 'Gold',
    titleBgm: 'title',
    battleBgm: 'battle',
    victoryBgm: 'victory',
    gameOverBgm: 'gameover',
    windowColor: '#1c2b4a',
    windowOpacity: 0.92,
    defaultStageId: 'stage_verdant',
    battleRounds: 1,
    battleTimer: 99,
    fightDifficulty: 'normal',
    encounterSteps: 30,
    menuEnabled: true,
    saveEnabled: true,
    showFps: false,
    gameOver: 'title',
    terms: baseTerms(),
    versionLabel: '1.0.0',
    author: 'Your Studio',
    description: 'An RPG adventure where every battle is a duel.',
  };
}

export function createEmptyProject(name = 'Untitled Adventure'): Project {
  const title = name;
  const titleAssetId = `asset_title_${uid('bg').slice(-8)}`;
  const assets: Asset[] = [
    ...makeAssets(),
    {
      id: titleAssetId,
      name: 'Title Background',
      type: 'image',
      dataUrl: makeTitleBackground(title),
      width: 960,
      height: 540,
      createdAt: now(),
    },
  ];
  const tilesets = makeTilesets();
  const fighters = [
    createNativeFighter({ id: 'fighter_hero', name: 'Hero', displayName: 'Hero', palette: 'azure', archetype: 'brawler' }),
    createNativeFighter({ id: 'fighter_foe', name: 'Foe', displayName: 'Foe', palette: 'crimson', archetype: 'duelist' }),
  ];
  const stages = makeStages();
  const classes = makeClasses();
  const skills = makeSkills();
  const items = makeItems();
  const weapons = makeWeapons();
  const armors = makeArmors();
  const states = makeStates();
  const actors: Actor[] = [{
    id: 1, name: 'Hero', nickname: '', classId: 1, characterId: 'hero',
    fighterId: 'fighter_hero', faceAssetId: 'asset_face_hero',
    initialLevel: 1, maxLevel: 50,
    baseStats: { mhp: 500, mmp: 60, atk: 60, def: 55, mat: 30, mdf: 40, agi: 50, luk: 50 },
    growth: { mhp: 40, mmp: 4, atk: 5, def: 5, mat: 2, mdf: 3, agi: 3, luk: 3 },
    equips: { weaponId: 1, armorId: 5, accessoryId: 0 },
    skills: [{ level: 1, skillId: 3 }],
    description: 'The hero of the story.', note: '',
  }];
  const enemies: Enemy[] = [{
    id: 1, name: 'Foe', description: 'A practice opponent.', fighterId: 'fighter_foe', level: 1,
    stats: { mhp: 400, mmp: 20, atk: 50, def: 40, mat: 20, mdf: 20, agi: 40, luk: 20 },
    exp: 20, gold: 10, drops: [], aiDifficulty: 'normal',
  }];
  const troops: Troop[] = [{ id: 1, name: 'Foe', members: [{ enemyId: 1 }], stageId: 'stage_verdant' }];

  const ground = blankLayer(20, 15, T.grass);
  fillRect(ground, 0, 0, 20, 1, T.tree);
  fillRect(ground, 0, 14, 20, 1, T.tree);
  fillRect(ground, 0, 0, 1, 15, T.tree);
  fillRect(ground, 19, 0, 1, 15, T.tree);

  const map: GameMap = {
    id: 1, name: 'Start Map', width: 20, height: 15, tilesetId: 1,
    layers: [ground, blankLayer(20, 15), blankLayer(20, 15)],
    events: [],
    encounters: [], encounterSteps: 0, encounterEnabled: false,
    bgm: '', battleStageId: 'stage_verdant', note: '',
    scrollType: 'none', parallaxX: 0, parallaxY: 0,
  };

  return {
    schemaVersion: 1,
    id: uid('project'),
    name: title,
    createdAt: now(),
    updatedAt: now(),
    thumbnail: assets[assets.length - 1].dataUrl,
    system: {
      ...baseSystem(title),
      partyActorIds: [1],
      titleBackgroundAssetId: titleAssetId,
    },
    maps: [map],
    commonEvents: [],
    switches: [{ id: 1, name: 'Story Switch' }],
    variables: [{ id: 1, name: 'Story Variable' }],
    tilesets,
    actors,
    classes,
    skills,
    items,
    weapons,
    armors,
    enemies,
    troops,
    states,
    fighters,
    stages,
    assets,
  };
}

export function createDemoProject(name = 'Emberfall Chronicle'): Project {
  const title = name;
  const assets = makeAssets();
  const titleAssetId = 'asset_title_emberfall';
  assets.push({
    id: titleAssetId,
    name: 'Title Background',
    type: 'image',
    dataUrl: makeTitleBackground(title, '#f0a23a'),
    width: 960,
    height: 540,
    createdAt: now(),
  });

  const fighters = makeFighters();
  const stages = makeStages();
  const classes = makeClasses();
  const skills = makeSkills();
  const items = makeItems();
  const weapons = makeWeapons();
  const armors = makeArmors();
  const states = makeStates();
  const actors = makeActors(fighters);
  const enemies = makeEnemies(fighters, stages);
  const troops = makeTroops(enemies, stages);
  const tilesets = makeTilesets();

  const commonEvents: CommonEvent[] = [
    {
      id: 1, name: 'Harvest Festival Benediction', trigger: 'none', switchId: 0,
      commands: [
        text('', 'A warm wind carries the scent of woodsmoke and roasting apples.'),
        { type: 'flashScreen', color: 'gold', duration: 40 },
      ],
    },
    {
      id: 2, name: 'Low Health Warning', trigger: 'parallel', switchId: 4,
      commands: [
        { type: 'wait', frames: 300 },
        text('Ari', 'I can\'t keep this up much longer...'),
        { type: 'switch', id: 4, value: false },
      ],
    },
  ];

  return {
    schemaVersion: 1,
    id: uid('project'),
    name: title,
    createdAt: now(),
    updatedAt: now(),
    thumbnail: assets[assets.length - 1].dataUrl,
    system: {
      ...baseSystem(title),
      description: 'A festival eve, a silent keep, and one ember to relight it all.',
      author: 'RPG Fighting Game Maker',
    },
    maps: [villageMap(), innMap(), forestMap(), keepMap()],
    commonEvents,
    switches: [
      { id: 1, name: 'Intro Seen' },
      { id: 2, name: 'Talked to Elder' },
      { id: 3, name: 'Ember Keep Cleared' },
      { id: 4, name: 'Low Health' },
      { id: 5, name: 'Found Forest Chest' },
    ],
    variables: [
      { id: 1, name: 'Encounters Won' },
      { id: 2, name: 'Festival Mood' },
      { id: 3, name: 'Bandit Reputation' },
    ],
    tilesets,
    actors,
    classes,
    skills,
    items,
    weapons,
    armors,
    enemies,
    troops,
    states,
    fighters,
    stages,
    assets,
  };
}

/** A compact starter game used when the user picks "Fighting Game Only". */
export function createFightOnlyProject(name = 'Fight Lab'): Project {
  const project = createEmptyProject(name);
  project.system.menuEnabled = false;
  project.system.encounterSteps = 0;
  project.system.startMapId = 1;
  project.commonEvents = [];
  return project;
}

export { makeTroops as _makeTroops, makeEnemies as _makeEnemies };
