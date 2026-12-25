/* =========================================================================
   RPG Fighting Game Maker - data model
   The project file is a single portable JSON document. All imported art,
   audio, fighters and stages are embedded as data URLs so a project can be
   moved between machines with one file.
   ========================================================================= */

import type { CadenceSettings } from '../cadencev6/settings';

export type ID = number;

export const SCHEMA_VERSION = 1;

export interface Project {
  schemaVersion: number;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  thumbnail?: string;
  system: SystemData;
  maps: GameMap[];
  commonEvents: CommonEvent[];
  switches: NamedEntry[];
  variables: NamedEntry[];
  tilesets: Tileset[];
  actors: Actor[];
  classes: ClassDef[];
  skills: Skill[];
  items: Item[];
  weapons: EquipItem[];
  armors: EquipItem[];
  enemies: Enemy[];
  troops: Troop[];
  states: StateEffect[];
  fighters: Fighter[];
  stages: FightStage[];
  assets: Asset[];
  /** Editor-managed version history metadata (optional). */
  history?: { savedAt: string; label: string; size: number }[];
}

export interface NamedEntry {
  id: number;
  name: string;
}

/* ------------------------------- System -------------------------------- */

export interface SystemData {
  title: string;
  partyActorIds: number[];
  startMapId: number;
  startX: number;
  startY: number;
  startingGold: number;
  currency: string;
  titleBackgroundAssetId?: string;
  titleBgm: string;
  battleBgm: string;
  victoryBgm: string;
  gameOverBgm: string;
  windowColor: string;
  windowOpacity: number;
  defaultStageId: string;
  battleRounds: number;
  battleTimer: number;
  fightDifficulty: 'easy' | 'normal' | 'hard';
  encounterSteps: number;
  menuEnabled: boolean;
  saveEnabled: boolean;
  showFps: boolean;
  gameOver: 'title' | 'map' | 'event';
  terms: Terms;
  versionLabel: string;
  author: string;
  description: string;
  /**
   * The controls this game ships with.
   *
   * Authored in the editor, saved with the project, and carried into an exported
   * game - so a maker can decide that their game uses Z/X/C rather than the
   * engine's defaults, and every player of it starts with those. A player can
   * still rebind over the top in-game; this is the *default*, not a lock.
   *
   * Optional so a project created before this existed still normalises cleanly
   * (see `normalizeProject`).
   */
  bindings?: InputBindingsData;
  /**
   * Optional CadenceV6 presentation settings. Absence means a legacy project
   * keeps the original renderer/audio behavior; when present it is normalized
   * on load and saved as ordinary JSON with the rest of the project.
   */
  cadence?: Partial<CadenceSettings>;
}

/**
 * Saved bindings, in the shape `src/input/bindings.ts` reads.
 *
 * Stored as loose objects rather than importing the binding types, because this
 * module is the project schema and should not depend on the input layer - an
 * exported `.rfgm` has to stay readable even if the input system is rewritten.
 */
export interface InputBindingsData {
  /** Player 1's bindings. Absent actions fall back to the engine default. */
  player1?: Record<string, BindingData[]>;
  /** Player 2's bindings, for local versus. */
  player2?: Record<string, BindingData[]>;
}

export type BindingData =
  | { device: 'keyboard'; code: string }
  | { device: 'gamepad'; pad: number; button: number }
  | {
    device: 'gamepad';
    pad: number;
    axis: 'lx' | 'ly' | 'rx' | 'ry' | 'lt' | 'rt';
    dir: -1 | 1;
    threshold: number;
  };

export interface Terms {
  level: string;
  hp: string;
  mp: string;
  tp: string;
  exp: string;
  gold: string;
  attack: string;
  defense: string;
  magic: string;
  spirit: string;
  agility: string;
  luck: string;
  items: string;
  skills: string;
  equip: string;
  status: string;
  save: string;
  gameEnd: string;
}

/* -------------------------------- Maps --------------------------------- */

export interface GameMap {
  id: number;
  name: string;
  width: number;
  height: number;
  tilesetId: number;
  /** Tile layers, bottom to top. 0 = empty, otherwise tileIndex + 1. */
  layers: number[][][];
  events: MapEvent[];
  encounters: EncounterEntry[];
  encounterSteps: number;
  encounterEnabled: boolean;
  bgm: string;
  battleStageId: string;
  note: string;
  scrollType: 'none' | 'loop' | 'vertical';
  parallaxAssetId?: string;
  parallaxX: number;
  parallaxY: number;
}

export interface EncounterEntry {
  troopId: number;
  weight: number;
  regionSet: number[];
}

export interface MapEvent {
  id: number;
  name: string;
  x: number;
  y: number;
  pages: EventPage[];
}

export interface EventPage {
  conditions: PageConditions;
  graphic: PageGraphic;
  trigger: 'action' | 'touch' | 'autorun' | 'parallel';
  priority: 'below' | 'same' | 'above';
  movement: PageMovement;
  flags: PageFlags;
  commands: Command[];
}

export interface PageConditions {
  switch1?: { id: number; value: boolean };
  switch2?: { id: number; value: boolean };
  variable?: { id: number; op: '==' | '>=' | '<=' | '>' | '<' | '!='; value: number };
  selfSwitch?: 'A' | 'B' | 'C' | 'D';
  item?: { id: number; has: boolean };
  actor?: { id: number; inParty: boolean };
}

export interface PageGraphic {
  type: 'character' | 'tile' | 'asset' | 'fighter' | 'none';
  characterId?: string;
  tileId?: number;
  assetId?: string;
  fighterId?: string;
  index: number;
  direction: 2 | 4 | 6 | 8;
  pattern: 0 | 1 | 2;
  opacity: number;
}

export interface PageMovement {
  type: 'fixed' | 'random' | 'route';
  speed: number;
  frequency: number;
  route: MoveCommand[];
  repeat: boolean;
  skippable: boolean;
  wait: boolean;
}

export interface PageFlags {
  through: boolean;
  directionFix: boolean;
  walkAnime: boolean;
  stepAnime: boolean;
  alwaysOnTop: boolean;
}

export type MoveCommand =
  | { type: 'move'; dir: 2 | 4 | 6 | 8 | 1 | 3 | 7 | 9 }
  | { type: 'turn'; dir: 2 | 4 | 6 | 8 }
  | { type: 'jump'; dx: number; dy: number }
  | { type: 'wait'; frames: number }
  | { type: 'speed'; value: number }
  | { type: 'through'; value: boolean }
  | { type: 'opacity'; value: number }
  | { type: 'playSe'; name: string }
  | { type: 'script'; code: string };

/* ------------------------------ Commands -------------------------------- */

export type Command =
  | {
      type: 'text';
      text: string;
      speaker: string;
      faceAssetId?: string;
      position: 'bottom' | 'middle' | 'top';
      windowStyle: 'normal' | 'dim' | 'transparent';
    }
  | { type: 'choices'; prompt: string; options: ChoiceOption[]; cancelOption: number }
  | { type: 'conditional'; condition: Condition; then: Command[]; else: Command[] }
  | { type: 'switch'; id: number; value: boolean }
  | {
      type: 'variable';
      id: number;
      operation: 'set' | 'add' | 'sub' | 'mul' | 'div' | 'mod';
      operandKind: 'constant' | 'variable' | 'random';
      value: number;
      varId?: number;
      min?: number;
      max?: number;
    }
  | { type: 'selfSwitch'; letter: 'A' | 'B' | 'C' | 'D'; value: boolean }
  | { type: 'transfer'; mapId: number; x: number; y: number; direction: 2 | 4 | 6 | 8; fade: boolean }
  | { type: 'moveRoute'; eventId: number; route: MoveCommand[]; wait: boolean }
  | { type: 'wait'; frames: number }
  | { type: 'playBgm'; name: string; volume: number; loop: boolean }
  | { type: 'playSe'; name: string; volume: number }
  | { type: 'stopBgm' }
  | {
      type: 'battle';
      troopId: number;
      stageId?: string;
      canEscape: boolean;
      canLose: boolean;
      victory: Command[];
      defeat: Command[];
      escape: Command[];
    }
  | { type: 'shop'; goods: ShopGood[]; purchaseOnly: boolean }
  | { type: 'changeGold'; operation: 'add' | 'sub'; amount: number }
  | { type: 'partyMember'; actorId: number; operation: 'add' | 'remove' }
  | {
      type: 'changeItem';
      kind: 'item' | 'weapon' | 'armor';
      id: number;
      operation: 'add' | 'sub';
      amount: number;
    }
  | {
      type: 'changeActorStat';
      actorId: number;
      stat: 'level' | 'exp' | 'hp' | 'mp' | 'tp' | 'gold';
      operation: 'add' | 'sub' | 'set';
      amount: number;
    }
  | { type: 'recoverAll'; actorId: number }
  | { type: 'changeState'; actorId: number; stateId: number; operation: 'add' | 'remove' }
  | { type: 'comment'; text: string }
  | { type: 'loop'; commands: Command[]; breakCondition?: Condition }
  | { type: 'break' }
  | { type: 'label'; name: string }
  | { type: 'jump'; name: string }
  | { type: 'callCommon'; id: number }
  | {
      type: 'showPicture';
      pictureId: number;
      assetId: string;
      x: number;
      y: number;
      scale: number;
      opacity: number;
    }
  | { type: 'erasePicture'; pictureId: number }
  | { type: 'flashScreen'; color: 'white' | 'black' | 'red' | 'gold'; duration: number }
  | { type: 'shakeScreen'; power: number; duration: number }
  | { type: 'openMenu' }
  | { type: 'saveScreen' }
  | { type: 'gameOver' }
  | { type: 'eraseEvent' }
  | { type: 'waitForInput'; key: 'confirm' | 'cancel' | 'any' }
  | { type: 'script'; code: string };

export interface ChoiceOption {
  text: string;
  commands: Command[];
}

export type Condition =
  | { kind: 'switch'; id: number; value: boolean }
  | {
      kind: 'variable';
      id: number;
      op: '==' | '>=' | '<=' | '>' | '<' | '!=';
      operand: 'constant' | 'variable';
      value: number;
      varId?: number;
    }
  | { kind: 'selfSwitch'; letter: 'A' | 'B' | 'C' | 'D'; value: boolean }
  | { kind: 'actor'; id: number; inParty: boolean }
  | { kind: 'item'; itemType: 'item' | 'weapon' | 'armor'; id: number; has: boolean }
  | { kind: 'gold'; op: '>=' | '<=' | '>' | '<' | '=='; value: number }
  | { kind: 'script'; code: string };

export interface ShopGood {
  kind: 'item' | 'weapon' | 'armor';
  id: number;
  priceOverride?: number;
}

/* ------------------------------ Database -------------------------------- */

export type StatBlock = {
  mhp: number;
  mmp: number;
  atk: number;
  def: number;
  mat: number;
  mdf: number;
  agi: number;
  luk: number;
};

export interface Actor {
  id: number;
  name: string;
  nickname: string;
  classId: number;
  characterId: string;
  fighterId: string;
  faceAssetId?: string;
  battlerAssetId?: string;
  initialLevel: number;
  maxLevel: number;
  baseStats: StatBlock;
  growth: Partial<StatBlock>;
  equips: { weaponId: number; armorId: number; accessoryId: number };
  skills: { level: number; skillId: number }[];
  description: string;
  note: string;
}

export interface ClassDef {
  id: number;
  name: string;
  description: string;
  bonusStats: Partial<StatBlock>;
  growthBonus: Partial<StatBlock>;
  expBase: number;
  expGrowth: number;
  skills: { level: number; skillId: number }[];
  /**
   * The class's fighting mechanics: the inputs it teaches.
   *
   * A class owns *how* a move is activated (quarter circle + punch, charge back
   * then forward, 360 + kick) but never which move comes out. Each mechanic is a
   * named socket, and a character that inherits the class fills the socket with
   * one of its own states - see {@link Fighter.moves} and `data/mechanics`.
   *
   * Optional so projects and MUGEN imports from before classes had mechanics
   * load unchanged: an absent list means "stat block only", and the editor
   * treats a class with no mechanics as one that grants no special inputs.
   */
  mechanics?: import('./mechanics').ClassMechanic[];
}

export interface Skill {
  id: number;
  name: string;
  description: string;
  iconAssetId?: string;
  mpCost: number;
  tpCost: number;
  scope: 'oneEnemy' | 'allEnemies' | 'oneAlly' | 'allAllies' | 'user' | 'none';
  occasion: 'always' | 'battle' | 'menu';
  kind: 'damage' | 'heal' | 'revive' | 'buff' | 'escape' | 'special';
  power: number;
  variance: number;
  hitType: 'physical' | 'magical' | 'none';
  element: string;
  effects: Effect[];
  message: string;
  animation: 'none' | 'flash' | 'sparkle' | 'fire' | 'ice' | 'thunder' | 'heal';
  /** Optional fighting-game move this skill unlocks on the fighter. */
  fighterMoveState?: number;
}

export interface Item {
  id: number;
  name: string;
  description: string;
  iconAssetId?: string;
  price: number;
  consumable: boolean;
  occasion: 'always' | 'battle' | 'menu';
  scope: 'oneEnemy' | 'allEnemies' | 'oneAlly' | 'allAllies' | 'user' | 'none';
  effects: Effect[];
  animation: 'none' | 'flash' | 'sparkle' | 'fire' | 'ice' | 'thunder' | 'heal';
}

export type EquipSlot = 'weapon' | 'armor' | 'accessory';

export interface EquipItem {
  id: number;
  name: string;
  description: string;
  iconAssetId?: string;
  price: number;
  slot: EquipSlot;
  stats: Partial<StatBlock>;
  traits: EquipTrait[];
  animation: 'none' | 'flash' | 'sparkle' | 'fire' | 'ice' | 'thunder' | 'heal';
  twoHanded?: boolean;
  lockParty?: boolean;
}

export interface EquipTrait {
  type: 'resist' | 'boostElement' | 'stateImmunity' | 'special';
  value: string;
  amount: number;
}

export type Effect =
  | { type: 'hp'; amount: number; percent: boolean }
  | { type: 'mp'; amount: number; percent: boolean }
  | { type: 'tp'; amount: number }
  | { type: 'addState'; stateId: number; chance: number }
  | { type: 'removeState'; stateId: number }
  | { type: 'buff'; stat: keyof StatBlock; amount: number; duration: number }
  | { type: 'revive'; percent: number }
  | { type: 'escape' }
  | { type: 'gold'; amount: number };

export interface Enemy {
  id: number;
  name: string;
  description: string;
  fighterId: string;
  level: number;
  stats: StatBlock;
  exp: number;
  gold: number;
  drops: { kind: 'item' | 'weapon' | 'armor'; id: number; chance: number }[];
  stageId?: string;
  aiDifficulty: 'easy' | 'normal' | 'hard';
  paletteTint?: string;
}

export interface Troop {
  id: number;
  name: string;
  members: { enemyId: number }[];
  stageId?: string;
  bgm?: string;
  victoryText?: string;
  defeatText?: string;
}

export interface StateEffect {
  id: number;
  name: string;
  description: string;
  iconColor: string;
  duration: number;
  modifiers: Partial<StatBlock>;
  hpRegen: number;
  mpRegen: number;
  removeOnVictory: boolean;
  removeByDamage: boolean;
}

/* ------------------------------- Assets --------------------------------- */

export interface Asset {
  id: string;
  name: string;
  type: 'image' | 'audio';
  dataUrl: string;
  width?: number;
  height?: number;
  createdAt: string;
}

export interface Tileset {
  id: number;
  name: string;
  imageAssetId: string;
  tileSize: number;
  columns: number;
  /** One entry per tile. */
  flags: { passable: boolean; terrain: number; ladder: boolean; bush: boolean }[];
  note: string;
}

/* ------------------------------- Fighting ------------------------------- */

export interface Box {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export type AnimBlend = 'normal' | 'add' | 'sub';

export interface AnimFrame {
  /** Key into Fighter.sprites, e.g. "0,0". */
  sprite: string;
  offsetX: number;
  offsetY: number;
  ticks: number;
  flipH: boolean;
  flipV: boolean;
  blend: AnimBlend;
  scaleX: number;
  scaleY: number;
  alpha: number;
  clsn1: Box[];
  clsn2: Box[];
  /**
   * MUGEN's Clsn3 size box (push box). Drives `Width`, `p2bodydist` and the
   * edge distances; optional so existing authored art keeps working.
   */
  clsn3?: Box[];
}

export interface FighterAnimation {
  id: number;
  name: string;
  frames: AnimFrame[];
  loopStart: number;
}

export interface FighterSprite {
  src: string;
  w: number;
  h: number;
  ax: number;
  ay: number;
}

export interface StateController {
  /** MUGEN controller name, e.g. ChangeState, HitDef, VelSet. */
  type: string;
  params: { key: string; value: string }[];
  /** `triggerall` lines: every one must be true. */
  triggerAll: string[];
  /**
   * `trigger1`, `trigger2`, ... lines grouped by number. All of the `trigger1`
   * lines must hold, or all of the `trigger2` lines, and so on - the groups are
   * alternatives. Flattening them into one list would OR the conditions and
   * fire moves that should never happen (e.g. Kung Fu Man running on a punch
   * because `statetype = S` was satisfied by the run's own trigger).
   */
  triggers: string[];
  /** Per-number trigger groups. When present this supersedes `triggers`. */
  triggerGroups?: string[][];
}

export interface FighterState {
  id: number;
  name?: string;
  type: 'S' | 'C' | 'A' | 'L';
  moveType: 'I' | 'A' | 'H';
  physics: 'S' | 'C' | 'A' | 'N';
  anim: number;
  ctrl: boolean;
  velset?: { x: number; y: number };
  faceP2?: boolean;
  sprPriority?: number;
  /**
   * `poweradd` in a [Statedef] header: power granted once, when the state is
   * entered. MUGEN characters (including Kung Fu Man) use this on attack
   * states, so it must not be mistaken for a PowerAdd controller.
   */
  powerAdd?: number;
  /**
   * True when the importer supplied this state from MUGEN's common1.cns rather
   * than the character's own files. The runtime needs the distinction: the
   * get-hit timeline belongs to the engine only for the common states, while a
   * state a character authored (even one that overrides common1.cns) runs its
   * own controllers. Inferring it from "has controllers" is wrong now that the
   * common states carry transcribed controller bodies.
   */
  common?: boolean;
  controllers: StateController[];
}

export interface FighterCommand {
  name: string;
  motion: string;
  time: number;
  bufferTime: number;
  /**
   * Only usable while this game switch is on. The fight engine itself has no
   * switches; the game layer filters the command list before a duel, so a
   * fighter can learn a move through the story without losing it from the
   * Fight Lab, where everything is testable.
   */
  requiredSwitch?: number;
}

export interface FighterStats {
  life: number;
  attack: number;
  defence: number;
  walkFwd: number;
  walkBack: number;
  runFwd: number;
  jumpNeutral: number;
  jumpBack: number;
  jumpFwd: number;
  yaccel: number;
  standFriction: number;
  crouchFriction: number;
  airgethitground: number;
  airgethitair: number;
  lieDownTime: number;
  koEchoTime: number;
  airjuggle: number;
  /**
   * `[Size]` widths in world units, split by stance like MUGEN's own size
   * boxes. `ground.front`/`ground.back` are `Width` controller defaults and the
   * source of `p2bodydist`; `height` is what the opponent jumps over.
   */
  size?: FighterSize;
  /**
   * `[Data]` dizzy/guard point pools. MUGEN defaults both to 1000, and they are
   * the meters behind the Dizzy and Guard Break systems: they drain while you
   * are hit or blocking and refill on their own once you are left alone.
   */
  dizzyPoints?: number;
  guardPoints?: number;
  /**
   * Base colour multipliers from `[Palette Keymap]`/`PalFx` defaults. `PalFX`
   * controller values are relative to these in MUGEN (`mul` defaults to 256),
   * so dividing the controller value by 256 is enough; they exist here so an
   * importer can carry a character's default tint through.
   */
  paletteMul?: { r: number; g: number; b: number };
}

/**
 * Presentation overrides a maker sets in the editor.
 *
 * Deliberately presentation-only: scale changes what the fighter looks like
 * and where its sprite is anchored, never its hitboxes, velocities or damage.
 * A scaled fighter hits exactly as hard and from exactly as far as the
 * original - only the camera makes it read bigger or smaller.
 */
export interface FighterOverrides {
  /**
   * Uniform visual scale, 1 = as imported. Unlike `scale`, which is baked in
   * from `localcoord`, this is purely cosmetic and survives a re-import.
   */
  scale?: number;
  /**
   * Horizontal/vertical scale used for a fighter that is stretched rather than
   * resized uniformly; absent means "same as `scale`".
   */
  scaleX?: number;
  scaleY?: number;
  /** Where the sprite sits relative to the feet, in world units. */
  offsetX?: number;
  offsetY?: number;
  /** Flip the artwork horizontally. MUGEN's `facing` is unaffected. */
  mirror?: boolean;
}

export interface FighterSize {
  groundFront: number;
  groundBack: number;
  airFront: number;
  airBack: number;
  height: number;
  /** `attack.dist` - how close the AI (and `inguarddist`) treat the enemy. */
  attackDist: number;
  headPos: [number, number];
  midPos: [number, number];
}

/** One WAV sample from a MUGEN sound bank, ready for the audio graph. */
export interface FighterSound {
  /** `data:audio/wav;base64,...` */
  src: string;
  /** Playback length in seconds, from the WAV chunk headers. */
  duration: number;
  sampleRate: number;
}

export interface Fighter {
  id: string;
  name: string;
  displayName: string;
  author: string;
  description: string;
  source: 'native' | 'mugen';
  sourceInfo?: string;
  /** Native body plan override: beasts and birds draw differently. */
  species?: AnimalSpecies;
  sprites: Record<string, FighterSprite>;
  /**
   * Alternate sprite sets from the DEF's `pal2`..`pal12` .act files, keyed by
   * palette name (e.g. `pal2`). Each entry is a full recoloured sprite map, so
   * `RemapPal` can swap a character's colours at runtime. Absent when the
   * character ships no alternates.
   */
  palettes?: Record<string, Record<string, FighterSprite>>;
  animations: FighterAnimation[];
  states: FighterState[];
  commands: FighterCommand[];
  stats: FighterStats;
  palette: string[];
  portrait?: string;
  icon?: string;
  /** Visual scale applied when drawing (1 = native 320x240 art). */
  scale: number;
  /**
   * Editor overrides. The imported or generated fighter is the source of
   * truth; these adjust how it is presented without touching a single sprite,
   * hitbox or state, so the original DEF/SFF can still be re-imported over the
   * top and only the presentation is lost.
   */
  overrides?: FighterOverrides;
  /**
   * Local coordinate space factor. 1 means the fighter is authored in the
   * engine's own 320x240 world; 0.25 means the DEF declared `localcoord =
   * 1280,720`, so every authored length is four times the world unit.
   * The importer bakes this into stats, hitboxes and sprite scale, and the
   * runtime applies it to state controller values and trigger distances.
   */
  coordScale?: number;
  /**
   * Sound bank, keyed `"group,index"` - the coordinates PlaySnd and
   * HitDef `hitsound` / `guardsound` use. Sounds owned by the fighter are
   * silent `F` entries (`F5,2`), which resolve through here.
   */
  sounds?: Record<string, FighterSound>;
  ai: FighterAI;
  /**
   * Moves fitted to the sockets of this fighter's class.
   *
   * The class supplies the motion (say "quarter circle forward + punch"); these
   * entries say which of this character's states answers it, per strength
   * button. Stored on the fighter rather than the class so two characters can
   * inherit the same class and throw entirely different fireballs, and so a
   * MUGEN import keeps its own movelist untouched.
   *
   * A move whose `mechanicKey` is no longer on the class stays here - switching
   * class must not destroy authoring - and is reported as orphaned in the
   * editor instead of firing.
   */
  moves?: import('./mechanics').CharacterMove[];
  /** MUGEN constants (data section and constants) used by expressions. */
  constants: Record<string, number>;
  warnings: string[];
  createdAt: string;
  updatedAt: string;
}

export interface FighterAI {
  aggression: number;
  comboChance: number;
  blockChance: number;
  jumpChance: number;
  preferredRange: number;
  reactionFrames: number;
}

/** Non-humanoid native fighter body plans. */
export type AnimalSpecies = 'wolf' | 'bear' | 'crow' | 'harpy';

/* -------------------------------- Stages -------------------------------- */

/**
 * How a stage layer's artwork is sized against the view.
 *
 * - `native`: the sprite is authored at 320x240 scale and drawn one world unit
 *   per art pixel. This is what imported MUGEN stages use.
 * - `stretch`: the sprite is scaled non-uniformly until it covers the view
 *   (or the stage width), whatever its own aspect ratio - "stretch to fit".
 * - `fill`: the sprite is scaled uniformly until it covers the view and the
 *   overflow is cropped ("stretch to fill" / cover). Nothing outside the frame
 *   is ever visible, but the image keeps its proportions.
 * - `fit`: the sprite is scaled uniformly, whole, with the gaps left empty
 *   ("letterbox"). Useful for a painted backdrop that must not be cropped.
 *
 * `native` is the default so stages authored before this option existed keep
 * drawing exactly as they did.
 */
export type StageLayerScaleMode = 'native' | 'stretch' | 'fill' | 'fit';

export interface StageLayer {
  name: string;
  frames: { src: string; ticks: number }[];
  x: number;
  y: number;
  deltaX: number;
  deltaY: number;
  tileX: boolean;
  tileY: boolean;
  opacity: number;
  blend: AnimBlend;
  z: number;
  /** 0 = behind fighters, 1 = in front. */
  layerNo: 0 | 1;
  /** How the art is sized against the view. Defaults to `native`. */
  scaleMode?: StageLayerScaleMode;
  /**
   * Extra zoom on top of `scaleMode`, 1 = as authored. A maker can shrink an
   * oversized painted backdrop without resizing the file.
   */
  scale?: number;
}

/** The floor strip a stage drops its fighters onto. */
export interface StageFloor {
  /** `src` is a data URL: a generated ground strip or an imported image. */
  src: string;
  /**
   * Where the strip's *top edge* sits, as a fraction of the view height
   * measured from the top. 0.85 puts the ground line near the bottom of the
   * screen, which is where a fighting game's floor belongs.
   */
  line: number;
  /** Thickness is derived from the art; this thickens an imported strip. */
  thickness: number;
}

export interface FightStage {
  id: string;
  name: string;
  author: string;
  source: 'native' | 'mugen';
  sourceInfo?: string;
  /** Virtual stage width used by the camera. */
  width: number;
  /**
   * Y coordinate of the floor in 320x240 world space, read by every character
   * trigger that assumes MUGEN's 320x240 layout. Kept in step with `floor.line`
   * so the *screen* framing and the *world* geometry never disagree.
   */
  floorY: number;
  /**
   * Floor framing. Absent on stages authored before this option existed; the
   * renderer then derives the line from `floorY` exactly as it used to.
   */
  floor?: StageFloor;
  leftBound: number;
  rightBound: number;
  /** Camera scale; 0.5 shows twice the world and draws fighters half size. */
  zoom: number;
  layers: StageLayer[];
  bgm: string;
  warnings: string[];
  createdAt: string;
  updatedAt: string;
}

/* ------------------------------ Common Event ---------------------------- */

export interface CommonEvent {
  id: number;
  name: string;
  trigger: 'none' | 'autorun' | 'parallel';
  switchId: number;
  commands: Command[];
}

/* ----------------------------- Game Save -------------------------------- */

export interface ActorStateSave {
  actorId: number;
  level: number;
  exp: number;
  hp: number;
  mp: number;
  states: { stateId: number; turns: number }[];
}

export interface GameSave {
  version: number;
  projectId: string;
  projectUpdatedAt: string;
  slot: number;
  savedAt: string;
  playtime: number;
  mapId: number;
  playerX: number;
  playerY: number;
  playerDirection: 2 | 4 | 6 | 8;
  gold: number;
  party: ActorStateSave[];
  items: Record<string, number>;
  weapons: Record<string, number>;
  armors: Record<string, number>;
  equipment?: Record<string, { weaponId: number; armorId: number; accessoryId: number }>;
  switches: Record<string, boolean>;
  variables: Record<string, number>;
  selfSwitches: Record<string, boolean>;
  encounters: number;
  pictureStates?: unknown;
  systemFlags?: Record<string, number>;
}

/* -------------------------- Editor-only types --------------------------- */

export type EditorTab =
  | 'maps'
  | 'database'
  | 'commonEvents'
  | 'fightLab'
  | 'assets'
  | 'system'
  | 'welcome';

export interface FightLabSelection {
  mode: 'fighters' | 'stages' | 'versus';
  fighterId?: string;
  stageId?: string;
  opponentId?: string;
}
