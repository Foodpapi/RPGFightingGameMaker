/* Explod `postype`, and `bindtime`.

   Every explod used to be placed relative to its owner's axis:

       x = owner.x + pos.x * owner.facing

   which meant `postype = p2` put a hit spark on the *attacker* instead of the
   victim, and `front`/`back` ignored the body edge entirely. That is visible
   immediately on any character whose hit effects or dust are anchored to the
   opponent's body.

   The resolver follows Ikemen GO's `helperPos` (char.go), which is the
   authoritative implementation:

     p1     owner's axis,        offset mirrored by owner.facing
     p2     the opponent's axis, offset mirrored by opponent.facing
     front  the body edge the owner faces,   offset UNMIRRORED
     back   the body edge behind the owner,  offset UNMIRRORED
     left   owner's left edge in absolute terms,  offset unmirrored
     right  owner's right edge in absolute terms, offset unmirrored
     none   absolute stage coordinates           offset unmirrored

   Explods also report `facing = facing * anchor.facing`, so an effect authored
   facing forward appears on the correct side of a mirrored parent. */

import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { getBuiltinStage } from '../src/data/art';
import { FightStage, Fighter, StateController } from '../src/data/types';
import { FightEngine } from '../src/fight/engine';
import type { ResolvedHitDef } from '../src/fight/runtime';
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

function kfm(): Fighter {
  return importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value;
}

function stage(): FightStage {
  const builtin = getBuiltinStage('verdant');
  return {
    id: 'stage_postype',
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

function controller(type: string, params: Record<string, string>): StateController {
  return {
    type,
    params: Object.entries(params).map(([key, value]) => ({ key, value })),
    triggerAll: [],
    triggers: ['Time = 0'],
    triggerGroups: [['Time = 0']],
  };
}

/** A fighter with a one-shot state holding the given controllers. */
function withState(fighter: Fighter, id: number, controllers: StateController[]): Fighter {
  fighter.states.push({
    id,
    name: `Test Postype ${id}`,
    type: 'S',
    moveType: 'A',
    physics: 'S',
    anim: 0,
    ctrl: false,
    controllers,
  });
  return fighter;
}

function makeEngine(fighter: Fighter): FightEngine {
  const engine = new FightEngine({
    stage: stage(),
    sides: [{ fighter, ai: false }, { fighter: kfm(), ai: false }],
    rounds: 1,
    timerSeconds: 90,
    autoStart: true,
  });
  for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
  // KFM's body is ~21.3 wide in front and ~20 behind at this scale; keep the two
  // fighters well apart so nothing is pushed or moved by collision.
  engine.fighters[0].x = 300;
  engine.fighters[1].x = 420;
  return engine;
}

const UNIT = 1 / 3; // KFM's localcoord scale: 3 authored units per world unit

describe('explod postype', () => {
  it('anchors p1 on the owner and p2 on the opponent', () => {
    const engine = makeEngine(withState(kfm(), 7300, [
      controller('Explod', { anim: '0', postype: 'p1', pos: '40,-20' }),
      controller('Explod', { anim: '0', postype: 'p2', pos: '40,-20' }),
    ]));
    engine.fighters[0].facing = 1;
    engine.fighters[1].facing = -1;
    engine.fighters[0].setState(7300, true);
    engine.update(neutral(), neutral());

    const byPostype = new Map(engine.explods.map((explod) => [explod.postype, explod]));
    const p1 = byPostype.get('p1')!;
    const p2 = byPostype.get('p2')!;

    // p1: owner axis + pos.x * owner.facing (owner faces right).
    expect(p1.x).toBeCloseTo(300 + 40 * UNIT, 1);
    expect(p1.y).toBeCloseTo(-20 * UNIT, 1);

    // p2: opponent axis, offset mirrored by the *opponent's* facing (-1).
    expect(p2.x).toBeCloseTo(420 - 40 * UNIT, 1);
    expect(p2.y).toBeCloseTo(-20 * UNIT, 1);

    // The opponent is to the right, so a p2-anchored spark really is right of p1.
    expect(p2.x).toBeGreaterThan(p1.x);
  });

  it('anchors front and back on the body edges', () => {
    const engine = makeEngine(withState(kfm(), 7301, [
      controller('Explod', { anim: '0', postype: 'front', pos: '10,0' }),
      controller('Explod', { anim: '0', postype: 'back', pos: '10,0' }),
    ]));
    const owner = engine.fighters[0];
    owner.facing = 1;
    owner.setState(7301, true);
    engine.update(neutral(), neutral());

    const byPostype = new Map(engine.explods.map((explod) => [explod.postype, explod]));
    const front = byPostype.get('front')!;
    const back = byPostype.get('back')!;
    const frontWidth = owner.frontBodyWidth();
    const backWidth = owner.backBodyWidth();

    // `front` sits past the leading edge; `back` sits behind the trailing edge.
    // Both offsets are applied unmirrored - Ikemen's own comment notes that
    // "postype = front does not cause pos to invert based on facing".
    expect(front.x).toBeCloseTo(owner.x + frontWidth + 10 * UNIT, 1);
    expect(back.x).toBeCloseTo(owner.x - backWidth + 10 * UNIT, 1);
    expect(front.x).toBeGreaterThan(owner.x);
    expect(back.x).toBeLessThan(owner.x);
  });

  it('treats left and right as absolute edges and none as stage coordinates', () => {
    const engine = makeEngine(withState(kfm(), 7302, [
      controller('Explod', { anim: '0', postype: 'left', pos: '5,0' }),
      controller('Explod', { anim: '0', postype: 'right', pos: '5,0' }),
      controller('Explod', { anim: '0', postype: 'none', pos: '200,-100' }),
    ]));
    const owner = engine.fighters[0];
    owner.facing = 1;
    owner.setState(7302, true);
    engine.update(neutral(), neutral());

    const byPostype = new Map(engine.explods.map((explod) => [explod.postype, explod]));
    // `left`/`right` are not mirrored by facing, unlike p1.
    expect(byPostype.get('left')!.x).toBeCloseTo(owner.leftEdge() + 5 * UNIT, 1);
    expect(byPostype.get('right')!.x).toBeCloseTo(owner.rightEdge() + 5 * UNIT, 1);
    // `none` ignores the owner entirely: absolute stage coordinates.
    expect(byPostype.get('none')!.x).toBeCloseTo(200 * UNIT, 1);
    expect(byPostype.get('none')!.y).toBeCloseTo(-100 * UNIT, 1);
  });

  it('reads a comma-list `pos` instead of collapsing it to zero', () => {
    // `pos = 60,-40` evaluated as a single expression is 0, which used to park
    // every explod exactly on its owner's axis.
    const engine = makeEngine(withState(kfm(), 7303, [
      controller('Explod', { anim: '0', postype: 'p1', pos: '60,-40' }),
    ]));
    engine.fighters[0].facing = 1;
    engine.fighters[0].setState(7303, true);
    engine.update(neutral(), neutral());
    const explod = engine.explods[0];
    expect(explod.x).not.toBeCloseTo(engine.fighters[0].x, 0);
    expect(explod.x).toBeCloseTo(engine.fighters[0].x + 60 * UNIT, 1);
    expect(explod.y).toBeCloseTo(-40 * UNIT, 1);
  });

  it('mirrors both the offset and the drawn facing with a left-facing owner', () => {
    const engine = makeEngine(withState(kfm(), 7304, [
      controller('Explod', { anim: '0', postype: 'p1', pos: '40,0' }),
    ]));
    // Owner now on the right of its opponent, facing left.
    engine.fighters[0].x = 500;
    engine.fighters[1].x = 300;
    engine.fighters[0].facing = -1;
    engine.fighters[0].setState(7304, true);
    engine.update(neutral(), neutral());

    const explod = engine.explods[0];
    // Placed to the owner's left (in its facing), and drawn facing left with it:
    // Ikemen's setPos sets `e.facing = c.facing` for p1/p2, so an effect spawned
    // by a left-facing character is mirrored along with them.
    expect(explod.x).toBeCloseTo(500 - 40 * UNIT, 1);
    expect(explod.facing).toBe(-1);
  });
});

describe('explod bindtime', () => {
  it('tracks the owner while bound instead of drifting', () => {
    const engine = makeEngine(withState(kfm(), 7305, [
      controller('Explod', { anim: '0', postype: 'p1', pos: '30,0', bindtime: '-1' }),
    ]));
    engine.fighters[0].setState(7305, true);
    engine.update(neutral(), neutral());
    const explod = engine.explods[0];
    const offset = explod.x - engine.fighters[0].x;

    // Move the owner 50 units. A bound explod must follow; an unbound one would
    // stay where it spawned.
    for (let i = 0; i < 10; i++) {
      engine.fighters[0].x += 5;
      engine.update(neutral(), neutral());
    }
    expect(engine.fighters[0].x).toBeCloseTo(350, 0);
    expect(explod.x - engine.fighters[0].x).toBeCloseTo(offset, 1);
  });

  it('releases the explod when bindtime runs out', () => {
    const engine = makeEngine(withState(kfm(), 7306, [
      controller('Explod', { anim: '0', postype: 'p1', pos: '30,0', bindtime: '3', vel: '0,0' }),
    ]));
    engine.fighters[0].setState(7306, true);
    engine.update(neutral(), neutral());
    const explod = engine.explods[0];

    // Bound for three frames, then released.
    for (let i = 0; i < 3; i++) engine.update(neutral(), neutral());
    expect(explod.bindTime).toBe(0);
    const releasedX = explod.x;

    engine.fighters[0].x += 60;
    engine.update(neutral(), neutral());
    // A released explod stays put even though its owner walked away.
    expect(explod.x).toBeCloseTo(releasedX, 1);
  });

  it('keeps an explicitly unbound explod in place while the owner moves', () => {
    // `bindtime` defaults to 1, so being truly static has to be asked for.
    const engine = makeEngine(withState(kfm(), 7307, [
      controller('Explod', { anim: '0', postype: 'p1', pos: '30,0', bindtime: '0' }),
    ]));
    engine.fighters[0].setState(7307, true);
    engine.update(neutral(), neutral());
    const spawnedX = engine.explods[0].x;

    engine.fighters[0].x += 60;
    engine.update(neutral(), neutral());
    expect(engine.explods[0].x).toBeCloseTo(spawnedX, 1);
  });

  it('defaults bindtime to 1, binding a new explod for its first tick', () => {
    const engine = makeEngine(withState(kfm(), 7308, [
      controller('Explod', { anim: '0', postype: 'p1', pos: '30,0' }),
    ]));
    engine.fighters[0].setState(7308, true);
    engine.update(neutral(), neutral());
    const explod = engine.explods[0];
    // MUGEN's Explod defaults bindtime to 1 ("not documented but confirmed").
    expect(explod.bindTime).toBe(1);

    engine.fighters[0].x += 60;
    engine.update(neutral(), neutral());
    // It followed the owner across that one bound tick...
    expect(explod.x - engine.fighters[0].x).toBeCloseTo(30 * UNIT, 1);
    expect(explod.bindTime).toBe(0);

    engine.fighters[0].x += 60;
    engine.update(neutral(), neutral());
    // ...and is released afterwards.
    expect(explod.x).not.toBeCloseTo(engine.fighters[0].x + 30 * UNIT, 0);
  });
});

describe('ModifyExplod', () => {
  it('re-targets an existing explod instead of spawning another', () => {
    // Both states must exist before the engine is built: it resolves state ids
    // at construction, so a state pushed afterwards is invisible to the runtime.
    const fighter = kfm();
    withState(fighter, 7309, [
      controller('Explod', { anim: '0', postype: 'p1', pos: '30,0', bindtime: '0' }),
    ]);
    withState(fighter, 7310, [
      controller('ModifyExplod', { id: '-1', postype: 'p2', pos: '10,0' }),
    ]);
    const engine = makeEngine(fighter);
    const owner = engine.fighters[0];
    owner.setState(7309, true);
    engine.update(neutral(), neutral());
    expect(engine.explods).toHaveLength(1);
    const before = engine.explods[0].x;

    engine.fighters[1].x = 420;
    owner.setState(7310, true);
    engine.update(neutral(), neutral());
    // Still exactly one explod: ModifyExplod must not duplicate it.
    expect(engine.explods).toHaveLength(1);
    // ...and it moved to the new anchor (the opponent's axis).
    expect(engine.explods[0].postype).toBe('p2');
    expect(engine.explods[0].x).not.toBeCloseTo(before, 1);
    expect(engine.explods[0].x).toBeCloseTo(420 - 10 * UNIT, 1);
  });
});

describe('explod identity', () => {
  /* `id` is how a character addresses an explod later: RemoveExplod, ExplodBindTime
     and ModifyExplod all select by it. Matching on the animation number instead
     meant two explods from the same animation could not be told apart. */

  it('removes only the explod whose id was named', async () => {
    const { FightEngine } = await import('../src/fight/engine');
    const engine = makeEngine(kfm());
    const owner = engine.fighters[0]!;
    const spawn = (id: string, anim: string): void => {
      engine.addExplodFrom(owner, new Map([['anim', anim], ['id', id], ['removetime', '200']]),
        (owner as unknown as { createTriggerContext: () => never }).createTriggerContext(), false);
    };
    spawn('7', '5000');
    spawn('8', '5000');
    expect(engine.explods).toHaveLength(2);

    const context = (owner as unknown as { createTriggerContext: () => never }).createTriggerContext();
    (owner as unknown as { executeController: (c: unknown, x: unknown) => void }).executeController({
      type: 'RemoveExplod',
      params: [{ key: 'id', value: '7' }],
      triggerAll: [], triggers: ['Time = 0'], triggerGroups: [['Time = 0']],
    }, context);

    // The explod with id 8 must survive: they share an animation number.
    expect(engine.explods).toHaveLength(1);
    expect(engine.explods[0]!.id).toBe(8);
  });

  it('inherits the spawner palette unless ownpal is set', async () => {
    /* `ownpal = 0` (the default) means the explod is drawn in the *spawner's*
       palette, which is why a shared hit spark matches the character that made
       it. Inheriting the slot live would recolour a spark mid-life if the owner
       was later RemapPal'd, so it is frozen at spawn. */
    const engine = makeEngine(kfm());
    const owner = engine.fighters[0]!;
    const context = (owner as unknown as { createTriggerContext: () => never }).createTriggerContext();
    engine.fighters[0]!.fighter.palettes = {
      ...(engine.fighters[0]!.fighter.palettes ?? {}),
      pal2: {},
    };
    owner.setPaletteSlot('pal2');

    engine.addExplodFrom(owner, new Map([['anim', '5000']]), context, false);
    engine.addExplodFrom(owner, new Map([['anim', '5000'], ['ownpal', '1']]), context, false);

    expect(engine.explods[0]!.ownPal).toBe(false);
    expect(engine.explods[0]!.paletteSlot).toBe('pal2');
    expect(engine.explods[1]!.ownPal).toBe(true);
    expect(engine.explods[1]!.paletteSlot).toBeNull();
  });

  it('freezes with its owner unless pausemovetime says otherwise', async () => {
    /* MUGEN's default is 0: an explod holds still while its owner is in hit
       pause, which is what keeps a hit spark on the frozen frame. A beam or a
       travelling trail asks for a few ticks of motion through the pause. */
    const engine = makeEngine(kfm());
    const owner = engine.fighters[0]!;
    const context = (owner as unknown as { createTriggerContext: () => never }).createTriggerContext();

    engine.addExplodFrom(owner,
      // bindtime 0: released from the owner immediately, so it drifts on vel.
      new Map([['anim', '5000'], ['removetime', '60'], ['bindtime', '0'], ['vel.x', '4']]),
      context, false);
    engine.addExplodFrom(owner,
      new Map([['anim', '5000'], ['removetime', '60'], ['bindtime', '0'], ['vel.x', '4'],
        ['pausemovetime', '5']]), context, false);
    expect(engine.explods.map((e) => e.pauseMoveTime)).toEqual([0, 5]);

    owner.hitstop = 10;
    const before = engine.explods.map((e) => e.x);
    engine.update(neutral(), neutral());
    const after = engine.explods.map((e) => e.x);

    // The first explod did not move; the second did, and spent a tick of budget.
    expect(after[0]).toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
    expect(engine.explods[1]!.pauseMoveTime).toBe(4);
  });

  it('reads a comma-list vel and a pinned facing', async () => {
    /* `vel = 2, -3` and `vel.x = 2` are both valid, and reading only the dotted
       form dropped velocity on the bare form (519 references). */
    const engine = makeEngine(kfm());
    const owner = engine.fighters[0]!;
    const context = (owner as unknown as { createTriggerContext: () => never }).createTriggerContext();

    engine.addExplodFrom(owner,
      new Map([['anim', '5000'], ['bindtime', '0'], ['vel', '2, -3']]), context, false);
    engine.addExplodFrom(owner,
      new Map([['anim', '5000'], ['facing', '-1'], ['removetime', '20']]), context, false);

    expect(engine.explods[0]!.vx).not.toBe(0);
    expect(engine.explods[0]!.vy).not.toBe(0);
    expect(engine.explods[1]!.facingPin).toBe(-1);
  });

  it('dies when its owner is hit if removeongethit is set', async () => {
    /* The idiom for cancelling a wind-up glow the moment its owner is
       interrupted. */
    const engine = makeEngine(kfm());
    const owner = engine.fighters[0]!;
    const context = (owner as unknown as { createTriggerContext: () => never }).createTriggerContext();
    engine.addExplodFrom(owner, new Map([['anim', '5000'], ['removetime', '200'], ['removeongethit', '1']]),
      context, false);
    expect(engine.explods).toHaveLength(1);

    owner.setState(5000, true);
    expect(owner.isBeingHit()).toBe(true);
    engine.update(neutral(), neutral());
    expect(engine.explods).toHaveLength(0);
  });

  it('records sprpriority so an explod can draw behind its fighter', async () => {
    const { FightEngine } = await import('../src/fight/engine');
    const engine = makeEngine(kfm());
    const owner = engine.fighters[0]!;
    const context = (owner as unknown as { createTriggerContext: () => never }).createTriggerContext();

    engine.addExplodFrom(owner, new Map([['anim', '5000'], ['sprpriority', '-2']]), context, false);
    engine.addExplodFrom(owner, new Map([['anim', '5000'], ['sprpriority', '3']]), context, false);
    expect(engine.explods.map((explod) => explod.sprPriority)).toEqual([-2, 3]);
  });
});

describe('HitDef priority', () => {
  /* When two attacks connect on the same tick, MUGEN compares HitDef
     `priority` and only the winner lands. Resolving hits inline in list order
     meant the fighter earlier in the array always won the trade, so a boss
     whose whole design leans on priority traded blows it should have won. */

  it('parses priority type and value from the controller', async () => {
    const { resolveHitDef } = await import('../src/fight/runtime');
    const engine = makeEngine(kfm());
    const owner = engine.fighters[0]!;
    const context = (owner as unknown as { createTriggerContext: () => never }).createTriggerContext();
    const fighter = kfm();

    const resolved = resolveHitDef(
      new Map([['attr', 'S, NA'], ['priority', 'Hit, 4']]), fighter, context,
    );
    expect(resolved.priorityType).toBe('hit');
    expect(resolved.priorityValue).toBe(4);

    const dodge = resolveHitDef(new Map([['priority', 'dodge']]), fighter, context);
    expect(dodge.priorityType).toBe('dodge');
    expect(dodge.priorityValue).toBe(0);

    /* MUGEN 1.0 characters write the value first - Kung Fu Man ships
       `priority = 3, Hit`. Reading only the documented `Hit, 3` order fed the
       word "Hit" to the expression evaluator, which resolved it as an
       unimplemented trigger: priority was lost and the coverage report gained a
       phantom missing trigger named `hit`. */
    const legacy = resolveHitDef(
      new Map([['attr', 'S, NA'], ['priority', '3, Hit']]), fighter, context,
    );
    expect(legacy.priorityType).toBe('hit');
    expect(legacy.priorityValue).toBe(3);

    const none = resolveHitDef(new Map(), fighter, context);
    expect(none.priorityType).toBe('none');
    expect(none.priorityValue).toBe(0);
  });
});

describe('EnvShake', () => {
  it('scales the shake by ampl and honours freq and phase', async () => {
    const engine = makeEngine(kfm());
    const owner = engine.fighters[0]!;
    const context = (owner as unknown as { createTriggerContext: () => never }).createTriggerContext();

    (owner as unknown as { executeController: (c: unknown, x: unknown) => void }).executeController({
      type: 'EnvShake',
      params: [
        { key: 'ampl', value: '-8' },
        { key: 'time', value: '40' },
        { key: 'freq', value: '120' },
        { key: 'phase', value: '90' },
      ],
      triggerAll: [], triggers: ['Time = 0'], triggerGroups: [['Time = 0']],
    }, context);

    // Amplitude is signed in MUGEN but only its magnitude sets the swing.
    expect(engine.shake).toBe(8);
    expect(engine.shakeTime).toBe(40);
    expect(engine.shakeFreq).toBe(120);
    expect(engine.shakePhase).toBe(90);

    // The offset is a deterministic function of tick and phase, not per-frame
    // randomness, so two calls at the same tick agree.
    const first = engine.shakeOffset();
    expect(engine.shakeOffset()).toEqual(first);
  });

  it('does not start a shake for a zero amplitude', async () => {
    const engine = makeEngine(kfm());
    const owner = engine.fighters[0]!;
    const context = (owner as unknown as { createTriggerContext: () => never }).createTriggerContext();
    (owner as unknown as { executeController: (c: unknown, x: unknown) => void }).executeController({
      type: 'EnvShake',
      params: [{ key: 'ampl', value: '0' }, { key: 'time', value: '20' }],
      triggerAll: [], triggers: ['Time = 0'], triggerGroups: [['Time = 0']],
    }, context);
    expect(engine.shake).toBe(0);
    expect(engine.shakeOffset()).toEqual({ x: 0, y: 0 });
  });
});

/** A do-nothing HitDef, for tests that only care about one or two fields. */
function neutralHit(): ResolvedHitDef {
  return {
    attr: 'S, NA', guardFlags: 'MA', damage: 40, guardDamage: 0,
    dizzyPoints: 0, guardPoints: 0, pauseAttacker: 0, pauseDefender: 0,
    groundType: 'High', groundHittime: 12, airHittime: 12,
    hitFlag: 'MAF',
    envShakeTime: 0, envShakeAmpl: 6, envShakeFreq: 60,
    guardHittime: 12, airGuardVelocity: [-2, 0],
    priorityType: 'none', priorityValue: 0,
    animType: 'light', airAnimType: 'light', fallAnimType: 'light',
    groundSlideTime: 0, airSlideTime: 0,
    groundVelocity: [0, 0], airVelocity: [0, 0], guardVelocity: [0, 0],
    yaccel: 0.44, fall: false, fallRecover: true, fallRecoverTime: 60,
    p2StateNo: null, p1StateNo: null, p2GetP1State: true,
    getPower: [0, 0], givePower: [0, 0],
    hitSound: 0, hitSoundIndex: 0, guardSound: 0, guardSoundIndex: 0,
    sparkNo: 0, guardSparkNo: 0, airGuard: false, sparkOffset: [0, 0],
  };
}

describe('guard timing', () => {
  it('holds a blocker for guard.hittime, not the attack hit time', async () => {
    /* A slow heavy attack is often authored with a long `ground.hittime` but a
       short `guard.hittime`, so a blocked version recovers quickly. Reusing the
       attack value locked every blocked heavy in place for the full swing. */
    const { resolveHitDef } = await import('../src/fight/runtime');
    const engine = makeEngine(kfm());
    const owner = engine.fighters[0]!;
    const context = (owner as unknown as { createTriggerContext: () => never }).createTriggerContext();
    const fighter = kfm();

    const hit = resolveHitDef(new Map([
      ['attr', 'S, NA'],
      ['ground.hittime', '30'],
      ['guard.hittime', '6'],
    ]), fighter, context);
    expect(hit.groundHittime).toBe(30);
    expect(hit.guardHittime).toBe(6);

    // Absent guard.hittime falls back to the attack's own hit time.
    const fallback = resolveHitDef(new Map([['ground.hittime', '20']]), fighter, context);
    expect(fallback.guardHittime).toBe(20);
  });

  it('parses airguard.velocity separately from guard.velocity', async () => {
    const { resolveHitDef } = await import('../src/fight/runtime');
    const engine = makeEngine(kfm());
    const owner = engine.fighters[0]!;
    const context = (owner as unknown as { createTriggerContext: () => never }).createTriggerContext();
    const fighter = kfm();

    const hit = resolveHitDef(new Map([
      ['attr', 'S, NA'],
      ['guard.velocity', '-4, 0'],
      ['airguard.velocity', '-1.5, -0.5'],
    ]), fighter, context);
    expect(hit.guardVelocity[0]).toBeCloseTo(-4);
    expect(hit.airGuardVelocity[0]).toBeCloseTo(-1.5);
    expect(hit.airGuardVelocity[1]).toBeCloseTo(-0.5);
  });
});

describe('HitDef envshake', () => {
  it('reads the shake the blow itself causes', async () => {
    /* Characters put the shake on the HitDef so it fires exactly when the blow
       connects, and heavy attacks are separated from light ones by this alone. */
    const { resolveHitDef } = await import('../src/fight/runtime');
    const engine = makeEngine(kfm());
    const owner = engine.fighters[0]!;
    const context = (owner as unknown as { createTriggerContext: () => never }).createTriggerContext();
    const fighter = kfm();

    const hit = resolveHitDef(new Map([
      ['attr', 'S, NA'],
      ['envshake.time', '12'],
      ['envshake.ampl', '4'],
      ['envshake.freq', '90'],
    ]), fighter, context);
    expect(hit.envShakeTime).toBe(12);
    expect(hit.envShakeAmpl).toBe(4);
    expect(hit.envShakeFreq).toBe(90);

    // Absent means no shake - a light jab must not rumble the screen.
    expect(resolveHitDef(new Map(), fighter, context).envShakeTime).toBe(0);
  });

  it('shakes the screen when the hit lands', async () => {
    const engine = makeEngine(kfm());
    const [p1] = engine.fighters;
    engine.update(neutral(), neutral());
    expect(engine.shake).toBe(0);

    const victim = engine.fighters[1]!;
    victim.applyHit(p1!, {
      ...neutralHit(),
      envShakeTime: 14,
      envShakeAmpl: 6,
      envShakeFreq: 60,
    });
    expect(engine.shake).toBe(6);
    expect(engine.shakeTime).toBe(14);
  });
});

describe('explod supermove during a super pause', () => {
  it('keeps animating through a SuperPause when supermove is set', async () => {
    const engine = makeEngine(kfm());
    const owner = engine.fighters[0]!;
    const context = (owner as unknown as { createTriggerContext: () => never }).createTriggerContext();
    // No time budget: only the supermove flag can carry these through.
    engine.addExplodFrom(owner,
      new Map([['anim', '5000'], ['removetime', '60'], ['bindtime', '0'], ['vel.x', '3']]),
      context, false);
    engine.addExplodFrom(owner,
      new Map([['anim', '5000'], ['removetime', '60'], ['bindtime', '0'], ['vel.x', '3'],
        ['supermove', '1']]),
      context, false);
    expect(engine.explods.map((e) => e.superMove)).toEqual([false, true]);

    engine.queuePause(20, 0, true);
    expect(engine.inSuperPause).toBe(true);
    const before = engine.explods.map((e) => e.x);
    engine.update(neutral(), neutral());
    const after = engine.explods.map((e) => e.x);

    expect(after[0]).toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
  });
});

describe('explod vfacing and random', () => {
  it('records a vertical facing pin and a spawn chance', async () => {
    const engine = makeEngine(kfm());
    const owner = engine.fighters[0]!;
    const context = (owner as unknown as { createTriggerContext: () => never }).createTriggerContext();
    engine.addExplodFrom(owner, new Map([['anim', '5000'], ['vfacing', '-1']]), context, false);
    // 100 is "always", so this asserts the recorded chance without a coin flip.
    engine.addExplodFrom(owner, new Map([['anim', '5000'], ['random', '100']]), context, false);

    expect(engine.explods[0]!.vfacingPin).toBe(-1);
    expect(engine.explods[1]!.spawnChance).toBe(100);
  });

  it('never spawns when random is 0', async () => {
    /* `random` is a percentage chance, rolled once at spawn. Rolling it 40 times
       makes an accidental per-frame roll effectively certain to show up. */
    const engine = makeEngine(kfm());
    const owner = engine.fighters[0]!;
    const context = (owner as unknown as { createTriggerContext: () => never }).createTriggerContext();
    for (let i = 0; i < 40; i++) {
      engine.addExplodFrom(owner, new Map([['anim', '5000'], ['random', '0']]), context, false);
    }
    expect(engine.explods).toHaveLength(0);
  });
});

describe('HitDef hitflag', () => {
  /* `hitflag` decides *whether* an attack can connect at all. Ignoring it meant
     an anti-air could hit a standing opponent and a ground combo could juggle
     someone out of the air. */

  it('reads the letters, and the exclusion form', async () => {
    const { resolveHitDef } = await import('../src/fight/runtime');
    const engine = makeEngine(kfm());
    const owner = engine.fighters[0]!;
    const context = (owner as unknown as { createTriggerContext: () => never }).createTriggerContext();
    const fighter = kfm();
    const flagOf = (value: string): string => resolveHitDef(
      new Map([['attr', 'S, NA'], ['hitflag', value]]), fighter, context,
    ).hitFlag;

    expect(flagOf('MAF')).toBe('MAF');
    expect(flagOf('hla')).toBe('HLA');
    // The exclusion form characters actually write for "ground only".
    expect(flagOf('-A')).toBe('-A');
    // Default is MAF when the key is absent.
    expect(resolveHitDef(new Map(), fighter, context).hitFlag).toBe('MAF');
  });

  it('refuses a ground-only attack against an airborne opponent', async () => {
    const { FighterRuntime } = await import('../src/fight/runtime');
    const engine = makeEngine(kfm());
    const target = engine.fighters[1]!;
    engine.update(neutral(), neutral());
    expect(target.grounded).toBe(true);
    expect(FighterRuntime.hitFlagAllows('-A', target)).toBe(true);

    // Lift the opponent off the floor.
    target.y = -120;
    target.statetype = 'A';
    expect(target.grounded).toBe(false);
    expect(FighterRuntime.hitFlagAllows('-A', target)).toBe(false);
    // An air-only attack is now the one that applies.
    expect(FighterRuntime.hitFlagAllows('A', target)).toBe(true);
    expect(FighterRuntime.hitFlagAllows('MAF', target)).toBe(true);
  });

  it('distinguishes a crouching target from a standing one', async () => {
    const { FighterRuntime } = await import('../src/fight/runtime');
    const engine = makeEngine(kfm());
    const target = engine.fighters[1]!;
    engine.update(neutral(), neutral());

    expect(target.statetype).toBe('S');
    expect(FighterRuntime.hitFlagAllows('L', target)).toBe(false);
    expect(FighterRuntime.hitFlagAllows('H', target)).toBe(true);

    target.statetype = 'C';
    expect(FighterRuntime.hitFlagAllows('L', target)).toBe(true);
    expect(FighterRuntime.hitFlagAllows('H', target)).toBe(false);
  });
});

describe('HitDef priority in a trade', () => {
  it('lets only the higher-priority blow land when both connect', async () => {
    /* This is the case `priority` exists for: both fighters' attacks overlap on
       the same tick. Before the two-pass resolution the fighter earlier in the
       array won regardless of what the character data said. */
    const engine = makeEngine(kfm());
    const [p1, p2] = engine.fighters;
    // Put them in each other's face so both attack boxes overlap both hurt boxes.
    p1!.x = 360;
    p2!.x = 380;

    const hitDef = (priority: string): ResolvedHitDef => ({
      ...neutralHit(),
      priorityType: priority === 'hit' ? 'hit' : 'miss',
      priorityValue: 2,
    });

    p1!.hitDef = hitDef('miss');
    p2!.hitDef = hitDef('hit');
    const before = { p1: p1!.life, p2: p2!.life };
    engine.update(neutral(), neutral());

    // p2 has priority, so only p2's blow lands: p1 takes damage, p2 does not.
    expect(p1!.life).toBeLessThan(before.p1);
    expect(p2!.life).toBe(before.p2);
  });
});
