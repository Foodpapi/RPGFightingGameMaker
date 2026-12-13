/* Where KFM's Kung Fu Palm actually carries him, in both directions.
 *
 *   node scripts/movement-evidence.mjs                        # numbers
 *   node scripts/movement-evidence.mjs --png docs/palm.png     # numbers + picture
 *
 * A character authors horizontal motion *forwards*: `PosAdd x = 80` means
 * eighty units towards the opponent. Applied as a raw screen delta it fired
 * correctly and threw him backwards - the engine's own logs looked fine while
 * the move visibly stood still. This plays the real state in the real engine,
 * towards the left and towards the right, and draws the path it took.
 */

import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { inflateSync } from 'node:zlib';
import { build } from 'vite';

const WIDTH = 760;
const HEIGHT = 320;
const OUT = process.argv.includes('--png') ? process.argv[process.argv.indexOf('--png') + 1] : null;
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
      lib: { entry: { movement: 'scripts/movement-entry.ts' }, formats: ['es'] },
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

/* ------------------------------- artwork --------------------------------- */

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
const files = loadFolder('samples/mugen/kfm720');
const report = mod.runMovement({ importFiles: files, def: 'kfm720.def' });

for (const run of report.runs) {
  const direction = run.facing === 1 ? 'right' : 'left ';
  const travel = run.end - run.start;
  const towards = run.facing === 1 ? travel > 0 : travel < 0;
  console.log(
    `facing ${direction} start ${round(run.start)} -> end ${round(run.end)}` +
      `  moved ${round(travel)} units ${towards ? 'TOWARDS the opponent' : 'AWAY FROM the opponent'}`,
  );
}

/* Wall-clock sanity: a palm that does not move at all is the bug this exists
   to catch, so the summary says it outright. */
const still = report.runs.filter((run) => Math.abs(run.end - run.start) < 20);
console.log(
  still.length === 0
    ? 'both palms carried the fighter; neither stood still'
    : `WARNING: ${still.length} palm(s) barely moved`,
);

if (OUT) {
  /* --- paint -------------------------------------------------------------
     Position over time, one panel per direction. A palm that stood still would
     draw a flat line; a palm applied backwards would slope away from the
     opponent. Both panels should slope *towards* the opponent. */
  const pixels = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  const fill = (x, y, w, h, r, g, b) => {
    for (let py = Math.max(0, y); py < Math.min(HEIGHT, y + h); py++) {
      for (let px = Math.max(0, x); px < Math.min(WIDTH, x + w); px++) {
        const at = (py * WIDTH + px) * 4;
        pixels[at] = r; pixels[at + 1] = g; pixels[at + 2] = b; pixels[at + 3] = 255;
      }
    }
  };
  fill(0, 0, WIDTH, HEIGHT, 12, 16, 24);
  const panelW = Math.floor(WIDTH / 2);
  const pad = 40;
  const plotTop = 60;
  const plotBottom = HEIGHT - 50;
  report.runs.forEach((run, index) => {
    const ox = index * panelW;
    fill(ox + 2, 0, panelW - 4, HEIGHT, 18, 24, 36);
    fill(ox, 0, 2, HEIGHT, 60, 72, 96);
    /* The vertical axis is the fighter's world x, flipped so "towards the
       opponent" always points up: right when facing right, left when facing
       left. That makes the two panels directly comparable. */
    const xs = run.samples;
    const lo = Math.min(...xs);
    const hi = Math.max(...xs);
    const span = Math.max(1, hi - lo);
    /* Up is always "towards the opponent": facing left travels towards -x, so
       the axis flips with the facing and both panels mean the same thing. */
    const forward = (x) => (run.facing === 1 ? x - lo : hi - x);
    const toY = (x) => plotBottom - (forward(x) / span) * (plotBottom - plotTop);
    const toX = (tick) => ox + pad + (tick / Math.max(1, xs.length - 1)) * (panelW - pad * 2);
    // plot frame and floor
    fill(ox + pad, plotBottom, panelW - pad * 2, 1, 70, 90, 120);
    fill(ox + pad, plotTop, 1, plotBottom - plotTop, 35, 45, 62);
    fill(ox + pad, plotTop, panelW - pad * 2, 1, 35, 45, 62);
    // the path itself
    xs.forEach((x, tick) => {
      const px = Math.round(toX(tick));
      const py = Math.round(toY(x));
      fill(px - 1, py - 1, 3, 3, 255, 168, 72);
    });
    // start (blue) and end (green) markers
    fill(Math.round(toX(0)) - 2, Math.round(toY(xs[0])) - 2, 5, 5, 110, 200, 255);
    fill(Math.round(toX(xs.length - 1)) - 2, Math.round(toY(xs[xs.length - 1])) - 2, 5, 5, 120, 255, 150);
    /* A reference line at the starting height: anything above it is progress
       towards the opponent, anything below it is the bug. */
    const startY = Math.round(toY(xs[0]));
    for (let x = ox + pad; x < ox + panelW - pad; x += 6) fill(x, startY, 3, 1, 60, 74, 96);
    // legend: facing direction
    fill(ox + pad, HEIGHT - 30, 8, 8, 120, 255, 150);
    fill(ox + pad + 14, HEIGHT - 30, 8, 8, 110, 200, 255);
  });
  writeFileSync(OUT, mod.encodePng(WIDTH, HEIGHT, pixels));
  console.log(`\n${OUT} ${WIDTH}x${HEIGHT}`);
}
