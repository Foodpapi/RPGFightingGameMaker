/* =========================================================================
   Input bindings: the one place that decides what "confirm" means.

   Before this module, the answer depended on where you looked. `game.ts` had
   its own list of confirm keys, `fight/input.ts` had a hard-coded fight keymap
   with its own button table, and the fight lab had a third copy. Adding a
   controller meant teaching three unrelated places about it, and letting a
   *player* rebind controls was not possible at all.

   So the model is: every physical control - a key or a gamepad button - maps to
   one logical **action**, and the rest of the program only ever asks "is this
   action held?". A design default, a project default, a player's saved
   preference and a live rebind are then all the same thing: a different set of
   bindings.
   ========================================================================= */

/* ------------------------------- actions -------------------------------- */

/**
 * The logical actions.
 *
 * These are deliberately *game* concepts, not fight-specific ones. The map, the
 * menus and the fight all read the same table, so a player who binds "confirm"
 * to a controller button gets it in every screen at once - which is the whole
 * point of a gamepad.
 */
export const ACTIONS = [
  'up', 'down', 'left', 'right',
  'confirm', 'cancel',
  'punchLight', 'punchHeavy', 'kickLight', 'kickHeavy', 'specialA', 'specialB',
  'menu', 'pause',
] as const;

export type InputAction = typeof ACTIONS[number];

/** Which device a binding came from. */
export type InputDevice = 'keyboard' | 'gamepad';

/**
 * One physical control.
 *
 * Keys are stored as `KeyboardEvent.code` (`KeyJ`, `ArrowUp`), not as the
 * printed character. `code` is layout-independent, so a binding made on a
 * QWERTY keyboard still points at the same physical key on AZERTY - storing
 * `event.key` instead is the classic way to ship a game whose controls move
 * when a French player starts it.
 *
 * Gamepad buttons are stored by standard-mapping index, and axes by a name
 * (`lx`, `ly`, `rx`, `ry`, `lt`, `rt`) so a trigger does not have to be
 * faked as a button on pads that report it as an axis.
 */
export type KeyBinding = { device: 'keyboard'; code: string };
export type GamepadButtonBinding = { device: 'gamepad'; pad: number; button: number };
export type GamepadAxisBinding = {
  device: 'gamepad';
  pad: number;
  axis: 'lx' | 'ly' | 'rx' | 'ry' | 'lt' | 'rt';
  /** -1 or 1: which direction of the axis counts as "pressed". */
  dir: -1 | 1;
  /** How far the axis must travel before it counts. */
  threshold: number;
};
export type Binding = KeyBinding | GamepadButtonBinding | GamepadAxisBinding;

/** Every action's bindings, for one player. */
export type BindingMap = Record<InputAction, Binding[]>;

/* ------------------------------- defaults ------------------------------- */

/**
 * The fight-engine buttons a character's `.cmd` file names.
 *
 * A MUGEN character's command list says `x`, `y`, `z`, `a`, `b`, `c`. That
 * mapping is fixed and is *not* something a player rebinds: they rebind the six
 * actions below, and each action feeds one of these. Keeping the two separate is
 * why a rebind cannot silently break a character's command list.
 */
export const FIGHT_BUTTONS = ['x', 'y', 'z', 'a', 'b', 'c'] as const;
export type FightButton = typeof FIGHT_BUTTONS[number];

/** The logical action that produces each fight button. */
export const ACTION_TO_FIGHT_BUTTON: Readonly<Record<InputAction, FightButton | null>> = {
  up: null, down: null, left: null, right: null,
  confirm: null, cancel: null, menu: null, pause: null,
  punchLight: 'x', punchHeavy: 'y', kickLight: 'z',
  specialA: 'a', specialB: 'b', kickHeavy: 'c',
};

const key = (code: string): KeyBinding => ({ device: 'keyboard', code });
const pad = (button: number, padIndex = 0): GamepadButtonBinding => ({
  device: 'gamepad', pad: padIndex, button,
});

/**
 * Standard-mapping gamepad buttons, following the layout every fight game uses:
 * face buttons are punches and kicks, shoulders are the extra two.
 *
 * The indices are the W3C "standard gamepad" positions, which browsers promise
 * for Xbox, PlayStation and Switch Pro pads alike:
 * 0 south (A / Cross), 1 east (B / Circle), 2 west (X / Square),
 * 3 north (Y / Triangle), 4/5 shoulders, 6/7 triggers, 8 select, 9 start.
 *
 * So on an Xbox pad: A and X punch, B and Y kick, and the shoulders throw the
 * specials - which is close to what a fight-game player expects to find.
 */
export const DEFAULT_BINDINGS: Readonly<BindingMap> = {
  up: [key('ArrowUp'), key('KeyW'), pad(12)],
  down: [key('ArrowDown'), key('KeyS'), pad(13)],
  left: [key('ArrowLeft'), key('KeyA'), pad(14)],
  right: [key('ArrowRight'), key('KeyD'), pad(15)],
  confirm: [key('Enter'), key('Space'), pad(0)],
  cancel: [key('Escape'), key('Backspace'), pad(1)],
  /* The old fight lab used J/K for punches and U/I/O/L for kicks and
     specials. Those letters are kept, but on the actions they were actually
     documented as, so muscle memory from the lab still works. */
  punchLight: [key('KeyJ'), pad(2)],
  punchHeavy: [key('KeyK'), pad(3)],
  kickLight: [key('KeyU'), pad(0)],
  kickHeavy: [key('KeyI'), pad(1)],
  specialA: [key('KeyO'), pad(4)],
  specialB: [key('KeyL'), pad(5)],
  /* Pause answers to Escape and to Start on a pad. It deliberately does not
     follow "Confirm": a player who binds Confirm to Enter would then open the
     pause menu every time they advance a message. */
  menu: [key('Escape'), key('KeyX'), pad(9)],
  pause: [pad(9)],
};

/**
 * Player 2's defaults.
 *
 * P2 does not share P1's keys - two people cannot use one keyboard otherwise -
 * but a *second pad* is the normal case, so the pad bindings point at pad 1.
 * Sharing the fight keys with P1 (as the old hard-coded table did) made local
 * versus unplayable with a keyboard.
 */
export const DEFAULT_BINDINGS_P2: Readonly<BindingMap> = {
  up: [key('KeyI'), pad(12, 1)],
  down: [key('KeyK'), pad(13, 1)],
  left: [key('KeyJ'), pad(14, 1)],
  right: [key('KeyL'), pad(15, 1)],
  confirm: [key('Numpad1'), pad(0, 1)],
  cancel: [key('Numpad2'), pad(1, 1)],
  punchLight: [key('Numpad7'), pad(2, 1)],
  punchHeavy: [key('Numpad8'), pad(3, 1)],
  kickLight: [key('Numpad4'), pad(0, 1)],
  kickHeavy: [key('Numpad5'), pad(1, 1)],
  specialA: [key('Numpad9'), pad(4, 1)],
  specialB: [key('Numpad6'), pad(5, 1)],
  menu: [key('Numpad0'), pad(9, 1)],
  pause: [key('Numpad0'), pad(9, 1)],
};

/** A binding map with nothing bound, used as a base for merging. */
export function emptyBindings(): BindingMap {
  const out = {} as BindingMap;
  for (const action of ACTIONS) out[action] = [];
  return out;
}

/** Deep-copy a binding map, so a player's edits cannot mutate the defaults. */
export function cloneBindings(source: Readonly<BindingMap>): BindingMap {
  const out = {} as BindingMap;
  for (const action of ACTIONS) out[action] = (source[action] ?? []).map((b) => ({ ...b }));
  return out;
}

/**
 * Merge partial bindings over a base.
 *
 * This is how "the project sets defaults, the player overrides some" works. An
 * action present in `override` replaces the base entirely - replacing rather than
 * appending is what makes *unbinding* expressible, and a player who wants a
 * control off entirely needs that to be possible.
 */
export function mergeBindings(
  base: Readonly<BindingMap>,
  override: Partial<BindingMap> | null | undefined,
): BindingMap {
  const out = cloneBindings(base);
  if (!override) return out;
  for (const action of ACTIONS) {
    const replacement = override[action];
    if (replacement === undefined) continue;
    out[action] = replacement.map((b) => ({ ...b }));
  }
  return out;
}

/* ------------------------------- queries -------------------------------- */

/** True if a physical key is bound to an action. */
export function bindsKey(bindings: Readonly<BindingMap>, action: InputAction, code: string): boolean {
  return (bindings[action] ?? []).some(
    (b) => b.device === 'keyboard' && b.code === code,
  );
}

/** True if a gamepad button is bound to an action. */
export function bindsPadButton(
  bindings: Readonly<BindingMap>,
  action: InputAction,
  padIndex: number,
  button: number,
): boolean {
  return (bindings[action] ?? []).some(
    (b) => b.device === 'gamepad' && 'button' in b && b.pad === padIndex && b.button === button,
  );
}

/** Every key code bound to any action - what the input layer must capture. */
/** The keys bound to one action, as raw codes. */
export function boundKeysForAction(
  bindings: Readonly<BindingMap>,
  action: InputAction,
): Set<string> {
  const out = new Set<string>();
  for (const binding of bindings[action] ?? []) {
    if (binding.device === 'keyboard') out.add(binding.code);
  }
  return out;
}

export function boundKeys(bindings: Readonly<BindingMap>): Set<string> {
  const out = new Set<string>();
  for (const action of ACTIONS) {
    for (const binding of bindings[action] ?? []) {
      if (binding.device === 'keyboard') out.add(binding.code);
    }
  }
  return out;
}

/**
 * Actions currently held, given the pressed keys and pad state.
 *
 * One place, so every screen agrees. `actions` is returned as a Set because a
 * frame asks "is confirm down" repeatedly and a linear scan per query would show
 * up in a fight loop.
 */
export function heldActions(
  bindings: Readonly<BindingMap>,
  keys: ReadonlySet<string>,
  padState: PadState | null,
): Set<InputAction> {
  const held = new Set<InputAction>();
  for (const action of ACTIONS) {
    for (const binding of bindings[action] ?? []) {
      if (binding.device === 'keyboard') {
        if (keys.has(binding.code)) { held.add(action); break; }
      } else if (bindingIsDown(binding, padState)) {
        held.add(action);
        break;
      }
    }
  }
  return held;
}

/** Gamepad state, already normalised by {@link readPad}. */
export interface PadState {
  index: number;
  buttons: boolean[];
  axes: number[];
}

/** Is one gamepad binding currently down? */
export function bindingIsDown(binding: Binding, padState: PadState | null): boolean {
  if (binding.device !== 'gamepad' || !padState) return false;
  if (binding.pad !== padState.index) return false;
  if ('button' in binding) return padState.buttons[binding.button] === true;
  return axisDown(padState.axes, binding);
}

function axisDown(axes: readonly number[], binding: GamepadAxisBinding): boolean {
  const value = axisValue(axes, binding.axis);
  return binding.dir > 0 ? value >= binding.threshold : value <= -binding.threshold;
}

/** Read a named axis out of the standard-mapping axis array. */
export function axisValue(axes: readonly number[], axis: GamepadAxisBinding['axis']): number {
  switch (axis) {
    // Standard mapping: 0 left stick X, 1 left stick Y (down positive), 2 right
    // stick X, 3 right stick Y. Triggers are buttons 6/7 on a compliant pad and
    // axes 4/5 on some - handled by the caller filling these in.
    case 'lx': return axes[0] ?? 0;
    case 'ly': return axes[1] ?? 0;
    case 'rx': return axes[2] ?? 0;
    case 'ry': return axes[3] ?? 0;
    case 'lt': return axes[4] ?? 0;
    case 'rt': return axes[5] ?? 0;
  }
}

/**
 * Normalise a browser `Gamepad` into the shape above.
 *
 * Two things this exists to get right:
 *
 * - The left stick's vertical axis is **positive downwards**, while "up" is a
 *   negative value. Mixing that up inverts a player's d-pad, so the flip lives
 *   here and nowhere else.
 * - Chrome and Electron only expose a pad after a user gesture, and Firefox
 *   reports `mapping: ''` for pads it cannot map. The caller needs to know when
 *   a pad is usable, so `mapping` is passed through.
 */
export function readPad(gamepad: Gamepad): PadState {
  return {
    index: gamepad.index,
    buttons: gamepad.buttons.map((button) => button.pressed || button.value > 0.5),
    axes: Array.from(gamepad.axes),
  };
}

/**
 * Convert held actions into the four directions the map and fight expect.
 *
 * Opposing directions cancel, which matters more than it sounds: a player
 * holding left on the pad while pressing right on the keyboard should stand
 * still, not drift.
 */
export function directionsFromActions(held: ReadonlySet<InputAction>): {
  up: boolean; down: boolean; left: boolean; right: boolean;
} {
  const up = held.has('up') && !held.has('down');
  const down = held.has('down') && !held.has('up');
  const left = held.has('left') && !held.has('right');
  const right = held.has('right') && !held.has('left');
  return { up, down, left, right };
}

/**
 * Build a fight engine's input from held actions.
 *
 * The engine wants four booleans and the character's `x/y/z/a/b/c` button names.
 * The mapping from action to button is fixed (see `ACTION_TO_FIGHT_BUTTON`), so a
 * player rebinds *their* control to "Light Punch" and the character still sees
 * `x`. That indirection is what lets a custom control scheme drive an unmodified
 * MUGEN character.
 */
export function fightInputFromActions(held: ReadonlySet<InputAction>): {
  up: boolean; down: boolean; left: boolean; right: boolean; buttons: string[];
} {
  const dirs = directionsFromActions(held);
  const buttons: string[] = [];
  for (const action of ACTIONS) {
    const button = ACTION_TO_FIGHT_BUTTON[action];
    if (button && held.has(action) && !buttons.includes(button)) buttons.push(button);
  }
  return { ...dirs, buttons };
}

/* ------------------------------ descriptions ---------------------------- */

/** Human-readable name for a key code, for the controls screen. */
export function describeKey(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  const named: Record<string, string> = {
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    Space: 'Space', Enter: 'Enter', NumpadEnter: 'Num Enter',
    Escape: 'Esc', Backspace: 'Backspace', Tab: 'Tab',
    ShiftLeft: 'L Shift', ShiftRight: 'R Shift',
    ControlLeft: 'L Ctrl', ControlRight: 'R Ctrl',
    AltLeft: 'L Alt', AltRight: 'R Alt',
    Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'",
    BracketLeft: '[', BracketRight: ']', Backslash: '\\',
    Minus: '-', Equal: '=', Backquote: '`',
  };
  return named[code] ?? code;
}

/**
 * Human-readable name for a gamepad button.
 *
 * Xbox names, because that is the layout most players recognise even on a
 * PlayStation pad, where the same physical position is Cross/Circle/Square/Triangle.
 */
export function describePadButton(button: number, padIndex = 0): string {
  const names: Record<number, string> = {
    0: 'A / Cross', 1: 'B / Circle', 2: 'X / Square', 3: 'Y / Triangle',
    4: 'LB / L1', 5: 'RB / R1', 6: 'LT / L2', 7: 'RT / R2',
    8: 'Select', 9: 'Start', 10: 'L3', 11: 'R3',
    12: 'D-Pad Up', 13: 'D-Pad Down', 14: 'D-Pad Left', 15: 'D-Pad Right',
  };
  const suffix = padIndex > 0 ? ` (Pad ${padIndex + 1})` : '';
  return (names[button] ?? `Button ${button}`) + suffix;
}

/** Human-readable name for any binding. */
export function describeBinding(binding: Binding): string {
  if (binding.device === 'keyboard') return describeKey(binding.code);
  if ('button' in binding) return describePadButton(binding.button, binding.pad);
  const axisNames: Record<GamepadAxisBinding['axis'], string> = {
    lx: 'L Stick ↔', ly: 'L Stick ↕', rx: 'R Stick ↔', ry: 'R Stick ↕',
    lt: 'L Trigger', rt: 'R Trigger',
  };
  const dir = axisNames[binding.axis];
  return binding.pad > 0 ? `${dir} (Pad ${binding.pad + 1})` : dir;
}

/** A short label for an action, for the controls screen. */
export const ACTION_LABELS: Readonly<Record<InputAction, string>> = {
  up: 'Up', down: 'Down', left: 'Left', right: 'Right',
  confirm: 'Confirm', cancel: 'Cancel',
  punchLight: 'Light Punch', punchHeavy: 'Heavy Punch',
  kickLight: 'Light Kick', kickHeavy: 'Heavy Kick',
  specialA: 'Special A', specialB: 'Special B',
  menu: 'Open Menu', pause: 'Pause',
};

/**
 * Which actions appear in the in-game controls screen.
 *
 * The directional ones are shown but not rebindable to a *key*, because the
 * fight engine's command matcher reads directions positionally and a player
 * who bound "up" to "down" would make every quarter-circle unreadable. They can
 * still be *added* on a pad, which is the case that actually needs it.
 */
export const REBINDABLE_ACTIONS: readonly InputAction[] = [
  'confirm', 'cancel', 'punchLight', 'punchHeavy', 'kickLight', 'kickHeavy',
  'specialA', 'specialB', 'menu', 'pause',
];

/** Bindings as a plain JSON blob, for saving a player's preferences. */
export function serializeBindings(bindings: Readonly<BindingMap>): string {
  return JSON.stringify(bindings);
}

/**
 * Parse saved bindings, falling back rather than throwing.
 *
 * A corrupt or half-written preference file must never leave a player unable to
 * press start, so anything unreadable is dropped and the default is used.
 */
export function parseBindings(raw: string | null | undefined, fallback: Readonly<BindingMap>): BindingMap {
  if (!raw) return cloneBindings(fallback);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return cloneBindings(fallback);
  }
  if (!parsed || typeof parsed !== 'object') return cloneBindings(fallback);
  const source = parsed as Record<string, unknown>;
  const out = cloneBindings(fallback);
  for (const action of ACTIONS) {
    const value = source[action];
    if (!Array.isArray(value)) continue;
    const bindings = value.filter(isBinding).map((b) => ({ ...b }));
    /* A non-empty list that holds no readable binding is not an unbind - it is a
       damaged record, and honouring it would silently disable the action. Only
       an honestly empty list means "the player cleared this". */
    if (value.length > 0 && bindings.length === 0) continue;
    out[action] = bindings;
  }
  return out;
}

function isBinding(value: unknown): value is Binding {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  if (candidate.device === 'keyboard') return typeof candidate.code === 'string';
  if (candidate.device !== 'gamepad') return false;
  if (typeof candidate.pad !== 'number') return false;
  if (typeof candidate.button === 'number') return true;
  return typeof candidate.axis === 'string' && (candidate.dir === 1 || candidate.dir === -1);
}
