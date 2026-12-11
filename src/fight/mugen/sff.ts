import { Pix } from '../../data/png';
import { bytesToDataUrl } from '../../util';

/* =========================================================================
   SFF v1 / v2 sprite sheet reader, ported from the documented formats and
   cross-checked against Ikemen GO's image.go.
   Outputs browser-ready PNG data URLs plus sprite metadata.
   ========================================================================= */

export interface SffSprite {
  group: number;
  image: number;
  width: number;
  height: number;
  axisX: number;
  axisY: number;
  /** PNG data URL ready for drawImage. */
  src: string;
  /** RGBA pixels, kept for tests / tinting. */
  rgba?: Uint8Array;
  paletteIndex?: number;
}

export interface SffFile {
  version: number;
  sprites: Map<string, SffSprite>;
  warnings: string[];
}

const spriteKey = (g: number, i: number) => `${g},${i}`;

function i16(v: number): number {
  return v > 0x7fff ? v - 0x10000 : v;
}

/* -------------------------------------------------------------------------
   The three compressed image formats.

   Each one is a byte-for-byte port of Ikemen GO's decoders
   (`Rle8Decode`, `Rle5Decode`, `Lz5Decode` in src/image.go), including its
   odd but load-bearing `i < len - 1` index guards: the final byte of the
   stream is sticky and gets re-read rather than running off the end. Getting
   these wrong does not throw, it silently produces streaked, misaligned
   images - which is exactly what a merely "reasonable" implementation does.
   ------------------------------------------------------------------------- */

/** Format 2. An 8-bit RLE stream: `0x40 | n` starts an n-byte run. */
export function decodeRle8(data: Uint8Array, outSize: number): Uint8Array {
  const out = new Uint8Array(outSize);
  if (data.length === 0) return out;
  const last = data.length - 1;
  let i = 0;
  let j = 0;
  while (j < out.length) {
    let n = 1;
    let d = data[i];
    if (i < last) i++;
    if ((d & 0xc0) === 0x40) {
      n = d & 0x3f;
      d = data[i];
      if (i < last) i++;
    }
    for (; n > 0; n--) {
      if (j < out.length) out[j++] = d;
    }
  }
  return out;
}

/**
 * Format 3. A two-tier RLE where colours carry their own run length:
 * `r:3 | dl:5` packed into one byte, with an optional colour byte.
 */
export function decodeRle5(data: Uint8Array, outSize: number): Uint8Array {
  const out = new Uint8Array(outSize);
  if (data.length === 0) return out;
  const last = data.length - 1;
  let i = 0;
  let j = 0;
  while (j < out.length) {
    let runLength = data[i];
    if (i < last) i++;
    let dataLength = data[i] & 0x7f;
    let color = 0;
    if (data[i] >> 7 !== 0) {
      // An explicit colour does *not* reset the run length; the first byte's
      // count still applies to it.
      if (i < last) i++;
      color = data[i];
    }
    if (i < last) i++;
    for (;;) {
      if (j < out.length) out[j++] = color;
      runLength--;
      if (runLength < 0) {
        dataLength--;
        if (dataLength < 0) break;
        color = data[i] & 0x1f;
        runLength = data[i] >> 5;
        if (i < last) i++;
      }
    }
  }
  return out;
}

/**
 * Format 4. MUGEN's LZ5: a bit mask selects literal runs (`n:3 | d:5`, or
 * `n = next + 8` when the tag byte's top 3 bits are zero) versus
 * back-references of 1..64 bytes, whose distance is split across bytes.
 */
export function decodeLz5(data: Uint8Array, outSize: number): Uint8Array {
  const out = new Uint8Array(outSize);
  if (data.length === 0) return out;
  const last = data.length - 1;
  const next = (): number => data[i];
  let i = 0;
  let j = 0;
  let n = 0;
  let control = data[0];
  let controlShift = 0;
  let runBuffer = 0;
  let runShift = 0;
  if (i < last) i++;
  while (j < out.length) {
    let d = data[i];
    if (i < last) i++;
    if ((control & (1 << controlShift)) !== 0) {
      // Back-reference.
      if ((d & 0x3f) === 0) {
        d = ((d << 2) | next()) + 1;
        if (i < last) i++;
        n = next() + 2;
        if (i < last) i++;
      } else {
        runBuffer = (runBuffer | ((d & 0xc0) >> runShift)) & 0xff;
        runShift += 2;
        n = d & 0x3f;
        if (runShift < 8) {
          d = next() + 1;
          if (i < last) i++;
        } else {
          d = runBuffer + 1;
          runBuffer = 0;
          runShift = 0;
        }
      }
      for (;;) {
        if (j < out.length) {
          out[j] = j - d >= 0 ? out[j - d] : 0;
          j++;
        }
        n--;
        if (n < 0) break;
      }
    } else {
      // Literal run.
      if ((d & 0xe0) === 0) {
        n = next() + 8;
        if (i < last) i++;
      } else {
        n = d >> 5;
        d &= 0x1f;
      }
      for (; n > 0; n--) {
        if (j < out.length) out[j++] = d;
      }
    }
    controlShift++;
    if (controlShift >= 8) {
      control = next();
      controlShift = 0;
      if (i < last) i++;
    }
  }
  return out;
}

function indexedToRgba(indices: Uint8Array, palette: Uint8Array | undefined, width: number, height: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const idx = indices[i] ?? 0;
    if (idx === 0) continue;
    const p = palette;
    if (p && (idx + 1) * 4 <= p.length) {
      rgba[i * 4] = p[idx * 4];
      rgba[i * 4 + 1] = p[idx * 4 + 1];
      rgba[i * 4 + 2] = p[idx * 4 + 2];
      rgba[i * 4 + 3] = 255;
    } else {
      const g = idx;
      rgba[i * 4] = g;
      rgba[i * 4 + 1] = g;
      rgba[i * 4 + 2] = g;
      rgba[i * 4 + 3] = 255;
    }
  }
  return rgba;
}

function pngFromRgba(width: number, height: number, rgba: Uint8Array): string {
  const pix = Pix.from(width, height, rgba);
  return pix.toDataUrl();
}

function decodePcx(block: Uint8Array, warn: (msg: string) => void): { width: number; height: number; rgba: Uint8Array } | null {
  if (block.length < 128) return null;
  const manufacturer = block[0];
  if (manufacturer !== 0x0a) {
    warn('SFFv1 sprite is not a PCX image.');
    return null;
  }
  const encoding = block[2];
  const bpp = block[3];
  if (bpp !== 8) {
    warn(`SFFv1 PCX has unsupported bit depth ${bpp}.`);
    return null;
  }
  const xmin = block[4] | (block[5] << 8);
  const ymin = block[6] | (block[7] << 8);
  const xmax = block[8] | (block[9] << 8);
  const ymax = block[10] | (block[11] << 8);
  const width = xmax - xmin + 1;
  const height = ymax - ymin + 1;
  if (width <= 0 || height <= 0 || width > 4096 || height > 4096) return null;
  const bytesPerLine = block[66] | (block[67] << 8);
  if (bytesPerLine <= 0) return null;
  const pixels = new Uint8Array(width * height);
  let si = 128;
  let pi = 0;
  const row = new Uint8Array(bytesPerLine);
  for (let y = 0; y < height && si < block.length; y++) {
    if (encoding === 1) {
      let x = 0;
      while (x < bytesPerLine && si < block.length) {
        const b = block[si++];
        if ((b & 0xc0) === 0xc0) {
          const count = b & 0x3f;
          const value = block[si++] ?? 0;
          for (let k = 0; k < count && x < bytesPerLine; k++) row[x++] = value;
        } else {
          row[x++] = b;
        }
      }
    } else {
      for (let x = 0; x < bytesPerLine; x++) {
        row[x] = block[si++] ?? 0;
      }
    }
    for (let x = 0; x < width && pi < pixels.length; x++) pixels[pi++] = row[x];
  }
  // find embedded 256-color palette (0x0C + 768 bytes)
  let palette: Uint8Array | null = null;
  for (let pos = block.length - 769; pos >= 128; pos--) {
    if (block[pos] === 0x0c) {
      palette = block.slice(pos + 1, pos + 769);
      break;
    }
  }
  const paletteRgba = new Uint8Array(256 * 4);
  if (palette) {
    for (let i = 0; i < 256; i++) {
      paletteRgba[i * 4] = palette[i * 3];
      paletteRgba[i * 4 + 1] = palette[i * 3 + 1];
      paletteRgba[i * 4 + 2] = palette[i * 3 + 2];
      paletteRgba[i * 4 + 3] = i === 0 ? 0 : 255;
    }
  }
  const rgba = indexedToRgba(pixels, paletteRgba, width, height);
  return { width, height, rgba };
}

interface PaletteEntry {
  colors: Uint8Array;
  /** Colours actually present in the header's `length` field. */
  count: number;
}

export function parseSff(buffer: ArrayBuffer | Uint8Array): SffFile {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const warnings: string[] = [];
  const sprites = new Map<string, SffSprite>();
  const warn = (msg: string) => {
    if (warnings.length < 60) warnings.push(msg);
  };
  const readString = (offset: number, length: number) => {
    let s = '';
    for (let i = 0; i < length; i++) s += String.fromCharCode(bytes[offset + i] ?? 0);
    return s;
  };
  if (bytes.length < 32 || readString(0, 11) !== 'ElecbyteSpr') {
    throw new Error('Not a MUGEN SFF file (missing ElecbyteSpr signature).');
  }
  const version = bytes[15] ?? 0;
  if (version !== 1 && version !== 2) {
    throw new Error(`Unsupported SFF version ${version}.`);
  }
  const u16 = (o: number) => view.getUint16(o, true);
  const u32 = (o: number) => view.getUint32(o, true);

  if (version === 1) {
    const count = u32(20);
    let headerOffset = u32(24);
    if (headerOffset === 0) headerOffset = 512;
    const spriteList: { group: number; image: number; src: string; width: number; height: number; axisX: number; axisY: number; rgba?: Uint8Array }[] = [];
    let lastPalette: Uint8Array | undefined;
    for (let i = 0; i < count; i++) {
      if (headerOffset + 32 > bytes.length) break;
      const nextOffset = u32(headerOffset);
      const dataSize = u32(headerOffset + 4);
      const axisX = i16(u16(headerOffset + 8));
      const axisY = i16(u16(headerOffset + 10));
      const group = u16(headerOffset + 12);
      const image = u16(headerOffset + 14);
      const dataOffset = headerOffset + 32;
      const end = Math.min(bytes.length, dataOffset + dataSize, nextOffset > dataOffset ? nextOffset : dataOffset + dataSize);
      const block = bytes.subarray(dataOffset, end);
      const pcx = decodePcx(block, warn);
      if (pcx) {
        // Update shared palette if this sprite embedded one
        for (let pos = block.length - 769; pos >= 128; pos--) {
          if (block[pos] === 0x0c) {
            const pal = new Uint8Array(1024);
            for (let k = 0; k < 256; k++) {
              pal[k * 4] = block[pos + 1 + k * 3];
              pal[k * 4 + 1] = block[pos + 2 + k * 3];
              pal[k * 4 + 2] = block[pos + 3 + k * 3];
              pal[k * 4 + 3] = k === 0 ? 0 : 255;
            }
            lastPalette = pal;
            break;
          }
        }
        const sprite: SffSprite = {
          group, image, width: pcx.width, height: pcx.height, axisX, axisY,
          src: pngFromRgba(pcx.width, pcx.height, pcx.rgba),
          rgba: pcx.rgba,
        };
        spriteList.push(sprite);
        const key = spriteKey(group, image);
        if (!sprites.has(key)) sprites.set(key, sprite);
        else warn(`Duplicate SFFv1 sprite ${key}.`);
      }
      if (nextOffset <= headerOffset || nextOffset >= bytes.length) break;
      headerOffset = nextOffset;
    }
    // The PCX decoder already extracts embedded palettes. Keep the shared
    // palette fallback note for completeness.
    if (lastPalette && warnings.length === 0) {
      // no-op
    }
    return { version: 1, sprites, warnings };
  }

  // SFF v2
  const firstSpriteHeader = u32(36);
  const count = u32(40);
  const firstPaletteHeader = u32(44);
  const paletteCount = u32(48);
  const lofs = u32(52);
  const tofs = u32(60);
  // Version 2.0.0.0 (and only 2.0.0.0) stores palettes as RGB with a padding
  // byte; every other revision stores real RGBA. Keep the file's own alpha
  // where it exists, because that is what MUGEN/Ikemen use for 8-bit pixels.
  const forceAlpha = bytes[13] === 0;
  const palettes: PaletteEntry[] = [];
  for (let i = 0; i < paletteCount; i++) {
    const h = firstPaletteHeader + i * 16;
    if (h + 16 > bytes.length) break;
    const link = u16(h + 6);
    const offset = u32(h + 8);
    const size = u32(h + 12);
    // A zero-length palette is a link: its contents are the linked entry's.
    let colors: Uint8Array | null = null;
    let count = 0;
    if (size > 0) {
      colors = new Uint8Array(1024);
      const base = lofs + offset;
      const n = Math.min(256, Math.floor(size / 4));
      count = n;
      for (let k = 0; k < n; k++) {
        const o = base + k * 4;
        if (o + 4 > bytes.length) { count = k; break; }
        colors[k * 4] = bytes[o];
        colors[k * 4 + 1] = bytes[o + 1];
        colors[k * 4 + 2] = bytes[o + 2];
        colors[k * 4 + 3] = forceAlpha ? (k === 0 ? 0 : 255) : bytes[o + 3];
      }
    } else if (link < palettes.length) {
      colors = palettes[link].colors;
      count = palettes[link].count;
    }
    if (!colors) {
      warn(`Palette ${i} is empty and links to a palette that does not exist.`);
      colors = new Uint8Array(1024);
    }
    palettes.push({ colors, count });
  }
  /**
   * Sprite headers reference palettes by their *declared* palette index
   * (`palidx`), not by their position in the table, and that index can run
   * past the last entry. Ikemen clamps to the last palette; do the same so a
   * sprite never silently renders with the wrong colours.
   */
  const paletteFor = (index: number): PaletteEntry | undefined => {
    if (palettes.length === 0) return undefined;
    return palettes[Math.min(Math.max(0, index), palettes.length - 1)];
  };
  const usedPng = new Set<string>();
  for (let i = 0; i < count; i++) {
    const h = firstSpriteHeader + i * 28;
    if (h + 28 > bytes.length) break;
    const group = u16(h);
    const image = u16(h + 2);
    const width = u16(h + 4);
    const height = u16(h + 6);
    const axisX = i16(u16(h + 8));
    const axisY = i16(u16(h + 10));
    const link = u16(h + 12);
    const format = bytes[h + 14] ?? 0;
    const colorDepth = bytes[h + 15] ?? 8;
    const dataOffset = u32(h + 16);
    const dataLength = u32(h + 20);
    const paletteIndex = u16(h + 24);
    const flags = u16(h + 26);
    const key = spriteKey(group, image);
    if (width <= 0 || height <= 0) {
      // Linked sprite (usually a palette swap of an earlier entry)
      if (link < i) {
        const prev = sprites.get(spriteKey(u16(firstSpriteHeader + link * 28), u16(firstSpriteHeader + link * 28 + 2)));
        if (prev && !sprites.has(key)) sprites.set(key, { ...prev, group, image, paletteIndex });
      }
      continue;
    }
    const base = flags & 1 ? tofs : lofs;
    const offset = base + dataOffset;
    if (offset > bytes.length) {
      warn(`Sprite ${key} points outside the file.`);
      continue;
    }
    let src = '';
    let rgba: Uint8Array | undefined;
    if (format === 10 || format === 11 || format === 12) {
      const png = bytes.subarray(offset, Math.min(bytes.length, offset + dataLength));
      if (png.length >= 8 && png[0] === 0x89 && png[1] === 0x50) {
        src = bytesToDataUrl(png, 'image/png');
      } else {
        warn(`Sprite ${key} has invalid PNG data.`);
        continue;
      }
    } else {
      let pixels: Uint8Array;
      if (format === 0) {
        if (colorDepth === 8) {
          pixels = bytes.subarray(offset, Math.min(bytes.length, offset + width * height));
        } else if (colorDepth === 24) {
          const raw = bytes.subarray(offset, Math.min(bytes.length, offset + width * height * 3));
          rgba = new Uint8Array(width * height * 4);
          for (let k = 0; k < width * height; k++) {
            rgba[k * 4] = raw[k * 3 + 2] ?? 0;
            rgba[k * 4 + 1] = raw[k * 3 + 1] ?? 0;
            rgba[k * 4 + 2] = raw[k * 3] ?? 0;
            rgba[k * 4 + 3] = 255;
          }
          src = pngFromRgba(width, height, rgba);
          const sprite = { group, image, width, height, axisX, axisY, src, rgba, paletteIndex };
          if (!sprites.has(key)) sprites.set(key, sprite);
          continue;
        } else if (colorDepth === 32) {
          const raw = bytes.subarray(offset, Math.min(bytes.length, offset + width * height * 4));
          rgba = new Uint8Array(width * height * 4);
          for (let k = 0; k < width * height; k++) {
            rgba[k * 4] = raw[k * 4 + 2] ?? 0;
            rgba[k * 4 + 1] = raw[k * 4 + 1] ?? 0;
            rgba[k * 4 + 2] = raw[k * 4] ?? 0;
            rgba[k * 4 + 3] = raw[k * 4 + 3] ?? 255;
          }
          src = pngFromRgba(width, height, rgba);
          const sprite = { group, image, width, height, axisX, axisY, src, rgba, paletteIndex };
          if (!sprites.has(key)) sprites.set(key, sprite);
          continue;
        } else {
          warn(`Sprite ${key} has unsupported color depth ${colorDepth}.`);
          continue;
        }
      } else if (format === 2 || format === 3 || format === 4) {
        if (offset + 4 > bytes.length) continue;
        const outSize = view.getUint32(offset, true);
        const compressed = bytes.subarray(offset + 4, Math.min(bytes.length, offset + dataLength));
        if (format === 2) pixels = decodeRle8(compressed, outSize);
        else if (format === 3) pixels = decodeRle5(compressed, outSize);
        else pixels = decodeLz5(compressed, outSize);
      } else {
        warn(`Sprite ${key} uses unsupported SFF format ${format}.`);
        continue;
      }
      const entry = paletteFor(paletteIndex);
      if (entry && paletteIndex >= palettes.length) {
        warn(`Sprite ${key} references palette ${paletteIndex}, but the file has ${palettes.length}.`);
      }
      rgba = indexedToRgba(pixels, entry?.colors, width, height);
      src = pngFromRgba(width, height, rgba);
    }
    if (!sprites.has(key)) {
      sprites.set(key, { group, image, width, height, axisX, axisY, src, rgba, paletteIndex });
      usedPng.add(key);
    } else {
      warn(`Duplicate sprite ${key}.`);
    }
  }
  return { version: 2, sprites, warnings };
}

/** Minimal palette support for ACT files (768 RGB bytes). */
export function parseAct(bytes: Uint8Array): Uint8Array {
  const rgba = new Uint8Array(256 * 4);
  const count = Math.min(256, Math.floor(bytes.length / 3));
  for (let i = 0; i < count; i++) {
    rgba[i * 4] = bytes[i * 3];
    rgba[i * 4 + 1] = bytes[i * 3 + 1];
    rgba[i * 4 + 2] = bytes[i * 3 + 2];
    rgba[i * 4 + 3] = i === 0 ? 0 : 255;
  }
  return rgba;
}
