/* data/common1.cns: the states a MUGEN character does not ship.

   Every MUGEN character leaves the same chunk of its state table to the engine:
   standing, walking, jumping, landing, running, guarding, the whole get-hit
   chain, the get-up and recovery moves. The file that supplies them,
   `data/common1.cns`, ships with the engine and not with the character folder,
   which is why a character's own `.cns` looks incomplete.

   This module is that file, transcribed. It is the single source of truth for
   the numbers, so `runtime.ts` (which must know them to drive physics) and
   `cns.ts` (which must supply the fallback states) cannot drift apart. They
   had: the engine called 130 "Low Guard" and 140 "Air Guard" and used 150 for
   the victory pose, while common1.cns has 130 = stand guard, 131 = crouch
   guard, 132 = air guard, 140 = guard end and 150 = the *guard hit* shake. A
   character that overrides 130 to crouch-guard, or that reads 150 in a
   trigger, was reading the wrong state.

   Reference: Ikemen-GO `data/common1.cns.zss` (998 lines). Where this table and
   that file disagree, that file is right. */

import { FighterState } from '../../data/types';
import { withCommonControllers } from './commonControllers';

/**
 * States the engine drives itself, frame by frame, from live input or from the
 * hit state machine. They get no controller body: two owners for one transition
 * is how the get-hit chain silently lost its knockback velocity.
 *
 *  - 10/11/12, 20/21  movement (`handleEngineMovement`)
 *  - 40/50/52         the jump arc (velocity is the engine's to own)
 *  - 100/101/105      run and hop (`handleRunMovement`)
 *  - 120..155         the guard chain (`advanceGuard`)
 *  - 5xxx             the get-hit timeline (`advanceGetHit`), except the
 *                     animations, which are pure cosmetic state logic and are
 *                     transcribed in `commonControllers.ts`
 */
const ENGINE_DRIVEN = new Set([
  0, 10, 11, 12, 20, 21, 40, 50, 51, 52,
  100, 101, 105, 106,
  120, 130, 131, 132, 140, 150, 151, 152, 153, 154, 155,
  5000, 5010, 5020, 5040, 5050, 5100, 5110, 5120, 5200, 5201, 5210, 5900,
]);

/** The five get-hit shake states, one per stance. */
export const HIT_SHAKE_STATES = [5000, 5010, 5020, 5070, 5080] as const;

/** Where a shake state goes once `hitShakeOver`. */
export const HIT_SHAKE_NEXT: Record<number, number> = {
  5000: 5001, // stand -> knocked back
  5010: 5011, // crouch -> knocked back
  5020: 5030, // air -> knocked away
  5070: 5071, // tripped -> knocked away
  5080: 5081, // downed -> knocked back along the floor
};

/** The stance a get-hit shake state belongs to. */
export function shakeForStance(statetype: string): number {
  if (statetype === 'C') return 5010;
  if (statetype === 'A') return 5020;
  return 5000;
}

/** `5000 -> 5001 -> 5005`; the "knocked back" state for a shake state. */
export function knockedBackFor(shake: number): number {
  return HIT_SHAKE_NEXT[shake] ?? 5001;
}

/**
 * The animation a get-hit state should show.
 *
 * common1.cns computes it from `GetHitVar(animType)`, the attack's "light /
 * medium / hard / back / up" class:
 *
 *   animType 4 or 5   -> 5051 + (animType - 4)   if the character has it
 *   animType 3 or 5   -> 5030
 *   otherwise         -> baseAnim + animType
 *
 * `baseAnim` is the state's own authored animation (5000 stand, 5010 crouch,
 * 5015/5016 the crouch variants) - only the knocked-back states 5001/5011 add
 * their own offset of 5 (`5005 + groundType) * 10`).
 */
export function getHitAnim(baseAnim: number, animType: number, hasAnim: (id: number) => boolean): number {
  if ((animType === 4 || animType === 5) && hasAnim(5051 + animType - 4)) return 5051 + animType - 4;
  if (animType === 3 || animType === 5) return 5030;
  return baseAnim + animType;
}

/** `IkSys_GuardShaking`: the guard-hit shake animation for a stance. */
export function guardHitAnim(statetype: string, command: string | null, hasAnim: (id: number) => boolean): { state: number; anim: number } {
  const crouching = (command ?? '').toLowerCase() === 'holddown';
  if (statetype === 'A') return { state: 154, anim: hasAnim(152) ? 152 : 152 };
  if (crouching || statetype === 'C') return { state: 152, anim: hasAnim(151) ? 151 : 151 };
  return { state: 150, anim: hasAnim(150) ? 150 : 150 };
}

/**
 * Health below which common1.cns (MUGEN 1.0) switches the stand/crouch
 * animation to the "low health" variant: `1700` action while standing, `1750`
 * while crouching. KFM ships neither, so the check is opt-in via `hasAnim`.
 */
export const LOW_HEALTH = 0;

export interface CommonStateOptions {
  /** Animation ids the character actually ships, for MUGEN's `selfAnimExist` checks. */
  hasAnim: (id: number) => boolean;
}

/**
 * The full common1.cns state table. Order follows the file so it reads like it.
 *
 * Animation ids follow the file exactly. Where a character lacks the authored
 * animation the engine draws animation 0 rather than nothing, so a state can
 * never leave a fighter blank - that was a real bug once (see CONTEXXT_LOG).
 */
export function commonStates({ hasAnim }: CommonStateOptions): FighterState[] {
  const anim = (preferred: number, ...fallbacks: number[]): number => {
    if (hasAnim(preferred)) return preferred;
    for (const fallback of fallbacks) if (hasAnim(fallback)) return fallback;
    return preferred;
  };
  const state = (
    id: number,
    name: string,
    type: FighterState['type'],
    moveType: FighterState['moveType'],
    physics: FighterState['physics'],
    animId: number,
    ctrl: boolean,
    extra: Partial<FighterState> = {},
  ): FighterState => ({ id, name, type, moveType, physics, anim: animId, ctrl, controllers: [], ...extra });

  const states: FighterState[] = [
    /* ------------------------------- ground ------------------------------- */
    state(0, 'Stand', 'S', 'I', 'S', anim(0), true),
    state(10, 'Stand to Crouch', 'C', 'I', 'C', anim(10), true),
    state(11, 'Crouch', 'C', 'I', 'C', anim(11, 10), true),
    state(12, 'Crouch to Stand', 'S', 'I', 'S', anim(12, 0), true),
    state(20, 'Walk', 'S', 'I', 'S', anim(20), true),
    state(21, 'Walk Back', 'S', 'I', 'S', anim(21, 20), true),

    /* -------------------------------- jump -------------------------------- */
    // 40 is the *start*, and 50 is the airborne state - not the landing. The
    // landing is 52 with animation 47, which many characters ship but few
    // engines use.
    state(40, 'Jump Start', 'S', 'I', 'S', anim(40), false, { faceP2: true, sprPriority: 1 }),
    state(45, 'Air Jump Start', 'A', 'I', 'N', anim(44, 41), false),
    state(50, 'Jump Up', 'A', 'I', 'A', anim(41), false),
    state(51, 'Jump Down', 'A', 'I', 'A', anim(41), false),
    state(52, 'Jump Land', 'S', 'I', 'S', anim(47, 0), false),

    /* --------------------------------- run -------------------------------- */
    state(100, 'Run Forward', 'S', 'I', 'S', anim(100), false, { sprPriority: 1 }),
    state(105, 'Hop Backwards', 'A', 'I', 'A', anim(105, 47), false, { sprPriority: 1 }),
    state(106, 'Hop Backwards Land', 'S', 'I', 'S', anim(47, 0), false),
    state(110, 'Run Up (deprecated)', 'S', 'I', 'N', anim(0), false),
    state(115, 'Run Down (deprecated)', 'S', 'I', 'N', anim(0), false),

    /* -------------------------------- guard ------------------------------- */
    // 120 is the guard *start*, which picks the stance from the current state
    // type (120 + C + A*2) and hands off to 130/131/132. 140 is the guard
    // *end*, not an air guard.
    state(120, 'Guard Start', 'S', 'I', 'S', anim(120, 130, 0), false),
    state(130, 'Stand Guard', 'S', 'I', 'S', anim(130, 120, 0), false),
    state(131, 'Crouch Guard', 'C', 'I', 'C', anim(131, 130, 0), false),
    state(132, 'Air Guard', 'A', 'I', 'N', anim(132, 130, 0), false),
    state(140, 'Guard End', 'S', 'I', 'S', anim(140, 130, 0), true),

    /* ----------------------------- guard hit ------------------------------ */
    // 150/152/154 shake, then 151/153/155 are the knock-back. The old engine
    // used 150 for the victory pose, so a blocking KFM played his win animation.
    state(150, 'Stand Guard Hit', 'S', 'H', 'N', anim(150, 130, 0), false),
    state(151, 'Stand Guard Knockback', 'S', 'H', 'S', anim(150, 130, 0), false),
    state(152, 'Crouch Guard Hit', 'C', 'H', 'N', anim(151, 131, 0), false),
    state(153, 'Crouch Guard Knockback', 'C', 'H', 'C', anim(151, 131, 0), false),
    state(154, 'Air Guard Hit', 'A', 'H', 'N', anim(152, 132, 0), false),
    state(155, 'Air Guard Knockback', 'A', 'H', 'N', anim(152, 132, 0), false),

    /* ----------------------------- round result --------------------------- */
    state(170, 'Lose', 'S', 'I', 'S', anim(170, 0), false),
    state(175, 'Draw Game', 'S', 'I', 'S', anim(175, 0), false),
    state(190, 'Pre-intro', 'S', 'I', 'S', anim(190, 0), false),
    state(191, 'Intro', 'S', 'I', 'S', anim(191, 190, 0), false),

    /* ------------------------------ get hit ------------------------------- */
    state(5000, 'Stand Get Hit', 'S', 'H', 'N', anim(5000, 0), false),
    state(5001, 'Stand Knocked Back', 'S', 'H', 'S', anim(5005, 5000, 0), false),
    state(5010, 'Crouch Get Hit', 'C', 'H', 'N', anim(5010, 5000, 0), false),
    state(5011, 'Crouch Knocked Back', 'C', 'H', 'C', anim(5015, 5010, 0), false),
    state(5020, 'Air Get Hit', 'A', 'H', 'N', anim(5020, 5000, 0), false),
    state(5030, 'Air Got Hit', 'A', 'H', 'N', anim(5030, 5020, 0), false),
    state(5035, 'Air Hit Transition', 'A', 'H', 'N', anim(5035, 5030, 0), false),
    state(5040, 'Air Recover', 'A', 'H', 'N', anim(5040, 5030, 0), false),
    state(5050, 'Falling', 'A', 'H', 'N', anim(5050, 5030, 0), false),
    state(5070, 'Tripped Get Hit', 'A', 'H', 'N', anim(5070, 5000, 0), false),
    state(5071, 'Tripped Knocked Away', 'A', 'H', 'N', anim(5070, 5000, 0), false),
    state(5080, 'Downed Get Hit', 'L', 'H', 'N', anim(5080, 5050, 0), false),
    state(5081, 'Downed Knocked Back', 'L', 'H', 'C', anim(5080, 5050, 0), false),

    /* ------------------------------- get up ------------------------------- */
    state(5100, 'Hit Ground', 'L', 'H', 'N', anim(5100, 5050, 0), false),
    state(5101, 'Bounce Off Ground', 'L', 'H', 'N', anim(5101, 5100, 0), false),
    state(5110, 'Knockdown', 'L', 'H', 'N', anim(5110, 5100, 0), false),
    state(5120, 'Get Up', 'L', 'I', 'N', anim(5120, 5110, 0), false),
    state(5150, 'Lying Defeated', 'L', 'H', 'N', anim(5140, 5110, 0), false, { sprPriority: -3 }),

    /* --------------------------- fall recovery ---------------------------- */
    state(5200, 'Recover On Ground', 'A', 'H', 'N', anim(5050, 0), false),
    state(5201, 'Recover On Ground (land)', 'A', 'H', 'A', anim(5200, 5050, 0), false),
    state(5210, 'Recover In Air', 'A', 'I', 'N', anim(5210, 41, 0), false),

    /* ------------------------------ odds and ends ------------------------- */
    state(5500, 'Continue Screen', 'S', 'I', 'S', anim(5300, 0), false),
    state(5900, 'Initialize', 'S', 'I', 'S', anim(0), true),

    // Round-ending outcomes. Not in common1.cns (the engine drives them - see
    // `data/system.zss`), but a character is expected to be able to override
    // them, so they are supplied like the rest.
    state(180, 'Win', 'S', 'I', 'S', anim(180, 181, 0), false),
    state(181, 'Win Pose', 'S', 'I', 'S', anim(181, 180, 0), false),
    state(182, 'Win Pose 2', 'S', 'I', 'S', anim(182, 181, 0), false),
    state(183, 'Win Pose 3', 'S', 'I', 'S', anim(183, 181, 0), false),
    state(184, 'Win Pose 4', 'S', 'I', 'S', anim(184, 181, 0), false),
  ];
  // Bodies last: the heads are authored above, the logic is transcribed in
  // `commonControllers.ts`. States the engine drives from live input keep no
  // body - two owners for the same transition is how the get-hit chain silently
  // lost its knockback - so they are filtered out here.
  withCommonControllers(
    states.filter((entry) => !ENGINE_DRIVEN.has(entry.id)),
    hasAnim,
  );
  return states;
}
