import { FighterCommand } from '../../data/types';
import { parseIni, readInt } from './ini';

/* MUGEN .cmd command reader and an input-sequence matcher. */

export interface ParsedCommand extends FighterCommand {
  alternatives: string[][];
}

/**
 * MUGEN command vocabulary.
 *
 * Directions are upper-case (U, D, B, F and the four diagonals) and buttons
 * are lower-case (x, y, z, a, b, c) plus `s` for Start. This case distinction
 * matters: `b` is the heavy-kick button while `B` means "back". Characters
 * such as Kung Fu Man bind both, so collapsing the two silently disables a
 * quarter of their moveset.
 */
const DIRECTIONS = new Set(['U', 'D', 'B', 'F', 'UF', 'UB', 'DF', 'DB', 'N']);
const BUTTONS = new Set(['x', 'y', 'z', 'a', 'b', 'c', 's']);

/** Commands the engine evaluates against the live direction instead of history. */
const HOLD_COMMANDS: Record<string, string> = {
  holdfwd: 'F',
  holdback: 'B',
  holdup: 'U',
  holddown: 'D',
};

/**
 * One step of a motion. MUGEN's three prefixes are *not* decoration:
 *
 *  * plain (`D`, `x`) - the key must be freshly pressed this frame.
 *  * `~` ("release") - the key must NOT be pressed, or must have just been
 *    released. `~D, DF, F, x` therefore accepts a 236 input without a stray
 *    down being held beforehand.
 *  * `$` (or `/`) - the key must be held. `$F, x` in Kung Fu Man's `blocking`
 *    command means "press x while holding forward", which is a different move
 *    from pressing forward and x together with nothing held.
 *
 * Collapsing all three into "pressed or held" is what made a punch thrown while
 * walking forward register as KFM's counter stance instead of his fireball.
 */
export interface CommandKey {
  kind: 'key';
  dir: string | null;
  buttons: string[];
  /** `$`/`/` prefix: the key must be held rather than pressed. */
  hold: boolean;
  /**
   * `~` prefix. In MUGEN this is not "must be released": it means the
   * *transition* into the key is not required, so a `~D` step is satisfied by
   * a history where `D` was held earlier - which is always true in the middle
   * of a motion. Treating it as "key must be absent" breaks every
   * `~D, DF, F, x` command in existence.
   */
  optional: boolean;
  /**
   * Charge duration from a prefix such as `~30$D` (hold `D` for at least 30
   * ticks). MUGEN writes this as a number directly before a `$` prefix, and it
   * is the whole point of a charge move: without it a one-frame tap of down
   * satisfies `~30$D` and every charge character fires instantly.
   */
  chargeTime?: number;
}

/** A MUGEN step is a list of keys; `+` means AND (press them together). */
export interface CommandStep {
  dir: string | null;
  buttons: string[];
  hold: boolean;
  optional: boolean;
  keys: CommandKey[];
}

const DIRECTION_TOKENS = new Set([...DIRECTIONS, 'L', 'R', 'UF', 'UB', 'DF', 'DB', 'UL', 'UR', 'DL', 'DR']);

/** Parse a bare key such as `D`, `DF`, `x` or `x+y` (no prefixes). */
function parseKeyToken(raw: string): { dir: string | null; buttons: string[] } | null {
  const parts = raw.split('+').map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  let dir: string | null = null;
  const buttons: string[] = [];
  for (const part of parts) {
    // Lower-case `b` is the kick button; upper-case `B` is "back".
    if (part === part.toLowerCase() && BUTTONS.has(part)) {
      if (!buttons.includes(part)) buttons.push(part);
      continue;
    }
    const upper = part.toUpperCase();
    if (DIRECTION_TOKENS.has(upper)) {
      dir = upper;
      continue;
    }
    if (BUTTONS.has(part.toLowerCase())) {
      if (!buttons.includes(part.toLowerCase())) buttons.push(part.toLowerCase());
      continue;
    }
    return null;
  }
  if (!dir && buttons.length === 0) return null;
  return { dir, buttons };
}

/** Parse one whitespace-delimited token of a command, keeping its prefixes. */
export function parseCommandKey(raw: string): CommandKey | null {
  let text = raw.trim();
  if (!text) return null;
  let hold = false;
  let optional = false;
  let chargeTime: number | undefined;
  // Prefixes may stack and interleave with charge timers (`/<2`, `~30$D`).
  for (;;) {
    const match = /^([~\/$*<>^])/.exec(text);
    if (!match) break;
    if (match[1] === '~' || match[1] === '*') optional = true;
    if (match[1] === '$' || match[1] === '/') hold = true;
    text = text.slice(1);
    // `~30$D`: a bare number before a `$`/`/` is the charge duration. The other
    // prefix forms carry their own numeric arguments (`/<2` means "released
    // within 2 ticks", `>3` a direction-change window) which are not modelled.
    const charge = /^(\d+)(?=[\/$])/.exec(text);
    if (charge) {
      chargeTime = Math.max(1, Number(charge[1]));
      text = text.slice(charge[1].length);
      continue;
    }
    text = text.replace(/^\d+/, '').replace(/^<\d+/, '').replace(/^>\d+/, '').replace(/^\^\d*/, '');
  }
  text = text.replace(/^(PRESS|HOLD|RELEASE)/i, '').trim();
  if (!text) return null;
  const key = parseKeyToken(text);
  if (!key) return null;
  return { kind: 'key', dir: key.dir, buttons: key.buttons, hold, optional, chargeTime };
}

function parseStepString(step: string): CommandStep | null {
  const parts = step.split(' ').map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const keys: CommandKey[] = [];
  for (const part of parts) {
    const key = parseCommandKey(part.split('+').map((piece) => piece.trim()).join('+'));
    if (key) keys.push(key);
  }
  if (keys.length === 0) return null;
  const first = keys[0];
  return {
    dir: first.dir,
    buttons: first.buttons,
    hold: keys.some((key) => key.hold),
    optional: keys.some((key) => key.optional),
    keys,
  };
}

export function parseCommandStep(step: string): CommandStep | null {
  return parseStepString(step);
}

/**
 * Parse a single raw MUGEN command element such as `~D`, `/$F` or `x+y` into
 * one normalised step string (`D`, `F`, `x+y`). Unlike the previous
 * implementation this keeps simultaneous presses together, because
 * `command = x+y` must require both buttons at once - not `x` then `y`.
 */
function normalizeToken(raw: string): string | null {
  const key = parseCommandKey(raw);
  if (!key) return null;
  // Keep the prefixes in the stored token: `$F` and `F` mean different
  // things, and the matcher needs to tell them apart. The charge duration has to
  // survive too, or `~30$D` is stored as `~$D` and a one-frame tap satisfies it.
  const prefix = `${key.optional ? '~' : ''}${key.chargeTime ? key.chargeTime : ''}${key.hold ? '$' : ''}`;
  const body = [key.dir, ...key.buttons].filter(Boolean).join('+');
  return `${prefix}${body}`;
}

export interface CommandParseResult {
  commands: ParsedCommand[];
  warnings: string[];
}

export function parseCmd(text: string): CommandParseResult {
  const ini = parseIni(text);
  const warnings: string[] = [];
  const defaults = ini.getSection('Defaults');
  const defaultTime = readInt(defaults?.values['command.time'], 15);
  const defaultBuffer = readInt(defaults?.values['buffer.time'], 1);
  const commands: ParsedCommand[] = [];

  for (const section of ini.sections) {
    if (section.key !== 'command') continue;
    const name = section.values['name']?.trim();
    if (!name) continue;
    const alternatives: string[][] = [];
    for (const entry of section.entries) {
      if (entry.key !== 'command') continue;
      const tokens = entry.value
        .split(/[,\s]+/)
        .map((token) => normalizeToken(token))
        .filter((token): token is string => token !== null);
      if (tokens.length > 0) alternatives.push(tokens);
    }
    if (alternatives.length === 0) {
      // Single-button commands for buttons the keyboard cannot offer (Start is
      // mapped in game, but pad-only buttons such as `s` used to fall here)
      // are reported only once, and hold-only commands are engine handled.
      warnings.push(`Command "${name}" has no valid motion.`);
      continue;
    }
    const time = readInt(section.values['time'], defaultTime);
    const bufferTime = readInt(section.values['buffer.time'], defaultBuffer);
    commands.push({
      name,
      motion: alternatives[0].join(', '),
      time,
      bufferTime,
      alternatives,
    });
  }
  return { commands, warnings };
}

export interface InputSnapshot {
  /** Relative direction string, e.g. "DF" or "N". */
  dir: string;
  /** Newly pressed buttons this frame. */
  pressed: Set<string>;
  /** Currently held buttons. */
  held: Set<string>;
}

/**
 * Matches motion commands against a rolling input history.
 * Directions are stored relative to the fighter's facing.
 *
 * Each alternative is a list of steps (space separated in MUGEN syntax).
 * A step such as `x+y` requires both buttons pressed on the same frame, and a
 * direction-only step (`F`) is satisfied by the direction being held on any
 * frame inside the command window - including diagonals, so `DF` feeds both
 * `D` and `F` exactly like MUGEN's input leniency.
 */
/**
 * Per-alternative matching state, mirroring MUGEN's `Command` object.
 *
 * Each step of the sequence gets a completion flag. A step may only complete
 * while the step before it is complete, and completing a step clears the one
 * before it - so steps are consumed in order and cannot be reused. This is
 * what separates a dragon punch (`F, D, DF, x`) from a quarter circle
 * (`D, DF, F, x`) when the player performs the looser motion; a greedy scan
 * that simply looks backwards through the history cannot tell them apart.
 */
interface StepState {
  completed: boolean[];
  /** Steps already hit on the current input frame (one hit per press). */
  hit: boolean[];
  /** Input frame each step last completed on. */
  doneAt: (InputSnapshot | undefined)[];
  stepTimers: number[];
  /** Frames since the first step completed. */
  curtime: number;
  /** Frames this command stays assertable after completing (buffer time). */
  buffer: number;
  /** The input frame the flags above were last evaluated against. */
  lastSnapshot?: InputSnapshot;
  /** Parsed steps, cached so every frame does not re-parse them. */
  steps: (CommandStep | null)[];
  /** Command timing: the window for the whole motion and its buffer. */
  maxTime: number;
  maxBuffer: number;
}

/** True when two parsed steps ask for exactly the same keys. */
function sameSignature(a: CommandStep | null | undefined, b: CommandStep | null | undefined): boolean {
  if (!a || !b || a.keys.length !== b.keys.length) return false;
  return a.keys.every((keyA, index) => {
    const keyB = b.keys[index];
    if (!keyB || keyA.dir !== keyB.dir) return false;
    if (keyA.buttons.join('+') !== keyB.buttons.join('+')) return false;
    return true;
  });
}

export class CommandMatcher {
  history: InputSnapshot[] = [];
  private maxHistory = 60;
  private states = new Map<string, StepState>();
  /** Per-frame cache so every trigger in a tick sees the same answer. */
  private frameCache = new Map<string, boolean>();
  private frame = 0;

  push(snapshot: InputSnapshot) {
    this.history.push(snapshot);
    if (this.history.length > this.maxHistory) this.history.shift();
    this.currentIndex = this.history.length - 1;
    this.frame++;
    this.frameCache.clear();
    // Every known command consumes this frame, whether or not anything asked
    // about it. That keeps the machines in lockstep with the input instead of
    // letting an unqueried command lag behind and compare against stale frames.
    for (const state of this.states.values()) {
      if (state.buffer > 0) state.buffer--;
      this.advance(state, snapshot);
    }
    if (this.states.size > 400) this.states.clear();
  }

  clear() {
    this.history = [];
    this.states = new Map();
    this.frameCache.clear();
  }

  get currentFrame(): number {
    return this.frame;
  }

  getCurrent(): InputSnapshot {
    return this.history[this.history.length - 1] ?? { dir: 'N', pressed: new Set(), held: new Set() };
  }

  isCommandActive(name: string, commands: ParsedCommand[], aiCommand?: string | null): boolean {
    if (aiCommand && aiCommand.toLowerCase() === name.toLowerCase()) return true;
    const command = commands.find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (!command) return false;
    const cacheKey = name.toLowerCase();
    const cached = this.frameCache.get(cacheKey);
    if (cached !== undefined) return cached;
    const hold = HOLD_COMMANDS[name.toLowerCase()];
    let active = false;
    if (hold) {
      const dir = this.getCurrent().dir;
      active = dir === hold || dir.includes(hold);
    } else {
      const snapshot = this.getCurrent();
      const maxTime = Math.max(2, command.time);
      const maxBuffer = Math.max(1, command.bufferTime);
      for (const alt of command.alternatives) {
        const state = this.step(alt, maxTime, maxBuffer);
        if (state.buffer > 0) {
          // Consume it: one input press triggers the move once.
          state.buffer = 0;
          active = true;
        }
      }
    }
    this.frameCache.set(cacheKey, active);
    return active;
  }

  /** The slot machine for one command alternative, created on demand. */
  private step(tokens: string[], maxTime: number, maxBuffer: number): StepState {
    const key = tokens.join(' ');
    let state = this.states.get(key);
    let justCreated = false;
    if (!state || state.completed.length !== tokens.length) {
      justCreated = true;
      state = {
        completed: tokens.map(() => false),
        hit: tokens.map(() => false),
        doneAt: tokens.map(() => undefined),
        stepTimers: tokens.map(() => 0),
        curtime: 0,
        buffer: state?.buffer ?? 0,
        steps: tokens.map((token) => parseStepString(token)),
        maxTime,
        maxBuffer,
      };
      this.states.set(key, state);
    }
    state.maxTime = maxTime;
    state.maxBuffer = maxBuffer;
    // A command first asked about on this frame has not seen this frame yet:
    // `push` only advances machines that already exist. Feed it the current
    // frame immediately, or the press that created it is silently dropped and
    // the second tap of a double-tap never registers.
    if (justCreated) {
      this.replayHistory(state);
      this.advance(state, this.getCurrent());
    }
    return state;
  }

  private advance(state: StepState, snapshot: InputSnapshot): void {
    const steps = state.steps;
    const maxTime = state.maxTime;
    const maxBuffer = state.maxBuffer;
    if (state.lastSnapshot !== snapshot) {
      state.hit = steps.map(() => false);
      state.lastSnapshot = snapshot;
    }
    let anyDone = false;
    for (let i = 0; i < steps.length; i++) {
      if (!state.completed[i]) continue;
      state.stepTimers[i]++;
      anyDone = true;
    }
    // The window starts when the first step completes; it closes after
    // `time` frames, and an idle command resets so it cannot linger.
    if (anyDone) state.curtime++;
    else if (state.curtime > 0) {
      state.completed = steps.map(() => false);
      state.stepTimers = steps.map(() => 0);
      state.curtime = 0;
    }

    for (let i = 0; i < steps.length; i++) {
      // A step may not hit twice on one input frame, and the opening step may
      // not re-arm while it is still counted as complete.
      if (state.hit[i] || (i === 0 && state.completed[0])) continue;
      if (i > 0 && !state.completed[i - 1]) continue;
      // Steps do cascade within one frame (`~D, DF` both land when the diagonal
      // is pressed), but identical neighbours must not: otherwise a single tap
      // satisfies `F, F` (a run) outright. MUGEN separates them with the step
      // timer, which only advances on the frame *after* a step completes.
      if (i > 0 && state.doneAt[i - 1] === snapshot && sameSignature(steps[i - 1], steps[i])) continue;
      if (i > 0 && sameSignature(steps[i - 1], steps[i]) && state.stepTimers[i - 1] <= 0) continue;
      const step = steps[i];
      if (!step || !this.stepMatches(step, snapshot)) continue;
      state.hit[i] = true;
      state.completed[i] = true;
      state.doneAt[i] = snapshot;
      state.stepTimers[i] = 0;
      // Consume the earlier step so it cannot satisfy anything twice.
      if (i > 0) {
        state.completed[i - 1] = false;
        state.stepTimers[i - 1] = 0;
      }
      if (i === 0) state.curtime = 0;
    }

    const complete = steps.length > 0 && state.completed[steps.length - 1];
    if (complete || state.curtime >= maxTime) {
      if (complete) state.buffer = Math.max(state.buffer, maxBuffer);
      state.completed = steps.map(() => false);
      state.stepTimers = steps.map(() => 0);
      state.curtime = 0;
    }
  }

  /** Engine-provided standby command names (holdfwd, holdup, ...). */
  static isHoldCommand(name: string, snapshot: InputSnapshot): boolean {
    const hold = HOLD_COMMANDS[name.toLowerCase()];
    if (!hold) return name.toLowerCase() === 'holding' ? snapshot.dir !== 'N' : false;
    return snapshot.dir === hold || snapshot.dir.includes(hold);
  }

  /** Position of the frame currently being evaluated. */
  private currentIndex = 0;

  /**
   * Replay the retained history through a machine that was just created.
   *
   * A command machine only exists once a trigger asks about it. If a move's
   * order permits it, the trigger may ask for the first time on the very frame
   * the motion finishes - after the charge frames and the quarter circle have
   * already gone by. Feeding such a machine only the current frame makes every
   * motion built from history unmatchable, which is how a `~30$D, DF, F, x`
   * special could demand a charge it could never observe. Replaying gives the
   * new machine the same past every long-lived machine has seen.
   */
  private replayHistory(state: StepState): void {
    const last = this.history.length - 1;
    for (let i = 0; i < last; i++) {
      const snapshot = this.history[i];
      if (!snapshot) continue;
      // Everything that looks backwards (freshness, charge lengths) reads up to
      // `currentIndex`, so step it forward with the replay rather than leaving
      // it on the live frame - otherwise a charge would see the future.
      this.currentIndex = i;
      this.advance(state, snapshot);
    }
    this.currentIndex = last;
  }

  /**
   * The frame before `snapshot`, or undefined at the start of the buffer.
   *
   * The index is tracked rather than searched: identical consecutive frames
   * (standing still, walking) are equal by value, so `indexOf` would always
   * find the first of them and conclude there was no previous frame.
   */
  private previousFrame(_snapshot: InputSnapshot): InputSnapshot | undefined {
    return this.currentIndex > 0 ? this.history[this.currentIndex - 1] : undefined;
  }

  /**
   * True when the direction first went down on this frame. Diagonals count as
   * pressing their cardinals, matching how the rest of the matcher treats `DF`.
   */
  private pressedDirection(snapshot: InputSnapshot, dir: string): boolean {
    const previous = this.previousFrame(snapshot);
    if (!previous) return true;
    return snapshot.dir === dir && previous.dir !== dir;
  }

  /**
   * True when the direction was already held on the previous frame. With no
   * previous frame there is no evidence of a fresh press, so the step is
   * allowed to start - otherwise a motion captured from its first frame could
   * never begin.
   */
  private wasHeld(snapshot: InputSnapshot, dir: string): boolean {
    const previous = this.previousFrame(snapshot);
    return previous ? previous.dir === dir : true;
  }

  private stepMatches(step: CommandStep, snapshot: InputSnapshot | undefined): boolean {
    if (!snapshot) return false;
    for (const key of step.keys) {
      // A charge (`~30$D`) is only satisfied once the direction has actually
      // been held that long. Without this a single tap of down armed it.
      if (key.chargeTime && !this.heldForLongEnough(key.dir, key.chargeTime)) return false;
      if (!this.keyMatches(key, snapshot, step.keys.length > 1)) return false;
    }
    return true;
  }

  /** Whether `dir` has been held continuously for at least `ticks` frames. */
  private heldForLongEnough(dir: string | null, ticks: number): boolean {
    if (!dir) return false;
    const want = dir.toUpperCase();
    let held = 0;
    // Count back from the frame being evaluated, not from the end of the
    // buffer: during a history replay the frames after `currentIndex` are the
    // future and must not satisfy a charge.
    const end = Math.min(this.currentIndex, this.history.length - 1);
    for (let i = end; i >= 0 && held < ticks; i--) {
      const frame = this.history[i];
      if (!frame) break;
      const frameDir = frame.dir.toUpperCase();
      // A diagonal satisfies its two cardinal directions, matching how the rest
      // of the matcher treats `DF` as both `D` and `F`.
      if (frameDir === want || (want.length === 1 && frameDir.length === 2 && frameDir.includes(want))) held++;
      else break;
    }
    return held >= ticks;
  }

  /**
   * One key of one step. The prefix forms map onto MUGEN's `State()` values:
   *
   *  * bare (`D`) - state 1: the direction is *freshly* pressed this frame.
   *    MUGEN's `State()` normalises a fresh press to 2 for the plain path but
   *    1 for the `$` path, so a hold never satisfies a bare direction.
   *  * `$` / `/`  - `State()` returns the raw hold timer, i.e. pressed this
   *    frame *or held*. That is why KFM's `blocking` is `$F, x`: the counter
   *    stance is meant to come up on a punch pressed while walking forward.
   *  * `~`        - `State()` returns `-Fb` when the key is released, or the
   *    conflict timer when another direction was pressed. Either way it means
   *    "this key did not just go down". Written as `wasHeld` here: the key was
   *    already down on the previous frame (or is absent entirely).
   */
  /**
   * Whether a plain direction step is satisfied on this frame.
   *
   * Two ways, and both matter for telling a fireball from a dragon punch:
   *
   *  1. the direction is freshly pressed, or
   *  2. the direction was already held but the stick has just resolved into it
   *     alone - `DF` becoming `F` as the player rolls through the quarter
   *     circle.
   *
   * What must *not* pass is a diagonal satisfying its own cardinal: `DF` would
   * otherwise complete the `F` step of `D, DF, F, x`, so a `F, D, DF, x`
   * uppercut would fire the fireball instead - which is exactly what happened
   * before this rule existed.
   */
  private cardinalAccepted(snapshot: InputSnapshot, dir: string): boolean {
    return snapshot.dir === dir && snapshot.dir !== (this.previousFrame(snapshot)?.dir ?? 'N');
  }

  private keyMatches(key: CommandKey, snapshot: InputSnapshot, grouped: boolean): boolean {
    if (key.dir) {
      if (key.optional) {
        // `~D`: the direction is not going down now - it was already held.
        if (!this.wasHeld(snapshot, key.dir)) return false;
      } else if (key.hold) {
        // `$F`: a fresh press that tolerates a diagonal (`DF` also presses `F`).
        // It is still a press - holding forward and punching later is a walk,
        // not Kung Fu Man's counter stance.
        if (!directionMatches(snapshot.dir, key.dir)) return false;
        if (directionMatches(this.previousFrame(snapshot)?.dir ?? 'N', key.dir)) return false;
      } else if (snapshot.dir !== key.dir) {
        return false;
      } else if (!this.cardinalAccepted(snapshot, key.dir)) {
        return false;
      }
    }
    for (const button of key.buttons) {
      if (key.optional) {
        const previous = this.previousFrame(snapshot);
        const wasHeld = !!previous && (previous.held.has(button) || previous.pressed.has(button));
        if (!wasHeld) return false;
        continue;
      }
      const held = snapshot.pressed.has(button) || snapshot.held.has(button);
      if (key.hold ? !held : !snapshot.pressed.has(button)) return false;
      if (grouped && key.dir && !directionMatches(snapshot.dir, key.dir)) return false;
    }
    return true;
  }
}

/** True when a raw input direction satisfies a MUGEN direction token. */
export function directionMatches(input: string, token: string): boolean {
  if (token === 'N') return input === 'N';
  // The token has to be part of the input at all: `N` never contains `B`.
  if (!input.includes(token)) return false;
  if (token.length > 1) return input === token;
  if (input.length === 1) return true;
  // A diagonal feeds its two cardinals, but only when the perpendicular
  // direction is *not* held. MUGEN expresses this inside `State()` as
  // `Min(intended, -conflict)`; without it a rolling quarter circle
  // (`D, DF, F`) keeps satisfying the `D` step of a dragon punch
  // (`F, D, DF, x`) and the wrong move comes out.
  const opposites: Record<string, string> = { U: 'D', D: 'U', F: 'B', B: 'F' };
  const perpendicular = opposites[token];
  return !perpendicular || !input.includes(perpendicular);
}


/** Convert a raw 8-way input into MUGEN-relative direction names. */
export function relativeDirection(up: boolean, down: boolean, left: boolean, right: boolean, facing: 1 | -1): string {
  let f = false;
  let b = false;
  if (left) {
    if (facing === -1) f = true;
    else b = true;
  }
  if (right) {
    if (facing === -1) b = true;
    else f = true;
  }
  const vert = up && !down ? 'U' : down && !up ? 'D' : '';
  const horiz = f && !b ? 'F' : b && !f ? 'B' : '';
  if (vert && horiz) return `${vert}${horiz}`;
  if (vert) return vert;
  if (horiz) return horiz;
  return 'N';
}
