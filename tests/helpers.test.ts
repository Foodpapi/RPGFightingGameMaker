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
function withHelperStates(kfm: Fighter, options: { pos?: string; removeTime?: string; attack?: boolean } = {}): Fighter {
  const { pos = '120,-50', removeTime = '60', attack = false } = options;
  kfm.states.push({
    id: 7000,
    name: 'Test Spawn',
    type: 'S',
    moveType: 'A',
    physics: 'S',
    anim: 0,
    ctrl: false,
    controllers: [controller('Helper', { stateno: '7010', id: '42', pos, removetime: removeTime })],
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
