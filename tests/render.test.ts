/* Renderer invariants.

   The single most damaging failure this engine can have is a fighter that
   draws as nothing: the health bar moves, hits land, sound plays, and the
   player sees an empty gap where the opponent should be. These tests pin the
   cases that used to silently `return` from `drawFighter`, so artwork that is
   missing, still decoding, or backed by a frame that has no sprite can never
   make a character disappear again. */

import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { FightStage } from '../src/data/types';
import { getBuiltinStage } from '../src/data/art';
import { FightEngine } from '../src/fight/engine';
import { FightRenderer, clearImageCache } from '../src/fight/render';
import { createNativeFighter } from '../src/fight/nativeArt';

/* ----------------------------- draw recorder ---------------------------- */

interface Call { op: string; args: number[]; }
interface Recorded { calls: Call[]; fillStyles: string[]; }

/** Minimal 2D context that records what the renderer actually issued. */
function recorder(): { ctx: CanvasRenderingContext2D; log: Recorded } {
  const log: Recorded = { calls: [], fillStyles: [] };
  const methods = [
    'save', 'restore', 'translate', 'scale', 'rotate', 'transform', 'resetTransform',
    'clearRect', 'fillRect', 'strokeRect', 'beginPath', 'closePath', 'moveTo', 'lineTo',
    'arc', 'arcTo', 'ellipse', 'quadraticCurveTo', 'bezierCurveTo', 'rect', 'roundRect',
    'fill', 'stroke', 'clip', 'setLineDash', 'fillText', 'strokeText', 'drawImage',
  ];
  const target: Record<string, unknown> = {};
  for (const name of methods) {
    target[name] = (...args: unknown[]) => {
      log.calls.push({
        op: name,
        args: args.map((a) => (typeof a === 'number' ? a : Number.NaN)),
      });
      return undefined;
    };
  }
  target.createLinearGradient = () => ({ addColorStop: () => {} });
  target.createRadialGradient = () => ({ addColorStop: () => {} });
  target.createPattern = () => ({});
  target.measureText = () => ({ width: 10 });
  target.getImageData = () => ({ data: new Uint8ClampedArray(4) });
  const state: Record<string, unknown> = {};
  const proxy = new Proxy(target, {
    get: (t, prop) => (prop in t ? t[prop as string] : state[prop as string]),
    set: (t, prop, value) => {
      if (prop === 'fillStyle' && typeof value === 'string') log.fillStyles.push(value);
      t[prop as string] = value;
      return true;
    },
  });
  return { ctx: proxy as unknown as CanvasRenderingContext2D, log };
}

function stage(): FightStage {
  const builtin = getBuiltinStage('verdant');
  return {
    id: 'stage_render',
    name: builtin.name,
    author: 'test',
    source: 'native',
    width: builtin.width,
    floorY: builtin.floorY,
    leftBound: 20,
    rightBound: builtin.width - 20,
    zoom: 1,
    layers: builtin.layers.map((layer) => ({ ...layer, frames: [{ src: layer.src, ticks: 1 }] })),
    bgm: '',
    warnings: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

/** A canvas shell that records draw calls for the renderer under test. */
function makeRenderer(decoded: (src: string) => boolean) {
  const { ctx, log } = recorder();
  const canvas = { width: 960, height: 540, getContext: () => ctx } as unknown as HTMLCanvasElement;
  /* The renderer caches `Image` objects and gates on `complete` plus intrinsic
     size, exactly like a browser. Sources that `decoded` rejects resolve as
     complete-but-sizeless, which is what a failed browser decode looks like. */
  class FakeImage {
    complete = false;
    naturalWidth = 0;
    decoding = 'async';
    private _src = '';
    get src(): string { return this._src; }
    set src(value: string) {
      this._src = value;
      this.complete = true;
      this.naturalWidth = decoded(value) ? 64 : 0;
    }
  }
  clearImageCache();
  (globalThis as unknown as { Image: unknown }).Image = FakeImage;
  const renderer = new FightRenderer(canvas);
  return { renderer, log };
}

const neutral = () => ({ up: false, down: false, left: false, right: false, buttons: [] as string[] });

function settle(engine: FightEngine): void {
  for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
}

describe.skipIf(!existsSync('samples/mugen/kfm720'))('fighter rendering never disappears', () => {
  it('always issues a drawImage for a fully decoded character, including hit states', async () => {
    const { importMugenFighter } = await import('../src/fight/mugen/import');
    const { readFileSync, readdirSync, statSync } = await import('node:fs');
    const { join, relative } = await import('node:path');
    const files: { path: string; data: Uint8Array }[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else files.push({ path: relative(process.cwd(), path).replace(/\\/g, '/'), data: new Uint8Array(readFileSync(path)) });
      }
    };
    walk('samples/mugen/kfm720');
    const kfm = importMugenFighter(files, 'kfm720.def').value;
    const engine = new FightEngine({
      stage: stage(),
      sides: [{ fighter: kfm, ai: false }, { fighter: kfm, ai: false }],
      rounds: 1,
      timerSeconds: 90,
      autoStart: true,
    });
    settle(engine);
    const { renderer, log } = makeRenderer(() => true);
    engine.fighters[0].x = 300;
    engine.fighters[1].x = 360;

    // Land a punch, then render every frame through the whole hit reaction.
    engine.update({ ...neutral(), buttons: ['x'] }, neutral());
    let framesWithArtwork = 0;
    let framesRendered = 0;
    for (let frame = 0; frame < 40; frame++) {
      engine.update(neutral(), neutral());
      log.calls.length = 0;
      renderer.render(engine);
      framesRendered++;
      // Two fighters + stage layers: a landed hit must still draw both bodies.
      const bodyDraws = log.calls.filter((call) => call.op === 'drawImage').length;
      if (bodyDraws >= 3) framesWithArtwork++;
    }
    expect(framesRendered).toBe(40);
    expect(framesWithArtwork).toBe(40);
  });

  it('draws a silhouette instead of nothing when sprites fail to decode', async () => {
    const { importMugenFighter } = await import('../src/fight/mugen/import');
    const { readFileSync, readdirSync, statSync } = await import('node:fs');
    const { join, relative } = await import('node:path');
    const files: { path: string; data: Uint8Array }[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else files.push({ path: relative(process.cwd(), path).replace(/\\/g, '/'), data: new Uint8Array(readFileSync(path)) });
      }
    };
    walk('samples/mugen/kfm720');
    const kfm = importMugenFighter(files, 'kfm720.def').value;
    const engine = new FightEngine({
      stage: stage(),
      sides: [{ fighter: kfm, ai: false }, { fighter: kfm, ai: false }],
      rounds: 1,
      timerSeconds: 90,
      autoStart: true,
    });
    settle(engine);
    // Every sprite decode fails, as a browser would behave on corrupt data.
    const { renderer, log } = makeRenderer(() => false);
    engine.fighters[0].x = 300;
    engine.fighters[1].x = 360;
    engine.update({ ...neutral(), buttons: ['x'] }, neutral());
    for (let frame = 0; frame < 6; frame++) engine.update(neutral(), neutral());

    log.calls.length = 0;
    renderer.render(engine);
    const bodyFills = log.calls.filter((call) => call.op === 'fill' || call.op === 'stroke');
    expect(bodyFills.length, 'a fighter with no artwork must still draw a body').toBeGreaterThan(0);
    // And the placeholder is not a degenerate zero-size shape.
    const rounded = log.calls.filter((call) => call.op === 'roundRect');
    expect(rounded.length).toBeGreaterThanOrEqual(2);
    for (const call of rounded) {
      const [, , w, h] = call.args;
      expect(Math.abs(w)).toBeGreaterThan(4);
      expect(Math.abs(h)).toBeGreaterThan(4);
    }
  });

  it('draws spawned helpers with the fighters', async () => {
    const { importMugenFighter } = await import('../src/fight/mugen/import');
    const { readFileSync, readdirSync, statSync } = await import('node:fs');
    const { join, relative } = await import('node:path');
    const files: { path: string; data: Uint8Array }[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else files.push({ path: relative(process.cwd(), path).replace(/\\/g, '/'), data: new Uint8Array(readFileSync(path)) });
      }
    };
    walk('samples/mugen/kfm720');
    const kfm = importMugenFighter(files, 'kfm720.def').value;
    const controller = (type: string, params: Record<string, string>) => ({
      type,
      params: Object.entries(params).map(([key, value]) => ({ key, value })),
      triggerAll: [],
      triggers: ['Time = 0'],
      triggerGroups: [['Time = 0']],
    });
    kfm.states.push({
      id: 7000, name: 'spawn', type: 'S', moveType: 'A', physics: 'S', anim: 0, ctrl: false,
      controllers: [controller('Helper', { stateno: '7010', pos: '60,-40', removetime: '120' })],
    });
    kfm.states.push({ id: 7010, name: 'body', type: 'S', moveType: 'I', physics: 'N', anim: 0, ctrl: false, controllers: [] });

    const engine = new FightEngine({
      stage: stage(),
      sides: [{ fighter: kfm, ai: false }, { fighter: kfm, ai: false }],
      rounds: 1,
      timerSeconds: 90,
      autoStart: true,
    });
    settle(engine);
    const { renderer, log } = makeRenderer(() => true);
    engine.fighters[0].setState(7000, true);
    engine.update(neutral(), neutral());
    expect(engine.helpers).toHaveLength(1);

    log.calls.length = 0;
    renderer.render(engine);
    // Two fighters, the helper body, and the stage layers.
    const draws = log.calls.filter((call) => call.op === 'drawImage').length;
    expect(draws).toBeGreaterThanOrEqual(4);
  });
});

/* The power bar is drawn from `fighter.power`, but the meters live in the HUD
   and the HUD used to be the one part of the renderer with no assertions at all:
   the value could drive the simulation perfectly and still paint nothing. These
   tests read the fill rectangles the renderer actually issues, so "the bar
   fills when you hit" is checked as geometry, not as a number in the runtime. */
describe('power bar rendering', () => {
  /* drawHud: barHeight 22 at y 26, then the power strip 8px below it. */
  const POWER_BAR = { y: 56, width: 300, height: 10 };

  /** Fill rectangles issued inside the power-bar strip of the HUD. */
  function powerBars(log: Recorded): Array<{ x: number; y: number; w: number; h: number }> {
    return log.calls
      .filter((call) => call.op === 'fillRect')
      .map((call) => ({ x: call.args[0], y: call.args[1], w: call.args[2], h: call.args[3] }))
      // The HUD's power strip: 10px tall, at most 300 wide, at y = 56.
      .filter((r) => r.h === POWER_BAR.height && r.y === POWER_BAR.y && r.w <= POWER_BAR.width + 0.01);
  }

  /** Fill every meter to `fraction` of that fighter's own maximum. */
  /** Same as `renderWithPower`, keeping the raw call log for the tick check. */
  function renderWithPowerDetailed(fraction: number) {
    const { renderer, log } = makeRenderer(() => false);
    const engine = new FightEngine({
      stage: stage(),
      sides: [
        { fighter: createNativeFighter({ name: 'A', palette: 'crimson' }), ai: false },
        { fighter: createNativeFighter({ name: 'B', palette: 'azure' }), ai: false },
      ],
      rounds: 1,
      timerSeconds: 90,
      autoStart: true,
    });
    settle(engine);
    for (const fighter of engine.fighters) fighter.power = fighter.maxPower * fraction;
    log.calls.length = 0;
    renderer.render(engine);
    return { rects: powerBars(log), log };
  }

  function renderWithPower(fraction: number) {
    const { renderer, log } = makeRenderer(() => false);
    const engine = new FightEngine({
      stage: stage(),
      sides: [
        { fighter: createNativeFighter({ name: 'A', palette: 'crimson' }), ai: false },
        { fighter: createNativeFighter({ name: 'B', palette: 'azure' }), ai: false },
      ],
      rounds: 1,
      timerSeconds: 90,
      autoStart: true,
    });
    settle(engine);
    for (const fighter of engine.fighters) fighter.power = fighter.maxPower * fraction;
    log.calls.length = 0;
    renderer.render(engine);
    return powerBars(log);
  }

  it('paints an empty trough and a filled bar that grows with power', () => {
    const empty = renderWithPower(0);
    const full = renderWithPower(1);
    /* The trough is a rounded path (`roundRect` + `fill`), so the only fillRect
       calls in the strip are the two fills - one per side. Reading those means
       an unpowered meter really paints nothing, rather than relying on the
       runtime's number being right. */
    const fills = (rects: typeof empty) => rects.map((r) => r.w);
    expect(empty).toHaveLength(2);
    expect(fills(empty).every((w) => w <= 0.01)).toBe(true);
    expect(fills(full)).toHaveLength(2);
    for (const w of fills(full)) expect(w).toBeGreaterThan(POWER_BAR.width * 0.9);

    // A partly filled meter paints a proportionally shorter bar.
    const { rects: part, log } = renderWithPowerDetailed(0.5);
    expect(fills(part)).toHaveLength(2);
    for (const w of fills(part)) {
      expect(w).toBeGreaterThan(POWER_BAR.width * 0.3);
      expect(w).toBeLessThan(POWER_BAR.width * 0.7);
    }
    // Mirrored for P2: a fill never leaves its own strip.
    for (const rect of part) {
      expect(rect.w).toBeLessThanOrEqual(POWER_BAR.width + 0.01);
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.w).toBeLessThanOrEqual(960);
    }

    /* The strip shows where the next level becomes affordable: `power >= 1000`
       against a 3000 meter is one super, so the ticks sit at 1/3 and 2/3 of each
       bar (300 wide -> 100 and 200 in, the second pair mirrored for P2). */
    const ticks = log.calls
      .filter((call) => call.op === 'moveTo' && call.args[1] === POWER_BAR.y - 1)
      .map((call) => Math.round(call.args[0]));
    // Rounded up to a crisp half-pixel for the 1px stroke.
    expect(ticks.sort((a, b) => a - b)).toEqual([213, 313, 649, 749]);
  });

  it('fills when the player lands a hit, not when they press attack', () => {
    const { renderer, log } = makeRenderer(() => false);
    const engine = new FightEngine({
      stage: stage(),
      sides: [
        { fighter: createNativeFighter({ name: 'A', palette: 'crimson' }), ai: false },
        { fighter: createNativeFighter({ name: 'B', palette: 'azure' }), ai: false },
      ],
      rounds: 1,
      timerSeconds: 90,
      autoStart: true,
    });
    settle(engine);
    engine.fighters[0].x = 360;
    engine.fighters[1].x = 420;
    expect(engine.fighters[0].power).toBe(0);

    // Pressing the attack button alone must not move the meter.
    engine.update({ ...neutral(), buttons: ['x'] }, neutral());
    expect(engine.fighters[0].power).toBe(0);

    // Landing it does, and the bar the renderer paints widens with it.
    for (let i = 0; i < 40; i++) {
      engine.update({ ...neutral(), right: true }, neutral());
      engine.drainSounds();
    }
    expect(engine.fighters[0].power).toBeGreaterThan(0);
    log.calls.length = 0;
    renderer.render(engine);
    const widest = Math.max(...powerBars(log).map((r) => r.w));
    expect(widest).toBeGreaterThan(1);
    expect(widest).toBeLessThanOrEqual(POWER_BAR.width);
  });
});
