/* =========================================================================
   Map editor: multi-layer tile painting, event placement and map settings.
   ========================================================================= */

import { getFieldCharacter, T } from '../data/art';
import { GameMap, MapEvent, PageGraphic } from '../data/types';
import { deepClone } from '../util';
import {
  button, checkbox, confirmDialog, field, h, icon, iconButton, numberInput,
  openModal, selectInput, textArea, textInput, toast,
} from '../ui';
import { EditorContext } from './context';
import { EventEditorModal } from './eventEditor';

type Tool = 'select' | 'brush' | 'rect' | 'fill' | 'eraser';

const TILE = 48;
const TRIGGER_COLORS: Record<string, string> = {
  action: '#f0a23a',
  touch: '#e0563a',
  autorun: '#a67cff',
  parallel: '#4f8cff',
};

export class MapEditorView {
  private root: HTMLElement;
  private ctx: EditorContext;
  private mapId: number;
  private layer = 0;
  private tile = 0;
  private tool: Tool = 'brush';
  private zoom = 0.5;
  private showGrid = true;
  private selectedEventId: number | null = null;

  private canvas: HTMLCanvasElement | null = null;
  private canvasCtx: CanvasRenderingContext2D | null = null;
  private stageEl: HTMLElement | null = null;
  private eventsHost: HTMLElement | null = null;
  private statusEl: HTMLElement | null = null;
  private zoomLabel: HTMLElement | null = null;
  private paletteHost: HTMLElement | null = null;
  private mapListHost: HTMLElement | null = null;
  private layerTabsHost: HTMLElement | null = null;

  private images = new Map<string, HTMLImageElement>();
  private painting = false;
  private eraseStroke = false;
  private lastPaint: { x: number; y: number } | null = null;
  private rectStart: { x: number; y: number } | null = null;
  private rectCurrent: { x: number; y: number } | null = null;

  constructor(root: HTMLElement, ctx: EditorContext, mapId?: number) {
    this.root = root;
    this.ctx = ctx;
    this.mapId = mapId ?? ctx.project.maps[0]?.id ?? 1;
    if (!ctx.project.maps.some((m) => m.id === this.mapId)) {
      this.mapId = ctx.project.maps[0]?.id ?? 1;
    }
    this.tile = T.grass;
    this.mount();
  }

  private get map(): GameMap | undefined {
    return this.ctx.project.maps.find((m) => m.id === this.mapId);
  }

  private get tileset() {
    const map = this.map;
    return this.ctx.project.tilesets.find((t) => t.id === map?.tilesetId) ?? this.ctx.project.tilesets[0];
  }

  private tileImage(): HTMLImageElement | null {
    const asset = this.ctx.project.assets.find((a) => a.id === this.tileset?.imageAssetId);
    return asset ? this.image(asset.dataUrl) : null;
  }

  private image(src: string): HTMLImageElement | null {
    if (!src) return null;
    let image = this.images.get(src);
    if (!image) {
      image = new Image();
      image.onload = () => this.drawCanvas();
      image.src = src;
      this.images.set(src, image);
    }
    return image.complete && image.naturalWidth > 0 ? image : null;
  }

  mount(): void {
    const map = this.map;
    if (!map) {
      this.root.replaceChildren(h('div', { class: 'empty-state' }, h('h3', { text: 'No maps' })));
      return;
    }
    this.root.replaceChildren();
    this.root.append(
      h('div', { class: 'page-head' },
        h('div', null,
          h('h1', { class: 'page-title', text: 'Maps' }),
          h('p', { class: 'page-sub', text: 'Paint tile layers, place events, and connect your world. Double-click the canvas to create an event at that tile.' }),
        ),
        h('div', { class: 'page-toolbar' },
          button('Map Properties', { icon: 'gear', onClick: () => this.openProperties() }),
          button('Add Event', { icon: 'plus', variant: 'primary', onClick: () => this.createEventAt(map.width >> 1, map.height >> 1) }),
        ),
      ),
    );

    const layout = h('div', { class: 'map-layout' });
    this.root.append(layout);

    /* left panel */
    const left = h('div', { class: 'map-panel' });
    const mapHead = h('div', { class: 'map-panel-head' },
      h('span', { text: 'Maps' }),
      h('div', { class: 'inline-row' },
        iconButton('plus', 'New map', () => this.addMap(), { small: true }),
      ),
    );
    this.mapListHost = h('div', { class: 'map-list' });
    const paletteHead = h('div', { class: 'map-panel-head' },
      h('span', { text: 'Tiles' }),
      h('span', { class: 'badge', text: this.tileset?.name ?? '—' }),
    );
    this.layerTabsHost = h('div', { class: 'layer-tabs' });
    this.paletteHost = h('div', { class: 'tile-palette' });
    left.append(mapHead, this.mapListHost, paletteHead, this.layerTabsHost, this.paletteHost);
    layout.append(left);

    /* center */
    const center = h('div', { class: 'map-center' });
    const toolbar = h('div', { class: 'panel map-panel-head', style: { borderRadius: '9px' } },
      h('div', { class: 'map-toolbar' },
        this.toolButton('pointer', 'Select (V)', 'select'),
        this.toolButton('brush', 'Brush (B)', 'brush'),
        this.toolButton('rect', 'Rectangle (R)', 'rect'),
        this.toolButton('fill', 'Fill (F)', 'fill'),
        this.toolButton('eraser', 'Eraser (E)', 'eraser'),
      ),
      h('div', { style: { flex: '1' } }),
      h('div', { class: 'map-toolbar' },
        iconButton('grid', 'Toggle grid (G)', () => { this.showGrid = !this.showGrid; this.drawCanvas(); }),
        h('button', { class: 'icon-btn', title: 'Zoom out', on: { click: () => this.setZoom(this.zoom - 0.125) } }, h('span', { text: '−' })),
        this.zoomLabel = h('span', { style: { minWidth: '38px', textAlign: 'center', fontSize: '11px', color: 'var(--muted)' }, text: `${Math.round(this.zoom * 100)}%` }),
        h('button', { class: 'icon-btn', title: 'Zoom in', on: { click: () => this.setZoom(this.zoom + 0.125) } }, h('span', { text: '+' })),
      ),
    );
    this.stageEl = h('div', { class: 'map-stage' });
    this.statusEl = h('div', { class: 'map-statusbar' });
    center.append(toolbar, this.stageEl, this.statusEl);
    layout.append(center);

    /* right panel */
    const right = h('div', { class: 'map-panel events-panel' });
    right.append(h('div', { class: 'map-panel-head' },
      h('span', { text: 'Events' }),
      h('div', { class: 'inline-row' },
        h('span', { class: 'badge', text: String(map.events.length) }),
        iconButton('plus', 'Add event', () => this.createEventAt(map.width >> 1, map.height >> 1), { small: true }),
      ),
    ));
    this.eventsHost = h('div', { class: 'event-list' });
    right.append(this.eventsHost);
    right.append(h('div', { style: { padding: '10px 12px', borderTop: '1px solid var(--border-soft)', color: 'var(--muted-2)', fontSize: '10.5px', lineHeight: '1.5' }, text: 'Click an event to edit it. Drag the map with the middle mouse button to pan.' }));
    layout.append(right);

    this.renderMapList();
    this.renderLayerTabs();
    this.renderPalette();
    this.renderCanvas();
    this.renderEvents();
    this.bindShortcuts();

    // Pan with middle mouse.
    this.stageEl.addEventListener('mousedown', (event) => {
      if (event.button !== 1) return;
      event.preventDefault();
      const startX = event.clientX;
      const startY = event.clientY;
      const left = this.stageEl!.scrollLeft;
      const top = this.stageEl!.scrollTop;
      const move = (moveEvent: MouseEvent): void => {
        this.stageEl!.scrollLeft = left - (moveEvent.clientX - startX);
        this.stageEl!.scrollTop = top - (moveEvent.clientY - startY);
      };
      const up = (): void => {
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', up);
      };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    });
  }

  private toolButton(iconName: string, title: string, tool: Tool): HTMLButtonElement {
    const el = iconButton(iconName, title, () => {
      this.tool = tool;
      this.root.querySelectorAll('.map-toolbar .icon-btn').forEach((node) => node.classList.remove('active'));
      el.classList.add('active');
    });
    if (this.tool === tool) el.classList.add('active');
    return el;
  }

  private setZoom(zoom: number): void {
    this.zoom = Math.max(0.125, Math.min(2, Math.round(zoom * 8) / 8));
    if (this.zoomLabel) this.zoomLabel.textContent = `${Math.round(this.zoom * 100)}%`;
    this.renderCanvas();
  }

  private bindShortcuts(): void {
    const handler = (event: KeyboardEvent): void => {
      if (!this.root.isConnected) { window.removeEventListener('keydown', handler); return; }
      const target = event.target as HTMLElement;
      if (target.matches('input, textarea, select')) return;
      if (document.querySelector('.modal-overlay')) return;
      if (event.key === 'v') this.selectTool('select');
      else if (event.key === 'b') this.selectTool('brush');
      else if (event.key === 'r') this.selectTool('rect');
      else if (event.key === 'f') this.selectTool('fill');
      else if (event.key === 'e') this.selectTool('eraser');
      else if (event.key === 'g') { this.showGrid = !this.showGrid; this.drawCanvas(); }
      else if (event.key === '+' || event.key === '=') this.setZoom(this.zoom + 0.125);
      else if (event.key === '-') this.setZoom(this.zoom - 0.125);
    };
    window.addEventListener('keydown', handler);
  }

  private selectTool(tool: Tool): void {
    this.tool = tool;
    const order: Tool[] = ['select', 'brush', 'rect', 'fill', 'eraser'];
    const buttons = this.root.querySelectorAll('.map-toolbar .icon-btn');
    const index = order.indexOf(tool);
    buttons.forEach((node, i) => node.classList.toggle('active', i === index));
  }

  /* ------------------------------- map list ------------------------------ */

  private renderMapList(): void {
    if (!this.mapListHost) return;
    this.mapListHost.replaceChildren();
    for (const map of this.ctx.project.maps) {
      const row = h('div', {
        class: `map-list-row ${map.id === this.mapId ? 'active' : ''}`,
        on: {
          click: () => {
            this.mapId = map.id;
            this.selectedEventId = null;
            this.mount();
          },
        },
      },
        icon('map', 14),
        h('span', { text: map.name, style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
        h('span', { class: 'badge', text: `${map.width}×${map.height}` }),
      );
      this.mapListHost.append(row);
    }
  }

  private addMap(): void {
    this.ctx.checkpoint();
    const nextId = Math.max(0, ...this.ctx.project.maps.map((m) => m.id)) + 1;
    const width = 24;
    const height = 16;
    const ground = Array.from({ length: height }, () => Array<number>(width).fill(T.grass + 1));
    for (let x = 0; x < width; x++) {
      ground[0][x] = T.tree + 1;
      ground[height - 1][x] = T.tree + 1;
    }
    for (let y = 0; y < height; y++) {
      ground[y][0] = T.tree + 1;
      ground[y][width - 1] = T.tree + 1;
    }
    const tileset = this.ctx.project.tilesets[0];
    const map: GameMap = {
      id: nextId,
      name: `Map ${nextId}`,
      width,
      height,
      tilesetId: tileset?.id ?? 1,
      layers: [ground, Array.from({ length: height }, () => Array<number>(width).fill(0)), Array.from({ length: height }, () => Array<number>(width).fill(0))],
      events: [],
      encounters: [],
      encounterSteps: 30,
      encounterEnabled: false,
      bgm: '',
      battleStageId: this.ctx.project.system.defaultStageId,
      note: '',
      scrollType: 'none',
      parallaxX: 0,
      parallaxY: 0,
    };
    this.ctx.project.maps.push(map);
    this.mapId = nextId;
    this.ctx.touch();
    this.mount();
    toast('Map created.', 'success');
  }

  /* -------------------------------- palette ------------------------------ */

  private renderLayerTabs(): void {
    if (!this.layerTabsHost) return;
    this.layerTabsHost.replaceChildren();
    const names = ['Ground', 'Decor', 'Over'];
    names.forEach((name, index) => {
      this.layerTabsHost!.append(h('button', {
        class: `layer-tab ${this.layer === index ? 'active' : ''}`,
        text: `${index + 1} · ${name}`,
        on: {
          click: () => {
            this.layer = index;
            this.renderLayerTabs();
            this.drawCanvas();
          },
        },
      }));
    });
  }

  private renderPalette(): void {
    if (!this.paletteHost) return;
    this.paletteHost.replaceChildren();
    const image = this.tileImage();
    for (let index = 0; index < 64; index++) {
      const col = index % 8;
      const row = Math.floor(index / 8);
      const cell = h('button', {
        class: `tile-cell ${this.tile === index ? 'selected' : ''} ${index === T.blank ? 'erased' : ''}`,
        title: `Tile ${index}`,
        style: image ? {
          backgroundImage: `url("${image.src}")`,
          backgroundSize: '320px 320px',
          backgroundPosition: `-${col * 40}px -${row * 40}px`,
        } : {},
        on: {
          click: () => {
            this.tile = index;
            this.tool = 'brush';
            this.selectTool('brush');
            this.renderPalette();
          },
        },
      });
      this.paletteHost.append(cell);
    }
    // Eraser tile
    const eraser = h('button', {
      class: `tile-cell ${this.tile === -1 ? 'selected' : ''} erased`,
      title: 'Erase tile (0)',
      on: { click: () => { this.tile = -1; this.tool = 'eraser'; this.selectTool('eraser'); this.renderPalette(); } },
    });
    void eraser;
  }

  /* -------------------------------- canvas ------------------------------- */

  private renderCanvas(): void {
    if (!this.stageEl) return;
    const map = this.map;
    if (!map) return;
    const canvas = h('canvas', { class: 'map-canvas' });
    canvas.width = Math.round(map.width * TILE * this.zoom);
    canvas.height = Math.round(map.height * TILE * this.zoom);
    canvas.style.width = `${canvas.width}px`;
    canvas.style.height = `${canvas.height}px`;
    this.canvas = canvas;
    this.canvasCtx = canvas.getContext('2d');
    this.stageEl.replaceChildren(canvas);
    this.bindCanvas(canvas);
    this.drawCanvas();
  }

  private bindCanvas(canvas: HTMLCanvasElement): void {
    const tileAt = (event: MouseEvent): { x: number; y: number } | null => {
      const rect = canvas.getBoundingClientRect();
      const x = Math.floor((event.clientX - rect.left) / (TILE * this.zoom));
      const y = Math.floor((event.clientY - rect.top) / (TILE * this.zoom));
      const map = this.map;
      if (!map || x < 0 || y < 0 || x >= map.width || y >= map.height) return null;
      return { x, y };
    };
    canvas.addEventListener('contextmenu', (event) => event.preventDefault());
    canvas.addEventListener('pointerdown', (event) => {
      const cell = tileAt(event);
      if (!cell) return;
      const map = this.map;
      if (!map) return;
      const eventHere = map.events.find((e) => e.x === cell.x && e.y === cell.y);
      canvas.setPointerCapture(event.pointerId);
      if (event.button === 2) {
        this.painting = true;
        this.eraseStroke = true;
        this.ctx.checkpoint();
        this.paintCell(cell.x, cell.y, true);
        return;
      }
      if (event.button !== 0) return;
      if (this.tool === 'select') {
        this.selectedEventId = eventHere?.id ?? null;
        this.renderEvents();
        this.drawCanvas();
        return;
      }
      this.ctx.checkpoint();
      this.painting = true;
      this.eraseStroke = this.tool === 'eraser' || this.tile < 0;
      if (this.tool === 'rect') {
        this.rectStart = cell;
        this.rectCurrent = cell;
        this.drawCanvas();
      } else if (this.tool === 'fill') {
        this.floodFill(cell.x, cell.y, this.eraseStroke ? 0 : this.tile + 1);
        this.ctx.touch();
        this.painting = false;
      } else {
        this.paintCell(cell.x, cell.y, this.eraseStroke);
        this.lastPaint = cell;
      }
    });
    canvas.addEventListener('pointermove', (event) => {
      const cell = tileAt(event);
      if (!cell) { this.updateStatus(); return; }
      this.updateStatus(cell.x, cell.y);
      if (this.painting && this.rectStart) {
        this.rectCurrent = cell;
        this.drawCanvas();
        return;
      }
      if (!this.painting || this.tool === 'rect' || this.tool === 'fill') return;
      if (this.lastPaint && (this.lastPaint.x !== cell.x || this.lastPaint.y !== cell.y)) {
        this.lineTo(this.lastPaint, cell, this.eraseStroke);
        this.lastPaint = cell;
      } else if (!this.lastPaint) {
        this.paintCell(cell.x, cell.y, this.eraseStroke);
        this.lastPaint = cell;
      }
    });
    const endPaint = (event: PointerEvent): void => {
      if (!this.painting) return;
      if (this.tool === 'rect' && this.rectStart && this.rectCurrent) {
        this.fillRectArea(this.rectStart.x, this.rectStart.y, this.rectCurrent.x, this.rectCurrent.y);
      }
      this.painting = false;
      this.lastPaint = null;
      this.rectStart = null;
      this.rectCurrent = null;
      this.ctx.touch();
      try { canvas.releasePointerCapture(event.pointerId); } catch { /* ignore */ }
      this.drawCanvas();
    };
    canvas.addEventListener('pointerup', endPaint);
    canvas.addEventListener('pointercancel', endPaint);
    canvas.addEventListener('pointerleave', (event) => {
      if (this.painting && this.tool !== 'rect') endPaint(event);
    });
    canvas.addEventListener('dblclick', (event) => {
      const cell = tileAt(event);
      if (!cell) return;
      const existing = this.map?.events.find((e) => e.x === cell.x && e.y === cell.y);
      if (existing) this.editEvent(existing);
      else this.createEventAt(cell.x, cell.y);
    });
  }

  private paintCell(x: number, y: number, erase: boolean): void {
    const map = this.map;
    if (!map) return;
    const layer = map.layers[this.layer];
    if (!layer || !layer[y] || layer[y][x] === undefined) return;
    layer[y][x] = erase ? 0 : this.tile + 1;
    this.drawCanvas();
  }

  private lineTo(from: { x: number; y: number }, to: { x: number; y: number }, erase: boolean): void {
    let x0 = from.x;
    let y0 = from.y;
    const x1 = to.x;
    const y1 = to.y;
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (let i = 0; i < 500; i++) {
      this.paintCell(x0, y0, erase);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  private fillRectArea(x1: number, y1: number, x2: number, y2: number): void {
    const map = this.map;
    if (!map) return;
    const layer = map.layers[this.layer];
    if (!layer) return;
    const erase = this.eraseStroke;
    const left = Math.min(x1, x2);
    const right = Math.max(x1, x2);
    const top = Math.min(y1, y2);
    const bottom = Math.max(y1, y2);
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        if (layer[y]?.[x] !== undefined) layer[y][x] = erase ? 0 : this.tile + 1;
      }
    }
  }

  private floodFill(x: number, y: number, value: number): void {
    const map = this.map;
    if (!map) return;
    const layer = map.layers[this.layer];
    if (!layer) return;
    const target = layer[y]?.[x];
    if (target === undefined || target === value) return;
    const stack: [number, number][] = [[x, y]];
    let guard = 0;
    while (stack.length && guard++ < 200_000) {
      const [cx, cy] = stack.pop()!;
      if (layer[cy]?.[cx] !== target) continue;
      layer[cy][cx] = value;
      stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
    }
  }

  private drawCanvas(): void {
    const canvas = this.canvas;
    const context = this.canvasCtx;
    const map = this.map;
    if (!canvas || !context || !map) return;
    const tileSize = TILE * this.zoom;
    context.imageSmoothingEnabled = false;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#0a0e15';
    context.fillRect(0, 0, canvas.width, canvas.height);

    const atlas = this.tileImage();
    for (let layerIndex = 0; layerIndex < map.layers.length; layerIndex++) {
      const layer = map.layers[layerIndex];
      if (!layer) continue;
      for (let y = 0; y < map.height; y++) {
        for (let x = 0; x < map.width; x++) {
          const value = layer[y]?.[x] ?? 0;
          if (!value) continue;
          const index = value - 1;
          if (atlas) {
            const sx = (index % 8) * TILE;
            const sy = Math.floor(index / 8) * TILE;
            context.drawImage(atlas, sx, sy, TILE, TILE, x * tileSize, y * tileSize, tileSize + 0.5, tileSize + 0.5);
          } else {
            context.fillStyle = '#2b3b4f';
            context.fillRect(x * tileSize, y * tileSize, tileSize, tileSize);
          }
        }
      }
    }

    // dim lower layers so the active layer reads clearly
    void this.layer;

    // grid
    if (this.showGrid && this.zoom >= 0.375) {
      context.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      context.lineWidth = 1;
      context.beginPath();
      for (let x = 0; x <= map.width; x++) {
        context.moveTo(Math.round(x * tileSize) + 0.5, 0);
        context.lineTo(Math.round(x * tileSize) + 0.5, canvas.height);
      }
      for (let y = 0; y <= map.height; y++) {
        context.moveTo(0, Math.round(y * tileSize) + 0.5);
        context.lineTo(canvas.width, Math.round(y * tileSize) + 0.5);
      }
      context.stroke();
    }

    // events
    for (const event of map.events) {
      this.drawEventMarker(context, event, event.id === this.selectedEventId, tileSize);
    }

    // rect preview
    if (this.painting && this.rectStart && this.rectCurrent) {
      const left = Math.min(this.rectStart.x, this.rectCurrent.x) * tileSize;
      const top = Math.min(this.rectStart.y, this.rectCurrent.y) * tileSize;
      const width = (Math.abs(this.rectCurrent.x - this.rectStart.x) + 1) * tileSize;
      const height = (Math.abs(this.rectCurrent.y - this.rectStart.y) + 1) * tileSize;
      context.fillStyle = 'rgba(240, 162, 58, 0.2)';
      context.strokeStyle = 'rgba(240, 162, 58, 0.95)';
      context.lineWidth = 2;
      context.fillRect(left, top, width, height);
      context.strokeRect(left + 1, top + 1, width - 2, height - 2);
    }
  }

  private drawEventMarker(context: CanvasRenderingContext2D, event: MapEvent, selected: boolean, tileSize: number): void {
    const graphic = event.pages[0]?.graphic;
    const x = event.x * tileSize;
    const y = event.y * tileSize;
    let drewSprite = false;
    if (graphic && graphic.type !== 'none') {
      const sprite = this.eventSprite(graphic);
      if (sprite) {
        const { image, sx, sy, sw, sh } = sprite;
        context.drawImage(image, sx, sy, sw, sh, x, y, tileSize, tileSize);
        drewSprite = true;
      }
    }
    if (!drewSprite) {
      context.fillStyle = 'rgba(240, 162, 58, 0.22)';
      context.strokeStyle = 'rgba(240, 162, 58, 0.8)';
      context.lineWidth = 1.5;
      context.fillRect(x + 2, y + 2, tileSize - 4, tileSize - 4);
      context.strokeRect(x + 2, y + 2, tileSize - 4, tileSize - 4);
    }
    if (selected) {
      context.strokeStyle = '#ffffff';
      context.lineWidth = 2.5;
      context.setLineDash([5, 3]);
      context.strokeRect(x + 1, y + 1, tileSize - 2, tileSize - 2);
      context.setLineDash([]);
    }
    // index chip
    const trigger = event.pages[0]?.trigger ?? 'action';
    const color = TRIGGER_COLORS[trigger] ?? '#f0a23a';
    context.fillStyle = color;
    const chip = Math.max(12, Math.min(18, tileSize * 0.42));
    context.fillRect(x, y, chip, chip);
    context.fillStyle = '#10151e';
    context.font = `700 ${Math.max(8, chip * 0.6)}px Segoe UI, sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(String(event.id), x + chip / 2, y + chip / 2 + 0.5);
  }

  private eventSprite(graphic: PageGraphic): { image: HTMLImageElement; sx: number; sy: number; sw: number; sh: number } | null {
    if (graphic.type === 'character' && graphic.characterId) {
      const sheet = getFieldCharacter(graphic.characterId);
      const image = this.image(sheet.src);
      if (!image) return null;
      const row = Math.max(0, sheet.directions.indexOf(graphic.direction as 4 | 2 | 6 | 8));
      const col = graphic.pattern % sheet.columns;
      return { image, sx: col * sheet.frameW, sy: row * sheet.frameH, sw: sheet.frameW, sh: sheet.frameH };
    }
    if (graphic.type === 'tile' && graphic.tileId !== undefined) {
      const atlas = this.tileImage();
      if (!atlas) return null;
      return { image: atlas, sx: (graphic.tileId % 8) * TILE, sy: Math.floor(graphic.tileId / 8) * TILE, sw: TILE, sh: TILE };
    }
    if (graphic.type === 'asset' && graphic.assetId) {
      const asset = this.ctx.project.assets.find((a) => a.id === graphic.assetId);
      if (!asset) return null;
      const image = this.image(asset.dataUrl);
      if (!image) return null;
      return { image, sx: 0, sy: 0, sw: image.naturalWidth, sh: image.naturalHeight };
    }
    if (graphic.type === 'fighter' && graphic.fighterId) {
      const fighter = this.ctx.project.fighters.find((f) => f.id === graphic.fighterId);
      if (!fighter?.portrait) return null;
      const image = this.image(fighter.portrait);
      if (!image) return null;
      return { image, sx: 0, sy: 0, sw: image.naturalWidth, sh: image.naturalHeight };
    }
    return null;
  }

  private updateStatus(x?: number, y?: number): void {
    if (!this.statusEl) return;
    const map = this.map;
    if (!map) return;
    const tileNames = ['Ground', 'Decor', 'Over'];
    const tileValue = x !== undefined && y !== undefined ? map.layers[this.layer]?.[y]?.[x] ?? 0 : 0;
    this.statusEl.replaceChildren(
      h('span', { text: x !== undefined ? `x ${x}, y ${y}` : 'Ready' }),
      h('span', { text: `Layer ${this.layer + 1}: ${tileNames[this.layer]}` }),
      h('span', { text: `Tile ${Math.max(0, tileValue - 1)}` }),
      h('span', { class: 'spacer' }),
      h('span', { text: `${map.width} × ${map.height} tiles` }),
      h('span', { text: `${map.events.length} event${map.events.length === 1 ? '' : 's'}` }),
    );
  }

  /* -------------------------------- events ------------------------------- */

  private renderEvents(): void {
    if (!this.eventsHost) return;
    const map = this.map;
    if (!map) return;
    this.eventsHost.replaceChildren();
    if (map.events.length === 0) {
      this.eventsHost.append(h('div', { class: 'empty-state', style: { padding: '28px 16px' } },
        h('p', { text: 'No events yet. Use “Add Event” or double-click a tile.' }),
      ));
      return;
    }
    for (const event of [...map.events].sort((a, b) => a.y - b.y || a.x - b.x)) {
      const first = event.pages[0];
      const row = h('div', {
        class: `event-row ${event.id === this.selectedEventId ? 'selected' : ''}`,
        on: {
          click: () => {
            this.selectedEventId = event.id;
            this.renderEvents();
            this.drawCanvas();
          },
          dblclick: () => this.editEvent(event),
        },
      },
        h('div', { class: 'event-dot', text: String(event.id) }),
        h('div', { class: 'event-meta' },
          h('div', { class: 'event-name', text: event.name }),
          h('div', { class: 'event-sub', text: `(${event.x}, ${event.y}) · ${first?.trigger ?? 'action'} · ${event.pages.length} page${event.pages.length === 1 ? '' : 's'}` }),
        ),
        iconButton('gear', 'Edit event', () => this.editEvent(event), { small: true }),
      );
      this.eventsHost.append(row);
    }
    this.updateStatus();
  }

  private createEventAt(x: number, y: number): void {
    const map = this.map;
    if (!map) return;
    const clampedX = Math.max(0, Math.min(map.width - 1, x));
    const clampedY = Math.max(0, Math.min(map.height - 1, y));
    if (map.events.some((e) => e.x === clampedX && e.y === clampedY)) {
      const existing = map.events.find((e) => e.x === clampedX && e.y === clampedY)!;
      this.selectedEventId = existing.id;
      this.editEvent(existing);
      return;
    }
    this.ctx.checkpoint();
    const nextId = Math.max(0, ...map.events.map((e) => e.id)) + 1;
    const event: MapEvent = {
      id: nextId,
      name: `Event ${nextId}`,
      x: clampedX,
      y: clampedY,
      pages: [{
        conditions: {},
        graphic: { type: 'character', characterId: 'villager', index: 0, direction: 2, pattern: 0, opacity: 255 },
        trigger: 'action',
        priority: 'same',
        movement: { type: 'fixed', speed: 3, frequency: 3, route: [], repeat: false, skippable: false, wait: false },
        flags: { through: false, directionFix: false, walkAnime: true, stepAnime: false, alwaysOnTop: false },
        commands: [{ type: 'text', text: 'Hello!', speaker: 'Villager', position: 'bottom', windowStyle: 'normal' }],
      }],
    };
    map.events.push(event);
    this.selectedEventId = event.id;
    this.ctx.touch();
    this.renderEvents();
    this.drawCanvas();
    this.editEvent(event);
  }

  private editEvent(event: MapEvent): void {
    const modal = new EventEditorModal(this.ctx, this.map!, event, () => {
      this.ctx.touch();
      this.renderEvents();
      this.drawCanvas();
    });
    void modal;
  }

  /* ------------------------------ properties ----------------------------- */

  private openProperties(): void {
    const map = this.map;
    if (!map) return;
    const name = textInput(map.name);
    const width = numberInput(map.width, { min: 4, max: 200 });
    const height = numberInput(map.height, { min: 4, max: 200 });
    const tileset = selectInput(
      map.tilesetId,
      this.ctx.project.tilesets.map((t) => ({ value: t.id, label: t.name })),
    );
    const bgm = textInput(map.bgm, { placeholder: 'e.g. village' });
    const stage = selectInput(
      map.battleStageId,
      this.ctx.project.stages.map((s) => ({ value: s.id, label: s.name })),
    );
    const encounterEnabled = checkbox(map.encounterEnabled, () => { /* read at save */ }, 'Enable random encounters');
    const encounterSteps = numberInput(map.encounterSteps, { min: 1, max: 999 });
    const scrollType = selectInput(map.scrollType, [
      { value: 'none', label: 'No scroll' },
      { value: 'loop', label: 'Loop horizontally' },
      { value: 'vertical', label: 'Loop vertically' },
    ]);
    const note = textArea(map.note, { rows: 2 });
    const encounters = deepClone(map.encounters);

    const encounterRows = h('div', { class: 'db-embed-table' });
    const renderEncounters = (): void => {
      encounterRows.replaceChildren(h('div', { class: 'db-embed-row header' },
        h('span', { text: '#' }), h('span', { text: 'Troop' }), h('span', { text: '' }), h('span', { text: 'Weight' }), h('span', { text: '' }),
      ));
      encounters.forEach((entry, index) => {
        const troop = selectInput(entry.troopId, this.ctx.project.troops.map((t) => ({ value: t.id, label: t.name })), (value) => { entry.troopId = value; });
        const weight = numberInput(entry.weight, { min: 1, max: 99, onInput: (value) => { entry.weight = value; } });
        const row = h('div', { class: 'db-embed-row' },
          h('span', { text: String(index + 1), style: { color: 'var(--muted-2)' } }),
          troop,
          h('span'),
          weight,
          iconButton('trash', 'Remove', () => {
            encounters.splice(index, 1);
            renderEncounters();
          }, { small: true, danger: true }),
        );
        encounterRows.append(row);
      });
      encounterRows.append(h('div', { class: 'db-embed-add' },
        button('Add encounter', {
          icon: 'plus', small: true, variant: 'subtle',
          onClick: () => {
            const first = this.ctx.project.troops[0];
            encounters.push({ troopId: first?.id ?? 1, weight: 1, regionSet: [] });
            renderEncounters();
          },
        }),
      ));
    };
    renderEncounters();

    const body = h('div', { class: 'form-stack' },
      h('div', { class: 'form-grid' },
        field('Map Name', name),
        field('Tileset', tileset),
        field('Width (tiles)', width),
        field('Height (tiles)', height),
        field('Background Music', bgm),
        field('Battle Stage', stage),
      ),
      h('div', { class: 'form-grid' },
        h('div', { class: 'field' }, h('span', { class: 'field-label', text: 'Encounters' }), encounterEnabled),
        field('Steps Between Encounters', encounterSteps),
        field('Scroll Type', scrollType),
      ),
      field('Note', note),
      h('div', null,
        h('span', { class: 'field-label', text: 'Encounter Troops' }),
        encounterRows,
      ),
      h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px', paddingTop: '14px', borderTop: '1px solid var(--border-soft)' } },
        h('div', null,
          h('div', { style: { fontSize: '12px', fontWeight: '600' }, text: 'Map Tools' }),
          h('div', { style: { fontSize: '11px', color: 'var(--muted-2)' }, text: 'Transfers to a deleted map will fall back to the first map.' }),
        ),
        h('div', { class: 'inline-row' },
          button('Duplicate', {
            icon: 'plus', variant: 'ghost',
            onClick: () => {
              const copy = deepClone(map);
              copy.id = Math.max(0, ...this.ctx.project.maps.map((m) => m.id)) + 1;
              copy.name = `${map.name} Copy`;
              this.ctx.checkpoint();
              this.ctx.project.maps.push(copy);
              this.mapId = copy.id;
              this.ctx.touch();
              modal.close();
              this.mount();
            },
          }),
          button('Delete Map', {
            icon: 'trash', variant: 'danger',
            onClick: () => {
              void (async () => {
                if (this.ctx.project.maps.length <= 1) { toast('A project must keep at least one map.', 'error'); return; }
                if (!(await confirmDialog(`Delete “${map.name}”?`, { title: 'Delete Map', confirmLabel: 'Delete', danger: true }))) return;
                this.ctx.checkpoint();
                this.ctx.project.maps = this.ctx.project.maps.filter((m) => m.id !== map.id);
                this.mapId = this.ctx.project.maps[0].id;
                this.ctx.touch();
                modal.close();
                this.mount();
              })();
            },
          }),
        ),
      ),
    );

    const modal = openModal({
      title: 'Map Properties',
      subtitle: map.name,
      body,
      wide: true,
      actions: [
        button('Cancel', { variant: 'ghost', onClick: () => modal.close() }),
        button('Apply', {
          variant: 'primary',
          onClick: () => {
            const newWidth = Math.max(4, Math.min(200, Math.round(Number(width.value) || map.width)));
            const newHeight = Math.max(4, Math.min(200, Math.round(Number(height.value) || map.height)));
            this.ctx.checkpoint();
            map.name = name.value.trim() || map.name;
            map.tilesetId = Number(tileset.value);
            map.bgm = bgm.value.trim();
            map.battleStageId = String(stage.value);
            map.encounterEnabled = Boolean(encounterEnabled.querySelector('input')?.checked);
            map.encounterSteps = Math.max(1, Math.round(Number(encounterSteps.value) || 30));
            map.scrollType = scrollType.value as GameMap['scrollType'];
            map.note = note.value;
            map.encounters = encounters;
            if (newWidth !== map.width || newHeight !== map.height) {
              map.layers = map.layers.map((layer) => {
                const next = Array.from({ length: newHeight }, (_, y) =>
                  Array.from({ length: newWidth }, (_, x) => layer[y]?.[x] ?? 0),
                );
                return next;
              });
              map.width = newWidth;
              map.height = newHeight;
              map.events = map.events.filter((e) => e.x < newWidth && e.y < newHeight);
            }
            this.ctx.touch();
            modal.close();
            this.mount();
            toast('Map updated.', 'success');
          },
        }),
      ],
    });
  }
}
