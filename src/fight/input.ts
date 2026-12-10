/* Keyboard input for the fight engine. Two local players are supported. */

import { FightInput } from './engine';

const P1_BUTTONS: Record<string, string> = {
  KeyJ: 'x', KeyK: 'y', KeyL: 'z',
  KeyU: 'a', KeyI: 'b', KeyO: 'c',
  Numpad1: 'x', Numpad2: 'y', Numpad3: 'z',
};

const P2_BUTTONS: Record<string, string> = {
  KeyF: 'x', KeyG: 'y', KeyH: 'z',
  KeyR: 'a', KeyT: 'b', KeyY: 'c',
  Numpad4: 'x', Numpad5: 'y', Numpad6: 'z',
};

const HANDLED = new Set([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'KeyW', 'KeyA', 'KeyS', 'KeyD',
  ...Object.keys(P1_BUTTONS),
  ...Object.keys(P2_BUTTONS),
]);

export class FightKeyboard {
  private keys = new Set<string>();
  private onKeyDown = (event: KeyboardEvent) => {
    if (HANDLED.has(event.code)) {
      event.preventDefault();
      this.keys.add(event.code);
    }
  };
  private onKeyUp = (event: KeyboardEvent) => {
    if (HANDLED.has(event.code)) {
      event.preventDefault();
      this.keys.delete(event.code);
    }
  };
  private onBlur = () => this.keys.clear();

  attach(target: Window = window): void {
    target.addEventListener('keydown', this.onKeyDown);
    target.addEventListener('keyup', this.onKeyUp);
    target.addEventListener('blur', this.onBlur);
  }

  detach(target: Window = window): void {
    target.removeEventListener('keydown', this.onKeyDown);
    target.removeEventListener('keyup', this.onKeyUp);
    target.removeEventListener('blur', this.onBlur);
  }

  clear(): void {
    this.keys.clear();
  }

  getInput(player: 0 | 1): FightInput {
    if (player === 0) {
      return {
        up: this.keys.has('ArrowUp'),
        down: this.keys.has('ArrowDown'),
        left: this.keys.has('ArrowLeft'),
        right: this.keys.has('ArrowRight'),
        buttons: Object.entries(P1_BUTTONS).filter(([code]) => this.keys.has(code)).map(([, button]) => button),
      };
    }
    return {
      up: this.keys.has('KeyW'),
      down: this.keys.has('KeyS'),
      left: this.keys.has('KeyA'),
      right: this.keys.has('KeyD'),
      buttons: Object.entries(P2_BUTTONS).filter(([code]) => this.keys.has(code)).map(([, button]) => button),
    };
  }
}

export const P1_CONTROLS = 'Arrows move  ·  J K L punch  ·  U I O kick';
export const P2_CONTROLS = 'WASD move  ·  F G H punch  ·  R T Y kick';
