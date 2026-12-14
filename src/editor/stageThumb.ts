/* =========================================================================
   Stage thumbnails and image import, shared by the stage gallery and the stage
   editor. Both have to show the *same* picture as the fight, so both go through
   `paintStage` with the real camera maths.
   ========================================================================= */

import { FightStage } from '../data/types';
import { VIEW_WIDTH } from '../fight/framing';
import { paintStage, stageCameraLeft } from '../fight/stageArt';

/** A decoded-image cache local to the editor. */
const thumbs = new Map<string, HTMLImageElement>();
/** Sources that failed to decode, so a broken image is not retried forever. */
const broken = new Set<string>();

function getThumb(src: string): HTMLImageElement | null {
  if (!src) return null;
  const cached = thumbs.get(src);
  if (cached) return cached.complete && cached.naturalWidth > 0 ? cached : null;
  const image = new Image();
  image.decoding = 'async';
  image.src = src;
  thumbs.set(src, image);
  image.onerror = () => broken.add(src);
  return image.complete && image.naturalWidth > 0 ? image : null;
}

/** Warm the cache for a stage so the first thumbnail paint is not empty. */
export function preloadStageImages(stage: FightStage): void {
  for (const layer of stage.layers) for (const frame of layer.frames) getThumb(frame.src);
  if (stage.floor?.src) getThumb(stage.floor.src);
}

/**
 * Paint a stage thumbnail, framed the way the fight camera frames it.
 *
 * Aspect ratio is the renderer's: 320x180 world units at `zoom = 1` is the
 * whole 960x540 canvas. The canvas is sized here rather than by CSS so the
 * drawing is crisp at whatever the gallery asks for.
 */
export function paintStageThumbnail(canvas: HTMLCanvasElement, stage: FightStage, redraw?: () => void): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const zoom = Math.max(0.5, Math.min(2, stage.zoom || 1));
  const width = canvas.width;
  const height = canvas.height;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#070a10';
  ctx.fillRect(0, 0, width, height);
  ctx.restore();

  /* A data URL still decodes asynchronously on the very first paint, so a
     thumbnail drawn before its artwork arrives asks for one more pass. */
  let scheduled = false;
  const onMissing = (src: string): void => {
    if (!redraw || scheduled || broken.has(src)) return;
    scheduled = true;
    const image = new Image();
    image.onload = () => { scheduled = false; redraw(); };
    image.onerror = () => { scheduled = false; };
    image.src = src;
  };
  paintStage(ctx, {
    stage,
    zoom,
    cameraLeft: stageCameraLeft(stage, zoom),
    width,
    height,
    images: getThumb,
    onMissing,
  });
}

/**
 * Read an image the maker picked, scaled down so a photo-sized import does not
 * bloat the project file.
 *
 * Artwork wider than `maxWidth` is resized before it is stored: a stage floor
 * only ever needs a few thousand pixels across, and a 6000px holiday photo
 * would add megabytes to every save. The aspect ratio is preserved, so the
 * stage editor's stretch modes still line up.
 */
export function readImageFile(file: File, maxWidth = 2048): Promise<{ dataUrl: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error(`“${file.name}” is not an image.`));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read “${file.name}”.`));
    reader.onload = () => {
      const src = String(reader.result ?? '');
      const image = new Image();
      image.onerror = () => reject(new Error(`“${file.name}” could not be decoded as an image.`));
      image.onload = () => {
        const width = image.naturalWidth;
        const height = image.naturalHeight;
        if (width <= maxWidth || width <= 0) {
          resolve({ dataUrl: src, width, height });
          return;
        }
        const ratio = maxWidth / width;
        const canvas = document.createElement('canvas');
        canvas.width = maxWidth;
        canvas.height = Math.max(1, Math.round(height * ratio));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ dataUrl: src, width, height });
          return;
        }
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve({ dataUrl: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height });
      };
      image.src = src;
    };
    reader.readAsDataURL(file);
  });
}

/** Ask the browser for an image file and read it into a data URL. */
export function pickImageFile(maxWidth = 2048): Promise<{ dataUrl: string; width: number; height: number } | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.style.display = 'none';
    let settled = false;
    const finish = (value: { dataUrl: string; width: number; height: number } | null): void => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(value);
    };
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) { finish(null); return; }
      readImageFile(file, maxWidth).then(finish, () => finish(null));
    });
    input.addEventListener('cancel', () => finish(null));
    document.body.append(input);
    input.click();
  });
}
