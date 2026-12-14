/* =========================================================================
   The in-game controls screen.

   Two things make this more than a table of labels:

   1. **It listens to the device, not the DOM.** Clicking "Rebind" takes the
      next key *or* the next gamepad button. A pad has no key events, so the
      capture polls while it waits - otherwise a player who wants to bind a
      controller would have to reach for the keyboard to do it, which defeats
      the point.
   2. **It writes to the player's layer, not the project.** Rebinding here
      changes this player's saved preference; "Reset to game defaults" drops
      that and returns to whatever the maker authored.
   ========================================================================= */

import {
  ACTION_LABELS, Binding, BindingMap, InputAction, REBINDABLE_ACTIONS,
  cloneBindings, describeBinding, emptyBindings, serializeBindings,
} from './bindings';
import { InputDevice } from './device';
import { clearPreference, savePreference } from './resolve';
import { button, h, openModal, type ModalHandle } from '../ui';

export interface ControlsScreenOptions {
  /** The bindings in force right now (project default + any preference). */
  current: BindingMap;
  /** The project's authored default, for "reset". */
  projectDefault: BindingMap;
  projectId: string;
  /** Which player's bindings are being edited. */
  player?: 1 | 2;
  /** Called with the new map whenever the player changes something. */
  onChange: (bindings: BindingMap) => void;
  /** The device to rebind, so a pad press can be captured. */
  device: InputDevice;
}

/** Wait this long after arming before accepting a press. */
const CAPTURE_SETTLE_MS = 120;

/**
 * Open the controls screen as a modal.
 *
 * Returns the modal handle so a caller can close it programmatically (the pause
 * menu closes it when the game resumes).
 */
export function openControlsScreen(options: ControlsScreenOptions): ModalHandle {
  let working = cloneBindings(options.current);
  const player = options.player ?? 1;
  let listeningFor: InputAction | null = null;
  let settleUntil = 0;
  let raf = 0;
  /* The pad has no events, so the capture polls it while it is armed. */
  let baselinePadButtons: boolean[] = [];

  const list = h('div', { class: 'controls-list' });
  const status = h('div', { class: 'controls-status', text: '' });

  const modal = openModal({
    title: player === 1 ? 'Controls' : `Controls — Player ${player}`,
    subtitle: 'Choose what each action does, then press a key or a controller button.',
    wide: true,
    body: h('div', { class: 'controls-body' }, list, status),
    onClose: () => stopListening(),
  });

  function stopListening(): void {
    if (!listeningFor) return;
    listeningFor = null;
    cancelAnimationFrame(raf);
    /*
     * Installed in the capture phase on `window`, so it sees a press before the
     * modal's own Escape handler and before the game's input. Without that, an
     * Escape bound to "Cancel" would close the dialog instead of being captured.
     */
    window.removeEventListener('keydown', onCaptureKey, true);
  }

  function commit(): void {
    const copy = cloneBindings(working);
    options.onChange(copy);
    /* An empty project id means the editor is editing the project's own
       defaults, not a player's preference - there is nothing to save here. */
    if (options.projectId) savePreference(options.projectId, copy);
  }

  /** Bind one physical control to an action, removing it from any other action. */
  function bind(action: InputAction, binding: Binding): void {
    /* One control cannot mean two things. Taking it away from the action that
       had it is what players expect, and leaving duplicates is how a "Rebind"
       silently stops working for whichever action lost the race. */
    for (const other of Object.keys(working) as InputAction[]) {
      if (other === action) continue;
      working[other] = (working[other] ?? []).filter((existing) => !sameControl(existing, binding));
    }
    const kept = (working[action] ?? []).filter((existing) => !sameControl(existing, binding));
    working[action] = [...kept, binding];
    commit();
  }

  function unbind(action: InputAction, binding: Binding): void {
    working[action] = (working[action] ?? []).filter((existing) => !sameControl(existing, binding));
    commit();
    render();
  }

  function finishCapture(action: InputAction, binding: Binding): void {
    stopListening();
    bind(action, binding);
    const label = describeBinding(binding);
    status.textContent = binding.device === 'gamepad'
      ? `Bound “${ACTION_LABELS[action]}” to ${label}. Controller detected — you can play with it now.`
      : `Bound “${ACTION_LABELS[action]}” to ${label}.`;
    render();
  }

  function onCaptureKey(event: KeyboardEvent): void {
    const action = listeningFor;
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat && performance.now() >= settleUntil) {
      finishCapture(action, { device: 'keyboard', code: event.code });
    }
  }

  /**
   * Arm the capture for one action.
   *
   * A key press arrives as an event; a pad button only exists while being held,
   * so the pad half is a poll loop diffed against the buttons that were already
   * down when the capture armed. Without that baseline, a stick resting on a
   * d-pad direction would bind itself instantly.
   */
  function startListening(action: InputAction): void {
    stopListening();
    listeningFor = action;
    settleUntil = performance.now() + CAPTURE_SETTLE_MS;
    status.textContent = `Press a key or a controller button for “${ACTION_LABELS[action]}”…`;
    render();

    const pad = options.device.padState();
    baselinePadButtons = pad ? [...pad.buttons] : [];
    window.addEventListener('keydown', onCaptureKey, true);

    const waitForPad = (): void => {
      if (listeningFor !== action) return;
      const current = options.device.padState();
      if (current && performance.now() >= settleUntil) {
        const pressed = current.buttons.findIndex((down, index) => down && !baselinePadButtons[index]);
        if (pressed >= 0) {
          finishCapture(action, { device: 'gamepad', pad: current.index, button: pressed });
          return;
        }
      }
      raf = requestAnimationFrame(waitForPad);
    };
    raf = requestAnimationFrame(waitForPad);
  }

  function cancelListening(): void {
    stopListening();
    status.textContent = 'Cancelled.';
    render();
  }

  function render(): void {
    list.replaceChildren();
    for (const action of REBINDABLE_ACTIONS) {
      const bindings = working[action] ?? [];
      const listening = listeningFor === action;
      list.append(h('div', { class: `controls-row ${listening ? 'listening' : ''}`.trim() },
        h('div', { class: 'controls-action', text: ACTION_LABELS[action] }),
        h('div', { class: 'controls-keys' },
          ...bindings.map((binding) => h('button', {
            class: 'controls-chip',
            title: 'Click to remove',
            text: describeBinding(binding),
            on: { click: () => unbind(action, binding) },
          })),
          bindings.length === 0
            ? h('span', { class: 'controls-unbound', text: listening ? 'Listening…' : 'Unbound' })
            : null,
        ),
        h('div', { class: 'controls-row-actions' },
          listening
            ? button('Cancel', { variant: 'ghost', small: true, onClick: cancelListening })
            : button('Rebind', { variant: 'ghost', small: true, onClick: () => startListening(action) }),
        ),
      ));
    }

    /* Directions are shown so the player can see the whole scheme, but they are
       not rebindable here: a character's command list reads them positionally,
       so moving them would silently break its motions. */
    const pads = options.device.padCount();
    list.append(h('p', { class: 'controls-note', text:
      'Movement uses the arrow keys, the left stick or the d-pad. Directions are fixed because a '
      + 'character’s command list reads them by position.'
      + (pads > 0 ? ` ${pads} controller${pads === 1 ? '' : 's'} connected.` : '') }));
  }

  const footer = h('div', { class: 'controls-footer' },
    button('Reset to Game Defaults', {
      variant: 'ghost',
      onClick: () => {
        working = cloneBindings(options.projectDefault);
        if (options.projectId) clearPreference(options.projectId);
        options.onChange(cloneBindings(working));
        status.textContent = 'Reset to the controls this game ships with.';
        render();
      },
    }),
    button('Clear All', {
      variant: 'ghost',
      title: 'Remove every binding, then bind what you want',
      onClick: () => {
        working = emptyBindings();
        commit();
        status.textContent = 'Cleared. Bind at least “Confirm”, or the menu may be unreachable.';
        render();
      },
    }),
    button('Done', { variant: 'primary', onClick: () => modal.close() }),
  );
  modal.body.append(footer);

  render();
  return modal;
}

/**
 * Two bindings that would be the same physical control.
 *
 * Exported for tests, and used by `bind` to keep one control from meaning two
 * actions - the failure mode that makes rebinding appear to do nothing.
 */
export function sameControl(a: Binding, b: Binding): boolean {
  if (a.device !== b.device) return false;
  if (a.device === 'keyboard') return b.device === 'keyboard' && a.code === b.code;
  if (b.device !== 'gamepad') return false;
  if (a.pad !== b.pad) return false;
  if ('button' in a && 'button' in b) return a.button === b.button;
  if ('axis' in a && 'axis' in b) return a.axis === b.axis && a.dir === b.dir;
  return false;
}

/**
 * A one-line summary of the fight controls, for a hint under the fight HUD.
 *
 * Kept next to the screen that changes them so the two cannot disagree about
 * what a control is called.
 */
export function controlsSummary(bindings: Readonly<BindingMap>): string {
  const name = (action: InputAction): string => {
    const list = bindings[action] ?? [];
    return list.length > 0 ? describeBinding(list[0]!) : '—';
  };
  return [
    `Punch ${name('punchLight')}/${name('punchHeavy')}`,
    `Kick ${name('kickLight')}/${name('kickHeavy')}`,
    `Special ${name('specialA')}/${name('specialB')}`,
  ].join('  ·  ');
}

/** Exported for tests: the stored form of a binding map. */
export const serializeForStorage = serializeBindings;
