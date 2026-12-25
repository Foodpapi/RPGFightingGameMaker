/* =========================================================================
   CadenceV6 — CPU performance and adaptive-resolution helpers
   -------------------------------------------------------------------------
   These utilities measure JavaScript frame time and adjust a requested internal
   resolution. Browser rAF/VRR behavior is reported, not controlled. Canvas2D
   does not expose GPU timestamps, so this is not a GPU profiler.
   ========================================================================= */

import { QUALITY_PRESETS, type CadenceQuality } from './settings';

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
const finite = (value: number, fallback: number): number => Number.isFinite(value) ? value : fallback;

export class FrameBudget {
  readonly budgetMs: number;
  private readonly samples: number[] = [];
  private readonly capacity: number;
  private total = 0;

  constructor(budgetMs = 1000 / 60, capacity = 120) {
    this.budgetMs = Math.max(1, finite(budgetMs, 1000 / 60));
    this.capacity = Math.max(1, Math.floor(finite(capacity, 120)));
  }

  record(frameMs: number): void {
    const value = Math.max(0, finite(frameMs, 0));
    this.samples.push(value);
    this.total += value;
    if (this.samples.length > this.capacity) this.total -= this.samples.shift() ?? 0;
  }

  get count(): number { return this.samples.length; }
  get averageMs(): number { return this.count ? this.total / this.count : 0; }
  get overBudget(): boolean { return this.count > 0 && this.averageMs > this.budgetMs; }

  percentile(percent: number): number {
    if (!this.samples.length) return 0;
    const sorted = [...this.samples].sort((a, b) => a - b);
    const index = clamp(Math.ceil((clamp(percent, 0, 1)) * sorted.length) - 1, 0, sorted.length - 1);
    return sorted[index];
  }

  reset(): void { this.samples.length = 0; this.total = 0; }
}

export interface LatencySample { inputAt: number; processedAt: number; latencyMs: number }

/** Measure the time between an input event timestamp and simulation processing. */
export class LatencyMarkers {
  private readonly samples: LatencySample[] = [];

  record(inputAt: number, processedAt: number): LatencySample {
    const sample = { inputAt, processedAt, latencyMs: Math.max(0, processedAt - inputAt) };
    this.samples.push(sample);
    if (this.samples.length > 120) this.samples.shift();
    return sample;
  }

  get items(): readonly LatencySample[] { return this.samples; }
  get averageMs(): number {
    if (!this.samples.length) return 0;
    return this.samples.reduce((sum, sample) => sum + sample.latencyMs, 0) / this.samples.length;
  }
  clear(): void { this.samples.length = 0; }
}

export interface ProfilerEntry { name: string; totalMs: number; calls: number; lastMs: number }

/** Lightweight CPU-only profiler. GPU counters require platform-specific tools. */
export class Profiler {
  private readonly entries = new Map<string, ProfilerEntry>();
  drawCalls = 0;

  measure<T>(name: string, callback: () => T): T {
    const start = performance.now();
    try {
      return callback();
    } finally {
      const elapsed = Math.max(0, performance.now() - start);
      const entry = this.entries.get(name) ?? { name, totalMs: 0, calls: 0, lastMs: 0 };
      entry.totalMs += elapsed;
      entry.calls++;
      entry.lastMs = elapsed;
      this.entries.set(name, entry);
    }
  }

  countDrawCall(count = 1): void { this.drawCalls += Math.max(0, count); }
  get items(): readonly ProfilerEntry[] { return [...this.entries.values()]; }
  reset(): void { this.entries.clear(); this.drawCalls = 0; }
}

export interface ScaleUpdate {
  scale: number;
  changed: boolean;
  averageFrameMs: number;
}

/**
 * Hysteretic internal-resolution controller. It returns a requested scale; the
 * renderer must resize its own backing canvas and preserve CSS dimensions.
 */
export class AutoScaler {
  private readonly minScale: number;
  private readonly maxScale: number;
  private readonly targetFrameMs: number;
  private average = 0;
  private samples = 0;
  private cooldown = 0;

  constructor(options: { minScale?: number; maxScale?: number; targetFrameMs?: number } = {}) {
    this.minScale = clamp(finite(options.minScale ?? 0.5, 0.5), 0.25, 1);
    this.maxScale = clamp(finite(options.maxScale ?? 1, 1), this.minScale, 1);
    this.targetFrameMs = Math.max(1, finite(options.targetFrameMs ?? 1000 / 60, 1000 / 60));
  }

  update(frameMs: number, currentScale: number, elapsedMs = frameMs): ScaleUpdate {
    const sample = Math.max(0, finite(frameMs, this.targetFrameMs));
    this.average = this.samples === 0 ? sample : this.average * 0.9 + sample * 0.1;
    this.samples++;
    this.cooldown = Math.max(0, this.cooldown - Math.max(0, finite(elapsedMs, 0)));
    const old = clamp(finite(currentScale, 1), this.minScale, this.maxScale);
    let scale = old;
    if (this.cooldown === 0) {
      if (this.average > this.targetFrameMs * 1.15 && old > this.minScale) {
        scale = Math.max(this.minScale, old - 0.1);
        this.cooldown = 500;
      } else if (this.average < this.targetFrameMs * 0.75 && old < this.maxScale) {
        scale = Math.min(this.maxScale, old + 0.05);
        this.cooldown = 1000;
      }
    }
    scale = Math.round(scale * 100) / 100;
    return { scale, changed: scale !== old, averageFrameMs: this.average };
  }

  reset(): void { this.average = 0; this.samples = 0; this.cooldown = 0; }
}

export interface FramePacingSample { timestamp: number; deltaMs: number; jitterMs: number }

/** Measure rAF cadence; it does not claim to override browser VSync. */
export class FramePacingMonitor {
  private previous: number | null = null;
  private readonly deltas: number[] = [];

  record(timestamp: number): FramePacingSample | null {
    if (!Number.isFinite(timestamp)) return null;
    if (this.previous === null) {
      this.previous = timestamp;
      return null;
    }
    const deltaMs = Math.max(0, timestamp - this.previous);
    this.previous = timestamp;
    this.deltas.push(deltaMs);
    if (this.deltas.length > 120) this.deltas.shift();
    const average = this.deltas.reduce((sum, value) => sum + value, 0) / this.deltas.length;
    const jitterMs = this.deltas.reduce((sum, value) => sum + Math.abs(value - average), 0) / this.deltas.length;
    return { timestamp, deltaMs, jitterMs };
  }

  get averageHz(): number {
    if (!this.deltas.length) return 0;
    const average = this.deltas.reduce((sum, value) => sum + value, 0) / this.deltas.length;
    return average > 0 ? 1000 / average : 0;
  }

  get sampleCount(): number { return this.deltas.length; }
  get samples(): readonly number[] { return this.deltas; }
  get jitterMs(): number {
    if (!this.deltas.length) return 0;
    const average = this.deltas.reduce((sum, value) => sum + value, 0) / this.deltas.length;
    return this.deltas.reduce((sum, value) => sum + Math.abs(value - average), 0) / this.deltas.length;
  }

  reset(): void { this.previous = null; this.deltas.length = 0; }
}

export interface DisplayTiming {
  estimatedHz: number;
  jitterMs: number;
  variableRefresh: boolean;
  samples: number;
}

/** Estimate display cadence from rAF timestamps, including possible VRR jitter. */
export async function measureDisplayTiming(
  frames = 30,
  requestFrame: (callback: (time: number) => void) => void = (callback) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(callback);
    else setTimeout(() => callback(performance.now()), 16);
  },
): Promise<DisplayTiming> {
  const monitor = new FramePacingMonitor();
  const count = Math.max(2, Math.floor(finite(frames, 30)));
  await new Promise<void>((resolve) => {
    const next = (time: number): void => {
      monitor.record(time);
      if (monitor.sampleCount >= count) resolve();
      else requestFrame(next);
    };
    requestFrame(next);
  });
  const samples = monitor.samples;
  const min = samples.length ? Math.min(...samples) : 0;
  const max = samples.length ? Math.max(...samples) : 0;
  return {
    estimatedHz: monitor.averageHz,
    jitterMs: monitor.jitterMs,
    variableRefresh: samples.length > 2 && max - min > Math.max(2, min * 0.15),
    samples: samples.length,
  };
}

export const qualityPresets = QUALITY_PRESETS;
export function presetForQuality(quality: CadenceQuality) { return QUALITY_PRESETS[quality]; }
