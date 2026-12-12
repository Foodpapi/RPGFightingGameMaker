/* Bundled by `fight-framing.mjs`: builds a settled fight and runs the real
 * renderer, reporting where the fighters and the stage land on screen. */

import { encodePng } from '../src/data/png';
import { FightStage } from '../src/data/types';
import { DEFAULT_STAGE_ZOOM, StageTheme, getBuiltinStage } from '../src/data/art';
import { createFightEngineForEvidence } from './evidence-engine';
import { FightRenderer } from '../src/fight/render';

/** Intrinsic size of a sprite data URL, read from the PNG header. */
export function imageSize(src: string): { w: number; h: number } {
  const png = Buffer.from(src.slice(src.indexOf(',') + 1), 'base64');
  if (png.length < 24) return { w: 0, h: 0 };
  return { w: png.readUInt32BE(16), h: png.readUInt32BE(20) };
}

export interface FrameReport {
  cameraLeft: number;
  viewWidth: number;
  stageFloorY: number;
  zoom: number;
  /** Screen-space floor line, from the renderer's own projection. */
  floorScreenY: number;
  /** Sprite sources belonging to stage layers, so a draw log can tell them apart. */
  layerSrcs: string[];
  fighters: {
    screenX: number; screenY: number; w: number; h: number; ax: number; ay: number; src: string;
  }[];
}

export function runFrame(
  canvas: HTMLCanvasElement,
  options: {
    importFiles: { path: string; data: Uint8Array }[];
    def: string;
    floorY?: number;
    zoom?: number;
    theme?: StageTheme;
  },
): FrameReport {
  const engine = createFightEngineForEvidence(options, stage(options.floorY, options.zoom, options.theme));
  const renderer = new FightRenderer(canvas);
  renderer.render(engine, { showControls: false });
  /* The renderer's own mapping, so the report describes the picture rather than
   * re-deriving the projection alongside it. */
  const projection = renderer as unknown as {
    screenX: (x: number, engine: unknown) => number;
    screenY: (y: number, engine: unknown) => number;
  };
  const screenX = (x: number) => projection.screenX(x, engine);
  const screenY = (y: number) => projection.screenY(y, engine);
  return {
    cameraLeft: engine.cameraLeft,
    viewWidth: engine.viewWidth,
    stageFloorY: engine.stage.floorY,
    zoom: engine.zoom,
    floorScreenY: screenY(0),
    layerSrcs: engine.stage.layers.flatMap((layer) => layer.frames.map((frame) => frame.src)),
    fighters: engine.fighters.map((fighter) => {
      const frame = fighter.currentFrame();
      const sprite = frame ? fighter.spriteFor(frame.sprite) : undefined;
      return {
        screenX: screenX(fighter.x),
        screenY: screenY(fighter.y),
        w: sprite?.w ?? 0,
        h: sprite?.h ?? 0,
        ax: sprite?.ax ?? 0,
        ay: sprite?.ay ?? 0,
        src: sprite?.src ?? '',
      };
    }),
  };
}

export function stage(floorY?: number, zoom?: number, theme: StageTheme = 'verdant'): FightStage {
  const builtin = getBuiltinStage(theme);
  return {
    id: 'stage_framing',
    name: builtin.name,
    author: 'framing',
    source: 'native',
    width: builtin.width,
    floorY: floorY ?? builtin.floorY,
    /* Same framing a freshly created stage gets: the floor line is a stage
       property, defaulting to 85% of the view. An explicit `floorY` moves the
       line rather than being overridden by it. */
    floor: floorY === undefined
      ? { src: '', line: builtin.floorLine, thickness: 80 }
      : { src: '', line: Math.max(0.55, Math.min(0.97, (floorY - 60) / 180)), thickness: 80 },
    leftBound: 20,
    rightBound: builtin.width - 20,
    zoom: zoom ?? DEFAULT_STAGE_ZOOM,
    layers: builtin.layers.map((layer) => ({ ...layer, frames: [{ src: layer.src, ticks: 1 }] })),
    bgm: '',
    warnings: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export { encodePng };
