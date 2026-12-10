/* MUGEN .def / .cns / .cmd INI-style parser that preserves duplicate sections. */

export interface IniSection {
  name: string;
  /** Lower-cased name used for lookups. */
  key: string;
  values: Record<string, string>;
  /** Values in original order, including duplicate keys. */
  entries: { key: string; value: string }[];
  index: number;
}

export interface IniFile {
  sections: IniSection[];
  get: (section: string, key: string, fallback?: string) => string;
  getSection: (section: string) => IniSection | undefined;
  getSections: (section: string) => IniSection[];
  all: (section: string, key: string) => string[];
}

function stripComment(line: string): string {
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') inQuote = !inQuote;
    else if (line[i] === ';' && !inQuote) return line.slice(0, i);
  }
  return line;
}

export function parseIni(text: string): IniFile {
  const sections: IniSection[] = [];
  let current: IniSection | null = null;
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let ordinal = 0;
  for (const raw of lines) {
    const line = stripComment(raw).trim();
    if (!line) continue;
    if (line.startsWith('[') && line.includes(']')) {
      const name = line.slice(1, line.indexOf(']')).trim();
      current = { name, key: name.toLowerCase(), values: {}, entries: [], index: ordinal++ };
      sections.push(current);
      continue;
    }
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    if (!current) {
      current = { name: '', key: '', values: {}, entries: [], index: ordinal++ };
      sections.push(current);
    }
    const key = line.slice(0, eq).trim().toLowerCase();
    let value = line.slice(eq + 1).trim();
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) value = value.slice(1, -1);
    current.values[key] = value;
    current.entries.push({ key, value });
  }
  const get = (section: string, key: string, fallback = '') => {
    const s = sections.find((x) => x.key === section.toLowerCase());
    return s?.values[key.toLowerCase()] ?? fallback;
  };
  const getSection = (section: string) => sections.find((s) => s.key === section.toLowerCase());
  const getSections = (section: string) => sections.filter((s) => s.key === section.toLowerCase());
  const all = (section: string, key: string) => {
    const out: string[] = [];
    for (const s of sections) {
      if (s.key !== section.toLowerCase()) continue;
      for (const e of s.entries) if (e.key === key.toLowerCase()) out.push(e.value);
    }
    return out;
  };
  return { sections, get, getSection, getSections, all };
}

export function splitList(value: string): string[] {
  return value.split(',').map((s) => s.trim()).filter(Boolean);
}

export function parseNumberList(value: string, fallback = 0): number[] {
  return splitList(value).map((v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  });
}

export function readInt(value: string | undefined, fallback = 0): number {
  if (value === undefined) return fallback;
  const n = Number.parseInt(value.trim(), 10);
  return Number.isFinite(n) ? n : fallback;
}

export function readFloat(value: string | undefined, fallback = 0): number {
  if (value === undefined) return fallback;
  const n = Number.parseFloat(value.trim());
  return Number.isFinite(n) ? n : fallback;
}
