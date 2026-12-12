/* Keyboard and gamepad input for the fight engine. Two local players.

   The hard-coded keymaps that used to live here are gone: every control now
   resolves through `src/input/bindings.ts`, so a player's rebind and a gamepad
   are the same mechanism. What remains is the thin adapter the fight screens
   already spoke to, which gives this module one job: turn a device poll into a
   `FightInput`. */

import { FightInput } from './engine';
import { BindingMap, fightInputFromActions } from '../input/bindings';
import { InputDevice } from '../input/device';
import { effectiveBindings, loadPreference, projectBindings } from '../input/resolve';
import type { InputBindingsData } from '../data/types';

/**
 * Fight input for one or two players.
 *
 * Constructed with the bindings in force; call {@link setBindings} when the
 * player rebinds mid-session so the fight picks it up without a reload.
 */
export class FightKeyboard {
  private device: InputDevice;
  private second: InputDevice | null;

  constructor(bindings: BindingMap, bindingsP2?: BindingMap) {
    this.device = new InputDevice({ bindings, padIndex: 0 });
    /* Player 2 only exists when given bindings, which is how a single-player
       battle avoids claiming the second pad's input for nothing. */
    this.second = bindingsP2 ? new InputDevice({ bindings: bindingsP2, padIndex: 1 }) : null;
  }

  /**
   * Build the input a fight screen should use, resolving the project's authored
   * default against the player's saved preference.
   *
   * Every fight entry point goes through here - battle, the fight lab, the
   * standalone player - so a rebind made in one place is honoured in all of
   * them. That was not true when each screen owned its own keymap.
   */
  static forProject(options: {
    projectId: string;
    defaults?: InputBindingsData;
    twoPlayer: boolean;
  }): FightKeyboard {
    const p1 = effectiveBindings(
      projectBindings(options.defaults, 1),
      loadPreference(options.projectId),
    );
    const p2 = options.twoPlayer ? projectBindings(options.defaults, 2) : undefined;
    return new FightKeyboard(p1, p2);
  }

  setBindings(bindings: BindingMap, bindingsP2?: BindingMap): void {
    this.device.setBindings(bindings);
    if (bindingsP2 && this.second) this.second.setBindings(bindingsP2);
  }

  attach(): void {
    this.device.attach();
    this.second?.attach();
  }

  detach(): void {
    this.device.detach();
    this.second?.detach();
  }

  /** Drop held keys, so a key held while a duel starts does not leak into it. */
  clear(): void {
    this.device.reset();
    this.second?.reset();
  }

  /** How many gamepads are connected, for a "controller detected" hint. */
  padCount(): number {
    return this.device.padCount();
  }

  getInput(player: 0 | 1): FightInput {
    const device = player === 0 ? this.device : this.second;
    if (!device) return { up: false, down: false, left: false, right: false, buttons: [] };
    /* The engine asks once per fixed step, which can be several times a frame.
       That is fine: `poll` re-reads the physical state rather than consuming an
       event queue, so repeated calls are idempotent. */
    return fightInputFromActions(device.poll().held);
  }
}

/** Control hints for the fight HUD, phrased for the shipped default layout. */
export const P1_CONTROLS = 'Arrows move  ·  J K punch  ·  U I kicks  ·  O L specials';
export const P2_CONTROLS = 'I J K L move  ·  Num 4 5 7 8 9 attacks';
