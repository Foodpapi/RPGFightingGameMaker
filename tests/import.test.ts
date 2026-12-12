import { describe, expect, it } from 'vitest';
import { importMugenFighter, importMugenStage, MugenFile } from '../src/fight/mugen/import';
import { FightEngine } from '../src/fight/engine';

const enc = new TextEncoder();

/** Minimal but valid SFF v2 writer used to exercise the real importer. */
function buildSffV2(): Uint8Array {
  const sprites: { group: number; image: number; width: number; height: number; ax: number; ay: number; rgba: Uint8Array }[] = [];
  const colors = [
    [230, 80, 60, 255], [80, 160, 230, 255], [240, 200, 90, 255], [90, 220, 150, 255],
  ];
  for (let i = 0; i < 6; i++) {
    const width = 40;
    const height = 70;
    const rgba = new Uint8Array(width * height * 4);
    for (let p = 0; p < width * height; p++) {
      const x = p % width;
      const y = Math.floor(p / width);
      const inside = x > 8 && x < 32 && y < height - 2;
      if (!inside) continue;
      const color = colors[(i + Math.floor(y / 18)) % colors.length];
      rgba[p * 4] = color[0];
      rgba[p * 4 + 1] = color[1];
      rgba[p * 4 + 2] = color[2];
      rgba[p * 4 + 3] = color[3];
    }
    sprites.push({ group: 9000, image: i, width, height, ax: 20, ay: 70, rgba });
  }

  const headerSize = 512;
  const subHeaderSize = 32;
  const spriteHeaderSize = 28;
  const firstSpriteHeader = headerSize;
  const lofs = firstSpriteHeader + sprites.length * spriteHeaderSize;
  const tofs = lofs + sprites.length * sprites[0].rgba.length;

  const total = tofs + sprites.length * sprites[0].rgba.length;
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  const put = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i);
  };
  put(0, 'ElecbyteSpr\0');
  view.setUint8(12, 0); // unused
  view.setUint8(13, 1); // shared palette = no
  view.setUint8(14, 1); // 8-bit
  view.setUint8(15, 2); // version 2
  put(16, 'RGBA');
  put(20, 'RGBA');
  view.setUint32(32, headerSize, true);
  view.setUint32(36, firstSpriteHeader, true);
  view.setUint32(40, sprites.length, true);
  view.setUint32(44, 0, true);
  view.setUint32(48, 0, true);
  view.setUint32(52, lofs, true);
  view.setUint32(56, sprites.length * sprites[0].rgba.length, true);
  view.setUint32(60, tofs, true);
  view.setUint32(64, sprites.length * sprites[0].rgba.length, true);

  sprites.forEach((sprite, index) => {
    const offset = firstSpriteHeader + index * spriteHeaderSize;
    view.setUint16(offset, sprite.group, true);
    view.setUint16(offset + 2, sprite.image, true);
    view.setUint16(offset + 4, sprite.width, true);
    view.setUint16(offset + 6, sprite.height, true);
    view.setInt16(offset + 8, sprite.ax, true);
    view.setInt16(offset + 10, sprite.ay, true);
    view.setUint16(offset + 12, 0, true); // link
    view.setUint8(offset + 14, 0); // fmt 0 = raw
    view.setUint8(offset + 15, 32); // 32-bit raw BGRA pixels
    view.setUint32(offset + 16, 0, true); // coldata offset
    view.setUint32(offset + 20, sprite.rgba.length, true);
    view.setUint16(offset + 24, 0, true); // pal index
    bytes.set(sprite.rgba, lofs + index * sprite.rgba.length);
  });
  return bytes;
}

function mugenFiles(): MugenFile[] {
  const def = `
[Info]
name = "Test Dummy"
displayname = "Test Dummy"
author = "Arena Tests"
mugenversion = 1.0

[Files]
cmd = dummy.cmd
cns = dummy.cns
sprite = dummy.sff
anim = dummy.air
`;
  const cmd = `
[Defaults]
command.time = 15
command.buffer.time = 1

[Command]
name = "punch"
command = x
time = 10

[Command]
name = "kick"
command = y
time = 10

[Command]
name = "jump"
command = U
time = 10

[Command]
name = "block"
command = B
time = 10
`;
  const cns = `
[Statedef -1]
[State -1, Punch]
type = ChangeState
value = 200
trigger1 = command = "punch"
trigger2 = statetype = S
[State -1, Kick]
type = ChangeState
value = 210
trigger1 = command = "kick"

[Statedef 200]
type = S
movetype = A
physics = S
anim = 200
ctrl = 0
[State 200, Hit]
type = HitDef
trigger1 = AnimElem = 2
damage = 60, 8
attr = S, NA
[State 200, End]
type = ChangeState
trigger1 = AnimTime = 0
value = 0
ctrl = 1

[Statedef 210]
type = S
movetype = A
physics = S
anim = 210
ctrl = 0
[State 210, Hit]
type = HitDef
trigger1 = AnimElem = 2
damage = 80, 10
attr = S, NA
[State 210, End]
type = ChangeState
trigger1 = AnimTime = 0
value = 0
ctrl = 1
`;
  // Standard + attack animations, each two frames, using sprites 9000,0..5.
  const air = ['0', '200', '210', '5', '20', '21'].map((action, index) => `
[Begin Action ${action}]
9000,${index}, 0,0, 4
9000,${(index + 1) % 6}, 0,0, 4
`).join('\n');

  return [
    { path: 'chars/dummy/dummy.def', data: enc.encode(def) },
    { path: 'chars/dummy/dummy.cmd', data: enc.encode(cmd) },
    { path: 'chars/dummy/dummy.cns', data: enc.encode(cns) },
    { path: 'chars/dummy/dummy.air', data: enc.encode(air) },
    { path: 'chars/dummy/dummy.sff', data: buildSffV2() },
  ];
}

describe('mugen import', () => {
  it('imports a character from DEF/CMD/CNS/AIR/SFF and fights with it', () => {
    const result = importMugenFighter(mugenFiles(), 'chars/dummy/dummy.def');
    const fighter = result.value;
    expect(fighter.name).toBe('Test Dummy');
    expect(fighter.source).toBe('mugen');
    expect(Object.keys(fighter.sprites).length).toBeGreaterThanOrEqual(6);
    const sizes = Object.values(fighter.sprites).map((sprite) => ({ w: sprite.w, h: sprite.h, src: sprite.src }));
    expect(sizes.every((sprite) => sprite.src.startsWith('data:image/png'))).toBe(true);
    // Every imported sprite keeps the size it had inside the SFF archive.
    expect(sizes.every((sprite) => sprite.w === 40 && sprite.h === 70)).toBe(true);
    // Nothing had to be papered over with placeholders.
    expect(result.warnings.join(' ')).not.toMatch(/placeholder/);
    // Standard states are merged in so a partial character is still playable.
    expect(fighter.states.some((state) => state.id === 0)).toBe(true);
    expect(fighter.states.some((state) => state.id === 200)).toBe(true);
    expect(fighter.animations.find((anim) => anim.id === 200)?.frames.length).toBe(2);
    expect(fighter.commands.some((command) => command.name === 'punch')).toBe(true);
    expect(fighter.portrait?.startsWith('data:image/png')).toBe(true);

    // The imported fighter actually runs in the fight engine.
    const engine = new FightEngine({
      stage: {
        id: 'stage_test', name: 'Test', author: 'test', source: 'native', width: 960, floorY: 460,
        leftBound: 20, rightBound: 940, zoom: 1,
        layers: [{ id: 'bg', name: 'bg', src: '', x: 0, y: 0, width: 960, height: 540, parallaxX: 0, parallaxY: 0, tiles: false, frames: [] }],
        bgm: '', warnings: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      } as never,
      sides: [
        { fighter, ai: false, name: 'Dummy' },
        { fighter, ai: true, name: 'Dummy 2' },
      ],
      rounds: 1,
      timerSeconds: 20,
    });
    for (let i = 0; i < 400; i++) engine.update({ up: false, down: false, left: false, right: false, buttons: i % 9 === 0 ? ['x'] : [] }, null);
    expect(engine.fighters[0].life).toBeGreaterThanOrEqual(0);
    expect(engine.fighters.every((side) => typeof side.stateNo === 'number')).toBe(true);
  });

  it('fills in fallbacks for a character with a bare minimum of files', () => {
    const minimal: MugenFile[] = [
      { path: 'chars/broken/broken.def', data: enc.encode('[Info]\nname = "Broken"\n[Files]\nsprite = broken.sff\n') },
      { path: 'chars/broken/broken.sff', data: buildSffV2() },
    ];
    const result = importMugenFighter(minimal);
    expect(result.value.name).toBe('Broken');
    // No CNS/AIR/CMD: the stock states and animations keep it playable.
    expect(result.value.states.some((state) => state.id === 0)).toBe(true);
    expect(result.value.animations.length).toBeGreaterThan(0);
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it('refuses a .def that points at a missing sprite archive', () => {
    expect(() => importMugenFighter([
      { path: 'chars/broken/broken.def', data: enc.encode('[Info]\nname = "Broken"\n') },
    ])).toThrow(/sprite/i);
  });

  it('imports a stage definition with its background layers', () => {
    const def = `
[Info]
name = "Test Arena"
author = "Arena Tests"

[Camera]
startx = 0
starty = 0
boundleft = -200
boundright = 200
boundhigh = -220
boundlow = 0
verticalfollow = .2
tension = 60

[PlayerInfo]
p1startx = -70
p2startx = 70
p1startz = 0
p2startz = 0

[StageInfo]
zoffset = 200
autoturn = 1
resetBG = 1

[BGDef]
spr = arena.sff
debugbg = 0

[BG sky]
type = normal
spriteno = 0,0
start = 0, 0
delta = .5, .5
[BG floor]
type = normal
spriteno = 0,1
start = 0, 200
delta = 1, 1
`;
    const result = importMugenStage([
      { path: 'stages/arena/arena.def', data: enc.encode(def) },
      { path: 'stages/arena/arena.sff', data: buildSffV2() },
    ]);
    expect(result.value.name).toBe('Test Arena');
    expect(result.value.layers.length).toBeGreaterThanOrEqual(2);
    expect(result.value.width).toBeGreaterThan(0);
    /* Importing records the floor line the stage was authored against rather
       than re-framing it: the art, the [BG] positions and the `zoffset` all
       agree, so moving the line would move the fighters off their own ground.
       The maker can still move it afterwards in the stage editor. */
    const noFloor = result.value.floor;
    if (noFloor) expect(noFloor.line).toBeCloseTo((result.value.floorY - 60) / 180, 6);
  });

  /* Ikemen GO resolves every path through SearchFile (common.go), which strips
     `;` comments, normalises backslashes, ignores surrounding quotes and matches
     case-insensitively. Characters authored on Windows rely on all four. */
  it('resolves DEF file references case-insensitively and through backslashes', () => {
    const files: MugenFile[] = [
      {
        path: 'chars/Test/Test.def',
        data: enc.encode(
          '[Info]\nname = "Cased"\n' +
            '[Files]\n' +
            'sprite = Sprite\\TEST.SFF   ; artwork\n' +
            'anim = "Data\\TEST.AIR"\n' +
            'cmd = test.CMD\n' +
            'cns = STATES.ST\n',
        ),
      },
      { path: 'chars/Test/Sprite/test.sff', data: buildSffV2() },
      { path: 'chars/Test/Data/test.air', data: enc.encode('[Begin Action 0]\n0,0, 0,0, 8\n') },
      { path: 'chars/Test/test.cmd', data: enc.encode('[Command]\nname = "punch"\ncommand = x\ntime = 3\n[Statedef -1]\n[State -1, punch]\ntype = ChangeState\ntriggerall = 1\nvalue = 200\n') },
      { path: 'chars/Test/states.st', data: enc.encode('[Statedef 200]\ntype = S\nmovetype = A\nphysics = S\nanim = 0\n[State 200, 1]\ntype = ChangeState\ntrigger1 = AnimTime = 0\nvalue = 0\n') },
    ];
    const result = importMugenFighter(files, 'chars/Test/Test.def');
    const fighter = result.value;
    expect(fighter.name).toBe('Cased');
    // The `.st` state file is loaded like a `.cns`.
    expect(fighter.states.some((state) => state.id === 200)).toBe(true);
    // The command table came from the upper-case reference.
    expect(fighter.commands.some((command) => command.name === 'punch')).toBe(true);
    // Sprite archive and animations resolved despite the casing and backslashes.
    expect(Object.keys(fighter.sprites).length).toBeGreaterThan(0);
    expect(fighter.animations.length).toBeGreaterThan(0);
    expect(result.warnings.join(' ')).not.toMatch(/not found/i);
  });
});
