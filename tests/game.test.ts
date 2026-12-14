import { describe, expect, it, vi } from 'vitest';
import { createDemoProject } from '../src/data/factory';
import { installDom } from './dom';
import { Command, GameMap, Project } from '../src/data/types';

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

  it('runs the demo project: transfers, shops and dungeon battles', async () => {
    installDom();
    const errors: unknown[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args) => { errors.push(args); });
    const { GameApp } = await import('../src/game/game');
    const project = createDemoProject('Demo Playthrough');

    const game = new GameApp(project, { onExit: () => {}, skipTitle: true, startMapId: 1 });
    game.mount();
    await wait(150);
    expect(game.session.mapId).toBe(1);

    // Dismiss the opening cutscene so the innkeeper can be reached directly.
    for (let i = 0; i < 60 && !game.session.switchValue(1); i++) await tap('Enter', 20);
    await waitFor(() => game.session.switchValue(1) && !document.querySelector('.game-message'), 'opening cutscene done');

    // The innkeeper: walk up, choose to rest, and lose 20 gold.
    game.session.gold = 500;
    game.session.party.forEach((entry) => { entry.hp = Math.max(1, Math.floor(game.session.maxHp(entry.actorId) / 3)); });
    const inn = (game as unknown as { mapScene: import('../src/game/mapScene').MapScene }).mapScene;
    const keeper = inn.map.events.find((event) => event.name.includes('Innkeeper'))!;
    inn.player.x = keeper.x;
    inn.player.y = keeper.y - 1;
    inn.player.dir = 2;
    inn.player.fromX = inn.player.x;
    inn.player.fromY = inn.player.y;
    inn.player.toX = inn.player.x;
    inn.player.toY = inn.player.y;
    await wait(60);
    await tap('Enter', 40);
    await waitFor(() => Boolean(document.querySelector('.game-message')), 'innkeeper greeting');
    await tap('Enter', 40);
    await waitFor(() => Boolean(document.querySelector('.choice-list')), 'rest prompt');
    expect(document.querySelector('.choice-item')?.textContent).toContain('Rest');
    await tap('Enter', 40);
    await waitFor(() => game.session.gold === 480, 'inn price charged');
    expect(game.session.party.every((entry) => entry.hp === game.session.maxHp(entry.actorId))).toBe(true);
    // The screen flash delays the closing line.
    await waitFor(
      () => document.querySelector('.message-text')?.textContent?.includes('good as new') ?? false,
      'innkeeper closing line',
    );
    await tap('Enter', 40);
    await waitFor(() => !document.querySelector('.game-message'), 'innkeeper done');

    // Shops render as their own overlay with the project's goods.
    const shopPromise = (game as unknown as {
      runShop(goods: { kind: 'item' | 'weapon' | 'armor'; id: number }[], purchaseOnly: boolean): Promise<void>;
    }).runShop([{ kind: 'item', id: 1 }, { kind: 'weapon', id: 1 }], false);
    await waitFor(
      () => Array.from(document.querySelectorAll('.shop-price')).some((el) => (el.textContent ?? '').endsWith('G')),
      'shop overlay',
    );
    expect(document.querySelectorAll('.party-copy').length).toBeGreaterThanOrEqual(2);
    await tap('Escape', 40);
    await waitFor(() => !Array.from(document.querySelectorAll('.shop-price')).some((el) => (el.textContent ?? '').endsWith('G')), 'shop closed');
    await shopPromise;

    // A demo troop opens a real duel on its own stage.
    const battlePromise = (game as unknown as {
      runBattle(troopId: number, stageId: string | undefined, canEscape: boolean, canLose: boolean): Promise<string>;
    }).runBattle(4, 'stage_ruins', true, true);
    await waitFor(() => Boolean(document.querySelector('.battle-fullscreen canvas')), 'dungeon retreat prep');
    await waitFor(() => Boolean(document.querySelector('.battle-prep-veil')), 'dungeon prep screen');
    expect(document.querySelector('.battle-prep-vs')?.textContent).toContain('1 / 1');
    const retreat = Array.from(document.querySelectorAll<HTMLButtonElement>('.battle-prep-actions .btn'))
      .find((button) => button.textContent?.includes('Retreat'));
    retreat!.click();
    // Retreating during preparation ends the whole battle immediately.
    expect(await battlePromise).toBe('escape');
    await waitFor(() => !document.querySelector('.battle-fullscreen'), 'battle overlay removed');
    expect(game.session.party.some((entry) => entry.hp > 0)).toBe(true);

    game.dispose();
    expect(errors).toEqual([]);
    vi.restoreAllMocks();
  }, 40000);
});
