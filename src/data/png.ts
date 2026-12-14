import { zlibSync } from 'fflate';
import { bytesToDataUrl, clamp } from '../util.ts';

/* ------------------------------------------------------------------ *
 * Tiny dependency-free raster canvas + PNG encoder.
 * Used to generate all built-in art at project-creation time, and to
 * turn imported 8-bit MUGEN sprites into portable PNG data URLs.
 * ------------------------------------------------------------------ */

export type RGBA = [number, number, number, number];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const length = chunks.reduce((a, c) => a + c.length, 0);
  const out = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** Encode straight (non-premultiplied) RGBA pixels as a PNG. */
export function encodePng(width: number, height: number, rgba: Uint8Array, options?: { level?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 }): Uint8Array {
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // truecolor + alpha
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const scanlines = new Uint8Array((stride + 1) * height);
  const candidate = new Uint8Array(stride);
  const bestLine = new Uint8Array(stride);
  const filterRow = (filter: number, row: number): void => {
    const y = row * stride;
    const up = y >= stride ? y - stride : -1;
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? rgba[y + x - 4] : 0;
      const b = up >= 0 ? rgba[up + x] : 0;
      const c = up >= 0 && x >= 4 ? rgba[up + x - 4] : 0;
      const value = rgba[y + x];
      if (filter === 0) candidate[x] = value;
      else if (filter === 1) candidate[x] = (value - a) & 0xff;
      else if (filter === 2) candidate[x] = (value - b) & 0xff;
      else if (filter === 3) candidate[x] = (value - ((a + b) >> 1)) & 0xff;
      else {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        candidate[x] = (value - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff;
      }
    }
  };
  for (let y = 0; y < height; y++) {
    // Standard heuristic: keep the filter with the smallest sum of absolute
    // signed residuals. Up and Paeth dominate on sprite art.
    let bestFilter = 0;
    let bestScore = Infinity;
    for (const filter of [0, 1, 2, 4]) {
      filterRow(filter, y);
      let score = 0;
      for (let i = 0; i < stride; i++) score += candidate[i] < 128 ? candidate[i] : 256 - candidate[i];
      if (score < bestScore) {
        bestScore = score;
        bestFilter = filter;
        bestLine.set(candidate);
      }
    }
    scanlines[y * (stride + 1)] = bestFilter;
    scanlines.set(bestLine, y * (stride + 1) + 1);
  }
  // Sprites are imported hundreds at a time (a full MUGEN character sheet is
  // ~25M pixels), where level 9 costs seconds for a few percent of size.
  // Level 6 keeps the payload compact while making imports feel instant.
  const compressed = zlibSync(scanlines, { level: options?.level ?? 6 });
  return concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', new Uint8Array(0)),
  ]);
}

export class Pix {
  width: number;
  height: number;
  data: Uint8Array;

  constructor(width: number, height: number, fill?: RGBA) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height * 4);
    if (fill) this.clear(fill);
  }

  static from(width: number, height: number, data: Uint8Array): Pix {
    const p = new Pix(width, height);
    p.data.set(data.subarray(0, p.data.length));
    return p;
  }

  clear(color: RGBA) {
    for (let i = 0; i < this.width * this.height; i++) {
      this.data[i * 4] = color[0];
      this.data[i * 4 + 1] = color[1];
      this.data[i * 4 + 2] = color[2];
      this.data[i * 4 + 3] = color[3];
    }
  }

  get(x: number, y: number): RGBA {
    x = Math.floor(x);
    y = Math.floor(y);
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return [0, 0, 0, 0];
    const i = (y * this.width + x) * 4;
    return [this.data[i], this.data[i + 1], this.data[i + 2], this.data[i + 3]];
  }

  blendPixel(x: number, y: number, color: RGBA, coverage = 1) {
    x = Math.floor(x);
    y = Math.floor(y);
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const alpha = (color[3] / 255) * clamp(coverage, 0, 1);
    if (alpha <= 0) return;
    const i = (y * this.width + x) * 4;
    const dstA = this.data[i + 3] / 255;
    const outA = alpha + dstA * (1 - alpha);
    if (outA <= 0) {
      this.data[i + 3] = 0;
      return;
    }
    this.data[i] = clamp(Math.round((color[0] * alpha + this.data[i] * dstA * (1 - alpha)) / outA), 0, 255);
    this.data[i + 1] = clamp(Math.round((color[1] * alpha + this.data[i + 1] * dstA * (1 - alpha)) / outA), 0, 255);
    this.data[i + 2] = clamp(Math.round((color[2] * alpha + this.data[i + 2] * dstA * (1 - alpha)) / outA), 0, 255);
    this.data[i + 3] = clamp(Math.round(outA * 255), 0, 255);
  }

  set(x: number, y: number, color: RGBA) {
    x = Math.floor(x);
    y = Math.floor(y);
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = (y * this.width + x) * 4;
    this.data[i] = color[0];
    this.data[i + 1] = color[1];
    this.data[i + 2] = color[2];
    this.data[i + 3] = color[3];
  }

  rect(x: number, y: number, w: number, h: number, color: RGBA) {
    const x0 = Math.floor(Math.min(x, x + w));
    const x1 = Math.floor(Math.max(x, x + w));
    const y0 = Math.floor(Math.min(y, y + h));
    const y1 = Math.floor(Math.max(y, y + h));
    for (let py = y0; py < y1; py++) for (let px = x0; px < x1; px++) this.blendPixel(px, py, color);
  }

  pixelRect(x: number, y: number, w: number, h: number, color: RGBA) {
    this.rect(x, y, w, h, color);
  }

  line(x0: number, y0: number, x1: number, y1: number, color: RGBA, thickness = 1) {
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    const r = Math.floor(thickness / 2);
    for (;;) {
      if (thickness <= 1) this.blendPixel(x0, y0, color);
      else this.circle(x0, y0, r, color);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  circle(cx: number, cy: number, radius: number, color: RGBA) {
    const r = Math.max(0, radius);
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy <= r * r + r * 0.4) this.blendPixel(x, y, color);
      }
    }
  }

  ring(cx: number, cy: number, radius: number, thickness: number, color: RGBA) {
    const outer = radius * radius;
    const inner = Math.max(0, radius - thickness) ** 2;
    for (let y = Math.floor(cy - radius); y <= Math.ceil(cy + radius); y++) {
      for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x++) {
        const dx = x - cx;
        const dy = y - cy;
        const d = dx * dx + dy * dy;
        if (d <= outer && d >= inner) this.blendPixel(x, y, color);
      }
    }
  }

  ellipse(cx: number, cy: number, rx: number, ry: number, color: RGBA) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x - cx) / Math.max(0.001, rx);
        const dy = (y - cy) / Math.max(0.001, ry);
        if (dx * dx + dy * dy <= 1.02) this.blendPixel(x, y, color);
      }
    }
  }

  polygon(points: [number, number][], color: RGBA) {
    if (points.length < 3) return;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [, y] of points) {
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    for (let y = Math.floor(minY); y <= Math.ceil(maxY); y++) {
      const intersections: number[] = [];
      for (let i = 0; i < points.length; i++) {
        const [x1, y1] = points[i];
        const [x2, y2] = points[(i + 1) % points.length];
        if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
          intersections.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
        }
      }
      intersections.sort((a, b) => a - b);
      for (let i = 0; i + 1 < intersections.length; i += 2) {
        for (let x = Math.floor(intersections[i]); x <= Math.ceil(intersections[i + 1]); x++) this.blendPixel(x, y, color);
      }
    }
  }

  /** Draws a capsule between two points with an outline. */
  capsule(x0: number, y0: number, x1: number, y1: number, width: number, color: RGBA, outline?: RGBA) {
    const r = width / 2;
    if (outline) this.line(x0, y0, x1, y1, outline, width + 2);
    this.line(x0, y0, x1, y1, color, width);
    if (outline) {
      this.circle(x0, y0, r + 1, outline);
      this.circle(x1, y1, r + 1, outline);
    }
    this.circle(x0, y0, r, color);
    this.circle(x1, y1, r, color);
  }

  vgradient(x: number, y: number, w: number, h: number, top: RGBA, bottom: RGBA) {
    for (let py = 0; py < h; py++) {
      const t = h <= 1 ? 0 : py / (h - 1);
      const c: RGBA = [
        Math.round(top[0] + (bottom[0] - top[0]) * t),
        Math.round(top[1] + (bottom[1] - top[1]) * t),
        Math.round(top[2] + (bottom[2] - top[2]) * t),
        Math.round(top[3] + (bottom[3] - top[3]) * t),
      ];
      this.rect(x, y + py, w, 1, c);
    }
  }

  hgradient(x: number, y: number, w: number, h: number, left: RGBA, right: RGBA) {
    for (let px = 0; px < w; px++) {
      const t = w <= 1 ? 0 : px / (w - 1);
      const c: RGBA = [
        Math.round(left[0] + (right[0] - left[0]) * t),
        Math.round(left[1] + (right[1] - left[1]) * t),
        Math.round(left[2] + (right[2] - left[2]) * t),
        Math.round(left[3] + (right[3] - left[3]) * t),
      ];
      this.rect(x + px, y, 1, h, c);
    }
  }

  /** Nearest-neighbour scale, useful to produce chunky pixel-art variants. */
  scaled(factor: number): Pix {
    const out = new Pix(Math.round(this.width * factor), Math.round(this.height * factor));
    for (let y = 0; y < out.height; y++) {
      for (let x = 0; x < out.width; x++) {
        out.set(x, y, this.get(Math.floor(x / factor), Math.floor(y / factor)));
      }
    }
    return out;
  }

  toPng(): Uint8Array {
    return encodePng(this.width, this.height, this.data);
  }

  toDataUrl(): string {
    return bytesToDataUrl(this.toPng(), 'image/png');
  }
}

export function hex(color: string, alpha = 255): RGBA {
  const value = color.replace('#', '');
  const n = parseInt(value.length === 3 ? value.split('').map((c) => c + c).join('') : value, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, alpha];
}

export function withAlpha(color: RGBA, alpha: number): RGBA {
  return [color[0], color[1], color[2], alpha];
}

export function darken(color: RGBA, amount: number): RGBA {
  return [clamp(color[0] - amount, 0, 255), clamp(color[1] - amount, 0, 255), clamp(color[2] - amount, 0, 255), color[3]];
}

export function lighten(color: RGBA, amount: number): RGBA {
  return [clamp(color[0] + amount, 0, 255), clamp(color[1] + amount, 0, 255), clamp(color[2] + amount, 0, 255), color[3]];
}

export function blendColors(a: RGBA, b: RGBA, t: number): RGBA {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
    Math.round(a[3] + (b[3] - a[3]) * t),
  ];
}

/** Deterministic value noise. */
export function noise2(x: number, y: number, seed = 1): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695040) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
