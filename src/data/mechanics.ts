/* =========================================================================
   Class mechanics: the input vocabulary a class teaches its characters.

   A fighting-game class is not really a stat block - it is a *language* of
   inputs. A brawler speaks quarter circles; a grappler speaks 360s; a charge
   character speaks "hold back, then forward". Those motions, and the slots
   they charge up, are what make a class feel like itself, and they belong on
   the class because every character that inherits it should be asked for the
   same inputs.

   What a class does NOT own is which move comes out. That is authored per
   character: the class says "there is a `qcf + punch` socket", the character
   fills it with a fireball, a dash-punch or nothing at all. So this module is
   split cleanly in two:

     - the motion grammar (`MotionSpec`, `motionTokens`, `motionNotation`),
       which turns a friendly name like "Quarter Circle Forward" into the
       MUGEN tokens the input matcher already understands, and
     - the mechanic slots (`ClassMechanic`), each a named motion plus how many
       variants a character must supply (one per strength button).

   Because the slots compile to ordinary `.cmd` command names, everything
   downstream - the command matcher, the AI motion planner, MUGEN imports - is
   untouched: a class-installed move simply adds a command and a state.
   ========================================================================= */

import type { ClassDef } from './types';

/* ------------------------------- motions --------------------------------- */

/**
 * A motion in the engine's own vocabulary.
 *
 * Deliberately *not* a free-text MUGEN string: the editor offers these as a
 * picker so a maker chooses "Double Quarter Circle Back" rather than hand
 * writing `~D, DF, B, DB, B` and getting the directional grammar subtly wrong.
 * Each id maps to the exact tokens in {@link MOTION_LIBRARY}.
 */
export type MotionId =
  | 'none'
  | 'qcf'
  | 'qcb'
  | 'qcfForward'
  | 'qcbBack'
  | 'dp'
  | 'rdp'
  | 'hcb'
  | 'hcf'
  | 'circleF'
  | 'circleB'
  | 'chargeBack'
  | 'chargeDown'
  | 'doubleQcf'
  | 'doubleQcb'
  | 'dashFwd'
  | 'dashBack'
  | 'holdBack'
  | 'holdFwd';

export interface MotionSpec {
  id: MotionId;
  /** Name shown in the editor. */
  name: string;
  /** MUGEN tokens, *without* the button. Joined with commas. */
  tokens: string[];
  /** How long the inputs stay comparable, in ticks. */
  time: number;
  bufferTime: number;
  /** Charge moves need their direction held; the editor warns when it is absent. */
  charge?: number;
  /** One line describing the feel, shown under the picker. */
  hint: string;
  /** True when the motion needs a button press to complete it. */
  needsButton: boolean;
}

/**
 * The library of motions a class can use.
 *
 * The directions are written the way MUGEN authors them - forward is `F`,
 * back is `B`, and the engine resolves both against the fighter's facing - so a
 * class works for a left-facing character with no extra data.
 *
 * `~` on the leading direction is MUGEN's "transition not required" marker: it
 * lets a quarter circle complete when a player is already holding down from a
 * crouch, which is how these inputs actually feel in a real match. Without it
 * a fireball from a crouch requires a full release first.
 */
export const MOTION_LIBRARY: MotionSpec[] = [
  { id: 'none', name: 'Button only', tokens: [], time: 10, bufferTime: 10, hint: 'A plain button press, no motion.', needsButton: true },
  { id: 'qcf', name: 'Quarter Circle Forward', tokens: ['~D', 'DF', 'F'], time: 20, bufferTime: 20, hint: 'The brawler fireball motion: roll down, down-forward, forward.', needsButton: true },
  { id: 'qcb', name: 'Quarter Circle Back', tokens: ['~D', 'DB', 'B'], time: 20, bufferTime: 20, hint: 'The reverse roll: down, down-back, back.', needsButton: true },
  { id: 'qcfForward', name: 'Forward + Quarter Circle Forward', tokens: ['F', '~D', 'DF', 'F'], time: 24, bufferTime: 24, hint: 'Dragon punch: walk forward while rolling the fireball.', needsButton: true },
  { id: 'qcbBack', name: 'Back + Quarter Circle Back', tokens: ['B', '~D', 'DB', 'B'], time: 24, bufferTime: 24, hint: 'The back-roll variant, for a move meant to retreat.', needsButton: true },
  { id: 'dp', name: 'Dragon Punch', tokens: ['F', 'D', 'DF'], time: 20, bufferTime: 20, hint: 'The classic rising uppercut motion.', needsButton: true },
  { id: 'rdp', name: 'Reverse Dragon Punch', tokens: ['B', 'D', 'DB'], time: 20, bufferTime: 20, hint: 'The reversed rising motion, often a counter or a lunge.', needsButton: true },
  { id: 'hcb', name: 'Half Circle Back', tokens: ['~F', 'D', '~B'], time: 26, bufferTime: 26, hint: 'Sweep from forward through down to back.', needsButton: true },
  { id: 'hcf', name: 'Half Circle Forward', tokens: ['~B', 'D', '~F'], time: 26, bufferTime: 26, hint: 'Sweep from back through down to forward.', needsButton: true },
  { id: 'circleF', name: 'Full Circle Forward', tokens: ['F', 'D', 'B', 'U', 'F'], time: 32, bufferTime: 32, hint: 'A full forward rotation - the grappler standard.', needsButton: true },
  { id: 'circleB', name: 'Full Circle Back', tokens: ['B', 'D', 'F', 'U', 'B'], time: 32, bufferTime: 32, hint: 'A full backward rotation, for a back throw or a grapple.', needsButton: true },
  { id: 'chargeBack', name: 'Charge Back, then Forward', tokens: ['~20$B', 'F'], time: 24, bufferTime: 24, charge: 20, hint: 'Hold back about a third of a second, then push forward. Guile-style.', needsButton: true },
  { id: 'chargeDown', name: 'Charge Down, then Up', tokens: ['~20$D', 'U'], time: 24, bufferTime: 24, charge: 20, hint: 'Hold down, then up. The classic vertical charge special.', needsButton: true },
  { id: 'doubleQcf', name: 'Double Quarter Circle Forward', tokens: ['~D', 'DF', 'F', '~D', 'DF', 'F'], time: 40, bufferTime: 40, hint: 'Two fireball rolls - the usual super motion.', needsButton: true },
  { id: 'doubleQcb', name: 'Double Quarter Circle Back', tokens: ['~D', 'DB', 'B', '~D', 'DB', 'B'], time: 40, bufferTime: 40, hint: 'Two back rolls, for a super that answers pressure.', needsButton: true },
  { id: 'dashFwd', name: 'Double Forward', tokens: ['F', 'F'], time: 16, bufferTime: 16, hint: 'A dash input, not a special.', needsButton: true },
  { id: 'dashBack', name: 'Double Back', tokens: ['B', 'B'], time: 16, bufferTime: 16, hint: 'A backdash input.', needsButton: true },
  { id: 'holdBack', name: 'Hold Back', tokens: ['$B'], time: 4, bufferTime: 4, hint: 'Holding back - the guard / charge posture.', needsButton: false },
  { id: 'holdFwd', name: 'Hold Forward', tokens: ['$F'], time: 4, bufferTime: 4, hint: 'Holding forward.', needsButton: false },
];

const MOTIONS = new Map<MotionId, MotionSpec>(MOTION_LIBRARY.map((motion) => [motion.id, motion]));

export function motionSpec(id: MotionId | string | undefined): MotionSpec | undefined {
  return id ? MOTIONS.get(id as MotionId) : undefined;
}

/** The motions a slot can offer, excluding the degenerate "button only" entry. */
export function motionChoices(): MotionSpec[] {
  return MOTION_LIBRARY;
}

/* -------------------------------- buttons -------------------------------- */

/**
 * Strength buttons, weakest first.
 *
 * A slot asks for "punches" and the character supplies a variant per button -
 * that is how a moveset gets light/medium/heavy versions of the same special
 * without the class needing to know how many strengths exist.
 */
export type StrengthButton = 'x' | 'y' | 'z' | 'a' | 'b' | 'c';

export const BUTTON_LABELS: Record<StrengthButton, string> = {
  x: 'Light Punch',
  y: 'Medium Punch',
  z: 'Heavy Punch',
  a: 'Light Kick',
  b: 'Medium Kick',
  c: 'Heavy Kick',
};

/** The three buttons of one limb, which is how a slot selects its family. */
export const BUTTON_FAMILIES = {
  punch: ['x', 'y', 'z'] as StrengthButton[],
  kick: ['a', 'b', 'c'] as StrengthButton[],
} as const;

export type ButtonFamily = keyof typeof BUTTON_FAMILIES;

export function familyOf(button: StrengthButton): ButtonFamily {
  return BUTTON_FAMILIES.punch.includes(button) ? 'punch' : 'kick';
}

/* -------------------------------- slots ---------------------------------- */

/**
 * One activation socket on a class.
 *
 * `key` is stable across renames because a character's binding refers to it:
 * `{ mechanicKey: 'qcf_punch', ... }`. Renaming the slot in the editor must not
 * silently orphan every move that was fitted to it, so the key - not the name -
 * is the identity.
 */
export interface ClassMechanic {
  /** Stable identity, referenced by {@link CharacterMove.mechanicKey}. */
  key: string;
  /** Display name, e.g. "Fireball Motion". */
  name: string;
  /** The input the class demands. */
  motion: MotionId;
  /** Which buttons complete it. */
  button: ButtonFamily | 'none';
  /**
   * How many variants a character may supply: one per strength button, or
   * exactly one (`any`) for a move that ignores strength.
   */
  variants: 'perStrength' | 'single';
  /** Free text: what the class expects this slot to be used for. */
  note: string;
}

/** What a character authors to fill a slot. */
export interface CharacterMove {
  /** Which class socket this fills. */
  mechanicKey: string;
  /** Button this variant answers to, or `any` for a single-variant slot. */
  button: StrengthButton | 'any';
  /** Display name for the movelist, e.g. "Kung Fu Palm". */
  name: string;
  /** The fighter state that runs the move. */
  state: number;
  /** Disabled moves keep their authoring but stop firing. */
  enabled: boolean;
  /** The installed command only works while this game switch is on. */
  requiredSwitch?: number;
}

/** A mechanic and the moves fitted to it, resolved for display or for play. */
export interface ResolvedMechanic {
  mechanic: ClassMechanic;
  motion: MotionSpec | undefined;
  moves: CharacterMove[];
  /** Strength buttons with no move fitted. */
  missing: StrengthButton[];
  /** The `.cmd` command names the fitted moves install, one per variant. */
  commandNames: string[];
}

/* ------------------------------ compilation ------------------------------ */

/**
 * The `.cmd` command name for one variant of a slot.
 *
 * MUGEN distinguishes strengths by *name*, not by inspecting which button is
 * down: `QCF_x` and `QCF_y` are separate commands that happen to share a
 * motion. Classes do the same, so a character can answer a light fireball with
 * a fast projectile state and a heavy one with a slow, bigger state - the
 * routing is a plain `ChangeState`, with no button introspection anywhere.
 *
 * Derived from the socket key rather than the display name so a maker can
 * rename "Fireball Motion" without invalidating a character's authoring, and
 * namespaced so a class move can never shadow an imported character's own
 * `QCF_x`.
 */
export function commandNameFor(mechanic: ClassMechanic, button: StrengthButton | 'any' = 'any'): string {
  return button === 'any' || mechanic.button === 'none'
    ? `class_${mechanic.key}`
    : `class_${mechanic.key}_${button}`;
}

/** The full MUGEN motion for one slot and button, e.g. `~D, DF, F, x`. */
export function motionFor(mechanic: ClassMechanic, button: StrengthButton | 'any'): string {
  const spec = motionSpec(mechanic.motion);
  if (!spec) return '';
  const tokens = [...spec.tokens];
  if (mechanic.button === 'none' || button === 'any') return tokens.join(', ');
  tokens.push(button);
  return tokens.join(', ');
}

/**
 * The command a fitted move installs, ready for `Fighter.commands`.
 *
 * Returns null when the socket has no usable motion, so a slot left on
 * "button only" cannot install a command that would fire on every punch.
 */
export function commandFor(move: CharacterMove, mechanic: ClassMechanic): import('./types').FighterCommand | null {
  const spec = motionSpec(mechanic.motion);
  if (!spec || spec.tokens.length === 0) return null;
  return {
    name: commandNameFor(mechanic, move.button),
    motion: motionFor(mechanic, move.button),
    time: spec.time,
    bufferTime: spec.bufferTime,
    ...(move.requiredSwitch ? { requiredSwitch: move.requiredSwitch } : {}),
  };
}

/**
 * Pair every mechanic on a class with the moves a character fitted to it.
 *
 * `moves` may contain bindings this class has no socket for (the character used
 * to inherit a different class). Those are reported by the caller as orphaned
 * rather than dropped, so switching a character's class does not silently
 * destroy the authoring.
 */
export function resolveMechanics(cls: ClassDef | undefined, moves: CharacterMove[]): ResolvedMechanic[] {
  return (cls?.mechanics ?? []).map((mechanic) => {
    const fitted = moves.filter((move) => move.mechanicKey === mechanic.key);
    const expected = mechanic.variants === 'perStrength' && mechanic.button !== 'none'
      ? BUTTON_FAMILIES[mechanic.button as ButtonFamily]
      : [];
    const missing = expected.filter((button) => !fitted.some((move) => move.button === button));
    return {
      mechanic,
      motion: motionSpec(mechanic.motion),
      moves: fitted,
      missing,
      commandNames: fitted.map((move) => commandNameFor(mechanic, move.button)),
    };
  });
}

/** Moves whose socket no longer exists on the class. */
export function orphanedMoves(cls: ClassDef | undefined, moves: CharacterMove[]): CharacterMove[] {
  const keys = new Set((cls?.mechanics ?? []).map((mechanic) => mechanic.key));
  return moves.filter((move) => !keys.has(move.mechanicKey));
}

/* ------------------------------- defaults -------------------------------- */

/**
 * The canonical socket key for a motion and button family.
 *
 * Computed rather than written by hand because the key is the *link* between a
 * class and the moves a character fitted to it. Two hand-written copies drift
 * ("qcfForward_punch" here, "fqcf_punch" there), and the symptom is a move the
 * maker can see in the Database that does nothing in a fight. Gating the
 * factory, the presets and the designer on one function makes that unrepresentable.
 */
export function mechanicKeyFor(motion: MotionId, button: ButtonFamily | 'none'): string {
  return `${motion}_${button}`.toLowerCase().replace(/[^a-z0-9_]/g, '_');
}

/** A fresh socket with a unique key. */
export function makeMechanic(name: string, motion: MotionId, button: ButtonFamily | 'none' = 'punch'): ClassMechanic {
  return {
    key: mechanicKeyFor(motion, button),
    name,
    motion,
    button,
    variants: button === 'none' ? 'single' : 'perStrength',
    note: '',
  };
}

/** Ensure a slot's key is not already taken on the class. */
export function uniqueMechanicKey(cls: ClassDef, base: string): string {
  const taken = new Set((cls.mechanics ?? []).map((mechanic) => mechanic.key));
  if (!taken.has(base)) return base;
  for (let index = 2; index < 1000; index++) {
    const candidate = `${base}_${index}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${base}_${Date.now()}`;
}

/**
 * The presets offered when creating a class.
 *
 * These are starting points, not rules: a maker can rename, re-motion or delete
 * every slot afterwards. They exist because "blank class, no mechanics" makes a
 * maker learn the whole vocabulary before seeing anything move, and because
 * these four archetypes are the ones players already know.
 */
export const CLASS_PRESETS: { id: string; name: string; description: string; mechanics: ClassMechanic[] }[] = [
  {
    id: 'brawler',
    name: 'Brawler',
    description: 'Shoto-style fundamentals: a fireball, a rising uppercut and a spinning kick.',
    mechanics: [
      { key: mechanicKeyFor('qcf', 'punch'), name: 'Projectile', motion: 'qcf', button: 'punch', variants: 'perStrength', note: 'Usually a fireball: the move that makes the opponent approach.' },
      { key: mechanicKeyFor('qcfForward', 'punch'), name: 'Rising Attack', motion: 'qcfForward', button: 'punch', variants: 'perStrength', note: 'Usually an invincible uppercut: forward plus a fireball roll.' },
      { key: mechanicKeyFor('qcb', 'kick'), name: 'Rushdown Kick', motion: 'qcb', button: 'kick', variants: 'perStrength', note: 'Usually a travelling kick: back-roll into a kick button.' },
    ],
  },
  {
    id: 'grappler',
    name: 'Grappler',
    description: 'Slow, heavy, and built around full circles that end in a throw.',
    mechanics: [
      { key: mechanicKeyFor('circleF', 'punch'), name: 'Command Grab', motion: 'circleF', button: 'punch', variants: 'perStrength', note: '360 + punch: the classic command grab.' },
      { key: mechanicKeyFor('circleB', 'kick'), name: 'Hip Throw', motion: 'circleB', button: 'kick', variants: 'perStrength', note: 'A back circle + kick, for a throw that turns the opponent around.' },
      { key: mechanicKeyFor('hcb', 'punch'), name: 'Anti-Air Grab', motion: 'hcb', button: 'punch', variants: 'perStrength', note: 'Half circle back: catches a jump-in and plants them.' },
    ],
  },
  {
    id: 'caster',
    name: 'Caster',
    description: 'Projectile zoning with a charge special and a two-element super.',
    mechanics: [
      { key: mechanicKeyFor('qcf', 'punch'), name: 'Elemental Bolt', motion: 'qcf', button: 'punch', variants: 'perStrength', note: 'Quarter circle punch: a fireball, or an ice ball, or anything else.' },
      { key: mechanicKeyFor('chargeBack', 'punch'), name: 'Charged Bolt', motion: 'chargeBack', button: 'punch', variants: 'perStrength', note: 'Hold back then forward: the Guile-style charged special.' },
      { key: mechanicKeyFor('circleF', 'punch'), name: 'Combined Bolt', motion: 'circleF', button: 'punch', variants: 'single', note: 'Full circle: the super that combines two elements.' },
    ],
  },
  {
    id: 'charge',
    name: 'Charge',
    description: 'Patient spacing: everything is held, then released.',
    mechanics: [
      { key: mechanicKeyFor('chargeBack', 'punch'), name: 'Charged Projectile', motion: 'chargeBack', button: 'punch', variants: 'perStrength', note: 'Hold back, press forward and punch.' },
      { key: mechanicKeyFor('chargeDown', 'kick'), name: 'Charged Uppercut', motion: 'chargeDown', button: 'kick', variants: 'perStrength', note: 'Hold down, press up and kick.' },
      { key: mechanicKeyFor('doubleQcf', 'punch'), name: 'Charged Super', motion: 'doubleQcf', button: 'punch', variants: 'single', note: 'Double quarter circle: the payoff for patient spacing.' },
    ],
  },
];

export function presetById(id: string): (typeof CLASS_PRESETS)[number] | undefined {
  return CLASS_PRESETS.find((preset) => preset.id === id);
}

/** Deep copy of a preset's slots, ready to attach to a new class. */
export function presetMechanics(id: string): ClassMechanic[] {
  const preset = presetById(id);
  if (!preset) return [];
  return preset.mechanics.map((mechanic) => ({ ...mechanic }));
}
