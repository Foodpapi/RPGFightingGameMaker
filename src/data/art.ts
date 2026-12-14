import { Pix, RGBA, hex, darken, lighten, blendColors, noise2, withAlpha } from './png';
import { hashString, seededRandom } from '../util';

/* =========================================================================
   Procedural built-in art. Everything is generated locally as PNG data URLs
   so the app ships with a complete, legally clean demo game.
   ========================================================================= */

export interface Palette {
  skin: string;
  skinDark: string;
  hair: string;
  hairDark: string;
  primary: string;
  primaryDark: string;
  secondary: string;
  accent: string;
  boots: string;
  eyes: string;
  cape?: string;
  metal?: string;
}

export interface BuiltinCharacter {
  id: string;
  name: string;
  palette: Palette;
  style: 'hero' | 'mage' | 'knight' | 'cleric' | 'rogue' | 'villager' | 'merchant' | 'guard' | 'elder' | 'child' | 'princess' | 'ninja';
}

export const BUILTIN_CHARACTERS: BuiltinCharacter[] = [
  {
    id: 'hero', name: 'Ari', style: 'hero',
    palette: { skin: '#f1c27d', skinDark: '#c98f57', hair: '#7b4a2e', hairDark: '#4c2f1f', primary: '#3b6fd4', primaryDark: '#24478f', secondary: '#e8ecf5', accent: '#f0a23a', boots: '#5a3b24', eyes: '#1d3557', cape: '#d94848', metal: '#c9d4e2' },
  },
  {
    id: 'mage', name: 'Mira', style: 'mage',
    palette: { skin: '#f3d3b0', skinDark: '#c99a72', hair: '#e3c27a', hairDark: '#a3813f', primary: '#7b4fc9', primaryDark: '#4f2f8a', secondary: '#eadbff', accent: '#5de0d0', boots: '#3a2a52', eyes: '#3b1e64', cape: '#4f2f8a', metal: '#c9b7ff' },
  },
  {
    id: 'knight', name: 'Sir Cade', style: 'knight',
    palette: { skin: '#e8b98a', skinDark: '#b58258', hair: '#3a2a20', hairDark: '#221812', primary: '#9aa7b8', primaryDark: '#5c697b', secondary: '#3f4b5c', accent: '#d8b45a', boots: '#333b47', eyes: '#1c2733', cape: '#2f5d8f', metal: '#d8e2ee' },
  },
  {
    id: 'cleric', name: 'Sera', style: 'cleric',
    palette: { skin: '#f6d7b6', skinDark: '#d0a078', hair: '#d9d2c0', hairDark: '#9b937f', primary: '#f2f4f7', primaryDark: '#b9c2cf', secondary: '#cfe0f5', accent: '#e8c75a', boots: '#8b7b62', eyes: '#4a6d8c', metal: '#e6eef8' },
  },
  {
    id: 'rogue', name: 'Fenn', style: 'rogue',
    palette: { skin: '#d9a772', skinDark: '#a87847', hair: '#262024', hairDark: '#151215', primary: '#2f4f3a', primaryDark: '#1f3527', secondary: '#1e2a22', accent: '#d8a843', boots: '#221b16', eyes: '#0f1a14', cape: '#253d2e', metal: '#bfc7cc' },
  },
  {
    id: 'villager', name: 'Villager', style: 'villager',
    palette: { skin: '#eec394', skinDark: '#c79465', hair: '#9a6b3f', hairDark: '#6b4628', primary: '#b47b45', primaryDark: '#83542c', secondary: '#e8dcc6', accent: '#7c9a5a', boots: '#4c3624', eyes: '#2b2016', cape: '#c7b08a', metal: '#b9b9b9' },
  },
  {
    id: 'merchant', name: 'Merchant', style: 'merchant',
    palette: { skin: '#e0b184', skinDark: '#b07f54', hair: '#4d3a2a', hairDark: '#2f2319', primary: '#7d3f3f', primaryDark: '#542a2a', secondary: '#e8d8b8', accent: '#e0b64e', boots: '#3a2b1e', eyes: '#2a1c12', metal: '#c9c2b0' },
  },
  {
    id: 'guard', name: 'Guard', style: 'guard',
    palette: { skin: '#e5b283', skinDark: '#b27d51', hair: '#4a3929', hairDark: '#2c2117', primary: '#5f7288', primaryDark: '#3e4d5e', secondary: '#dfe5ec', accent: '#b34a3d', boots: '#2f333a', eyes: '#22303d', metal: '#cfd8e3' },
  },
  {
    id: 'elder', name: 'Elder', style: 'elder',
    palette: { skin: '#e6c2a0', skinDark: '#b88f6b', hair: '#d9d5cc', hairDark: '#a29c92', primary: '#596b58', primaryDark: '#3b493a', secondary: '#d8d2c0', accent: '#c8a45a', boots: '#43372a', eyes: '#33402f', metal: '#c0c0b8' },
  },
  {
    id: 'child', name: 'Child', style: 'child',
    palette: { skin: '#f7d1a6', skinDark: '#d0a074', hair: '#d0a04e', hairDark: '#9a7030', primary: '#d9834d', primaryDark: '#a85c2e', secondary: '#f4edda', accent: '#5a8fbd', boots: '#54381f', eyes: '#2f2015', metal: '#c3c3c3' },
  },
  {
    id: 'princess', name: 'Princess', style: 'princess',
    palette: { skin: '#f8d7b6', skinDark: '#d2a47c', hair: '#e8cf8c', hairDark: '#b3944a', primary: '#d86a8f', primaryDark: '#a04064', secondary: '#f6e8f0', accent: '#f0c95a', boots: '#8f4666', eyes: '#3d2a4c', metal: '#e8d9a0' },
  },
  {
    id: 'ninja', name: 'Ninja', style: 'ninja',
    palette: { skin: '#d8a477', skinDark: '#a67348', hair: '#151a1f', hairDark: '#0a0d10', primary: '#23303f', primaryDark: '#141c25', secondary: '#303d4c', accent: '#c8443d', boots: '#10151b', eyes: '#e0e6ee', metal: '#8e99a6' },
  },
];

export const BUILTIN_CHARACTER_MAP = new Map(BUILTIN_CHARACTERS.map((c) => [c.id, c]));

/* --------------------------- low-level helpers -------------------------- */

function palColor(p: Palette, key: keyof Palette, fallback = '#888888'): RGBA {
  return hex(p[key] ?? fallback);
}

function outlineFor(c: RGBA): RGBA {
  return [Math.floor(c[0] * 0.22), Math.floor(c[1] * 0.22), Math.floor(c[2] * 0.24), 255];
}

function drawEye(p: Pix, x: number, y: number, color: RGBA, radius = 1) {
  p.circle(x, y, radius, color);
  p.set(x - Math.max(1, radius), y - 1, [255, 255, 255, 200]);
}

/* --------------------------- field characters --------------------------- */

export interface FieldCharacter {
  id: string;
  src: string;
  frameW: number;
  frameH: number;
  columns: number;
  rows: number;
  /** row order for directions */
  directions: (2 | 4 | 6 | 8)[];
}

const fieldCache = new Map<string, FieldCharacter>();

export function getFieldCharacter(characterId: string): FieldCharacter {
  const id = BUILTIN_CHARACTER_MAP.has(characterId) ? characterId : 'villager';
  const cached = fieldCache.get(id);
  if (cached) return cached;
  const def = BUILTIN_CHARACTER_MAP.get(id)!;
  const frame = 48;
  const sheet = new Pix(frame * 3, frame * 4);
  for (let dirIndex = 0; dirIndex < 4; dirIndex++) {
    const dir = ([2, 4, 6, 8] as const)[dirIndex];
    for (let pattern = 0; pattern < 3; pattern++) {
      drawFieldFrame(sheet, pattern * frame, dirIndex * frame, frame, def, dir, pattern);
    }
  }
  const result: FieldCharacter = {
    id,
    src: sheet.toDataUrl(),
    frameW: frame,
    frameH: frame,
    columns: 3,
    rows: 4,
    directions: [2, 4, 6, 8],
  };
  fieldCache.set(id, result);
  return result;
}

function drawFieldFrame(canvas: Pix, ox: number, oy: number, size: number, def: BuiltinCharacter, dir: 2 | 4 | 6 | 8, pattern: number) {
  const p = def.palette;
  const cx = ox + size / 2;
  const feetY = oy + size - 3;
  const bob = pattern === 1 ? -1 : 0;
  const step = pattern === 1 ? 2 : pattern === 2 ? -2 : 0;
  const side = dir === 4 || dir === 6;
  const facing = dir === 4 ? -1 : 1;
  const back = dir === 8;
  const skin = palColor(p, 'skin');
  const skinD = palColor(p, 'skinDark');
  const hair = palColor(p, 'hair');
  const hairD = palColor(p, 'hairDark');
  const primary = palColor(p, 'primary');
  const primaryD = palColor(p, 'primaryDark');
  const secondary = palColor(p, 'secondary');
  const accent = palColor(p, 'accent');
  const boots = palColor(p, 'boots');
  const out = outlineFor(primary);

  const headY = oy + 13 + bob;
  const bodyTop = oy + 19 + bob;
  const bodyBottom = oy + 35 + bob;

  // shadow
  canvas.ellipse(cx, feetY + 1, 10, 2, [0, 0, 0, 55]);

  if (def.style === 'knight' || def.style === 'guard') {
    // cape
    const capeX = dir === 4 ? cx + 5 : dir === 6 ? cx - 5 : cx;
    canvas.polygon([
      [capeX - 7, bodyTop + 1],
      [capeX + 7, bodyTop + 1],
      [capeX + 6, oy + 40],
      [capeX - 6, oy + 40],
    ], palColor(p, 'cape', '#334')); 
  }

  // legs
  const legW = 4;
  const leftX = cx - 4 + (side ? 0 : 0);
  const rightX = cx + 4;
  const leftFootY = feetY - Math.max(0, step);
  const rightFootY = feetY - Math.max(0, -step);
  canvas.capsule(leftX, bodyBottom, leftX, leftFootY - 2, legW + 1, primaryD, out);
  canvas.capsule(rightX, bodyBottom, rightX, rightFootY - 2, legW + 1, primaryD, out);
  canvas.rect(leftX - 2, leftFootY - 3, 5, 3, boots);
  canvas.rect(rightX - 2, rightFootY - 3, 5, 3, boots);

  // body / outfit
  canvas.capsule(cx, bodyTop, cx, bodyBottom, 12, primary, out);
  canvas.rect(cx - 6, bodyBottom - 4, 12, 3, darken(primary, 24));
  canvas.rect(cx - 6, bodyTop + 6, 12, 2, accent);
  if (def.style === 'mage' || def.style === 'cleric') {
    canvas.polygon([
      [cx - 6, bodyBottom - 2],
      [cx + 6, bodyBottom - 2],
      [cx + 8, oy + 41],
      [cx - 8, oy + 41],
    ], primary);
    canvas.line(cx - 7, oy + 40, cx + 7, oy + 40, darken(primary, 30), 1);
  }

  // arms
  const armSwing = pattern === 1 ? 2 : pattern === 2 ? -2 : 0;
  const lx = cx - 7;
  const rx = cx + 7;
  canvas.capsule(lx, bodyTop + 3, lx - 1, bodyTop + 11 + armSwing, 4, primary, out);
  canvas.capsule(rx, bodyTop + 3, rx + 1, bodyTop + 11 - armSwing, 4, primary, out);
  canvas.circle(lx - 1, bodyTop + 12 + armSwing, 2, skin);
  canvas.circle(rx + 1, bodyTop + 12 - armSwing, 2, skin);

  // head
  const head = new Pix(size, size);
  void head;
  canvas.circle(cx, headY - 1, 9, out);
  canvas.circle(cx, headY - 1, 7.5, skin);
  if (!back) {
    canvas.rect(cx - 7, headY - 6, 14, 5, hair);
    canvas.rect(cx - 7, headY - 7, 14, 2, hairD);
    if (side) {
      canvas.rect(cx - facing * 2 - 5, headY - 2, 8, 3, hair);
    }
  } else {
    canvas.circle(cx, headY - 1, 7.5, hair);
    canvas.rect(cx - 6, headY - 1, 12, 6, hair);
    canvas.rect(cx - 5, headY + 4, 10, 4, hairD);
  }

  if (!back) {
    if (def.style === 'knight') {
      canvas.rect(cx - 8, headY - 8, 16, 7, palColor(p, 'metal'));
      canvas.rect(cx - 8, headY - 8, 16, 2, lighten(palColor(p, 'metal'), 20));
      canvas.rect(cx - 7, headY - 2, 14, 2, [30, 36, 44, 255]);
    } else if (def.style === 'mage') {
      canvas.polygon([
        [cx - 9, headY - 8],
        [cx + 9, headY - 8],
        [cx + 2, headY - 19],
        [cx - 2, headY - 17],
      ], palColor(p, 'primaryDark'));
      canvas.polygon([
        [cx - 2, headY - 17],
        [cx + 2, headY - 19],
        [cx + 8, headY - 8],
        [cx + 2, headY - 8],
      ], primary);
      canvas.circle(cx + 5, headY - 10, 2, accent);
    } else if (def.style === 'cleric') {
      canvas.rect(cx - 8, headY - 7, 16, 6, secondary);
      canvas.polygon([[cx - 8, headY - 4], [cx - 2, headY - 14], [cx + 4, headY - 8], [cx - 4, headY + 2]], secondary);
    } else if (def.style === 'princess') {
      canvas.rect(cx - 8, headY - 8, 16, 5, hair);
      canvas.polygon([[cx - 8, headY - 8], [cx - 12, headY - 16], [cx - 3, headY - 10]], hair);
      canvas.polygon([[cx + 8, headY - 8], [cx + 12, headY - 16], [cx + 3, headY - 10]], hair);
      canvas.circle(cx, headY - 15, 2, accent);
    } else if (def.style === 'ninja') {
      canvas.rect(cx - 7, headY - 1, 14, 5, palColor(p, 'primaryDark'));
      canvas.rect(cx - 6, headY - 9, 12, 4, hairD);
    } else if (def.style === 'elder') {
      canvas.rect(cx - 7, headY - 8, 14, 4, hair);
      canvas.rect(cx - 4, headY + 5, 8, 4, hex('#e8e4da'));
    }

    // face depending on direction
    if (side) {
      const ex = cx + facing * 2;
      drawEye(canvas, ex, headY, palColor(p, 'eyes'));
      canvas.rect(cx + facing * 4, headY + 1, 2, 2, skinD);
    } else {
      drawEye(canvas, cx - 3, headY, palColor(p, 'eyes'));
      drawEye(canvas, cx + 3, headY, palColor(p, 'eyes'));
      canvas.rect(cx - 1, headY + 3, 2, 1, skinD);
    }
  }

  if (def.style === 'merchant' && !back) {
    canvas.rect(cx - 6, headY + 6, 12, 2, accent);
  }
  if (def.style === 'rogue') {
    canvas.rect(cx - 6, headY + 5, 12, 2, accent);
  }
}

/* ------------------------------- faces ---------------------------------- */

const faceCache = new Map<string, string>();

export function getFaceDataUrl(characterId: string, styleOverride?: BuiltinCharacter['style']): string {
  const id = BUILTIN_CHARACTER_MAP.has(characterId) ? characterId : 'villager';
  const key = id + ':' + (styleOverride ?? '');
  const cached = faceCache.get(key);
  if (cached) return cached;
  const def = BUILTIN_CHARACTER_MAP.get(id)!;
  const p = def.palette;
  const style = styleOverride ?? def.style;
  const pix = new Pix(96, 96);
  pix.vgradient(0, 0, 96, 96, hex(p.primaryDark), darken(hex(p.primaryDark), 28));
  // vignette + diagonal decoration
  for (let i = 0; i < 96; i++) {
    pix.line(0, i, i, 0, withAlpha(hex(p.accent), 18), 1);
  }
  pix.ellipse(78, 20, 34, 34, withAlpha(hex(p.accent), 18));
  const cx = 48;
  const headY = 40;
  const skin = hex(p.skin);
  const skinD = hex(p.skinDark);
  const hair = hex(p.hair);
  const hairD = hex(p.hairDark);
  // shoulders
  pix.ellipse(cx, 95, 38, 24, hex(p.primary));
  pix.ellipse(cx, 97, 30, 17, hex(p.secondary));
  pix.rect(cx - 30, 79, 60, 6, darken(hex(p.primary), 30));
  // neck
  pix.rect(cx - 8, 58, 16, 16, skinD);
  pix.rect(cx - 7, 58, 14, 12, skin);
  // head
  pix.circle(cx, headY, 25, [20, 18, 22, 255]);
  pix.ellipse(cx, headY, 23, 25, skin);
  pix.ellipse(cx - 9, headY + 2, 9, 14, withAlpha(lighten(skin, 10), 90));
  // ears
  pix.ellipse(cx - 24, headY + 2, 4, 7, skinD);
  pix.ellipse(cx + 24, headY + 2, 4, 7, skinD);
  // hair/helmet
  if (style === 'knight' || style === 'guard') {
    pix.ellipse(cx, headY - 5, 27, 26, hex(p.metal ?? '#c9d4e2'));
    pix.rect(cx - 26, headY - 8, 52, 16, hex(p.metal ?? '#c9d4e2'));
    pix.rect(cx - 24, headY - 4, 48, 5, hex(p.metal ?? '#c9d4e2'));
    pix.rect(cx - 24, headY + 3, 48, 5, [30, 36, 44, 255]);
    pix.polygon([[cx, headY - 36], [cx + 6, headY - 24], [cx - 6, headY - 24]], hex(p.accent));
  } else if (style === 'mage') {
    pix.ellipse(cx, headY - 2, 26, 26, hair);
    pix.ellipse(cx, headY - 10, 30, 18, hairD);
    pix.rect(cx - 24, headY + 4, 8, 32, hair);
    pix.rect(cx + 16, headY + 4, 8, 32, hair);
    pix.polygon([
      [cx - 32, headY - 18], [cx + 32, headY - 18],
      [cx + 10, headY - 70], [cx - 2, headY - 60],
    ], hex(p.primaryDark));
    pix.polygon([
      [cx - 2, headY - 60], [cx + 10, headY - 70], [cx + 20, headY - 18], [cx - 6, headY - 18],
    ], hex(p.primary));
    pix.circle(cx + 4, headY - 34, 5, hex(p.accent));
  } else {
    pix.ellipse(cx, headY - 8, 26, 22, hair);
    pix.polygon([[cx - 26, headY - 2], [cx - 32, headY + 40], [cx - 14, headY + 30], [cx - 12, headY]], hair);
    pix.polygon([[cx + 26, headY - 2], [cx + 32, headY + 40], [cx + 14, headY + 30], [cx + 12, headY]], hair);
    pix.ellipse(cx, headY - 16, 27, 14, hairD);
    if (style === 'princess') {
      pix.polygon([[cx - 26, headY - 10], [cx - 34, headY - 34], [cx - 12, headY - 20]], hair);
      pix.polygon([[cx + 26, headY - 10], [cx + 34, headY - 34], [cx + 12, headY - 20]], hair);
      pix.circle(cx, headY - 27, 4, hex(p.accent));
    }
    if (style === 'cleric') {
      pix.polygon([[cx - 30, headY - 8], [cx - 10, headY - 42], [cx + 20, headY - 28], [cx + 6, headY - 8]], hex(p.secondary));
      pix.rect(cx - 26, headY - 12, 52, 8, hex(p.secondary));
    }
  }
  // eyes
  const eyeY = headY + 5;
  pix.ellipse(cx - 10, eyeY, 5, 5.5, [250, 249, 245, 255]);
  pix.ellipse(cx + 10, eyeY, 5, 5.5, [250, 249, 245, 255]);
  pix.circle(cx - 9, eyeY + 1, 3, hex(p.eyes));
  pix.circle(cx + 11, eyeY + 1, 3, hex(p.eyes));
  pix.circle(cx - 8, eyeY, 1, [255, 255, 255, 255]);
  pix.circle(cx + 12, eyeY, 1, [255, 255, 255, 255]);
  // brows
  pix.rect(cx - 15, eyeY - 8, 11, 2, hairD);
  pix.rect(cx + 5, eyeY - 8, 11, 2, hairD);
  // nose and mouth
  pix.rect(cx, eyeY + 8, 2, 4, skinD);
  pix.rect(cx - 5, eyeY + 16, 10, 2, [132, 65, 65, 255]);
  pix.rect(cx - 4, eyeY + 16, 8, 1, [190, 103, 103, 255]);
  // rim light
  for (let y = 10; y < 82; y++) {
    pix.set(76 + Math.round(Math.sin(y / 10) * 2), y, withAlpha([255, 240, 210, 255], 35));
  }
  const src = pix.toDataUrl();
  faceCache.set(key, src);
  return src;
}

export function getFighterPortrait(colors: { primary: string; skin?: string; hair?: string; accent?: string; name?: string }): string {
  const id = `fighter:${colors.primary}:${colors.skin ?? ''}:${colors.hair ?? ''}:${colors.name ?? ''}`;
  const cached = faceCache.get(id);
  if (cached) return cached;
  const p: Palette = {
    skin: colors.skin ?? '#eec394', skinDark: '#b9865b', hair: colors.hair ?? '#4a3020', hairDark: '#24170f',
    primary: colors.primary, primaryDark: '#22242c',
    secondary: '#e8e8e8', accent: colors.accent ?? '#f0a23a', boots: '#333', eyes: '#1c2733',
  };
  // Render direct to keep palettes independent
  const pix = new Pix(96, 96);
  pix.vgradient(0, 0, 96, 96, [24, 28, 38, 255], [12, 14, 18, 255]);
  for (let i = 0; i < 96; i += 4) {
    pix.line(0, i, i, 0, withAlpha(hex(colors.accent ?? '#f0a23a'), 40), 1);
    pix.line(96 - i, 96, 96, 96 - i, withAlpha(hex(colors.accent ?? '#f0a23a'), 18), 1);
  }
  const skin = hex(p.skin);
  const skinD = hex(p.skinDark);
  pix.ellipse(48, 100, 40, 28, hex(p.primary));
  pix.ellipse(48, 100, 32, 18, hex(p.secondary));
  pix.rect(40, 56, 16, 20, skinD);
  pix.circle(48, 42, 27, [16, 15, 18, 255]);
  pix.ellipse(48, 42, 24, 26, skin);
  pix.ellipse(48, 33, 27, 22, hex(p.hair));
  pix.rect(20, 34, 8, 32, hex(p.hair));
  pix.rect(68, 34, 8, 32, hex(p.hair));
  pix.ellipse(48, 27, 28, 14, hex(p.hairDark));
  pix.ellipse(38, 46, 5, 6, [250, 250, 250, 255]);
  pix.ellipse(58, 46, 5, 6, [250, 250, 250, 255]);
  pix.circle(39, 47, 3, hex(p.eyes));
  pix.circle(59, 47, 3, hex(p.eyes));
  pix.rect(43, 56, 10, 2, [140, 70, 70, 255]);
  pix.rect(33, 70, 30, 4, hex(p.accent));
  pix.circle(76, 24, 3, hex(p.accent));
  const src = pix.toDataUrl();
  faceCache.set(id, src);
  return src;
}

/* ------------------------------- tilesets -------------------------------- */

export interface TilesetTheme {
  id: string;
  name: string;
  grass: string;
  grassAlt: string;
  dirt: string;
  road: string;
  water: string;
  waterDeep: string;
  stone: string;
  stoneDark: string;
  wood: string;
  woodDark: string;
  roof: string;
  roofDark: string;
  wall: string;
  wallDark: string;
  sand: string;
  snow: string;
  foliage: string;
  accent: string;
  sky?: string;
}

export const TILESET_THEMES: TilesetTheme[] = [
  {
    id: 'verdant', name: 'Verdant Fields',
    grass: '#5c9b4a', grassAlt: '#68a854', dirt: '#8a6242', road: '#a58562', water: '#3f7fb5', waterDeep: '#2f6394',
    stone: '#8b8e93', stoneDark: '#5c6066', wood: '#9a6a3c', woodDark: '#6b4527', roof: '#b54a3f', roofDark: '#7c3029',
    wall: '#d8c69f', wallDark: '#a89268', sand: '#d3b878', snow: '#e7edf2', foliage: '#3f7a37', accent: '#f0c95a', sky: '#8dc6ef',
  },
  {
    id: 'town', name: 'Hearthstone Town',
    grass: '#6a9e50', grassAlt: '#76ab59', dirt: '#8a6242', road: '#b7a086', water: '#4a8dbd', waterDeep: '#36739e',
    stone: '#9a9fa5', stoneDark: '#6b7076', wood: '#a37240', woodDark: '#704b28', roof: '#a9483e', roofDark: '#71312a',
    wall: '#e0cfaa', wallDark: '#b09a70', sand: '#d8bf8c', snow: '#e9eef2', foliage: '#4a8440', accent: '#e8b84e', sky: '#9ed1f0',
  },
  {
    id: 'dungeon', name: 'Moonlit Depths',
    grass: '#4c5f52', grassAlt: '#52685a', dirt: '#4a4145', road: '#585259', water: '#324a6e', waterDeep: '#233650',
    stone: '#63636e', stoneDark: '#3f3f4b', wood: '#5b4535', woodDark: '#3a2b21', roof: '#5c3d5e', roofDark: '#3a2640',
    wall: '#545464', wallDark: '#343442', sand: '#6b6258', snow: '#a9b4c0', foliage: '#3c5a48', accent: '#7fe0c8', sky: '#252448',
  },
  {
    id: 'snow', name: 'Frostreach',
    grass: '#b9c8cf', grassAlt: '#c4d3d9', dirt: '#7f7a72', road: '#b5b0a6', water: '#5f93b8', waterDeep: '#447291',
    stone: '#8a9099', stoneDark: '#5e646d', wood: '#86694d', woodDark: '#5b4735', roof: '#8e4b4b', roofDark: '#5f3131',
    wall: '#d6d8d4', wallDark: '#a2a7a4', sand: '#cfd3c8', snow: '#edf3f7', foliage: '#5b7a68', accent: '#8fd6e8', sky: '#c9dced',
  },
];

export const T = {
  grass: 0, grass2: 1, flowers: 2, dirt: 3, road: 4, sand: 5, water: 6, waterDeep: 7,
  stoneFloor: 8, stoneBrick: 9, woodFloor: 10, carpetRed: 11, carpetBlue: 12, cobble: 13, snow: 14, lava: 15,
  tree: 16, bush: 17, rock: 18, tallGrass: 19, fence: 20, well: 21, crystals: 22, flowers2: 23,
  wall: 24, wallTop: 25, roof: 26, roofDark: 27, door: 28, window: 29, stairs: 30, pillar: 31,
  bridge: 32, waterEdge: 33, cliff: 34, caveFloor: 35, torch: 36, banner: 37, crate: 38, barrel: 39,
  mushroom: 40, crystalSmall: 41, gravestone: 42, statue: 43, gate: 44, arch: 45, table: 46, bed: 47,
  hay: 48, sign: 49, pot: 50, bones: 51, rugGold: 52, altar: 53, fountain: 54, lamp: 55,
  dirtPath: 56, grassPath: 57, stonePath: 58, caveWall: 59, woodWall: 60, glass: 61, roofEdge: 62, blank: 63,
} as const;

export const IMPASSABLE_TILES = new Set<number>([
  T.water, T.waterDeep, T.lava, T.tree, T.rock, T.well, T.crystals, T.wall, T.wallTop, T.roof, T.roofDark,
  T.pillar, T.cliff, T.gate, T.arch, T.statue, T.fountain, T.window, T.glass, T.wallTop, T.caveWall,
  T.caveWall, T.woodWall, T.torch, T.banner, T.fence, T.altar, T.caveWall,
]);

const tilesetCache = new Map<string, { src: string; flags: { passable: boolean; terrain: number; ladder: boolean; bush: boolean }[] }>();

export function getTilesetForTheme(themeId: string): { src: string; flags: { passable: boolean; terrain: number; ladder: boolean; bush: boolean }[] } {
  const cached = tilesetCache.get(themeId);
  if (cached) return cached;
  const theme = TILESET_THEMES.find((t) => t.id === themeId) ?? TILESET_THEMES[0];
  const tile = 48;
  const pix = new Pix(tile * 8, tile * 8);
  for (let i = 0; i < 64; i++) drawTile(pix, (i % 8) * tile, Math.floor(i / 8) * tile, tile, theme, i);
  const waterTiles: number[] = [T.water, T.waterDeep];
  const paths: number[] = [T.road, T.cobble, T.stoneFloor, T.stoneBrick, T.dirtPath, T.stonePath];
  const flags = Array.from({ length: 64 }, (_, i) => ({
    passable: !IMPASSABLE_TILES.has(i),
    terrain: waterTiles.includes(i) ? 1 : paths.includes(i) ? 2 : 0,
    ladder: i === T.stairs,
    bush: i === T.bush || i === T.tallGrass,
  }));
  const result = { src: pix.toDataUrl(), flags };
  tilesetCache.set(themeId, result);
  return result;
}

function groundBase(p: Pix, x: number, y: number, size: number, a: RGBA, b: RGBA, seed: number) {
  p.rect(x, y, size, size, a);
  for (let by = 0; by < size; by += 4) {
    for (let bx = 0; bx < size; bx += 4) {
      const n = noise2(bx / 4 + x, by / 4 + y, seed);
      if (n > 0.72) p.rect(x + bx, y + by, 4, 4, withAlpha(b, 120));
      else if (n < 0.2) p.rect(x + bx, y + by, 4, 4, withAlpha(darken(a, 10), 100));
    }
  }
}

function drawTile(p: Pix, x: number, y: number, size: number, t: TilesetTheme, index: number) {
  const G = hex(t.grass), Ga = hex(t.grassAlt), D = hex(t.dirt), R = hex(t.road);
  const W = hex(t.water), Wd = hex(t.waterDeep), S = hex(t.stone), Sd = hex(t.stoneDark);
  const wood = hex(t.wood), woodD = hex(t.woodDark), roof = hex(t.roof), roofD = hex(t.roofDark);
  const wall = hex(t.wall), wallD = hex(t.wallDark), foliage = hex(t.foliage), accent = hex(t.accent);
  const dark = [12, 14, 18, 255] as RGBA;

  const grassBase = () => groundBase(p, x, y, size, G, Ga, 3 + index);
  const stoneBase = (base = S, alt = Sd) => {
    p.rect(x, y, size, size, base);
    for (let row = 0; row < 3; row++) {
      const off = row % 2 === 0 ? 0 : 8;
      for (let col = -1; col < 3; col++) {
        p.rect(x + col * 16 + off, y + row * 16, 15, 15, col % 2 === 0 ? darken(base, 8) : lighten(base, 4));
        p.rect(x + col * 16 + off, y + row * 16, 15, 1, withAlpha(alt, 120));
      }
    }
  };
  const base = (() => {
    switch (index) {
      case T.grass: case T.grassPath: return grassBase();
      case T.grass2: {
        grassBase();
        for (let i = 0; i < 7; i++) {
          const rx = Math.floor(noise2(i, 2, index) * 44);
          const ry = Math.floor(noise2(i, 9, index) * 44);
          p.rect(x + rx, y + ry, 2, 5, withAlpha(lighten(G, 20), 180));
          p.rect(x + rx + 3, y + ry + 2, 1, 4, withAlpha(lighten(G, 10), 150));
        }
        return;
      }
      case T.flowers: case T.flowers2: {
        grassBase();
        const colors = index === T.flowers ? [hex('#f2e06a'), hex('#f0f0f0'), hex('#e18fc0')] : [accent, hex('#f0f0f0'), hex('#ef7f5f')];
        for (let i = 0; i < 5; i++) {
          const rx = 6 + Math.floor(noise2(i, 1, index) * 34);
          const ry = 8 + Math.floor(noise2(i, 7, index) * 32);
          p.rect(x + rx, y + ry + 2, 1, 5, withAlpha(hex('#3a6b2e'), 200));
          p.circle(x + rx, y + ry, 2.3, colors[i % colors.length]);
          p.set(x + rx, y + ry, [255, 255, 230, 220]);
        }
        return;
      }
      case T.dirt: case T.dirtPath: {
        groundBase(p, x, y, size, D, lighten(D, 14), 7 + index);
        for (let i = 0; i < 5; i++) {
          const rx = Math.floor(noise2(i, 2, 7) * 42);
          const ry = Math.floor(noise2(i, 8, 7) * 42);
          p.rect(x + rx, y + ry, 3, 2, withAlpha(darken(D, 20), 150));
        }
        return;
      }
      case T.road: case T.cobble: case T.stonePath: {
        if (index === T.road) {
          groundBase(p, x, y, size, R, lighten(R, 12), 11);
          for (let i = 0; i < 4; i++) {
            const rx = 4 + Math.floor(noise2(i, 2, 11) * 38);
            const ry = 4 + Math.floor(noise2(i, 8, 11) * 38);
            p.rect(x + rx, y + ry, 3, 2, withAlpha(darken(R, 24), 180));
          }
        } else {
          stoneBase(index === T.cobble ? hex('#9a9b9f') : S);
        }
        return;
      }
      case T.sand: {
        groundBase(p, x, y, size, hex(t.sand), lighten(hex(t.sand), 10), 13);
        for (let i = 0; i < 6; i++) p.rect(x + Math.floor(noise2(i, 3, 13) * 44), y + Math.floor(noise2(i, 6, 13) * 44), 2, 1, withAlpha(darken(hex(t.sand), 18), 120));
        return;
      }
      case T.water: case T.waterDeep: case T.waterEdge: {
        const baseW = index === T.waterDeep ? Wd : W;
        p.rect(x, y, size, size, index === T.waterEdge ? baseW : withAlpha(baseW, 255));
        for (let yy = 0; yy < size; yy += 8) {
          for (let xx = 0; xx < size; xx += 12) {
            p.rect(x + xx + (yy % 16 === 0 ? 4 : 0), y + yy, 7, 2, withAlpha(lighten(baseW, 22), 140));
          }
        }
        if (index === T.waterEdge) {
          p.rect(x, y, size, 4, hex(t.sand));
          p.rect(x, y + 4, size, 2, withAlpha(lighten(baseW, 30), 210));
        }
        return;
      }
      case T.snow: {
        groundBase(p, x, y, size, hex(t.snow), lighten(hex(t.snow), 6), 17);
        for (let i = 0; i < 4; i++) p.rect(x + Math.floor(noise2(i, 3, 17) * 42), y + Math.floor(noise2(i, 7, 17) * 42), 3, 2, withAlpha(hex('#c9dbe6'), 150));
        return;
      }
      case T.lava: {
        p.rect(x, y, size, size, hex('#7a241c'));
        for (let yy = 0; yy < size; yy += 6) p.rect(x, y + yy, size, 2, hex('#d84a2a'));
        for (let i = 0; i < 8; i++) p.rect(x + Math.floor(noise2(i, 2, 21) * 44), y + Math.floor(noise2(i, 6, 21) * 44), 3, 2, hex('#f2b04a'));
        return;
      }
      case T.stoneFloor: case T.stoneBrick: {
        stoneBase();
        return;
      }
      case T.woodFloor: {
        p.rect(x, y, size, size, wood);
        for (let row = 0; row < 4; row++) {
          p.rect(x, y + row * 12, size, 1, withAlpha(woodD, 200));
          p.rect(x + (row % 2 === 0 ? 10 : 26), y + row * 12, 1, 12, withAlpha(woodD, 120));
          for (let i = 0; i < 3; i++) p.rect(x + Math.floor(noise2(i, row, 4) * 42), y + row * 12 + 4, 5, 1, withAlpha(lighten(wood, 8), 90));
        }
        return;
      }
      case T.carpetRed: case T.carpetBlue: case T.rugGold: {
        const c = index === T.carpetRed ? hex('#8f3039') : index === T.carpetBlue ? hex('#35548f') : hex('#b08b3a');
        p.rect(x, y, size, size, c);
        p.rect(x + 3, y + 3, size - 6, size - 6, withAlpha(lighten(c, 8), 120));
        p.rect(x, y + 8, size, 1, withAlpha(accent, 140));
        p.rect(x, y + 38, size, 1, withAlpha(accent, 140));
        p.rect(x + 8, y, 1, size, withAlpha(accent, 100));
        return;
      }
      case T.tree: {
        p.ellipse(x + 24, y + 45, 14, 4, [0, 0, 0, 70]);
        p.rect(x + 20, y + 22, 8, 22, hex('#5c3b22'));
        p.rect(x + 21, y + 22, 3, 22, hex('#7a5430'));
        p.circle(x + 24, y + 18, 17, dark);
        p.circle(x + 24, y + 17, 15, foliage);
        p.circle(x + 14, y + 20, 9, foliage);
        p.circle(x + 33, y + 21, 9, darken(foliage, 14));
        for (let i = 0; i < 12; i++) {
          const a = hashString(`tree${i}${t.id}`) % 360;
          const rr = 4 + (hashString(`r${i}`) % 9);
          p.circle(x + 24 + Math.cos(a) * rr, y + 16 + Math.sin(a) * rr, 2, withAlpha(lighten(foliage, 18), 160));
        }
        return;
      }
      case T.bush: {
        p.ellipse(x + 24, y + 42, 13, 3, [0, 0, 0, 50]);
        p.circle(x + 17, y + 33, 8, foliage);
        p.circle(x + 29, y + 32, 9, darken(foliage, 8));
        p.circle(x + 24, y + 36, 8, lighten(foliage, 6));
        p.circle(x + 20, y + 28, 3, withAlpha(lighten(foliage, 20), 140));
        return;
      }
      case T.rock: {
        p.ellipse(x + 24, y + 44, 14, 3, [0, 0, 0, 65]);
        p.polygon([[x + 9, y + 42], [x + 12, y + 25], [x + 26, y + 16], [x + 40, y + 30], [x + 37, y + 42]], Sd);
        p.polygon([[x + 12, y + 40], [x + 14, y + 28], [x + 27, y + 20], [x + 37, y + 31], [x + 34, y + 40]], S);
        p.polygon([[x + 15, y + 28], [x + 27, y + 21], [x + 30, y + 27], [x + 20, y + 31]], lighten(S, 18));
        return;
      }
      case T.tallGrass: {
        grassBase();
        for (let i = 0; i < 12; i++) {
          const bx = 4 + Math.floor(noise2(i, 1, 8) * 40);
          const bh = 8 + Math.floor(noise2(i, 4, 8) * 10);
          p.rect(x + bx, y + size - 4 - bh, 2, bh, withAlpha(darken(G, 20), 230));
          p.rect(x + bx + 1, y + size - 6 - bh, 1, 3, withAlpha(lighten(G, 20), 200));
        }
        return;
      }
      case T.fence: {
        p.rect(x + 4, y + 22, size - 8, 5, wood);
        p.rect(x + 4, y + 34, size - 8, 4, woodD);
        p.rect(x + 6, y + 14, 4, 30, wood);
        p.rect(x + 37, y + 14, 4, 30, wood);
        p.rect(x + 6, y + 14, 4, 3, lighten(wood, 12));
        return;
      }
      case T.well: {
        p.ellipse(x + 24, y + 43, 15, 3, [0, 0, 0, 60]);
        p.circle(x + 24, y + 35, 13, Sd);
        p.circle(x + 24, y + 35, 10, [25, 34, 44, 255]);
        p.circle(x + 24, y + 35, 8, withAlpha(Wd, 220));
        p.rect(x + 10, y + 12, 3, 24, woodD);
        p.rect(x + 35, y + 12, 3, 24, woodD);
        p.polygon([[x + 6, y + 14], [x + 24, y + 4], [x + 42, y + 14], [x + 24, y + 10]], roof);
        return;
      }
      case T.crystals: case T.crystalSmall: {
        p.ellipse(x + 24, y + 44, 12, 3, [0, 0, 0, 55]);
        const h = index === T.crystals ? 34 : 18;
        p.polygon([[x + 24, y + 44 - h], [x + 34, y + 30], [x + 30, y + 44], [x + 18, y + 44], [x + 14, y + 28]], withAlpha(hex('#58d0d8'), 240));
        p.polygon([[x + 24, y + 44 - h], [x + 34, y + 30], [x + 24, y + 36], [x + 18, y + 44]], withAlpha(hex('#9ff2ed'), 220));
        p.polygon([[x + 18, y + 44], [x + 24, y + 36], [x + 24, y + 44]], withAlpha(hex('#2f9aa8'), 220));
        return;
      }
      case T.wall: {
        stoneBase(wall, wallD);
        p.rect(x, y, size, 3, withAlpha(lighten(wall, 20), 200));
        return;
      }
      case T.wallTop: {
        stoneBase(lighten(wall, 12), wallD);
        p.rect(x, y + 40, size, 8, withAlpha(dark, 120));
        return;
      }
      case T.roof: case T.roofDark: case T.roofEdge: {
        const baseR = index === T.roofDark ? roofD : roof;
        p.rect(x, y, size, size, baseR);
        for (let row = 0; row < 6; row++) {
          const yy = y + row * 8;
          p.rect(x, yy, size, 7, row % 2 === 0 ? lighten(baseR, 8) : darken(baseR, 6));
          p.rect(x, yy + 6, size, 2, withAlpha(dark, 80));
          for (let col = 0; col < 4; col++) p.rect(x + col * 12 + (row % 2) * 6, yy, 1, 7, withAlpha(darken(baseR, 30), 80));
        }
        if (index === T.roofEdge) p.rect(x, y + 42, size, 5, roofD);
        return;
      }
      case T.door: {
        p.rect(x + 8, y + 8, 32, 40, woodD);
        p.rect(x + 11, y + 11, 26, 37, wood);
        for (let i = 0; i < 4; i++) p.rect(x + 13 + i * 6, y + 13, 2, 34, withAlpha(woodD, 100));
        p.circle(x + 34, y + 30, 2, accent);
        p.rect(x + 8, y + 8, 32, 3, lighten(wood, 16));
        return;
      }
      case T.window: {
        p.rect(x, y, size, size, wallD);
        p.rect(x + 6, y + 10, 36, 28, hex('#2b3c50'));
        p.rect(x + 8, y + 12, 32, 24, hex('#a8d8f0'));
        p.rect(x + 23, y + 12, 2, 24, woodD);
        p.rect(x + 8, y + 23, 32, 2, woodD);
        p.rect(x + 5, y + 8, 38, 3, woodD);
        return;
      }
      case T.stairs: {
        p.rect(x, y, size, size, Sd);
        for (let i = 0; i < 4; i++) {
          p.rect(x, y + i * 12, size, 8, i % 2 === 0 ? S : darken(S, 10));
          p.rect(x, y + i * 12, size, 2, lighten(S, 22));
        }
        return;
      }
      case T.pillar: {
        p.ellipse(x + 24, y + 45, 12, 3, [0, 0, 0, 60]);
        p.rect(x + 14, y + 10, 20, 34, S);
        p.rect(x + 16, y + 12, 4, 30, lighten(S, 18));
        p.rect(x + 11, y + 6, 26, 6, Sd);
        p.rect(x + 11, y + 42, 26, 5, Sd);
        return;
      }
      case T.bridge: {
        p.rect(x, y, size, size, wood);
        for (let i = 0; i < 4; i++) p.rect(x, y + i * 12 + 2, size, 10, i % 2 === 0 ? lighten(wood, 6) : wood);
        for (let i = 0; i < 5; i++) p.rect(x + i * 11, y, 1, size, withAlpha(woodD, 150));
        p.rect(x, y, size, 3, woodD);
        return;
      }
      case T.cliff: {
        p.rect(x, y, size, size, Sd);
        for (let row = 0; row < 5; row++) {
          const yy = y + row * 10;
          p.rect(x, yy, size, 9, row % 2 === 0 ? darken(Sd, 8) : Sd);
          for (let col = 0; col < 3; col++) p.rect(x + ((col * 17 + row * 7) % 42), yy + 2, 6, 2, withAlpha(S, 100));
        }
        p.rect(x, y, size, 4, withAlpha(G, 200));
        p.rect(x, y + 4, size, 3, withAlpha(darken(G, 20), 160));
        return;
      }
      case T.caveFloor: case T.stonePath: {
        groundBase(p, x, y, size, Sd, S, 33);
        return;
      }
      case T.torch: {
        p.rect(x + 20, y + 26, 8, 20, woodD);
        p.rect(x + 22, y + 26, 3, 20, wood);
        p.circle(x + 24, y + 18, 8, withAlpha(hex('#f2a23a'), 80));
        p.circle(x + 24, y + 16, 5, hex('#f2b04a'));
        p.circle(x + 24, y + 14, 3, hex('#fff0b0'));
        return;
      }
      case T.banner: {
        p.rect(x + 8, y + 4, 2, 42, woodD);
        p.polygon([[x + 10, y + 8], [x + 40, y + 8], [x + 36, y + 36], [x + 26, y + 30], [x + 16, y + 36], [x + 10, y + 30]], hex(t.roof));
        p.rect(x + 18, y + 16, 12, 3, accent);
        p.rect(x + 22, y + 12, 4, 12, accent);
        return;
      }
      case T.crate: {
        p.ellipse(x + 24, y + 44, 13, 3, [0, 0, 0, 60]);
        p.rect(x + 10, y + 16, 28, 28, wood);
        p.rect(x + 10, y + 16, 28, 3, lighten(wood, 18));
        p.rect(x + 10, y + 41, 28, 3, woodD);
        p.line(x + 12, y + 18, x + 36, y + 42, woodD, 2);
        p.line(x + 36, y + 18, x + 12, y + 42, woodD, 2);
        return;
      }
      case T.barrel: {
        p.ellipse(x + 24, y + 44, 11, 3, [0, 0, 0, 60]);
        p.ellipse(x + 24, y + 28, 13, 16, wood);
        p.rect(x + 12, y + 20, 24, 4, woodD);
        p.rect(x + 12, y + 36, 24, 4, woodD);
        p.rect(x + 16, y + 18, 4, 24, withAlpha(lighten(wood, 14), 100));
        return;
      }
      case T.mushroom: {
        p.ellipse(x + 24, y + 44, 8, 2, [0, 0, 0, 60]);
        p.rect(x + 21, y + 30, 6, 12, hex('#e6d8c2'));
        p.ellipse(x + 24, y + 28, 14, 8, hex('#c4506a'));
        p.rect(x + 16, y + 25, 4, 3, [250, 240, 230, 255]);
        p.rect(x + 28, y + 29, 3, 2, [250, 240, 230, 255]);
        return;
      }
      case T.gravestone: {
        p.ellipse(x + 24, y + 44, 12, 3, [0, 0, 0, 60]);
        p.rect(x + 13, y + 22, 22, 20, S);
        p.ellipse(x + 24, y + 22, 11, 8, S);
        p.rect(x + 15, y + 24, 3, 16, lighten(S, 20));
        p.rect(x + 21, y + 27, 6, 2, Sd);
        p.rect(x + 23, y + 25, 2, 8, Sd);
        return;
      }
      case T.statue: {
        p.ellipse(x + 24, y + 45, 14, 3, [0, 0, 0, 60]);
        p.rect(x + 10, y + 38, 28, 8, Sd);
        p.capsule(x + 24, y + 20, x + 24, y + 36, 14, S);
        p.circle(x + 24, y + 12, 8, S);
        p.polygon([[x + 24, y + 6], [x + 30, y + 14], [x + 18, y + 14]], Sd);
        p.rect(x + 30, y + 18, 10, 3, S);
        return;
      }
      case T.gate: {
        p.rect(x, y, 6, size, Sd);
        p.rect(x + 42, y, 6, size, Sd);
        p.rect(x, y, size, 6, Sd);
        for (let i = 0; i < 5; i++) {
          p.rect(x + 8 + i * 7, y + 6, 3, size - 10, withAlpha(S, 230));
        }
        p.rect(x, y + 14, size, 3, withAlpha(S, 220));
        return;
      }
      case T.arch: {
        p.rect(x, y, 8, size, Sd);
        p.rect(x + 40, y, 8, size, Sd);
        p.rect(x, y, size, 8, Sd);
        p.rect(x + 8, y + 8, 32, 4, [20, 24, 34, 255]);
        return;
      }
      case T.table: {
        p.ellipse(x + 24, y + 43, 14, 3, [0, 0, 0, 55]);
        p.rect(x + 8, y + 22, 32, 8, wood);
        p.rect(x + 8, y + 22, 32, 3, lighten(wood, 18));
        p.rect(x + 12, y + 30, 4, 12, woodD);
        p.rect(x + 32, y + 30, 4, 12, woodD);
        p.circle(x + 20, y + 20, 4, accent);
        return;
      }
      case T.bed: {
        p.rect(x + 6, y + 12, 36, 32, woodD);
        p.rect(x + 8, y + 14, 32, 28, hex('#e8e2d2'));
        p.rect(x + 8, y + 14, 32, 10, hex('#d4cbb8'));
        p.rect(x + 28, y + 14, 12, 10, hex('#f2eee2'));
        p.rect(x + 8, y + 26, 32, 16, hex('#8f4a50'));
        return;
      }
      case T.hay: {
        p.rect(x + 6, y + 20, 36, 24, hex('#d8b45a'));
        for (let i = 0; i < 14; i++) {
          const rx = 8 + ((i * 7 + 3) % 32);
          p.line(x + rx, y + 22 + (i % 5) * 4, x + rx + 6, y + 24 + (i % 5) * 4, withAlpha(hex('#a8813a'), 200), 1);
        }
        return;
      }
      case T.sign: {
        p.rect(x + 22, y + 26, 4, 18, woodD);
        p.rect(x + 10, y + 14, 28, 16, wood);
        p.rect(x + 10, y + 14, 28, 2, lighten(wood, 20));
        p.rect(x + 15, y + 20, 18, 2, withAlpha(woodD, 200));
        return;
      }
      case T.pot: {
        p.ellipse(x + 24, y + 44, 10, 3, [0, 0, 0, 60]);
        p.ellipse(x + 24, y + 34, 10, 12, hex('#b56b4a'));
        p.ellipse(x + 24, y + 27, 8, 4, hex('#8f4f34'));
        p.rect(x + 18, y + 22, 12, 3, hex('#d08a60'));
        return;
      }
      case T.bones: {
        p.ellipse(x + 24, y + 44, 10, 3, [0, 0, 0, 40]);
        p.capsule(x + 12, y + 38, x + 34, y + 33, 3, hex('#d8d2b8'));
        p.circle(x + 36, y + 31, 4, hex('#d8d2b8'));
        p.rect(x + 32, y + 30, 2, 2, [30, 30, 30, 255]);
        p.rect(x + 38, y + 30, 2, 2, [30, 30, 30, 255]);
        return;
      }
      case T.altar: {
        p.rect(x + 6, y + 34, 36, 10, Sd);
        p.rect(x + 10, y + 20, 28, 14, S);
        p.rect(x + 12, y + 22, 4, 10, withAlpha(lighten(S, 24), 160));
        p.rect(x + 16, y + 12, 16, 8, hex('#6a5a8a'));
        p.circle(x + 24, y + 10, 5, withAlpha(hex('#a98fe0'), 230));
        return;
      }
      case T.fountain: {
        p.ellipse(x + 24, y + 40, 20, 6, Sd);
        p.ellipse(x + 24, y + 38, 17, 4, withAlpha(W, 230));
        p.rect(x + 22, y + 20, 4, 18, S);
        p.ellipse(x + 24, y + 20, 8, 4, S);
        p.circle(x + 24, y + 14, 3, withAlpha(hex('#bfe8ff'), 200));
        return;
      }
      case T.lamp: {
        p.rect(x + 22, y + 14, 4, 30, [45, 47, 52, 255]);
        p.rect(x + 16, y + 8, 16, 10, withAlpha(hex('#ffe9a0'), 240));
        p.rect(x + 14, y + 6, 20, 3, [45, 47, 52, 255]);
        return;
      }
      case T.caveWall: case T.woodWall: {
        return;
      }
      case T.blank: {
        return;
      }
      default: {
        grassBase();
        return;
      }
    }
  })();

  void base;

  if (index === T.caveWall || index === T.woodWall) {
    p.rect(x, y, size, size, index === T.woodWall ? woodD : Sd);
    for (let row = 0; row < 4; row++) {
      p.rect(x, y + row * 12, size, 2, withAlpha(dark, 100));
      for (let col = 0; col < 3; col++) {
        p.rect(x + 4 + col * 16 + (row % 2) * 6, y + row * 12 + 4, 10, 6, withAlpha(index === T.woodWall ? wood : S, 110));
      }
    }
  }
  if (index === T.caveFloor) {
    p.rect(x + 10, y + 16, 14, 2, withAlpha(S, 100));
    p.rect(x + 26, y + 34, 10, 2, withAlpha(S, 100));
  }
}

/* -------------------------------- stages --------------------------------- */

export type StageTheme = 'verdant' | 'ruins' | 'dojo' | 'snow';

/**
 * Camera scale a stage gets when it is created.
 *
 * 0.5 is a deliberate framing choice: at `zoom = 1` a native character is
 * roughly 130px tall on a 540px canvas, which crowds the HUD and leaves the
 * arena barely visible. Half scale keeps the fighters comfortably readable
 * while showing the stage around them, and the camera can still be pulled in
 * per stage or zoomed out further to the engine's 0.5 limit.
 */
export const DEFAULT_STAGE_ZOOM = 0.5;

/**
 * World Y of the native stages' floor line.
 *
 * With the view 180 world units tall and 60 units of it above the canvas top,
 * 85% of the screen lands here. It is the line fighters stand on, the line
 * every stage layer with `deltaY = 0` is authored against, and the number the
 * editor's Floor Line slider writes back to.
 */
export const FLOOR_WORLD_Y = 213;
/** Default floor line as a fraction of the view height: feet near the bottom. */
export const DEFAULT_FLOOR_LINE = 0.85;

/** Ground strips a maker can drop under any stage, in the editor's floor picker. */
export type FloorPresetId = 'grass' | 'courtyard' | 'stone' | 'snow' | 'dirt';

export interface FloorPreset {
  id: FloorPresetId;
  name: string;
  /** Data URL of a tile that repeats horizontally under the stage. */
  src: string;
  /** Width of one tile in world units, so the renderer can tile it seamlessly. */
  tileWidth: number;
  /** Height of the art in world units; the strip is stretched downward. */
  height: number;
}

const floorPresets = new Map<FloorPresetId, FloorPreset>();

/**
 * The built-in floor strips.
 *
 * A stage can point its floor at any image, but these give a maker something to
 * work with straight away - the same grounds the procedural stage themes use,
 * so a hand-built stage can still look native. Generated lazily and cached: a
 * project without a custom floor never pays for the artwork.
 */
export function getFloorPresets(): FloorPreset[] {
  if (floorPresets.size === 0) {
    const make = (id: FloorPresetId, name: string, src: string): FloorPreset => ({
      id, name, src, tileWidth: 960, height: 240,
    });
    const entries: [FloorPresetId, string, string][] = [
      ['grass', 'Grassy Ground', makeGroundStrip(hex('#5c9b4a'), hex('#68a854'), hex('#8a6242'), 0)],
      ['courtyard', 'Courtyard Stone', makeGroundStrip(hex('#91806c'), hex('#a89478'), hex('#6d5c4b'), 1)],
      ['dirt', 'Packed Dirt', makeGroundStrip(hex('#7a6248'), hex('#8c7354'), hex('#5d4732'), 3)],
      ['stone', 'Cut Stone', makeStoneGround(hex('#63636e'), hex('#3f3f4b'))],
      ['snow', 'Snowfield', makeGroundStrip(hex('#e7edf2'), hex('#f3f7fa'), hex('#8a929c'), 2)],
    ];
    for (const [id, name, src] of entries) floorPresets.set(id, make(id, name, src));
  }
  return [...floorPresets.values()];
}

export function getFloorPreset(id: FloorPresetId): FloorPreset {
  return getFloorPresets().find((preset) => preset.id === id) ?? getFloorPresets()[0]!;
}

const stageCache = new Map<string, { name: string; width: number; floorY: number; floorLine: number; layers: { name: string; src: string; x: number; y: number; deltaX: number; deltaY: number; tileX: boolean; tileY: boolean; opacity: number; blend: 'normal' | 'add' | 'sub'; z: number; layerNo: 0 | 1 }[] }>();

export function getBuiltinStage(theme: StageTheme): {
  name: string;
  width: number;
  floorY: number;
  /** Fraction of the view height the floor sits at; see `DEFAULT_FLOOR_LINE`. */
  floorLine: number;
  layers: { name: string; src: string; x: number; y: number; deltaX: number; deltaY: number; tileX: boolean; tileY: boolean; opacity: number; blend: 'normal' | 'add' | 'sub'; z: number; layerNo: 0 | 1 }[];
} {
  const cached = stageCache.get(theme);
  if (cached) return cached;
  const layers: ReturnType<typeof getBuiltinStage>['layers'] = [];
  if (theme === 'verdant') {
    layers.push({ name: 'Sky', src: makeVerdantSky(), x: -160, y: -120, deltaX: 0.05, deltaY: 0, tileX: false, tileY: false, opacity: 1, blend: 'normal', z: -40, layerNo: 0 });
    layers.push({ name: 'Cliffs', src: makeVerdantCliffs(), x: -160, y: FLOOR_WORLD_Y - 158, deltaX: 0.28, deltaY: 0.02, tileX: false, tileY: false, opacity: 1, blend: 'normal', z: -30, layerNo: 0 });
    /* The grove sits so its own ground line lands on the stage floor; it is
       tiled so a zoomed-out camera still sees trees rather than a gap. */
    layers.push({ name: 'Grove', src: makeVerdantGrove(), x: -160, y: FLOOR_WORLD_Y - 350, deltaX: 0.55, deltaY: 0.05, tileX: true, tileY: false, opacity: 1, blend: 'normal', z: -20, layerNo: 0 });
    layers.push({ name: 'Ground', src: makeGroundStrip(hex('#5c9b4a'), hex('#68a854'), hex('#8a6242'), 0), x: -160, y: FLOOR_WORLD_Y, deltaX: 1, deltaY: 0, tileX: true, tileY: false, opacity: 1, blend: 'normal', z: 0, layerNo: 0 });
    layers.push({ name: 'Foreground Grass', src: makeForegroundGrass(), x: -160, y: FLOOR_WORLD_Y + 18, deltaX: 1.15, deltaY: 0, tileX: true, tileY: false, opacity: 1, blend: 'normal', z: 10, layerNo: 1 });
    const result = { name: 'Verdant Cliffs', width: 900, floorY: FLOOR_WORLD_Y, floorLine: DEFAULT_FLOOR_LINE, layers };
    stageCache.set(theme, result);
    return result;
  }
  if (theme === 'ruins') {
    layers.push({ name: 'Night Sky', src: makeRuinsSky(), x: -160, y: -120, deltaX: 0.04, deltaY: 0, tileX: false, tileY: false, opacity: 1, blend: 'normal', z: -40, layerNo: 0 });
    layers.push({ name: 'Moon', src: makeRuinsMoon(), x: 160, y: FLOOR_WORLD_Y - 170, deltaX: 0.08, deltaY: 0.01, tileX: false, tileY: false, opacity: 1, blend: 'normal', z: -35, layerNo: 0 });
    layers.push({ name: 'Ruined Walls', src: makeRuinsWalls(), x: -160, y: FLOOR_WORLD_Y - 142, deltaX: 0.32, deltaY: 0.01, tileX: false, tileY: false, opacity: 1, blend: 'normal', z: -30, layerNo: 0 });
    layers.push({ name: 'Pillars', src: makeRuinsPillars(), x: -160, y: FLOOR_WORLD_Y - 104, deltaX: 0.58, deltaY: 0.03, tileX: false, tileY: false, opacity: 1, blend: 'normal', z: -20, layerNo: 0 });
    layers.push({ name: 'Stone Floor', src: makeStoneGround(hex('#63636e'), hex('#3f3f4b')), x: -160, y: FLOOR_WORLD_Y, deltaX: 1, deltaY: 0, tileX: true, tileY: false, opacity: 1, blend: 'normal', z: 0, layerNo: 0 });
    layers.push({ name: 'Mist', src: makeMist(), x: -160, y: FLOOR_WORLD_Y - 30, deltaX: 0.7, deltaY: 0, tileX: true, tileY: false, opacity: 0.55, blend: 'add', z: 5, layerNo: 0 });
    const result = { name: 'Moonlit Ruins', width: 900, floorY: FLOOR_WORLD_Y, floorLine: DEFAULT_FLOOR_LINE, layers };
    stageCache.set(theme, result);
    return result;
  }
  if (theme === 'dojo') {
    layers.push({ name: 'Sunset', src: makeDojoSky(), x: -160, y: -120, deltaX: 0.04, deltaY: 0, tileX: false, tileY: false, opacity: 1, blend: 'normal', z: -40, layerNo: 0 });
    layers.push({ name: 'Hills', src: makeDojoHills(), x: -160, y: FLOOR_WORLD_Y - 130, deltaX: 0.25, deltaY: 0, tileX: false, tileY: false, opacity: 1, blend: 'normal', z: -30, layerNo: 0 });
    layers.push({ name: 'Temple', src: makeDojoTemple(), x: -160, y: FLOOR_WORLD_Y - 158, deltaX: 0.5, deltaY: 0.02, tileX: false, tileY: false, opacity: 1, blend: 'normal', z: -20, layerNo: 0 });
    layers.push({ name: 'Courtyard', src: makeGroundStrip(hex('#91806c'), hex('#a89478'), hex('#6d5c4b'), 1), x: -160, y: FLOOR_WORLD_Y, deltaX: 1, deltaY: 0, tileX: true, tileY: false, opacity: 1, blend: 'normal', z: 0, layerNo: 0 });
    const result = { name: 'Temple Courtyard', width: 900, floorY: FLOOR_WORLD_Y, floorLine: DEFAULT_FLOOR_LINE, layers };
    stageCache.set(theme, result);
    return result;
  }
  layers.push({ name: 'Snow Sky', src: makeSnowSky(), x: -160, y: -120, deltaX: 0.04, deltaY: 0, tileX: false, tileY: false, opacity: 1, blend: 'normal', z: -40, layerNo: 0 });
  layers.push({ name: 'Mountains', src: makeSnowMountains(), x: -160, y: FLOOR_WORLD_Y - 148, deltaX: 0.25, deltaY: 0, tileX: false, tileY: false, opacity: 1, blend: 'normal', z: -30, layerNo: 0 });
  layers.push({ name: 'Pines', src: makeSnowPines(), x: -160, y: FLOOR_WORLD_Y - 100, deltaX: 0.55, deltaY: 0, tileX: false, tileY: false, opacity: 1, blend: 'normal', z: -20, layerNo: 0 });
  layers.push({ name: 'Snow Ground', src: makeGroundStrip(hex('#e7edf2'), hex('#f3f7fa'), hex('#8a929c'), 2), x: -160, y: FLOOR_WORLD_Y, deltaX: 1, deltaY: 0, tileX: true, tileY: false, opacity: 1, blend: 'normal', z: 0, layerNo: 0 });
  const result = { name: 'Frostreach Pass', width: 900, floorY: FLOOR_WORLD_Y, floorLine: DEFAULT_FLOOR_LINE, layers };
  stageCache.set(theme, result);
  return result;
}

/* Sky bands are deliberately taller than the 300px the camera sees at
   `zoom = 1`. The fight camera is anchored on the floor, so pulling back to
   `zoom = 0.5` reveals 300 more pixels *above* the horizon; a band drawn to
   exactly the old view height left the top half of the canvas empty. */
function makeVerdantSky(): string {
  const p = new Pix(960, 900);
  p.vgradient(0, 0, 960, 810, hex('#6db6e8'), hex('#cfe9f5'));
  p.hgradient(0, 790, 960, 40, hex('#cfe9f5'), hex('#e9f2e2'));
  const rand = seededRandom(5);
  for (let i = 0; i < 9; i++) {
    const cx = rand() * 960;
    const cy = 40 + rand() * 110;
    const w = 40 + rand() * 80;
    for (let k = 0; k < 5; k++) {
      p.ellipse(cx + (rand() - 0.5) * w, cy + (rand() - 0.5) * 14, 16 + rand() * 20, 9 + rand() * 6, withAlpha([255, 255, 255, 255], 60));
    }
  }
  // sun glow. Placed low in the band so it stays inside the frame when the
  // camera zooms out and reveals the extra sky above it.
  p.circle(800, 214, 32, withAlpha([255, 246, 210, 255], 70));
  p.circle(800, 214, 22, withAlpha([255, 250, 225, 255], 150));
  /* The extra band above the old horizon is sky, not void: give it clouds so
     zooming out reveals more of the scene instead of a flat gradient. */
  for (let i = 0; i < 7; i++) {
    const cx = rand() * 960;
    const cy = 10 + rand() * 120;
    const w = 40 + rand() * 80;
    for (let k = 0; k < 5; k++) {
      p.ellipse(cx + (rand() - 0.5) * w, cy + (rand() - 0.5) * 14, 16 + rand() * 20, 9 + rand() * 6, withAlpha([255, 255, 255, 255], 55));
    }
  }
  return p.toDataUrl();
}

function makeVerdantCliffs(): string {
  const p = new Pix(960, 190);
  const back = hex('#7f9f95');
  const front = hex('#5a8172');
  const snow = hex('#dce8df');
  const rand = seededRandom(9);
  for (let layer = 0; layer < 2; layer++) {
    const baseY = 150 + layer * 20;
    const color = layer === 0 ? back : front;
    const points: [number, number][] = [[0, 190]];
    for (let x = 0; x <= 960; x += 60) {
      const peak = baseY - (layer === 0 ? 50 : 25) - Math.sin(x / 120 + layer) * 22 - rand() * 20;
      points.push([x, peak]);
    }
    points.push([960, 190]);
    p.polygon(points, color);
    if (layer === 0) {
      for (let x = 20; x < 960; x += 60) {
        const peak = baseY - 50 - Math.sin(x / 120) * 22;
        p.polygon([[x - 14, peak + 18], [x, peak - 4], [x + 16, peak + 18], [x, peak + 8]], withAlpha(snow, 120));
      }
    }
  }
  // tiny distant trees on ridge
  for (let i = 0; i < 24; i++) {
    const x = rand() * 960;
    const y = 146 + rand() * 8;
    p.rect(x, y - 10, 1, 10, withAlpha(hex('#3c5b4a'), 180));
    p.circle(x, y - 12, 4, withAlpha(hex('#3c5b4a'), 160));
  }
  return p.toDataUrl();
}

function makeVerdantGrove(): string {
  /* Tall enough to cover the band between the ground and the bottom of a
     zoomed-out view, and wide enough for a 960px tile to still reach across a
     1440px-wide world view. */
  const p = new Pix(1440, 350);
  const rand = seededRandom(13);
  // rolling hills
  p.ellipse(450, 350, 450, 60, withAlpha(hex('#5d9b55'), 255));
  p.ellipse(1080, 352, 510, 58, withAlpha(hex('#4f8b4b'), 255));
  p.rect(0, 330, 1440, 20, withAlpha(hex('#4f8b4b'), 255));
  for (let i = 0; i < 40; i++) {
    const x = rand() * 1440;
    const base = 326 + rand() * 18;
    const h = 20 + rand() * 28;
    const trunk = hex('#4c3927');
    p.rect(x - 2, base - h * 0.35, 4, h * 0.35, trunk);
    const green = blendColors(hex('#3f7a37'), hex('#69a35b'), rand());
    p.circle(x, base - h * 0.55, h * 0.3, green);
    p.circle(x - h * 0.18, base - h * 0.42, h * 0.22, darken(green, 10));
    p.circle(x + h * 0.18, base - h * 0.45, h * 0.2, lighten(green, 10));
  }
  // bushes
  for (let i = 0; i < 60; i++) {
    const x = rand() * 1440;
    p.circle(x, 342 + rand() * 6, 3 + rand() * 4, withAlpha(hex('#4a8440'), 220));
  }
  return p.toDataUrl();
}

function makeGroundStrip(top: RGBA, mid: RGBA, dirtColor: RGBA, seed: number): string {
  /* Tall and wide enough that a zoomed-out camera never runs out of ground: at
     `zoom = 0.5` the view is 640 world units across and the floor line can sit
     as high as 55% of it, so the strip has to cover 270 units below the line.
     One tile is wider than that, and the renderer tiles it horizontally. */
  const p = new Pix(960, 240);
  p.rect(0, 0, 960, 6, top);
  p.rect(0, 6, 960, 12, withAlpha(mid, 255));
  p.rect(0, 18, 960, 222, withAlpha(dirtColor, 255));
  const rand = seededRandom(33 + seed);
  for (let x = 0; x < 960; x += 3) {
    if (rand() < 0.7) p.rect(x, 2 + rand() * 14, 2, 2, withAlpha(lighten(mid, 14), 160));
    if (rand() < 0.4) p.rect(x, 24 + rand() * 208, 3, 2, withAlpha(darken(dirtColor, 16), 160));
  }
  // grassy rim
  for (let x = 0; x < 960; x += 5) {
    if (rand() < 0.7) p.rect(x, 0, 2, 2 + Math.floor(rand() * 4), withAlpha(top, 220));
  }
  p.rect(0, 18, 960, 2, withAlpha(darken(dirtColor, 28), 180));
  return p.toDataUrl();
}

function makeStoneGround(base: RGBA, dark: RGBA): string {
  const p = new Pix(960, 240);
  p.rect(0, 0, 960, 8, lighten(base, 18));
  p.rect(0, 8, 960, 232, base);
  const rand = seededRandom(51);
  for (let row = 0; row < 19; row++) {
    for (let x = -10; x < 970; x += 32) {
      const offset = row % 2 === 0 ? 0 : 16;
      const shade = withAlpha(rand() < 0.5 ? dark : lighten(base, 8), 120);
      p.rect(x + offset, 8 + row * 12, 30, 11, shade);
    }
  }
  p.rect(0, 8, 960, 2, withAlpha(lighten(base, 25), 150));
  p.rect(0, 0, 960, 2, withAlpha(dark, 180));
  return p.toDataUrl();
}

function makeForegroundGrass(): string {
  const p = new Pix(960, 24);
  const rand = seededRandom(77);
  for (let x = 0; x < 960; x += 3) {
    if (rand() < 0.5) continue;
    const h = 4 + rand() * 12;
    p.rect(x, 24 - h, 2, h, withAlpha(hex('#2f5a2c'), 220));
    p.rect(x + 1, 24 - h, 1, 3, withAlpha(hex('#6a9e50'), 200));
  }
  return p.toDataUrl();
}

function makeRuinsSky(): string {
  const p = new Pix(960, 900);
  p.vgradient(0, 0, 960, 830, hex('#171a3a'), hex('#4c4478'));
  p.hgradient(0, 800, 960, 100, hex('#4c4478'), hex('#1e2030'));
  const rand = seededRandom(99);
  for (let i = 0; i < 120; i++) {
    const x = rand() * 960;
    const y = rand() * 160;
    p.rect(x, y, rand() < 0.2 ? 2 : 1, rand() < 0.2 ? 2 : 1, withAlpha([240, 240, 255, 255], 80 + rand() * 160));
  }
  return p.toDataUrl();
}

function makeRuinsMoon(): string {
  const p = new Pix(220, 160);
  p.circle(110, 70, 58, withAlpha([210, 225, 255, 255], 25));
  p.circle(110, 70, 44, withAlpha([230, 238, 255, 255], 55));
  p.circle(110, 70, 34, withAlpha([245, 248, 255, 255], 230));
  p.circle(98, 60, 6, withAlpha([200, 210, 235, 255], 80));
  p.circle(120, 84, 4, withAlpha([200, 210, 235, 255], 70));
  p.circle(118, 56, 3, withAlpha([200, 210, 235, 255], 60));
  return p.toDataUrl();
}

function makeRuinsWalls(): string {
  const p = new Pix(960, 180);
  const stone = hex('#414356');
  const stoneL = hex('#585b72');
  const rand = seededRandom(101);
  p.rect(0, 100, 960, 80, withAlpha(stone, 255));
  for (let i = 0; i < 26; i++) {
    const x = rand() * 960;
    const h = 20 + rand() * 70;
    const w = 10 + rand() * 30;
    p.rect(x, 140 - h, w, h + 40, withAlpha(stone, 240));
    p.rect(x + 2, 140 - h + 2, 2, h + 10, withAlpha(stoneL, 120));
    if (rand() < 0.5) p.polygon([[x, 140 - h], [x + w, 140 - h], [x + w / 2, 140 - h - 16]], withAlpha(stone, 230));
    for (let k = 0; k < 3; k++) p.rect(x + 3, 150 - h + k * 14, w - 6, 1, withAlpha([20, 20, 30, 255], 80));
  }
  // broken arch
  p.rect(400, 70, 26, 110, withAlpha(stone, 240));
  p.rect(560, 80, 26, 100, withAlpha(stone, 240));
  p.rect(400, 70, 186, 20, withAlpha(stone, 240));
  p.polygon([[400, 70], [470, 40], [520, 70]], withAlpha(stoneL, 200));
  return p.toDataUrl();
}

function makeRuinsPillars(): string {
  const p = new Pix(960, 160);
  const rand = seededRandom(107);
  for (let i = 0; i < 6; i++) {
    const x = 60 + i * 160 + rand() * 40;
    const h = 80 + rand() * 50;
    p.rect(x, 160 - h, 26, h, withAlpha(hex('#4a4c60'), 250));
    p.rect(x + 3, 160 - h, 6, h, withAlpha(hex('#6a6d84'), 160));
    p.rect(x - 6, 160 - h - 12, 38, 14, withAlpha(hex('#3a3b4c'), 250));
    p.rect(x - 4, 154, 34, 8, withAlpha(hex('#3a3b4c'), 250));
    for (let k = 0; k < 6; k++) p.rect(x, 160 - h + 10 + k * ((h - 20) / 6), 26, 2, withAlpha([25, 25, 35, 255], 80));
  }
  // distant glowing runes
  for (let i = 0; i < 12; i++) {
    p.rect(rand() * 960, 30 + rand() * 100, 2, 2, withAlpha(hex('#7fe0c8'), 140));
  }
  return p.toDataUrl();
}

function makeMist(): string {
  const p = new Pix(480, 60);
  const rand = seededRandom(111);
  for (let i = 0; i < 20; i++) {
    p.ellipse(rand() * 480, 20 + rand() * 30, 40 + rand() * 60, 8 + rand() * 12, withAlpha([180, 190, 255, 255], 20));
  }
  return p.toDataUrl();
}

function makeDojoSky(): string {
  const p = new Pix(960, 900);
  p.vgradient(0, 0, 960, 820, hex('#2f2a4e'), hex('#e8895a'));
  p.hgradient(0, 780, 960, 60, hex('#f0b26a'), hex('#f6d8a0'));
  p.circle(700, 610, 60, withAlpha([255, 220, 160, 255], 90));
  p.circle(700, 610, 42, withAlpha([255, 236, 190, 255], 210));
  for (let i = 0; i < 5; i++) p.rect(0, 560 + i * 14, 960, 2, withAlpha(hex('#e8a070'), 40));
  return p.toDataUrl();
}

function makeDojoHills(): string {
  const p = new Pix(960, 160);
  const rand = seededRandom(113);
  p.ellipse(240, 160, 300, 70, withAlpha(hex('#5b5a77'), 230));
  p.ellipse(700, 160, 340, 80, withAlpha(hex('#4a4a65'), 240));
  for (let i = 0; i < 30; i++) {
    const x = rand() * 960;
    const y = 120 + rand() * 30;
    p.rect(x, y, 2, 10, withAlpha(hex('#33334a'), 180));
    p.circle(x + 1, y - 2, 3, withAlpha(hex('#33334a'), 150));
  }
  return p.toDataUrl();
}

function makeDojoTemple(): string {
  const p = new Pix(960, 190);
  const wood = hex('#5b3a2a');
  const red = hex('#8f3a35');
  const roof = hex('#3a3244');
  // main hall
  p.rect(300, 90, 360, 100, withAlpha(hex('#2c2530'), 255));
  p.rect(310, 100, 340, 80, withAlpha(wood, 255));
  p.rect(316, 104, 328, 8, withAlpha(red, 200));
  for (let i = 0; i < 6; i++) p.rect(330 + i * 52, 100, 6, 84, withAlpha(hex('#3a271d'), 200));
  p.polygon([[280, 96], [480, 38], [680, 96], [640, 96], [480, 54], [320, 96]], withAlpha(roof, 255));
  p.polygon([[290, 96], [480, 44], [670, 96], [650, 84], [480, 52], [310, 84]], withAlpha(hex('#4a4058'), 220));
  p.rect(460, 52, 40, 4, withAlpha(hex('#d8b45a'), 180));
  // lanterns
  for (const x of [300, 650]) {
    p.rect(x - 2, 110, 4, 70, withAlpha(hex('#3a2a22'), 220));
    p.ellipse(x, 106, 10, 14, withAlpha(hex('#e8a24a'), 210));
    p.ellipse(x, 106, 5, 8, withAlpha(hex('#ffe0a0'), 220));
  }
  // trees at sides
  for (const x of [100, 850]) {
    p.rect(x, 100, 10, 80, withAlpha(hex('#3a2a22'), 220));
    p.circle(x + 5, 86, 30, withAlpha(hex('#3d5a44'), 230));
    p.circle(x - 14, 96, 20, withAlpha(hex('#324d3b'), 220));
    p.circle(x + 24, 98, 18, withAlpha(hex('#466a50'), 210));
  }
  // ground plane
  p.rect(0, 160, 960, 30, withAlpha(hex('#6b5846'), 255));
  return p.toDataUrl();
}

function makeSnowSky(): string {
  const p = new Pix(960, 900);
  p.vgradient(0, 0, 960, 840, hex('#7a95b0'), hex('#dfe9f2'));
  const rand = seededRandom(131);
  for (let i = 0; i < 70; i++) {
    p.circle(rand() * 960, rand() * 200, 1 + rand() * 2, withAlpha([255, 255, 255, 255], 120 + rand() * 100));
  }
  return p.toDataUrl();
}

function makeSnowMountains(): string {
  const p = new Pix(960, 200);
  const rand = seededRandom(137);
  for (let layer = 0; layer < 2; layer++) {
    const color = layer === 0 ? hex('#9db3c6') : hex('#718ea8');
    const points: [number, number][] = [[0, 200]];
    for (let x = 0; x <= 960; x += 50) {
      const peak = 60 + layer * 40 + rand() * 30;
      points.push([x, peak]);
    }
    points.push([960, 200]);
    p.polygon(points, withAlpha(color, 230));
    if (layer === 0) {
      for (let x = 40; x < 960; x += 100) {
        const peak = 60 + rand() * 12;
        p.polygon([[x - 18, peak + 20], [x, peak - 2], [x + 18, peak + 20]], withAlpha([245, 250, 255, 255], 200));
      }
    }
  }
  return p.toDataUrl();
}

function makeSnowPines(): string {
  const p = new Pix(960, 160);
  const rand = seededRandom(139);
  for (let i = 0; i < 30; i++) {
    const x = rand() * 960;
    const base = 130 + rand() * 20;
    const h = 30 + rand() * 40;
    p.rect(x - 2, base - h * 0.4, 4, h * 0.4, withAlpha(hex('#3a3a46'), 230));
    for (let k = 0; k < 3; k++) {
      const yy = base - h + k * h * 0.22;
      p.polygon([[x - 12 + k * 4, yy + 16], [x, yy], [x + 12 - k * 4, yy + 16]], withAlpha(hex('#2f4a46'), 235));
      p.polygon([[x - 8 + k * 3, yy + 12], [x, yy + 2], [x + 8 - k * 3, yy + 12]], withAlpha(hex('#dfeaf0'), 130));
    }
  }
  return p.toDataUrl();
}

/* --------------------------- generic generated bg ------------------------ */

export function makeTitleBackground(title: string, accent = '#f0a23a'): string {
  const p = new Pix(960, 540);
  p.vgradient(0, 0, 960, 540, hex('#0d1018'), hex('#1d2433'));
  const rand = seededRandom(hashString(title) || 7);
  for (let i = 0; i < 90; i++) {
    p.circle(rand() * 960, rand() * 340, rand() * 1.8 + 0.4, withAlpha([240, 245, 255, 255], 50 + rand() * 150));
  }
  // moon
  p.circle(760, 120, 80, withAlpha(hex(accent), 18));
  p.circle(760, 120, 54, withAlpha([250, 245, 230, 255], 34));
  p.circle(760, 120, 42, withAlpha([250, 248, 240, 255], 210));
  // mountains silhouette
  const mts: [number, number][] = [[0, 540], [0, 380]];
  for (let x = 0; x <= 960; x += 90) mts.push([x, 330 + Math.sin(x / 160) * 34 + rand() * 30]);
  mts.push([960, 540]);
  p.polygon(mts, withAlpha([18, 23, 34, 255], 255));
  const mts2: [number, number][] = [[0, 540], [0, 430]];
  for (let x = 0; x <= 960; x += 70) mts2.push([x, 400 + Math.sin(x / 90 + 2) * 24 + rand() * 20]);
  mts2.push([960, 540]);
  p.polygon(mts2, withAlpha([12, 16, 25, 255], 255));
  // ruin arches
  p.rect(120, 350, 20, 150, withAlpha([30, 36, 50, 255], 240));
  p.rect(260, 340, 20, 160, withAlpha([30, 36, 50, 255], 240));
  p.rect(120, 340, 160, 18, withAlpha([34, 40, 56, 255], 240));
  // glowing weapon shards
  for (let i = 0; i < 14; i++) {
    const x = rand() * 960;
    const y = 380 + rand() * 120;
    p.rect(x, y, 1, 2, withAlpha(hex(accent), 100));
  }
  return p.toDataUrl();
}
