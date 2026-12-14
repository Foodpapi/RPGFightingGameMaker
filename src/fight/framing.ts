/* =========================================================================
   Stage and fighter framing helpers.
   Pure maths, shared by the canvas renderer and the editor's previews so the
   thumbnail and the fight can never disagree about where the floor is.
   ========================================================================= */

import { FightStage, Fighter, StageLayer, StageLayerScaleMode } from '../data/types';

/** Screen pixels per world unit at `zoom = 1`. Mirrors the renderer's `SCALE`. */
export const WORLD_PIXEL_SCALE = 3;
/** World units from the top of the view to its top edge at `zoom = 1`. */
export const VIEW_TOP = 60;
/** World units visible across the view at `zoom = 1` (the native 320x240 view). */
export const VIEW_WIDTH = 320;
/** World units visible from top to bottom of the view at `zoom = 1`: 540 / 3. */
export const VIEW_HEIGHT = 180;

/** Where the floor strip's top edge sits when a stage has no explicit floor. */
export const DEFAULT_FLOOR_LINE = 0.85;
export const MIN_FLOOR_LINE = 0.55;
export const MAX_FLOOR_LINE = 0.97;

export function clampFloorLine(line: number): number {
  if (!Number.isFinite(line)) return DEFAULT_FLOOR_LINE;
  return Math.max(MIN_FLOOR_LINE, Math.min(MAX_FLOOR_LINE, line));
}

/**
 * The world Y of the floor line for a stage.
 *
 * `floorY` is the MUGEN-facing value (characters read it through triggers and
 * it is authored in 320x240 world space). The renderer needs it to be exactly
 * what the fight physics uses, so this converts *from* the framing the maker
 * set rather than the other way round: the stage's `floor.line` is the source
 * of truth whenever it exists.
 */
export function floorWorldY(stage: FightStage): number {
  if (!stage.floor) return stage.floorY;
  return VIEW_TOP + clampFloorLine(stage.floor.line) * VIEW_HEIGHT;
}

/**
 * The inverse: the fraction of the view a world-space floor line sits at.
 * Used when a stage's framing is authored from its MUGEN `zoffset`.
 */
export function floorLineFor(floorY: number): number {
  return clampFloorLine((floorY - VIEW_TOP) / VIEW_HEIGHT);
}

/**
 * The stage's floor line as a screen Y in a view of `viewHeight` pixels.
 *
 * At `zoom = 1` the floor sits at `floorWorldY - VIEW_TOP` units down from the
 * top of the canvas; the zoom is anchored on that line, so it never moves.
 */
export function floorScreenY(stage: FightStage, viewHeight: number, zoom = 1): number {
  void zoom;
  const unitsDown = floorWorldY(stage) - VIEW_TOP;
  return (unitsDown / VIEW_HEIGHT) * viewHeight;
}

/**
 * Scale factors for a layer's art under the stage's chosen mode.
 *
 * Returns the multiplier to apply to the art's own on-screen size, given how
 * large the view is. `base` is the sprite's size in world units at `zoom = 1`
 * (one pixel of art per world unit), `view` is the number of world units the
 * camera can see.
 */
export function layerScaleFactors(
  artWidth: number,
  artHeight: number,
  viewWidth: number,
  viewHeight: number,
  mode: StageLayerScaleMode,
): { x: number; y: number } {
  if (artWidth <= 0 || artHeight <= 0) return { x: 1, y: 1 };
  const fitX = viewWidth / artWidth;
  const fitY = viewHeight / artHeight;
  switch (mode) {
    case 'stretch':
      // Non-uniform: the image fills the view exactly, whatever its aspect.
      return { x: fitX, y: fitY };
    case 'fill':
      // Uniform cover: no empty space, overflow cropped by the world.
      return { x: Math.max(fitX, fitY), y: Math.max(fitX, fitY) };
    case 'fit':
      // Uniform contain: the whole image is visible, gaps may remain.
      return { x: Math.min(fitX, fitY), y: Math.min(fitX, fitY) };
    case 'native':
    default:
      return { x: 1, y: 1 };
  }
}

/**
 * The effective floor line a stage should be shown with.
 *
 * A stage saved before `floor` existed has none, so the line is derived from
 * its `floorY`, which keeps old projects pixel-identical.
 */
export function stageFloorLine(stage: FightStage): number {
  if (stage.floor) return clampFloorLine(stage.floor.line);
  return floorLineFor(stage.floorY);
}

/** Does this layer carry a floor strip the stage draws itself? */
export function layerIsFloor(layer: StageLayer, stage: FightStage): boolean {
  if (layer.scaleMode === 'native' && layer.tileX && !layer.tileY) {
    // A tiled band whose top edge is within a few units of the floor line: the
    // ground layer an imported MUGEN stage generates for itself.
    return Math.abs(layer.y - floorWorldY(stage)) <= 4;
  }
  return false;
}

/** Effective visual scale of a fighter, honouring editor overrides. */
export function fighterScale(fighter: Fighter): { x: number; y: number } {
  const overrides = fighter.overrides;
  const base = overrides?.scale ?? 1;
  return {
    x: (overrides?.scaleX ?? base) * fighter.scale,
    y: (overrides?.scaleY ?? base) * fighter.scale,
  };
}

/** Extra draw offset in world units from editor overrides. */
export function fighterOffset(fighter: Fighter): { x: number; y: number } {
  return { x: fighter.overrides?.offsetX ?? 0, y: fighter.overrides?.offsetY ?? 0 };
}

export function fighterMirrored(fighter: Fighter): boolean {
  return fighter.overrides?.mirror === true;
}
