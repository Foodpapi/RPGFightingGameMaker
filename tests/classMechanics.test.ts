import { describe, expect, it } from 'vitest';
import { getBuiltinStage } from '../src/data/art';
import { ClassDef, Fighter, FightStage } from '../src/data/types';
import { FightEngine, FightInput } from '../src/fight/engine';
import { createNativeFighter } from '../src/fight/nativeArt';
import {
  applyClass, classMovelist, installedMoves, motionNotation, socketNotation,
} from '../src/data/classMoves';
import {
  CLASS_PRESETS, commandNameFor, mechanicKeyFor, motionFor,
  orphanedMoves, presetMechanics, resolveMechanics,
} from '../src/data/mechanics';
import { createDemoProject } from '../src/data/factory';
import { normalizeProject } from '../src/storage';

/* Class mechanics end to end: a class owns the input, a character owns the
 * state, and the two are joined at fight time. The assertions that matter are
 * the ones a player would notice - the move fires, the right strength fires the
 * right state, and a charge has to be charged. */

function nativeStage(): FightStage {
  const builtin = getBuiltinStage('verdant');
  return {
    id: 'stage_class_test',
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

const neutral = (): FightInput => ({ up: false, down: false, left: false, right: false, buttons: [] });

function classWith(...presetIds: string[]): ClassDef {
  return {
    id: 99, name: 'Test Class', description: '',
    bonusStats: {}, growthBonus: {}, expBase: 1, expGrowth: 1, skills: [],
    mechanics: presetIds.flatMap((id) => presetMechanics(id)),
  };
}

/** Play an input sequence and report the state the fighter ends up in. */
function play(fighter: Fighter, cls: ClassDef, sequence: Partial<FightInput>[], settle = 2): number {
  const engine = new FightEngine({
    stage: nativeStage(),
    sides: [
      { fighter: applyClass(fighter, cls), ai: false },
      { fighter: createNativeFighter({ name: 'Dummy', palette: 'crimson' }), ai: false },
    ],
    rounds: 1,
    timerSeconds: 90,
    autoStart: true,
  });
  // Let the round intro finish; the engine ignores input before it.
  for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
  const self = engine.fighters[0];
  self.x = 300;
  engine.fighters[1].x = 760;
  engine.update(neutral(), neutral());
  for (const step of sequence) engine.update({ ...neutral(), ...step }, neutral());
  for (let i = 0; i < settle; i++) engine.update(neutral(), neutral());
  return self.stateNo;
}

const qcf = (button: string): Partial<FightInput>[] => [
  { down: true },
  { down: true, right: true },
  { right: true },
  { right: true, buttons: [button] },
];

describe('class mechanics', () => {
  it('turns a motion id into the tokens the input matcher already speaks', () => {
    const qcfSlot = CLASS_PRESETS.find((preset) => preset.id === 'brawler')!.mechanics[0];
    expect(motionFor(qcfSlot, 'x')).toBe('~D, DF, F, x');
    expect(motionFor(qcfSlot, 'any')).toBe('~D, DF, F');
    // The charge preset carries MUGEN's `~20$B` prefix - the whole point of a
    // charge move is that a tap is not enough.
    const charge = CLASS_PRESETS.find((preset) => preset.id === 'charge')!.mechanics[0];
    expect(motionFor(charge, 'x')).toBe('~20$B, F, x');
  });

  it('names a socket per strength so one motion can drive several states', () => {
    const slot = CLASS_PRESETS[0].mechanics[0];
    expect(commandNameFor(slot, 'x')).toBe('class_qcf_punch_x');
    expect(commandNameFor(slot, 'y')).toBe('class_qcf_punch_y');
    // A single-variant socket does not pretend to have strengths.
    expect(commandNameFor({ ...slot, button: 'none' }, 'any')).toBe('class_qcf_punch');
    // The key is computed, not hand-written: two characters fitting the same
    // socket must agree on it or the move silently never fires.
    expect(slot.key).toBe(mechanicKeyFor('qcf', 'punch'));
  });

  it('reads a motion back as notation a player recognises', () => {
    // A carried-through "already bare" motion reads the same, so a maker who
    // typed tokens by hand sees identical notation to a picker choice.
    expect(motionNotation('D, DF, F, x')).toBe('↓ ↘ → X');
    // An unknown diagonal is shown rather than dropped: incomplete, not wrong.
    expect(motionNotation('B, D, DB, DL')).toBe('← ↓ ↙ DL');
    expect(motionNotation('~D, DF, F, x')).toBe('↓ ↘ → X');
    expect(motionNotation('~20$B, F, x')).toBe('← → X');
    expect(socketNotation(CLASS_PRESETS[0].mechanics[0])).toBe('D DF F P');
  });

  it('installs a command and a route without touching the movelist it found', () => {
    const fighter = createNativeFighter({ name: 'Caster', palette: 'azure' });
    const cls = classWith('caster');
    const withClass: Fighter = {
      ...fighter,
      moves: [{ mechanicKey: mechanicKeyFor('qcf', 'punch'), button: 'x', name: 'Ice Ball', state: 1000, enabled: true }],
    };
    const applied = applyClass(withClass, cls);
    const commands = applied.commands.filter((command) => command.name.startsWith('class_'));
    expect(commands).toHaveLength(1);
    expect(commands[0].motion).toBe('~D, DF, F, x');
    // The character keeps everything it had.
    expect(applied.commands.length).toBe(withClass.commands.length + 1);
    expect(applied.states.length).toBeGreaterThanOrEqual(withClass.states.length);
    // Applying again is a no-op: a duel calls this on every fight.
    expect(applyClass(applied, cls)).toBe(applied);
  });

  it('routes a completed motion to the move the character fitted', () => {
    const fighter: Fighter = {
      ...createNativeFighter({ name: 'Caster', palette: 'azure' }),
      moves: [{ mechanicKey: mechanicKeyFor('qcf', 'punch'), button: 'x', name: 'Ice Ball', state: 1000, enabled: true }],
    };
    expect(play(fighter, classWith('caster'), qcf('x'))).toBe(1000);
  });

  it('beats the plain button press that shares its key', () => {
    /* A character's own `x -> jab` is a one-frame command, and `x` completes the
       quarter circle too. If the class route came after it, the jab would run
       and the special would never fire - the motion matched, then discarded. */
    const fighter: Fighter = {
      ...createNativeFighter({ name: 'Caster', palette: 'azure' }),
      moves: [{ mechanicKey: mechanicKeyFor('qcf', 'punch'), button: 'x', name: 'Ice Ball', state: 1000, enabled: true }],
    };
    // Bare press still jabs: the class adds a layer, it does not steal `x`.
    expect(play(fighter, classWith('caster'), [{ buttons: ['x'] }])).toBe(100);
    // The full motion reaches the fitted state instead.
    expect(play(fighter, classWith('caster'), qcf('x'))).toBe(1000);
  });

  it('sends different strengths of one socket to different states', () => {
    const fighter: Fighter = {
      ...createNativeFighter({ name: 'Caster', palette: 'azure' }),
      moves: [
        { mechanicKey: mechanicKeyFor('qcf', 'punch'), button: 'x', name: 'Ice Ball', state: 1000, enabled: true },
        { mechanicKey: mechanicKeyFor('qcf', 'punch'), button: 'y', name: 'Fire Ball', state: 1100, enabled: true },
      ],
    };
    expect(play(fighter, classWith('caster'), qcf('x'))).toBe(1000);
    expect(play(fighter, classWith('caster'), qcf('y'))).toBe(1100);
  });

  it('requires a charge move to actually charge', () => {
    const fighter: Fighter = {
      ...createNativeFighter({ name: 'Charger', palette: 'azure' }),
      moves: [{ mechanicKey: mechanicKeyFor('chargeBack', 'punch'), button: 'x', name: 'Sonic Boom', state: 1000, enabled: true }],
    };
    const cls = classWith('charge');
    // Back then forward immediately: not a charge, so nothing fires.
    const impatient = play(fighter, cls, [
      { left: true }, { right: true }, { right: true, buttons: ['x'] },
    ]);
    expect(impatient).not.toBe(1000);
    // Holding back first is the move.
    const charged = play(fighter, cls, [
      ...Array.from({ length: 24 }, () => ({ left: true })),
      { right: true }, { right: true, buttons: ['x'] },
    ]);
    expect(charged).toBe(1000);
  });

  it('ignores a move that is disabled or has no state behind it', () => {
    const fighter: Fighter = {
      ...createNativeFighter({ name: 'Caster', palette: 'azure' }),
      moves: [
        { mechanicKey: mechanicKeyFor('qcf', 'punch'), button: 'x', name: 'Off', state: 1000, enabled: false },
        { mechanicKey: mechanicKeyFor('qcf', 'punch'), button: 'y', name: 'Empty', state: 0, enabled: true },
      ],
    };
    expect(installedMoves(classWith('caster'), fighter.moves)).toHaveLength(0);
    expect(play(fighter, classWith('caster'), qcf('x'))).not.toBe(1000);
  });

  it('reports sockets a character has not filled, and moves whose socket vanished', () => {
    const cls = classWith('brawler');
    const fitted = [{ mechanicKey: mechanicKeyFor('qcf', 'punch'), button: 'x' as const, name: 'Palm', state: 1000, enabled: true }];
    const resolved = resolveMechanics(cls, fitted);
    const qcfPunch = resolved.find((entry) => entry.mechanic.key === mechanicKeyFor('qcf', 'punch'))!;
    expect(qcfPunch.moves).toHaveLength(1);
    // The other two strengths are still empty, and the other sockets entirely.
    expect(qcfPunch.missing).toEqual(['y', 'z']);
    expect(resolved.filter((entry) => entry.moves.length === 0)).toHaveLength(2);

    // Switching class keeps the authoring rather than destroying it.
    const orphaned = orphanedMoves({ ...cls, mechanics: [] }, fitted);
    expect(orphaned).toHaveLength(1);
    expect(orphaned[0].name).toBe('Palm');
  });

  it('gives the shipped classes mechanics and keeps the demo project loadable', () => {
    const project = normalizeProject(createDemoProject('Class Test'));
    const names = project.classes.map((cls) => cls.name);
    expect(names).toContain('Vanguard');
    for (const cls of project.classes) {
      expect((cls.mechanics ?? []).length, `${cls.name} has mechanics`).toBeGreaterThan(0);
    }
    // The Brawler preset is the shoto trio the request describes.
    const vanguard = project.classes.find((cls) => cls.name === 'Vanguard')!;
    const motions = (vanguard.mechanics ?? []).map((mechanic) => mechanic.motion);
    expect(motions).toEqual(['qcf', 'qcfForward', 'qcb']);
    // Every fighter carries a moves array after normalisation, even when it is
    // empty, so the editor can read it without a null check.
    for (const fighter of project.fighters) expect(Array.isArray(fighter.moves)).toBe(true);
  });

  it('ships the demo roster with moves fitted, and adds to its movelist', () => {
    const project = normalizeProject(createDemoProject('Class Demo Test'));
    const ari = project.fighters.find((fighter) => fighter.id === 'fighter_rook')!;
    const cls = project.classes.find((candidate) => candidate.id === project.actors.find((actor) => actor.fighterId === 'fighter_rook')!.classId)!;
    // A fresh project should demonstrate the system rather than an empty socket.
    expect((ari.moves ?? []).length).toBeGreaterThan(0);
    expect(classMovelist(cls, ari.moves)).toContain('Cadence Palm: ↓ ↘ → X');
    const applied = applyClass(ari, cls);
    // The character's own eight commands survive: a class adds a layer.
    expect(applied.commands.length).toBe(ari.commands.length + (ari.moves ?? []).length);
    expect(applied.commands.filter((command) => command.name === 'Fireball').length).toBe(ari.commands.filter((command) => command.name === 'Fireball').length);
    // Two characters in the same class can answer one socket differently.
    const mira = project.fighters.find((fighter) => fighter.id === 'fighter_mira')!;
    const cinder = (mira.moves ?? []).find((move) => move.name === 'Moonlit Bolt');
    expect(cinder).toBeDefined();
    expect(cinder!.state).toBe(1000);
  });

  it('builds a movelist a maker can read', () => {
    const fighter: Fighter = {
      ...createNativeFighter({ name: 'Caster', palette: 'azure' }),
      moves: [
        { mechanicKey: mechanicKeyFor('qcf', 'punch'), button: 'x', name: 'Ice Ball', state: 1000, enabled: true },
        { mechanicKey: mechanicKeyFor('chargeBack', 'punch'), button: 'y', name: 'Charged Bolt', state: 1100, enabled: true },
      ],
    };
    expect(classMovelist(classWith('caster'), fighter.moves)).toEqual([
      'Ice Ball: ↓ ↘ → X',
      'Charged Bolt: ← → Y',
    ]);
  });
});
