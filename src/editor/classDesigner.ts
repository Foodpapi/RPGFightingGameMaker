/* =========================================================================
   Class mechanics designer.

   The Classes tab used to be stats and nothing else, which made a class a
   multiplier rather than an identity. This section is where a class gets its
   *language*: the inputs it teaches and the sockets a character fills.

   Two panels, because the split is the whole idea:

     - Mechanics (left) belongs to the class. Pick a motion, pick a button
       family, get a socket like `qcf + punch`.
     - Moves fitted (right) belongs to a character. Each socket gets a state
       and a name, per strength.

   Read together they answer "what does this class do", which is the question a
   maker is actually asking. Changing the left panel changes every character
   that inherits the class; changing the right panel changes one.
   ========================================================================= */

import {
  BUTTON_FAMILIES, BUTTON_LABELS, ButtonFamily, CLASS_PRESETS, ClassMechanic, CharacterMove,
  MotionId, StrengthButton, commandNameFor, motionChoices, presetById,
  presetMechanics, resolveMechanics, uniqueMechanicKey,
} from '../data/mechanics';
import { motionNotation, socketNotation } from '../data/classMoves';
import { ClassDef, Fighter } from '../data/types';
import { h, button, field, iconButton, numberInput, selectInput, textInput, toast } from '../ui';

export interface ClassDesignerServices {
  project: { classes: ClassDef[]; fighters: Fighter[]; actors: { fighterId: string; classId: number; name: string }[] };
  touch(): void;
}

const MOTION_OPTIONS = motionChoices().map((motion) => ({ value: motion.id, label: motion.name }));

/**
 * The character whose moves are being fitted.
 *
 * A class is shared, so the right-hand panel has to say *whose* moves it is
 * editing; without this the panel would either lie (showing nothing) or
 * silently edit the first character in the project.
 */
function charactersFor(services: ClassDesignerServices, cls: ClassDef): Fighter[] {
  const actorFighters = new Set(
    services.project.actors
      .filter((actor) => actor.classId === cls.id)
      .map((actor) => actor.fighterId),
  );
  const owning = services.project.fighters.filter((fighter) => actorFighters.has(fighter.id));
  /* A class can exist before any actor uses it. Showing every fighter then
     lets a maker fit the moves first and cast the class afterwards. */
  return owning.length > 0 ? owning : services.project.fighters;
}

export function classMechanicsSection(services: ClassDesignerServices, cls: ClassDef): HTMLElement {
  const mechanics = cls.mechanics ?? [];
  const host = h('div', { class: 'db-section' });
  const body = h('div');

  const render = (): void => {
    body.replaceChildren();
    if (mechanics.length === 0) {
      body.append(h('p', { class: 'field-hint', text: 'This class teaches no inputs yet. Add a mechanic, or start from a preset.' }));
    }
    mechanics.forEach((mechanic, index) => body.append(mechanicRow(mechanic, index, mechanics, cls, services, render)));
    body.append(h('div', { class: 'inline-row', style: { marginTop: '8px', flexWrap: 'wrap' } },
      button('Add Mechanic', {
        icon: 'plus', small: true, variant: 'subtle',
        onClick: () => {
          const key = uniqueMechanicKey(cls, 'special_punch');
          mechanics.push({
            key,
            name: 'New Mechanic',
            motion: 'qcf',
            button: 'punch',
            variants: 'perStrength',
            note: '',
          });
          cls.mechanics = mechanics;
          services.touch();
          render();
        },
      }),
      ...CLASS_PRESETS.map((preset) => button(`Preset: ${preset.name}`, {
        small: true, variant: 'ghost',
        onClick: () => {
          cls.mechanics = [...mechanics, ...presetMechanics(preset.id)];
          services.touch();
          toast(`${preset.name} mechanics added`, 'success');
          render();
        },
      })),
    ));
  };

  render();
  host.append(
    h('h3', { text: 'Class Mechanics' }),
    h('p', {
      class: 'field-hint',
      text: 'The inputs this class demands. Changing a motion here changes it for every character that inherits the class; which move answers it is set per character below.',
    }),
    body,
  );
  return host;
}

/**
 * The commands a socket installs, for the designer header.
 *
 * Shown per button because that is what the fight engine sees: `QCF + x` and
 * `QCF + y` are separate commands, not one command that inspects the pad. A
 * maker debugging a special that fires on light but not heavy needs both names
 * side by side with the states they route to.
 */
function socketCommands(mechanic: ClassMechanic): string {
  if (mechanic.variants === 'single' || mechanic.button === 'none') return commandNameFor(mechanic);
  return `${commandNameFor(mechanic, 'x').replace(/_x$/, '')}/{x,y,z}`;
}

function mechanicRow(
  mechanic: ClassMechanic,
  index: number,
  mechanics: ClassMechanic[],
  cls: ClassDef,
  services: ClassDesignerServices,
  rerender: () => void,
): HTMLElement {
  const spec = motionChoices().find((motion) => motion.id === mechanic.motion);
  const row = h('div', { class: 'mechanic-row' });

  const name = textInput(mechanic.name, {
    placeholder: 'e.g. Fireball Motion',
    onInput: (value) => {
      mechanic.name = value;
      services.touch();
    },
  });

  const motion = selectInput(mechanic.motion as MotionId, MOTION_OPTIONS, (value) => {
    mechanic.motion = value as MotionId;
    /* Keep the socket key derived from the *shape* of the input, not its
       display name: a key that changes when a maker edits a field would orphan
       every move fitted to it. Only the motion part moves, and only when the
       maker has not renamed the key by hand (it is not editable, so it is
       always ours to update). */
    const buttonPart = mechanic.button === 'none' ? '' : mechanic.button;
    const next = uniqueMechanicKey(cls, `${value}_${buttonPart}`.replace(/[^a-z0-9_]/gi, '_').toLowerCase());
    const previous = mechanic.key;
    if (previous !== next) {
      mechanic.key = next;
      migrateKey(services.project.fighters, previous, next);
    }
    services.touch();
    rerender();
  });

  const family = selectInput(mechanic.button, [
    { value: 'punch', label: 'Punches (x/y/z)' },
    { value: 'kick', label: 'Kicks (a/b/c)' },
    { value: 'none', label: 'No button (hold motion)' },
  ] as { value: ClassMechanic['button']; label: string }[], (value) => {
    mechanic.button = value as ClassMechanic['button'];
    mechanic.variants = value === 'none' ? 'single' : 'perStrength';
    services.touch();
    rerender();
  });

  row.append(
    h('div', { class: 'mechanic-row-head' },
      h('span', { class: 'mechanic-index', text: String(index + 1) }),
      h('span', { class: 'mechanic-notation', text: socketNotation(mechanic) }),
      h('span', { class: 'mechanic-key', text: socketCommands(mechanic) }),
    ),
    h('div', { class: 'form-grid-3' },
      field('Name', name),
      field('Motion', motion),
      field('Buttons', family),
    ),
    h('p', { class: 'field-hint', text: spec?.hint ?? '' }),
    h('div', { class: 'mechanic-row-actions' },
      iconButton('up', 'Move up', () => {
        if (index === 0) return;
        mechanics.splice(index - 1, 0, mechanics.splice(index, 1)[0]);
        services.touch();
        rerender();
      }, { small: true }),
      iconButton('trash', 'Remove mechanic', () => {
        mechanics.splice(index, 1);
        services.touch();
        rerender();
      }, { small: true, danger: true }),
    ),
  );
  return row;
}

/**
 * Re-point fitted moves when a socket's key changes.
 *
 * The key is internal, but it is the *link* between a class and a character's
 * moves. Rebuilding it when the motion changes would otherwise silently orphan
 * every move in the project - the exact failure the key exists to prevent.
 */
function migrateKey(fighters: Fighter[], previous: string, next: string): void {
  for (const fighter of fighters) {
    for (const move of fighter.moves ?? []) {
      if (move.mechanicKey === previous) move.mechanicKey = next;
    }
  }
}

/** The right panel: which state answers each socket, per character. */
export function classMovesSection(services: ClassDesignerServices, cls: ClassDef): HTMLElement {
  const host = h('div', { class: 'db-section' });
  host.append(
    h('h3', { text: 'Moves Fitted by Character' }),
    h('p', {
      class: 'field-hint',
      text: 'A class says which inputs exist. A character says which of its states answers them. Two characters in the same class can fire completely different moves.',
    }),
  );

  const fighters = charactersFor(services, cls);
  if (fighters.length === 0) {
    host.append(h('p', { class: 'field-hint', text: 'No fighters exist yet. Import or build one in the Fight Lab first.' }));
    return host;
  }
  if ((cls.mechanics ?? []).length === 0) {
    host.append(h('p', { class: 'field-hint', text: 'Add a mechanic first - there is nothing to fit a move to.' }));
    return host;
  }

  const select = h('select', { class: 'input' }) as HTMLSelectElement;
  for (const fighter of fighters) {
    select.append(h('option', { value: fighter.id, text: `${fighter.displayName} (${fighter.states.length} states)` }));
  }
  const body = h('div');
  const render = (): void => {
    const fighter = fighters.find((candidate) => candidate.id === select.value) ?? fighters[0];
    body.replaceChildren(moveGrid(services, cls, fighter));
  };
  select.addEventListener('change', render);

  host.append(field('Character', select), body);
  render();
  return host;
}

function moveGrid(services: ClassDesignerServices, cls: ClassDef, fighter: Fighter): HTMLElement {
  const host = h('div');
  const moves = (fighter.moves ??= []);
  const resolved = resolveMechanics(cls, moves);

  for (const entry of resolved) {
    const { mechanic } = entry;
    const row = h('div', { class: 'mechanic-move' });
    const buttons: (StrengthButton | 'any')[] = mechanic.variants === 'single' || mechanic.button === 'none'
      ? ['any']
      : [...BUTTON_FAMILIES[mechanic.button as ButtonFamily]];

    row.append(h('div', { class: 'mechanic-move-head' },
      h('strong', { text: mechanic.name }),
      h('span', { class: 'mechanic-notation', text: socketNotation(mechanic) }),
      entry.missing.length > 0
        ? h('span', { class: 'badge warn', text: `${entry.missing.length} unfitted` })
        : h('span', { class: 'badge accent', text: 'complete' }),
    ));

    for (const strength of buttons) {
      const move = moves.find((candidate) => candidate.mechanicKey === mechanic.key && candidate.button === strength);
      const label = strength === 'any' ? 'Any strength' : BUTTON_LABELS[strength];

      if (!move) {
        /* An unfitted slot shows a Fit button and nothing else. Rendering empty
           name/state boxes that cannot be typed into would look like a broken
           form; the row should read as "this socket is open". */
        row.append(h('div', { class: 'mechanic-move-row unfitted' },
          h('span', { class: 'mechanic-button', text: label }),
          h('span', { class: 'mechanic-unfitted', text: 'No move fitted — this input does nothing yet.' }),
          button('Fit', {
            icon: 'plus', small: true, variant: 'subtle',
            onClick: () => {
              moves.push({
                mechanicKey: mechanic.key,
                button: strength,
                name: mechanic.name,
                state: 0,
                enabled: true,
              });
              services.touch();
              row.replaceWith(moveGrid(services, cls, fighter));
            },
          }),
        ));
        continue;
      }

      const nameInput = textInput(move.name, {
        placeholder: 'Move name',
        onInput: (value) => {
          move.name = value;
          services.touch();
        },
      });
      const stateInput = numberInput(move.state, {
        min: 0,
        onInput: (value) => {
          move.state = value;
          services.touch();
        },
      });
      const enabled = h('input', { type: 'checkbox' }) as HTMLInputElement;
      enabled.checked = move.enabled;
      enabled.addEventListener('change', () => {
        move.enabled = enabled.checked;
        services.touch();
      });

      row.append(h('div', { class: 'mechanic-move-row' },
        h('span', { class: 'mechanic-button', text: label }),
        field('Move', nameInput),
        field('State', stateInput),
        h('label', { class: 'inline-row', style: { gap: '6px', fontSize: '11px' } },
          enabled, h('span', { text: 'On' }),
        ),
        iconButton('trash', 'Unfit move', () => {
          const index = moves.indexOf(move);
          if (index >= 0) moves.splice(index, 1);
          services.touch();
          row.replaceWith(moveGrid(services, cls, fighter));
        }, { small: true, danger: true }),
      ));
      /* A state of 0 means the slot is fitted to nothing. Say so, because the
         move will be skipped at fight time and the only other clue is silence. */
      if (!Number.isFinite(move.state) || move.state <= 0) {
        row.append(h('p', { class: 'field-hint', text: 'Set a state above 0 for this move to fire. States 0 and below are ignored.' }));
      }
    }
    host.append(row);
  }

  const orphaned = moves.filter((move) => !(cls.mechanics ?? []).some((mechanic) => mechanic.key === move.mechanicKey));
  if (orphaned.length > 0) {
    /* Reported, never deleted: a character that changes class keeps its
       authoring so switching back costs nothing. */
    host.append(h('div', { class: 'db-section' },
      h('h3', { text: 'Orphaned Moves' }),
      h('p', { class: 'field-hint', text: 'These moves are fitted to mechanics this class no longer has. They keep their settings and start working again if the mechanic comes back.' }),
      ...orphaned.map((move) => h('div', { class: 'mechanic-move-row' },
        h('span', { class: 'mechanic-notation', text: move.mechanicKey }),
        h('span', { text: move.name || '(unnamed)' }),
        h('span', { class: 'badge', text: `state ${move.state}` }),
        iconButton('trash', 'Delete orphaned move', () => {
          const index = moves.indexOf(move);
          if (index >= 0) moves.splice(index, 1);
          services.touch();
          host.replaceWith(moveGrid(services, cls, fighter));
        }, { small: true, danger: true }),
      )),
    ));
  }

  if (resolved.length === 0) {
    host.append(h('p', { class: 'field-hint', text: 'This class has no mechanics to fit moves to.' }));
  }
  return host;
}

/** A one-line summary for the class list, e.g. `3 mechanics · 4 moves fitted`. */
export function classMechanicsSummary(cls: ClassDef, fighters: Fighter[]): string {
  const mechanics = cls.mechanics ?? [];
  if (mechanics.length === 0) return 'No mechanics';
  const fitted = fighters.reduce((sum, fighter) => sum
    + (fighter.moves ?? []).filter((move) => mechanics.some((mechanic) => mechanic.key === move.mechanicKey)).length, 0);
  const motions = mechanics.map((mechanic) => motionNotation(mechanic.motion)).join(' · ');
  return `${mechanics.length} mechanic${mechanics.length === 1 ? '' : 's'} · ${fitted} move${fitted === 1 ? '' : 's'} fitted — ${motions}`;
}

/** Preset names, for the class creation dialog. */
export function presetOptions(): { value: string; label: string; description: string }[] {
  return CLASS_PRESETS.map((preset) => ({ value: preset.id, label: preset.name, description: preset.description }));
}

export type { CharacterMove };
export { presetById };
