/* =========================================================================
   MUGEN / Ikemen GO asset importer.
   Accepts a folder of files (DEF, AIR, SFF, CNS, CMD, ACT) and produces a
   complete native fighter or stage record with embedded PNG data URLs.
   Partial characters receive engine fallback states so they stay playable.
   ========================================================================= */

import {
  AnimFrame, Box, Fighter, FighterAnimation, FighterCommand, FighterSound, FighterSprite, FighterState,
  FightStage, StageLayer,
} from '../../data/types';
import { makeFighterStats } from '../nativeArt';
import { parseAir } from './air';
import { parseCmd } from './cmd';
import { parseCns, withFallbackStates } from './cns';
import { auditCharacter, CapabilityReport } from './capability';
import { ALL_RUNTIME_NAMES, CONTROLLER_NO_OPS, SUPPORTED_TRIGGERS } from './support';
import { parseIni, readFloat, readInt, splitList } from './ini';
import { parseAct, parseSff, recolorSff, SffFile, SffSprite } from './sff';
import { parseSnd } from './snd';
import { Pix } from '../../data/png';
import { uid } from '../../util';

export interface MugenFile {
  /** Relative path (may contain directories, e.g. "chars/kfm/kfm.def"). */
  path: string;
  data: Uint8Array;
}

export interface MugenImportResult<T> {
  value: T;
  warnings: string[];
  /**
   * What this character asks for that the engine can or cannot answer. Present
   * on fighter imports; a fighter with a 1.0 report will play exactly as its
   * author wrote it.
   */
  capability?: CapabilityReport;
}

const decoder = new TextDecoder('windows-1252');

const DEFAULT_FIGHTER_AI = {
  aggression: 0.55,
  comboChance: 0.5,
  blockChance: 0.35,
  jumpChance: 0.25,
  preferredRange: 56,
  reactionFrames: 10,
};

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').toLowerCase();
}

function basename(path: string): string {
  const normalized = normalizePath(path);
  const index = normalized.lastIndexOf('/');
  return index >= 0 ? normalized.slice(index + 1) : normalized;
}

function dirname(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  const index = normalized.lastIndexOf('/');
  return index >= 0 ? normalized.slice(0, index) : '';
}

class FileIndex {
  private files: MugenFile[];
  constructor(files: MugenFile[]) {
    this.files = files;
  }

  get all(): MugenFile[] {
    return this.files;
  }

  /**
   * Resolve a path the way Ikemen GO's `SearchFile` does (common.go): strip a
   * trailing `;` comment, normalise backslashes, ignore surrounding quotes and
   * match case-insensitively. Community characters routinely ship
   * `sprite = Sprite\KFM.SFF` on a case-insensitive Windows filesystem, so a
   * case-sensitive lookup would silently fail to import their artwork.
   */
  find(reference: string | undefined, nearPath = ''): MugenFile | undefined {
    if (!reference) return undefined;
    let ref = reference;
    const comment = ref.indexOf(';');
    if (comment >= 0) ref = ref.slice(0, comment);
    ref = ref.trim();
    if (ref.length >= 2) {
      const quote = ref[0];
      if ((quote === '"' || quote === "'") && ref[ref.length - 1] === quote) ref = ref.slice(1, -1);
    }
    ref = normalizePath(ref).replace(/^\.\//, '').replace(/^\/+/, '');
    if (!ref) return undefined;
    const refBase = basename(ref);
    /* Ikemen searches the referring file's own directory first, then the
       character root, then `data/`. Ranking the same matches the same way keeps
       a character that ships two files with the same name consistent. */
    const nearDir = normalizePath(dirname(nearPath));
    const candidates = this.files.filter((file) => {
      const path = normalizePath(file.path);
      return path === ref || path.endsWith('/' + ref) || basename(path) === refBase;
    });
    if (candidates.length === 0) return undefined;
    if (candidates.length === 1) return candidates[0];
    const score = (file: MugenFile): number => {
      const path = normalizePath(file.path);
      if (path === ref) return 0;
      if (nearDir && path.startsWith(nearDir + '/')) return 1;
      if (path.endsWith('/' + ref)) return 2;
      // Prefer the shallowest path, then the lexically first, for stability.
      return 3 + path.split('/').length;
    };
    return candidates.slice().sort((a, b) => {
      const diff = score(a) - score(b);
      return diff !== 0 ? diff : a.path.localeCompare(b.path);
    })[0];
  }

  findDef(): MugenFile | undefined {
    const defs = this.files.filter((file) => normalizePath(file.path).endsWith('.def'));
    const fighterDefs = defs.filter((file) => !normalizePath(file.path).includes('/stages/') && !basename(file.path).startsWith('stage'));
    const preferred = fighterDefs.find((file) => {
      const text = decoder.decode(file.data);
      return /\[files\]/i.test(text) && /sprite\s*=/i.test(text);
    });
    return preferred ?? fighterDefs[0] ?? defs[0];
  }
}

function textOf(file: MugenFile | undefined): string {
  return file ? decoder.decode(file.data) : '';
}

function parseNumberPair(value: string | undefined, fallback: [number, number] = [0, 0]): [number, number] {
  if (!value) return fallback;
  const parts = splitList(value);
  return [readFloat(parts[0], fallback[0]), readFloat(parts[1], fallback[1])];
}

/** Convert a MUGEN box from localcoord space into engine world units. */
function scaleBox(box: Box, scale: number): Box {
  if (scale === 1) return { ...box };
  return {
    x1: box.x1 * scale,
    y1: box.y1 * scale,
    x2: box.x2 * scale,
    y2: box.y2 * scale,
  };
}

/** A 1x1 transparent PNG, used for MUGEN's invisible `-1,0` sprite entries. */
function transparentPng(): string {
  const pix = new Pix(1, 1);
  return pix.toDataUrl();
}

function placeholderSprite(width: number, height: number): FighterSprite {
  const pix = new Pix(Math.max(32, width), Math.max(40, height));
  pix.rect(0, 0, pix.width, pix.height, [38, 44, 58, 255]);
  pix.rect(2, 2, pix.width - 4, pix.height - 4, [122, 82, 140, 255]);
  pix.line(2, 2, pix.width - 2, pix.height - 2, [226, 148, 255, 255], 1);
  pix.line(pix.width - 2, 2, 2, pix.height - 2, [226, 148, 255, 255], 1);
  return { src: pix.toDataUrl(), w: pix.width, h: pix.height, ax: Math.floor(pix.width / 2), ay: pix.height };
}

/* ------------------------------- fighter -------------------------------- */

export function importMugenFighter(files: MugenFile[], preferredDef?: string): MugenImportResult<Fighter> {
  const warnings: string[] = [];
  const index = new FileIndex(files);
  const defFile = (preferredDef ? index.find(preferredDef) : undefined) ?? index.findDef();
  if (!defFile) throw new Error('No MUGEN character .def file was found in the selected files.');

  const defText = textOf(defFile);
  const def = parseIni(defText);
  const info = def.getSection('Info');
  const name = info?.values['name'] ?? 'MUGEN Fighter';
  const author = info?.values['author'] ?? 'Unknown';
  const displayName = info?.values['displayname'] ?? def.get('Info', 'name', name);

  // --------------------------- coordinate space -------------------------
  // MUGEN lets a character define its own coordinate space with `localcoord`
  // (default 320,240). A 720p re-release such as Kung Fu Man 720 uses
  // 1280,720, where every velocity, hitbox and offset is three times larger
  // than in the engine's world. Without normalising, the fighter renders
  // oversized and moves ~3x too fast while his jumps fall far too short.
  // The engine maps localcoord height onto its 240-unit tall world, which is
  // exactly how MUGEN and Ikemen GO keep different-scaled characters playable
  // against each other.
  const localcoord = parseNumberPair(info?.values['localcoord'], [320, 240]);
  const coordScale = localcoord[1] > 0 && Math.abs(localcoord[1] - 240) > 0.001
    ? 240 / localcoord[1]
    : 1;
  if (coordScale !== 1) {
    warnings.push(
      `Character uses a ${Math.round(localcoord[0])}x${Math.round(localcoord[1])} local coordinate space; ` +
      `sprites, hitboxes and velocities are scaled by ${coordScale.toFixed(3)} to match the 320x240 fight world.`,
    );
  }

  // ------------------------- resolve referenced files -------------------
  const sffFile = index.find(def.get('Files', 'sprite') || def.get('Files', 'spr'), defFile.path);
  const airFile = index.find(def.get('Files', 'anim'), defFile.path);
  if (!sffFile) {
    throw new Error('The character .def does not reference a sprite (.sff) file, or the file is missing.');
  }
  if (!airFile) warnings.push('No animation (.air) file was found.');

  let sff: SffFile;
  try {
    sff = parseSff(sffFile.data);
    warnings.push(...sff.warnings);
  } catch (error) {
    throw new Error(`Could not read ${sffFile.path}: ${error instanceof Error ? error.message : String(error)}`);
  }

  /* Alternate palettes. A character ships `pal1.act`..`pal12.act`, and `pal1` is
     the default it is drawn with; the rest exist for `RemapPal`/palette select.
     Each is a full recolour of the sprite set, so they are built lazily and
     only when a character actually references one. */
  const palettes = new Map<string, { name: string; sprites: Record<string, FighterSprite> }>();
  {
    const palSection = def.getSection('Palette Keymap') ?? def.getSection('Palette keymap');
    const defaultPal = def.get('Files', 'pal1') ?? def.get('Files', 'pal');
    if (defaultPal) {
      // The default palette is already baked into `parseSff`'s output, so only
      // the alternates need a recolour pass.
      palettes.set('default', { name: 'default', sprites: {} });
    }
    let loaded = 0;
    for (let slot = 2; slot <= 12; slot++) {
      const reference = def.get('Files', `pal${slot}`) ?? palSection?.values[`${slot}`];
      if (!reference) continue;
      const file = index.find(reference, defFile.path);
      if (!file) {
        warnings.push(`Palette ${slot} (${reference}) is referenced but missing.`);
        continue;
      }
      const act = parseAct(file.data);
      if (!act) {
        warnings.push(`Palette ${slot} (${reference}) is not a valid .act file.`);
        continue;
      }
      const recolored = recolorSff(sff, act);
      const mapped: Record<string, FighterSprite> = {};
      for (const [key, sprite] of recolored.sprites) {
        mapped[key] = { src: sprite.src, w: sprite.width, h: sprite.height, ax: sprite.axisX, ay: sprite.axisY };
      }
      palettes.set(`pal${slot}`, { name: `pal${slot}`, sprites: mapped });
      loaded++;
    }
    if (loaded > 0) warnings.push(`Loaded ${loaded} alternate palette${loaded === 1 ? '' : 's'}.`);
  }

  const airText = textOf(airFile);
  const air = parseAir(airText);
  warnings.push(...air.warnings);

  // ------------------------------ sounds --------------------------------
  // `sound = kfm.snd` in [Files]. A character without one is legal; it then
  // fights silently instead of losing its voices only.
  const sndFile = index.find(def.get('Files', 'sound'), defFile.path);
  const sounds: Record<string, FighterSound> = {};
  if (sndFile) {
    try {
      const bank = parseSnd(sndFile.data);
      warnings.push(...bank.warnings);
      for (const [key, sound] of bank.sounds) {
        sounds[key] = { src: sound.src, duration: sound.duration, sampleRate: sound.sampleRate };
      }
    } catch (error) {
      warnings.push(`Could not read ${sndFile.path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // MUGEN ships common state files (data/common1.cns) with the engine, not the
  // character, so a character folder legitimately references one we lack.
  const COMMON_STATE_FILES = new Set(['common1.cns', 'common2.cns', 'common3.cns']);
  const ignoredMissing: string[] = [];

  // ------------------------------ cns -----------------------------------
  const cnsTexts: string[] = [];
  const cnsFiles: string[] = [];
  for (const section of def.sections) {
    if (section.key !== 'files') continue;
    for (const entry of section.entries) {
      if (!/^(cns|st|stcommon|st[0-9])$/i.test(entry.key)) continue;
      // Ikemen resolves whatever the DEF names (LoadFile), so `.st` state files
      // are as valid as `.cns`; only reject obvious non-state assets.
      if (/\.(sff|snd|air|def|png|pal|act|fnt|spr)$/i.test(entry.value)) continue;
      const file = index.find(entry.value, defFile.path);
      if (file) {
        if (!cnsFiles.includes(file.path)) {
          cnsFiles.push(file.path);
          cnsTexts.push(textOf(file));
        }
      } else if (COMMON_STATE_FILES.has(basename(entry.value))) {
        ignoredMissing.push(entry.value);
      } else {
        warnings.push(`State file not found: ${entry.value}`);
      }
    }
  }
  cnsTexts.push(defText);

  // The .cmd file holds the command table *and* the `[Statedef -1]` router
  // (plus often `-2`/`-3`). Without those states a fully authored character
  // such as Kung Fu Man can stand and walk, but none of his attacks ever fire
  // because nothing turns a command into a ChangeState.
  const cmdFile = index.find(def.get('Files', 'cmd'), defFile.path);
  const cmdText = textOf(cmdFile);
  let commands: FighterCommand[] = [];
  let commandStateCount = 0;
  if (cmdFile) {
    const parsed = parseCmd(cmdText);
    warnings.push(...parsed.warnings);
    commands = parsed.commands.map((command) => ({
      name: command.name,
      motion: command.motion,
      time: command.time,
      bufferTime: command.bufferTime,
    }));
    commandStateCount = (cmdText.match(/^\s*\[\s*statedef\s+-?\d+\s*\]/gim) ?? []).length;
    if (commandStateCount > 0) cnsTexts.push(cmdText);
  } else {
    warnings.push('No command (.cmd) file was found; this fighter will have no special moves.');
  }

  const cns = parseCns(cnsTexts);
  warnings.push(...cns.warnings);

  // ---------------------------- sprites ---------------------------------
  const allSprites: Record<string, FighterSprite> = {};
  for (const [key, sprite] of sff.sprites) {
    allSprites[key] = {
      src: sprite.src,
      w: sprite.width,
      h: sprite.height,
      ax: sprite.axisX,
      ay: sprite.axisY,
    };
  }

  const usedKeys = new Set<string>();
  const missingKeys = new Set<string>();
  const placeholderCache = new Map<string, FighterSprite>();

  const transparentSprite: FighterSprite = {
    src: transparentPng(),
    w: 1,
    h: 1,
    ax: 0,
    ay: 0,
  };

  const resolveSprite = (group: number, image: number): FighterSprite => {
    const key = `${group},${image}`;
    // `-1,0` is the MUGEN idiom for "draw nothing on this frame" (used for
    // blink-outs and invisible intro props), not a missing sprite.
    if (group === -1) {
      allSprites[key] = transparentSprite;
      usedKeys.add(key);
      return transparentSprite;
    }
    let sprite: FighterSprite | undefined = allSprites[key];
    if (!sprite) {
      missingKeys.add(key);
      const cached = placeholderCache.get(key);
      if (cached) {
        sprite = cached;
      } else {
        sprite = placeholderSprite(48, 88);
        placeholderCache.set(key, sprite);
        allSprites[key] = sprite;
      }
    }
    usedKeys.add(key);
    return sprite;
  };

  // -------------------------- animations --------------------------------
  const animations: FighterAnimation[] = [];
  for (const [id, source] of air.animations) {
    if (source.frames.length === 0) continue;
    const frames: AnimFrame[] = source.frames.map((frame) => {
      const key = `${frame.group},${frame.image}`;
      resolveSprite(frame.group, frame.image);
      return {
        sprite: key,
        offsetX: frame.offsetX,
        offsetY: frame.offsetY,
        ticks: frame.ticks === 0 ? 1 : frame.ticks,
        flipH: frame.flipH,
        flipV: frame.flipV,
        blend: frame.blend,
        scaleX: frame.scaleX || 1,
        scaleY: frame.scaleY || 1,
        alpha: 255,
        clsn1: frame.clsn1.map((box) => scaleBox(box, coordScale)),
        clsn2: frame.clsn2.map((box) => scaleBox(box, coordScale)),
        clsn3: frame.clsn3.length > 0 ? frame.clsn3.map((box) => scaleBox(box, coordScale)) : undefined,
      };
    });
    animations.push({
      id,
      name: `Animation ${id}`,
      frames,
      loopStart: source.holdLast ? -1 : source.loopStart,
    });
  }
  if (animations.length === 0) {
    warnings.push('No animations were parsed; generated fallback animations were added.');
    const fallback = placeholderSprite(48, 88);
    allSprites['0,0'] = fallback;
    animations.push({
      id: 0,
      name: 'Fallback Idle',
      loopStart: 0,
      frames: [{
        sprite: '0,0', offsetX: 0, offsetY: 0, ticks: 10, flipH: false, flipV: false,
        blend: 'normal', scaleX: 1, scaleY: 1, alpha: 255, clsn1: [], clsn2: [{ x1: -18, y1: -100, x2: 18, y2: -2 }],
      }],
    });
  }
  const ensureAnimation = (id: number, sourceId: number): void => {
    if (animations.some((anim) => anim.id === id)) return;
    const source = animations.find((anim) => anim.id === sourceId) ?? animations[0];
    if (!source) return;
    animations.push({ ...source, id, name: `Engine Animation ${id}` });
  };
  for (const id of [0, 10, 20, 21, 40, 41, 50, 120, 130, 140, 5000, 5010, 5100, 5120, 150]) {
    ensureAnimation(id, id === 5000 || id === 5010 ? 5000 : id === 5100 || id === 5120 ? 5000 : id === 120 || id === 130 || id === 140 ? 0 : id);
  }
  // Ensure the standard hit animation exists even when the character has no 5000.
  ensureAnimation(5000, 0);
  ensureAnimation(5010, 5000);
  ensureAnimation(5100, 5000);
  ensureAnimation(5120, 5000);

  // ------------------------------ stats ---------------------------------
  const dataKeys = ['Data', 'Velocity', 'Movement', 'Size'];
  const readSource = (section: string, key: string): string | undefined => {
    for (const parsed of [def]) {
      const sectionObj = parsed.getSection(section);
      if (sectionObj?.values[key.toLowerCase()] !== undefined) return sectionObj.values[key.toLowerCase()];
    }
    for (const text of cnsTexts) {
      const parsed = parseIni(text);
      const sectionObj = parsed.getSection(section);
      if (sectionObj?.values[key.toLowerCase()] !== undefined) return sectionObj.values[key.toLowerCase()];
    }
    return undefined;
  };
  const dataNumber = (section: string, key: string, fallback: number, ...aliases: string[]): number => {
    for (const candidate of [key, ...aliases]) {
      const raw = readSource(section, candidate);
      if (raw !== undefined && raw.trim() !== '') return readFloat(raw, fallback);
    }
    return fallback;
  };
  /**
   * Velocity entries are usually x,y pairs (`jump.neu = 0,-33.6`) but a few
   * characters write a single number. Read the requested component and fall
   * back to the scalar form when there is only one value.
   */
  const velocityComponent = (
    key: string,
    axis: 'x' | 'y',
    fallback: number,
    ...aliases: string[]
  ): number => {
    for (const candidate of [key, ...aliases]) {
      const raw = readSource('Velocity', candidate);
      if (raw === undefined || raw.trim() === '') continue;
      const parts = splitList(raw);
      const value = axis === 'x' ? parts[0] : parts[1] ?? parts[0];
      return readFloat(value, fallback);
    }
    return fallback;
  };
  const stats = makeFighterStats({
    life: dataNumber('Data', 'life', 1000),
    attack: dataNumber('Data', 'attack', 100),
    defence: dataNumber('Data', 'defence', 100),
    walkFwd: dataNumber('Velocity', 'walk.fwd', 2.4),
    walkBack: dataNumber('Velocity', 'walk.back', 2.0),
    runFwd: dataNumber('Velocity', 'run.fwd', 4.6),
    // MUGEN 1.0 renamed `jump.neutral` to `jump.neu`; both are in the wild.
    // These entries are x,y pairs: `jump.fwd = 10,-33.6` means "move forward
    // at 10 and rise at 33.6", so the horizontal and vertical parts are read
    // separately.
    jumpNeutral: -velocityComponent('jump.neutral', 'y', -7.6, 'jump.neu'),
    jumpBack: -velocityComponent('jump.back', 'x', -7.2),
    jumpFwd: -velocityComponent('jump.fwd', 'x', -8.0),
    yaccel: dataNumber('Movement', 'yaccel', 0.44),
    standFriction: dataNumber('Movement', 'stand.friction', 0.85),
    crouchFriction: dataNumber('Movement', 'crouch.friction', 0.82),
    airgethitground: dataNumber('Movement', 'airgethitground', 0.6),
    airgethitair: dataNumber('Movement', 'airgethitair', 0.6),
    lieDownTime: dataNumber('Data', 'liedown.time', 60),
    airjuggle: dataNumber('Data', 'airjuggle', 15),
  });
  /* `[Size]` is what MUGEN uses for the push box, `Width` defaults, jump-over
     height and the body distances. KFM declares all of it and none of it was
     being read, so body-distance triggers fell back to a guessed constant. */
  const sizeNumber = (key: string, fallback: number): number => {
    const raw = readSource('Size', key);
    if (raw === undefined || raw.trim() === '') return fallback;
    return readFloat(splitList(raw)[0], fallback);
  };
  const readPos = (key: string, fallback: [number, number]): [number, number] => {
    const raw = readSource('Size', key);
    if (!raw) return fallback;
    const parts = splitList(raw);
    return [readFloat(parts[0], fallback[0]), readFloat(parts[1], fallback[1])];
  };
  const sizeScale = coordScale;
  stats.size = {
    // MUGEN authors widths as positive distances from the axis.
    groundFront: Math.abs(sizeNumber('ground.front', 64)) * sizeScale,
    groundBack: Math.abs(sizeNumber('ground.back', 60)) * sizeScale,
    airFront: Math.abs(sizeNumber('air.front', 48)) * sizeScale,
    airBack: Math.abs(sizeNumber('air.back', 48)) * sizeScale,
    height: Math.abs(sizeNumber('height', 240)) * sizeScale,
    attackDist: Math.abs(sizeNumber('attack.dist', 160)) * sizeScale,
    headPos: readPos('head.pos', [0, 0]),
    midPos: readPos('mid.pos', [0, 0]),
  };
  // Dizzy and guard point pools. MUGEN's `[Data]` default for both is 1000 and
  // they are plain scalars (never scaled by localcoord), so read them before the
  // coordinate scaling below. `dizzypoints`/`guardpoints` are the only spellings
  // the engine reads; a character that omits them gets the 1000 default.
  stats.dizzyPoints = Math.max(1, Math.round(sizeNumber('dizzypoints', 1000)));
  stats.guardPoints = Math.max(1, Math.round(sizeNumber('guardpoints', 1000)));
  // MUGEN jump velocities are negative (up); normalise to positive magnitudes.
  stats.jumpNeutral = Math.abs(stats.jumpNeutral);
  stats.jumpBack = Math.abs(stats.jumpBack);
  stats.jumpFwd = Math.abs(stats.jumpFwd);
  // `walk.back` and `jump.back` are authored as negative values in several
  // shipped characters (Kung Fu Man uses -8.8); the runtime multiplies by the
  // facing, so a negative value would walk him *forward* while holding back.
  stats.walkBack = Math.abs(stats.walkBack);
  stats.runFwd = Math.abs(stats.runFwd);
  if (coordScale !== 1) {
    for (const key of ['walkFwd', 'walkBack', 'runFwd', 'jumpNeutral', 'jumpBack', 'jumpFwd', 'yaccel'] as const) {
      stats[key] = stats[key] * coordScale;
    }
  }

  const dataConstants: Record<string, number> = { pi: Math.PI };
  const constantSources = ['Data', 'Velocity', 'Movement', 'Size', 'Constants'];
  for (const section of constantSources) {
    for (const text of [defText, ...cnsTexts]) {
      const parsed = parseIni(text);
      const sectionObj = parsed.getSection(section);
      if (!sectionObj) continue;
      for (const entry of sectionObj.entries) {
        const value = Number(entry.value);
        if (Number.isFinite(value)) {
          dataConstants[`${section.toLowerCase()}.${entry.key}`] = value;
        }
      }
    }
  }
  Object.assign(dataConstants, cns.constants);
  dataConstants['data.life'] = stats.life;
  dataConstants['data.dizzypoints'] = stats.dizzyPoints ?? 1000;
  dataConstants['data.guardpoints'] = stats.guardPoints ?? 1000;
  dataConstants['data.attack'] = stats.attack;
  dataConstants['data.defence'] = stats.defence;
  dataConstants['data.walk.fwd'] = stats.walkFwd;
  dataConstants['data.walk.back'] = stats.walkBack;
  dataConstants['data.jump.neutral'] = stats.jumpNeutral;
  dataConstants['data.yaccel'] = stats.yaccel;
  dataConstants['localcoord.width'] = localcoord[0];
  dataConstants['localcoord.height'] = localcoord[1];

  // ------------------------------ states --------------------------------
  let states: FighterState[] = cns.states;
  if (states.length === 0) {
    warnings.push('No state definitions were found; the fighter uses only engine defaults.');
    states = [];
  }
  states = withFallbackStates(states, animations);
  // Make sure command routing has a state -1 even if the character uses -2/-3.
  if (!states.some((state) => state.id === -1)) {
    states.push({ id: -1, name: 'Commands', type: 'S', moveType: 'I', physics: 'N', anim: 0, ctrl: false, controllers: [] });
  }

  // ----------------------------- portrait -------------------------------
  let portrait: string | undefined;
  for (const animId of [9000, 9001, 9002, 0]) {
    const anim = animations.find((candidate) => candidate.id === animId);
    const frame = anim?.frames[0];
    const sprite = frame ? allSprites[frame.sprite] : undefined;
    if (sprite) {
      portrait = sprite.src;
      break;
    }
  }

  // Keep only sprites that are actually referenced to keep projects small.
  const sprites: Record<string, FighterSprite> = {};
  for (const key of usedKeys) {
    const sprite = allSprites[key];
    if (sprite) sprites[key] = sprite;
  }
  if (portrait) {
    const portraitSprite = Object.values(allSprites).find((sprite) => sprite.src === portrait);
    if (portraitSprite) {
      const key = Object.entries(allSprites).find(([, value]) => value === portraitSprite)?.[0];
      if (key) sprites[key] = portraitSprite;
    }
  }

  if (ignoredMissing.length > 0) {
    // Common state files are part of the MUGEN engine. The engine supplies its
    // own fallback implementations and warns once rather than per file.
    warnings.push(
      `Uses the engine common state file(s) ${ignoredMissing.join(', ')}; engine defaults supply those states.`,
    );
  }
  if (missingKeys.size > 0) {
    warnings.push(`${missingKeys.size} referenced sprite(s) were missing from the SFF and were replaced with placeholders.`);
  }
  if (!commands.length) {
    commands = defaultCommands();
  }
  const now = new Date().toISOString();
  const fighter: Fighter = {
    id: uid('fighter'),
    name,
    displayName,
    author,
    description: `Imported from ${basename(defFile.path)}.`,
    source: 'mugen',
    sourceInfo: defFile.path,
    sprites,
    animations,
    states,
    commands,
    stats,
    palette: ['#3f78d8', '#24488c', '#f3ad3a', '#f0c48f', '#5b3a24'],
    /* Only keep the sprites the character can actually draw. An alternate
       palette is a full recolour of the SFF, and storing all of it would
       multiply a project's size by the number of palettes for art that is never
       referenced. */
    palettes: palettes.size > 0
      ? Object.fromEntries(
          [...palettes].map(([key, value]) => {
            const used: Record<string, FighterSprite> = {};
            for (const spriteKey of usedKeys) {
              const sprite = value.sprites[spriteKey];
              if (sprite) used[spriteKey] = sprite;
            }
            return [key, used];
          }),
        )
      : undefined,
    portrait,
    icon: portrait,
    scale: coordScale,
    coordScale,
    sounds,
    ai: { ...DEFAULT_FIGHTER_AI },
    constants: dataConstants,
    warnings,
    createdAt: now,
    updatedAt: now,
  };
  /* Tell the importer's caller what this character needs that the engine cannot
     answer. Without this an unsupported trigger reads as truthy and an
     unsupported controller does nothing - both silently, so "it imported" and
     "it plays as written" look identical right up until a move misbehaves. The
     report is deliberately a warning, not an error: most characters are
     perfectly playable with a handful of unsupported extras. */
  const report = auditCharacter(fighter.states, {
    known: ALL_RUNTIME_NAMES,
    controllerNoOps: CONTROLLER_NO_OPS,
    triggers: SUPPORTED_TRIGGERS,
  });
  if (report.missingControllers.length > 0) {
    const names = report.missingControllers.map((item) => `${item.name} x${item.references}`).join(', ');
    warnings.push(`This character uses controllers with no engine support: ${names}. Those states will play, but not as authored.`);
  }
  if (report.missingTriggers.length > 0) {
    const names = report.missingTriggers.map((item) => item.name).join(', ');
    warnings.push(`This character reads triggers the engine cannot evaluate: ${names}. They evaluate as true, which can make moves fire at the wrong time.`);
  }

  return { value: fighter, warnings, capability: report };
}

function defaultCommands(): FighterCommand[] {
  return [
    { name: 'Punch', motion: 'x', time: 1, bufferTime: 1 },
    { name: 'Kick', motion: 'a', time: 1, bufferTime: 1 },
  ];
}

/* -------------------------------- stage --------------------------------- */

export function importMugenStage(files: MugenFile[], preferredDef?: string): MugenImportResult<FightStage> {
  const warnings: string[] = [];
  const index = new FileIndex(files);
  const defs = files.filter((file) => normalizePath(file.path).endsWith('.def'));
  const defFile =
    (preferredDef ? index.find(preferredDef) : undefined) ??
    defs.find((file) => /stage/i.test(basename(file.path))) ??
    defs[0];
  if (!defFile) throw new Error('No MUGEN stage .def file was found in the selected files.');
  const defText = textOf(defFile);
  const def = parseIni(defText);
  const info = def.getSection('Info');
  const name = info?.values['name'] ?? basename(defFile.path).replace(/\.def$/i, '');
  const author = info?.values['author'] ?? 'Unknown';

  const sffRef = def.get('BGdef', 'spr') || def.get('BGDef', 'spr') || def.get('Files', 'sprite');
  const sffFile = index.find(sffRef, defFile.path) ?? files.find((file) => normalizePath(file.path).endsWith('.sff'));
  if (!sffFile) throw new Error('No sprite (.sff) file was found for this stage.');
  let sff: SffFile;
  try {
    sff = parseSff(sffFile.data);
    warnings.push(...sff.warnings);
  } catch (error) {
    throw new Error(`Could not read ${sffFile.path}: ${error instanceof Error ? error.message : String(error)}`);
  }

  const airTexts = [defText];
  for (const file of files) {
    if (normalizePath(file.path).endsWith('.air')) airTexts.push(textOf(file));
  }
  const airAnimations = new Map<number, import('./air').AirAnimation>();
  for (const text of airTexts) {
    const air = parseAir(text);
    warnings.push(...air.warnings);
    for (const [id, anim] of air.animations) if (!airAnimations.has(id)) airAnimations.set(id, anim);
  }

  const stageInfo = def.getSection('StageInfo');
  const camera = def.getSection('Camera');
  const stageCamera = def.getSection('StageInfo');
  const localcoord = parseNumberPair(stageInfo?.values['localcoord'] ?? camera?.values['localcoord'], [320, 240]);
  const zoffset = readFloat(stageCamera?.values['zoffset'] ?? stageInfo?.values['zoffset'], 200);
  const boundLeft = readFloat(camera?.values['boundleft'], -1000);
  const boundRight = readFloat(camera?.values['boundright'], 1000);
  const explicitCamera = camera?.values['boundleft'] !== undefined || camera?.values['boundright'] !== undefined;
  const width = Math.max(640, Math.round(explicitCamera ? 320 + (boundRight - boundLeft) : 960));
  const floorY = Math.max(150, Math.min(224, zoffset || 200));
  /* The stage's floor line comes from its own `zoffset`. The art is authored
     against that line, so importing records it rather than re-framing: the
     camera sees the composition its author built, and a maker who wants the
     feet lower can move the line in the stage editor afterwards. */
  const floorLine = Math.max(0.5, Math.min(0.98, (floorY - 60) / 180));

  const allSprites = new Map<string, SffSprite>();
  for (const [key, sprite] of sff.sprites) allSprites.set(key, sprite);
  const usedKeys = new Set<string>();
  const placeholder = placeholderSprite(64, 64);

  const layerAnimations = new Map<number, { src: string; ticks: number }[]>();
  const spriteKeyCache = new Map<number, string[]>();

  const framesForAnimation = (animId: number): { src: string; ticks: number }[] => {
    const cached = layerAnimations.get(animId);
    if (cached) return cached;
    const anim = airAnimations.get(animId);
    if (!anim) {
      warnings.push(`Stage animation ${animId} was not found.`);
      layerAnimations.set(animId, []);
      return [];
    }
    const frames: { src: string; ticks: number }[] = [];
    const keys: string[] = [];
    for (const frame of anim.frames) {
      const key = `${frame.group},${frame.image}`;
      const sprite = allSprites.get(key);
      if (!sprite) {
        warnings.push(`Stage animation ${animId} references missing sprite ${key}.`);
        continue;
      }
      usedKeys.add(key);
      keys.push(key);
      frames.push({ src: sprite.src, ticks: Math.max(1, frame.ticks) });
    }
    spriteKeyCache.set(animId, keys);
    layerAnimations.set(animId, frames);
    return frames;
  };

  const layers: StageLayer[] = [];
  let z = 0;
  const sectionRegex = /\[([^\]]+)\]/g;
  void sectionRegex;
  const bgSections = def.sections.filter((section) => /^bg\s+\d+$/i.test(section.name.trim()) || /^bg\s*\d*$/i.test(section.name.trim()));
  for (const section of bgSections) {
    const type = (section.values['type'] ?? 'normal').toLowerCase();
    if (type === 'dummy' || type === 'none') continue;
    const start = parseNumberPair(section.values['start'], [0, 0]);
    const delta = parseNumberPair(section.values['delta'], [1, 1]);
    const tileParts = splitList(section.values['tile'] ?? '0,0');
    const tileX = (tileParts[0] ?? '0') !== '0';
    const tileY = (tileParts[1] ?? '0') !== '0';
    const layerNo: 0 | 1 = readInt(section.values['layerno'], 0) === 1 ? 1 : 0;
    const animId = readInt(section.values['anim'], -1);
    let frames: { src: string; ticks: number }[] = [];
    if (animId >= 0) {
      frames = framesForAnimation(animId);
    }
    if (frames.length === 0) {
      const spriteNo = parseNumberPair(section.values['spriteno'], [0, 0]);
      const key = `${Math.round(spriteNo[0])},${Math.round(spriteNo[1])}`;
      const sprite = allSprites.get(key);
      if (!sprite) {
        warnings.push(`Stage layer "${section.name}" references missing sprite ${key}.`);
        continue;
      }
      usedKeys.add(key);
      frames = [{ src: sprite.src, ticks: 10 }];
    }
    if (frames.length === 0) continue;
    const trans = (section.values['trans'] ?? 'none').toLowerCase();
    let blend: 'normal' | 'add' | 'sub' = 'normal';
    let opacity = 1;
    if (trans.startsWith('add')) {
      blend = 'add';
      if (trans === 'addalpha') {
        const alpha = parseNumberPair(section.values['alpha'], [255, 128]);
        opacity = Math.max(0, Math.min(1, alpha[1] / 256));
      }
    } else if (trans.startsWith('sub')) {
      blend = 'sub';
    }
    const xShift = (width / 2 - 160) * delta[0];
    layers.push({
      name: section.name,
      frames,
      x: start[0] + xShift,
      y: start[1],
      deltaX: delta[0],
      deltaY: delta[1],
      tileX,
      tileY,
      opacity,
      blend,
      z: z++,
      layerNo,
    });
  }

  if (layers.length === 0) {
    warnings.push('No background layers were parsed; a sky gradient was generated.');
    const sky = new Pix(320, 180);
    sky.vgradient(0, 0, 320, 180, [44, 54, 90, 255], [120, 140, 180, 255]);
    layers.push({
      name: 'Generated Sky', frames: [{ src: sky.toDataUrl(), ticks: 10 }],
      x: 0, y: 0, deltaX: 0, deltaY: 0, tileX: false, tileY: false,
      opacity: 1, blend: 'normal', z: 0, layerNo: 0,
    });
    layers.push({
      name: 'Generated Ground', frames: [{ src: placeholder.src, ticks: 10 }],
      x: 0, y: floorY, deltaX: 1, deltaY: 0, tileX: true, tileY: false,
      opacity: 1, blend: 'normal', z: 1, layerNo: 0,
    });
  }

  // Ground layer normally uses delta 1; make sure there is a solid strip under
  // the fighters so they do not appear to float over a transparent gap.
  const hasGround = layers.some((layer) => layer.layerNo === 0 && layer.y >= floorY - 12 && layer.y <= floorY + 16);
  if (!hasGround) {
    const ground = new Pix(640, 40);
    ground.rect(0, 0, 640, 40, [44, 40, 48, 255]);
    ground.rect(0, 0, 640, 6, [84, 92, 84, 255]);
    layers.push({
      name: 'Generated Ground', frames: [{ src: ground.toDataUrl(), ticks: 10 }],
      x: -160 + width / 2, y: floorY, deltaX: 1, deltaY: 0, tileX: true, tileY: false,
      opacity: 1, blend: 'normal', z: 50, layerNo: 0,
    });
  }
  layers.sort((a, b) => a.z - b.z);

  void localcoord;
  const now = new Date().toISOString();
  const stage: FightStage = {
    id: uid('stage'),
    name,
    author,
    source: 'mugen',
    sourceInfo: defFile.path,
    width,
    floorY,
    floor: { src: '', line: floorLine, thickness: 80 },
    leftBound: 24,
    rightBound: width - 24,
    zoom: 1,
    layers,
    bgm: '',
    warnings,
    createdAt: now,
    updatedAt: now,
  };
  return { value: stage, warnings };
}

/** Turn browser File objects into importer input. */
export async function filesFromBrowser(fileList: FileList | File[]): Promise<MugenFile[]> {
  const files = Array.from(fileList);
  const out: MugenFile[] = [];
  for (const file of files) {
    const path = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    out.push({ path, data: new Uint8Array(await file.arrayBuffer()) });
  }
  return out;
}
