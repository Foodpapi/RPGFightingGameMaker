import { describe, expect, it } from 'vitest';

import {
  DEFAULT_CADENCE_SETTINGS,
  normalizeCadenceSettings,
  withQualityPreset,
} from '../src/cadencev6/settings';
import {
  acesFilmic,
  edgeAwareUpscale,
  gradePixel,
  linearToSrgb,
  srgbToLinear,
  wrapCoordinate,
} from '../src/cadencev6/postfx';
import {
  metaballField,
  sdCircle,
  sdSmoothUnion,
  sdBoxPoint,
  sampleHeightfield,
} from '../src/cadencev6/sdf';
import { ParticleSystem } from '../src/cadencev6/particles';
import {
  blendPoses,
  solveFABRIK,
  StateMachine,
} from '../src/cadencev6/rig';
import { InputLeniency, MotionBuffer } from '../src/cadencev6/inputLeniency';
import {
  attenuationFor,
  occlusionCutoff,
  synthesizeImpulseResponse,
} from '../src/cadencev6/spatialAudio';
import {
  containsRect,
  intersects,
  visibleTileRange,
  worldToScreen,
} from '../src/cadencev6/culling';
import { TileStreamingManager } from '../src/cadencev6/streaming';
import {
  AutoScaler,
  FrameBudget,
  FramePacingMonitor,
  LatencyMarkers,
  measureDisplayTiming,
} from '../src/cadencev6/performance';
import {
  AMBIGUOUS_TERMS,
  CANONICAL_FEATURES,
  capabilitySummary,
  featureForTerm,
} from '../src/cadencev6/capabilityMatrix';

 describe('CadenceV6 settings', () => {
  it('normalizes damaged and old project values without producing invalid sizes', () => {
    const settings = normalizeCadenceSettings({
      quality: 'low',
      exposure: Number.NaN,
      fogDensity: 0.5,
      particles: 'yes' as unknown as boolean,
    });
    expect(settings.resolutionScale).toBe(0.6);
    expect(settings.exposure).toBe(1);
    expect(settings.fogDensity).toBe(0.5);
    expect(settings.particles).toBe(false);
    expect(settings.inputBufferFrames).toBe(DEFAULT_CADENCE_SETTINGS.inputBufferFrames);
    const reserved = normalizeCadenceSettings({
      adaptiveResolution: true, particles: true, inputBufferFrames: 8,
      spatialAudio: true, haptics: true, culling: true, streaming: true,
      showPerformance: true,
    });
    expect(reserved).toMatchObject({
      adaptiveResolution: false, particles: false, inputBufferFrames: 0,
      spatialAudio: false, haptics: false, culling: false, streaming: false,
      showPerformance: false,
    });
    expect(normalizeCadenceSettings({ resolutionScale: 99 }).resolutionScale).toBe(1);
  });

  it('keeps explicit low-quality overrides and applies presets predictably', () => {
    const low = normalizeCadenceSettings({ quality: 'low', fogDensity: 0.4 });
    expect(low.fogDensity).toBe(0.4);
    expect(low.colorGrade).toBe('none');
    expect(low).toMatchObject({ reflection: 0, contactAO: false, motionBlur: 0, subsurface: 0 });
    const overridden = normalizeCadenceSettings({
      quality: 'low', fogDensity: 0.4, reflection: 0.7, contactAO: true,
      motionBlur: 0.2, subsurface: 0.3, colorGrade: 'warm',
    });
    expect(overridden).toMatchObject({
      fogDensity: 0.4, reflection: 0.7, contactAO: true,
      motionBlur: 0.2, subsurface: 0.3, colorGrade: 'warm',
    });
    const high = withQualityPreset(low, 'high');
    expect(high.quality).toBe('high');
    expect(high.resolutionScale).toBe(1);
    expect(high.inputBufferFrames).toBe(low.inputBufferFrames);
  });
});

describe('CadenceV6 2D colour and sampling helpers', () => {
  it('round-trips ordinary sRGB colours and keeps ACES bounded', () => {
    for (const value of [0, 0.2, 0.5, 1]) {
      expect(srgbToLinear(linearToSrgb(value))).toBeCloseTo(value, 6);
    }
    expect(acesFilmic(100)).toBeLessThanOrEqual(1);
    const graded = gradePixel(120, 80, 40, 'none', 1);
    expect(graded[0]).toBeCloseTo(120, 6);
    expect(graded[1]).toBeCloseTo(80, 6);
    expect(graded[2]).toBeCloseTo(40, 6);
  });

  it('wraps negative coordinates and preserves constant colours during upscaling', () => {
    expect(wrapCoordinate(-1, 8, 'repeat')).toBe(7);
    expect(wrapCoordinate(-1, 8, 'mirror')).toBe(0);
    const source = new Float32Array(2 * 2 * 4);
    for (let i = 0; i < 4; i++) source.set([0.2, 0.4, 0.6, 1], i * 4);
    const output = edgeAwareUpscale(source, 2, 2, 4, 4);
    expect(output).toHaveLength(4 * 4 * 4);
    for (let i = 0; i < 16; i++) {
      expect(output[i * 4]).toBeCloseTo(0.2, 5);
      expect(output[i * 4 + 3]).toBeCloseTo(1, 5);
    }
  });
});

describe('CadenceV6 SDF and particles', () => {
  it('uses negative-inside SDF signs and smooth unions', () => {
    expect(sdCircle(0, 0, 0, 0, 5)).toBe(-5);
    expect(sdCircle(10, 0, 0, 0, 5)).toBe(5);
    expect(sdSmoothUnion(-2, -1, 2)).toBeLessThanOrEqual(-1);
    expect(sdBoxPoint({ x: 0, y: 0 }, { x: 0, y: 0, halfWidth: 2, halfHeight: 1 })).toBe(-1);
    const field = metaballField(9, 9, [{ x: 4, y: 4, radius: 2 }]);
    expect(field[4 * 9 + 4]).toBeLessThan(0);
    expect(sampleHeightfield(new Float32Array([0, 1, 2, 3]), 2, 2, 0.5, 0.5)).toBeCloseTo(1.5);
  });

  it('bounds particle bursts, expires particles, and creates chunk effects', () => {
    const particles = new ParticleSystem({ maxParticles: 4, seed: 7 });
    expect(particles.burst(0, 0, 20)).toBe(4);
    expect(particles.count).toBe(4);
    expect(particles.spawn({ x: 0, y: 0 })).toBeNull();
    particles.update(1);
    expect(particles.count).toBe(0);
    const chunks = new ParticleSystem({ maxParticles: 8 });
    expect(chunks.shatter(0, 0, 3)).toBe(3);
    expect(chunks.items.every((particle) => particle.kind === 'chunk')).toBe(true);
  });
});

describe('CadenceV6 animation and input leniency', () => {
  it('solves a 2D IK chain and blends poses', () => {
    const solved = solveFABRIK([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }], { x: 1, y: 1 });
    expect(Math.hypot(solved[2].x - 1, solved[2].y - 1)).toBeLessThan(0.001);
    expect(blendPoses({ rotation: 0, x: 2 }, { rotation: 2, x: 4 }, 0.5)).toEqual({ rotation: 1, x: 3 });
  });

  it('runs state transitions and honors coyote time and jump buffering', () => {
    const machine = new StateMachine<{ ready: boolean }>();
    machine.add({ id: 'idle', enter: () => undefined });
    machine.add({ id: 'run' });
    machine.on('idle', 'run', (context) => context.ready);
    machine.start('idle', { ready: false });
    machine.update({ ready: true }, 1 / 60);
    expect(machine.current).toBe('run');

    const input = new InputLeniency({ coyoteFrames: 6, bufferFrames: 8 });
    input.setGrounded(0, true);
    input.pressJump(1);
    input.setGrounded(2, false);
    expect(input.consumeJump(4)).toBe(true);
    expect(input.consumeJump(4)).toBe(false);
    const expired = new InputLeniency({ bufferFrames: 2 });
    expired.setGrounded(0, true);
    expired.pressJump(0);
    expect(expired.consumeJump(3)).toBe(false);
  });

  it('matches ordered motions without reusing one direction entry twice', () => {
    const motion = new MotionBuffer();
    motion.push('down', 0);
    motion.push('down-forward', 4);
    motion.push('forward', 8);
    expect(motion.matches(['down', 'down-forward', 'forward'], 8)).toBe(true);
    const repeated = new MotionBuffer();
    repeated.push('down', 0);
    expect(repeated.matches(['down', 'down'], 0, 10)).toBe(false);
  });
});

describe('CadenceV6 audio, culling, and streaming', () => {
  it('attenuates spatial sources and synthesizes finite impulse responses', () => {
    const listener = { x: 0, y: 0, z: 0 };
    expect(attenuationFor('inverse', { x: 0, y: 0 }, listener)).toBe(1);
    expect(attenuationFor('inverse', { x: 100, y: 0 }, listener)).toBe(0);
    expect(occlusionCutoff({ x: 10, y: 0 }, listener, 1)).toBeLessThan(occlusionCutoff({ x: 0, y: 0 }, listener, 0));
    const impulse = synthesizeImpulseResponse({ decay: 0.01, damping: 0.5, size: 0.2, earlyReflections: 2 }, 1000);
    expect(impulse.length).toBe(10);
    expect([...impulse].every(Number.isFinite)).toBe(true);
  });

  it('culls rectangles conservatively and calculates visible tiles', () => {
    const viewport = { x: 0, y: 0, width: 100, height: 100 };
    expect(intersects({ x: 50, y: 50, width: 20, height: 20 }, viewport)).toBe(true);
    expect(containsRect(viewport, { x: 10, y: 10, width: 20, height: 20 })).toBe(true);
    expect(worldToScreen({ x: 10, y: 20, width: 30, height: 40 }, { x: 5, y: 5, zoom: 2 })).toEqual({ x: 10, y: 30, width: 60, height: 80 });
    expect(visibleTileRange(viewport, 32, 10, 10, 0)).toEqual({ startX: 0, startY: 0, endX: 4, endY: 4 });
  });

  it('loads asynchronously with a concurrency limit and cancellation', async () => {
    const streaming = new TileStreamingManager({ maxConcurrent: 1, cacheSize: 2 });
    let release!: (value: string) => void;
    streaming.registerTile({ id: 'a', load: () => new Promise<string>((resolve) => { release = resolve; }) });
    streaming.registerTile({ id: 'b', load: () => 'B' });
    const first = streaming.request('a');
    const second = streaming.request('b');
    expect(streaming.activeCount).toBe(1);
    expect(streaming.queuedCount).toBe(1);
    await Promise.resolve();
    release('A');
    await expect(first).resolves.toBe('A');
    await expect(second).resolves.toBe('B');
    expect(streaming.get('b')).toBe('B');

    const cancellable = new TileStreamingManager({ maxConcurrent: 1 });
    let releaseFirst!: (value: string) => void;
    cancellable.registerTile({ id: 'first', load: () => new Promise<string>((resolve) => { releaseFirst = resolve; }) });
    cancellable.registerTile({ id: 'second', load: () => 'second' });
    const firstRequest = cancellable.request('first');
    const cancelledRequest = cancellable.request('second');
    expect(cancellable.cancel('second')).toBe(true);
    await expect(cancelledRequest).resolves.toBeNull();
    await Promise.resolve();
    releaseFirst('first');
    await expect(firstRequest).resolves.toBe('first');
  });

  it('evicts least-recently-used cached tiles', async () => {
    const streaming = new TileStreamingManager({ cacheSize: 1 });
    const unloaded: string[] = [];
    streaming.registerTile({ id: 'a', load: () => 'A', unload: () => unloaded.push('a') });
    streaming.registerTile({ id: 'b', load: () => 'B' });
    await streaming.request('a');
    await streaming.request('b');
    expect(streaming.has('a')).toBe(false);
    expect(unloaded).toEqual(['a']);
  });
});

describe('CadenceV6 performance and capability reporting', () => {
  it('measures frame budgets, latency, pacing, and adaptive scale', async () => {
    const budget = new FrameBudget(10, 3);
    budget.record(5);
    budget.record(15);
    expect(budget.averageMs).toBe(10);
    expect(budget.percentile(1)).toBe(15);
    budget.reset();
    expect(budget.count).toBe(0);

    const latency = new LatencyMarkers();
    expect(latency.record(10, 18).latencyMs).toBe(8);
    expect(latency.averageMs).toBe(8);

    const pacing = new FramePacingMonitor();
    pacing.record(0);
    expect(pacing.record(16)?.deltaMs).toBe(16);
    expect(pacing.averageHz).toBeCloseTo(62.5);

    const scaler = new AutoScaler({ minScale: 0.5, maxScale: 1, targetFrameMs: 16 });
    expect(scaler.update(30, 1).scale).toBe(0.9);

    let time = 0;
    const timing = await measureDisplayTiming(5, (callback) => { time += 16; callback(time); });
    expect(timing.samples).toBe(5);
    expect(timing.estimatedHz).toBeCloseTo(62.5);
    expect(timing.variableRefresh).toBe(false);
  });

  it('keeps canonical IDs and raw-term lookups consistent', () => {
    expect(new Set(CANONICAL_FEATURES.map((feature) => feature.id)).size).toBe(CANONICAL_FEATURES.length);
    expect(AMBIGUOUS_TERMS).toEqual([]);
    for (const feature of CANONICAL_FEATURES) {
      expect(featureForTerm(feature.label)?.id).toBe(feature.id);
      for (const alias of feature.aliases) expect(featureForTerm(alias)?.id).toBe(feature.id);
    }
    const summary = capabilitySummary();
    expect(summary.implemented + summary.partial + summary.na).toBe(summary.total);
    expect(summary.coverage).toBe(summary.implemented / summary.total);
    expect(summary.total).toBe(63);
    expect(summary.na).toBe(17);
    const byId = new Map(CANONICAL_FEATURES.map((feature) => [feature.id, feature]));
    expect(byId.get('convolution-reverb')).toMatchObject({ verdict: 'implemented', integration: 'wired' });
    expect(byId.get('spatial-audio')).toMatchObject({ verdict: 'partial', integration: 'standalone' });
    expect(byId.get('coyote-time')).toMatchObject({ verdict: 'partial', integration: 'standalone' });
    for (const feature of CANONICAL_FEATURES) {
      expect(['implemented', 'partial', 'na']).toContain(feature.verdict);
      expect(['wired', 'standalone', 'none']).toContain(feature.integration);
      if (feature.verdict === 'na') expect(feature.integration).toBe('none');
    }
  });
});
