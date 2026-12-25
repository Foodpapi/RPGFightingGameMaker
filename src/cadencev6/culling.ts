/* =========================================================================
   CadenceV6 — 2D view-frustum and occlusion culling
   -------------------------------------------------------------------------
   A 2D viewport is a rectangle, not a 3D frustum. These helpers cull obvious
   off-screen drawables and fully covered sprites. They do not claim shadow-map
   or hardware occlusion culling.
   ========================================================================= */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Viewport extends Rect {}

export function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x
    && a.y < b.y + b.height && a.y + a.height > b.y;
}

export function containsRect(outer: Rect, inner: Rect): boolean {
  return inner.x >= outer.x && inner.y >= outer.y
    && inner.x + inner.width <= outer.x + outer.width
    && inner.y + inner.height <= outer.y + outer.height;
}

export function isVisible(rect: Rect, viewport: Viewport): boolean {
  return intersects(rect, viewport);
}

/** Return only drawables whose bounds intersect the viewport. */
export function cullToViewport<T extends { bounds: Rect }>(items: Iterable<T>, viewport: Viewport): T[] {
  const out: T[] = [];
  for (const item of items) if (isVisible(item.bounds, viewport)) out.push(item);
  return out;
}

/**
 * Conservative 2D occlusion test: a drawable is hidden only when one opaque
 * rectangle completely contains it. Partial overlap is never culled, because
 * Canvas2D has no reliable depth/stencil information here.
 */
export function isOccluded(rect: Rect, occluders: readonly Rect[]): boolean {
  return occluders.some((occluder) => containsRect(occluder, rect));
}

export function cullOccluded<T extends { bounds: Rect }>(items: Iterable<T>, occluders: readonly Rect[]): T[] {
  const out: T[] = [];
  for (const item of items) if (!isOccluded(item.bounds, occluders)) out.push(item);
  return out;
}

/** Convert a world-space rectangle to screen space with a simple 2D camera. */
export function worldToScreen(rect: Rect, camera: { x: number; y: number; zoom?: number }): Rect {
  const zoom = camera.zoom ?? 1;
  return {
    x: (rect.x - camera.x) * zoom,
    y: (rect.y - camera.y) * zoom,
    width: rect.width * zoom,
    height: rect.height * zoom,
  };
}

/** Viewport tile range used by world partitioning and streaming. */
export function visibleTileRange(
  viewport: Viewport, tileSize: number, mapWidth: number, mapHeight: number, margin = 1,
): { startX: number; startY: number; endX: number; endY: number } {
  const size = Math.max(1, tileSize);
  const startX = Math.max(0, Math.floor(viewport.x / size) - margin);
  const startY = Math.max(0, Math.floor(viewport.y / size) - margin);
  const endX = Math.min(mapWidth, Math.ceil((viewport.x + viewport.width) / size) + margin);
  const endY = Math.min(mapHeight, Math.ceil((viewport.y + viewport.height) / size) + margin);
  return { startX, startY, endX, endY };
}
