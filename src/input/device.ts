/* =========================================================================
   Physical device polling.

   Keyboard events are push-based and gamepads are pull-based, so they need
   different handling; this class hides that behind one `poll()` that returns
   held actions. Callers never learn which device an action came from unless
   they ask (which the rebinding screen does, to name what it heard).
   ========================================================================= */

import {
  BindingMap, InputAction, PadState, heldActions, boundKeys, readPad,
} from './bindings';

/** Gamepad API is optional: jsdom, an iframe without permission, or an old browser. */
function gamepads(): (Gamepad | null)[] {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return [];
  try {
    return Array.from(navigator.getGamepads());
  } catch {
    /* Some browsers throw when called without a user gesture; an empty list is
       the correct answer there - there is no pad input this frame. */
    return [];
  }
}

export interface DeviceSnapshot {
  /** Actions held this frame. */
  held: Set<InputAction>;
  /** Actions that went down since the previous poll. */
  pressed: Set<InputAction>;
  /**
   * Presses that came from the gamepad specifically.
   *
   * The game turns these into key events so that dialogs, which only listen for
   * keys, answer to a controller. Keeping them separate matters: replaying a
   * *keyboard* press as a synthetic one would release the key the player is
   * still holding.
   */
  padPressed: Set<InputAction>;
  /** Keys held, raw - the menus still reason about specific codes. */
  keys: Set<string>;
  /** How many gamepads are currently connected. */
  padCount: number;
  /** Which pad is being read, or null. */
  activePad: number | null;
}

export interface InputDeviceOptions {
  /** Bindings to read. Replaceable at runtime when a player rebinds. */
  bindings: BindingMap;
  /** Which gamepad index to read. Default 0. */
  padIndex?: number;
  target?: Window;
}

export class InputDevice {
  private bindings: BindingMap;
  private padIndex: number;
  private target: Window;
  private keys = new Set<string>();
  private previousHeld = new Set<InputAction>();
  private previousPadHeld = new Set<InputAction>();
  private captureHandler: ((code: string) => boolean) | null = null;
  private attached = false;

  constructor(options: InputDeviceOptions) {
    this.bindings = options.bindings;
    this.padIndex = options.padIndex ?? 0;
    this.target = options.target ?? (typeof window !== 'undefined' ? window : (null as unknown as Window));
  }

  /**
   * Replace the bindings in place.
   *
   * Called when the player rebinds, and when the project's defaults are reloaded.
   * Held keys are kept so a rebind mid-press does not drop a held direction.
   */
  setBindings(bindings: BindingMap): void {
    this.bindings = bindings;
  }

  setPadIndex(index: number): void {
    this.padIndex = index;
  }

  /**
   * Capture the next raw key press, for the rebinding dialog.
   *
   * Returns true from the handler to consume the event. While a capture is
   * installed, key handling is bypassed entirely - otherwise pressing "Escape"
   * to cancel a rebind would also open the pause menu.
   */
  captureNextKey(handler: ((code: string) => boolean) | null): void {
    this.captureHandler = handler;
  }

  attach(): void {
    if (this.attached || !this.target) return;
    this.attached = true;
    this.target.addEventListener('keydown', this.onKeyDown);
    this.target.addEventListener('keyup', this.onKeyUp);
    this.target.addEventListener('blur', this.onBlur);
  }

  detach(): void {
    if (!this.attached || !this.target) return;
    this.attached = false;
    this.target.removeEventListener('keydown', this.onKeyDown);
    this.target.removeEventListener('keyup', this.onKeyUp);
    this.target.removeEventListener('blur', this.onBlur);
    this.keys.clear();
    this.previousHeld.clear();
  }

  /** Keys the app must `preventDefault` on, derived from the live bindings. */
  handledKeys(): Set<string> {
    const keys = boundKeys(this.bindings);
    /* Menu navigation is not rebindable through the fight actions, but the
       browser still must not scroll the page when the arrow keys are used. */
    for (const code of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab',
      'Enter', 'Escape', 'Backspace']) keys.add(code);
    return keys;
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (this.captureHandler && this.captureHandler(event.code)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (this.handledKeys().has(event.code)) event.preventDefault();
    // `repeat` is ignored: a held key should read as held, not as many presses.
    if (!event.repeat) this.keys.add(event.code);
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(event.code);
  };

  private onBlur = (): void => {
    this.keys.clear();
  };

  /** Read the gamepad, if one is connected and permitted. */
  padState(): PadState | null {
    const pads = gamepads();
    if (pads.length === 0) return null;
    const wanted = pads[this.padIndex] ?? pads.find((pad) => pad !== null) ?? null;
    return wanted ? readPad(wanted) : null;
  }

  /** Connected pad count, for the settings screen to report. */
  padCount(): number {
    return gamepads().filter((pad) => pad !== null).length;
  }

  /**
   * Read the current input.
   *
   * `pressed` is derived by diffing against the previous poll rather than by
   * intercepting events, because a gamepad has no events to intercept - it is
   * polled. Diffing gives both devices the same semantics, so "confirm" fires
   * once on either device instead of once per frame from the pad.
   */
  poll(): DeviceSnapshot {
    const pad = this.padState();
    const held = heldActions(this.bindings, this.keys, pad);
    const pressed = new Set<InputAction>();
    for (const action of held) {
      if (!this.previousHeld.has(action)) pressed.add(action);
    }
    /* Which of those presses the pad produced. Read with no keys held, so the
       answer is the pad's contribution alone. */
    const padHeld = heldActions(this.bindings, new Set(), pad);
    const padPressed = new Set<InputAction>();
    for (const action of padHeld) {
      if (!this.previousPadHeld.has(action)) padPressed.add(action);
    }
    this.previousHeld = held;
    this.previousPadHeld = padHeld;
    return {
      held,
      pressed,
      padPressed,
      keys: new Set(this.keys),
      padCount: this.padCount(),
      activePad: pad ? pad.index : null,
    };
  }

  /**
   * The game consumed a press of `action`.
   *
   * Marking it as already-held suppresses the edge, so a dialog that answers to
   * "confirm" does not hand the same tap to the map behind it. The action stays
   * held - and therefore silent - until the player lets go and presses again.
   */
  consume(action: InputAction): void {
    this.previousHeld.add(action);
  }

  /** Forget what was held, so the next poll reports a fresh press. */
  reset(): void {
    this.keys.clear();
    this.previousHeld = new Set();
    this.previousPadHeld = new Set();
  }
}
