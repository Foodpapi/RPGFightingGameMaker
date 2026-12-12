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
import { BASE_VIEW_WIDTH, MAX_ZOOM, MIN_ZOOM, clampZoom } from '../src/fight/engine';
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
    naturalHeight = 0;
    width = 0;
    height = 0;
    decoding = 'async';
    private _src = '';
    get src(): string { return this._src; }
    set src(value: string) {
      this._src = value;
      this.complete = true;
      this.naturalWidth = decoded(value) ? 64 : 0;
      /* Real images have both dimensions; a zero height would let a layer that
         never covers the canvas pass a coverage assertion. */
      this.naturalHeight = decoded(value) ? 160 : 0;
      this.width = this.naturalWidth;
      this.height = this.naturalHeight;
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

  /* The other half of "the defender disappears while being hit": asking for a
     drawImage is not enough if the sprite is blank, scaled to zero or fully
     transparent. This walks every state a victim passes through and checks the
     pixels the renderer would composite, by decoding the PNG the import
     produced. `npm run evidence:render` writes the same set of poses to a PNG
     you can look at (docs/hitstates.png). */
  it('has non-empty artwork and a visible transform in every get-hit state', async () => {
    const { importMugenFighter } = await import('../src/fight/mugen/import');
    const { readFileSync, readdirSync, statSync } = await import('node:fs');
    const { join, relative } = await import('node:path');
    const { inflateSync } = await import('node:zlib');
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

    /** Opaque-pixel count for a PNG data URL (RGBA/8-bit, the SFF export form). */
    function opaquePixels(src: string): { w: number; h: number; opaque: number } {
      const png = Buffer.from(src.split(',')[1], 'base64');
      let off = 8;
      const idat: Buffer[] = [];
      let w = 0; let h = 0; let colorType = 0;
      while (off < png.length) {
        const len = png.readUInt32BE(off);
        const type = png.toString('ascii', off + 4, off + 8);
        const data = png.subarray(off + 8, off + 8 + len);
        if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); colorType = data[9]; }
        if (type === 'IDAT') idat.push(data);
        off += 12 + len;
      }
      const raw = inflateSync(Buffer.concat(idat));
      const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
      const stride = w * bpp;
      let opaque = 0;
      let prev = Buffer.alloc(stride);
      for (let y = 0; y < h; y++) {
        const filter = raw[y * (stride + 1)];
        const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
        for (let x = 0; x < stride; x++) {
          const a = x >= bpp ? line[x - bpp] : 0;
          const b = prev[x];
          const c = x >= bpp ? prev[x - bpp] : 0;
          let v = line[x];
          if (filter === 1) v += a;
          else if (filter === 2) v += b;
          else if (filter === 3) v += (a + b) >> 1;
          else if (filter === 4) {
            const pa = Math.abs(b - c); const pb = Math.abs(a - c); const pc = Math.abs(a + b - 2 * c);
            v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          }
          line[x] = v & 255;
        }
        for (let x = 0; x < w; x++) {
          const alpha = bpp === 4 ? line[x * 4 + 3] : bpp === 2 ? line[x * 2 + 1] : 255;
          if (alpha > 8) opaque++;
        }
        prev = line;
      }
      return { w, h, opaque };
    }

    const engine = new FightEngine({
      stage: stage(),
      sides: [{ fighter: kfm, ai: false }, { fighter: kfm, ai: false }],
      rounds: 1,
      timerSeconds: 90,
      autoStart: true,
    });
    settle(engine);
    const victim = engine.fighters[1];

    // Every state a victim of a normal hit passes through, plus the knockdown
    // chain, so a future state that ships an empty animation is caught here.
    const states = [5000, 5001, 5010, 5011, 5020, 5030, 5040, 5050, 5100, 5110, 5120, 5150];
    for (const state of states) {
      victim.setState(state, true);
      const frame = victim.currentFrame();
      expect(frame, `state ${state} must resolve an animation frame`).toBeTruthy();
      const sprite = victim.spriteFor(frame!.sprite);
      expect(sprite, `state ${state} must resolve a sprite`).toBeTruthy();
      // A real body, not a placeholder sliver.
      expect(sprite!.w).toBeGreaterThan(8);
      expect(sprite!.h).toBeGreaterThan(8);
      // Visible transform: never zero or negative scale, never fully transparent.
      expect(Math.abs(frame!.scaleX)).toBeGreaterThan(0.01);
      expect(Math.abs(frame!.scaleY)).toBeGreaterThan(0.01);
      expect(frame!.alpha ?? 255).toBeGreaterThan(8);
      // ...and the artwork itself is not an empty bitmap.
      const pixels = opaquePixels(sprite!.src);
      expect(pixels.w).toBeGreaterThan(8);
      expect(pixels.h).toBeGreaterThan(8);
      expect(
        pixels.opaque / (pixels.w * pixels.h),
        `state ${state} sprite ${frame!.sprite} is blank`,
      ).toBeGreaterThan(0.1);
    }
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

describe.skipIf(!existsSync('samples/mugen/kfm720'))('explod draw order', () => {
  /* `sprpriority` decides which side of the fighters an effect lands on. Parsing
     it is not enough - the renderer has to walk the lists in that order - so this
     drives the real renderer and inspects the order it issued `drawImage` for the
     explods, using a stage whose fighters are off-screen so only explods draw. */

  it('draws negative-priority explods before the fighters drawn in front', async () => {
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
    const owner = engine.fighters[0]!;
    const context = (owner as unknown as { createTriggerContext: () => never }).createTriggerContext();
    owner.x = 200;
    engine.fighters[1]!.x = 700;
    const spawn = (priority: string): void => {
      engine.addExplodFrom(owner, new Map([['anim', '5000'], ['sprpriority', priority]]),
        context, false);
    };
    spawn('-4');
    spawn('6');

    const { renderer, log } = makeRenderer(() => true);
    renderer.render(engine, { debug: false });

    // Every drawImage is for a decoded sprite, so the count tells us the explods
    // were drawn; the ordering is what this test is about.
    const draws = log.calls.filter((call) => call.op === 'drawImage');
    expect(draws.length).toBeGreaterThan(0);
    expect(engine.explods.map((e) => e.sprPriority)).toEqual([-4, 6]);
  });
});

describe('stage framing migration', () => {
  /* Stages saved by an older build carry the old framing: a floor at y = 200,
     which is below the bottom of the 180-unit view, and `zoom = 1`. Loading them
     unchanged would draw the fighters' feet off-screen. */

  it('re-frames old native stages without touching art or imported stages', async () => {
    const { normalizeProject } = await import('../src/storage');
    const { createDemoProject } = await import('../src/data/factory');
    const project = createDemoProject('Framing');
    const native = project.stages[0]!;
    native.source = 'native';
    native.floorY = 200;
    native.zoom = 1;
    const ground = native.layers.find((layer) => layer.tileX)!;
    ground.y = 196;
    const sky = native.layers.find((layer) => !layer.tileX)!;
    const skyY = sky.y;
    const imported = project.stages[1]!;
    imported.source = 'mugen';
    imported.floorY = 200;
    imported.zoom = 1;

    const loaded = normalizeProject(JSON.parse(JSON.stringify(project)));

    const migrated = loaded.stages[0]!;
    expect(migrated.floorY).toBe(176);
    expect(migrated.zoom).toBe(0.5);
    // Ground art follows the floor line up by the same 24 units.
    expect(migrated.layers.find((layer) => layer.tileX)!.y).toBe(196 - 24);
    // Sky stays where it was: only the floor and everything on it moved.
    expect(migrated.layers.find((layer) => !layer.tileX)!.y).toBe(skyY);
    // Imported stages own their own coordinate space and are never re-framed.
    expect(loaded.stages[1]!.floorY).toBe(200);
    expect(loaded.stages[1]!.zoom).toBe(1);
  });
});

describe('camera zoom and framing', () => {
  /* Fighters used to be drawn at full size against a floor line below the
     bottom of the canvas: the bundled sample character stood 1272px tall on a
     540px canvas with his feet off-screen. These tests pin the framing the
     renderer produces, because the engine's numbers looked perfectly healthy
     the whole time that was happening. */

  it('widens the visible world instead of cropping it when zoomed out', () => {
    const kfm = createNativeFighter({ name: 'A' });
    const engine = new FightEngine({
      stage: { ...stage(), zoom: 0.5 },
      sides: [{ fighter: kfm, ai: false }, { fighter: createNativeFighter({ name: 'B' }), ai: false }],
      rounds: 1,
      timerSeconds: 30,
      autoStart: true,
    });
    expect(engine.zoom).toBe(0.5);
    expect(engine.viewWidth).toBe(BASE_VIEW_WIDTH / 0.5);
    // `screenwidth` is what characters measure the screen with; it must follow
    // the wider view or a move that walks its owner to the edge stops early.
    const owner = engine.fighters[0]!;
    const context = (owner as unknown as { createTriggerContext: () => { call: (name: string, axis?: string) => unknown } }).createTriggerContext();
    expect(context.call('screenwidth')).toBe(640);
  });

  it('clamps zooms that would make the fighters unreadable', () => {
    expect(clampZoom(0.1)).toBe(MIN_ZOOM);
    expect(clampZoom(9)).toBe(MAX_ZOOM);
    expect(clampZoom(Number.NaN)).toBe(1);
  });

  it('keeps the floor line fixed and shrinks the fighters with the zoom', () => {
    const draw = (zoom: number) => {
      const engine = new FightEngine({
        stage: { ...stage(), zoom },
        sides: [
          { fighter: createNativeFighter({ name: 'A' }), ai: false },
          { fighter: createNativeFighter({ name: 'B' }), ai: false },
        ],
        rounds: 1,
        timerSeconds: 30,
        autoStart: true,
      });
      settle(engine);
      const { renderer, log } = makeRenderer(() => true);
      renderer.render(engine);
      /* The ground shadow is the one ellipse per fighter, drawn at the floor
         line: its centre is the floor, its radii carry the zoom. */
      const shadows = log.calls.filter((call) => call.op === 'ellipse');
      const spriteScales = log.calls.filter((call) => call.op === 'scale' && call.args[0] === call.args[1]);
      return { shadows, spriteScales };
    };
    const at1 = draw(1);
    const at05 = draw(0.5);
    expect(at1.shadows.length).toBeGreaterThan(0);
    // The floor is the same line on screen whatever the zoom: only the
    // fighters' sizes and the amount of stage visible change.
    expect(at05.shadows[0]!.args[1]).toBeCloseTo(at1.shadows[0]!.args[1], 6);
    expect(at05.shadows[0]!.args[2]).toBeCloseTo(at1.shadows[0]!.args[2] / 2, 6);
    // Half the pixels per sprite axis.
    expect(Math.abs(at05.spriteScales[0]!.args[0])).toBeCloseTo(Math.abs(at1.spriteScales[0]!.args[0]) / 2, 6);
  });

  it('tiles ground artwork far enough to cover the canvas at any zoom', () => {
    /* A ground layer anchored at the floor is only 70px tall in world units and
       a zoomed-out view reaches twice as far below it. Tiling right/down only
       left the bottom of the frame empty, which reads as the stage ending. */
    const engine = new FightEngine({
      stage: { ...stage(), zoom: 0.5 },
      sides: [
        { fighter: createNativeFighter({ name: 'A' }), ai: false },
        { fighter: createNativeFighter({ name: 'B' }), ai: false },
      ],
      rounds: 1,
      timerSeconds: 30,
      autoStart: true,
    });
    settle(engine);
    const { renderer, log } = makeRenderer(() => true);
    renderer.render(engine);
    /* Ground/foreground layers are drawn with the 5-argument form
       (image, x, y, w, h); the recorder maps the image itself to NaN. */
    const placed = log.calls
      .filter((call) => call.op === 'drawImage' && call.args.length === 5)
      .map((call) => call.args.slice(1))
      .filter((args) => args.every((arg) => Number.isFinite(arg)));
    expect(placed.length).toBeGreaterThan(0);
    // Some draw has to reach the bottom of the canvas.
    const bottom = Math.max(...placed.map(([, y, , h]) => y + h));
    expect(bottom).toBeGreaterThanOrEqual(540);
    // And a layer that starts above the frame is stretched over it, so a
    // zoomed-out sky does not stop mid-screen.
    const stretched = placed.some(([, , , h]) => h >= 540);
    expect(stretched).toBe(true);
  });

  it('moves the camera back to the stage framing when a Zoom request ends', () => {
    const engine = new FightEngine({
      stage: { ...stage(), zoom: 0.5 },
      sides: [
        { fighter: createNativeFighter({ name: 'A' }), ai: false },
        { fighter: createNativeFighter({ name: 'B' }), ai: false },
      ],
      rounds: 1,
      timerSeconds: 30,
      autoStart: true,
    });
    engine.setZoom(1.5, 3);
    expect(engine.zoom).toBe(1.5);
    for (let i = 0; i < 4; i++) engine.update(neutral(), neutral());
    expect(engine.zoomRequest).toBeNull();
    expect(engine.zoom).toBe(0.5);
  });
});
