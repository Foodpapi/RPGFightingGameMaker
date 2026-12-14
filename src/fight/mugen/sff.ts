import { Pix, encodePng } from '../../data/png.ts';
import { bytesToDataUrl } from '../../util.ts';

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
  /**
   * Raw 8-bit palette indices, kept so an alternate `.act` palette can be
   * applied later. `RemapPal`/`pal2`-`pal12` are meaningless without these: the
   * RGBA conversion has already thrown the indices away.
   */
  indices?: Uint8Array;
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

function decodePcx(
  block: Uint8Array,
  warn: (msg: string) => void,
): { width: number; height: number; rgba: Uint8Array; indices: Uint8Array; palette: Uint8Array | null } | null {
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
  // find embedded 256-color palette (0x0C + 768 bytes) at the end of the
  // pixel stream. The position alone is not proof: compressed data can hold
  // a 0x0C byte exactly 769 bytes from the end, so require it to start where
  // the RLE rows stopped (a byte of padding is tolerated).
  let palette: Uint8Array | null = null;
  const paletteStart = block.length - 769;
  if (paletteStart >= 128 && paletteStart >= si && paletteStart - si <= 1 && block[paletteStart] === 0x0c) {
    palette = block.slice(paletteStart + 1, paletteStart + 769);
  }
  let paletteRgba: Uint8Array | null = null;
  if (palette) {
    paletteRgba = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      paletteRgba[i * 4] = palette[i * 3];
      paletteRgba[i * 4 + 1] = palette[i * 3 + 1];
      paletteRgba[i * 4 + 2] = palette[i * 3 + 2];
      paletteRgba[i * 4 + 3] = i === 0 ? 0 : 255;
    }
  }
  const rgba = indexedToRgba(pixels, paletteRgba ?? undefined, width, height);
  return { width, height, rgba, indices: pixels, palette: paletteRgba };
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
    /**
     * SFF v1 stores one palette for the whole file: the first subfile that
     * needs colours embeds a 0x0C + 768-byte table, and every later PCX
     * carries indices only (`extra` flags = shared). Each PCX that *does*
     * embed a palette resets it, exactly like MUGEN's palette banks. Keeping
     * this state is what stops shared-palette sprites from decoding to black.
     */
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
        if (pcx.palette) lastPalette = pcx.palette;
        const palette = pcx.palette ?? lastPalette;
        const rgba = palette ? indexedToRgba(pcx.indices, palette, pcx.width, pcx.height) : pcx.rgba;
        const sprite: SffSprite = {
          group, image, width: pcx.width, height: pcx.height, axisX, axisY,
          src: pngFromRgba(pcx.width, pcx.height, rgba),
          rgba,
          indices: pcx.indices,
        };
        spriteList.push(sprite);
        const key = spriteKey(group, image);
        if (!sprites.has(key)) sprites.set(key, sprite);
        else warn(`Duplicate SFFv1 sprite ${key}.`);
      }
      if (nextOffset <= headerOffset || nextOffset >= bytes.length) break;
      headerOffset = nextOffset;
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
  /**
   * A v2 entry with `length == 0` holds no pixels of its own: it is a *link*
   * to another entry (its own `group`/`number`/axis/size are kept, the pixels
   * and palette come from the target). Ikemen follows `link` until it reaches
   * an entry with data, so chains of links are legal.
   *
   * Missing this is what makes hits look broken rather than merely plain:
   * Kung Fu Man's knockdown sprite `5040,0` links to `5030,20`, and every
   * "hard hit" sprite links to its medium counterpart, so the whole falling
   * and heavy-hit animation set draws nothing at all.
   */
  const resolveLink = (start: number): number | null => {
    let index = start;
    const seen = new Set<number>();
    while (index >= 0 && index < count && !seen.has(index)) {
      seen.add(index);
      const at = firstSpriteHeader + index * 28;
      if (at + 28 > bytes.length) return null;
      if (u32(at + 20) > 0) return index;
      const next = u16(at + 12);
      if (next === index) return null;
      index = next;
    }
    return null;
  };

  for (let i = 0; i < count; i++) {
    const h = firstSpriteHeader + i * 28;
    if (h + 28 > bytes.length) break;
    const group = u16(h);
    const image = u16(h + 2);
    const width = u16(h + 4);
    const height = u16(h + 6);
    const axisX = i16(u16(h + 8));
    const axisY = i16(u16(h + 10));
    const format = bytes[h + 14] ?? 0;
    const dataLength = u32(h + 20);
    const key = spriteKey(group, image);
    if (sprites.has(key)) {
      warn(`Duplicate sprite ${key}.`);
      continue;
    }
    if (dataLength === 0 || width <= 0 || height <= 0) {
      const target = resolveLink(i);
      if (target === null) {
        warn(`Sprite ${key} links to an entry with no data; it was skipped.`);
        continue;
      }
      const t = firstSpriteHeader + target * 28;
      const targetKey = spriteKey(u16(t), u16(t + 2));
      const shared = sprites.get(targetKey);
      if (!shared) {
        warn(`Sprite ${key} links to ${targetKey}, which could not be decoded; it was skipped.`);
        continue;
      }
      // Pixels and palette are the target's; the linked entry's own axis and
      // declared size describe where they sit, so keep those.
      sprites.set(key, { ...shared, group, image, axisX, axisY });
      continue;
    }
    const base = (u16(h + 26) & 1) ? tofs : lofs;
    const offset = base + u32(h + 16);
    const paletteIndex = u16(h + 24);
    if (offset > bytes.length) {
      warn(`Sprite ${key} points outside the file.`);
      continue;
    }
    let src = '';
    let rgba: Uint8Array | undefined;
    if (format === 10 || format === 11 || format === 12) {
      /* Compressed entries start with their uncompressed size, then the PNG.
         Tolerate a bare PNG too: the prefix is easy to get wrong, and a real
         PNG signature is unambiguous. */
      const start = bytes[offset] === 0x89 ? offset : offset + 4;
      const png = bytes.subarray(start, Math.min(bytes.length, offset + dataLength));
      if (png.length >= 8 && png[0] === 0x89 && png[1] === 0x50) {
        src = bytesToDataUrl(png, 'image/png');
      } else {
        warn(`Sprite ${key} has invalid PNG data.`);
        continue;
      }
    } else {
      let pixels: Uint8Array;
      if (format === 0) {
        const depth = bytes[h + 15] ?? 8;
        if (depth === 8) {
          pixels = bytes.subarray(offset, Math.min(bytes.length, offset + width * height));
        } else {
          const bpp = depth === 24 ? 3 : depth === 32 ? 4 : 0;
          if (bpp === 0) {
            warn(`Sprite ${key} has unsupported color depth ${depth}.`);
            continue;
          }
          const raw = bytes.subarray(offset, Math.min(bytes.length, offset + width * height * bpp));
          rgba = new Uint8Array(width * height * 4);
          for (let k = 0; k < width * height; k++) {
            rgba[k * 4] = raw[k * bpp + 2] ?? 0;
            rgba[k * 4 + 1] = raw[k * bpp + 1] ?? 0;
            rgba[k * 4 + 2] = raw[k * bpp] ?? 0;
            rgba[k * 4 + 3] = bpp === 4 ? raw[k * 4 + 3] ?? 255 : 255;
          }
          src = pngFromRgba(width, height, rgba);
          sprites.set(key, { group, image, width, height, axisX, axisY, src, rgba, paletteIndex });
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
      // Paletted sprite: keep the indices so an alternate .act can be applied.
      sprites.set(key, { group, image, width, height, axisX, axisY, src, rgba, paletteIndex, indices: pixels });
      continue;
    }
    sprites.set(key, { group, image, width, height, axisX, axisY, src, rgba, paletteIndex });
  }
  return { version: 2, sprites, warnings };
}

/* -------------------------------------------------------------------------
   SFF v2 writer.

   Emits the modern layout: a 512-byte header, one 28-byte subheader per
   sprite, no palette table (the payload is true-colour PNG32), and a single
   true-colour data section. Sprite data is always PNG, which both MUGEN 1.0
   and Ikemen GO read, and which keeps a full character sheet to a few MB
   instead of the tens of MB raw BGRA would take.
   ------------------------------------------------------------------------- */

export interface SffWriteSprite {
  group: number;
  image: number;
  width: number;
  height: number;
  axisX: number;
  axisY: number;
  /** RGBA pixels (width * height * 4), stored as a PNG32 entry. */
  rgba: Uint8Array;
  paletteIndex?: number;
}

export function writeSffV2(sprites: SffWriteSprite[]): Uint8Array {
  const headerSize = 512;
  const spriteHeaderSize = 28;
  const firstSpriteHeader = headerSize;
  const firstPaletteHeader = firstSpriteHeader + sprites.length * spriteHeaderSize;
  const lofs = firstPaletteHeader; // empty palette section
  /* A compressed entry is preceded by its uncompressed size - PNG included.
     Every SFF v2 in the wild has this prefix and Ikemen seeks past it before
     decoding, so omitting it produces "not a PNG file". */
  const payloads = sprites.map((sprite) => {
    const png = encodePng(sprite.width, sprite.height, sprite.rgba);
    const payload = new Uint8Array(4 + png.length);
    const view = new DataView(payload.buffer);
    view.setUint32(0, sprite.width * sprite.height * 4, true);
    payload.set(png, 4);
    return payload;
  });
  const tofs = lofs;
  const tofsLength = payloads.reduce((sum, payload) => sum + payload.length, 0);
  const out = new Uint8Array(tofs + tofsLength);
  const view = new DataView(out.buffer);

  const signature = 'ElecbyteSpr\0';
  for (let i = 0; i < signature.length; i++) out[i] = signature.charCodeAt(i);
  out[15] = 2; // version 2
  view.setUint32(32, 0, true); // palette type
  view.setUint32(36, firstSpriteHeader, true);
  view.setUint32(40, sprites.length, true);
  view.setUint32(44, firstPaletteHeader, true);
  view.setUint32(48, 0, true); // palette count
  view.setUint32(52, lofs, true);
  view.setUint32(56, 0, true); // palette section length
  view.setUint32(60, tofs, true);
  view.setUint32(64, tofsLength, true);

  let dataOffset = 0;
  sprites.forEach((sprite, index) => {
    const at = firstSpriteHeader + index * spriteHeaderSize;
    view.setUint16(at, sprite.group, true);
    view.setUint16(at + 2, sprite.image, true);
    view.setUint16(at + 4, sprite.width, true);
    view.setUint16(at + 6, sprite.height, true);
    view.setInt16(at + 8, sprite.axisX, true);
    view.setInt16(at + 10, sprite.axisY, true);
    view.setUint16(at + 12, 0, true); // no link
    out[at + 14] = 12; // PNG32
    out[at + 15] = 32;
    view.setUint32(at + 16, dataOffset, true);
    view.setUint32(at + 20, payloads[index].length, true);
    view.setUint16(at + 24, sprite.paletteIndex ?? 0, true);
    out.set(payloads[index], tofs + dataOffset);
    dataOffset += payloads[index].length;
  });
  return out;
}

/* -------------------------------------------------------------------------
   Alternate palettes (.act).

   A MUGEN character ships `pal1.act` .. `pal12.act`; the DEF's `pal1` names the
   default and `RemapPal`/`PalSelect` switch between them at runtime. Supporting
   them means retaining each sprite's 8-bit indices (which `parseSff` now does)
   and re-running the index -> RGBA conversion with the new table.
   ------------------------------------------------------------------------- */

/** A 256-entry RGB palette, as stored in a Photoshop-compatible `.act` file. */
export interface ActPalette {
  colors: Uint8Array;
  /** MUGEN ignores the colour count in the footer; 256 is the useful answer. */
  count: number;
}

/**
 * Parse an `.act` palette. The format is a flat 768-byte RGB table, optionally
 * followed by a 4-byte count and a 2-byte transparency index. The count is
 * advisory: plenty of MUGEN palettes declare 0 or a stale value, and the table
 * is always 768 bytes, so a long-enough buffer is what matters.
 */
export function parseAct(buffer: ArrayBuffer | Uint8Array): ActPalette | null {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length < 768) return null;
  const colors = new Uint8Array(768);
  colors.set(bytes.subarray(0, 768));
  return { colors, count: 256 };
}

/** Render indices to RGBA through a palette, preserving index 0 as transparent. */
export function indicesToRgba(indices: Uint8Array, palette: Uint8Array): Uint8Array {
  const rgba = new Uint8Array(indices.length * 4);
  for (let i = 0; i < indices.length; i++) {
    const idx = indices[i] ?? 0;
    if (idx === 0) continue;
    rgba[i * 4] = palette[idx * 3];
    rgba[i * 4 + 1] = palette[idx * 3 + 1];
    rgba[i * 4 + 2] = palette[idx * 3 + 2];
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

/**
 * Re-render every sprite in an SFF through a new palette. Sprites that were
 * authored as true-colour PNGs (no indices) are left alone, which is what SFFv2
 * alpha sprites expect: they already carry final colours.
 */
export function recolorSff(sff: SffFile, palette: ActPalette): { sprites: Map<string, SffSprite>; recolored: number } {
  const sprites = new Map<string, SffSprite>();
  let recolored = 0;
  for (const [key, sprite] of sff.sprites) {
    if (!sprite.indices) {
      sprites.set(key, sprite);
      continue;
    }
    const rgba = indicesToRgba(sprite.indices, palette.colors);
    sprites.set(key, { ...sprite, rgba, src: pngFromRgba(sprite.width, sprite.height, rgba) });
    recolored++;
  }
  return { sprites, recolored };
}
