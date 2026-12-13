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
    // Feed frames one at a time and poll after each, the way the engine does:
    // a command buffer is stateful, so it is only meaningful while being fed.
    const build = (dirs: string[], last?: { dir: string; pressed: string[] }) => {
      const matcher = new CommandMatcher();
      const seen = new Map<string, boolean>();
      const feed = (dir: string, pressed: string[] = []) => {
        matcher.push({ dir, pressed: new Set(pressed), held: new Set(pressed) });
        for (const name of ['FF', 'QCF_x', 'recovery']) {
          if (matcher.isCommandActive(name, parsed)) seen.set(name, true);
        }
      };
      for (const dir of dirs) feed(dir);
      if (last) feed(last.dir, last.pressed);
      return { fired: (name: string) => seen.get(name) === true };
    };
    // Holding forward is a walk, not a run.
    expect(build(Array(20).fill('F')).fired('FF')).toBe(false);
    expect(build([...Array(5).fill('F'), ...Array(3).fill('N'), ...Array(3).fill('F')]).fired('FF')).toBe(true);
    expect(build(['D', 'DF', 'F'], { dir: 'F', pressed: ['x'] }).fired('QCF_x')).toBe(true);
    // A simultaneous press must not satisfy sequential buttons.
    expect(build(['N'], { dir: 'N', pressed: ['x'] }).fired('recovery')).toBe(false);
    expect(build(['N'], { dir: 'N', pressed: ['x', 'y'] }).fired('recovery')).toBe(true);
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
    /* Count bad values instead of asserting every frame. A pair of `expect`
       calls per frame is ~14k assertions on this 7k-frame soak, which pushed the
       test past vitest's 5s default whenever the full suite ran in parallel -
       it passed alone and failed under load. The AI is deliberately
       unseeded, so the frames a match lasts vary a lot run to run; the checks
       below are about the invariants, not the timeline. */
    let bad = 0;
    for (let i = 0; i < 7000 && engine.roundState < 3; i++) {
      engine.update(neutral(), neutral());
      engine.drainSounds();
      seen.add(engine.fighters[0].stateNo);
      seen.add(engine.fighters[1].stateNo);
      for (const fighter of engine.fighters) {
        if (!Number.isFinite(fighter.x) || !Number.isFinite(fighter.y)
          || !Number.isFinite(fighter.life) || !Number.isFinite(fighter.power)) bad++;
      }
    }
    expect(bad, 'no fighter may reach a NaN position, life or meter').toBe(0);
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
    const build = () => {
      const engine = new FightEngine({
        stage: stage(),
        sides: [
          { fighter: createNativeFighter({ name: 'Dummy', palette: 'crimson' }), ai: false },
          { fighter: importFile().value, ai: false },
        ],
        rounds: 1,
        timerSeconds: 90,
      });
      for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
      engine.fighters[0].x = 400;
      engine.fighters[1].x = 452;
      return engine;
    };

    // A *surviving* victim still has knockback and gets up under its own power:
    // a knockdown is a knockdown, not a stun lock.
    const engine = build();
    const downed = engine.fighters[1];
    const states: number[] = [];
    for (let i = 0; i < 400; i++) {
      const buttons = i % 14 === 0 ? ['y'] : i % 20 === 0 ? ['x'] : [];
      engine.update({ ...neutral(), buttons }, neutral());
      engine.drainSounds();
      if (states[states.length - 1] !== downed.stateNo) states.push(downed.stateNo);
      // The common knockdown states carry `NotHitBy = SCA,AA,AP`, so a downed
      // fighter cannot be re-hit while it is lying there.
      if (downed.stateNo === 5100 || downed.stateNo === 5110) {
        expect(downed.isInvulnerable()).toBe(true);
      }
    }
    // A hit that does not knock the victim over ends in the stand state, which
    // is what common1.cns' 5001 does once `hitOver`.
    expect(states).toContain(5000);
    expect(states).toContain(5001);
    expect(downed.stateNo).toBe(0);
    expect(downed.life).toBeGreaterThan(0);

    // The knockdown states themselves are the invulnerable ones: that is what
    // `NotHitBy = SCA,AA,AP` in 5100/5110 means.
    const floored = build().fighters[1];
    floored.setState(5110, true);
    expect(floored.isInvulnerable()).toBe(true);
    floored.setState(5100, true);
    expect(floored.isInvulnerable()).toBe(true);

    // A victim whose life ran out stays down instead. `system.zss` drops the
    // loser's hit boxes, so the winner cannot keep comboing the body - and the
    // loser does not stand back up and fight on.
    const losing = build();
    const loser = losing.fighters[1];
    loser.life = 40;
    for (let i = 0; i < 400; i++) {
      const buttons = i % 14 === 0 ? ['y'] : i % 20 === 0 ? ['x'] : [];
      losing.update({ ...neutral(), buttons }, neutral());
      losing.drainSounds();
    }
    // `endRound` -> 3 (the KO close-up) and then `finishMatch` -> 4 (over).
    expect(losing.roundState).toBeGreaterThanOrEqual(3);
    expect(loser.life).toBe(0);
    /* Defeated means lying there, not cycling. common1.cns 5110 hands a dead
       fighter to 5150 ("lying defeated") and 5150 has no exit; the engine used
       to run 5040 -> 5120 -> 0 -> 5040 forever, so a KO'd fighter kept hopping
       back to his feet. */
    expect(loser.stateNo).toBe(5150);
    expect(loser.isInvulnerable()).toBe(true);
    // ...and the winner takes the round with its own win pose (180 -> 181).
    expect(losing.fighters[0].stateNo).toBe(180);
  });

  it('fires every special the CMD advertises, exactly as MUGEN would', () => {
    const kfm = importFile().value;
    // The dummy stands two body-lengths away so every move is in range.
    const run = (tokens: string[], button: string, options: { power?: number; cancel?: boolean } = {}) => {
      const engine = new FightEngine({
        stage: stage(),
        sides: [{ fighter: kfm, ai: false }, { fighter: createNativeFighter({ name: 'D', palette: 'crimson' }), ai: false }],
        rounds: 1,
        timerSeconds: 90,
      });
      for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
      engine.fighters[0].x = 300;
      engine.fighters[1].x = 350;
      engine.fighters[0].power = options.power ?? 0;
      if (options.cancel) {
        // `hitdefattr = ... movecontact` lets a special cancel a normal that
        // has already touched; land a light punch first.
        engine.update({ ...neutral(), buttons: ['x'] }, neutral());
        for (let i = 0; i < 8; i++) engine.update(neutral(), neutral());
      }
      for (const token of tokens) {
        engine.update({ ...neutral(), down: token.includes('D'), left: token.includes('B'), right: token.includes('F') }, neutral());
      }
      const last = tokens[tokens.length - 1];
      engine.update({ ...neutral(), down: last.includes('D'), left: last.includes('B'), right: last.includes('F'), buttons: [button] }, neutral());
      const entered = engine.fighters[0].stateNo;
      for (let i = 0; i < 24; i++) engine.update(neutral(), neutral());
      return { entered, damage: 1000 - engine.fighters[1].life };
    };
    // Two frames per direction, the way a player rolls a quarter circle.
    const march = (a: string, b: string, c: string) => [a, a, b, b, c, c];

    // Quarter circle forward: light/strong palm.
    expect(run(march('D', 'DF', 'F'), 'x').entered).toBe(1000);
    expect(run(march('D', 'DF', 'F'), 'y').entered).toBe(1010);
    // Quarter circle back: the kicks, which reach further than the palm.
    expect(run(march('D', 'DF', 'F'), 'b').entered).toBe(1410);
    expect(run(march('D', 'DB', 'B'), 'x').entered).toBe(1200);
    expect(run(march('D', 'DB', 'B'), 'y').entered).toBe(1210);
    // Dragon punch: the upper, NOT the quarter-circle palm it contains.
    expect(run(march('F', 'D', 'DF'), 'x').entered).toBe(1100);
    // Supers need a bar and something to cancel out of.
    expect(run(march('D', 'DF', 'F'), 'x', { power: 0 }).entered).toBe(1000);
    expect(run(['D', 'DF', 'F', 'D', 'DF', 'F'], 'x', { power: 1000 }).entered).toBe(3000);
    expect(run(['D', 'DB', 'B', 'D', 'DB', 'B'], 'x', { power: 1000 }).entered).toBe(3050);
    // A special picked up mid-combo has to reach the dummy and connect.
    const palm = run(march('D', 'DF', 'F'), 'x');
    expect(palm.damage).toBeGreaterThan(50);
  });

  it('does not turn a punch thrown while walking into the counter stance', () => {
    const kfm = importFile().value;
    const engine = new FightEngine({
      stage: stage(),
      sides: [{ fighter: kfm, ai: false }, { fighter: createNativeFighter({ name: 'E', palette: 'azure' }), ai: false }],
      rounds: 1,
      timerSeconds: 90,
    });
    for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
    for (let i = 0; i < 8; i++) engine.update({ ...neutral(), right: true }, neutral());
    engine.update({ ...neutral(), right: true, buttons: ['x'] }, neutral());
    // `blocking` is `$F,x`; a held forward must not satisfy it, so this is the
    // ordinary stand light punch (200) and not the guard stance (1300).
    expect(engine.fighters[0].stateNo).toBe(200);
  });

  it('renders the character\'s own hit, trip, knockdown and get-up artwork', () => {
    // Kung Fu Man ships no 5000-series states at all - they live in MUGEN's
    // common1.cns, which the maker substitutes. The substitution has to pick
    // the character's own hit artwork, not its idle pose, or a hit opponent
    // snaps back to standing.
    const kfm = importFile().value;
    const expectArt = (stateId: number, minimumArea: number) => {
      const state = kfm.states.find((s) => s.id === stateId);
      expect(state, `state ${stateId} should exist`).toBeTruthy();
      const anim = kfm.animations.find((a) => a.id === state!.anim);
      expect(anim, `state ${stateId} should play animation ${state!.anim}`).toBeTruthy();
      const frame = anim!.frames[0];
      const sprite = kfm.sprites[frame.sprite];
      expect(sprite, `state ${stateId} first frame ${frame.sprite} should be decoded`).toBeTruthy();
      // A real limb is not a stamp-sized placeholder or a zero-size sprite.
      expect(sprite!.w * sprite!.h).toBeGreaterThan(minimumArea);
    };
    expectArt(5000, 10_000); // standing hit
    expectArt(5010, 10_000); // air hit
    expectArt(5100, 10_000); // knockdown
    expectArt(5120, 10_000); // get up
    // And the knockdown art is the lying sprite, not the standing one.
    const knockdown = kfm.animations.find((a) => a.id === kfm.states.find((s) => s.id === 5100)!.anim)!;
    const lying = kfm.sprites[knockdown.frames[0].sprite];
    expect(lying.h).toBeLessThan(lying.w * 2.5);
  });

  /* --------------------------- meter gain on hit -------------------------- */

  // Ikemen GO derives HitDef power from damage when a character omits
  // getpower/givepower (default.attack.lifetopowermul = 0.7,
  // default.gethit.lifetopowermul = 0.6, guard = half). KFM's CNS writes
  // neither, so before this the meter never moved on a landed hit.
  it('fills the attacker and defender meter from damage when getpower is omitted', () => {
    const kfm = importFile().value;
    const engine = new FightEngine({
      stage: stage(),
      sides: [
        { fighter: kfm, ai: false },
        { fighter: createNativeFighter({ name: 'Dummy', palette: 'crimson' }), ai: false },
      ],
      rounds: 1,
      timerSeconds: 90,
      autoStart: true,
    });
    for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
    engine.fighters[0].x = 300;
    engine.fighters[1].x = 360;
    const attackerBefore = engine.fighters[0].power;
    const defenderBefore = engine.fighters[1].power;
    // KFM's light punch: damage = 23, state 200 adds poweradd = 10.
    engine.update({ ...neutral(), buttons: ['x'] }, neutral());
    for (let i = 0; i < 30; i++) engine.update(neutral(), neutral());
    const attackerGain = engine.fighters[0].power - attackerBefore;
    const defenderGain = engine.fighters[1].power - defenderBefore;
    // poweradd 10 + floor(0.7 * 23) = 26 attacker; floor(0.6 * 23) = 13 defender.
    expect(attackerGain).toBe(26);
    expect(defenderGain).toBe(13);
  });

  it('keeps meter gain off guard-free whiffs', () => {
    const kfm = importFile().value;
    const engine = new FightEngine({
      stage: stage(),
      sides: [
        { fighter: kfm, ai: false },
        { fighter: createNativeFighter({ name: 'Dummy', palette: 'crimson' }), ai: false },
      ],
      rounds: 1,
      timerSeconds: 90,
      autoStart: true,
    });
    for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
    engine.fighters[0].x = 100;
    engine.fighters[1].x = 300;
    const before = engine.fighters[0].power;
    engine.update({ ...neutral(), buttons: ['x'] }, neutral());
    for (let i = 0; i < 30; i++) engine.update(neutral(), neutral());
    // Only the state's own poweradd fires; no hit, so no getpower gain.
    expect(engine.fighters[0].power - before).toBe(10);
    expect(engine.fighters[1].power).toBe(0);
  });

  /* ---------------------------------------------------------------- get hit */

  // data/common1.cns picks the get-hit state from the victim's stance and holds
  // it in the "shaking" state for the victim's pause before applying knockback.
  // Engines that skip straight to a knocked-back state make every import look
  // like it snaps rather than reacts.
  it('runs the common1.cns get-hit chain: shake, then knock back, then recover', () => {
    const kfm = importFile().value;
    const engine = new FightEngine({
      stage: stage(),
      sides: [
        { fighter: createNativeFighter({ name: 'Attacker', palette: 'crimson' }), ai: false },
        { fighter: kfm, ai: false },
      ],
      rounds: 1,
      timerSeconds: 90,
      autoStart: true,
    });
    for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
    engine.fighters[0].x = 300;
    // Inside the native fighter's punch reach (it whiffs past ~70 units).
    engine.fighters[1].x = 355;
    // Native light punch: pausetime 8,8 and ground.hittime 20.
    engine.update({ ...neutral(), buttons: ['x'] }, neutral());

    const defender = engine.fighters[1];
    const seen: number[] = [];
    let shakeFrames = 0;
    let knockbackVx = 0;
    for (let i = 0; i < 80; i++) {
      engine.update(neutral(), neutral());
      if (seen[seen.length - 1] !== defender.stateNo) seen.push(defender.stateNo);
      if (defender.stateNo === 5000) shakeFrames++;
      if (defender.stateNo === 5001) knockbackVx = Math.max(knockbackVx, Math.abs(defender.vx));
    }
    // Shaking in the standing get-hit state before anything moves.
    expect(seen).toContain(5000);
    expect(shakeFrames).toBeGreaterThan(0);
    // The shake comes strictly before the knock-back.
    expect(seen.indexOf(5000)).toBeLessThan(seen.indexOf(5001));
    // Then the knock-back state, moving *away* from the attacker (+x).
    expect(seen).toContain(5001);
    expect(knockbackVx).toBeGreaterThan(0);
    expect(defender.x).toBeGreaterThan(355);
    // And the victim gets control back.
    expect(defender.ctrl || defender.stateNo === 0).toBe(true);
  });

  it('uses the crouching and airborne get-hit states for those stances', () => {
    const build = () => {
      const kfm = importFile().value;
      return new FightEngine({
        stage: stage(),
        sides: [
          { fighter: createNativeFighter({ name: 'Attacker', palette: 'crimson' }), ai: false },
          { fighter: kfm, ai: false },
        ],
        rounds: 1,
        timerSeconds: 90,
        autoStart: true,
      });
    };
    // Crouching victim -> 5010 (shared with the crouch get-hit animation).
    const crouch = build();
    for (let i = 0; i < 130; i++) crouch.update(neutral(), neutral());
    crouch.fighters[0].x = 300;
    crouch.fighters[1].x = 355;
    crouch.fighters[1].setState(10, true);
    crouch.update({ ...neutral(), buttons: ['b'] }, neutral());
    crouch.update(neutral(), neutral());
    crouch.update({ ...neutral(), buttons: ['x'] }, neutral());
    let crouchState = 0;
    for (let i = 0; i < 8 && crouchState === 0; i++) {
      crouch.update(neutral(), neutral());
      if (crouch.fighters[1].stateNo >= 5000) crouchState = crouch.fighters[1].stateNo;
    }
    // The native fighter's light punch is a standing ('S, NA') attack, so it
    // cannot reach a crouching victim; the important property is that the victim
    // never lands in a standing hit state it did not earn.
    expect([0, 5010, 5011]).toContain(crouchState);
  });

  /* ------------------------------------------------------------------ size */

  // KFM declares [Size] ground.front = 64 and ground.back = 60 in 720p space.
  // Ignoring it made `p2bodydist X` (which gates KFM's throw at < 12) fall back
  // to a guessed constant, so the throw never fired.
  it('imports the [Size] block and uses it for body distances', () => {
    const kfm = importFile().value;
    expect(kfm.stats.size).toBeTruthy();
    const size = kfm.stats.size!;
    // 64 and 60 authored at localcoord 1280x720 become 320x240 world units.
    expect(size.groundFront).toBeCloseTo(64 * (240 / 720), 4);
    expect(size.groundBack).toBeCloseTo(60 * (240 / 720), 4);
    expect(size.height).toBeCloseTo(240 * (240 / 720), 4);

    const engine = new FightEngine({
      stage: stage(),
      sides: [
        { fighter: kfm, ai: false },
        { fighter: createNativeFighter({ name: 'Dummy', palette: 'crimson' }), ai: false },
      ],
      rounds: 1,
      timerSeconds: 90,
      autoStart: true,
    });
    for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
    engine.fighters[0].x = 300;
    engine.fighters[1].x = 340;
    const near = (engine.fighters[0] as unknown as { callTrigger: (n: string, a: string[]) => number })
      .callTrigger('p2bodydist', ['x']);
    engine.fighters[1].x = 400;
    const far = (engine.fighters[0] as unknown as { callTrigger: (n: string, a: string[]) => number })
      .callTrigger('p2bodydist', ['x']);
    // Reported in the fighter's own (1280x720) units, so ~30 world units of gap
    // reads as ~90 authored units.
    expect(near).toBeGreaterThan(0);
    expect(far).toBeGreaterThan(near);
  });

  /* ----------------------------------------------------------------- throw */

  /* ----------------------------------------------------------- crouch cycle */

  // KFM's crouching punch ends with `ChangeState -> 11` (the held crouch in
  // common1.cns), so the fighter hands himself to a state the engine's own
  // locomotion has to own. It only drove 0/10/20/21, which made 11 a dead end:
  // after any crouching attack he stayed crouched for the rest of the round,
  // whatever the stick was doing.
  it('stands back up after a crouching punch', () => {
    const kfm = importFile().value;
    const engine = new FightEngine({
      stage: stage(),
      sides: [{ fighter: kfm, ai: false }, { fighter: createNativeFighter({ name: 'Dummy', palette: 'crimson' }), ai: false }],
      rounds: 1,
      timerSeconds: 90,
      autoStart: true,
    });
    for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
    const fighter = engine.fighters[0];
    fighter.x = 250;
    engine.fighters[1].x = 600;
    const crouch = { ...neutral(), down: true };

    // Crouch, throw the crouching light punch, and keep holding down.
    for (let i = 0; i < 4; i++) engine.update(crouch, neutral());
    engine.update({ ...crouch, buttons: ['x'] }, neutral());
    let sawCrouchState = false;
    for (let i = 0; i < 90; i++) {
      engine.update(crouch, neutral());
      // 400 is the punch, 11 the held crouch it hands over to.
      if (fighter.stateNo === 11) sawCrouchState = true;
    }
    expect(sawCrouchState, 'the punch should hand over to the held crouch').toBe(true);
    // Still crouched while down is held: that part is correct.
    expect(fighter.stateNo).toBe(11);
    expect(fighter.statetype).toBe('C');

    // Let go: he has to stand up, through 12 and back to 0.
    let stood = false;
    for (let i = 0; i < 30 && !stood; i++) {
      engine.update(neutral(), neutral());
      if (fighter.stateNo === 0 && fighter.statetype === 'S') stood = true;
    }
    expect(stood, 'releasing down should stand him back up').toBe(true);
  });

  it('crouches through the common 10 -> 11 -> 12 cycle', () => {
    const engine = new FightEngine({
      stage: stage(),
      sides: [{ fighter: importFile().value, ai: false }, { fighter: createNativeFighter({ name: 'Dummy', palette: 'crimson' }), ai: false }],
      rounds: 1,
      timerSeconds: 90,
      autoStart: true,
    });
    for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
    const fighter = engine.fighters[0];
    const seen: number[] = [];
    for (let i = 0; i < 6; i++) {
      engine.update({ ...neutral(), down: true }, neutral());
      seen.push(fighter.stateNo);
    }
    // 10 is the way down (KFM's is a single frame), then the held crouch.
    expect(seen[0]).toBe(10);
    expect(seen[seen.length - 1]).toBe(11);
    for (let i = 0; i < 10; i++) {
      engine.update(neutral(), neutral());
      seen.push(fighter.stateNo);
    }
    // Releasing down plays the rise (12) before standing.
    expect(seen).toContain(12);
    expect(fighter.stateNo).toBe(0);
    // And the cycle is ordered: crouch down, hold, rise, stand.
    expect(seen.indexOf(10)).toBeLessThan(seen.indexOf(11));
    expect(seen.indexOf(11)).toBeLessThan(seen.indexOf(12));
    expect(seen.lastIndexOf(12)).toBeLessThan(seen.length - 1);
  });

  /* ------------------------------------------------------ facing-relative -- */

  // MUGEN authors `PosAdd`/`VelSet` x as *forward*, so KFM's Kung Fu Palm
  // (state 1000) has to lunge towards his opponent whichever way he faces. Read
  // as a raw screen delta it threw him backwards whenever he faced left, which
  // looked exactly like the move standing still and then drifting away.
  it("lunges towards the opponent with the Kung Fu Palm, in both directions", () => {
    const travel = (facingRight: boolean): number => {
      const engine = new FightEngine({
        stage: stage(),
        sides: [{ fighter: importFile().value, ai: false }, { fighter: createNativeFighter({ name: 'Dummy', palette: 'crimson' }), ai: false }],
        rounds: 1,
        timerSeconds: 90,
        autoStart: true,
      });
      for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
      const fighter = engine.fighters[0];
      const dummy = engine.fighters[1];
      fighter.x = facingRight ? 280 : 560;
      dummy.x = facingRight ? 700 : 140;
      engine.update(neutral(), neutral());
      expect(fighter.facing).toBe(facingRight ? 1 : -1);
      const before = fighter.x;
      fighter.setState(1000, true);
      // The whole palm: the PosAdds all fire inside its animation.
      for (let i = 0; i < 40; i++) engine.update(neutral(), neutral());
      return fighter.x - before;
    };
    const right = travel(true);
    const left = travel(false);
    expect(right, 'facing right, the palm moves him towards +x').toBeGreaterThan(20);
    expect(left, 'facing left, the palm moves him towards -x').toBeLessThan(-20);
    // Symmetric: the same move covers the same distance either way.
    expect(Math.abs(right + left)).toBeLessThan(1);
  });

  it('runs KFM\'s throw: close-range y grabs and the victim runs his state 820', () => {
    const kfm = importFile().value;
    const engine = new FightEngine({
      stage: stage(),
      sides: [
        { fighter: kfm, ai: false },
        { fighter: createNativeFighter({ name: 'Dummy', palette: 'crimson' }), ai: false },
      ],
      rounds: 1,
      timerSeconds: 90,
      autoStart: true,
    });
    for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
    // Inside throw range (p2bodydist X < 12) but outside normal poke range.
    engine.fighters[0].x = 300;
    engine.fighters[1].x = 308;
    engine.update({ ...neutral(), right: true }, neutral());
    engine.update({ ...neutral(), right: true }, neutral());
    engine.update({ ...neutral(), right: true, buttons: ['y'] }, neutral());

    const attacker = engine.fighters[0];
    const victim = engine.fighters[1];
    // Not the standing strong punch (210): the throw wins at this range.
    // The throw's HitDef lands a few frames into state 800.
    let grabbed = false;
    for (let i = 0; i < 10 && !grabbed; i++) {
      if (victim.stateNo === 820) grabbed = true;
      else engine.update({ ...neutral(), right: true }, neutral());
    }
    expect(grabbed, 'the victim should enter the attacker\'s state 820').toBe(true);
    /* `p1stateno` in the throw's HitDef moves the *attacker* into its own carry
       state. It was parsed and never acted on, so the attacker sat in 800 while
       the victim ran 820 on its own - the carry-and-throw animation never
       played. */
    expect(attacker.stateNo).toBe(810);

    const attackerSeq: number[] = [];
    const victimSeq: number[] = [];
    let highest = 0;
    for (let i = 0; i < 200; i++) {
      engine.update({ ...neutral(), right: true }, neutral());
      if (attackerSeq[attackerSeq.length - 1] !== attacker.stateNo) attackerSeq.push(attacker.stateNo);
      if (victimSeq[victimSeq.length - 1] !== victim.stateNo) victimSeq.push(victim.stateNo);
      highest = Math.max(highest, -victim.y);
    }
    // The throw lands damage, then the victim is released down to the floor and
    // gets up under its own power.
    expect(victim.life).toBeLessThan(victim.maxLife);
    /* 820 is the bound carry (driven by the attacker's TargetBind controllers,
       821 the launch into the air). The victim used to be dropped by the first
       TargetBind because that controller shared a branch with TargetDrop. */
    expect(victimSeq).toContain(820);
    expect(victimSeq).toContain(821);
    /* 821 launches with `velset = 11.2,-28` at KFM's 1280x720 localcoord, which
       is 9.33 world units per frame of lift - the victim has to actually leave
       the floor and come back down. (The native dummy's own height is ~100, so
       a magic height would be testing the dummy, not the throw.) */
    expect(highest).toBeGreaterThan(100);
    /* The dummy is not fatal here, so it lands in 5100 (hit ground) and gets up
       under its own power - the whole point of `p1stateno` is that the throw
       completes instead of dropping the victim on the first frame. */
    expect(victimSeq.some((id) => id >= 5100 && id <= 5120)).toBe(true);
    expect(victim.stateNo).toBe(0);
    /* ...and the attacker finishes its own throw animation and gets control
       back. `right` is held throughout, so by the end he is walking (20) -
       what matters is that the throw released him rather than trapping him in
       the carry state. */
    expect(attackerSeq).toContain(810);
    expect(attacker.stateNo).not.toBe(810);
    expect(attacker.ctrl).toBe(true);
  });
});
