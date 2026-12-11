/* data/common1.cns parity.

   Every MUGEN character leaves its standing, walking, jumping, landing, running,
   guarding and get-hit behaviour to the engine's `data/common1.cns`, which ships
   with MUGEN and not with the character. The engine used to model those states
   as numbers it knew about plus hard-coded TypeScript, and the numbers were
   wrong: 130 was called "Low Guard", 140 "Air Guard", 150 the victory pose, and
   the landing state 50 did not exist in KFM's animation table at all.

   These tests pin the parts a player can see - the jump arc lands on animation
   47, the guard chain runs 120 -> 130 -> 150 -> 151 -> 130, the loser stays down
   - plus the state table itself, so nobody can quietly renumber it again.

   Reference: Ikemen-GO `data/common1.cns.zss`. */

import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { getBuiltinStage } from '../src/data/art';
import { FightStage } from '../src/data/types';
import { FightEngine } from '../src/fight/engine';
import { createNativeFighter } from '../src/fight/nativeArt';
import { importMugenFighter, MugenFile } from '../src/fight/mugen/import';
import { commonStates, getHitAnim, guardHitAnim, shakeForStance } from '../src/fight/mugen/commonStates';
import { commonStateControllers } from '../src/fight/mugen/commonControllers';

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

const kfm = () => importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value;

function stage(): FightStage {
  const builtin = getBuiltinStage('verdant');
  return {
    id: 'stage_common1',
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

const neutral = () => ({ up: false, down: false, left: false, right: false, buttons: [] as string[] });

function engineWith(defenderAt: number) {
  const engine = new FightEngine({
    stage: stage(),
    sides: [
      { fighter: createNativeFighter({ name: 'Attacker', palette: 'crimson' }), ai: false },
      { fighter: kfm(), ai: false },
    ],
    rounds: 1,
    timerSeconds: 90,
    autoStart: true,
  });
  for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
  engine.fighters[0].x = 300;
  engine.fighters[1].x = defenderAt;
  return engine;
}

describe('the common1.cns state table', () => {
  it('numbers the states the way the file does', () => {
    const states = new Map(commonStates({ hasAnim: () => true }).map((state) => [state.id, state]));
    // The guard chain. The engine used to call 130 "Low Guard" and 140 "Air
    // Guard", so a character overriding 130 got no crouch guard at all.
    expect(states.get(120)?.name).toBe('Guard Start');
    expect(states.get(130)?.name).toBe('Stand Guard');
    expect(states.get(130)?.type).toBe('S');
    expect(states.get(131)?.name).toBe('Crouch Guard');
    expect(states.get(131)?.type).toBe('C');
    expect(states.get(132)?.name).toBe('Air Guard');
    expect(states.get(132)?.type).toBe('A');
    expect(states.get(140)?.name).toBe('Guard End');
    expect(states.get(140)?.ctrl).toBe(true);
    // 150 is the guard *hit*, not a victory pose.
    expect(states.get(150)?.name).toBe('Stand Guard Hit');
    expect(states.get(150)?.type).toBe('S');
    expect(states.get(152)?.type).toBe('C');
    expect(states.get(154)?.type).toBe('A');
    // The jump: 40 starts it, 50 is airborne, 52 is the landing with anim 47.
    expect(states.get(40)?.name).toBe('Jump Start');
    expect(states.get(50)?.name).toBe('Jump Up');
    expect(states.get(50)?.type).toBe('A');
    expect(states.get(52)?.name).toBe('Jump Land');
    expect(states.get(52)?.anim).toBe(47);
    // Winning poses live at 180+, and losing at 170.
    expect(states.get(170)?.name).toBe('Lose');
    expect(states.get(180)?.name).toBe('Win');
    expect(states.get(181)?.name).toBe('Win Pose');
    // The table itself is untagged: `withFallbackStates` marks the entries it
    // actually inserts, so a character's own override stays unmarked.
    const all = commonStates({ hasAnim: () => true });
    expect(all.every((state) => state.common === undefined)).toBe(true);
  });

  it('leaves states the character authored alone', () => {
    const fighter = kfm();
    // KFM authors 170 (lose), 180 (win) and 181 (win pose) himself, and they
    // must survive the merge.
    for (const id of [170, 180, 181, 191]) {
      const state = fighter.states.find((entry) => entry.id === id);
      expect(state, `state ${id}`).toBeDefined();
      expect(state?.common).not.toBe(true);
    }
    // The ones he relies on common1.cns for are tagged.
    for (const id of [0, 20, 52, 130, 5000, 5110]) {
      const state = fighter.states.find((entry) => entry.id === id);
      expect(state, `state ${id}`).toBeDefined();
      expect(state?.common, `state ${id} should be tagged common`).toBe(true);
    }
  });

  it('derives the get-hit animation from animType the way IkSys_GetHitShaking does', () => {
    const has = (id: number) => id === 5000 || id === 5001 || id === 5002 || id === 5051;
    expect(getHitAnim(5000, 0, has)).toBe(5000);
    expect(getHitAnim(5000, 1, has)).toBe(5001);
    expect(getHitAnim(5000, 2, has)).toBe(5002);
    // `animType 3` and `5` fall back to the air-hit animation.
    expect(getHitAnim(5000, 3, has)).toBe(5030);
    // `animType 4/5` use 5051+ when the character has it.
    expect(getHitAnim(5000, 4, has)).toBe(5051);
    expect(getHitAnim(5000, 4, () => false)).toBe(5004);
    expect(shakeForStance('S')).toBe(5000);
    expect(shakeForStance('C')).toBe(5010);
    expect(shakeForStance('A')).toBe(5020);
  });

  it('picks the guard-hit state from the stance', () => {
    expect(guardHitAnim('S', null, () => true)).toEqual({ state: 150, anim: 150 });
    expect(guardHitAnim('S', 'holddown', () => true)).toEqual({ state: 152, anim: 151 });
    expect(guardHitAnim('A', null, () => true)).toEqual({ state: 154, anim: 152 });
  });

  it('gives the transcribed states real controller bodies', () => {
    // The states the engine drives itself stay empty so two owners never race
    // for the same transition.
    for (const id of [20, 100]) {
      expect(commonStateControllers(id).length, `state ${id} should have no body`).toBe(0);
    }
    // The ones that are pure state logic have one.
    for (const id of [0, 10, 11, 12, 40, 52, 130, 131, 150, 170, 190, 191, 5000, 5001, 5050, 5100, 5120, 5150]) {
      expect(commonStateControllers(id).length, `state ${id} should have a body`).toBeGreaterThan(0);
    }
    // 5001 is `IkSys_GetHitKnockedBack`: bleed the slide off, then recover.
    const knockback = commonStateControllers(5001);
    expect(knockback.map((c) => c.type)).toContain('VelMul');
    expect(knockback.find((c) => c.type === 'ChangeState')?.params).toEqual(
      expect.arrayContaining([{ key: 'value', value: '0' }]),
    );
  });
});

describe('common1.cns behaviour in a match', () => {
  it('plays the authored jump arc: 40 -> 50 -> 52 (animation 47) -> 0', () => {
    const engine = engineWith(400);
    // Jump the *attacker*: the defender is the imported KFM, who has to be the
    // one being observed, so put KFM next to a dummy that does nothing.
    const fighter = engine.fighters[1];
    engine.update(neutral(), { ...neutral(), up: true });
    const states: number[] = [];
    const anims = new Map<number, number>();
    for (let i = 0; i < 140; i++) {
      engine.update(neutral(), neutral());
      if (states[states.length - 1] !== fighter.stateNo) {
        states.push(fighter.stateNo);
        anims.set(fighter.stateNo, fighter.animNo);
      }
    }
    expect(states).toContain(40);
    expect(states).toContain(50);
    expect(states).toContain(52);
    // The landing plays the character's own jump-down animation, not the idle
    // pose: KFM ships 47 and no animation 50.
    expect(anims.get(52)).toBe(47);
    expect(states[states.length - 1]).toBe(0);
    expect(fighter.ctrl).toBe(true);
    expect(fighter.y).toBe(0);
  });

  it('runs the guard chain 120 -> 130 -> 150 -> 151 -> 130 while blocking', () => {
    const engine = engineWith(360);
    const [attacker, defender] = engine.fighters;
    const states: number[] = [];
    for (let round = 0; round < 2; round++) {
      attacker.setState(200, true);
      for (let i = 0; i < 30; i++) {
        // P2 faces left, so its "back" is right.
        attacker.x = 300;
        defender.x = 360;
        engine.update(neutral(), { ...neutral(), right: true });
        if (states[states.length - 1] !== defender.stateNo) states.push(defender.stateNo);
      }
    }
    // The stance is the guard, not the walk.
    expect(states).toContain(130);
    expect(states).not.toContain(20);
    // The block is a guard hit, then its knock-back, then back to the stance.
    expect(states).toContain(150);
    expect(states).toContain(151);
    expect(states.indexOf(150)).toBeLessThan(states.indexOf(151));
    expect(states.lastIndexOf(130)).toBeGreaterThan(states.indexOf(151));
    // A blocked hit does not put the defender in the get-hit chain.
    expect(states).not.toContain(5000);
  });

  it('crouch-guards in 131 and takes the crouch guard hit in 152', () => {
    const engine = engineWith(360);
    const [attacker, defender] = engine.fighters;
    const states: number[] = [];
    attacker.setState(200, true);
    for (let i = 0; i < 26; i++) {
      attacker.x = 300;
      defender.x = 360;
      engine.update(neutral(), { ...neutral(), right: true, down: true });
      if (states[states.length - 1] !== defender.stateNo) states.push(defender.stateNo);
    }
    expect(states).toContain(131);
    expect(states).toContain(152);
    expect(states).not.toContain(5010);
  });

  it('carries a throw through the attacker\'s own states', () => {
    /* KFM's throw is two halves: `p2stateno = 820` puts the victim in his file,
       `p1stateno = 810` moves KFM into his own carry state. The carry animation
       is driven by thirteen TargetBind controllers that place the victim along
       the arc, then TargetState 821 launches them. */
    const engine = new FightEngine({
      stage: stage(),
      sides: [
        { fighter: kfm(), ai: false },
        // A plain fighter with none of KFM's states: the throw still has to
        // work, by resolving 820/821 against KFM's table on the victim's behalf.
        { fighter: createNativeFighter({ name: 'Dummy', palette: 'crimson' }), ai: false },
      ],
      rounds: 1,
      timerSeconds: 90,
      autoStart: true,
    });
    for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
    const [attacker, victim] = engine.fighters;
    attacker.x = 300;
    victim.x = 308;
    engine.update({ ...neutral(), right: true }, neutral());
    engine.update({ ...neutral(), right: true }, neutral());
    engine.update({ ...neutral(), right: true, buttons: ['y'] }, neutral());

    /* The HitDef that grabs sits a few frames into 800, so 810 follows. */
    if (victim.stateNo !== 820) expect(attacker.stateNo).toBe(800);
    for (let i = 0; i < 10 && victim.stateNo !== 820; i++) {
      engine.update({ ...neutral(), right: true }, neutral());
    }
    expect(victim.stateNo).toBe(820);
    expect(attacker.stateNo).toBe(810);
    /* TargetBind must place the victim and keep the binding. It used to share a
       case with TargetDrop, so the very first bind released the victim - the
       throw dropped them where they stood and never did its damage. */
    expect(victim.lastHitVars.isbound).toBe(1);
    expect(victim.stateOwner).toBe(attacker);
    /* KFM's first bind is `pos = 112,0` at 1280x720 localcoord, i.e. ~37 world
       units in front of him. Before the fix the victim was still where the grab
       caught them (8 units away) and the binding was already gone. */
    expect(victim.x).toBeGreaterThan(attacker.x + 20);

    let peak = 0;
    const states: number[] = [];
    for (let i = 0; i < 160; i++) {
      engine.update({ ...neutral(), right: true }, neutral());
      if (states[states.length - 1] !== victim.stateNo) states.push(victim.stateNo);
      peak = Math.max(peak, -victim.y);
    }
    // Carried, launched, and flung clear of the floor...
    expect(states).toContain(820);
    expect(states).toContain(821);
    expect(peak).toBeGreaterThan(100);
    // ...it lands, takes the throw's damage and gets up under its own power.
    expect(victim.life).toBeLessThan(victim.maxLife);
    expect(victim.stateNo).toBe(0);
    expect(attacker.stateNo).not.toBe(810);
  });

  it('leaves the loser lying down and gives the winner its own pose', () => {
    // Close enough for a jab to connect (the native punch reaches ~70 units).
    const engine = engineWith(360);
    const [attacker, loser] = engine.fighters;
    loser.life = 40;
    for (let i = 0; i < 400; i++) {
      const buttons = i % 14 === 0 ? ['y'] : i % 20 === 0 ? ['x'] : [];
      engine.update({ ...neutral(), buttons }, neutral());
      engine.drainSounds();
    }
    expect(loser.life).toBe(0);
    /* `if !alive { changeState 5050 }` plus the round ending: the body stays on
       the floor instead of standing back up to keep fighting. A KO'd fighter
       ends in 5150 ("lying defeated") - common1.cns 5110 hands a dead character
       to 5150 and 5150 has no exit. It used to sit in 5040 and then be pulled
       through 5120 back to neutral, so a KO'd fighter kept popping up. */
    expect(loser.stateNo).toBe(5150);
    expect(loser.ctrl).toBe(false);
    // A defeated fighter is out of reach, so the winner cannot combo the body.
    expect(loser.isInvulnerable()).toBe(true);
    // The winner takes its own win pose (KFM: 180 -> 181), not the guard hit.
    expect(attacker.stateNo).toBe(180);
  });
});
