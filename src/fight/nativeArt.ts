import {
  AnimFrame, Box, Fighter, FighterAI, FighterAnimation, FighterCommand, FighterSprite,
  FighterState, StateController, FighterStats, AnimalSpecies,
} from '../data/types';
import { Pix, RGBA, hex, darken, lighten, withAlpha } from '../data/png';
import { getFighterPortrait } from '../data/art';
import { uid } from '../util';

/* =========================================================================
   Builds a complete native fighter: procedural sprites, animations,
   hitboxes, command list, states and AI profile. These use exactly the same
   fighter runtime as imported MUGEN characters.
   ========================================================================= */

export interface FighterPaletteColors {
  skin: string;
  skinDark: string;
  hair: string;
  hairDark: string;
  primary: string;
  primaryDark: string;
  secondary: string;
  accent: string;
  boots: string;
  cape?: string;
  metal?: string;
  eyes: string;
}

export const FIGHTER_PALETTES: Record<string, FighterPaletteColors> = {
  azure: {
    skin: '#f0c48f', skinDark: '#bd8a5c', hair: '#5b3a24', hairDark: '#33200f',
    primary: '#3f78d8', primaryDark: '#24488c', secondary: '#e5ecf7', accent: '#f3ad3a',
    boots: '#4e3522', cape: '#c94b45', metal: '#d3dfeb', eyes: '#19304c',
  },
  amethyst: {
    skin: '#f2d3b2', skinDark: '#c69b74', hair: '#e2c77e', hairDark: '#a8843e',
    primary: '#7d52c8', primaryDark: '#4b2d85', secondary: '#eadcfb', accent: '#5fe1d1',
    boots: '#372646', cape: '#503392', metal: '#cabaff', eyes: '#38205e',
  },
  crimson: {
    skin: '#e6b183', skinDark: '#b17f50', hair: '#35261c', hairDark: '#180f09',
    primary: '#a83a3a', primaryDark: '#6c2020', secondary: '#e7d4c2', accent: '#e8b34f',
    boots: '#2f2118', cape: '#571d1d', metal: '#c9b9a8', eyes: '#301313',
  },
  shadow: {
    skin: '#b9b3c4', skinDark: '#7f788e', hair: '#1b1722', hairDark: '#0b0910',
    primary: '#2b2b3c', primaryDark: '#17171f', secondary: '#4f4963', accent: '#a274e8',
    boots: '#101014', cape: '#1f1a31', metal: '#7a7d92', eyes: '#c246e0',
  },
  emerald: {
    skin: '#e8bd8c', skinDark: '#b48c5e', hair: '#45301f', hairDark: '#24170c',
    primary: '#2f7a52', primaryDark: '#1a4a31', secondary: '#dfe9d8', accent: '#d8b24e',
    boots: '#32261a', cape: '#255c3c', metal: '#b8c4b3', eyes: '#173823',
  },
  gold: {
    skin: '#eec395', skinDark: '#bb8f62', hair: '#dcc27c', hairDark: '#9d8241',
    primary: '#b08838', primaryDark: '#70531b', secondary: '#f2ead6', accent: '#f4d372',
    boots: '#4a3a22', cape: '#87702f', metal: '#e9dfae', eyes: '#4c3a18',
  },
  frost: {
    skin: '#ecd4c2', skinDark: '#b99b87', hair: '#d9e5ed', hairDark: '#96a7b4',
    primary: '#4b88a8', primaryDark: '#2b566f', secondary: '#e4f1f8', accent: '#a7e7f2',
    boots: '#31485a', cape: '#356f8c', metal: '#d5e7ef', eyes: '#1c4356',
  },
  ember: {
    skin: '#dcae80', skinDark: '#a97b50', hair: '#4a2a18', hairDark: '#26120a',
    primary: '#cc5b2e', primaryDark: '#8a3315', secondary: '#f1d9bb', accent: '#f4c35a',
    boots: '#3c2617', cape: '#9c3c1e', metal: '#cbb79f', eyes: '#352014',
  },
};

export const FIGHTER_STYLES = [
  { id: 'brawler', name: 'Brawler' },
  { id: 'mystic', name: 'Mystic' },
  { id: 'brute', name: 'Brute' },
  { id: 'duelist', name: 'Duelist' },
];

/* Animal fighters share the humanoid move set but get their own body plan:
   a quadruped for beasts, a bird for winged monsters. The pose skeleton is
   the same (it drives timing and the attack windows); only the drawing and
   the hurt boxes differ. */
export type { AnimalSpecies };
export type FighterBodyPlan = 'humanoid' | 'quadruped' | 'bird';

export const ANIMAL_SPECIES: { id: AnimalSpecies; name: string; plan: FighterBodyPlan }[] = [
  { id: 'wolf', name: 'Wolf', plan: 'quadruped' },
  { id: 'bear', name: 'Bear', plan: 'quadruped' },
  { id: 'crow', name: 'Crow', plan: 'bird' },
  { id: 'harpy', name: 'Harpy', plan: 'bird' },
];

export function speciesBodyPlan(species: AnimalSpecies): FighterBodyPlan {
  return ANIMAL_SPECIES.find((entry) => entry.id === species)?.plan ?? 'humanoid';
}

export interface NativeFighterOptions {
  id?: string;
  name: string;
  displayName?: string;
  palette?: keyof typeof FIGHTER_PALETTES | FighterPaletteColors;
  archetype?: 'brawler' | 'mystic' | 'brute' | 'duelist';
  author?: string;
  description?: string;
  ai?: Partial<FighterAI>;
  stats?: Partial<FighterStats>;
  /** Draw this fighter as a beast or bird instead of a humanoid. */
  species?: AnimalSpecies;
}

type PoseBox = [number, number, number, number];

function toBox(b: PoseBox): Box {
  return { x1: b[0], y1: b[1], x2: b[2], y2: b[3] };
}

interface Pose {
  hip: [number, number];
  lean: number;
  headTilt: number;
  handF: [number, number];
  handB: [number, number];
  footF: [number, number];
  footB: [number, number];
  kneeBend?: number;
  elbowBend?: number;
  hurt: PoseBox;
  attack?: PoseBox[];
}

const GUARD_HANDS: { f: [number, number]; b: [number, number] } = { f: [18, -73], b: [4, -69] };

function pose(partial: Partial<Pose>): Pose {
  return {
    hip: [0, -45],
    lean: 6,
    headTilt: -2,
    handF: [18, -73],
    handB: [4, -69],
    footF: [14, 0],
    footB: [-14, 0],
    elbowBend: 4,
    kneeBend: 4,
    hurt: [-20, -106, 20, -2],
    ...partial,
  };
}

function standPose(bob = 0, sway = 0): Pose {
  return pose({
    hip: [0, -45 + bob],
    lean: 6 + sway,
    handF: [18 + sway, -73 + bob],
    handB: [4, -69 + bob],
    footF: [14, 0],
    footB: [-14, 0],
  });
}

function walkPoses(direction: 1 | -1): Pose[] {
  const d = direction;
  return [
    pose({ hip: [0, -45], footF: [14 * d, 0], footB: [-14 * d, 0], handF: [17, -72], handB: [4, -68] }),
    pose({ hip: [0, -47], footF: [19 * d, -2], footB: [-16 * d, -4], handF: [13, -70], handB: [2, -66] }),
    pose({ hip: [0, -45], footF: [9 * d, -4], footB: [-9 * d, 0], handF: [15, -71], handB: [6, -67] }),
    pose({ hip: [0, -46], footF: [16 * d, 0], footB: [-11 * d, 0], handF: [19, -73], handB: [3, -69] }),
  ];
}

function crouchPose(low = 0): Pose {
  return pose({
    hip: [0, -31 - low],
    lean: 16,
    headTilt: -8,
    handF: [14, -59],
    handB: [3, -55],
    footF: [16, 0],
    footB: [-15, 0],
    kneeBend: 8,
    elbowBend: 6,
    hurt: [-22, -78, 22, -2],
  });
}

function attackPose(kind: 'jab' | 'strong' | 'lowkick' | 'roundhouse' | 'fireball' | 'uppercut', phase: 'start' | 'hit' | 'recover'): Pose {
  switch (kind) {
    case 'jab':
      if (phase === 'start') return pose({ lean: 0, handF: [10, -75], handB: [2, -69], footF: [12, 0], footB: [-15, 0] });
      if (phase === 'hit') return pose({ hip: [3, -45], lean: 15, handF: [43, -74], handB: [0, -68], footF: [18, 0], footB: [-14, 0], attack: [[20, -88, 52, -61]] });
      return pose({ lean: 8, handF: [22, -73], handB: [4, -68], footF: [15, 0] });
    case 'strong':
      if (phase === 'start') return pose({ hip: [-2, -44], lean: -7, handF: [-6, -69], handB: [-14, -66], footF: [12, 0], footB: [-16, 0] });
      if (phase === 'hit') return pose({ hip: [6, -45], lean: 22, handF: [48, -72], handB: [3, -68], footF: [21, 0], footB: [-16, 0], attack: [[20, -91, 58, -56]] });
      return pose({ hip: [3, -45], lean: 13, handF: [28, -70], handB: [4, -68], footF: [18, 0] });
    case 'lowkick':
      if (phase === 'start') return pose({ hip: [0, -42], lean: -3, footF: [8, -8], handF: [16, -70], handB: [4, -66], footB: [-15, 0] });
      if (phase === 'hit') return pose({ hip: [-2, -46], lean: -8, footF: [40, -19], footB: [-12, 0], handF: [13, -74], handB: [-2, -70], kneeBend: 2, attack: [[14, -36, 52, -2]] });
      return pose({ hip: [0, -44], lean: 2, footF: [22, -3], handF: [16, -71], handB: [4, -67] });
    case 'roundhouse':
      if (phase === 'start') return pose({ hip: [0, -43], lean: -8, footF: [4, -16], footB: [-14, 0], handF: [6, -74], handB: [-8, -68] });
      if (phase === 'hit') return pose({ hip: [-4, -46], lean: -18, footF: [47, -57], footB: [-14, -2], handF: [8, -78], handB: [-16, -64], kneeBend: 1, attack: [[18, -81, 57, -34]] });
      return pose({ hip: [0, -44], lean: 0, footF: [24, -20], footB: [-14, 0], handF: [12, -72], handB: [-2, -68] });
    case 'fireball': {
      if (phase === 'start') return pose({ hip: [-2, -44], lean: -10, handF: [-2, -70], handB: [-14, -64], footF: [12, 0], footB: [-16, 0], elbowBend: 8 });
      if (phase === 'hit') return pose({ hip: [4, -45], lean: 16, handF: [35, -69], handB: [24, -64], footF: [20, 0], footB: [-16, 0], elbowBend: 1 });
      return pose({ hip: [2, -45], lean: 10, handF: [24, -70], handB: [12, -66], footF: [17, 0] });
    }
    case 'uppercut': {
      if (phase === 'start') return pose({ hip: [-1, -34], lean: 20, headTilt: -10, handF: [7, -52], handB: [-2, -60], footF: [14, 0], footB: [-15, 0], kneeBend: 9, hurt: [-22, -80, 22, -2] });
      if (phase === 'hit') return pose({ hip: [2, -54], lean: -16, headTilt: 4, handF: [26, -112], handB: [-6, -76], footF: [12, -18], footB: [-12, -24], kneeBend: 5, attack: [[2, -119, 43, -58]] });
      return pose({ hip: [0, -45], lean: -8, handF: [30, -88], handB: [0, -70], footF: [10, -6], footB: [-12, -8] });
    }
  }
}

function hitPose(air = false): Pose {
  if (air) {
    return pose({
      hip: [0, -50], lean: -30, headTilt: 12,
      handF: [-2, -84], handB: [-18, -68], footF: [10, -16], footB: [-8, -8],
      hurt: [-24, -104, 24, -8],
    });
  }
  return pose({
    hip: [-2, -44], lean: -23, headTilt: 10,
    handF: [-4, -75], handB: [-20, -63], footF: [16, 0], footB: [-16, 0],
    hurt: [-24, -104, 22, -2],
  });
}

function downPose(): Pose {
  return pose({
    hip: [4, -12], lean: -97, headTilt: -3,
    handF: [-18, -9], handB: [2, -16], footF: [32, -2], footB: [20, 0],
    hurt: [-42, -32, 36, -2],
  });
}

function getupPose(): Pose {
  return pose({
    hip: [2, -25], lean: 30, headTilt: -12,
    handF: [16, -38], handB: [-6, -24], footF: [18, 0], footB: [-14, 0],
    kneeBend: 10, hurt: [-26, -66, 26, -2],
  });
}

function victoryPose(phase: 0 | 1): Pose {
  if (phase === 0) {
    return pose({
      hip: [0, -44], lean: -5, headTilt: -8,
      handF: [12, -112], handB: [10, -64], footF: [12, 0], footB: [-14, 0],
      hurt: [-20, -120, 20, -2],
    });
  }
  return pose({
    hip: [0, -44], lean: -3, headTilt: -8,
    handF: [18, -116], handB: [8, -62], footF: [14, 0], footB: [-15, 0],
    hurt: [-20, -124, 20, -2],
  });
}

interface DrawnBoxes {
  hurt: PoseBox;
  attack: PoseBox[];
}

function drawFighter(canvas: Pix, p: FighterPaletteColors, pose: Pose, species?: AnimalSpecies): DrawnBoxes {
  if (species) {
    return speciesBodyPlan(species) === 'quadruped'
      ? drawQuadruped(canvas, p, pose, species as 'wolf' | 'bear')
      : drawBird(canvas, p, pose, species as 'crow' | 'harpy');
  }
  drawHumanoid(canvas, p, pose);
  return { hurt: pose.hurt, attack: pose.attack ?? [] };
}

function drawHumanoid(canvas: Pix, p: FighterPaletteColors, pose: Pose): void {
  const AX = 56;
  const AY = 132;
  const skin = hex(p.skin);
  const skinD = hex(p.skinDark);
  const hair = hex(p.hair);
  const hairD = hex(p.hairDark);
  const primary = hex(p.primary);
  const primaryD = hex(p.primaryDark);
  const secondary = hex(p.secondary);
  const accent = hex(p.accent);
  const boots = hex(p.boots);
  const metal = hex(p.metal ?? p.secondary);
  const out: RGBA = [18, 16, 22, 255];

  const rad = (deg: number) => (deg * Math.PI) / 180;
  const add = (a: [number, number], b: [number, number]): [number, number] => [a[0] + b[0], a[1] + b[1]];
  const rotUp = (deg: number, length: number): [number, number] => [Math.sin(rad(deg)) * length, -Math.cos(rad(deg)) * length];

  const hip = pose.hip;
  const chest = add(hip, rotUp(pose.lean, 33));
  const headDir = rotUp(pose.lean + pose.headTilt, 17);
  const head = add(chest, headDir);
  const torsoAngle = pose.lean;
  const perp: [number, number] = [Math.cos(rad(torsoAngle)), Math.sin(rad(torsoAngle))];
  const shoulderF = add(chest, [perp[0] * 8, perp[1] * 8]);
  const shoulderB = add(chest, [-perp[0] * 8, -perp[1] * 8]);
  const hipF = add(hip, [5, 0]);
  const hipB = add(hip, [-5, 0]);

  const bend = (a: [number, number], b: [number, number], amount: number, horizontalPreference = false): [number, number] => {
    const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    let nx = -dy / len;
    let ny = dx / len;
    if (horizontalPreference) {
      if (nx < 0) { nx = -nx; ny = -ny; }
    } else if (ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    return [mid[0] + nx * amount, mid[1] + ny * amount];
  };

  const elbowF = bend(shoulderF, pose.handF, pose.elbowBend ?? 5);
  const elbowB = bend(shoulderB, pose.handB, (pose.elbowBend ?? 5) + 1);
  const kneeF = bend(hipF, pose.footF, pose.kneeBend ?? 4, true);
  const kneeB = bend(hipB, pose.footB, (pose.kneeBend ?? 4) + 1, true);

  const P = (v: [number, number]): [number, number] => [AX + v[0], AY + v[1]];
  const capsule = (a: [number, number], b: [number, number], c: [number, number], width: number, color: RGBA, outline = true) => {
    const A = P(a);
    const B = P(b);
    const C = P(c);
    if (outline) {
      canvas.capsule(A[0], A[1], B[0], B[1], width + 3, out);
      canvas.capsule(B[0], B[1], C[0], C[1], width + 3, out);
    }
    canvas.capsule(A[0], A[1], B[0], B[1], width, color);
    canvas.capsule(B[0], B[1], C[0], C[1], width, color);
  };

  const dark = (c: RGBA, amt = 38): RGBA => darken(c, amt);

  /* cape / scarf behind body */
  if (p.cape) {
    const cape = hex(p.cape);
    const wind = Math.sin((pose.lean + 10) * 0.2) * 3;
    const c0 = P(add(shoulderB, [-6, 2]));
    const c1 = P(add(shoulderF, [-2, 0]));
    const c2 = P(add(hip, [-26 + wind, 12]));
    const c3 = P(add(hip, [-18 + wind, 28]));
    canvas.polygon([c0, c1, c2, c3], dark(cape, 20));
    canvas.polygon([
      [c0[0] + 2, c0[1] + 2],
      [c1[0] - 3, c1[1] + 2],
      [c2[0] + 3, c2[1] - 4],
      [c3[0] + 2, c3[1] - 3],
    ], cape);
  }

  // Back arm
  capsule(shoulderB, elbowB, pose.handB, 7, dark(primary, 42));
  const hb = P(pose.handB);
  canvas.circle(hb[0], hb[1], 4, dark(primary, 25));
  canvas.circle(hb[0], hb[1], 3, skinD);

  // Back leg
  capsule(hipB, kneeB, pose.footB, 9, dark(primary, 36));
  const fb = P(pose.footB);
  const toeB = P(add(pose.footB, [7, 0]));
  canvas.capsule(fb[0], fb[1] - 2, toeB[0], toeB[1] - 2, 7, dark(boots, 25));
  canvas.capsule(fb[0], fb[1] - 3, toeB[0], toeB[1] - 3, 3, dark(boots, 0));

  // Torso
  const hipP = P(hip);
  const chestP = P(chest);
  canvas.capsule(hipP[0], hipP[1], chestP[0], chestP[1], 21, out);
  canvas.capsule(hipP[0], hipP[1], chestP[0], chestP[1], 18, primary);
  // chest highlight
  const hl = P(add(chest, [-3, 4]));
  canvas.rect(hl[0] - 3, hl[1], 6, 8, withAlpha(lighten(primary, 34), 90));
  // tunic / chest panel
  if (pose.lean > -60) {
    const panel = [
      P(add(chest, [-6, 2])),
      P(add(chest, [7, 4])),
      P(add(hip, [6, -4])),
      P(add(hip, [-5, -6])),
    ];
    canvas.polygon(panel, dark(primary, 12));
    const inner = [
      P(add(chest, [0, 5])),
      P(add(chest, [6, 6])),
      P(add(hip, [4, -6])),
      P(add(hip, [0, -8])),
    ];
    canvas.polygon(inner, withAlpha(secondary, 220));
    // V-neck
    const v1 = P(add(chest, [-2, 3]));
    const v2 = P(add(chest, [3, 3]));
    const v3 = P(add(chest, [0, 11]));
    canvas.polygon([v1, v2, v3], primaryD);
  }
  // belt
  const b1 = P(add(hip, [-9, -2]));
  const b2 = P(add(hip, [9, -2]));
  canvas.line(b1[0], b1[1], b2[0], b2[1], boots, 4);
  const buckle = P(add(hip, [1, -2]));
  canvas.rect(buckle[0] - 2, buckle[1] - 2, 5, 5, accent);
  // shoulder guard
  if (torsoAngle > -55) {
    const sp = P(add(shoulderF, [0, 1]));
    canvas.circle(sp[0], sp[1], 7, out);
    canvas.circle(sp[0], sp[1], 5.5, metal);
    canvas.circle(sp[0] - 1, sp[1] - 2, 2, withAlpha(lighten(metal, 30), 150));
  }

  // Front leg
  capsule(hipF, kneeF, pose.footF, 9, primaryD);
  const ff = P(pose.footF);
  const toeF = P(add(pose.footF, [8, 0]));
  canvas.capsule(ff[0], ff[1] - 2, toeF[0], toeF[1] - 2, 8, out);
  canvas.capsule(ff[0], ff[1] - 3, toeF[0], toeF[1] - 3, 6, boots);
  canvas.rect(toeF[0] - 3, toeF[1] - 6, 4, 2, withAlpha(lighten(boots, 30), 130));

  // Front arm
  capsule(shoulderF, elbowF, pose.handF, 7, primary);
  const hf = P(pose.handF);
  canvas.circle(hf[0], hf[1], 5, out);
  canvas.circle(hf[0], hf[1], 4, primaryD);
  canvas.circle(hf[0], hf[1], 3, skin);
  // arm accent stripe
  const ep = P(elbowF);
  canvas.circle(ep[0], ep[1], 3, withAlpha(accent, 120));

  // Head
  const hp = P(head);
  const headR = 11;
  canvas.circle(hp[0], hp[1], headR + 1.6, out);
  canvas.circle(hp[0], hp[1], headR, skin);
  // neck
  const neck = P(add(chest, [0, -2]));
  canvas.capsule(neck[0], neck[1], hp[0], hp[1] + 6, 6, skinD);
  // ear
  canvas.circle(hp[0] - 7, hp[1] + 2, 3, skinD);
  // hair
  const faceAngle = pose.lean + pose.headTilt;
  if (faceAngle > -70 && faceAngle < 70) {
    canvas.circle(hp[0] - 1, hp[1] - 4, headR, hairD);
    canvas.rect(hp[0] - headR, hp[1] - 8, headR + 4, 8, hair);
    // spiky fringe
    for (let i = 0; i < 5; i++) {
      const fx = hp[0] - 9 + i * 4.5;
      const fy = hp[1] - 10 - (i % 2) * 2;
      canvas.polygon([[fx, fy + 3], [fx + 2, fy - 4], [fx + 4, fy + 3]], hair);
    }
    // sideburn
    canvas.rect(hp[0] - headR + 1, hp[1] - 3, 3, 7, hairD);
    // eyes (side view)
    canvas.ellipse(hp[0] + 3, hp[1] + 1, 2.6, 3.2, [248, 246, 240, 255]);
    canvas.circle(hp[0] + 4, hp[1] + 1, 1.7, hex(p.eyes));
    canvas.rect(hp[0] + 1, hp[1] - 5, 6, 1.5, hairD);
    // nose / mouth
    canvas.rect(hp[0] + 9, hp[1] + 2, 3, 2, skinD);
    canvas.rect(hp[0] + 5, hp[1] + 7, 4, 1, [122, 56, 58, 255]);
    // headband
    if (p.accent) {
      canvas.rect(hp[0] - 9, hp[1] - 8, 19, 3, accent);
      const tip = hp[0] - 13;
      canvas.polygon([[tip + 4, hp[1] - 6], [tip - 6, hp[1] + 2], [tip - 2, hp[1] - 5]], accent);
    }
  } else {
    canvas.circle(hp[0], hp[1], headR, hair);
    canvas.circle(hp[0], hp[1] + 1, headR * 0.7, hairD);
  }

  // Energy glow on special poses
  if (pose.attack && pose.attack.length > 0) {
    const atk = pose.attack[0];
    const cx = AX + (atk[0] + atk[2]) / 2;
    const cy = AY + (atk[1] + atk[3]) / 2;
    canvas.circle(cx, cy, 3, withAlpha(accent, 70));
  }
}

/* ------------------------------ animal bodies --------------------------- */

interface QuadrupedStyle {
  bulk: number;
  leg: number;
  headR: number;
  snout: number;
  ears: 'pointed' | 'round';
  tail: 'bushy' | 'stub';
}

const QUADRUPED_STYLE: Record<'wolf' | 'bear', QuadrupedStyle> = {
  wolf: { bulk: 18, leg: 5, headR: 9.5, snout: 10, ears: 'pointed', tail: 'bushy' },
  bear: { bulk: 27, leg: 8, headR: 12, snout: 7, ears: 'round', tail: 'stub' },
};

interface BirdStyle {
  bodyR: number;
  headR: number;
  tail: number;
  crest: boolean;
}

const BIRD_STYLE: Record<'crow' | 'harpy', BirdStyle> = {
  crow: { bodyR: 11, headR: 7.5, tail: 14, crest: false },
  harpy: { bodyR: 15, headR: 9.5, tail: 20, crest: true },
};

const BEAST_OUT: RGBA = [18, 16, 22, 255];

function bendJoint(a: [number, number], b: [number, number], amount: number): [number, number] {
  const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  let nx = -dy / len;
  let ny = dx / len;
  if (nx < 0) { nx = -nx; ny = -ny; }
  return [mid[0] + nx * amount, mid[1] + ny * amount];
}

/** Shrink a polygon toward its centroid, for a 2px outline under the fill. */
function insetPolygon(points: [number, number][], amount = 2): [number, number][] {
  const cx = points.reduce((sum, point) => sum + point[0], 0) / points.length;
  const cy = points.reduce((sum, point) => sum + point[1], 0) / points.length;
  return points.map(([x, y]) => {
    const dx = x - cx;
    const dy = y - cy;
    const len = Math.hypot(dx, dy) || 1;
    return [x - (dx / len) * amount, y - (dy / len) * amount] as [number, number];
  });
}

/**
 * A four-legged beast (wolf, bear). The humanoid pose skeleton is reused but
 * read differently: the torso is the spine, hands are the front paws, feet are
 * the hind paws. Attacks become bites and claw swipes, so the animals keep the
 * fighting-game move list.
 */
function drawQuadruped(canvas: Pix, p: FighterPaletteColors, pose: Pose, species: 'wolf' | 'bear'): DrawnBoxes {
  const AX = 56;
  const AY = 132;
  const style = QUADRUPED_STYLE[species];
  const fur = hex(p.primary);
  const furDark = hex(p.primaryDark);
  const furLight = hex(p.secondary);
  const claw = hex(p.accent);
  const nose = hex(p.eyes);
  const out = BEAST_OUT;
  const P = (v: [number, number]): [number, number] => [AX + v[0], AY + v[1]];

  const hip = pose.hip;
  const angle = ((-12 - pose.lean * 0.45) * Math.PI) / 180;
  const dir: [number, number] = [Math.cos(angle), Math.sin(angle)];
  const front: [number, number] = [hip[0] + dir[0] * 34, hip[1] + dir[1] * 34];
  const rear: [number, number] = [hip[0] - dir[0] * 30, hip[1] - dir[1] * 30];
  const head: [number, number] = [front[0] + 13, front[1] - 9 + pose.headTilt * 0.5];

  const pawF: [number, number] = [pose.handF[0] * 0.9, Math.min(2, pose.handF[1] + 71)];
  const pawB: [number, number] = [pose.handB[0] * 0.85 - 5, Math.min(2, pose.handB[1] + 69)];
  const rearF: [number, number] = [pose.footF[0] - 9, pose.footF[1]];
  const rearB: [number, number] = [pose.footB[0] - 3, pose.footB[1]];

  const shoulderF: [number, number] = [front[0] - 4, front[1] + 3];
  const shoulderB: [number, number] = [front[0] - 11, front[1] + 5];
  const hipF: [number, number] = [rear[0] + 5, rear[1] + 2];
  const hipB: [number, number] = [rear[0] - 2, rear[1] + 4];

  const visible = species === 'wolf' ? fur : darken(fur, 6);

  const limb = (a: [number, number], mid: [number, number], b: [number, number], width: number, color: RGBA): void => {
    const A = P(a);
    const B = P(mid);
    const C = P(b);
    canvas.capsule(A[0], A[1], B[0], B[1], width + 3, out);
    canvas.capsule(B[0], B[1], C[0], C[1], width + 3, out);
    canvas.capsule(A[0], A[1], B[0], B[1], width, color);
    canvas.capsule(B[0], B[1], C[0], C[1], width, color);
    canvas.circle(C[0], C[1], width * 0.75, darken(color, 14));
    canvas.circle(C[0] + 2, C[1] + 1, width * 0.38, darken(color, 36));
    // claws
    for (let i = -1; i <= 1; i++) {
      canvas.line(C[0] + 2, C[1] + 1, C[0] + 5 + i * 2, C[1] + 2 + i * 2, withAlpha(claw, 200), 1);
    }
  };

  // Tail, behind everything.
  const tailBase = P([rear[0] - style.bulk * 0.4, rear[1]]);
  const sway = Math.sin(pose.lean * 0.22) * 5;
  if (style.tail === 'bushy') {
    const t1: [number, number] = [tailBase[0] - 10, tailBase[1] - 9 + sway];
    const t2: [number, number] = [tailBase[0] - 20, tailBase[1] - 20 + sway];
    canvas.capsule(tailBase[0], tailBase[1], t1[0], t1[1], 8, out);
    canvas.capsule(t1[0], t1[1], t2[0], t2[1], 10, out);
    canvas.capsule(tailBase[0], tailBase[1], t1[0], t1[1], 5.5, furDark);
    canvas.capsule(t1[0], t1[1], t2[0], t2[1], 7, furDark);
    canvas.circle(t2[0], t2[1], 4.5, furLight);
  } else {
    canvas.circle(tailBase[0] - 3, tailBase[1] - 3, 5.5, out);
    canvas.circle(tailBase[0] - 3, tailBase[1] - 3, 3.8, furDark);
  }

  // Far-side legs first so the body overlaps them.
  limb(hipB, bendJoint(hipB, rearB, 5), rearB, style.leg, darken(fur, 42));
  limb(shoulderB, bendJoint(shoulderB, pawB, 4), pawB, style.leg, darken(fur, 38));

  // Spine.
  const F = P(front);
  const R = P(rear);
  canvas.capsule(R[0], R[1], F[0], F[1], style.bulk + 4, out);
  canvas.capsule(R[0], R[1], F[0], F[1], style.bulk, visible);
  canvas.circle(F[0], F[1], style.bulk * 0.6, visible);
  canvas.circle(R[0], R[1], style.bulk * 0.55, visible);
  const mid = P([(front[0] + rear[0]) / 2, (front[1] + rear[1]) / 2 + style.bulk * 0.42]);
  canvas.ellipse(mid[0], mid[1], 25, style.bulk * 0.42, withAlpha(furLight, species === 'bear' ? 90 : 55));

  // Fur along the back.
  const spineCount = species === 'wolf' ? 6 : 4;
  for (let i = 0; i < spineCount; i++) {
    const t = (i + 0.5) / spineCount;
    const bx = rear[0] + (front[0] - rear[0]) * t;
    const by = rear[1] + (front[1] - rear[1]) * t - style.bulk * 0.45;
    const height = (species === 'wolf' ? 5 : 4) + (i % 2);
    canvas.polygon([[bx - 4, by + 2], [bx - 1, by - height], [bx + 4, by + 1]], furDark);
  }

  // Near-side legs.
  limb(hipF, bendJoint(hipF, rearF, 5), rearF, style.leg, furDark);
  limb(shoulderF, bendJoint(shoulderF, pawF, 4), pawF, style.leg, visible);

  // Neck and head.
  const H = P(head);
  canvas.capsule(F[0], F[1], H[0], H[1], style.headR * 1.25 + 3, out);
  canvas.capsule(F[0], F[1], H[0], H[1], style.headR * 1.25, visible);
  canvas.circle(H[0], H[1], style.headR + 2, out);
  canvas.circle(H[0], H[1], style.headR, visible);

  if (style.ears === 'pointed') {
    canvas.polygon([[H[0] - 8, H[1] - 5], [H[0] - 11, H[1] - 22], [H[0] - 1, H[1] - 8]], out);
    canvas.polygon([[H[0] - 6, H[1] - 7], [H[0] - 8, H[1] - 18], [H[0] - 3, H[1] - 9]], furDark);
    canvas.polygon([[H[0], H[1] - 8], [H[0] + 3, H[1] - 19], [H[0] + 6, H[1] - 6]], out);
    canvas.polygon([[H[0] + 1, H[1] - 8], [H[0] + 3, H[1] - 16], [H[0] + 5, H[1] - 7]], fur);
  } else {
    canvas.circle(H[0] - 7, H[1] - 10, 6.5, out);
    canvas.circle(H[0] - 7, H[1] - 10, 5, furDark);
    canvas.circle(H[0] + 5, H[1] - 11, 6.5, out);
    canvas.circle(H[0] + 5, H[1] - 11, 5, visible);
  }

  // Snout.
  const S: [number, number] = [H[0] + style.snout + 2, H[1] + 4];
  canvas.capsule(H[0] + 1, H[1] + 2, S[0], S[1], style.headR * 0.66 + 2, out);
  canvas.capsule(H[0] + 1, H[1] + 2, S[0], S[1], style.headR * 0.66, species === 'wolf' ? furLight : visible);
  canvas.circle(S[0], S[1], 3.6, out);
  canvas.circle(S[0] - 0.5, S[1], 2.6, nose);
  // Jaw and fangs.
  canvas.line(H[0] + 4, H[1] + 8, S[0] - 1, S[1] + 3, darken(visible, 40), 1.5);
  if (species === 'wolf') {
    canvas.polygon([[S[0] - 4, S[1] + 2], [S[0] - 2, S[1] + 7], [S[0], S[1] + 2]], [244, 240, 228, 255]);
  }
  // Eye.
  canvas.ellipse(H[0] + 4, H[1] - 2, 2.8, 3.4, [248, 246, 240, 255]);
  canvas.circle(H[0] + 5, H[1] - 2, 1.8, nose);
  // Brow.
  canvas.rect(H[0] - 1, H[1] - 6, 8, 1.6, furDark);

  // Boxes from what was actually drawn.
  const xs = [
    rear[0] - style.bulk * 0.6, front[0] + style.bulk * 0.6,
    head[0] - style.headR, head[0] + style.snout + 6,
    pawF[0] + 6, pawB[0] + 4, rearF[0] + 4, rearB[0] + 2,
  ];
  const ys = [
    head[1] - style.headR - 2, front[1] - style.bulk * 0.55, rear[1] - style.bulk * 0.5,
    pawF[1] - 5, pawB[1] - 5, rearF[1] - 4, rearB[1] - 4,
  ];
  const hurt: PoseBox = [
    Math.max(-54, Math.min(...xs) - 2),
    Math.max(-130, Math.min(...ys) - 2),
    Math.min(54, Math.max(...xs)),
    Math.min(0, Math.max(pose.footF[1], pose.footB[1])),
  ];
  const attack: PoseBox[] = [];
  if (pose.attack) {
    attack.push([head[0] - 4, head[1] - 10, head[0] + style.snout + 16, head[1] + 10]);
    if (pawF[1] < -6) attack.push([pawF[0] - 6, pawF[1] - 10, pawF[0] + 22, pawF[1] + 6]);
    if (rearF[1] < -6) attack.push([rearF[0] - 6, rearF[1] - 10, rearF[0] + 22, rearF[1] + 6]);
  }
  return { hurt, attack };
}

/**
 * A bird monster (crow, harpy). Wings come from the arm poses, the legs from
 * the feet, and the beak carries the attacks - so a jab becomes a peck and a
 * roundhouse becomes a talon rake.
 */
function drawBird(canvas: Pix, p: FighterPaletteColors, pose: Pose, species: 'crow' | 'harpy'): DrawnBoxes {
  const AX = 56;
  const AY = 132;
  const style = BIRD_STYLE[species];
  const feather = hex(p.primary);
  const featherDark = hex(p.primaryDark);
  const featherLight = hex(p.secondary);
  const beak = hex(p.accent);
  const out = BEAST_OUT;
  const P = (v: [number, number]): [number, number] => [AX + v[0], AY + v[1]];

  const hip = pose.hip;
  const body: [number, number] = [hip[0] + 1, hip[1] - 8];
  const head: [number, number] = [
    body[0] + 7 + pose.lean * 0.22,
    body[1] - 21 - Math.max(0, pose.lean) * 0.08 + pose.headTilt * 0.3,
  ];
  const shoulder: [number, number] = [body[0] - 2, body[1] - 8];
  const hipJoint: [number, number] = [body[0] - 2, body[1] + style.bodyR * 0.7];

  const outlined = (points: [number, number][], color: RGBA): void => {
    canvas.polygon(points, out);
    canvas.polygon(insetPolygon(points), color);
  };

  const wing = (from: [number, number], tip: [number, number], color: RGBA): void => {
    const dx = tip[0] - from[0];
    const dy = tip[1] - from[1];
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    const A = P(from);
    const B = P([from[0] + dx * 0.5 + nx * 6, from[1] + dy * 0.5 + ny * 6]);
    const C = P(tip);
    const D = P([from[0] + dx * 0.42 - nx * 6, from[1] + dy * 0.42 - ny * 6]);
    outlined([A, B, C, D], color);
    for (let i = 0; i < 3; i++) {
      const t = 0.5 + i * 0.2;
      const bx = from[0] + dx * t;
      const by = from[1] + dy * t;
      const tipLen = 11 - i * 2.5;
      outlined([
        P([bx, by]),
        P([bx + ux * tipLen + nx * 2, by + uy * tipLen + ny * 2]),
        P([bx + ux * tipLen * 0.55 - nx * 3, by + uy * tipLen * 0.55 - ny * 3]),
      ], darken(color, 14));
    }
  };

  const leg = (joint: [number, number], foot: [number, number], color: RGBA): void => {
    const knee = bendJoint(joint, foot, 3);
    const J = P(joint);
    const K = P(knee);
    const Fp = P(foot);
    canvas.capsule(J[0], J[1], K[0], K[1], 5, out);
    canvas.capsule(K[0], K[1], Fp[0], Fp[1], 5, out);
    canvas.capsule(J[0], J[1], K[0], K[1], 3, color);
    canvas.capsule(K[0], K[1], Fp[0], Fp[1], 3, color);
    for (let i = -1; i <= 1; i++) {
      canvas.line(Fp[0], Fp[1], Fp[0] + 9 + i * 2, Fp[1] + 1 + i * 3, out, 3);
      canvas.line(Fp[0], Fp[1], Fp[0] + 9 + i * 2, Fp[1] + 1 + i * 3, beak, 1.4);
    }
  };

  // Tail fan, behind.
  const tailBase: [number, number] = [body[0] - style.bodyR * 0.7, body[1] + 3];
  for (let i = 0; i < 5; i++) {
    const spread = (i - 2) * 4;
    const tip: [number, number] = [
      tailBase[0] - style.tail,
      tailBase[1] + 4 + spread + Math.sin(pose.lean * 0.2 + i) * 2,
    ];
    const A = P(tailBase);
    const B = P(tip);
    canvas.capsule(A[0], A[1], B[0], B[1], 4, out);
    canvas.capsule(A[0], A[1], B[0], B[1], 2, i % 2 === 0 ? featherDark : feather);
  }

  // Far wing behind the body.
  wing(shoulder, pose.handB, darken(feather, 34));

  // Far leg.
  leg([hipJoint[0] - 2, hipJoint[1]], [pose.footB[0] - 4, pose.footB[1]], darken(feather, 30));

  // Body.
  const Bp = P(body);
  canvas.ellipse(Bp[0], Bp[1], style.bodyR + 2.5, style.bodyR + 4, out);
  canvas.ellipse(Bp[0], Bp[1], style.bodyR, style.bodyR + 1.5, feather);
  canvas.ellipse(Bp[0] + 2, Bp[1] + style.bodyR * 0.35, style.bodyR * 0.6, style.bodyR * 0.55, withAlpha(featherLight, 150));
  // Chest feathers.
  for (let i = 0; i < 3; i++) {
    canvas.ellipse(Bp[0] + 5, Bp[1] + 2 + i * 4, 3, 2, withAlpha(featherLight, 120 - i * 25));
  }

  // Near leg.
  leg(hipJoint, pose.footF, featherDark);

  // Near wing in front.
  wing(shoulder, pose.handF, feather);

  // Head.
  const H = P(head);
  canvas.circle(H[0], H[1], style.headR + 2.2, out);
  canvas.circle(H[0], H[1], style.headR, feather);
  if (style.crest) {
    const crest: [number, number][] = [
      [H[0] - 8, H[1] - 6],
      [H[0] - 14, H[1] - 22],
      [H[0] - 3, H[1] - 12],
    ];
    const crest2: [number, number][] = [
      [H[0] - 2, H[1] - 8],
      [H[0] - 2, H[1] - 24],
      [H[0] + 5, H[1] - 9],
    ];
    outlined(crest, featherDark);
    outlined(crest2, featherLight);
  } else {
    canvas.polygon([[H[0] - 3, H[1] - 6], [H[0] + 2, H[1] - 16], [H[0] + 6, H[1] - 5]], featherDark);
  }
  // Beak.
  const beakPoints: [number, number][] = [
    [H[0] + style.headR - 1, H[1] - 3],
    [H[0] + style.headR + 13, H[1] + 2],
    [H[0] + style.headR - 1, H[1] + 6],
  ];
  outlined(beakPoints, beak);
  canvas.line(H[0] + style.headR, H[1] + 1, H[0] + style.headR + 10, H[1] + 2, darken(beak, 50), 1);
  // Eye.
  canvas.ellipse(H[0] + 3, H[1] - 3, 2.6, 3.2, [248, 246, 240, 255]);
  canvas.circle(H[0] + 4, H[1] - 3, 1.7, hex(p.eyes));

  const xs = [
    body[0] - style.bodyR - 2, head[0] - style.headR,
    head[0] + style.headR + 13, pose.handF[0] + 8, pose.handB[0] + 6,
    pose.footF[0] + 10, pose.footB[0] + 6,
  ];
  const ys = [
    head[1] - style.headR - 4, pose.handF[1] - 8, pose.handB[1] - 6,
    pose.footF[1] - 4, pose.footB[1] - 4,
  ];
  const hurt: PoseBox = [
    Math.max(-54, Math.min(...xs) - 2),
    Math.max(-130, Math.min(...ys) - 2),
    Math.min(54, Math.max(...xs)),
    Math.min(0, Math.max(pose.footF[1], pose.footB[1])),
  ];
  const attack: PoseBox[] = [];
  if (pose.attack) {
    attack.push([head[0] + 2, head[1] - 6, head[0] + style.headR + 18, head[1] + 9]);
    if (pose.footF[1] < -6) attack.push([pose.footF[0] - 6, pose.footF[1] - 8, pose.footF[0] + 22, pose.footF[1] + 8]);
    if (pose.handF[1] < -40) attack.push([pose.handF[0] - 4, pose.handF[1] - 8, pose.handF[0] + 20, pose.handF[1] + 8]);
  }
  return { hurt, attack };
}

/* --------------------------- animal portraits --------------------------- */

function animalPortrait(species: AnimalSpecies, p: FighterPaletteColors): string {
  const canvas = new Pix(96, 96);
  const primary = hex(p.primary);
  const dark = hex(p.primaryDark);
  const accent = hex(p.accent);
  const light = hex(p.secondary);
  const eye = hex(p.eyes);
  const out = BEAST_OUT;
  canvas.vgradient(0, 0, 96, 96, darken(primary, 62), darken(primary, 88));
  for (let i = 0; i < 96; i += 4) {
    canvas.line(0, i, i, 0, withAlpha(accent, 34), 1);
    canvas.line(96 - i, 96, 96, 96 - i, withAlpha(accent, 16), 1);
  }
  if (species === 'wolf' || species === 'bear') {
    canvas.ellipse(48, 100, 38, 26, darken(primary, 18));
    canvas.ellipse(48, 102, 30, 17, light);
    canvas.rect(16, 82, 64, 5, darken(primary, 32));
    if (species === 'wolf') {
      // pointed ears
      canvas.polygon([[24, 40], [12, 4], [40, 26]], out);
      canvas.polygon([[26, 38], [17, 10], [38, 27]], dark);
      canvas.polygon([[72, 40], [84, 4], [56, 26]], out);
      canvas.polygon([[70, 38], [79, 10], [58, 27]], primary);
    } else {
      canvas.circle(26, 24, 11, out);
      canvas.circle(26, 24, 8, dark);
      canvas.circle(70, 24, 11, out);
      canvas.circle(70, 24, 8, primary);
    }
    canvas.circle(48, 46, 27, out);
    canvas.circle(48, 46, 24, primary);
    // muzzle
    canvas.ellipse(48, 62, 17, 13, light);
    canvas.ellipse(48, 66, 12, 8, darken(light, 18));
    canvas.ellipse(48, 55, 6, 4.5, out);
    canvas.ellipse(47, 54, 3, 2, [70, 60, 66, 255]);
    // eyes
    for (const side of [-1, 1]) {
      canvas.ellipse(48 + side * 10, 42, 5, 5.5, [250, 249, 245, 255]);
      canvas.circle(48 + side * 10 + (side > 0 ? 1 : -1), 43, 3, eye);
      canvas.circle(48 + side * 10 + (side > 0 ? 0 : -2), 41.5, 1, [255, 255, 255, 255]);
      canvas.polygon([
        [48 + side * 4, 34], [48 + side * 16, 32], [48 + side * 15, 37],
      ], dark);
    }
    // brow fur
    canvas.polygon([[26, 30], [36, 22], [46, 30]], darken(primary, 12));
    canvas.polygon([[70, 30], [60, 22], [50, 30]], darken(primary, 12));
  } else {
    // Bird bust.
    canvas.ellipse(48, 104, 34, 20, primary);
    canvas.ellipse(48, 106, 26, 13, light);
    // tail hint
    canvas.polygon([[40, 92], [18, 96], [36, 84]], dark);
    // head
    canvas.circle(46, 42, 26, out);
    canvas.circle(46, 42, 23, primary);
    if (species === 'harpy') {
      canvas.polygon([[32, 24], [22, 2], [42, 16]], out);
      canvas.polygon([[34, 23], [26, 7], [42, 17]], dark);
      canvas.polygon([[44, 20], [46, 0], [54, 18]], out);
      canvas.polygon([[45, 19], [47, 5], [52, 18]], accent);
    } else {
      canvas.polygon([[36, 22], [30, 8], [44, 16]], dark);
    }
    // beak
    canvas.polygon([[66, 36], [92, 44], [66, 54]], out);
    canvas.polygon([[66, 39], [87, 44], [66, 50]], accent);
    canvas.line(66, 45, 84, 44, darken(accent, 60), 1);
    // eye
    canvas.ellipse(54, 34, 5, 5.5, [250, 249, 245, 255]);
    canvas.circle(55, 35, 3, eye);
    canvas.circle(54, 33.5, 1, [255, 255, 255, 255]);
    // cheek feathers
    canvas.polygon([[28, 46], [16, 54], [32, 58]], dark);
  }
  return canvas.toDataUrl();
}

/* ----------------------------- animation specs -------------------------- */

interface FrameSpec {
  id: string;
  pose: Pose;
  ticks: number;
}

function frameSet(prefix: string, poses: Pose[], ticks: number | number[]): FrameSpec[] {
  return poses.map((p, i) => ({
    id: `${prefix}_${i}`,
    pose: p,
    ticks: Array.isArray(ticks) ? ticks[i] ?? ticks[ticks.length - 1] : ticks,
  }));
}

function buildSpritesAndAnimations(p: FighterPaletteColors, species?: AnimalSpecies): { sprites: Record<string, FighterSprite>; animations: FighterAnimation[] } {
  const sprites: Record<string, FighterSprite> = {};
  const animations: FighterAnimation[] = [];
  let spriteIndex = 0;

  const addAnim = (id: number, name: string, poses: Pose[], ticks: number | number[], loopStart = -1) => {
    const frames: AnimFrame[] = [];
    for (const pose of poses) {
      const key = `0,${spriteIndex++}`;
      const canvas = new Pix(112, 144);
      const boxes = drawFighter(canvas, p, pose, species);
      sprites[key] = { src: canvas.toDataUrl(), w: 112, h: 144, ax: 56, ay: 132 };
      frames.push({
        sprite: key,
        offsetX: 0,
        offsetY: 0,
        ticks: Array.isArray(ticks) ? ticks[frames.length] ?? ticks[ticks.length - 1] : ticks,
        flipH: false,
        flipV: false,
        blend: 'normal',
        scaleX: 1,
        scaleY: 1,
        alpha: 255,
        clsn1: boxes.attack.map(toBox),
        clsn2: [toBox(boxes.hurt)],
      });
    }
    animations.push({ id, name, frames, loopStart });
  };

  // 0 idle
  addAnim(0, 'Idle', [standPose(0, 0), standPose(1, -1), standPose(0, 0), standPose(-1, 1)], [10, 9, 10, 9], 0);
  // 20/21 walk
  addAnim(20, 'Walk Forward', walkPoses(1), 7, 0);
  addAnim(21, 'Walk Backward', walkPoses(-1), 7, 0);
  // 10 crouch
  addAnim(10, 'Crouch', [crouchPose(0), crouchPose(1), crouchPose(0)], [8, 8, 8], 0);
  // 40 jump
  addAnim(40, 'Jump Start', [
    pose({ hip: [0, -40], lean: 6, footF: [10, -3], footB: [-12, -3], handF: [14, -75], handB: [2, -70] }),
    pose({ hip: [0, -48], lean: 10, footF: [8, -16], footB: [-10, -20], handF: [18, -80], handB: [-2, -76], hurt: [-20, -108, 20, -10] }),
  ], [3, 4]);
  addAnim(41, 'Jump', [
    pose({ hip: [0, -47], lean: 4, footF: [8, -18], footB: [-10, -24], handF: [20, -78], handB: [-4, -74], hurt: [-20, -106, 20, -10] }),
    pose({ hip: [0, -47], lean: 0, footF: [12, -13], footB: [-6, -20], handF: [16, -76], handB: [-6, -70], hurt: [-20, -106, 20, -10] }),
  ], [8, 8], 0);
  addAnim(50, 'Land', [
    pose({ hip: [0, -34], lean: 18, headTilt: -8, footF: [18, 0], footB: [-15, 0], handF: [12, -58], handB: [-4, -54], kneeBend: 10, hurt: [-22, -80, 22, -2] }),
  ], 5);
  // 100 jab
  addAnim(100, 'Jab', [attackPose('jab', 'start'), attackPose('jab', 'hit'), attackPose('jab', 'recover')], [6, 4, 8]);
  addAnim(200, 'Straight', [attackPose('strong', 'start'), attackPose('strong', 'hit'), attackPose('strong', 'recover')], [8, 5, 13]);
  addAnim(300, 'Low Kick', [attackPose('lowkick', 'start'), attackPose('lowkick', 'hit'), attackPose('lowkick', 'recover')], [6, 4, 10]);
  addAnim(400, 'Roundhouse', [attackPose('roundhouse', 'start'), attackPose('roundhouse', 'hit'), attackPose('roundhouse', 'recover')], [10, 5, 16]);
  addAnim(1000, 'Fireball', [attackPose('fireball', 'start'), attackPose('fireball', 'hit'), attackPose('fireball', 'recover')], [9, 6, 14]);
  addAnim(1100, 'Rising Star', [attackPose('uppercut', 'start'), attackPose('uppercut', 'hit'), attackPose('uppercut', 'recover')], [6, 6, 18]);
  // 120 guard
  addAnim(120, 'Guard', [
    pose({ hip: [0, -42], lean: -4, headTilt: 2, handF: [13, -79], handB: [20, -70], footF: [11, 0], footB: [-15, 0], elbowBend: 6 }),
    pose({ hip: [0, -41], lean: -2, headTilt: 2, handF: [12, -78], handB: [19, -69], footF: [11, 0], footB: [-15, 0], elbowBend: 6 }),
  ], [4, 4], 0);
  // 130 crouch guard
  addAnim(130, 'Crouch Guard', [
    pose({ hip: [0, -31], lean: 10, headTilt: -4, footF: [15, 0], footB: [-14, 0], handF: [12, -66], handB: [18, -56], kneeBend: 9, hurt: [-21, -76, 21, -2] }),
  ], 4, 0);
  // 140 air guard
  addAnim(140, 'Air Guard', [
    pose({ hip: [0, -47], lean: -2, footF: [10, -16], footB: [-8, -20], handF: [12, -79], handB: [18, -70], hurt: [-21, -100, 21, -10] }),
  ], 4, 0);
  // hit
  addAnim(5000, 'Hit', [hitPose(false)], 6);
  addAnim(5010, 'Air Hit', [hitPose(true)], 6);
  addAnim(5100, 'Knockdown', [downPose()], 10);
  addAnim(5110, 'Down', [downPose()], 10);
  addAnim(5120, 'Get Up', [downPose(), getupPose(), crouchPose(0)], [4, 8, 8]);
  addAnim(5900, 'Taunt', [
    pose({ hip: [0, -44], lean: 4, handF: [30, -80], handB: [4, -68] }),
    pose({ hip: [0, -44], lean: 2, handF: [44, -78], handB: [4, -68] }),
  ], [10, 10]);
  // 150 victory
  addAnim(150, 'Victory', [victoryPose(0), victoryPose(1)], [24, 24], 0);
  // 1000's projectile helper animation 1010
  addAnim(1010, 'Fireball Orb', [], 1); // replaced below with a drawn orb
  // Replace empty fireball animation with generated orb sprites
  const fireballAnim = animations.find((a) => a.id === 1010)!;
  const orbColors: RGBA[] = [hex('#ffe39a'), hex(p.accent), hex('#e86a2a')];
  for (let i = 0; i < 3; i++) {
    const orb = new Pix(40, 40);
    const r = 8 + i;
    orb.circle(20, 20, r + 5, withAlpha(orbColors[1], 30));
    orb.circle(20, 20, r + 2, withAlpha(orbColors[1], 80));
    orb.circle(20, 20, r, orbColors[2]);
    orb.circle(18, 18, r * 0.55, orbColors[1]);
    orb.circle(17, 17, r * 0.3, orbColors[0]);
    // trail
    for (let t = 0; t < 5; t++) orb.circle(8 - t * 3, 20 + Math.sin(t + i) * 3, 3 + (5 - t) * 1.2, withAlpha(orbColors[2], 50 - t * 8));
    const key = `0,${spriteIndex++}`;
    sprites[key] = { src: orb.toDataUrl(), w: 40, h: 40, ax: 20, ay: 20 };
    fireballAnim.frames.push({
      sprite: key, offsetX: 0, offsetY: 0, ticks: 4, flipH: false, flipV: false,
      blend: 'add', scaleX: 1.3, scaleY: 1.3, alpha: 255, clsn1: [], clsn2: [],
    });
  }
  fireballAnim.loopStart = 0;

  return { sprites, animations };
}

/* ------------------------------- states --------------------------------- */

function animEndController(nextState: number, minTime = 0): StateController[] {
  return [
    {
      type: 'ChangeState',
      params: [{ key: 'value', value: String(nextState) }],
      triggerAll: [],
      triggers: [`time >= ${minTime}`, 'animtime = 0', 'time > 0'],
    },
  ];
}

function attackState(id: number, anim: number, endTime: number, extra: StateController[]): FighterState {
  return {
    id,
    name: 'Native Attack',
    type: 'S',
    moveType: 'A',
    physics: 'S',
    anim,
    ctrl: false,
    controllers: [
      ...extra,
      {
        type: 'ChangeState',
        params: [{ key: 'value', value: '0' }],
        triggerAll: [],
        triggers: [`time >= ${endTime}`],
      },
    ],
  };
}

function hitDef(params: Record<string, string>): StateController {
  return {
    type: 'HitDef',
    params: Object.entries(params).map(([key, value]) => ({ key, value })),
    triggerAll: [],
    triggers: [],
  };
}

function hitDefAt(params: Record<string, string>, time: number): StateController {
  const controller = hitDef(params);
  controller.triggers = [`time = ${time}`];
  return controller;
}

export function buildNativeStates(archetype: NativeFighterOptions['archetype'] = 'brawler'): FighterState[] {
  const damageScale = archetype === 'brute' ? 1.25 : archetype === 'duelist' ? 0.9 : 1;
  const speedScale = archetype === 'brute' ? 0.85 : archetype === 'duelist' ? 1.15 : 1;
  const dmg = (base: number) => String(Math.round(base * damageScale));
  const dmg2 = (base: number) => String(Math.round(base * 0.2 * damageScale));

  const states: FighterState[] = [];

  // Authored basic movement states. Vitality values drive the engine.
  states.push({
    id: 0, name: 'Stand', type: 'S', moveType: 'I', physics: 'S', anim: 0, ctrl: true,
    controllers: [],
  });
  states.push({
    id: 20, name: 'Walk', type: 'S', moveType: 'I', physics: 'S', anim: 20, ctrl: true,
    controllers: [],
  });
  states.push({
    id: 21, name: 'Walk Back', type: 'S', moveType: 'I', physics: 'S', anim: 21, ctrl: true,
    controllers: [],
  });
  states.push({
    id: 10, name: 'Crouch', type: 'C', moveType: 'I', physics: 'S', anim: 10, ctrl: true,
    controllers: [],
  });
  states.push({
    id: 40, name: 'Jump', type: 'A', moveType: 'I', physics: 'A', anim: 40, ctrl: false,
    controllers: [],
  });
  states.push({
    id: 41, name: 'Air', type: 'A', moveType: 'I', physics: 'A', anim: 41, ctrl: false,
    controllers: [],
  });
  states.push({
    id: 50, name: 'Land', type: 'S', moveType: 'I', physics: 'S', anim: 50, ctrl: false,
    controllers: [],
  });

  // Normals
  states.push(attackState(100, 100, 20, [
    hitDefAt({
      attr: 'S, NA', guardflag: 'MA', damage: `${dmg(24)}, ${dmg2(24)}`, pausetime: '4, 4',
      'ground.type': 'High', 'ground.hittime': '14', 'ground.velocity': `${-2.2 * speedScale}, 0`,
      'air.velocity': '-2.5, -3.4', 'guard.velocity': '-3, 0', yaccel: '0.44',
      getpower: '14, 7', givepower: '7, 4', sparkno: '0', hitsound: '0',
    }, 5),
  ]));
  states.push(attackState(200, 200, 26, [
    hitDefAt({ attr: 'S, NA', guardflag: 'MA', damage: `${dmg(44)}, ${dmg2(44)}`, pausetime: '8, 8', 'ground.type': 'High', 'ground.hittime': '20', 'ground.velocity': `${-3.4 * speedScale}, 0`, 'air.velocity': '-4.2, -4.2', 'guard.velocity': '-4, 0', yaccel: '0.44', getpower: '24, 12', givepower: '11, 6', sparkno: '0', hitsound: '0' }, 8),
  ]));
  states.push(attackState(300, 300, 20, [
    hitDefAt({ attr: 'C, NA', guardflag: 'MA', damage: `${dmg(26)}, ${dmg2(26)}`, pausetime: '4, 4', 'ground.type': 'Low', 'ground.hittime': '16', 'ground.velocity': `${-2.6 * speedScale}, 0`, 'air.velocity': '-2.4, -3.6', 'guard.velocity': '-3, 0', yaccel: '0.44', getpower: '14, 7', givepower: '7, 4', sparkno: '0', hitsound: '0' }, 6),
  ]));
  states.push(attackState(400, 400, 32, [
    hitDefAt({ attr: 'S, NA', guardflag: 'HA', damage: `${dmg(52)}, ${dmg2(52)}`, pausetime: '9, 9', 'ground.type': 'High', 'ground.hittime': '24', 'ground.velocity': `${-4.4 * speedScale}, -1`, 'air.velocity': '-5.2, -5', 'guard.velocity': '-4.5, 0', yaccel: '0.44', getpower: '28, 14', givepower: '12, 6', sparkno: '0', hitsound: '0', fall: '1', 'fall.recover': '1', 'fall.recovertime': '40' }, 10),
  ]));
  // Fireball
  states.push({
    id: 1000, name: 'Native Special', type: 'S', moveType: 'A', physics: 'S', anim: 1000, ctrl: false,
    controllers: [
      {
        type: 'Projectile',
        params: [
          { key: 'projanim', value: '1010' },
          { key: 'projscale', value: '1.1' },
          { key: 'velocity', value: `${5.2 * speedScale}, 0` },
          { key: 'damage', value: `${dmg(36)}, ${dmg2(36)}` },
          { key: 'pausetime', value: '6, 6' },
          { key: 'guardflag', value: 'MA' },
          { key: 'hittime', value: '18' },
          { key: 'guard_velocity', value: '-3, 0' },
          { key: 'ground_velocity', value: '-3, -2' },
          { key: 'air_velocity', value: '-3.5, -3' },
          { key: 'getpower', value: '18, 9' },
          { key: 'givepower', value: '8, 4' },
          { key: 'attr', value: 'S, SP' },
          { key: 'sparkno', value: '0' },
        ],
        triggerAll: [],
        triggers: ['time = 9'],
      },
      { type: 'ChangeState', params: [{ key: 'value', value: '0' }], triggerAll: [], triggers: ['time >= 30'] },
    ],
  });
  // Uppercut
  states.push({
    id: 1100, name: 'Native Special', type: 'S', moveType: 'A', physics: 'A', anim: 1100, ctrl: false,
    controllers: [
      { type: 'PowerAdd', params: [{ key: 'value', value: '-500' }], triggerAll: [], triggers: ['time = 0'] },
      { type: 'VelSet', params: [{ key: 'x', value: String(3.2 * speedScale) }, { key: 'y', value: '-7.8' }], triggerAll: [], triggers: ['time = 5'] },
      hitDefAt({ attr: 'S, NA', guardflag: 'MA', damage: `${dmg(58)}, ${dmg2(58)}`, pausetime: '8, 8', 'ground.type': 'High', 'ground.hittime': '22', 'ground.velocity': `${-3.6 * speedScale}, -2`, 'air.velocity': '-4.6, -5', 'guard.velocity': '-4, 0', yaccel: '0.44', getpower: '26, 13', givepower: '12, 6', sparkno: '0', hitsound: '0', fall: '1', 'fall.recover': '0' }, 5),
      { type: 'ChangeState', params: [{ key: 'value', value: '41' }], triggerAll: [], triggers: ['time >= 34', 'statetype = A'] },
      { type: 'ChangeState', params: [{ key: 'value', value: '0' }], triggerAll: [], triggers: ['time >= 34'] },
    ],
  });

  // Hit and guard placeholder states (engine common states will fill if missing)
  states.push({ id: 120, name: 'Guard', type: 'S', moveType: 'I', physics: 'S', anim: 120, ctrl: false, controllers: [] });
  states.push({ id: 130, name: 'Crouch Guard', type: 'C', moveType: 'I', physics: 'S', anim: 130, ctrl: false, controllers: [] });
  states.push({ id: 140, name: 'Air Guard', type: 'A', moveType: 'I', physics: 'A', anim: 140, ctrl: false, controllers: [] });
  states.push({ id: 5000, name: 'Hit', type: 'S', moveType: 'H', physics: 'S', anim: 5000, ctrl: false, controllers: [] });
  states.push({ id: 5010, name: 'Air Hit', type: 'A', moveType: 'H', physics: 'A', anim: 5010, ctrl: false, controllers: [] });
  states.push({ id: 5100, name: 'Knockdown', type: 'L', moveType: 'H', physics: 'N', anim: 5100, ctrl: false, controllers: [] });
  states.push({ id: 5120, name: 'Get Up', type: 'L', moveType: 'I', physics: 'N', anim: 5120, ctrl: false, controllers: [] });
  states.push({ id: 150, name: 'Victory', type: 'S', moveType: 'I', physics: 'S', anim: 150, ctrl: false, controllers: [] });

  // State -1: command routing
  states.push({
    id: -1, name: 'Commands', type: 'S', moveType: 'I', physics: 'N', anim: 0, ctrl: false,
    controllers: [
      cmd('Jab', 100, ['ctrl', 'statetype != A']),
      cmd('Strong', 200, ['ctrl', 'statetype != A']),
      cmd('Low Kick', 300, ['ctrl', 'statetype != A']),
      cmd('Roundhouse', 400, ['ctrl', 'statetype != A']),
      cmd('Fireball', 1000, ['ctrl', 'statetype != A']),
      { ...cmd('Rising Star', 1100, ['ctrl', 'statetype != A']), triggerAll: ['power >= 500'] },
    ],
  });

  return states;
}

function cmd(command: string, state: number, triggers: string[]): StateController {
  return {
    type: 'ChangeState',
    params: [{ key: 'value', value: String(state) }],
    triggerAll: triggers,
    triggers: [`command = "${command}"`],
  };
}

export function buildNativeCommands(): FighterCommand[] {
  return [
    { name: 'Jab', motion: 'x', time: 1, bufferTime: 1 },
    { name: 'Strong', motion: 'y', time: 1, bufferTime: 1 },
    { name: 'Low Kick', motion: 'a', time: 1, bufferTime: 1 },
    { name: 'Roundhouse', motion: 'b', time: 1, bufferTime: 1 },
    { name: 'Fireball', motion: 'D, DF, F, x', time: 20, bufferTime: 20 },
    { name: 'Rising Star', motion: 'F, D, DF, x', time: 20, bufferTime: 20 },
    // Synonyms so a few familiar motions also work
    { name: 'Fireball', motion: 'D, DF, F, y', time: 20, bufferTime: 20 },
    { name: 'Rising Star', motion: 'F, D, DF, y', time: 20, bufferTime: 20 },
  ];
}

export const DEFAULT_FIGHTER_STATS: FighterStats = {
  life: 1000,
  attack: 100,
  defence: 100,
  walkFwd: 2.5,
  walkBack: 2.1,
  runFwd: 4.8,
  jumpNeutral: 7.8,
  jumpBack: 7.6,
  jumpFwd: 8.0,
  yaccel: 0.44,
  standFriction: 0.85,
  crouchFriction: 0.82,
  airgethitground: 0.6,
  airgethitair: 0.6,
  lieDownTime: 45,
  koEchoTime: 45,
  airjuggle: 15,
};

export function makeFighterStats(overrides?: Partial<FighterStats>): FighterStats {
  return { ...DEFAULT_FIGHTER_STATS, ...(overrides ?? {}) };
}

const spriteCache = new Map<string, { sprites: Record<string, FighterSprite>; animations: FighterAnimation[] }>();
const portraitCache = new Map<string, string>();

export function createNativeFighter(options: NativeFighterOptions): Fighter {
  const paletteColors = typeof options.palette === 'string'
    ? FIGHTER_PALETTES[options.palette] ?? FIGHTER_PALETTES.azure
    : options.palette ?? FIGHTER_PALETTES.azure;
  const species = options.species;
  const artKey = `${Object.values(paletteColors).join('|')}|${species ?? 'humanoid'}`;
  let cachedArt = spriteCache.get(artKey);
  if (!cachedArt) {
    cachedArt = buildSpritesAndAnimations(paletteColors, species);
    spriteCache.set(artKey, cachedArt);
  }
  const { sprites, animations } = cachedArt;
  const id = options.id ?? uid('fighter');
  const portraitKey = `${artKey}|${options.name}`;
  let portrait = portraitCache.get(portraitKey);
  if (!portrait) {
    portrait = species
      ? animalPortrait(species, paletteColors)
      : getFighterPortrait({
        primary: paletteColors.primary,
        skin: paletteColors.skin,
        hair: paletteColors.hair,
        accent: paletteColors.accent,
        name: options.name,
      });
    portraitCache.set(portraitKey, portrait);
  }
  const now = new Date().toISOString();
  return {
    id,
    name: options.name,
    displayName: options.displayName ?? options.name,
    author: options.author ?? 'RPG Fighting Game Maker',
    description: options.description ?? 'A native fighter built in the Fighter Workshop.',
    source: 'native',
    species,
    sprites,
    animations,
    states: buildNativeStates(options.archetype),
    commands: buildNativeCommands(),
    stats: makeFighterStats(options.stats),
    palette: [paletteColors.primary, paletteColors.primaryDark, paletteColors.accent, paletteColors.skin, paletteColors.hair],
    portrait,
    scale: 0.92,
    ai: {
      aggression: 0.55,
      comboChance: 0.5,
      blockChance: 0.35,
      jumpChance: 0.25,
      preferredRange: 56,
      reactionFrames: 10,
      ...(options.ai ?? {}),
    },
    constants: {
      'data.life': options.stats?.life ?? 1000,
      'data.attack': options.stats?.attack ?? 100,
      'data.defence': options.stats?.defence ?? 100,
      'data.walk.fwd': options.stats?.walkFwd ?? 2.5,
      'data.walk.back': options.stats?.walkBack ?? 2.1,
      'data.jump.neutral': options.stats?.jumpNeutral ?? 7.8,
      'data.yaccel': options.stats?.yaccel ?? 0.44,
      'data.airjuggle': 15,
      pi: Math.PI,
    },
    warnings: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function defaultAI(): FighterAI {
  return {
    aggression: 0.55,
    comboChance: 0.5,
    blockChance: 0.35,
    jumpChance: 0.25,
    preferredRange: 56,
    reactionFrames: 10,
  };
}
