import { FighterState, StateController } from '../../data/types';
import { parseIni, readInt } from './ini';
import { commonStates } from './commonStates';

/* MUGEN CNS reader. Converts Statedefs and State controllers into the
   engine's fighter state model while preserving trigger expressions. */

export interface CnsParseResult {
  states: FighterState[];
  warnings: string[];
  /** Parsed constants which can be referenced by trigger expressions. */
  constants: Record<string, number>;
}

const CONTROLLER_CASE: Record<string, string> = {
  changestate: 'ChangeState',
  changeanim: 'ChangeAnim',
  changeanim2: 'ChangeAnim',
  velset: 'VelSet',
  veladd: 'VelAdd',
  velmul: 'VelMul',
  posset: 'PosSet',
  posadd: 'PosAdd',
  posfreeze: 'PosFreeze',
  ctrlset: 'CtrlSet',
  turn: 'Turn',
  statetypeset: 'StateTypeSet',
  lifeadd: 'LifeAdd',
  lifemul: 'LifeMul',
  poweradd: 'PowerAdd',
  powerset: 'PowerSet',
  hitdef: 'HitDef',
  projectile: 'Projectile',
  helper: 'Helper',
  explod: 'Explod',
  playsnd: 'PlaySnd',
  stopsnd: 'StopSnd',
  envshake: 'EnvShake',
  assertspecial: 'AssertSpecial',
  nothitby: 'NotHitBy',
  hitby: 'HitBy',
  playerpush: 'PlayerPush',
  width: 'Width',
  screenbound: 'ScreenBound',
  afterimage: 'AfterImage',
  superpause: 'SuperPause',
  pause: 'Pause',
  varset: 'VarSet',
  varadd: 'VarAdd',
  varrangeset: 'VarRangeSet',
  varrandom: 'VarRandom',
  fvarset: 'FVarSet',
  fvaradd: 'FVarAdd',
  parentvarset: 'ParentVarSet',
  palfx: 'PalFX',
  trans: 'Trans',
  modifyexplod: 'ModifyExplod',
  bindtotarget: 'BindToTarget',
  targetlifeadd: 'TargetLifeAdd',
  targetstate: 'TargetState',
  targetveladd: 'TargetVelAdd',
  targetvelset: 'TargetVelSet',
  attackdist: 'AttackDist',
  hitpause: 'HitPause',
  movehitreset: 'MoveHitReset',
  makedust: 'MakeDust',
  angleset: 'AngleSet',
  angledraw: 'AngleDraw',
  angleadd: 'AngleAdd',
  anglemul: 'AngleMul',
  destroy: 'DestroySelf',
  destroyself: 'DestroySelf',
  bindtoparent: 'BindToParent',
  hitshakestop: 'HitShakeOver',
  fallenvshake: 'FallEnvShake',
  playsound: 'PlaySnd',
  modifyhitdef: 'ModifyHitDef',
  // MUGEN renamed `SelfState` to `ChangeState` with a different backend; it is
  // a distinct controller (it leaves the "engine common" state space).
  selfstate: 'SelfState',
  hitoverride: 'HitOverride',
  reversaldef: 'ReversalDef',
  targetfacing: 'TargetFacing',
  targetpoweradd: 'TargetPowerAdd',
  targetbind: 'TargetBind',
  targetvelmul: 'TargetVelMul',
  hitvelset: 'HitVelSet',
  colormul: 'ColorMul',
  envcolor: 'EnvColor',
  bgpalfx: 'BGPalFX',
  displaytostring: 'DisplayToClipboard',
};

function canonicalController(name: string): string {
  const lower = name.trim().toLowerCase();
  return CONTROLLER_CASE[lower] ?? name.trim();
}

export function parseCns(texts: string[]): CnsParseResult {
  const warnings: string[] = [];
  const stateMap = new Map<number, FighterState>();
  const constants: Record<string, number> = {};
  let currentState: FighterState | null = null;

  for (const text of texts) {
    const ini = parseIni(text);
    for (const section of ini.sections) {
      const statedef = /^statedef\s+(-?\d+)/i.exec(section.name);
      if (statedef) {
        const id = Number(statedef[1]);
        let state = stateMap.get(id);
        if (!state) {
          state = {
            id,
            type: 'S',
            moveType: 'I',
            physics: 'S',
            anim: 0,
            ctrl: false,
            controllers: [],
          };
          stateMap.set(id, state);
        }
        currentState = state;
        const type = (section.values['type'] ?? 'S').trim().toUpperCase();
        const moveType = (section.values['movetype'] ?? 'I').trim().toUpperCase();
        const physics = (section.values['physics'] ?? 'S').trim().toUpperCase();
        state.type = (['S', 'C', 'A', 'L'].includes(type) ? type : 'S') as FighterState['type'];
        state.moveType = (['A', 'I', 'H'].includes(moveType) ? moveType : 'I') as FighterState['moveType'];
        state.physics = (['S', 'C', 'A', 'N'].includes(physics) ? physics : 'S') as FighterState['physics'];
        state.anim = readInt(section.values['anim'], state.anim);
        if (section.values['ctrl'] !== undefined) state.ctrl = readInt(section.values['ctrl'], 0) !== 0;
        state.faceP2 = readInt(section.values['facep2'], 0) !== 0;
        state.sprPriority = readInt(section.values['sprpriority'], 0);
        if (section.values['poweradd'] !== undefined) {
          state.powerAdd = readInt(section.values['poweradd'], 0);
        }
        if (section.values['velset']) {
          const [x, y] = section.values['velset'].split(',').map((v) => Number(v.trim()));
          state.velset = { x: Number.isFinite(x) ? x : 0, y: Number.isFinite(y) ? y : 0 };
        }
        if (section.values['name']) {
          const name = section.values['name'];
          if (name) state.name = name;
        }
        continue;
      }

      const stateRef = /^state\s+(-?\d+)/i.exec(section.name);
      if (stateRef) {
        const id = Number(stateRef[1]);
        let state = stateMap.get(id);
        if (!state) {
          state = {
            id, type: 'S', moveType: 'I', physics: 'S', anim: 0, ctrl: false, controllers: [],
          };
          stateMap.set(id, state);
          warnings.push(`Controller for state ${id} appeared before its Statedef.`);
        }
        const typeValue = section.values['type'];
        if (!typeValue) {
          warnings.push(`State ${id} controller is missing a type.`);
          continue;
        }
        const triggers: string[] = [];
        const triggerAll: string[] = [];
        const params: { key: string; value: string }[] = [];
        const groups = new Map<number, string[]>();
        for (const entry of section.entries) {
          const numbered = /^trigger(\d+)$/i.exec(entry.key);
          if (numbered) {
            const group = Number(numbered[1]);
            const list = groups.get(group) ?? [];
            list.push(entry.value);
            groups.set(group, list);
            triggers.push(entry.value);
          } else if (entry.key === 'triggerall' || /^triggerall\d+$/i.test(entry.key)) triggerAll.push(entry.value);
          else if (['type', 'ignorehitpause', 'persistent'].includes(entry.key)) continue;
          else params.push({ key: entry.key, value: entry.value });
        }
        const triggerGroups = [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([, list]) => list);
        const controller: StateController = {
          type: canonicalController(typeValue),
          params,
          triggerAll,
          triggers,
          triggerGroups,
        };
        state.controllers.push(controller);
        continue;
      }

      if (section.key === 'constants') {
        for (const entry of section.entries) {
          const n = Number(entry.value);
          if (Number.isFinite(n)) constants[entry.key] = n;
        }
      } else if (section.key === 'data' || section.key === 'movement' || section.key === 'velocity' || section.key === 'size') {
        for (const entry of section.entries) {
          const n = Number(entry.value);
          if (Number.isFinite(n)) constants[`${section.key}.${entry.key}`] = n;
        }
      }
      void currentState;
    }
  }

  return { states: Array.from(stateMap.values()), warnings, constants };
}

/**
 * Adds the common1.cns states the character did not author.
 *
 * A character's own `[Statedef]` always wins: MUGEN lets a character override
 * any common state, and KFM overrides 170/180/181/190/191 exactly that way. The
 * whole table lives in `commonStates.ts` so the runtime and the fallback cannot
 * disagree about what state 130 means.
 */
export function withFallbackStates(states: FighterState[], animations: { id: number }[]): FighterState[] {
  const result = [...states];
  const byId = new Map(result.map((s) => [s.id, s]));
  const animIds = new Set(animations.map((a) => a.id));
  // Animation ids, *not* sprite keys: mixing the two made every fallback state
  // fall through to animation 0, so a hit fell back to the idle pose instead of
  // the character's own hit, air-hit and knockdown artwork.
  for (const id of commonStates({ hasAnim: (anim) => animIds.has(anim) })) {
    if (!byId.has(id.id)) {
      // Tag it: the runtime leaves the get-hit timeline to a character that
      // wrote its own state, and only drives the fallbacks itself.
      result.push({ ...id, common: true });
      byId.set(id.id, { ...id, common: true });
    }
  }
  // Ensure there is a state -1 so command routing has a place to live.
  if (!byId.has(-1)) {
    result.push({
      id: -1, name: 'Commands', type: 'S', moveType: 'I', physics: 'N', anim: 0, ctrl: false, controllers: [], common: true,
    });
  }
  return result;
}
