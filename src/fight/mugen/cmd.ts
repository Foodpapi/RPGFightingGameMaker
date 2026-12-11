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

/** One frame of a motion: an optional direction plus buttons pressed together. */
export interface CommandStep {
  dir: string | null;
  buttons: string[];
}

function parseStepString(step: string): CommandStep | null {
  const parts = step.split('+').map((part) => part.trim()).filter(Boolean);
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
    if (DIRECTIONS.has(upper)) {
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
  let token = raw.trim();
  if (!token) return null;
  if (token === '+') return null;
  // Modifiers: ~ (optional), / (held direction), $ (release), < > ^ (state
  // charge/timing hints). They affect matching leniency, not the tokens.
  token = token.replace(/[~\/$<>^]/g, '');
  token = token.replace(/^(PRESS|HOLD|RELEASE)/i, '').trim();
  if (!token) return null;
  const step = parseStepString(token);
  if (!step) return null;
  return [step.dir, ...step.buttons].filter(Boolean).join('+');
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
export class CommandMatcher {
  history: InputSnapshot[] = [];
  private maxHistory = 60;
  private consumed = new Map<string, number>();
  private frame = 0;

  push(snapshot: InputSnapshot) {
    this.history.push(snapshot);
    if (this.history.length > this.maxHistory) this.history.shift();
    this.frame++;
    if (this.consumed.size > 300) {
      for (const [key, value] of this.consumed) if (this.frame - value > 120) this.consumed.delete(key);
    }
  }

  clear() {
    this.history = [];
    this.consumed.clear();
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
    const consumedKey = `${name}`;
    const lastConsumed = this.consumed.get(consumedKey);
    // A command cannot trigger twice within the same input buffer window.
    if (lastConsumed !== undefined && this.frame - lastConsumed < 2) return false;
    const hold = HOLD_COMMANDS[name.toLowerCase()];
    if (hold) {
      const dir = this.getCurrent().dir;
      return dir === hold || dir.includes(hold);
    }
    for (const alt of command.alternatives) {
      if (this.matchAlternative(alt, Math.max(2, command.time), command.bufferTime)) {
        this.consumed.set(consumedKey, this.frame);
        return true;
      }
    }
    return false;
  }

  /** Engine-provided standby command names (holdfwd, holdup, ...). */
  static isHoldCommand(name: string, snapshot: InputSnapshot): boolean {
    const hold = HOLD_COMMANDS[name.toLowerCase()];
    if (!hold) return name.toLowerCase() === 'holding' ? snapshot.dir !== 'N' : false;
    return snapshot.dir === hold || snapshot.dir.includes(hold);
  }

  private matchAlternative(tokens: string[], timeWindow: number, bufferTime: number): boolean {
    if (tokens.length === 0) return false;
    const window = Math.max(timeWindow, 2) + Math.max(1, bufferTime);
    let idx = this.history.length - 1;
    if (idx < 0) return false;

    for (let t = tokens.length - 1; t >= 0; t--) {
      const step = parseStepString(tokens[t]);
      if (!step) return false;
      const previous = t < tokens.length - 1 ? parseStepString(tokens[t + 1]) : null;
      // A repeated direction (`F, F` in a run command) is a double tap: the
      // direction must be released between the two presses. Without this
      // check simply holding forward satisfied `F, F`, so every character ran
      // instead of walking.
      const isDoubleTap = !!previous
        && previous.buttons.length === 0
        && step.buttons.length === 0
        && !!step.dir
        && previous.dir === step.dir;
      let found = -1;
      let i = idx;
      let earliest = Math.max(0, idx - window);
      if (isDoubleTap) {
        // Skip the frames still holding the direction, then the released gap.
        while (i >= earliest && this.stepMatches(step, this.history[i])) i--;
        const gapEnd = i;
        while (i >= earliest && !this.stepMatches(step, this.history[i])) i--;
        if (i >= earliest && this.stepMatches(step, this.history[i]) && gapEnd < idx) found = i;
      } else {
        for (; i >= earliest; i--) {
          if (this.stepMatches(step, this.history[i])) {
            found = i;
            break;
          }
        }
      }
      if (found < 0) return false;
      idx = found - 1;
      earliest = Math.max(0, found - window);
      void earliest;
    }
    return true;
  }

  private stepMatches(step: CommandStep, snapshot: InputSnapshot | undefined): boolean {
    if (!snapshot) return false;
    for (const button of step.buttons) {
      // A step must be freshly pressed for button steps...
      if (step.dir) {
        if (!snapshot.pressed.has(button) && !snapshot.held.has(button)) return false;
      } else if (!snapshot.pressed.has(button)) {
        return false;
      }
    }
    if (!step.dir) return true;
    return directionMatches(snapshot.dir, step.dir);
  }
}

/** True when a raw input direction satisfies a MUGEN direction token. */
export function directionMatches(input: string, token: string): boolean {
  if (token === input) return true;
  if (token === 'N') return input === 'N';
  // A diagonal input satisfies its two cardinal components (e.g. DF feeds D and F).
  if (token.length === 1) return input.includes(token);
  // Require the exact diagonal for diagonal tokens.
  return false;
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
