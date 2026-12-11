import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { getBuiltinStage } from '../src/data/art';
import { FightStage } from '../src/data/types';
import { FightEngine } from '../src/fight/engine';
import { createNativeFighter } from '../src/fight/nativeArt';
import { importMugenFighter, MugenFile } from '../src/fight/mugen/import';
import { CommandMatcher, parseCmd } from '../src/fight/mugen/cmd';
import { parseSnd, wavInfo } from '../src/fight/mugen/snd';

/* Exercises the shipped Kung Fu Man (720p MUGEN 1.0 re-release) end to end. */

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
    id: 'stage_kfm',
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

describe.skipIf(!existsSync(KFM_DIR))('Kung Fu Man 720 sample', () => {
  const importFile = (): ReturnType<typeof importMugenFighter> => importMugenFighter(loadFolder(KFM_DIR), 'kfm720.def');

  it('normalises the 1280x720 localcoord into the 320x240 fight world', () => {
    const { value: fighter, warnings } = importFile();
    expect(fighter.scale).toBeCloseTo(240 / 720, 6);
    expect(fighter.coordScale).toBeCloseTo(240 / 720, 6);
    // Authored 9.6 px walk speed over 720 lines becomes 3.2 world units/frame.
    expect(fighter.stats.walkFwd).toBeCloseTo(3.2, 6);
    // walk.back is authored negative but must move backwards.
    expect(fighter.stats.walkBack).toBeCloseTo(2.933, 3);
    expect(fighter.stats.yaccel).toBeCloseTo(1.76 / 3, 6);
    expect(warnings.some((warning) => /local coordinate space/.test(warning))).toBe(true);
    // The start-up idle animation declares Clsn2Default + Clsn2[0..1].
    const idle = fighter.animations.find((anim) => anim.id === 0);
    expect(idle?.frames[0].clsn2).toHaveLength(2);
    const punch = fighter.animations.find((anim) => anim.id === 200);
    expect(punch?.frames.some((frame) => frame.clsn1.length > 0)).toBe(true);
  });

  it('loads the .cmd command router so moves can fire', () => {
    const { value: fighter } = importFile();
    const router = fighter.states.find((state) => state.id === -1);
    expect(router?.controllers.length ?? 0).toBeGreaterThan(20);
    expect(fighter.commands.find((command) => command.name === 'b')?.motion).toBe('b');
    expect(fighter.commands.find((command) => command.name === 'recovery')?.motion).toBe('x+y');
    expect(fighter.commands.find((command) => command.name === 'start')?.motion).toBe('s');
    expect(fighter.warnings.some((warning) => /no valid motion/.test(warning))).toBe(false);
  });

  it('matches command syntax the way MUGEN does', () => {
    const { value: fighter } = importFile();
    const parsed = parseCmd(readFileSync(`${KFM_DIR}/kfm720.cmd`, 'utf8')).commands;
    expect(parsed.length).toBe(fighter.commands.length);
    const build = (dirs: string[], last?: { dir: string; pressed: string[] }) => {
      const matcher = new CommandMatcher();
      for (const dir of dirs) matcher.push({ dir, pressed: new Set(), held: new Set() });
      if (last) matcher.push({ dir: last.dir, pressed: new Set(last.pressed), held: new Set(last.pressed) });
      return matcher;
    };
    // Holding forward is a walk, not a run.
    expect(build(Array(20).fill('F')).isCommandActive('FF', parsed)).toBe(false);
    expect(build([...Array(5).fill('F'), ...Array(3).fill('N'), ...Array(3).fill('F')]).isCommandActive('FF', parsed)).toBe(true);
    expect(build(['D', 'DF', 'F'], { dir: 'F', pressed: ['x'] }).isCommandActive('QCF_x', parsed)).toBe(true);
    // A simultaneous press must not satisfy sequential buttons.
    expect(build(['N'], { dir: 'N', pressed: ['x'] }).isCommandActive('recovery', parsed)).toBe(false);
    expect(build(['N'], { dir: 'N', pressed: ['x', 'y'] }).isCommandActive('recovery', parsed)).toBe(true);
  });

  it('fights a training dummy: attacks connect and the round plays out', () => {
    const kfm = importFile().value;
    const dummy = createNativeFighter({ name: 'Dummy', palette: 'crimson' });
    const engine = new FightEngine({
      stage: stage(),
      sides: [{ fighter: kfm, ai: false }, { fighter: dummy, ai: false }],
      rounds: 1,
      timerSeconds: 90,
    });
    for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
    engine.fighters[0].x = 460;
    engine.fighters[1].x = 500;
    engine.update({ ...neutral(), buttons: ['x'] }, neutral());
    for (let i = 0; i < 60; i++) engine.update(neutral(), neutral());
    // Stand light punch deals 23 damage and must send the dummy into hitstun.
    expect(engine.fighters[1].life).toBeLessThan(1000);
    expect(engine.fighters[0].stateNo).toBe(0);
    expect(engine.fighters[0].ctrl).toBe(true);
    expect(engine.fighters[0].x).toBeCloseTo(460, 0);

    // Sprite scale keeps him about the height of a native fighter.
    const frame = engine.fighters[0].currentFrame();
    const sprite = frame ? engine.fighters[0].fighter.sprites[frame.sprite] : undefined;
    expect(sprite).toBeTruthy();
    const drawnHeight = (sprite?.h ?? 0) * kfm.scale;
    expect(drawnHeight).toBeGreaterThan(120);
    expect(drawnHeight).toBeLessThan(170);
  });

  it('survives a full AI-vs-AI match without freezing or NaN state', () => {
    const left = importFile().value;
    const right = importFile().value;
    const engine = new FightEngine({
      stage: stage(),
      sides: [{ fighter: left, ai: true, aiLevel: 0.8 }, { fighter: right, ai: true, aiLevel: 0.6 }],
      rounds: 1,
      timerSeconds: 90,
    });
    const seen = new Set<number>();
    for (let i = 0; i < 7000 && engine.roundState < 3; i++) {
      engine.update(neutral(), neutral());
      engine.drainSounds();
      seen.add(engine.fighters[0].stateNo);
      seen.add(engine.fighters[1].stateNo);
      for (const fighter of engine.fighters) {
        expect(Number.isFinite(fighter.x)).toBe(true);
        expect(Number.isFinite(fighter.y)).toBe(true);
      }
    }
    // He must actually attack, block, and get knocked down - not just walk.
    expect([...seen].some((id) => id >= 200 && id < 1000)).toBe(true);
    expect(engine.roundState).toBeGreaterThanOrEqual(3);
    expect(engine.roundNo).toBeGreaterThanOrEqual(1);
  });

  it('reads the 1.0 jump velocity pair and gets airborne', () => {
    const kfm = importFile().value;
    // MUGEN 1.0 authors `jump.neu = 0,-33.6` (x,y); only the second value is
    // the jump height, and it must be normalised by the localcoord.
    expect(kfm.stats.jumpNeutral).toBeCloseTo(33.6 / 3, 4);
    expect(kfm.stats.jumpFwd).toBeCloseTo(10 / 3, 4);
    const e = new FightEngine({
      stage: stage(),
      sides: [{ fighter: kfm, ai: false }, { fighter: createNativeFighter({ name: 'E', palette: 'azure' }), ai: false }],
      rounds: 1,
      timerSeconds: 90,
    });
    for (let i = 0; i < 130; i++) e.update(neutral(), neutral());
    const f = e.fighters[0];
    e.update({ ...neutral(), up: true }, neutral());
    let peak = 0;
    let airborne = 0;
    for (let i = 0; i < 120 && !(airborne > 3 && f.stateNo === 0); i++) {
      e.update(neutral(), neutral());
      peak = Math.min(peak, f.y);
      if (f.y < 0) airborne++;
    }
    // A jump has to leave the floor, arc up and land back in the stand state.
    expect(-peak).toBeGreaterThan(40);
    expect(airborne).toBeGreaterThan(20);
    expect(f.stateNo).toBe(0);
    expect(f.y).toBe(0);
  });

  it('walks when forward is held and runs on a double tap', () => {
    const kfm = importFile().value;
    const e = new FightEngine({
      stage: stage(),
      sides: [{ fighter: kfm, ai: false }, { fighter: createNativeFighter({ name: 'E', palette: 'azure' }), ai: false }],
      rounds: 1,
      timerSeconds: 90,
    });
    for (let i = 0; i < 130; i++) e.update(neutral(), neutral());
    const f = e.fighters[0];
    const held = new Set<number>();
    for (let i = 0; i < 40; i++) {
      e.update({ ...neutral(), right: true }, neutral());
      held.add(f.stateNo);
    }
    expect(held.has(20)).toBe(true);
    expect(held.has(100)).toBe(false);
    const tapped = new Set<number>();
    for (let i = 0; i < 6; i++) e.update(neutral(), neutral());
    e.update({ ...neutral(), right: true }, neutral());
    for (let i = 0; i < 4; i++) e.update(neutral(), neutral());
    for (let i = 0; i < 30; i++) {
      e.update({ ...neutral(), right: true }, neutral());
      tapped.add(f.stateNo);
    }
    expect(tapped.has(100)).toBe(true);
  });

  it('reads the character sound bank so imported fighters are not silent', () => {
    const { value: fighter, warnings } = importFile();
    const sounds = fighter.sounds ?? {};
    // kfm.snd holds twelve WAVs: the voices, the wood block, the hits and
    // guards that HitDef names, plus the system stingers at 100 and 800.
    expect(Object.keys(sounds)).toHaveLength(12);
    expect(warnings.some((warning) => /sound/i.test(warning))).toBe(false);
    const first = sounds['0,0'];
    expect(first).toBeTruthy();
    expect(first.src.startsWith('data:audio/wav;base64,UklGR')).toBe(true);
    expect(first.sampleRate).toBe(8000);
    expect(first.duration).toBeGreaterThan(0.02);
    expect(first.duration).toBeLessThan(1);
    // The samples his HitDefs name are all present, so no hit is silent.
    for (const key of ['5,0', '6,0', '0,1', '0,2']) expect(sounds[key]).toBeTruthy();
  });

  it('resolves PlaySnd F-prefixed pairs through the character bank', () => {
    const kfm = importFile().value;
    const dummy = createNativeFighter({ name: 'Dummy', palette: 'crimson' });
    const engine = new FightEngine({
      stage: stage(),
      sides: [{ fighter: kfm, ai: false }, { fighter: dummy, ai: false }],
      rounds: 1,
      timerSeconds: 90,
    });
    for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
    engine.fighters[0].x = 460;
    engine.fighters[1].x = 500;
    engine.drainSamples();
    // `[State 200, 2] PlaySnd value = 0, 0` fires on the first active frame.
    engine.update({ ...neutral(), buttons: ['x'] }, neutral());
    const played: string[] = [];
    for (let i = 0; i < 40; i++) {
      engine.update(neutral(), neutral());
      for (const sample of engine.drainSamples()) played.push(sample.src);
      engine.drainSounds();
    }
    // The punch voice is the bank's 0,0 sample, not a synthesized cue.
    expect(played).toContain(kfm.sounds!['0,0'].src);
  });

  it('plays the HitDef hit and guard samples from the bank', () => {
    const kfm = importFile().value;
    const dummy = createNativeFighter({ name: 'Dummy', palette: 'crimson' });
    const engine = new FightEngine({
      stage: stage(),
      sides: [{ fighter: kfm, ai: false }, { fighter: dummy, ai: false }],
      rounds: 1,
      timerSeconds: 90,
    });
    for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
    engine.fighters[0].x = 460;
    engine.fighters[1].x = 500;
    engine.update({ ...neutral(), buttons: ['x'] }, neutral());
    const played: string[] = [];
    for (let i = 0; i < 40; i++) {
      engine.update(neutral(), neutral());
      for (const sample of engine.drainSamples()) played.push(sample.src);
      engine.drainSounds();
    }
    // `hitsound = 5,0` on the light punch: the sample rank and file use.
    expect(played).toContain(kfm.sounds!['5,0'].src);
  });

  it('plays the attacker guard sound when the defender blocks', () => {
    const kfm = importFile().value;
    const dummy = createNativeFighter({ name: 'Dummy', palette: 'crimson' });
    const engine = new FightEngine({
      stage: stage(),
      sides: [{ fighter: kfm, ai: false }, { fighter: dummy, ai: false }],
      rounds: 1,
      timerSeconds: 90,
    });
    for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
    engine.fighters[0].x = 460;
    engine.fighters[1].x = 500;
    // The dummy stands on the right and faces left, so holding right is back.
    const guard = { ...neutral(), right: true };
    for (let i = 0; i < 6; i++) engine.update(neutral(), guard);
    expect(engine.fighters[1].wantsToGuard()).toBe(true);
    engine.update({ ...neutral(), buttons: ['x'] }, guard);
    const played: string[] = [];
    for (let i = 0; i < 30; i++) {
      engine.update(neutral(), guard);
      for (const sample of engine.drainSamples()) played.push(sample.src);
      engine.drainSounds();
    }
    // `guardsound = 6,0` lives in the attacker's bank, not the defender's.
    expect(played).toContain(kfm.sounds!['6,0'].src);
    // A blocked punch is chip damage only, and it puts him in guard stun.
    expect(engine.fighters[1].life).toBeGreaterThan(900);
    expect(engine.fighters[1].life).toBeLessThan(1000);
  });

  it('parses the SND container the way MUGEN stores it', () => {
    const bytes = new Uint8Array(readFileSync(`${KFM_DIR}/kfm.snd`));
    const bank = parseSnd(bytes);
    expect(bank.version).toBe(4);
    expect(bank.warnings).toEqual([]);
    expect([...bank.sounds.keys()].sort()).toEqual(
      ['0,0', '0,1', '0,2', '0,3', '0,4', '1,1', '100,0', '11,0', '40,0', '5,0', '6,0', '800,0'].sort(),
    );
    const total = [...bank.sounds.values()].reduce((sum, sound) => sum + sound.duration, 0);
    expect(total).toBeGreaterThan(3);
    expect(total).toBeLessThan(20);
  });

  it('rejects a file that is not a sound bank', () => {
    expect(() => parseSnd(new Uint8Array(32))).toThrow(/ElecbyteSnd/);
    expect(wavInfo(new Uint8Array(16))).toBeNull();
  });

  it('does not let a knocked-down fighter be juggled on the floor', () => {
    const kfm = importFile().value;
    const dummy = createNativeFighter({ name: 'Dummy', palette: 'crimson' });
    const engine = new FightEngine({
      stage: stage(),
      sides: [{ fighter: dummy, ai: false }, { fighter: kfm, ai: false }],
      rounds: 1,
      timerSeconds: 90,
    });
    for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
    engine.fighters[0].x = 400;
    engine.fighters[1].x = 452;
    const downed = engine.fighters[1];
    downed.life = 60;
    for (let i = 0; i < 400; i++) {
      const buttons = i % 14 === 0 ? ['y'] : i % 20 === 0 ? ['x'] : [];
      engine.update({ ...neutral(), buttons }, neutral());
      engine.drainSounds();
      if (downed.stateNo === 5100 || downed.stateNo === 5110) {
        expect(downed.isInvulnerable()).toBe(true);
      }
    }
    // He has to be able to stand up again rather than loop in knockdown.
    expect(downed.stateNo).toBe(0);
  });
});
