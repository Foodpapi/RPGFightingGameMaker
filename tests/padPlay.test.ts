import { describe, expect, it } from 'vitest';
import { installDom } from './dom';
import { createDemoProject } from '../src/data/factory';
import { DEFAULT_BINDINGS, DEFAULT_BINDINGS_P2 } from '../src/input/bindings';
import { FightKeyboard } from '../src/fight/input';

/* A controller with no keyboard involvement at all: the whole point of the
 * feature is that a player can pick up a pad and play. This drives the real
 * map loop from `navigator.getGamepads` and asserts the character walks. */

function fakePad() {
  return {
    index: 0,
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
    axes: [0, 0, 0, 0],
  };
}

describe('gamepad play', () => {
  it('walks the map with the d-pad and fits the pad into the existing loop', async () => {
    installDom();
    const pad = fakePad();
    Object.defineProperty((globalThis.window as any).navigator, 'getGamepads', {
      value: () => [pad, null, null, null], configurable: true, writable: true,
    });
    const project = createDemoProject();
    const map = project.maps.find((m) => m.id === project.system.startMapId)!;
    for (const layer of map.layers) for (const row of layer) row.fill(0);
    const { GameApp } = await import('../src/game/game');
    const game = new GameApp(project, { skipTitle: true, startMapId: map.id });
    game.mount();
    await new Promise<void>((resolve) => setTimeout(resolve, 300));
    const startY = game.session.playerY;

    // D-pad up, held for long enough for the map to step one tile.
    pad.buttons[12]!.pressed = true;
    await new Promise<void>((resolve) => setTimeout(resolve, 400));
    pad.buttons[12]!.pressed = false;
    await new Promise<void>((resolve) => setTimeout(resolve, 100));

    expect(game.session.playerY).toBeLessThan(startY);
    game.dispose();
  }, 20000);

  it('feeds the fight engine the six fight buttons from a pad', () => {
    /* The engine only ever sees `x/y/z/a/b/c`; which physical control produced
       them is the input layer's business. */
    const pad = fakePad();
    Object.defineProperty((globalThis.window as any).navigator, 'getGamepads', {
      value: () => [pad, null, null, null], configurable: true, writable: true,
    });
    const keyboard = new FightKeyboard(DEFAULT_BINDINGS, DEFAULT_BINDINGS_P2);
    keyboard.attach();
    expect(keyboard.getInput(0).buttons).toEqual([]);

    pad.buttons[2]!.pressed = true;  // X / Square -> light punch
    pad.buttons[3]!.pressed = true;  // Y / Triangle -> heavy punch
    pad.buttons[15]!.pressed = true; // d-pad right
    const input = keyboard.getInput(0);
    expect(input.buttons.sort()).toEqual(['x', 'y']);
    expect(input.right).toBe(true);
    keyboard.detach();
  });

  it('reads both players from two pads at once', () => {
    const first = fakePad();
    const second = { ...fakePad(), index: 1 };
    Object.defineProperty((globalThis.window as any).navigator, 'getGamepads', {
      value: () => [first, second, null, null], configurable: true, writable: true,
    });
    const keyboard = new FightKeyboard(DEFAULT_BINDINGS, DEFAULT_BINDINGS_P2);
    keyboard.attach();
    first.buttons[2]!.pressed = true;
    expect(keyboard.getInput(0).buttons).toEqual(['x']);
    /* Player 2's own pad, not player 1's. */
    expect(keyboard.getInput(1).buttons).toEqual([]);
    second.buttons[2]!.pressed = true;
    expect(keyboard.getInput(1).buttons).toEqual(['x']);
    keyboard.detach();
  });
});

/** Press and release a pad button the way a person would. */
async function tapPad(pad: ReturnType<typeof fakePad>, button: number, hold = 120): Promise<void> {
  pad.buttons[button]!.pressed = true;
  await new Promise<void>((resolve) => setTimeout(resolve, hold));
  pad.buttons[button]!.pressed = false;
  await new Promise<void>((resolve) => setTimeout(resolve, 120));
}

async function waitUntil(check: () => boolean, label: string, timeout = 5000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

describe('gamepad dialogs', () => {
  it('advances and chooses from a controller only', async () => {
    installDom();
    const pad = fakePad();
    Object.defineProperty((globalThis.window as any).navigator, 'getGamepads', {
      value: () => [pad, null, null, null], configurable: true, writable: true,
    });
    const { createDemoProject } = await import('../src/data/factory');
    const project = createDemoProject();
    const map = project.maps.find((m) => m.id === project.system.startMapId)!;
    for (const layer of map.layers) for (const row of layer) row.fill(0);
    /* One action-triggered event with a choice, right in front of the player. */
    map.events = [{
      id: 7, name: 'Signpost', x: project.system.startX, y: project.system.startY - 1,
      pages: [{
        conditions: {},
        graphic: { type: 'none', index: 0, direction: 2, pattern: 0, opacity: 255 },
        trigger: 'action', priority: 'same',
        movement: { type: 'fixed', speed: 3, frequency: 3, route: [], repeat: false, skippable: false, wait: false },
        flags: { through: false, directionFix: false, walkAnime: true, stepAnime: false, alwaysOnTop: false },
        commands: [{
          type: 'choices', prompt: 'Which way?', cancelOption: 1,
          options: [
            { text: 'North', commands: [{ type: 'text', text: 'You head north.', speaker: '', position: 'bottom', windowStyle: 'normal' }] },
            { text: 'South', commands: [{ type: 'text', text: 'You head south.', speaker: '', position: 'bottom', windowStyle: 'normal' }] },
          ],
        }],
      }],
    }];
    const { GameApp } = await import('../src/game/game');
    const game = new GameApp(project, { skipTitle: true, startMapId: map.id });
    game.mount();
    await new Promise<void>((resolve) => setTimeout(resolve, 300));

    // Tap up to face the signpost, then tap Confirm - both on the pad.
    await tapPad(pad, 12, 90);
    await tapPad(pad, 0, 90);
    await waitUntil(() => Boolean(document.querySelector('.choice-list')), 'choice list');
    expect(document.querySelector('.choice-list')).not.toBeNull();

    // D-pad down moves the cursor to "South", Confirm picks it.
    await tapPad(pad, 13);
    await waitUntil(
      () => document.querySelector('.choice-item.active')?.textContent === 'South',
      'cursor on South',
    );
    await tapPad(pad, 0);
    await waitUntil(
      () => Boolean(document.querySelector('.message-text')?.textContent?.includes('south')),
      'choice result',
    );
    expect(document.querySelector('.message-text')?.textContent).toContain('You head south.');

    // And the message itself closes on Confirm, like any other dialog.
    await tapPad(pad, 0);
    await waitUntil(() => !document.querySelector('.game-message'), 'message closed');
    expect(document.querySelector('.game-message')).toBeNull();
    game.dispose();
  }, 30000);
});
