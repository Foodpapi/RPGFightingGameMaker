/* =========================================================================
   Canvas renderer for the fight engine. Draws parallax stages, fighters,
   effects, projectiles and a complete fighting-game HUD.
   ========================================================================= */

import { AnimFrame, Fighter, FighterAnimation, FighterSprite, StageLayer } from '../data/types';
import { FightEngine } from './engine';
import { VIEW_HEIGHT, WORLD_PIXEL_SCALE, floorWorldY } from './framing';
import { paintStage, paintStageFloor, paintStageLayer } from './stageArt';
import {
  ExplodInstance, FighterRuntime, PaletteEffect, ProjectileInstance,
  paletteIsNeutral, paletteKey, paletteLut,
} from './runtime';
import { CadencePostFX } from '../cadencev6/postfx';
import { normalizeCadenceSettings, type CadenceSettings } from '../cadencev6/settings';

/*
 * `SCALE` is how many screen pixels one world unit is at `zoom = 1`; the canvas
 * is 960x540, so the native 320x240 view fills it exactly.
 *
 * The camera can zoom out (`engine.zoom`, or a stage's `zoom`), which widens the
 * visible slice of the world *without* touching this number: every world draw
 * goes through `screenX`/`screenY`, which carry the zoom, and the fighters
 * shrink with the view. The HUD is drawn in canvas pixels outside that
 * projection, so the life bars, timer and announcer text keep their size.
 *
 * The view is anchored on the fighters' feet: the floor line sits at
 * `VIEW_TOP + VIEW_HEIGHT` world units down from the top, so a `floorY` near
 * 180 (MUGEN's own default) leaves room above the fighters' heads for a jump.
 * A stage that puts its floor at 200 - this project's native stages used to -
 * hangs them off the bottom edge, where the sprite is drawn in full but half of
 * it is below the screen.
 */
const SCALE = WORLD_PIXEL_SCALE;
const VIEW_TOP = 60;
const VIEW_WIDTH = 320;

const imageCache = new Map<string, HTMLImageElement>();
/** Sources that failed to decode, so we retry at most once instead of spinning. */
const failedOnce = new Set<string>();

function ready(image: HTMLImageElement): boolean {
  return image.complete && image.naturalWidth > 0;
}

function getImage(src: string): HTMLImageElement | null {
  if (!src) return null;
  let image = imageCache.get(src);
  if (!image) {
    image = new Image();
    image.decoding = 'async';
    image.src = src;
    imageCache.set(src, image);
  }
  if (!ready(image) && !failedOnce.has(src) && image.complete) {
    // `complete` with no intrinsic size means the decode failed outright. A
    // character whose artwork fails to decode would otherwise be invisible for
    // the whole match, so re-request the source once and drop the stale entry.
    failedOnce.add(src);
    imageCache.delete(src);
    const retry = new Image();
    retry.decoding = 'async';
    retry.src = src;
    imageCache.set(src, retry);
    return ready(retry) ? retry : null;
  }
  return ready(image) ? image : null;
}

/** Tinted copies of decoded sprites, keyed by source + palette transform. */
const tintCache = new Map<string, HTMLImageElement>();
/** Per-tick channel lookup tables, so 256 evaluations are shared by every pixel. */
const lutCache = new Map<string, { r: Uint8Array; g: Uint8Array; b: Uint8Array }>();

/**
 * Drop every cached decode attempt. The cache is keyed by sprite data URL and
 * is deliberately process-wide (identical sources are shared by all fights),
 * but tests need to simulate a browser whose decodes succeed or fail.
 */
export function clearImageCache(): void {
  imageCache.clear();
  failedOnce.clear();
  tintCache.clear();
  lutCache.clear();
}

/**
 * Build a recoloured copy of a sprite through a 2D canvas so `PalFX` actually
 * changes what is on screen. MUGEN tints per pixel with a channel formula, and
 * the canvas equivalent is a `getImageData` pass with a per-channel LUT.
 *
 * Returns null when the environment cannot do it (no 2D context, or a
 * cross-origin source that would taint the canvas). Callers then draw the
 * original image: a super that looks untinted is a far better failure than one
 * that disappears.
 */
function tintImage(image: HTMLImageElement, key: string, lut: { r: Uint8Array; g: Uint8Array; b: Uint8Array }): HTMLImageElement | null {
  const cached = tintCache.get(key);
  if (cached) return ready(cached) ? cached : null;
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  if (!width || !height) return null;
  let canvas: HTMLCanvasElement | null = null;
  try {
    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, width, height);
    const data = pixels.data;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      data[i] = lut.r[data[i]];
      data[i + 1] = lut.g[data[i + 1]];
      data[i + 2] = lut.b[data[i + 2]];
    }
    ctx.putImageData(pixels, 0, 0);
    const tinted = new Image();
    tinted.decoding = 'async';
    tinted.src = canvas.toDataURL('image/png');
    tintCache.set(key, tinted);
    return ready(tinted) ? tinted : null;
  } catch {
    // Tainted canvas (or no DOM): fall through to the untinted sprite.
    tintCache.delete(key);
    return null;
  }
}

/**
 * Start decoding every sprite a fighter can draw, before the round begins.
 * Images decode asynchronously and `getImage` has to skip anything that has
 * not arrived yet, so an imported character would otherwise be a shadow and a
 * nameplate for the first frames of the fight. Sprite PNGs are data URLs, so
 * this is a decode pass rather than a network fetch.
 */
export function preloadFighterImages(
  fighters: Iterable<{ sprites: Record<string, FighterSprite>; palettes?: Record<string, Record<string, FighterSprite>> }>,
): void {
  for (const fighter of fighters) {
    for (const sprite of Object.values(fighter.sprites)) getImage(sprite.src);
    // Alternate palettes are a whole second sprite set, so warm those too.
    for (const set of Object.values(fighter.palettes ?? {})) {
      for (const sprite of Object.values(set)) getImage(sprite.src);
    }
  }
}

function hexToRgba(color: string, alpha: number): string {
  if (color.startsWith('#')) {
    const value = color.slice(1);
    const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
    const r = parseInt(full.slice(0, 2), 16);
    const g = parseInt(full.slice(2, 4), 16);
    const b = parseInt(full.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return color;
}

export interface FightRenderOptions {
  debug?: boolean;
  showControls?: boolean;
  resultHint?: string;
}

export class FightRenderer {
  canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private outputCtx: CanvasRenderingContext2D;
  private sceneCanvas: HTMLCanvasElement | null = null;
  private settings: CadenceSettings | null = null;
  private postFx = new CadencePostFX();
  private readonly viewWidth = 960;
  private readonly viewHeight = 540;
  private scaleX = 1;
  private scaleY = 1;
  private trailLife: [number, number] = [1, 1];
  private trailPower: [number, number] = [0, 0];

  constructor(canvas: HTMLCanvasElement, cadence?: CadenceSettings) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    this.ctx = ctx;
    this.outputCtx = ctx;
    canvas.width = this.viewWidth;
    canvas.height = this.viewHeight;

    // Legacy callers omit cadence and keep the original direct-to-canvas path.
    // Opted-in projects render to an offscreen scene so resolution scaling and
    // the 2D post-processing compositor have a source image to work with.
    if (cadence && typeof document !== 'undefined') {
      const settings = normalizeCadenceSettings(cadence);
      const scene = document.createElement('canvas');
      scene.width = Math.max(1, Math.round(this.viewWidth * settings.resolutionScale));
      scene.height = Math.max(1, Math.round(this.viewHeight * settings.resolutionScale));
      const sceneCtx = scene.getContext('2d');
      if (sceneCtx) {
        this.sceneCanvas = scene;
        this.ctx = sceneCtx;
        this.settings = settings;
        this.scaleX = scene.width / this.viewWidth;
        this.scaleY = scene.height / this.viewHeight;
      }
    }
  }

  private applyLogicalTransform(ctx: CanvasRenderingContext2D): void {
    if (this.scaleX === 1 && this.scaleY === 1) return;
    if (typeof ctx.setTransform === 'function') ctx.setTransform(this.scaleX, 0, 0, this.scaleY, 0, 0);
    else ctx.scale(this.scaleX, this.scaleY);
  }

  render(engine: FightEngine, options: FightRenderOptions = {}): void {
    const ctx = this.ctx;
    const { stage } = engine;
    ctx.save();
    this.applyLogicalTransform(ctx);
    ctx.clearRect(0, 0, this.viewWidth, this.viewHeight);
    ctx.fillStyle = '#08090d';
    ctx.fillRect(0, 0, this.viewWidth, this.viewHeight);

    /* Driven by the shake's own frequency and phase rather than per-frame
       randomness: a `freq = 60, time = 40` shake is a deliberate 40-frame
       rumble, and a random jitter of the same magnitude reads as noise. */
    const shake = engine.shakeOffset();
    if (shake.x !== 0 || shake.y !== 0) ctx.translate(shake.x, shake.y);

    this.drawStage(engine);

    const layers = [...stage.layers].sort((a, b) => a.z - b.z);
    for (const layer of layers) if (layer.layerNo === 0) this.drawLayer(layer, engine);

    /* Explicitly-behind explods first, then the ones at negative priority, so a
       character that only sets `sprpriority = -1` still gets its shadow and dust
       under the fighters it belongs to. */
    for (const explod of engine.explods) if (explod.behind) this.drawExplod(explod, engine);
    for (const explod of engine.explods) {
      if (!explod.behind && explod.sprPriority < 0) this.drawExplod(explod, engine);
    }

    const fighters = [...engine.fighters].sort((a, b) => {
      // Sprite priority combines the state's own value with any SprPriority
      // controller the character ran; higher draws in front.
      const pa = a.sprPriority + (a.currentState.sprPriority ?? 0);
      const pb = b.sprPriority + (b.currentState.sprPriority ?? 0);
      if (pa !== pb) return pa - pb;
      return a.side - b.side;
    });
    for (const fighter of fighters) this.drawFighter(fighter, engine, options.debug);
    // Helpers are drawn with the fighters (they are characters, not effects) but
    // after them, so a spawned clone or projectile-body reads in front.
    for (const helper of engine.helpers) {
      if (helper.dead) continue;
      this.drawFighter(helper, engine, options.debug);
    }
    for (const projectile of engine.projectiles) this.drawProjectile(projectile, engine);

    for (const explod of engine.explods) {
      if (!explod.behind && explod.sprPriority >= 0) this.drawExplod(explod, engine);
    }
    for (const layer of layers) if (layer.layerNo === 1) this.drawLayer(layer, engine);
    for (const spark of engine.sparks) this.drawSpark(spark.x, spark.y, engine, spark.kind, spark.color, spark.life / spark.maxLife, spark.size);

    ctx.restore();

    // HUD and full-screen tint use the same logical coordinates as the scene,
    // including when the offscreen backing store is scaled down.
    ctx.save();
    this.applyLogicalTransform(ctx);
    const tint = engine.environmentColor;
    if (tint && tint.time > 0) {
      ctx.save();
      ctx.globalCompositeOperation = tint.under ? 'multiply' : 'lighter';
      ctx.globalAlpha = Math.min(1, tint.time / 20) * 0.25;
      ctx.fillStyle = tint.color;
      ctx.fillRect(0, 0, this.viewWidth, this.viewHeight);
      ctx.restore();
    }

    this.updateTrails(engine);
    this.drawHud(engine, options);
    if (options.debug) this.drawDebug(engine);
    ctx.restore();

    if (this.sceneCanvas && this.settings) {
      // A cheap screen-space velocity estimate for the optional 2D blur pass.
      // It is deliberately not represented as a GPU motion-vector buffer.
      const moving = [...engine.fighters].sort((a, b) =>
        Math.hypot(b.vx, b.vy) - Math.hypot(a.vx, a.vy))[0];
      this.postFx.present(this.sceneCanvas, this.outputCtx, this.viewWidth, this.viewHeight, {
        settings: this.settings,
        motion: moving ? { x: moving.vx * SCALE * engine.zoom, y: moving.vy * SCALE * engine.zoom } : undefined,
      });
    }
  }

  /* ------------------------------ stage -------------------------------- */

  /**
   * Paint the stage behind the fighters: its floor strip (when it declares one)
   * and every backdrop layer. The painting itself lives in `stageArt.ts` so the
   * editor's preview is literally the same code as the fight.
   */
  private drawStage(engine: FightEngine): void {
    const common = {
      stage: engine.stage,
      zoom: engine.zoom,
      cameraLeft: engine.cameraLeft,
      width: this.viewWidth,
      height: this.viewHeight,
      images: (src: string) => getImage(src),
    };
    /* The floor strip goes down first: it is the ground the whole scene stands
       on, so a midground card or a foreground tuft must be able to overlap it. */
    paintStageFloor(this.ctx, common);
    paintStage(this.ctx, { ...common, layerNo: 0, floor: false });
  }

  /** Camera left edge in world units, as the engine sees it. */
  private cameraLeft(engine: FightEngine): number {
    return engine.cameraLeft;
  }

  private layerFrame(layer: StageLayer, gameTime: number): { src: string } | null {
    if (layer.frames.length === 0) return null;
    let total = 0;
    for (const frame of layer.frames) total += frame.ticks > 0 ? frame.ticks : 8;
    if (total <= 0) return layer.frames[0];
    let t = gameTime % total;
    for (const frame of layer.frames) {
      t -= frame.ticks > 0 ? frame.ticks : 8;
      if (t < 0) return frame;
    }
    return layer.frames[layer.frames.length - 1];
  }

  private drawLayer(layer: StageLayer, engine: FightEngine): void {
    const frame = this.layerFrame(layer, engine.gameTime);
    if (!frame) return;
    /* Animation is resolved here; the shared painter then draws the *current*
       frame through the same framing rules the editor preview uses. */
    const current: StageLayer = { ...layer, frames: [{ src: frame.src, ticks: 8 }] };
    const paint = (images: (src: string) => HTMLImageElement | null): void => {
      paintStageLayer(this.ctx, current, {
        stage: engine.stage,
        zoom: engine.zoom,
        cameraLeft: engine.cameraLeft,
        width: this.viewWidth,
        height: this.viewHeight,
        images,
        layerNo: 0,
      });
    };
    // `BGPalFX` recolours the stage. Layer-0 art is treated as background;
    // layer-1 front art is part of the scene and stays untinted.
    const bg = engine.backgroundPalette;
    if (layer.layerNo === 0 && bg && !paletteIsNeutral(bg)) {
      const image = getImage(frame.src);
      if (image) {
        const lutKey = paletteKey(bg, engine.frame);
        let lut = lutCache.get(lutKey);
        if (!lut) {
          lut = paletteLut(bg, engine.frame);
          if (lutCache.size > 32) lutCache.clear();
          lutCache.set(lutKey, lut);
        }
        const tinted = tintImage(image, `${frame.src}#${lutKey}`, lut);
        /* The tinted copy is a fresh data URL the decode cache does not know
           about, so it is handed to the painter directly. */
        if (tinted) {
          paint(() => tinted);
          return;
        }
      }
    }
    paint((src) => getImage(src));
  }

  /* ------------------------------ fighters ----------------------------- */

  /**
   * World -> screen projection, in pixels.
   *
   * Zoom is applied here rather than with a canvas transform, so the camera's
   * centre stays the centre of the canvas: a transform would scale the already
   * projected image around whichever origin it was anchored on, and the view
   * would drift off the fighters as soon as the zoom changed.
   *
   * Vertically the *floor line* is the fixed point: zooming out shows more sky
   * above the fighters and more ground below them, and their feet stay put.
   * The HUD is drawn without this projection, so it keeps its size.
   */
  private screenX(worldX: number, engine: FightEngine): number {
    return (worldX - engine.cameraLeft) * SCALE * engine.zoom;
  }

  /**
   * The visual scale of a fighter this frame: its imported `localcoord` scale,
   * any helper `xscale`, and the maker's editor overrides.
   *
   * Overrides are presentation only - they change pixels, never hitboxes,
   * velocities or damage - which is what lets an imported fighter keep its
   * untouched DEF/SFF and still be sized to fit a project.
   */
  private fighterDrawScale(fighter: FighterRuntime): { x: number; y: number } {
    const overrides = fighter.fighter.overrides;
    const base = overrides?.scale ?? 1;
    return {
      x: (overrides?.scaleX ?? base) * fighter.fighter.scale * fighter.scaleMul,
      y: (overrides?.scaleY ?? base) * fighter.fighter.scale * fighter.scaleMulY,
    };
  }

  /** Sprite offset from the feet, including any editor offset override. */
  private fighterDrawOffset(fighter: FighterRuntime): { x: number; y: number } {
    const overrides = fighter.fighter.overrides;
    return {
      x: (overrides?.offsetX ?? 0) + fighter.drawOffset[0],
      y: (overrides?.offsetY ?? 0) + fighter.drawOffset[1],
    };
  }

  /**
   * Screen Y of the floor line itself. The stage's `floor.line` decides it, and
   * the zoom is anchored on this line, so changing either re-frames the fight
   * without moving the fighters relative to the ground.
   */
  private floorLineY(engine: FightEngine): number {
    const unitsDown = floorWorldY(engine.stage) - VIEW_TOP;
    return (unitsDown / VIEW_HEIGHT) * this.viewHeight;
  }

  private screenY(worldY: number, engine: FightEngine): number {
    return this.floorLineY(engine) + worldY * SCALE * engine.zoom;
  }

  /**
   * The image to draw for this fighter this frame, recoloured if a `PalFX` is
   * in force. Falls back to the untinted sprite whenever the effect is neutral
   * or the environment cannot recolour - the character must never vanish
   * because a colour transform could not be applied.
   */
  /** `tinted` for an arbitrary effect, used by the AfterImage trail. */
  private tintedWith(
    effect: PaletteEffect,
    engine: FightEngine,
    src: string,
    image: HTMLImageElement,
  ): HTMLImageElement {
    if (paletteIsNeutral(effect)) return image;
    return this.applyLut(effect, engine, src, image);
  }

  private tinted(
    fighter: FighterRuntime,
    engine: FightEngine,
    src: string,
    image: HTMLImageElement,
  ): HTMLImageElement {
    const effect = fighter.activePalette();
    if (!effect || paletteIsNeutral(effect)) return image;
    return this.applyLut(effect, engine, src, image);
  }

  /** Build (or reuse) the colour LUT for `effect` and map `image` through it. */
  private applyLut(
    effect: PaletteEffect,
    engine: FightEngine,
    src: string,
    image: HTMLImageElement,
  ): HTMLImageElement {
    const tick = engine.frame ?? 0;
    const lutKey = paletteKey(effect, tick);
    let lut = lutCache.get(lutKey);
    if (!lut) {
      lut = paletteLut(effect, tick);
      // Bound the cache: a pulsing super would otherwise grow it once per tick.
      if (lutCache.size > 32) lutCache.clear();
      lutCache.set(lutKey, lut);
    }
    return tintImage(image, `${src}#${lutKey}`, lut) ?? image;
  }

  private drawFighter(fighter: FighterRuntime, engine: FightEngine, debug?: boolean): void {
    const ctx = this.ctx;
    const anim = fighter.currentAnimation();
    const frame = fighter.currentFrame();
    // `spriteFor` honours an active `RemapPal` palette slot.
    const sprite = frame ? fighter.spriteFor(frame.sprite) : undefined;
    const image = sprite ? getImage(sprite.src) : null;

    const floorScreenY = this.screenY(0, engine);
    const cx = this.screenX(fighter.x, engine);
    // ground shadow
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    const shadowScale = this.fighterDrawScale(fighter);
    ctx.ellipse(
      cx + (fighter.fighter.overrides?.offsetX ?? 0) * SCALE * engine.zoom,
      floorScreenY,
      44 * Math.max(shadowScale.x, shadowScale.y) * SCALE * engine.zoom,
      7 * Math.max(shadowScale.x, shadowScale.y) * SCALE * engine.zoom,
      0, 0, Math.PI * 2,
    );
    ctx.fill();
    ctx.restore();

    if (!anim || !frame || !sprite || !image) {
      // The fighter's artwork is not resolvable this frame: no animation, an
      // empty frame, or the sprite has not decoded yet. Draw a readable
      // silhouette rather than nothing at all — a match must never show a
      // character as an empty gap in the middle of an attack.
      this.drawFighterFallback(fighter, engine, cx);
      return;
    }

    if (fighter.invisible) return;

    // AfterImage trail, behind the fighter. Drawn before the body so the sprite
    // itself stays crisp, oldest ghost most transparent.
    this.drawAfterImage(fighter, engine);

    // `PalFX`/`AllPalFX`: recolour the sprite when a character asks for it.
    const artwork = this.tinted(fighter, engine, sprite.src, image);

    const scale = this.fighterDrawScale(fighter);
    const offset = this.fighterDrawOffset(fighter);
    /* `offsetX`/`offsetY` are authored in world units around the feet; the
       position is in screen space, so the offset is scaled the same way. A
       mirror override flips the artwork without touching `facing`, which the
       fight logic depends on. */
    const mirrored = fighter.fighter.overrides?.mirror === true;
    const alpha = Math.max(0, Math.min(1, (frame.alpha ?? 255) / 255));
    ctx.save();
    ctx.translate(
      cx + offset.x * SCALE * engine.zoom,
      this.screenY(fighter.y, engine) + offset.y * SCALE * engine.zoom,
    );
    ctx.scale(
      SCALE * engine.zoom * scale.x * frame.scaleX * fighter.facing * (mirrored ? -1 : 1),
      SCALE * engine.zoom * scale.y * frame.scaleY,
    );
    if (frame.flipV) ctx.scale(1, -1);
    if (frame.flipH) ctx.scale(-1, 1);
    ctx.globalAlpha = alpha;
    if (frame.blend === 'add') ctx.globalCompositeOperation = 'lighter';
    else if (frame.blend === 'sub') ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(artwork, -sprite.ax + frame.offsetX, -sprite.ay + frame.offsetY, sprite.w, sprite.h);
    ctx.restore();

    if (debug) this.drawFighterBoxes(fighter, engine, frame);
  }

  /**
   * Draw the ghost frames an active `AfterImage` has recorded.
   *
   * MUGEN's `AfterImage` is a motion trail: the last `length` snapshots, each
   * `timegap` ticks apart, fading out and (for `trans = add`) composited
   * additively. The oldest frame is the faintest, which is what makes a
   * fireball rush read as speed rather than as a smear.
   */
  private drawAfterImage(fighter: FighterRuntime, engine: FightEngine): void {
    const effect = fighter.afterImage;
    const frames = fighter.afterImageFrames;
    if (!effect || frames.length === 0) return;
    const ctx = this.ctx;
    const scale = this.fighterDrawScale(fighter);
    const total = Math.max(1, effect.length);
    for (let i = 0; i < frames.length; i++) {
      const ghost = frames[i]!;
      const anim = fighter.animationFor(ghost.animNo);
      const frame = anim?.frames[ghost.frameIndex] ?? anim?.frames[Math.min(ghost.frameIndex, (anim?.frames.length ?? 1) - 1)];
      if (!anim || !frame) continue;
      const sprite = fighter.spriteFor(frame.sprite);
      const image = sprite ? getImage(sprite.src) : null;
      if (!sprite || !image) continue;
      /* A trail's own colour transform wins over the fighter's PalFX: a rush
         trail is usually an additive tinted copy, and applying the character's
         tint instead drew a grey smear. Falls back to the fighter's palette when
         the AfterImage asked for no transform. */
      const artwork = effect.palette
        ? this.tintedWith(effect.palette, engine, sprite.src, image)
        : this.tinted(fighter, engine, sprite.src, image);
      // Oldest first: index 0 is the faintest.
      const fade = ((i + 1) / (frames.length + 1)) * 0.5;
      const cx = this.screenX(ghost.x, engine);
      ctx.save();
      ctx.translate(cx, this.screenY(ghost.y, engine));
      ctx.scale(
        SCALE * engine.zoom * scale.x * ghost.scaleX * frame.scaleX * ghost.facing,
        SCALE * engine.zoom * scale.y * ghost.scaleY * frame.scaleY,
      );
      if (ghost.flipV !== frame.flipV) ctx.scale(1, -1);
      if (ghost.flipH !== frame.flipH) ctx.scale(-1, 1);
      ctx.globalAlpha = Math.min(0.6, Math.max(0.05, fade));
      if (effect.blend === 'add') ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(artwork, -sprite.ax + frame.offsetX, -sprite.ay + frame.offsetY, sprite.w, sprite.h);
      ctx.restore();
    }
  }

  /**
   * Placeholder body used while a sprite is missing or still decoding. It is
   * sized from the fighter's own hurt boxes so it tracks crouching, jumping and
   * hit states instead of being a fixed blob.
   */
  private drawFighterFallback(fighter: FighterRuntime, engine: FightEngine, cx: number): void {
    const ctx = this.ctx;
    const boxes = fighter.hurtBoxes();
    let top = -104;
    let bottom = -2;
    let halfWidth = 18;
    for (const box of boxes) {
      top = Math.min(top, box.y1, box.y2);
      bottom = Math.max(bottom, box.y1, box.y2);
      halfWidth = Math.max(halfWidth, Math.abs(box.x1), Math.abs(box.x2));
    }
    const drawScale = this.fighterDrawScale(fighter);
    const scale = SCALE * Math.max(drawScale.x, drawScale.y) * engine.zoom;
    const x = cx;
    const y = this.screenY(fighter.y, engine);
    ctx.save();
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = '#2f3a52';
    ctx.strokeStyle = 'rgba(196, 216, 255, 0.65)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    // Rounded body + head, drawn in the fighter's own facing.
    const bodyW = halfWidth * scale * 1.6;
    const bodyH = (bottom - top) * scale * 0.8;
    const bx = x - bodyW / 2;
    const by = y + bottom * scale - bodyH;
    ctx.roundRect(bx, by, bodyW, bodyH, 6 * scale * 0.3);
    ctx.fill();
    ctx.stroke();
    const headR = Math.max(6, bodyW * 0.28);
    ctx.beginPath();
    ctx.arc(x + fighter.facing * headR * 0.25, by - headR * 0.9, headR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private drawFighterBoxes(fighter: FighterRuntime, engine: FightEngine, frame: AnimFrame): void {
    const ctx = this.ctx;
    const drawBox = (box: { x1: number; y1: number; x2: number; y2: number }, color: string) => {
      const x1 = this.screenX(box.x1, engine);
      const x2 = this.screenX(box.x2, engine);
      const y1 = this.screenY(box.y1, engine);
      const y2 = this.screenY(box.y2, engine);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    };
    for (const box of fighter.hurtBoxes()) drawBox(box, 'rgba(74, 222, 128, 0.9)');
    for (const box of fighter.attackBoxes()) drawBox(box, 'rgba(248, 113, 113, 0.95)');
    ctx.save();
    ctx.font = '12px monospace';
    ctx.fillStyle = '#9df';
    ctx.fillText(`${fighter.stateNo} t${fighter.stateTime} ${fighter.statetype}/${fighter.movetype}${fighter.ctrl ? ' ctrl' : ''}`, this.screenX(fighter.x, engine) - 90, this.screenY(-120, engine));
    ctx.restore();
    void frame;
  }

  /* ----------------------------- projectiles --------------------------- */

  private drawLoadedAnimation(
    owner: FighterRuntime,
    animNo: number,
    frameIndex: number,
    x: number,
    y: number,
    engine: FightEngine,
    scale: number,
    facing: 1 | -1,
    alpha = 1,
    blend: 'normal' | 'add' | 'sub' = 'normal',
    paletteSlot: string | null = null,
  ): void {
    const anim = owner.animationFor(animNo);
    if (!anim || anim.frames.length === 0) return;
    const frame = anim.frames[Math.max(0, Math.min(anim.frames.length - 1, frameIndex))];
    /* Explods and projectiles live in the owner's sprite table but may need a
       palette other than the owner's *current* one: `ownpal = 0` means inherit
       the spawner's slot as it was at spawn time, which the caller passes in.
       Reading `owner.fighter.sprites` directly ignored palettes entirely, so a
       recoloured character's hit sparks stayed in the default colour. */
    const paletteSet = paletteSlot ? owner.fighter.palettes?.[paletteSlot] : undefined;
    const sprite = paletteSet?.[frame.sprite] ?? owner.fighter.sprites[frame.sprite];
    if (!sprite) return;
    const image = getImage(sprite.src);
    if (!image) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(this.screenX(x, engine), this.screenY(y, engine));
    ctx.scale(SCALE * engine.zoom * scale * frame.scaleX * facing, SCALE * engine.zoom * scale * frame.scaleY);
    if (frame.flipV) ctx.scale(1, -1);
    if (frame.flipH) ctx.scale(-1, 1);
    ctx.globalAlpha = alpha * Math.max(0, Math.min(1, (frame.alpha ?? 255) / 255));
    if (blend === 'add' || frame.blend === 'add') ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(image, -sprite.ax + frame.offsetX, -sprite.ay + frame.offsetY, sprite.w, sprite.h);
    ctx.restore();
  }

  private drawProjectile(projectile: ProjectileInstance, engine: FightEngine): void {
    this.drawLoadedAnimation(
      projectile.owner, projectile.animNo, projectile.frameIndex,
      projectile.x, projectile.y, engine, projectile.scale, projectile.facing, 1, 'add',
    );
  }

  private drawExplod(explod: ExplodInstance, engine: FightEngine): void {
    const ctx = this.ctx;
    ctx.save();
    /* `vfacing`: a vertical flip independent of the horizontal one, for effects
       authored to hang or spray in a fixed direction. Applied as a scale around
       the explod's own anchor so the offset is not mirrored too. */
    if (explod.vfacingPin !== 0) {
      ctx.translate(0, this.screenY(explod.y, engine));
      ctx.scale(1, explod.vfacingPin);
      ctx.translate(0, -this.screenY(explod.y, engine));
    }
    this.drawLoadedAnimation(
      explod.owner, explod.animNo, explod.frameIndex,
      explod.x, explod.y, engine, explod.scale, explod.facing, explod.opacity, explod.blend,
      explod.paletteSlot,
    );
    ctx.restore();
  }

  /* ------------------------------- sparks ------------------------------ */

  private drawSpark(x: number, y: number, engine: FightEngine, kind: string, color: string, life: number, size: number): void {
    const ctx = this.ctx;
    const sx = this.screenX(x, engine);
    const sy = this.screenY(y, engine);
    const clampedLife = Math.max(0, Math.min(1, life));
    const radius = size * SCALE * engine.zoom * (kind === 'ko' ? 0.6 + (1 - clampedLife) * 1.6 : 0.7 + (1 - clampedLife) * 0.9);
    ctx.save();
    if (kind === 'block') {
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = hexToRgba(color, clampedLife * 0.9);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(sx, sy, radius, 0, Math.PI * 2);
      ctx.stroke();
    } else if (kind === 'dust') {
      ctx.fillStyle = hexToRgba(color, clampedLife * 0.5);
      ctx.beginPath();
      ctx.ellipse(sx, sy + 8, radius * 1.4, radius * 0.4, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.globalCompositeOperation = 'lighter';
      const gradient = ctx.createRadialGradient(sx, sy, 0, sx, sy, radius);
      gradient.addColorStop(0, `rgba(255,255,255,${clampedLife})`);
      gradient.addColorStop(0.35, hexToRgba(color, clampedLife * 0.95));
      gradient.addColorStop(1, hexToRgba(color, 0));
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(sx, sy, radius, 0, Math.PI * 2);
      ctx.fill();
      const spikes = kind === 'ko' ? 10 : 6;
      ctx.strokeStyle = `rgba(255,255,255,${clampedLife * 0.9})`;
      ctx.lineWidth = 2;
      for (let i = 0; i < spikes; i++) {
        const angle = (i / spikes) * Math.PI * 2 + clampedLife;
        ctx.beginPath();
        ctx.moveTo(sx + Math.cos(angle) * radius * 0.4, sy + Math.sin(angle) * radius * 0.4);
        ctx.lineTo(sx + Math.cos(angle) * radius * 1.4, sy + Math.sin(angle) * radius * 1.4);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /* -------------------------------- HUD -------------------------------- */

  private updateTrails(engine: FightEngine): void {
    for (let i = 0; i < 2; i++) {
      const fighter = engine.fighters[i];
      const pct = fighter.life / Math.max(1, fighter.maxLife);
      if (Math.abs(this.trailLife[i] - pct) < 0.02) this.trailLife[i] = pct;
      else if (this.trailLife[i] > pct) this.trailLife[i] = Math.max(pct, this.trailLife[i] - 0.008);
      else this.trailLife[i] = pct;
      this.trailPower[i] = fighter.power / Math.max(1, fighter.maxPower);
    }
  }

  private drawHud(engine: FightEngine, options: FightRenderOptions): void {
    const ctx = this.ctx;
    const left = engine.fighters[0];
    const right = engine.fighters[1];
    const barWidth = 330;
    const barHeight = 22;
    const y = 26;

    // P1
    this.drawLifeBar(112, y, barWidth, barHeight, left, this.trailLife[0], false, engine);
    // P2
    this.drawLifeBar(518, y, barWidth, barHeight, right, this.trailLife[1], true, engine);

    // timer
    this.drawTimer(engine);

    // round wins
    this.drawRoundPips(engine, 112, y + barHeight + 26, false);
    this.drawRoundPips(engine, 518 + barWidth, y + barHeight + 26, true);

    // power bars
    this.drawPowerBar(112, y + barHeight + 8, 300, 10, this.trailPower[0], false);
    this.drawPowerBar(518 + barWidth - 300, y + barHeight + 8, 300, 10, this.trailPower[1], true);

    // names
    ctx.save();
    ctx.font = '700 19px "Trebuchet MS", "Segoe UI", sans-serif';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#f4f6fb';
    ctx.shadowColor = 'rgba(0,0,0,0.75)';
    ctx.shadowBlur = 4;
    ctx.textAlign = 'left';
    ctx.fillText(left.name.toUpperCase(), 116, y + barHeight + 47);
    ctx.textAlign = 'right';
    ctx.fillText(right.name.toUpperCase(), 844, y + barHeight + 47);
    ctx.restore();

    // combo counters
    if (left.comboReceived >= 2) this.drawCombo(left.comboReceived, 260, 150, false);
    if (right.comboReceived >= 2) this.drawCombo(right.comboReceived, 700, 150, true);

    // banner
    const banner = engine.roundState === 1 ? engine.introMessage : engine.roundMessage;
    if (banner) this.drawBanner(banner, engine, engine.roundState === 1 ? '#ffe9a8' : engine.result?.winner === 1 || engine.roundWinner === 1 ? '#ff9b9b' : '#a8ffcf');

    // controls
    if (options.showControls && engine.roundState !== 4) {
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.font = '600 13px "Segoe UI", sans-serif';
      ctx.fillStyle = '#e7ecf7';
      ctx.textAlign = 'center';
      ctx.fillText('Arrows move · J K L punch · U I O kick · hold BACK to guard', 480, 526);
      ctx.restore();
    }

    if (engine.roundState === 4) {
      ctx.save();
      ctx.fillStyle = 'rgba(6, 8, 14, 0.45)';
      ctx.fillRect(0, 0, this.viewWidth, this.viewHeight);
      ctx.restore();
      if (options.resultHint) {
        ctx.save();
        ctx.font = '700 18px "Segoe UI", sans-serif';
        ctx.fillStyle = 'rgba(240, 245, 255, 0.85)';
        ctx.textAlign = 'center';
        ctx.fillText(options.resultHint, 480, 400);
        ctx.restore();
      }
    }
  }

  private drawLifeBar(
    x: number, y: number, width: number, height: number,
    fighter: FighterRuntime, trail: number, mirrored: boolean, engine: FightEngine,
  ): void {
    const ctx = this.ctx;
    const pct = Math.max(0, Math.min(1, fighter.life / Math.max(1, fighter.maxLife)));
    const trailPct = Math.max(0, Math.min(1, trail));

    ctx.save();
    // frame
    ctx.fillStyle = 'rgba(8, 11, 20, 0.82)';
    this.roundRect(x - 4, y - 4, width + 8, height + 8, 6);
    ctx.fill();
    ctx.strokeStyle = 'rgba(160, 180, 220, 0.5)';
    ctx.lineWidth = 2;
    this.roundRect(x - 3, y - 3, width + 6, height + 6, 6);
    ctx.stroke();

    if (!mirrored) {
      ctx.fillStyle = '#611b22';
      ctx.fillRect(x, y, width, height);
      ctx.fillStyle = '#d8493f';
      ctx.fillRect(x, y, width * trailPct, height);
      const gradient = ctx.createLinearGradient(x, y, x, y + height);
      gradient.addColorStop(0, '#ffe98a');
      gradient.addColorStop(0.45, '#f5c945');
      gradient.addColorStop(1, '#c9971f');
      ctx.fillStyle = gradient;
      ctx.fillRect(x, y, width * pct, height);
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.fillRect(x, y + 2, width * pct, 4);
    } else {
      ctx.fillStyle = '#611b22';
      ctx.fillRect(x, y, width, height);
      ctx.fillStyle = '#d8493f';
      ctx.fillRect(x + width * (1 - trailPct), y, width * trailPct, height);
      const gradient = ctx.createLinearGradient(x, y, x, y + height);
      gradient.addColorStop(0, '#ffe98a');
      gradient.addColorStop(0.45, '#f5c945');
      gradient.addColorStop(1, '#c9971f');
      ctx.fillStyle = gradient;
      ctx.fillRect(x + width * (1 - pct), y, width * pct, height);
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.fillRect(x + width * (1 - pct), y + 2, width * pct, 4);
    }

    // portrait
    const portraitX = mirrored ? x + width + 8 : x - 56;
    ctx.fillStyle = 'rgba(10, 13, 22, 0.9)';
    this.roundRect(portraitX, y - 6, 48, 48, 8);
    ctx.fill();
    ctx.strokeStyle = 'rgba(200, 215, 245, 0.4)';
    ctx.lineWidth = 2;
    this.roundRect(portraitX, y - 6, 48, 48, 8);
    ctx.stroke();
    const portrait = fighter.portrait();
    const image = portrait ? getImage(portrait) : null;
    if (image) {
      ctx.save();
      this.roundRect(portraitX + 2, y - 4, 44, 44, 7);
      ctx.clip();
      ctx.drawImage(image, portraitX + 2, y - 4, 44, 44);
      ctx.restore();
    } else {
      ctx.fillStyle = fighter.fighter.palette[0] ?? '#567';
      this.roundRect(portraitX + 2, y - 4, 44, 44, 7);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = '700 22px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(fighter.name.slice(0, 1).toUpperCase(), portraitX + 24, y + 28);
    }

    void engine;
    ctx.restore();
  }

  /* One super bar is 1/3 of the meter (MUGEN's `power >= 1000` against a 3000
     default), and the old bar drew an unexplained tick exactly at the halfway
     point - which reads as "one bar" and is not. Ticks at each 1/3 tell a player
     when the next level is affordable, which is the only question the bar
     answers mid-match. */
  private static readonly POWER_LEVELS = 3;

  private drawPowerBar(x: number, y: number, width: number, height: number, pct: number, mirrored: boolean): void {
    const ctx = this.ctx;
    const fill = Math.max(0, Math.min(1, pct));
    const filled = width * fill;
    ctx.save();
    ctx.fillStyle = 'rgba(6, 9, 16, 0.8)';
    this.roundRect(x - 2, y - 2, width + 4, height + 4, 4);
    ctx.fill();

    // The filled part glows a little once a whole level is available.
    const gradient = ctx.createLinearGradient(x, y, x + width, y);
    gradient.addColorStop(0, '#3e88ff');
    gradient.addColorStop(0.5, '#68d8ff');
    gradient.addColorStop(1, '#b18cff');
    ctx.fillStyle = gradient;
    const fillX = mirrored ? x + width - filled : x;
    ctx.fillRect(fillX, y, filled, height);
    if (fill >= 1 / FightRenderer.POWER_LEVELS) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.fillRect(fillX, y, filled, height * 0.4);
    }

    // Level ticks, drawn over the fill so they stay visible when full.
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 1;
    for (let level = 1; level < FightRenderer.POWER_LEVELS; level++) {
      const px = Math.round(x + (width * level) / FightRenderer.POWER_LEVELS) + 0.5;
      ctx.beginPath();
      ctx.moveTo(px, y - 1);
      ctx.lineTo(px, y + height + 1);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawRoundPips(engine: FightEngine, x: number, y: number, mirrored: boolean): void {
    const ctx = this.ctx;
    const wins = engine.winsRecord;
    const side = mirrored ? 1 : 0;
    const needed = engine.roundsNeeded;
    ctx.save();
    for (let i = 0; i < Math.max(needed, 2); i++) {
      const px = mirrored ? x - i * 20 : x + i * 20;
      ctx.beginPath();
      ctx.arc(px, y, 6, 0, Math.PI * 2);
      ctx.fillStyle = i < wins[side] ? '#ffd166' : 'rgba(200, 210, 230, 0.25)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawTimer(engine: FightEngine): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = 'rgba(7, 10, 18, 0.9)';
    this.roundRect(448, 16, 64, 58, 8);
    ctx.fill();
    ctx.strokeStyle = 'rgba(180, 200, 235, 0.55)';
    ctx.lineWidth = 2;
    this.roundRect(448, 16, 64, 58, 8);
    ctx.stroke();
    const time = engine.roundState === 1 ? Math.ceil(engine.timeRemaining) : engine.timeRemaining;
    ctx.font = '700 38px "Trebuchet MS", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = time <= 10 && engine.roundState === 2 ? '#ff7b72' : '#f5f7ff';
    ctx.fillText(String(Math.max(0, Math.ceil(time))), 480, 46);
    ctx.restore();
  }

  private drawCombo(count: number, x: number, y: number, mirrored: boolean): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    const pop = 1 + Math.max(0, 0.18 - Math.random() * 0.08);
    ctx.scale(pop, pop);
    ctx.font = '900 40px "Trebuchet MS", "Segoe UI", sans-serif';
    ctx.textAlign = mirrored ? 'right' : 'left';
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(8, 10, 18, 0.9)';
    ctx.strokeText(`${count} HITS`, 0, 0);
    const gradient = ctx.createLinearGradient(0, -34, 0, 6);
    gradient.addColorStop(0, '#fff0a8');
    gradient.addColorStop(1, '#ff8f4d');
    ctx.fillStyle = gradient;
    ctx.fillText(`${count} HITS`, 0, 0);
    ctx.restore();
  }

  private drawBanner(text: string, engine: FightEngine, color: string): void {
    const ctx = this.ctx;
    const pulse = 1 + Math.sin(engine.gameTime * 0.18) * 0.025;
    ctx.save();
    ctx.translate(480, 300);
    ctx.scale(pulse, pulse);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 64px "Trebuchet MS", "Segoe UI", sans-serif';
    ctx.lineWidth = 12;
    ctx.strokeStyle = 'rgba(6, 8, 14, 0.92)';
    ctx.strokeText(text, 0, 0);
    const gradient = ctx.createLinearGradient(0, -40, 0, 40);
    gradient.addColorStop(0, '#ffffff');
    gradient.addColorStop(0.45, color);
    gradient.addColorStop(1, hexToRgba(color, 0.7));
    ctx.fillStyle = gradient;
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  private drawDebug(engine: FightEngine): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.font = '12px monospace';
    ctx.fillStyle = 'rgba(180, 240, 255, 0.85)';
    ctx.fillText(`tick ${engine.gameTime}  state ${engine.roundState}  camera ${engine.cameraLeft.toFixed(1)}`, 16, 536);
    engine.fighters.forEach((fighter, index) => {
      ctx.fillText(
        `P${index + 1}: ${fighter.stateNo} time=${fighter.stateTime} life=${fighter.life.toFixed(0)} power=${fighter.power.toFixed(0)} x=${fighter.x.toFixed(1)} y=${fighter.y.toFixed(1)} vx=${fighter.vx.toFixed(2)} vy=${fighter.vy.toFixed(2)}`,
        16, 496 + index * 16,
      );
    });
    ctx.restore();
  }

  private roundRect(x: number, y: number, width: number, height: number, radius: number): void {
    const ctx = this.ctx;
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + width, y, x + width, y + height, r);
    ctx.arcTo(x + width, y + height, x, y + height, r);
    ctx.arcTo(x, y + height, x, y, r);
    ctx.arcTo(x, y, x + width, y, r);
    ctx.closePath();
  }
}

/** Exposed for fighter-preview widgets. */
export function drawFighterPreview(
  canvas: HTMLCanvasElement,
  fighter: FighterRuntimeOptionsLike,
  animationId: number,
  frameIndex: number,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const anim = fighter.fighter.animations.find((a) => a.id === animationId) ?? fighter.fighter.animations[0];
  if (!anim || anim.frames.length === 0) return;
  const frame = anim.frames[Math.max(0, Math.min(anim.frames.length - 1, frameIndex))];
  const sprite: FighterSprite | undefined = fighter.fighter.sprites[frame.sprite];
  if (!sprite) return;
  const image = getImage(sprite.src);
  if (!image) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const scale = Math.min(canvas.width / (sprite.w * 1.35), canvas.height / (sprite.h * 1.15)) * (fighter.fighter.scale || 1);
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height - 8);
  ctx.scale(scale, scale);
  ctx.globalAlpha = Math.max(0, Math.min(1, (frame.alpha ?? 255) / 255));
  ctx.drawImage(image, -sprite.ax + frame.offsetX, -sprite.ay + frame.offsetY, sprite.w, sprite.h);
  ctx.restore();
}

interface FighterRuntimeOptionsLike {
  fighter: { animations: FighterAnimation[]; sprites: Record<string, FighterSprite>; scale: number };
}
