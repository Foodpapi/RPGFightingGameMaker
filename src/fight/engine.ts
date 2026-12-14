/* =========================================================================
   Fight engine. A fixed-tick 2D fighting game core: rounds, timer, camera,
   input mapping, AI opponents, projectiles, hit resolution and knockouts.
   Pure logic with no DOM, so it can run headless in tests.
   ========================================================================= */

import { Fighter, FightStage } from '../data/types';
import { evalNumber, splitMugenList } from './expression';
import { TriggerContext } from './expression';
import { relativeDirection } from './mugen/cmd';
import { availableButtons, MotionFrame, MotionPlan, planMotion } from './aiMotion';
import {
  ExplodInstance, FighterRuntime, FightSound, FightWorld, InputSnapshot,
  ExplodPostype, PaletteEffect, ProjectileInstance, ResolvedHitDef, SparkInstance, SparkKind,
  boxesOverlap, resolveHitDef,
} from './runtime';

/* --------------------------------- input --------------------------------- */

export interface FightInput {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  buttons: string[];
}

export function neutralFightInput(): FightInput {
  return { up: false, down: false, left: false, right: false, buttons: [] };
}

export interface FightSideConfig {
  fighter: Fighter;
  name?: string;
  life?: number;
  attackScale?: number;
  defenceScale?: number;
  ai?: boolean;
  aiLevel?: number;
  startPower?: number;
}

export interface FightEngineOptions {
  stage: FightStage;
  sides: [FightSideConfig, FightSideConfig];
  /** Round wins needed to take the match. */
  rounds?: number;
  timerSeconds?: number;
  difficulty?: 'easy' | 'normal' | 'hard';
  autoStart?: boolean;
  /**
   * Camera scale for this match. Defaults to the stage's own `zoom`, so a
   * maker's framing is used unless a caller (the fight test harness, a cutscene
   * camera) wants a different one for a single bout.
   */
  zoom?: number;
}

export interface FightResult {
  /** 0 = left, 1 = right, -1 = draw. */
  winner: 0 | 1 | -1;
  reason: 'ko' | 'time' | 'double-ko';
  rounds: [number, number];
}

interface AiState {
  decisionTimer: number;
  commandTimer: number;
  command: string | null;
  upTimer: number;
  backTimer: number;
  plan: FightInput;
  /** Frame-by-frame input for the motion currently being performed. */
  motionFrames: MotionFrame[];
  motionStep: number;
}

interface SoundEvent {
  name: FightSound;
  at: number;
}

/** A character sample pulled from an imported sound bank. */
export interface SampleEvent {
  src: string;
  /** MUGEN's 0..100 volume scale; 100 = unity gain. */
  volume: number;
  at: number;
}

const BUTTON_ORDER = ['x', 'y', 'z', 'a', 'b', 'c'];

/** World units visible across the screen at `zoom = 1` (the native 320x240 view). */
export const BASE_VIEW_WIDTH = 320;
/**
 * How far a stage or a `Zoom` controller may pull the camera back.
 *
 * 0.5 doubles the visible width; anything below that turns a 320x240 fighter
 * into an unreadable speck, and MUGEN's own `Zoom` is bounded the same way.
 */
export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 2;

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
}

export class FightEngine implements FightWorld {
  stage: FightStage;
  fighters: FighterRuntime[];
  projectiles: ProjectileInstance[] = [];
  explods: ExplodInstance[] = [];
  sparks: SparkInstance[] = [];
  cameraLeft = 0;
  cameraCenter = 160;
  /**
   * Camera scale, 1 = one screen pixel per `SCALE` world pixels.
   *
   * Below 1 the camera sees more of the stage and the fighters are drawn
   * smaller; the HUD is drawn outside the zoom, so the life bar and timer stay
   * at full size. The renderer applies this, `cameraLeft`/`cameraCenter` and
   * the stage layers are all derived from it, and triggers read it back
   * (`camera`, `zoom`, `screenpos`, `screenwidth`), so a stage that starts
   * zoomed out stays consistent for characters that measure the screen.
   */
  zoom = 1;
  gameTime = 0;
  /** `FirstAttack`: which side landed the round's first contact (null = none). */
  firstAttacker: number | null = null;
  roundNo = 1;
  timeRemaining = 99;
  shake = 0;
  shakeTime = 0;
  /** `EnvShake` parameters: cycles per second, 0-180 degree offset, start tick. */
  shakeFreq = 60;
  shakePhase = 0;
  shakeStart = 0;
  /** 1 = intro, 2 = fight, 3 = round over, 4 = match over. */
  roundState = 1;
  result: FightResult | null = null;

  private wins: [number, number] = [0, 0];
  private winsNeeded: number;
  /** Monotonic tick counter. Drives sine-based effect phases and test traces. */
  frame = 0;
  private timerFrames: number;
  private timerMaxFrames: number;
  private introTimer = 110;
  private roundOverTimer = 0;
  roundWinner: 0 | 1 | -1 = -1;
  private roundReason: FightResult['reason'] = 'ko';
  private soundQueue: SoundEvent[] = [];
  private sampleQueue: SampleEvent[] = [];
  private aiStates: [AiState, AiState];
  private previousButtons: (Set<string> | undefined)[] = [new Set(), new Set()];
  private difficulty: 'easy' | 'normal' | 'hard';
  private lastHitSide: number | null = null;
  private slowMotion = 0;

  constructor(options: FightEngineOptions) {
    this.stage = options.stage;
    this.zoom = clampZoom(options.zoom ?? options.stage.zoom ?? 1);
    this.winsNeeded = Math.max(1, Math.round(options.rounds ?? 1));
    this.difficulty = options.difficulty ?? 'normal';
    const seconds = Math.max(10, Math.round(options.timerSeconds ?? 99));
    this.timerMaxFrames = seconds * 60;
    this.timerFrames = this.timerMaxFrames;
    this.timeRemaining = seconds;

    this.fighters = [];
    const baseAiLevel = this.difficulty === 'easy' ? 0.32 : this.difficulty === 'hard' ? 0.82 : 0.55;
    for (let i = 0; i < 2; i++) {
      const side = options.sides[i];
      const runtime = new FighterRuntime({
        fighter: side.fighter,
        side: i as 0 | 1,
        world: this,
        name: side.name,
        life: side.life,
        attackScale: side.attackScale,
        defenceScale: side.defenceScale,
        ai: side.ai ?? i === 1,
        aiLevel: Math.min(1, Math.max(0, (side.aiLevel ?? 1) * baseAiLevel)),
        startPower: side.startPower,
      });
      // The motion planner needs to know which buttons this character binds, so
      // it never tries to press one that does not exist.
      runtime.aiMotionButtons = availableButtons(runtime.commands);
      this.fighters.push(runtime);
    }
    this.aiStates = [
      this.makeAiState(),
      this.makeAiState(),
    ];
    this.startRound(true);
    if (options.autoStart === false) this.roundState = 1;
  }

  get left(): FighterRuntime {
    return this.fighters[0];
  }

  get right(): FighterRuntime {
    return this.fighters[1];
  }

  opponentOf(fighter: FighterRuntime): FighterRuntime {
    // Helpers share their parent's side, so "the opponent" is the fighter the
    // parent is facing - not `fighters[0]`, which a helper would otherwise read
    // as its own enemy and attack its owner.
    const side = fighter.parent ? fighter.parent.side : fighter.side;
    return this.fighters[side === 0 ? 1 : 0];
  }

  /* -------------------------------- world API --------------------------- */

  addSpark(x: number, y: number, kind: SparkKind, color = '#ffe8a3'): void {
    const count = kind === 'ko' ? 3 : kind === 'special' ? 2 : 1;
    for (let i = 0; i < count; i++) {
      const maxLife = kind === 'ko' ? 46 : kind === 'special' ? 26 : 18;
      this.sparks.push({
        x: x + (Math.random() - 0.5) * 12,
        y: y + (Math.random() - 0.5) * 12,
        vx: (Math.random() - 0.5) * 2.4,
        vy: -Math.random() * 1.5,
        life: maxLife,
        maxLife,
        kind,
        color,
        size: kind === 'ko' ? 18 + Math.random() * 12 : kind === 'special' ? 12 : 7 + Math.random() * 4,
      });
    }
    if (this.sparks.length > 80) this.sparks.splice(0, this.sparks.length - 80);
  }

  queueSound(name: FightSound): void {
    this.soundQueue.push({ name, at: this.gameTime });
    if (this.soundQueue.length > 20) this.soundQueue.shift();
  }

  drainSounds(): FightSound[] {
    const out = this.soundQueue.map((s) => s.name);
    this.soundQueue = [];
    return out;
  }

  /**
   * Character samples are queued alongside the synthesized cues. Playback
   * order matters as little as it does for cues, but the queue is bounded so a
   * runaway PlaySnd cannot grow without limit.
   */
  /**
   * `Pause` and `SuperPause` freeze the whole match, not one fighter: both
   * sides stop for the duration, which is what sells a super move.
   */
  queuePause(frames: number, shake = 0, isSuper = false): void {
    if (isSuper) this.inSuperPause = true;
    for (const fighter of this.fighters) {
      if (fighter.life <= 0) continue;
      fighter.hitstop = Math.max(fighter.hitstop, Math.round(frames));
    }
    if (shake > 0) this.addShake(Math.min(8, shake / 4), Math.round(frames));
  }

  /** True while any fighter is still frozen by a pause. */
  get pausing(): boolean {
    return this.fighters.some((fighter) => fighter.hitstop > 0);
  }

  queueSample(src: string, volume = 100): void {
    this.sampleQueue.push({ src, volume, at: this.gameTime });
    if (this.sampleQueue.length > 20) this.sampleQueue.shift();
  }

  drainSamples(): SampleEvent[] {
    const out = this.sampleQueue;
    this.sampleQueue = [];
    return out;
  }

  /**
   * `ModifyExplod`: re-target an existing explod rather than spawning another.
   * MUGEN matches by `id` and (optionally) `index`, then applies only the
   * parameters present. Spawning a new explod instead - which is what this used
   * to do - duplicates every effect the controller touches.
   */
  modifyExplodFrom(owner: FighterRuntime, params: Map<string, string>, context: TriggerContext): void {
    const get = (...keys: string[]): string | undefined => {
      for (const key of keys) {
        const value = params.get(key);
        if (value !== undefined) return value;
      }
      return undefined;
    };
    const id = get('id') !== undefined ? Math.round(evalNumber(get('id') ?? '-1', context, -1)) : null;
    const index = get('index') !== undefined ? Math.round(evalNumber(get('index') ?? '0', context, 0)) : null;
    const mine = this.explods.filter((explod) => explod.owner === owner && (id === null || id < 0 || explod.animNo === id));
    const targets = index === null || index < 0 ? mine : mine.slice(index, index + 1);
    if (targets.length === 0) return;
    const units = owner.unitScale;
    const posList = splitMugenList(get('pos') ?? '');
    const hasPos = get('pos') !== undefined || get('pos.x') !== undefined || get('pos.y') !== undefined;
    const px = evalNumber(get('pos.x') ?? posList[0] ?? '0', context, 0) * units;
    const py = evalNumber(get('pos.y') ?? posList[1] ?? '0', context, 0) * units;
    const postypeRaw = get('postype');
    for (const explod of targets) {
      if (postypeRaw !== undefined) explod.postype = postypeRaw.trim().toLowerCase() as ExplodPostype;
      if (hasPos) {
        const anchored = owner.resolvePostype(explod.postype ?? 'p1', px, py);
        explod.x = anchored.x;
        explod.y = anchored.y;
        explod.bindOffsetX = px;
        explod.bindOffsetY = py;
      }
      if (get('scale') !== undefined) explod.scale = evalNumber(get('scale') ?? '1', context, 1) * units;
      if (get('removetime') !== undefined) explod.life = evalNumber(get('removetime') ?? '0', context, explod.life);
      if (get('bindtime') !== undefined) explod.bindTime = Math.round(evalNumber(get('bindtime') ?? '0', context, 0));
      if (get('facing') !== undefined) explod.facing = evalNumber(get('facing') ?? '1', context, 1) >= 0 ? 1 : -1;
      /* `vel` is accepted bare as a comma list as well as the dotted form - the
         same split that `Explod` needed, and the reason a bare `vel` was leaving
         up to 120 modify calls with no effect. */
      const velList = splitMugenList(get('vel') ?? '');
      const hasVx = get('vel.x') !== undefined || velList[0] !== undefined;
      const hasVy = get('vel.y') !== undefined || velList[1] !== undefined;
      if (hasVx) explod.vx = evalNumber(get('vel.x') ?? velList[0] ?? '0', context, 0) * units * owner.facing;
      if (hasVy) explod.vy = evalNumber(get('vel.y') ?? velList[1] ?? '0', context, 0) * units;
      if (get('sprpriority') !== undefined) {
        explod.sprPriority = Math.round(evalNumber(get('sprpriority') ?? '0', context, 0));
      }
      /* `anim` swaps the animation, resetting the frame so the new one starts at
         its first frame rather than inheriting a frame index that may not exist. */
      if (get('anim') !== undefined) {
        explod.animNo = Math.round(evalNumber(get('anim') ?? '0', context, explod.animNo));
        explod.frameIndex = 0;
        explod.frameTime = 0;
      }
      /* `trans` is the blend mode; `alpha` is the opacity. Both are authoring
         knobs on an effect that is already on screen. */
      const trans = get('trans');
      if (trans !== undefined) {
        const word = trans.trim().toLowerCase();
        explod.blend = word.startsWith('add') ? 'add' : word.startsWith('sub') ? 'sub' : 'normal';
      }
      if (get('alpha') !== undefined) {
        explod.opacity = Math.max(0, Math.min(1, evalNumber(get('alpha') ?? '1', context, 1)));
      }
    }
  }

  /* ------------------------------- helpers ------------------------------ */

  helpers: FighterRuntime[] = [];

  /**
   * Spawn a `Helper` from a character's Helper controller. The helper shares
   * the parent's fighter definition (states, animations, sprites, sounds) but
   * runs its own state machine, so a move that spawns a projectile-body, a
   * clone or a floating effect behaves the way its author wrote it.
   *
   * MUGEN parameters honoured here: `stateno`, `id`, `keyctrl`, `pos`/`postype`,
   * `facing`, `ownpal` (ignored - single palette), `size`/`xscale` (visual
   * scale), `removetime`, `supermovetime`/`pausemovetime` (treated as
   * removetime). `name`/`anim` are not a helper's business: the helper's own
   * Statedef supplies both.
   */
  addHelperFrom(parent: FighterRuntime, params: Map<string, string>, context: TriggerContext): void {
    const get = (...keys: string[]): string | undefined => {
      for (const key of keys) {
        const value = params.get(key);
        if (value !== undefined) return value;
      }
      return undefined;
    };
    const units = parent.unitScale;
    const stateNo = Math.round(evalNumber(get('stateno') ?? get('value') ?? '0', context, 0));
    const id = Math.round(evalNumber(get('id') ?? '0', context, 0));
    // MUGEN caps helpers per id (default 1 unless `helper.limit` says otherwise)
    // so a move held down does not spawn a helper every frame.
    const limit = Math.max(1, Math.round(evalNumber(get('helper.limit') ?? '1', context, 1)));
    if (parent.helpersOf(id).length >= limit) return;

    /* `pos = 60, -30` is a MUGEN comma list (x first). `evalNumber` on the
       whole string returns 0, which silently parked every helper on its
       parent's axis, so split first and fall back to the `postype.x` form. */
    const posList = splitMugenList(get('pos') ?? '');
    const pxRaw = get('pos.x') ?? get('postype.x') ?? posList[0] ?? '0';
    const pyRaw = get('pos.y') ?? get('postype.y') ?? posList[1] ?? '0';
    const px = evalNumber(pxRaw, context, 0) * units;
    const py = evalNumber(pyRaw, context, 0) * units;
    const postype = (get('postype') ?? 'p1').trim().toLowerCase();
    let baseX = parent.x;
    let baseY = parent.y;
    if (postype === 'p2') {
      const enemy = this.opponentOf(parent);
      baseX = enemy.x;
      baseY = enemy.y;
    } else if (postype === 'front') {
      baseX = parent.x + parent.facing * 40 * units;
    } else if (postype === 'back') {
      baseX = parent.x - parent.facing * 40 * units;
    }

    const index = parent.helpersOf(id).length;
    const helper = new FighterRuntime({
      fighter: parent.fighter,
      side: parent.side,
      world: this,
      name: `${parent.name} helper`,
      parent,
      helperId: id,
      helperIndex: index,
      ai: false,
      keyCtrl: evalNumber(get('keyctrl') ?? '0', context, 0) !== 0,
      life: 1,
      startPower: 0,
      /* The identity and lifetime parameters. Ikemen's Helper controller takes
         36 of these; the ones below are the ones that change what a helper
         *is* rather than merely where it starts. A helper that spawns as the
         wrong type is the difference between a clone that fights and an
         effect that stands still. */
      helperType: Math.round(evalNumber(get('helpertype') ?? '0', context, 0)),
      helperName: (get('name') ?? '').replace(/^"|"$/g, ''),
      ownPal: evalNumber(get('ownpal') ?? '0', context, 0) !== 0,
      immortal: evalNumber(get('immortal') ?? '0', context, 0) !== 0,
      inheritJuggle: Math.round(evalNumber(get('inheritjuggle') ?? '0', context, 0)),
      pauseMovetime: Math.round(evalNumber(get('pausemovetime') ?? '0', context, 0)),
      superMovetime: Math.round(evalNumber(get('supermovetime') ?? '0', context, 0)),
    });
    helper.x = baseX + px * parent.facing;
    helper.y = baseY + py;
    /* `Helper` takes `bindtime` the same way `Explod` does: pin the helper to
       whichever character its `postype` selected, re-resolving the offset every
       frame so it rides its anchor instead of drifting. 157 references in the
       reference corpus, and without it a clone stayed behind when the owner
       moved. `0` means no binding; `-1` lasts for the helper's whole life. */
    const bindTimeRaw = get('bindtime');
    if (bindTimeRaw !== undefined) {
      const bindTime = Math.round(evalNumber(bindTimeRaw, context, 0));
      if (bindTime !== 0) {
        const anchor = postype === 'p2' ? this.opponentOf(parent) : parent;
        helper.bind = {
          anchor,
          offsetX: px * parent.facing,
          offsetY: py,
          time: bindTime < 0 ? -1 : bindTime,
        };
      }
    }
    /* `pos` takes a third value in Ikemen: the depth (z) offset, used by helpers
       that stand in front of or behind the spawner. It is a draw-order offset
       here, not a physics axis. Applied after the base depth copy below so the
       offset is not immediately overwritten. */
    const pzRaw = get('pos.z') ?? posList[2];
    /* `remappal = source, dest` names two palette slots. A helper that spawns
       with the wrong palette is instantly recognisable on screen, so the pair is
       parsed as a MUGEN list rather than through `evalNumber` (which would read
       the whole compound as 0). */
    const remapList = splitMugenList(get('remappal') ?? '');
    if (remapList.length >= 2) {
      helper.remapPal = {
        source: Math.round(evalNumber(remapList[0]!, context, 0)),
        dest: Math.round(evalNumber(remapList[1]!, context, 0)),
      };
    }
    // `facing = 1`/`-1` pins it; anything else inherits the parent's facing.
    const facingRaw = get('facing');
    helper.facing = facingRaw === undefined
      ? parent.facing
      : (evalNumber(facingRaw, context, 1) >= 0 ? 1 : -1);
    helper.depth = parent.depth + (pzRaw === undefined ? 0 : evalNumber(pzRaw, context, 0));
    /* `ownpal`: a helper without it draws with the *spawner's* palette, which is
       why a shadow clone matches its owner. With `ownpal = 1` it keeps its own
       colouring - and `remappal = source, dest` then picks the slot. Getting
       this backwards makes every clone the wrong colour, which is immediately
       visible and very common in characters with a "dark clone" move. */
    if (!helper.ownPal && parent.paletteSlot) {
      helper.setPaletteSlot(parent.paletteSlot);
    }
    if (helper.remapPal && !helper.setPaletteSlot(`pal${helper.remapPal.dest}`)) {
      // A `dest` that names a slot the character does not ship falls back to the
      // spawner's palette rather than to an unstyled sprite.
      if (parent.paletteSlot) helper.setPaletteSlot(parent.paletteSlot);
    }
    /* Scale the drawn art relative to the parent. Characters spell this
       `size.xscale` far more often than the bare `xscale` (91 references vs a
       handful in the reference corpus), and a helper that silently spawned at
       1.0 when the author asked for 0.5 is visibly the wrong size. `size` as a
       plain number is MUGEN's older shorthand for both axes. */
    const xscale = evalNumber(get('size.xscale') ?? get('xscale') ?? get('size') ?? '1', context, 1);
    const yscale = evalNumber(
      get('size.yscale') ?? get('yscale') ?? get('size.xscale') ?? get('xscale') ?? get('size') ?? '1',
      context,
      1,
    );
    helper.scaleMul = Math.max(0.05, Math.min(10, xscale));
    helper.scaleMulY = Math.max(0.05, Math.min(10, yscale));
    // `removetime` (and friends) bound the helper's life; -1 means unlimited.
    const removeTime = evalNumber(get('removetime') ?? get('time') ?? '-1', context, -1);
    helper.helperLife = removeTime > 0 ? Math.round(removeTime) : -1;
    helper.startAnim(0);
    helper.setState(stateNo, true);
    helper.stateTime = -1;
    this.helpers.push(helper);
  }

  /* ------------------------------ palettes ------------------------------ */

  /** Live `BGPalFX` for the stage background. */
  backgroundPalette: PaletteEffect | null = null;

  setBackgroundPalette(effect: PaletteEffect): void {
    this.backgroundPalette = effect;
  }

  /** Advance the stage tint alongside the characters'. */
  private tickBackgroundPalette(): void {
    const effect = this.backgroundPalette;
    if (!effect) return;
    if (effect.time > 0) effect.time--;
    if (effect.time <= 0) this.backgroundPalette = null;
  }

  /**
   * The `AllPalFX` in force this frame. A helper's flash belongs to its parent,
   * and only the newest surviving request is visible, so the last live one wins.
   */
  allPalette(): PaletteEffect | null {
    let best: PaletteEffect | null = null;
    for (const fighter of [...this.fighters, ...this.helpers]) {
      const request = fighter.globalPalFx?.effect;
      if (request && request.time > 0) best = request;
    }
    return best;
  }

  removeHelpersFrom(parent: FighterRuntime, id: number | null): void {
    this.helpers = this.helpers.filter(
      (helper) => helper.parent !== parent || (id !== null && helper.helperId !== id),
    );
  }

  /** Tick every helper and reap the dead/unexpired ones. */
  private updateHelpers(): void {
    if (this.helpers.length === 0) return;
    for (let i = 0; i < this.helpers.length; i++) {
      const helper = this.helpers[i];
      if (helper.dead) continue;
      /* `pausemovetime`/`supermovetime` on a Helper: skip its tick while the
         parent is frozen, spending the budget first. The default 0 means a
         helper stops with its owner, which is what MUGEN does. */
      if (helper.parent && helper.parent.hitstop > 0) {
        if (helper.pauseMovetime > 0) helper.pauseMovetime--;
        else continue;
      }
      // `keyctrl = 0` (the default) means the helper never sees the pad.
      helper.tick(this.snapshotFor(helper, 2 + i, neutralFightInput()));
      /* A bound helper rides its anchor. Applied after the tick so the state
         machine still ran (and can unbind or re-bind from inside), but before
         collision so the helper is where it will be drawn and hit. */
      if (helper.bind) {
        const anchor = helper.bind.anchor;
        helper.x = anchor.x + helper.bind.offsetX;
        helper.y = anchor.y + helper.bind.offsetY;
        if (helper.bind.time > 0) {
          helper.bind.time--;
          if (helper.bind.time === 0) helper.bind = null;
        }
        if (anchor.dead) helper.bind = null;
      }
      if (helper.helperLife > 0) {
        helper.helperLife--;
        if (helper.helperLife === 0) helper.dead = true;
      }
      // A helper that fell out of the stage or lost its parent is gone.
      if (!helper.parent || helper.parent.dead) helper.dead = true;
    }
    this.helpers = this.helpers.filter((helper) => !helper.dead);
  }

  removeExplodsFrom(owner: FighterRuntime, id: number | null, helpers: boolean): void {
    this.explods = this.explods.filter((explod) => {
      if (explod.owner !== owner) return true;
      if (helpers && !explod.helper) return true;
      // `id` selects an explod by the id it was spawned with; without one,
      // MUGEN removes only the explods that have no id at all.
      return id !== null && explod.id !== id;
    });
  }

  setExplodBindTime(owner: FighterRuntime, id: number | null, value: number): void {
    for (const explod of this.explods) {
      if (explod.owner !== owner) continue;
      if (id !== null && explod.id !== id) continue;
      explod.life = Math.max(0, explod.life + value);
    }
  }

  /** `EnvironmentColor`: a scene tint the renderer blends over the stage. */
  environmentColor: { color: string; under: boolean; time: number } | null = null;

  setEnvironmentColor(color: string, under: boolean, time: number): void {
    this.environmentColor = { color, under, time: Math.max(1, time) };
  }

  /** `Zoom`: characters may request a camera scale (super moves, win poses). */
  zoomRequest: { scale: number; time: number } | null = null;

  setZoom(scale: number, time: number): void {
    this.zoomRequest = { scale: clampZoom(scale), time: Math.max(1, time) };
    this.zoom = this.zoomRequest.scale;
  }

  /**
   * Screen shake, in MUGEN's own units.
   *
   * `ampl` is a signed amplitude (negative shakes in the opposite direction on
   * the first frame, which is why characters pass `-6` as often as `6`), `freq`
   * is cycles per second and `phase` is a 0-180 degree start offset. The
   * renderer used to treat the whole thing as a random jitter of one scalar;
   * driving it from a real sine keeps a long shake from looking like noise and
   * makes `freq` mean what the author wrote.
   */
  /**
   * True on ticks spent in a `SuperPause` rather than a hit pause.
   *
   * `Explod.supermove` and `Helper.supermove` are the "keep going during a super
   * freeze" switches, and they are separate from `supermovetime`, which is a
   * *tick budget* for the same idea. Characters use the flag for effects that
   * should always run through a super (a full-screen flash) and the budget when
   * they want a specific number of frames.
   */
  inSuperPause = false;

  addShake(power: number, time: number, freq = 60, phase = 0): void {
    const amplitude = Math.abs(power);
    if (amplitude <= 0 || time <= 0) return;
    this.shake = Math.max(this.shake, amplitude);
    this.shakeTime = Math.max(this.shakeTime, time);
    this.shakeFreq = freq > 0 ? freq : 60;
    this.shakePhase = phase;
    this.shakeStart = this.gameTime;
  }

  /** Current shake offset in stage pixels, as a (horizontal, vertical) pair. */
  shakeOffset(): { x: number; y: number } {
    if (this.shake <= 0 || this.shakeTime <= 0) return { x: 0, y: 0 };
    /* `freq` in MUGEN is cycles per *second*; the tick rate is 60. */
    const cycles = (this.gameTime - this.shakeStart) * (this.shakeFreq / 60);
    const angle = (cycles + this.shakePhase / 180) * Math.PI;
    return { x: Math.sin(angle) * this.shake, y: Math.cos(angle) * this.shake * 0.7 };
  }

  addProjectileFrom(owner: FighterRuntime, params: Map<string, string>, context: TriggerContext): void {
    const get = (...keys: string[]): string | undefined => {
      for (const key of keys) {
        const value = params.get(key);
        if (value !== undefined) return value;
      }
      return undefined;
    };
    const animNo = Math.round(evalNumber(get('projanim') ?? get('anim') ?? '1010', context, 1010));
    const hitDef = resolveHitDef(params, owner.fighter, context, owner.unitScale);
    const velocity = splitMugenList(get('velocity') ?? '4, 0').map((v) => evalNumber(v, context, 0) * owner.unitScale);
    // Projectile offsets, speeds and gravity are authored in the character's
    // local coordinate space, so convert them into world units.
    const units = owner.unitScale;
    const startX = evalNumber(get('pos.x') ?? get('startx') ?? '24', context, 24) * units;
    const startY = evalNumber(get('pos.y') ?? get('starty') ?? '-56', context, -56) * units;
    const scale = evalNumber(get('projscale') ?? get('scale') ?? '1', context, 1) * units;
    const life = evalNumber(get('removetime') ?? get('projremovetime') ?? '300', context, 300);
    const gravity = evalNumber(get('projgravity') ?? get('gravity') ?? '0', context, 0) * units;
    this.projectiles.push({
      owner,
      x: owner.x + startX * owner.facing,
      y: owner.y + startY,
      vx: (velocity[0] ?? 4) * owner.facing,
      vy: velocity[1] ?? 0,
      facing: owner.facing,
      animNo,
      frameIndex: 0,
      frameTime: 0,
      animElapsed: 0,
      hitDef,
      life,
      scale,
      removeOnHit: true,
      dead: false,
      hitTargets: new Set(),
      gravity,
      followOwner: false,
      projId: Math.round(evalNumber(get('id') ?? '0', context, 0)),
      projHitTime: 0,
    });
    owner.power = Math.min(owner.maxPower, owner.power + 2);
    this.queueSound('fireball');
  }

  addExplodFrom(owner: FighterRuntime, params: Map<string, string>, context: TriggerContext, helper: boolean): void {
    const get = (...keys: string[]): string | undefined => {
      for (const key of keys) {
        const value = params.get(key);
        if (value !== undefined) return value;
      }
      return undefined;
    };
    const animNo = Math.round(evalNumber(get('anim') ?? get('projanim') ?? '0', context, 0));
    const units = owner.unitScale;
    /* `pos = 20, -40` is a comma list (x first). Reading it as a single number
       returns 0 and silently parks every explod on its owner's axis, so split
       first - the same bug helpers had. */
    const posList = splitMugenList(get('pos') ?? '');
    const px = evalNumber(get('pos.x') ?? get('postype.x') ?? posList[0] ?? '0', context, 0) * units;
    const py = evalNumber(get('pos.y') ?? get('postype.y') ?? posList[1] ?? '0', context, 0) * units;
    /* `vel` is a comma list, and characters write it both ways: bare `vel = 2, -3`
       and the explicit `vel.x`/`vel.y` form. Reading only the dotted keys silently
       dropped velocity on the bare form (519 references in the corpus). */
    const velList = splitMugenList(get('vel') ?? '');
    const vx = evalNumber(get('vel.x') ?? get('velocity.x') ?? velList[0] ?? '0', context, 0) * units;
    const vy = evalNumber(get('vel.y') ?? get('velocity.y') ?? velList[1] ?? '0', context, 0) * units;
    const life = evalNumber(get('removetime') ?? get('time') ?? (helper ? '120' : '60'), context, helper ? 120 : 60);
    const scale = evalNumber(get('scale') ?? '1', context, 1) * units;
    const opacity = evalNumber(get('trans') ? '1' : (get('opacity') ?? '1'), context, 1);
    /* Anchoring. Until now every explod was owner-relative, so `postype = p2`
       put a hit spark on the attacker instead of the victim and `front`/`back`
       ignored the body edge entirely. `resolvePostype` mirrors Ikemen's
       `helperPos`, including the facing it reports back. */
    const postype = (get('postype') ?? 'p1').trim().toLowerCase() as ExplodPostype;
    const anchored = owner.resolvePostype(postype, px, py);
    // Binding tracks the owner (or the opponent for `p2`) every frame.
    const bindChar = postype === 'p2' ? this.opponentOf(owner) : owner;
    /* MUGEN's Explod `bindtime` defaults to 1, not 0 - an undocumented but
       confirmed default (char.go: "Not documented but confirmed"). So every
       explod binds to its anchor for its first tick unless told otherwise. */
    /* `random` is a percentage chance of spawning at all, rolled once. */
    if (get('random') !== undefined) {
      const chance = Math.max(0, Math.min(100, evalNumber(get('random') ?? '100', context, 100)));
      if (Math.random() * 100 >= chance) return;
    }
    const bindTime = Math.round(evalNumber(get('bindtime') ?? '1', context, 1));
    this.explods.push({
      owner,
      id: get('id') === undefined ? null : Math.round(evalNumber(get('id') ?? '0', context, 0)),
      /* `sprpriority` decides the side of the fighters an explod draws on. The
         `ontop`/`under` flags are honoured too, since characters still use
         them, but priority is the general mechanism and it wins. */
      /* `ownpal` on an explod: 1 means "draw with my own palette", 0 (the
         default) means "inherit the spawner's". A shared hit spark is authored
         in the character's first palette, so inheriting is what makes it match
         the fighter that spawned it - and a character that deliberately recolours
         a helper needs the opposite. 958 uses in the reference corpus. */
      ownPal: evalNumber(get('ownpal') ?? '0', context, 0) !== 0,
      paletteSlot: evalNumber(get('ownpal') ?? '0', context, 0) !== 0 ? null : owner.paletteSlot,
      pauseMoveTime: Math.max(0, Math.round(evalNumber(get('pausemovetime') ?? '0', context, 0))),
      superMove: evalNumber(get('supermove') ?? '0', context, 0) !== 0,
      superMoveTime: Math.max(0, Math.round(evalNumber(get('supermovetime') ?? '0', context, 0))),
      sprPriority: get('sprpriority') !== undefined
        ? Math.round(evalNumber(get('sprpriority') ?? '0', context, 0))
        : (evalNumber(get('ontop') ?? get('under') ?? '0', context, 0) !== 0 ? 1 : 0),
      animNo,
      x: anchored.x,
      y: anchored.y,
      postype,
      bindTime,
      bindOffsetX: px,
      bindOffsetY: py,
      // `bindtime` keeps a handle on whichever character the anchor belongs to.
      bindTarget: bindChar,
      vx: vx * owner.facing,
      vy,
      frameIndex: 0,
      frameTime: 0,
      life,
      scale,
      opacity: Math.max(0, Math.min(1, opacity)),
      blend: (get('blend') as 'normal' | 'add' | 'sub') ?? 'add',
      behind: evalNumber(get('behind') ?? '0', context, 0) !== 0,
      dead: false,
      helper,
      facing: anchored.facing,
      gravity: evalNumber(get('gravity') ?? '0', context, 0) * units,
      /* `facing`: 1/-1 pins the drawn facing, 0 (default) follows the owner. A
         character uses it for an effect that must not mirror when they turn
         around. `removeongethit` kills the explod when its owner is hit - the
         usual way to clean up a wind-up glow. */
      facingPin: get('facing') === undefined ? 0 : Math.sign(evalNumber(get('facing') ?? '0', context, 0)),
      removeOnGetHit: evalNumber(get('removeongethit') ?? '0', context, 0) !== 0,
      /* `vfacing`: the vertical flip, independent of `facing`. A character uses
         it for an effect that hangs from a ceiling or a blood spray that falls
         upward-out of frame. */
      vfacingPin: get('vfacing') === undefined ? 0 : Math.sign(evalNumber(get('vfacing') ?? '0', context, 0)),
      /* `random`: a percentage chance of *not* spawning. Read here rather than in
         the update loop because the roll has to happen once, at spawn. */
      spawnChance: Math.max(0, Math.min(100,
        evalNumber(get('random') ?? '100', context, 100))),
    });
    this.queueSound(helper ? 'select' : 'hit');
  }

  /* -------------------------------- AI ---------------------------------- */

  private makeAiState(): AiState {
    return {
      decisionTimer: 0,
      commandTimer: 0,
      command: null,
      upTimer: 0,
      backTimer: 0,
      plan: neutralFightInput(),
      motionFrames: [],
      motionStep: 0,
    };
  }

  private aiInput(index: 0 | 1): FightInput {
    const f = this.fighters[index];
    const opp = this.fighters[index === 0 ? 1 : 0];
    const ai = this.aiStates[index];
    const personality = f.fighter.ai;
    const level = f.aiLevel;

    /* Motion input. The AI plays the movelist for real: a special is performed
       as its authored input sequence (a quarter circle is down, down-forward,
       forward, button) rather than by asserting `Command` directly. That keeps
       the input matcher - and everything a character builds on it - honest. */
    if (ai.motionFrames.length > 0) {
      if (ai.commandTimer > 0) ai.commandTimer--;
      const frame = ai.motionFrames[ai.motionStep] ?? { dir: 'N', buttons: [] };
      ai.motionStep++;
      const motionInput = this.motionToInput(frame, f.facing);
      // A motion always plays to its last frame. Cutting it short would leave
      // the character mid-quarter-circle with no button pressed, which is how a
      // special silently fails to come out.
      if (ai.motionStep >= ai.motionFrames.length) this.clearAiMotion(f, ai);
      return motionInput;
    }
    if (!f.ctrl) {
      this.clearAiMotion(f, ai);
      return neutralFightInput();
    }

    const distance = Math.abs(opp.x - f.x);
    const towardRight = opp.x > f.x;
    const moveToward = towardRight ? 'right' : 'left';
    const moveAway = towardRight ? 'left' : 'right';

    ai.decisionTimer--;
    if (ai.decisionTimer <= 0) {
      ai.decisionTimer = Math.max(3, Math.round(personality.reactionFrames * (0.7 + Math.random() * 0.6) * (1.2 - level * 0.4)));
      const plan = neutralFightInput();
      const underPressure = opp.isAttacking() && distance < 120;
      const blockChance = personality.blockChance * (0.5 + level * 0.8);

      if (underPressure && Math.random() < blockChance) {
        ai.backTimer = 10 + Math.random() * 14;
        plan[moveAway as 'left' | 'right'] = true;
      } else if (distance > (personality.preferredRange + 34)) {
        plan[moveToward as 'left' | 'right'] = true;
        if (Math.random() < personality.jumpChance * 0.35 && distance > 150) ai.upTimer = 2;
        if (Math.random() < 0.12) ai.decisionTimer = 6;
      } else if (distance < personality.preferredRange - 26) {
        plan[moveAway as 'left' | 'right'] = true;
        if (Math.random() < personality.jumpChance * 0.2) ai.upTimer = 2;
      } else if (Math.random() < 0.12 + personality.jumpChance * 0.15) {
        ai.upTimer = 2;
        if (Math.random() < 0.6) plan[moveToward as 'left' | 'right'] = true;
      } else {
        const attack = this.chooseAiAttack(f, distance);
        if (attack) {
          /* Plan the authored motion and play it back one frame per tick. A
             normal (`x`) is a one-frame press; a quarter circle is five. */
          const planned = this.planAiCommand(f, attack);
          if (planned) {
            ai.command = attack;
            ai.motionFrames = planned.frames;
            ai.motionStep = 0;
            // The motion must be allowed its own length, or a charge would be
            // cut off before it finishes.
            ai.commandTimer = Math.max(planned.frames.length, 2);
            ai.decisionTimer = ai.commandTimer + 8 + Math.floor(Math.random() * 8);
            f.aiMotionName = attack;
          } else {
            ai.commandTimer = 0;
          }
          plan[moveToward as 'left' | 'right'] = Math.random() < personality.aggression * 0.5;
        } else {
          plan[moveToward as 'left' | 'right'] = true;
        }
      }
      // Aggressive opponents press forward more often.
      if (!plan.left && !plan.right && Math.random() < personality.aggression * 0.4) {
        plan[moveToward as 'left' | 'right'] = true;
      }
      if (distance > 260 && Math.random() < 0.25 * personality.aggression) {
        plan[moveToward as 'left' | 'right'] = true;
      }
      ai.plan = plan;
    }

    if (ai.backTimer > 0) ai.backTimer--;
    const input = { ...ai.plan, buttons: [] as string[] };
    if (ai.upTimer > 0) {
      input.up = true;
      ai.upTimer--;
      ai.plan.up = false;
    }
    if (ai.backTimer > 0) {
      input[towardRight ? 'left' : 'right'] = true;
      input[towardRight ? 'right' : 'left'] = false;
    }
    // AI sometimes walks in even while attacking to stay in range.
    if (distance > personality.preferredRange + 60 && !input.left && !input.right) {
      input[towardRight ? 'right' : 'left'] = true;
    }
    return input;
  }

  /** Drop whatever the AI was performing. */
  private clearAiMotion(f: FighterRuntime, ai: AiState): void {
    ai.command = null;
    ai.commandTimer = 0;
    ai.motionFrames = [];
    ai.motionStep = 0;
    f.aiMotionName = null;
  }

  /** Look up and plan a command the AI has decided to use. */
  private planAiCommand(f: FighterRuntime, name: string): MotionPlan | null {
    const command = f.commands.find((candidate) => candidate.name.toLowerCase() === name.toLowerCase());
    if (!command) return null;
    const plan = planMotion(command, f.aiMotionButtons);
    if (plan.frames.length === 0) return null;
    return plan;
  }

  /**
   * Convert one face-relative motion frame into a `FightInput`. The planner
   * works in the fighter's own frame (forward is always "forward"), which is
   * what a MUGEN command means, so the mapping depends on facing.
   */
  private motionToInput(frame: MotionFrame, facing: 1 | -1): FightInput {
    const input: FightInput = { up: false, down: false, left: false, right: false, buttons: [...frame.buttons] };
    const dir = frame.dir.toUpperCase();
    const forward = facing === 1 ? 'right' : 'left';
    const back = facing === 1 ? 'left' : 'right';
    if (dir.includes('U')) input.up = true;
    if (dir.includes('D')) input.down = true;
    if (dir.includes('F')) input[forward] = true;
    if (dir.includes('B')) input[back] = true;
    return input;
  }

  private chooseAiAttack(f: FighterRuntime, distance: number): string | null {
    const normals: string[] = [];
    const specials: string[] = [];
    const supers: string[] = [];
    for (const command of f.commands) {
      if (!command.alternatives.some((alt) => alt.length > 0)) continue;
      const isMotion = command.alternatives.some((alt) => alt.length > 2);
      if (isMotion) {
        if (command.name.toLowerCase().includes('super') || command.time >= 20) supers.push(command.name);
        else specials.push(command.name);
      } else {
        normals.push(command.name);
      }
    }
    const pool = f.fighter.ai;
    if (distance > 110 && specials.length > 0 && Math.random() < 0.3 + pool.aggression * 0.25) {
      return specials[Math.floor(Math.random() * specials.length)];
    }
    if (f.power >= 500 && supers.length > 0 && Math.random() < 0.24 + pool.aggression * 0.2) {
      return supers[Math.floor(Math.random() * supers.length)];
    }
    if (distance < 110 && specials.length > 0 && Math.random() < 0.18 + pool.comboChance * 0.15) {
      return specials[Math.floor(Math.random() * specials.length)];
    }
    const choices = normals.length ? normals : specials.length ? specials : f.commands.map((c) => c.name);
    if (choices.length === 0) return null;
    return choices[Math.floor(Math.random() * choices.length)];
  }

  /* -------------------------------- round flow -------------------------- */

  private centerX(): number {
    return Math.max(160, this.stage.width / 2);
  }

  private startRound(first = false): void {
    const center = this.centerX();
    const gap = 70;
    this.firstAttacker = null;
    this.roundState = 1;
    this.introTimer = first ? 120 : 95;
    this.timerFrames = this.timerMaxFrames;
    this.timeRemaining = Math.round(this.timerMaxFrames / 60);
    this.slowMotion = 0;
    this.roundWinner = -1;
    this.fighters[0].resetForRound(center - gap, 1);
    this.fighters[1].resetForRound(center + gap, -1);
    this.fighters[0].life = this.fighters[0].maxLife;
    this.fighters[1].life = this.fighters[1].maxLife;
    this.fighters[0].facing = 1;
    this.fighters[1].facing = -1;
    this.previousButtons = [new Set(), new Set()];
    this.aiStates = [this.makeAiState(), this.makeAiState()];
    this.projectiles = [];
    this.explods = [];
    this.sparks = [];
    this.updateCamera();
  }

  private endRound(winner: 0 | 1 | -1, reason: FightResult['reason']): void {
    if (this.roundState !== 2) return;
    this.roundWinner = winner;
    this.roundReason = reason;
    this.wins[0] += winner === 0 ? 1 : 0;
    this.wins[1] += winner === 1 ? 1 : 0;
    this.roundState = 3;
    this.roundOverTimer = 150;
    this.slowMotion = 40;
    this.addShake(8, 24);
    if (winner >= 0) {
      const victor = this.fighters[winner];
      // 150 is common1.cns' *guard hit*; the winning sequence starts at 180 and
      // the character's own win pose (KFM: 181, a bow) is 181.
      if (victor.life > 0) victor.setState(180);
      // The loser goes down. common1.cns' `if !alive { changeState 5050 }`
      // covers the standing case, but the round ending must not leave a body in
      // a momentary get-hit pose with the winner standing over it.
      const loser = this.fighters[winner === 0 ? 1 : 0];
      if (loser.life <= 0) loser.setState(5040, true);
    }
    this.queueSound(winner >= 0 ? 'ko' : 'select');
  }

  private finishMatch(winner: 0 | 1 | -1): void {
    this.roundState = 4;
    this.result = { winner, reason: this.roundReason, rounds: [this.wins[0], this.wins[1]] };
    if (winner >= 0) {
      const victor = this.fighters[winner];
      victor.setState(180);
      victor.vx = 0;
    }
    this.queueSound(winner === 0 ? 'super' : 'ko');
    this.addShake(10, 40);
  }

  /* -------------------------------- update ------------------------------ */

  update(input0: FightInput, input1: FightInput | null): void {
    this.gameTime++;
    const inputs: [FightInput, FightInput] = [
      input0,
      input1 ?? this.aiInput(1),
    ];
    // Player 0 is never AI by default; if configured as AI, use the brain.
    if (this.fighters[0].aiControlled) inputs[0] = this.aiInput(0);

    if (this.shakeTime > 0) this.shakeTime--;
    if (this.environmentColor) {
      this.environmentColor.time--;
      if (this.environmentColor.time <= 0) this.environmentColor = null;
    }
    if (this.zoomRequest) {
      this.zoomRequest.time--;
      if (this.zoomRequest.time <= 0) {
        this.zoomRequest = null;
        // Back to the framing the stage asked for, not a hard-coded 1.
        this.zoom = clampZoom(this.stage.zoom || 1);
      }
    }
    else this.shake = 0;

    this.updateSparks();
    this.updateExplods();
    this.updateProjectiles();

    if (this.roundState === 4) {
      this.fighters[0].tick(this.snapshotFor(0, neutralFightInput()));
      this.fighters[1].tick(this.snapshotFor(1, neutralFightInput()));
      this.updateCamera();
      return;
    }

    if (this.roundState === 1) {
      this.introTimer--;
      const neutral = neutralFightInput();
      this.fighters[0].tick(this.snapshotFor(0, neutral));
      this.fighters[1].tick(this.snapshotFor(1, neutral));
      this.updateHelpers();
      this.pushApart();
      this.updateCamera();
      if (this.introTimer <= 0) {
        this.roundState = 2;
        this.queueSound('select');
      }
      return;
    }

    if (this.roundState === 3) {
      this.roundOverTimer--;
      const slow = this.slowMotion > 0;
      if (slow) this.slowMotion--;
      if (!slow || this.gameTime % 2 === 0) {
        const neutral = neutralFightInput();
        this.fighters[0].tick(this.snapshotFor(0, neutral));
        this.fighters[1].tick(this.snapshotFor(1, neutral));
        this.updateCamera();
      }
      if (this.roundOverTimer <= 0) {
        const winner = this.wins[0] > this.wins[1] ? 0 : this.wins[1] > this.wins[0] ? 1 : -1;
        if (this.wins[0] >= this.winsNeeded) this.finishMatch(0);
        else if (this.wins[1] >= this.winsNeeded) this.finishMatch(1);
        else if (this.wins[0] + this.wins[1] >= this.winsNeeded * 2 - 1 && this.wins[0] === this.wins[1]) {
          this.finishMatch(-1);
        } else {
          this.roundNo++;
          this.startRound();
          this.roundState = 1;
        }
      }
      return;
    }

    // Fight in progress.
    this.frame++;
    this.timerFrames--;
    this.timeRemaining = Math.max(0, Math.ceil(this.timerFrames / 60));
    this.fighters[0].tick(this.snapshotFor(0, inputs[0]));
    this.fighters[1].tick(this.snapshotFor(1, inputs[1]));
    this.updateHelpers();
    this.tickBackgroundPalette();
    this.pushApart();
    this.resolveHits();
    this.resolveProjectileHits();
    this.updateCamera();

    if (this.fighters[0].life <= 0 && this.fighters[1].life <= 0) {
      this.endRound(-1, 'double-ko');
    } else if (this.fighters[0].life <= 0) {
      this.endRound(1, 'ko');
    } else if (this.fighters[1].life <= 0) {
      this.endRound(0, 'ko');
    } else if (this.timerFrames <= 0) {
      const leftPct = this.fighters[0].life / this.fighters[0].maxLife;
      const rightPct = this.fighters[1].life / this.fighters[1].maxLife;
      if (Math.abs(leftPct - rightPct) < 0.001) this.endRound(-1, 'time');
      else this.endRound(leftPct > rightPct ? 0 : 1, 'time');
    }
  }

  private snapshotFor(index: 0 | 1, input: FightInput): InputSnapshot;
  private snapshotFor(fighter: FighterRuntime, indexKey: number, input: FightInput): InputSnapshot;
  private snapshotFor(
    indexOrFighter: 0 | 1 | FighterRuntime,
    inputOrIndex: FightInput | number,
    maybeInput?: FightInput,
  ): InputSnapshot {
    let fighter: FighterRuntime;
    let index: number;
    let input: FightInput;
    if (typeof indexOrFighter === 'number') {
      index = indexOrFighter;
      fighter = this.fighters[index];
      input = inputOrIndex as FightInput;
    } else {
      fighter = indexOrFighter;
      index = inputOrIndex as number;
      input = maybeInput as FightInput;
    }
    const buttons = new Set(input.buttons.map((b) => b.toLowerCase()));
    const prev = this.previousButtons[index] ?? new Set<string>();
    const pressed = new Set<string>();
    for (const button of buttons) if (!prev.has(button)) pressed.add(button);
    this.previousButtons[index] = new Set(buttons);
    const dir = relativeDirection(input.up, input.down, input.left, input.right, fighter.facing);
    return { dir, pressed, held: buttons };
  }

  /* ------------------------------ collisions ---------------------------- */

  private pushApart(): void {
    const [a, b] = this.fighters;
    if (!a.grounded || !b.grounded) return;
    if (a.statetype === 'A' || b.statetype === 'A') return;
    // A downed fighter is not a pushbox: MUGEN's knockdown states disable
    // playerpush, so standing over a lying opponent must not shove them.
    if (a.statetype === 'L' || b.statetype === 'L' || a.isInvulnerable() || b.isInvulnerable()) return;
    const dist = b.x - a.x;
    const minDistance = 34;
    if (Math.abs(dist) >= minDistance || dist === 0) return;
    const overlap = minDistance - Math.abs(dist);
    const dir = Math.sign(dist) || 1;
    a.x -= (overlap / 2) * dir;
    b.x += (overlap / 2) * dir;
    const left = this.stage.leftBound;
    const right = this.stage.rightBound;
    a.x = Math.max(left, Math.min(right, a.x));
    b.x = Math.max(left, Math.min(right, b.x));
  }

  private resolveHits(): void {
    // Helpers attack on their owner's behalf, so an attack helper's HitDef has
    // to connect with the parent's opponent. `registerHit` keeps its own
    // per-target set, and `applyHit` credits the helper as the attacker, which
    // is exactly what MUGEN's GetHitVar(hitter) reports.
    const attackers: FighterRuntime[] = [...this.fighters, ...this.helpers];
    /* First pass: find every attack that connects this tick, without applying
       it. Two attacks landing on the same tick have to be compared by HitDef
       `priority` before either is resolved - doing it inline meant the fighter
       earlier in the list always won the trade, whoever had priority. */
    const landing: { attacker: FighterRuntime; defender: FighterRuntime; hitDef: ResolvedHitDef }[] = [];
    for (const attacker of attackers) {
      if (attacker.dead) continue;
      if (attacker.parent && attacker.parent.dead) continue;
      const defender = this.opponentOf(attacker);
      if (!attacker.hitDef || !attacker.canHit(defender)) continue;
      const attackBoxes = attacker.attackBoxes();
      if (attackBoxes.length === 0) continue;
      const hurtBoxes = defender.hurtBoxes();
      let hit = false;
      for (const attack of attackBoxes) {
        for (const hurt of hurtBoxes) {
          if (boxesOverlap(attack, hurt)) {
            hit = true;
            break;
          }
        }
        if (hit) break;
      }
      if (!hit) continue;
      landing.push({ attacker, defender, hitDef: attacker.hitDef });
    }
    /* Second pass: drop the loser of any trade. A fighter can appear as both
       attacker and defender in the same list, which is exactly the case the
       priority comparison exists for. `hit` beats `miss`; equal types fall back
       to the greater value, and a tie lands both blows. */
    const suppressed = new Set<FighterRuntime>();
    for (const a of landing) {
      for (const b of landing) {
        if (a === b || a.attacker === b.attacker) continue;
        // Only a genuine mutual trade is resolved here.
        if (a.attacker !== b.defender || b.attacker !== a.defender) continue;
        const pa = a.hitDef;
        const pb = b.hitDef;
        const rank = (type: string): number => (type === 'hit' ? 2 : type === 'miss' ? 1 : 0);
        const ra = rank(pa.priorityType);
        const rb = rank(pb.priorityType);
        if (ra === rb) {
          if (pa.priorityValue === pb.priorityValue) continue;
          if (pa.priorityValue > pb.priorityValue) suppressed.add(b.attacker);
          else suppressed.add(a.attacker);
          continue;
        }
        if (ra > rb) suppressed.add(b.attacker);
        else suppressed.add(a.attacker);
      }
    }

    for (const { attacker, defender, hitDef } of landing) {
      if (suppressed.has(attacker)) continue;
      // A `ReversalDef`/`HitOverride` window gets first refusal: counters and
      // parries redirect the blow instead of taking it.
      if (defender.checkReversal(attacker)) continue;
      const override = defender.takeHitOverrideFor(hitDef.attr);
      if (override !== null) {
        attacker.registerHit(defender);
        this.lastHitSide = attacker.side;
        defender.interruptWith(override, attacker);
        this.addSpark(defender.x, defender.y - 60, 'block', '#c9a2ff');
        this.queueSound('block');
        continue;
      }
      attacker.registerHit(defender);
      this.lastHitSide = attacker.side;
      defender.applyHit(attacker, hitDef);
    }
  }

  private resolveProjectileHits(): void {
    for (const projectile of this.projectiles) {
      if (projectile.dead) continue;
      const target = this.opponentOf(projectile.owner);
      if (projectile.hitTargets.has(target)) continue;
      const w = 26 * projectile.scale;
      const h = 26 * projectile.scale;
      const box = {
        x1: projectile.x - w / 2,
        y1: projectile.y - h / 2,
        x2: projectile.x + w / 2,
        y2: projectile.y + h / 2,
      };
      const hurt = target.hurtBoxes();
      if (!hurt.some((b) => boxesOverlap(box, b))) continue;
      projectile.hitTargets.add(target);
      target.applyHit(projectile.owner, projectile.hitDef);
      this.addSpark(projectile.x, projectile.y, 'special', '#ffd166');
      if (projectile.removeOnHit) projectile.dead = true;
    }
  }

  /* ------------------------------ projectiles --------------------------- */

  private updateProjectiles(): void {
    for (const projectile of this.projectiles) {
      if (projectile.dead) continue;
      projectile.x += projectile.vx;
      projectile.y += projectile.vy;
      projectile.vy += projectile.gravity;
      projectile.life--;
      projectile.projHitTime++;
      if (projectile.life <= 0) {
        projectile.dead = true;
        continue;
      }
      const anim = projectile.owner.animationFor(projectile.animNo);
      if (anim && anim.frames.length > 0) {
        projectile.frameTime++;
        const frame = anim.frames[Math.min(projectile.frameIndex, anim.frames.length - 1)];
        const ticks = frame.ticks <= 0 ? 1 : frame.ticks;
        if (projectile.frameTime >= ticks) {
          projectile.frameTime = 0;
          projectile.frameIndex++;
          if (projectile.frameIndex >= anim.frames.length) {
            projectile.frameIndex = anim.loopStart >= 0 ? anim.loopStart : anim.frames.length - 1;
          }
        }
        projectile.animElapsed++;
      }
      if (projectile.x < this.stage.leftBound - 120 || projectile.x > this.stage.rightBound + 120) {
        projectile.dead = true;
      }
    }
    this.projectiles = this.projectiles.filter((p) => !p.dead);
  }

  private updateExplods(): void {
    for (const explod of this.explods) {
      if (explod.dead) continue;
      /* `pausemovetime`/`supermovetime`: hold the explod when its owner is
         frozen, unless the character asked for a few ticks of motion through the
         pause. These budgets are spent while the owner is paused, so an explod
         with 0 (the default) simply does not advance - which is what makes a
         hit spark sit still on the frozen frame. */
      /* `removeongethit`: the explod dies the moment its owner is hit. Checked
         before anything else so the effect does not get one extra frame. */
      if (explod.removeOnGetHit && explod.owner.isBeingHit()) {
        explod.dead = true;
        continue;
      }
      const ownerPaused = explod.owner.hitstop > 0;
      if (ownerPaused) {
        /* `supermove = 1` runs through a SuperPause but not a normal hit pause;
           the time budgets cover both. */
        const superFree = explod.superMove && this.inSuperPause;
        if (superFree) {
          /* runs, and does not spend a budget */
        } else if (explod.pauseMoveTime > 0) explod.pauseMoveTime--;
        else continue;
      }
      /* `bindtime` pins the explod to its anchor character: it re-resolves the
         postype every frame instead of drifting. That is what keeps a dust cloud
         or a held effect under a moving fighter. When it expires the explod is
         released with whatever velocity it was given. */
      if (explod.bindTime && explod.bindTime !== 0 && explod.bindTarget && !explod.bindTarget.dead) {
        const bound = explod.bindTarget.resolvePostype(
          explod.postype ?? 'p1',
          explod.bindOffsetX ?? 0,
          explod.bindOffsetY ?? 0,
        );
        explod.x = bound.x;
        explod.y = bound.y;
        explod.facing = explod.facingPin !== 0
          ? (explod.facingPin > 0 ? 1 : -1)
          : bound.facing;
        if (explod.bindTime > 0) {
          explod.bindTime--;
          if (explod.bindTime === 0) explod.bindTime = 0;
          // A binding of -1 lasts for the explod's whole life.
        }
      } else {
        explod.x += explod.vx;
        explod.y += explod.vy;
        explod.vy += explod.gravity;
      }
      explod.life--;
      if (explod.life <= 0) {
        explod.dead = true;
        continue;
      }
      const anim = explod.owner.animationFor(explod.animNo);
      if (!anim || anim.frames.length === 0) continue;
      explod.frameTime++;
      const frame = anim.frames[Math.min(explod.frameIndex, anim.frames.length - 1)];
      const ticks = frame.ticks <= 0 ? 1 : frame.ticks;
      if (explod.frameTime >= ticks) {
        explod.frameTime = 0;
        explod.frameIndex++;
        if (explod.frameIndex >= anim.frames.length) {
          if (anim.loopStart >= 0) explod.frameIndex = anim.loopStart;
          else {
            explod.frameIndex = anim.frames.length - 1;
            explod.dead = explod.life <= 0;
          }
        }
      }
    }
    this.explods = this.explods.filter((e) => !e.dead);
  }

  private updateSparks(): void {
    for (const spark of this.sparks) {
      spark.life--;
      spark.x += spark.vx;
      spark.y += spark.vy;
      spark.vy += 0.08;
      spark.vx *= 0.97;
    }
    this.sparks = this.sparks.filter((s) => s.life > 0);
  }

  /* -------------------------------- camera ------------------------------ */

  /**
   * Width of the visible world, in world units.
   *
   * The renderer's canvas is `BASE_VIEW_WIDTH * SCALE` tall and wide, so at
   * `zoom = 1` exactly 320 units are on screen. Zooming out widens the view
   * instead of shrinking the canvas: `zoom = 0.5` shows 640 units, which is
   * what lets two fighters and the arena around them fit at once.
   */
  get viewWidth(): number {
    return BASE_VIEW_WIDTH / this.zoom;
  }

  private updateCamera(): void {
    const viewWidth = this.viewWidth;
    const mid = (this.fighters[0].x + this.fighters[1].x) / 2;
    const maxLeft = Math.max(0, this.stage.width - viewWidth);
    let left = mid - viewWidth / 2;
    left = Math.max(0, Math.min(maxLeft, left));
    // Bias the camera so both fighters stay comfortably framed. The threshold
    // and the nudge scale with the view, or a zoomed-out camera would pull
    // itself off-centre for a gap that is no longer wide on screen.
    const gap = Math.abs(this.fighters[0].x - this.fighters[1].x);
    if (gap > viewWidth * 0.75) {
      const nudge = viewWidth * 0.0625;
      left = Math.max(0, Math.min(maxLeft, left + (this.fighters[0].x < this.fighters[1].x ? -nudge : nudge)));
    }
    this.cameraLeft = left;
    this.cameraCenter = left + viewWidth / 2;
  }

  /* -------------------------------- helpers ----------------------------- */

  get introMessage(): string {
    if (this.roundState !== 1) return '';
    if (this.introTimer > 55) return this.roundNo <= this.winsNeeded ? `ROUND ${this.roundNo}` : `FINAL ROUND`;
    return 'FIGHT!';
  }

  get roundMessage(): string {
    if (this.roundState === 3) {
      if (this.roundWinner < 0) return 'DRAW';
      return this.roundWinner === 0 ? 'PLAYER WINS' : 'OPPONENT WINS';
    }
    if (this.roundState === 4 && this.result) {
      if (this.result.winner < 0) return 'DRAW';
      return this.result.winner === 0 ? 'VICTORY' : 'DEFEAT';
    }
    return '';
  }

  get winsRecord(): [number, number] {
    return [this.wins[0], this.wins[1]];
  }

  get roundsNeeded(): number {
    return this.winsNeeded;
  }

  get isComplete(): boolean {
    return this.result !== null;
  }

  dispose(): void {
    this.projectiles = [];
    this.explods = [];
    this.sparks = [];
  }
}
