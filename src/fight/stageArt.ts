/* =========================================================================
   Stage painting, shared by the fight renderer and the editor's previews.

   A stage's artwork is one of the few things a maker can *see* while editing,
   so the thumbnail in the Fight Lab and the real fight have to agree exactly.
   Keeping one painter means a floor slider cannot show one thing and play
   another. Everything here is pure canvas work with an explicit camera and
   image provider, so both callers can drive it and tests can assert on it.
   ========================================================================= */

import { FightStage, StageLayer } from '../data/types';
import { VIEW_HEIGHT, VIEW_TOP, VIEW_WIDTH, floorWorldY, layerScaleFactors } from './framing';

/** How the painter gets decoded images; the fight uses its own cache. */
export type StageImageProvider = (src: string) => HTMLImageElement | null;

export interface StagePaintOptions {
  stage: FightStage;
  /** Camera scale. 1 = native 320x240 view; 0.5 shows twice the world. */
  zoom: number;
  /** Camera left edge in world units; the painter clamps it to the stage. */
  cameraLeft?: number;
  /** Pixel size of the destination canvas. */
  width: number;
  height: number;
  images: StageImageProvider;
  /** Only paint layers in one half of the draw order. */
  layerNo?: 0 | 1;
  /** Paint the stage's floor strip. Off when the caller draws its own. */
  floor?: boolean;
  /** Called when a layer's art is not decoded yet, so callers can re-render. */
  onMissing?: (src: string) => void;
}

/**
 * Where the camera sits for a stage at a given zoom.
 * Centres on the arena, which is what the fight's own camera does when the
 * fighters are apart and fits the whole stage on screen.
 */
export function stageCameraLeft(stage: FightStage, zoom: number): number {
  const viewWidth = VIEW_WIDTH / zoom;
  return Math.max(0, Math.min(Math.max(0, stage.width - viewWidth), (stage.width - viewWidth) / 2));
}

/**
 * Paint a stage's floor strip: a ground band whose top edge is the floor line,
 * tiled horizontally, stretched down to the bottom of the frame.
 */
export function paintStageFloor(
  ctx: CanvasRenderingContext2D,
  options: Pick<StagePaintOptions, 'stage' | 'zoom' | 'width' | 'height' | 'images' | 'cameraLeft' | 'onMissing'>,
): void {
  const floor = options.stage.floor;
  if (!floor || !floor.src) return;
  const image = options.images(floor.src);
  if (!image || !image.complete || image.naturalWidth <= 0) {
    options.onMissing?.(floor.src);
    return;
  }
  const left = options.cameraLeft ?? stageCameraLeft(options.stage, options.zoom);
  const px = pixelScale(options.zoom, options.width);
  const line = floorScreenY(options.stage, options.height);
  /* The art is authored at one pixel per world unit, so its own height is its
     proportion; `thickness` is a separately controllable minimum so a thin
     imported strip can still reach the bottom of the frame. */
  const artHeight = Math.max(1, image.naturalHeight) * px;
  const wanted = Math.max(1, floor.thickness) * px;
  const drawHeight = Math.max(artHeight, wanted, options.height - line);
  const width = Math.max(1, image.naturalWidth) * px;
  const startX = -(((left * px) % width) + width) % width;
  ctx.save();
  for (let x = startX; x < options.width; x += width) {
    ctx.drawImage(image, x, line, width, drawHeight);
  }
  ctx.restore();
}

/**
 * Screen pixels per world unit. The full-size fight canvas is 960px across a
 * 320-unit view at `zoom = 1`, giving 3px per unit; a thumbnail is exactly the
 * same picture at a smaller size, so this is derived from the canvas rather
 * than hard-coded and both callers stay in step.
 */
export function pixelScale(zoom: number, width: number): number {
  return width / (VIEW_WIDTH / zoom);
}

/** Screen Y of the floor line for a view of `height` pixels. */
export function floorScreenY(stage: FightStage, height: number): number {
  const unitsDown = floorWorldY(stage) - VIEW_TOP;
  return (unitsDown / VIEW_HEIGHT) * height;
}

/**
 * Paint one stage layer.
 *
 * The rules, in one place:
 *  - `native` layers keep their authored position and parallax, and are measured
 *    in world units scaled by the zoom.
 *  - `stretch` / `fill` / `fit` layers are *backdrops*: they are measured
 *    against the visible view, pinned horizontally to it, and follow the camera
 *    one-to-one so they never slide out of the frame.
 *  - Everything is anchored vertically on the floor line, so moving the floor
 *    moves the whole scene with it.
 */
export function paintStageLayer(
  ctx: CanvasRenderingContext2D,
  layer: StageLayer,
  options: StagePaintOptions,
): void {
  const frame = layer.frames[0];
  if (!frame?.src) return;
  const image = options.images(frame.src);
  if (!image || !image.complete || image.naturalWidth <= 0) {
    options.onMissing?.(frame.src);
    return;
  }
  const { stage, zoom, width: canvasW, height: canvasH } = options;
  const left = options.cameraLeft ?? stageCameraLeft(stage, zoom);
  const center = left + VIEW_WIDTH / zoom / 2;
  const px = pixelScale(zoom, canvasW);
  const mode = layer.scaleMode ?? 'native';
  const viewWidth = VIEW_WIDTH / zoom;
  const viewHeight = VIEW_HEIGHT / zoom;
  const artW = image.naturalWidth;
  const artH = image.naturalHeight;
  const factors = layerScaleFactors(artW, artH, viewWidth, viewHeight, mode);
  const extra = layer.scale && layer.scale > 0 ? layer.scale : 1;
  const w = artW * px * factors.x * extra;
  const h = artH * px * factors.y * extra;
  if (w <= 0 || h <= 0) return;
  const floorY = floorWorldY(stage);
  const floorScreen = floorScreenY(stage, canvasH);

  const pinned = mode === 'stretch' || mode === 'fit';
  const baseX = pinned
    ? (mode === 'fit' ? (canvasW - w) / 2 : 0)
    : (layer.x - left * layer.deltaX) * px;
  const parallaxY = (center - VIEW_WIDTH / 2) * layer.deltaY * 0.2;
  const baseY = floorScreen + (layer.y - floorY - parallaxY) * px;

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity));
  if (layer.blend === 'add') ctx.globalCompositeOperation = 'lighter';
  else if (layer.blend === 'sub') ctx.globalCompositeOperation = 'source-over';

  /* Backdrops are drawn at the size the maker chose. A `native` layer is
     stretched vertically only when it is a full-frame card that starts at or
     above the top of the canvas: a zoomed-out camera reaches `1 / zoom` times
     further up, and a sky painted for the old view would otherwise stop
     mid-screen. Everything lower - a midground temple, a ground band - keeps
     the proportions its artwork was drawn at, anchored on its own top edge, so
     stretching cannot turn a stone floor into a wall of giant bricks. */
  const stretches = mode === 'native' && baseY <= 0;
  const tileH = stretches ? Math.max(h, canvasH) : h;
  const startX = layer.tileX ? baseX - Math.ceil(baseX / w) * w : baseX;
  const startY = layer.tileY ? baseY - Math.ceil(baseY / tileH) * tileH : baseY;
  const draw = (x: number, y: number, height: number) => ctx.drawImage(image, x, y, w, height);
  if (layer.tileX) {
    for (let x = startX; x < canvasW; x += w) {
      if (layer.tileY) {
        for (let y = startY; y < canvasH; y += tileH) draw(x, y, tileH);
      } else {
        draw(x, baseY, h);
      }
    }
  } else {
    draw(baseX, baseY, tileH);
  }
  ctx.restore();
}

/**
 * Paint a whole stage: floor first, then every layer in the requested half of
 * the draw order, sorted by `z`.
 */
export function paintStage(ctx: CanvasRenderingContext2D, options: StagePaintOptions): void {
  if (options.floor !== false) paintStageFloor(ctx, options);
  const layers = [...options.stage.layers]
    .filter((layer) => options.layerNo === undefined || layer.layerNo === options.layerNo)
    .sort((a, b) => a.z - b.z);
  for (const layer of layers) paintStageLayer(ctx, layer, options);
}
