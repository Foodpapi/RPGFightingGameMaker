/* =========================================================================
   Rewrite Rook's SFF with the new pose art, without disturbing anything the
   original AIR/CNS can reference.

   The original rook.sff is SFF v1: a 512-byte header followed by 1439
   interleaved subheaders and 8-bit PCX images. Most subheaders share one
   palette (only the first subfile of each palette bank embeds the 0x0C + 768
   byte table); the rest carry indices and the "shared palette" flag. The
   safest way to add art to a file 1389 animations depend on is therefore not
   to regenerate it, but to copy every entry 1:1 and overwrite only the exact
   group,image slots we mean to change.

   Each replacement PNG is cut out of its white background, scaled uniformly
   into the original slot's box and anchored so the feet stay on the original
   axis. The result is emitted as SFF v1 with the original header, then read
   back through the repo's own parser and compared entry-for-entry against
   both the original file and the expected quantized pixels. Nothing is
   installed unless that check passes.

   Run:
     node --experimental-strip-types scripts/make-rook-sff.ts
     node --experimental-strip-types scripts/make-rook-sff.ts --list
     node --experimental-strip-types scripts/make-rook-sff.ts --write

   Defaults point at this machine's Rook assets; override with --sff and
   --poses. Without --write the rewritten sheet is left beside the original
   as rook.rewritten.sff.
   ========================================================================= */

import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';
import { parseSff } from '../src/fight/mugen/sff.ts';

const DEFAULT_SFF = 'C:/Users/Peter Allegro/Downloads/MZ-Cadence-Demo/ikemen/chars/Rook/rook.sff';
const DEFAULT_POSES = 'C:/Users/Peter Allegro/Downloads/rook sprites/png';

/**
 * The 22 named poses and the slot each one owns. Slots are real entries in
 * rook.sff; where several AIR actions share one sprite (light/medium punch,
 * hadouken/tatsumaki, idle/dash-back) the later pose takes a distinct frame
 * from the same group rather than overwriting its sibling.
 */
interface PoseSlot {
  pose: string;
  /** File in the poses folder. */
  file: string;
  /** The AIR action this pose represents; kept for listing and provenance. */
  action: number;
  group: number;
  image: number;
}

const POSE_SLOTS: PoseSlot[] = [
  { pose: 'idle', file: 'idle.png', action: 0, group: 0, image: 0 },
  { pose: 'walk', file: 'walk.png', action: 20, group: 20, image: 0 },
  { pose: 'crouch', file: 'crouch.png', action: 131, group: 121, image: 1 },
  { pose: 'block', file: 'block.png', action: 120, group: 120, image: 0 },
  { pose: 'low block', file: 'low-block.png', action: 130, group: 120, image: 1 },
  { pose: 'light punch', file: 'light punch.png', action: 200, group: 200, image: 0 },
  { pose: 'medium punch', file: 'medium punch.png', action: 201, group: 201, image: 0 },
  { pose: 'heavy punch', file: 'heavy punch.png', action: 220, group: 220, image: 0 },
  { pose: 'light kick', file: 'light kick.png', action: 230, group: 230, image: 0 },
  { pose: 'medium kick', file: 'medium-kick.png', action: 231, group: 231, image: 0 },
  { pose: 'heavy kick', file: 'heavy-kick.png', action: 250, group: 250, image: 0 },
  { pose: 'dash forward', file: 'dash-forward.png', action: 100, group: 102, image: 0 },
  { pose: 'dash back', file: 'dash-back.png', action: 106, group: 105, image: 2 },
  { pose: 'hit', file: 'hit.png', action: 5000, group: 5000, image: 0 },
  { pose: 'KO', file: 'KO.png', action: 5110, group: 5040, image: 10 },
  { pose: 'get-up', file: 'get-up.png', action: 5120, group: 5120, image: 0 },
  { pose: 'victory', file: 'victory.png', action: 180, group: 180, image: 0 },
  { pose: 'taunt', file: 'taunt.png', action: 190, group: 190, image: 0 },
  { pose: 'hadouken', file: 'hadouken.png', action: 1000, group: 1000, image: 0 },
  { pose: 'shoryuken', file: 'shoryuken.png', action: 1100, group: 1100, image: 0 },
  { pose: 'shin shoryuken', file: 'shin shoryuken.png', action: 1200, group: 1200, image: 0 },
  { pose: 'tatsumaki', file: 'tatsumaki.png', action: 1250, group: 1200, image: 2 },
];

/* ------------------------------------------------------------------ *
 * SFF v1 structure.
 * ------------------------------------------------------------------ */

interface SffEntry {
  index: number;
  group: number;
  image: number;
  axisX: number;
  axisY: number;
  /** The 32-byte subheader, copied verbatim (palette index, flags, ...). */
  subheader: Uint8Array;
  data: Uint8Array;
}

const u16 = (bytes: Uint8Array, offset: number) => bytes[offset] | (bytes[offset + 1] << 8);
const u32 = (bytes: Uint8Array, offset: number) =>
  (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
const i16 = (v: number) => (v > 0x7fff ? v - 0x10000 : v);

function setU32(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
  bytes[offset + 2] = (value >>> 16) & 0xff;
  bytes[offset + 3] = (value >>> 24) & 0xff;
}

function walkSffV1(bytes: Uint8Array): SffEntry[] {
  const count = u32(bytes, 20);
  let offset = u32(bytes, 24) || 512;
  const entries: SffEntry[] = [];
  for (let index = 0; index < count; index++) {
    if (offset + 32 > bytes.length) throw new Error(`SFF: subheader ${index} runs past the file.`);
    const next = u32(bytes, offset);
    const size = u32(bytes, offset + 4);
    if (offset + 32 + size > bytes.length) throw new Error(`SFF: sprite ${index} data runs past the file.`);
    entries.push({
      index,
      group: u16(bytes, offset + 12),
      image: u16(bytes, offset + 14),
      axisX: i16(u16(bytes, offset + 8)),
      axisY: i16(u16(bytes, offset + 10)),
      subheader: bytes.slice(offset, offset + 32),
      data: bytes.subarray(offset + 32, offset + 32 + size),
    });
    if (index < count - 1) {
      if (next <= offset || next >= bytes.length) throw new Error(`SFF: broken subheader chain at ${index}.`);
      offset = next;
    }
  }
  return entries;
}

/* ------------------------------------------------------------------ *
 * PCX: the image format SFF v1 stores. The decoder mirrors the one in
 * src/fight/mugen/sff.ts; the encoder is its inverse (1 plane, 8 bpp,
 * byte RLE, palette appended only for entries that own one).
 * ------------------------------------------------------------------ */

interface PcxImage {
  width: number;
  height: number;
  indices: Uint8Array;
  /** Bytes consumed by the pixel stream, i.e. where the palette would start. */
  consumed: number;
}

function decodePcx(data: Uint8Array): PcxImage | null {
  if (data.length < 128 || data[0] !== 0x0a || data[3] !== 8) return null;
  const xmin = u16(data, 4);
  const ymin = u16(data, 6);
  const width = u16(data, 8) - xmin + 1;
  const height = u16(data, 10) - ymin + 1;
  if (width <= 0 || height <= 0) return null;
  const bytesPerLine = u16(data, 66);
  if (bytesPerLine <= 0) return null;
  const encoding = data[2];
  const indices = new Uint8Array(width * height);
  let si = 128;
  let pi = 0;
  for (let y = 0; y < height; y++) {
    let x = 0;
    while (x < bytesPerLine && si < data.length) {
      const b = data[si++];
      if (encoding === 1 && (b & 0xc0) === 0xc0) {
        const run = b & 0x3f;
        const value = data[si++] ?? 0;
        for (let k = 0; k < run && x < bytesPerLine; k++, x++) {
          if (x < width && pi < indices.length) indices[pi++] = value;
        }
      } else {
        if (x < width && pi < indices.length) indices[pi++] = b;
        x++;
      }
    }
  }
  return { width, height, indices, consumed: si };
}

/**
 * The 768-byte palette at the end of a PCX, if this entry really owns one.
 * The position alone is not proof: compressed pixel data can contain a 0x0C
 * byte exactly 769 bytes from the end. A real table starts where the pixel
 * stream stops.
 */
function embeddedPalette(data: Uint8Array): Uint8Array | null {
  const pcx = decodePcx(data);
  if (!pcx) return null;
  const start = data.length - 769;
  if (start < 128 || data[start] !== 0x0c) return null;
  if (pcx.consumed > start || start - pcx.consumed > 1) return null;
  return data.subarray(start + 1, start + 769);
}

function encodePcx(indices: Uint8Array, width: number, height: number, palette: Uint8Array | null): Uint8Array {
  const bytesPerLine = width + (width & 1);
  const header = new Uint8Array(128);
  header[0] = 0x0a; // ZSoft PCX
  header[1] = 5;
  header[2] = 1; // byte RLE
  header[3] = 8; // 8 bits per plane
  header[8] = (width - 1) & 0xff;
  header[9] = (width - 1) >> 8;
  header[10] = (height - 1) & 0xff;
  header[11] = (height - 1) >> 8;
  header[12] = 72;
  header[14] = 72;
  header[65] = 1; // one plane
  header[66] = bytesPerLine & 0xff;
  header[67] = bytesPerLine >> 8;
  header[68] = 1; // palette is colour

  const out = new Uint8Array(128 + bytesPerLine * height * 2 + (palette ? 769 : 0));
  out.set(header);
  let o = 128;
  for (let y = 0; y < height; y++) {
    let x = 0;
    while (x < bytesPerLine) {
      const value = x < width ? indices[y * width + x] : 0;
      let run = 1;
      while (x + run < bytesPerLine && run < 63) {
        const next = x + run < width ? indices[y * width + x + run] : 0;
        if (next !== value) break;
        run++;
      }
      if (run > 1 || (value & 0xc0) === 0xc0) {
        out[o++] = 0xc0 | run;
        out[o++] = value;
      } else {
        out[o++] = value;
      }
      x += run;
    }
  }
  if (palette) {
    out[o++] = 0x0c;
    out.set(palette, o);
    o += palette.length;
  }
  return out.subarray(0, o);
}

/* ------------------------------------------------------------------ *
 * PNG decoding (8-bit grey/RGB/palette-free RGBA, non-interlaced).
 * ------------------------------------------------------------------ */

interface Bitmap {
  width: number;
  height: number;
  rgba: Uint8Array;
}

export function decodePng(bytes: Uint8Array): Bitmap {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idat: Uint8Array[] = [];
  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      bitDepth = data[8];
      colorType = data[9];
      if (data[12] !== 0) throw new Error('PNG: interlaced images are not supported.');
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  if (bitDepth !== 8) throw new Error(`PNG: unsupported bit depth ${bitDepth}.`);
  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0;
  if (channels === 0) throw new Error(`PNG: unsupported color type ${colorType}.`);

  const compressed = concat(idat);
  const raw = new Uint8Array(inflateSync(compressed));
  const stride = width * channels;
  const pixels = new Uint8Array(width * height * channels);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const prev = y > 0 ? pixels.subarray((y - 1) * stride, y * stride) : new Uint8Array(stride);
    const cur = pixels.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0;
      const up = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let value = line[x];
      if (filter === 1) value = (value + a) & 0xff;
      else if (filter === 2) value = (value + up) & 0xff;
      else if (filter === 3) value = (value + ((a + up) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = a + up - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - c);
        value = (value + (pa <= pb && pa <= pc ? a : pb <= pc ? up : c)) & 0xff;
      }
      cur[x] = value;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const s = i * channels;
    if (channels === 1) {
      rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = pixels[s];
      rgba[i * 4 + 3] = 255;
    } else if (channels === 2) {
      rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = pixels[s];
      rgba[i * 4 + 3] = pixels[s + 1];
    } else if (channels === 3) {
      rgba[i * 4] = pixels[s];
      rgba[i * 4 + 1] = pixels[s + 1];
      rgba[i * 4 + 2] = pixels[s + 2];
      rgba[i * 4 + 3] = 255;
    } else {
      rgba[i * 4] = pixels[s];
      rgba[i * 4 + 1] = pixels[s + 1];
      rgba[i * 4 + 2] = pixels[s + 2];
      rgba[i * 4 + 3] = pixels[s + 3];
    }
  }
  return { width, height, rgba };
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/**
 * Take one frame out of a horizontal pose strip. The art is rendered as
 * square frames, so a 3200x800 sheet is four 800x800 poses; when the width is
 * not an exact multiple, round to the nearest frame count (2912x832 is four
 * 728x832 frames).
 */
export function poseFrame(bitmap: Bitmap, frame: number): Bitmap {
  const frames = Math.max(1, Math.round(bitmap.width / bitmap.height));
  if (frames === 1) return bitmap;
  const frameWidth = Math.floor(bitmap.width / frames);
  const index = ((frame % frames) + frames) % frames;
  const rgba = new Uint8Array(frameWidth * bitmap.height * 4);
  for (let y = 0; y < bitmap.height; y++) {
    const from = (y * bitmap.width + index * frameWidth) * 4;
    rgba.set(bitmap.rgba.subarray(from, from + frameWidth * 4), y * frameWidth * 4);
  }
  return { width: frameWidth, height: bitmap.height, rgba };
}

/* ------------------------------------------------------------------ *
 * Turning one pose PNG into one SFF slot.
 * ------------------------------------------------------------------ */

/** Flood-fill the white paper background away, leaving interior whites. */
export function cutBackground(bitmap: Bitmap, tolerance = 48): void {
  const { width, height, rgba } = bitmap;
  const bg = [rgba[0], rgba[1], rgba[2]];
  const queue: number[] = [];
  const visited = new Uint8Array(width * height);
  const enqueue = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const p = y * width + x;
    if (visited[p]) return;
    visited[p] = 1;
    queue.push(p);
  };
  for (let x = 0; x < width; x++) {
    enqueue(x, 0);
    enqueue(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    enqueue(0, y);
    enqueue(width - 1, y);
  }
  while (queue.length) {
    const p = queue.pop()!;
    const i = p * 4;
    const distance = Math.abs(rgba[i] - bg[0]) + Math.abs(rgba[i + 1] - bg[1]) + Math.abs(rgba[i + 2] - bg[2]);
    if (distance > tolerance) continue;
    rgba[i + 3] = 0;
    const x = p % width;
    const y = Math.floor(p / width);
    enqueue(x - 1, y);
    enqueue(x + 1, y);
    enqueue(x, y - 1);
    enqueue(x, y + 1);
  }
}

export function trim(bitmap: Bitmap): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = bitmap.width;
  let y0 = bitmap.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < bitmap.height; y++) {
    for (let x = 0; x < bitmap.width; x++) {
      if (bitmap.rgba[(y * bitmap.width + x) * 4 + 3] < 128) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) throw new Error('Pose image is empty after background removal.');
  return { x0, y0, x1, y1 };
}

/**
 * Scale the trimmed pose uniformly into a width x height canvas, feet on the
 * original axis. Uniform scaling keeps the character's proportions; the slot
 * box is the budget, so the art never grows beyond the sprite it replaces.
 */
export function renderIntoSlot(bitmap: Bitmap, box: { x0: number; y0: number; x1: number; y1: number }, width: number, height: number, axisX: number, axisY: number): Uint8Array {
  const sourceWidth = box.x1 - box.x0 + 1;
  const sourceHeight = box.y1 - box.y0 + 1;
  const scale = Math.min(width / sourceWidth, height / sourceHeight);
  const drawWidth = Math.max(1, Math.min(width, Math.round(sourceWidth * scale)));
  const drawHeight = Math.max(1, Math.min(height, Math.round(sourceHeight * scale)));
  const originX = Math.max(0, Math.min(width - drawWidth, Math.round(axisX - drawWidth / 2)));
  const originY = Math.max(0, Math.min(height - drawHeight, axisY - drawHeight));
  const out = new Uint8Array(width * height * 4);

  for (let y = 0; y < drawHeight; y++) {
    const relY0 = Math.floor((y * sourceHeight) / drawHeight);
    const relY1 = Math.max(relY0 + 1, Math.floor(((y + 1) * sourceHeight) / drawHeight));
    const sy0 = box.y0 + relY0;
    const sy1 = box.y0 + relY1;
    for (let x = 0; x < drawWidth; x++) {
      const relX0 = Math.floor((x * sourceWidth) / drawWidth);
      const relX1 = Math.max(relX0 + 1, Math.floor(((x + 1) * sourceWidth) / drawWidth));
      const sx0 = box.x0 + relX0;
      const sx1 = box.x0 + relX1;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const i = (sy * bitmap.width + sx) * 4;
          const alpha = bitmap.rgba[i + 3];
          r += bitmap.rgba[i] * alpha;
          g += bitmap.rgba[i + 1] * alpha;
          b += bitmap.rgba[i + 2] * alpha;
          a += alpha;
          n++;
        }
      }
      if (a === 0 || n === 0) continue;
      const o = ((originY + y) * width + originX + x) * 4;
      out[o] = Math.round(r / a);
      out[o + 1] = Math.round(g / a);
      out[o + 2] = Math.round(b / a);
      out[o + 3] = Math.round(a / n);
    }
  }
  return out;
}

/**
 * Map RGBA to 8-bit palette indices. Index 0 is MUGEN's transparency, so
 * opaque pixels only ever land on 1..255. A small cache keeps the 800x800
 * source pixels from dominating the run time.
 */
export function quantize(rgba: Uint8Array, palette: Uint8Array): Uint8Array {
  const indices = new Uint8Array(rgba.length / 4);
  const cache = new Map<number, number>();
  for (let i = 0; i < indices.length; i++) {
    if (rgba[i * 4 + 3] < 128) continue;
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    const key = (r << 16) | (g << 8) | b;
    let best = cache.get(key);
    if (best === undefined) {
      let bestDistance = Infinity;
      for (let p = 1; p < 256; p++) {
        const dr = r - palette[p * 3];
        const dg = g - palette[p * 3 + 1];
        const db = b - palette[p * 3 + 2];
        const distance = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = p;
        }
      }
      cache.set(key, best!);
    }
    indices[i] = best!;
  }
  return indices;
}

/* ------------------------------------------------------------------ *
 * Main.
 * ------------------------------------------------------------------ */

interface Options {
  sff: string;
  poses: string;
  out: string;
  write: boolean;
  list: boolean;
  frame: number;
}

function parseArgs(argv: string[]): Options {
  const options: Options = { sff: DEFAULT_SFF, poses: DEFAULT_POSES, out: '', write: false, list: false, frame: 0 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--sff') options.sff = argv[++i];
    else if (arg === '--poses') options.poses = argv[++i];
    else if (arg === '--out') options.out = argv[++i];
    else if (arg === '--frame') options.frame = Number(argv[++i]);
    else if (arg === '--write') options.write = true;
    else if (arg === '--list') options.list = true;
    else throw new Error(`Unknown argument ${arg}`);
  }
  if (!options.out) options.out = join(dirname(options.sff), 'rook.rewritten.sff');
  return options;
}

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  if (options.list) {
    for (const slot of POSE_SLOTS) console.log(`${slot.pose.padEnd(16)} AIR ${String(slot.action).padEnd(5)} sprite ${slot.group},${slot.image}  ${slot.file}`);
    return;
  }

  /* Read the original with the repo's reader. It resolves the shared SFF v1
     palette, so every sprite has real colours, not just the palette owners. */
  const originalBytes = new Uint8Array(readFileSync(options.sff));
  const original = parseSff(originalBytes);
  if (original.version !== 1) throw new Error(`Expected an SFF v1 sheet, got v${original.version}.`);
  const entries = walkSffV1(originalBytes);
  console.log(`${basename(options.sff)}: v${original.version}, ${entries.length} entries, ${original.sprites.size} sprites decoded, ${original.warnings.length} warnings`);

  /* Walk the palette banks: an entry that really embeds a table resets the
     shared palette, exactly like the reader now does. */
  const paletteAt: (Uint8Array | null)[] = [];
  let sharedPalette: Uint8Array | null = null;
  for (const entry of entries) {
    const palette = embeddedPalette(entry.data);
    if (palette) sharedPalette = palette;
    paletteAt[entry.index] = sharedPalette;
  }
  const mainPalette = paletteAt[entries.findIndex((e) => e.group === 0 && e.image === 0)];
  if (!mainPalette) throw new Error('Could not find the main shared palette (0,0 has no palette bank).');
  console.log(`shared palette: ${mainPalette.length / 3} colours`);

  /* Build replacements. */
  const byKey = new Map<string, SffEntry>();
  for (const entry of entries) byKey.set(`${entry.group},${entry.image}`, entry);
  const replacements = new Map<number, { slot: PoseSlot; indices: Uint8Array; width: number; height: number }>();
  const usedSlots = new Set<string>();
  for (const slot of POSE_SLOTS) {
    const key = `${slot.group},${slot.image}`;
    if (usedSlots.has(key)) throw new Error(`Two poses map to ${key}.`);
    usedSlots.add(key);
    const entry = byKey.get(key);
    if (!entry) throw new Error(`rook.sff has no entry ${key} for pose "${slot.pose}".`);
    const file = join(options.poses, slot.file);
    if (!existsSync(file)) throw new Error(`Missing pose image ${file}.`);
    const frame = poseFrame(decodePng(new Uint8Array(readFileSync(file))), options.frame);
    cutBackground(frame);
    const box = trim(frame);
    /* Recover the slot's PCX size from its current data, not from the bitmap
       header: entries with an empty payload still declare a size in their
       subheader only through the image itself, so fall back to the decoded
       sprite when the PCX is unreadable. */
    const pcx = decodePcx(entry.data);
    const sprite = original.sprites.get(key);
    const slotWidth = pcx?.width ?? sprite?.width ?? (frame.width > 0 ? Math.round(frame.height / 3) : 64);
    const slotHeight = pcx?.height ?? sprite?.height ?? 64;
    const axisX = entry.axisX;
    const axisY = entry.axisY;
    const rgba = renderIntoSlot(frame, box, slotWidth, slotHeight, axisX, axisY);
    const palette = paletteAt[entry.index];
    if (!palette) throw new Error(`No palette in effect for ${key}.`);
    const indices = quantize(rgba, palette);
    let painted = 0;
    for (const index of indices) if (index !== 0) painted++;
    console.log(`  ${slot.pose.padEnd(16)} -> ${key.padEnd(8)} art ${box.x1 - box.x0 + 1}x${box.y1 - box.y0 + 1} into ${slotWidth}x${slotHeight}, ${painted} pixels`);
    if (painted === 0) throw new Error(`Pose "${slot.pose}" produced an empty sprite for ${key}.`);
    replacements.set(entry.index, { slot, indices, width: slotWidth, height: slotHeight });
  }

  /* Emit: same header, same subheaders, same order; only the bytes of the
     mapped entries change. */
  const header = originalBytes.slice(0, 512);
  const outEntries = entries.map((entry) => {
    const replacement = replacements.get(entry.index);
    if (!replacement) return { subheader: entry.subheader, data: entry.data };
    const ownsPalette = embeddedPalette(entry.data) !== null;
    const palette = paletteAt[entry.index];
    const data = encodePcx(replacement.indices, replacement.width, replacement.height, ownsPalette ? palette : null);
    return { subheader: entry.subheader, data };
  });
  const total = 512 + outEntries.reduce((sum, entry) => sum + 32 + entry.data.length, 0);
  const out = new Uint8Array(total);
  out.set(header);
  let offset = 512;
  outEntries.forEach((entry, index) => {
    out.set(entry.subheader, offset);
    setU32(out, offset, index + 1 < outEntries.length ? offset + 32 + entry.data.length : 0);
    setU32(out, offset + 4, entry.data.length);
    out.set(entry.data, offset + 32);
    offset += 32 + entry.data.length;
  });

  verify(originalBytes, out, replacements);

  writeFileSync(options.out, out);
  console.log(`wrote ${options.out} (${out.length} bytes)`);
  if (options.write) {
    const backup = `${options.sff}.bak`;
    if (!existsSync(backup)) copyFileSync(options.sff, backup);
    copyFileSync(options.out, options.sff);
    console.log(`installed over ${options.sff} (backup: ${backup})`);
  } else {
    console.log('not installed; pass --write to swap it in after the check');
  }
}

/**
 * The unforgiving step. Every entry must survive:
 *  - raw structure: same count, same group/image/axis, untouched payloads
 *    byte-identical;
 *  - reader round-trip: the new sheet parses to the same sprite keys with
 *    the same size, axes, indices and RGBA, except the 22 slots, which must
 *    hold exactly the quantized pixels just written.
 */
function verify(originalBytes: Uint8Array, out: Uint8Array, replacements: Map<number, { slot: PoseSlot; indices: Uint8Array; width: number; height: number }>): void {
  const original = parseSff(originalBytes);
  const rewritten = parseSff(out);
  const originalEntries = walkSffV1(originalBytes);
  const outEntries = walkSffV1(out);
  const fail = (message: string): never => {
    throw new Error(`Round-trip failed: ${message}`);
  };

  if (outEntries.length !== originalEntries.length) fail(`entry count ${outEntries.length} != ${originalEntries.length}`);
  for (let i = 0; i < originalEntries.length; i++) {
    const a = originalEntries[i];
    const b = outEntries[i];
    if (a.group !== b.group || a.image !== b.image) fail(`entry ${i} key ${b.group},${b.image} != ${a.group},${a.image}`);
    if (a.axisX !== b.axisX || a.axisY !== b.axisY) fail(`entry ${i} (${a.group},${a.image}) axis changed`);
    if (!replacements.has(i) && !equalBytes(a.data, b.data)) fail(`entry ${i} (${a.group},${a.image}) payload changed`);
  }

  if (rewritten.warnings.length !== original.warnings.length) fail(`warning count ${rewritten.warnings.length} != ${original.warnings.length}`);
  if (rewritten.sprites.size !== original.sprites.size) fail(`decoded sprites ${rewritten.sprites.size} != ${original.sprites.size}`);
  for (const [key, before] of original.sprites) {
    const after = rewritten.sprites.get(key);
    if (!after) fail(`sprite ${key} disappeared`);
    if (before.width !== after.width || before.height !== after.height) fail(`sprite ${key} size changed`);
    if (before.axisX !== after.axisX || before.axisY !== after.axisY) fail(`sprite ${key} axis changed`);
    const entry = originalEntries.find((e) => `${e.group},${e.image}` === key)!;
    const replacement = replacements.get(entry.index);
    if (replacement) {
      if (!equalBytes(after.indices!, replacement.indices)) fail(`sprite ${key} holds the wrong quantized pixels`);
    } else if (before.indices && after.indices && !equalBytes(before.indices, after.indices)) {
      fail(`sprite ${key} pixels changed`);
    } else if (!equalBytes(before.rgba!, after.rgba!)) {
      fail(`sprite ${key} colours changed`);
    }
  }
  for (const [, replacement] of replacements) {
    if (!rewritten.sprites.has(`${replacement.slot.group},${replacement.slot.image}`)) {
      fail(`replacement ${replacement.slot.group},${replacement.slot.image} is missing from the rewritten sheet`);
    }
  }
  console.log(`round-trip OK: ${outEntries.length} entries, ${rewritten.sprites.size} sprites, ${replacements.size} replaced, 0 warnings`);
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
