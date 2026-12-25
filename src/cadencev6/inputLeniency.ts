/* =========================================================================
   CadenceV6 — Coyote time, input buffering and motion leniency
   -------------------------------------------------------------------------
   Frame-based and DOM-free. The fight engine's MUGEN CommandMatcher already
   has its own command history; this module supplies the same feel controls to
   platformer-style scenes and a reusable fight-button buffer.
   ========================================================================= */

export interface LeniencyConfig {
  coyoteFrames: number;
  bufferFrames: number;
  directionLeniencyFrames: number;
  motionSlackFrames: number;
}

export const DEFAULT_LENIENCY: LeniencyConfig = {
  coyoteFrames: 6,
  bufferFrames: 8,
  directionLeniencyFrames: 4,
  motionSlackFrames: 6,
};

export interface InputEvent {
  action: string;
  frame: number;
}

const normalize = (value: number, fallback: number): number =>
  Number.isFinite(value) ? Math.max(0, Math.round(value)) : fallback;

export class InputLeniency {
  cfg: LeniencyConfig;
  private lastGroundedFrame = -Infinity;
  private grounded = false;
  private bufferedJumpFrame = -Infinity;
  private jumpConsumedAt = -Infinity;
  private readonly buffered = new Map<string, number>();

  constructor(cfg: Partial<LeniencyConfig> = {}) {
    this.cfg = {
      coyoteFrames: normalize(cfg.coyoteFrames ?? DEFAULT_LENIENCY.coyoteFrames, DEFAULT_LENIENCY.coyoteFrames),
      bufferFrames: normalize(cfg.bufferFrames ?? DEFAULT_LENIENCY.bufferFrames, DEFAULT_LENIENCY.bufferFrames),
      directionLeniencyFrames: normalize(cfg.directionLeniencyFrames ?? DEFAULT_LENIENCY.directionLeniencyFrames, DEFAULT_LENIENCY.directionLeniencyFrames),
      motionSlackFrames: normalize(cfg.motionSlackFrames ?? DEFAULT_LENIENCY.motionSlackFrames, DEFAULT_LENIENCY.motionSlackFrames),
    };
  }

  setGrounded(frame: number, grounded: boolean): void {
    if (grounded) this.lastGroundedFrame = frame;
    this.grounded = grounded;
  }

  pressJump(frame: number): void {
    this.press('jump', frame);
  }

  press(action: string, frame: number): void {
    this.buffered.set(action, frame);
    if (action === 'jump') this.bufferedJumpFrame = frame;
  }

  /** A fresh press, a buffered press, or a press made during coyote time. */
  consumeJump(frame: number): boolean {
    if (this.jumpConsumedAt === frame) return false;
    const pressed = this.bufferedJumpFrame >= 0 && frame >= this.bufferedJumpFrame
      && frame - this.bufferedJumpFrame <= this.cfg.bufferFrames;
    const coyote = !this.grounded && this.lastGroundedFrame >= 0
      && frame - this.lastGroundedFrame <= this.cfg.coyoteFrames;
    if (!pressed || (!this.grounded && !coyote)) return false;
    this.jumpConsumedAt = frame;
    this.bufferedJumpFrame = -Infinity;
    this.buffered.delete('jump');
    return true;
  }

  /** Consume any buffered action once, within its buffer window. */
  consume(action: string, frame: number): boolean {
    const pressedAt = this.buffered.get(action);
    if (pressedAt === undefined || frame - pressedAt > this.cfg.bufferFrames || frame < pressedAt) return false;
    this.buffered.delete(action);
    return true;
  }

  clear(): void {
    this.buffered.clear();
    this.bufferedJumpFrame = -Infinity;
    this.jumpConsumedAt = -Infinity;
  }
}

export interface DirectionEntry {
  dir: string;
  frame: number;
}

const DIRECTION_ALIASES: Record<string, string> = {
  n: 'neutral', neutral: 'neutral',
  u: 'up', up: 'up', d: 'down', down: 'down',
  l: 'left', left: 'left', r: 'right', right: 'right',
  uf: 'up-forward', 'up-forward': 'up-forward',
  ub: 'up-back', 'up-back': 'up-back',
  df: 'down-forward', 'down-forward': 'down-forward',
  db: 'down-back', 'down-back': 'down-back',
};

function canonicalDirection(dir: string): string {
  const key = dir.trim().toLowerCase().replace(/_/g, '-').replace(/\s+/g, '-');
  return DIRECTION_ALIASES[key] ?? key;
}

/** Rolling direction history with ordered-motion matching and timing slack. */
export class MotionBuffer {
  private dirs: DirectionEntry[] = [];
  cfg: LeniencyConfig;

  constructor(cfg: Partial<LeniencyConfig> = {}) {
    this.cfg = { ...DEFAULT_LENIENCY, ...cfg };
  }

  push(dir: string, frame: number): void {
    const canonical = canonicalDirection(dir);
    if (canonical === 'neutral') return;
    const previous = this.dirs[this.dirs.length - 1];
    // Do not let a held direction create an infinite sequence of identical
    // steps. A new press is still useful when it follows another direction.
    if (previous?.dir === canonical && previous.frame === frame) return;
    this.dirs.push({ dir: canonical, frame });
    const cutoff = frame - Math.max(60, this.cfg.directionLeniencyFrames + 30);
    while (this.dirs.length && this.dirs[0].frame < cutoff) this.dirs.shift();
  }

  recentEntries(windowFrames: number, frame: number): DirectionEntry[] {
    return this.dirs.filter((entry) => entry.frame <= frame && frame - entry.frame <= windowFrames);
  }

  recent(windowFrames: number, frame: number): string[] {
    return this.recentEntries(windowFrames, frame).map((entry) => entry.dir);
  }

  /**
   * Match an ordered pattern (for example down, down-forward, forward).
   * Irrelevant directions are ignored; a step may be separated by at most
   * `motionSlackFrames` plus the normal command window. Matching is backtracked
   * so a loose motion cannot accidentally skip a required direction.
   */
  matches(pattern: string[], frame: number, windowFrames = 18): boolean {
    if (pattern.length === 0) return true;
    const wanted = pattern.map(canonicalDirection);
    const sequence = this.recentEntries(windowFrames, frame);
    const maxGap = Math.max(1, this.cfg.motionSlackFrames + 12);
    // dp[i] = earliest pattern index reachable after consuming sequence[i].
    // Keeping the last matching frame per state makes the gap check explicit.
    let reachable = new Map<number, number>();
    reachable.set(0, -Infinity);
    for (const entry of sequence) {
      const next = new Map(reachable);
      for (const [index, previousFrame] of reachable) {
        if (index >= wanted.length || entry.dir !== wanted[index]) continue;
        if (index > 0 && entry.frame - previousFrame > maxGap) continue;
        // Later states dominate earlier ones for a forward gap constraint.
        // Copy the map first so one direction cannot satisfy two pattern steps.
        next.set(index + 1, entry.frame);
      }
      reachable = next;
    }
    return reachable.has(wanted.length);
  }

  clear(): void { this.dirs = []; }
}
