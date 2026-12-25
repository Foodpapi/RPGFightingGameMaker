/* =========================================================================
   CadenceV6 — 2D post-processing
   -------------------------------------------------------------------------
   Canvas2D does not have a depth/normal buffer, linear HDR swap chain, or
   vendor upscalers. This module therefore implements honest 2D counterparts:
   exposure/ACES curve helpers, colour filters, contact AO, height fog,
   mirrored floor reflections, translucent rim glow, directional motion blur
   and dynamic-resolution presentation. The pure colour functions are also
   usable by offline/export code; no claim of true PBR or HDR display is made.
   ========================================================================= */

import type { CadenceGrade, CadenceSettings } from './settings';

/* ----------------------------- Colour maths ----------------------------- */

export function linearToSrgb(x: number): number {
  const v = Math.max(0, Math.min(1, x));
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

export function srgbToLinear(x: number): number {
  const v = Math.max(0, Math.min(1, x));
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

/** Narkowicz's compact ACES filmic curve, applied to a linear HDR channel. */
export function acesFilmic(x: number, exposure = 1): number {
  const v = Math.max(0, x * exposure);
  const mapped = (v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14);
  return Math.max(0, Math.min(1, mapped));
}

export interface ToneMapConfig {
  exposure: number;
  /** 0 = linear/exposure only, 1 = full ACES. */
  acesAmount: number;
  gamma: number;
}

export const DEFAULT_TONE: ToneMapConfig = { exposure: 1, acesAmount: 1, gamma: 1 };

export function toneMapChannel(x: number, cfg: ToneMapConfig = DEFAULT_TONE): number {
  const exposed = Math.max(0, x * cfg.exposure);
  const mapped = cfg.acesAmount * acesFilmic(exposed) + (1 - cfg.acesAmount) * Math.min(1, exposed);
  return Math.pow(Math.max(0, Math.min(1, mapped)), 1 / Math.max(0.01, cfg.gamma));
}

export type Gamut = 'bt709' | 'p3' | 'rec2020';

/**
 * A deliberately small gamut transform for offline 2D images. It is not a
 * colorimetric Rec.2020/P3 display pipeline; browser colour management remains
 * responsible for the actual output profile.
 */
export function gamutMap(r: number, g: number, b: number, to: Gamut): [number, number, number] {
  if (to === 'bt709') return [r, g, b];
  const stretch = to === 'rec2020' ? 0.18 : 0.1;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return [
    Math.max(0, Math.min(1.35, lum + (r - lum) * (1 + stretch))),
    Math.max(0, Math.min(1.35, lum + (g - lum) * (1 + stretch))),
    Math.max(0, Math.min(1.35, lum + (b - lum) * (1 + stretch))),
  ];
}

/** Grade one sRGB pixel, including optional ACES exposure. */
export function gradePixel(
  r: number, g: number, b: number,
  grade: CadenceGrade = 'none', exposure = 1,
): [number, number, number] {
  let lr = srgbToLinear(r / 255);
  let lg = srgbToLinear(g / 255);
  let lb = srgbToLinear(b / 255);
  if (grade === 'aces') {
    lr = acesFilmic(lr, exposure);
    lg = acesFilmic(lg, exposure);
    lb = acesFilmic(lb, exposure);
  } else {
    lr = Math.min(1, lr * exposure);
    lg = Math.min(1, lg * exposure);
    lb = Math.min(1, lb * exposure);
  }
  if (grade === 'warm') {
    lr = Math.min(1, lr * 1.08 + 0.018);
    lb = Math.max(0, lb * 0.92);
  } else if (grade === 'cool') {
    lb = Math.min(1, lb * 1.08 + 0.018);
    lr = Math.max(0, lr * 0.92);
  }
  return [linearToSrgb(lr) * 255, linearToSrgb(lg) * 255, linearToSrgb(lb) * 255];
}

/** A Canvas2D filter approximation used by the real-time compositor. */
export function canvasFilterForGrade(grade: CadenceGrade, exposure = 1): string {
  const brightness = Math.max(0.25, Math.min(3, exposure));
  switch (grade) {
    case 'aces': return `brightness(${brightness}) contrast(1.08) saturate(1.08)`;
    case 'warm': return `brightness(${brightness}) sepia(0.12) saturate(1.12) contrast(1.03)`;
    case 'cool': return `brightness(${brightness}) hue-rotate(-8deg) saturate(1.08) contrast(1.03)`;
    default: return brightness === 1 ? 'none' : `brightness(${brightness})`;
  }
}

/* ----------------------------- Compositor ------------------------------- */

export interface PostPresentOptions {
  settings: CadenceSettings;
  /** Average screen-space velocity, used only for the 2D blur approximation. */
  motion?: { x: number; y: number };
}

/**
 * Present a logical 960x540-ish scene into a visible canvas. The source may
 * already have been rendered at a lower internal resolution; drawImage then
 * performs the final resolve with the requested smoothing mode.
 */
export class CadencePostFX {
  present(
    source: HTMLCanvasElement,
    target: CanvasRenderingContext2D,
    width: number,
    height: number,
    options: PostPresentOptions,
  ): void {
    const { settings } = options;
    const ctx = target;
    ctx.save();
    if (typeof ctx.setTransform === 'function') ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'none';
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#08090d';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = settings.resolutionScale < 1 || settings.quality !== 'low';
    ctx.imageSmoothingQuality = settings.quality === 'ultra' ? 'high' : 'medium';

    // A translucent rim is the 2D stand-in for subsurface/translucency. It is
    // intentionally subtle and is not represented as a volume scattering solver.
    if (settings.subsurface > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = settings.subsurface * 0.22;
      ctx.filter = `drop-shadow(0 0 ${Math.max(2, 8 * settings.subsurface)}px rgba(255, 174, 112, 0.65))`;
      ctx.drawImage(source, 0, 0, width, height);
      ctx.restore();
    }

    // Mirrored floor reflection / IBL-style tint. This is a compositing trick,
    // not screen-space reflection: there is no depth or normal buffer.
    if (settings.reflection > 0) {
      const horizon = height * 0.82;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, horizon, width, height - horizon);
      ctx.clip();
      ctx.translate(0, horizon * 2);
      ctx.scale(1, -0.42);
      ctx.globalAlpha = settings.reflection * 0.3;
      ctx.globalCompositeOperation = 'screen';
      ctx.filter = canvasFilterForGrade(settings.colorGrade, settings.exposure);
      ctx.drawImage(source, 0, 0, width, height);
      ctx.restore();
    }

    const motion = options.motion ?? { x: 0, y: 0 };
    const speed = Math.hypot(motion.x, motion.y);
    if (settings.motionBlur > 0 && speed > 0.5) {
      // Several low-alpha displaced copies make fast sprite motion readable
      // without a GPU velocity buffer. Keep the final copy dominant.
      const copies = settings.quality === 'low' ? 1 : 3;
      for (let i = copies; i >= 1; i--) {
        const t = i / (copies + 1);
        ctx.save();
        ctx.globalAlpha = settings.motionBlur * 0.16 * (1 - t * 0.35);
        ctx.filter = canvasFilterForGrade(settings.colorGrade, settings.exposure);
        ctx.drawImage(source, -motion.x * t, -motion.y * t, width, height);
        ctx.restore();
      }
    }

    ctx.save();
    ctx.globalAlpha = 1;
    ctx.filter = canvasFilterForGrade(settings.colorGrade, settings.exposure);
    ctx.drawImage(source, 0, 0, width, height);
    ctx.restore();

    // Contact AO is a cheap grounding term, not SSAO/HBAO. The existing fight
    // renderer also draws per-fighter contact shadows.
    if (settings.contactAO) {
      const ao = ctx.createLinearGradient(0, height * 0.72, 0, height);
      ao.addColorStop(0, 'rgba(0,0,0,0)');
      ao.addColorStop(1, 'rgba(0,0,0,0.2)');
      ctx.fillStyle = ao;
      ctx.fillRect(0, height * 0.72, width, height * 0.28);
    }

    // Height/density fog with a little absorption. No ray marching is claimed.
    if (settings.fogDensity > 0) {
      const density = Math.max(0, Math.min(1, settings.fogDensity));
      const fog = ctx.createLinearGradient(0, 0, 0, height);
      fog.addColorStop(0, `rgba(142, 166, 184, ${density * 0.08})`);
      fog.addColorStop(0.65, `rgba(142, 166, 184, ${density * 0.2})`);
      fog.addColorStop(1, `rgba(90, 112, 130, ${density * 0.42})`);
      ctx.fillStyle = fog;
      ctx.fillRect(0, 0, width, height);
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = `rgba(20, 28, 38, ${density * 0.12})`;
      ctx.fillRect(0, height * 0.7, width, height * 0.3);
      ctx.restore();
    }
    ctx.restore();
  }
}

/* ---------------------- Offline buffer post-processing ------------------- */

export interface FogParams {
  color: [number, number, number];
  density: number;
  height: number;
  absorption: number;
}

/** Beer-Lambert-ish height fog for offline linear RGBA buffers. */
export function applyHeightFog(
  buffer: Float32Array, width: number, height: number, fog: FogParams,
): void {
  const density = Math.max(0, Math.min(1, fog.density));
  if (density <= 0) return;
  for (let y = 0; y < height; y++) {
    const v = y / Math.max(1, height - 1);
    const heightFactor = Math.max(0, Math.min(1, (fog.height - v) / Math.max(0.001, fog.height)));
    const t = 1 - Math.exp(-density * (0.4 + heightFactor));
    const absorb = 1 - fog.absorption * 0.3 * heightFactor;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (buffer[i + 3] <= 0) continue;
      buffer[i] = buffer[i] * absorb * (1 - t) + fog.color[0] * t;
      buffer[i + 1] = buffer[i + 1] * absorb * (1 - t) + fog.color[1] * t;
      buffer[i + 2] = buffer[i + 2] * absorb * (1 - t) + fog.color[2] * t;
    }
  }
}

/** A soft contact-AO multiplier field for offline sprite compositing. */
export function contactAOField(width: number, height: number, strength: number): Float32Array {
  const out = new Float32Array(width * height);
  const amount = Math.max(0, Math.min(1, strength));
  for (let y = 0; y < height; y++) {
    const v = y / Math.max(1, height - 1);
    const floorTerm = Math.max(0, Math.min(1, (v - 0.82) / 0.18));
    const k = 1 - floorTerm * amount * 0.7;
    for (let x = 0; x < width; x++) out[y * width + x] = k;
  }
  return out;
}

/* -------------------------- Sampling / wrapping -------------------------- */

export type WrapMode = 'clamp' | 'repeat' | 'mirror';

export function wrapCoordinate(value: number, size: number, mode: WrapMode = 'repeat'): number {
  if (size <= 0) return 0;
  if (mode === 'clamp') return Math.max(0, Math.min(size - 1, value));
  const wrapped = ((value % size) + size) % size;
  if (mode === 'repeat') return wrapped;
  const period = size * 2;
  const mirrored = ((value % period) + period) % period;
  return mirrored < size ? mirrored : period - mirrored - 1;
}

/** Set the Canvas2D filtering mode; anisotropic/mip filtering are not exposed. */
export function applySamplingMode(
  ctx: CanvasRenderingContext2D, filtering: 'nearest' | 'linear' | 'mip' = 'linear',
): void {
  ctx.imageSmoothingEnabled = filtering !== 'nearest';
  ctx.imageSmoothingQuality = filtering === 'mip' ? 'high' : filtering === 'linear' ? 'medium' : 'low';
}

/* ------------------- Edge-aware upscaling (offline) ---------------------- */

/**
 * Bilateral-weighted bilinear upscale for offline/export imagery. Weights are
 * shared across RGBA channels and reduced across colour edges. This is an
 * edge-aware fallback, not DLSS/XeSS/FSR and not temporal anti-aliasing.
 * Colour values are expected in a 0..1 working range.
 */
export function edgeAwareUpscale(
  src: Float32Array, sw: number, sh: number, dw: number, dh: number,
  edgeSensitivity = 0.08,
): Float32Array {
  if (sw <= 0 || sh <= 0 || dw <= 0 || dh <= 0) throw new RangeError('Image dimensions must be positive.');
  if (src.length < sw * sh * 4) throw new RangeError('Source buffer is smaller than its dimensions.');
  if (sw === dw && sh === dh) return src.slice(0, sw * sh * 4);
  const out = new Float32Array(dw * dh * 4);
  const sigma = Number.isFinite(edgeSensitivity) ? Math.max(0.0001, edgeSensitivity) : 0.08;
  const index = (x: number, y: number): number => (y * sw + x) * 4;
  const colorDistance = (a: number, b: number): number => {
    const dr = src[a] - src[b];
    const dg = src[a + 1] - src[b + 1];
    const db = src[a + 2] - src[b + 2];
    return dr * dr + dg * dg + db * db;
  };
  for (let y = 0; y < dh; y++) {
    const fy = Math.max(0, Math.min(sh - 1, (y + 0.5) * sh / dh - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const wy = fy - y0;
    for (let x = 0; x < dw; x++) {
      const fx = Math.max(0, Math.min(sw - 1, (x + 0.5) * sw / dw - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(sw - 1, x0 + 1);
      const wx = fx - x0;
      const indices = [index(x0, y0), index(x1, y0), index(x0, y1), index(x1, y1)];
      const baseWeights = [(1 - wx) * (1 - wy), wx * (1 - wy), (1 - wx) * wy, wx * wy];
      const center = indices[0];
      const weights = baseWeights.map((weight, i) => {
        const distance = i === 0 ? 0 : colorDistance(center, indices[i]);
        return weight * Math.exp(-distance / (2 * sigma * sigma));
      });
      const total = weights.reduce((sum, weight) => sum + weight, 0);
      const o = (y * dw + x) * 4;
      if (!(total > 0) || !Number.isFinite(total)) {
        for (let c = 0; c < 4; c++) out[o + c] = src[center + c];
        continue;
      }
      for (let c = 0; c < 4; c++) {
        out[o + c] = indices.reduce((sum, sourceIndex, i) => sum + src[sourceIndex + c] * weights[i], 0) / total;
      }
    }
  }
  return out;
}

/** Simple previous/current crossfade for tools; not optical-flow frame generation. */
export function crossfadeFrames(
  previous: HTMLCanvasElement,
  current: HTMLCanvasElement,
  target: CanvasRenderingContext2D,
  width: number,
  height: number,
  alpha: number,
): void {
  const amount = Math.max(0, Math.min(1, alpha));
  target.save();
  if (typeof target.setTransform === 'function') target.setTransform(1, 0, 0, 1, 0, 0);
  target.globalAlpha = 1;
  target.globalCompositeOperation = 'source-over';
  target.clearRect(0, 0, width, height);
  target.drawImage(previous, 0, 0, width, height);
  target.globalAlpha = amount;
  target.drawImage(current, 0, 0, width, height);
  target.restore();
}

/** Per-region pixel-rate map for tools that want to emulate VRS on a CPU. */
export function variableRateShading(
  regions: { x: number; y: number; w: number; h: number; motion: number }[],
  width: number, height: number,
): Float32Array {
  const out = new Float32Array(width * height).fill(1);
  for (const region of regions) {
    const rate = region.motion < 0.15 ? 0.5 : region.motion < 0.5 ? 0.75 : 1;
    const x0 = Math.max(0, Math.floor(region.x));
    const y0 = Math.max(0, Math.floor(region.y));
    const x1 = Math.min(width, Math.ceil(region.x + region.w));
    const y1 = Math.min(height, Math.ceil(region.y + region.h));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) out[y * width + x] = rate;
    }
  }
  return out;
}
