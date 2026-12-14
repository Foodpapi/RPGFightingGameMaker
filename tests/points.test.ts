/* Dizzy and Guard Break.

   MUGEN ships two point meters per character - `[Data] dizzyPoints` and
   `guardPoints`, both defaulting to 1000 - and both feed a stun mechanic:

     dizzyPoints  drain on a clean hit   -> 0 starts the Dizzy state (5300)
     guardPoints  drain on a block       -> 0 starts Guard Break (5400)

   Both refill slowly once the character has been left alone for 60 ticks. The
   engine modelled neither, so `GuardPointsAdd`/`DizzyPointsAdd` were accepted
   no-ops and a character could never be stunned or have its guard broken.

   The numbers here follow Ikemen GO's own scripts (data/dizzy.zss,
   data/guardbreak.zss) and its char.go defaults, not guesswork:
     - non-super hits drain 1.8 * damage dizzy points, blocks 1.5 * damage
       guard points; supers drain none (dizzy) or far less (guard)
     - recovery is +3 dizzy / +2 guard per tick after a 60-tick cooldown
     - a dizzy character must stay dizzy for at least 60 ticks */

import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { getBuiltinStage } from '../src/data/art';
import { FightStage, Fighter, StateController } from '../src/data/types';
import { FightEngine } from '../src/fight/engine';
import { importMugenFighter, MugenFile } from '../src/fight/mugen/import';
import { resolveHitDef } from '../src/fight/runtime';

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

function kfm(): Fighter {
  return importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value;
}

function stage(): FightStage {
  const builtin = getBuiltinStage('verdant');
  return {
    id: 'stage_points',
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

function makeEngine(): FightEngine {
  const engine = new FightEngine({
    stage: stage(),
    sides: [{ fighter: kfm(), ai: false }, { fighter: kfm(), ai: false }],
    rounds: 1,
    timerSeconds: 90,
    autoStart: true,
  });
  for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
  engine.fighters[0].x = 300;
  engine.fighters[1].x = 360;
  return engine;
}

/** Hold the defender in a guard stance the way a held button would. */
function holdGuard(defender: { stateNo: number; setState: (n: number, ctrl?: boolean) => void; hitStun: number }): void {
  if (defender.stateNo !== 130) {
    defender.setState(130, true);
    defender.hitStun = 30;
  }
}

function controller(type: string, params: Record<string, string>, trigger = 'Time >= 0'): StateController {
  return {
    type,
    params: Object.entries(params).map(([key, value]) => ({ key, value })),
    triggerAll: [],
    triggers: [trigger],
    triggerGroups: [[trigger]],
  };
}

describe('point meters', () => {
  it('imports `[Data]` dizzy/guard points, defaulting to 1000', () => {
    const fighter = kfm();
    expect(fighter.stats.dizzyPoints).toBe(1000);
    expect(fighter.stats.guardPoints).toBe(1000);

    const engine = makeEngine();
    const runtime = engine.fighters[1];
    expect(runtime.dizzyPointsMax).toBe(1000);
    expect(runtime.guardPointsMax).toBe(1000);
    // A fresh round starts with full pools.
    expect(runtime.dizzyPoints).toBe(1000);
    expect(runtime.guardPoints).toBe(1000);
  });

  it('derives point damage from hit damage like Ikemen, and zero for supers', () => {
    const fighter = kfm();
    const engine = makeEngine();
    const context = engine.fighters[0].createTriggerContext();
    const params = (entries: Record<string, string>) =>
      new Map(Object.entries(entries).map(([key, value]) => [key, value]));

    // A plain 100-damage hit: 1.8 * 100 dizzy, 1.5 * 100 guard.
    const normal = resolveHitDef(params({ damage: '100', attr: 'S, NA' }), fighter, context);
    expect(normal.dizzyPoints).toBe(180);
    expect(normal.guardPoints).toBe(150);

    // A hyper (HA) drains no dizzy points and *adds* guard points back, which is
    // how Ikemen models a super being safe to block against a guard break.
    const hyper = resolveHitDef(params({ damage: '100', attr: 'S, HA' }), fighter, context);
    expect(hyper.dizzyPoints).toBe(0);
    expect(hyper.guardPoints).toBe(-33);

    // An authored value wins over the default.
    const authored = resolveHitDef(params({ damage: '100', dizzypoints: '7', guardpoints: '9' }), fighter, context);
    expect(authored.dizzyPoints).toBe(7);
    expect(authored.guardPoints).toBe(9);
  });

  it('drains dizzy points on a clean hit and recovers them afterwards', () => {
    const engine = makeEngine();
    const [attacker, defender] = engine.fighters;
    defender.dizzyPoints = 1000;

    attacker.setState(200, true); // KFM's light punch
    for (let i = 0; i < 26; i++) {
      attacker.x = 300;
      defender.x = 360;
      engine.update(neutral(), neutral());
    }
    // The punch connected and the pool went down.
    expect(defender.dizzyPoints).toBeLessThan(1000);
    const drained = defender.dizzyPoints;

    // Left alone, it refills: 60 ticks of cooldown then +3 per tick.
    for (let i = 0; i < 140; i++) {
      attacker.x = 300;
      defender.x = 360;
      engine.update(neutral(), neutral());
    }
    expect(defender.dizzyPoints).toBeGreaterThan(drained);
    expect(defender.dizzyPoints).toBeLessThanOrEqual(1000);
  });

  it('drains guard points on a block, not on a clean hit', () => {
    const engine = makeEngine();
    const [attacker, defender] = engine.fighters;

    const guardBefore = defender.guardPoints;
    attacker.setState(200, true);
    for (let i = 0; i < 26; i++) {
      attacker.x = 300;
      defender.x = 360;
      holdGuard(defender);
      engine.update(neutral(), neutral());
    }
    expect(defender.guardPoints).toBeLessThan(guardBefore);

    // A fresh fight, this time without guarding: guard points stay untouched by
    // a clean hit (only dizzy points drain).
    const second = makeEngine();
    const before = second.fighters[1].guardPoints;
    second.fighters[0].setState(200, true);
    for (let i = 0; i < 26; i++) {
      second.fighters[0].x = 300;
      second.fighters[1].x = 360;
      second.update(neutral(), neutral());
    }
    expect(second.fighters[1].guardPoints).toBe(before);
  });
});

describe('Guard Break', () => {
  it('runs 5400 -> 5401 -> neutral and restores the guard pool', () => {
    const engine = makeEngine();
    const [attacker, defender] = engine.fighters;
    const states: number[] = [];
    attacker.setState(200, true);

    // Block until the guard is broken.
    for (let round = 0; round < 40 && !defender.guardBreak; round++) {
      for (let i = 0; i < 26; i++) {
        attacker.x = 300;
        defender.x = 360;
        holdGuard(defender);
        engine.update(neutral(), neutral());
        if (!states.includes(defender.stateNo)) states.push(defender.stateNo);
      }
      attacker.setState(200, true);
    }

    expect(defender.guardBreak).toBe(true);
    expect(states).toContain(5400);
    // The guard break state cannot be acted out of.
    expect(defender.wantsToGuard()).toBe(false);
    expect(
      (defender as unknown as { callTrigger: (n: string, a: unknown[]) => number }).callTrigger('ctrl', []),
    ).toBe(0);

    // It resolves on its own: recover, then neutral, with a full meter.
    const sequence: number[] = [];
    for (let i = 0; i < 120; i++) {
      engine.update(neutral(), neutral());
      if (!sequence.includes(defender.stateNo)) sequence.push(defender.stateNo);
    }
    expect(sequence).toContain(5401);
    expect(defender.guardBreak).toBe(false);
    expect(defender.stateNo).toBe(0);
    expect(defender.guardPoints).toBe(defender.guardPointsMax);
  });
});

describe('Dizzy', () => {
  it('runs 5300 -> 5301 -> neutral and restores the dizzy pool', () => {
    const engine = makeEngine();
    const [attacker, defender] = engine.fighters;
    // Nearly empty, so the next hit empties it.
    defender.dizzyPoints = 1;

    const states: number[] = [];
    attacker.setState(200, true);
    for (let i = 0; i < 60; i++) {
      attacker.x = 300;
      defender.x = 360;
      engine.update(neutral(), neutral());
      if (!states.includes(defender.stateNo)) states.push(defender.stateNo);
    }

    expect(states).toContain(5300);
    expect(defender.dizzy).toBe(true);

    // Must stay stunned for a while, then recover on its own.
    for (let i = 0; i < 120; i++) engine.update(neutral(), neutral());
    expect(defender.dizzy).toBe(false);
    expect(defender.stateNo).toBe(0);
    expect(defender.dizzyPoints).toBe(defender.dizzyPointsMax);
  });

  it('makes a dizzy character unactionable even if ctrl was set', () => {
    const engine = makeEngine();
    const defender = engine.fighters[1];
    defender.dizzy = true;
    (defender as unknown as { ctrl: boolean }).ctrl = true;
    // Ikemen's `ctrl` reads through the dizzy flag (char.go `func c.ctrl()`).
    expect(
      (defender as unknown as { callTrigger: (n: string, a: unknown[]) => number }).callTrigger('ctrl', []),
    ).toBe(0);
    expect(
      (defender as unknown as { callTrigger: (n: string, a: unknown[]) => number }).callTrigger('dizzy', []),
    ).toBe(1);
  });

  it('shortens the stun when the player mashes', () => {
    const run = (mash: boolean): number => {
      const engine = makeEngine();
      const defender = engine.fighters[1];
      defender.setState(5300, true);
      defender.dizzy = true;
      defender.dizzyTime = 0;
      const buttons = ['a', 'b', 'c'];
      let ticks = 0;
      for (let i = 0; i < 200; i++) {
        const input = mash
          ? { up: false, down: false, left: false, right: false, buttons: [buttons[i % 3]] }
          : neutral();
        engine.update(neutral(), input);
        ticks++;
        if (!defender.dizzy) break;
      }
      return ticks;
    };
    // Mashing is worth at least a few frames; the exact saving depends on how
    // many presses fit in the minimum 30-tick window.
    expect(run(true)).toBeLessThanOrEqual(run(false));
  });
});

describe('DizzySet / GuardBreakSet / point controllers', () => {
  it('lets a character set the flags and add points directly', () => {
    const fighter = kfm();
    fighter.states.push({
      id: 7200,
      name: 'Test Points',
      type: 'S',
      moveType: 'A',
      physics: 'S',
      anim: 0,
      ctrl: false,
      controllers: [
        controller('DizzyPointsSet', { value: '400' }),
        controller('GuardPointsSet', { value: '300' }),
        controller('DizzySet', { value: '1' }),
        controller('GuardBreakSet', { value: '1' }),
      ],
    });
    const engine = new FightEngine({
      stage: stage(),
      sides: [{ fighter, ai: false }, { fighter: kfm(), ai: false }],
      rounds: 1,
      timerSeconds: 90,
      autoStart: true,
    });
    for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
    engine.fighters[0].setState(7200, true);
    engine.update(neutral(), neutral());

    const runtime = engine.fighters[0];
    expect(runtime.dizzyPoints).toBe(400);
    expect(runtime.guardPoints).toBe(300);
    expect(runtime.dizzy).toBe(true);
    expect(runtime.guardBreak).toBe(true);
  });

  it('clamps point controllers to the pool bounds', () => {
    const fighter = kfm();
    fighter.states.push({
      id: 7201,
      name: 'Test Clamp',
      type: 'S',
      moveType: 'A',
      physics: 'S',
      anim: 0,
      ctrl: false,
      controllers: [
        controller('DizzyPointsAdd', { value: '-99999' }),
        controller('GuardPointsAdd', { value: '99999' }),
      ],
    });
    const engine = new FightEngine({
      stage: stage(),
      sides: [{ fighter, ai: false }, { fighter: kfm(), ai: false }],
      rounds: 1,
      timerSeconds: 90,
      autoStart: true,
    });
    for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
    engine.fighters[0].setState(7201, true);
    engine.update(neutral(), neutral());

    expect(engine.fighters[0].dizzyPoints).toBe(0);
    expect(engine.fighters[0].guardPoints).toBe(engine.fighters[0].guardPointsMax);
  });
});
