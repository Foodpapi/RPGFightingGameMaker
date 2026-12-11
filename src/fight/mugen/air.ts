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
  /**
   * Clsn3 is MUGEN's *size box*: the push box and the source of the `Width`
   * parameters, `p2bodydist` and the screen-edge distances. Without it every
   * body-distance trigger has to fall back to a constant guess.
   */
  clsn3: Box[];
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
  let defaultClsn3: Box[] = [];
  let lastFrame: AirFrame | null = null;
  let expectingClsn: 1 | 2 | 3 | null = null;
  let expectingClsnCount = 0;
  // Per-frame box groups opened since the last frame line, one per Clsn type.
  const pending = new Map<1 | 2 | 3, Box[]>();

  const finish = () => {
    if (!current) return;
    if (current.frames.length === 0) {
      warnings.push(`Animation ${current.id} has no frames.`);
      animations.set(current.id, current);
      return;
    }
    current.holdLast = current.frames[current.frames.length - 1].ticks === -1;
    if (current.loopStart >= current.frames.length) current.loopStart = -1;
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
        // MUGEN animations do not loop unless the block declares a LoopStart
        // line; -1 therefore means "play once and hold the last frame". Using
        // 0 here made every attack animation loop forever, so states such as
        // Kung Fu Man's stand light punch never reached their ChangeState end.
        current = { id: Number(m[1]), frames: [], loopStart: -1, holdLast: false };
        defaultClsn1 = [];
        defaultClsn2 = [];
        defaultClsn3 = [];
        lastFrame = null;
        expectingClsn = null;
        pending.clear();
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
    // Hitbox declarations arrive in four flavours:
    //   Clsn2Default: 2      followed by plain "x1,y1,x2,y2" lines
    //   Clsn2: 2             same, but only for the next frame
    //   Clsn2Default: 2      followed by indexed "Clsn2[0] = x1,y1,x2,y2" lines
    //   Clsn1[2] = x1,y1,x2,y2   a single inline box
    // Kung Fu Man mixes the "Default:" header with indexed entries, which the
    // original reader silently skipped, leaving him with no hurtboxes.
    if (/^clsn/i.test(line)) {
      const inline = /^clsn(1|2|3)\s*\[\s*\d+\s*\]\s*=\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)/i.exec(line);
      if (inline) {
        const type = Number(inline[1]) as 1 | 2 | 3;
        const box: Box = {
          x1: Number(inline[2]), y1: Number(inline[3]), x2: Number(inline[4]), y2: Number(inline[5]),
        };
        // Indexed entries extend the group that is currently open. A group is
        // opened by a Clsn header and closed by the next frame line. Clsn1 and
        // Clsn2 groups are tracked independently.
        const group = pending.get(type) ?? [];
        group.push(box);
        pending.set(type, group);
        continue;
      }
      const m = /^clsn(1|2|3)(default)?\s*:\s*(\d+)/i.exec(line);
      if (!m) continue;
      const type = Number(m[1]) as 1 | 2 | 3;
      const isDefault = !!m[2];
      const count = Number(m[3]);
      const boxes: Box[] = [];
      let got = 0;
      for (let j = li + 1; j < lines.length && got < count; j++) {
        const candidate = lines[j].split(';')[0].trim();
        if (!candidate) continue;
        const indexed = /^clsn[123]\s*\[\s*\d+\s*\]\s*=\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)/i.exec(candidate);
        if (indexed) {
          boxes.push({
            x1: Number(indexed[1]), y1: Number(indexed[2]), x2: Number(indexed[3]), y2: Number(indexed[4]),
          });
        } else if (/^[-\d]/.test(candidate)) {
          const nums = candidate.split(',').map((value) => value.trim());
          if (nums.length < 4) break;
          boxes.push({ x1: Number(nums[0]), y1: Number(nums[1]), x2: Number(nums[2]), y2: Number(nums[3]) });
        } else {
          break;
        }
        got++;
        li = j;
      }
      if (isDefault) {
        if (type === 1) defaultClsn1 = boxes;
        else if (type === 2) defaultClsn2 = boxes;
        else defaultClsn3 = boxes;
      }
      // Whether default or per-frame, this group applies to the next frame
      // (a default is also remembered for every later frame).
      pending.set(type, [...boxes]);
      expectingClsn = null;
      continue;
    }

    const first = line[0];
    if (!(first >= '0' && first <= '9') && first !== '-') continue;
    const parts = line.split(',').map((s) => s.trim());
    if (parts.length < 5) continue;
    // Boxes declared before the first frame belong to that frame only; boxes
    // declared after a frame belong to the *next* one.
    const carried1 = pending.get(1) ?? null;
    const carried2 = pending.get(2) ?? null;
    const carried3 = pending.get(3) ?? null;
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
      clsn1: (carried1 ?? defaultClsn1).map((b) => ({ ...b })),
      clsn2: (carried2 ?? defaultClsn2).map((b) => ({ ...b })),
      clsn3: (carried3 ?? defaultClsn3).map((b) => ({ ...b })),
    };
    pending.clear();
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
