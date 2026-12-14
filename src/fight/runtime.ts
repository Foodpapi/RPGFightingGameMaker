/* =========================================================================
   Fighter runtime. Turns a Fighter definition (native or imported MUGEN)
   into a live, state-driven combatant: animations, CNS controllers, MUGEN
   trigger expressions, physics, guarding, hit reactions and combos.
   ========================================================================= */

import {
  AnimFrame, Box, Fighter, FighterAnimation, FighterState, StateController,
} from '../data/types';
import { evalNumber, evalTrigger, splitMugenList, toNumber, truthy, TriggerContext, TriggerValue } from './expression';
import { CommandMatcher, InputSnapshot, ParsedCommand, relativeDirection } from './mugen/cmd';

/* ------------------------------- world types ---------------------------- */

export interface FightWorld {
  stage: import('../data/types').FightStage;
  fighters: FighterRuntime[];
  projectiles: ProjectileInstance[];
  explods: ExplodInstance[];
  sparks: SparkInstance[];
  cameraLeft: number;
  cameraCenter: number;
  /** Visible world width in units; wider when the camera is zoomed out. */
  viewWidth: number;
  zoom: number;
  gameTime: number;
  roundNo: number;
  timeRemaining: number;
  shake: number;
  roundState: number;
  opponentOf(fighter: FighterRuntime): FighterRuntime;
  addSpark(x: number, y: number, kind: SparkKind, color?: string): void;
  queueSound(name: FightSound): void;
  /**
   * Play a sample owned by a fighter. `src` comes from the sound bank that
   * shipped with the character, so imported fighters use their real voices
   * instead of the synthesized fallbacks. `volume` follows MUGEN's semantics:
   * 0..100, 100 = unchanged gain.
   */
  queueSample(src: string, volume?: number): void;
  /** `Pause` / `SuperPause`: freeze both fighters for `frames` ticks. */
  queuePause(frames: number, shake: number, isSuper?: boolean): void;
  /** Screen shake. `ampl` is signed, `freq` cycles per second, `phase` 0-180. */
  addShake(power: number, time: number, freq?: number, phase?: number): void;
  /** `EnvironmentColor`: tint the whole scene for a while. */
  setEnvironmentColor(color: string, under: boolean, time: number): void;
  /** `RemoveExplod`: drop this owner's explods, optionally only one anim id. */
  removeExplodsFrom(owner: FighterRuntime, id: number | null, helpers: boolean): void;
  /** `ExplodBindTime`: extend or shorten an explod's life. */
  setExplodBindTime(owner: FighterRuntime, id: number | null, value: number): void;
  /** `Zoom`: camera scale request from a character. */
  setZoom(scale: number, time: number): void;
  addProjectileFrom(owner: FighterRuntime, params: Map<string, string>, context: TriggerContext): void;
  addExplodFrom(owner: FighterRuntime, params: Map<string, string>, context: TriggerContext, helper: boolean): void;
  /** Live helpers spawned by characters (MUGEN's `Helper` controller). */
  helpers: FighterRuntime[];
  /** Spawn a helper from a `Helper` controller. */
  addHelperFrom(parent: FighterRuntime, params: Map<string, string>, context: TriggerContext): void;
  /** `RemoveExplod`/`DestroySelf` for helpers, keyed by hero id. */
  removeHelpersFrom(parent: FighterRuntime, id: number | null): void;
  /** `BGPalFX` tints the stage; the engine owns the current effect. */
  setBackgroundPalette(effect: PaletteEffect): void;
  /** `ModifyExplod`: re-target an existing explod instead of spawning one. */
  modifyExplodFrom(owner: FighterRuntime, params: Map<string, string>, context: TriggerContext): void;
  /** The `AllPalFX` in force this frame, if any character asked for one. */
  allPalette?(): PaletteEffect | null;
  /** `FirstAttack`: which side landed the first hit of the round (null = none). */
  firstAttacker: number | null;
  /** Round wins per side, 0 = P1 (`RoundsWon`). */
  winsRecord: number[];
  /** -1 while the round is live, otherwise the winning side. */
  roundWinner: number;
}

export type SparkKind = 'hit' | 'block' | 'ko' | 'special' | 'dust' | 'charge';
export type FightSound = 'hit' | 'block' | 'ko' | 'whoosh' | 'fireball' | 'super' | 'select';

export interface SparkInstance {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  kind: SparkKind;
  color: string;
  size: number;
}

export interface ProjectileInstance {
  owner: FighterRuntime;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  animNo: number;
  frameIndex: number;
  frameTime: number;
  animElapsed: number;
  hitDef: ResolvedHitDef;
  life: number;
  scale: number;
  removeOnHit: boolean;
  dead: boolean;
  hitTargets: Set<FighterRuntime>;
  gravity: number;
  /** position offset relative to owner, used while projpos is set */
  followOwner: boolean;
  /** The `id` from the spawning Projectile controller, read by `numprojid`. */
  projId: number;
  /** Ticks this projectile has been on screen, read by `projhittime`. */
  projHitTime: number;
}

/**
 * A live `PalFX` (or `AllPalFX`) applied to a character's artwork.
 *
 * MUGEN's model is a simple per-channel transform, evaluated once per frame:
 *
 *   out = clamp(((in + add) * mul / 256 + add2) * mul2 / 256)
 *
 * `sinadd` adds a sine wave on top of `add`, which is what makes supers pulse.
 * `time` counts down; 0 means "no effect".
 */
export interface PaletteEffect {
  /** Remaining ticks; 0 or less means the effect is finished. */
  time: number;
  add: [number, number, number];
  mul: [number, number, number];
  add2: [number, number, number];
  mul2: [number, number, number];
  sinadd: [number, number, number];
  /** `sinadd` frequency divisor (`,`-list item 4); 0 disables the wave. */
  sinPeriod: number;
  /** Which characters the effect applies to; `AllPalFX` sets the broad masks. */
  mask: PaletteMask;
}

/** Who a palette effect applies to. Mirrors MUGEN's PalFX mask fields. */
export interface PaletteMask {
  own: boolean;
  /** Apply to the other fighter too (`AllPalFX`). */
  all: boolean;
  /** Restricted to these state types when non-empty (`PalFX` `mid`/`statetype`). */
  stateTypes: string[];
}

export function newPaletteEffect(): PaletteEffect {
  return {
    time: 0,
    add: [0, 0, 0],
    mul: [256, 256, 256],
    add2: [0, 0, 0],
    mul2: [256, 256, 256],
    sinadd: [0, 0, 0],
    sinPeriod: 0,
    mask: { own: true, all: false, stateTypes: [] },
  };
}

/** Evaluate one channel of the PalFX transform. */
function paletteChannel(value: number, add: number, mul: number, add2: number, mul2: number): number {
  const first = ((value + add) * mul) / 256;
  return Math.max(0, Math.min(255, (first + add2) * (mul2 / 256)));
}

/**
 * Evaluate a palette effect into a per-channel 256-entry lookup table. Doing it
 * once per draw (not once per pixel) keeps the tint cheap even for large sprites.
 */
export function paletteLut(effect: PaletteEffect, tick = 0): { r: Uint8Array; g: Uint8Array; b: Uint8Array } {
  const wave = (channel: number): number => {
    if (!effect.sinPeriod || !effect.sinadd[channel]) return 0;
    const amplitude = effect.sinadd[channel];
    // MUGEN's sine term is sampled from the effect's remaining time, so every
    // character sharing the effect pulses in step.
    return Math.round(amplitude * Math.sin((tick * 2 * Math.PI) / Math.max(1, effect.sinPeriod)));
  };
  const chans: Uint8Array[] = [];
  for (let channel = 0; channel < 3; channel++) {
    const table = new Uint8Array(256);
    const add = effect.add[channel] + wave(channel);
    const mul = effect.mul[channel];
    const add2 = effect.add2[channel];
    const mul2 = effect.mul2[channel];
    for (let value = 0; value < 256; value++) {
      table[value] = paletteChannel(value, add, mul, add2, mul2);
    }
    chans.push(table);
  }
  return { r: chans[0], g: chans[1], b: chans[2] };
}

/** A stable key so identical tints only pay for one recolor per tick. */
export function paletteKey(effect: PaletteEffect, tick = 0): string {
  return [
    effect.add.join(','), effect.mul.join(','), effect.add2.join(','),
    effect.mul2.join(','), effect.sinadd.join(','), effect.sinPeriod, tick,
  ].join('|');
}

/** True when a transform is the identity and can be skipped entirely. */
export function paletteIsNeutral(effect: PaletteEffect | null): boolean {
  if (!effect || effect.time <= 0) return true;
  const same = (a: number[], b: number[]) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  return (
    same(effect.add, [0, 0, 0]) &&
    same(effect.mul, [256, 256, 256]) &&
    same(effect.add2, [0, 0, 0]) &&
    same(effect.mul2, [256, 256, 256]) &&
    same(effect.sinadd, [0, 0, 0])
  );
}

export interface ExplodInstance {
  owner: FighterRuntime;
  /**
   * `id` from the spawning Explod/ModifyExplod.
   *
   * Without it, `RemoveExplod`/`ExplodBindTime`/`ModifyExplod` could only match
   * on the animation number, so a character that spawns two explods from the
   * same animation and then removes one by id removed both - or neither. The
   * corpus sets an explod id 837 times, which is how central it is.
   */
  id: number | null;
  /**
   * `sprpriority`: draw order relative to the fighters.
   *
   * Positive draws in front of the characters, negative behind them. Characters
   * use it constantly (1410 references in the reference corpus) for hit sparks,
   * ground shadows and dust; folding it into the single `ontop` flag meant every
   * one of those drew on the wrong side of the fighter it belonged to.
   */
  sprPriority: number;
  /**
   * `ownpal`: draw with the explod's own palette rather than the spawner's.
   *
   * Paired with `paletteSlot`, which freezes the spawner's slot at spawn time -
   * an explod that inherited the slot *live* would change colour mid-life when
   * its owner was recoloured by `RemapPal`.
   */
  ownPal: boolean;
  paletteSlot: string | null;
  /**
   * `pausemovetime` / `supermovetime`: ticks the explod keeps animating while
   * its owner is frozen by a hit pause or a super pause.
   *
   * MUGEN's default is 0 - an explod stops dead with its owner - which is why a
   * hit spark sits on the frozen frame during hitstop. Characters raise it when
   * they want the effect to keep playing through the pause (a beam that keeps
   * travelling, a fireball trail). Both are in constant use: 521 and 470
   * references in the reference corpus.
   */
  pauseMoveTime: number;
  superMoveTime: number;
  /** `supermove`: keep moving through a `SuperPause` (but not a hit pause). */
  superMove: boolean;
  /** `facing`: 1/-1 pins the drawn facing; 0 follows the owner. */
  facingPin: number;
  /** `vfacing`: the same for the vertical flip. */
  vfacingPin: number;
  /**
   * `random`: the percentage chance this explod spawns.
   *
   * Rolled once at spawn, not per frame - an effect that re-rolled each frame
   * would flicker instead of appearing or not.
   */
  spawnChance: number;
  /** `removeongethit`: die when the owner is hit. */
  removeOnGetHit: boolean;
  animNo: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  frameIndex: number;
  frameTime: number;
  life: number;
  scale: number;
  opacity: number;
  blend: 'normal' | 'add' | 'sub';
  behind: boolean;
  dead: boolean;
  /** True for a `Helper` (a scripted sub-character) rather than an `Explod`. */
  helper?: boolean;
  facing: 1 | -1;
  gravity: number;
  /**
   * MUGEN `postype`. The anchor the explod was placed against:
   * `p1`/`p2` = that character's axis, `front`/`back` = the body edge that
   * character is facing toward/away from, `left`/`right` = their edges in
   * absolute screen terms, `none` = absolute stage coordinates.
   */
  postype?: ExplodPostype;
  /**
   * `bindtime`: while non-zero the explod tracks its owner's position instead of
   * drifting on its own velocity. MUGEN only honours this while not paused.
   */
  bindTime?: number;
  /** Offset from the anchor, in world units, already facing-resolved. */
  bindOffsetX?: number;
  bindOffsetY?: number;
  /** Character a bound explod tracks (owner, or the opponent for `p2`). */
  bindTarget?: FighterRuntime;
}

export type ExplodPostype = 'p1' | 'p2' | 'front' | 'back' | 'left' | 'right' | 'none';

/* ------------------------------- hit defs -------------------------------- */

export interface ResolvedHitDef {
  attr: string;
  guardFlags: string;
  damage: number;
  guardDamage: number;
  /** Dizzy points this hit drains; defaults to `1.8 * damage` (non-super). */
  dizzyPoints: number;
  /** Guard points a block drains; defaults to `1.5 * damage` (non-super). */
  guardPoints: number;
  pauseAttacker: number;
  pauseDefender: number;
  groundType: string;
  /**
   * `animtype` / `air.animtype` / `fall.animtype`: the hit *animation* class.
   *
   * `animtype = Back` is what makes a hit read as a knockback rather than a
   * stagger, and it is set on 565 hits in the reference corpus. The engine
   * previously inferred the reaction purely from velocity, so a `Back` hit and a
   * `Medium` hit with similar velocity looked identical.
   */
  animType: 'light' | 'medium' | 'hard' | 'back' | 'up' | 'diagup';
  airAnimType: 'light' | 'medium' | 'hard' | 'back' | 'up' | 'diagup';
  fallAnimType: 'light' | 'medium' | 'hard' | 'back' | 'up' | 'diagup';
  /**
   * `hitflag`: which target states this attack is allowed to connect with.
   *
   * MUGEN's letters are H(standing/high), L(low), A(airborne), F(falling) and
   * M/+/-(the modifiers characters use to *exclude* a state, e.g. `-A` for a
   * ground-only attack). Default `MAF`. Ignoring it meant an anti-air could hit
   * a standing opponent and a ground combo could juggle someone out of the air -
   * 249 uses, and the difference is immediately visible in play.
   */
  hitFlag: string;
  /**
   * `priority = hit, 3` / `priority = miss, 2` / `priority = dodge`.
   *
   * When two attacks connect on the same tick, MUGEN compares priority and only
   * the winner lands; the loser's attack is consumed. Without this the fight is
   * decided by iteration order, so a character whose design leans on priority
   * (421 uses in the reference corpus, concentrated in the boss characters)
   * trades blows it should win. `hit` beats `miss`; `dodge` is not resolved here
   * because it needs the clash pass.
   */
  priorityType: 'none' | 'hit' | 'miss' | 'dodge';
  priorityValue: number;
  /**
   * `guard.hittime` / `airguard.hittime`: how long a *blocked* hit holds the
   * blocker in their guard-hit state.
   *
   * Distinct from the attack's own hit time, which is what the engine used for
   * both. A slow heavy attack is often authored with a long `ground.hittime`
   * but a short `guard.hittime`, so a blocked version recovers quickly -
   * reusing the attack value made every blocked heavy lock the blocker in place
   * for the full swing.
   */
  guardHittime: number;
  /** `airguard.velocity`: the pushback of a blocked *air* hit. */
  airGuardVelocity: [number, number];
  /** `ground.slidetime` / `air.slidetime`: ticks of slide before recovery. */
  groundSlideTime: number;
  airSlideTime: number;
  groundHittime: number;
  airHittime: number;
  groundVelocity: [number, number];
  airVelocity: [number, number];
  guardVelocity: [number, number];
  yaccel: number;
  fall: boolean;
  fallRecover: boolean;
  fallRecoverTime: number;
  /**
   * `p2stateno`/`p1stateno` from a throw HitDef: on contact the victim is sent
   * to the *attacker's* state number (a custom thrown state such as KFM's 820),
   * and the attacker continues in `p1stateno`.
   */
  p2StateNo: number | null;
  p1StateNo: number | null;
  /** `p2clsncheck`/`p2getp1state` - the victim runs the attacker's states. */
  p2GetP1State: boolean;
  getPower: [number, number];
  givePower: [number, number];
  hitSound: number;
  hitSoundIndex: number;
  guardSound: number;
  guardSoundIndex: number;
  sparkNo: number;
  /**
   * `envshake.time` / `envshake.ampl` / `envshake.freq` inside a HitDef.
   *
   * The shake a *landed hit* causes, as opposed to the `EnvShake` controller
   * which a state may call at any time. Characters put the shake on the HitDef so
   * it fires exactly when the blow connects, and heavy attacks are separated from
   * light ones by this alone. `time = 0` means no shake.
   */
  envShakeTime: number;
  envShakeAmpl: number;
  envShakeFreq: number;
  /**
   * `guard.sparkno`: the spark shown on a *blocking* hit.
   *
   * Distinct from `sparkno` because a guarded hit reads differently - it is
   * usually a smaller, cooler effect. Characters set it 316 times in the
   * reference corpus. -1 means "no spark", which some characters use to keep a
   * chip-damage hit visually quiet.
   */
  guardSparkNo: number;
  /** Hit spark offset in world units (already scaled from localcoord). */
  sparkOffset: [number, number];
  airGuard: boolean;
}

/* --------------------------------- input --------------------------------- */

export function emptyInput(): InputSnapshot {
  return { dir: 'N', pressed: new Set(), held: new Set() };
}

/* --------------------------- default fallback states --------------------- */

/**
 * The common1.cns guard states. A fighter committed to any of them keeps
 * blocking and cannot cancel out of the animation.
 */
const GUARD_STATES = new Set([120, 130, 131, 132, 140, 150, 151, 152, 153, 154, 155]);

/**
 * The common1.cns states a fighter can walk, jump, crouch and rise out of.
 *
 * 0 is standing, 20/21 are the walks. 10 is crouching down, 11 is held crouch
 * and 12 is standing back up: a character's own states can hand the fighter to
 * any of them (KFM's crouching punch ends in 11), so leaving 11 out left the
 * fighter stuck crouched with no way to stand.
 */
const STANDING_STATES = new Set([0, 10, 11, 12, 20, 21]);

const ENGINE_STATES: Record<number, Omit<FighterState, 'id'>> = {
  0: { name: 'Stand', type: 'S', moveType: 'I', physics: 'S', anim: 0, ctrl: true, controllers: [] },
  10: { name: 'Crouch', type: 'C', moveType: 'I', physics: 'S', anim: 10, ctrl: true, controllers: [] },
  20: { name: 'Walk', type: 'S', moveType: 'I', physics: 'S', anim: 20, ctrl: true, controllers: [] },
  21: { name: 'Walk Back', type: 'S', moveType: 'I', physics: 'S', anim: 21, ctrl: true, controllers: [] },
  // common1.cns numbering: 40 starts the jump, 50 is the airborne state, and
  // 52 is the landing (animation 47). The engine used to call 41 "air" and 50
  // "land", so it landed in a state with no animation and never played the
  // character's jump-down pose.
  40: { name: 'Jump Start', type: 'S', moveType: 'I', physics: 'S', anim: 40, ctrl: false, controllers: [] },
  50: { name: 'Jump Up', type: 'A', moveType: 'I', physics: 'A', anim: 41, ctrl: false, controllers: [] },
  51: { name: 'Jump Down', type: 'A', moveType: 'I', physics: 'A', anim: 41, ctrl: false, controllers: [] },
  52: { name: 'Jump Land', type: 'S', moveType: 'I', physics: 'S', anim: 47, ctrl: false, controllers: [] },
  // 120 = guard start, 130/131/132 = stand/crouch/air guard, 140 = guard end.
  120: { name: 'Guard Start', type: 'S', moveType: 'I', physics: 'S', anim: 120, ctrl: false, controllers: [] },
  130: { name: 'Stand Guard', type: 'S', moveType: 'I', physics: 'S', anim: 130, ctrl: false, controllers: [] },
  131: { name: 'Crouch Guard', type: 'C', moveType: 'I', physics: 'C', anim: 131, ctrl: false, controllers: [] },
  132: { name: 'Air Guard', type: 'A', moveType: 'I', physics: 'N', anim: 132, ctrl: false, controllers: [] },
  140: { name: 'Guard End', type: 'S', moveType: 'I', physics: 'S', anim: 140, ctrl: true, controllers: [] },
  5000: { name: 'Hit', type: 'S', moveType: 'H', physics: 'S', anim: 5000, ctrl: false, controllers: [] },
  5001: { name: 'Hit Crouch', type: 'C', moveType: 'H', physics: 'S', anim: 5000, ctrl: false, controllers: [] },
  5010: { name: 'Air Hit', type: 'A', moveType: 'H', physics: 'A', anim: 5010, ctrl: false, controllers: [] },
  5020: { name: 'Air Fall', type: 'A', moveType: 'H', physics: 'A', anim: 5010, ctrl: false, controllers: [] },
  5100: { name: 'Knockdown', type: 'L', moveType: 'H', physics: 'N', anim: 5100, ctrl: false, controllers: [] },
  5110: { name: 'Down', type: 'L', moveType: 'H', physics: 'N', anim: 5100, ctrl: false, controllers: [] },
  5120: { name: 'Get Up', type: 'L', moveType: 'I', physics: 'N', anim: 5120, ctrl: false, controllers: [] },
  /* Dizzy and Guard Break. MUGEN 1.1 authors these as 5300 (GuardBreakHit),
     5400 (GuardBreakRecover) and 5300/5301 for dizzy; Ikemen GO's own
     dizzy.zss/guardbreak.zss use the same slots and drive them from the point
     meters. They are real states so a character may override them. */
  5300: { name: 'Dizzy', type: 'S', moveType: 'I', physics: 'S', anim: 5300, ctrl: false, controllers: [] },
  5301: { name: 'Dizzy End', type: 'S', moveType: 'I', physics: 'S', anim: 5301, ctrl: false, controllers: [] },
  5400: { name: 'Guard Break', type: 'S', moveType: 'I', physics: 'N', anim: 5000, ctrl: false, controllers: [] },
  5401: { name: 'Guard Break Recover', type: 'S', moveType: 'I', physics: 'S', anim: 5120, ctrl: false, controllers: [] },
  // 150 is the *guard hit* shake in common1.cns; the victory poses are 180+.
  150: { name: 'Stand Guard Hit', type: 'S', moveType: 'H', physics: 'N', anim: 150, ctrl: false, controllers: [] },
  151: { name: 'Stand Guard Knockback', type: 'S', moveType: 'H', physics: 'S', anim: 150, ctrl: false, controllers: [] },
  152: { name: 'Crouch Guard Hit', type: 'C', moveType: 'H', physics: 'N', anim: 151, ctrl: false, controllers: [] },
  153: { name: 'Crouch Guard Knockback', type: 'C', moveType: 'H', physics: 'C', anim: 151, ctrl: false, controllers: [] },
  154: { name: 'Air Guard Hit', type: 'A', moveType: 'H', physics: 'N', anim: 152, ctrl: false, controllers: [] },
  155: { name: 'Air Guard Knockback', type: 'A', moveType: 'H', physics: 'N', anim: 152, ctrl: false, controllers: [] },
  // Common-state locomotion authored in MUGEN's data/common1.cns. Characters
  // ship their animations (100 = run forward, 105 = run back) but the states
  // themselves live in the engine, so they are reproduced here.
  100: { name: 'Run Forward', type: 'S', moveType: 'I', physics: 'N', anim: 100, ctrl: false, controllers: [] },
  101: { name: 'Run Back', type: 'S', moveType: 'I', physics: 'N', anim: 105, ctrl: false, controllers: [] },
  105: { name: 'Hop Backwards', type: 'A', moveType: 'I', physics: 'A', anim: 105, ctrl: false, controllers: [] },
  106: { name: 'Hop Backwards Land', type: 'S', moveType: 'I', physics: 'S', anim: 47, ctrl: false, controllers: [] },
  // Winning poses. common1.cns does not supply these (the engine's own
  // `system.zss` picks them), but a character is allowed to override them.
  180: { name: 'Win', type: 'S', moveType: 'I', physics: 'S', anim: 180, ctrl: false, controllers: [] },
  181: { name: 'Win Pose', type: 'S', moveType: 'I', physics: 'S', anim: 181, ctrl: false, controllers: [] },
  182: { name: 'Win Pose 2', type: 'S', moveType: 'I', physics: 'S', anim: 182, ctrl: false, controllers: [] },
  183: { name: 'Win Pose 3', type: 'S', moveType: 'I', physics: 'S', anim: 183, ctrl: false, controllers: [] },
  184: { name: 'Win Pose 4', type: 'S', moveType: 'I', physics: 'S', anim: 184, ctrl: false, controllers: [] },
  170: { name: 'Lose', type: 'S', moveType: 'I', physics: 'S', anim: 170, ctrl: false, controllers: [] },
  175: { name: 'Draw Game', type: 'S', moveType: 'I', physics: 'S', anim: 175, ctrl: false, controllers: [] },
  190: { name: 'Pre-intro', type: 'S', moveType: 'I', physics: 'S', anim: 190, ctrl: false, controllers: [] },
  191: { name: 'Intro', type: 'S', moveType: 'I', physics: 'S', anim: 191, ctrl: false, controllers: [] },
  '-1': { name: 'Commands', type: 'S', moveType: 'I', physics: 'N', anim: 0, ctrl: false, controllers: [] },
  '-2': { name: 'Commands', type: 'S', moveType: 'I', physics: 'N', anim: 0, ctrl: false, controllers: [] },
  '-3': { name: 'Commands', type: 'S', moveType: 'I', physics: 'N', anim: 0, ctrl: false, controllers: [] },
};

/* ------------------------------- options -------------------------------- */

export interface FighterRuntimeOptions {
  fighter: Fighter;
  side: 0 | 1;
  world: FightWorld;
  name?: string;
  life?: number;
  attackScale?: number;
  defenceScale?: number;
  ai?: boolean;
  aiLevel?: number;
  startPower?: number;
  /** Set for a `Helper`: the fighter that spawned it. */
  parent?: FighterRuntime | null;
  /** `id` given to the Helper controller; `NumHelper(id)` and IsHelper read it. */
  helperId?: number;
  helperIndex?: number;
  /** `keyctrl = 0` (default for helpers): ignore the player's input entirely. */
  keyCtrl?: boolean;
  /** `helpertype`: 0 normal (default), 1 player-type, 2 projectile attached. */
  helperType?: number;
  /** `name = "..."`: a helper's own name, read by `HelperName`. */
  helperName?: string;
  /** `ownpal`: the helper keeps its own palette instead of the spawner's. */
  ownPal?: boolean;
  /** `immortal`: the helper cannot be killed, only removed. */
  immortal?: boolean;
  /** `inheritjuggle`: the helper starts with this juggle counter. */
  inheritJuggle?: number;
  /** `pausemovetime`/`supermovetime`: ticks a helper keeps moving while paused. */
  pauseMovetime?: number;
  superMovetime?: number;
  /** `remappal`: the palette slot this helper draws with. */
  remapPal?: { source: number; dest: number } | null;
}

/* ------------------------------- helpers -------------------------------- */

const BUTTONS = ['x', 'y', 'z', 'a', 'b', 'c'];

function parseNumberList(source: string, context: TriggerContext, fallback: number[]): number[] {
  const parts = splitMugenList(source);
  const out = parts.map((part) => evalNumber(part, context, 0));
  return out.length ? out : fallback;
}

function pairOf(values: number[], a: number, b = 0): [number, number] {
  return [values[0] ?? a, values[1] ?? b];
}

/** A resolved sound reference: a raw "group,index" pair plus its bank. */
export interface SoundRef {
  group: number;
  index: number;
  /** Which bank the pair belongs to. */
  bank: 'F' | 'S';
}

/**
 * MUGEN writes sound references as `group, index`. The `F` and `S` prefixes
 * are the legacy MUGEN 1.0 syntax for "fighter's own bank" and "system bank";
 * both resolve through the character's sound file in this engine, because the
 * maker ships no global sound bank.
 */
export function parseSoundRef(value: string | undefined): SoundRef | null {
  if (!value) return null;
  const text = value.trim();
  const bank = /^F/i.test(text) ? 'F' : /^S/i.test(text) ? 'S' : 'F';
  const numbers = text.replace(/^[FS]\s*/i, '').match(/-?\d+/g);
  if (!numbers || numbers.length < 2) return null;
  return { group: Number(numbers[0]), index: Number(numbers[1]), bank };
}

function controllerParams(controller: StateController): Map<string, string> {
  const map = new Map<string, string>();
  for (const p of controller.params) {
    map.set(p.key.toLowerCase().replace(/_/g, '.'), p.value);
  }
  return map;
}

export function boxesOverlap(a: Box, b: Box): boolean {
  return a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;
}

/* ------------------------- controller param helpers ---------------------- */

/**
 * Turn a MUGEN HitDef parameter map into engine values.
 * `unitScale` converts authored localcoord lengths (velocities, yaccel, spark
 * offsets) into world units; it defaults to 1 for native 320x240 characters.
 */
export function resolveHitDef(
  params: Map<string, string>,
  fighter: Fighter,
  context: TriggerContext,
  unitScale = 1,
): ResolvedHitDef {
  const scaled = (values: [number, number]): [number, number] => (
    unitScale === 1 ? values : [values[0] * unitScale, values[1] * unitScale]
  );
  const stringArg = (...keys: string[]): string => {
    for (const key of keys) {
      const value = params.get(key);
      if (value !== undefined) {
        const trimmed = value.trim().replace(/^"|"$/g, '');
        if (trimmed) return trimmed;
      }
    }
    return '';
  };
  const get = (...keys: string[]): string | undefined => {
    for (const key of keys) {
      const value = params.get(key);
      if (value !== undefined) return value;
    }
    return undefined;
  };
  const damage = get('damage') ?? '20';
  const pause = get('pausetime') ?? '2, 2';
  const damageValues = splitMugenList(damage).map((v) => evalNumber(v, context, 0));
  const pauseValues = splitMugenList(pause).map((v) => evalNumber(v, context, 0));
  const groundVel = parseNumberList(get('ground.velocity') ?? '0, 0', context, [0, 0]);
  const airVel = parseNumberList(get('air.velocity') ?? '0, 0', context, [0, 0]);
  const guardVel = parseNumberList(get('guard.velocity') ?? '-2, 0', context, [-2, 0]);
  // Ikemen GO does not default getpower/givepower to zero: when a character omits
  // them (KFM's CNS omits both), the values are derived from damage through the
  // `default.attack.lifetopowermul` (0.7) and `default.gethit.lifetopowermul`
  // (0.6) config constants (char.go ~1063-1091). Guard gain is half the hit gain.
  // Without this, imported characters that never wrote getpower build no meter
  // at all when they land a hit.
  const isSuper = (get('attr') ?? '').toUpperCase().includes('HA');
  const powerMul = isSuper ? POWER_MUL_SUPER : POWER_MUL_DEFAULT;
  const damageForPower = damageValues[0] ?? 20;
  const useHitDamageForPower = get('hitdamage') !== undefined;
  // Power is a plain scalar — like damage, it is never scaled by localcoord.
  const powerBase = useHitDamageForPower ? evalNumber(get('hitdamage') ?? '0', context, 0) : damageForPower;
  const defaultGetPower = Math.trunc(powerMul.attack * powerBase);
  const defaultGivePower = Math.trunc(powerMul.getHit * powerBase);
  const getPower = parseNumberList(
    get('getpower') ?? `${defaultGetPower}, ${Math.trunc(defaultGetPower / 2)}`,
    context,
    [defaultGetPower, Math.trunc(defaultGetPower / 2)],
  );
  const givePower = parseNumberList(
    get('givepower') ?? `${defaultGivePower}, ${Math.trunc(defaultGivePower / 2)}`,
    context,
    [defaultGivePower, Math.trunc(defaultGivePower / 2)],
  );
  /* Dizzy/guard point damage. Authoring them in a HitDef is rare; when absent
     they are derived from hit damage exactly as Ikemen does. Deliberately not
     scaled by localcoord, like every other point value. */
  const dizzyMul = isSuper ? DIZZY_MUL_SUPER : DIZZY_MUL_DEFAULT;
  const guardMul = isSuper ? GUARD_MUL_SUPER : GUARD_MUL_DEFAULT;
  const dizzyPoints = get('dizzypoints') !== undefined
    ? evalNumber(get('dizzypoints') ?? '0', context, 0)
    : Math.trunc(dizzyMul * damageForPower);
  const guardPoints = get('guardpoints') !== undefined
    ? evalNumber(get('guardpoints') ?? '0', context, 0)
    : Math.trunc(guardMul * damageForPower);
  const groundType = (get('ground.type') ?? 'High').toUpperCase();
  /* Both argument orders are legal and both are common: MUGEN 1.0 writes
     `priority = 3, Hit` (value first) and the documented newer form is
     `priority = Hit, 3`. Assuming one order fed the *word* to the expression
     evaluator, which then tried to resolve `Hit` as a trigger - so priority was
     silently lost on exactly the characters that use the original syntax, and
     polluted the unimplemented-trigger report at the same time. Pick whichever
     token is the type word. */
  const priorityRaw = get('priority') !== undefined
    ? (get('priority') ?? '').split(',').map((part) => part.trim()).filter((part) => part.length > 0)
    : [];
  const priorityKinds = ['hit', 'miss', 'dodge'];
  const kindIndex = priorityRaw.findIndex((part) => priorityKinds.includes(part.toLowerCase()));
  const priorityType = ((): 'none' | 'hit' | 'miss' | 'dodge' => {
    if (kindIndex < 0) return 'none';
    return priorityRaw[kindIndex]!.toLowerCase() as 'hit' | 'miss' | 'dodge';
  })();
  const valueToken = priorityRaw.find((_part, index) => index !== kindIndex);
  const priorityValue = valueToken === undefined ? 0 : evalNumber(valueToken, context, 0);
  /* MUGEN spells the animation class as a word (Light/Medium/Hard/Back/Up) or
     as a number 0-5 in the same order. */
  const animTypeOf = (raw: string | undefined, fallback: string): 'light' | 'medium' | 'hard' | 'back' | 'up' | 'diagup' => {
    const value = (raw ?? fallback).trim().toLowerCase();
    const names = ['light', 'medium', 'hard', 'back', 'up', 'diagup'] as const;
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric >= 0 && numeric < names.length) return names[Math.trunc(numeric)]!;
    return (names as readonly string[]).includes(value) ? (value as typeof names[number]) : 'light';
  };
  const attr = (get('attr') ?? 'S, NA').toUpperCase();
  const hitFlag = (get('hitflag') ?? 'MAF').toUpperCase().replace(/\s+/g, '');
  const guardFlags = (get('guardflag') ?? 'MA').toUpperCase();
  const fall = evalNumber(get('fall') ?? '0', context, 0) !== 0;
  const p2StateRaw = get('p2stateno');
  const p1StateRaw = get('p1stateno');
  const p2StateNo = p2StateRaw !== undefined ? Math.round(evalNumber(p2StateRaw, context, 0)) : null;
  const p1StateNo = p1StateRaw !== undefined ? Math.round(evalNumber(p1StateRaw, context, 0)) : null;
  const p2GetP1StateRaw = get('p2getp1state');
  const p2GetP1State = p2GetP1StateRaw === undefined
    ? p2StateNo !== null
    : evalNumber(p2GetP1StateRaw, context, 1) !== 0;
  const hitSoundPair = pairOf(parseNumberList(get('hitsound') ?? '0,0', context, [0, 0]), 0, 0);
  const guardSoundPair = pairOf(parseNumberList(get('guardsound') ?? '0,0', context, [0, 0]), 0, 0);
  return {
    attr,
    guardFlags,
    damage: damageValues[0] ?? 20,
    guardDamage: damageValues[1] ?? 0,
    dizzyPoints,
    guardPoints,
    pauseAttacker: pauseValues[0] ?? 2,
    pauseDefender: pauseValues[1] ?? 2,
    groundType,
    hitFlag,
    priorityType,
    priorityValue,
    animType: animTypeOf(get('animtype'), 'light'),
    airAnimType: animTypeOf(get('air.animtype') ?? get('animtype'), 'light'),
    fallAnimType: animTypeOf(get('fall.animtype') ?? get('air.animtype') ?? get('animtype'), 'light'),
    guardHittime: evalNumber(
      get('guard.hittime') ?? get('ground.hittime') ?? '12', context, 12,
    ),
    airGuardVelocity: scaled(pairOf(parseNumberList(
      get('airguard.velocity') ?? get('guard.velocity') ?? '-2,0', context, [-2, 0],
    ), -2)),
    groundSlideTime: evalNumber(get('ground.slidetime') ?? '0', context, 0),
    airSlideTime: evalNumber(get('air.slidetime') ?? get('ground.slidetime') ?? '0', context, 0),
    groundHittime: evalNumber(get('ground.hittime') ?? '12', context, 12),
    airHittime: evalNumber(get('air.hittime') ?? get('ground.hittime') ?? '12', context, 12),
    groundVelocity: scaled(pairOf(groundVel, 0)),
    airVelocity: scaled(pairOf(airVel, 0)),
    guardVelocity: scaled(pairOf(guardVel, -2)),
    yaccel: evalNumber(get('yaccel') ?? String(fighter.stats.yaccel), context, fighter.stats.yaccel) * unitScale,
    fall,
    fallRecover: evalNumber(get('fall.recover') ?? '1', context, 1) !== 0,
    fallRecoverTime: evalNumber(get('fall.recovertime') ?? '60', context, 60),
    p2StateNo,
    p1StateNo,
    p2GetP1State,
    getPower: pairOf(getPower, 0, Math.trunc((getPower[0] ?? 0) / 2)),
    givePower: pairOf(givePower, 0, Math.trunc((givePower[0] ?? 0) / 2)),
    // `hitsound = 5,3` is a (group, index) pair into the attacker's own bank.
    hitSound: hitSoundPair[0],
    hitSoundIndex: hitSoundPair[1],
    guardSound: guardSoundPair[0],
    guardSoundIndex: guardSoundPair[1],
    sparkNo: evalNumber(get('sparkno') ?? '0', context, 0),
    guardSparkNo: evalNumber(get('guard.sparkno') ?? get('sparkno') ?? '0', context, 0),
    envShakeTime: evalNumber(get('envshake.time') ?? '0', context, 0),
    envShakeAmpl: evalNumber(get('envshake.ampl') ?? get('envshake.amplitude') ?? '6', context, 6),
    envShakeFreq: evalNumber(get('envshake.freq') ?? '60', context, 60),
    airGuard: guardFlags.includes('A'),
    sparkOffset: (() => {
      const spark = parseNumberList(get('sparkxy') ?? '-10, -74', context, [-10, -74]);
      const pair: [number, number] = [spark[0] ?? -10, spark[1] ?? -74];
      return unitScale === 1 ? pair : [pair[0] * unitScale, pair[1] * unitScale] as [number, number];
    })(),
  };
}

/**
 * Read a Var/FVar target from `v = 3`, `var(3)` or `index = 3`. Characters use
 * every spelling, and MUGEN also accepts `var(3)` as the *key* of the line.
 */
// Mirrors Ikemen GO's config defaults (char.go `gi.constants[...] = 0.7 / 0.6`),
// used when a HitDef leaves getpower/givepower unspecified.
const POWER_MUL_DEFAULT = { attack: 0.7, getHit: 0.6 };
const POWER_MUL_SUPER = { attack: 0, getHit: 0.6 };
/* Ikemen GO derives dizzy/guard point damage from hit damage when a HitDef omits
   it (char.go ~1063-1091). Supers barely drain guard points (they break guards)
   and drain no dizzy points at all - a super's point damage is a follow-up, not
   a stun source. */
const DIZZY_MUL_DEFAULT = 1.8;
const DIZZY_MUL_SUPER = 0;
const GUARD_MUL_DEFAULT = 1.5;
const GUARD_MUL_SUPER = -0.33;

const MUGEN_VAR_PARENTS = ['var', 'v'];
const MUGEN_FVAR_PARENTS = ['fvar', 'fv'];
const MUGEN_SYSVAR_PARENTS = ['sysvar', 'sysv'];
const MUGEN_SYSFVAR_PARENTS = ['sysfvar', 'sysfv'];

/**
 * The variable a Var/FVar controller writes to, and the value it writes.
 *
 * MUGEN renders these controllers as `var(1) = 0` or `v = 5`, and the parser
 * keeps the left-hand side as the parameter *key*. So both the index and the
 * value come from that same pair: the index from the parenthesised key, the
 * value from its right-hand side. Reading a sibling `value =` parameter finds
 * nothing and silently writes zero, which is what kept Kung Fu Man's combo flag
 * (`var(1)`, the gate on every one of his special moves) stuck at zero.
 */
function varControllerTarget(
  params: Map<string, string>,
  parents: string[],
): { index: number; value: string | undefined } {
  const keyed = /^(?:var|fvar)\s*\(\s*(-?\d+)\s*\)$/i;
  for (const [key, value] of params) {
    const match = keyed.exec(key.trim());
    if (match) return { index: Number(match[1]), value };
  }
  for (const parent of parents) {
    const bare = params.get(parent);
    if (bare !== undefined) return { index: Math.round(Number(bare) || 0), value: params.get('value') };
    for (const [key, value] of params) {
      const paren = /^([a-z]+)\s*\(\s*(-?\d+)\s*\)$/i.exec(key.trim());
      if (paren && paren[1].toLowerCase() === parent) return { index: Number(paren[2]), value };
    }
  }
  return { index: 0, value: params.get('value') };
}

function intVarKey(raw: string | undefined, parenthesised: string | undefined, fallback: number): number {
  for (const value of [raw, parenthesised]) {
    if (value === undefined) continue;
    const match = /-?\d+/.exec(value);
    if (match) return Number(match[0]);
  }
  return fallback;
}

/* ------------------------------ the runtime ------------------------------ */

export class FighterRuntime {
  world: FightWorld;
  fighter: Fighter;
  side: 0 | 1;
  name: string;
  private stateMap = new Map<number, FighterState>();
  /** Ids of states that the character (or an engine fallback) really defines. */
  private authoredStates = new Set<number>();
  /** States that came from the character's own files (they have controllers). */
  private characterStates = new Set<number>();
  private animMap = new Map<number, FighterAnimation>();
  readonly commands: ParsedCommand[];
  matcher = new CommandMatcher();

  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  facing: 1 | -1;
  life = 1000;
  maxLife = 1000;
  power = 0;
  maxPower = 1000;

  stateNo = 0;
  stateTime = -1;
  statetype: 'S' | 'C' | 'A' | 'L' = 'S';
  movetype: 'I' | 'A' | 'H' = 'I';
  physics: 'S' | 'C' | 'A' | 'N' = 'S';
  ctrl = true;

  animNo = 0;
  frameIndex = 0;
  frameTime = 0;
  animElapsed = 0;
  animTime = 0;
  animEnded = false;
  private animTotal = 0;
  private animStarts: number[] = [];

  hitDef: ResolvedHitDef | null = null;
  private hitDefHits = new Set<FighterRuntime>();
  private lastHitDefTime = -999;
  private stateSerial = 0;
  /**
   * Active `HitOverride` windows (blocks, parries). A matching blow is
   * redirected into `stateNo` instead of being applied, and flagged for the
   * triggers (`hitoverridden`).
   */
  private hitOverrides: { attr: string; stateNo: number; time: number }[] = [];
  /** `ReversalDef` windows: an incoming blow is reflected into a counter. */
  private reversal: { stateNo: number; attr: string; active: boolean } | null = null;
  /** `Width` controller overrides for the push box, if the character sets them. */
  private width = { front: 34, back: 34 };
  /** `AfterImage` / `AfterImageTime` — purely visual, tracked for the renderer. */
  /**
   * The active `AfterImage` effect.
   *
   * MUGEN's AfterImage takes a full colour transform (`paladd`, `palmul`,
   * `palbright`, `palcontrast`, `palpostbright`, `palcolor`), not just a blend
   * mode. Characters use it heavily: a rush trail is usually an *additive tinted*
   * copy, so drawing the plain sprite gives a grey smear instead of the effect
   * the author asked for. The transform is stored as a `PaletteEffect` and
   * reuses the renderer's existing palette LUT, so a trail costs no extra code
   * path.
   */
  afterImage: {
    time: number;
    timegap: number;
    length: number;
    blend: 'add' | 'normal';
    /** Colour transform applied to every ghost. */
    palette: PaletteEffect | null;
  } | null = null;
  afterImageTime = 0;
  /**
   * Trail frames recorded while an `AfterImage` is active.
   *
   * MUGEN records a snapshot every `timegap` ticks and draws the last `length`
   * of them behind the fighter with decreasing opacity. Recording the *sprite
   * identity and transform* rather than a bitmap keeps memory flat and means a
   * palette remap applies to the trail too.
   */
  afterImageFrames: {
    animNo: number;
    frameIndex: number;
    x: number;
    y: number;
    facing: 1 | -1;
    scaleX: number;
    scaleY: number;
    flipH: boolean;
    flipV: boolean;
  }[] = [];
  /** Ticks until the next trail snapshot. */
  private afterImageGap = 0;
  /** Targets this fighter has connected with, most recent last. */
  private targetsHit: FighterRuntime[] = [];
  /** `hitoverridden` — set when a HitOverride swallowed a blow. */
  hitOverridden = false;
  /** `moveguarded` — set when this fighter's move was blocked. */
  moveGuarded = false;
  /** `MoveReversed`: our attack was parried/countered by a ReversalDef. */
  moveReversed = false;
  /** `MoveCountered`: our attack hit someone who was mid-counter. */
  moveCountered = false;
  /** How many times we have turned this round (`Turns`). */
  turnCount = 0;
  /** `fall.recover` from the hit that launched us; false disables recovery. */
  canRecover = false;

  hitStun = 0;
  /**
   * Get-hit state bookkeeping, mirroring Ikemen GO's GetHitVar.
   *
   * `hitshaketime` is the victim's pause time (`HitDef pausetime[1]`); while it
   * is positive the victim sits in the "shaking" get-hit state (5000 stand,
   * 5010 crouch, 5020 air) with no knockback. When it runs out the victim moves
   * to the matching "knocked back" state (5001/5011) or, if the blow launched
   * them, into the air-hit states (5030 → 5035 → 5040/5050).
   */
  hitShakeTime = 0;
  /** Knockback held back until the victim's hit shake ends. */
  pendingHitVelocity: { x: number; y: number } | null = null;
  /**
   * Set when a throw HitDef sent this fighter into the attacker's state
   * (`p2stateno`). `stateOwner` decides whose state table and whose
   * animation table the victim reads until it releases itself.
   */
  pendingHitState: { stateNo: number; owner: FighterRuntime } | null = null;
  /** Whose state table `stateNo` refers to; `null` means this fighter's own. */
  stateOwner: FighterRuntime | null = null;
  falling = false;
  downTimer = 0;
  hitstop = 0;
  invisible = false;
  /** Draw order offset, set by the `SprPriority` controller. */
  sprPriority = 0;
  /** Recoverable life (the red portion of the bar). Grows when damaged. */
  redLife = 0;
  /* Dizzy and guard point pools. Both are clamped to their `[Data]` maxima and
     refill on their own once the character is left alone; hitting zero is what
     starts the Dizzy / Guard Break sequence. */
  dizzyPoints = 1000;
  dizzyPointsMax = 1000;
  guardPoints = 1000;
  guardPointsMax = 1000;
  /**
   * `DizzySet`/`GuardBreakSet` flags. A dizzy or guard-broken character cannot
   * act even if `ctrl` says so - the engine's `ctrl` reads through these.
   */
  dizzy = false;
  guardBreak = false;
  /** Ticks before points start recovering again (Ikemen uses 60 for both). */
  dizzyPointsTimer = 0;
  guardPointsTimer = 0;
  /** Ticks spent in Dizzy, so the 60-frame minimum can be honoured. */
  dizzyTime = 0;
  /** Button presses counted while dizzy: mashing shortens the stun. */
  dizzyMash = 0;
  /** Running score, fed by `ScoreAdd` and hit/guard counters. */
  score = 0;
  /** Global damage scalars from `AttackMulSet` / `DefenceMulSet`. */
  attackMul = 1;
  defenceMul = 1;
  /** Extra art offset in screen-space pixels, from the `Offset` controller. */
  drawOffset: [number, number] = [0, 0];
  /** `Gravity` override for the current state, or null for the DEF value. */
  gravityOverride: number | null = null;
  aiControlled: boolean;
  aiLevel = 0.5;
  aiCommand: string | null = null;
  /**
   * `Helper` support. A helper is a full fighter-like runtime that shares the
   * parent's fighter definition (states, animations, sprites) but has its own
   * state machine, position, variables and lifetime. `parent` is null for the
   * two real fighters.
   */
  parent: FighterRuntime | null = null;
  heroId = 0;
  /** `id` passed to the Helper controller (`NumHelper(id)`, `IsHelper(id)`). */
  helperId = 0;
  helperIndex = 0;
  /**
   * `helpertype`: 0 normal, 1 player-type, 2 projectile-type.
   *
   * The distinction changes what the helper counts as: a player-type helper
   * answers `PlayerID`-style questions like a character, and a projectile-type
   * one is not counted by `NumHelper`. Reading it from a constant (as before)
   * made every helper claim to be type 1.
   */
  helperType = 0;
  /** A helper's own `name`, read by `HelperName`. */
  helperName = '';
  /** `ownpal`: draw with the helper's own palette rather than the spawner's. */
  ownPal = false;
  /** `immortal`: cannot be killed by damage, only removed or timed out. */
  immortal = false;
  /** `inheritjuggle`: start with the spawner's juggle counter. */
  inheritJuggle = 0;
  /** Ticks this helper keeps acting while the game is paused. */
  pauseMovetime = 0;
  superMovetime = 0;
  /** `remappal`: source/dest palette slots for this helper. */
  remapPal: { source: number; dest: number } | null = null;
  /**
   * Active `BindToParent` / `BindToTarget` attachment.
   *
   * A bound helper keeps a fixed offset from its anchor and follows it as it
   * moves. This is how most "aura", "shield" and "attached clone" helpers are
   * built - the state machine keeps running, but the body rides along. Treating
   * the controllers as no-ops left those helpers standing at their spawn point
   * while the character walked away, which reads as the effect being broken.
   */
  bind: {
    anchor: FighterRuntime;
    /** Offset in world units from the anchor, frozen at bind time. */
    offsetX: number;
    offsetY: number;
    /** Ticks remaining; -1 means until the helper's own state unbinds it. */
    time: number;
  } | null = null;
  /** Root of the spawn chain (the real fighter), used by RootVar and RootDist. */
  root: FighterRuntime | null = null;
  /** `keyctrl`: a helper ignores the player's input unless it asks for it. */
  keyCtrl = true;
  /** Ticks this helper may live; -1 means "until it destroys itself". */
  helperLife = -1;
  /** Visual scale multipliers a Helper controller can request (`xscale`). */
  scaleMul = 1;
  scaleMulY = 1;
  /** Draw order layer: helpers sit in front of their parent by default. */
  depth = 0;
  /** Set by DestroySelf on a helper; the engine reaps it after the tick. */
  dead = false;
  /** Live colour transform from `PalFX`; null when the character is untinted. */
  palFx: PaletteEffect | null = null;
  /** `AllPalFX` effects targeted at every fighter, keyed by owner for cleanup. */
  globalPalFx: { effect: PaletteEffect; owner: FighterRuntime } | null = null;
  /** `RemapPal` requests: source palette name -> destination name. */
  paletteRemaps = new Map<string, string>();
  /** Active alternate palette slot (`pal2`), or null for the default art. */
  paletteSlot: string | null = null;
  /** State a helper handed back to its parent on DestroySelf (recovertime). */
  helperRecover: number | null = null;

  input: InputSnapshot = emptyInput();
  private prevDirUp = false;

  vars: Record<number, number> = {};
  fvars: Record<number, number> = {};
  /* SysVar/SysFVar persist for the whole match and are what a character uses to
     remember things across states and rounds (`var(0)` is reset per fight, and
     common scripts deliberately use sysvar for "have I shown my intro"). */
  sysvars: Record<number, number> = {};
  sysfvars: Record<number, number> = {};
  lastHitVars: Record<string, number> = {};
  private lastHitBy: FighterRuntime | null = null;

  hitCount = 0;
  moveHit = false;
  /** Ticks since control was last granted, for `ctrltime`. */
  ctrlTime = 0;
  /** Ticks spent sliding, for `slidetime`. */
  slideTime = 0;
  /** Projectile interaction flags (`projhit`/`projguarded`/`projcontact`). */
  projHit = false;
  projGuarded = false;
  projContact = false;
  /** The palette slot this fighter was spawned with, for `palno`. */
  paletteNo = 1;
  /** The constant table for the evaluation in progress (see `constOf`). */
  private triggerConstants: Record<string, number> | null = null;
  /** Id stamped on the current attack, read by `chainid`. */
  chainId = 0;
  moveContact = false;
  comboReceived = 0;
  comboTimer = 0;

  attackScale: number;
  defenceScale: number;
  /**
   * Converts authored MUGEN lengths into engine world units. Characters with a
   * 1280x720 `localcoord` author everything four times larger than a native
   * 320x240 character, so controller values (`VelSet x = 16`) and trigger
   * distances (`p2bodydist X < 160`) must be scaled down at evaluation time.
   */
  unitScale: number;
  private automoveState = false;
  private stateAnimNo = 0;
  lastStateNo = 0;
  private pendingControllerState = 0;

  constructor(options: FighterRuntimeOptions) {
    this.world = options.world;
    this.fighter = options.fighter;
    this.side = options.side;
    this.name = options.name ?? (options.fighter.displayName || options.fighter.name);
    this.facing = options.side === 0 ? 1 : -1;
    this.aiControlled = options.ai ?? false;
    this.aiLevel = options.aiLevel ?? 0.5;
    this.attackScale = options.attackScale ?? 1;
    this.defenceScale = options.defenceScale ?? 1;
    this.unitScale = options.fighter.coordScale && options.fighter.coordScale > 0 ? options.fighter.coordScale : 1;
    this.dizzyPointsMax = Math.max(1, Math.round(options.fighter.stats.dizzyPoints ?? 1000));
    this.guardPointsMax = Math.max(1, Math.round(options.fighter.stats.guardPoints ?? 1000));
    this.dizzyPoints = this.dizzyPointsMax;
    this.guardPoints = this.guardPointsMax;
    this.parent = options.parent ?? null;
    this.root = this.parent ? (this.parent.root ?? this.parent) : null;
    this.keyCtrl = options.keyCtrl ?? true;
    this.helperId = options.helperId ?? 0;
    this.helperIndex = options.helperIndex ?? 0;
    this.helperType = options.helperType ?? 0;
    this.helperName = options.helperName ?? '';
    this.ownPal = options.ownPal ?? false;
    this.immortal = options.immortal ?? false;
    this.inheritJuggle = options.inheritJuggle ?? 0;
    this.pauseMovetime = options.pauseMovetime ?? 0;
    this.superMovetime = options.superMovetime ?? 0;
    this.remapPal = options.remapPal ?? null;
    this.commands = fighterCommandsToParsed(options.fighter.commands);
    for (const state of options.fighter.states) {
      if (!this.stateMap.has(state.id)) this.stateMap.set(state.id, state);
      this.authoredStates.add(state.id);
      // Which states the *character* wrote, as opposed to the engine's
      // common1.cns fallbacks that arrive in the same array (tagged `common`).
      // The get-hit timeline is only the engine's business for the fallbacks.
      if (!state.common) this.characterStates.add(state.id);
    }
    // Engine-owned locomotion states are always available, even when the
    // character relies on MUGEN's data/common1.cns for them.
    for (const key of Object.keys(ENGINE_STATES)) {
      const id = Number(key);
      if (!this.stateMap.has(id)) this.stateMap.set(id, { id, ...ENGINE_STATES[id] });
      this.authoredStates.add(id);
    }
    // `[Statedef -1]` is the command router and is evaluated on top of the
    // current state every frame (see `tick`). Characters commonly keep it in
    // their .cmd file rather than a .cns, so the importer merges that file in.
    for (const anim of options.fighter.animations) {
      if (!this.animMap.has(anim.id)) this.animMap.set(anim.id, anim);
    }
    this.maxLife = Math.max(1, Math.round(options.life ?? options.fighter.stats.life));
    this.life = this.maxLife;
    this.power = Math.max(0, Math.min(1000, options.startPower ?? 0));
    this.setState(0, true);
    this.stateTime = -1;
  }

  /* ------------------------------ lifecycle ----------------------------- */

  resetForRound(x: number, facing: 1 | -1, life?: number): void {
    this.x = x;
    this.y = 0;
    this.vx = 0;
    this.vy = 0;
    this.facing = facing;
    this.life = Math.max(1, Math.round(life ?? this.maxLife));
    this.maxLife = Math.max(this.maxLife, this.life);
    this.power = 0;
    this.hitDef = null;
    this.hitDefHits.clear();
    this.hitstunReset();
    this.matcher.clear();
    this.aiCommand = null;
    this.invisible = false;
    this.falling = false;
    this.downTimer = 0;
    this.setState(0, true);
    this.stateTime = -1;
  }

  private hitstunReset(): void {
    this.hitStun = 0;
    this.hitstop = 0;
    this.comboReceived = 0;
    this.comboTimer = 0;
    this.lastHitBy = null;
    this.vars = {};
    this.sysvars = {};
    this.sysfvars = {};
    this.moveHit = false;
    this.moveContact = false;
  }

  get grounded(): boolean {
    return this.y >= 0 && this.vy >= 0;
  }

  get currentState(): FighterState {
    return this.resolveState(this.stateNo);
  }

  resolveState(id: number): FighterState {
    // A bound throw victim runs the attacker's state definitions.
    if (this.stateOwner && this.stateOwner !== this) {
      const owned = this.stateOwner.stateMap.get(id);
      if (owned) return owned;
    }
    const existing = this.stateMap.get(id);
    if (existing) return existing;
    // A character can reference state numbers that live in a common file we do
    // not have (common1.cns ships with MUGEN itself, not with the character).
    // Previously the engine invented a template state that could never end,
    // freezing the fighter mid-match. Instead fall back to the stand state and
    // report the state as unauthored so automatic transitions can recover.
    const template = ENGINE_STATES[id] ?? ENGINE_STATES[0];
    const state: FighterState = { id, ...template };
    this.stateMap.set(id, state);
    if (!ENGINE_STATES[id] && id !== 0) this.authoredStates.delete(id);
    return state;
  }

  /** False for states the character never defined and the engine does not own. */
  private stateAuthored(id: number): boolean {
    return this.authoredStates.has(id);
  }

  /** True when the character itself defined this state. */
  private stateFromCharacter(id: number): boolean {
    return this.characterStates.has(id);
  }

  currentAnimation(): FighterAnimation | undefined {
    return this.animMap.get(this.animNo);
  }

  animationFor(id: number): FighterAnimation | undefined {
    return this.animMap.get(id);
  }

  currentFrame(): AnimFrame | undefined {
    const anim = this.animMap.get(this.animNo);
    if (!anim || anim.frames.length === 0) return undefined;
    return anim.frames[Math.max(0, Math.min(anim.frames.length - 1, this.frameIndex))];
  }

  /* ------------------------------ state/anim ---------------------------- */

  setState(id: number, byEngine = false, keepVelocity = false): void {
    // Entering any state of our own releases a borrowed (throw) state table.
    // The release has to be complete: `GetHitVar(isbound)` drives the victim's
    // own escape controller (`[State 820, 2]` is `SelfState 5050` when it is not
    // bound), so leaving it set made a thrown character leave the throw on the
    // very first frame instead of being thrown.
    const borrowed = this.stateOwner && this.stateOwner !== this ? this.stateOwner : null;
    this.releaseBorrowedState();
    this.applyStateDefinition(id, borrowed ? borrowed.resolveState(id) : this.resolveState(id), byEngine, keepVelocity);
  }

  /** Drop a borrowed state table and the binding it implied. */
  private releaseBorrowedState(): void {
    if (!this.stateOwner) return;
    this.stateOwner = null;
    this.lastHitVars.isbound = 0;
  }

  private applyStateDefinition(
    id: number,
    state: FighterState,
    byEngine = false,
    keepVelocity = false,
  ): void {
    this.lastStateNo = this.stateNo;
    this.stateNo = id;
    this.stateTime = -1;
    this.stateSerial++;
    this.statetype = state.type;
    this.movetype = state.moveType;
    this.physics = state.physics;
    this.ctrl = state.ctrl;
    this.hitDef = null;
    this.hitDefHits.clear();
    this.lastHitDefTime = -999;
    // Engine-driven fall states: jump start (40), the airborne state (50) and
    // the landing (52), which lasts exactly as long as animation 47.
    this.automoveState = byEngine && (id === 40 || id === 50 || id === 52);
    if (!keepVelocity) {
      this.vx = 0;
      this.vy = 0;
    }
    if (state.velset) {
      this.vx = state.velset.x;
      this.vy = state.velset.y;
    }
    if (state.faceP2) {
      const opp = this.world.opponentOf(this);
      this.facing = opp.x >= this.x ? 1 : -1;
    }
    // A [Statedef] header `sprpriority` applies on entry, like MUGEN.
    if (state.sprPriority !== undefined) this.sprPriority = state.sprPriority;
    if (state.powerAdd) {
      // A [Statedef] header `poweradd` is granted once on entry, before the
      // state's own controllers run.
      this.power = Math.max(0, Math.min(this.maxPower, this.power + state.powerAdd));
    }
    if (id >= 5000 && id < 5100) {
      // preserve upward launch velocity when entering hit states
    } else if (id >= 5100 && id <= 5120) {
      this.vx = 0;
      this.vy = 0;
    }
    // Entering any state clears a knockback that was never spent. Leaving it set
    // let a stale velocity be applied later, on an unrelated hit.
    if (id < 5000 || id >= 5100) this.pendingHitVelocity = null;
    this.startAnim(state.anim);
  }

  startAnim(id: number): void {
    let anim = this.animMap.get(id);
    if (!anim || anim.frames.length === 0) {
      anim = this.animMap.get(0);
    }
    if (!anim || anim.frames.length === 0) {
      anim = this.animMap.values().next().value;
    }
    this.animNo = anim?.id ?? id;
    this.stateAnimNo = id;
    this.frameIndex = 0;
    this.frameTime = 0;
    this.animElapsed = 0;
    this.animEnded = false;
    this.animTotal = 0;
    this.animStarts = [];
    if (anim && anim.frames.length > 0) {
      for (const frame of anim.frames) {
        this.animStarts.push(this.animTotal);
        this.animTotal += frame.ticks > 0 ? frame.ticks : frame.ticks === -1 ? 1 : 0;
      }
      if (this.animTotal <= 0) this.animTotal = 1;
      this.animTime = this.animTotal;
    } else {
      this.animTime = 0;
      this.animEnded = true;
    }
  }

  updateAnimation(): void {
    const anim = this.animMap.get(this.animNo);
    if (!anim || anim.frames.length === 0) {
      this.animEnded = true;
      this.animTime = 0;
      return;
    }
    if (this.animEnded) {
      this.animTime = 0;
      return;
    }
    const frame = anim.frames[Math.min(this.frameIndex, anim.frames.length - 1)];
    const ticks = frame.ticks <= 0 ? 1 : frame.ticks;
    this.frameTime++;
    this.animElapsed++;
    if (this.frameTime >= ticks && frame.ticks !== -1) {
      this.frameTime = 0;
      this.frameIndex++;
      if (this.frameIndex >= anim.frames.length) {
        if (anim.loopStart >= 0 && anim.loopStart < anim.frames.length) {
          this.frameIndex = anim.loopStart;
          this.animElapsed = this.animStarts[anim.loopStart] ?? 0;
        } else {
          this.frameIndex = anim.frames.length - 1;
          this.animEnded = true;
          this.animElapsed = this.animTotal;
        }
      }
    } else if (this.frameIndex >= anim.frames.length - 1 && frame.ticks === -1) {
      this.animEnded = true;
    }
    if (this.animEnded) this.animTime = 0;
    else this.animTime = Math.max(0, this.animTotal - this.animElapsed);
  }

  animelemTime(elem: number): number {
    const start = this.animStarts[Math.max(0, elem - 1)] ?? 0;
    return this.animElapsed - start;
  }

  /* ------------------------------ trigger context ----------------------- */

  createTriggerContext(): TriggerContext {
    const constants: Record<string, number> = {
      pi: Math.PI,
      'data.life': this.fighter.stats.life,
      'data.attack': this.fighter.stats.attack,
      'data.defence': this.fighter.stats.defence,
      'data.walk.fwd': this.fighter.stats.walkFwd,
      'data.walk.back': this.fighter.stats.walkBack,
      'data.jump.neutral': this.fighter.stats.jumpNeutral,
      'data.jump.back': this.fighter.stats.jumpBack,
      'data.jump.fwd': this.fighter.stats.jumpFwd,
      'data.yaccel': this.fighter.stats.yaccel,
      'data.airjuggle': this.fighter.stats.airjuggle,
      'data.run.fwd': this.fighter.stats.runFwd,
      'data.liedown.time': this.fighter.stats.lieDownTime,
      ...this.fighter.constants,
    };
    // `constOf` reads the same table the expression evaluator sees, so a
    // character's own overrides win without threading the map through.
    this.triggerConstants = constants;
    const context: TriggerContext = {
      constants,
      call: (name, args) => {
        const result = this.callTrigger(name.toLowerCase(), args as TriggerValue[]);
        if (result === undefined) {
          // Diagnostics only: the evaluator treats an unanswered name as a
          // string, which is truthy, so an unimplemented trigger silently reads
          // as "yes". Recording the name is how the audit counts them.
          (globalThis as { __rfgmUnknownTriggers?: Map<string, number> }).__rfgmUnknownTriggers ??= new Map();
          const seen = (globalThis as { __rfgmUnknownTriggers?: Map<string, number> }).__rfgmUnknownTriggers!;
          seen.set(name.toLowerCase(), (seen.get(name.toLowerCase()) ?? 0) + 1);
        }
        return result;
      },
      /* Redirection. `enemy`/`enemynear` is the opponent (this engine is 1v1),
         `player(n)` is the n-th slot with 1 = us, `target` is whoever we last
         hit, `root`/`parent` walk the helper chain, and `helper(n)` is our own
         helper with that id. The returned evaluator re-parses the remainder
         against that runtime, which is how MUGEN evaluates the sub-expression -
         it is not a copy of our own state. */
      redirect: (target, index, subIndex) => {
        const other = this.resolveRedirect(target, index, subIndex);
        if (!other) return null;
        return (source: string) => evalTrigger(source, other.createTriggerContext());
      },
    };
    return context;
  }

  /** Resolve a redirection prefix to the fighter it refers to, if any. */
  /**
   * Resolve `enemy,`-style pointers to the character they name.
   *
   * `index` and `subIndex` are Ikemen's two optional arguments: `helper(7, 2)`
   * means "the third helper with id 7". A one-argument `helper(7)` keeps
   * MUGEN's behaviour of taking the newest match.
   */
  private resolveRedirect(target: string, index: number | null, subIndex: number | null): FighterRuntime | null {
    switch (target) {
      case 'enemy':
      case 'enemynear':
      case 'p2':
        return this.world.opponentOf(this) ?? null;
      case 'p3':
      case 'p4':
        return null;
      case 'partner':
        return null;
      case 'root':
        return this.parent ? (this.parent.parent ?? this.parent) : this;
      case 'parent':
        return this.parent ?? null;
      case 'helper': {
        const id = index ?? 0;
        const helpers = this.helpersOf(id);
        if (subIndex !== null) return helpers[subIndex] ?? null;
        return helpers[helpers.length - 1] ?? null;
      }
      case 'target': {
        const seen = this.hitTargetsSeen();
        if (seen.length === 0) return null;
        if (subIndex !== null) return seen[subIndex] ?? null;
        return seen[seen.length - 1];
      }
      case 'player': {
        // Slots are 1-based in MUGEN: player(1) is us.
        const slot = index ?? 1;
        if (slot === 1) return this;
        if (slot === 2) return this.world.opponentOf(this) ?? null;
        return null;
      }
      default:
        return null;
    }
  }

  private callTrigger(name: string, args: TriggerValue[]): TriggerValue | undefined {
    const opp = this.world.opponentOf(this);
    const num = (index: number, fallback = 0) => (args[index] === undefined ? fallback : toNumber(args[index]));
    const axis = (index = 0) => String(args[index] ?? '').toLowerCase();
    switch (name) {
      case 'time':
      case 'statetime':
        return this.stateTime;
      /* Ikemen exposes the whole player-constants table through dotted names
         (`size.xscale`, `data.power`, `movement.yaccel`, `velocity.runjump.fwd.x`,
         `size.head.pos.y`). They are plain character constants, so a family
         match against the const table answers all of them at once - and answers
         0, not the name, when a character omits one. */
      case 'size.xscale':
      case 'size.yscale':
      case 'size.height':
      case 'size.width':
      case 'size.ground.front':
      case 'size.ground.back':
      case 'size.air.front':
      case 'size.air.back':
      case 'size.head.pos.x':
      case 'size.head.pos.y':
        return this.constOf(name);
      /* Time spent in the current state / without control / sliding. Ikemen
         tracks `ctrltime` as "ticks since the last CtrlSet 1" and `slidetime`
         as ticks since the character stopped having control while sliding. */
      case 'statetime':
        return this.stateTime;
      case 'ctrltime':
        return this.ctrlTime;
      case 'slidetime':
        return this.slideTime;
      /* Ikemen exposes the whole player-constants table through dotted names
         (`size.xscale`, `data.power`, `movement.yaccel`, `velocity.runjump.fwd.x`,
         `size.head.pos.y`). They are plain character constants, so a family
         match against the const table answers all of them at once - and answers
         0, not the name, when a character omits one. */
      case 'size.xscale':
      case 'size.yscale':
      case 'size.height':
      case 'size.width':
      case 'size.ground.front':
      case 'size.ground.back':
      case 'size.air.front':
      case 'size.air.back':
      case 'size.head.pos.x':
      case 'size.head.pos.y':
      case 'data.power':
      case 'data.life':
      case 'data.attack':
      case 'data.defence':
      case 'data.yaccel':
      case 'movement.yaccel':
      case 'velocity.runjump.fwd.x':
      case 'velocity.runjump.back.x':
      case 'velocity.runjump.up.y':
        return this.constOf(name);
      /* Character identity, used by characters that special-case their own
         intro quotes or a rival. `name` is the slot's display name; `authorname`
         is the author field from the character's .def. */
      case 'name':
        return this.name;
      case 'authorname':
        return this.fighter.author ?? '';
      /* Animation existence and length, used by `ChangeAnim` guards that probe
         for an optional animation before playing it. */
      case 'animexist':
        return this.animMap.has(Math.round(num(0))) ? 1 : 0;
      case 'animlength':
        return this.animMap.get(Math.round(num(0)))?.frames.length ?? 0;
      /* Projectile introspection, by id. */
      case 'numprojid':
        return this.world.projectiles.filter((p) => p.owner === this && p.projId === Math.round(num(0))).length;
      case 'projhittime':
        return this.world.projectiles.find((p) => p.owner === this && p.projId === Math.round(num(0)))?.projHitTime ?? 0;
      /* Ticks since control was last granted, for `ctrltime`, and ticks spent
         sliding, for `slidetime`. Both are plain counters in Ikemen. */
      case 'ctrltime':
        return this.ctrlTime;
      case 'slidetime':
        return this.slideTime;
      case 'stateno':
        return this.stateNo;
      case 'prevstateno':
        return this.lastStateNo;
      case 'anim':
        return Number(this.stateAnimNo);
      case 'animelem':
        return this.frameIndex + 1;
      case 'animelemtime':
        return this.animelemTime(num(0, 1));
      case 'animtime':
        return this.animTime;
      case 'animend':
        return this.animEnded ? 1 : 0;
      case 'statetype':
        return this.statetype;
      case 'movetype':
        return this.movetype;
      case 'physics':
        return this.physics;
      case 'ctrl':
        // Ikemen's `ctrl` reads through the dizzy and guard-break flags: a
        // stunned character cannot act even if a CtrlSet said otherwise
        // (char.go `func (c *Char) ctrl()`).
        return this.ctrl && !this.dizzy && !this.guardBreak ? 1 : 0;
      case 'life':
        return this.life;
      /* `alive` is the single most-used trigger in real characters (it guards
         "am I still fighting" in hundreds of places). Ikemen reads it as
         `life > 0`, not as a separate flag. */
      case 'alive':
        return this.life > 0 ? 1 : 0;
      /* `playerid` is 1-based and identifies the *slot*, which for a 1v1 is
         side+1. The `p1name`/`p2name`/`p3name`/`p4name` family is handled
         alongside the names. */
      case 'playerid':
        return this.side + 1;
      case 'yvel':
        return this.vy;
      case 'xvel':
        return this.vx;
      /* `animtype` classifies the animation the character is playing. MUGEN
         derives it from the animation's number range rather than from physics,
         which is why it is read from `anim` here instead of from the state. */
      case 'animtype': {
        const anim = Number(this.stateAnimNo);
        if (anim >= 5000) return 3; // lying / down
        if (this.statetype === 'A') return 2;
        if (this.statetype === 'C') return 1;
        return 0;
      }
      case 'power':
        return this.power;
      case 'facing':
        return this.facing === 1 ? 1 : -1;
      // Position and velocity triggers are compared against authored constants
      // (`Pos Y >= -40`, `Vel Y > 0`), so report them in the fighter's own
      // coordinate space rather than world units.
      case 'pos':
        return (axis() === 'x' ? this.x : this.y) / this.unitScale;
      case 'vel':
        return (axis() === 'x' ? this.vx : this.vy) / this.unitScale;
      case 'gametime':
        return this.world.gameTime;
      case 'roundno':
        return this.world.roundNo;
      case 'roundstate':
        return this.world.roundState;
      case 'matchover':
        return this.world.roundState >= 4 ? 1 : 0;
      case 'hitcount':
        return this.hitCount;
      case 'uniqhitcount':
        return this.hitCount;
      case 'movehit':
        return this.moveHit ? 1 : 0;
      case 'movecontact':
        return this.moveContact ? 1 : 0;
      case 'moveguarded':
        // Set by applyHit when the defender blocks; guard-cancel combos read it.
        return this.moveGuarded ? 1 : 0;
      case 'hitoverridden':
        return this.hitOverridden ? 1 : 0;
      case 'movehitreset':
        this.moveHit = false;
        return 1;
      case 'command':
        if (args.length === 0) return 0;
        return this.matcher.isCommandActive(String(args[0]), this.commands, this.aiCommand) ? 1 : 0;
      case 'ai':
        return this.aiControlled ? 1 : 0;
      case 'ailevel':
        return this.aiControlled ? Math.max(1, Math.round(this.aiLevel * 5)) : 0;
      case 'p2life':
        return opp.life;
      case 'p2stateno':
        return opp.stateNo;
      case 'p2statetype':
        return opp.statetype;
      case 'p2movetype':
        return opp.movetype;
      case 'p2facing':
        return opp.facing;
      case 'p2power':
        return opp.power;
      case 'p2dist':
        if (axis() === 'x') return ((opp.x - this.x) * this.facing) / this.unitScale;
        return (opp.y - this.y) / this.unitScale;
      // Distance triggers are compared against authored constants such as
      // `p2bodydist X < 160`, so they are reported in the fighter's own units.
      case 'p2bodydist': {
        /* Ikemen measures from size boxes (Clsn3): `bodyDistX` returns
           `dist - ownFrontWidth + opponentWidth` (char.go bodyDistX). A
           character that declares Clsn3 uses it; otherwise the DEF's `[Size]`
           widths are the same numbers, so they stand in. A constant would be
           badly wrong for an import authored at 1280x720. */
        if (axis() === 'y') return Math.abs(opp.y - this.y) / this.unitScale;
        const dxWorld = Math.abs(opp.x - this.x);
        const ownFront = this.frontBodyWidth();
        const oppFront = opp.frontBodyWidth();
        const gap = dxWorld - ownFront - oppFront;
        return Math.max(0, gap) / this.unitScale;
      }
      /* Dizzy / guard-break state and meters. `dizzypoints` and `guardpoints`
         are the live pools; the `max` variants are the `[Data]` ceilings. */
      case 'dizzypoints':
        return this.dizzyPoints;
      case 'dizzypointsmax':
        return this.dizzyPointsMax;
      case 'guardpoints':
        return this.guardPoints;
      case 'guardpointsmax':
        return this.guardPointsMax;
      case 'dizzy':
        return this.dizzy ? 1 : 0;
      case 'guardbreak':
        return this.guardBreak ? 1 : 0;
      // `PalFX` read-back. Characters gate follow-up moves on `palfx.time` or on
      // a specific channel, so these must reflect the live effect, not a no-op.
      case 'palfxvar': {
        // PalFXVar(what, channel): what 0=time, 1=add, 2=mul, 3=add2, 4=mul2.
        const effect = this.palFx;
        if (!effect || effect.time <= 0) return 0;
        const what = Math.round(num(0));
        const channel = Math.max(0, Math.min(2, Math.round(num(1, 0))));
        if (what === 0) return effect.time;
        if (what === 2) return effect.mul[channel];
        if (what === 3) return effect.add2[channel];
        if (what === 4) return effect.mul2[channel];
        return effect.add[channel];
      }
      // Parent/root relations. A real fighter is its own parent and root, so
      // these read naturally on both sides of the spawn chain.
      case 'parentdist':
        if (axis() === 'x') return (this.parentFighter.x - this.x) / this.unitScale;
        return (this.parentFighter.y - this.y) / this.unitScale;
      case 'rootdist':
        if (axis() === 'x') return (this.rootFighter.x - this.x) / this.unitScale;
        return (this.rootFighter.y - this.y) / this.unitScale;
      case 'parentstateno':
        return this.parentFighter.stateNo;
      case 'rootstateno':
        return this.rootFighter.stateNo;
      case 'parentlife':
        return this.parentFighter.life;
      case 'parentpower':
        return this.parentFighter.power;
      case 'parentvar':
        return this.parentFighter.vars[Math.round(num(0))] ?? 0;
      case 'rootvar':
        return this.rootFighter.vars[Math.round(num(0))] ?? 0;
      case 'parentfvar':
        return this.parentFighter.fvars[Math.round(num(0))] ?? 0;
      case 'rootfvar':
        return this.rootFighter.fvars[Math.round(num(0))] ?? 0;
      case 'parentfacing':
        return this.parentFighter.facing;
      case 'rootfacing':
        return this.rootFighter.facing;
      // Screen-edge and camera-space triggers. Ikemen's `backedge`/`frontedge`
      // are the stage bounds (not the screen), and the `*dist` variants are the
      // distance to them, which is what AI and corner logic read.
      case 'backedge':
        return this.facing === 1 ? this.world.stage.leftBound : this.world.stage.rightBound;
      case 'frontedge':
        return this.facing === 1 ? this.world.stage.rightBound : this.world.stage.leftBound;
      case 'leftedge':
        return this.world.stage.leftBound;
      case 'rightedge':
        return this.world.stage.rightBound;
      case 'backedgedist':
        return Math.max(0, ((this.facing === 1 ? this.world.stage.leftBound : this.world.stage.rightBound) - this.x) * -this.facing) / this.unitScale;
      case 'frontedgedist':
        return Math.max(0, ((this.facing === 1 ? this.world.stage.rightBound : this.world.stage.leftBound) - this.x) * this.facing) / this.unitScale;
      case 'topedge':
        return 0;
      case 'bottomedge':
        return 0;
      /* `screenwidth`/`gamewidth` are the live view, so a character that
         positions itself off the screen edge still works when the camera is
         zoomed out. `gamewidth` is MUGEN's fixed stage coordinate width and
         stays at the authored 320. */
      case 'screenwidth':
        return this.world.viewWidth;
      case 'screenheight':
        return this.world.viewWidth * 0.75;
      case 'gamewidth':
        return 320;
      case 'gameheight':
        return 240;
      case 'camera':
        return axis() === 'x'
          ? this.world.cameraLeft
          : axis() === 'y'
            ? 0
            : this.world.zoom;
      case 'zoom':
        return this.world.zoom;
      // Identity and match bookkeeping.
      case 'id':
        return this.side + 1;
      case 'playerno':
      case 'playerindex':
        return this.side;
      case 'teamside':
        return this.side + 1;
      case 'matchno':
        return 1;
      case 'roundsexisted':
        return this.world.roundNo;
      case 'losetime':
      case 'wintime':
        return 0;
      case 'winhyper':
      case 'winperfect':
        return 0;
      case 'ishometeam':
        return 0;
      case 'drawgame':
        return 0;
      case 'ticks':
        return this.world.gameTime;
      case 'timeremaining':
        return this.world.timeRemaining;
      case 'lifemax':
        return this.maxLife;
      case 'p2life':
        return opp.life;
      // Whether a given animation exists, used to pick alternate art.
      case 'selfanimexist':
        return this.animationFor(Math.round(num(0))) ? 1 : 0;
      case 'animelemexist': {
        const anim = this.animationFor(Math.round(num(0)));
        const elem = Math.round(num(1) ?? 0);
        return anim && elem >= 1 && elem <= anim.frames.length ? 1 : 0;
      }
      case 'actionafterimage':
        return this.afterImageTime > 0 ? 1 : 0;
      case 'prevmovetype':
        return this.movetype;
      case 'const240p':
      case 'const480p':
      case 'const720p': {
        // MUGEN resolution branches: this engine's world is 320x240.
        const scale = name === 'const240p' ? 1 : name === 'const480p' ? 2 : 3;
        const value = Number(args[0] ?? 0);
        return value * scale;
      }
      case 'frontedgebodydist': {
        const bound = this.facing === 1 ? this.world.stage.rightBound : this.world.stage.leftBound;
        return Math.max(0, (bound - this.x) * this.facing) / this.unitScale;
      }
      case 'backedgebodydist': {
        const bound = this.facing === 1 ? this.world.stage.leftBound : this.world.stage.rightBound;
        return Math.max(0, (this.x - bound) * this.facing) / this.unitScale;
      }
      case 'p2backedge':
        return (opp.facing === 1 ? this.world.stage.leftBound : this.world.stage.rightBound);
      case 'p2frontedge':
        return (opp.facing === 1 ? this.world.stage.rightBound : this.world.stage.leftBound);
      case 'p2name':
        return 0;
      // `e` is the mathematical constant, used by procedural motion.
      case 'e':
        return Math.E;
      // Time remaining on an earlier animation element (Ikemen extension).
      case 'animelemtime2': {
        const anim = this.animationFor(Math.round(num(0)));
        const elem = Math.round(num(1) ?? 0);
        if (!anim || elem < 1 || elem > anim.frames.length) return -1;
        const elapsed = this.animElapsed;
        const start = this.animStarts[elem - 1] ?? 0;
        return this.animNo === anim.id ? elapsed - start : -1;
      }
      case 'p2frontedgebodydist': {
        const bound = opp.facing === 1 ? this.world.stage.rightBound : this.world.stage.leftBound;
        return Math.max(0, (bound - opp.x) * opp.facing) / this.unitScale;
      }
      case 'p2backedgebodydist': {
        const bound = opp.facing === 1 ? this.world.stage.leftBound : this.world.stage.rightBound;
        return Math.max(0, (opp.x - bound) * opp.facing) / this.unitScale;
      }
      case 'screenpos':
        /* Screen space is a compressed view of world space when zoomed out, so
           a world-length offset has to be scaled by the zoom to stay in the
           units the character authored (`P2, screenpos X < 40`). */
        return axis() === 'x'
          ? ((this.x - this.world.cameraLeft) * this.world.zoom) / this.unitScale
          : this.y / this.unitScale;
      case 'animelemno':
        return this.frameIndex + 1;
      case 'inguarddist':
        return Math.abs(opp.x - this.x) < 90 * this.unitScale && opp.hitDef ? 1 : 0;
      case 'p2bodydistx':
        return this.callTrigger('p2bodydist', ['x']) as number;
      case 'p2distx':
        return ((opp.x - this.x) * this.facing) / this.unitScale;
      case 'numenemy':
        return 1;
      case 'numpartner':
        return 0;
      case 'numproj':
        return this.world.projectiles.filter((p) => p.owner === this).length;
      /* ---- hit bookkeeping -------------------------------------------------
         `movehit` / `movecontact` are how a character decides "I connected, now
         do the follow-up" and are everywhere in real CNS files. They are reset
         at the start of every attack (`hitdef`) and set when the HitDef lands,
         which the runtime already tracks for TargetBind. */
      case 'movehit':
        return this.moveHit ? 1 : 0;
      case 'moveguarded':
        return this.moveGuarded ? 1 : 0;
      case 'movecontact':
        return this.moveContact ? 1 : 0;
      case 'movereversed':
        return this.moveReversed ? 1 : 0;
      case 'movecountered':
        return this.moveCountered ? 1 : 0;
      case 'hitcount':
      case 'uniqhitcount':
        return this.hitCount;
      case 'hitshaketime':
        return this.hitShakeTime;
      case 'hitpausetime':
        return this.hitstop;
      case 'hitover':
        return this.hitStun <= 0 ? 1 : 0;
      /* `CanRecover`: common1.cns gates fall recovery on it. MUGEN allows
         recovery while airborne and past the "recover" height, and never on the
         ground; a hit with `fall.recover = 0` disables it for that hit. */
      case 'canrecover':
        return this.canRecover ? 1 : 0;
      case 'p2canrecover':
        return opp.canRecover ? 1 : 0;
      case 'numtarget':
        return this.hitTargetsSeen().length;
      case 'targetcount':
        return this.hitTargetsSeen().length;
      /* ---- hit-variable shorthands ----------------------------------------
         Ikemen exposes the individual GetHitVar fields as bare triggers too. */
      case 'isbound':
        return this.lastHitVars.isbound ? 1 : 0;
      case 'hittime':
        return this.lastHitVars.hittime ?? 0;
      case 'guardcount':
        return this.lastHitVars.guardcount ?? 0;
      case 'guarded':
        return this.lastHitVars.guarded ? 1 : 0;
      case 'hitcountvar':
        return this.lastHitVars.hitcount ?? 0;
      /* ---- misc identity / state ------------------------------------------ */
      case 'p2stateno':
        return opp.stateNo;
      case 'p1stateno':
        return this.world.fighters[0]?.stateNo ?? 0;
      case 'p2name':
        return opp.fighter.name ?? '';
      case 'p1name':
        return this.world.fighters[0]?.fighter.name ?? '';
      case 'helpername':
        return this.helperName || this.name;
      /* `HelperType(id)`: our helper type, or 0 when we are not a helper at
         all. A character that spawns a player-type clone tests this to tell its
         double from a normal effect helper. */
      case 'helpertype':
        return this.parent ? this.helperType : 0;
      case 'parentexist':
        return this.parent ? 1 : 0;
      case 'teamside':
        return this.side + 1;
      case 'teamsize':
        return 1;
      case 'turns':
        return this.turnCount;
      /* Whether *this* character has been hit by / guarded a projectile. Ikemen
         clears them when a new projectile connects, so they are cleared on the
         same hit resolution that spends `movehit`. */
      case 'projhit':
        return this.projHit ? 1 : 0;
      case 'projguarded':
        return this.projGuarded ? 1 : 0;
      case 'projcontact':
        return this.projContact ? 1 : 0;
      case 'palno':
        return this.paletteNo;
      /* 1v1 has no player/partner teams: every slot resolves to the two of us,
         or to "does not exist" for slots 3 and 4. */
      case 'teammode':
        return 0;
      case 'playeridexist':
        return num(0) >= 1 && num(0) <= this.world.fighters.length ? 1 : 0;
      case 'p1name':
        return this.world.fighters[0]?.name ?? '';
      case 'p2name':
        return this.world.fighters[1]?.name ?? '';
      case 'p3name':
      case 'p4name':
        return '';
      /* `ChainID` is the id carried by a chained hit (Ikemen's target chain). We
         issue one id per attack instance, which is what a chain reads. */
      case 'chainid':
        return this.chainId;
      case 'firstattack':
        return this.world.firstAttacker == null ? -1 : (this.world.firstAttacker === this.side ? 1 : 0);
      case 'timemod':
      case 'gameframe':
        return this.world.gameTime % (Number(args[0]) || 1);
      case 'tickspersecond':
        return 60;
      case 'roundtime':
        return this.world.timeRemaining;
      case 'roundstate':
        return this.world.roundState;
      case 'roundno':
        return this.world.roundNo;
      case 'roundsexisted':
        return this.world.roundNo;
      case 'matchno':
        return 1;
      case 'roundswon':
        return this.world.winsRecord?.[this.side] ?? 0;
      case 'lose':
      case 'winko':
        return this.life <= 0 ? 1 : 0;
      case 'wintime':
        return this.world.roundState <= 2 ? 0 : 1;
      case 'winperfect':
        return this.life >= this.maxLife ? 1 : 0;
      case 'drawgame':
        return this.world.roundState === 4 && !this.world.roundWinner ? 1 : 0;
      case 'roundnotover':
        return this.world.roundState < 3 ? 1 : 0;
      case 'ishometeam':
        return 0;
      case 'numplayer':
        return this.world.fighters.length;
      case 'numenemy':
        return 1;
      case 'numpartner':
        return 0;
      case 'clsn1':
      case 'numclsn1':
        return this.attackBoxes().length;
      case 'clsn2':
      case 'numclsn2':
        return this.hurtBoxes().length;
      case 'numexplod':
        return this.world.explods.filter((p) => p.owner === this).length;
      case 'gethitvar':
        return this.lastHitVars[String(args[0] ?? '').toLowerCase()] ?? 0;
      /* Get-hit progress triggers, used by data/common1.cns and by every
         character that ships custom get-hit states. `hitover` is
         `hittime < 0` and `hitshakeover` is `hitshaketime <= 0` in Ikemen
         (char.go hitOver/hitShakeOver), so they are driven by the timers the
         engine already runs rather than by state numbers. */
      case 'hitover':
        return this.hitStun <= 0 ? 1 : 0;
      case 'hitshakeover':
        return this.hitShakeTime <= 0 ? 1 : 0;
      case 'hitfall':
        return this.falling ? 1 : 0;
      case 'hitbyattr':
        // No slot-based HitBy tracking yet; report "not excluded".
        return 0;
      case 'hitdefvar': {
        const key = String(args[0] ?? '').toLowerCase();
        if (!this.hitDef) return 0;
        if (key === 'attr') return 0;
        if (key === 'guardflag') return 0;
        const numeric: Record<string, number> = {
          damage: this.hitDef.damage,
          hitdamage: this.hitDef.damage,
          guarddamage: this.hitDef.guardDamage,
          hittime: this.hitDef.groundHittime,
          airhittime: this.hitDef.airHittime,
          pausetime: this.hitDef.pauseAttacker,
          groundtype: this.hitDef.groundType === 'LOW' ? 1 : this.hitDef.groundType === 'TRIP' ? 2 : 0,
        };
        return numeric[key] ?? 0;
      }
      case 'hitvel':
        if (axis() === 'x') return (this.lastHitVars.xvel ?? 0) / this.unitScale;
        if (axis() === 'z') return 0;
        return (this.lastHitVars.yvel ?? 0) / this.unitScale;
      case 'var':
        return this.vars[num(0)] ?? 0;
      case 'fvar':
        return this.fvars[num(0)] ?? 0;
      case 'sysvar':
      case 'sysv':
        return this.sysvars[Math.round(num(0))] ?? 0;
      case 'sysfvar':
      case 'sysfv':
        return this.sysfvars[Math.round(num(0))] ?? 0;
      case 'fvaradd':
        return (this.fvars[num(0)] ?? 0) + (num(1) ?? 0);
      case 'hitpausetime':
        return this.hitstop;
      case 'loseko':
      case 'win':
      case 'lose':
        return 0;
      case 'random':
        return Math.floor(Math.random() * 1000);
      case 'const':
        return this.fighter.constants[String(args[0] ?? '').toLowerCase()] ?? this.fighter.constants[String(args[0] ?? '')] ?? 0;
      case 'ifelse':
        return truthy(args[0] ?? 0) ? (args[1] ?? 0) : (args[2] ?? 0);
      case 'cond':
        return truthy(args[0] ?? 0) ? (args[1] ?? 0) : (args[2] ?? 0);
      case 'abs':
        return Math.abs(num(0));
      case 'ceil':
        return Math.ceil(num(0));
      case 'floor':
        return Math.floor(num(0));
      case 'sin':
        return Math.sin((num(0) * Math.PI) / 180);
      case 'cos':
        return Math.cos((num(0) * Math.PI) / 180);
      case 'tan':
        return Math.tan((num(0) * Math.PI) / 180);
      case 'sqrt':
        return Math.sqrt(Math.max(0, num(0)));
      /* `sqr` is MUGEN's square (the trigger list calls it SQR), and `pow`/`log2`
         round out the maths a shadow/positioning script needs. */
      case 'sqr':
        return num(0) * num(0);
      case 'pow':
        return Math.pow(num(0), num(1));
      case 'log2':
        return Math.log2(Math.max(1e-9, num(0)));
      case 'clamp':
        return Math.max(num(1), Math.min(num(2), num(0)));
      case 'lerp':
        return num(0) + (num(1) - num(0)) * num(2);
      case 'sign':
        return Math.sign(num(0));
      case 'fmod':
        return num(1) === 0 ? 0 : num(0) % num(1);
      case 'round':
        return Math.round(num(0));
      case 'asin':
        return (Math.asin(Math.max(-1, Math.min(1, num(0)))) * 180) / Math.PI;
      case 'acos':
        return (Math.acos(Math.max(-1, Math.min(1, num(0)))) * 180) / Math.PI;
      case 'atan':
        return (Math.atan(num(0)) * 180) / Math.PI;
      case 'atan2':
        return (Math.atan2(num(0), num(1)) * 180) / Math.PI;
      case 'deg':
        return (num(0) * 180) / Math.PI;
      case 'rad':
        return (num(0) * Math.PI) / 180;
      /* `randomrange(min,max)` is inclusive in Ikemen; `%` on a negative range
         would bias, so the width is taken first. */
      case 'randomrange': {
        const low = Math.min(num(0), num(1));
        const high = Math.max(num(0), num(1));
        return low + Math.floor(Math.random() * (high - low + 1));
      }
      case 'exp':
        return Math.exp(num(0));
      case 'ln':
        return Math.log(Math.max(1e-9, num(0)));
      case 'log':
        return Math.log(Math.max(1e-9, num(0)));
      case 'min':
        return Math.min(num(0), num(1));
      case 'max':
        return Math.max(num(0), num(1));
      case 'mod':
        return num(1) === 0 ? 0 : num(0) % num(1);
      case 'numhelper': {
        // `NumHelper` with an id counts only that id; bare counts all of ours.
        const id = args[0] === undefined ? null : Math.round(num(0));
        return this.helpersOf(id).length;
      }
      case 'helper': {
        // `Helper(id)` reports whether we currently own a helper with that id.
        const id = Math.round(num(0));
        return this.helpersOf(id).length > 0 ? 1 : 0;
      }
      case 'rootdist':
        return 0;
      case 'ishelper': {
        // Ikemen signature: IsHelper(id, index). Negative/-1 wildcards follow
        // MUGEN's documented behaviour (any helper, or match by id).
        const id = args[0] === undefined ? -1 : Math.round(num(0, -1));
        const index = args[1] === undefined ? -1 : Math.round(num(1, -1));
        if (!this.parent) return 0;
        if (id < 0 && index < 0) return 1;
        if (id >= 0 && index < 0) return this.helperId === id ? 1 : 0;
        if (id < 0 && index >= 0) return this.helperIndex === index ? 1 : 0;
        return this.helperId === id && this.helperIndex === index ? 1 : 0;
      }
      case 'hitdefattr': {
        if (args.length === 0) return 0;
        const target = String(args[0]).toUpperCase().replace(/\s+/g, '');
        const active = this.hitDef?.attr.toUpperCase().replace(/\s+/g, '') ?? '';
        return active.includes(target.split(',')[0] ?? '') ? 1 : 0;
      }
      default:
        return undefined;
    }
  }

  /* ------------------------------ controllers --------------------------- */

  private triggersPass(controller: StateController, context: TriggerContext): boolean {
    for (const trigger of controller.triggerAll) {
      if (!truthy(evalTrigger(trigger, context))) return false;
    }
    if (controller.triggers.length === 0) return true;
    const groups = controller.triggerGroups;
    if (groups && groups.length > 0) {
      // trigger1/trigger2/... are alternatives; the lines inside one group are
      // all required.
      for (const group of groups) {
        let passed = true;
        for (const trigger of group) {
          if (!truthy(evalTrigger(trigger, context))) {
            passed = false;
            break;
          }
        }
        if (passed) return true;
      }
      return false;
    }
    for (const trigger of controller.triggers) {
      if (truthy(evalTrigger(trigger, context))) return true;
    }
    return false;
  }

  private runControllers(
    state: FighterState | undefined,
    context: TriggerContext,
    /** Owner of a borrowed (thrown) state table. */
    owner: FighterRuntime | null = null,
  ): void {
    if (!state) return;
    for (const controller of state.controllers) {
      if (!this.triggersPass(controller, context)) continue;
      const changed = this.executeController(controller, context, owner);
      if (changed) break;
    }
  }

  /**
   * A character's X deltas and velocities are authored relative to the way it
   * faces: +x is towards the opponent. The world itself is screen-space, so
   * every controller that moves the fighter horizontally converts on the way in.
   */
  private forward(value: number): number {
    return value * this.facing;
  }

  private executeController(
    controller: StateController,
    context: TriggerContext,
    owner: FighterRuntime | null = null,
  ): boolean {
    const type = controller.type.toLowerCase();
    const params = controllerParams(controller);
    const stringArg = (...keys: string[]): string => {
    for (const key of keys) {
      const value = params.get(key);
      if (value !== undefined) {
        const trimmed = value.trim().replace(/^"|"$/g, '');
        if (trimmed) return trimmed;
      }
    }
    return '';
  };
  const get = (...keys: string[]): string | undefined => {
      for (const key of keys) {
        const value = params.get(key);
        if (value !== undefined) return value;
      }
      return undefined;
    };
    const number = (key: string, fallback = 0) => {
      const value = get(key);
      return value === undefined ? fallback : evalNumber(value, context, fallback);
    };
    const numbers = (key: string, fallback: number[] = [0, 0]) => {
      const value = get(key);
      return value === undefined ? fallback : parseNumberList(value, context, fallback);
    };
    // Length-valued controller parameters authored in localcoord space.
    const length = (key: string, fallback = 0) => number(key, fallback) * this.unitScale;
    const lengths = (key: string, fallback: number[] = [0, 0]) => {
      const values = numbers(key, fallback);
      return this.unitScale === 1 ? values : values.map((v) => v * this.unitScale);
    };
    void lengths;
    switch (type) {
      case 'changestate': {
        const value = Math.round(evalNumber(get('value', 'stateno') ?? '0', context, 0));
        this.setState(value);
        return true;
      }
      case 'changeanim': {
        const value = Math.round(evalNumber(get('value', 'anim') ?? '0', context, 0));
        this.startAnim(value);
        return false;
      }
      // `ChangeAnim2` is `ChangeAnim` against the *opponent's* animation table:
      // a character playing its own version of the attacker's throw pose. Only
      // the animation table differs; if the opponent has no such animation the
      // engine falls back to the character's own, which keeps shared common
      // animations correct in the common case.
      case 'changeanim2': {
        const value = Math.round(evalNumber(get('value', 'anim') ?? '0', context, 0));
        const anim2Elem = get('elem');
        const opp = this.world.opponentOf(this);
        const shared = opp && opp !== this ? opp.animationFor(value) : undefined;
        if (shared && shared.frames.length > 0) {
          // Borrow the opponent's frames but keep them in this fighter's table.
          this.animMap.set(value, shared);
        }
        this.startAnim(value);
        if (anim2Elem !== undefined) {
          const elem = Math.round(evalNumber(anim2Elem, context, 0));
          const target = this.animStarts[Math.max(0, elem - 1)] ?? 0;
          this.frameIndex = Math.max(0, elem - 1);
          this.animElapsed = target;
          this.animTime = Math.max(0, this.animTotal - target);
        }
        return false;
      }
      // `HitVelSet` restores the velocity stored in GetHitVar. Characters use it
      // in custom get-hit states (KFM's throw and 1026 use it) to resume a launch
      // without re-deriving the HitDef.
      case 'hitvelset': {
        const vars = this.lastHitVars;
        if (get('x') !== undefined && truthy(evalNumber(get('x') ?? '0', context, 0))) {
          this.vx = vars.xvel ?? this.vx;
        }
        if (get('y') !== undefined && truthy(evalNumber(get('y') ?? '0', context, 0))) {
          this.vy = vars.yvel ?? this.vy;
        }
        const original = get('value');
        if (original !== undefined) {
          const values = lengths('value');
          if (values[0]) this.vx = vars.xvel ?? this.vx;
          if (values[1]) this.vy = vars.yvel ?? this.vy;
        }
        return false;
      }
      case 'sprpriority': {
        // Sprite priority persists until changed again - including across a
        // state change - so it belongs to the fighter, not the state template.
        this.sprPriority = Math.round(number('value', this.sprPriority));
        return false;
      }
      /* Position and velocity X are *forward* in MUGEN, not screen-right. A
         character authors `x = 20` on a lunge meaning "20 towards the opponent",
         so the value is mirrored by `facing` on the way in. Reading it as a
         screen delta threw a fighter backwards every time he attacked while
         facing left: KFM's Kung Fu Palm shoved him away from his target by
         exactly the distance it should have carried him towards it. */
      case 'velset':
        if (get('x') !== undefined) this.vx = this.forward(length('x'));
        if (get('y') !== undefined) this.vy = length('y');
        if (get('value') !== undefined) {
          const values = lengths('value');
          this.vx = this.forward(values[0] ?? 0);
          this.vy = values[1] ?? 0;
        }
        return false;
      case 'veladd':
        this.vx += this.forward(length('x'));
        this.vy += length('y');
        return false;
      case 'velmul':
        // Multiplication is direction-agnostic: scaling both components is the
        // same whichever way the fighter faces.
        this.vx *= number('x', 1);
        this.vy *= number('y', 1);
        return false;
      case 'posset':
        if (get('x') !== undefined) this.x = this.forward(length('x'));
        if (get('y') !== undefined) this.y = length('y');
        return false;
      case 'posadd':
        this.x += this.forward(length('x'));
        this.y += length('y');
        return false;
      case 'posfreeze':
        return false;
      case 'ctrlset':
        this.ctrl = number('value', 1) !== 0;
        return false;
      case 'turn': {
        // MUGEN's Turn controller flips the fighter *and* the opponent so the
        // two keep facing each other (used by throws and command grabs).
        this.facing = (this.facing * -1) as 1 | -1;
        const opp = this.world.opponentOf(this);
        if (opp.facing === this.facing) opp.facing = (opp.facing * -1) as 1 | -1;
        return false;
      }
      case 'statetypeset':
        if (get('statetype')) this.statetype = (get('statetype') ?? 'S').toUpperCase() as typeof this.statetype;
        if (get('movetype')) this.movetype = (get('movetype') ?? 'I').toUpperCase() as typeof this.movetype;
        if (get('physics')) this.physics = (get('physics') ?? 'S').toUpperCase() as typeof this.physics;
        return false;
      case 'lifeadd': {
        const value = number('value', 0);
        this.life = Math.max(0, Math.min(this.maxLife, this.life + value));
        return false;
      }
      case 'lifemul':
        this.life = Math.max(0, Math.min(this.maxLife, this.life * number('value', 1)));
        return false;
      /* --- life / resource controllers --------------------------------- */
      // `LifeSet`/`RedLifeSet` take the absolute value; the *add variants and
      // `*MulSet` adjust it. Characters use these for healing moves, poison and
      // scripted "survive with 1 HP" story beats, so ignoring them silently
      // changes the outcome of a fight.
      case 'lifeset':
        this.life = Math.max(0, Math.min(this.maxLife, number('value', this.life)));
        return false;
      case 'redlifeadd':
        this.redLife = Math.max(0, Math.min(this.life, this.redLife + number('value', 0)));
        return false;
      case 'redlifeset':
        this.redLife = Math.max(0, Math.min(this.life, number('value', this.redLife)));
        return false;
      case 'scoreadd': {
        const value = number('value', 0);
        this.score += value;
        return false;
      }
      case 'lifemulset':
        this.life = Math.max(0, Math.min(this.maxLife, this.life * number('value', 1)));
        return false;
      case 'attackmulset':
        this.attackMul = number('value', 1);
        return false;
      case 'defencemulset':
        this.defenceMul = number('value', 1);
        return false;
      // Hit counting: `HitAdd` exists so scripted multi-hit moves report the
      // right combo length, and `MoveHitReset` lets a move hit again.
      case 'hitadd':
        this.hitCount = Math.max(0, Math.round(this.hitCount + number('value', 0)));
        return false;
      case 'movehitreset':
        this.moveHit = false;
        this.moveContact = false;
        this.moveGuarded = false;
        this.hitDefHits.clear();
        this.hitCount = 0;
        return false;
      // `HitFallSet`/`HitFallVel`/`HitFallDamage` let an attacker correct the
      // victim's fall behaviour after contact (used by slams and air combos).
      case 'hitfallset': {
        const target = this.hitTargetsSeen().pop();
        const fall = get('value');
        if (target && fall !== undefined) target.falling = truthy(evalNumber(fall, context, 0));
        if (target && get('xvel') !== undefined) target.vx = number('xvel', target.vx);
        if (target && get('yvel') !== undefined) target.vy = number('yvel', target.vy);
        return false;
      }
      case 'hitfallvel': {
        const target = this.hitTargetsSeen().pop();
        if (target) {
          target.vx = number('x', target.vx);
          target.vy = number('y', target.vy);
        }
        return false;
      }
      case 'hitfalldamage': {
        const target = this.hitTargetsSeen().pop();
        if (target) target.life = Math.max(1, target.life - number('value', 0));
        return false;
      }
      /* --- presentation / physics --------------------------------------- */
      // `Null` is the documented no-op (used to park comment-like state
      // entries); accepting it stops characters from logging unknown types.
      case 'null':
        return false;
      // `MakeDust` kicks up the ground dust puff characters use on landings and
      // dash starts. `spacing` controls how far apart the puffs appear.
      case 'makedust': {
        const spacing = number('spacing', 0);
        const pos = numbers('pos', [0, 0]);
        const x = this.x + (pos[0] ?? 0) * this.unitScale;
        const y = Math.min(0, (pos[1] ?? 0) * this.unitScale);
        this.world.addSpark(x, y, 'dust', '#cfc3a8');
        if (spacing > 0) {
          this.world.addSpark(x - spacing * this.unitScale * this.facing, y, 'dust', '#cfc3a8');
          this.world.addSpark(x + spacing * this.unitScale * this.facing, y, 'dust', '#cfc3a8');
        }
        return false;
      }
      // Explod housekeeping. `id` selects which explods to touch; without one
      // the engine keys on the controller's own animation number.
      case 'removeexplod': {
        const id = get('id') !== undefined ? Math.round(number('id', -1)) : null;
        this.world.removeExplodsFrom(this, id, false);
        // MUGEN's RemoveExplod also clears helpers when `id` names one.
        this.world.removeHelpersFrom(this, id);
        return false;
      }
      case 'explodbindtime': {
        const id = get('id') !== undefined ? Math.round(number('id', -1)) : null;
        this.world.setExplodBindTime(this, id, number('value', 0));
        return false;
      }
      /* Colour transforms. `PalFX` tints the character itself; `AllPalFX` tints
         every character (the whole screen reads as a flash when a super lands);
         `BGPalFX` tints the stage background. All three share MUGEN's channel
         maths: out = ((in + add) * mul/256 + add2) * mul2/256, with `sinadd` a
         sine wave added on top so a super can pulse instead of holding. */
      case 'palfx':
      case 'allpalfx':
      case 'bgpalfx': {
        const time = number('time', 0);
        if (time <= 0) return false;
        const effect = newPaletteEffect();
        effect.time = Math.round(time);
        effect.mul = numbers('mul', [256, 256, 256]).length === 3
          ? numbers('mul', [256, 256, 256]) as [number, number, number]
          : [256, 256, 256];
        effect.add = numbers('add', [0, 0, 0]) as [number, number, number];
        effect.mul2 = numbers('mul2', [256, 256, 256]) as [number, number, number];
        effect.add2 = numbers('add2', [0, 0, 0]) as [number, number, number];
        // `sinadd = R, G, B, period` (period is the fourth list item).
        const sinadd = numbers('sinadd', [0, 0, 0, 0]);
        effect.sinadd = [sinadd[0] ?? 0, sinadd[1] ?? 0, sinadd[2] ?? 0];
        effect.sinPeriod = sinadd[3] ?? 0;
        const stateType = stringArg('statetype');
        effect.mask = {
          own: type === 'palfx',
          all: type !== 'palfx',
          stateTypes: stateType ? stateType.split(',').map((entry) => entry.trim().toUpperCase()).filter(Boolean) : [],
        };
        if (type === 'bgpalfx') {
          this.world.setBackgroundPalette(effect);
        } else if (type === 'palfx') {
          this.palFx = effect;
        } else {
          this.globalPalFx = { effect, owner: this };
        }
        return false;
      }
      // `RemapPal` swaps one palette for another. With a single imported palette
      // there is nothing to swap to yet, but recording the request keeps the
      // controller honest and leaves the hook in place.
      case 'remappal': {
        const source = stringArg('source');
        const dest = stringArg('dest');
        if (source || dest) {
          this.paletteRemaps.set(source || 'none', dest);
        }
        /* `dest` is either a palette slot (`pal2`) or a sprite group,image pair
           naming the palette sprite to take colours from. Slot names are the
           common case and the one an imported character's DEF already provides,
           so switching is a straight swap of the active sprite map. */
        const slot = (dest || '').trim().toLowerCase();
        if (slot) this.setPaletteSlot(slot);
        return false;
      }
      // Draw offset in pixels, applied on top of the sprite's own axis offset.
      case 'offset':
        if (get('x') !== undefined || get('value') !== undefined) {
          const pair = numbers('value', [Number.NaN, Number.NaN]);
          this.drawOffset[0] = get('x') !== undefined ? number('x', 0) : (pair[0] ?? this.drawOffset[0]);
          this.drawOffset[1] = get('y') !== undefined ? number('y', 0) : (pair[1] ?? this.drawOffset[1]);
        }
        return false;
      // Per-state gravity override; `value` replaces yaccel while it applies.
      case 'gravity': {
        const value = get('value');
        this.gravityOverride = value === undefined
          ? null
          : evalNumber(value, context, this.fighter.stats.yaccel) * this.unitScale;
        return false;
      }
      // `EnvironmentColor` tints the whole scene. Only the most recent colour
      // wins, which matches the single global MUGEN maintains.
      case 'envcolor':
        this.world.setEnvironmentColor(
          stringArg('color', '#ffffff'),
          number('under', 0) !== 0,
          number('time', 1),
        );
        return false;
      // `Zoom` scales the camera; store it so the renderer can honour it.
      case 'zoom': {
        const value = get('value');
        if (get('scale') !== undefined) this.world.setZoom(number('scale', 1), number('time', 1));
        else if (get('bound') !== undefined) this.world.setZoom(number('bound', 1), number('time', 1));
        else if (value !== undefined) this.world.setZoom(number('value', 1), number('time', 1));
        return false;
      }
      // `ForceFeedback` is a gamepad rumble; the web build has no rumble sink,
      // but it must not be treated as an unknown controller.
      case 'forcefeedback':
      case 'sndpan':
      case 'stopsnd':
      case 'gamemakeanim':
      case 'victoryquote':
      case 'appendtoclipboard':
      case 'clearclipboard':
      case 'displaytoclipboard':
      case 'removetext':
      case 'customboundset':
      case 'runstate':
      case 'attackdist':
      /* Point controllers. `absolute` (default 1) means "ignore defence"; a
         relative add is divided by final defence, matching Ikemen's
         guardPointsAdd/dizzyPointsAdd. Both clamp to [0, max]. */
      case 'guardpointsadd': {
        const add = number('value', 0);
        const scaled = number('absolute', 1) !== 0 ? add : add / Math.max(0.25, this.defenceMul);
        this.guardPoints = Math.max(0, Math.min(this.guardPointsMax, Math.round(this.guardPoints + scaled)));
        return false;
      }
      case 'guardpointsset':
        this.guardPoints = Math.max(0, Math.min(this.guardPointsMax, Math.round(number('value', 0))));
        return false;
      case 'dizzypointsadd': {
        const add = number('value', 0);
        const scaled = number('absolute', 1) !== 0 ? add : add / Math.max(0.25, this.defenceMul);
        this.dizzyPoints = Math.max(0, Math.min(this.dizzyPointsMax, Math.round(this.dizzyPoints + scaled)));
        return false;
      }
      case 'dizzypointsset':
        this.dizzyPoints = Math.max(0, Math.min(this.dizzyPointsMax, Math.round(number('value', 0))));
        return false;
      /* `DizzySet`/`GuardBreakSet` toggle the flags the scripts use to drive the
         Dizzy and Guard Break sequences. `ctrl` reads through them below. */
      case 'dizzyset':
        this.dizzy = number('value', 1) !== 0;
        if (this.dizzy) this.dizzyTime = 0;
        return false;
      case 'guardbreakset':
        this.guardBreak = number('value', 1) !== 0;
        return false;
      case 'guarddef':
        // Accepted so a character that uses them imports cleanly; each is a
        // no-op because the engine has no equivalent subsystem (guard points,
        // dizzy meter, clipboard, rumble) or it is purely cosmetic.
        return false;
      case 'poweradd':
        this.power = Math.max(0, Math.min(this.maxPower, this.power + number('value', 0)));
        return false;
      case 'powerset':
        this.power = Math.max(0, Math.min(this.maxPower, number('value', 0)));
        return false;
      case 'hitdef':
        this.activateHitDef(params, context);
        return false;
      case 'projectile':
        this.world.addProjectileFrom(this, params, context);
        return false;
      case 'helper':
        // A real helper: its own state machine, sharing our fighter definition.
        this.world.addHelperFrom(this, params, context);
        return false;
      case 'explod':
        this.world.addExplodFrom(this, params, context, false);
        return false;
      case 'modifyexplod':
        // Re-targets an existing explod; it must not spawn a new one.
        this.world.modifyExplodFrom(this, params, context);
        return false;
      case 'envshake':
        /* `ampl` (aliased `amplitude`) is the amplitude in pixels; `freq` is
           cycles per second and `phase` a 0-180 degree offset. Only `time` and
           `freq` used to be read, so every shake was the same size. */
        this.world.addShake(
          number('ampl', number('amplitude', 6)),
          number('time', 20),
          number('freq', 60),
          number('phase', 0),
        );
        return false;
      case 'fallenvshake':
        this.world.addShake(30, 40);
        return false;
      case 'playsnd':
        // PlaySnd plays a sample from the character's own (or system) sound
        // bank: `value = 0, 1`. Only fall back to a synthesized cue when the
        // bank has nothing at that slot, so imported fighters are not silent.
        this.playBankedSound(get('value', 'snd'));
        return false;
      case 'playse':
        this.world.queueSound('select');
        return false;
      case 'assertspecial':
        if (get('flag') === 'invisible' || get('flag2') === 'invisible') this.invisible = true;
        return false;
      /**
       * MUGEN writes the target of a Var/FVar controller as `v = 5`,
       * `var(5)` or `fv = 2` - characters use all three. Reading only `v`
       * silently sent every write to index 0, which broke the combo-condition
       * flag (`var(1)`) that Kung Fu Man's entire special-move block gates on.
       */
      case 'varset': {
        const target = varControllerTarget(params, MUGEN_VAR_PARENTS);
        this.vars[target.index] = target.value === undefined ? 0 : evalNumber(target.value, context, 0);
        return false;
      }
      case 'varadd': {
        const target = varControllerTarget(params, MUGEN_VAR_PARENTS);
        const amount = target.value === undefined ? 0 : evalNumber(target.value, context, 0);
        this.vars[target.index] = (this.vars[target.index] ?? 0) + amount;
        return false;
      }
      case 'sysvarset':
      case 'sysvaradd':
      case 'sysfvarset':
      case 'sysfvaradd': {
        const float = type.startsWith('sysfvar');
        const bank = float ? this.sysfvars : this.sysvars;
        const target = varControllerTarget(params, float ? MUGEN_SYSFVAR_PARENTS : MUGEN_SYSVAR_PARENTS);
        const value = target.value === undefined ? 0 : evalNumber(target.value, context, 0);
        bank[target.index] = type.endsWith('add') ? (bank[target.index] ?? 0) + value : value;
        return false;
      }
      /* Parent/root variable mirrors. A helper writes to its parent with
         ParentVarSet; without a helper subsystem the owning fighter is the
         target, which keeps the aliasing semantics (a character expects its
         ParentVarSet to be visible to the parent, not to itself). */
      case 'parentvarset':
      case 'rootvarset': {
        const parent = this.stateOwner ?? this.world.opponentOf(this);
        const target = varControllerTarget(params, MUGEN_VAR_PARENTS);
        const value = target.value === undefined ? 0 : evalNumber(target.value, context, 0);
        if (parent && parent !== this) parent.vars[target.index] = value;
        return false;
      }
      case 'parentvaradd':
      case 'rootvaradd': {
        const parent = this.stateOwner ?? this.world.opponentOf(this);
        const target = varControllerTarget(params, MUGEN_VAR_PARENTS);
        const amount = target.value === undefined ? 0 : evalNumber(target.value, context, 0);
        if (parent && parent !== this) parent.vars[target.index] = (parent.vars[target.index] ?? 0) + amount;
        return false;
      }
      case 'varrangeset': {
        // `var(1) = 1000, 0` sets the variable to a random value in the range.
        const target = varControllerTarget(params, MUGEN_VAR_PARENTS);
        const range = splitMugenList(target.value ?? '').map((v) => evalNumber(v, context, 0));
        const min = Math.min(...range);
        const max = Math.max(...range);
        this.vars[target.index] = range.length >= 2 ? min + Math.floor(Math.random() * (max - min + 1)) : 0;
        return false;
      }
      case 'varrandom': {
        const target = varControllerTarget(params, MUGEN_VAR_PARENTS);
        const range = splitMugenList(target.value ?? '').map((v) => evalNumber(v, context, 0));
        const min = range.length >= 2 ? Math.min(...range) : 0;
        const max = range.length >= 2 ? Math.max(...range) : 1000;
        this.vars[target.index] = min + Math.floor(Math.random() * (max - min + 1));
        return false;
      }
      case 'fvarset': {
        const target = varControllerTarget(params, MUGEN_FVAR_PARENTS);
        this.fvars[target.index] = target.value === undefined ? 0 : evalNumber(target.value, context, 0);
        return false;
      }
      case 'fvaradd': {
        const target = varControllerTarget(params, MUGEN_FVAR_PARENTS);
        const amount = target.value === undefined ? 0 : evalNumber(target.value, context, 0);
        this.fvars[target.index] = (this.fvars[target.index] ?? 0) + amount;
        return false;
      }
      case 'varrandomx':
      case 'fvarrangeadd': {
        return false;
      }
      case 'superpause':
      case 'pause': {
        // Global hitstop for a super or a scripted pause. The engine applies
        // it to both fighters, which is what makes a super feel like one.
        const time = Math.max(0, number('time', 0));
        if (time > 0) {
          this.world.queuePause(
            time,
            type === 'superpause' ? Math.max(4, time * 0.5) : time,
            type === 'superpause',
          );
        }
        return false;
      }
      case 'selfstate':
        // A SelfState is how KFM's thrown state releases its victim, so the
        // binding goes with it.
        this.releaseBorrowedState();
        this.setState(Math.round(evalNumber(get('value', 'stateno') ?? '0', context, 0)), true, true);
        return false;
      case 'hitoverride':
        this.hitOverrides.push({
          attr: (get('attr') ?? '').toUpperCase(),
          stateNo: Math.round(evalNumber(get('stateno', 'value') ?? '0', context, 0)),
          time: Math.max(1, Math.round(number('time', 1))),
        });
        return false;
      case 'reversaldef': {
        const attr = (get('reversal.attr') ?? get('attr') ?? 'S, NA').toUpperCase();
        this.reversal = {
          stateNo: Math.round(evalNumber(get('p1stateno') ?? '0', context, 0)),
          attr,
          active: true,
        };
        return false;
      }
      /* `TargetDrop` releases every grabbed target (a throw ending early).
         It used to share this case with TargetBind/TargetState, which meant a
         character's `TargetBind` - the controller that places the victim along
         the throw's arc - silently *dropped* them instead. KFM's throw binds the
         victim thirteen times across its animation, so the victim was released
         on the first one and the whole carry-and-throw never played. */
      case 'targetdrop': {
        for (const target of this.targetsHit) {
          if (target === this) continue;
          if (target.stateOwner === this) {
            target.lastHitVars.isbound = 0;
            target.setState(5050);
            target.vx = number('x', 0) * this.unitScale * -this.facing;
            target.vy = number('y', -4) * this.unitScale;
            target.y = Math.min(target.y, -0.01);
          }
        }
        this.targetsHit = [];
        return false;
      }
      // Position (TargetBind) / redirect (TargetState) a grabbed target. These
      // never release the binding; only a TargetDrop or the target's own
      // `SelfState` does that.
      case 'targetbind':
      case 'targetstate': {
        const target = this.hitTargetsSeen().pop() ?? this.targetsHit[this.targetsHit.length - 1];
        if (target && target !== this) this.applyTargetController(type, target, get, number, context);
        return false;
      }
      // Helpers are not modelled, so binding to a root is a no-op: a character
      // that sets it must not be treated as using an unknown controller.
      case 'bindtoroot':
      case 'bindtoplayer':
        return false;
      case 'targetlifeadd':
      case 'targetveladd':
      case 'targetvelset':
      case 'targetfacing':
      case 'targetpoweradd': {
        const target = this.hitTargetsSeen().pop();
        if (target) this.applyTargetController(type, target, get, number, context);
        return false;
      }
      case 'width': {
        const widths = numbers('value', []);
        if (widths[0] !== undefined) this.width.front = widths[0] * this.unitScale;
        if (widths[1] !== undefined) this.width.back = widths[1] * this.unitScale;
        return false;
      }
      case 'hitshakestop':
        this.hitstop = 0;
        return false;
      case 'afterimgetime':
      case 'afterimagetime':
        this.afterImageTime = Math.max(0, number('time', 0));
        return false;
      case 'afterimage': {
        this.afterImageFrames = [];
        this.afterImageGap = 0;
        /* Two spellings of the frame spacing are in circulation: `timegap` and
           `framegap`. The reference corpus uses both (137 and 120 references),
           and reading only one silently gave every trail the wrong spacing. */
        const gap = number('timegap', number('framegap', 1));
        /* `palcolor = 1` means "colour the trail solid instead of using the
           sprite's own colours"; `palinvertall` flips it. Both are optional and
           both default off, which is the neutral transform. */
        const effect = newPaletteEffect();
        effect.add = numbers('paladd', [0, 0, 0]) as [number, number, number];
        effect.mul = numbers('palmul', [256, 256, 256]) as [number, number, number];
        effect.add2 = numbers('palbright', [0, 0, 0]) as [number, number, number];
        effect.mul2 = numbers('palcontrast', [256, 256, 256]) as [number, number, number];
        const palPost = numbers('palpostbright', [0, 0, 0]);
        effect.sinadd = [
          (effect.sinadd[0] ?? 0) + (palPost[0] ?? 0),
          (effect.sinadd[1] ?? 0) + (palPost[1] ?? 0),
          (effect.sinadd[2] ?? 0) + (palPost[2] ?? 0),
        ];
        // Keep the transform only when it actually changes something, so the
        // common untinted trail skips the LUT path entirely.
        const neutral = effect.add.every((v) => v === 0)
          && effect.mul.every((v) => v === 256)
          && effect.add2.every((v) => v === 0)
          && effect.mul2.every((v) => v === 256)
          && effect.sinadd.every((v) => v === 0);
        this.afterImage = {
          time: Math.max(0, number('time', 0)),
          timegap: Math.max(1, Math.round(gap)),
          length: Math.max(1, number('length', 8)),
          blend: (get('trans') ?? 'add').toLowerCase().startsWith('add') ? 'add' : 'normal',
          palette: neutral ? null : effect,
        };
        return false;
      }
      case 'notbyused':
        return false;
      case 'angleset':
      case 'angledraw':
      case 'angleadd':
      case 'anglemul':
      case 'palfx':
      case 'trans':
      case 'afterimage':
      case 'width':
      case 'playerpush':
      case 'screenbound':
      case 'nothitby':
      case 'hitby':
      case 'superpause':
      case 'pause':
      case 'bindtotarget':
      case 'bindtoparent': {
        /* `time` defaults to 1 tick in MUGEN, and -1 means "until unbound".
           `pos = x, y` freezes an offset; omitting it keeps the helper's
           current relative position. */
        const anchor = type === 'bindtoparent'
          ? this.parent
          : (this.targetsHit[this.targetsHit.length - 1] ?? this.parent);
        if (!anchor) return false;
        const posList = splitMugenList(get('pos') ?? '');
        const offsetX = posList.length > 0
          ? evalNumber(posList[0]!, context, 0) * this.unitScale
          : this.x - anchor.x;
        const offsetY = posList.length > 1
          ? evalNumber(posList[1]!, context, 0) * this.unitScale
          : this.y - anchor.y;
        const rawTime = Math.round(evalNumber(get('time') ?? '1', context, 1));
        this.bind = {
          anchor,
          offsetX: offsetX * (this.facing === anchor.facing ? 1 : 1),
          offsetY,
          time: rawTime === 0 ? -1 : rawTime,
        };
        this.vx = 0;
        this.vy = 0;
        return false;
      }
      case 'targetstate':
      case 'targetlifeadd':
      case 'targetveladd':
      case 'targetvelset':
      case 'movehitreset':
        if (type === 'movehitreset') this.moveHit = false;
        return false;
      // `DestroySelf` ends a helper (and can hand its position/state to the
      // parent first). A real fighter ignores it, as MUGEN does.
      case 'destroyself': {
        if (!this.parent) return false;
        this.dead = true;
        if (truthy(evalNumber(get('recovertime') ?? '0', context, 0))) this.parent.helperRecover = this.stateNo;
        return false;
      }
      default:
        return false;
    }
  }

  /* ---------------------------- hit overrides ---------------------------- */

  /**
   * MUGEN `attr` matching: `SCA, AA` means "any of S/C/A for state type, and
   * AA for the attack class". Commas separate type from class; `-N` style
   * negation is not used by the sample characters, but a `!` prefix is.
   */
  static attrMatches(attr: string, filter: string): boolean {
    const split = (value: string): { states: string; classes: string } => {
      const parts = value.split(',').map((part) => part.trim().toUpperCase());
      return { states: parts[0] ?? '', classes: parts[1] ?? '' };
    };
    const hit = split(attr);
    const want = split(filter);
    const groupMatches = (haystack: string, needle: string): boolean => {
      if (!needle) return true;
      for (const token of needle.split(/\s+/)) {
        if (!token) continue;
        if (token.startsWith('!')) {
          if (haystack.includes(token.slice(1))) return false;
        } else if (haystack.includes(token)) {
          return true;
        }
      }
      return needle.split(/\s+/).some((token) => token.startsWith('!'));
    };
    return groupMatches(hit.states, want.states) && groupMatches(hit.classes, want.classes);
  }

  /** Consume a matching HitOverride, returning the state it sends us to. */
  takeHitOverrideFor(attr: string): number | null {
    if (this.hitOverrides.length === 0) return null;
    for (let i = this.hitOverrides.length - 1; i >= 0; i--) {
      const override = this.hitOverrides[i];
      if (override.time <= 0) continue;
      if (!FighterRuntime.attrMatches(attr, override.attr)) continue;
      return override.stateNo;
    }
    return null;
  }

  /**
   * `ReversalDef` turns an incoming attack into a counter hit: the attacker is
   * put into the reversal's state instead of us taking damage. This is how
   * Kung Fu Man's "Kung Fu Blow" works.
   */
  checkReversal(attacker: FighterRuntime): boolean {
    if (!this.reversal || !this.reversal.active) return false;
    if (this.stateNo >= 5000) return false;
    const stateNo = this.reversal.stateNo;
    this.reversal = null;
    attacker.interruptWith(stateNo, this);
    this.hitOverrides = this.hitOverrides.filter((override) => override.time > 0);
    this.world.addSpark(this.x + this.facing * 26, this.y - 66, 'special', '#c9a2ff');
    attacker.hitDef = null;
    return true;
  }

  /** End the current move and jump to `stateNo`, used by reversals/throws. */
  interruptWith(stateNo: number, by?: FighterRuntime): void {
    this.vx = 0;
    this.vy = 0;
    this.hitDef = null;
    this.setState(stateNo);
    if (by) {
      this.facing = by.facing;
      this.lastHitBy = by;
    }
  }

  /* ------------------------------- sounds ------------------------------- */

  /**
   * Look a (group,index) pair up in the fighter's sound bank and play it.
   * Returns false when the bank has no such sample, so callers can substitute
   * an engine cue. `volume` is MUGEN's 0..100 scale (100 = unity gain).
   */
  playBankedSound(value: string | undefined, volume = 100): boolean {
    const ref = parseSoundRef(value);
    if (!ref) return false;
    const sample = this.fighter.sounds?.[`${ref.group},${ref.index}`];
    if (!sample) return false;
    this.world.queueSample(sample.src, volume);
    return true;
  }

  private activateHitDef(params: Map<string, string>, context: TriggerContext): void {
    this.hitDef = resolveHitDef(params, this.fighter, context, this.unitScale);
    if (this.hitDefHits.size > 0 && this.stateTime - this.lastHitDefTime > 1) {
      this.hitDefHits.clear();
    }
    this.lastHitDefTime = this.stateTime;
    this.hitCount = 0;
    this.moveHit = false;
    this.moveContact = false;
    this.moveGuarded = false;
  }

  /* ------------------------------- ticking ------------------------------ */

  /**
   * Advance the colour transforms one frame. This runs even during hitstop,
   * because a super's flash is authored to keep pulsing while the screen is
   * frozen - holding it would make the effect last far longer than intended.
   */
  private tickPalette(): void {
    if (this.palFx && this.palFx.time > 0) this.palFx.time--;
    if (this.globalPalFx && this.globalPalFx.effect.time > 0) this.globalPalFx.effect.time--;
  }

  /**
   * Advance the dizzy/guard point pools one frame: cooldown countdown, then a
   * slow refill once it has expired. Values mirror Ikemen's own script defaults
   * (dizzy +3, guard +2 per tick) so a bar takes a comparable time to refill.
   */
  private tickPoints(): void {
    if (this.dizzyPointsTimer > 0) this.dizzyPointsTimer--;
    else if (!this.dizzy && this.dizzyPoints < this.dizzyPointsMax) {
      this.dizzyPoints = Math.min(this.dizzyPointsMax, this.dizzyPoints + 3);
    }
    if (this.guardPointsTimer > 0) this.guardPointsTimer--;
    else if (!this.guardBreak && this.guardPoints < this.guardPointsMax) {
      this.guardPoints = Math.min(this.guardPointsMax, this.guardPoints + 2);
    }
    if (this.dizzy) this.dizzyTime++;
  }

  tick(input: InputSnapshot): void {
    this.tickPalette();
    this.tickPoints();
    // `pressed` already holds only the buttons that went down this frame, so
    // holding a button does not count as a mash.
    if (this.dizzy && input.pressed.size > 0) this.dizzyMash += input.pressed.size;
    if (this.hitstop > 0) {
      this.hitstop--;
      this.prevDirUp = input.dir.includes('U');
      return;
    }
    this.input = input;
    this.matcher.push(input);
    // Tick down the transient combat windows. `SuperPause`/`Pause` are handled
    // through hitstop, so a paused fighter does not burn these timers.
    for (const override of this.hitOverrides) override.time--;
    this.hitOverrides = this.hitOverrides.filter((override) => override.time > 0);
    if (this.afterImageTime > 0) {
      this.afterImageTime--;
      // Record a trail frame every `timegap` ticks while the effect runs, and
      // keep only the most recent `length` of them.
      const effect = this.afterImage;
      if (effect) {
        if (this.afterImageGap <= 0) {
          const frame = this.currentFrame();
          this.afterImageFrames.push({
            animNo: Number(this.stateAnimNo),
            frameIndex: this.frameIndex,
            x: this.x,
            y: this.y,
            facing: this.facing,
            scaleX: frame?.scaleX ?? 1,
            scaleY: frame?.scaleY ?? 1,
            flipH: frame?.flipH ?? false,
            flipV: frame?.flipV ?? false,
          });
          while (this.afterImageFrames.length > effect.length) this.afterImageFrames.shift();
          this.afterImageGap = Math.max(1, effect.timegap);
        }
        this.afterImageGap--;
      }
      if (this.afterImageTime === 0) {
        this.afterImage = null;
        this.afterImageFrames = [];
      }
    }
    if (this.stateNo === -1) {
      // common accidental state; recover rather than freezing forever
      this.setState(0);
    }
    this.stateTime++;
    this.updateAnimation();
    const context = this.createTriggerContext();

    const serialBefore = this.stateSerial;
    this.runControllers(this.resolveState(-1), context);
    if (this.stateSerial === serialBefore) {
      if (this.stateOwner && this.stateOwner !== this) {
        // Thrown states belong to the attacker: its controllers drive the pose,
        // the damage and the release (`gethitvar(isbound)` / SelfState).
        this.runControllers(this.stateOwner.resolveState(this.stateNo), context, this.stateOwner);
      } else {
        this.runControllers(this.currentState, context);
      }
    }

    if (this.hitstop > 0) {
      this.prevDirUp = input.dir.includes('U');
      return;
    }

    this.handleEngineMovement(input);

    if (this.hitstop > 0) {
      this.prevDirUp = input.dir.includes('U');
      return;
    }

    this.applyPhysics();
    this.handleAutomaticTransitions();
    this.handlePointStates();
    this.faceOpponent();

    if (this.comboTimer > 0) {
      this.comboTimer--;
      if (this.comboTimer === 0) this.comboReceived = 0;
    }
    if (this.invisible) this.invisible = false;
    this.prevDirUp = input.dir.includes('U');
  }

  private handleEngineMovement(input: InputSnapshot): void {
    // Run states are engine driven: MUGEN characters only provide the art
    // (animation 100/105) because the states live in data/common1.cns.
    if (this.stateNo === 100 || this.stateNo === 105) {
      this.handleRunMovement(input);
      return;
    }
    if (!this.ctrl || this.movetype !== 'I' || this.statetype === 'A' || !this.grounded) return;
    /* States 11 (crouch) and 12 (crouch to stand) are part of common1.cns and a
       character can hand itself over to them: KFM's crouching punch ends with
       `ChangeState -> 11`, which used to be a dead end because only 0/10/20/21
       were drivable. The fighter then sat in the crouch forever, whatever the
       player did with the stick. Both are "holding a stance" states, so they
       get the same down/forward/back handling, and releasing down walks 11 back
       out through 12 to standing. */
    if (!STANDING_STATES.has(this.stateNo)) return;

    /* Guarding is a state, not a flag. MUGEN's system logic enters the guard
       start (120) when the player holds back with an attack coming in
       (`command = "holdback" && inguarddist`), and 120 picks the stance. The
       engine only used to treat blocking as a property of the hit, so the whole
       guard chain in common1.cns - the stance, the stance switch, the guard-hit
       shake - was dead code and a guarding character kept his walk animation. */
    if (this.input.dir.includes('B') && this.opponentIsAttacking()) {
      this.setState(120, true);
      this.vx = 0;
      return;
    }

    const down = input.dir.includes('D');
    const forward = input.dir.includes('F');
    const back = input.dir.includes('B');
    const up = input.dir.includes('U');

    if (up && !this.prevDirUp) {
      let vx = 0;
      if (forward) vx = this.fighter.stats.jumpFwd * this.facing;
      else if (back) vx = -this.fighter.stats.jumpBack * this.facing;
      this.vx = vx;
      this.vy = -this.fighter.stats.jumpNeutral;
      this.y = -0.01;
      // keepVelocity: entering the state must not discard the launch impulse.
      this.setState(40, true, true);
      return;
    }

    /* Crouching is a three-state cycle in common1.cns: 10 is the way down, 11
       is the held crouch and 12 the way back up. Playing them through instead of
       jumping straight to 10 means a crouch is actually animated, and a fighter
       who arrives in 11 (crouch punch, command normals) can leave it again. */
    if (down) {
      /* 10 is the way down and 11 is the held crouch. A character can give
         itself a one-frame crouch animation (KFM's is a single frame), so 10
         only hands over once it has actually played: changing it immediately
         would restart the animation on every tick. */
      if (this.stateNo === 10) {
        if (this.animEnded) this.setState(11, true);
      } else if (this.stateNo !== 11) {
        this.setState(10, true);
      }
      this.vx = 0;
      return;
    }

    if (this.stateNo === 10 || this.stateNo === 11) {
      /* Releasing down stands the fighter back up: from the held crouch that is
         state 12, and from the way down it is simply the state it came from. */
      this.setState(this.stateNo === 11 ? 12 : 0, true);
      this.vx = 0;
      return;
    }

    /* State 12 plays the rise, then drops back into the neutral handling so the
       player can already walk, jump or block out of it exactly as MUGEN does. */
    if (this.stateNo === 12) {
      if (this.animEnded) this.setState(0, true);
      this.vx = 0;
      return;
    }

    if (forward && !back) {
      if (this.stateNo !== 20) this.setState(20, true);
      this.vx = this.fighter.stats.walkFwd * this.facing;
    } else if (back && !forward) {
      if (this.stateNo !== 21) this.setState(21, true);
      this.vx = -this.fighter.stats.walkBack * this.facing;
    } else {
      if (this.stateNo === 20 || this.stateNo === 21) this.setState(0, true);
      if (this.stateNo === 0) this.vx = 0;
    }
  }

  /**
   * Run forward (100) / run back (105). Both states are non-cancellable while
   * the fighter is rooted, so a tap or a jump leaves them the same way MUGEN's
   * common states do.
   */
  private handleRunMovement(input: InputSnapshot): void {
    // Run states are entered with `ctrl = 0` by design; the state itself owns
    // the hold-forward logic, so requiring ctrl here would freeze the fighter
    // in the run animation forever.
    if (this.movetype !== 'I' || !this.grounded) return;
    const forward = input.dir.includes('F');
    const back = input.dir.includes('B');
    const up = input.dir.includes('U');
    if (up) {
      this.vx = this.fighter.stats.jumpFwd * this.facing;
      this.vy = -this.fighter.stats.jumpNeutral;
      this.y = -0.01;
      this.setState(40, true, true);
      return;
    }
    if (this.stateNo === 100) {
      // Forward run: hold forward to keep running, tap back or neutral to stop.
      if (forward) {
        this.vx = this.fighter.stats.runFwd * this.facing;
        return;
      }
      this.setState(0, true);
      this.vx = 0;
      return;
    }
    // Backward run: a short hop that ends when the grounded animation finishes.
    if (this.animEnded || this.stateTime > 20) {
      this.setState(0, true);
      this.vx = 0;
      return;
    }
    this.vx = -this.fighter.stats.walkBack * this.facing * 1.6;
    void back;
  }

  private applyPhysics(): void {
    if (this.stateNo >= 5100 && this.stateNo < 5120) {
      this.vx = 0;
      this.vy = 0;
      this.y = 0;
      return;
    }
    const airborne = this.y < 0 || this.vy < 0 || this.statetype === 'A' || this.physics === 'A';
    // MUGEN applies gravity whenever the fighter's physics is airborne, which
    // includes the single frame on which a jump starts (y is still 0 and vy is
    // already negative). Requiring `airborne` here would add a frame of
    // gravity-free hang and made jumps land oddly.
    if ((airborne || this.physics === 'A') && this.physics !== 'N') {
      this.vy += this.gravityOverride ?? this.fighter.stats.yaccel;
    }
    if (this.grounded && this.physics === 'S' && this.movetype === 'H') {
      this.vx *= this.fighter.stats.standFriction;
      if (Math.abs(this.vx) < 0.05) this.vx = 0;
    }
    this.x += this.vx;
    this.y += this.vy;

    const left = this.world.stage.leftBound;
    const right = this.world.stage.rightBound;
    if (this.x < left) {
      this.x = left;
      this.vx = Math.max(0, this.vx);
    } else if (this.x > right) {
      this.x = right;
      this.vx = Math.min(0, this.vx);
    }

    if (this.y >= 0) {
      const wasAir = this.statetype === 'A' || this.vy < 0;
      this.y = 0;
      if (this.vy > 0) this.vy = 0;
      if (wasAir || this.falling) this.onLand();
    }
  }

  private onLand(): void {
    if (this.falling || this.stateNo === 5010 || this.stateNo === 5020) {
      if (this.stateNo === 5010 || this.stateNo === 5020 || this.falling) {
        if (this.hitStun > 0) {
          this.falling = false;
          this.setState(5100);
          this.downTimer = this.fighter.stats.lieDownTime;
          this.vx = 0;
          this.vy = 0;
          this.world.addSpark(this.x, this.y - 4, 'dust', '#d8c9a8');
          this.world.queueSound('hit');
          return;
        }
        this.setState(0);
        this.falling = false;
        return;
      }
    }
    // Jumping states only land once they are back on the floor; physics already
    // guarantees this branch is reached when y >= 0. 50 is the airborne state
    // and 52 is common1.cns' landing, which plays animation 47 and then hands
    // control back (see `handleAutomaticTransitions`).
    if (this.automoveState || this.stateNo === 40 || this.stateNo === 50 || this.stateNo === 51) {
      this.setState(52, true);
      return;
    }
    if (this.stateNo === 5000 || this.stateNo === 5001) {
      this.hitStun = Math.max(this.hitStun, 8);
      return;
    }
    /* A character whose state keeps it on the floor - a throw victim held at
       y = 0 by TargetBind, a custom grounded move with physics N - must not be
       bounced back to neutral just for not being airborne. This used to run
       `if (statetype === 'A') setState(0)` on every grounded state that was not
       0/20/21, so a thrown victim reached state 820 and was thrown out of it on
       the first frame, before the attacker's bind arc could play. Only the
       engine's own jump states need the landing transition, and they are
       handled just above. */
    if (this.statetype === 'A' && this.physics !== 'N' && !this.stateOwner) this.setState(0);
  }

  /**
   * Dizzy and Guard Break.
   *
   * Both meters drain while the character is being hit or is blocking, then
   * refill after 60 quiet ticks. Reaching zero starts the corresponding state:
   *
   *  - Guard Break (guard points 0 while in a guard-hit state): 5400 -> 5401,
   *    60 ticks total, then back to neutral. The character cannot act.
   *  - Dizzy (dizzy points 0 while in a hit state): 5300 for a minimum of 60
   *    ticks, then 5301 and back to neutral. Mashing recovers 3 ticks faster
   *    per input, which is what the Ikemen script does.
   *
   * Both sequences reset their meter on the way out so the same character is not
   * re-stunned on the next frame, which is how a 1-damage jab would otherwise
   * lock a match forever.
   */
  private handlePointStates(): void {
    if (this.stateOwner && this.stateOwner !== this) return;

    /* Guard Break. The meter only feeds this while the character is actually
       blocking a hit, so a character that never guards is never broken. */
    if (!this.guardBreak && this.guardPoints <= 0) {
      // Guard hit / guard shake states are where a block actually lands, and
      // the character is still in the guard animation there. 130 is included for
      // the first frame of a block, before applyHit moves to the shake state.
      const guarding = this.stateNo === 120 || this.stateNo === 130 || this.stateNo === 131 ||
        this.stateNo === 140 || (this.stateNo >= 150 && this.stateNo <= 155);
      if (guarding) {
        this.guardBreak = true;
        this.setState(5400, true, true);
        this.ctrl = false;
        return;
      }
      // Not guarding, so nothing happens yet: the meter simply stays empty until
      // the character blocks again. It is not nudged up, because a script is
      // allowed to hold it at zero (GuardPointsSet 0).
    }
    if (this.guardBreak) {
      /* The flag can be set by the controller (GuardBreakSet) as well as by the
         meter, so the sequence is entered lazily: a broken character that is not
         already in 5400/5401 gets moved there. Without this, a script-driven
         GuardBreakSet was cleared again on the same frame it was set. */
      if (this.stateNo !== 5400 && this.stateNo !== 5401) {
        if (this.stateNo < 5000) {
          this.setState(5400, true, true);
          this.ctrl = false;
          return;
        }
        // Stuck in a get-hit state: the sequence takes over once it ends.
        return;
      }
      if (this.stateNo === 5400 && this.stateTime >= 20) {
        this.setState(5401, true, true);
        return;
      }
      if (this.stateNo === 5401 && this.stateTime >= 40) {
        this.guardBreak = false;
        this.guardPoints = this.guardPointsMax;
        this.guardPointsTimer = 0;
        this.setState(0, true, true);
        return;
      }
      return;
    }

    /* Dizzy. Points only drain from hits, so zero means the character should be
       stumbling. Held until it has been dizzy for at least 60 ticks. */
    if (!this.dizzy && this.dizzyPoints <= 0) {
      const inHitState = this.stateNo >= 5000 && this.stateNo < 5100;
      const recovering = this.stateNo === 5120 || this.stateNo === 5110;
      if (inHitState || recovering) {
        this.dizzy = true;
        this.dizzyTime = 0;
        this.dizzyMash = 0;
        this.setState(5300, true, true);
        this.ctrl = false;
        this.vx = 0;
        this.vy = 0;
        return;
      }
    }
    if (this.dizzy) {
      if (this.stateNo !== 5300 && this.stateNo !== 5301) {
        // A `DizzySet` controller can set the flag directly; enter the sequence
        // rather than clearing it out from under the script.
        if (this.stateNo < 5000 && this.stateTime >= 1) {
          this.dizzyTime = 0;
          this.dizzyMash = 0;
          this.setState(5300, true, true);
          this.ctrl = false;
          return;
        }
        return;
      }
      if (this.stateNo === 5300) {
        // Mashing buttons shortens the stun, as it does in MUGEN.
        if (this.dizzyTime >= Math.max(30, 60 - this.dizzyMash * 3)) {
          this.setState(5301, true, true);
        }
        return;
      }
      if (this.stateNo === 5301 && this.stateTime >= 12) {
        this.dizzy = false;
        this.dizzyPoints = this.dizzyPointsMax;
        this.dizzyPointsTimer = 0;
        this.setState(0, true, true);
      }
    }
  }

  private handleAutomaticTransitions(): void {
    /* A dead fighter does not stand there. common1.cns puts `if !alive {
       changeState 5050 }` in every locomotion state; doing it in one place
       covers all of them, including states a character supplies itself. */
    if (
      this.life <= 0 &&
      this.movetype !== 'H' &&
      this.stateNo < 5000 &&
      !(this.stateNo >= 5100 && this.stateNo <= 5150)
    ) {
      this.setState(5040, true);
      return;
    }
    // A thrown victim is running the attacker's state table, so the engine must
    // not apply its own get-hit / get-up timeline on top of it. The borrow ends
    // when the attacker's controllers call SelfState, which clears `stateOwner`.
    if (this.stateOwner && this.stateOwner !== this) return;
    // A state the character never defined (usually a common1.cns state we do
    // not ship) must not trap the fighter forever. Engine-owned states are
    // exempt, so authored 100/105 runs still behave normally.
    if (
      this.stateNo > 0 &&
      this.stateNo < 5000 &&
      this.movetype !== 'A' &&
      !this.stateOwner &&
      !this.stateAuthored(this.stateNo) &&
      this.stateTime > 4
    ) {
      this.setState(0);
      return;
    }
    if (this.automoveState) {
      // Jump start holds for a few frames before the airborne state. MUGEN
      // characters often give it a single short animation, so the state time
      // (not the animation) decides when the fighter becomes airborne -
      // otherwise the jump was cancelled in the very frame it began.
      if (this.stateNo === 40 && this.stateTime >= 4) {
        // common1.cns: the jump start hands off to 50 once its animation ends.
        this.setState(50, true, true);
      } else if (this.stateNo === 40) {
        // Still rising: stay in the jump start and keep the launch velocity.
        this.y = Math.min(this.y, -0.01);
      } else if (this.stateNo === 50 && this.grounded) {
        this.setState(52, true);
      } else if (this.stateNo === 52 && (this.animEnded || this.stateTime >= 12)) {
        // The landing restores control on its own and then returns to neutral.
        this.setState(0, true);
      }
    }
    this.advanceGetHit();
    this.advanceGuard();
    if (this.stateNo === 5100) {
      this.downTimer--;
      if (this.downTimer <= 0) {
        this.setState(this.life <= 0 ? 5150 : 5120);
      }
    }
    if (this.stateNo === 5120 && (this.animEnded || this.stateTime >= 40)) {
      /* A defeated fighter does not stand back up. common1.cns 5110 hands a
         dead character to 5150 ("lying defeated") and 5150 has no exit, so
         checking `alive` here is what stops a KO'd fighter cycling
         5040 -> 5120 -> 0 -> 5040 forever. */
      this.setState(this.life <= 0 ? 5150 : 0);
    }
  }

  /**
   * Walk common1.cns' guard chain.
   *
   *   120 guard start -> 130 / 131 / 132 (stand / crouch / air guard)
   *   130 <-> 131           the stance follows the down direction
   *   140 guard end         control already restored; returns to neutral
   *   150 / 152 / 154       guard-hit shake, held for the hit-stun frames
   *   151 / 153 / 155       knocked back, then back into the guard stance
   *
   * The chain matters to a character, not just to the engine: a HitDef or a
   * `Command` override commonly tests `StateNo = 150`, and a script that pushes
   * the fighter into 130 expects a stand guard rather than the old "low guard".
   */
  private advanceGuard(): void {
    if (!GUARD_STATES.has(this.stateNo)) return;

    /* Guard start: pick the stance from the state type the way
       `changeState{value: 130 + (stateType = C) + (stateType = A) * 2}` does,
       then walk straight into it. */
    if (this.stateNo === 120) {
      this.setState(this.statetype === 'C' ? 131 : this.statetype === 'A' ? 132 : 130, true);
      return;
    }

    /* Guard end restores control itself, so it only needs to time out. */
    if (this.stateNo === 140) {
      this.setState(0, true);
      return;
    }

    /* Holding a stance: the down direction switches between stand and crouch,
       and letting go of back drops the guard. */
    if (this.stateNo === 130 || this.stateNo === 131) {
      const down = this.input.dir.includes('D');
      const back = this.input.dir.includes('B');
      if (!back) {
        this.setState(140, true);
        return;
      }
      if (down && this.stateNo === 130) {
        this.setState(131, true);
        return;
      }
      if (!down && this.stateNo === 131) {
        this.setState(130, true);
        return;
      }
      return;
    }

    /* Guard hit: shake for the hit stun, then the knock-back state. The
       knock-back state itself returns to the guard stance once it expires. */
    if (this.stateNo === 150 || this.stateNo === 152 || this.stateNo === 154) {
      this.vx = 0;
      this.vy = 0;
      this.hitStun--;
      if (this.hitStun <= 0) {
        this.setState(this.stateNo + 1, true);
      }
      return;
    }
    if (this.stateNo === 151 || this.stateNo === 153 || this.stateNo === 155) {
      if (this.hitStun > 0) this.hitStun--;
      if (this.hitStun <= 0) {
        // `IkSys_GuardKnockedBack(130)` / `(131)`: back into the stance, and the
        // stance itself decides when to drop the guard.
        this.setState(this.stateNo === 153 ? 131 : 130, true);
      }
    }
  }

  /**
   * Walk the get-hit states the way `data/common1.cns` does.
   *
   *  5000 / 5010 / 5020  hit shake. Frozen; when `hitShakeOver`:
   *                        launched  -> 5030
   *                        grounded  -> 5001 (stand) / 5011 (crouch)
   *  5001 / 5011         knocked back on the ground, then stand (5010 down)
   *  5030                air get-hit, knocked away; `hitOver` or crossing the
   *                        ground level -> 5040 (down on ground)
   *  5040                downed. Gets up when the hit time expires.
   *
   * A character that ships its own definitions for these states keeps them: the
   * importer only substitutes states the character left to common1.cns, and the
   * runtime honours the same rule here.
   */
  private advanceGetHit(): void {
    if (this.stateNo < 5000 || this.stateNo >= 5100) return;

    // The air get-hit chain is driven by velocity, which only changes while the
    // victim is actually moving, so it can run below.
    const launched = this.falling || this.statetype === 'A';

    // A common1.cns get-hit state the character authored itself (KFM defines
    // none of these) runs its own controllers; the engine only supplies the
    // default timeline for the states it generated.
    const generated = !this.stateFromCharacter(this.stateNo);

    if (this.stateNo === 5000 || this.stateNo === 5010 || this.stateNo === 5020) {
      // Shaking: the victim is held still until its pause expires.
      if (this.hitShakeTime > 0) {
        this.hitShakeTime--;
        return;
      }
      if (launched || this.pendingHitVelocity?.y) {
        // Apply the launch before switching states: the state's own entry logic
        // zeroes velocity for the hit states, so doing it afterwards discarded
        // the whole attack (the victim then shook in place for 14 frames and
        // stood there with zero knockback).
        const launch = this.pendingHitVelocity;
        this.setState(5030);
        this.statetype = 'A';
        this.physics = 'N';
        if (launch) {
          this.vx = launch.x;
          this.vy = launch.y;
        }
        this.pendingHitVelocity = null;
        this.y = Math.min(this.y, -0.01);
      } else {
        const knock = this.pendingHitVelocity;
        this.setState(this.stateNo === 5010 ? 5011 : 5001);
        if (knock) {
          this.vx = knock.x;
          this.vy = knock.y;
        }
        this.pendingHitVelocity = null;
      }
      return;
    }

    if ((this.stateNo === 5001 || this.stateNo === 5011) && !generated) return;

    if (this.stateNo === 5001 || this.stateNo === 5011) {
      // Knocked back along the floor. MUGEN's common state holds this for the
      // hit time and then returns to neutral so control comes back - or lies
      // the character down when the hit was fatal.
      if (this.hitStun > 0) this.hitStun--;
      if (this.hitStun <= 0) this.setState(this.life <= 0 ? 5040 : 0);
      return;
    }

    if (this.stateNo === 5030) {
      // Airborne: velocity keeps carrying the victim, but momentum is only
      // applied once at the start, so re-entering never double-applies it.
      if (this.grounded || this.y >= 0) {
        this.y = 0;
        if (this.falling) {
          this.setState(5050);
          this.physics = 'N';
        } else {
          this.setState(5040);
          this.statetype = 'L';
          this.physics = 'N';
          this.downTimer = Math.max(1, this.fighter.stats.lieDownTime);
        }
        this.canRecover = false;
        this.vx = 0;
        this.vy = 0;
        return;
      }
      if (this.hitStun > 0) this.hitStun--;
      if (this.hitStun <= 0) {
        // The launch arc is over but the victim has not landed: fall.
        this.vy = Math.max(this.vy, 0.5);
      }
      return;
    }

    if ((this.stateNo === 5040 || this.stateNo === 5050) && !generated) return;

    if (this.stateNo === 5040 || this.stateNo === 5050) {
      // 5040 is "already down": it counts down the lie-down time set on entry.
      // 5050 is "falling to the ground" and must fall before it can get up - a
      // character that SelfStates out of a throw into 5050 would otherwise be
      // picked up off the floor the same frame it was thrown.
      if (this.stateNo === 5050) {
        this.vy += this.gravityOverride ?? this.fighter.stats.yaccel;
        this.y += this.vy;
        if (this.y >= 0) {
          this.y = 0;
          this.vx = 0;
          this.vy = 0;
          this.setState(5040);
          this.statetype = 'L';
          this.physics = 'N';
          this.downTimer = Math.max(1, this.fighter.stats.lieDownTime);
        }
        return;
      }
      if (this.grounded || this.y >= 0) {
        this.y = 0;
        this.vx = 0;
        this.vy = 0;
      }
      if (this.downTimer > 0) this.downTimer--;
      if (this.downTimer <= 0) {
        // Get up, or lie there if the hit was fatal (5110 -> 5150 in
        // common1.cns when `!alive`).
        this.setState(this.life <= 0 ? 5150 : 5120);
        this.statetype = 'L';
      }
    }
  }

  /**
   * Enter a state number that lives in the *attacker's* table (`p2stateno`).
   * Only the state definition is borrowed; the victim keeps its own sprites and
   * animation lookup, exactly as MUGEN's P2GetP1State does.
   */
  setStateFromAttacker(id: number, attacker: FighterRuntime): void {
    // Keep ownership set: `applyStateDefinition` is reached directly here so a
    // borrowed state is not mistaken for one of our own.
    this.applyStateDefinition(id, attacker.resolveState(id));
    this.stateOwner = attacker;
  }

  private applyPendingHitVelocity(): void {
    if (!this.pendingHitVelocity) return;
    this.vx = this.pendingHitVelocity.x;
    this.vy = this.pendingHitVelocity.y;
    if (this.vy > -1 && this.statetype === 'A') this.vy = -3;
    this.pendingHitVelocity = null;
  }

  /**
   * True while this fighter is in a get-hit state.
   *
   * `Explod.removeongethit` is the common idiom for cancelling a wind-up glow or
   * a charge aura the instant its owner is interrupted, so the check has to be
   * against "in a hit state now", not "was hit recently".
   */
  isBeingHit(): boolean {
    return this.stateNo >= 5000 && this.stateNo < 5900;
  }

  /**
   * Switch to an alternate palette slot (`pal2`..`pal12`) from the Fighter's
   * imported palette maps. Unknown slots are ignored, so a `RemapPal` that names
   * a sprite rather than a palette cannot leave a character invisible.
   */
  setPaletteSlot(slot: string): boolean {
    const key = slot.trim().toLowerCase();
    if (key === 'pal1' || key === 'default') {
      this.paletteSlot = null;
      return true;
    }
    const set = this.fighter.palettes?.[key];
    if (!set) return false;
    this.paletteSlot = key;
    return true;
  }

  /** The sprite for a group/image key, honouring the active palette slot. */
  spriteFor(key: string): { src: string; w: number; h: number; ax: number; ay: number } | undefined {
    const set = this.paletteSlot ? this.fighter.palettes?.[this.paletteSlot] : undefined;
    return set?.[key] ?? this.fighter.sprites[key];
  }

  /** Helpers this fighter currently owns, optionally filtered by hero id. */
  /**
   * Read a player constant by its dotted Ikemen name.
   *
   * `size.xscale` and friends are triggers in Ikemen but constants in the
   * character file, so they resolve through the table `const()` uses. An unknown
   * key answers 0 rather than its name: an unanswered *trigger* is truthy, and a
   * character asking `size.yscale > 1` must not get a yes.
   */
  constOf(name: string): number {
    const key = name.toLowerCase();
    const table = this.triggerConstants;
    if (table && key in table) return table[key] ?? 0;
    if (key === 'size.xscale' || key === 'size.yscale') return 1;
    return 0;
  }

  helpersOf(id: number | null = null): FighterRuntime[] {
    const pool = this.world.helpers ?? [];
    return pool.filter((helper) => helper.parent === this && (id === null || helper.helperId === id));
  }

  /**
   * The palette transform to evaluate this frame, or null. `AllPalFX` from any
   * character wins over a local `PalFX` (a super flash covers the screen), and
   * a state-type mask makes the effect conditional on the current stance.
   */
  activePalette(): PaletteEffect | null {
    const global = this.world.allPalette?.();
    if (global && global.time > 0 && (global.mask.stateTypes.length === 0 || global.mask.stateTypes.includes(this.statetype.toUpperCase()))) {
      return global;
    }
    const local = this.palFx;
    if (!local || local.time <= 0) return null;
    if (local.mask.stateTypes.length > 0 && !local.mask.stateTypes.includes(this.statetype.toUpperCase())) return null;
    return local;
  }

  /** The fighter `Parent*` triggers refer to: the spawner, or self at root. */
  get parentFighter(): FighterRuntime {
    return this.parent ?? this;
  }

  /** The fighter `Root*` triggers refer to (top of the spawn chain). */
  get rootFighter(): FighterRuntime {
    return this.root ?? this;
  }

  /** Right body edge (facing-independent), the anchor for `postype = right`. */
  rightEdge(): number {
    return this.x + (this.facing === 1 ? this.frontBodyWidth() : this.backBodyWidth());
  }

  /** Left body edge, the anchor for `postype = left`. */
  leftEdge(): number {
    return this.x - (this.facing === 1 ? this.backBodyWidth() : this.frontBodyWidth());
  }

  /**
   * Resolve an explod position from its `postype`.
   *
   * Follows Ikemen GO's `Explod.setPos` (char.go), which is *not* the same code
   * as `helperPos`, and the differences matter:
   *
   *  - `p1`/`p2`: the anchor is that character's axis, and the offset is
   *    mirrored by the anchor's own facing (`relativePos[0] *= c.facing`). The
   *    drawn facing becomes the anchor's facing, so an effect spawned by a
   *    left-facing character is mirrored with them.
   *  - `front`/`back`: Ikemen converts these to the absolute left/right body
   *    edge. The offset is **not** mirrored - its own comment says "postype =
   *    front does not cause pos to invert based on the character's facing".
   *  - `left`/`right`: absolute body edges, offset unmirrored.
   *  - `none`: absolute stage coordinates; the owner is not involved at all.
   *
   * This engine has no separate screen space, so everything resolves in stage
   * space. For `front`/`left`/`right` the drawn facing follows the owner (an
   * effect pinned to your own front edge should turn with you), which is also
   * what Ikemen does for `back`.
   */
  resolvePostype(postype: ExplodPostype, offsetX: number, offsetY: number): { x: number; y: number; facing: 1 | -1 } {
    switch (postype) {
      case 'p2': {
        // The opponent is the anchor, including its facing and its draw offset -
        // this is what puts a hit spark on the victim rather than the attacker.
        const enemy = this.world.opponentOf(this);
        return {
          x: enemy.x + enemy.drawOffset[0] + offsetX * enemy.facing,
          y: enemy.y + offsetY,
          facing: enemy.facing,
        };
      }
      case 'front':
        // The body edge the owner faces toward; offset unmirrored.
        return {
          x: this.x + this.facing * this.frontBodyWidth() + offsetX,
          y: this.y + offsetY,
          facing: this.facing,
        };
      case 'back':
        return {
          x: this.x - this.facing * this.backBodyWidth() + offsetX,
          y: this.y + offsetY,
          facing: this.facing,
        };
      case 'left':
        return { x: this.leftEdge() + offsetX, y: this.y + offsetY, facing: this.facing };
      case 'right':
        return { x: this.rightEdge() + offsetX, y: this.y + offsetY, facing: this.facing };
      case 'none':
        return { x: offsetX, y: offsetY, facing: this.facing };
      case 'p1':
      default:
        return {
          x: this.x + this.drawOffset[0] + offsetX * this.facing,
          y: this.y + offsetY,
          facing: this.facing,
        };
    }
  }

  /** Front body width from Clsn3 when authored, else the DEF `[Size]` value. */
  frontBodyWidth(): number {
    const boxes = this.currentFrame()?.clsn3;
    if (boxes && boxes.length > 0) {
      return Math.max(...boxes.map((box) => Math.abs(this.facing === 1 ? box.x2 : box.x1)));
    }
    const size = this.fighter.stats.size;
    if (size) {
      return this.statetype === 'A' ? size.airFront : size.groundFront;
    }
    return 18 * this.unitScale;
  }

  /** Back body width, the mirror of `frontBodyWidth`. */
  backBodyWidth(): number {
    const boxes = this.currentFrame()?.clsn3;
    if (boxes && boxes.length > 0) {
      return Math.max(...boxes.map((box) => Math.abs(this.facing === 1 ? box.x1 : box.x2)));
    }
    const size = this.fighter.stats.size;
    if (size) {
      return this.statetype === 'A' ? size.airBack : size.groundBack;
    }
    return 18 * this.unitScale;
  }

  private faceOpponent(): void {
    if (!this.ctrl || this.movetype !== 'I' || this.statetype === 'A') return;
    if (!this.grounded) return;
    const opp = this.world.opponentOf(this);
    if (Math.abs(opp.x - this.x) < 2) return;
    const desired: 1 | -1 = opp.x >= this.x ? 1 : -1;
    if (desired !== this.facing) this.facing = desired;
  }

  /* ------------------------------- boxes -------------------------------- */

  private transformBox(box: Box): Box {
    const x1 = this.facing === 1 ? box.x1 : -box.x2;
    const x2 = this.facing === 1 ? box.x2 : -box.x1;
    return {
      x1: this.x + Math.min(x1, x2),
      y1: this.y + Math.min(box.y1, box.y2),
      x2: this.x + Math.max(x1, x2),
      y2: this.y + Math.max(box.y1, box.y2),
    };
  }

  attackBoxes(): Box[] {
    if (!this.hitDef) return [];
    const frame = this.currentFrame();
    let boxes = frame?.clsn1 ?? [];
    if (boxes.length === 0) {
      boxes = [this.defaultAttackBox()];
    }
    return boxes.map((b) => this.transformBox(b));
  }

  hurtBoxes(): Box[] {
    const frame = this.currentFrame();
    let boxes = frame?.clsn2 ?? [];
    if (boxes.length === 0) {
      boxes = [this.defaultHurtBox()];
    }
    return boxes.map((b) => this.transformBox(b));
  }

  private defaultAttackBox(): Box {
    if (this.statetype === 'C') return { x1: 12, y1: -48, x2: 52, y2: -6 };
    if (this.statetype === 'A') return { x1: 10, y1: -78, x2: 50, y2: -24 };
    return { x1: 14, y1: -88, x2: 58, y2: -34 };
  }

  private defaultHurtBox(): Box {
    if (this.statetype === 'L') return { x1: -38, y1: -32, x2: 32, y2: -2 };
    if (this.statetype === 'C') return { x1: -20, y1: -76, x2: 20, y2: -2 };
    if (this.statetype === 'A') return { x1: -20, y1: -102, x2: 20, y2: -8 };
    return { x1: -18, y1: -104, x2: 18, y2: -2 };
  }

  canHit(target: FighterRuntime): boolean {
    if (!this.hitDef) return false;
    if (this.hitDefHits.has(target)) return false;
    if (target.invisible) return false;
    if (target.isInvulnerable()) return false;
    if (!FighterRuntime.hitFlagAllows(this.hitDef.hitFlag, target)) return false;
    return true;
  }

  /**
   * `hitflag` against a target's current state.
   *
   * The letters name the states an attack *can* hit; a leading `-` switches to
   * "everything except these", which is how characters write "ground only"
   * (`-A`) or "air only" (`-HL`). Both forms are in wide use because the
   * exclusion form survives a target state the author did not think about.
   */
  static hitFlagAllows(hitFlag: string, target: FighterRuntime): boolean {
    if (!hitFlag) return true;
    /* `M` is not a state letter: it means "any state", and it is in the default
       of `MAF`. Stripping it as if it were a no-op modifier left `AF` - which
       read as "airborne or falling only" and made the *default* hitflag refuse
       every grounded opponent. `+` forces a hit regardless. */
    const negated = hitFlag.startsWith('-');
    const stripped = hitFlag.replace(/-/g, '');
    const flags = stripped.replace(/[+]/g, '');
    if (flags.includes('M')) return true;
    if (flags.length === 0) return true;

    const inAir = !target.grounded;
    /* Falling is airborne with downward velocity; MUGEN tags state 5040 and the
       `fall` hit-type that way. Approximating through the state number is exact
       for the common states and avoids threading a second flag everywhere. */
    const falling = inAir && target.vy > 0;
    const low = target.statetype === 'C';

    const matches = (
      (flags.includes('A') && inAir && !falling)
      || (flags.includes('F') && falling)
      || (flags.includes('H') && !inAir && !low)
      || (flags.includes('L') && !inAir && low)
    );
    return negated ? !matches : matches;
  }

  /**
   * MUGEN's common knockdown states (5100/5110) carry `NotHitBy = SCA,AA,AP`
   * so a downed fighter cannot be juggled off the floor. That controller lives
   * in data/common1.cns, which characters do not ship, so the engine enforces
   * it here; otherwise a knocked-down fighter is re-hit on every wake-up and
   * never gets to stand.
   */
  isInvulnerable(): boolean {
    if (this.stateNo === 5100 || this.stateNo === 5110) return true;
    /* A defeated fighter is lying on the floor in 5040/5050 until the round
       ends, and MUGEN's `system.zss` (`KO`) drops its hit boxes while it does -
       a character standing over the body should not keep hitting it. This only
       applies once life has run out: a living fighter in the air-get-hit states
       is still juggleable, which is what a combo is. */
    if (this.life <= 0 && (this.stateNo === 5040 || this.stateNo === 5050 || this.stateNo === 5150)) return true;
    return false;
  }

  /** Current hit targets, most recent last (used by Target* controllers). */
  hitTargetsSeen(): FighterRuntime[] {
    return this.targetsHit.filter((target) => target !== this);
  }

  /**
   * `TargetBind`, `TargetState`, `TargetVelSet` and friends operate on the
   * opponent this move has connected with. Kung Fu Man's throw is built out of
   * exactly these, so without them a command grab plays as a poke.
   */
  private applyTargetController(
    type: string,
    target: FighterRuntime,
    get: (...keys: string[]) => string | undefined,
    number: (key: string, fallback?: number) => number,
    context: TriggerContext,
  ): void {
    const pair = (key: string): [number, number] => {
      const values = parseNumberList(get(key) ?? '0,0', context, [0, 0]);
      return [values[0] ?? 0, values[1] ?? 0];
    };
    switch (type) {
      case 'targetbind': {
        const [offsetX, offsetY] = pair('pos');
        const time = Math.max(1, Math.round(number('time', 1)));
        target.vx = 0;
        target.vy = 0;
        target.x = this.x + this.facing * offsetX * this.unitScale;
        target.y = this.y + offsetY * this.unitScale;
        target.hitStun = Math.max(target.hitStun, time);
        target.ctrl = false;
        break;
      }
      case 'targetstate': {
        /* A throw's carry state moves the victim on through states that live in
           the *attacker's* file (KFM's 820 -> 821). A victim that authors none
           of them borrows the attacker's definition, the same way the initial
           `p2stateno` does; otherwise the victim lands in a state it cannot run
           and the unmatched-state recovery dumps it in neutral mid-throw. */
        const id = Math.round(number('value', 0));
        if (target.stateAuthored(id)) target.setState(id, true, true);
        else target.setStateFromAttacker(id, this);
        break;
      }
      case 'targetlifeadd':
        target.life = Math.max(0, Math.min(target.maxLife, target.life + number('value', 0)));
        break;
      case 'targetveladd': {
        const [vx, vy] = pair('value');
        target.vx += vx * this.unitScale * this.facing;
        target.vy += vy * this.unitScale;
        break;
      }
      case 'targetvelset': {
        const [vx, vy] = pair('value');
        target.vx = vx * this.unitScale * this.facing;
        target.vy = vy * this.unitScale;
        break;
      }
      case 'targetfacing':
        target.facing = (number('value', 1) >= 0 ? this.facing : -this.facing) as 1 | -1;
        break;
      case 'targetpoweradd':
        target.power = Math.max(0, Math.min(target.maxPower, target.power + number('value', 0)));
        break;
    }
  }

  registerHit(target: FighterRuntime): void {
    this.hitDefHits.add(target);
    this.hitCount++;
    this.moveHit = true;
    this.moveContact = true;
    this.targetsHit = this.targetsHit.filter((entry) => entry !== target);
    this.targetsHit.push(target);
    if (this.targetsHit.length > 8) this.targetsHit.shift();
  }

  /* ----------------------------- taking hits ---------------------------- */

  /**
   * `inguarddist`: the opponent is close and has an active attack. MUGEN uses it
   * to decide that holding back means "block" rather than "walk away", and the
   * same test is what a character's guard-start state reads.
   */
  opponentIsAttacking(): boolean {
    const opp = this.world.opponentOf(this);
    if (!opp) return false;
    if (Math.abs(opp.x - this.x) > 100) return false;
    return opp.hitDef !== null || opp.movetype === 'A';
  }

  wantsToGuard(): boolean {
    if (!this.input.dir.includes('B')) return false;
    if (this.statetype === 'A') return true;
    if (this.movetype === 'H') return false;
    if (this.movetype === 'A') return false;
    return this.grounded;
  }

  applyHit(attacker: FighterRuntime, hit: ResolvedHitDef): void {
    const attackingInAir = this.statetype === 'A';
    let blocked = this.wantsToGuard() && (attackingInAir ? hit.airGuard : true);
    if (this.stateNo >= 5000) blocked = false;
    // Already committed to a guard (start, a guard stance, or a guard hit):
    // the block cannot be taken back mid-animation.
    if (GUARD_STATES.has(this.stateNo)) blocked = true;
    const damageScale = (attacker.attackScale ?? 1) / Math.max(0.25, this.defenceScale ?? 1);
    const snd: FightSound = blocked ? 'block' : 'hit';
    /* `envshake.*` on the HitDef fires when the blow connects - on a block too,
       which is how a guarded super still reads as heavy. Placed before the
       blocked/unblocked split so both paths get it. */
    if (hit.envShakeTime > 0) {
      this.world.addShake(hit.envShakeAmpl, Math.round(hit.envShakeTime), hit.envShakeFreq, 0);
    }
    this.lastHitBy = attacker;
    this.comboReceived = attacker.side === this.side ? 0 : this.comboReceived + 1;
    this.comboTimer = 100;

    if (blocked) {
      const chip = Math.max(0, hit.guardDamage) + Math.max(0, hit.damage * 0.02);
      this.life = Math.max(1, this.life - chip * damageScale);
      this.gainHitPower(attacker, hit, true);
      if (this.world.firstAttacker == null) this.world.firstAttacker = attacker.side;
      this.hitstop = Math.max(3, hit.pauseDefender);
      attacker.hitstop = Math.max(3, hit.pauseAttacker);
      /* `guard.hittime`, not the attack's hit time: a blocked blow should not
         hold the blocker for the attacker's full recovery. */
      this.hitStun = Math.max(4, Math.round(hit.guardHittime));
      // common1.cns' `IkSys_GuardShaking`: a blocked hit enters 150 (stand),
      // 152 (crouch) or 154 (air) and plays that stance's guard-hit animation.
      // The engine used to send every block to 120/130/140, i.e. the *guard*
      // states, so a character with no guard-start definition flickered.
      if (this.statetype === 'C') this.setState(152);
      else if (this.statetype === 'A') this.setState(154);
      else this.setState(150);
      this.ctrl = false;
      /* Pushback. A blocked *air* hit uses `airguard.velocity`, which is a
         different number because an airborne blocker should not be launched -
         the engine used the ground value for both and flung blocked jump-ins
         away. Both are authored like every other HitDef velocity: negative means
         "away from the attacker", which Ikemen resolves as `v * -byf`. */
      const guardVel = this.statetype === 'A' ? hit.airGuardVelocity : hit.guardVelocity;
      this.vx = guardVel[0] * -attacker.facing;
      this.vy = this.statetype === 'A' ? guardVel[1] : 0;
      /* `guard.sparkno = -1` is the documented way to keep a blocked hit
         visually quiet; any other value is still drawn with the procedural
         spark, since the imported sprite bank does not contain system effects,
         but the effect is now the character's choice rather than always-on. */
      if (hit.guardSparkNo >= 0) {
        this.world.addSpark(this.x + this.facing * 22, this.y - 68, 'block', '#9fd7ff');
      }
      // `guardsound = 6,0` is read from the *attacker's* sound file, the same
      // way MUGEN resolves it; the synthesized cue is the fallback for
      // characters that ship no bank.
      if (!attacker.playBankedSound(`${hit.guardSound},${hit.guardSoundIndex}`)) this.world.queueSound(snd);
      /* Guard points drain on a block, and the 60-tick cooldown starts so the
         meter cannot refill while the character keeps blocking. Reaching zero
         is the Guard Break trigger (handled in tick). */
      this.guardPoints = Math.max(0, this.guardPoints - Math.max(0, hit.guardPoints));
      this.guardPointsTimer = 60;
      this.lastHitVars = {
        damage: chip,
        guardcount: 1,
        hitter: attacker.side,
        guarded: 1,
        guardpoints: Math.round(hit.guardPoints),
      };
      attacker.moveGuarded = true;
      attacker.moveContact = true;
      return;
    }

    /* `immortal = 1` on a Helper means the helper never dies of damage. It still
       reacts - it goes through the hit states, which is what an author uses it
       for (a training dummy, a shield that flinches) - but its life cannot drop
       below one. Leaving this out made every immortal helper die to the first
       jab. */
    this.life = Math.max(
      this.immortal ? 1 : 0,
      this.life - Math.max(1, hit.damage) * damageScale * attacker.attackMul / this.defenceMul,
    );
    /* Dizzy points drain on a clean hit, and the cooldown restarts so the meter
       only recovers once the character has been left alone for a while. A
       character already dizzy does not accumulate further. */
    if (!this.dizzy) {
      this.dizzyPoints = Math.max(0, this.dizzyPoints - Math.max(0, hit.dizzyPoints));
      this.dizzyPointsTimer = 60;
    }
    this.gainHitPower(attacker, hit, false);
    if (this.world.firstAttacker == null) this.world.firstAttacker = attacker.side;
    this.hitstop = Math.max(3, hit.pauseDefender);
    attacker.hitstop = Math.max(3, hit.pauseAttacker);
    this.moveHit = false;
    this.ctrl = false;
    this.hitDef = null;
    this.hitDefHits.clear();
    this.matcher.clear();

    /* Ikemen GO picks the get-hit state from the *victim's* stance at the moment
       of contact, not from the attack's `fall` flag (char.go ~13690):
         standing -> 5000, crouching -> 5010, airborne -> 5020.
       Those are the "shaking" states: the victim is frozen for its pause time
       and the knockback velocity is applied when that expires, which is why a
       MUGEN character visibly reacts before it moves. */

    /* A throw HitDef redirects the victim into the *attacker's* state
       (`p2stateno`, e.g. KFM's 820) instead of a get-hit state. That state owns
       the victim's pose, sound and damage from then on, and its SelfState /
       gethitvar(isbound) checks release the victim, so no shake timer is set.

       `p2getp1state` defaults to on, and a character that ships no such state
       still has to fall back to its *own* table rather than being dropped: a
       KFM throw on a plain fighter used to send the victim to "borrowed state
       821", which nothing owned, so the victim popped back to neutral on the
       next frame. MUGEN resolves the state in the victim's own files when the
       attacker's copy does not exist. */
    const borrowState = hit.p2StateNo !== null
      && (hit.p2GetP1State ? attacker.resolveState(hit.p2StateNo) !== undefined : false);
    if (hit.p2StateNo !== null && !borrowState) {
      this.hitShakeTime = 0;
      this.pendingHitVelocity = null;
      this.lastHitVars.isbound = 0;
      this.setState(hit.p2StateNo, true);
      this.statetype = this.statetype ?? 'S';
      this.movetype = 'H';
      this.physics = 'N';
      this.ctrl = false;
      if (hit.p1StateNo !== null && attacker.stateNo !== hit.p1StateNo) {
        attacker.setState(hit.p1StateNo, true);
        attacker.hitDef = null;
      }
      return;
    }
    if (borrowState && hit.p2StateNo !== null) {
      this.hitShakeTime = 0;
      this.pendingHitVelocity = null;
      this.pendingHitState = { stateNo: hit.p2StateNo, owner: attacker };
      this.lastHitVars.isbound = 1;
      this.setStateFromAttacker(hit.p2StateNo, attacker);
      /* `p1stateno` is the other half of a throw: the *attacker* continues in
         its own carry state (KFM: 800 -> 810) while the victim runs 820. It was
         parsed and never acted on, so a throw connected, dropped the victim
         where they stood and the attacker walked away as if it had whiffed -
         the whole "pick them up, carry them, throw them down" animation never
         played. Velocities are kept because the carry state usually sets its
         own. */
      if (hit.p1StateNo !== null && attacker.stateNo !== hit.p1StateNo) {
        attacker.setState(hit.p1StateNo, true);
        attacker.hitDef = null;
      }
      this.statetype = this.statetype ?? 'S';
      this.movetype = 'H';
      this.physics = 'N';
      this.ctrl = false;
      return;
    }

    // The hit shake lasts exactly as long as the victim's own pause. Note the
    // pause already freezes the victim, so the shake timer must not tick down
    // while `hitstop` is running.
    this.hitShakeTime = Math.max(0, Math.round(hit.pauseDefender));
    const wasAirborne = this.statetype === 'A' || !this.grounded;
    const wasCrouching = this.statetype === 'C';
    this.falling = hit.fall;
    /* `CanRecover` is true while the victim is airborne after a fall-type hit
       and the hit did not set `fall.recover = 0`. common1.cns uses it to decide
       whether a knocked-down fighter may tech out with its recovery command. */
    this.canRecover = hit.fall && hit.fallRecover;
    if (wasAirborne) {
      this.hitStun = Math.max(1, Math.round(hit.airHittime));
      this.setState(5020);
      this.statetype = 'A';
      this.movetype = 'H';
      this.physics = 'A';
      this.y = Math.min(this.y, -0.01);
    } else if (wasCrouching) {
      this.hitStun = Math.max(1, Math.round(hit.groundHittime));
      this.setState(5010);
      this.statetype = 'C';
      this.movetype = 'H';
      this.physics = 'N';
    } else {
      this.hitStun = Math.max(1, Math.round(hit.groundHittime));
      this.setState(5000);
      this.statetype = 'S';
      this.movetype = 'H';
      this.physics = 'N';
    }
    // The shake states hold the victim still: knockback velocity is stashed and
    // applied by the knocked-back state once the shake is over.
    // HitDef velocities are authored relative to the attacker: `ground.velocity
    // = -16` means "away from the attacker", because Ikemen resolves them as
    // `v * -byf` (char.go resolveHitDefVelocity, called with `-byf`). Copying
    // the sign straight through would push the victim *into* the attacker.
    this.pendingHitVelocity = {
      // HitDef velocities are authored relative to the attacker, where a
      // negative X means "pushed away from me". Ikemen resolves them as
      // `v * -byf` (resolveHitDefVelocity, char.go ~12269/12293) - the
      // attacker's own facing, *not* the victim's, so cross-ups stay correct.
      x: (wasAirborne ? hit.airVelocity[0] : hit.groundVelocity[0]) * -attacker.facing,
      y: wasAirborne ? hit.airVelocity[1] : 0,
    };
    this.vx = 0;
    this.vy = 0;
    if (!wasAirborne) this.y = 0;
    // Characters author their spark position per move (`sparkxy = -40,-304`);
    // fall back to a sensible point on the defender when they do not.
    const [sparkX, sparkY] = hit.sparkOffset;
    const hitX = this.x + this.facing * sparkX;
    const hitY = this.y + sparkY;
    this.world.addSpark(hitX, hitY, hit.fall ? 'special' : 'hit', '#ffe8a3');
    if (!attacker.playBankedSound(`${hit.hitSound},${hit.hitSoundIndex}`)) this.world.queueSound(snd);
    if (this.life <= 0) {
      this.world.addSpark(this.x, this.y - 70, 'ko', '#ffd166');
      this.world.queueSound('ko');
    }
    // Full GetHitVar set. Characters read these from custom get-hit states;
    // `HitVelSet` in particular needs xvel/yvel to restore a launch impulse.
    this.lastHitVars = {
      damage: hit.damage,
      hitcount: this.comboReceived,
      fall: hit.fall ? 1 : 0,
      fallflag: hit.fall ? 1 : 0,
      hitter: attacker.side,
      groundtype: hit.groundType === 'LOW' ? 1 : 0,
      airtype: hit.groundType === 'LOW' ? 2 : 1,
      xvel: this.pendingHitVelocity?.x ?? 0,
      yvel: this.pendingHitVelocity?.y ?? 0,
      yaccel: hit.yaccel,
      hittime: this.hitStun,
      hitshaketime: this.hitShakeTime,
      slidetime: Math.max(0, Math.round(hit.groundHittime)),
      ctrltime: Math.max(0, Math.round(hit.groundHittime)),
      falltime: Math.max(0, Math.round(hit.airHittime)),
    };
  }

  private gainHitPower(attacker: FighterRuntime, hit: ResolvedHitDef, blocked: boolean): void {
    const attackerGain = blocked ? hit.getPower[1] : hit.getPower[0];
    const victimGain = blocked ? hit.givePower[1] : hit.givePower[0];
    attacker.power = Math.max(0, Math.min(attacker.maxPower, attacker.power + attackerGain));
    this.power = Math.max(0, Math.min(this.maxPower, this.power + victimGain));
  }

  /* ------------------------------- AI support --------------------------- */

  /**
   * Override `Command = "name"` for the current frame.
   *
   * This exists so a scripted opponent (or a test) can assert a command without
   * performing its motion. The AI does NOT use it: an AI that fakes its motions
   * can trigger moves whose `Command` gate is the only thing that fires, so the
   * match looks right while the character's real movelist never runs. The AI
   * performs the motion instead - see `CommandMatcher` and the engine's
   * `aiMotion`.
   */
  setAiCommand(name: string | null): void {
    this.aiCommand = name;
  }

  /** The command the AI is currently driving a motion for, if any. */
  aiMotionName: string | null = null;
  /** Ticks remaining in the current AI motion, and the step it has reached. */
  aiMotionStep = 0;
  aiMotionHold = 0;
  /** Buttons this fighter can press, for the AI motion planner. */
  aiMotionButtons: Set<string> = new Set(['x', 'y', 'z', 'a', 'b', 'c']);

  /* ------------------------------- utilities ---------------------------- */

  distanceTo(other: FighterRuntime): number {
    return Math.abs(other.x - this.x);
  }

  isAttacking(): boolean {
    return this.movetype === 'A' && this.hitDef !== null;
  }

  portrait(): string | undefined {
    return this.fighter.portrait;
  }
}

/* ------------------------- command conversion --------------------------- */

export function fighterCommandsToParsed(commands: FighterCommandLike[]): ParsedCommand[] {
  return commands.map((command) => {
    const alternatives = splitMugenList(command.motion.replace(/[,\s]+/g, (m) => (m.includes(',') ? ',' : ' ')))
      .flatMap((part) => part.split(/[\s,]+/))
      .filter(Boolean)
      .reduce<string[][]>((acc, token) => {
        if (acc.length === 0) acc.push([]);
        acc[acc.length - 1].push(token);
        return acc;
      }, []);
    return {
      ...command,
      alternatives: alternatives.length ? alternatives : [[]],
    };
  });
}

interface FighterCommandLike {
  name: string;
  motion: string;
  time: number;
  bufferTime: number;
}

export { relativeDirection };
export type { InputSnapshot } from './mugen/cmd';
