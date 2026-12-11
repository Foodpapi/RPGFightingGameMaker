/* Helpers.

   MUGEN's `Helper` controller spawns a sub-character with its own state
   machine. A great many community characters are built out of them - a
   projectile-body, a clone, a floating hit effect that attacks on its own -
   and the engine used to fake one as a plain explod, which meant the state
   machine never ran at all. These tests pin the behaviour a character's author
   would expect. */

import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { getBuiltinStage } from '../src/data/art';
import { FightStage, Fighter, StateController } from '../src/data/types';
import { FightEngine } from '../src/fight/engine';
import type { ResolvedHitDef } from '../src/fight/runtime';
import { createNativeFighter } from '../src/fight/nativeArt';
import { importMugenFighter, MugenFile } from '../src/fight/mugen/import';

const KFM_DIR = 'samples/mugen/kfm720';

function loadFolder(dir: string): MugenFile[] {
  const files: MugenFile[] = [];
  const walk = (current: string): void => {
    for (const name of readdirSync(current)) {
      const path = join(current, name);
      if (statSync(path).isDirectory()) walk(path);
      else files.push({ path: relative(process.cwd(), path).replace(/\\/g, '/'), data: new Uint8Array(readFileSync(path)) });
    }
  };
  walk(dir);
  return files;
}

function stage(): FightStage {
  const builtin = getBuiltinStage('verdant');
  return {
    id: 'stage_helper',
    name: builtin.name,
    author: 'test',
    source: 'native',
    width: builtin.width,
    floorY: builtin.floorY,
    leftBound: 20,
    rightBound: builtin.width - 20,
    zoom: 1,
    layers: builtin.layers.map((layer) => ({ ...layer, frames: [{ src: layer.src, ticks: 1 }] })),
    bgm: '',
    warnings: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

/** Build a controller the way the CNS parser does (flat triggers + groups). */
function controller(type: string, params: Record<string, string>, trigger = 'Time = 0'): StateController {
  return {
    type,
    params: Object.entries(params).map(([key, value]) => ({ key, value })),
    triggerAll: [],
    triggers: [trigger],
    triggerGroups: [[trigger]],
  };
}

/**
 * Give KFM a spawn state and a helper body state. The ids are deliberately high
 * and unused: pushing a duplicate state id is silently ignored by the runtime.
 */
function withHelperStates(
  kfm: Fighter,
  options: {
    pos?: string;
    removeTime?: string;
    attack?: boolean;
    /** Extra Helper controller parameters, spliced in verbatim. */
    params?: Record<string, string>;
  } = {},
): Fighter {
  const { pos = '120,-50', removeTime = '60', attack = false, params = {} } = options;
  kfm.states.push({
    id: 7000,
    name: 'Test Spawn',
    type: 'S',
    moveType: 'A',
    physics: 'S',
    anim: 0,
    ctrl: false,
    controllers: [controller('Helper', { stateno: '7010', id: '42', pos, removetime: removeTime, ...params })],
  });
  kfm.states.push({
    id: 7010,
    name: 'Test Helper Body',
    type: 'S',
    moveType: 'A',
    physics: 'S',
    anim: 200,
    ctrl: false,
    controllers: attack
      ? [
          controller('HitDef', {
            attr: 'S, NA',
            damage: '40,0',
            guardflag: 'MA',
            pausetime: '4,4',
            'ground.type': 'High',
            'ground.hittime': '16',
            'ground.velocity': '-4',
            'air.velocity': '-4,-4',
          }, 'Time >= 0'),
        ]
      : // A plain helper that walks itself into another state, so we can prove
        // its state machine is independent of the parent's.
        [controller('ChangeState', { value: '7011' }, 'Time = 10')],
  });
  kfm.states.push({
    id: 7011,
    name: 'Test Helper Moved',
    type: 'S',
    moveType: 'I',
    physics: 'N',
    anim: 0,
    ctrl: false,
    controllers: [],
  });
  return kfm;
}

function engineWith(fighter: Fighter): FightEngine {
  return new FightEngine({
    stage: stage(),
    sides: [
      { fighter, ai: false },
      { fighter: createNativeFighter({ name: 'Dummy', palette: 'crimson' }), ai: false },
    ],
    rounds: 1,
    timerSeconds: 90,
    autoStart: true,
  });
}

const neutral = () => ({ up: false, down: false, left: false, right: false, buttons: [] as string[] });

function settle(engine: FightEngine): void {
  for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
}

describe('Helper controller', () => {
  it('spawns a sub-character that runs its own state machine', () => {
    const kfm = withHelperStates(importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value);
    const engine = engineWith(kfm);
    settle(engine);
    engine.fighters[0].x = 300;
    engine.update(neutral(), neutral());

    engine.fighters[0].setState(7000, true);
    engine.update(neutral(), neutral());

    expect(engine.helpers).toHaveLength(1);
    const helper = engine.helpers[0];
    expect(helper.parent).toBe(engine.fighters[0]);
    expect(helper.helperId).toBe(42);
    expect(helper.stateNo).toBe(7010);
    // `pos = 120,-50` authored at localcoord 1280x720 becomes 40,-16.67 world
    // units ahead of and above the parent. (The helper then falls normally, so
    // the Y check allows for the first frame of gravity.)
    expect(helper.x).toBeCloseTo(340, 1);
    expect(helper.y).toBeGreaterThan(-20);
    expect(helper.y).toBeLessThan(-14);

    // Its state machine advances on its own.
    for (let i = 0; i < 14; i++) engine.update(neutral(), neutral());
    expect(helper.stateNo).toBe(7011);
    // ...and the parent is untouched by that transition.
    expect(engine.fighters[0].stateNo).toBe(7000);
  });

  it('carries the identity parameters Ikemen accepts', () => {
    /* Ikemen's Helper controller takes 36 parameters. The ones that change what
       a helper *is* - rather than merely where it starts - are the ones that
       decide whether a clone fights or an effect stands still, so they are
       checked against the spawned runtime rather than against the parser. */
    const kfm = withHelperStates(importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value, {
      params: {
        helpertype: '1',
        name: 'Shadow',
        ownpal: '1',
        immortal: '1',
        inheritjuggle: '3',
        pausemovetime: '12',
        supermovetime: '8',
        remappal: '1, 4',
        'pos.z': '7',
      },
    });
    const engine = engineWith(kfm);
    settle(engine);
    engine.update(neutral(), neutral());
    engine.fighters[0].setState(7000, true);
    engine.update(neutral(), neutral());

    const helper = engine.helpers[0];
    expect(helper.helperType, 'helpertype distinguishes a player clone').toBe(1);
    expect(helper.helperName).toBe('Shadow');
    expect(helper.ownPal).toBe(true);
    expect(helper.immortal).toBe(true);
    expect(helper.inheritJuggle).toBe(3);
    expect(helper.pauseMovetime).toBe(12);
    expect(helper.superMovetime).toBe(8);
    expect(helper.remapPal).toEqual({ source: 1, dest: 4 });
    // The third `pos` value is a draw-order depth offset, not a physics axis.
    expect(helper.depth).toBe(engine.fighters[0].depth + 7);
    // `HelperType` reads back what the controller stored.
    const read = (helper as unknown as { callTrigger: (n: string, a: unknown[]) => number }).callTrigger('helpertype', []);
    expect(read).toBe(1);
  });

  it('honours defaults when the optional parameters are absent', () => {
    const kfm = withHelperStates(importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value);
    const engine = engineWith(kfm);
    settle(engine);
    engine.update(neutral(), neutral());
    engine.fighters[0].setState(7000, true);
    engine.update(neutral(), neutral());

    const helper = engine.helpers[0];
    expect(helper.helperType, 'a plain Helper is type 0, not 1').toBe(0);
    expect(helper.ownPal).toBe(false);
    expect(helper.immortal).toBe(false);
    expect(helper.remapPal).toBeNull();
  });

  it('inherits the spawner\'s palette slot unless ownpal is set', () => {
    /* A shadow clone is supposed to match its owner. The bundled sample ships no
       alternate palettes, so the slot is set by hand here and the *rule* is
       asserted: without `ownpal` the helper copies the spawner's slot, with it
       the helper keeps its own. */
    const spawn = (params: Record<string, string>): { slot: string | null; ownPal: boolean } => {
      const kfm = withHelperStates(importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value, { params });
      // Give the character an alternate palette slot to inherit.
      kfm.palettes = { ...(kfm.palettes ?? {}), pal2: { ...kfm.sprites } };
      const engine = engineWith(kfm);
      settle(engine);
      engine.update(neutral(), neutral());
      engine.fighters[0].setPaletteSlot('pal2');
      engine.fighters[0].setState(7000, true);
      engine.update(neutral(), neutral());
      const helper = engine.helpers[0];
      return { slot: helper.paletteSlot, ownPal: helper.ownPal };
    };

    const inherited = spawn({});
    expect(inherited.ownPal).toBe(false);
    expect(inherited.slot, 'a plain helper wears the spawner palette').toBe('pal2');

    const own = spawn({ ownpal: '1' });
    expect(own.ownPal).toBe(true);
    expect(own.slot, 'ownpal keeps the helper on its own palette').toBeNull();
  });

  it('keeps an immortal helper alive through damage it would otherwise die of', () => {
    /* A helper spawns with 1 life. Without `immortal` the first jab kills it,
       which is why so many community "shield" helpers vanished on contact. */
    const kfm = withHelperStates(importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value, {
      params: { immortal: '1' },
    });
    const engine = engineWith(kfm);
    settle(engine);
    engine.update(neutral(), neutral());
    engine.fighters[0].setState(7000, true);
    engine.update(neutral(), neutral());
    const helper = engine.helpers[0];
    const attacker = engine.fighters[1];

    // Apply a hit that would certainly kill a 1-life helper.
    const hit: ResolvedHitDef = {
      attr: 'S, NA', guardFlags: 'MA',
      damage: 500, guardDamage: 0, dizzyPoints: 0, guardPoints: 0,
      pauseAttacker: 3, pauseDefender: 3,
      groundType: 'High', groundHittime: 12, airHittime: 12,
      hitFlag: 'MAF', priorityType: 'none', priorityValue: 0,
      guardHittime: 12, airGuardVelocity: [-2, 0],
      envShakeTime: 0, envShakeAmpl: 6, envShakeFreq: 60,
      guardSparkNo: 0,
      animType: 'light', airAnimType: 'light', fallAnimType: 'light',
      groundSlideTime: 0, airSlideTime: 0,
      groundVelocity: [-2, 0], airVelocity: [-2, 0], guardVelocity: [1, 0],
      yaccel: 0.5,
      fall: false, fallRecover: false, fallRecoverTime: 0,
      p2StateNo: null, p1StateNo: null, p2GetP1State: false,
      getPower: [0, 0], givePower: [0, 0],
      hitSound: 0, hitSoundIndex: 0, guardSound: 0, guardSoundIndex: 0,
      sparkNo: 0, sparkOffset: [0, 0], airGuard: false,
    };
    helper.applyHit(attacker, hit);

    expect(helper.life, 'immortality floors life at 1').toBeGreaterThanOrEqual(1);
    expect(helper.dead).toBe(false);
  });

  it('reaps the helper when removetime expires', () => {
    const kfm = withHelperStates(importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value, { removeTime: '20' });
    const engine = engineWith(kfm);
    settle(engine);
    engine.update(neutral(), neutral());
    engine.fighters[0].setState(7000, true);
    engine.update(neutral(), neutral());
    expect(engine.helpers).toHaveLength(1);

    for (let i = 0; i < 30; i++) engine.update(neutral(), neutral());
    expect(engine.helpers).toHaveLength(0);
  });

  it('honours helper.limit so a held move does not spawn every frame', () => {
    const kfm = withHelperStates(importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value);
    // Re-trigger the Helper controller on every frame of the state.
    const spawn = kfm.states.find((state) => state.id === 7000)!;
    spawn.controllers = [controller('Helper', { stateno: '7010', id: '42' }, 'Time >= 0')];
    const engine = engineWith(kfm);
    settle(engine);
    engine.update(neutral(), neutral());
    engine.fighters[0].setState(7000, true);
    for (let i = 0; i < 10; i++) engine.update(neutral(), neutral());
    // The default helper limit is one per id.
    expect(engine.helpers).toHaveLength(1);
  });

  it('lets a helper attack the opponent of its parent', () => {
    const kfm = withHelperStates(importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value, {
      pos: '120,-50',
      attack: true,
    });
    const engine = engineWith(kfm);
    settle(engine);
    engine.fighters[0].x = 300;
    engine.fighters[1].x = 340;
    const before = engine.fighters[1].life;
    engine.fighters[0].setState(7000, true);

    for (let i = 0; i < 20; i++) engine.update(neutral(), neutral());
    expect(engine.helpers).toHaveLength(1);
    // The helper is a separate attacker: its 40 damage lands, and the parent
    // does not have to be touching the enemy itself.
    expect(before - engine.fighters[1].life).toBeCloseTo(40, 0);
  });

  it('reports IsHelper / NumHelper / ParentDist from inside the helper', () => {
    const kfm = withHelperStates(importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value);
    const engine = engineWith(kfm);
    settle(engine);
    engine.fighters[0].x = 300;
    engine.update(neutral(), neutral());
    engine.fighters[0].setState(7000, true);
    engine.update(neutral(), neutral());

    const helper = engine.helpers[0];
    const call = (fighter: unknown, name: string, args: unknown[]): number =>
      (fighter as { callTrigger: (n: string, a: unknown[]) => number }).callTrigger(name, args);
    // `IsHelper(-1,-1)` is "am I any helper".
    expect(call(helper, 'ishelper', [-1, -1])).toBe(1);
    // A real fighter is not a helper.
    expect(call(engine.fighters[0], 'ishelper', [-1, -1])).toBe(0);
    // The parent owns exactly one helper with id 42.
    expect(call(engine.fighters[0], 'numhelper', [])).toBe(1);
    expect(call(engine.fighters[0], 'helper', [42])).toBe(1);
    expect(call(engine.fighters[0], 'helper', [7])).toBe(0);
    // ParentDist is measured in the helper's own authored units.
    expect(call(helper, 'parentdist', ['x'])).toBeCloseTo(-120, 0);
  });
});

describe('Helper bindtime', () => {
  /** Spawn a helper with the given extra parameters and hand back the runtime. */
  const spawn = (params: Record<string, string>) => {
    const kfm = withHelperStates(importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value, {
      pos: '0, 0',
      params,
    });
    const engine = engineWith(kfm);
    settle(engine);
    engine.fighters[0].x = 300;
    engine.update(neutral(), neutral());
    engine.fighters[0].setState(7000, true);
    engine.update(neutral(), neutral());
    return { engine, helper: engine.helpers[0]! };
  };

  it('rides its anchor when spawned with bindtime', () => {
    /* Without this a clone stayed behind when its owner walked away, which is
       the most visible failure a helper can have. `bindtime` is the spawn-time
       form of `BindToParent`. */
    const { engine, helper } = spawn({ bindtime: '30', postype: 'p1' });
    expect(helper.bind).not.toBeNull();
    // One tick has elapsed since the spawn, so one tick of the budget is spent.
    expect(helper.bind?.time).toBe(29);
    expect(helper.bind?.anchor).toBe(engine.fighters[0]);
  });

  it('treats a negative bindtime as lasting the helper out', () => {
    const { helper } = spawn({ bindtime: '-1' });
    // -1 is MUGEN's "for the helper's whole life", stored as unbounded.
    expect(helper.bind?.time).toBe(-1);
  });

  it('does not bind when bindtime is absent or zero', () => {
    expect(spawn({}).helper.bind).toBeNull();
    expect(spawn({ bindtime: '0' }).helper.bind).toBeNull();
  });
});
