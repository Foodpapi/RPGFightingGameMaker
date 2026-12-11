/* Colour transforms: PalFX / AllPalFX / BGPalFX / RemapPal.

   These were accepted no-ops, which meant super flashes, hit flashes and stage
   tints never appeared: a character that flashes white when it powers up just
   stood still. The model here is MUGEN's own per-channel transform,

     out = ((in + add) * mul/256 + add2) * mul2/256          (clamped)

   plus an optional `sinadd` sine wave so an effect can pulse. The maths is
   tested directly, and the renderer is tested with a real 2D canvas stub that
   runs the pixel pass, so a regression that stops actually recolouring pixels
   fails here instead of silently drawing the source art. */

import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { getBuiltinStage } from '../src/data/art';
import { FightStage, Fighter } from '../src/data/types';
import { FightEngine } from '../src/fight/engine';
import { createNativeFighter } from '../src/fight/nativeArt';
import { importMugenFighter, MugenFile } from '../src/fight/mugen/import';
import { clearImageCache, FightRenderer } from '../src/fight/render';
import { newPaletteEffect, paletteIsNeutral, paletteLut } from '../src/fight/runtime';

const KFM_DIR = 'samples/mugen/kfm720';

function loadFolder(dir: string): MugenFile[] {
  const files: MugenFile[] = [];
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

function stage(): FightStage {
  const builtin = getBuiltinStage('verdant');
  return {
    id: 'stage_pal',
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

function controller(type: string, params: Record<string, string>, trigger = 'Time = 0') {
  return {
    type,
    params: Object.entries(params).map(([key, value]) => ({ key, value })),
    triggerAll: [],
    triggers: [trigger],
    triggerGroups: [[trigger]],
  };
}

const neutral = () => ({ up: false, down: false, left: false, right: false, buttons: [] as string[] });

/** KFM with a state that runs whichever palette controller we ask for. */
function withPaletteState(kfm: Fighter, type: string, params: Record<string, string>): Fighter {
  kfm.states.push({
    id: 7100, name: 'Test Palette', type: 'S', moveType: 'A', physics: 'S',
    anim: 0, ctrl: false, controllers: [controller(type, params)],
  });
  return kfm;
}

function engineWith(fighter: Fighter): FightEngine {
  return new FightEngine({
    stage: stage(),
    sides: [
      { fighter, ai: false },
      { fighter: createNativeFighter({ name: 'Dummy', palette: 'crimson' }), ai: false },
    ],
    rounds: 1,
    timerSeconds: 90,
    autoStart: true,
  });
}

function settle(engine: FightEngine): void {
  for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
}

/**
 * A canvas stub that really implements `getImageData`/`putImageData`, so the
 * renderer's tint pass manipulates actual pixels instead of being short-
 * circuited. Tracks the toDataURL payload for assertions.
 */
function pixelCanvas() {
  const state = { lastPixels: new Uint8ClampedArray(0), dataUrls: [] as string[], tints: 0 };
  const makeCtx = (): CanvasRenderingContext2D => {
    let buffer = new Uint8ClampedArray(4 * 2 * 2);
    const target: Record<string, unknown> = {
      drawImage: () => {
        // Pretend the source is a 2x2 mid-grey opaque block.
        buffer = new Uint8ClampedArray([128, 128, 128, 255, 128, 128, 128, 255, 128, 128, 128, 255, 128, 128, 128, 255]);
      },
      save: () => {}, restore: () => {}, translate: () => {}, scale: () => {}, rotate: () => {},
      clearRect: () => {}, fillRect: () => {}, beginPath: () => {}, closePath: () => {}, moveTo: () => {},
      lineTo: () => {}, arc: () => {}, arcTo: () => {}, ellipse: () => {}, fill: () => {}, stroke: () => {},
      quadraticCurveTo: () => {}, bezierCurveTo: () => {}, strokeStyle: '', fillStyle: '',
      lineWidth: 1, globalAlpha: 1, globalCompositeOperation: 'source-over', font: '',
      fillText: () => {}, strokeText: () => {}, clip: () => {}, setLineDash: () => {}, rect: () => {},
      roundRect: () => {}, transform: () => {}, resetTransform: () => {}, strokeRect: () => {},
      drawImage2: () => {},
      createLinearGradient: () => ({ addColorStop: () => {} }),
      createRadialGradient: () => ({ addColorStop: () => {} }),
      createPattern: () => ({}),
      measureText: () => ({ width: 10 }),
      getImageData: () => ({ data: new Uint8ClampedArray(buffer) }),
      putImageData: (pixels: { data: Uint8ClampedArray }) => {
        buffer = new Uint8ClampedArray(pixels.data);
        state.lastPixels = buffer;
      },
    };
    return new Proxy(target, {
      get: (t, prop) => (prop in t ? t[prop as string] : undefined),
      set: (t, prop, value) => { t[prop as string] = value; return true; },
    }) as unknown as CanvasRenderingContext2D;
  };

  class FakeImage {
    complete = true;
    naturalWidth = 2;
    naturalHeight = 2;
    decoding = 'async';
    private _src = '';
    get src(): string { return this._src; }
    set src(value: string) {
      this._src = value;
      if (value.startsWith('data:')) state.dataUrls.push(value);
    }
  }
  clearImageCache();
  (globalThis as unknown as { Image: unknown }).Image = FakeImage;
  (globalThis as unknown as { document: unknown }).document = {
    createElement: (tag: string) => {
      if (tag !== 'canvas') return {};
      return {
        width: 0,
        height: 0,
        getContext: () => makeCtx(),
        toDataURL: () => {
          state.tints++;
          return 'data:image/png;base64,TINTED';
        },
      };
    },
  };
  const shell = { width: 960, height: 540, getContext: () => makeCtx() } as unknown as HTMLCanvasElement;
  return { shell, state };
}

describe('PalFX channel maths', () => {
  it('leaves colours alone when neutral and scales them when multiplied', () => {
    const idle = newPaletteEffect();
    expect(paletteIsNeutral(idle)).toBe(true);

    const flash = newPaletteEffect();
    flash.time = 10;
    flash.mul = [512, 512, 512];
    expect(paletteIsNeutral(flash)).toBe(false);

    const lut = paletteLut(flash);
    // 128 * 512/256 = 256 -> clamped to 255.
    expect(lut.r[128]).toBe(255);
    // 64 * 2 = 128, unstretched.
    expect(lut.g[64]).toBe(128);
    // Mid-grey doubled is a white flash, which is exactly what a super looks
    // like in MUGEN.
    expect(lut.b[200]).toBe(255);
  });

  it('applies add and add2 around the multiply, in MUGEN order', () => {
    const effect = newPaletteEffect();
    effect.time = 5;
    // out = ((in + add) * mul/256 + add2) * mul2/256
    effect.add = [20, 0, 0];
    effect.mul = [256, 256, 256];
    effect.add2 = [10, 0, 0];
    effect.mul2 = [256, 256, 256];
    const lut = paletteLut(effect);
    expect(lut.r[100]).toBe(130);
    expect(lut.g[100]).toBe(100);
  });

  it('oscillates when sinadd has a period', () => {
    const effect = newPaletteEffect();
    effect.time = 40;
    effect.sinadd = [60, 60, 60];
    effect.sinPeriod = 8;
    // The wave must actually move values frame to frame.
    const at0 = paletteLut(effect, 0).r[100];
    const at2 = paletteLut(effect, 2).r[100];
    const at6 = paletteLut(effect, 6).r[100];
    expect(at0).toBe(100);
    expect(at2).not.toBe(at0);
    expect(at6).not.toBe(at0);
    // ...and never escape the byte range.
    for (const tick of [0, 1, 2, 3, 4, 5, 6, 7]) {
      const value = paletteLut(effect, tick).r[255];
      expect(value).toBeLessThanOrEqual(255);
      expect(value).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('PalFX controller', () => {
  it('records a live effect and expires it after `time`', () => {
    let kfm = importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value;
    kfm = withPaletteState(kfm, 'PalFX', { time: '5', mul: '512,512,512' });
    const engine = engineWith(kfm);
    settle(engine);
    expect(engine.fighters[0].activePalette()).toBeNull();

    engine.fighters[0].setState(7100, true);
    engine.update(neutral(), neutral());
    const effect = engine.fighters[0].activePalette();
    expect(effect).not.toBeNull();
    expect(effect!.mul).toEqual([512, 512, 512]);

    for (let i = 0; i < 8; i++) engine.update(neutral(), neutral());
    expect(engine.fighters[0].activePalette()).toBeNull();
  });

  it('exposes PalFXVar so characters can gate on their own tint', () => {
    let kfm = importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value;
    kfm = withPaletteState(kfm, 'PalFX', { time: '20', add: '30,0,0' });
    const engine = engineWith(kfm);
    settle(engine);
    engine.fighters[0].setState(7100, true);
    engine.update(neutral(), neutral());

    const call = (name: string, args: unknown[]) =>
      (engine.fighters[0] as unknown as { callTrigger: (n: string, a: unknown[]) => number }).callTrigger(name, args);
    expect(call('palfxvar', [0, 0])).toBeGreaterThan(0); // time
    expect(call('palfxvar', [1, 0])).toBe(30); // add, red
    expect(call('palfxvar', [2, 1])).toBe(256); // mul, green
  });

  it('lets AllPalFX reach the other fighter, which is how a super flash works', () => {
    let kfm = importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value;
    kfm = withPaletteState(kfm, 'AllPalFX', { time: '10', mul: '400,400,400' });
    const engine = engineWith(kfm);
    settle(engine);
    engine.fighters[0].setState(7100, true);
    engine.update(neutral(), neutral());

    const shadow = createNativeFighter({ name: 'Dummy', palette: 'crimson' });
    void shadow;
    // The other fighter sees the flash too, even though it ran no controller.
    expect(engine.fighters[1].activePalette()).not.toBeNull();
    expect(engine.fighters[1].activePalette()!.mul).toEqual([400, 400, 400]);
    expect(engine.fighters[0].activePalette()).not.toBeNull();
  });

  it('targets the stage background with BGPalFX', () => {
    let kfm = importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value;
    kfm = withPaletteState(kfm, 'BGPalFX', { time: '6', mul: '300,300,300' });
    const engine = engineWith(kfm);
    settle(engine);
    engine.fighters[0].setState(7100, true);
    engine.update(neutral(), neutral());
    expect(engine.backgroundPalette).not.toBeNull();
    expect(engine.backgroundPalette!.mul).toEqual([300, 300, 300]);

    for (let i = 0; i < 8; i++) engine.update(neutral(), neutral());
    expect(engine.backgroundPalette).toBeNull();
  });

  it('records RemapPal requests instead of dropping them', () => {
    let kfm = importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value;
    kfm = withPaletteState(kfm, 'RemapPal', { source: '1,1', dest: '2,1' });
    const engine = engineWith(kfm);
    settle(engine);
    engine.fighters[0].setState(7100, true);
    engine.update(neutral(), neutral());
    expect(engine.fighters[0].paletteRemaps.get('1,1')).toBe('2,1');
  });
});

describe('PalFX rendering', () => {
  it('recolours pixels through a real canvas pass', () => {
    const { shell, state } = pixelCanvas();
    let kfm = importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value;
    kfm = withPaletteState(kfm, 'PalFX', { time: '30', mul: '512,512,512' });
    const engine = engineWith(kfm);
    settle(engine);
    engine.fighters[0].setState(7100, true);
    engine.update(neutral(), neutral());

    const renderer = new FightRenderer(shell);
    state.tints = 0;
    state.lastPixels = new Uint8ClampedArray(0);
    renderer.render(engine);

    // A tinted copy was produced (one per distinct sprite + transform)...
    expect(state.tints).toBeGreaterThan(0);
    // ...and the pixel pass brightened 128 -> 255 (mid-grey doubled, clamped).
    expect(state.lastPixels.length).toBeGreaterThan(0);
    expect(state.lastPixels[0]).toBe(255);
  });

  it('draws the untinted sprite when no effect is active', () => {
    const { shell, state } = pixelCanvas();
    const kfm = importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value;
    const engine = engineWith(kfm);
    settle(engine);
    expect(engine.fighters[0].activePalette()).toBeNull();

    const renderer = new FightRenderer(shell);
    state.tints = 0;
    renderer.render(engine);
    // No recolour pass at all: the source art is drawn directly.
    expect(state.tints).toBe(0);
  });
});

describe('PalFX on a real character', () => {
  it('plays KFM\'s authored "Blink Yellow" super flash', () => {
    const kfm = importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value;
    const engine = engineWith(kfm);
    settle(engine);
    // State 1020 is KFM's super. Its PalFX is
    //   time = 20, add = 32,16,0, sinadd = 64,32,5,3
    // i.e. a three-tick yellow pulse - the author's own "Blink Yellow".
    engine.fighters[0].setState(1020, true);
    const samples: [number, number][] = [];
    for (let i = 0; i < 20; i++) {
      engine.update(neutral(), neutral());
      const effect = engine.fighters[0].activePalette();
      if (!effect) continue;
      const lut = paletteLut(effect, engine.frame);
      samples.push([lut.r[128], lut.b[128]]);
    }
    expect(samples.length).toBeGreaterThan(10);
    // Red climbs noticeably higher than blue: the tint is yellow, not neutral.
    const maxRed = Math.max(...samples.map(([r]) => r));
    const maxBlue = Math.max(...samples.map(([, b]) => b));
    expect(maxRed).toBeGreaterThan(180);
    expect(maxRed - maxBlue).toBeGreaterThan(30);
    // ...and it pulses rather than holding one value.
    expect(new Set(samples.map(([r]) => r)).size).toBeGreaterThan(1);
  });
});

describe('Alternate palettes (.act)', () => {
  /** A plausible 768-byte ACT table: a blue -> green ramp. */
  function actBytes(): Uint8Array {
    const bytes = new Uint8Array(768);
    for (let i = 0; i < 256; i++) {
      bytes[i * 3] = i === 0 ? 0 : 20; // some red
      bytes[i * 3 + 1] = i; // green ramp
      bytes[i * 3 + 2] = i === 0 ? 0 : 30; // little blue
    }
    return bytes;
  }

  it('loads `pal2`..`pal12` and swaps the drawn sprite set', () => {
    const files = loadFolder(KFM_DIR);
    // Point the DEF at a palette that does not exist yet, then add it.
    const def = files.find((file) => file.path.endsWith('kfm720.def'))!;
    const defText = new TextDecoder().decode(def.data).replace(
      'sprite  = kfm720.sff',
      'sprite  = kfm720.sff\npal2    = pal2.act',
    );
    def.data = new TextEncoder().encode(defText);
    files.push({ path: 'samples/mugen/kfm720/pal2.act', data: actBytes() });

    const kfm = importMugenFighter(files, 'kfm720.def').value;
    expect(kfm.palettes).toBeDefined();
    expect(Object.keys(kfm.palettes!)).toContain('pal2');

    const engine = engineWith(kfm);
    settle(engine);
    const fighter = engine.fighters[0];
    const firstKey = Object.keys(kfm.sprites)[0];
    const defaultSrc = fighter.spriteFor(firstKey)!.src;

    expect(fighter.setPaletteSlot('pal2')).toBe(true);
    const swappedSrc = fighter.spriteFor(firstKey)!.src;
    // Same geometry, different artwork: the character really changed colour.
    expect(swappedSrc).not.toBe(defaultSrc);
    expect(fighter.spriteFor(firstKey)!.w).toBe(kfm.sprites[firstKey].w);

    // `pal1` (or `default`) goes back to the source art.
    expect(fighter.setPaletteSlot('pal1')).toBe(true);
    expect(fighter.spriteFor(firstKey)!.src).toBe(defaultSrc);

    // An unknown slot is refused rather than blanking the character.
    expect(fighter.setPaletteSlot('pal99')).toBe(false);
    expect(fighter.spriteFor(firstKey)!.src).toBe(defaultSrc);
  });

  it('warns instead of failing when a referenced palette file is missing', () => {
    const files = loadFolder(KFM_DIR);
    const def = files.find((file) => file.path.endsWith('kfm720.def'))!;
    const defText = new TextDecoder().decode(def.data).replace(
      'sprite  = kfm720.sff',
      'sprite  = kfm720.sff\npal3    = missing.act',
    );
    def.data = new TextEncoder().encode(defText);
    const result = importMugenFighter(files, 'kfm720.def');
    expect(result.value.name).toBeTruthy();
    expect(result.warnings.some((w) => /palette 3/i.test(w))).toBe(true);
  });

  it('recolours through RemapPal, closing the loop with the renderer', () => {
    const files = loadFolder(KFM_DIR);
    const def = files.find((file) => file.path.endsWith('kfm720.def'))!;
    const defText = new TextDecoder().decode(def.data).replace(
      'sprite  = kfm720.sff',
      'sprite  = kfm720.sff\npal2    = pal2.act',
    );
    def.data = new TextEncoder().encode(defText);
    files.push({ path: 'samples/mugen/kfm720/pal2.act', data: actBytes() });

    const kfm = importMugenFighter(files, 'kfm720.def').value;
    kfm.states.push({
      id: 7101, name: 'Remap', type: 'S', moveType: 'A', physics: 'S',
      anim: 0, ctrl: false,
      controllers: [controller('RemapPal', { source: '1,1', dest: 'pal2' })],
    });
    const engine = engineWith(kfm);
    settle(engine);
    expect(engine.fighters[0].paletteSlot).toBeNull();

    engine.fighters[0].setState(7101, true);
    engine.update(neutral(), neutral());
    expect(engine.fighters[0].paletteSlot).toBe('pal2');
  });
});

describe('Alternate palette payload', () => {
  it('stores only referenced sprites, not the whole SFF per palette', () => {
    const files = loadFolder(KFM_DIR);
    const def = files.find((file) => file.path.endsWith('kfm720.def'))!;
    def.data = new TextEncoder().encode(
      new TextDecoder().decode(def.data).replace(
        'sprite  = kfm720.sff',
        'sprite  = kfm720.sff\npal2    = pal2.act\npal3    = pal3.act',
      ),
    );
    const act = () => {
      const bytes = new Uint8Array(768);
      for (let i = 0; i < 256; i++) {
        bytes[i * 3] = 20;
        bytes[i * 3 + 1] = i;
        bytes[i * 3 + 2] = 30;
      }
      return bytes;
    };
    files.push({ path: 'samples/mugen/kfm720/pal2.act', data: act() });
    files.push({ path: 'samples/mugen/kfm720/pal3.act', data: act() });

    const kfm = importMugenFighter(files, 'kfm720.def').value;
    const defaultKeys = Object.keys(kfm.sprites).length;
    expect(defaultKeys).toBeGreaterThan(0);
    for (const slot of ['pal2', 'pal3']) {
      // Roughly one entry per referenced sprite: a few sprites are placeholder
      // art that only exists in the default map, hence the tolerance.
      expect(Object.keys(kfm.palettes![slot]).length).toBeGreaterThan(defaultKeys * 0.9);
      expect(Object.keys(kfm.palettes![slot]).length).toBeLessThanOrEqual(defaultKeys);
    }
    // The point of the exercise: palettes must not dwarf the base sprite set.
    const spritesBytes = JSON.stringify(kfm.sprites).length;
    const paletteBytes = JSON.stringify(kfm.palettes).length;
    expect(paletteBytes).toBeLessThan(spritesBytes * 2.5);
  });
});
