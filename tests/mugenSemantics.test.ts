import { describe, expect, it } from 'vitest';
import { parseAir } from '../src/fight/mugen/air';
import { parseCmd } from '../src/fight/mugen/cmd';
import { parseCns } from '../src/fight/mugen/cns';
import { evalNumber, splitRedirection, type TriggerContext } from '../src/fight/expression';

/* Regression tests for MUGEN syntax the importer used to get wrong. Each case
   here silently broke real characters (Kung Fu Man in particular) even though
   the file parsed without errors. */

describe('MUGEN command syntax', () => {
  it('keeps lower-case b/z as buttons and upper-case B as back', () => {
    const cmd = parseCmd('[Command]\nname = "b"\ncommand = b\ntime = 1\n\n[Command]\nname = "holdback"\ncommand = /$B\ntime = 1\n');
    expect(cmd.commands.find((c) => c.name === 'b')?.alternatives[0]).toEqual(['b']);
    // The `/$` prefixes mean "held", so they survive as `$B`: `B` alone would
    // mean "pressed back", a different input.
    expect(cmd.commands.find((c) => c.name === 'holdback')?.alternatives[0]).toEqual(['$B']);
    expect(cmd.warnings).toEqual([]);
  });

  it('accepts x+y and Start without dropping the command', () => {
    const cmd = parseCmd('[Command]\nname = "recovery"\ncommand = x+y\ntime = 1\n\n[Command]\nname = "start"\ncommand = s\ntime = 1\n');
    expect(cmd.warnings).toEqual([]);
    // Simultaneous buttons stay in one step.
    expect(cmd.commands.find((c) => c.name === 'recovery')?.alternatives[0]).toEqual(['x+y']);
  });
});

describe('MUGEN animation hitboxes', () => {
  it('reads indexed Clsn lines that follow a Clsn2Default header', () => {
    const air = parseAir(`
[Begin Action 0]
Clsn2Default: 2
 Clsn2[0] = -52,0,64,-316
 Clsn2[1] =   20,-316,-28,-372
0,0,0,0, 10
0,1,0,0, 7
`);
    const anim = air.animations.get(0)!;
    expect(anim.frames).toHaveLength(2);
    for (const frame of anim.frames) {
      expect(frame.clsn2).toHaveLength(2);
      expect(frame.clsn2[0]).toEqual({ x1: -52, y1: 0, x2: 64, y2: -316 });
    }
  });

  it('applies inline Clsn1[i] boxes to the frame above them and only that frame', () => {
    const air = parseAir(`
[Begin Action 200]
Clsn2Default: 1
 Clsn2[0] = -40,0,40,-300
200,0,0,0, 3
Clsn1: 1
 Clsn1[0] = 60,-320,240,-280
Clsn2: 1
 Clsn2[0] = 76,0,-40,-320
200,1,0,0, 4
200,2,0,0, 4
`);
    const frames = air.animations.get(200)!.frames;
    // Frame 0 is pure start-up: it uses the default hurtbox and has no hitbox.
    // The hitbox declared after it belongs to the *next* frame, not to frame 0
    // and not to the frame that follows.
    expect(frames[0].clsn1).toHaveLength(0);
    expect(frames[0].clsn2).toEqual([{ x1: -40, y1: 0, x2: 40, y2: -300 }]);
    expect(frames[1].clsn1).toEqual([{ x1: 60, y1: -320, x2: 240, y2: -280 }]);
    expect(frames[1].clsn2).toEqual([{ x1: 76, y1: 0, x2: -40, y2: -320 }]);
    // The override must not leak into the frame after it.
    expect(frames[2].clsn1).toHaveLength(0);
    expect(frames[2].clsn2).toEqual([{ x1: -40, y1: 0, x2: 40, y2: -300 }]);
  });

  it('does not loop animations that never declare LoopStart', () => {
    const air = parseAir('[Begin Action 200]\n200,0,0,0, 2\n200,1,0,0, 2\n');
    expect(air.animations.get(200)?.loopStart).toBe(-1);
    const looped = parseAir('[Begin Action 20]\n20,0,0,0, 5\nLoopStart\n20,1,0,0, 5\n');
    expect(looped.animations.get(20)?.loopStart).toBe(1);
  });
});

describe('MUGEN state controllers', () => {
  it('ANDs trigger1 lines and ORs separate trigger numbers', () => {
    const cns = parseCns([`[Statedef 200]
type = S
[State 200, 1]
type = ChangeState
value = 200
trigger1 = command = "x"
trigger1 = ctrl
trigger2 = command = "y"
`]);
    const controller = cns.states[0].controllers[0];
    expect(controller.triggerGroups).toEqual([['command = "x"', 'ctrl'], ['command = "y"']]);
    // `triggers` stays a flat list for editor display.
    expect(controller.triggers).toHaveLength(3);
  });
});

describe('MUGEN trigger arguments', () => {
  /* `gethitvar(isbound)` and `hitdefvar(attr)` take a *name*, not a value.
     The generic argument parser evaluated a bare identifier as a trigger call
     first, so `gethitvar(isbound)` looked up hit variable "0" and returned 0,
     always. KFM's throw guard `!gethitvar(isbound)` therefore fired on the
     first frame of the throw and released the victim before the carry animation
     could play, and every `hitdefvar(p1stateno)`-style read in every character
     was dead. */
  it('passes bare words to gethitvar and hitdefvar as names', () => {
    const seen: Array<[string, unknown[]]> = [];
    const context: TriggerContext = {
      call: (name, args) => {
        seen.push([name, args]);
        // The triggers that would otherwise swallow the word as a call.
        if (name === 'isbound' || name === 'attr') throw new Error('evaluated as a call');
        return name === 'gethitvar' || name === 'hitdefvar' ? 1 : 0;
      },
      constants: {},
    };
    expect(evalNumber('gethitvar(isbound)', context, -1)).toBe(1);
    expect(evalNumber('hitdefvar(attr)', context, -1)).toBe(1);
    expect(seen).toEqual([
      ['gethitvar', ['isbound']],
      ['hitdefvar', ['attr']],
    ]);
    // `!` over the fixed form is what releases a throw victim.
    expect(evalNumber('!gethitvar(isbound)', context, -1)).toBe(0);
  });

  it('still evaluates a quoted argument and an expression argument', () => {
    const seen: Array<[string, unknown[]]> = [];
    const context: TriggerContext = {
      call: (name, args) => {
        seen.push([name, args]);
        return name === 'gethitvar' ? 7 : 0;
      },
      constants: {},
    };
    expect(evalNumber('gethitvar("isbound")', context, -1)).toBe(7);
    // A compound argument is still computed, not taken as text.
    expect(evalNumber('gethitvar(1 + 1)', context, -1)).toBe(7);
    expect(seen).toEqual([
      ['gethitvar', ['isbound']],
      ['gethitvar', [2]],
    ]);
  });
});

describe('MUGEN trigger redirection', () => {
  /* `enemy, life > 0` evaluates the rest of the expression against *another*
     fighter. The evaluator used to parse the pointer name as a trigger, get a
     non-zero "handle", and throw the remainder away - so `enemy, life > 0` and
     `enemy, life <= 0` both read as "an enemy exists". Any character branching
     on the opponent's condition was inverted. */
  it('splits the pointer from the expression it applies to', () => {
    expect(splitRedirection('enemy, life > 0'))
      .toEqual({ target: 'enemy', index: null, subIndex: null, rest: 'life > 0' });
    expect(splitRedirection('player(2), statetype = S'))
      .toEqual({ target: 'player', index: 2, subIndex: null, rest: 'statetype = S' });
    expect(splitRedirection('target,stateno=820'))
      .toEqual({ target: 'target', index: null, subIndex: null, rest: 'stateno=820' });
    expect(splitRedirection('root, var(1)'))
      .toEqual({ target: 'root', index: null, subIndex: null, rest: 'var(1)' });
    // Not a redirection: a plain expression, or a comma inside an argument.
    expect(splitRedirection('life > 0')).toBeNull();
    expect(splitRedirection('var(1) = 2')).toBeNull();
  });

  it('keeps both arguments of a two-argument pointer', () => {
    /* Ikemen's OC_helper/OC_target pop two values: `helper(7, 2)` is the third
       helper with id 7. Collapsing that to id 7 alone reads the wrong
       character's state - which is exactly what a clone character guards on. */
    expect(splitRedirection('helper(7, 2), stateno = 190'))
      .toEqual({ target: 'helper', index: 7, subIndex: 2, rest: 'stateno = 190' });
    expect(splitRedirection('target(0, 1), life > 0'))
      .toEqual({ target: 'target', index: 0, subIndex: 1, rest: 'life > 0' });
    expect(splitRedirection('helper(7), stateno = 190'))
      .toEqual({ target: 'helper', index: 7, subIndex: null, rest: 'stateno = 190' });
  });

  it('evaluates against the redirected fighter, not our own state', () => {
    const opponent = { call: (name: string) => (name === 'life' ? 0 : 0), constants: {} };
    const us = { call: (name: string) => (name === 'life' ? 1000 : 0), constants: {} };
    const context: TriggerContext = {
      call: () => 0,
      constants: {},
      redirect: (target) => {
        if (target === 'enemy') return (source) => evalNumber(source, opponent, 0);
        if (target === 'player') return (source) => evalNumber(source, us, 0);
        return null;
      },
    };
    // The opponent is dead, we are not.
    expect(evalNumber('enemy, life <= 0', context, -1)).toBe(1);
    expect(evalNumber('enemy, life > 0', context, -1)).toBe(0);
    expect(evalNumber('player(1), life > 100', context, -1)).toBe(1);
    // Everything after the pointer uses the redirected entity consistently.
    expect(evalNumber('enemy, life > 0 && life <= 0', context, -1)).toBe(0);
    // A target that does not exist is false, never a handle.
    expect(evalNumber('partner, life > 0', context, -1)).toBe(0);
  });
});

describe('MUGEN SysVar / SysFVar', () => {
  it('parses the four sysvar controllers', () => {
    const cns = parseCns([`[Statedef 200]
type = S
[State 200, a]
type = SysVarSet
sysvar(2) = 7
[State 200, b]
type = SysVarAdd
sysvar(2) = 1
[State 200, c]
type = SysFVarSet
sysfvar(0) = 2.5
[State 200, d]
type = SysFVarAdd
sysfvar(0) = 0.5
`]);
    expect(cns.states[0].controllers.map((c) => c.type)).toEqual([
      'SysVarSet', 'SysVarAdd', 'SysFVarSet', 'SysFVarAdd',
    ]);
    // The parser keeps `sysvar(2) = 7` as a key/value pair; the runtime reads
    // the index out of the key, the same way VarSet does.
    const first = cns.states[0].controllers[0].params[0];
    expect(first.key.trim().toLowerCase()).toBe('sysvar(2)');
    expect(first.value).toBe('7');
  });
});

describe('MUGEN trigger coverage', () => {
  /* An unanswered trigger name is not inert: `callSafe` returns the name as a
     string, and a non-empty string is truthy, so an unimplemented trigger
     silently reads as "yes" for every character that uses it. That is the most
     dangerous failure mode in the whole import path, and it is invisible - the
     character plays, just not as written. */
  it('answers every trigger the bundled sample actually asks for', async () => {
    const { readFileSync, readdirSync, statSync } = await import('node:fs');
    const { join, relative } = await import('node:path');
    const { getBuiltinStage } = await import('../src/data/art');
    const { FightEngine } = await import('../src/fight/engine');
    const { importMugenFighter } = await import('../src/fight/mugen/import');

    const files: { path: string; data: Uint8Array }[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else files.push({ path: relative(process.cwd(), path).replace(/\\/g, '/'), data: new Uint8Array(readFileSync(path)) });
      }
    };
    walk('samples/mugen/kfm720');
    const builtin = getBuiltinStage('verdant');
    const stage = {
      id: 'stage_coverage', name: builtin.name, author: 'test', source: 'native' as const,
      width: builtin.width, floorY: builtin.floorY, leftBound: 20, rightBound: builtin.width - 20, zoom: 1,
      layers: builtin.layers.map((layer) => ({ ...layer, frames: [{ src: layer.src, ticks: 1 }] })),
      bgm: '', warnings: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };

    const unknown = new Map<string, number>();
    (globalThis as { __rfgmUnknownTriggers?: Map<string, number> }).__rfgmUnknownTriggers = unknown;
    const engine = new FightEngine({
      stage,
      sides: [
        { fighter: importMugenFighter(files, 'kfm720.def').value, ai: true, aiLevel: 0.8 },
        { fighter: importMugenFighter(files, 'kfm720.def').value, ai: true, aiLevel: 0.7 },
      ],
      rounds: 3,
      timerSeconds: 90,
      autoStart: true,
    });
    const neutral = () => ({ up: false, down: false, left: false, right: false, buttons: [] as string[] });
    for (let i = 0; i < 12000 && engine.roundState < 4; i++) {
      engine.update(neutral(), neutral());
      engine.drainSounds();
    }

    const names = [...unknown.keys()].sort();
    expect(names, `triggers with no implementation: ${names.join(', ')}`).toEqual([]);
  });
});

describe('trigger expression scanning', () => {
  /* The compatibility audit walks expressions to report what a character asks
     for. Every case below produced a *bogus* "missing trigger" before the
     scanner understood its shape, which would have made the reported coverage
     look catastrophic for characters that work perfectly. */
  it('separates trigger calls from the literals they are compared against', async () => {
    const { triggerNames } = await import('../src/fight/mugen/capability');
    expect(triggerNames('statetype != A')).toEqual(['statetype']);
    expect(triggerNames('hitdefattr = SC, NA, SA, HA')).toEqual(['hitdefattr']);
    // A leading comma is legal in a hit-attribute list.
    expect(triggerNames('Hitdefattr = ,AA,AT,HP')).toEqual(['hitdefattr']);
    expect(triggerNames('roundstate = 0')).toEqual(['roundstate']);
    // Words inside a quoted name are not triggers.
    expect(triggerNames('enemy, name = "Kung Fu Man"')).toEqual(['enemy', 'name']);
  });

  it('ignores function arguments, which resolve through their function', async () => {
    const { triggerNames } = await import('../src/fight/mugen/capability');
    expect(triggerNames('const(data.sparkno) = 1')).toEqual(['const']);
    expect(triggerNames('gethitvar(fall.yvel) > 0')).toEqual(['gethitvar']);
    expect(triggerNames('numprojid(1234) > 0')).toEqual(['numprojid']);
  });

  it('still counts calls inside grouping parentheses', async () => {
    const { triggerNames } = await import('../src/fight/mugen/capability');
    // A grouping bracket follows an operator, so it is not an argument list.
    expect(triggerNames('(ctrl || stateno = 40) && random < 100')).toEqual(['ctrl', 'stateno', 'random']);
    expect(triggerNames('!(HitDefAttr = SCA) && time > 5')).toEqual(['hitdefattr', 'time']);
  });
});

describe('MUGEN [Statedef] and [Size] headers', () => {
  it('reads header poweradd and sprpriority, not just controllers', () => {
    const cns = parseCns([
      '[Statedef 200]\ntype = S\nmovetype = A\nphysics = S\nanim = 200\npoweradd = 10\nsprpriority = 2\n',
    ]);
    const state = cns.states[0];
    // Kung Fu Man writes `poweradd = 10` in state 200's header. Reading only
    // PowerAdd controllers meant the move granted no meter at all.
    expect(state.powerAdd).toBe(10);
    expect(state.sprPriority).toBe(2);
  });
});

describe('MUGEN Clsn3 size boxes', () => {
  it('parses Clsn3 as well as Clsn1 and Clsn2', () => {
    // Box declarations apply to the *next* frame line, so they precede it.
    const air = parseAir(`
[Begin Action 0]
Clsn1: 1
Clsn1[0] = 10,-80,40,-40
Clsn2Default: 1
Clsn2[0] = -18,-100,18,-2
Clsn3: 1
Clsn3[0] = -30,-90,30,0
0,0, 0,0, 8
`);
    const frame = air.animations.get(0)!.frames[0];
    expect(frame.clsn1).toHaveLength(1);
    expect(frame.clsn2).toHaveLength(1);
    // Clsn3 is the size box: the push box and the true source of body distance.
    expect(frame.clsn3).toEqual([{ x1: -30, y1: -90, x2: 30, y2: 0 }]);
  });

  it('carries Clsn3Default across frames', () => {
    const air = parseAir(`
[Begin Action 0]
Clsn3Default: 1
Clsn3[0] = -25,-90,25,0
0,0, 0,0, 5
0,0, 0,0, 5
`);
    const frames = air.animations.get(0)!.frames;
    expect(frames).toHaveLength(2);
    expect(frames[1].clsn3).toEqual([{ x1: -25, y1: -90, x2: 25, y2: 0 }]);
  });
});
