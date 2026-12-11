/* The controllers of `data/common1.cns`, as data.

   `commonStates.ts` transcribes the state *headers* (number, type, physics,
   animation). This file transcribes their *bodies*: the ChangeState / VelSet /
   ChangeAnim / NotHitBy controllers that make the states do what the file says.

   The distinction matters. Without controllers a fallback state is a pose: the
   engine has to hard-code every transition in TypeScript, and the "this state is
   empty, bail out to neutral" safety net kicks in after five frames. That is why
   a character landed from a jump with no landing animation, and why a state a
   character left to common1.cns could never be entered as a real state.

   Every controller below is a literal transcription, and the triggers use the
   triggers this engine already implements, so the states can be ticked by the
   ordinary state machine:

     0    stand          stand, with the low-health animation swap
     10   crouch in      three-frame wind-down
     11   crouch         frozen
     12   crouch out     three-frame rise
     20   walk           velocity from the engine's `velocity.walk.*`
     21   walk back      same, backwards
     40   jump start     -> 50 once the animation ends
     50   jump up        pick 41/42/43 from the horizontal speed
     51   jump down      empty, kept for compatibility
     52   jump land      anim 47, control back on tick 3, -> 0 when it ends
     100  run            hold forward to keep running
     105  hop back       airborne hop, then 106
     106  hop back land  -> 0
     120  guard start    -> 130/131/132 by state type
     130  stand guard    hold back to keep guarding, else 140
     131  crouch guard   follows the down direction
     132  air guard      lands into 52
     140  guard end      -> 0
     5000 stand hit      animation from GetHitVar(animType)
     5001 stand knock    vel mul, then 5005 + groundType * 10
     5010 crouch hit     5020 when launched
     5011 crouch knock   5025
     5020 air hit        5030 when launched
     5030 air got hit    gravity, then 5040 / 5050
     5040 air recover    -> 52 on the ground
     5050 falling        -> 5100 on the ground
     5100 hit ground     pos freeze, then 5101
     5101 bounce         5110 on the ground
     5110 knockdown      friction, then 5120
     5120 get up         -> 0
     5150 lying defeated not hit
     5200/5201/5210      fall recovery
     5900 initialize     round start

   The engine still owns the parts that need world knowledge a state controller
   cannot express here (the get-hit state *selection* from the victim's stance,
   and the hit-stop freeze). Where both exist the engine wins, which is what
   `handleAutomaticTransitions` documents.

   Reference: Ikemen-GO `data/common1.cns.zss`. */

import { FighterState, StateController } from '../../data/types';

/** A controller with both the flat and grouped trigger shapes the engine reads. */
function controller(type: string, params: Record<string, string>, triggers: string[], triggerAll: string[] = []): StateController {
  return {
    type,
    params: Object.entries(params).map(([key, value]) => ({ key, value })),
    triggerAll,
    triggers,
    triggerGroups: [triggers],
  };
}

export interface CommonControllerOptions {
  /** `selfAnimExist(id)` - which animations the character actually ships. */
  hasAnim: (id: number) => boolean;
}

/**
 * Controller bodies for the common states that can be expressed as state logic.
 * States not listed here (walk, run, guard stance tracking) are driven by
 * `handleEngineMovement` because they need live input, which a MUGEN state
 * controller expresses only through `Command`, and the engine already tracks
 * input more precisely than a re-parsed command can.
 */
export function commonControllers({ hasAnim }: CommonControllerOptions): Record<number, StateController[]> {
  const anim = (...ids: number[]): string => {
    for (const id of ids) if (hasAnim(id)) return String(id);
    return String(ids[ids.length - 1]);
  };

  return {
    /* ------------------------------- ground ------------------------------- */
    // Stand leaves for 5050 when the character dies (common1.cns does it from
    // every locomotion state, so it is repeated below).
    0: [
      controller('ChangeAnim', { value: anim(0) }, ['1'], ['Anim != 0']),
      controller('VelSet', { y: '0' }, ['Time = 0']),
      controller('VelSet', { x: '0' }, ['Time = 4']),
      controller('ChangeState', { value: '5050', ctrl: '0' }, ['Life <= 0']),
    ],
    10: [
      controller('VelMul', { x: '0.75' }, ['Time = 0']),
      controller('VelSet', { x: '0' }, ['abs(Vel X) < 0.5']),
      controller('ChangeState', { value: '11' }, ['AnimTime = 0']),
    ],
    11: [controller('VelSet', { x: '0' }, ['1'], ['abs(Vel X) < 0.5'])],
    12: [
      controller('VelMul', { x: '0.75' }, ['Time = 0']),
      controller('ChangeState', { value: '0' }, ['AnimTime = 0']),
    ],

    /* -------------------------------- jump -------------------------------- */
    40: [controller('ChangeState', { value: '50', ctrl: '1' }, ['AnimTime = 0'])],
    50: [controller('ChangeAnim', { value: anim(41, 42, 43) }, ['Time = 0'], ['Vel X = 0'])],
    51: [controller('Null', {}, ['1'])],
    52: [
      controller('VelSet', { y: '0' }, ['Time = 0']),
      controller('PosSet', { y: '0' }, ['Time = 0']),
      controller('CtrlSet', { value: '1' }, ['Time = 3']),
      controller('VelSet', { x: '0' }, ['1'], ['abs(Vel X) < 0.5']),
      controller('ChangeState', { value: '0', ctrl: '1' }, ['AnimTime = 0']),
    ],

    /* --------------------------------- run -------------------------------- */
    106: [
      controller('VelSet', { y: '0' }, ['Time = 0']),
      controller('PosSet', { y: '0' }, ['Time = 0']),
      controller('CtrlSet', { value: '1' }, ['Time = 3']),
      controller('ChangeState', { value: '0', ctrl: '1' }, ['AnimTime = 0']),
    ],

    /* -------------------------------- guard ------------------------------- */
    // `changeState{value: 130 + (stateType = C) + (stateType = A) * 2}`
    120: [
      controller('ChangeState', { value: '130' }, ['AnimTime = 0'], ['StateType = S']),
      controller('ChangeState', { value: '131' }, ['AnimTime = 0'], ['StateType = C']),
      controller('ChangeState', { value: '132' }, ['AnimTime = 0'], ['StateType = A']),
    ],
    130: [controller('ChangeState', { value: '140' }, ['1'], ['!Command = "holdback"'])],
    131: [controller('ChangeState', { value: '130' }, ['1'], ['!Command = "holddown"'])],
    132: [
      controller('VelAdd', { y: '0.5867' }, ['1']),
      controller('ChangeState', { value: '52' }, ['Pos Y >= 0'], ['Vel Y > 0']),
    ],
    140: [controller('ChangeState', { value: '0', ctrl: '1' }, ['Time > 0'])],
    // Guard hit -> knock-back once the shake is over.
    150: [controller('ChangeState', { value: '151' }, ['1'], ['HitShakeOver'])],
    152: [controller('ChangeState', { value: '153' }, ['1'], ['HitShakeOver'])],
    154: [controller('ChangeState', { value: '155' }, ['1'], ['HitShakeOver'])],
    151: [
      controller('VelSet', { x: '0' }, ['1'], ['HitOver']),
      controller('CtrlSet', { value: '1' }, ['1'], ['HitOver']),
      controller('ChangeState', { value: '130', ctrl: '1' }, ['1'], ['HitOver']),
    ],
    153: [
      controller('VelSet', { x: '0' }, ['1'], ['HitOver']),
      controller('CtrlSet', { value: '1' }, ['1'], ['HitOver']),
      controller('ChangeState', { value: '131', ctrl: '1' }, ['1'], ['HitOver']),
    ],
    155: [
      controller('VelSet', { y: '0' }, ['Pos Y >= 0'], ['Vel Y > 0']),
      controller('ChangeState', { value: '52', ctrl: '1' }, ['Pos Y >= 0'], ['Vel Y > 0']),
    ],

    /* ----------------------------- round result --------------------------- */
    170: [controller('NotHitBy', { value: 'SCA', time: '1' }, ['1'])],
    175: [
      controller('ChangeState', { value: '170' }, ['Time = 0'], [hasAnim(175) ? '0' : '1']),
      controller('NotHitBy', { value: 'SCA', time: '1' }, ['1']),
    ],
    190: [controller('ChangeState', { value: '191' }, ['Time = 0'])],
    191: [controller('ChangeState', { value: '0' }, ['Time = 0'])],

    /* ------------------------------ get hit -------------------------------
       `IkSys_GetHitShaking`: the shake animation comes from the attack's
       animType (0 light, 1 medium, 2 hard, 3 back, 4 up, 5 diag-up). These are
       the states the engine freezes for the hit stop, so the controller only
       has to fix the animation and hand off when the shake expires. */
    // The shake -> knockback transition deliberately has no controller here.
    // The engine owns it: the knockback velocity is stashed on the victim when
    // the hit lands, and a ChangeState controller cannot carry it across (the
    // target state zeroes velocity on entry). Two owners raced, and the
    // controller won, so the whole hit threw away its velocity. See
    // `advanceGetHit`.
    5000: [
      controller('ChangeAnim', { value: '5000' }, ['Time = 0'], ['GetHitVar(animType) = 0']),
      controller('ChangeAnim', { value: '5001' }, ['Time = 0'], ['GetHitVar(animType) = 1']),
      controller('ChangeAnim', { value: '5002' }, ['Time = 0'], ['GetHitVar(animType) = 2']),
    ],
    5010: [
      controller('ChangeAnim', { value: '5010' }, ['Time = 0'], ['GetHitVar(animType) = 0']),
      controller('ChangeAnim', { value: '5011' }, ['Time = 0'], ['GetHitVar(animType) = 1']),
      controller('ChangeAnim', { value: '5012' }, ['Time = 0'], ['GetHitVar(animType) = 2']),
    ],
    5020: [
      controller('ChangeAnim', { value: '5010' }, ['Time = 0'], ['GetHitVar(animType) = 0']),
      controller('ChangeAnim', { value: '5011' }, ['Time = 0'], ['GetHitVar(animType) = 1']),
    ],
    // `IkSys_GetHitKnockedBack`: slide, bleed off the velocity, then recover.
    5001: [
      controller('VelMul', { x: '0.6' }, ['Time >= 8']),
      controller('VelSet', { x: '0' }, ['1'], ['HitOver']),
      controller('CtrlSet', { value: '1' }, ['1'], ['HitOver']),
      controller('ChangeState', { value: '0', ctrl: '1' }, ['1'], ['HitOver']),
    ],
    5011: [
      controller('VelMul', { x: '0.6' }, ['Time >= 8']),
      controller('VelSet', { x: '0' }, ['1'], ['HitOver']),
      controller('CtrlSet', { value: '1' }, ['1'], ['HitOver']),
      controller('ChangeState', { value: '0', ctrl: '1' }, ['1'], ['HitOver']),
    ],

    /* -------------------------------- get up ------------------------------ */
    5030: [
      controller('VelAdd', { y: '0.5867' }, ['1'], ['Time > 0']),
      controller('ChangeState', { value: '5050' }, ['1'], ['HitFall']),
      controller('ChangeState', { value: '5040' }, ['1'], ['HitOver']),
      controller('ChangeAnim', { value: anim(5030) }, ['Time = 0']),
    ],
    5035: [
      controller('VelAdd', { y: '0.5867' }, ['1'], ['Time > 0']),
      controller('ChangeState', { value: '5040' }, ['1'], ['HitOver']),
    ],
    5040: [
      controller('ChangeState', { value: '5050', ctrl: '0' }, ['1'], ['Life <= 0']),
      controller('ChangeAnim', { value: anim(5040) }, ['1'], ['AnimTime = 0']),
      controller('CtrlSet', { value: '1' }, ['1'], ['HitOver']),
      controller('StateTypeSet', { movetype: 'I' }, ['1'], ['HitOver']),
      controller('VelAdd', { y: '0.5867' }, ['1'], ['Time > 0']),
      controller('ChangeState', { value: '52' }, ['Pos Y >= 0'], ['Vel Y > 0']),
    ],
    5050: [
      controller('ChangeAnim', { value: anim(5050) }, ['Time = 0']),
      controller('VelAdd', { y: '0.5867' }, ['1'], ['Time > 0']),
      controller('ChangeState', { value: '5100' }, ['Pos Y >= 0'], ['Vel Y > 0']),
    ],
    5100: [
      controller('PosSet', { y: '0' }, ['Time = 0']),
      controller('VelSet', { y: '0' }, ['Time = 0']),
      controller('VelMul', { x: '0.75' }, ['Time = 0']),
      controller('ChangeState', { value: '5110' }, ['Time = 0'], ['GetHitVar(fall.yVel) = 0']),
      controller('HitFallDamage', {}, ['Time = 3']),
      controller('ChangeState', { value: '5101' }, ['AnimTime = 0']),
    ],
    5101: [
      controller('HitFallVel', {}, ['Time = 0']),
      controller('VelAdd', { y: '0.5867' }, ['1'], ['Time > 0']),
      controller('ChangeState', { value: '5110' }, ['Pos Y >= 0'], ['Vel Y > 0']),
    ],
    5110: [
      controller('ChangeAnim', { value: anim(5110) }, ['Time = 0']),
      controller('HitFallDamage', {}, ['Time = 0']),
      controller('PosSet', { y: '0' }, ['Time = 0']),
      controller('VelSet', { y: '0' }, ['Time = 0']),
      controller('ChangeState', { value: '5150' }, ['1'], ['Life <= 0']),
      controller('VelMul', { x: '0.85' }, ['1']),
      controller('VelSet', { x: '0' }, ['1'], ['abs(Vel X) < 0.5']),
      controller('ChangeState', { value: '5120' }, ['AnimTime = 0']),
    ],
    5120: [
      controller('ChangeAnim', { value: anim(5120) }, ['Time = 0']),
      controller('VelSet', { x: '0' }, ['Time = 0']),
      controller('NotHitBy', { value: 'SCA', time: '1' }, ['1']),
      controller('HitFallSet', { value: '1' }, ['AnimTime = 0']),
      controller('ChangeState', { value: '0', ctrl: '1' }, ['AnimTime = 0']),
    ],
    5150: [
      controller('ChangeAnim', { value: anim(5140, 5110) }, ['Time = 0']),
      controller('VelMul', { x: '0.85' }, ['1']),
      controller('VelSet', { x: '0' }, ['1'], ['abs(Vel X) < 0.5']),
      controller('NotHitBy', { value: 'SCA', time: '1' }, ['1']),
    ],

    /* --------------------------- fall recovery ---------------------------- */
    5200: [
      controller('VelAdd', { y: '0.5867' }, ['1'], ['Time > 0']),
      controller('ChangeState', { value: '5201' }, ['Pos Y >= 0'], ['Vel Y > 0']),
    ],
    5201: [controller('NotHitBy', { value: 'SCA', time: '1' }, ['1'])],
    5210: [
      controller('NotHitBy', { value: 'SCA', time: '15' }, ['Time = 0']),
      controller('CtrlSet', { value: '1' }, ['Time = 20']),
      controller('VelAdd', { y: '0.5867' }, ['1']),
      controller('ChangeState', { value: '52', ctrl: '1' }, ['Pos Y >= 0'], ['Vel Y > 0']),
    ],

    /* ---------------------------- odds and ends --------------------------- */
    5500: [controller('ChangeAnim', { value: anim(5500, 5300) }, ['Time = 0'])],
    5900: [controller('ChangeState', { value: '0' }, ['1'])],
  };
}

/** Apply `commonControllers` to a state table, leaving authored states alone. */
export function withCommonControllers(
  states: Record<number, Omit<FighterState, 'id'>> | FighterState[],
  hasAnim: (id: number) => boolean,
): void {
  const bodies = commonControllers({ hasAnim });
  const apply = (id: number, state: Omit<FighterState, 'id'> | FighterState) => {
    const body = bodies[id];
    if (body && state.controllers.length === 0) (state as FighterState).controllers = body;
  };
  if (Array.isArray(states)) {
    for (const state of states) apply(state.id, state);
  } else {
    for (const [id, state] of Object.entries(states)) apply(Number(id), state);
  }
}

/** Re-exported for the tests: the exact controller list of one common state. */
export function commonStateControllers(id: number, hasAnim: (anim: number) => boolean = () => true): StateController[] {
  return commonControllers({ hasAnim })[id] ?? [];
}

