/* Draw an AfterImage trail the way the renderer draws it.
 *
 *   node scripts/render-afterimage-evidence.mjs [out.png]
 *
 * `tests/afterimage.test.ts` proves the renderer issues one `drawImage` per
 * ghost, but that only says calls were made. This composites the *actual*
 * sprites at the actual recorded offsets, with the same fade curve the renderer
 * uses (oldest faintest), so the trail can be judged by eye: a working trail
 * reads as motion, a broken one reads as either nothing or a solid smear.
 */

import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { inflateSync } from 'node:zlib';
import { build } from 'vite';

const OUT = process.argv[2] ?? 'docs/afterimage.png';
const CELL_W = 420;
const CELL_H = 320;

async function loadModules() {
  const result = await build({
    configFile: false,
    logLevel: 'error',
    build: {
      write: false,
      minify: false,
      lib: { entry: { evidence: 'scripts/evidence-entry.ts' }, formats: ['es'] },
      rollupOptions: { external: ['node:fs', 'node:fs/promises', 'node:path', 'node:zlib'] },
    },
  });
  const chunks = Array.isArray(result) ? result[0].output : result.output;
  const code = chunks.find((chunk) => chunk.type === 'chunk').code;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

/** Decode a sprite data URL into RGBA (same decoder the hit-state sheet uses). */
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
      else files.push({ path: relative(process.cwd(), path).replace(/\\/g, '/'), data: new Uint8Array(readFileSync(path)) });
    }
  };
  walk(dir);
  return files;
}

let buildTrailSheet;
try {
  ({ buildTrailSheet } = await loadModules());
} catch (error) {
  // The bundler inlines the module as a data: URL, so a stack trace would dump
  // megabytes of base64. Print the message only.
  console.error('build failed:', String(error?.message ?? error).slice(0, 400));
  process.exit(1);
}
const sample = loadFolder('samples/mugen/kfm720');

/* Two panels: the trail as the renderer draws it, and the same moment with the
   effect removed, so the difference is the trail and nothing else. */
let withTrail;
let bare;
try {
  withTrail = buildTrailSheet({ importFiles: sample, def: 'kfm720.def', step: 9, length: 6 });
  bare = buildTrailSheet({ importFiles: sample, def: 'kfm720.def', step: 9, length: 0 });
} catch (error) {
  // Never let a stack trace print the inlined module: it is megabytes of base64.
  console.error('render failed:', String(error?.message ?? error).slice(0, 300));
  process.exit(1);
}

const width = CELL_W * 2;
const height = CELL_H;
const image = new Uint8Array(width * height * 4);
for (let i = 0; i < width * height; i++) {
  image[i * 4] = 22;
  image[i * 4 + 1] = 26;
  image[i * 4 + 2] = 36;
  image[i * 4 + 3] = 255;
}

/**
 * Blend one sprite into the image at (originX + dx, floorY).
 *
 * `additive` is `trans = add`, which the renderer uses for a trail so overlapping
 * ghosts brighten. The *body* is drawn normally: compositing a full-opacity
 * sprite additively washes it out to white and hides exactly the pose being
 * compared.
 */
function paste(panelX, floorY, sprite, dx, opacity, additive = true) {
  if (!sprite) return 0;
  const art = decodePng(sprite.src);
  let painted = 0;
  for (let y = 0; y < art.height; y++) {
    for (let x = 0; x < art.width; x++) {
      const source = (y * art.width + x) * 4;
      const alpha = (art.rgba[source + 3] / 255) * opacity;
      if (alpha < 0.02) continue;
      const px = panelX + Math.round(CELL_W / 2 + dx - 0 + x);
      const py = floorY - Math.round(sprite.ay - y);
      if (px < panelX || px >= panelX + CELL_W || py < 0 || py >= floorY) continue;
      const target = (py * width + px) * 4;
      for (let channel = 0; channel < 3; channel++) {
            const sourceColour = art.rgba[source + channel];
        image[target + channel] = additive
          ? Math.min(255, image[target + channel] + sourceColour * alpha)
          : Math.round(sourceColour * alpha + image[target + channel] * (1 - alpha));
      }
      image[target + 3] = 255;
      painted++;
    }
  }
  return painted;
}

const floorY = CELL_H - 30;
let ghostPixels = 0;
for (const [panel, sheet] of [[0, bare], [CELL_W, withTrail]]) {
  // Floor line.
  for (let x = panel; x < panel + CELL_W; x++) {
    const target = (floorY * width + x) * 4;
    image[target] = 66;
    image[target + 1] = 74;
    image[target + 2] = 92;
  }
  const trail = sheet.trail;
  // Ghosts first, oldest faintest - the renderer's own ordering.
  for (let i = 0; i < trail.length; i++) {
    const fade = Math.min(0.6, Math.max(0.05, ((i + 1) / (trail.length + 1)) * 0.5));
    ghostPixels += paste(panel, floorY, trail[i].sprite, trail[i].dx, fade);
  }
  // The fighter itself, at offset 0, drawn opaquely.
  paste(panel, floorY, sheet.body.sprite, 0, 1, false);
  // Divider.
  if (panel > 0) {
    for (let y = 0; y < height; y++) {
      const target = (y * width + panel) * 4;
      image[target] = 90;
      image[target + 1] = 96;
      image[target + 2] = 116;
    }
  }
}

writeFileSync(OUT, withTrail.encodePng(width, height, image));
console.log(`${OUT} ${width}x${height} — ${withTrail.trail.length} ghosts, ${ghostPixels} ghost pixels`);
for (const [index, frame] of withTrail.trail.entries()) {
  console.log(`  ghost ${index}: sprite ${frame.frame} at dx ${frame.dx}`);
}
