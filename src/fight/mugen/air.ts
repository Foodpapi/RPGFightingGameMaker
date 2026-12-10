import { Box } from '../../data/types';
import { parseIni, readInt } from './ini';

/* MUGEN AIR animation parser. */

export interface AirFrame {
  group: number;
  image: number;
  offsetX: number;
  offsetY: number;
  /** Ticks; -1 means "hold this frame indefinitely". */
  ticks: number;
  flipH: boolean;
  flipV: boolean;
  blend: 'normal' | 'add' | 'sub';
  scaleX: number;
  scaleY: number;
  clsn1: Box[];
  clsn2: Box[];
}

export interface AirAnimation {
  id: number;
  frames: AirFrame[];
  loopStart: number;
  /** True when the final frame uses time = -1 (hold). */
  holdLast: boolean;
}

export interface AirFile {
  animations: Map<number, AirAnimation>;
  warnings: string[];
}

function parseClsn(text: string): Box[] {
  const boxes: Box[] = [];
  for (const line of text.split(/\r?\n/)) {
    const nums = line.trim().split(',').map((s) => Number.parseInt(s.trim(), 10));
    if (nums.length >= 4 && nums.every((n) => Number.isFinite(n))) {
      boxes.push({ x1: nums[0], y1: nums[1], x2: nums[2], y2: nums[3] });
    }
  }
  return boxes;
}

export function parseAir(text: string): AirFile {
  const warnings: string[] = [];
  const animations = new Map<number, AirAnimation>();
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let current: AirAnimation | null = null;
  let defaultClsn1: Box[] = [];
  let defaultClsn2: Box[] = [];
  let lastFrame: AirFrame | null = null;
  let expectingClsn: 1 | 2 | null = null;
  let expectingClsnCount = 0;

  const finish = () => {
    if (!current) return;
    if (current.frames.length === 0) {
      warnings.push(`Animation ${current.id} has no frames.`);
      animations.set(current.id, current);
      return;
    }
    current.holdLast = current.frames[current.frames.length - 1].ticks === -1;
    if (current.loopStart >= current.frames.length) current.loopStart = 0;
    animations.set(current.id, current);
  };

  for (let li = 0; li < lines.length; li++) {
    let line = lines[li];
    const commentIndex = line.indexOf(';');
    if (commentIndex >= 0) line = line.slice(0, commentIndex);
    line = line.trim();
    if (!line) continue;

    if (line.startsWith('[')) {
      finish();
      const m = /\[begin\s+action\s+(-?\d+)\]/i.exec(line);
      if (m) {
        current = { id: Number(m[1]), frames: [], loopStart: 0, holdLast: false };
        defaultClsn1 = [];
        defaultClsn2 = [];
        lastFrame = null;
        expectingClsn = null;
      } else {
        current = null;
      }
      continue;
    }
    if (!current) continue;

    if (/^loopstart\b/i.test(line)) {
      current.loopStart = current.frames.length;
      continue;
    }
    if (/^clsn/i.test(line)) {
      const m = /^clsn(1|2)(default)?\s*:\s*(\d+)/i.exec(line);
      if (!m) continue;
      const type = m[1] === '1' ? 1 : 2;
      const isDefault = !!m[2];
      const count = Number(m[3]);
      const boxText: string[] = [];
      let got = 0;
      for (let j = li + 1; j < lines.length && got < count; j++) {
        const candidate = lines[j].split(';')[0].trim();
        if (!candidate) continue;
        if (!/^[-\d]/.test(candidate)) break;
        const nums = candidate.split(',').map((s) => s.trim());
        if (nums.length < 4) break;
        boxText.push(candidate);
        got++;
        li = j;
      }
      const boxes = parseClsn(boxText.join('\n'));
      if (isDefault) {
        if (type === 1) defaultClsn1 = boxes;
        else defaultClsn2 = boxes;
      } else if (lastFrame) {
        if (type === 1) lastFrame.clsn1 = boxes;
        else lastFrame.clsn2 = boxes;
      }
      expectingClsn = null;
      continue;
    }
    const first = line[0];
    if (!(first >= '0' && first <= '9') && first !== '-') continue;
    const parts = line.split(',').map((s) => s.trim());
    if (parts.length < 5) continue;
    const frame: AirFrame = {
      group: readInt(parts[0]),
      image: readInt(parts[1]),
      offsetX: readInt(parts[2]),
      offsetY: readInt(parts[3]),
      ticks: readInt(parts[4], 1),
      flipH: false,
      flipV: false,
      blend: 'normal',
      scaleX: 1,
      scaleY: 1,
      clsn1: defaultClsn1.map((b) => ({ ...b })),
      clsn2: defaultClsn2.map((b) => ({ ...b })),
    };
    if (parts[5]) {
      if (/h/i.test(parts[5])) frame.flipH = true;
      if (/v/i.test(parts[5])) frame.flipV = true;
    }
    if (parts[6]) {
      const trans = parts[6].toLowerCase();
      if (trans.includes('add') || trans === 'a' || trans === 'a1') frame.blend = 'add';
      else if (trans.includes('sub')) frame.blend = 'sub';
    }
    // X and Y scale (MUGEN 1.1)
    if (parts[7] && Number.isFinite(Number(parts[7]))) frame.scaleX = Number(parts[7]);
    if (parts[8] && Number.isFinite(Number(parts[8]))) frame.scaleY = Number(parts[8]);
    current.frames.push(frame);
    lastFrame = frame;
    expectingClsn = null;
  }
  finish();
  return { animations, warnings };
}
