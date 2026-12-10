/* Shared helpers used by both the editor and the game runtime. */

export const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const deepClone = <T>(value: T): T => {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
};

export function uid(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'project';
}

export function escapeHtml(text: unknown): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(text: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function randomRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

export function formatDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) +
      ' · ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}

export function nextId(items: { id: number | string }[] | undefined, fallback = 1): number {
  if (!items || items.length === 0) return fallback;
  let max = 0;
  for (const item of items) max = Math.max(max, Number(item.id) || 0);
  return max + 1;
}

export function nextStringId(items: { id: string }[], fallback = 'new'): string {
  let n = 1;
  const used = new Set(items.map((i) => i.id));
  while (used.has(`${fallback}_${n}`)) n++;
  return `${fallback}_${n}`;
}

export function parseTint(color: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return [180, 180, 180];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function hexToRgba(hex: string, alpha = 255): [number, number, number, number] {
  const [r, g, b] = parseTint(hex);
  return [r, g, b, alpha];
}

export function shift(hex: string, amount: number): string {
  const [r, g, b] = parseTint(hex);
  const c = (v: number) => clamp(Math.round(v + amount), 0, 255).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

export function mixColor(a: string, b: string, t: number): string {
  const [ar, ag, ab] = parseTint(a);
  const [br, bg, bb] = parseTint(b);
  const c = (x: number, y: number) => Math.round(lerp(x, y, t)).toString(16).padStart(2, '0');
  return `#${c(ar, br)}${c(ag, bg)}${c(ab, bb)}`;
}

export function clone<T>(value: T): T {
  return deepClone(value);
}

export function choose<T>(items: T[], rand = Math.random): T {
  return items[Math.floor(rand() * items.length)];
}

export function weightedChoose<T>(items: { weight: number; item: T }[], rand = Math.random): T | null {
  const total = items.reduce((a, b) => a + Math.max(0, b.weight), 0);
  if (total <= 0) return null;
  let r = rand() * total;
  for (const entry of items) {
    r -= Math.max(0, entry.weight);
    if (r <= 0) return entry.item;
  }
  return items[items.length - 1]?.item ?? null;
}

/** Safe arithmetic parser for event script "value" fields such as "v[3] + 2". */
export function evalNumericExpression(
  source: string,
  resolveVariable: (id: number) => number,
  extra: Record<string, number> = {},
): number {
  const tokens: string[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < source.length && /[0-9.]/.test(source[j])) j++;
      tokens.push(source.slice(i, j));
      i = j;
      continue;
    }
    const varMatch = /^v\[(\d+)\]/i.exec(source.slice(i));
    if (varMatch) {
      tokens.push(String(resolveVariable(Number(varMatch[1]))));
      i += varMatch[0].length;
      continue;
    }
    const ident = /^[a-zA-Z_][a-zA-Z0-9_]*/.exec(source.slice(i));
    if (ident) {
      const name = ident[0];
      if (!(name in extra)) throw new Error(`Unknown value: ${name}`);
      tokens.push(String(extra[name]));
      i += name.length;
      continue;
    }
    const two = source.slice(i, i + 2);
    if (['**', '&&', '||', '<=', '>=', '==', '!='].includes(two)) {
      tokens.push(two);
      i += 2;
      continue;
    }
    if ('+-*/%()<>!?:'.includes(ch)) {
      tokens.push(ch);
      i++;
      continue;
    }
    throw new Error(`Unexpected character: ${ch}`);
  }
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];
  const parseExpr = (): number => {
    let left = parseComparison();
    if (peek() === '?') {
      next();
      const a = parseExpr();
      if (next() !== ':') throw new Error('Expected :');
      const b = parseExpr();
      left = left ? a : b;
    }
    return left;
  };
  const parseComparison = (): number => {
    let left = parseAdd();
    while (['==', '!=', '<', '>', '<=', '>='].includes(peek())) {
      const op = next();
      const right = parseAdd();
      const result =
        op === '==' ? Number(left === right) :
        op === '!=' ? Number(left !== right) :
        op === '<' ? Number(left < right) :
        op === '>' ? Number(left > right) :
        op === '<=' ? Number(left <= right) : Number(left >= right);
      left = result;
    }
    return left;
  };
  const parseAdd = (): number => {
    let left = parseMul();
    while (peek() === '+' || peek() === '-') {
      const op = next();
      const right = parseMul();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };
  const parseMul = (): number => {
    let left = parseUnary();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = next();
      const right = parseUnary();
      left = op === '*' ? left * right : op === '/' ? (right === 0 ? 0 : left / right) : left % right;
    }
    return left;
  };
  const parseUnary = (): number => {
    if (peek() === '-') { next(); return -parseUnary(); }
    if (peek() === '+') { next(); return parseUnary(); }
    if (peek() === '!') { next(); return Number(!parseUnary()); }
    if (peek() === '(') {
      next();
      const value = parseExpr();
      if (next() !== ')') throw new Error('Expected )');
      return value;
    }
    const t = next();
    if (t === undefined) throw new Error('Unexpected end');
    const n = Number(t);
    if (!Number.isFinite(n)) throw new Error(`Invalid number: ${t}`);
    return n;
  };
  const result = parseExpr();
  return Number.isFinite(result) ? result : 0;
}

export function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function downloadBlob(filename: string, data: BlobPart, mime = 'application/json') {
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function totalWeight(entries: { weight: number }[]): number {
  return entries.reduce((a, e) => a + Math.max(0, e.weight), 0);
}

/** Decode data URL into raw bytes (browser and Node). */
export function dataUrlToBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  if (typeof atob === 'function') {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  return Uint8Array.from(Buffer.from(base64, 'base64'));
}

export function bytesToDataUrl(bytes: Uint8Array, mime = 'image/png'): string {
  let base64: string;
  if (typeof btoa === 'function') {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
    }
    base64 = btoa(bin);
  } else {
    base64 = Buffer.from(bytes).toString('base64');
  }
  return `data:${mime};base64,${base64}`;
}

export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (...args: A) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}
