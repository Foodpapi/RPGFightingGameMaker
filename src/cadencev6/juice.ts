/* =========================================================================
   CadenceV6 — Hit stop, trauma shake and 2D motion-blur helpers
   -------------------------------------------------------------------------
   The fight engine already owns MUGEN hitstop/EnvShake. These small helpers
   are for other scenes and for deterministic tests; they do not replace the
   engine's combat timing.
   ========================================================================= */

export class HitStopController {
  private remaining = 0;

  get active(): boolean { return this.remaining > 0; }
  get frames(): number { return this.remaining; }

  trigger(frames: number): void {
    this.remaining = Math.max(this.remaining, Math.max(0, Math.round(frames)));
  }

  /** Call once per simulation tick. Returns true while simulation is frozen. */
  tick(): boolean {
    if (this.remaining <= 0) return false;
    this.remaining--;
    return true;
  }

  clear(): void { this.remaining = 0; }
}

export interface ShakeOptions {
  frequency?: number;
  decay?: number;
}

/** Trauma-based shake with squared falloff and a deterministic sine phase. */
export class TraumaShake {
  private trauma = 0;
  private time = 0;
  private readonly frequency: number;
  private readonly decay: number;

  constructor(options: ShakeOptions = {}) {
    this.frequency = options.frequency ?? 24;
    this.decay = options.decay ?? 1.8;
  }

  add(amount: number): void { this.trauma = Math.min(1, this.trauma + Math.max(0, amount)); }

  offset(dt: number, maxOffset = 12): { x: number; y: number } {
    this.time += Math.max(0, dt);
    this.trauma = Math.max(0, this.trauma - this.decay * Math.max(0, dt));
    const strength = this.trauma * this.trauma * maxOffset;
    return {
      x: Math.sin(this.time * this.frequency) * strength,
      y: Math.cos(this.time * this.frequency * 1.37) * strength * 0.7,
    };
  }

  clear(): void { this.trauma = 0; this.time = 0; }
}

/** Directional offsets for a cheap Canvas2D motion-blur pass. */
export function motionBlurOffsets(
  velocity: { x: number; y: number }, strength: number, copies = 3,
): { x: number; y: number; alpha: number }[] {
  const count = Math.max(1, Math.min(8, Math.round(copies)));
  const amount = Math.max(0, Math.min(1, strength));
  const out: { x: number; y: number; alpha: number }[] = [];
  for (let i = count; i >= 1; i--) {
    const t = i / (count + 1);
    out.push({ x: -velocity.x * t * amount, y: -velocity.y * t * amount, alpha: amount * 0.16 * (1 - t * 0.35) });
  }
  return out;
}
