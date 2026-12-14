import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { decodeLz5, decodeRle5, decodeRle8, parseSff, writeSffV2 } from '../src/fight/mugen/sff';
import { encodePng } from '../src/data/png';
import { installDom } from './dom';
import { importMugenFighter } from '../src/fight/mugen/import';
import { preloadFighterImages } from '../src/fight/render';

/* Decoder-level checks for the three compressed SFF formats, plus the real
   Kung Fu Man sheet. The decoders are ports of Ikemen GO's image.go; these
   tests pin the behaviours that a "reasonable" reimplementation gets wrong. */

describe('RLE8 (format 2)', () => {
  it('expands counts of one byte and literal bytes', () => {
    // 0x43 = run of 3 x 0x07, then two literals 0x09 0x0a.
    const out = decodeRle8(new Uint8Array([0x43, 0x07, 0x09, 0x0a]), 5);
    expect([...out]).toEqual([7, 7, 7, 9, 10]);
  });

  it('fills the whole requested size and stops at the end', () => {
    const out = decodeRle8(new Uint8Array([0x4f, 0x00]), 15);
    expect(out).toHaveLength(15);
    expect([...out]).toEqual(Array(15).fill(0));
  });
});

describe('RLE5 (format 3)', () => {
  it('splits a tag byte into run length and colour', () => {
    // Run of 3; second byte 0x80 = no extra groups, explicit colour follows.
    const out = decodeRle5(new Uint8Array([0x03, 0x80, 0x02]), 3);
    expect([...out]).toEqual([2, 2, 2]);
  });

  it('reads the high bit of the second byte as an explicit colour', () => {
    // Run length 2, then 0x82 = one colour (0x02) whose value follows.
    const out = decodeRle5(new Uint8Array([0x02, 0x82, 0x09]), 2);
    expect([...out]).toEqual([9, 9]);
  });

  it('walks a multi-colour group', () => {
    // The first byte's count is repeats *after* the first pixel, so rl = 0
    // paints one pixel and rl = 1 paints two. Group 1 is an explicit colour 1,
    // group 2 is colour 2 with rl = 0.
    const out = decodeRle5(new Uint8Array([0x00, 0x81, 0x01, 0x02]), 2);
    expect([...out]).toEqual([1, 2]);
  });

  it('treats the run length as repeats after the first pixel', () => {
    // rl = 2 with no extra groups paints three pixels.
    const out = decodeRle5(new Uint8Array([0x02, 0x80, 0x07]), 3);
    expect([...out]).toEqual([7, 7, 7]);
  });
});

describe('LZ5 (format 4)', () => {
  it('decodes an all-literal stream', () => {
    // control 0x00 = literals only. 0xe2 = n 7, value 2. Then 0x03 -> n=11.
    const out = decodeLz5(new Uint8Array([0x00, 0xe2, 0x03]), 7);
    expect([...out]).toEqual(Array(7).fill(2));
  });

  it('decodes a short back-reference (the case the old decoder dropped)', () => {
    // control 0b00000010: byte 0 literal, byte 1 back-reference.
    // 0xe4 -> 7 x 4; then 0x02 -> d = 0x02, n = 2, d = next + 1 = 1.
    const out = decodeLz5(new Uint8Array([0x02, 0xe4, 0x02, 0x00]), 16);
    expect(out[0]).toBe(4);
    expect(out[7]).toBe(4);
    // Copy distance 1 repeats the previous pixel, it does not emit black.
    expect(out[8]).toBe(4);
    expect(out[9]).toBe(4);
  });

  it('reads extended distances and long copies', () => {
    // Control 0b100: two literals then a back-reference.
    const stream = new Uint8Array([
      0x04,
      0x21, // n 1, value 1
      0x21, // n 1, value 1
      0x00, 0x00, 0x04, // d & 0x3f == 0: d = 1, n = 4 + 2 = 6
    ]);
    const out = decodeLz5(stream, 8);
    expect([...out]).toEqual(Array(8).fill(1));
  });
});

const KFM_SFF = 'samples/mugen/kfm720/kfm720.sff';

function parseFiles(): { path: string; data: Uint8Array }[] {
  const names = ['kfm720.def', 'kfm720.air', 'kfm720.cns', 'kfm720.sff', 'kfm720.cmd', 'kfm.snd'];
  return names.map((name) => ({
    path: `samples/mugen/kfm720/${name}`,
    data: new Uint8Array(readFileSync(`samples/mugen/kfm720/${name}`)),
  }));
}

describe.skipIf(!existsSync(KFM_SFF))('Kung Fu Man sprite sheet', () => {
  const sff = parseSff(new Uint8Array(readFileSync(KFM_SFF)));

  it('reads every sprite without warnings', () => {
    expect(sff.version).toBe(2);
    expect(sff.sprites.size).toBe(281);
    expect(sff.warnings).toEqual([]);
  });

  it('decodes sprites to real images rather than streaks', () => {
    // A streaked decode shows up as far more distinct colours than the
    // palette can hold, and as scanlines of noise. KFM is 15-colour art.
    const sprite = sff.sprites.get('0,0')!;
    expect(sprite.width).toBe(188);
    expect(sprite.height).toBe(424);
    expect(sprite.axisX).toBe(72);
    expect(sprite.axisY).toBe(420);
    const colors = new Set<string>();
    for (let i = 0; i < sprite.rgba!.length; i += 4) {
      colors.add(`${sprite.rgba![i]},${sprite.rgba![i + 1]},${sprite.rgba![i + 2]},${sprite.rgba![i + 3]}`);
    }
    expect(colors.size).toBeLessThanOrEqual(20);
    expect(sprite.src.startsWith('data:image/png;base64,')).toBe(true);
  });

  it('gives every pose the same palette', () => {
    const paletteOf = (key: string): string => {
      const sprite = sff.sprites.get(key)!;
      const colors = new Set<string>();
      for (let i = 0; i < sprite.rgba!.length; i += 4) {
        if (sprite.rgba![i + 3] === 0) continue;
        colors.add(`${sprite.rgba![i]},${sprite.rgba![i + 1]},${sprite.rgba![i + 2]}`);
      }
      return [...colors].sort().join('|');
    };
    expect(paletteOf('0,0')).toBe(paletteOf('200,0'));
    const idle = paletteOf('0,0').split('|');
    expect(idle).toHaveLength(14);
    // Skin, headband and hair colours that actually belong to the character.
    expect(idle).toContain('210,171,150');
    expect(idle).toContain('53,86,151');
    expect(idle).toContain('82,82,108');
  });

  it('resolves linked entries instead of leaving them blank', () => {
    // 41 of KFM's entries carry no pixel data of their own: they link to a
    // sibling entry (his knockdown sprite links to a fall frame, every "hard"
    // hit links to the "medium" one). A blank link is an invisible fighter.
    for (const key of ['5040,0', '5041,10', '5011,0', '5002,0', '5032,30', '5062,0']) {
      const sprite = sff.sprites.get(key);
      expect(sprite, `${key} should exist`).toBeTruthy();
      let opaque = 0;
      for (let i = 3; i < sprite!.rgba!.length; i += 4) if (sprite!.rgba![i]) opaque++;
      expect(opaque, `${key} should have visible pixels`).toBeGreaterThan(1000);
    }
    // Every sprite in the sheet draws something.
    let blank = 0;
    for (const sprite of sff.sprites.values()) {
      let opaque = 0;
      for (let i = 3; i < sprite.rgba!.length; i += 4) if (sprite.rgba![i]) opaque++;
      if (opaque === 0) blank++;
    }
    expect(blank).toBe(0);
  });

  it('keeps a linked entry axis while borrowing the target pixels', () => {
    // 5040,0 says where it goes (196,180); the sprite it links to sits at
    // (196,320). Using the target's axis would bury him in the floor.
    const fall = sff.sprites.get('5040,0')!;
    const stand = sff.sprites.get('0,0')!;
    expect(fall.axisX).toBe(196);
    expect(fall.axisY).toBe(180);
    expect(fall.width).toBe(396);
    expect(fall.height).toBe(208);
    expect(stand.axisY).toBe(420);
  });

  it('resolves the portrait sprites', () => {
    for (const key of ['9000,0', '9000,1']) {
      const sprite = sff.sprites.get(key);
      expect(sprite).toBeTruthy();
      expect(sprite!.width).toBeGreaterThan(50);
    }
  });

  it('can start decoding every sprite before the round begins', () => {
    const dom = installDom();
    const requested: string[] = [];
    (dom.window as unknown as { Image: unknown }).Image = class {
      complete = false;
      naturalWidth = 0;
      set src(value: string) { requested.push(value); }
    };
    (globalThis as unknown as { Image: unknown }).Image = (dom.window as unknown as { Image: unknown }).Image;
    const fighter = importMugenFighter(parseFiles(), 'kfm720.def').value;
    preloadFighterImages([fighter]);
    // Every distinct image is queued for decode exactly once. Linked sprites
    // share their target's PNG, so there are fewer images than sprites.
    const sources = new Set(Object.values(fighter.sprites).map((sprite) => sprite.src));
    expect(requested).toHaveLength(sources.size);
    expect(new Set(requested).size).toBe(requested.length);
    expect(sources.size).toBeLessThan(Object.keys(fighter.sprites).length);
    dom.window.close();
  });

  it('keeps index 0 transparent and index 1 opaque', () => {
    const sprite = sff.sprites.get('0,0')!;
    const alpha = new Set<number>();
    for (let i = 3; i < sprite.rgba!.length; i += 4) alpha.add(sprite.rgba![i]);
    expect(alpha.has(0)).toBe(true);
    expect(alpha.has(255)).toBe(true);
    expect([...alpha].every((a) => a === 0 || a === 255)).toBe(true);
  });
});

/* -------------------------------------------------------------------------
   SFF v1 stores one palette for the whole sheet. Only the first subfile of a
   palette bank embeds the 0x0C + 768-byte table; everything after it carries
   indices and the shared-palette flag. Decoding those entries without the
   bank turns the whole character black.
   ------------------------------------------------------------------------- */

/** A tiny 8-bit PCX, optionally with an embedded palette. */
function buildPcx(width: number, height: number, pixels: number[], palette?: number[]): Uint8Array {
  const bytesPerLine = width + (width & 1);
  const header = new Uint8Array(128);
  header[0] = 0x0a;
  header[1] = 5;
  header[2] = 1;
  header[3] = 8;
  header[8] = width - 1;
  header[10] = height - 1;
  header[65] = 1;
  header[66] = bytesPerLine;
  header[68] = 1;
  const body: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < bytesPerLine; x++) {
      const value = x < width ? pixels[y * width + x] : 0;
      if ((value & 0xc0) === 0xc0) body.push(0xc1, value);
      else body.push(value);
    }
  }
  const paletteBytes = palette ? [0x0c, ...palette] : [];
  const out = new Uint8Array(128 + body.length + paletteBytes.length);
  out.set(header);
  out.set(body, 128);
  out.set(paletteBytes, 128 + body.length);
  return out;
}

/** Two 4x4 sprites: the first owns the palette, the second shares it. */
function buildSffV1SharedPalette(): Uint8Array {
  const palette = new Array(768).fill(0);
  // index 1 = (10,20,30), index 2 = (40,50,60)
  palette.splice(3, 3, 10, 20, 30);
  palette.splice(6, 3, 40, 50, 60);
  const pixels = [1, 2, 1, 2, 2, 1, 2, 1, 1, 1, 2, 2, 2, 2, 1, 1];
  const images = [buildPcx(4, 4, pixels, palette), buildPcx(4, 4, pixels)];
  const total = 512 + images.reduce((sum, image) => sum + 32 + image.length, 0);
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < 11; i++) bytes[i] = 'ElecbyteSpr'.charCodeAt(i);
  bytes[13] = 1;
  bytes[15] = 1;
  view.setUint32(20, images.length, true);
  view.setUint32(24, 512, true);
  let offset = 512;
  images.forEach((image, index) => {
    const next = index + 1 < images.length ? offset + 32 + image.length : 0;
    view.setUint32(offset, next, true);
    view.setUint32(offset + 4, image.length, true);
    view.setUint16(offset + 8, 3, true);
    view.setUint16(offset + 10, 4, true);
    view.setUint16(offset + 12, 0, true);
    view.setUint16(offset + 14, index, true);
    bytes.set(image, offset + 32);
    offset += 32 + image.length;
  });
  return bytes;
}

describe('SFF v1 shared palette', () => {
  const sff = parseSff(buildSffV1SharedPalette());

  it('decodes a sprite that carries the palette', () => {
    const sprite = sff.sprites.get('0,0')!;
    expect(sprite.width).toBe(4);
    expect(sprite.height).toBe(4);
    expect(sprite.axisX).toBe(3);
    expect(sprite.axisY).toBe(4);
    expect([...sprite.rgba!.subarray(0, 4)]).toEqual([10, 20, 30, 255]);
    expect([...sprite.rgba!.subarray(4, 8)]).toEqual([40, 50, 60, 255]);
  });

  it('applies the shared palette to the next subfile instead of drawing it black', () => {
    const sprite = sff.sprites.get('0,1')!;
    expect([...sprite.rgba!.subarray(0, 4)]).toEqual([10, 20, 30, 255]);
    expect([...sprite.rgba!.subarray(4, 8)]).toEqual([40, 50, 60, 255]);
    const colors = new Set<number>();
    for (let i = 0; i < sprite.rgba!.length; i += 4) if (sprite.rgba![i + 3]) colors.add(sprite.rgba![i]);
    expect(colors.size).toBe(2);
  });
});

describe('SFF v2 writer', () => {
  it('round-trips true-colour sprites through the reader', () => {
    const rgba = new Uint8Array(4 * 4 * 4);
    for (let i = 0; i < 16; i++) rgba.set([i * 16, 255 - i * 16, i * 8, i === 0 ? 0 : 255], i * 4);
    const bytes = writeSffV2([
      { group: 0, image: 0, width: 4, height: 4, axisX: 2, axisY: 3, rgba },
      { group: 9000, image: 1, width: 4, height: 4, axisX: -1, axisY: 4, rgba },
    ]);
    const sff = parseSff(bytes);
    expect(sff.version).toBe(2);
    expect(sff.warnings).toEqual([]);
    expect([...sff.sprites.keys()]).toEqual(['0,0', '9000,1']);
    const sprite = sff.sprites.get('0,0')!;
    expect([sprite.width, sprite.height, sprite.axisX, sprite.axisY]).toEqual([4, 4, 2, 3]);
    const stored = Uint8Array.from(Buffer.from(sprite.src.split(',')[1], 'base64'));
    expect([...stored]).toEqual([...encodePng(4, 4, rgba)]);
    expect(sff.sprites.get('9000,1')!.axisX).toBe(-1);
  });
});
