import { FighterCommand } from '../../data/types';
import { parseIni, readInt } from './ini';

/* MUGEN .cmd command reader and an input-sequence matcher. */

export interface ParsedCommand extends FighterCommand {
  alternatives: string[][];
}

const DIRS = new Set(['U', 'D', 'B', 'F', 'UF', 'UB', 'DF', 'DB']);
const BUTTONS = new Set(['x', 'y', 'z', 'a', 'b', 'c']);

function normalizeToken(raw: string): string[] {
  let token = raw.trim();
  if (!token) return [];
  // Strip MUGEN modifiers while recording semantics separately.
  token = token.replace(/[~\/$<>+^]/g, '');
  // "start/end" qualifiers and conjunction operators
  token = token.replace(/^(PRESS|HOLD|RELEASE)/i, '');
  if (DIRS.has(token.toUpperCase())) return [token.toUpperCase()];
  const lower = token.toLowerCase();
  if (BUTTONS.has(lower)) return [lower];
  if (/^[xXyYzZaAbBcC](\+[xXyYzZaAbBcC])+$/.test(token)) {
    return token.split('+').map((t) => t.toLowerCase());
  }
  // Simultanous direction+button e.g. "DF+x" - split into two tokens.
  if (token.includes('+')) {
    return token.split('+').flatMap((part) => normalizeToken(part));
  }
  return [];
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
        .map((t) => normalizeToken(t))
        .filter((t) => t.length > 0)
        .flat();
      if (tokens.length > 0) alternatives.push(tokens);
    }
    if (alternatives.length === 0) {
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
    if (lastConsumed !== undefined && this.frame - lastConsumed < 2) return false;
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
    const lower = name.toLowerCase();
    const dir = snapshot.dir;
    switch (lower) {
      case 'holdfwd': return dir.includes('F');
      case 'holdback': return dir.includes('B');
      case 'holdup': return dir.includes('U');
      case 'holddown': return dir.includes('D');
      case 'holdfwdback': return dir.includes('F') || dir.includes('B');
      case 'holding': return dir !== 'N';
      default: return false;
    }
  }

  private matchAlternative(tokens: string[], timeWindow: number, bufferTime: number): boolean {
    if (tokens.length === 0) return false;
    let idx = this.history.length - 1;
    if (idx < 0) return false;
    const earliest = Math.max(0, idx - Math.max(timeWindow, 2) - Math.max(1, bufferTime));
    let foundButton = false;
    for (let t = tokens.length - 1; t >= 0; t--) {
      const token = tokens[t];
      if (BUTTONS.has(token)) {
        let found = -1;
        for (let i = idx; i >= earliest; i--) {
          if (this.history[i]?.pressed.has(token)) { found = i; break; }
        }
        if (found < 0) return false;
        foundButton = true;
        idx = found - 1;
      } else {
        let found = -1;
        for (let i = idx; i >= earliest; i--) {
          if (this.directionMatches(this.history[i]?.dir ?? 'N', token)) { found = i; break; }
        }
        if (found < 0) return false;
        idx = found - 1;
      }
    }
    void foundButton;
    return true;
  }

  private directionMatches(input: string, token: string): boolean {
    if (token === input) return true;
    // A diagonal input satisfies the cardinal components (D or F).
    if (token.length === 1) return input.includes(token);
    // Allow F to satisfy DF? MUGEN requires the diagonal, be strict for
    // diagonals but allow neutral-plus direction combos.
    return input === token;
  }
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
