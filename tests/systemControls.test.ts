import { describe, expect, it, vi } from 'vitest';
import { createDemoProject } from '../src/data/factory';
import { installDom } from './dom';

/* The System tab is where a maker sets the controls their game ships with.
 * Rendering it is not enough - the card has to actually write into the project,
 * because that block is what every exported game starts from. */

function win(): Window & typeof globalThis {
  return globalThis.window as unknown as Window & typeof globalThis;
}

async function waitFor(check: () => boolean, label: string, timeout = 20000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (check()) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 40));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function press(code: string): void {
  const Ctor = win().KeyboardEvent;
  win().dispatchEvent(new Ctor('keydown', { code, bubbles: true, cancelable: true }) as unknown as KeyboardEvent);
}

describe('system editor controls card', () => {
  it('shows the defaults and stores a maker edit into the project', async () => {
    installDom();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { SystemEditorView } = await import('../src/editor/systemEditor');
    const project = createDemoProject('Controls Card');
    const touched: number[] = [];
    const ctx = {
      project,
      touch: () => touched.push(1),
      saveNow: async () => {},
    } as unknown as never;

    const root = document.createElement('div');
    document.body.append(root);
    const view = new SystemEditorView(root, ctx as never);

    const cards = Array.from(root.querySelectorAll('.card-title')).map((node) => node.textContent);
    expect(cards).toContain('Default Controls');

    const card = Array.from(root.querySelectorAll<HTMLElement>('.card'))
      .find((node) => node.querySelector('.card-title')?.textContent === 'Default Controls')!;
    expect(card.textContent).toContain('Player 1');
    expect(card.textContent).toContain('Player 2');
    expect(card.textContent).toContain('Light Punch');

    // Edit player 1: arm the rebind and press a key.
    const editButton = Array.from(card.querySelectorAll<HTMLButtonElement>('.btn'))
      .find((node) => node.textContent?.includes('Edit Player 1'))!;
    editButton.click();
    await waitFor(() => document.querySelectorAll('.modal-overlay .controls-row').length > 0, 'controls modal');

    const punchRow = Array.from(document.querySelectorAll<HTMLElement>('.modal-overlay .controls-row'))
      .find((node) => node.querySelector('.controls-action')?.textContent === 'Light Punch')!;
    const rebind = punchRow.querySelector<HTMLButtonElement>('.controls-row-actions .btn')!;
    rebind.click();
    // The capture ignores presses for 120 ms after arming.
    await new Promise<void>((resolve) => setTimeout(resolve, 160));
    press('KeyG');

    /* A new control is added to the action; the others stay, so a maker can
       support a key and a pad button for the same punch. */
    expect(project.system.bindings?.player1?.punchLight)
      .toContainEqual({ device: 'keyboard', code: 'KeyG' });
    expect(touched.length).toBeGreaterThan(0);
    /* Editing the project must not touch a player preference. */
    expect(win().localStorage.getItem('rfgm:bindings:')).toBeNull();
    view.mount();
  }, 30000);

  it('resets the project block to engine defaults', async () => {
    installDom();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { SystemEditorView } = await import('../src/editor/systemEditor');
    const project = createDemoProject('Reset Card');
    project.system.bindings = { player1: { punchLight: [{ device: 'keyboard', code: 'KeyQ' }] }, player2: {} };
    const ctx = { project, touch: () => {}, saveNow: async () => {} } as unknown as never;

    const root = document.createElement('div');
    const view = new SystemEditorView(root, ctx);
    const card = Array.from(root.querySelectorAll<HTMLElement>('.card'))
      .find((node) => node.querySelector('.card-title')?.textContent === 'Default Controls')!;
    const reset = Array.from(card.querySelectorAll<HTMLButtonElement>('.btn'))
      .find((node) => node.textContent?.includes('Reset'))!;
    expect(reset.disabled).toBeFalsy();
    reset.click();
    /* The reset asks for confirmation first. */
    await waitFor(() => Boolean(document.querySelector('.modal-overlay .modal-foot')), 'confirm dialog');
    Array.from(document.querySelectorAll<HTMLButtonElement>('.modal-overlay .modal-foot .btn'))
      .find((node) => node.textContent?.includes('Reset'))!.click();
    await waitFor(() => Boolean(project.system.bindings?.player1)
      && Object.keys(project.system.bindings?.player1 ?? {}).length === 0, 'bindings cleared');
    view.mount();
  }, 30000);
});
