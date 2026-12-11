import { describe, expect, it } from 'vitest';
import { parseAir } from '../src/fight/mugen/air';
import { parseCmd } from '../src/fight/mugen/cmd';
import { parseCns } from '../src/fight/mugen/cns';
import { evalNumber, type TriggerContext } from '../src/fight/expression';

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
