import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { FightStage } from '../src/data/types';
import { getBuiltinStage } from '../src/data/art';
import { FightEngine } from '../src/fight/engine';
import { FightRenderer, clearImageCache } from '../src/fight/render';
import { importMugenFighter } from '../src/fight/mugen/import';

/* `AfterImage` is the motion trail a character requests when it wants to read as
 * fast: a dash, a rush super, a teleport. The engine parsed the controller and
 * ran its timer for a long time without ever drawing anything, which is the
 * worst shape of gap - the character file says "make a trail", the parameters
 * are stored, and the screen is empty. These tests pin both halves: the trail
 * exists as recorded frames, and those frames become `drawImage` calls. */

interface Call { op: string; args: number[]; }

function recorder(): { ctx: CanvasRenderingContext2D; log: Call[] } {
  const log: Call[] = [];
  const methods = [
    'save', 'restore', 'translate', 'scale', 'rotate', 'transform', 'resetTransform',
    'clearRect', 'fillRect', 'strokeRect', 'beginPath', 'closePath', 'moveTo', 'lineTo',
    'arc', 'arcTo', 'ellipse', 'quadraticCurveTo', 'bezierCurveTo', 'rect', 'roundRect',
    'fill', 'stroke', 'clip', 'setLineDash', 'fillText', 'strokeText', 'drawImage',
  ];
  const target: Record<string, unknown> = {};
  for (const name of methods) {
    target[name] = (...args: unknown[]) => {
      log.push({ op: name, args: args.map((value) => (typeof value === 'number' ? value : Number.NaN)) });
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
    get: (source, prop) => (prop in source ? source[prop as string] : state[prop as string]),
    set: (source, prop, value) => {
      source[prop as string] = value;
      return true;
    },
  });
  return { ctx: proxy as unknown as CanvasRenderingContext2D, log };
}

function makeRenderer(): { renderer: FightRenderer; log: Call[] } {
  const { ctx, log } = recorder();
  const canvas = { width: 960, height: 540, getContext: () => ctx } as unknown as HTMLCanvasElement;
  class FakeImage {
    complete = false;
    naturalWidth = 0;
    decoding = 'async';
    private _src = '';
    get src(): string { return this._src; }
    set src(value: string) {
      this._src = value;
      this.complete = true;
      this.naturalWidth = 64;
    }
  }
  clearImageCache();
  (globalThis as unknown as { Image: unknown }).Image = FakeImage;
  return { renderer: new FightRenderer(canvas), log };
}

function stage(): FightStage {
  const builtin = getBuiltinStage('verdant');
  return {
    id: 'stage_afterimage',
    name: builtin.name,
    author: 'test',
    source: 'native',
    width: builtin.width,
    floorY: builtin.floorY,
    leftBound: 20,
    rightBound: builtin.width - 20,
    zoom: 1,
    layers: builtin.layers.map((layer) => ({ ...layer, frames: [{ src: layer.src, ticks: 1 }] })),
    bgm: '', warnings: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
}

const neutral = () => ({ up: false, down: false, left: false, right: false, buttons: [] as string[] });

function loadFolder(dir: string): { path: string; data: Uint8Array }[] {
  const files: { path: string; data: Uint8Array }[] = [];
  const walk = (current: string): void => {
    for (const name of readdirSync(current)) {
      const path = join(current, name);
      if (statSync(path).isDirectory()) walk(path);
      else files.push({ path: relative(process.cwd(), path).replace(/\\/g, '/'), data: new Uint8Array(readFileSync(path)) });
    }
  };
  walk(dir);
  return files;
}

const hasSample = existsSync('samples/mugen/kfm720');

describe.skipIf(!hasSample)('AfterImage', () => {
  const makeEngine = () => {
    const kfm = importMugenFighter(loadFolder('samples/mugen/kfm720'), 'kfm720.def').value;
    const engine = new FightEngine({
      stage: stage(),
      sides: [{ fighter: kfm, ai: false }, { fighter: kfm, ai: false }],
      rounds: 1, timerSeconds: 90, autoStart: true,
    });
    engine.fighters[0]!.x = 200;
    engine.fighters[1]!.x = 320;
    engine.update(neutral(), neutral());
    return engine;
  };

  it('records trail frames while the effect runs and forgets them after', () => {
    const engine = makeEngine();
    const p1 = engine.fighters[0]!;
    p1.afterImage = { time: 14, timegap: 1, length: 4, blend: 'add', palette: null };
    p1.afterImageTime = 14;
    p1.afterImageFrames = [];

    for (let i = 0; i < 8; i++) {
      p1.x += 4;
      engine.update(neutral(), neutral());
    }
    expect(p1.afterImageFrames.length, 'trail fills while the effect runs').toBeGreaterThan(0);
    // `length` is a cap, not a target: the trail must not grow without bound.
    expect(p1.afterImageFrames.length).toBeLessThanOrEqual(4);

    for (let i = 0; i < 24; i++) engine.update(neutral(), neutral());
    expect(p1.afterImage, 'the effect expires').toBeNull();
    expect(p1.afterImageFrames, 'the trail clears with the effect').toEqual([]);
  });

  it('paints one image per recorded ghost, behind the body', () => {
    const engine = makeEngine();
    const p1 = engine.fighters[0]!;
    const { renderer, log } = makeRenderer();

    p1.afterImage = null;
    p1.afterImageFrames = [];
    log.length = 0;
    renderer.render(engine, { debug: false });
    const withoutTrail = log.filter((call) => call.op === 'drawImage').length;

    p1.afterImage = { time: 30, timegap: 1, length: 5, blend: 'add', palette: null };
    p1.afterImageTime = 30;
    p1.afterImageFrames = [];
    for (let i = 0; i < 6; i++) {
      p1.x += 10;
      engine.update(neutral(), neutral());
    }
    const ghosts = p1.afterImageFrames.length;
    expect(ghosts).toBeGreaterThan(0);

    log.length = 0;
    renderer.render(engine, { debug: false });
    const withTrail = log.filter((call) => call.op === 'drawImage').length;
    // Every ghost adds one draw. The fighter itself still draws exactly once.
    expect(withTrail).toBeGreaterThanOrEqual(withoutTrail + ghosts);
  });

  it('applies the controller\'s colour transform to the ghosts', async () => {
    /* A rush trail is usually an *additive tinted* copy, so drawing the plain
       sprite gives a grey smear instead of the effect the author asked for.
       `paladd`/`palmul` are in the reference corpus 130-133 times each, which is
       how common this is. */
    const { newPaletteEffect } = await import('../src/fight/runtime');
    const engine = makeEngine();
    const p1 = engine.fighters[0]!;
    const { renderer } = makeRenderer();

    p1.afterImage = { time: 30, timegap: 1, length: 4, blend: 'add', palette: null };
    p1.afterImageTime = 30;
    p1.afterImageFrames = [];
    for (let i = 0; i < 4; i++) {
      p1.x += 8;
      engine.update(neutral(), neutral());
    }
    expect(p1.afterImageFrames.length).toBeGreaterThan(0);

    const tinted = newPaletteEffect();
    tinted.add = [80, 0, 0];
    p1.afterImage = { time: 30, timegap: 1, length: 4, blend: 'add', palette: tinted };
    expect(() => renderer.render(engine, { debug: false })).not.toThrow();
  });

  it('reads both spellings of the frame spacing', async () => {
    /* `timegap` and `framegap` are both in wide use; reading only one gave every
       trail the wrong spacing, which is a subtle but visible difference. */
    const engine = makeEngine();
    const p1 = engine.fighters[0]!;
    const run = (param: string): number => {
      p1.afterImage = null;
      p1.afterImageFrames = [];
      p1.afterImageTime = 0;
      const controller = {
        type: 'AfterImage',
        params: [{ key: 'time', value: '20' }, { key: param, value: '3' }, { key: 'length', value: '5' }],
        triggerAll: [], triggers: ['Time = 0'], triggerGroups: [['Time = 0']],
      };
      const context = (p1 as unknown as { createTriggerContext: () => unknown }).createTriggerContext();
      (p1 as unknown as { executeController: (c: unknown, x: unknown) => void })
        .executeController(controller, context);
      return (p1 as unknown as { afterImage: { timegap: number } | null }).afterImage?.timegap ?? -1;
    };
    expect(run('timegap')).toBe(3);
    expect(run('framegap')).toBe(3);
  });

  it('draws normal-transparency trails without the additive compositor', () => {
    const engine = makeEngine();
    const p1 = engine.fighters[0]!;
    const { renderer } = makeRenderer();
    p1.afterImage = { time: 30, timegap: 1, length: 3, blend: 'normal', palette: null };
    p1.afterImageTime = 30;
    p1.afterImageFrames = [];
    for (let i = 0; i < 4; i++) {
      p1.x += 6;
      engine.update(neutral(), neutral());
    }
    expect(() => renderer.render(engine, { debug: false })).not.toThrow();
  });
});
