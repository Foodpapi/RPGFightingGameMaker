import { beforeEach, describe, expect, it } from 'vitest';
import { installDom } from './dom';
import {
  ACTION_TO_FIGHT_BUTTON, ACTIONS, DEFAULT_BINDINGS, DEFAULT_BINDINGS_P2, Binding,
  BindingMap, boundKeys, cloneBindings, describeBinding, emptyBindings, fightInputFromActions,
  heldActions, mergeBindings, parseBindings, serializeBindings,
} from '../src/input/bindings';
import { InputDevice } from '../src/input/device';
import {
  clearPreference, effectiveBindings, loadPreference, projectBindings, savePreference,
  toBindingsData,
} from '../src/input/resolve';
import { sameControl } from '../src/input/controlsScreen';

/* The input layer is the one place where a mistake is invisible until someone
 * tries to play: a key that silently means two things, a rebind that does not
 * survive a reload, or a pad button that never registers. These tests pin the
 * semantics the game depends on. */

const key = (code: string): Binding => ({ device: 'keyboard', code });
const pad = (button: number, index = 0): Binding => ({ device: 'gamepad', pad: index, button });

describe('default bindings', () => {
  it('binds every action on both players', () => {
    for (const action of ACTIONS) {
      expect(DEFAULT_BINDINGS[action].length, `P1 ${action}`).toBeGreaterThan(0);
      expect(DEFAULT_BINDINGS_P2[action].length, `P2 ${action}`).toBeGreaterThan(0);
    }
  });

  it('never binds one keyboard key to two actions', () => {
    /* Duplicates are what make a rebind appear to do nothing: pressing the key
       produces whichever action is read first. The menu key is the documented
       exception - it doubles as "cancel" outside a fight - and a gamepad button
       deliberately doubles as a fight button, as in every fight game. */
    const seen = new Map<string, string>();
    for (const action of ACTIONS) {
      if (action === 'menu') continue;
      for (const binding of DEFAULT_BINDINGS[action]) {
        if (binding.device !== 'keyboard') continue;
        expect(seen.get(binding.code), `${binding.code} means both ${seen.get(binding.code)} and ${action}`).toBeUndefined();
        seen.set(binding.code, action);
      }
    }
  });

  it('gives the two players different keys', () => {
    /* The old tables shared J/K between the two players, which made local
       versus on one keyboard impossible. Menu keys are the one exception: P2's
       pause key may match P1's, because it never reaches player 2's fighter. */
    const p1 = boundKeys(DEFAULT_BINDINGS);
    const p2 = boundKeys(DEFAULT_BINDINGS_P2);
    const fight: BindingMap = cloneBindings(emptyBindings());
    for (const action of ['punchLight', 'punchHeavy', 'kickLight', 'kickHeavy', 'specialA', 'specialB'] as const) {
      fight[action] = DEFAULT_BINDINGS_P2[action];
    }
    const shared = [...boundKeys(fight)].filter((code) => p1.has(code));
    expect(shared).toEqual([]);
  });

  it('reads player 2 from the second pad', () => {
    const pads = Object.values(DEFAULT_BINDINGS_P2).flat()
      .filter((binding): binding is Extract<Binding, { pad: number }> => binding.device === 'gamepad');
    expect(pads.length).toBeGreaterThan(0);
    expect(pads.every((binding) => binding.pad === 1)).toBe(true);
  });
});

describe('action to fight button mapping', () => {
  it('leaves menu and movement out of the fight buttons', () => {
    for (const action of ['up', 'down', 'left', 'right', 'confirm', 'cancel', 'menu', 'pause'] as const) {
      expect(ACTION_TO_FIGHT_BUTTON[action]).toBeNull();
    }
  });

  it('uses the six command-list button names', () => {
    const buttons = ACTIONS.map((action) => ACTION_TO_FIGHT_BUTTON[action]).filter(Boolean);
    expect(new Set(buttons)).toEqual(new Set(['x', 'y', 'z', 'a', 'b', 'c']));
  });

  it('turns held actions into fight input, ignoring directions held at once', () => {
    const input = fightInputFromActions(new Set(['right', 'punchLight', 'specialA']));
    expect(input).toEqual({ up: false, down: false, left: false, right: true, buttons: ['x', 'a'] });
    /* Holding left and right cancels out, as on a stick at rest. */
    expect(fightInputFromActions(new Set(['left', 'right'])).right).toBe(false);
  });
});

describe('merging layers', () => {
  it('replaces an action rather than appending to it', () => {
    /* Appending would make "reset" impossible and leave a stale key live. */
    const merged = mergeBindings(DEFAULT_BINDINGS, { punchLight: [key('KeyQ')] });
    expect(merged.punchLight).toEqual([key('KeyQ')]);
    expect(merged.punchHeavy).toEqual(DEFAULT_BINDINGS.punchHeavy.map((b) => ({ ...b })));
  });

  it('treats an empty list as a deliberate unbind', () => {
    const merged = mergeBindings(DEFAULT_BINDINGS, { specialB: [] });
    expect(merged.specialB).toEqual([]);
  });

  it('leaves the base untouched', () => {
    const before = serializeBindings(DEFAULT_BINDINGS);
    mergeBindings(DEFAULT_BINDINGS, { confirm: [key('KeyQ')] });
    expect(serializeBindings(DEFAULT_BINDINGS)).toBe(before);
  });
});

describe('serialising', () => {
  it('round-trips a binding map', () => {
    const custom: BindingMap = cloneBindings(DEFAULT_BINDINGS);
    custom.punchLight = [pad(3), { device: 'gamepad', pad: 0, axis: 'ly', dir: -1, threshold: 0.6 }];
    const parsed = parseBindings(serializeBindings(custom), DEFAULT_BINDINGS);
    expect(parsed.punchLight).toEqual(custom.punchLight);
  });

  it('falls back to the base rather than throwing on corrupt input', () => {
    for (const raw of ['', 'not json', '[]', '{"punchLight":[{"device":"nope"}]}', 'null']) {
      const parsed = parseBindings(raw, DEFAULT_BINDINGS);
      expect(parsed.punchLight.length, raw).toBeGreaterThan(0);
      expect(parsed.up.length, raw).toBeGreaterThan(0);
    }
  });
});

describe('stored project form', () => {
  it('drops unbound actions so the file only records changes', () => {
    const data = toBindingsData(mergeBindings(emptyBindings(), { confirm: [key('KeyQ')] }));
    expect(Object.keys(data)).toEqual(['confirm']);
  });

  it('round-trips through the project layer', () => {
    const authored = toBindingsData(mergeBindings(DEFAULT_BINDINGS, { specialA: [key('KeyG')] }));
    const resolved = projectBindings({ player1: authored, player2: {} }, 1);
    expect(resolved.specialA).toEqual([key('KeyG')]);
    /* Everything the maker did not touch keeps the engine default. */
    expect(resolved.punchLight).toEqual(DEFAULT_BINDINGS.punchLight.map((b) => ({ ...b })));
  });

  it('ignores a corrupt authored block', () => {
    const resolved = projectBindings({ player1: { jump: 'nope' } as never, player2: {} }, 1);
    expect(resolved.up).toEqual(DEFAULT_BINDINGS.up.map((b) => ({ ...b })));
  });
});

describe('player preference', () => {
  beforeEach(() => {
    installDom();
  });

  it('saves, loads and clears a preference', () => {
    const custom = mergeBindings(DEFAULT_BINDINGS, { confirm: [key('KeyQ')] });
    savePreference('proj-1', custom);
    expect(loadPreference('proj-1')?.confirm).toEqual([key('KeyQ')]);
    /* Another project must not see it. */
    expect(loadPreference('proj-2')).toBeNull();
    clearPreference('proj-1');
    expect(loadPreference('proj-1')).toBeNull();
  });

  it('applies the preference over the project default', () => {
    const projectDefault = projectBindings(undefined, 1);
    const preference = mergeBindings(projectDefault, { kickHeavy: [key('KeyN')] });
    expect(effectiveBindings(projectDefault, preference).kickHeavy).toEqual([key('KeyN')]);
    expect(effectiveBindings(projectDefault, null).kickHeavy)
      .toEqual(projectDefault.kickHeavy.map((b) => ({ ...b })));
  });

  it('survives a preference written by an older version', () => {
    const dom = installDom();
    dom.window.localStorage.setItem('rfgm:bindings:proj-3', '{"punchLight":[]}');
    const loaded = loadPreference('proj-3');
    expect(loaded?.punchLight).toEqual([]);
    expect(loaded?.up.length).toBeGreaterThan(0);
  });
});

/* -------------------------------------------------------------------------
   The device.
   ------------------------------------------------------------------------- */

interface FakePad {
  index: number;
  buttons: { pressed: boolean; value: number }[];
  axes: number[];
}

function withPads(pads: (FakePad | null)[]): void {
  const win = globalThis.window as unknown as Window & typeof globalThis;
  Object.defineProperty(win.navigator, 'getGamepads', {
    value: () => pads,
    configurable: true,
    writable: true,
  });
}

function fakePad(index: number): FakePad {
  return {
    index,
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
    axes: [0, 0, 0, 0],
  };
}

function keydown(code: string): void {
  const win = globalThis.window as unknown as Window & typeof globalThis;
  win.dispatchEvent(new win.KeyboardEvent('keydown', { code, bubbles: true, cancelable: true }) as unknown as KeyboardEvent);
}

function keyup(code: string): void {
  const win = globalThis.window as unknown as Window & typeof globalThis;
  win.dispatchEvent(new win.KeyboardEvent('keyup', { code, bubbles: true, cancelable: true }) as unknown as KeyboardEvent);
}

describe('input device', () => {
  beforeEach(() => {
    installDom();
    withPads([null, null, null, null]);
  });

  it('reports held keys as actions', () => {
    const device = new InputDevice({ bindings: DEFAULT_BINDINGS });
    device.attach();
    keydown('ArrowRight');
    expect(device.poll().held.has('right')).toBe(true);
    keyup('ArrowRight');
    expect(device.poll().held.has('right')).toBe(false);
  });

  it('reports a press once, not once per poll', () => {
    const device = new InputDevice({ bindings: DEFAULT_BINDINGS });
    device.attach();
    keydown('Enter');
    expect(device.poll().pressed.has('confirm')).toBe(true);
    /* Still held on the next poll, but no longer a new press. This is what stops
       one tap of Confirm advancing two message pages. */
    expect(device.poll().pressed.has('confirm')).toBe(false);
    expect(device.poll().held.has('confirm')).toBe(true);
  });

  it('reads a gamepad button', () => {
    const gamepad = fakePad(0);
    withPads([gamepad]);
    const device = new InputDevice({ bindings: DEFAULT_BINDINGS });
    expect(device.padCount()).toBe(1);
    gamepad.buttons[2]!.pressed = true;
    const snapshot = device.poll();
    expect(snapshot.held.has('punchLight')).toBe(true);
    expect(snapshot.activePad).toBe(0);
  });

  it('reads the d-pad and leaves a resting stick neutral', () => {
    const gamepad = fakePad(0);
    withPads([gamepad]);
    const device = new InputDevice({ bindings: DEFAULT_BINDINGS });
    expect(device.poll().held.size).toBe(0);
    gamepad.buttons[14]!.pressed = true;
    expect(device.poll().held.has('left')).toBe(true);
  });

  it('reads player 2 from the second pad', () => {
    const first = fakePad(0);
    const second = fakePad(1);
    withPads([first, second]);
    first.buttons[2]!.pressed = true; // P1's light punch
    const p2 = new InputDevice({ bindings: DEFAULT_BINDINGS_P2, padIndex: 1 });
    expect(p2.poll().held.has('punchLight')).toBe(false);
    second.buttons[2]!.pressed = true;
    expect(p2.poll().held.has('punchLight')).toBe(true);
  });

  it('captures the next key while a rebind is armed', () => {
    const device = new InputDevice({ bindings: DEFAULT_BINDINGS });
    device.attach();
    const heard: string[] = [];
    device.captureNextKey((code) => { heard.push(code); return true; });
    keydown('Escape');
    expect(heard).toEqual(['Escape']);
    /* A captured press must not also act as the pause key, or binding Escape
       would open the menu behind the dialog. */
    expect(device.poll().held.has('menu')).toBe(false);
  });

  it('drops held keys on reset so a held key does not leak into a duel', () => {
    const device = new InputDevice({ bindings: DEFAULT_BINDINGS });
    device.attach();
    keydown('KeyJ');
    expect(device.poll().held.has('punchLight')).toBe(true);
    device.reset();
    expect(device.poll().held.has('punchLight')).toBe(false);
  });

  it('reports which presses came from the pad', () => {
    /* The game replays pad presses as key events so dialogs answer to a
       controller. It must not do that for keyboard presses: the replay ends with
       a keyup, which would release the key the player is still holding. */
    const gamepad = fakePad(0);
    withPads([gamepad]);
    const device = new InputDevice({ bindings: DEFAULT_BINDINGS });
    device.attach();

    keydown('Enter');
    let snapshot = device.poll();
    expect(snapshot.pressed.has('confirm')).toBe(true);
    expect(snapshot.padPressed.has('confirm')).toBe(false);

    /* A pad press while the key is already held is still the pad's own press. */
    keyup('Enter');
    device.poll();
    gamepad.buttons[0]!.pressed = true;
    snapshot = device.poll();
    expect(snapshot.padPressed.has('confirm')).toBe(true);
  });

  it('suppresses a press a dialog already answered', () => {
    /* Closing a message with Confirm must not then trigger the event that
       opened it - the press belongs to the dialog, not to the map. */
    const device = new InputDevice({ bindings: DEFAULT_BINDINGS });
    device.attach();
    keydown('Enter');
    expect(device.poll().pressed.has('confirm')).toBe(true);
    device.consume('confirm');
    expect(device.poll().pressed.has('confirm')).toBe(false);
    /* Held, so it cannot fire again until the key is released and re-pressed. */
    expect(device.poll().pressed.has('confirm')).toBe(false);
    keyup('Enter');
    expect(device.poll().pressed.has('confirm')).toBe(false);
    keydown('Enter');
    expect(device.poll().pressed.has('confirm')).toBe(true);
  });

  it('follows a rebind applied at runtime', () => {
    const device = new InputDevice({ bindings: DEFAULT_BINDINGS });
    device.attach();
    device.setBindings(mergeBindings(DEFAULT_BINDINGS, { confirm: [key('KeyQ')] }));
    keydown('KeyQ');
    expect(device.poll().held.has('confirm')).toBe(true);
    keyup('KeyQ');
    keydown('Enter');
    /* Enter is no longer bound to confirm on this device. */
    expect(device.poll().held.has('confirm')).toBe(false);
  });
});

/* -------------------------------------------------------------------------
   Rebinding rules.
   ------------------------------------------------------------------------- */

describe('rebinding', () => {
  it('treats one control as one binding', () => {
    expect(sameControl(key('KeyQ'), key('KeyQ'))).toBe(true);
    expect(sameControl(key('KeyQ'), key('KeyW'))).toBe(false);
    expect(sameControl(pad(2), pad(2))).toBe(true);
    expect(sameControl(pad(2), pad(2, 1))).toBe(false);
    /* A key and a pad button are never the same control, so both can be bound. */
    expect(sameControl(key('KeyQ'), pad(2))).toBe(false);
  });

  it('names what it bound, for both devices', () => {
    expect(describeBinding(key('KeyU'))).toBe('U');
    expect(describeBinding(key('Numpad7'))).toBe('Num 7');
    expect(describeBinding(pad(0))).toContain('A');
    expect(describeBinding(pad(9))).toMatch(/start/i);
  });

  it('produces a summary that names the fight buttons', () => {
    const input = heldActions(DEFAULT_BINDINGS, new Set(['KeyJ', 'KeyK']), null);
    expect(input.has('punchLight')).toBe(true);
    expect(input.has('punchHeavy')).toBe(true);
  });
});
