/* =========================================================================
   CadenceV6 — CPU particles, soft blending and 2D fracture
   -------------------------------------------------------------------------
   Canvas2D has no compute shader path here, so this is a bounded, deterministic
   CPU particle simulator. It supports additive/screen/multiply blending,
   alpha-test, lifetime fade, sprite-sheet wisps and chunk-shatter effects.
   It is intentionally not labelled GPU particles or a rigid-body solver.
   ========================================================================= */

export type ParticleBlend = 'normal' | 'add' | 'screen' | 'multiply' | 'alpha-test';

export interface ParticleOptions {
  x: number;
  y: number;
  vx?: number;
  vy?: number;
  life?: number;
  size?: number;
  color?: string;
  gravity?: number;
  drag?: number;
  rotation?: number;
  spin?: number;
  blend?: ParticleBlend;
  alphaTest?: number;
  soft?: boolean;
  kind?: 'spark' | 'dust' | 'chunk' | 'wisp';
}

export interface Particle extends Required<Omit<ParticleOptions, 'color' | 'kind'>> {
  color: string;
  kind: 'spark' | 'dust' | 'chunk' | 'wisp';
  age: number;
  dead: boolean;
}

export interface ParticleSystemOptions {
  maxParticles?: number;
  seed?: number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));

export class ParticleSystem {
  readonly maxParticles: number;
  private particles: Particle[] = [];
  private random: () => number;

  constructor(options: ParticleSystemOptions = {}) {
    this.maxParticles = Math.max(1, Math.floor(options.maxParticles ?? 512));
    this.random = mulberry32(options.seed ?? 0xcad3e);
  }

  get count(): number { return this.particles.length; }
  get items(): readonly Particle[] { return this.particles; }

  clear(): void { this.particles = []; }

  spawn(options: ParticleOptions): Particle | null {
    if (this.particles.length >= this.maxParticles) return null;
    const life = Math.max(0.01, options.life ?? 0.6);
    const particle: Particle = {
      x: options.x,
      y: options.y,
      vx: options.vx ?? 0,
      vy: options.vy ?? 0,
      life,
      size: Math.max(0.1, options.size ?? 4),
      color: options.color ?? '#ffffff',
      gravity: options.gravity ?? 0,
      drag: options.drag ?? 0,
      rotation: options.rotation ?? 0,
      spin: options.spin ?? 0,
      blend: options.blend ?? 'normal',
      alphaTest: clamp(options.alphaTest ?? 0, 0, 1),
      soft: options.soft ?? true,
      kind: options.kind ?? 'spark',
      age: 0,
      dead: false,
    };
    this.particles.push(particle);
    return particle;
  }

  /** Spawn a bounded burst with deterministic random directions. */
  burst(
    x: number, y: number, count: number,
    options: Partial<Omit<ParticleOptions, 'x' | 'y'>> & { speed?: number; spread?: number } = {},
  ): number {
    const n = Math.max(0, Math.min(count, this.maxParticles - this.particles.length));
    const speed = options.speed ?? 100;
    const spread = options.spread ?? Math.PI * 2;
    for (let i = 0; i < n; i++) {
      const angle = (options.rotation ?? 0) + (this.random() - 0.5) * spread;
      const velocity = speed * (0.35 + this.random() * 0.65);
      this.spawn({
        ...options,
        x: x + (this.random() - 0.5) * 8,
        y: y + (this.random() - 0.5) * 8,
        vx: Math.cos(angle) * velocity,
        vy: Math.sin(angle) * velocity,
        life: (options.life ?? 0.6) * (0.65 + this.random() * 0.5),
        size: (options.size ?? 4) * (0.65 + this.random() * 0.7),
        rotation: this.random() * Math.PI * 2,
        spin: (this.random() - 0.5) * 8,
      });
    }
    return n;
  }

  /** Fracture into simple animated chunks. This is deliberately not rigid-body dynamics. */
  shatter(x: number, y: number, count = 12, options: Partial<Omit<ParticleOptions, 'x' | 'y'>> & { speed?: number } = {}): number {
    return this.burst(x, y, count, {
      ...options,
      kind: 'chunk',
      speed: options.speed ?? 180,
      life: options.life ?? 1.1,
      size: options.size ?? 7,
      gravity: options.gravity ?? 420,
      drag: options.drag ?? 0.4,
      blend: options.blend ?? 'normal',
      soft: false,
    });
  }

  /** A few sprite-sheet/particle wisps for hair, cloth and magic trails. */
  wisps(x: number, y: number, count = 5, options: Partial<Omit<ParticleOptions, 'x' | 'y'>> & { speed?: number } = {}): number {
    return this.burst(x, y, count, {
      ...options,
      kind: 'wisp',
      speed: options.speed ?? 35,
      life: options.life ?? 0.8,
      size: options.size ?? 3,
      gravity: options.gravity ?? -20,
      drag: options.drag ?? 0.8,
      blend: options.blend ?? 'add',
      soft: true,
    });
  }

  update(dt: number): void {
    // Integrate in bounded substeps so a long frame does not slow particle
    // lifetimes or make gravity/drag depend on the caller's frame rate.
    const total = Number.isFinite(dt) ? Math.max(0, dt) : 0;
    // Bound the work for pathological input while retaining ordinary fixed-tick
    // substeps. Normal frames use at most 0.1 seconds per step.
    const steps = total > 0 ? Math.min(1000, Math.max(1, Math.ceil(total / 0.1))) : 0;
    const step = steps > 0 ? total / steps : 0;
    for (let iteration = 0; iteration < steps; iteration++) {
      for (const p of this.particles) {
        if (p.dead) continue;
        p.age += step;
        if (p.age >= p.life) {
          p.dead = true;
          continue;
        }
        const damping = Math.exp(-p.drag * step);
        p.vx *= damping;
        p.vy = p.vy * damping + p.gravity * step;
        p.x += p.vx * step;
        p.y += p.vy * step;
        p.rotation += p.spin * step;
      }
    }
    this.particles = this.particles.filter((p) => !p.dead);
  }

  draw(ctx: CanvasRenderingContext2D, camera: { x?: number; y?: number; zoom?: number } = {}): void {
    const camX = camera.x ?? 0;
    const camY = camera.y ?? 0;
    const zoom = camera.zoom ?? 1;
    for (const p of this.particles) {
      const remaining = 1 - p.age / p.life;
      let alpha = p.soft ? clamp(remaining * 1.4, 0, 1) : 1;
      if (p.alphaTest > 0 && alpha < p.alphaTest) continue;
      if (alpha <= 0) continue;
      const x = (p.x - camX) * zoom;
      const y = (p.y - camY) * zoom;
      const size = p.size * zoom;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.globalCompositeOperation = p.blend === 'add' ? 'lighter'
        : p.blend === 'screen' ? 'screen'
          : p.blend === 'multiply' ? 'multiply' : 'source-over';
      ctx.fillStyle = p.color;
      ctx.translate(x, y);
      ctx.rotate(p.rotation);
      if (p.kind === 'chunk') {
        ctx.fillRect(-size / 2, -size / 3, size, size * 0.66);
        ctx.strokeStyle = 'rgba(0,0,0,0.25)';
        ctx.lineWidth = Math.max(1, size * 0.08);
        ctx.strokeRect(-size / 2, -size / 3, size, size * 0.66);
      } else if (p.kind === 'dust') {
        ctx.beginPath();
        ctx.ellipse(0, 0, size * 1.4, size * 0.55, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'wisp') {
        ctx.beginPath();
        ctx.arc(0, 0, size, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }
}

/** Blend-mode mapping shared by sprite/effect authors. */
export function canvasBlendMode(blend: ParticleBlend): GlobalCompositeOperation {
  return blend === 'add' ? 'lighter'
    : blend === 'screen' ? 'screen'
      : blend === 'multiply' ? 'multiply' : 'source-over';
}

/** Alpha-test helper for sprite sheets and texture-shell-style effects. */
export function alphaTestPass(alpha: number, threshold: number): boolean {
  return alpha >= clamp(threshold, 0, 1);
}
