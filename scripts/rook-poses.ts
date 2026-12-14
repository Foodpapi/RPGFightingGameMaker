/* =========================================================================
   Rook pose sheet - a first handful of poses for the "wimpy kid with a lot
   of heart" fighter, drawn with the same Pix rasterizer as the game art.

   Run:
     node --experimental-strip-types scripts/rook-poses.ts [outDir]

   Writes one PNG per pose plus a 2x contact sheet. These are concept frames:
   they keep a consistent skeleton so they can later be fitted onto the
   character's animation groups.
   ========================================================================= */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pix, RGBA, hex } from '../src/data/png.ts';

const OUT_DIR = process.env.ROOK_POSES_OUT ?? 'C:/Users/Peter Allegro/AppData/Local/Temp/opencode/rook-poses';
mkdirSync(OUT_DIR, { recursive: true });

const SKIN = hex('#f2c9a0');
const SKIN_D = hex('#d4a077');
const HAIR = hex('#4a3020');
const HOOD = hex('#4f6fa8');
const HOOD_D = hex('#36507d');
const SHIRT = hex('#e8eef7');
const SHORTS = hex('#3a4250');
const SHOE = hex('#e9e9e9');
const SHOE_RED = hex('#c8503f');
const EYE = hex('#1d2733');
const OUT = hex('#1a1418');

interface KidPose {
  hip: [number, number];
  lean: number;          // torso angle, degrees
  headTilt: number;
  handF: [number, number];
  handB: [number, number];
  footF: [number, number];
  footB: [number, number];
  brow: number;          // 0 neutral, 1 determined, -1 scared
}

const AX = 48;
const AY = 90;

function bend(a: [number, number], b: [number, number], amount: number): [number, number] {
  const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  let nx = -dy / len;
  let ny = dx / len;
  if (nx < 0) { nx = -nx; ny = -ny; }
  return [mid[0] + nx * amount, mid[1] + ny * amount];
}

function drawKid(p: KidPose): Pix {
  const canvas = new Pix(96, 96);
  const P = (v: [number, number]): [number, number] => [AX + v[0], AY + v[1]];
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const up = (deg: number, len: number): [number, number] => [Math.sin(rad(deg)) * len, -Math.cos(rad(deg)) * len];
  const add = (a: [number, number], b: [number, number]): [number, number] => [a[0] + b[0], a[1] + b[1]];

  const hip = p.hip;
  const chest = add(hip, up(p.lean, 20));
  const head = add(chest, up(p.lean + p.headTilt, 12));
  const shoulderF = add(chest, [4, 2]);
  const shoulderB = add(chest, [-4, 2]);
  const hipF = add(hip, [3, 0]);
  const hipB = add(hip, [-3, 0]);

  const limb = (a: [number, number], b: [number, number], c: [number, number], width: number, color: RGBA) => {
    const A = P(a), B = P(b), C = P(c);
    canvas.capsule(A[0], A[1], B[0], B[1], width + 2, OUT);
    canvas.capsule(B[0], B[1], C[0], C[1], width + 2, OUT);
    canvas.capsule(A[0], A[1], B[0], B[1], width, color);
    canvas.capsule(B[0], B[1], C[0], C[1], width, color);
  };

  // shadow
  canvas.ellipse(AX, AY + 1, 15, 2.5, [0, 0, 0, 60]);

  // back arm and leg, darker
  limb(shoulderB, bend(shoulderB, p.handB, 4), p.handB, 3.5, HOOD_D);
  limb(hipB, bend(hipB, p.footB, 4), p.footB, 4.5, SKIN_D);
  const fb = P(p.footB);
  canvas.capsule(fb[0] - 2, fb[1] - 1, fb[0] + 4, fb[1] - 1, 5, OUT);
  canvas.capsule(fb[0] - 2, fb[1] - 1, fb[0] + 4, fb[1] - 1, 4, SHOE);

  // torso: hoodie, slightly baggy
  const hipP = P(hip);
  const chestP = P(chest);
  canvas.capsule(hipP[0], hipP[1], chestP[0], chestP[1], 17, OUT);
  canvas.capsule(hipP[0], hipP[1], chestP[0], chestP[1], 14, HOOD);
  // hoodie pocket + hem
  canvas.rect(hipP[0] - 5, hipP[1] - 6, 10, 3, HOOD_D);
  canvas.rect(hipP[0] - 7, hipP[1] - 2, 14, 2, HOOD_D);
  // shirt collar
  canvas.polygon([P(add(chest, [-4, -3])), P(add(chest, [4, -3])), P(add(chest, [0, 3]))], SHIRT);

  // front leg: shorts then skinny leg
  const hipFP = P(hipF);
  const kneeF = bend(hipF, p.footF, 4);
  canvas.capsule(hipFP[0], hipFP[1], P(kneeF)[0], P(kneeF)[1], 8, SHORTS);
  limb(hipF, kneeF, p.footF, 4.5, SKIN);
  const ff = P(p.footF);
  canvas.capsule(ff[0] - 2, ff[1] - 1, ff[0] + 6, ff[1] - 1, 6, OUT);
  canvas.capsule(ff[0] - 2, ff[1] - 1, ff[0] + 6, ff[1] - 1, 4.5, SHOE);
  canvas.rect(ff[0] + 1, ff[1] - 2, 4, 1.5, SHOE_RED);

  // front arm
  limb(shoulderF, bend(shoulderF, p.handF, 4), p.handF, 4, HOOD);
  const hf = P(p.handF);
  canvas.circle(hf[0], hf[1], 3, OUT);
  canvas.circle(hf[0], hf[1], 2.2, SKIN);

  // head: big for the body, messy hair
  const H = P(head);
  const headR = 9.5;
  canvas.circle(H[0], H[1], headR + 1.5, OUT);
  canvas.circle(H[0], H[1], headR, SKIN);
  // jaw slightly narrow
  canvas.ellipse(H[0] + 1, H[1] + 4, 6, 4.5, SKIN);
  // hair cap + spikes
  canvas.ellipse(H[0] - 1, H[1] - 5, headR + 1, 6.5, HAIR);
  for (let i = 0; i < 5; i++) {
    const fx = H[0] - 8 + i * 4;
    const fy = H[1] - 10 - (i % 2) * 2;
    canvas.polygon([[fx, fy + 4], [fx + 2, fy - 4], [fx + 4, fy + 4]], HAIR);
  }
  // eye + brow (side view)
  canvas.ellipse(H[0] + 4, H[1] + 1, 2.4, 3, [250, 249, 245, 255]);
  canvas.circle(H[0] + 5, H[1] + 1, 1.5, EYE);
  const browY = H[1] - (p.brow >= 0 ? 4 : 2) - p.brow * 2;
  canvas.rect(H[0] + 2, browY, 5, 1.4, HAIR);
  // mouth: small, nervous
  if (p.brow > 0) canvas.rect(H[0] + 5, H[1] + 6, 4, 1, [122, 56, 58, 255]);
  else canvas.rect(H[0] + 5, H[1] + 6, 3, 1, [122, 56, 58, 255]);
  // blush
  canvas.ellipse(H[0] + 2, H[1] + 5, 2, 1.2, [230, 140, 130, 90]);

  return canvas;
}

const poses: Record<string, KidPose> = {
  idle: {
    hip: [0, -28], lean: 4, headTilt: 2, handF: [10, -34], handB: [-8, -32],
    footF: [6, 0], footB: [-6, 0], brow: 0,
  },
  walk: {
    hip: [0, -30], lean: 8, headTilt: 3, handF: [12, -36], handB: [-10, -28],
    footF: [12, -2], footB: [-12, -4], brow: 0,
  },
  crouch: {
    hip: [0, -18], lean: 18, headTilt: 4, handF: [10, -20], handB: [-8, -18],
    footF: [10, 0], footB: [-10, 0], brow: -1,
  },
  jab: {
    hip: [3, -28], lean: 16, headTilt: 2, handF: [30, -32], handB: [-4, -30],
    footF: [10, 0], footB: [-8, 0], brow: 1,
  },
  hit: {
    hip: [-3, -27], lean: -18, headTilt: 8, handF: [-2, -38], handB: [-16, -34],
    footF: [8, 0], footB: [-8, 0], brow: -1,
  },
  victory: {
    hip: [0, -30], lean: -4, headTilt: -4, handF: [8, -58], handB: [-8, -30],
    footF: [8, 0], footB: [-8, 0], brow: 1,
  },
};

const names = Object.keys(poses);
const sheet = new Pix(96 * 3 * 2, 96 * 2 * 2);
const frames: Pix[] = [];
names.forEach((name, index) => {
  const canvas = drawKid(poses[name]);
  frames.push(canvas);
  writeFileSync(join(OUT_DIR, `rook-${name}.png`), Buffer.from(canvas.toDataUrl().split(',')[1], 'base64'));
  const big = canvas.scaled(2);
  const col = index % 3;
  const row = Math.floor(index / 3);
  for (let y = 0; y < big.height; y++) {
    for (let x = 0; x < big.width; x++) {
      const color = big.get(x, y);
      if (color[3] > 0) sheet.set(col * big.width + x, row * big.height + y, color);
    }
  }
});
writeFileSync(join(OUT_DIR, 'rook-sheet.png'), Buffer.from(sheet.toDataUrl().split(',')[1], 'base64'));
console.log(`wrote ${names.length + 1} images to ${OUT_DIR}`);
