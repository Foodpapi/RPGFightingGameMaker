/* Draw the explod draw order the renderer actually uses.
 *
 *   node scripts/render-explod-order-evidence.mjs [out.png]
 *
 * `sprpriority` decides which side of the fighters an effect lands on, and that
 * claim is only checkable by eye: a shadow that draws over the fighter it
 * belongs to, or a hit spark hidden behind the attacker, is a parameter that was
 * read and then ignored. This composites the real sprites in the real order,
 * with a labelled band for each layer, so the ordering can be judged directly.
 */

import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import { build } from 'vite';

const OUT = process.argv[2] ?? 'docs/explod-order.png';
const CELL_W = 360;
const CELL_H = 220;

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

let buildExplodOrder;
try {
  ({ buildExplodOrder } = await loadModules());
} catch (error) {
  console.error('Could not bundle the evidence entry:', error instanceof Error ? error.message : error);
  process.exit(1);
}

const sheet = buildExplodOrder({ importFiles: loadFolder('samples/mugen/kfm720'), def: 'kfm720.def' });
const order = sheet.order;
console.log('draw order:');
for (const [index, item] of order.entries()) {
  console.log(
    `  ${index}: anim ${item.animNo}  sprpriority ${String(item.sprPriority).padStart(3)}`
    + `  ${item.sprPriority < 0 || item.behind ? 'BEHIND' : 'front '}`
    + `  pal=${item.paletteSlot ?? (item.ownPal ? 'own' : 'default')}`,
  );
}

/* Composite each layer's *actual sprite* into a stacked panel, in draw order.
   Drawing the sprite (not a coloured band) is the point: a sheet of rectangles
   proves nothing about whether the renderer picked the right artwork. Each row
   is centred on the explod's own anchor, and the row tint shows which side of the
   fighters it was assigned to. */
const width = CELL_W;
const rowH = 120;
const height = Math.max(60, 24 + order.length * rowH);
const canvas = new Uint8Array(width * height * 4);
const blend = (x, y, r, g, b, a) => {
  if (x < 0 || y < 0 || x >= width || y >= height || a <= 0) return;
  const out = (y * width + x) * 4;
  const inv = 1 - a / 255;
  canvas[out] = Math.round(r * (a / 255) + canvas[out] * inv);
  canvas[out + 1] = Math.round(g * (a / 255) + canvas[out + 1] * inv);
  canvas[out + 2] = Math.round(b * (a / 255) + canvas[out + 2] * inv);
  canvas[out + 3] = 255;
};
const fill = (x0, y0, x1, y1, r, g, b) => {
  for (let y = Math.max(0, y0); y < Math.min(height, y1); y++) {
    for (let x = Math.max(0, x0); x < Math.min(width, x1); x++) {
      const out = (y * width + x) * 4;
      canvas[out] = r; canvas[out + 1] = g; canvas[out + 2] = b; canvas[out + 3] = 255;
    }
  }
};
fill(0, 0, width, height, 18, 20, 28);

let drawn = 0;
for (const [row, item] of order.entries()) {
  const behind = item.sprPriority < 0 || item.behind;
  const y0 = 12 + row * rowH;
  // A tinted backing strip, so the layer's side is readable at a glance.
  fill(10, y0, width - 10, y0 + rowH - 8, behind ? 34 : 52, behind ? 38 : 28, behind ? 40 : 58);

  if (!item.sprite) continue;
  const image = decodePng(item.sprite.src);
  const scale = Math.min(
    (width - 40) / image.width,
    (rowH - 20) / image.height,
    1,
  );
  const drawW = Math.round(image.width * scale);
  const drawH = Math.round(image.height * scale);
  const left = Math.round((width - drawW) / 2);
  const top = Math.round(y0 + (rowH - 8 - drawH) / 2);
  for (let y = 0; y < drawH; y++) {
    for (let x = 0; x < drawW; x++) {
      const sx = Math.min(image.width - 1, Math.floor(x / scale));
      const sy = Math.min(image.height - 1, Math.floor(y / scale));
      const src = (sy * image.width + sx) * 4;
      blend(left + x, top + y, image.rgba[src], image.rgba[src + 1], image.rgba[src + 2], image.rgba[src + 3]);
    }
  }
  drawn++;
}

if (drawn === 0) {
  console.error('No explod sprites resolved - the sheet would be empty bands, which is not evidence.');
  process.exit(1);
}

/* Minimal PNG writer: RGBA, no filtering. */
function encodePng(rgba, w, h) {
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(rgba.buffer, y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const byte of buf) c = table[(c ^ byte) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'ascii');
    data.copy(out, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

writeFileSync(OUT, encodePng(canvas, width, height));
console.log(`wrote ${OUT} (${order.length} layers, ${drawn} with real sprite pixels)`);
