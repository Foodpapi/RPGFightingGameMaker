/* =========================================================================
   Build a complete MUGEN character from the 22 Rook pose sheets.

   The poses are 3200x800 strips (four 800x800 frames). This script takes
   frame 0 of each, cuts the white paper background away, and paints them
   into a fresh SFF v2 whose every sprite entry is referenced by Kung Fu
   Man's animation file. KFM's CNS/CMD/AIR/AI are the skeleton, so the result
   is a fully playable character - walking, jumping, guarding, chains,
   specials, hit states, KO - with all of the artwork coming from the pose
   images and nothing copied from KFM's sprite sheet.

   All poses share one scale (the idle pose's height sets it), so Rook keeps
   the same size in every animation; a slot that is too small simply grows,
   with its axis kept at the feet.

   Run:
     node --experimental-strip-types scripts/build-pose-fighter.ts
     node --experimental-strip-types scripts/build-pose-fighter.ts --out samples/mugen/rook-rebuilt

   Output: <out>/rook-rebuilt.{def,air,cns,cmd,ai,sff,snd}
   ========================================================================= */

import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { encodePng } from '../src/data/png.ts';
import { parseSff, writeSffV2 } from '../src/fight/mugen/sff.ts';
import { cutBackground, decodePng, poseFrame, trim } from './make-rook-sff.ts';

const DEFAULT_POSES = 'C:/Users/Peter Allegro/Downloads/rook sprites/png';
const DEFAULT_TEMPLATE = 'samples/mugen/kfm720';
/* Not under samples/: that tree is inlined into the app at build time, and a
   true-colour sheet would add ~12 MB of base64 source to every build. */
const DEFAULT_OUT = 'C:/Users/Peter Allegro/Downloads/MZ-Cadence-Demo/ikemen/chars/RookRebuilt';
const CHAR_NAME = 'Rook Rebuilt';
const CHAR_SLUG = 'rook-rebuilt';
/** Nominal drawn height in KFM 720p coordinates (KFM himself is ~400px). */
const TARGET_HEIGHT = 400;

/* -------------------------------------------------------------------------
   Which pose stands in for which KFM sprite group.

   KFM's groups follow the MUGEN conventions: 0 stands, 20 walks, 100 dashes,
   120-122 guard, 200/210 punches, 230/240 kicks, 1000/1100/1210 specials,
   5000+ hit/fall/KO states. Several poses share a group because the source
   only has one image per move; the first image of a group gets the matching
   pose, later frames repeat it.
   ------------------------------------------------------------------------- */

const GROUP_POSE: Record<number, string> = {
  0: 'idle',
  5: 'idle',
  6: 'idle',
  11: 'crouch',
  20: 'walk',
  21: 'walk',
  41: 'idle',
  42: 'idle',
  43: 'idle',
  100: 'dash forward',
  120: 'block',
  121: 'low block',
  122: 'block',
  181: 'victory',
  191: 'taunt',
  192: 'taunt',
  200: 'light punch',
  210: 'medium punch',
  230: 'light kick',
  240: 'heavy kick',
  400: 'walk',
  410: 'walk',
  430: 'walk',
  440: 'walk',
  600: 'taunt',
  610: 'taunt',
  630: 'taunt',
  640: 'taunt',
  800: 'victory',
  1000: 'hadouken',
  1050: 'hadouken',
  1052: 'hadouken',
  1055: 'hadouken',
  1100: 'shoryuken',
  1210: 'tatsumaki',
  1300: 'tatsumaki',
  1320: 'tatsumaki',
  1340: 'tatsumaki',
  1400: 'victory',
  5000: 'hit',
  5010: 'hit',
  5011: 'hit',
  5020: 'hit',
  5030: 'KO',
  5031: 'KO',
  5040: 'KO',
  5060: 'get-up',
  5061: 'get-up',
  5071: 'get-up',
  5300: 'KO',
};

function poseForGroup(group: number): string {
  return GROUP_POSE[group] ?? 'idle';
}

/* ------------------------------------------------------------------ *
 * Pose preparation.
 * ------------------------------------------------------------------ */

interface PoseArt {
  width: number;
  height: number;
  rgba: Uint8Array;
}

/** Load one pose strip, keep frame 0, and crop to its visible artwork. */
function loadPose(path: string): PoseArt {
  const frame = poseFrame(decodePng(new Uint8Array(readFileSync(path))), 0);
  cutBackground(frame);
  const box = trim(frame);
  const width = box.x1 - box.x0 + 1;
  const height = box.y1 - box.y0 + 1;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const from = ((box.y0 + y) * frame.width + box.x0) * 4;
    rgba.set(frame.rgba.subarray(from, from + width * 4), y * width * 4);
  }
  return { width, height, rgba };
}

/**
 * Scale a pose by a fixed factor and place it feet-down on the slot's axis.
 * The canvas grows when the art does not fit, so the character is never
 * squeezed or clipped; only the axis moves, and only enough to stay inside.
 */
function renderPose(pose: PoseArt, scale: number, slot: { width: number; height: number; axisX: number; axisY: number }): { width: number; height: number; axisX: number; axisY: number; rgba: Uint8Array } {
  const drawWidth = Math.max(1, Math.round(pose.width * scale));
  const drawHeight = Math.max(1, Math.round(pose.height * scale));
  const left = slot.axisX - Math.floor(drawWidth / 2);
  const top = slot.axisY - drawHeight;
  const x0 = Math.min(0, left);
  const y0 = Math.min(0, top);
  const width = Math.max(slot.width, left + drawWidth) - x0;
  const height = Math.max(slot.height, top + drawHeight) - y0;
  const axisX = slot.axisX - x0;
  const axisY = slot.axisY - y0;
  const rgba = new Uint8Array(width * height * 4);

  for (let y = 0; y < drawHeight; y++) {
    const sy0 = Math.floor((y * pose.height) / drawHeight);
    const sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * pose.height) / drawHeight));
    for (let x = 0; x < drawWidth; x++) {
      const sx0 = Math.floor((x * pose.width) / drawWidth);
      const sx1 = Math.max(sx0 + 1, Math.floor(((x + 1) * pose.width) / drawWidth));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const i = (sy * pose.width + sx) * 4;
          const alpha = pose.rgba[i + 3];
          r += pose.rgba[i] * alpha;
          g += pose.rgba[i + 1] * alpha;
          b += pose.rgba[i + 2] * alpha;
          a += alpha;
          n++;
        }
      }
      if (a === 0 || n === 0) continue;
      const o = ((top - y0 + y) * width + (left - x0 + x)) * 4;
      rgba[o] = Math.round(r / a);
      rgba[o + 1] = Math.round(g / a);
      rgba[o + 2] = Math.round(b / a);
      rgba[o + 3] = Math.round(a / n);
    }
  }
  /* MUGEN art is effectively 8-bit paletted anyway: snapping each channel to
     3 bits keeps the sheet true-colour while cutting the PNG payload ~5x
     (35 MB of smooth gradients -> under 8 MB). */
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = Math.min(255, Math.round(rgba[i] / 32) * 32);
    rgba[i + 1] = Math.min(255, Math.round(rgba[i + 1] / 32) * 32);
    rgba[i + 2] = Math.min(255, Math.round(rgba[i + 2] / 32) * 32);
  }
  return { width, height, axisX, axisY, rgba };
}

/* ------------------------------------------------------------------ *
 * MUGEN text helpers.
 * ------------------------------------------------------------------ */

/** Every (group,image) referenced by an AIR file, in first-use order. */
function airSpriteRefs(air: string): { group: number; image: number }[] {
  const refs = new Map<string, { group: number; image: number }>();
  let action = -1;
  for (const line of air.split(/\r?\n/)) {
    if (/^\s*\[\s*Begin\s+Action\s+\d+\s*\]/i.test(line)) {
      action = 1;
      continue;
    }
    if (action < 0) continue;
    const match = line.match(/^\s*(\d+)\s*,\s*(\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)/);
    if (match) {
      const key = `${match[1]},${match[2]}`;
      if (!refs.has(key)) refs.set(key, { group: +match[1], image: +match[2] });
    }
  }
  return [...refs.values()];
}

function writeDef(dir: string): void {
  const def = `; Definition file for ${CHAR_NAME}
; Generated by scripts/build-pose-fighter.ts from the Rook pose sheets.

[Info]
name = "${CHAR_NAME}"
displayname = "${CHAR_NAME}"
versiondate = 12,14,2026
mugenversion = 1.0
author = "Generated from pose art"
localcoord = 1280,720

[Files]
cmd     = ${CHAR_SLUG}.cmd
cns     = ${CHAR_SLUG}.cns
st      = ${CHAR_SLUG}.cns
stcommon = common1.cns
sprite  = ${CHAR_SLUG}.sff
anim    = ${CHAR_SLUG}.air
sound   = ${CHAR_SLUG}.snd
ai      = ${CHAR_SLUG}.ai
`;
  writeFileSync(join(dir, `${CHAR_SLUG}.def`), def);
}

/**
 * An empty but structurally valid sound bank: header, zero entries. The
 * character is silent until real sounds are added, and every PlaySnd simply
 * finds nothing.
 */
function writeEmptySnd(path: string): void {
  const bytes = new Uint8Array(24);
  const signature = 'ElecbyteSnd\0';
  for (let i = 0; i < signature.length; i++) bytes[i] = signature.charCodeAt(i);
  // version 0, count 0, first subheader offset just past the header.
  bytes[23] = 24;
  writeFileSync(path, bytes);
}

/* ------------------------------------------------------------------ *
 * Main.
 * ------------------------------------------------------------------ */

interface Options {
  poses: string;
  template: string;
  out: string;
}

function parseArgs(argv: string[]): Options {
  const options: Options = { poses: DEFAULT_POSES, template: DEFAULT_TEMPLATE, out: DEFAULT_OUT };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--poses') options.poses = argv[++i];
    else if (argv[i] === '--template') options.template = argv[++i];
    else if (argv[i] === '--out') options.out = argv[++i];
    else throw new Error(`Unknown argument ${argv[i]}`);
  }
  return options;
}

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  const templateDir = options.template;
  const outDir = options.out;

  /* The template supplies KFM's behaviour and the slot geometry our new
     sprites have to satisfy. */
  const templateSff = parseSff(new Uint8Array(readFileSync(join(templateDir, 'kfm720.sff'))));
  const air = readFileSync(join(templateDir, 'kfm720.air'), 'latin1');
  const refs = airSpriteRefs(air);
  console.log(`template: ${refs.length} AIR sprite references, ${templateSff.sprites.size} sprites`);

  /* Load the poses once, cropped. */
  const poseFiles: Record<string, string> = {
    idle: 'idle.png',
    walk: 'walk.png',
    crouch: 'crouch.png',
    block: 'block.png',
    'low block': 'low-block.png',
    'light punch': 'light punch.png',
    'medium punch': 'medium punch.png',
    'heavy punch': 'heavy punch.png',
    'light kick': 'light kick.png',
    'medium kick': 'medium-kick.png',
    'heavy kick': 'heavy-kick.png',
    'dash forward': 'dash-forward.png',
    'dash back': 'dash-back.png',
    hit: 'hit.png',
    KO: 'KO.png',
    'get-up': 'get-up.png',
    victory: 'victory.png',
    taunt: 'taunt.png',
    hadouken: 'hadouken.png',
    shoryuken: 'shoryuken.png',
    'shin shoryuken': 'shin shoryuken.png',
    tatsumaki: 'tatsumaki.png',
  };
  const poses = new Map<string, PoseArt>();
  for (const [name, file] of Object.entries(poseFiles)) {
    poses.set(name, loadPose(join(options.poses, file)));
  }
  /* One scale for every pose: the idle artwork becomes TARGET_HEIGHT tall,
     matching KFM's own drawn size. */
  const scale = TARGET_HEIGHT / poses.get('idle')!.height;
  console.log(`poses: ${poses.size} loaded, scale ${scale.toFixed(3)} (idle -> ${TARGET_HEIGHT}px)`);

  /* Paint every referenced slot. */
  const written: { group: number; image: number; width: number; height: number; axisX: number; axisY: number; rgba: Uint8Array }[] = [];
  const slots = refs.slice();
  /* Portraits are not in the AIR but the select screen wants them. */
  for (const [key, sprite] of templateSff.sprites) {
    if (sprite.group >= 9000 && !slots.some((slot) => slot.group === sprite.group && slot.image === sprite.image)) {
      slots.push({ group: sprite.group, image: sprite.image });
      void key;
    }
  }
  for (const ref of slots) {
    const template = templateSff.sprites.get(`${ref.group},${ref.image}`);
    if (!template) throw new Error(`KFM AIR references ${ref.group},${ref.image} but the template SFF lacks it.`);
    const pose = poses.get(poseForGroup(ref.group))!;
    const rendered = renderPose(pose, scale, {
      width: template.width,
      height: template.height,
      axisX: template.axisX,
      axisY: template.axisY,
    });
    written.push({ group: ref.group, image: ref.image, ...rendered });
  }
  console.log(`sprites: ${written.length} painted`);

  const sffBytes = writeSffV2(written);
  verifySff(sffBytes, written);

  /* Assemble the character folder. */
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, `${CHAR_SLUG}.sff`), sffBytes);
  /* AIR/CNS/CMD/AI are copied as raw files: decoding and re-encoding them
     would risk mangling non-ASCII comments. */
  copyFileSync(join(templateDir, 'kfm720.air'), join(outDir, `${CHAR_SLUG}.air`));
  copyFileSync(join(templateDir, 'kfm720.cns'), join(outDir, `${CHAR_SLUG}.cns`));
  copyFileSync(join(templateDir, 'kfm720.cmd'), join(outDir, `${CHAR_SLUG}.cmd`));
  copyFileSync(join(templateDir, 'kfm720.ai'), join(outDir, `${CHAR_SLUG}.ai`));
  writeDef(outDir);
  writeEmptySnd(join(outDir, `${CHAR_SLUG}.snd`));
  console.log(`wrote ${outDir}/${CHAR_SLUG}.{def,air,cns,cmd,ai,sff,snd} (${(sffBytes.length / 1024 / 1024).toFixed(1)} MB SFF)`);
}

/** Read the sheet back and prove every entry matches what was painted. */
function verifySff(bytes: Uint8Array, written: { group: number; image: number; width: number; height: number; axisX: number; axisY: number; rgba: Uint8Array }[]): void {
  const sff = parseSff(bytes);
  const fail = (message: string): never => {
    throw new Error(`SFF round-trip failed: ${message}`);
  };
  if (sff.version !== 2) fail(`version ${sff.version}`);
  if (sff.warnings.length) fail(`warnings: ${sff.warnings.join('; ')}`);
  if (sff.sprites.size !== written.length) fail(`${sff.sprites.size} sprites != ${written.length}`);
  for (const expected of written) {
    const key = `${expected.group},${expected.image}`;
    const sprite = sff.sprites.get(key);
    if (!sprite) fail(`${key} missing`);
    if (sprite.width !== expected.width || sprite.height !== expected.height) fail(`${key} size`);
    if (sprite.axisX !== expected.axisX || sprite.axisY !== expected.axisY) fail(`${key} axis`);
    const stored = Uint8Array.from(Buffer.from(sprite.src.split(',')[1], 'base64'));
    const wanted = encodePng(expected.width, expected.height, expected.rgba);
    if (stored.length !== wanted.length || stored.some((byte, i) => byte !== wanted[i])) fail(`${key} pixels`);
  }
  console.log(`round-trip OK: ${sff.sprites.size} sprites, 0 warnings`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
