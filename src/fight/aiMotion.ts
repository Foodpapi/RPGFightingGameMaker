/* =========================================================================
   AI motion planner.

   A MUGEN command is a sequence like `~D, DF, F, x`. Historically the engine's
   AI did not perform those motions at all: it set a per-frame override so
   `Command = "QCF_x"` returned true directly. That works for a character whose
   every move is gated only on `Command`, but it skips the input matcher, so
   anything built on real input state (`command` history, charge buffers,
   `MoveContact` on a genuine motion) never sees it. It also cannot be observed:
   a trace shows a special firing with no preceding button press.

   This module turns a parsed command into the frame-by-frame input a human would
   produce, so the AI genuinely plays the game's movelist:

     - quarter circles and dragon punches walk the direction path one frame per
       step, holding each diagonal long enough to be seen,
     - charges hold the first direction for its `~30$D` duration before
       continuing (the matcher enforces that duration, so a wish faster than the
       charge is simply dropped),
     - button chords (`x+y`) are pressed together, like a human hitting both,
     - `time` frames remain available for lenient commands.

   The planner is deliberately dumb and deterministic: it emits a list of frames
   and the caller feeds them one per tick. Nothing here reads global state, so
   the whole thing is unit-testable. */

import { ParsedCommand, parseCommandKey } from './mugen/cmd';

/** One frame of AI input, already expressed in the fighter's own facing. */
export interface MotionFrame {
  /** Relative direction: `N`, `F`, `B`, `D`, `DF`, ... (already facing-relative). */
  dir: string;
  /** Buttons physically down this frame. */
  buttons: string[];
}

/** How a planned motion came out, for diagnostics and tests. */
export interface MotionPlan {
  command: string;
  frames: MotionFrame[];
  /** True when the motion needs a charge and the plan includes it. */
  charged: boolean;
  /** Why no plan was produced, when `frames` is empty. */
  reason?: string;
}

/** Face-relative direction -> the cardinal directions it expresses. */
const DIRECTION_PARTS: Record<string, string[]> = {
  N: [],
  F: ['F'],
  B: ['B'],
  U: ['U'],
  D: ['D'],
  UF: ['U', 'F'],
  UB: ['U', 'B'],
  DF: ['D', 'F'],
  DB: ['D', 'B'],
};

/** Inverse: a set of held cardinals -> the direction string MUGEN would report. */
function partsToDir(parts: Set<string>): string {
  const horiz = parts.has('F') ? 'F' : parts.has('B') ? 'B' : '';
  const vert = parts.has('U') ? 'U' : parts.has('D') ? 'D' : '';
  return `${vert}${horiz}` || 'N';
}

/**
 * Build the shortest input path from `from` to `to` in single-direction steps.
 * MUGEN's matcher wants the movement to actually happen, so `N -> DF` is walked
 * as `N, D, DF` (or `N, F, DF`) rather than jumped.
 */
function pathBetween(from: string, to: string): string[] {
  const start = new Set(DIRECTION_PARTS[from] ?? []);
  const end = new Set(DIRECTION_PARTS[to] ?? []);
  const path: string[] = [];
  const current = new Set(start);
  const all = ['U', 'D', 'F', 'B'];
  // Drop what is leaving first, then add what is arriving, so a `D -> F` slide
  // passes through `DF` the way a rolling thumb does.
  for (const part of all) {
    if (current.has(part) && !end.has(part)) {
      current.delete(part);
      path.push(partsToDir(current));
    }
  }
  for (const part of all) {
    if (!current.has(part) && end.has(part)) {
      current.add(part);
      path.push(partsToDir(current));
    }
  }
  return path;
}

/** Extra frames a diagonal is held so the matcher definitely observes it. */
const STEP_HOLD = 1;

/**
 * Turn one parsed command into a frame plan.
 *
 * `allowed` is the set of button names the fighter actually has bound; MUGEN
 * characters sometimes declare `x` where only `a` exists, and pressing a button
 * that is not bound would fire nothing.
 */
export function planMotion(command: ParsedCommand, allowed: Set<string>): MotionPlan {
  const label = command.name;
  const alternatives = command.alternatives.filter((alt) => alt.length > 0);
  if (alternatives.length === 0) return { command: label, frames: [], charged: false, reason: 'no motion' };

  // Prefer the shortest alternative that only needs buttons we have. A human
  // picks the input they can actually do, and the shortest motion is both
  // easiest to perform and least likely to be eaten by the command window.
  let best: { steps: NonNullable<ReturnType<typeof parseCommandKey>>[]; charge: number } | null = null;
  for (const alt of alternatives) {
    const keys = alt.map((token) => parseCommandKey(token)).filter((key): key is NonNullable<ReturnType<typeof parseCommandKey>> => key !== null);
    if (keys.length === 0) continue;
    const buttons = keys.flatMap((key) => key.buttons);
    if (buttons.some((button) => !allowed.has(button))) continue;
    const charge = Math.max(0, ...keys.map((key) => key.chargeTime ?? 0));
    if (!best || keys.length < best.steps.length) best = { steps: keys, charge };
  }
  if (!best) return { command: label, frames: [], charged: false, reason: 'no usable alternative' };

  const { steps, charge } = best;
  const frames: MotionFrame[] = [];
  let currentDir = 'N';
  let heldButtons: string[] = [];

  const press = (dir: string, buttons: string[]): void => {
    frames.push({ dir, buttons: [...buttons] });
    currentDir = dir;
    heldButtons = buttons;
  };

  for (let index = 0; index < steps.length; index++) {
    const step = steps[index];
    const dir = (step.dir ?? 'N').toUpperCase();
    const buttons = step.buttons;
    const isLast = index === steps.length - 1;

    // Charge first: a `~30$D` step means "hold D for 30 frames somewhere before
    // this point in the motion".
    const needsCharge = step.chargeTime ?? 0;
    if (needsCharge > 0) {
      const chargeDir = pathBetween(currentDir, dir);
      // Walk to the charged direction, then sit on it.
      for (const leg of chargeDir) press(leg, heldButtons);
      for (let tick = 0; tick < needsCharge; tick++) press(dir, heldButtons);
      // The motion continues from here, so this step is satisfied.
      continue;
    }

    if (buttons.length > 0) {
      // A button step: get to the direction in as many frames as it takes, but
      // press the buttons on the frame that arrives.
      const legs = pathBetween(currentDir, dir);
      for (let i = 0; i < legs.length - 1; i++) press(legs[i], heldButtons);
      press(legs.length > 0 ? legs[legs.length - 1] : dir, buttons);
      if (isLast) continue;
      // Release the buttons before the next step; MUGEN needs a fresh press.
      press(dir, []);
      continue;
    }

    const legs = pathBetween(currentDir, dir);
    for (const leg of legs) {
      press(leg, heldButtons);
      for (let hold = 0; hold < STEP_HOLD; hold++) press(leg, heldButtons);
    }
    if (legs.length === 0) {
      // Same direction as before: hold it one more frame so the `,` separator is
      // observable (a `F, F` run needs two distinct presses).
      press(dir, heldButtons);
      press('N', heldButtons);
    }
  }

  return { command: label, frames, charged: charge > 0 };
}

/**
 * Which buttons a fighter can actually press: the union of every button named by
 * its command list, plus the six standard MUGEN buttons.
 */
export function availableButtons(commands: ParsedCommand[]): Set<string> {
  const buttons = new Set<string>(['x', 'y', 'z', 'a', 'b', 'c']);
  for (const command of commands) {
    for (const alt of command.alternatives) {
      for (const token of alt) {
        const key = parseCommandKey(token);
        for (const button of key?.buttons ?? []) buttons.add(button);
      }
    }
  }
  return buttons;
}

/**
 * How many frames a plan should be given. A command with `time` frames is
 * allowed that long; otherwise the plan is played out at one frame per step,
 * which is the fastest a human could do it.
 */
export function planBudget(command: ParsedCommand, plan: MotionPlan): number {
  return Math.max(plan.frames.length, command.time > 0 ? command.time : plan.frames.length);
}
