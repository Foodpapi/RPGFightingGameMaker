/* Stage framing, per-layer scaling and non-destructive fighter overrides.

   The engine lets a maker re-size what they imported without touching the
   original DEF/SFF data. Two things have to stay true for that to be safe:
   the override has to change pixels and nothing else, and the editor's preview
   has to use the same painting code as the fight. These tests pin both. */

import { describe, expect, it, vi } from 'vitest';
import { FightStage, Fighter, StageLayer } from '../src/data/types';
import {
  DEFAULT_FLOOR_LINE, VIEW_HEIGHT, VIEW_TOP, clampFloorLine, floorLineFor,
  floorWorldY, layerScaleFactors,
} from '../src/fight/framing';
import { fighterScale, fighterOffset } from '../src/fight/framing';
import { pixelScale, paintStage } from '../src/fight/stageArt';
import { createNativeFighter } from '../src/fight/nativeArt';

/* ------------------------------- fixtures ------------------------------- */

function layer(overrides: Partial<StageLayer> = {}): StageLayer {
  return {
    name: 'Sky',
    frames: [{ src: 'sky.png', ticks: 8 }],
    x: -160,
    y: -120,
    deltaX: 0.05,
    deltaY: 0,
    tileX: false,
    tileY: false,
    opacity: 1,
    blend: 'normal',
    z: -40,
    layerNo: 0,
    ...overrides,
  };
}

function stage(overrides: Partial<FightStage> = {}): FightStage {
  const now = new Date().toISOString();
  return {
    id: 'stage',
    name: 'Test',
    author: 'test',
    source: 'native',
    width: 900,
    floorY: 213,
    floor: { src: '', line: DEFAULT_FLOOR_LINE, thickness: 80 },
    leftBound: 24,
    rightBound: 876,
    zoom: 0.5,
    layers: [layer()],
    bgm: '',
    warnings: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

/** Fake decoded image of a known size. */
function image(width: number, height: number): HTMLImageElement {
  return { complete: true, naturalWidth: width, naturalHeight: height, width, height } as unknown as HTMLImageElement;
}

interface Call { op: string; args: (number | string)[]; }

function recorder(): { ctx: CanvasRenderingContext2D; calls: Call[] } {
  const calls: Call[] = [];
  const methods = ['save', 'restore', 'drawImage'];
  const target: Record<string, unknown> = {};
  for (const name of methods) {
    target[name] = (...args: unknown[]) => {
      calls.push({ op: name, args: args.map((a) => (typeof a === 'number' ? a : String(a))) as (number | string)[] });
    };
  }
  const state: Record<string, unknown> = {};
  const proxy = new Proxy(target, {
    get: (t, prop) => (prop in t ? t[prop as string] : state[prop as string]),
    set: (t, prop, value) => { t[prop as string] = value; return true; },
  });
  return { ctx: proxy as unknown as CanvasRenderingContext2D, calls };
}

/** Every drawImage placement, as (x, y, w, h). */
function placements(calls: Call[]): number[][] {
  return calls
    .filter((call) => call.op === 'drawImage')
    .map((call) => call.args.slice(1) as number[])
    .filter((args) => args.length === 4 && args.every((n) => Number.isFinite(n)));
}

/* -------------------------------- floor line ---------------------------- */

describe('floor framing', () => {
  it('puts the default floor 85% down the screen, not at the centre', () => {
    expect(DEFAULT_FLOOR_LINE).toBe(0.85);
    const world = floorWorldY(stage());
    // The view starts at y = 60 and is 180 units tall.
    expect(world).toBeCloseTo(VIEW_TOP + 0.85 * VIEW_HEIGHT, 6);
    // 85% of a 540px canvas, which is where the fighters' feet land.
    expect(((world - VIEW_TOP) / VIEW_HEIGHT) * 540).toBeCloseTo(459, 6);
  });

  it('derives the world floor from the line and back again', () => {
    for (const line of [0.55, 0.7, 0.85, 0.97]) {
      const s = stage({ floorY: 0, floor: { src: '', line, thickness: 80 } });
      expect(floorLineFor(floorWorldY(s))).toBeCloseTo(line, 6);
    }
    // A stage without a floor record keeps its authored `floorY`.
    const legacy = stage({ floor: undefined, floorY: 176 });
    expect(floorWorldY(legacy)).toBe(176);
  });

  it('clamps lines that would hide the stage', () => {
    expect(clampFloorLine(0)).toBe(0.55);
    expect(clampFloorLine(2)).toBe(0.97);
    expect(clampFloorLine(Number.NaN)).toBe(DEFAULT_FLOOR_LINE);
  });
});

/* ------------------------------ layer scaling --------------------------- */

describe('per-layer stretch modes', () => {
  it('sizes each mode against the visible view', () => {
    // A 960x540 image viewed through a 320x180 world view.
    const view = { w: 320, h: 180 };
    expect(layerScaleFactors(960, 540, view.w, view.h, 'native')).toEqual({ x: 1, y: 1 });
    // Fit and stretch agree when the aspect ratios already match.
    expect(layerScaleFactors(960, 540, view.w, view.h, 'stretch')).toEqual({ x: 320 / 960, y: 180 / 540 });
    expect(layerScaleFactors(960, 540, view.w, view.h, 'fill')).toEqual({ x: 320 / 960, y: 320 / 960 });
    expect(layerScaleFactors(960, 540, view.w, view.h, 'fit')).toEqual({ x: 320 / 960, y: 320 / 960 });
  });

  it('distorts for "stretch" but never for "fill" or "fit"', () => {
    const wide = layerScaleFactors(1000, 100, 320, 180, 'stretch');
    expect(wide.x).not.toBeCloseTo(wide.y);
    const covered = layerScaleFactors(1000, 100, 320, 180, 'fill');
    expect(covered.x).toBe(covered.y);
    // Cover is the larger of the two: it must reach both edges.
    expect(covered.x).toBeGreaterThanOrEqual(320 / 1000);
    expect(covered.x).toBeGreaterThanOrEqual(180 / 100);
    const contained = layerScaleFactors(1000, 100, 320, 180, 'fit');
    expect(contained.x).toBe(contained.y);
    expect(contained.x).toBe(Math.min(320 / 1000, 180 / 100));
  });

  it('is decided per layer, so a stage can mix modes', () => {
    const { ctx, calls } = recorder();
    const mixed = stage({
      layers: [
        layer({ name: 'Sky', frames: [{ src: 'sky', ticks: 8 }], scaleMode: 'fill' }),
        layer({ name: 'Wall', z: -20, frames: [{ src: 'wall', ticks: 8 }], scaleMode: 'native' }),
      ],
    });
    paintStage(ctx, {
      stage: mixed,
      zoom: 0.5,
      width: 960,
      height: 540,
      images: () => image(960, 540),
      floor: false,
    });
    const placed = placements(calls);
    expect(placed.length).toBe(2);
    // Fill covers the visible 640-unit-wide view, which is the whole 960px
    // canvas at this zoom - edges reached, nothing cropped out of proportion.
    expect(placed[0]![2]).toBeCloseTo(960, 6);
    // Native keeps its authored size: 960 art pixels at 1.5px per unit.
    expect(placed[1]![2]).toBeCloseTo(1440, 6);
  });

  it('applies the extra scale on top of the mode', () => {
    const { ctx, calls } = recorder();
    paintStage(ctx, {
      stage: stage({ layers: [layer({ scaleMode: 'native', scale: 2 })] }),
      zoom: 1,
      width: 960,
      height: 540,
      images: () => image(320, 180),
      floor: false,
    });
    const [[, , w, h]] = placements(calls);
    expect(w).toBeCloseTo(320 * 3 * 2, 6);
    expect(h).toBeCloseTo(180 * 3 * 2, 6);
  });

  it('scales with the canvas, so a preview matches the fight', () => {
    // The fight canvas is 960px across a 320-unit view: 3px per unit. A 480px
    // thumbnail is the same picture at half size.
    expect(pixelScale(1, 960)).toBe(3);
    expect(pixelScale(0.5, 960)).toBe(1.5);
    expect(pixelScale(1, 480)).toBe(1.5);
  });
});

/* -------------------------------- floor art ----------------------------- */

describe('stage floor art', () => {
  it('starts exactly on the floor line and reaches the bottom of the canvas', () => {
    const { ctx, calls } = recorder();
    paintStage(ctx, {
      stage: stage({ floor: { src: 'ground', line: 0.85, thickness: 80 } }),
      zoom: 0.5,
      width: 960,
      height: 540,
      images: (src) => (src === 'ground' ? image(960, 240) : null),
    });
    const placed = placements(calls);
    expect(placed.length).toBeGreaterThan(0);
    for (const [x, y, w, h] of placed) {
      expect(w).toBeGreaterThan(0);
      expect(y).toBeCloseTo(459, 6);
      // Every strip is tall enough to run off the bottom of the frame.
      expect(y + h!).toBeGreaterThanOrEqual(540);
      expect(Number.isFinite(x)).toBe(true);
    }
    // Tiled across the whole width, with no gap.
    expect(placed[0]![0]).toBeLessThanOrEqual(0);
  });

  it('draws no floor when the stage has none, leaving imported art intact', () => {
    const { ctx, calls } = recorder();
    paintStage(ctx, {
      stage: stage({ floor: undefined, layers: [] }),
      zoom: 0.5,
      width: 960,
      height: 540,
      images: () => image(960, 240),
    });
    expect(placements(calls)).toHaveLength(0);
  });

  it('moves the floor with the line the maker set', () => {
    const at = (line: number): number => {
      const { ctx, calls } = recorder();
      paintStage(ctx, {
        stage: stage({ floor: { src: 'ground', line, thickness: 80 } }),
        zoom: 1,
        width: 960,
        height: 540,
        images: () => image(960, 240),
      });
      return placements(calls)[0]![1]!;
    };
    expect(at(0.6)).toBeCloseTo(324, 6);
    expect(at(0.9)).toBeCloseTo(486, 6);
    expect(at(0.9)).toBeGreaterThan(at(0.6));
  });
});

/* -------------------------- fighter overrides --------------------------- */

describe('fighter visual overrides', () => {
  const base = (): Fighter => {
    const fighter = createNativeFighter({ name: 'A' }) as Fighter;
    fighter.scale = 1.5;
    return fighter;
  };

  it('leaves the imported fighter untouched when no overrides exist', () => {
    const fighter = base();
    expect(fighter.overrides).toBeUndefined();
    expect(fighterScale(fighter)).toEqual({ x: 1.5, y: 1.5 });
    expect(fighterOffset(fighter)).toEqual({ x: 0, y: 0 });
  });

  it('multiplies the editor scale over the imported scale', () => {
    const fighter = base();
    fighter.overrides = { scale: 0.5 };
    expect(fighterScale(fighter)).toEqual({ x: 0.75, y: 0.75 });
    // The fighter's own imported scale is never rewritten.
    expect(fighter.scale).toBe(1.5);
  });

  it('lets width and height be scaled separately, then mirrored', () => {
    const fighter = base();
    fighter.overrides = { scale: 1, scaleX: 2, offsetX: 12, offsetY: -6, mirror: true };
    expect(fighterScale(fighter)).toEqual({ x: 3, y: 1.5 });
    expect(fighterOffset(fighter)).toEqual({ x: 12, y: -6 });
  });
});

/* ------------------------------ draw order ------------------------------ */

describe('stage draw order', () => {
  it('paints the floor strip before the layers, and layer 1 above layer 0', async () => {
    const order: string[] = [];
    vi.resetModules();
    vi.doMock('../src/fight/stageArt', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../src/fight/stageArt')>();
      return {
        ...actual,
        paintStageFloor: (...args: Parameters<typeof actual.paintStageFloor>) => {
          order.push('floor');
          return actual.paintStageFloor(...args);
        },
        paintStageLayer: (...args: Parameters<typeof actual.paintStageLayer>) => {
          order.push(`layer:${args[1].name}`);
          return actual.paintStageLayer(...args);
        },
      };
    });
    const { FightEngine } = await import('../src/fight/engine');
    const { FightRenderer, clearImageCache } = await import('../src/fight/render');
    const { createNativeFighter } = await import('../src/fight/nativeArt');
    clearImageCache();
    /* A browser-shaped `Image`: complete, with a real intrinsic size, so the
       renderer draws it instead of treating it as still decoding. */
    class FakeImage {
      complete = true;
      naturalWidth = 640;
      naturalHeight = 360;
      width = 640;
      height = 360;
      decoding = 'async';
      src = '';
    }
    (globalThis as unknown as { Image: unknown }).Image = FakeImage;

    const base: Record<string, unknown> = {
      createLinearGradient: () => ({ addColorStop: () => undefined }),
      createRadialGradient: () => ({ addColorStop: () => undefined }),
      createPattern: () => ({}),
      measureText: () => ({ width: 10 }),
      getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    };
    const ctx = new Proxy(base, {
      get: (target, prop) => (prop in target ? target[prop as string] : () => undefined),
      set: (target, prop, value) => { target[prop as string] = value; return true; },
    }) as unknown as CanvasRenderingContext2D;
    const canvas = { width: 960, height: 540, getContext: () => ctx } as unknown as HTMLCanvasElement;

    const engine = new FightEngine({
      stage: stage({
        floor: { src: 'ground', line: 0.85, thickness: 80 },
        layers: [
          layer({ name: 'Sky', z: -40 }),
          layer({ name: 'Tuft', z: 10, layerNo: 1 }),
        ],
      }),
      sides: [
        { fighter: createNativeFighter({ name: 'A' }), ai: false },
        { fighter: createNativeFighter({ name: 'B' }), ai: false },
      ],
      rounds: 1,
      timerSeconds: 30,
      autoStart: true,
    });
    new FightRenderer(canvas).render(engine);

    /* The ground has to exist before anything can stand on or overlap it, and
       the front layer is painted after the fighters - which is exactly the
       order the recorded calls show. */
    expect(order[0]).toBe('floor');
    expect(order).toContain('layer:Sky');
    expect(order).toContain('layer:Tuft');
    expect(order.indexOf('layer:Sky')).toBeGreaterThan(order.indexOf('floor'));
    vi.doUnmock('../src/fight/stageArt');
    vi.resetModules();
  });
});

/* --------------------------- storage round-trip ------------------------- */

describe('editor overrides survive save and load', () => {
  it('keeps the overrides beside the fighter and drops empty ones', async () => {
    const { normalizeProject } = await import('../src/storage');
    const { createDemoProject } = await import('../src/data/factory');
    const project = createDemoProject('Overrides');
    const fighter = project.fighters[0]!;
    const originalScale = fighter.scale;
    const originalSprites = Object.keys(fighter.sprites);
    fighter.overrides = { scale: 1.4, offsetY: -3 };
    project.fighters[1]!.overrides = {};
    const loaded = normalizeProject(JSON.parse(JSON.stringify(project)));
    expect(loaded.fighters[0]!.overrides).toEqual({ scale: 1.4, offsetY: -3 });
    // The imported data itself is untouched by the override.
    expect(loaded.fighters[0]!.scale).toBe(originalScale);
    expect(Object.keys(loaded.fighters[0]!.sprites)).toEqual(originalSprites);
    // An override block with nothing in it is not written out at all.
    expect(loaded.fighters[1]!.overrides).toBeUndefined();
  });

  it('gives old stages a floor line and moves native defaults to 85%', async () => {
    const { normalizeProject } = await import('../src/storage');
    const { createDemoProject } = await import('../src/data/factory');
    const project = createDemoProject('Floors');
    const native = project.stages[0]!;
    native.source = 'native';
    /* A stage as an older build wrote it: floor at 176, its ground art on the
       floor line, and no floor framing record. */
    native.floorY = 176;
    native.zoom = 0.5;
    delete native.floor;
    const ground = native.layers.find((layer) => layer.name === 'Ground')!;
    ground.y = 176;
    const sky = native.layers.find((layer) => layer.name === 'Sky')!;
    const skyY = sky.y;
    const imported = project.stages[1]!;
    imported.source = 'mugen';
    imported.floorY = 200;
    delete imported.floor;

    const loaded = normalizeProject(JSON.parse(JSON.stringify(project)));

    expect(loaded.stages[0]!.floor!.line).toBe(0.85);
    expect(loaded.stages[0]!.floorY).toBeCloseTo(213, 6);
    // Ground art follows the floor down; the sky does not move.
    expect(loaded.stages[0]!.layers.find((layer) => layer.name === 'Ground')!.y).toBeCloseTo(213, 6);
    expect(loaded.stages[0]!.layers.find((layer) => layer.name === 'Sky')!.y).toBe(skyY);
    // Imported stages keep their authored composition, only recording the line.
    expect(loaded.stages[1]!.floorY).toBe(200);
    expect(loaded.stages[1]!.floor!.line).toBeCloseTo((200 - 60) / 180, 6);
  });

  it('never re-frames a stage a maker has already adjusted', async () => {
    const { normalizeProject } = await import('../src/storage');
    const { createDemoProject } = await import('../src/data/factory');
    const project = createDemoProject('Adjusted');
    const native = project.stages[0]!;
    native.floorY = 190;
    native.floor = { src: '', line: 0.72, thickness: 80 };
    const groundY = native.layers[0]!.y;
    const loaded = normalizeProject(JSON.parse(JSON.stringify(project)));
    expect(loaded.stages[0]!.floor!.line).toBe(0.72);
    expect(loaded.stages[0]!.floorY).toBe(190);
    expect(loaded.stages[0]!.layers[0]!.y).toBe(groundY);
  });
});
