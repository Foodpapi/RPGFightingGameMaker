import { beforeEach, describe, expect, it } from 'vitest';
import { installDom } from './dom';
import {
  DEFAULT_BINDINGS, DEFAULT_BINDINGS_P2, cloneBindings, describeBinding,
} from '../src/input/bindings';
import { InputDevice } from '../src/input/device';
import { loadPreference } from '../src/input/resolve';
import { controlsSummary, openControlsScreen } from '../src/input/controlsScreen';
import { createDemoProject } from '../src/data/factory';

/* The controls screen is the only place a player can change their controls, so
 * it has to do three things reliably: hear the press (a key *or* a pad button),
 * keep one control from meaning two things, and persist the result. */

function win(): Window & typeof globalThis {
  return globalThis.window as unknown as Window & typeof globalThis;
}

function press(code: string): void {
  const Ctor = win().KeyboardEvent;
  win().dispatchEvent(new Ctor('keydown', { code, bubbles: true, cancelable: true }) as unknown as KeyboardEvent);
}

function rows(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('.controls-row'));
}

function rowFor(label: string): HTMLElement {
  const row = rows().find((node) => node.querySelector('.controls-action')?.textContent === label);
  if (!row) throw new Error(`No controls row for ${label}`);
  return row;
}

/** The row for one action, identified by the action's own text. */
function actionRow(label: string): HTMLElement {
  const row = rowFor(label);
  if (!row.querySelector('.controls-row-actions')) throw new Error(`Row for ${label} has no actions`);
  return row;
}

function rebindButton(label: string): HTMLButtonElement {
  const button = actionRow(label).querySelector<HTMLButtonElement>('.btn');
  if (!button) throw new Error(`No rebind button for ${label}`);
  return button;
}

async function armRebind(label: string): Promise<void> {
  rebindButton(label).click();
  /* The capture ignores presses for 120 ms after arming, so the click that armed
     it cannot be mistaken for a keystroke. */
  await new Promise<void>((resolve) => setTimeout(resolve, 160));
}

describe('controls screen', () => {
  beforeEach(() => {
    installDom();
  });

  it('lists every rebindable action', () => {
    const device = new InputDevice({ bindings: DEFAULT_BINDINGS });
    const modal = openControlsScreen({
      current: cloneBindings(DEFAULT_BINDINGS),
      projectDefault: cloneBindings(DEFAULT_BINDINGS),
      projectId: 'proj-ui',
      device,
      onChange: () => {},
    });
    expect(rows().length).toBe(10);
    expect(actionRow('Light Punch').textContent).toContain('J');
    modal.close();
  });

  it('binds a key and persists the preference', async () => {
    const device = new InputDevice({ bindings: cloneBindings(DEFAULT_BINDINGS) });
    device.attach();
    let latest = cloneBindings(DEFAULT_BINDINGS);
    const modal = openControlsScreen({
      current: latest,
      projectDefault: cloneBindings(DEFAULT_BINDINGS),
      projectId: 'proj-rebind',
      device,
      onChange: (bindings) => { latest = bindings; device.setBindings(bindings); },
    });

    await armRebind('Light Punch');
    press('KeyG');

    expect(latest.punchLight.some((b) => b.device === 'keyboard' && b.code === 'KeyG')).toBe(true);
    expect(actionRow('Light Punch').textContent).toContain('G');
    /* Persisted for the next session, not just this one. */
    const saved = loadPreference('proj-rebind');
    expect(saved?.punchLight.some((b) => b.device === 'keyboard' && b.code === 'KeyG')).toBe(true);
    /* And the device agrees, so the fight picks it up immediately. */
    press('KeyG');
    expect(device.poll().held.has('punchLight')).toBe(true);
    modal.close();
    device.detach();
  });

  it('takes the control away from the action that had it', async () => {
    const device = new InputDevice({ bindings: cloneBindings(DEFAULT_BINDINGS) });
    let latest = cloneBindings(DEFAULT_BINDINGS);
    const modal = openControlsScreen({
      current: latest,
      projectDefault: cloneBindings(DEFAULT_BINDINGS),
      projectId: 'proj-steal',
      device,
      onChange: (bindings) => { latest = bindings; },
    });

    await armRebind('Heavy Punch');
    press('KeyJ'); // Light Punch's key

    expect(latest.punchHeavy.some((b) => b.device === 'keyboard' && b.code === 'KeyJ')).toBe(true);
    expect(latest.punchLight.some((b) => b.device === 'keyboard' && b.code === 'KeyJ')).toBe(false);
    modal.close();
  });

  it('captures a gamepad button without a key press', async () => {
    const pad = {
      index: 0,
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
      axes: [0, 0, 0, 0],
    };
    Object.defineProperty(win().navigator, 'getGamepads', {
      value: () => [pad, null, null, null], configurable: true, writable: true,
    });
    const device = new InputDevice({ bindings: cloneBindings(DEFAULT_BINDINGS) });
    let latest = cloneBindings(DEFAULT_BINDINGS);
    const modal = openControlsScreen({
      current: latest,
      projectDefault: cloneBindings(DEFAULT_BINDINGS),
      projectId: 'proj-pad',
      device,
      onChange: (bindings) => { latest = bindings; },
    });

    await armRebind('Light Kick');
    pad.buttons[6]!.pressed = true; // LT / L2
    await new Promise<void>((resolve) => setTimeout(resolve, 120));

    /* The captured button is added; the action's other bindings (the default
       face button, or a key) are not silently replaced - a player may want both. */
    const bound = latest.kickLight.find((b) => b.device === 'gamepad' && 'button' in b && b.button === 6);
    expect(bound).toBeDefined();
    expect(actionRow('Light Kick').textContent).toContain(describeBinding(bound!));
    modal.close();
  });

  it('keeps Escape from closing the screen while a rebind is armed', async () => {
    const device = new InputDevice({ bindings: cloneBindings(DEFAULT_BINDINGS) });
    const modal = openControlsScreen({
      current: cloneBindings(DEFAULT_BINDINGS),
      projectDefault: cloneBindings(DEFAULT_BINDINGS),
      projectId: 'proj-escape',
      device,
      onChange: () => {},
    });

    await armRebind('Cancel');
    press('Escape');

    /* Escape was heard as a control, not as "dismiss this dialog". */
    expect(document.querySelector('.modal-overlay')).not.toBeNull();
    modal.close();
    expect(document.querySelector('.modal-overlay')).toBeNull();
  });

  it('removes a binding when its chip is clicked', () => {
    const device = new InputDevice({ bindings: cloneBindings(DEFAULT_BINDINGS) });
    let latest = cloneBindings(DEFAULT_BINDINGS);
    const modal = openControlsScreen({
      current: latest,
      projectDefault: cloneBindings(DEFAULT_BINDINGS),
      projectId: 'proj-chip',
      device,
      onChange: (bindings) => { latest = bindings; },
    });
    const chip = actionRow('Light Punch').querySelector<HTMLButtonElement>('.controls-chip');
    expect(chip).not.toBeNull();
    chip!.click();
    expect(latest.punchLight.length).toBe(DEFAULT_BINDINGS.punchLight.length - 1);
    modal.close();
  });

  it('resets to the project default and forgets the preference', async () => {
    const device = new InputDevice({ bindings: cloneBindings(DEFAULT_BINDINGS) });
    let latest = cloneBindings(DEFAULT_BINDINGS);
    const modal = openControlsScreen({
      current: latest,
      projectDefault: cloneBindings(DEFAULT_BINDINGS),
      projectId: 'proj-reset',
      device,
      onChange: (bindings) => { latest = bindings; },
    });
    await armRebind('Light Punch');
    press('KeyG');
    expect(latest.punchLight.some((b) => b.device === 'keyboard' && b.code === 'KeyG')).toBe(true);

    const reset = Array.from(document.querySelectorAll<HTMLButtonElement>('.controls-footer .btn'))
      .find((node) => node.textContent?.includes('Reset'));
    reset!.click();

    expect(latest.punchLight).toEqual(DEFAULT_BINDINGS.punchLight.map((b) => ({ ...b })));
    expect(loadPreference('proj-reset')).toBeNull();
    modal.close();
  });

  it('edits player 2 separately', () => {
    const device = new InputDevice({ bindings: cloneBindings(DEFAULT_BINDINGS_P2) });
    const modal = openControlsScreen({
      current: cloneBindings(DEFAULT_BINDINGS_P2),
      projectDefault: cloneBindings(DEFAULT_BINDINGS_P2),
      projectId: '',
      player: 2,
      device,
      onChange: () => {},
    });
    expect(document.querySelector('.modal-title')?.textContent).toContain('Player 2');
    /* An empty project id (the editor) must not write a player preference. */
    expect(loadPreference('')).toBeNull();
    expect(document.querySelectorAll('.modal-overlay').length).toBe(1);
    modal.close();
  });

  it('summarises the fight controls for a HUD hint', () => {
    const summary = controlsSummary(DEFAULT_BINDINGS);
    expect(summary).toContain('Punch');
    expect(summary).toContain(describeBinding({ device: 'keyboard', code: 'KeyJ' }));
  });
});

describe('project defaults reach the game', () => {
  it('starts from the authored default when the player has no preference', async () => {
    const project = createDemoProject();
    project.system.bindings = {
      player1: { punchLight: [{ device: 'keyboard', code: 'KeyG' }] },
      player2: {},
    };
    const { projectBindings } = await import('../src/input/resolve');
    const bindings = projectBindings(project.system.bindings, 1);
    expect(bindings.punchLight).toEqual([{ device: 'keyboard', code: 'KeyG' }]);
    /* Everything untouched still comes from the engine default. */
    expect(bindings.punchHeavy).toEqual(DEFAULT_BINDINGS.punchHeavy.map((b) => ({ ...b })));
  });
});
