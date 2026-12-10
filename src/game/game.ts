/* =========================================================================
   Game runtime host: title screen, map loop, message windows, choices,
   transfers, battles, shops, the pause menu, saves and game over.

   The editor mounts one GameApp over the whole viewport for a playtest.
   Everything the event interpreter needs is implemented here against the
   real MapScene / BattleSession / GameSession / GameAudio stack.
   ========================================================================= */

import {
  ChoiceOption, Command, MoveCommand, Project, ShopGood,
} from '../data/types';
import { getFaceDataUrl, makeTitleBackground } from '../data/art';
import { h, icon } from '../ui';
import { clamp } from '../util';
import { GameAudio } from './audio';
import { BattleSession } from './battle';
import { BattleOutcome, EventHost, EventInterpreter } from './interpreter';
import { MapInput, MapScene, VIEW_H, VIEW_W } from './mapScene';
import { PauseMenu, openShop } from './menu';
import { getSaveStore, SAVE_SLOTS } from './save';
import { GameSession } from './state';

export interface GameAppOptions {
  onExit?: () => void;
  startMapId?: number;
  /** Skip the title screen (used by editor "playtest from map"). */
  skipTitle?: boolean;
}

type Scene = 'title' | 'map' | 'gameover';

interface PictureState {
  assetId: string;
  x: number;
  y: number;
  scale: number;
  opacity: number;
  el: HTMLElement;
}

/** A single key press queued for the interpreter's wait-for-input. */
type KeyWaiter = { keys: string[]; resolve: () => void };

const STEPS_PER_FRAME = 1 / 60;

const CONFIRM_KEYS = ['Enter', 'Space', 'KeyZ', 'KeyJ', 'NumpadEnter', 'Numpad1'];
const CANCEL_KEYS = ['Escape', 'Backspace', 'KeyX', 'KeyK', 'Numpad2'];

export class GameApp {
  private project: Project;
  private options: GameAppOptions;
  private root: HTMLElement;
  private frame: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private hud: HTMLElement;
  private messageLayer: HTMLElement;
  private fader: HTMLElement;
  private pictureLayer: HTMLElement;

  private audio = new GameAudio();
  session: GameSession;
  private scene: Scene = 'title';
  private mapScene: MapScene | null = null;
  private interpreter: EventInterpreter | null = null;

  private raf = 0;
  private previous = 0;
  private lastFrameTime = 0;
  private fps = 0;
  private fpsEl: HTMLElement | null = null;

  /** Keys currently held, by `event.code`. */
  private keys = new Set<string>();
  /** Keys pressed since the last poll (single-press edge detection). */
  private pressed = new Set<string>();
  /** Keys swallowed by a dialog; they stay dead until released. */
  private consumed = new Set<string>();
  private waiters: KeyWaiter[] = [];
  private messageKeys: ((key: 'confirm' | 'cancel') => void)[] = [];

  private busy = false;
  private eventLocked = false;
  private activeEventId = 0;
  private activeEventKey = '';
  private autorunBlocked = new Set<string>();
  private stepBank = 0;
  private transitionTimer: number | null = null;
  private encounterCooldown = 0;

  private menu: PauseMenu | null = null;
  private menuOpen = false;
  private pictures = new Map<number, PictureState>();
  private toastEl: HTMLElement | null = null;
  private promptEl: HTMLElement | null = null;
  private disposed = false;
  private boundHandlers: (() => void)[] = [];

  constructor(project: Project, options: GameAppOptions = {}) {
    this.project = project;
    this.options = options;
    this.session = new GameSession(project, undefined, options.startMapId);
    this.session.recoverAllMembers();

    this.root = h('div', { class: 'game-shell' });
    this.frame = h('div', { class: 'game-frame' });
    this.canvas = h('canvas', { width: VIEW_W, height: VIEW_H });
    const context = this.canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D is not available in this environment.');
    this.ctx = context;
    this.ctx.imageSmoothingEnabled = true;
    this.hud = h('div', { class: 'game-hud' });
    this.messageLayer = h('div', { class: 'game-message-layer' });
    this.pictureLayer = h('div', { class: 'game-pictures' });
    this.fader = h('div', { class: 'game-fader' });
    this.frame.append(this.canvas, this.pictureLayer, this.hud, this.messageLayer, this.fader);
    this.root.append(this.frame);
    // Clicking the canvas dismisses message windows, like a mouse-driven RPG.
    this.canvas.addEventListener('click', () => this.clickConfirm());
  }

  /* -------------------------------- lifecycle ----------------------------- */

  mount(): void {
    document.body.append(this.root);
    this.audio.resume();
    this.bindInput();
    if (this.options.skipTitle) this.startNewGame(this.options.startMapId);
    else this.showTitle();
    this.previous = performance.now();
    this.lastFrameTime = this.previous;
    const frame = (now: number): void => {
      if (this.disposed) return;
      const delta = Math.min(0.1, (now - this.previous) / 1000);
      this.previous = now;
      this.tick(delta);
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    if (this.transitionTimer !== null) window.clearTimeout(this.transitionTimer);
    this.interpreter?.stop();
    this.interpreter = null;
    for (const cleanup of this.boundHandlers) cleanup();
    this.boundHandlers = [];
    this.audio.dispose();
    this.root.remove();
  }

  get isRunning(): boolean {
    return !this.disposed;
  }

  /* --------------------------------- input -------------------------------- */

  private bindInput(): void {
    const down = (event: KeyboardEvent): void => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      const code = event.code;
      if (this.isHandledKey(code)) event.preventDefault();
      if (event.repeat) return;
      this.keys.add(code);
      if (!this.consumed.has(code)) this.pressed.add(code);
      this.dispatchWaiter(code);
      if (this.scene === 'map' && !this.menuOpen && !this.eventLocked) {
        if (code === 'Escape' || code === 'KeyX' || code === 'KeyK') void this.openMenu();
      }
    };
    const up = (event: KeyboardEvent): void => {
      this.keys.delete(event.code);
      this.consumed.delete(event.code);
    };
    const blur = (): void => this.keys.clear();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    this.boundHandlers.push(
      () => window.removeEventListener('keydown', down),
      () => window.removeEventListener('keyup', up),
      () => window.removeEventListener('blur', blur),
    );
  }

  private isHandledKey(code: string): boolean {
    return code.startsWith('Arrow') || code === 'Space' || code === 'Enter'
      || ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyZ', 'KeyX', 'KeyJ', 'KeyK', 'Escape'].includes(code);
  }

  private dispatchWaiter(code: string): void {
    if (this.waiters.length === 0) return;
    for (let index = 0; index < this.waiters.length; index++) {
      const waiter = this.waiters[index];
      if (waiter.keys.includes(code)) {
        this.waiters.splice(index, 1);
        waiter.resolve();
        return;
      }
    }
  }

  /** Route a mouse click on the game view to the active dialog. */
  private clickConfirm(): void {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', key: 'Enter' }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Enter', key: 'Enter' }));
  }

  private keyPressed(...codes: string[]): boolean {
    for (const code of codes) {
      if (this.pressed.has(code)) return true;
    }
    return false;
  }

  private mapInput(): MapInput {
    const held = (...codes: string[]): boolean => codes.some((code) => this.keys.has(code));
    return {
      up: held('ArrowUp', 'KeyW'),
      down: held('ArrowDown', 'KeyS'),
      left: held('ArrowLeft', 'KeyA'),
      right: held('ArrowRight', 'KeyD'),
    };
  }

  /* ---------------------------------- loop --------------------------------- */

  private tick(delta: number): void {
    if (this.scene === 'map' && this.mapScene) {
      if (!this.busy && !this.eventLocked && this.menuOpen) {
        // The pause menu runs on DOM events; the map stays frozen.
        this.mapScene.update(delta, { up: false, down: false, left: false, right: false }, true);
      } else if (!this.busy && !this.menuOpen) {
        this.updateInputPrompt();
        this.mapScene.update(delta, this.mapInput(), this.eventLocked);
        this.checkActionKey();
      } else {
        this.mapScene.update(delta, { up: false, down: false, left: false, right: false }, true);
      }
      this.mapScene.render(this.ctx);
      if (!this.eventLocked && !this.busy) this.checkTriggers();
    }
    if (this.scene !== 'title' && this.scene !== 'gameover') this.session.addPlaytime(delta);
    this.updateFps(delta);
    this.pressed.clear();
    if (this.project.system.showFps) this.ensureFps();
  }

  private ensureFps(): void {
    if (this.fpsEl) return;
    this.fpsEl = h('div', { class: 'game-fps', text: '-- FPS' });
    this.hud.append(this.fpsEl);
  }

  private updateFps(delta: number): void {
    if (!this.fpsEl) return;
    this.fps = this.fps === 0 ? 1 / Math.max(0.0001, delta) : this.fps * 0.9 + (1 / Math.max(0.0001, delta)) * 0.1;
    this.fpsEl.textContent = `${Math.round(this.fps)} FPS`;
  }

  /* --------------------------------- title --------------------------------- */

  private showTitle(): void {
    this.scene = 'title';
    this.teardownMap();
    this.titleScreen?.remove();
    this.titleScreen = null;
    this.gameOverScreen?.remove();
    this.gameOverScreen = null;
    this.toastEl?.remove();
    this.toastEl = null;
    this.promptEl?.remove();
    this.promptEl = null;
    this.menuOpen = false;
    this.messageLayer.replaceChildren();
    this.hud.replaceChildren();
    this.fader.classList.remove('visible');
    this.audio.playMusic(this.project.system.titleBgm || 'title', 0.8);

    const background = this.project.system.titleBackgroundAssetId
      ? this.project.assets.find((asset) => asset.id === this.project.system.titleBackgroundAssetId)?.dataUrl
      : undefined;
    const screen = h('div', { class: 'game-title-screen' });
    screen.style.backgroundImage = `url("${background ?? makeTitleBackground(this.project.name)}")`;

    const store = getSaveStore();
    const latest = store.latest(this.project.id);
    const hasContinue = latest !== null;

    const menu = h('div', { class: 'game-title-menu' });
    const newGame = h('button', { on: { click: () => this.startNewGame() } }, h('span', { text: 'New Game' }));
    const continueGame = h('button', {
      disabled: !hasContinue,
      on: {
        click: () => {
          if (!latest) return;
          this.session.applySave(latest);
          this.session.project = this.project;
          this.enterMap(this.session.mapId, this.session.playerX, this.session.playerY, this.session.playerDirection);
        },
      },
    }, h('span', { text: hasContinue ? `Continue · ${latest.slot ? `Slot ${latest.slot}` : 'Auto'}` : 'Continue' }));
    const loadButton = h('button', {
      disabled: !hasContinue,
      on: { click: () => this.openLoadSlots() },
    }, h('span', { text: 'Load Game' }));
    const exitButton = h('button', {
      on: { click: () => this.exit() },
    }, h('span', { text: this.options.onExit ? 'Return to Editor' : 'Quit' }));
    menu.append(newGame, continueGame, loadButton, exitButton);

    const hint = this.options.onExit
      ? h('button', {
        class: 'game-title-return',
        title: 'Return to the editor (Esc)',
        on: { click: () => this.exit() },
      }, icon('close', 13), h('span', { text: 'Editor' }))
      : null;
    if (hint) screen.append(hint);

    screen.append(
      h('div', { class: 'game-title-logo' },
        h('h1', { text: this.project.name }),
        h('p', { text: this.project.system.description || 'An RPG Fighting Game Maker adventure' }),
      ),
      menu,
      h('div', { class: 'game-title-footer', text: `${this.project.system.versionLabel} · ${this.project.system.author || 'RPGFGM'}` }),
    );

    this.frame.append(screen);
    this.titleScreen = screen;
    this.fpsEl?.remove();
    this.fpsEl = null;
  }

  private titleScreen: HTMLElement | null = null;

  private openLoadSlots(): void {
    const store = getSaveStore();
    const saves = store.list(this.project.id);
    const overlay = h('div', { class: 'game-pause' });
    const panel = h('div', { class: 'pause-panel' });
    const body = h('div', { class: 'pause-body' });
    const close = (): void => { overlay.remove(); };

    body.append(h('p', { class: 'menu-hint', text: 'Choose a save slot to continue.' }));
    saves.forEach((save, index) => {
      const slot = index + 1;
      body.append(h('div', { class: 'save-slot', style: { marginBottom: '8px' } },
        h('div', { class: 'slot-no', text: String(slot) }),
        h('div', { class: 'slot-meta' },
          h('strong', { text: save ? this.project.name : 'Empty Slot' }),
          h('span', { text: save ? `${save.playtime ? formatClock(save.playtime) : ''} · Lv ${save.party[0]?.level ?? 1}` : 'No data' }),
        ),
        save
          ? h('button', {
            class: 'btn btn-ghost btn-sm',
            on: {
              click: () => {
                this.session.applySave(save);
                close();
                this.enterMap(this.session.mapId, this.session.playerX, this.session.playerY, this.session.playerDirection);
              },
            },
          }, h('span', { text: 'Load' }))
          : null,
      ));
    });

    panel.append(
      h('div', { class: 'pause-head' },
        h('h2', { text: 'Load Game' }),
        h('button', { class: 'icon-btn', title: 'Close', on: { click: close } }, icon('close', 16)),
      ),
      body,
    );
    overlay.append(panel);
    this.frame.append(overlay);
  }

  private startNewGame(mapId?: number): void {
    this.session.newGame(mapId ?? this.options.startMapId);
    this.session.recoverAllMembers();
    this.titleScreen?.remove();
    this.titleScreen = null;
    this.gameOverScreen?.remove();
    this.gameOverScreen = null;
    this.enterMap(this.session.mapId, this.session.playerX, this.session.playerY, this.session.playerDirection);
  }

  /* ---------------------------------- exit ---------------------------------- */

  private exit(): void {
    this.audio.stopMusic();
    if (this.options.onExit) this.options.onExit();
    else this.dispose();
  }

  /* ---------------------------------- map ----------------------------------- */

  private teardownMap(): void {
    this.interpreter?.stop();
    this.interpreter = null;
    this.mapScene = null;
    this.pictures.clear();
    this.pictureLayer.replaceChildren();
    this.eventLocked = false;
    this.busy = false;
  }

  private enterMap(
    mapId: number,
    x: number,
    y: number,
    direction: 2 | 4 | 6 | 8,
    fade = false,
  ): void {
    const finish = (): void => {
      this.scene = 'map';
      const map = this.project.maps.find((entry) => entry.id === mapId) ?? this.project.maps[0];
      if (!map) {
        this.toast('This project has no maps to play.');
        return;
      }
      this.mapScene = new MapScene(this.project, this.session, {
        playSe: (name) => this.audio.playSe(name),
        onTouch: (event) => void this.runEvent(event.id),
        onStepComplete: () => this.onStepComplete(),
        onEncounter: () => void this.startRandomEncounter(),
      });
      this.mapScene.load(map.id, x, y, direction);
      this.interpreter = null;
      this.audio.playMusic(map.bgm || 'village', 0.7);
      this.eventLocked = false;
      this.busy = false;
      this.autorunBlocked.clear();
      this.stepBank = 0;
      this.encounterCooldown = 120;
      this.updatePrompt();
    };

    if (!fade) {
      finish();
      return;
    }
    this.fadeOut(() => {
      finish();
      this.fadeIn();
    });
  }

  private fadeOut(done: () => void): void {
    this.fader.classList.add('visible');
    if (this.transitionTimer !== null) window.clearTimeout(this.transitionTimer);
    this.transitionTimer = window.setTimeout(() => {
      this.transitionTimer = null;
      done();
    }, 340);
  }

  private fadeIn(): void {
    window.setTimeout(() => this.fader.classList.remove('visible'), 30);
  }

  private onStepComplete(): void {
    if (this.encounterCooldown > 0) {
      this.encounterCooldown--;
      return;
    }
    const map = this.session.map;
    if (!map || !map.encounterEnabled) return;
    const global = this.project.system.encounterSteps;
    if (global === 0) return;
    const rate = this.session.systemFlags.noEncounters ? 0 : 1;
    if (rate === 0) return;
    this.stepBank += 1;
    const threshold = Math.max(1, Math.round((map.encounterSteps || global) * (0.6 + Math.random() * 0.8)));
    if (this.stepBank < threshold) return;
    this.stepBank = 0;
    void this.startRandomEncounter();
  }

  private async startRandomEncounter(): Promise<void> {
    if (this.busy || this.eventLocked) return;
    const troop = this.session.randomTroop();
    if (!troop) return;
    this.busy = true;
    this.audio.playSe('battle');
    this.session.encounters++;
    await this.flash('white', 26);
    const outcome = await this.runBattle(troop.id, this.session.map?.battleStageId, true, false);
    this.busy = false;
    if (outcome === 'defeat') await this.handlePartyWipe();
  }

  private checkTriggers(): void {
    const scene = this.mapScene;
    if (!scene) return;
    if (this.busy || this.menuOpen) return;
    // Autorun and parallel pages.
    for (const event of scene.map.events) {
      const found = scene.pageFor(event);
      if (!found) continue;
      const { page } = found;
      if (page.trigger === 'autorun') {
        const key = `${event.id}:${found.index}`;
        if (this.autorunBlocked.has(key)) continue;
        void this.runEvent(event.id, key);
        return;
      }
      if (page.trigger === 'parallel') {
        const key = `${event.id}:${found.index}`;
        if (this.autorunBlocked.has(key)) continue;
        this.autorunBlocked.add(key);
        void this.runParallel(event.id, key);
      }
    }
  }

  private checkActionKey(): void {
    if (!this.keyPressed('Enter', 'Space', 'KeyZ', 'KeyJ')) return;
    const scene = this.mapScene;
    if (!scene) return;
    const event = scene.actionEvent();
    if (!event) return;
    const found = scene.pageFor(event);
    if (!found || found.page.commands.length === 0) return;
    void this.runEvent(event.id);
  }

  private async runParallel(eventId: number, key: string): Promise<void> {
    try {
      await this.runEvent(eventId, key, true);
    } finally {
      this.autorunBlocked.delete(key);
    }
  }

  /* ------------------------------- interpreters ---------------------------- */

  private async runEvent(eventId: number, autorunKey?: string, parallel = false): Promise<void> {
    const scene = this.mapScene;
    if (!scene) return;
    const event = scene.eventById(eventId);
    if (!event) return;
    const found = scene.pageFor(event);
    if (!found || found.page.commands.length === 0) return;
    if (this.busy && !parallel) return;

    this.activeEventId = eventId;
    this.activeEventKey = autorunKey ?? `${eventId}:${found.index}`;
    for (const code of CONFIRM_KEYS) this.pressed.delete(code);
    for (const code of CANCEL_KEYS) this.pressed.delete(code);
    if (!parallel) this.eventLocked = true;

    const host = this.makeHost(eventId);
    const interpreter = new EventInterpreter(this.project, this.session, host, { mapId: scene.map.id, eventId });
    if (!parallel) this.interpreter = interpreter;
    try {
      await interpreter.run(found.page.commands);
    } catch (error) {
      console.error('Event failed:', error);
      this.toast(error instanceof Error ? error.message : 'An event failed to run.');
    } finally {
      if (!parallel) {
        this.eventLocked = false;
        if (this.interpreter === interpreter) this.interpreter = null;
        // Autorun pages that have finished stay stopped until their page changes.
        if (autorunKey) this.autorunBlocked.add(autorunKey);
      }
      this.refreshEventPages();
    }
  }

  private refreshEventPages(): void {
    this.mapScene?.update(0, { up: false, down: false, left: false, right: false }, true);
  }

  /* ---------------------------------- host ---------------------------------- */

  private makeHost(eventId: number): EventHost {
    return {
      showText: (command) => this.showText(command),
      showChoices: (prompt, options) => this.showChoices(prompt, options),
      transfer: (mapId, x, y, direction, fade) => this.transfer(mapId, x, y, direction, fade),
      battle: (request) => this.runBattle(request.troopId, request.stageId, request.canEscape, request.canLose),
      shop: (goods, purchaseOnly) => this.runShop(goods, purchaseOnly),
      openMenu: () => this.openMenu(),
      saveScreen: () => this.openSaveScreen(),
      gameOver: () => this.gameOver(),
      flash: (color, duration) => this.flash(color, duration),
      shake: (power, duration) => this.shake(power, duration),
      showPicture: (id, assetId, x, y, scale, opacity) => this.showPicture(id, assetId, x, y, scale, opacity),
      erasePicture: (id) => this.erasePicture(id),
      waitFrames: (frames) => this.waitFrames(frames),
      waitForInput: (key) => this.waitForInput(key),
      playBgm: (name, volume) => this.playBgm(name, volume),
      playSe: (name) => this.audio.playSe(name),
      stopBgm: () => this.audio.stopMusic(),
      moveRoute: (id, route, wait) => this.moveRoute(id, route, wait),
      eraseEvent: (id) => this.mapScene?.eraseEvent(id),
    };
  }

  /* ------------------------------- text windows ----------------------------- */

  private async showText(command: Extract<Command, { type: 'text' }>): Promise<void> {
    const panel = h('div', {
      class: [
        'game-message',
        command.position === 'middle' ? 'middle' : command.position === 'top' ? 'top' : '',
        command.windowStyle === 'dim' ? 'dim' : command.windowStyle === 'transparent' ? 'transparent' : '',
      ].filter(Boolean).join(' '),
    });
    const text = h('div', { class: 'message-text', text: '' });
    const body = h('div', { class: 'message-body' });
    if (command.speaker) body.append(h('div', { class: 'message-name', text: command.speaker }));
    if (command.faceAssetId) {
      const face = this.faceFor(command.faceAssetId);
      if (face) panel.append(h('div', { class: 'message-face' }, h('img', { src: face, alt: command.speaker })));
    }
    body.append(text);
    const arrow = h('div', { class: 'message-arrow', text: '▼' });
    panel.append(body, arrow);
    this.messageLayer.append(panel);

    const full = command.text;
    text.textContent = full;
    await this.waitForMessageKey();
    this.audio.playSe('select');
    panel.remove();
  }

  private faceFor(assetId: string): string | null {
    const asset = this.project.assets.find((entry) => entry.id === assetId);
    if (asset) return asset.dataUrl;
    // Fighters and actors can also be referenced directly by id.
    const actor = this.project.actors.find((entry) => String(entry.id) === assetId);
    if (actor) return getFaceDataUrl(actor.characterId);
    const fighter = this.project.fighters.find((entry) => entry.id === assetId);
    if (fighter) return fighter.portrait ?? null;
    return getFaceDataUrl(assetId);
  }

  private waitForMessageKey(): Promise<void> {
    return new Promise((resolve) => {
      const onDown = (event: KeyboardEvent): void => {
        if (CONFIRM_KEYS.includes(event.code)) {
          event.preventDefault();
          // The same press must not count as a new action press on the map.
          this.consumed.add(event.code);
          this.pressed.delete(event.code);
          window.removeEventListener('keydown', onDown, true);
          resolve();
        }
      };
      window.addEventListener('keydown', onDown, true);
      const clickResolve = (): void => {
        window.removeEventListener('keydown', onDown, true);
        this.messageLayer.removeEventListener('click', clickResolve);
        resolve();
      };
      this.messageLayer.addEventListener('click', clickResolve, { once: true });
    });
  }

  private async showChoices(prompt: string, options: ChoiceOption[]): Promise<number> {
    return new Promise<number>((resolve) => {
      let index = 0;
      const panel = h('div', { class: 'game-message' });
      const body = h('div', { class: 'message-body' });
      if (prompt) body.append(h('div', { class: 'message-text', text: prompt }));
      const list = h('div', { class: 'choice-list' });
      const items: HTMLElement[] = [];
      const select = (next: number): void => {
        index = (next + options.length) % options.length;
        items.forEach((item, itemIndex) => item.classList.toggle('active', itemIndex === index));
        this.audio.playSe('cursor');
      };
      options.forEach((option, optionIndex) => {
        const item = h('div', {
          class: `choice-item ${optionIndex === 0 ? 'active' : ''}`,
          on: {
            click: () => {
              this.audio.playSe('confirm');
              finish(optionIndex);
            },
            mouseenter: () => select(optionIndex),
          },
        }, h('span', { text: option.text }));
        items.push(item);
        list.append(item);
      });
      body.append(list);
      panel.append(body, h('div', { class: 'message-arrow', text: '▼' }));
      this.messageLayer.append(panel);

      const onKey = (event: KeyboardEvent): void => {
        if (event.code === 'ArrowDown' || event.code === 'KeyS') {
          event.preventDefault();
          select(index + 1);
        } else if (event.code === 'ArrowUp' || event.code === 'KeyW') {
          event.preventDefault();
          select(index - 1);
        } else if (CONFIRM_KEYS.includes(event.code)) {
          event.preventDefault();
          this.consumed.add(event.code);
          this.pressed.delete(event.code);
          this.audio.playSe('confirm');
          finish(index);
        }
      };
      const finish = (choice: number): void => {
        window.removeEventListener('keydown', onKey, true);
        panel.remove();
        resolve(choice);
      };
      window.addEventListener('keydown', onKey, true);
    });
  }

  /* -------------------------------- transfers ------------------------------- */

  private async transfer(
    mapId: number,
    x: number,
    y: number,
    direction: 2 | 4 | 6 | 8,
    fade: boolean,
  ): Promise<void> {
    if (!fade) {
      this.enterMap(mapId, x, y, direction);
      return;
    }
    await new Promise<void>((resolve) => {
      this.fadeOut(() => {
        this.enterMap(mapId, x, y, direction);
        this.fadeIn();
        resolve();
      });
    });
  }

  /* --------------------------------- effects -------------------------------- */

  private flash(color: 'white' | 'black' | 'red' | 'gold', duration: number): Promise<void> {
    const colors: Record<string, string> = {
      white: 'rgba(255,255,255,0.85)',
      black: 'rgba(0,0,0,0.9)',
      red: 'rgba(200,40,40,0.7)',
      gold: 'rgba(240,190,90,0.75)',
    };
    const el = h('div', { class: 'game-flash' });
    el.style.background = colors[color] ?? colors.white;
    el.style.animationDuration = `${Math.max(0.12, duration / 60)}s`;
    this.frame.append(el);
    return new Promise((resolve) => {
      window.setTimeout(() => {
        el.remove();
        resolve();
      }, Math.max(120, (duration / 60) * 1000));
    });
  }

  private shake(power: number, duration: number): Promise<void> {
    const strength = clamp(power, 0, 30);
    const total = Math.max(120, (duration / 60) * 1000);
    const start = performance.now();
    return new Promise((resolve) => {
      const step = (): void => {
        const elapsed = performance.now() - start;
        if (elapsed >= total) {
          this.frame.style.transform = '';
          resolve();
          return;
        }
        const decay = 1 - elapsed / total;
        const dx = (Math.random() * 2 - 1) * strength * decay;
        const dy = (Math.random() * 2 - 1) * strength * decay;
        this.frame.style.transform = `translate(${dx.toFixed(2)}px, ${dy.toFixed(2)}px)`;
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }

  private showPicture(
    pictureId: number, assetId: string, x: number, y: number, scale: number, opacity: number,
  ): void {
    this.erasePicture(pictureId);
    const asset = this.project.assets.find((entry) => entry.id === assetId);
    if (!asset) return;
    const el = h('img', { class: 'game-picture', src: asset.dataUrl, alt: '' });
    el.style.left = `${clamp(x, 0, 100)}%`;
    el.style.top = `${clamp(y, 0, 100)}%`;
    el.style.transform = `translate(-50%, -50%) scale(${Math.max(0.05, scale)})`;
    el.style.opacity = String(clamp(opacity, 0, 255) / 255);
    this.pictureLayer.append(el);
    this.pictures.set(pictureId, { assetId, x, y, scale, opacity, el });
  }

  private erasePicture(pictureId: number): void {
    const existing = this.pictures.get(pictureId);
    if (!existing) return;
    existing.el.remove();
    this.pictures.delete(pictureId);
  }

  /* --------------------------------- timing --------------------------------- */

  private waitFrames(frames: number): Promise<void> {
    return new Promise((resolve) => {
      window.setTimeout(resolve, Math.max(0, (frames / 60) * 1000));
    });
  }

  private waitForInput(key: 'confirm' | 'cancel' | 'any'): Promise<void> {
    const keys = key === 'confirm' ? CONFIRM_KEYS : key === 'cancel' ? CANCEL_KEYS : [...CONFIRM_KEYS, ...CANCEL_KEYS];
    return new Promise((resolve) => {
      this.waiters.push({ keys, resolve });
    });
  }

  private playBgm(name: string, volume: number): void {
    this.audio.playMusic(name, Math.max(0.05, Math.min(1, volume / 100)));
  }

  private moveRoute(eventId: number, route: MoveCommand[], wait: boolean): Promise<void> {
    const scene = this.mapScene;
    if (!scene) return Promise.resolve();
    scene.setCustomRoute(eventId, route);
    if (!wait) return Promise.resolve();
    const total = route.reduce((sum, command) => {
      if (command.type === 'wait') return sum + command.frames / 60;
      if (command.type === 'move' || command.type === 'jump' || command.type === 'turn') return sum + 0.24;
      return sum;
    }, 0);
    return new Promise((resolve) => window.setTimeout(resolve, total * 1000 + 60));
  }

  /* --------------------------------- battles -------------------------------- */

  private async runBattle(
    troopId: number,
    stageId: string | undefined,
    canEscape: boolean,
    canLose: boolean,
  ): Promise<BattleOutcome> {
    const troop = this.project.troops.find((entry) => entry.id === troopId) ?? this.project.troops[0];
    if (!troop) {
      this.toast('This battle has no troop assigned.');
      return 'victory';
    }
    const wasMenu = this.menuOpen;
    const battle = new BattleSession({
      project: this.project,
      session: this.session,
      audio: this.audio,
      toast: (text) => this.toast(text),
    }, troop, { stageId, canEscape, canLose });
    const outcome = await battle.run();
    this.refreshEventPages();
    if (outcome === 'defeat' && !canLose) {
      await this.handlePartyWipe();
    }
    if (!wasMenu) this.updatePrompt();
    if (this.session.map) this.audio.playMusic(this.session.map.bgm || 'village', 0.7);
    return outcome;
  }

  private async handlePartyWipe(): Promise<void> {
    const mode = this.project.system.gameOver;
    if (mode === 'map') {
      this.session.recoverAllMembers();
      this.enterMap(this.session.mapId, this.session.playerX, this.session.playerY, this.session.playerDirection, true);
      this.toast('Your party recovers at the last safe place.');
      return;
    }
    if (mode === 'event') return;
    await this.gameOver();
  }

  private async gameOver(): Promise<void> {
    this.eventLocked = false;
    this.teardownMap();
    this.scene = 'gameover';
    this.audio.stopMusic();
    this.audio.playMusic(this.project.system.gameOverBgm || 'defeat', 0.8);
    this.messageLayer.replaceChildren();
    this.hud.replaceChildren();
    this.fader.classList.remove('visible');
    this.promptEl?.remove();
    this.promptEl = null;

    const screen = h('div', { class: 'game-title-screen gameover-screen' });
    screen.style.backgroundImage = `url("${makeTitleBackground(this.project.name, '#8b2b2b')}")`;
    screen.append(
      h('div', { class: 'game-title-logo' },
        h('h1', { class: 'gameover-title', text: 'GAME OVER' }),
        h('p', { text: this.project.system.terms.gameEnd || 'The story ends here…' }),
      ),
      h('div', { class: 'game-title-menu' },
        h('button', {
          on: {
            click: () => {
              screen.remove();
              this.audio.stopMusic();
              this.showTitle();
            },
          },
        }, h('span', { text: 'Return to Title' })),
        h('button', { on: { click: () => this.exit() } }, h('span', { text: this.options.onExit ? 'Exit Playtest' : 'Quit' })),
      ),
    );
    this.frame.append(screen);
    this.gameOverScreen = screen;
  }

  private gameOverScreen: HTMLElement | null = null;

  /* ---------------------------------- shops --------------------------------- */

  private async runShop(goods: ShopGood[], purchaseOnly: boolean): Promise<void> {
    const wasMenu = this.menuOpen;
    await openShop({
      project: this.project,
      session: this.session,
      audio: this.audio,
      toast: (text) => this.toast(text),
      close: () => { this.menuOpen = false; },
    }, goods, purchaseOnly);
    if (!wasMenu) {
      this.menuOpen = false;
      this.updatePrompt();
    }
  }

  /* --------------------------------- menus ---------------------------------- */

  private async openMenu(): Promise<void> {
    if (this.menuOpen || this.eventLocked || this.busy) return;
    if (!this.project.system.menuEnabled) return;
    this.menuOpen = true;
    const wasBusy = this.busy;
    this.busy = true;
    this.audio.playSe('confirm');
    this.menu = new PauseMenu({
      project: this.project,
      session: this.session,
      audio: this.audio,
      toast: (text) => this.toast(text),
      saveToSlot: (slot) => this.saveToSlot(slot),
      loadFromSlot: (slot) => this.loadFromSlot(slot),
      quitToTitle: () => {
        this.menuOpen = false;
        this.busy = false;
        this.audio.stopMusic();
        this.showTitle();
      },
      onClose: () => { this.menuOpen = false; },
      close: () => { this.menuOpen = false; },
    });
    await this.menu.open();
    this.menu = null;
    this.menuOpen = false;
    this.busy = wasBusy;
    this.updatePrompt();
  }

  private async openSaveScreen(): Promise<void> {
    if (!this.project.system.saveEnabled) {
      this.toast('Saving is disabled in this project.');
      return;
    }
    await this.openMenu();
  }

  private saveToSlot(slot: number): boolean {
    if (!this.project.system.saveEnabled) return false;
    const save = this.session.toSave(slot);
    return getSaveStore().write(save);
  }

  private loadFromSlot(slot: number): void {
    const save = getSaveStore().load(this.project.id, slot);
    if (!save) {
      this.toast('That slot is empty.');
      return;
    }
    this.session.applySave(save);
    this.pictures.forEach((picture) => picture.el.remove());
    this.pictures.clear();
    this.enterMap(this.session.mapId, this.session.playerX, this.session.playerY, this.session.playerDirection, true);
    this.audio.playSe('save');
    this.toast(`Loaded slot ${slot}.`);
  }

  /* ---------------------------------- chrome -------------------------------- */

  private toast(text: string): void {
    if (!text) return;
    this.toastEl?.remove();
    const el = h('div', { class: 'game-toast', text });
    this.hud.append(el);
    this.toastEl = el;
    window.setTimeout(() => {
      if (this.toastEl === el) this.toastEl = null;
      el.remove();
    }, 2400);
  }

  private updatePrompt(): void {
    this.promptEl?.remove();
    this.promptEl = null;
    const scene = this.mapScene;
    if (!scene || this.scene !== 'map') return;
    const event = scene.actionEvent();
    if (!event) return;
    const found = scene.pageFor(event);
    if (!found || found.page.commands.length === 0) return;
    const prompt = h('div', { class: 'game-prompt' },
      h('span', { text: `${event.name || 'Inspect'} — Enter` }),
    );
    this.hud.append(prompt);
    this.promptEl = prompt;
  }

  private updateInputPrompt(): void {
    if (!this.promptEl) {
      this.updatePrompt();
      return;
    }
    const scene = this.mapScene;
    const event = scene?.actionEvent() ?? null;
    if (!event) {
      this.promptEl.remove();
      this.promptEl = null;
    }
  }
}

function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return hours > 0 ? `${hours}h ${String(minutes).padStart(2, '0')}m` : `${minutes}m`;
}

export { SAVE_SLOTS, STEPS_PER_FRAME };
