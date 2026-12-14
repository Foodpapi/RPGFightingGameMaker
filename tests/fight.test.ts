import { describe, expect, it } from 'vitest';
import { getBuiltinStage } from '../src/data/art';
import { FightStage } from '../src/data/types';
import { FightEngine, FightInput } from '../src/fight/engine';
import { createNativeFighter } from '../src/fight/nativeArt';
import { parseAir } from '../src/fight/mugen/air';
import { parseCmd } from '../src/fight/mugen/cmd';
import { parseCns } from '../src/fight/mugen/cns';
import { parseIni } from '../src/fight/mugen/ini';

function nativeStage(): FightStage {
  const builtin = getBuiltinStage('verdant');
  return {
    id: 'stage_test',
    name: builtin.name,
    author: 'test',
    source: 'native',
    width: builtin.width,
    floorY: builtin.floorY,
    leftBound: 20,
    rightBound: builtin.width - 20,
    zoom: 1,
    layers: builtin.layers.map((layer) => ({
      ...layer,
      frames: [{ src: layer.src, ticks: 1 }],
    })),
    bgm: '',
    warnings: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

const neutral = (): FightInput => ({ up: false, down: false, left: false, right: false, buttons: [] });

describe('fight engine', () => {
  it('creates native fighters with sprites, states and animations', () => {
    const fighter = createNativeFighter({ name: 'Azure', palette: 'azure' });
    expect(Object.keys(fighter.sprites).length).toBeGreaterThan(15);
    expect(fighter.animations.length).toBeGreaterThan(10);
    expect(fighter.states.some((s) => s.id === -1)).toBe(true);
    expect(fighter.animations.find((a) => a.id === 0)?.frames.length).toBeGreaterThan(0);
    expect(fighter.portrait?.startsWith('data:image/png')).toBe(true);
  });

  it('runs rounds without crashing and produces a result', () => {
    const p1 = createNativeFighter({ name: 'Azure', palette: 'azure' });
    const p2 = createNativeFighter({ name: 'Crimson', palette: 'crimson' });
    const engine = new FightEngine({
      stage: nativeStage(),
      sides: [
        { fighter: p1, ai: false },
        { fighter: p2, ai: true, aiLevel: 0.5 },
      ],
      rounds: 1,
      timerSeconds: 30,
    });
    // Let the intro play out, then mash punch for a while.
    for (let i = 0; i < 2600; i++) {
      const buttons = i % 7 === 0 ? ['x'] : [];
      engine.update({ up: false, down: false, left: i % 90 < 24, right: i % 90 >= 45, buttons }, null);
      engine.drainSounds();
    }
    expect(engine.gameTime).toBe(2600);
    expect(engine.fighters[0].life).toBeGreaterThanOrEqual(0);
    expect(engine.fighters[1].life).toBeGreaterThanOrEqual(0);
    expect(['1', '2', '3', '4']).toContain(String(engine.roundState));
  });

  it('lets a native fighter execute a jab command', () => {
    const p1 = createNativeFighter({ name: 'Azure', palette: 'azure' });
    const p2 = createNativeFighter({ name: 'Crimson', palette: 'crimson' });
    const engine = new FightEngine({
      stage: nativeStage(),
      sides: [
        { fighter: p1, ai: false },
        { fighter: p2, ai: false },
      ],
      rounds: 1,
      timerSeconds: 30,
    });
    // Fast-forward intro.
    for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
    // Stand close enough for the jab to connect, then press punch.
    engine.fighters[0].x = 420;
    engine.fighters[1].x = 470;
    engine.update({ ...neutral(), buttons: ['x'] }, neutral());
    let sawAttack = false;
    for (let i = 0; i < 20; i++) {
      engine.update(neutral(), neutral());
      if (engine.fighters[0].stateNo === 100 || engine.fighters[0].movetype === 'A') sawAttack = true;
    }
    expect(sawAttack).toBe(true);
  });
});

describe('mugen parsers', () => {
  it('parses ini sections and duplicate keys', () => {
    const ini = parseIni('[Data]\nlife = 1000\n[Command]\nname = "Punch"\ncommand = x\ncommand = y\n');
    expect(ini.get('data', 'life')).toBe('1000');
    expect(ini.all('command', 'command')).toEqual(['x', 'y']);
  });

  it('parses an AIR animation with hitboxes', () => {
    const air = parseAir(`
[Begin Action 200]
200,0, 0,0, 5, H
Clsn1: 1
 10,-80,60,-40
Clsn2: 2
 -15,-90,15,-2
 -20,-50,20,-10
loopstart
200,1, 0,0, 4
`);
    const anim = air.animations.get(200);
    expect(anim).toBeTruthy();
    expect(anim?.frames.length).toBe(2);
    // Box groups are declared *before* the frame they apply to, so this
    // Clsn1/Clsn2 pair belongs to the second frame (the strike), not the
    // start-up frame. Attaching it to the previous frame made attacks active
    // one frame early.
    expect(anim?.frames[0].clsn1).toHaveLength(0);
    expect(anim?.frames[1].clsn1[0]).toEqual({ x1: 10, y1: -80, x2: 60, y2: -40 });
    expect(anim?.frames[1].clsn2.length).toBe(2);
    expect(anim?.frames[0].flipH).toBe(true);
    expect(anim?.loopStart).toBe(1);
  });

  it('parses commands and CNS states', () => {
    const cmd = parseCmd('[Command]\nname = "Fireball"\ncommand = D, DF, F, x\ntime = 15\n');
    expect(cmd.commands[0].name).toBe('Fireball');
    expect(cmd.commands[0].alternatives[0]).toEqual(['D', 'DF', 'F', 'x']);
    const cns = parseCns([
      `[Statedef 200]
type = S
movetype = A
physics = S
anim = 200
ctrl = 0
[State 200, Hit]
type = HitDef
trigger1 = time = 2
damage = 30, 10
attr = S, NA
`,
    ]);
    expect(cns.states[0].id).toBe(200);
    expect(cns.states[0].controllers[0].type).toBe('HitDef');
    expect(cns.states[0].controllers[0].triggers).toEqual(['time = 2']);
  });
});

/* --------------------------- controller semantics ------------------------- */

/**
 * MUGEN authors horizontal motion relative to the way the fighter faces: +x is
 * "towards the opponent". Reading `PosAdd x = 20` as a screen-space delta threw
 * a fighter *away* from his target whenever he attacked while facing left, so
 * KFM's Kung Fu Palm appeared to stand still and get shoved backwards instead of
 * lunging. These tests pin the conversion in both directions.
 */
describe('facing-relative movement controllers', () => {
  const stageAt = (): FightStage => nativeStage();

  /** A fighter whose own states use the movement controllers under test. */
  const mover = () => {
    const fighter = createNativeFighter({ name: 'Mover', palette: 'azure' });
    const cns = parseCns([
      `[Statedef 1000]
type = S
movetype = A
physics = S
anim = 0
ctrl = 0
[State 1000, Step]
type = PosAdd
trigger1 = AnimElem = 1
x = 20
[State 1000, Dash]
type = VelSet
trigger1 = Time = 0
x = 4
`,
    ]);
    const extra = cns.states.find((state) => state.id === 1000)!;
    fighter.states = [...fighter.states.filter((state) => state.id !== 1000), extra];
    return fighter;
  };

  const build = () => {
    const engine = new FightEngine({
      stage: stageAt(),
      sides: [{ fighter: mover(), ai: false }, { fighter: createNativeFighter({ name: 'Target', palette: 'crimson' }), ai: false }],
      rounds: 1,
      timerSeconds: 30,
      autoStart: true,
    });
    for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
    return engine;
  };

  it('steps towards the opponent whichever way the fighter faces', () => {
    const measure = (facingRight: boolean): number => {
      const engine = build();
      const attacker = engine.fighters[0];
      const target = engine.fighters[1];
      // Place the opponent on the side that makes the attacker face that way.
      attacker.x = facingRight ? 300 : 500;
      target.x = facingRight ? 600 : 200;
      engine.update(neutral(), neutral());
      expect(attacker.facing).toBe(facingRight ? 1 : -1);
      const before = attacker.x;
      attacker.setState(1000, true);
      engine.update(neutral(), neutral());
      // A 20-unit step converted into screen space: forwards is +x when facing
      // right and -x when facing left.
      return attacker.x - before;
    };
    expect(measure(true)).toBeGreaterThan(0);
    expect(measure(false)).toBeLessThan(0);
    // The two directions are the same distance in world units.
    expect(Math.abs(measure(true))).toBeCloseTo(Math.abs(measure(false)), 6);
  });

  it('dashes forwards, not backwards, when facing left', () => {
    const direction = (facingRight: boolean): number => {
      const engine = build();
      const attacker = engine.fighters[0];
      const target = engine.fighters[1];
      attacker.x = facingRight ? 300 : 500;
      target.x = facingRight ? 600 : 200;
      engine.update(neutral(), neutral());
      expect(attacker.facing).toBe(facingRight ? 1 : -1);
      attacker.setState(1000, true);
      engine.update(neutral(), neutral());
      // `VelSet x = 4` is "four units forwards", so the velocity is signed by
      // the way the fighter faces: +4 facing right, -4 facing left.
      return attacker.vx;
    };
    expect(direction(true)).toBeGreaterThan(0);
    expect(direction(false)).toBeLessThan(0);
  });
});
