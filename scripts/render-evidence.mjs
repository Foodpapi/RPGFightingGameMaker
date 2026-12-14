/* Draw the poses a fighter actually shows while being hit, to a PNG you can look at.
 *
 * Two reported bugs in this project were both visual - "the defender vanishes
 * while being hit" and "the power bar never fills" - and both spent a long time
 * in a state where the numbers looked right and nobody could say what the screen
 * showed. Assertions tell you a sprite was requested; they do not tell you the
 * sprite has pixels in it, or that the pose is legible.
 *
 * This script imports the bundled Kung Fu Man sample, walks the states a victim
 * of a normal hit passes through (get-hit, knocked back, launched, knockdown,
 * get up, lying defeated), and composites the *real* sprites at the real anchor
 * offsets into one image. Each pose stands on its own floor line with a bar at
 * the top whose length encodes the state number.
 *
 *   node scripts/render-evidence.mjs [out.png]
 *
 * It reuses the app's own importer, sprite lookup and PNG encoder, so what it
 * draws is what the renderer draws - not a hand-drawn mock-up.
 */

import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { inflateSync } from 'node:zlib';
import { build } from 'vite';

const OUT = process.argv[2] ?? 'docs/hitstates.png';
const STATES = [0, 5000, 5001, 5010, 5011, 5020, 5030, 5040, 5050, 5100, 5110, 5120, 5150];
const CELL_W = 300;
const CELL_H = 460;
const COLS = 7;

async function loadModules() {
  /* The app is TypeScript; bundle the two helpers we need with Vite rather than
     duplicating the PNG decoder or the MUGEN importer in a script that could
     drift from them. */
  const result = await build({
    configFile: false,
    logLevel: 'error',
    build: {
      write: false,
      minify: false,
      lib: {
        entry: {
          evidence: 'scripts/evidence-entry.ts',
        },
        formats: ['es'],
      },
      rollupOptions: { external: ['node:fs', 'node:fs/promises', 'node:path', 'node:zlib'] },
    },
  });
  const chunks = (Array.isArray(result) ? result[0].output : result.output);
  const code = chunks.find((chunk) => chunk.type === 'chunk').code;
  const url = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
  return import(url);
}

/** Decode an 8-bit PNG data URL into RGBA (the form the SFF importer emits). */
function decodePng(src) {
  const png = Buffer.from(src.split(',')[1], 'base64');
  let offset = 8;
  const idat = [];
  let width = 0;
  let height = 0;
  let colorType = 0;
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('ascii', offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    }
    if (type === 'IDAT') idat.push(data);
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const stride = width * bpp;
  const rgba = new Uint8Array(width * height * 4);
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
        rgba[out] = line[x * 4];
        rgba[out + 1] = line[x * 4 + 1];
        rgba[out + 2] = line[x * 4 + 2];
        rgba[out + 3] = line[x * 4 + 3];
      } else if (bpp === 3) {
        rgba[out] = line[x * 3];
        rgba[out + 1] = line[x * 3 + 1];
        rgba[out + 2] = line[x * 3 + 2];
        rgba[out + 3] = 255;
      } else {
        rgba[out] = rgba[out + 1] = rgba[out + 2] = line[x * bpp];
        rgba[out + 3] = 255;
      }
    }
    previous = line;
  }
  return { width, height, rgba };
}

function loadFolder(dir) {
  const files = [];
  const walk = (current) => {
    for (const name of readdirSync(current)) {
      const path = join(current, name);
      if (statSync(path).isDirectory()) walk(path);
      else files.push({
        path: relative(process.cwd(), path).replace(/\\/g, '/'),
        data: new Uint8Array(readFileSync(path)),
      });
    }
  };
  walk(dir);
  return files;
}

const { buildSheet } = await loadModules();
const sheet = buildSheet({
  states: STATES,
  importFiles: loadFolder('samples/mugen/kfm720'),
  def: 'kfm720.def',
});

const cols = COLS;
const rows = Math.ceil(sheet.poses.length / cols);
const width = cols * CELL_W;
const height = rows * CELL_H;
const image = new Uint8Array(width * height * 4);
// Dark backdrop: a missing or transparent pose is obvious against it.
for (let i = 0; i < width * height; i++) {
  image[i * 4] = 30;
  image[i * 4 + 1] = 34;
  image[i * 4 + 2] = 46;
  image[i * 4 + 3] = 255;
}

for (const [index, pose] of sheet.poses.entries()) {
  const cellX = (index % cols) * CELL_W;
  const cellY = Math.floor(index / cols) * CELL_H;
  const baseY = cellY + CELL_H - 20;
  if (pose.sprite) {
    const art = decodePng(pose.sprite.src);
    for (let y = 0; y < art.height; y++) {
      for (let x = 0; x < art.width; x++) {
        const source = (y * art.width + x) * 4;
        const alpha = art.rgba[source + 3];
        if (alpha < 8) continue;
        const dx = cellX + Math.round(CELL_W / 2 - pose.sprite.ax + x);
        const dy = baseY - Math.round(pose.sprite.ay - y);
        if (dx < cellX || dx >= cellX + CELL_W || dy < cellY || dy >= cellY + CELL_H) continue;
        const target = (dy * width + dx) * 4;
        const a = alpha / 255;
        for (let channel = 0; channel < 3; channel++) {
          image[target + channel] = Math.round(
            art.rgba[source + channel] * a + image[target + channel] * (1 - a),
          );
        }
        image[target + 3] = 255;
      }
    }
  }
  // Floor line for the cell.
  for (let x = cellX; x < cellX + CELL_W; x++) {
    const target = ((baseY + 1) * width + x) * 4;
    image[target] = 90;
    image[target + 1] = 96;
    image[target + 2] = 110;
  }
  // A bar whose length encodes the state number (5000 is a long bar).
  const bar = Math.min(CELL_W - 8, Math.round(pose.state / 20));
  for (let x = 0; x < bar; x++) {
    const target = ((cellY + 8) * width + cellX + 4 + x) * 4;
    image[target] = 120;
    image[target + 1] = 200;
    image[target + 2] = 255;
  }
}

writeFileSync(OUT, sheet.encodePng(width, height, image));
console.log(`${OUT} ${width}x${height} - ${sheet.poses.length} poses`);
for (const pose of sheet.poses) {
  const art = pose.sprite ? decodePng(pose.sprite.src) : null;
  const label = `state ${String(pose.state).padStart(4)}  sprite ${String(pose.frame).padEnd(9)}`;
  console.log(
    art
      ? `${label} ${String(art.width).padStart(3)}x${String(art.height).padStart(3)}  anchor ${pose.sprite.ax},${pose.sprite.ay}`
      : `${label} NO ARTWORK`,
  );
}
