import { FighterState, StateController } from '../../data/types';
import { parseIni, readInt } from './ini';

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

/** Adds engine-required common states without overwriting authored ones. */
export function withFallbackStates(states: FighterState[], animations: { id: number }[]): FighterState[] {
  const result = [...states];
  const byId = new Map(result.map((s) => [s.id, s]));
  // Animation ids, *not* sprite keys. Mixing the two made every fallback state
  // fall through to animation 0, so a hit fell back to the idle pose instead of
  // the character's own hit, air-hit and knockdown artwork.
  const animIds = new Set(animations.map((a) => a.id));
  for (const anim of animations) {
    // MUGEN aliases: a common state may ask for 5100 while the character only
    // authored 5110, or the other way round.
    if (anim.id === 5100) animIds.add(5110);
    if (anim.id === 5110) animIds.add(5100);
  }
  const pickAnim = (...ids: number[]) => ids.find((id) => animIds.has(id)) ?? 0;
  const add = (state: FighterState) => {
    if (!byId.has(state.id)) {
      result.push(state);
      byId.set(state.id, state);
    }
  };
  add({ id: 0, name: 'Engine Stand', type: 'S', moveType: 'I', physics: 'S', anim: pickAnim(0), ctrl: true, controllers: [] });
  add({ id: 10, name: 'Engine Crouch', type: 'C', moveType: 'I', physics: 'S', anim: pickAnim(11, 10), ctrl: true, controllers: [] });
  add({ id: 20, name: 'Engine Walk', type: 'S', moveType: 'I', physics: 'S', anim: pickAnim(20), ctrl: true, controllers: [] });
  add({ id: 21, name: 'Engine Walk Back', type: 'S', moveType: 'I', physics: 'S', anim: pickAnim(21, 20), ctrl: true, controllers: [] });
  add({ id: 40, name: 'Engine Jump', type: 'A', moveType: 'I', physics: 'A', anim: pickAnim(40), ctrl: false, controllers: [] });
  add({ id: 41, name: 'Engine Air', type: 'A', moveType: 'I', physics: 'A', anim: pickAnim(41, 40), ctrl: false, controllers: [] });
  add({ id: 50, name: 'Engine Land', type: 'S', moveType: 'I', physics: 'S', anim: pickAnim(50), ctrl: false, controllers: [] });
  add({ id: 120, name: 'Engine Guard', type: 'S', moveType: 'I', physics: 'S', anim: pickAnim(120, 130, 0), ctrl: false, controllers: [] });
  add({ id: 130, name: 'Engine Low Guard', type: 'C', moveType: 'I', physics: 'S', anim: pickAnim(130, 120, 0), ctrl: false, controllers: [] });
  add({ id: 140, name: 'Engine Air Guard', type: 'A', moveType: 'I', physics: 'A', anim: pickAnim(140, 120, 0), ctrl: false, controllers: [] });
  // Get-hit states, matching data/common1.cns. Ikemen selects them from the
  // victim's stance (5000 stand / 5010 crouch / 5020 air) and moves to the
  // knock-back or launch state once the shake expires, so the engines' own
  // state numbers have to agree or imported characters land in a different
  // chain than the one their animations were authored for.
  add({ id: 5000, name: 'Engine Hit (stand)', type: 'S', moveType: 'H', physics: 'N', anim: pickAnim(5000, 5001, 5002, 0), ctrl: false, controllers: [] });
  add({ id: 5001, name: 'Engine Hit Knockback (stand)', type: 'S', moveType: 'H', physics: 'S', anim: pickAnim(5005, 5000, 5001, 0), ctrl: false, controllers: [] });
  add({ id: 5010, name: 'Engine Hit (crouch)', type: 'C', moveType: 'H', physics: 'N', anim: pickAnim(5020, 5010, 5011, 5000, 0), ctrl: false, controllers: [] });
  add({ id: 5011, name: 'Engine Hit Knockback (crouch)', type: 'C', moveType: 'H', physics: 'C', anim: pickAnim(5025, 5010, 5011, 0), ctrl: false, controllers: [] });
  add({ id: 5020, name: 'Engine Hit (air)', type: 'A', moveType: 'H', physics: 'N', anim: pickAnim(5010, 5000, 5011, 0), ctrl: false, controllers: [] });
  add({ id: 5030, name: 'Engine Air Hit', type: 'A', moveType: 'H', physics: 'N', anim: pickAnim(5030, 5035, 5040, 5010, 0), ctrl: false, controllers: [] });
  add({ id: 5035, name: 'Engine Air Hit Transition', type: 'A', moveType: 'H', physics: 'N', anim: pickAnim(5035, 5030, 5040, 0), ctrl: false, controllers: [] });
  add({ id: 5040, name: 'Engine Downed', type: 'L', moveType: 'H', physics: 'N', anim: pickAnim(5040, 5050, 5100, 5030, 0), ctrl: false, controllers: [] });
  add({ id: 5050, name: 'Engine Fall', type: 'L', moveType: 'H', physics: 'N', anim: pickAnim(5050, 5040, 5100, 0), ctrl: false, controllers: [] });
  add({ id: 5100, name: 'Engine Knockdown', type: 'L', moveType: 'H', physics: 'N', anim: pickAnim(5100, 5110, 5040, 5030, 5000, 0), ctrl: false, controllers: [] });
  add({ id: 5110, name: 'Engine Knockdown Slide', type: 'L', moveType: 'H', physics: 'N', anim: pickAnim(5110, 5100, 5040, 5000, 0), ctrl: false, controllers: [] });
  add({ id: 5120, name: 'Engine Get Up', type: 'L', moveType: 'I', physics: 'N', anim: pickAnim(5120, 5110, 5100, 5040, 0), ctrl: false, controllers: [] });
  add({ id: 150, name: 'Engine Victory', type: 'S', moveType: 'I', physics: 'S', anim: pickAnim(150, 0), ctrl: false, controllers: [] });
  // Ensure there is a state -1 so command routing has a place to live.
  add({ id: -1, name: 'Engine Commands', type: 'S', moveType: 'I', physics: 'N', anim: pickAnim(0), ctrl: false, controllers: [] });
  return result;
}
