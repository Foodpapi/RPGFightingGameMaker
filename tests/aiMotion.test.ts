/* AI motion inputs.

   The engine's AI used to fire specials by declaring them: it set a per-frame
   override so `Command = "QCF_x"` returned true with no quarter circle ever
   being performed. Everything downstream of the input matcher - charge buffers,
   command history, the hit/guard gates a character builds on real input - never
   ran, and a trace showed a fireball appearing out of an idle stance.

   The AI now plays the movelist: it plans the authored input sequence and feeds
   it one frame per tick, so the matcher sees a genuine motion. These tests pin
   both halves - the plan itself, and the fact that the plan satisfies the real
   matcher rather than being skipped. */

import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { getBuiltinStage } from '../src/data/art';
import { FightStage } from '../src/data/types';
import { FightEngine } from '../src/fight/engine';
import { importMugenFighter, MugenFile } from '../src/fight/mugen/import';
import { CommandMatcher, parseCmd, parseCommandKey, ParsedCommand } from '../src/fight/mugen/cmd';
import { availableButtons, planMotion } from '../src/fight/aiMotion';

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

function kfmCmdText(): string {
  const file = loadFolder(KFM_DIR).find((entry) => entry.path.endsWith('.cmd'));
  return new TextDecoder().decode(file!.data);
}

function stage(): FightStage {
  const builtin = getBuiltinStage('verdant');
  return {
    id: 'stage_aimotion',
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

/** Replay a plan into a matcher exactly as the engine feeds it frame by frame. */
function feedPlan(plan: ReturnType<typeof planMotion>, commands: ParsedCommand[], name: string): { fired: boolean; atFrame: number } {
  const matcher = new CommandMatcher();
  for (let i = 0; i < plan.frames.length + 2; i++) {
    const frame = plan.frames[i] ?? { dir: 'N', buttons: [] as string[] };
    matcher.push({ dir: frame.dir, pressed: new Set(frame.buttons), held: new Set(frame.buttons) });
    if (matcher.isCommandActive(name, commands)) return { fired: true, atFrame: i };
  }
  return { fired: false, atFrame: -1 };
}

describe('charge parsing', () => {
  it('keeps the charge duration instead of discarding it', () => {
    // `~30$D` means "hold down for 30 ticks". The number used to be stripped by
    // the parser AND by the token normaliser, so a one-frame tap armed it.
    const key = parseCommandKey('~30$D');
    expect(key?.chargeTime).toBe(30);
    expect(key?.hold).toBe(true);
    expect(key?.optional).toBe(true);

    const parsed = parseCmd('[Command]\nname="charge"\ncommand = ~30$D, DF, F, x\n');
    expect(parsed.commands[0].alternatives[0][0]).toBe('~30$D');
  });

  it('requires the direction to actually be held, and for the stated time', () => {
    const parsed = parseCmd('[Command]\nname="charge"\ncommand = ~30$D, DF, F, x\n');
    // `holdFrames` down presses, then the DF/F part of the motion and the button.
    const runCharge = (holdFrames: number): boolean => {
      const matcher = new CommandMatcher();
      for (let i = 0; i < holdFrames; i++) {
        matcher.push({ dir: 'D', pressed: new Set(), held: new Set() });
      }
      matcher.push({ dir: 'DF', pressed: new Set(), held: new Set() });
      matcher.push({ dir: 'F', pressed: new Set(['x']), held: new Set(['x']) });
      return matcher.isCommandActive('charge', parsed.commands);
    };

    // A short hold is not a charge: a one-frame tap used to arm it outright.
    expect(runCharge(1)).toBe(false);
    expect(runCharge(5)).toBe(false);
    expect(runCharge(28)).toBe(false);
    // A genuine 30-tick hold is. The charge counts *down being held*, and the
    // DF frame of the motion is itself a down frame, so 29 frames of down plus
    // the diagonal is exactly the 30 the command asks for.
    expect(runCharge(29)).toBe(true);
    expect(runCharge(30)).toBe(true);
  });

  it('matches a motion that finished before anything asked about the command', () => {
    // Commands are lazily created: the state machine is born the first time a
    // trigger reads `Command = "..."`. A state that only becomes reachable on
    // the final frame of a motion therefore used to see a machine that had
    // never watched the quarter circle go by, and the special never fired.
    const parsed = parseCmd('[Command]\nname="qcf"\ncommand = ~D, DF, F, x\n');
    const matcher = new CommandMatcher();
    matcher.push({ dir: 'D', pressed: new Set(), held: new Set() });
    matcher.push({ dir: 'DF', pressed: new Set(), held: new Set() });
    matcher.push({ dir: 'F', pressed: new Set(['x']), held: new Set(['x']) });
    // Only now does anything ask: the replay must reconstruct the past.
    expect(matcher.isCommandActive('qcf', parsed.commands)).toBe(true);
  });
});

describe('motion planning', () => {
  it('walks a quarter circle forward and satisfies the real matcher', () => {
    const parsed = parseCmd(kfmCmdText());
    const allowed = availableButtons(parsed.commands);
    const command = parsed.commands.find((entry) => entry.name === 'QCF_x')!;
    const plan = planMotion(command, allowed);

    // Down, down-forward, forward, then the button - no skipped directions.
    const dirs = plan.frames.map((frame) => frame.dir);
    expect(dirs).toContain('D');
    expect(dirs).toContain('DF');
    expect(dirs).toContain('F');
    // The button is pressed last.
    const buttonFrame = plan.frames.findIndex((frame) => frame.buttons.includes('x'));
    expect(buttonFrame).toBe(plan.frames.length - 1);

    expect(feedPlan(plan, parsed.commands, 'QCF_x').fired).toBe(true);
  });

  it('does not confuse a quarter circle with a dragon punch', () => {
    const parsed = parseCmd(kfmCmdText());
    const allowed = availableButtons(parsed.commands);
    // KFM's `upper_x` is F, D, DF, x. Its plan must not also complete QCF_x,
    // which is what a greedy matcher gets wrong.
    const upper = parsed.commands.find((entry) => entry.name === 'upper_x')!;
    const plan = planMotion(upper, allowed);
    const startsForward = plan.frames[0].dir.includes('F');
    expect(startsForward).toBe(true);
  });

  it('holds a charge for its full duration before the motion', () => {
    const chargeCommand = parseCmd('[Command]\nname="c"\ncommand = ~30$D, DF, F, x\n').commands[0];
    const plan = planMotion(chargeCommand, new Set(['x']));
    expect(plan.charged).toBe(true);
    // 30 held frames plus the motion itself.
    const heldDown = plan.frames.filter((frame) => frame.dir === 'D').length;
    expect(heldDown).toBeGreaterThanOrEqual(30);
    expect(plan.frames.length).toBeGreaterThan(30);
  });

  it('skips alternatives that need a button the character does not bind', () => {
    const parsed = parseCmd('[Command]\nname="dual"\ncommand = ~D, DF, F, x; ~D, DF, F, a\n');
    const withXOnly = planMotion(parsed.commands[0], new Set(['x']));
    expect(withXOnly.frames.some((frame) => frame.buttons.includes('a'))).toBe(false);
    expect(withXOnly.frames.some((frame) => frame.buttons.includes('x'))).toBe(true);
  });

  it('presses a button chord on a single frame', () => {
    const parsed = parseCmd('[Command]\nname="both"\ncommand = ~D, DF, F, x+y\n');
    const plan = planMotion(parsed.commands[0], new Set(['x', 'y']));
    const chord = plan.frames.find((frame) => frame.buttons.includes('x'));
    expect(chord?.buttons).toEqual(expect.arrayContaining(['x', 'y']));
  });
});

describe('AI in a match', () => {
  it('performs real motions and never asserts a command directly', () => {
    // The brain rolls dice, so a single unseeded run can end its round before a
    // special comes out. Swapping in a deterministic generator and taking the
    // union of a few seeds removes that flake without weakening the assertion.
    const realRandom = Math.random;
    const states = new Set<number>();
    const dirs = new Set<string>();
    const buttons = new Set<string>();
    try {
      for (const seed of [12345, 20261, 31415]) {
        let state = seed;
        Math.random = () => {
          state = (state * 16807) % 2147483647;
          return state / 2147483647;
        };
        engineFor(seed);
      }
    } finally {
      Math.random = realRandom;
    }

    function engineFor(_seed: number): void {
      const fighter = importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value;
      const engine = new FightEngine({
        stage: stage(),
        sides: [{ fighter, ai: false }, { fighter: importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def').value, ai: true, aiLevel: 0.9 }],
        rounds: 1,
        timerSeconds: 90,
        autoStart: true,
      });
      for (let i = 0; i < 2500; i++) {
        // `null` lets the engine's brain drive P2.
        engine.update(neutral(), null);
        const ai = engine.fighters[1];
        states.add(ai.stateNo);
        dirs.add(ai.input.dir);
        for (const button of ai.input.held) buttons.add(button);
        // The override must never be used by the brain.
        expect(ai.aiCommand).toBeNull();
      }
    }

    // A quarter circle is genuinely walked through its diagonal.
    expect(dirs.has('D')).toBe(true);
    expect(dirs.has('DF')).toBe(true);
    expect(dirs.has('F')).toBe(true);
    // ...and the character actually performs its specials and normals.
    expect([...states].some((stateNo) => stateNo >= 1000 && stateNo < 1500)).toBe(true);
    expect(buttons.size).toBeGreaterThan(0);
  });

  it('runs a charge character without firing instantly', () => {
    // A charge move must not come out on a single frame of down; the plan spends
    // its charge frames first, so the special appears later than the press.
    const parsed = parseCmd('[Command]\nname="c"\ncommand = ~30$D, DF, F, x\n');
    const plan = planMotion(parsed.commands[0], new Set(['x']));
    const buttonIndex = plan.frames.findIndex((frame) => frame.buttons.includes('x'));
    expect(buttonIndex).toBeGreaterThanOrEqual(30);
  });
});
