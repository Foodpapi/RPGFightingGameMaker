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
import { DEFAULT_CADENCE_SETTINGS } from '../cadencev6/settings';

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
    ['hero', 'Rook'], ['mage', 'Mira'], ['knight', 'Brann'],
    ['cleric', 'Sunni'], ['villager', 'Villager'], ['merchant', 'Merchant'],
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
    /* Cadence trial rewards: one keepsake per keeper. */
    {
      id: 10, name: 'Harpy Feather', description: 'Light as wind, and it never quite touches the ground.', price: 0,
      slot: 'accessory', stats: { agi: 12, luk: 6 }, traits: [], animation: 'sparkle',
    },
    {
      id: 11, name: 'Mireling Pearl', description: 'A slick orb of marsh-glass. It hums when magic is near.', price: 0,
      slot: 'accessory', stats: { mdf: 14, mmp: 20 }, traits: [], animation: 'sparkle',
    },
    {
      id: 12, name: 'Ogre\'s Belt', description: 'A slab of braided hide. Wearing it feels like being anchored.', price: 0,
      slot: 'accessory', stats: { def: 16, mhp: 80 }, traits: [], animation: 'none',
    },
    {
      id: 13, name: 'Acolyte Ward', description: 'A warden\'s sigil, warm to the touch, that turns blows aside.', price: 0,
      slot: 'accessory', stats: { mdf: 18, def: 8 }, traits: [{ type: 'resist', value: 'magical', amount: 10 }], animation: 'sparkle',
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
      id: 1, name: 'Rook', nickname: 'The Dork', classId: 1, characterId: 'hero',
      fighterId: byName('Rook'), faceAssetId: 'asset_face_hero',
      initialLevel: 2, maxLevel: 50,
      baseStats: { mhp: 560, mmp: 60, atk: 58, def: 60, mat: 30, mdf: 44, agi: 60, luk: 50 },
      growth: { mhp: 54, mmp: 6, atk: 7, def: 6, mat: 3, mdf: 4, agi: 5, luk: 3 },
      equips: { weaponId: 1, armorId: 5, accessoryId: 0 },
      skills: [{ level: 1, skillId: 3 }, { level: 6, skillId: 6 }],
      description: 'A student of Hearthmere Academy who is tired of being knocked down.',
      note: 'Starting hero. Learns his specials late.',
    },
    {
      id: 2, name: 'Mira', nickname: 'Starweaver', classId: 2, characterId: 'mage',
      fighterId: byName('Mira'), faceAssetId: 'asset_face_mage',
      initialLevel: 5, maxLevel: 50,
      baseStats: { mhp: 420, mmp: 280, atk: 52, def: 48, mat: 118, mdf: 90, agi: 62, luk: 64 },
      growth: { mhp: 26, mmp: 30, atk: 3, def: 3, mat: 11, mdf: 8, agi: 4, luk: 4 },
      equips: { weaponId: 3, armorId: 7, accessoryId: 0 },
      skills: [{ level: 1, skillId: 1 }, { level: 3, skillId: 2 }, { level: 8, skillId: 7 }],
      description: 'The girl from the martial arts family down the road. She is much better at this than she lets on.',
      note: 'Starts with all of her moves.',
    },
    {
      id: 3, name: 'Brann', nickname: 'The Unbroken', classId: 3, characterId: 'knight',
      fighterId: byName('Brann'), faceAssetId: 'asset_face_knight',
      initialLevel: 4, maxLevel: 50,
      baseStats: { mhp: 780, mmp: 40, atk: 86, def: 104, mat: 20, mdf: 58, agi: 34, luk: 42 },
      growth: { mhp: 68, mmp: 2, atk: 8, def: 11, mat: 1, mdf: 5, agi: 2, luk: 2 },
      equips: { weaponId: 2, armorId: 6, accessoryId: 9 },
      skills: [{ level: 1, skillId: 4 }, { level: 5, skillId: 6 }],
      description: 'Mira\'s uncle. Built like a door and twice as hard to move.',
      note: '',
    },
    {
      id: 4, name: 'Sunni', nickname: 'Dawnkeeper', classId: 4, characterId: 'cleric',
      fighterId: byName('Sunni'), faceAssetId: 'asset_face_cleric',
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
    /* The Cadence's five teachers, in the order the road meets them. */
    {
      id: 1, name: 'Training Effigy', description: 'Straw, wood and a bad attitude.',
      fighterId: fighterId('Training Effigy'), level: 1,
      stats: { mhp: 260, mmp: 20, atk: 30, def: 20, mat: 10, mdf: 16, agi: 18, luk: 8 },
      exp: 12, gold: 6, drops: [],
      stageId: stage('temple'), aiDifficulty: 'easy',
    },
    {
      id: 2, name: 'Skyshrike Harpy', description: 'She lives in the air and punishes anyone who follows her there.',
      fighterId: fighterId('Skyshrike Harpy'), level: 3,
      stats: { mhp: 460, mmp: 30, atk: 64, def: 32, mat: 30, mdf: 24, agi: 78, luk: 30 },
      exp: 44, gold: 32, drops: [{ kind: 'item', id: 3, chance: 40 }],
      stageId: stage('verdant'), aiDifficulty: 'normal',
    },
    {
      id: 3, name: 'Bog Mireling', description: 'It spits from the mud and never lets you close the distance for free.',
      fighterId: fighterId('Bog Mireling'), level: 4,
      stats: { mhp: 560, mmp: 60, atk: 60, def: 48, mat: 58, mdf: 44, agi: 40, luk: 26 },
      exp: 56, gold: 44, drops: [{ kind: 'item', id: 4, chance: 30 }],
      stageId: stage('verdant'), aiDifficulty: 'normal',
    },
    {
      id: 4, name: 'Stone Ogre', description: 'One swing ends fights. He is in no hurry to swing.',
      fighterId: fighterId('Stone Ogre'), level: 6,
      stats: { mhp: 980, mmp: 20, atk: 98, def: 80, mat: 12, mdf: 30, agi: 26, luk: 18 },
      exp: 96, gold: 88, drops: [{ kind: 'item', id: 2, chance: 30 }],
      stageId: stage('frost'), aiDifficulty: 'normal',
    },
    {
      id: 5, name: 'Shield Acolyte', description: 'She guards everything. Punching harder only tires you out.',
      fighterId: fighterId('Shield Acolyte'), level: 5,
      stats: { mhp: 720, mmp: 80, atk: 72, def: 96, mat: 40, mdf: 70, agi: 44, luk: 32 },
      exp: 80, gold: 72, drops: [{ kind: 'item', id: 5, chance: 25 }],
      stageId: stage('moonlit'), aiDifficulty: 'normal',
    },
    {
      id: 6, name: 'Garrick', description: 'The school bully. He hits like a grown man and knows it.',
      fighterId: fighterId('Garrick'), level: 7,
      stats: { mhp: 1100, mmp: 40, atk: 108, def: 86, mat: 20, mdf: 50, agi: 56, luk: 34 },
      exp: 320, gold: 420, drops: [],
      stageId: stage('moonlit'), aiDifficulty: 'hard', paletteTint: '#d96a5a',
    },
    /* Wildlife and wanderers that fill the road between trials. */
    {
      id: 7, name: 'Stormcrow', description: 'A black bird with a taste for shiny things.',
      fighterId: fighterId('Stormcrow'), level: 3,
      stats: { mhp: 340, mmp: 30, atk: 54, def: 26, mat: 24, mdf: 20, agi: 84, luk: 36 },
      exp: 28, gold: 16, drops: [{ kind: 'item', id: 3, chance: 35 }],
      stageId: stage('verdant'), aiDifficulty: 'easy',
    },
    {
      id: 8, name: 'Dire Wolf', description: 'Bigger than a hound and twice as patient.',
      fighterId: fighterId('Dire Wolf'), level: 5,
      stats: { mhp: 640, mmp: 20, atk: 84, def: 44, mat: 18, mdf: 28, agi: 70, luk: 26 },
      exp: 66, gold: 42, drops: [],
      stageId: stage('verdant'), aiDifficulty: 'normal',
    },
    {
      id: 9, name: 'Cave Bear', description: 'It was asleep. It is not asleep now.',
      fighterId: fighterId('Cave Bear'), level: 6,
      stats: { mhp: 880, mmp: 20, atk: 96, def: 70, mat: 16, mdf: 34, agi: 34, luk: 22 },
      exp: 92, gold: 60, drops: [{ kind: 'item', id: 2, chance: 25 }],
      stageId: stage('frost'), aiDifficulty: 'normal',
    },
    {
      id: 10, name: 'Dust Bandit', description: 'A road thief with more nerve than skill.',
      fighterId: fighterId('Dust Bandit'), level: 3,
      stats: { mhp: 460, mmp: 40, atk: 62, def: 44, mat: 24, mdf: 32, agi: 52, luk: 38 },
      exp: 38, gold: 42, drops: [{ kind: 'item', id: 1, chance: 30 }],
      stageId: stage('verdant'), aiDifficulty: 'normal',
    },
    {
      id: 11, name: 'Saltfang Pirate', description: 'A cutlass-swinging raider far from any sea.',
      fighterId: fighterId('Saltfang Pirate'), level: 4,
      stats: { mhp: 560, mmp: 30, atk: 70, def: 46, mat: 20, mdf: 34, agi: 58, luk: 36 },
      exp: 48, gold: 55, drops: [{ kind: 'item', id: 1, chance: 30 }],
      stageId: stage('verdant'), aiDifficulty: 'normal',
    },
    {
      id: 12, name: 'Ember Soldier', description: 'A watchman of the ruins, loyal to whoever pays.',
      fighterId: fighterId('Ember Soldier'), level: 5,
      stats: { mhp: 680, mmp: 40, atk: 74, def: 62, mat: 26, mdf: 40, agi: 40, luk: 28 },
      exp: 62, gold: 68, drops: [{ kind: 'item', id: 2, chance: 20 }],
      stageId: stage('moonlit'), aiDifficulty: 'normal',
    },
    {
      id: 13, name: 'Gloomwolf', description: 'A lean predator that hunts in the dark.',
      fighterId: fighterId('Gloomwolf'), level: 4,
      stats: { mhp: 520, mmp: 20, atk: 78, def: 42, mat: 18, mdf: 30, agi: 74, luk: 30 },
      exp: 52, gold: 30, drops: [],
      stageId: stage('verdant'), aiDifficulty: 'normal',
    },
  ];
}

function makeTroops(enemies: Enemy[], stages: FightStage[]): Troop[] {
  const enemyId = (name: string) => enemies.find((e) => e.name === name)?.id ?? 1;
  const ruins = stages.find((s) => s.name.includes('Ruins'))?.id;
  const verdant = stages.find((s) => s.name.includes('Verdant'))?.id;
  const temple = stages.find((s) => s.name.includes('Temple'))?.id;
  const frost = stages.find((s) => s.name.includes('Frost'))?.id;
  return [
    {
      id: 1, name: 'Training Effigy', members: [{ enemyId: enemyId('Training Effigy') }],
      stageId: temple, victoryText: 'The effigy comes apart in a puff of straw.',
    },
    {
      id: 2, name: 'Skyshrike Harpy', members: [{ enemyId: enemyId('Skyshrike Harpy') }],
      stageId: verdant, victoryText: 'The harpy shrieks and wheels away.',
    },
    {
      id: 3, name: 'Bog Mireling', members: [{ enemyId: enemyId('Bog Mireling') }],
      stageId: verdant, victoryText: 'The mireling sinks back into the mud, beaten.',
    },
    {
      id: 4, name: 'Stone Ogre', members: [{ enemyId: enemyId('Stone Ogre') }],
      stageId: frost, victoryText: 'The ogre topples like a felled tower.',
    },
    {
      id: 5, name: 'Shield Acolyte', members: [{ enemyId: enemyId('Shield Acolyte') }],
      stageId: ruins, victoryText: 'The acolyte lowers her shield - and bows.',
    },
    {
      id: 6, name: 'Garrick', members: [{ enemyId: enemyId('Garrick') }],
      stageId: ruins, victoryText: 'Garrick hits the dirt, and stays there.',
      defeatText: 'Garrick stands over you, laughing...',
    },
    /* Wandering companies and beast packs. Several are multi-member on
       purpose: a troop is a gauntlet of duels, so two wolves means two fights
       with a breather between them. */
    {
      id: 7, name: 'Murder of Crows', members: [{ enemyId: enemyId('Stormcrow') }, { enemyId: enemyId('Stormcrow') }],
      stageId: verdant, victoryText: 'The crows wheel away, cawing.',
    },
    {
      id: 8, name: 'Dire Wolf Pack', members: [{ enemyId: enemyId('Dire Wolf') }, { enemyId: enemyId('Dire Wolf') }],
      stageId: verdant, victoryText: 'The pack limps away into the trees.',
    },
    {
      id: 9, name: 'Cave Bear', members: [{ enemyId: enemyId('Cave Bear') }],
      stageId: frost, victoryText: 'The bear crashes down and is still.',
    },
    {
      id: 10, name: 'Dust Bandit', members: [{ enemyId: enemyId('Dust Bandit') }],
      stageId: verdant, victoryText: 'The bandit flees into the brush.',
    },
    {
      id: 11, name: 'Saltfang Raiders', members: [{ enemyId: enemyId('Saltfang Pirate') }],
      stageId: verdant, victoryText: 'The pirate curses and dives into the undergrowth.',
    },
    {
      id: 12, name: 'Ember Patrol', members: [{ enemyId: enemyId('Ember Soldier') }, { enemyId: enemyId('Ember Soldier') }],
      stageId: ruins, victoryText: 'The patrol falls back, discipline broken.',
    },
    {
      id: 13, name: 'Gloomwolf', members: [{ enemyId: enemyId('Gloomwolf') }],
      stageId: verdant, victoryText: 'The wolf melts back into the shadows.',
    },
  ];
}

/**
 * The demo roster, with each fighter's class moves fitted.
 *
 * The class owns the input; the fighter owns the state. Rook (a Vanguard) fires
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
/** A fighter who has not learned any specials yet: only the basic attacks.
    Rook starts here; the story installs his class moves later. */
function withoutSpecials(fighter: Fighter): Fighter {
  return {
    ...fighter,
    commands: fighter.commands.filter((command) => command.name !== 'Fireball' && command.name !== 'Rising Star'),
  };
}

function makeFighters(): Fighter[] {
  return [
    {
      ...withoutSpecials(createNativeFighter({
        id: 'fighter_rook', name: 'Rook', displayName: 'Rook', palette: 'azure', archetype: 'brawler',
        description: 'A student with more heart than technique. For now.',
        ai: { aggression: 0.62, comboChance: 0.55, blockChance: 0.3, jumpChance: 0.3 },
      })),
      moves: [
        // Every one of Rook's specials waits for the fireball lesson (switch 9).
        { mechanicKey: mechanicKeyFor('qcf', 'punch'), button: 'x', name: 'Cadence Palm', state: 1000, enabled: true, requiredSwitch: 9 },
        { mechanicKey: mechanicKeyFor('qcf', 'punch'), button: 'y', name: 'Greater Cadence Palm', state: 1000, enabled: true, requiredSwitch: 9 },
        { mechanicKey: mechanicKeyFor('qcfForward', 'punch'), button: 'x', name: 'Rising Oath', state: 1100, enabled: true, requiredSwitch: 9 },
        { mechanicKey: mechanicKeyFor('qcb', 'kick'), button: 'a', name: 'Vault Kick', state: 1000, enabled: true, requiredSwitch: 9 },
      ],
    },
    {
      ...createNativeFighter({
        id: 'fighter_mira', name: 'Mira', displayName: 'Mira', palette: 'amethyst', archetype: 'mystic',
        description: 'A scholar-mage who dances around her opponents.',
        ai: { aggression: 0.48, comboChance: 0.6, blockChance: 0.35, jumpChance: 0.25, preferredRange: 74 },
      }),
      moves: [
        { mechanicKey: mechanicKeyFor('qcf', 'punch'), button: 'x', name: 'Moonlit Bolt', state: 1000, enabled: true },
        { mechanicKey: mechanicKeyFor('chargeBack', 'punch'), button: 'x', name: 'Charged Moon', state: 1000, enabled: true },
      ],
    },
    createNativeFighter({
      id: 'fighter_brann', name: 'Brann', displayName: 'Brann', palette: 'ember', archetype: 'brute',
      description: 'A towering shield who hits like a falling gate.',
      stats: { life: 1150, attack: 108, defence: 112, walkFwd: 2.2, walkBack: 1.9 },
      ai: { aggression: 0.58, comboChance: 0.3, blockChance: 0.55, jumpChance: 0.08, preferredRange: 62 },
    }),
    createNativeFighter({
      id: 'fighter_sunni', name: 'Sunni', displayName: 'Sunni', palette: 'gold', archetype: 'mystic',
      description: 'A healer whose light cuts as readily as it mends.',
      ai: { aggression: 0.44, comboChance: 0.5, blockChance: 0.45, jumpChance: 0.18 },
    }),
    createNativeFighter({
      id: 'fighter_mireling', name: 'Bog Mireling', displayName: 'Bog Mireling', palette: 'emerald', archetype: 'mystic',
      description: 'A mud-thing that spits from range and sinks away when approached.',
      stats: { life: 820, attack: 70, defence: 74, walkFwd: 1.7, walkBack: 1.6, jumpNeutral: 6.2 },
      ai: { aggression: 0.4, comboChance: 0.3, blockChance: 0.2, jumpChance: 0.05, reactionFrames: 16, preferredRange: 96 },
    }),
    createNativeFighter({
      id: 'fighter_bandit', name: 'Dust Bandit', displayName: 'Dust Bandit', palette: 'crimson', archetype: 'duelist',
      description: 'A quick-handed highway robber.',
      stats: { life: 820, attack: 92, defence: 74 },
      ai: { aggression: 0.7, comboChance: 0.45, blockChance: 0.2, jumpChance: 0.3, reactionFrames: 9 },
    }),
    createNativeFighter({
      id: 'fighter_wolf', name: 'Gloomwolf', displayName: 'Gloomwolf', palette: 'shadow', archetype: 'brute', species: 'wolf',
      description: 'A feral shadow that lunges without warning.',
      stats: { life: 700, attack: 96, defence: 66, walkFwd: 3.2, jumpFwd: 9 },
      ai: { aggression: 0.85, comboChance: 0.35, blockChance: 0.08, jumpChance: 0.42, reactionFrames: 7, preferredRange: 42 },
    }),
    /* The wandering roster: soldiers of fortune and beasts of the wild. Each
       is a full native fighter, so they play, animate and show portraits the
       same way the named cast does. */
    createNativeFighter({
      id: 'fighter_pirate', name: 'Saltfang Pirate', displayName: 'Saltfang Pirate', palette: 'crimson', archetype: 'duelist',
      description: 'A sea-robber who followed a river inland and stayed for the plunder.',
      stats: { life: 880, attack: 94, defence: 78, walkFwd: 2.8 },
      ai: { aggression: 0.68, comboChance: 0.45, blockChance: 0.25, jumpChance: 0.3, reactionFrames: 10 },
    }),
    createNativeFighter({
      id: 'fighter_soldier', name: 'Ember Soldier', displayName: 'Ember Soldier', palette: 'frost', archetype: 'brawler',
      description: 'A disciplined watchman still wearing the old keep\'s colors.',
      stats: { life: 980, attack: 90, defence: 100, walkFwd: 2.4 },
      ai: { aggression: 0.5, comboChance: 0.4, blockChance: 0.5, jumpChance: 0.12, reactionFrames: 9, preferredRange: 62 },
    }),
    createNativeFighter({
      id: 'fighter_harpy', name: 'Skyshrike Harpy', displayName: 'Skyshrike Harpy', palette: 'amethyst', archetype: 'duelist', species: 'harpy',
      description: 'A screeching half-bird that punishes anyone who jumps at her.',
      stats: { life: 780, attack: 88, defence: 60, walkFwd: 3.0, jumpNeutral: 10.5, jumpFwd: 10 },
      ai: { aggression: 0.75, comboChance: 0.4, blockChance: 0.15, jumpChance: 0.7, reactionFrames: 7, preferredRange: 52 },
    }),
    createNativeFighter({
      id: 'fighter_ogre', name: 'Stone Ogre', displayName: 'Stone Ogre', palette: 'gold', archetype: 'brute',
      description: 'Slow as a landslide and about as stoppable.',
      stats: { life: 1450, attack: 122, defence: 104, walkFwd: 1.8, walkBack: 1.4 },
      ai: { aggression: 0.82, comboChance: 0.25, blockChance: 0.1, jumpChance: 0.02, reactionFrames: 13, preferredRange: 46 },
    }),
    createNativeFighter({
      id: 'fighter_acolyte', name: 'Shield Acolyte', displayName: 'Shield Acolyte', palette: 'frost', archetype: 'duelist',
      description: 'A patient warden who lets you exhaust yourself on her guard.',
      stats: { life: 900, attack: 84, defence: 118, walkFwd: 2.3 },
      ai: { aggression: 0.28, comboChance: 0.35, blockChance: 0.92, jumpChance: 0.04, reactionFrames: 6, preferredRange: 60 },
    }),
    createNativeFighter({
      id: 'fighter_garrick', name: 'Garrick', displayName: 'Garrick', palette: 'crimson', archetype: 'brute',
      description: 'The school tough. Heavy hands, heavier boots, and no doubt at all.',
      stats: { life: 1250, attack: 112, defence: 92, walkFwd: 2.4, walkBack: 2.0 },
      ai: { aggression: 0.85, comboChance: 0.5, blockChance: 0.35, jumpChance: 0.12, reactionFrames: 8, preferredRange: 50 },
    }),
    createNativeFighter({
      id: 'fighter_effigy', name: 'Training Effigy', displayName: 'Training Effigy', palette: 'ember', archetype: 'brute',
      description: 'Straw and old wood on a post. It will not go easy, but it will go down.',
      stats: { life: 380, attack: 38, defence: 26, walkFwd: 1.2, walkBack: 1.0, jumpNeutral: 4.5 },
      ai: { aggression: 0.25, comboChance: 0.1, blockChance: 0.02, jumpChance: 0, reactionFrames: 20, preferredRange: 44 },
    }),
    createNativeFighter({
      id: 'fighter_direwolf', name: 'Dire Wolf', displayName: 'Dire Wolf', palette: 'shadow', archetype: 'brute', species: 'wolf',
      description: 'A hulking wolf with a hunter\'s patience.',
      stats: { life: 780, attack: 102, defence: 68, walkFwd: 3.4, jumpFwd: 9 },
      ai: { aggression: 0.9, comboChance: 0.3, blockChance: 0.06, jumpChance: 0.4, reactionFrames: 6, preferredRange: 40 },
    }),
    createNativeFighter({
      id: 'fighter_bear', name: 'Cave Bear', displayName: 'Cave Bear', palette: 'ember', archetype: 'brute', species: 'bear',
      description: 'A mountain of fur and claws that guards the deep woods.',
      stats: { life: 1250, attack: 112, defence: 96, walkFwd: 2.0, walkBack: 1.6 },
      ai: { aggression: 0.6, comboChance: 0.25, blockChance: 0.15, jumpChance: 0.05, reactionFrames: 12, preferredRange: 48 },
    }),
    createNativeFighter({
      id: 'fighter_stormcrow', name: 'Stormcrow', displayName: 'Stormcrow', palette: 'amethyst', archetype: 'duelist', species: 'crow',
      description: 'A black bird that rides the wind and pecks at eyes.',
      stats: { life: 560, attack: 76, defence: 48, walkFwd: 3.6, jumpNeutral: 10, jumpFwd: 11 },
      ai: { aggression: 0.65, comboChance: 0.5, blockChance: 0.05, jumpChance: 0.65, reactionFrames: 5, preferredRange: 38 },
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

/* The Cadence road. Hearthmere trains you, four keepers each teach one habit,
   and Sir Varr's sanctum asks for all of them. Every area is a plain map with
   events - the fights are ordinary troops, so a maker can open any of this in
   the editor and see how it was built. */

function fighterGraphic(fighterId: string, direction: 2 | 4 | 6 | 8 = 2): PageGraphic {
  return { type: 'fighter', fighterId, index: 0, direction, pattern: 0, opacity: 255 };
}

function throughFlags(): EventPage['flags'] {
  return { through: true, directionFix: false, walkAnime: true, stepAnime: false, alwaysOnTop: false };
}

/** An exit that only opens once a Cadence mark is earned. */
function markGate(
  id: number, x: number, y: number,
  options: { switchId: number; mapId: number; tx: number; ty: number; dir?: 2 | 4 | 6 | 8; blocked: string },
): MapEvent {
  return mapEvent(id, 'Cadence Gate', x, y, [
    page([
      {
        type: 'conditional',
        condition: { kind: 'switch', id: options.switchId, value: true },
        then: [transfer(options.mapId, options.tx, options.ty, options.dir ?? 6)],
        else: [text('', options.blocked)],
      },
    ], { trigger: 'touch', priority: 'below' }),
  ]);
}

/** A keeper: a talk intro, one duel, a mark and a keepsake. */
function trialEvent(
  id: number, x: number, y: number,
  options: {
    name: string;
    fighterId: string;
    troopId: number;
    markSwitch: number;
    rewardArmorId: number;
    rewardGold: number;
    intro: string[];
    victory: string[];
    defeated: string;
  },
): MapEvent {
  return mapEvent(id, options.name, x, y, [
    page([
      ...options.intro.map((line) => text('', line)),
      {
        type: 'battle', troopId: options.troopId, canEscape: true, canLose: true,
        victory: [
          { type: 'switch', id: options.markSwitch, value: true },
          { type: 'variable', id: 1, operation: 'add', operandKind: 'constant', value: 1 },
          { type: 'changeItem', kind: 'armor', id: options.rewardArmorId, operation: 'add', amount: 1 },
          { type: 'changeGold', operation: 'add', amount: options.rewardGold },
          { type: 'flashScreen', color: 'gold', duration: 50 },
          ...options.victory.map((line) => text('', line)),
        ],
        defeat: [text('Rook', 'Not yet. Breathe, block, and try again.')],
        escape: [text('', 'You slip away. The keeper waits.')],
      },
    ], { graphic: fighterGraphic(options.fighterId) }),
    page([
      text('', options.defeated),
    ], {
      graphic: fighterGraphic(options.fighterId),
      conditions: { switch1: { id: options.markSwitch, value: true } },
      priority: 'below',
      flags: throughFlags(),
    }),
  ]);
}

/** A roadside stone that states the lesson in plain language. */
function whisperEvent(id: number, x: number, y: number, lines: string[]): MapEvent {
  return mapEvent(id, 'Whisper of the Cadence', x, y, [
    page([...lines.map((line) => text('', line))], {
      graphic: tileGraphic(T.crystalSmall),
      priority: 'below',
    }),
  ]);
}

function hearthmereMap(): GameMap {
  const width = 32;
  const height = 22;
  const ground = blankLayer(width, height);
  const deco = blankLayer(width, height);
  const over = blankLayer(width, height);
  fillRect(ground, 0, 0, width, height, T.grass);

  // The main road and the plaza.
  fillRect(ground, 0, 10, width, 2, T.road);
  fillRect(ground, 15, 6, 2, 8, T.road);
  fillRect(ground, 13, 12, 7, 6, T.stoneFloor);

  // Homes and halls.
  building(ground, 4, 2, 7, 5);      // inn, door (7,6)
  building(ground, 21, 2, 7, 5);     // shop, door (24,6)
  building(ground, 4, 13, 6, 5);     // dojo, door (7,17)
  building(ground, 21, 13, 7, 5);    // elder hall, door (24,17)

  // Pond and garden.
  fillRect(ground, 3, 19, 6, 2, T.water);
  paint(ground, 3, 19, T.waterEdge);
  fillRect(deco, 2, 18, 8, 1, T.sand);
  for (let x = 12; x <= 14; x++) paint(over, x, 19, T.fence);
  for (let y = 18; y <= 20; y++) paint(over, 14, y, T.fence);

  // Flowers and trees.
  for (const [x, y] of [[12, 6], [18, 7], [2, 8], [29, 4], [12, 18], [20, 19], [26, 19], [2, 11]]) paint(deco, x, y, T.flowers);
  for (const [x, y] of [[1, 4], [2, 5], [29, 2], [30, 3], [1, 15], [2, 16], [29, 17], [30, 18], [12, 20], [20, 21]]) paint(over, x, y, T.tree);

  borderTrees(ground, width, height, [[31, 10], [31, 11]]);

  const gate = (id: number, y: number): MapEvent => markGate(id, 31, y, {
    switchId: 10, mapId: 3, tx: 1, ty: 10,
    blocked: 'Mira folds her arms. "Not until you survive one lesson at the dojo, dork."',
  });

  const events: MapEvent[] = [
    /* The opening: Garrick puts Rook in the dirt and Mira sees it happen. */
    mapEvent(1, 'Garrick', 19, 14, [
      page([
        text('', 'Hearthmere Academy. The last bell has rung.'),
        text('Garrick', 'Look what the cat dragged in. Nice stance, Rook. Very brave. Very stupid.'),
        text('Rook', 'I\'m not fighting you, Garrick.'),
        text('Garrick', 'That\'s the smartest thing you\'ve said all year. Doesn\'t save you, though.'),
        { type: 'shakeScreen', power: 5, duration: 24 },
        { type: 'flashScreen', color: 'red', duration: 20 },
        text('', 'Garrick\'s fist is a lot heavier than the schoolyard average. Rook hits the dirt.'),
        text('Mira', 'Garrick. That\'s enough.'),
        text('Garrick', 'Whatever. Friday, Rook. The old bridge. If you\'re not there, I\'ll find you.'),
        text('', 'Garrick walks off. Mira looks down at you.'),
        text('Mira', 'You have no stance at all. Get up. My family\'s dojo is this way.'),
        { type: 'switch', id: 1, value: true },
      ], { trigger: 'autorun', graphic: graphic('rogue', 4) }),
      page([
        text('Garrick', 'Friday, dork. The old bridge. Bring a splint.'),
      ], { graphic: graphic('rogue', 4), conditions: { switch1: { id: 1, value: true } } }),
    ]),
    mapEvent(2, 'Mira', 13, 13, [
      page([
        text('Mira', 'You keep getting knocked down in front of everyone. Why?'),
        text('Rook', '...Because I keep getting back up?'),
        text('Mira', 'Hm. That\'s half of it. The other half is technique.'),
        text('Mira', 'My family runs the dojo southwest of here. If you want Friday to not be a funeral, come with me.'),
        {
          type: 'choices', prompt: 'Train with Mira?', cancelOption: 1,
          options: [
            {
              text: 'Yes - teach me',
              commands: [
                { type: 'partyMember', actorId: 2, operation: 'add' },
                { type: 'switch', id: 2, value: true },
                text('Mira', 'Good answer. Keep up, dork.'),
              ],
            },
            { text: 'No', commands: [text('Mira', 'Then I\'ll bring flowers on Friday.')] },
          ],
        },
      ], { graphic: graphic('mage', 2), conditions: { switch1: { id: 1, value: true } } }),
      page([], { graphic: blankGraphic(), flags: throughFlags(), conditions: { actor: { id: 2, inParty: true } } }),
    ]),
    mapEvent(3, 'Elder Maeve', 16, 14, [
      page([
        text('Elder Maeve', 'Rook? What happened to your face?'),
      ], { graphic: graphic('elder', 2) }),
      page([
        text('Elder Maeve', 'That Garrick boy is a menace. And Mira\'s family are the finest fighters in the valley. If she offers to help you, say yes.'),
      ], { graphic: graphic('elder', 2), conditions: { switch1: { id: 1, value: true } } }),
      page([
        text('Elder Maeve', 'The dojo is southwest of the square. Go learn something, Rook. Anything.'),
      ], { graphic: graphic('elder', 2), conditions: { switch1: { id: 2, value: true } } }),
      page([
        text('Elder Maeve', 'The road east runs through the family\'s training circuit - four days of it. Come back in one piece.'),
      ], { graphic: graphic('elder', 2), conditions: { switch1: { id: 10, value: true } } }),
      page([
        text('Elder Maeve', 'You beat Garrick. In front of the whole school. Rook - your grandmother would have laughed until she cried.'),
        text('', 'CADENCE OF THE CHOSEN\n~ End of Week One ~', { position: 'middle' }),
      ], { graphic: graphic('elder', 2), conditions: { switch1: { id: 7, value: true } } }),
    ]),
    mapEvent(4, 'Innkeeper Elin', 8, 7, [
      page([
        text('Innkeeper Elin', 'Welcome to the Hearth & Home! A warm bed and a hot meal, twenty gold.'),
        {
          type: 'choices', prompt: 'Rest for 20 gold?', cancelOption: 1,
          options: [
            {
              text: 'Rest (20 Gold)',
              commands: [
                {
                  type: 'conditional', condition: { kind: 'gold', op: '>=', value: 20 },
                  then: [
                    { type: 'changeGold', operation: 'sub', amount: 20 },
                    { type: 'recoverAll', actorId: 1 },
                    { type: 'recoverAll', actorId: 2 },
                    { type: 'recoverAll', actorId: 3 },
                    { type: 'recoverAll', actorId: 4 },
                    { type: 'flashScreen', color: 'white', duration: 40 },
                    text('Innkeeper Elin', 'There now, good as new. Try not to bleed on the sheets again.'),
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
    mapEvent(5, 'Merchant Wren', 24, 8, [
      page([
        text('Merchant Wren', 'For a student on the road: the good stuff, no markup worth worrying about.'),
        {
          type: 'shop', purchaseOnly: false,
          goods: [
            { kind: 'item', id: 1 }, { kind: 'item', id: 4 }, { kind: 'item', id: 5 },
            { kind: 'weapon', id: 1 }, { kind: 'armor', id: 5 }, { kind: 'armor', id: 9 },
          ],
        },
      ], { graphic: graphic('merchant', 4) }),
    ]),
    mapEvent(6, 'Dojo Door', 7, 17, [
      page([transfer(2, 9, 10, 8)], { priority: 'below' }),
    ]),
    gate(7, 10),
    gate(8, 11),
    mapEvent(9, 'Villager', 12, 9, [
      page([
        text('Villager', 'Mira\'s family? They\'ve run that dojo for generations. All of them, fighters. Even the grandmother. *Especially* the grandmother.'),
      ], {
        graphic: graphic('villager'),
        movement: { type: 'random', speed: 2, frequency: 2, route: [], repeat: false, skippable: false, wait: false },
      }),
    ]),
    mapEvent(10, 'Schoolkid', 18, 13, [
      page([
        text('Child', 'Is it true Garrick\'s going to kill you on Friday?'),
        text('Rook', 'He\'s going to try.'),
      ], { graphic: graphic('child', 6) }),
    ]),
    mapEvent(11, 'Road Sign', 19, 9, [
      page([
        text('', 'EAST: the Cadence training circuit.\nSOUTHWEST: Mira\'s family dojo.\nTHE SQUARE: Elder Maeve.'),
      ], { graphic: tileGraphic(T.sign), priority: 'below' }),
    ]),
    mapEvent(12, 'Old Chest', 29, 14, [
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
    mapEvent(13, 'Gate Watch', 29, 9, [
      page([
        text('Guard', 'I keep the gate, you keep the training. Fair trade.'),
        text('Guard', 'Harpy first. She punishes anyone who jumps at her - so don\'t. Block, and let her come down.'),
      ], { graphic: graphic('guard', 4) }),
    ]),
    mapEvent(14, 'Elder Hall Door', 24, 17, [
      page([
        text('', 'The elder hall is dark and quiet. A note on the door reads: "In the square if you need me. - Maeve"'),
      ], { priority: 'below' }),
    ]),
    mapEvent(15, 'Cadence Singer', 14, 16, [
      page([
        text('Singer', 'Listen - the Cadence has a tune to it.'),
        { type: 'callCommon', id: 1 },
      ], { graphic: graphic('villager', 8) }),
    ]),
    mapEvent(16, 'Inn Door', 7, 6, [
      page([
        text('', 'The Hearth & Home Inn. Elin takes guests in the courtyard.'),
      ], { priority: 'below' }),
    ]),
  ];

  return {
    id: 1,
    name: 'Hearthmere',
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
    note: 'The starting town. Talk to Elder Maeve, train in the dojo, then take the road east.',
    scrollType: 'none',
    parallaxX: 0,
    parallaxY: 0,
  };
}

function dojoMap(): GameMap {
  const width = 18;
  const height = 12;
  const ground = blankLayer(width, height);
  const walls = blankLayer(width, height);
  const deco = blankLayer(width, height);
  fillRect(ground, 0, 0, width, height, T.woodFloor);
  fillRect(walls, 0, 0, width, 3, T.wall);
  for (let y = 3; y < height; y++) {
    paint(walls, 0, y, T.woodWall);
    paint(walls, width - 1, y, T.woodWall);
  }
  fillRect(walls, 0, height - 1, width, 1, T.woodWall);
  paint(walls, 9, height - 1, T.door);
  fillRect(deco, 5, 5, 8, 5, T.rugGold);
  paint(deco, 2, 3, T.torch);
  paint(deco, 15, 3, T.torch);
  paint(deco, 8, 3, T.banner);
  paint(deco, 13, 9, T.crate);

  const events: MapEvent[] = [
    mapEvent(1, 'Master Ivo', 6, 6, [
      page([
        text('Master Ivo', 'Mira? She went to the square. Come back with her, or don\'t come back.'),
      ], { graphic: graphic('guard', 6) }),
      page([
        text('Master Ivo', 'So. Mira brings home a stray.'),
        text('Mira', 'Grandfather. He\'s fighting Garrick on Friday.'),
        text('Master Ivo', 'Garrick. Heavy hands, heavy feet, no patience. And you know nothing - which is the only good news I\'ve heard all day. Nothing is easy to fill.'),
        text('Master Ivo', 'Lesson one: you do not win by hitting. You win by not being hit, then hitting.'),
        text('Mira', 'Block with BACK. Low attacks must be blocked low. Don\'t jump in blind.'),
        text('Master Ivo', 'The effigy does not care about your feelings. Hit it until it stops.'),
        {
          type: 'battle', troopId: 1, canEscape: false, canLose: true,
          victory: [
            { type: 'switch', id: 10, value: true },
            { type: 'changeItem', kind: 'item', id: 1, operation: 'add', amount: 3 },
            { type: 'flashScreen', color: 'gold', duration: 40 },
            text('Master Ivo', 'Adequate. Now take the road east - it teaches faster than I do.'),
            text('Mira', 'Four days of training. Then Friday. We\'ll be with you the whole way.'),
          ],
          defeat: [
            text('Master Ivo', 'Up. Again. The Cadence does not scold - it repeats. Come back when you are ready.'),
          ],
          escape: [],
        },
      ], { graphic: graphic('guard', 6), conditions: { actor: { id: 2, inParty: true } } }),
      page([
        text('Master Ivo', 'The road east is open. Remember: block first, swing second, never jump in blind.'),
      ], { graphic: graphic('guard', 6), conditions: { switch1: { id: 10, value: true } } }),
    ]),
    mapEvent(2, 'Brann', 14, 5, [
      page([
        text('Brann', 'I\'m Mira\'s uncle. If you\'re going out on the road, you\'ll need someone who can take a punch while you learn to throw one.'),
        text('Brann', 'Don\'t argue. I\'m coming.'),
        { type: 'partyMember', actorId: 3, operation: 'add' },
        text('Mira', 'Uncle Brann, he has to *learn*. You can\'t just hit things for him.'),
        text('Brann', 'I won\'t. I\'ll hit things *near* him.'),
      ], { graphic: graphic('knight', 4), conditions: { switch1: { id: 10, value: true }, actor: { id: 3, inParty: false } } }),
      page([
        text('Brann', 'Guard up, Rook. I\'ll take the heavy one.'),
      ], { graphic: graphic('knight', 4), conditions: { actor: { id: 3, inParty: true } } }),
    ]),
    mapEvent(3, 'Sparring Ring', 12, 8, [
      page([
        text('', 'A scuffed ring in the floor. The effigy is still standing.'),
        {
          type: 'battle', troopId: 1, canEscape: true, canLose: true,
          victory: [text('Brann', 'Cleaner. Again, whenever you like.')],
          defeat: [text('Brann', 'That is what practice is for.')],
          escape: [],
        },
      ], { graphic: tileGraphic(T.crate), priority: 'below' }),
    ]),
    mapEvent(4, 'Dojo Exit', 9, 11, [
      page([transfer(1, 7, 18, 2)], { trigger: 'touch', priority: 'below' }),
    ]),
    mapEvent(5, 'Wall Banner', 8, 3, [
      page([
        text('', 'The banner reads: "A duel is a conversation. Let your foe speak first."'),
      ], { graphic: tileGraphic(T.banner), priority: 'below' }),
    ]),
    mapEvent(6, 'Student', 15, 9, [
      page([
        text('Student', 'Master Ivo says the harpy on the road is a lesson about jumping. I learned it twice. My ribs remember.'),
      ], { graphic: graphic('child', 4) }),
    ]),
  ];

  return {
    id: 2,
    name: 'Mira Family Dojo',
    width,
    height,
    tilesetId: 2,
    layers: [ground, walls, deco],
    events,
    encounters: [],
    encounterSteps: 0,
    encounterEnabled: false,
    bgm: 'dojo',
    battleStageId: 'stage_dojo',
    note: 'The family dojo. Master Ivo teaches the basics; the exit is at the bottom.',
    scrollType: 'none',
    parallaxX: 0,
    parallaxY: 0,
  };
}

function whisperingWayMap(): GameMap {
  const width = 32;
  const height = 20;
  const ground = blankLayer(width, height);
  const deco = blankLayer(width, height);
  const over = blankLayer(width, height);
  fillRect(ground, 0, 0, width, height, T.grass);

  // A winding road: west entry -> up -> east -> down -> east exit.
  fillRect(ground, 0, 9, 10, 3, T.dirtPath);
  fillRect(ground, 8, 3, 3, 8, T.dirtPath);
  fillRect(ground, 9, 3, 15, 3, T.dirtPath);
  fillRect(ground, 21, 3, 3, 12, T.dirtPath);
  fillRect(ground, 22, 13, 10, 3, T.dirtPath);

  // A stream crossing the south half.
  fillRect(ground, 16, 16, 2, 4, T.water);
  paint(ground, 16, 16, T.waterEdge);
  fillRect(deco, 14, 17, 6, 2, T.bridge);

  const patches: [number, number, number, number][] = [
    [3, 4, 5, 3], [13, 9, 4, 3], [24, 5, 5, 4], [3, 14, 4, 3], [13, 16, 5, 2],
  ];
  for (const [x, y, w, h] of patches) fillRect(deco, x, y, w, h, T.tallGrass);

  for (const [x, y] of [
    [2, 3], [3, 3], [7, 4], [11, 4], [13, 2], [14, 2], [20, 4], [21, 7], [25, 8],
    [19, 11], [21, 12], [14, 12], [5, 12], [4, 16], [2, 18], [7, 17], [8, 18],
    [10, 18], [25, 3], [27, 4], [28, 3], [29, 16], [28, 18], [25, 17], [19, 19],
    [12, 19], [3, 19], [13, 15], [22, 10], [26, 9],
  ]) paint(over, x, y, T.tree);
  for (const [x, y] of [[6, 8], [16, 8], [23, 17], [27, 13], [11, 16], [15, 4], [30, 8], [30, 10]]) {
    paint(over, x, y, x % 2 === 0 ? T.rock : T.bush);
  }
  paint(deco, 9, 19, T.mushroom);
  paint(deco, 18, 17, T.mushroom);
  paint(deco, 26, 6, T.sign);

  borderTrees(ground, width, height, [[0, 10], [0, 11], [31, 14], [31, 15]]);

  const events: MapEvent[] = [
    mapEvent(1, 'West Exit', 0, 10, [
      page([transfer(1, 30, 10, 6)], { trigger: 'touch', priority: 'below' }),
    ]),
    mapEvent(2, 'West Exit', 0, 11, [
      page([transfer(1, 30, 10, 6)], { trigger: 'touch', priority: 'below' }),
    ]),
    trialEvent(3, 15, 4, {
      name: 'Skyshrike Harpy',
      fighterId: 'fighter_harpy',
      troopId: 2,
      markSwitch: 3,
      rewardArmorId: 10,
      rewardGold: 120,
      intro: [
        'Day One. Mira folds her arms at the treeline. "She lives in the air. You do not."',
        'A harpy drops out of the canopy, already screaming.',
      ],
      victory: [
        'Mira: "You stayed on the ground. Look at that - you can learn."',
        'The harpy\'s feather drifts into your hand. One day down.',
      ],
      defeated: 'The harpy circles high above, watching. Day One is done.',
    }),
    whisperEvent(4, 13, 6, [
      'Mira\'s training note:',
      '"What lives in the air will always beat you there. Do not race it. Wait for the floor."',
      'Block her dive. Punish her landing.',
    ]),
    markGate(5, 31, 14, {
      switchId: 3, mapId: 4, tx: 1, ty: 10,
      blocked: 'The gate holds. Day One is not yet done.',
    }),
    markGate(6, 31, 15, {
      switchId: 3, mapId: 4, tx: 1, ty: 10,
      blocked: 'The gate holds. Day One is not yet done.',
    }),
    mapEvent(7, 'Traveler', 5, 7, [
      page([
        text('Traveler', 'First keeper\'s the harpy. She taught my brother to stop jumping. He walks with a limp now, but he stopped.'),
      ], { graphic: graphic('villager', 6) }),
    ]),
    mapEvent(8, 'Mossy Chest', 14, 16, [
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
    mapEvent(9, 'Trail Sign', 26, 7, [
      page([
        text('', 'THE CADENCE ROAD\n← Hearthmere\n→ Mirefen Marsh (Harpy\'s mark required)'),
      ], { graphic: tileGraphic(T.sign), priority: 'below' }),
    ]),
  ];

  return {
    id: 3,
    name: 'Whispering Way',
    width,
    height,
    tilesetId: 1,
    layers: [ground, deco, over],
    events,
    encounters: [
      { troopId: 7, weight: 2, regionSet: [] },
      { troopId: 8, weight: 2, regionSet: [] },
      { troopId: 10, weight: 3, regionSet: [] },
      { troopId: 13, weight: 2, regionSet: [] },
    ],
    encounterSteps: 26,
    encounterEnabled: true,
    bgm: 'forest',
    battleStageId: 'stage_verdant',
    note: 'First stretch of the Cadence road: harpy trial, wandering beasts.',
    scrollType: 'none',
    parallaxX: 0,
    parallaxY: 0,
  };
}

function mirefenMap(): GameMap {
  const width = 30;
  const height = 20;
  const ground = blankLayer(width, height);
  const deco = blankLayer(width, height);
  const over = blankLayer(width, height);
  fillRect(ground, 0, 0, width, height, T.grass);

  // Water pools.
  fillRect(ground, 5, 5, 6, 4, T.water);
  paint(ground, 5, 5, T.waterEdge);
  fillRect(ground, 18, 12, 7, 4, T.water);
  paint(ground, 18, 12, T.waterEdge);
  fillRect(ground, 8, 16, 4, 3, T.waterDeep);

  // West entry -> south -> east -> north -> east exit.
  fillRect(ground, 0, 9, 8, 3, T.dirtPath);
  fillRect(ground, 5, 10, 3, 7, T.dirtPath);
  fillRect(ground, 6, 14, 17, 3, T.dirtPath);
  fillRect(ground, 20, 9, 3, 7, T.dirtPath);
  fillRect(ground, 21, 9, 9, 3, T.dirtPath);

  const patches: [number, number, number, number][] = [
    [3, 4, 4, 3], [13, 5, 5, 3], [12, 10, 4, 3], [24, 14, 4, 3], [2, 14, 3, 4],
  ];
  for (const [x, y, w, h] of patches) fillRect(deco, x, y, w, h, T.tallGrass);

  for (const [x, y] of [
    [2, 3], [3, 3], [14, 4], [12, 4], [26, 5], [27, 5], [4, 12], [2, 18], [13, 18],
    [20, 17], [24, 18], [27, 17], [28, 13], [24, 7], [18, 4], [9, 3],
  ]) paint(over, x, y, T.tree);
  for (const [x, y] of [[7, 8], [17, 8], [23, 17], [10, 12], [15, 17]]) paint(over, x, y, T.bush);
  paint(deco, 4, 16, T.mushroom);
  paint(deco, 19, 8, T.mushroom);
  paint(deco, 8, 8, T.sign);

  borderTrees(ground, width, height, [[0, 10], [0, 11], [29, 10], [29, 11]]);

  const events: MapEvent[] = [
    mapEvent(1, 'West Exit', 0, 10, [
      page([transfer(3, 30, 14, 6)], { trigger: 'touch', priority: 'below' }),
    ]),
    mapEvent(2, 'West Exit', 0, 11, [
      page([transfer(3, 30, 14, 6)], { trigger: 'touch', priority: 'below' }),
    ]),
    trialEvent(3, 14, 15, {
      name: 'Bog Mireling',
      fighterId: 'fighter_mireling',
      troopId: 3,
      markSwitch: 4,
      rewardArmorId: 11,
      rewardGold: 150,
      intro: [
        'Day Two. Brann cracks his knuckles. "This one won\'t come to you. So you go to it. Carefully."',
        'The mireling rises out of the path with a wet laugh, already backing away.',
      ],
      victory: [
        'Brann: "You walked it down. Good. Now do it again on Friday."',
        'A pearl of marsh-glass rolls to your feet. Two days down.',
      ],
      defeated: 'The mireling has sunk back into the mud. Day Two is done.',
    }),
    whisperEvent(4, 12, 12, [
      'Brann\'s training note:',
      '"A coward who keeps his distance is still a coward. Block what he throws, take the ground he gives, and make him pay for the space."',
    ]),
    markGate(5, 29, 10, {
      switchId: 4, mapId: 5, tx: 1, ty: 9,
      blocked: 'The gate holds. Day Two is not yet done.',
    }),
    markGate(6, 29, 11, {
      switchId: 4, mapId: 5, tx: 1, ty: 9,
      blocked: 'The gate holds. Day Two is not yet done.',
    }),
    mapEvent(7, 'Marsh Hermit', 4, 13, [
      page([
        text('Hermit', 'Mireling taught me patience. You cannot outrun a thing that lives in the mud - you can only outlast it.'),
      ], { graphic: graphic('elder', 6) }),
    ]),
    mapEvent(8, 'Soggy Chest', 24, 17, [
      page([
        text('', 'The chest is half-sunk, but the seal held: two Mana Tonics and a Hi-Potion.'),
        { type: 'changeItem', kind: 'item', id: 4, operation: 'add', amount: 2 },
        { type: 'changeItem', kind: 'item', id: 2, operation: 'add', amount: 1 },
        { type: 'playSe', name: 'chest', volume: 80 },
        { type: 'selfSwitch', letter: 'A', value: true },
      ], { graphic: tileGraphic(T.crate), priority: 'below' }),
      page([
        text('', 'The soggy chest is empty.'),
      ], { graphic: tileGraphic(T.crate), priority: 'below', conditions: { selfSwitch: 'A' } }),
    ]),
    mapEvent(9, 'Sunni', 26, 8, [
      page([
        text('Sunni', 'You\'re the boy Mira dragged home. You look half-beaten already.'),
        text('Rook', 'That\'s because I am.'),
        text('Sunni', 'Hm. Honest. I\'m Sunni - Mira\'s sister. She fixes stances; I make sure people survive them.'),
        text('Sunni', 'I\'m coming along. Someone has to keep you breathing until Friday.'),
        { type: 'partyMember', actorId: 4, operation: 'add' },
        text('Mira', 'Sunni, he has to learn to do this himself.'),
        text('Sunni', 'He will. I\'ll just be standing behind him with a very large lantern.'),
      ], { graphic: graphic('cleric', 4), conditions: { switch1: { id: 4, value: true }, actor: { id: 4, inParty: false } } }),
      page([
        text('Sunni', 'Drink water. You\'re not invincible, whatever Brann tells you.'),
      ], { graphic: graphic('cleric', 4), conditions: { actor: { id: 4, inParty: true } } }),
    ]),
  ];

  return {
    id: 4,
    name: 'Mirefen Marsh',
    width,
    height,
    tilesetId: 1,
    layers: [ground, deco, over],
    events,
    encounters: [
      { troopId: 3, weight: 2, regionSet: [] },
      { troopId: 8, weight: 2, regionSet: [] },
      { troopId: 9, weight: 1, regionSet: [] },
      { troopId: 13, weight: 3, regionSet: [] },
    ],
    encounterSteps: 28,
    encounterEnabled: true,
    bgm: 'forest',
    battleStageId: 'stage_verdant',
    note: 'Second stretch: mireling trial in the marsh.',
    scrollType: 'none',
    parallaxX: 0,
    parallaxY: 0,
  };
}

function ogresPassMap(): GameMap {
  const width = 28;
  const height = 18;
  const ground = blankLayer(width, height);
  const deco = blankLayer(width, height);
  const over = blankLayer(width, height);
  fillRect(ground, 0, 0, width, height, T.snow);

  // West entry -> down -> east -> up -> east exit.
  fillRect(ground, 0, 8, 6, 3, T.stonePath);
  fillRect(ground, 4, 9, 3, 7, T.stonePath);
  fillRect(ground, 5, 13, 13, 3, T.stonePath);
  fillRect(ground, 15, 7, 3, 7, T.stonePath);
  fillRect(ground, 16, 6, 12, 3, T.stonePath);

  // Rocks and pines.
  for (const [x, y] of [
    [2, 3], [3, 4], [1, 12], [2, 13], [8, 5], [9, 4], [7, 9], [11, 8], [12, 9],
    [20, 10], [21, 11], [19, 4], [20, 3], [24, 4], [25, 5], [23, 12], [24, 13],
    [3, 16], [9, 16], [14, 17], [22, 16], [26, 15],
  ]) paint(over, x, y, y % 3 === 0 ? T.tree : T.rock);
  fillRect(over, 0, 0, width, 2, T.cliff);
  fillRect(over, 0, height - 2, width, 2, T.cliff);
  fillRect(over, 0, 0, 1, height, T.cliff);
  fillRect(over, width - 1, 0, 1, height, T.cliff);
  // Carve the two road mouths back out.
  paint(ground, 0, 9, T.stonePath);
  paint(over, 0, 8, T.blank);
  paint(over, 0, 10, T.blank);
  paint(over, 27, 6, T.blank);
  paint(over, 27, 7, T.blank);
  paint(over, 27, 8, T.blank);

  paint(deco, 7, 12, T.sign);
  paint(deco, 18, 8, T.sign);

  const events: MapEvent[] = [
    mapEvent(1, 'West Exit', 0, 9, [
      page([transfer(4, 28, 10, 6)], { trigger: 'touch', priority: 'below' }),
    ]),
    trialEvent(2, 12, 14, {
      name: 'Stone Ogre',
      fighterId: 'fighter_ogre',
      troopId: 4,
      markSwitch: 5,
      rewardArmorId: 12,
      rewardGold: 180,
      intro: [
        'Day Three. Master Ivo is waiting in the pass, which should be impossible. "The ogre is stronger than you. That is fine. Let him swing first."',
        'A stone ogre unfolds from the rocks. Every swing of his could end the fight.',
      ],
      victory: [
        'Ivo: "You did not trade blows with a mountain. You waited. That is the whole secret."',
        'The ogre\'s belt is yours. Three days down.',
      ],
      defeated: 'The stone ogre sits in the pass, resting. Day Three is done.',
    }),
    whisperEvent(3, 10, 11, [
      'Ivo\'s training note:',
      '"The strong are slow. Let them be strong into empty air, and they will hand you their back."',
      'Block his swing. Punish the recovery.',
    ]),
    markGate(4, 27, 6, {
      switchId: 5, mapId: 6, tx: 12, ty: 12,
      blocked: 'The shrine doors are shut. Day Three is not yet done.',
    }),
    markGate(5, 27, 7, {
      switchId: 5, mapId: 6, tx: 12, ty: 12,
      blocked: 'The shrine doors are shut. Day Three is not yet done.',
    }),
    mapEvent(6, 'Mountaineer', 3, 5, [
      page([
        text('Mountaineer', 'Shrine\'s up ahead. The acolyte inside doesn\'t attack much - she just doesn\'t let you win.'),
      ], { graphic: graphic('guard', 4) }),
    ]),
    mapEvent(7, 'Frozen Chest', 22, 10, [
      page([
        text('', 'You chip the ice away: a Hi-Potion and an Antidote.'),
        { type: 'changeItem', kind: 'item', id: 2, operation: 'add', amount: 1 },
        { type: 'changeItem', kind: 'item', id: 5, operation: 'add', amount: 1 },
        { type: 'playSe', name: 'chest', volume: 80 },
        { type: 'selfSwitch', letter: 'A', value: true },
      ], { graphic: tileGraphic(T.crate), priority: 'below' }),
      page([
        text('', 'The frozen chest is empty.'),
      ], { graphic: tileGraphic(T.crate), priority: 'below', conditions: { selfSwitch: 'A' } }),
    ]),
  ];

  return {
    id: 5,
    name: 'Ogre\'s Pass',
    width,
    height,
    tilesetId: 4,
    layers: [ground, deco, over],
    events,
    encounters: [
      { troopId: 9, weight: 2, regionSet: [] },
      { troopId: 11, weight: 2, regionSet: [] },
      { troopId: 12, weight: 1, regionSet: [] },
    ],
    encounterSteps: 30,
    encounterEnabled: true,
    bgm: 'snow',
    battleStageId: 'stage_snow',
    note: 'Third stretch: the ogre trial in the mountain pass.',
    scrollType: 'none',
    parallaxX: 0,
    parallaxY: 0,
  };
}

function shrineMap(): GameMap {
  const width = 24;
  const height = 16;
  const ground = blankLayer(width, height);
  const walls = blankLayer(width, height);
  const deco = blankLayer(width, height);
  fillRect(ground, 0, 0, width, height, T.caveFloor);
  fillRect(walls, 0, 0, width, 2, T.caveWall);
  fillRect(walls, 0, height - 2, width, 2, T.caveWall);
  fillRect(walls, 0, 0, 2, height, T.caveWall);
  fillRect(walls, width - 2, 0, 2, height, T.caveWall);
  paint(walls, 12, 14, T.door);
  paint(deco, 12, 2, T.arch);
  fillRect(deco, 10, 3, 4, 10, T.rugGold);
  paint(deco, 12, 4, T.altar);
  for (const [x, y] of [[4, 4], [19, 4], [4, 11], [19, 11]]) fillRect(walls, x, y, 1, 2, T.pillar);
  for (const [x, y] of [[7, 3], [16, 3], [7, 10], [16, 10]]) paint(deco, x, y, T.torch);
  paint(deco, 5, 8, T.bones);

  const events: MapEvent[] = [
    trialEvent(1, 12, 6, {
      name: 'Shield Acolyte',
      fighterId: 'fighter_acolyte',
      troopId: 5,
      markSwitch: 6,
      rewardArmorId: 13,
      rewardGold: 220,
      intro: [
        'Day Four. Mira\'s mother waits in the aisle with a shield older than the shrine.',
        '"Last day," she says. "A wall cannot be punched down. Show me what my daughter taught you."',
      ],
      victory: [
        'The Acolyte lowers her shield and bows. "Then you are ready for Friday."',
        'Her ward is yours. Four days down.',
      ],
      defeated: 'The Acolyte stands aside, patient as ever. Day Four is done.',
    }),
    whisperEvent(2, 9, 8, [
      'The Acolyte\'s training note:',
      '"Wait for the door, or stop knocking and find another way."',
    ]),
    mapEvent(3, 'Sanctum Door', 12, 2, [
      page([
        {
          type: 'conditional',
          condition: { kind: 'switch', id: 9, value: true },
          then: [
            text('', 'The old stair climbs to the bridge. Garrick is waiting.'),
            transfer(7, 9, 9, 8),
          ],
          else: [
            {
              type: 'conditional',
              condition: { kind: 'switch', id: 6, value: true },
              then: [
                text('Mira', 'Four days. You don\'t even stand like the same dork.'),
                text('Master Ivo', 'He doesn\'t. But form without fire is just dancing. Watch closely, boy.'),
                text('', 'Ivo cups his hands at his side. A spark gathers, then roars into a white-hot palm.'),
                { type: 'flashScreen', color: 'gold', duration: 50 },
                text('Master Ivo', 'The Cadence Palm. It is not a punch. It is everything you have learned, thrown at once.'),
                text('Mira', 'Now you try.'),
                text('', 'Rook breathes in. The spark answers.'),
                { type: 'switch', id: 9, value: true },
                text('Master Ivo', 'There. Now go meet your bully. And Rook - bring him back alive. That is an order.'),
              ],
              else: [text('', 'The door is sealed. Day Four is not yet done.')],
            },
          ],
        },
      ], { priority: 'below' }),
    ]),
    mapEvent(4, 'Shrine Exit', 12, 14, [
      page([transfer(5, 26, 6, 2)], { trigger: 'touch', priority: 'below' }),
    ]),
    mapEvent(5, 'Offering Chest', 4, 3, [
      page([
        text('', 'An offering chest: 200 gold and a Mana Tonic.'),
        { type: 'changeGold', operation: 'add', amount: 200 },
        { type: 'changeItem', kind: 'item', id: 4, operation: 'add', amount: 1 },
        { type: 'playSe', name: 'chest', volume: 80 },
        { type: 'selfSwitch', letter: 'A', value: true },
      ], { graphic: tileGraphic(T.crate), priority: 'below' }),
      page([
        text('', 'The offering chest is empty.'),
      ], { graphic: tileGraphic(T.crate), priority: 'below', conditions: { selfSwitch: 'A' } }),
    ]),
    mapEvent(6, 'Warden\'s Chest', 19, 3, [
      page([
        text('', 'A warden\'s chest: Chain Mail and a Hi-Potion.'),
        { type: 'changeItem', kind: 'armor', id: 6, operation: 'add', amount: 1 },
        { type: 'changeItem', kind: 'item', id: 2, operation: 'add', amount: 1 },
        { type: 'playSe', name: 'chest', volume: 80 },
        { type: 'selfSwitch', letter: 'A', value: true },
      ], { graphic: tileGraphic(T.crate), priority: 'below' }),
      page([
        text('', 'The warden\'s chest is empty.'),
      ], { graphic: tileGraphic(T.crate), priority: 'below', conditions: { selfSwitch: 'A' } }),
    ]),
  ];

  return {
    id: 6,
    name: 'Sunken Shrine',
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
    note: 'Fourth keeper: the Shield Acolyte. The sanctum door is at the top.',
    scrollType: 'none',
    parallaxX: 0,
    parallaxY: 0,
  };
}

function sanctumMap(): GameMap {
  const width = 18;
  const height = 12;
  const ground = blankLayer(width, height);
  const walls = blankLayer(width, height);
  const deco = blankLayer(width, height);
  fillRect(ground, 0, 0, width, height, T.caveFloor);
  fillRect(walls, 0, 0, width, 2, T.caveWall);
  fillRect(walls, 0, height - 2, width, 2, T.caveWall);
  fillRect(walls, 0, 0, 2, height, T.caveWall);
  fillRect(walls, width - 2, 0, 2, height, T.caveWall);
  paint(walls, 9, 10, T.stairs);
  paint(walls, 9, 11, T.door);
  fillRect(deco, 7, 3, 4, 7, T.rugGold);
  fillRect(walls, 4, 3, 1, 2, T.pillar);
  fillRect(walls, 13, 3, 1, 2, T.pillar);
  fillRect(walls, 4, 8, 1, 2, T.pillar);
  fillRect(walls, 13, 8, 1, 2, T.pillar);
  paint(deco, 8, 2, T.altar);
  paint(deco, 9, 2, T.altar);
  paint(deco, 3, 3, T.torch);
  paint(deco, 14, 3, T.torch);

  const events: MapEvent[] = [
    mapEvent(1, 'Garrick', 9, 4, [
      page([
        text('Garrick', 'You actually came. And you brought the whole freak family.'),
        text('Mira', 'This is his fight, Garrick. We\'re just here to watch him end it.'),
        text('Rook', 'You wanted me dead, Garrick. I\'m right here.'),
        text('Garrick', 'Then stop wasting my Friday.'),
        {
          type: 'battle', troopId: 6, canEscape: false, canLose: false,
          victory: [
            text('Garrick', '...What was that? What *was* that?'),
            text('Rook', 'A week of training. You had three moves. I had a family.'),
            { type: 'flashScreen', color: 'gold', duration: 80 },
            { type: 'switch', id: 7, value: true },
            { type: 'changeGold', operation: 'add', amount: 400 },
            { type: 'playBgm', name: 'victory', volume: 80, loop: false },
            text('', 'Garrick limps away. Mira is grinning at you like you\'ve done something impossible.'),
            text('Mira', 'You know, for a dork, you learn fast.'),
            { type: 'transfer', mapId: 1, x: 16, y: 13, direction: 2, fade: true },
            { type: 'playBgm', name: 'village', volume: 75, loop: true },
            text('Elder Maeve', 'You did it, Rook. The whole school is talking about it. Your grandmother would have laughed until she cried.'),
            { type: 'flashScreen', color: 'gold', duration: 90 },
            text('', 'CADENCE OF THE CHOSEN\n~ End of Week One ~', { position: 'middle' }),
          ],
          defeat: [],
          escape: [],
        },
      ], { graphic: fighterGraphic('fighter_garrick', 4) }),
      page([
        text('', 'The old bridge is quiet. Somewhere in town, Garrick is telling everyone he let you off easy.'),
      ], { priority: 'below', conditions: { switch1: { id: 7, value: true } } }),
    ]),
    mapEvent(2, 'Bridge Exit', 9, 11, [
      page([transfer(6, 12, 3, 2)], { trigger: 'touch', priority: 'below' }),
    ]),
    mapEvent(3, 'Resolve Flame', 3, 9, [
      page([
        text('', 'A quiet flame burns in a cracked bowl. You catch your breath.'),
        { type: 'recoverAll', actorId: 1 },
        { type: 'recoverAll', actorId: 2 },
        { type: 'recoverAll', actorId: 3 },
        { type: 'recoverAll', actorId: 4 },
        { type: 'flashScreen', color: 'gold', duration: 40 },
        { type: 'selfSwitch', letter: 'A', value: true },
      ], { graphic: tileGraphic(T.torch), priority: 'below' }),
      page([
        text('', 'The flame is low now.'),
      ], { graphic: tileGraphic(T.torch), priority: 'below', conditions: { selfSwitch: 'A' } }),
    ]),
  ];

  return {
    id: 7,
    name: 'The Old Bridge',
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
    note: 'Friday, after school. Garrick is waiting on the bridge.',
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
    cadence: { ...DEFAULT_CADENCE_SETTINGS },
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

export function createDemoProject(name = 'Cadence of the Chosen'): Project {
  const title = name;
  const assets = makeAssets();
  const titleAssetId = 'asset_title_cadence';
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
      id: 1, name: 'Cadence Hymn', trigger: 'none', switchId: 0,
      commands: [
        text('', 'The Cadence hums through you: breathe, watch, answer.'),
        { type: 'flashScreen', color: 'gold', duration: 40 },
      ],
    },
    {
      id: 2, name: 'Low Health Warning', trigger: 'parallel', switchId: 8,
      commands: [
        { type: 'wait', frames: 300 },
        text('Rook', 'I can\'t keep this up much longer...'),
        { type: 'switch', id: 8, value: false },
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
      partyActorIds: [1],
      startingGold: 60,
      description: 'A week of training, a girl who can fight, and a bully who wants you dead. Every enemy is a teacher.',
      author: 'RPG Fighting Game Maker',
    },
    maps: [
      hearthmereMap(),
      dojoMap(),
      whisperingWayMap(),
      mirefenMap(),
      ogresPassMap(),
      shrineMap(),
      sanctumMap(),
    ],
    commonEvents,
    switches: [
      { id: 1, name: 'Story Started' },
      { id: 2, name: 'Mira Joined' },
      { id: 3, name: 'Day One' },
      { id: 4, name: 'Day Two' },
      { id: 5, name: 'Day Three' },
      { id: 6, name: 'Day Four' },
      { id: 7, name: 'Garrick Defeated' },
      { id: 8, name: 'Low Health' },
      { id: 9, name: 'Fireball Learned' },
      { id: 10, name: 'Dojo Basics' },
    ],
    variables: [
      { id: 1, name: 'Training Days' },
      { id: 2, name: 'Sparring Wins' },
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
