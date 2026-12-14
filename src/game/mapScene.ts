/* =========================================================================
   Map scene: tile rendering, grid movement, the player avatar, event pages,
   autonomous event movement, touch triggers and the scrolling camera.
   ========================================================================= */

import {
  EventPage, GameMap, MapEvent, MoveCommand, PageGraphic, Project, Tileset,
} from '../data/types';
import { getFieldCharacter, getTilesetForTheme, IMPASSABLE_TILES } from '../data/art';
import { GameSession } from './state';
import { clamp, lerp } from '../util';

export const TILE = 48;
export const VIEW_W = 960;
export const VIEW_H = 540;

export interface MapInput {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
}

export interface MapSceneHost {
  playSe?(name: string): void;
  onTouch(event: MapEvent): void;
  onStepComplete(): void;
  onEncounter(): void;
}

interface PlayerState {
  x: number;
  y: number;
  dir: 2 | 4 | 6 | 8;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  moving: boolean;
  time: number;
  duration: number;
  pattern: 0 | 1 | 2;
}

interface EventState {
  event: MapEvent;
  x: number;
  y: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  moving: boolean;
  time: number;
  duration: number;
  dir: 2 | 4 | 6 | 8;
  pattern: 0 | 1 | 2;
  pageIndex: number;
  through: boolean;
  opacity: number;
  speed: number;
  block: boolean;
  wait: number;
  routeIndex: number;
  routeWait: number;
  routeDone: boolean;
  directionFix: boolean;
  customRoute: MoveCommand[] | null;
  customIndex: number;
}

const DIR_VECTORS: Record<number, { x: number; y: number }> = {
  2: { x: 0, y: 1 },
  4: { x: -1, y: 0 },
  6: { x: 1, y: 0 },
  8: { x: 0, y: -1 },
};

export class MapScene {
  project: Project;
  session: GameSession;
  host: MapSceneHost;
  map!: GameMap;
  player!: PlayerState;
  events: EventState[] = [];
  cameraX = 0;
  cameraY = 0;
  private cameraInitialized = false;
  private images = new Map<string, HTMLImageElement | null>();
  private actionKey = '';
  private touchFired = new Set<number>();
  private tileset: Tileset | undefined;
  private tilesetSrc = '';

  constructor(project: Project, session: GameSession, host: MapSceneHost) {
    this.project = project;
    this.session = session;
    this.host = host;
    this.load(session.mapId, session.playerX, session.playerY, session.playerDirection);
  }

  /* -------------------------------- loading ------------------------------- */

  load(mapId: number, x: number, y: number, dir: 2 | 4 | 6 | 8): void {
    const map = this.project.maps.find((entry) => entry.id === mapId) ?? this.project.maps[0];
    if (!map) throw new Error('This project has no maps.');
    this.map = map;
    this.session.mapId = map.id;
    this.session.playerX = clamp(Math.round(x), 0, map.width - 1);
    this.session.playerY = clamp(Math.round(y), 0, map.height - 1);
    this.session.playerDirection = dir;
    this.player = {
      x: this.session.playerX,
      y: this.session.playerY,
      dir,
      fromX: this.session.playerX,
      fromY: this.session.playerY,
      toX: this.session.playerX,
      toY: this.session.playerY,
      moving: false,
      time: 0,
      duration: 0.18,
      pattern: 0,
    };
    this.tileset = this.project.tilesets.find((entry) => entry.id === map.tilesetId) ?? this.project.tilesets[0];
    this.tilesetSrc = this.resolveTilesetSrc(this.tileset);
    this.events = map.events.map((event) => this.createEventState(event));
    this.touchFired.clear();
    this.updateEventPages(true);
    this.snapCamera();
    this.actionKey = '';
  }

  private resolveTilesetSrc(tileset: Tileset | undefined): string {
    if (!tileset) return getTilesetForTheme('verdant').src;
    const asset = this.project.assets.find((entry) => entry.id === tileset.imageAssetId);
    if (asset?.dataUrl) return asset.dataUrl;
    const theme = /town|hearth/i.test(tileset.name) ? 'town'
      : /dungeon|depth|ruin|moon/i.test(tileset.name) ? 'dungeon'
        : /snow|frost/i.test(tileset.name) ? 'snow'
          : /verdant|field|forest/i.test(tileset.name) ? 'verdant' : 'verdant';
    return getTilesetForTheme(theme).src;
  }

  private createEventState(event: MapEvent): EventState {
    const page = event.pages[event.pages.length - 1] ?? null;
    return {
      event,
      x: event.x,
      y: event.y,
      fromX: event.x,
      fromY: event.y,
      toX: event.x,
      toY: event.y,
      moving: false,
      time: 0,
      duration: 0.2,
      dir: page?.graphic.direction ?? 2,
      pattern: 0,
      pageIndex: -1,
      through: false,
      opacity: 255,
      speed: page?.movement.speed ?? 3,
      block: true,
      wait: 0,
      routeIndex: 0,
      routeWait: 0,
      routeDone: false,
      directionFix: false,
      customRoute: null,
      customIndex: 0,
    };
  }

  /* --------------------------------- pages -------------------------------- */

  pageFor(event: MapEvent): { page: EventPage; index: number } | null {
    for (let index = event.pages.length - 1; index >= 0; index--) {
      const page = event.pages[index];
      if (this.conditionsMet(event, page)) return { page, index };
    }
    return null;
  }

  private conditionsMet(event: MapEvent, page: EventPage): boolean {
    const c = page.conditions;
    if (c.switch1 && this.session.switchValue(c.switch1.id) !== c.switch1.value) return false;
    if (c.switch2 && this.session.switchValue(c.switch2.id) !== c.switch2.value) return false;
    if (c.selfSwitch && !this.session.selfSwitch(this.map.id, event.id, c.selfSwitch)) return false;
    if (c.variable) {
      const value = this.session.variableValue(c.variable.id);
      const target = c.variable.value;
      switch (c.variable.op) {
        case '==': if (value !== target) return false; break;
        case '!=': if (value === target) return false; break;
        case '>': if (!(value > target)) return false; break;
        case '>=': if (!(value >= target)) return false; break;
        case '<': if (!(value < target)) return false; break;
        case '<=': if (!(value <= target)) return false; break;
      }
    }
    if (c.item) {
      const has = this.session.countItem('item', c.item.id) > 0;
      if (has !== c.item.has) return false;
    }
    if (c.actor) {
      const inParty = this.session.party.some((entry) => entry.actorId === c.actor!.id);
      if (inParty !== c.actor.inParty) return false;
    }
    return true;
  }

  private updateEventPages(force = false): void {
    for (const state of this.events) {
      const found = this.pageFor(state.event);
      const index = found?.index ?? -1;
      if (!force && index === state.pageIndex) continue;
      state.pageIndex = index;
      if (!found) {
        state.through = true;
        state.opacity = 0;
        state.block = false;
        state.pattern = 0;
        continue;
      }
      const { page } = found;
      state.through = page.flags.through;
      state.opacity = page.graphic.opacity ?? 255;
      state.speed = page.movement.speed;
      state.dir = page.graphic.direction;
      state.pattern = page.graphic.pattern;
      state.directionFix = page.flags.directionFix;
      state.block = !page.flags.through && page.priority !== 'below';
      state.wait = 0;
      state.routeIndex = 0;
      state.routeWait = 0;
      state.routeDone = page.movement.type !== 'route';
    }
  }

  /* -------------------------------- movement ------------------------------ */

  update(dt: number, input: MapInput, locked: boolean): void {
    this.updateEventPages();
    if (!locked) {
      this.updatePlayer(dt, input);
      this.updateEvents(dt);
    } else {
      this.updateEventMotionOnly(dt);
    }
    this.updateCamera(dt);
  }

  private updatePlayer(dt: number, input: MapInput): void {
    const player = this.player;
    if (player.moving) {
      player.time += dt / player.duration;
      this.animatePattern(player);
      if (player.time >= 1) {
        player.moving = false;
        player.x = player.toX;
        player.y = player.toY;
        player.time = 0;
        player.pattern = 0;
        this.session.playerX = player.x;
        this.session.playerY = player.y;
        this.touchFired.clear();
        this.host.onStepComplete();
        this.checkTouchAt(player.x, player.y);
      }
      return;
    }
    let dir: 2 | 4 | 6 | 8 | null = null;
    if (input.up) dir = 8;
    else if (input.down) dir = 2;
    else if (input.left) dir = 4;
    else if (input.right) dir = 6;
    if (!dir) { player.pattern = 0; return; }
    const changed = player.dir !== dir;
    player.dir = dir;
    this.session.playerDirection = dir;
    if (changed && !input.up && !input.down && !input.left && !input.right) return;
    this.tryMove(dir);
  }

  private tryMove(dir: 2 | 4 | 6 | 8): void {
    const vector = DIR_VECTORS[dir];
    const targetX = this.player.x + vector.x;
    const targetY = this.player.y + vector.y;
    // Touch events block movement and trigger instead.
    const touch = this.eventAt(targetX, targetY, (state) => {
      const found = this.pageFor(state.event);
      return Boolean(found && found.page.trigger === 'touch' && found.page.graphic.type !== 'none');
    });
    if (touch) {
      this.host.onTouch(touch.event);
      return;
    }
    if (!this.canWalk(targetX, targetY, null)) return;
    this.player.fromX = this.player.x;
    this.player.fromY = this.player.y;
    this.player.toX = targetX;
    this.player.toY = targetY;
    this.player.moving = true;
    this.player.time = 0;
    this.player.duration = 0.165;
    this.player.pattern = 1;
  }

  private animatePattern(player: { moving: boolean; time: number; pattern: 0 | 1 | 2 }): void {
    if (!player.moving) { player.pattern = 0; return; }
    const frame = Math.floor(player.time * 4) % 4;
    player.pattern = frame === 0 ? 0 : frame === 2 ? 2 : 1;
  }

  private updateEvents(dt: number): void {
    for (const state of this.events) {
      if (state.pageIndex < 0) continue;
      const found = this.pageFor(state.event);
      if (!found) continue;
      const page = found.page;
      if (state.moving) {
        state.time += dt / state.duration;
        this.animatePattern(state);
        if (state.time >= 1) {
          state.moving = false;
          state.x = state.toX;
          state.y = state.toY;
          state.time = 0;
          state.pattern = 0;
        }
        continue;
      }
      if (state.customRoute) {
        if (state.routeWait > 0) {
          state.routeWait -= dt;
          continue;
        }
        const route = state.customRoute;
        if (state.customIndex >= route.length) {
          state.customRoute = null;
          continue;
        }
        this.runRouteCommand(state, route[state.customIndex]);
        state.customIndex++;
        continue;
      }
      if (page.movement.type === 'random') {
        state.wait -= dt;
        if (state.wait <= 0) {
          const freq = clamp(page.movement.frequency, 1, 6);
          state.wait = 0.5 + Math.random() * (2.6 / freq);
          const dirs: (2 | 4 | 6 | 8)[] = [2, 4, 6, 8];
          const dir = dirs[Math.floor(Math.random() * dirs.length)];
          this.eventTurn(state, dir);
          this.tryEventMove(state, dir);
        }
      } else if (page.movement.type === 'route') {
        this.updateRoute(state, page, dt);
      }
    }
  }

  /** During events, let events finish a tile step but do not start new ones. */
  private updateEventMotionOnly(dt: number): void {
    for (const state of this.events) {
      if (!state.moving) continue;
      state.time += dt / state.duration;
      if (state.time >= 1) {
        state.moving = false;
        state.x = state.toX;
        state.y = state.toY;
        state.time = 0;
        state.pattern = 0;
      }
    }
  }

  private updateRoute(state: EventState, page: EventPage, dt: number): void {
    const route = page.movement.route;
    if (route.length === 0) return;
    if (state.routeWait > 0) {
      state.routeWait -= dt;
      return;
    }
    if (state.routeIndex >= route.length) {
      if (page.movement.repeat) {
        state.routeIndex = 0;
      } else {
        state.routeDone = true;
        return;
      }
    }
    const command = route[state.routeIndex];
    const handled = this.runRouteCommand(state, command);
    if (handled) state.routeIndex++;
    if (state.routeIndex >= route.length && page.movement.repeat) state.routeIndex = 0;
  }

  private runRouteCommand(state: EventState, command: MoveCommand): boolean {
    switch (command.type) {
      case 'move': {
        // Diagonal steps are resolved to the horizontal component.
        const dir: 2 | 4 | 6 | 8 = command.dir === 1 || command.dir === 7 ? 4 : command.dir === 3 || command.dir === 9 ? 6 : command.dir;
        if (!state.directionFix) this.eventTurn(state, dir);
        this.tryEventMove(state, dir);
        if (state.moving) state.routeWait = state.duration + 0.02;
        return true;
      }
      case 'turn':
        this.eventTurn(state, command.dir);
        return true;
      case 'jump': {
        const nx = clamp(state.x + command.dx, 0, this.map.width - 1);
        const ny = clamp(state.y + command.dy, 0, this.map.height - 1);
        if (!this.canWalk(nx, ny, state)) return true;
        state.x = nx;
        state.y = ny;
        state.fromX = nx;
        state.fromY = ny;
        state.toX = nx;
        state.toY = ny;
        return true;
      }
      case 'wait':
        state.routeWait = Math.max(0, command.frames) / 60;
        return true;
      case 'speed':
        state.speed = clamp(command.value, 1, 6);
        return true;
      case 'through':
        state.through = command.value;
        return true;
      case 'opacity':
        state.opacity = clamp(command.value, 0, 255);
        return true;
      case 'playSe':
        this.host.playSe?.(command.name);
        return true;
      case 'script':
        return true;
      default:
        return true;
    }
  }

  private eventTurn(state: EventState, dir: 2 | 4 | 6 | 8): void {
    if (state.directionFix) return;
    state.dir = dir;
  }

  private tryEventMove(state: EventState, dir: 2 | 4 | 6 | 8): void {
    if (state.moving) return;
    const vector = DIR_VECTORS[dir];
    const targetX = state.x + vector.x;
    const targetY = state.y + vector.y;
    if (!this.canWalk(targetX, targetY, state)) return;
    state.fromX = state.x;
    state.fromY = state.y;
    state.toX = targetX;
    state.toY = targetY;
    state.moving = true;
    state.time = 0;
    state.duration = clamp(0.34 - state.speed * 0.045, 0.1, 0.32);
    state.pattern = 1;
  }

  /* ------------------------------- collision ------------------------------ */

  canWalk(tileX: number, tileY: number, mover: EventState | null): boolean {
    if (tileX < 0 || tileY < 0 || tileX >= this.map.width || tileY >= this.map.height) return false;
    if (!this.isTilePassable(tileX, tileY)) return false;
    const events = this.map.events;
    for (const candidate of events) {
      if (mover && candidate.id === mover.event.id) continue;
      const state = this.events.find((entry) => entry.event.id === candidate.id);
      if (!state || state.pageIndex < 0) continue;
      if (!state.block || state.through) continue;
      if (state.x !== tileX || state.y !== tileY) continue;
      return false;
    }
    if (!mover) {
      const player = this.player;
      if (player.x === tileX && player.y === tileY) return false;
    }
    return true;
  }

  isTilePassable(tileX: number, tileY: number): boolean {
    if (tileX < 0 || tileY < 0 || tileX >= this.map.width || tileY >= this.map.height) return false;
    const layers = this.map.layers;
    for (let layer = layers.length - 1; layer >= 0; layer--) {
      const value = layers[layer]?.[tileY]?.[tileX] ?? 0;
      if (!value) continue;
      const index = value - 1;
      const flag = this.tileset?.flags[index];
      if (flag) return flag.passable;
      return !IMPASSABLE_TILES.has(index);
    }
    return true;
  }

  /* --------------------------------- events ------------------------------- */

  eventAt(tileX: number, tileY: number, predicate?: (state: EventState) => boolean): EventState | null {
    for (const state of this.events) {
      if (state.pageIndex < 0) continue;
      if (state.x !== tileX || state.y !== tileY) continue;
      if (predicate && !predicate(state)) continue;
      return state;
    }
    return null;
  }

  actionEvent(): MapEvent | null {
    const dir = this.player.dir;
    const vector = DIR_VECTORS[dir];
    const frontX = this.player.x + vector.x;
    const frontY = this.player.y + vector.y;
    const front = this.eventAt(frontX, frontY, (state) => {
      const found = this.pageFor(state.event);
      return Boolean(found && found.page.trigger === 'action');
    });
    if (front) return front.event;
    const current = this.eventAt(this.player.x, this.player.y, (state) => {
      const found = this.pageFor(state.event);
      return Boolean(found && found.page.trigger === 'action' && (found.page.priority === 'below' || found.page.flags.through));
    });
    return current?.event ?? null;
  }

  pageOf(eventId: number): EventPage | null {
    const state = this.events.find((entry) => entry.event.id === eventId);
    return state ? this.pageFor(state.event)?.page ?? null : null;
  }

  eventById(eventId: number): MapEvent | null {
    return this.events.find((entry) => entry.event.id === eventId)?.event ?? null;
  }

  setCustomRoute(eventId: number, route: MoveCommand[]): void {
    const state = this.events.find((entry) => entry.event.id === eventId);
    if (!state) return;
    state.customRoute = route;
    state.customIndex = 0;
    state.routeWait = 0;
  }

  eraseEvent(eventId: number): void {
    this.events = this.events.filter((entry) => entry.event.id !== eventId);
  }

  private checkTouchAt(x: number, y: number): void {
    for (const state of this.events) {
      if (state.pageIndex < 0) continue;
      if (state.x !== x || state.y !== y) continue;
      const found = this.pageFor(state.event);
      if (!found || found.page.trigger !== 'touch') continue;
      if (this.touchFired.has(state.event.id)) continue;
      this.touchFired.add(state.event.id);
      this.host.onTouch(state.event);
    }
  }

  /* -------------------------------- camera -------------------------------- */

  private updateCamera(dt: number): void {
    const target = this.cameraTarget();
    if (!this.cameraInitialized) {
      this.cameraX = target.x;
      this.cameraY = target.y;
      this.cameraInitialized = true;
      return;
    }
    const speed = 1 - Math.pow(0.0001, dt);
    this.cameraX = lerp(this.cameraX, target.x, speed);
    this.cameraY = lerp(this.cameraY, target.y, speed);
  }

  private cameraTarget(): { x: number; y: number } {
    const playerPixelX = this.renderX(this.player) + TILE / 2;
    const playerPixelY = this.renderY(this.player) + TILE / 2;
    const mapW = this.map.width * TILE;
    const mapH = this.map.height * TILE;
    let x = playerPixelX - VIEW_W / 2;
    let y = playerPixelY - VIEW_H / 2;
    if (mapW <= VIEW_W) x = (mapW - VIEW_W) / 2;
    else x = clamp(x, 0, mapW - VIEW_W);
    if (mapH <= VIEW_H) y = (mapH - VIEW_H) / 2;
    else y = clamp(y, 0, mapH - VIEW_H);
    return { x, y };
  }

  private snapCamera(): void {
    const target = this.cameraTarget();
    this.cameraX = target.x;
    this.cameraY = target.y;
    this.cameraInitialized = true;
  }

  /* -------------------------------- render -------------------------------- */

  render(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    ctx.clearRect(0, 0, VIEW_W, VIEW_H);
    ctx.fillStyle = '#0a0d14';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    const camX = Math.round(this.cameraX);
    const camY = Math.round(this.cameraY);
    ctx.translate(-camX, -camY);
    this.drawParallax(ctx, camX, camY);
    this.drawLayers(ctx, camX, camY);
    const visual = this.visualEntries();
    for (const item of visual) {
      if (item.layer === 'below') this.drawVisual(ctx, item);
    }
    for (const item of visual) {
      if (item.layer === 'same') this.drawVisual(ctx, item);
    }
    for (const item of visual) {
      if (item.layer === 'above') this.drawVisual(ctx, item);
    }
    ctx.restore();
  }

  private visualEntries(): VisualEntry[] {
    const list: VisualEntry[] = [];
    for (const state of this.events) {
      if (state.pageIndex < 0) continue;
      const found = this.pageFor(state.event);
      if (!found) continue;
      const page = found.page;
      if (page.flags.alwaysOnTop) {
        list.push({ kind: 'event', state, page, layer: 'above', sortY: Infinity });
      } else {
        list.push({ kind: 'event', state, page, layer: page.priority, sortY: this.renderY(state) });
      }
    }
    list.push({ kind: 'player', sortY: this.renderY(this.player), layer: 'same' });
    return list.sort((a, b) => {
      const layerOrder: Record<string, number> = { below: 0, same: 1, above: 2 };
      const diff = layerOrder[a.layer] - layerOrder[b.layer];
      if (diff !== 0) return diff;
      return a.sortY - b.sortY;
    });
  }

  private drawVisual(ctx: CanvasRenderingContext2D, entry: VisualEntry): void {
    if (entry.kind === 'player') {
      this.drawCharacter(ctx, this.player, this.playerGraphic(), this.renderX(this.player), this.renderY(this.player), 255);
      return;
    }
    const { state } = entry;
    const page = entry.page;
    const x = this.renderX(state);
    const y = this.renderY(state);
    if (page.graphic.type === 'none') return;
    ctx.save();
    ctx.globalAlpha = clamp(state.opacity, 0, 255) / 255;
    if (page.graphic.type === 'character') {
      this.drawCharacter(ctx, state, page.graphic, x, y, state.opacity);
    } else if (page.graphic.type === 'tile') {
      this.drawSingleTile(ctx, page.graphic.tileId ?? 0, x, y);
    } else if (page.graphic.type === 'asset') {
      const asset = this.project.assets.find((item) => item.id === page.graphic.assetId);
      const image = asset ? this.getImage(asset.dataUrl) : null;
      if (image) this.drawImageContain(ctx, image, x, y, TILE, TILE);
    } else if (page.graphic.type === 'fighter') {
      const fighter = this.project.fighters.find((item) => item.id === page.graphic.fighterId);
      const image = fighter?.portrait ? this.getImage(fighter.portrait) : null;
      if (image) this.drawImageContain(ctx, image, x, y, TILE, TILE);
    }
    ctx.restore();
  }

  private playerGraphic(): PageGraphic {
    const leader = this.session.leader();
    const actor = leader ? this.session.actorOf(leader.actorId) : undefined;
    return {
      type: 'character',
      characterId: actor?.characterId ?? 'hero',
      index: 0,
      direction: this.player.dir,
      pattern: this.player.pattern,
      opacity: 255,
    };
  }

  private drawCharacter(
    ctx: CanvasRenderingContext2D, state: { dir: 2 | 4 | 6 | 8; pattern: 0 | 1 | 2 },
    graphic: PageGraphic, x: number, y: number, opacity: number,
  ): void {
    const sheet = getFieldCharacter(graphic.characterId ?? 'hero');
    const image = this.getImage(sheet.src);
    if (!image) return;
    const dir = state.dir;
    const row = Math.max(0, sheet.directions.indexOf(dir));
    const pattern = state.pattern;
    const sx = (pattern % sheet.columns) * sheet.frameW;
    const sy = row * sheet.frameH;
    ctx.save();
    ctx.globalAlpha = clamp(opacity, 0, 255) / 255;
    ctx.drawImage(image, sx, sy, sheet.frameW, sheet.frameH, x, y - 6, TILE, TILE);
    ctx.restore();
  }

  private drawSingleTile(ctx: CanvasRenderingContext2D, tileIndex: number, x: number, y: number): void {
    const image = this.getImage(this.tilesetSrc);
    if (!image) return;
    const size = this.tileset?.tileSize ?? TILE;
    const columns = this.tileset?.columns ?? 8;
    const sx = (tileIndex % columns) * size;
    const sy = Math.floor(tileIndex / columns) * size;
    ctx.drawImage(image, sx, sy, size, size, x, y, TILE, TILE);
  }

  private drawLayers(ctx: CanvasRenderingContext2D, camX: number, camY: number): void {
    const image = this.getImage(this.tilesetSrc);
    if (!image) return;
    const size = this.tileset?.tileSize ?? TILE;
    const columns = this.tileset?.columns ?? 8;
    const startX = Math.max(0, Math.floor(camX / TILE) - 1);
    const startY = Math.max(0, Math.floor(camY / TILE) - 1);
    const endX = Math.min(this.map.width, startX + Math.ceil(VIEW_W / TILE) + 3);
    const endY = Math.min(this.map.height, startY + Math.ceil(VIEW_H / TILE) + 3);
    for (const layer of this.map.layers) {
      for (let y = startY; y < endY; y++) {
        const row = layer[y];
        if (!row) continue;
        for (let x = startX; x < endX; x++) {
          const value = row[x] ?? 0;
          if (!value) continue;
          const index = value - 1;
          const sx = (index % columns) * size;
          const sy = Math.floor(index / columns) * size;
          ctx.drawImage(image, sx, sy, size, size, x * TILE, y * TILE, TILE, TILE);
        }
      }
    }
  }

  private drawParallax(ctx: CanvasRenderingContext2D, camX: number, camY: number): void {
    const assetId = this.map.parallaxAssetId;
    if (!assetId) return;
    const asset = this.project.assets.find((item) => item.id === assetId);
    const image = asset ? this.getImage(asset.dataUrl) : null;
    if (!image) return;
    const scale = Math.max(VIEW_W / image.naturalWidth, VIEW_H / image.naturalHeight);
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    const offsetX = -camX * (this.map.parallaxX / 100);
    const offsetY = -camY * (this.map.parallaxY / 100);
    const startX = ((offsetX % w) + w) % w - w;
    const startY = ((offsetY % h) + h) % h - h;
    for (let x = startX; x < camX + VIEW_W; x += w) {
      for (let y = startY; y < camY + VIEW_H; y += h) {
        ctx.drawImage(image, x, y, w, h);
      }
    }
  }

  /* -------------------------------- helpers ------------------------------- */

  renderX(state: { moving: boolean; time: number; fromX: number; toX: number; x: number }): number {
    if (!state.moving) return state.x * TILE;
    return lerp(state.fromX, state.toX, state.time) * TILE;
  }

  renderY(state: { moving: boolean; time: number; fromY: number; toY: number; y: number }): number {
    if (!state.moving) return state.y * TILE;
    return lerp(state.fromY, state.toY, state.time) * TILE;
  }

  private getImage(src: string): HTMLImageElement | null {
    if (!src) return null;
    if (this.images.has(src)) return this.images.get(src) ?? null;
    const image = new Image();
    image.onload = () => { this.images.set(src, image); };
    image.onerror = () => { this.images.set(src, null); };
    image.src = src;
    this.images.set(src, image.complete && image.naturalWidth > 0 ? image : null);
    return this.images.get(src) ?? null;
  }

  private drawImageContain(ctx: CanvasRenderingContext2D, image: HTMLImageElement, x: number, y: number, w: number, h: number): void {
    const scale = Math.min(w / image.naturalWidth, h / image.naturalHeight);
    const dw = image.naturalWidth * scale;
    const dh = image.naturalHeight * scale;
    ctx.drawImage(image, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  }

  /** Used by the editor/runtime to show a floating label over an event. */
  eventNameAtPlayer(): string | null {
    const event = this.actionEvent();
    return event ? event.name : null;
  }

  get actionHintKey(): string {
    const event = this.actionEvent();
    const key = event ? `${event.id}:${this.player.x},${this.player.y},${this.player.dir}` : '';
    if (key !== this.actionKey) this.actionKey = key;
    return key;
  }
}

type VisualEntry =
  | { kind: 'event'; state: EventState; page: EventPage; layer: 'below' | 'same' | 'above'; sortY: number }
  | { kind: 'player'; layer: 'below' | 'same' | 'above'; sortY: number };

export { TILE as MAP_TILE };
