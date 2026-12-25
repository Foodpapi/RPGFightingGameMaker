/* =========================================================================
   CadenceV6 — Signed distance fields and 2D metaballs
   -------------------------------------------------------------------------
   These are real 2D SDF primitives, suitable for masks, goo, liquid and soft
   shape effects. They are not a 3D heightfield/volume renderer.
   ========================================================================= */

export interface Point { x: number; y: number }
export interface Circle extends Point { radius: number }
export interface Box extends Point { halfWidth: number; halfHeight: number; rotation?: number }

export function sdCircle(px: number, py: number, cx: number, cy: number, radius: number): number {
  return Math.hypot(px - cx, py - cy) - radius;
}

export function sdCirclePoint(point: Point, circle: Circle): number {
  return sdCircle(point.x, point.y, circle.x, circle.y, circle.radius);
}

export function sdBox(px: number, py: number, cx: number, cy: number, halfWidth: number, halfHeight: number): number {
  const dx = Math.abs(px - cx) - halfWidth;
  const dy = Math.abs(py - cy) - halfHeight;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0);
}

export function sdBoxPoint(point: Point, box: Box): number {
  let x = point.x - box.x;
  let y = point.y - box.y;
  const angle = -(box.rotation ?? 0);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const rx = x * cos - y * sin;
  const ry = x * sin + y * cos;
  x = rx;
  y = ry;
  return sdBox(x, y, 0, 0, box.halfWidth, box.halfHeight);
}

export function sdSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number, radius = 0): number {
  const vx = bx - ax;
  const vy = by - ay;
  const lengthSq = vx * vx + vy * vy;
  const t = lengthSq > 0 ? Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lengthSq)) : 0;
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t)) - radius;
}

/** Polynomial smooth union; larger k produces a softer metaball merge. */
export function sdSmoothUnion(a: number, b: number, k: number): number {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * h * k / 6;
}

export function sdSmoothSubtraction(a: number, b: number, k: number): number {
  return -sdSmoothUnion(-a, b, k);
}

export interface SdfFieldOptions {
  width: number;
  height: number;
  /** Optional bounding box; defaults to the whole grid. */
  bounds?: { x: number; y: number; width: number; height: number };
}

/** Evaluate any SDF callback over a grid. Negative values are inside. */
export function evaluateSdf(
  width: number, height: number,
  evaluate: (x: number, y: number) => number,
  options?: Partial<SdfFieldOptions>,
): Float32Array {
  const out = new Float32Array(width * height);
  const bounds = options?.bounds;
  const x0 = bounds?.x ?? 0;
  const y0 = bounds?.y ?? 0;
  const w = bounds?.width ?? width;
  const h = bounds?.height ?? height;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      out[y * width + x] = x >= x0 && x < x0 + w && y >= y0 && y < y0 + h
        ? evaluate(x + 0.5, y + 0.5) : 1;
    }
  }
  return out;
}

/** Evaluate a collection of metaballs with smooth union. */
export function metaballField(
  width: number, height: number,
  balls: Circle[], k = 16,
): Float32Array {
  return evaluateSdf(width, height, (x, y) => {
    let d = 1e9;
    for (const ball of balls) d = sdSmoothUnion(d, sdCircle(x, y, ball.x, ball.y, ball.radius), k);
    return d;
  });
}

/** Sample a heightfield with bilinear interpolation and clamped edges. */
export function sampleHeightfield(
  field: ArrayLike<number>, width: number, height: number, x: number, y: number,
): number {
  if (width <= 0 || height <= 0) return 0;
  const fx = Math.max(0, Math.min(width - 1, x));
  const fy = Math.max(0, Math.min(height - 1, y));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const a = field[y0 * width + x0] ?? 0;
  const b = field[y0 * width + x1] ?? a;
  const c = field[y1 * width + x0] ?? a;
  const d = field[y1 * width + x1] ?? b;
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

/** Rasterise an SDF as a crisp or antialiased mask into an RGBA buffer. */
export function sdfToRgba(
  field: ArrayLike<number>, width: number, height: number,
  color: [number, number, number] = [255, 255, 255], feather = 1,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const f = Math.max(0.0001, feather);
  for (let i = 0; i < width * height; i++) {
    const alpha = Math.max(0, Math.min(1, 0.5 - (field[i] ?? 1) / f));
    out[i * 4] = color[0];
    out[i * 4 + 1] = color[1];
    out[i * 4 + 2] = color[2];
    out[i * 4 + 3] = alpha * 255;
  }
  return out;
}

/**
 * Rasterise a real smooth-union metaball field into a temporary canvas, then
 * composite it in canvas-pixel coordinates. Existing Canvas2D transforms are
 * preserved. This is CPU rasterisation, not a GPU compute-shader effect.
 */
export function drawMetaballs(
  ctx: CanvasRenderingContext2D,
  balls: Circle[],
  options: {
    x?: number; y?: number; scale?: number;
    color?: [number, number, number]; smooth?: number;
  } = {},
): void {
  if (balls.length === 0) return;
  const scale = Math.max(0.0001, options.scale ?? 1);
  const offsetX = options.x ?? 0;
  const offsetY = options.y ?? 0;
  const smooth = Math.max(0, options.smooth ?? 12);
  const margin = smooth * scale + 3;
  const minX = Math.min(...balls.map((b) => offsetX + (b.x - b.radius) * scale)) - margin;
  const minY = Math.min(...balls.map((b) => offsetY + (b.y - b.radius) * scale)) - margin;
  const maxX = Math.max(...balls.map((b) => offsetX + (b.x + b.radius) * scale)) + margin;
  const maxY = Math.max(...balls.map((b) => offsetY + (b.y + b.radius) * scale)) + margin;
  const width = Math.max(1, Math.ceil(maxX - minX));
  const height = Math.max(1, Math.ceil(maxY - minY));
  const canvas = ctx.canvas.ownerDocument.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const temporary = canvas.getContext('2d');
  if (!temporary) return;
  const image = temporary.createImageData(width, height);
  const color = options.color ?? [255, 255, 255];
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const worldX = (minX + px + 0.5 - offsetX) / scale;
      const worldY = (minY + py + 0.5 - offsetY) / scale;
      let field = 1e9;
      for (const ball of balls) field = sdSmoothUnion(field, sdCircle(worldX, worldY, ball.x, ball.y, ball.radius), smooth);
      const alpha = Math.max(0, Math.min(1, 0.5 - field * scale / 1.5));
      const index = (py * width + px) * 4;
      image.data[index] = color[0];
      image.data[index + 1] = color[1];
      image.data[index + 2] = color[2];
      image.data[index + 3] = alpha * 255;
    }
  }
  temporary.putImageData(image, 0, 0);
  ctx.save();
  if (typeof ctx.setTransform === 'function') ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(canvas, minX, minY);
  ctx.restore();
}
