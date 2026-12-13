/* =========================================================================
   Installing a class's mechanics onto a fighter.

   A class owns the inputs; the character owns the states. This module is the
   join between them, and it is deliberately small: it produces a *new* fighter
   record whose `commands` and state -1 gain the moves the character fitted to
   its class, leaving every original command, state and controller untouched.

   Two things make this safe to do on imported characters:

   1. The command names are namespaced (`class_<key>_<button>`), so a move
      installed here can never shadow the character's own `QCF_x`.
   2. Nothing is deleted. A MUGEN character keeps its entire authored movelist,
      and a native character keeps its own commands, so a class *adds* a layer
      rather than replacing one.

   The result is a plain `Fighter`, which means the fight engine, the AI motion
   planner and the fight lab need no knowledge of classes at all: they keep
   working with the same record they always did.
   ========================================================================= */

import type {
  ClassDef, Fighter, FighterCommand, FighterState, StateController,
} from './types';
import type { CharacterMove, ClassMechanic } from './mechanics';
import { commandFor, commandNameFor, motionSpec } from './mechanics';

/** A command and the state it starts, as one installable unit. */
export interface InstalledMove {
  /** The class socket this fills, so callers can report gaps. */
  mechanicKey: string;
  /** Display name, e.g. "Kung Fu Palm". */
  name: string;
  /** Which strength this variant answers, for the movelist. */
  button: CharacterMove['button'];
  /** The state the command starts. */
  state: number;
  /** The command, ready for `Fighter.commands`. */
  command: FighterCommand;
}

/**
 * Everything a class + character pair installs, in a stable order.
 *
 * Motion and button come from the class; the state comes from the character.
 * A move is skipped when either side is missing, so a half-authored character
 * never gains a command that starts state 0 - which would look like a move that
 * fires and does nothing.
 */
export function installedMoves(cls: ClassDef | undefined, moves: CharacterMove[] | undefined): InstalledMove[] {
  if (!cls?.mechanics || !moves) return [];
  const out: InstalledMove[] = [];
  for (const mechanic of cls.mechanics) {
    for (const move of moves) {
      if (!move.enabled || move.mechanicKey !== mechanic.key) continue;
      if (!Number.isFinite(move.state) || move.state <= 0) continue;
      const command = commandFor(move, mechanic);
      if (!command) continue;
      out.push({
        mechanicKey: mechanic.key,
        name: move.name || mechanic.name,
        button: move.button,
        state: move.state,
        command,
      });
    }
  }
  return out;
}

/** One `ChangeState` per installed move, routed on its own namespaced command. */
function routingControllers(moves: InstalledMove[]): StateController[] {
  return moves.map((move) => ({
    type: 'ChangeState',
    params: [{ key: 'value', value: String(move.state) }],
    triggerAll: ['ctrl', 'statetype != A'],
    triggers: [`command = "${move.command.name}"`],
  }));
}

/** A blank state -1, for fighters assembled without one (native, hand-built). */
function commandState(controllers: StateController[]): FighterState {
  return {
    id: -1,
    name: 'Commands',
    type: 'S',
    moveType: 'I',
    physics: 'N',
    anim: 0,
    ctrl: false,
    controllers,
  };
}

/**
 * Does this fighter already answer its class's inputs?
 *
 * Used to keep `applyClass` idempotent, which matters because it is called on
 * every duel: installing the same command twice would double every routing
 * controller and make a single button press start two states.
 */
function alreadyInstalled(fighter: Fighter, moves: InstalledMove[]): boolean {
  const names = new Set(fighter.commands.map((command) => command.name));
  return moves.every((move) => names.has(move.command.name));
}

/**
 * Apply a class to a fighter, returning a new record.
 *
 * Returns the fighter unchanged when there is nothing to install or the work is
 * already done, so callers can use this unconditionally on every fight.
 */
export function applyClass(fighter: Fighter, cls: ClassDef | undefined): Fighter {
  const moves = installedMoves(cls, fighter.moves);
  if (moves.length === 0) return fighter;

  const missing = moves.filter((move) => !fighter.commands.some((command) => command.name === move.command.name));
  if (missing.length === 0) return fighter;

  /* Prepended, not appended: a completed motion is a deliberate input and must
     outrank the plain button press that shares its key. Appending put the class
     move after a character's own `x -> jab` controller, so the jab ran first and
     the special never fired - the motion was matched, then discarded. This is
     the same ordering MUGEN characters use: specials above normals in state -1.
     Nothing is removed, so the normals still fire whenever no motion completed. */
  const controllers = routingControllers(missing);
  const states = [...fighter.states];
  const index = states.findIndex((state) => state.id === -1);
  if (index >= 0) {
    states[index] = { ...states[index], controllers: [...controllers, ...states[index].controllers] };
  } else {
    /* The runtime always evaluates state -1, so creating it here is what lets a
       class work on a character that never authored a command router. */
    states.push(commandState(controllers));
  }

  return {
    ...fighter,
    commands: [...fighter.commands, ...missing.map((move) => move.command)],
    states,
  };
}

/**
 * A human-readable movelist for a fighter's class moves.
 *
 * Shown in the editor and in battle preparation, so a maker can see what the
 * class actually installed without opening the raw command table.
 */
export function classMovelist(cls: ClassDef | undefined, moves: CharacterMove[] | undefined): string[] {
  return installedMoves(cls, moves).map((move) => {
    const notation = motionNotation(move.command.motion);
    return `${move.name}: ${notation}`;
  });
}

/**
 * Drop MUGEN's prefix decoration from a motion token.
 *
 * The three prefixes stack and interleave with their arguments, which is why
 * this is one pass rather than a few replaces: `~20$B` is "hold the transition
 * marker, a twenty-tick charge, and a hold" all on one token. A charge count
 * always sits inside the prefix run, never after a direction, so stripping
 * prefix characters and digits from the front is enough and cannot eat part of
 * a key such as `df`.
 */
function stripPrefix(token: string): string {
  return token.trim().replace(/^[~\$\/<>*^0-9]+/, '');
}

/** `↓ ↘ → + Punch`-style notation, for the movelist and the class designer. */
export function motionNotation(motion: string): string {
  const arrows: Record<string, string> = {
    U: '↑', D: '↓', F: '→', B: '←', UF: '↗', UB: '↖', DF: '↘', DB: '↙', N: '·',
  };
  return motion
    .split(',')
    .map((token) => token.trim())
    .map(stripPrefix)
    .filter(Boolean)
    .map((token) => {
      if (arrows[token]) return arrows[token];
      /* Anything left is a direction the arrow table does not cover (`UL`,
         `DR`). Show it as written rather than dropping it, so the notation
         reads as incomplete rather than wrong. */
      if (/^[a-z]$/.test(token)) return token.toUpperCase();
      return token;
    })
    .join(' ');
}

/** The shortest notation for a socket, for the class designer list. */
export function socketNotation(mechanic: ClassMechanic): string {
  const spec = motionSpec(mechanic.motion);
  if (!spec) return '';
  const parts = spec.tokens.map(stripPrefix);
  const family = mechanic.button === 'punch' ? 'P' : mechanic.button === 'kick' ? 'K' : '';
  return [...parts, family].filter(Boolean).join(' ');
}
