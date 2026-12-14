/* What a fight frame actually puts on screen, and the frame itself as a PNG.
 *
 *   node scripts/fight-framing.mjs                     # framing numbers
 *   node scripts/fight-framing.mjs --png docs/frame.png # numbers + picture
 *   node scripts/fight-framing.mjs --zoom 1 --floor 200 # override the camera
 *   node scripts/fight-framing.mjs --theme snow           # another stage
 *
 * Framing bugs in this project have never shown up in the engine's numbers:
 * the fighters' positions, the camera and the health bars all looked healthy
 * while the sample character was drawn 1272px tall on a 540px canvas with his
 * feet below the bottom edge. So this script runs the *real* `FightRenderer`
 * against the *real* imported sample, and reports the screen rectangles it
 * produced - then, with `--png`, paints them into an image using a small
 * software canvas so the picture and the numbers come from the same run.
 */

import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { inflateSync } from 'node:zlib';
import { build } from 'vite';

const CANVAS_W = 960;
const CANVAS_H = 540;
const OUT = process.argv.includes('--png') ? process.argv[process.argv.indexOf('--png') + 1] : null;
const arg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? Number(process.argv[index + 1]) : fallback;
};
/* Omitted = the stage's own framing, which is what a real fight uses. */
const FLOOR = process.argv.includes('--floor') ? arg('floor', 0) : undefined;
const ZOOM = process.argv.includes('--zoom') ? arg('zoom', 1) : undefined;
const THEME = process.argv.includes('--theme') ? process.argv[process.argv.indexOf('--theme') + 1] : undefined;
const VERBOSE = process.argv.includes('--verbose');
const round = (value) => Math.round(value * 10) / 10;

/* -------------------------------- modules -------------------------------- */

async function loadModules() {
  const result = await build({
    configFile: false,
    logLevel: 'error',
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      write: false,
      minify: false,
      lib: { entry: { framing: 'scripts/frame-entry.ts' }, formats: ['es'] },
      rollupOptions: { external: ['node:fs', 'node:fs/promises', 'node:path', 'node:zlib'] },
    },
  });
  const chunks = Array.isArray(result) ? result[0].output : result.output;
  const chunk = chunks.find((part) => part.type === 'chunk' && part.isEntry);
  return import(`data:text/javascript;base64,${Buffer.from(chunk.code).toString('base64')}`);
}

function loadFolder(dir) {
  const files = [];
  const walk = (current) => {
    for (const name of readdirSync(current)) {
      const path = join(current, name);
      if (statSync(path).isDirectory()) walk(path);
      else files.push({ path: relative(process.cwd(), path).replace(/\\/g, '/'), data: new Uint8Array(readFileSync(path)) });
    }
  };
  walk(dir);
  return files;
}

/* ------------------------------ staging ---------------------------------- */

/** Transform stack that mirrors canvas semantics, so recorded matrices are real. */
function transformStack() {
  let matrix = [1, 0, 0, 1, 0, 0];
  const stack = [];
  const apply = (m) => {
    matrix = [
      matrix[0] * m[0] + matrix[2] * m[1],
      matrix[1] * m[0] + matrix[3] * m[1],
      matrix[0] * m[2] + matrix[2] * m[3],
      matrix[1] * m[2] + matrix[3] * m[3],
      matrix[0] * m[4] + matrix[2] * m[5] + matrix[4],
      matrix[1] * m[4] + matrix[3] * m[5] + matrix[5],
    ];
  };
  return {
    save: () => stack.push([...matrix]),
    restore: () => { const saved = stack.pop(); if (saved) matrix = saved; },
    translate: (x, y) => apply([1, 0, 0, 1, x, y]),
    scale: (x, y) => apply([x, 0, 0, y, 0, 0]),
    set: () => {},
    reset: () => { matrix = [1, 0, 0, 1, 0, 0]; },
    get: () => [...matrix],
  };
}

/**
 * A recording 2D context.
 *
 * `paint` adds real pixel compositing on top; without it the context is pure
 * bookkeeping, which is enough for the framing report and much faster.
 */
function makeContext(paint) {
  const stack = transformStack();
  const calls = [];
  const pixels = paint ? new Uint8ClampedArray(CANVAS_W * CANVAS_H * 4) : null;
  const blend = (x, y, r, g, b, a) => {
    if (!pixels || a <= 0) return;
    if (x < 0 || y < 0 || x >= CANVAS_W || y >= CANVAS_H) return;
    const at = (y * CANVAS_W + x) * 4;
    const alpha = a / 255;
    pixels[at] = Math.round(r * alpha + pixels[at] * (1 - alpha));
    pixels[at + 1] = Math.round(g * alpha + pixels[at + 1] * (1 - alpha));
    pixels[at + 2] = Math.round(b * alpha + pixels[at + 2] * (1 - alpha));
    pixels[at + 3] = Math.max(pixels[at + 3], a);
  };

  const parseColour = (value) => {
    if (typeof value !== 'string') return [0, 0, 0, 255];
    const hex = /^#([0-9a-f]{6})$/i.exec(value.trim());
    if (hex) {
      const n = parseInt(hex[1], 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255];
    }
    const rgba = /^rgba?\(([^)]+)\)$/.exec(value.trim());
    if (rgba) {
      const parts = rgba[1].split(',').map((part) => Number(part.trim()));
      return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, Math.round((parts[3] ?? 1) * 255)];
    }
    return [0, 0, 0, 255];
  };

  const ctx = {
    canvas: { width: CANVAS_W, height: CANVAS_H },
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    imageSmoothingEnabled: true,
    _path: [],
    _start: null,
    save() { stack.save(); },
    restore() { stack.restore(); },
    translate(x, y) { stack.translate(x, y); },
    scale(x, y) { stack.scale(x, y); },
    rotate() {},
    resetTransform() { stack.reset(); },
    setTransform() { stack.set(); },
    clearRect() {},
    fillRect(x, y, w, h) {
      const [a, b, c, d, e, f] = stack.get();
      const colour = parseColour(this.fillStyle);
      for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
          const wx = a * (x + px) + c * (y + py) + e;
          const wy = b * (x + px) + d * (y + py) + f;
          blend(Math.round(wx), Math.round(wy), colour[0], colour[1], colour[2], colour[3] * this.globalAlpha);
        }
      }
    },
    drawImage(image, ...args) {
      const art = image.__pixels;
      let [sx, sy, sw, sh, dx, dy, dw, dh] = args;
      /* The canvas API has three forms and only the argument *count* tells them
         apart: (img,dx,dy), (img,dx,dy,dw,dh) and the 9-argument slice. */
      const counted = args.length;
      if (counted <= 5) {
        [dx, dy, dw, dh] = args;
        if (dw === undefined) { dw = art?.width ?? 0; dh = art?.height ?? 0; }
        sx = 0; sy = 0; sw = art?.width ?? 0; sh = art?.height ?? 0;
      }
      const matrix = stack.get();
      const [a, b, c, d, e, f] = matrix;
      const corners = [[dx, dy], [dx + dw, dy], [dx, dy + dh], [dx + dw, dy + dh]]
        .map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]);
      calls.push({
        op: 'drawImage',
        src: image.__src ?? '',
        size: [art?.width ?? 0, art?.height ?? 0],
        dest: [dx, dy, dw, dh],
        matrix,
        alpha: this.globalAlpha,
        blend: this.globalCompositeOperation,
        box: [
          Math.min(...corners.map((p) => p[0])), Math.min(...corners.map((p) => p[1])),
          Math.max(...corners.map((p) => p[0])), Math.max(...corners.map((p) => p[1])),
        ],
      });
      if (!pixels || !art) return;
      for (let py = 0; py < dh; py++) {
        for (let px = 0; px < dw; px++) {
          const srcX = Math.floor(sx + (px / dw) * sw);
          const srcY = Math.floor(sy + (py / dh) * sh);
          if (srcX < 0 || srcY < 0 || srcX >= art.width || srcY >= art.height) continue;
          const at = (srcY * art.width + srcX) * 4;
          const wx = a * (dx + px) + c * (dy + py) + e;
          const wy = b * (dx + px) + d * (dy + py) + f;
          blend(Math.round(wx), Math.round(wy), art.data[at], art.data[at + 1], art.data[at + 2],
            art.data[at + 3] * this.globalAlpha);
        }
      }
    },
    beginPath() { this._path = []; this._start = null; },
    closePath() {},
    moveTo(x, y) { this._start = [x, y]; },
    lineTo(x, y) {
      if (!this._start) { this._start = [x, y]; return; }
      this._path.push([this._start, [x, y]]);
      this._start = [x, y];
    },
    quadraticCurveTo(ax, ay, x, y) { this.lineTo(x, y); },
    bezierCurveTo(ax, ay, bx, by, x, y) { this.lineTo(x, y); },
    arc() {}, ellipse() {}, rect() {}, roundRect() {}, arcTo() {},
    stroke() {}, clip() {}, setLineDash() {},
    fill() {
      if (!pixels) return;
      const colour = parseColour(this.fillStyle);
      const [a, b, c, d, e, f] = stack.get();
      for (const [from, to] of this._path) {
        const steps = Math.max(1, Math.round(Math.max(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1]))));
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const x = from[0] + (to[0] - from[0]) * t;
          const y = from[1] + (to[1] - from[1]) * t;
          blend(Math.round(a * x + c * y + e), Math.round(b * x + d * y + f),
            colour[0], colour[1], colour[2], colour[3] * this.globalAlpha);
        }
      }
    },
    fillText() {}, strokeText() {},
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    createPattern: () => ({}),
    measureText: () => ({ width: 10 }),
    getImageData: (x, y, w = 1, h = 1) => ({ data: new Uint8ClampedArray(Math.max(4, w * h * 4)) }),
  };
  return { ctx, calls, pixels };
}

function decodePng(source) {
  const png = Buffer.from(source.split(',')[1], 'base64');
  let offset = 8;
  const idat = [];
  let width = 0;
  let height = 0;
  let colorType = 0;
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('ascii', offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); colorType = data[9]; }
    if (type === 'IDAT') idat.push(data);
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 1;
  const stride = width * bpp;
  const rgba = new Uint8ClampedArray(width * height * 4);
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? line[x - bpp] : 0;
      const b = previous[x];
      const c = x >= bpp ? previous[x - bpp] : 0;
      let value = line[x];
      if (filter === 1) value += a;
      else if (filter === 2) value += b;
      else if (filter === 3) value += (a + b) >> 1;
      else if (filter === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        value += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[x] = value & 255;
    }
    for (let x = 0; x < width; x++) {
      const out = (y * width + x) * 4;
      if (bpp === 4) {
        rgba[out] = line[x * 4]; rgba[out + 1] = line[x * 4 + 1];
        rgba[out + 2] = line[x * 4 + 2]; rgba[out + 3] = line[x * 4 + 3];
      } else {
        rgba[out] = rgba[out + 1] = rgba[out + 2] = line[x * bpp];
        rgba[out + 3] = 255;
      }
    }
    previous = line;
  }
  return { width, height, data: rgba };
}

/* --------------------------------- main ---------------------------------- */

const mod = await loadModules();
const { ctx, calls, pixels } = makeContext(Boolean(OUT));

/* Sprites are decoded for real: the framing is about where *art* lands, and a
   stub with the wrong size would report the wrong rectangle. */
class FakeImage {
  complete = false;
  naturalWidth = 0;
  naturalHeight = 0;
  decoding = 'async';
  set src(value) {
    this.__src = value;
    this.__pixels = decodePng(value);
    this.naturalWidth = this.__pixels.width;
    this.naturalHeight = this.__pixels.height;
    this.complete = true;
  }
  get src() { return this.__src ?? ''; }
}
globalThis.Image = FakeImage;
globalThis.document = {
  createElement: () => ({ width: 1, height: 1, getContext: () => makeContext(false).ctx, toDataURL: () => '' }),
};

const canvas = { width: CANVAS_W, height: CANVAS_H, getContext: () => ctx };
const result = mod.runFrame(canvas, {
  importFiles: loadFolder('samples/mugen/kfm720'),
  def: 'kfm720.def',
  floorY: FLOOR,
  zoom: ZOOM,
  theme: THEME,
});

if (VERBOSE) {
  for (const call of calls) {
    if (call.op !== 'drawImage') continue;
    console.log(
      `  ${String(call.size[0]).padStart(4)}x${String(call.size[1]).padStart(4)}` +
        ` dest ${call.dest.map(round).join(',')} box ${call.box.map(round).join(',')}` +
        ` matrix ${call.matrix.map(round).join(',')}`,
    );
  }
  console.log('');
}

console.log(`canvas ${CANVAS_W}x${CANVAS_H}  stage floor ${result.stageFloorY}  zoom ${result.zoom}`);
console.log(`camera left ${round(result.cameraLeft)}  view width ${round(result.viewWidth)} units`);
console.log(`floor line at y=${round(result.floorScreenY)} (${Math.round((result.floorScreenY / CANVAS_H) * 100)}% down)`);
console.log('');

const fighterDraws = calls.filter((call) => call.op === 'drawImage'
  && result.fighters.some((fighter) => fighter.src === call.src));
for (const [index, info] of result.fighters.entries()) {
  const match = fighterDraws.find((call) => call.src === info.src
    && Math.abs(call.matrix[4] - info.screenX) < 1.5 && Math.abs(call.matrix[5] - info.screenY) < 1.5);
  if (!match) {
    console.log(`P${index + 1}: no sprite drawn`);
    continue;
  }
  const [left, top, right, bottom] = match.box;
  console.log(
    `P${index + 1}: sprite ${match.size[0]}x${match.size[1]} drawn ${round(right - left)}x${round(bottom - top)} px` +
      ` -> x ${round(left)}..${round(right)}, y ${round(top)}..${round(bottom)}`,
  );
  console.log(
    `     feet at y=${round(bottom)} (${Math.round((bottom / CANVAS_H) * 100)}% down), ` +
      `${Math.round(((bottom - top) / CANVAS_H) * 100)}% of the screen tall` +
      (top < 0 ? ', HEAD CROPPED' : '') + (bottom > CANVAS_H ? ', FEET BELOW THE CANVAS' : ''),
  );
}

console.log('');
const layerSrcs = new Set(result.layerSrcs);
const layers = calls.filter((call) => call.op === 'drawImage' && layerSrcs.has(call.src));
if (layers.length === 0) {
  console.log('stage layers cover: none (no artwork drawn)');
} else {
  const boxes = layers.map((call) => call.box);
  const top = Math.min(...boxes.map((box) => box[1]));
  const bottom = Math.max(...boxes.map((box) => box[3]));
  const left = Math.min(...boxes.map((box) => box[0]));
  const right = Math.max(...boxes.map((box) => box[2]));
  console.log(`stage layers cover: x ${round(left)}..${round(right)}, y ${round(top)}..${round(bottom)}`);
  const gaps = [];
  if (top > 0) gaps.push(`${round(top)}px of empty canvas above the stage`);
  if (bottom < CANVAS_H) gaps.push(`${round(CANVAS_H - bottom)}px of empty canvas below the stage`);
  if (left > 0) gaps.push(`${round(left)}px of empty canvas left of the stage`);
  if (right < CANVAS_W) gaps.push(`${round(CANVAS_W - right)}px of empty canvas right of the stage`);
  console.log(gaps.length ? `GAPS: ${gaps.join('; ')}` : 'stage art covers the whole canvas');
}

if (OUT) {
  writeFileSync(OUT, mod.encodePng(CANVAS_W, CANVAS_H, pixels));
  console.log(`\n${OUT} ${CANVAS_W}x${CANVAS_H}`);
}
