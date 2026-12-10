import { describe, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { createDemoProject } from '../src/data/factory';
import { Command, GameMap, Project } from '../src/data/types';

/* A jsdom "browser" is enough to run the whole playtest stack: canvas is
   stubbed, audio silently no-ops, and input is synthesized with key events. */

function stubCanvas(dom: JSDOM): void {
  const win = dom.window as unknown as Window & typeof globalThis;
  const ctx = new Proxy({}, {
    get: (_target, prop) => {
      if (prop === 'canvas') return undefined;
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient' || prop === 'createPattern') {
        return () => ({ addColorStop: () => {} });
      }
      if (prop === 'getImageData') return (x: number, y: number, w = 1, h = 1) => ({ data: new Uint8ClampedArray(Math.max(4, w * h * 4)) });
      if (prop === 'measureText') return () => ({ width: 10 });
      if (prop === 'save' || prop === 'restore') return () => {};
      return () => {};
    },
    set: () => true,
  });
  win.HTMLCanvasElement.prototype.getContext = function getContext(this: HTMLCanvasElement, kind: string) {
    if (kind === '2d') return ctx as unknown as CanvasRenderingContext2D;
    return null;
  } as unknown as typeof HTMLCanvasElement.prototype.getContext;
  // jsdom has no layout engine; give the canvas natural dimensions.
  Object.defineProperty(win.HTMLCanvasElement.prototype, 'width', {
    get() { return 960; }, set() {}, configurable: true,
  });
  Object.defineProperty(win.HTMLCanvasElement.prototype, 'height', {
    get() { return 540; }, set() {}, configurable: true,
  });
}

function installDom(): JSDOM {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    pretendToBeVisual: true,
    url: 'https://playtest.local/',
  });
  const win = dom.window as unknown as Window & typeof globalThis;
  stubCanvas(dom);
  const param = (): Record<string, unknown> => ({
    value: 0,
    setValueAtTime() {}, cancelScheduledValues() {}, linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {}, setTargetAtTime() {}, setValueCurveAtTime() {},
  });
  const node = (): Record<string, unknown> => ({ connect() {}, disconnect() {} });
  (win as unknown as { AudioContext: unknown }).AudioContext = class {
    state = 'running';
    currentTime = 0;
    destination = {};
    createGain() { return { ...node(), gain: param() }; }
    createOscillator() { return { ...node(), type: 'sine', frequency: param(), detune: param(), start() {}, stop() {}, onended: null }; }
    createBuffer() { return { getChannelData: () => new Float32Array(8) }; }
    createBufferSource() { return { ...node(), buffer: null, playbackRate: param(), start() {}, stop() {} }; }
    createBiquadFilter() { return { ...node(), type: 'lowpass', frequency: param(), Q: param() }; }
    createDynamicsCompressor() { return node(); }
    createConvolver() { return { ...node(), buffer: null }; }
    createStereoPanner() { return { ...node(), pan: param() }; }
    createWaveShaper() { return node(); }
    createDelay() { return { ...node(), delayTime: param() }; }
    resume() { return Promise.resolve(); }
    close() { return Promise.resolve(); }
  };
  const globals: Record<string, unknown> = {
    window: win,
    document: win.document,
    Image: win.Image,
    navigator: win.navigator,
    HTMLElement: win.HTMLElement,
    HTMLCanvasElement: win.HTMLCanvasElement,
    HTMLImageElement: win.HTMLImageElement,
    HTMLInputElement: win.HTMLInputElement,
    HTMLTextAreaElement: win.HTMLTextAreaElement,
    Node: win.Node,
    Event: win.Event,
    KeyboardEvent: win.KeyboardEvent,
    MouseEvent: win.MouseEvent,
    CustomEvent: win.CustomEvent,
    localStorage: win.localStorage,
    requestAnimationFrame: (cb: FrameRequestCallback) => win.setTimeout(() => cb(performance.now()), 16) as unknown as number,
    cancelAnimationFrame: (id: number) => win.clearTimeout(id),
    getComputedStyle: win.getComputedStyle.bind(win),
    confirm: () => true,
    performance,
    location: win.location,
  };
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
  }
  (win as unknown as { requestAnimationFrame: typeof requestAnimationFrame }).requestAnimationFrame =
    globals.requestAnimationFrame as typeof requestAnimationFrame;
  return dom;
}

const win = (): Window & typeof globalThis => globalThis.window as unknown as Window & typeof globalThis;

function press(code: string, type: 'keydown' | 'keyup' = 'keydown'): void {
  win().dispatchEvent(new (win() as unknown as { KeyboardEvent: typeof KeyboardEvent }).KeyboardEvent(type, {
    code, key: code === 'Enter' ? 'Enter' : code, bubbles: true, cancelable: true,
  }));
}

/** Hold a key long enough for the map loop to see it, then release. */
async function tap(code: string, hold = 90): Promise<void> {
  press(code, 'keydown');
  await new Promise<void>((resolve) => setTimeout(resolve, hold));
  press(code, 'keyup');
  await new Promise<void>((resolve) => setTimeout(resolve, 30));
}

async function wait(ms: number): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function waitFor(check: () => boolean, label: string, timeout = 6000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (check()) return;
    await wait(20);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

/** A tiny custom project with a predictable clockwork map. */
function testProject(): Project {
  const project = createDemoProject('Runtime Test');
  project.system.menuEnabled = true;
  project.system.saveEnabled = true;
  project.system.showFps = true;
  project.system.gameOver = 'title';

  const text = (speaker: string, body: string): Command => ({
    type: 'text', text: body, speaker, position: 'bottom', windowStyle: 'normal',
  });

  const map: GameMap = {
    id: 99,
    name: 'Test Chamber',
    width: 20,
    height: 12,
    tilesetId: project.maps[0].tilesetId,
    layers: [
      Array.from({ length: 12 }, () => Array.from({ length: 20 }, () => 0)),
      Array.from({ length: 12 }, () => Array.from({ length: 20 }, () => 0)),
      Array.from({ length: 12 }, () => Array.from({ length: 20 }, () => 0)),
    ],
    events: [
      {
        id: 1, name: 'Greeter', x: 6, y: 5,
        pages: [{
          conditions: {},
          graphic: { type: 'character', characterId: 'villager', index: 0, direction: 2, pattern: 0, opacity: 255 },
          trigger: 'action', priority: 'same',
          movement: { type: 'fixed', speed: 3, frequency: 3, route: [], repeat: false, skippable: false, wait: false },
          flags: { through: false, directionFix: false, walkAnime: true, stepAnime: false, alwaysOnTop: false },
          commands: [text('Greeter', 'Hello there, traveller.')],
        }],
      },
      {
        id: 2, name: 'Choice Stone', x: 8, y: 5,
        pages: [{
          conditions: {},
          graphic: { type: 'character', characterId: 'villager', index: 0, direction: 2, pattern: 0, opacity: 255 },
          trigger: 'action', priority: 'same',
          movement: { type: 'fixed', speed: 3, frequency: 3, route: [], repeat: false, skippable: false, wait: false },
          flags: { through: false, directionFix: false, walkAnime: true, stepAnime: false, alwaysOnTop: false },
          commands: [{
            type: 'choices', prompt: 'Touch the stone?', cancelOption: 1,
            options: [
              { text: 'Yes', commands: [text('Stone', 'Warm light floods the room.')] },
              { text: 'No', commands: [text('Stone', 'The stone stays dark.')] },
            ],
          }],
        }],
      },
      {
        id: 3, name: 'Chest', x: 7, y: 5,
        pages: [{
          conditions: {},
          graphic: { type: 'tile', index: 0, tileId: 1, direction: 2, pattern: 0, opacity: 255 },
          trigger: 'action', priority: 'same',
          movement: { type: 'fixed', speed: 3, frequency: 3, route: [], repeat: false, skippable: false, wait: false },
          flags: { through: false, directionFix: false, walkAnime: true, stepAnime: false, alwaysOnTop: false },
          commands: [
            text('', 'You pocket 100 gold.'),
            { type: 'changeGold', operation: 'add', amount: 100 },
            { type: 'selfSwitch', letter: 'A', value: true },
          ],
        }],
      },
      {
        id: 4, name: 'Battle Post', x: 9, y: 6,
        pages: [{
          conditions: {},
          graphic: { type: 'none', index: 0, direction: 2, pattern: 0, opacity: 255 },
          trigger: 'action', priority: 'same',
          movement: { type: 'fixed', speed: 3, frequency: 3, route: [], repeat: false, skippable: false, wait: false },
          flags: { through: true, directionFix: false, walkAnime: true, stepAnime: false, alwaysOnTop: false },
          commands: [
            {
              type: 'battle', troopId: 1, canEscape: true, canLose: true,
              victory: [text('', 'Victory!')], defeat: [text('', 'Defeat...')], escape: [text('', 'You escaped.')],
            },
          ],
        }],
      },
    ],
    encounters: [],
    encounterSteps: 0,
    encounterEnabled: false,
    bgm: 'village',
    battleStageId: 'stage_dojo',
    note: '',
    scrollType: 'none',
    parallaxX: 0,
    parallaxY: 0,
  };
  // Ground under the test events so walking works.
  for (const layer of map.layers) for (const row of layer) row.fill(0);
  project.maps.unshift(map);
  project.system.startMapId = map.id;
  project.system.startX = 6;
  project.system.startY = 6;
  return project;
}

describe('game runtime', () => {
  it('plays a map, runs events, battles, saves and opens the menu', async () => {
    installDom();
    const errors: unknown[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...args) => { errors.push(args); });
    const { GameApp } = await import('../src/game/game');
    const project = testProject();

    let exited = false;
    const game = new GameApp(project, { onExit: () => { exited = true; }, startMapId: 99 });
    game.mount();

    // Title screen renders.
    await waitFor(() => Boolean(document.querySelector('.game-title-screen')), 'title screen');
    expect(document.querySelector('.game-title-menu button')).toBeTruthy();

    // New Game → map scene.
    const newGame = Array.from(document.querySelectorAll<HTMLButtonElement>('.game-title-menu button'))
      .find((button) => button.textContent?.includes('New Game'));
    expect(newGame).toBeTruthy();
    newGame!.click();
    await wait(200);
    expect(document.querySelector('.game-title-screen')).toBeNull();
    expect(game.session.mapId).toBe(99);

    // Walk up to the Greeter and press the action key.
    await tap('ArrowUp');
    await tap('Enter', 40);
    await waitFor(() => Boolean(document.querySelector('.game-message')), 'greeter text');
    expect(document.querySelector('.message-text')?.textContent).toContain('traveller');
    await tap('Enter', 40);
    await waitFor(() => !document.querySelector('.game-message'), 'greeter text closed');

    // Gold chest: it grants 100 gold then flips its self switch.
    const goldBefore = game.session.gold;
    await tap('ArrowRight', 160);
    await tap('ArrowUp');
    await tap('Enter', 40);
    await waitFor(() => Boolean(document.querySelector('.game-message')), 'chest text');
    await tap('Enter', 40);
    await waitFor(() => game.session.gold === goldBefore + 100, 'chest gold');
    expect(game.session.selfSwitch(99, 3, 'A')).toBe(true);
    await waitFor(() => !document.querySelector('.game-message'), 'chest closed');

    // A choice event resolves with keyboard navigation.
    await tap('ArrowRight', 160);
    await tap('ArrowUp');
    await tap('Enter', 40);
    await waitFor(() => Boolean(document.querySelector('.choice-list')), 'choice list');
    expect(document.querySelectorAll('.choice-item').length).toBe(2);
    await tap('Enter', 40);
    await waitFor(() => document.querySelector('.message-text')?.textContent?.includes('Warm light') ?? false, 'choice result');
    await tap('Enter', 40);
    await waitFor(() => !document.querySelector('.game-message'), 'choice closed');

    // The battle post starts a real duel on the fight engine.
    await tap('ArrowRight', 160);
    await tap('Enter', 40);
    await waitFor(() => Boolean(document.querySelector('.battle-fullscreen canvas')), 'battle canvas');
    await waitFor(() => Boolean(document.querySelector('.battle-prep-veil')), 'battle preparation');
    const fightButton = Array.from(document.querySelectorAll<HTMLButtonElement>('.battle-prep-actions .btn'))
      .find((button) => button.textContent?.includes('Fight'));
    expect(fightButton).toBeTruthy();
    fightButton!.click();
    await wait(500);
    expect(document.querySelector('.battle-prep-veil')).toBeNull();
    // Retreat from the duel; the event's escape branch runs.
    const retreat = document.querySelector<HTMLButtonElement>('.battle-top .icon-btn');
    expect(retreat).toBeTruthy();
    retreat!.click();
    await waitFor(() => Boolean(document.querySelector('.battle-result')), 'battle result');
    const continueButton = Array.from(document.querySelectorAll<HTMLButtonElement>('.battle-result .btn'))
      .find((button) => button.textContent?.includes('Continue'));
    continueButton!.click();
    await waitFor(() => Boolean(document.querySelector('.game-message')), 'escape result text');
    expect(document.querySelector('.message-text')?.textContent).toContain('escaped');
    await tap('Enter', 40);
    await waitFor(() => !document.querySelector('.game-message'), 'battle event closed');

    // The pause menu opens and closes.
    await tap('Escape', 40);
    await waitFor(() => Boolean(document.querySelector('.game-pause')), 'pause menu');
    expect(document.querySelector('.pause-tabs')).toBeTruthy();
    await tap('Escape', 40);
    await waitFor(() => !document.querySelector('.game-pause'), 'pause menu closed');

    // Saving through the menu writes a real save slot.
    await tap('Escape', 40);
    await waitFor(() => Boolean(document.querySelector('.game-pause')), 'pause menu for saving');
    const saveTab = Array.from(document.querySelectorAll<HTMLButtonElement>('.pause-tab'))
      .find((tab) => tab.textContent?.includes('Save'));
    saveTab!.click();
    await wait(40);
    const slotSave = document.querySelector<HTMLButtonElement>('.save-slot .btn');
    expect(slotSave).toBeTruthy();
    slotSave!.click();
    await wait(120);
    const saved = localStorage.getItem(`rfgm:save:${project.id}:1`);
    expect(saved).toBeTruthy();
    expect(JSON.parse(saved ?? '{}').mapId).toBe(99);
    await tap('Escape', 40);
    await waitFor(() => !document.querySelector('.game-pause'), 'pause menu closed after save');

    game.dispose();
    expect(game.isRunning).toBe(false);
    expect(errors).toEqual([]);
    spy.mockRestore();
    expect(exited).toBe(false);
  }, 40000);
});
