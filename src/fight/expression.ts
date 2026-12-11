/* =========================================================================
   MUGEN-style trigger expression evaluator.
   Handles the arithmetic, comparisons, string constants, function calls and
   bare-argument triggers used by character CNS files.
   ========================================================================= */

export type TriggerValue = number | string | boolean;
export type TriggerFunction = (args: TriggerValue[], rawArgs: string[]) => TriggerValue;

export interface TriggerContext {
  /** Resolve a trigger/function by name. Return undefined for unknown. */
  call: (name: string, args: TriggerValue[], rawArgs: string[]) => TriggerValue | undefined;
  /** Constants such as pi, or numeric data values. */
  constants: Record<string, number>;
  /** Key used to cache compiled expressions. */
  cacheKey?: string;
  /**
   * Resolve a redirection (`enemy`, `player(2)`, `target`, `root`, ...) to an
   * evaluator for the remaining expression. Returning null/undefined means the
   * target does not exist, and the whole expression is false.
   */
  /**
   * Resolve a redirection pointer.
   *
   * `helper(id, index)` and `target(id, index)` take two arguments in Ikemen
   * (`compiler.go` OC_helper/OC_target pop both). The first narrows by id, the
   * second picks among the matches, so both must survive the split - a
   * `helper(7, 2)` that collapsed to id 7 picked the newest helper with that id
   * and read the wrong character's state.
   */
  redirect?: (
    target: string,
    index: number | null,
    subIndex: number | null,
  ) => ((source: string) => TriggerValue) | null;
}

type Token = {
  type: 'num' | 'str' | 'ident' | 'op' | 'eof';
  value: string;
  pos: number;
};

const BARE_ARG_FUNCS = new Set([
  'p2bodydist', 'p2dist', 'p2life', 'p2stateno', 'p2statetype', 'p2movetype', 'p2power',
  'p2facing', 'p2backedgebodydist', 'p2frontedgebodydist', 'p2defmul',
  'pos', 'vel', 'animelem', 'p2bodydist', 'screenpos', 'gethitvar',
]);

/* Functions whose argument is a *word*, not a value: `gethitvar(isbound)`,
   `hitdefvar(attr)`. The generic argument parser evaluates a bare identifier as
   a trigger call, so `gethitvar(isbound)` used to resolve `isbound` first
   (giving 0), pass 0 as the argument, and then look up hit-variable "0" - which
   never exists. Every one of these returned 0, always, so KFM's `SelfState`
   guard `!gethitvar(isbound)` fired on the first frame of a throw and released
   the victim before the throw animation could play. The argument is taken as
   text here instead. */
const WORD_ARG_FUNCS = new Set(['gethitvar', 'hitdefvar', 'projvar']);

const KEYWORD_STRINGS = new Set(['S', 'C', 'A', 'L', 'N', 'I', 'H', 'U', 'SP', 'SU']);

/** Replace `command = "Name"` with `command("Name")` and their != variants. */
/* Trigger redirection: `enemy, life`, `player(2), statetype = S`,
   `target, stateno = 820`, and `root, var(1)`. MUGEN evaluates everything after
   the comma against another entity. Without this the evaluator parsed the
   pointer name as a trigger, got a non-zero "handle", and *discarded* the rest
   of the expression - so `enemy, life > 0` meant "an enemy exists" and
   `enemy, life <= 0` meant the same thing, which silently inverts whatever the
   character's author wrote. */
const REDIRECTION = /^\s*(enemy|enemynear|player|target|partner|root|parent|helper|p2|p3|p4)\s*(?:\(\s*(-?\d+)\s*(?:,\s*(-?\d+)\s*)?\))?\s*,\s*(.+)$/is;

function preprocess(source: string): string {
  let result = source;
  result = result.replace(/\bcommand\s*=\s*"([^"]*)"/gi, (_m, name) => `command("${name.replace(/"/g, '\\"')}")`);
  result = result.replace(/\bcommand\s*!=\s*"([^"]*)"/gi, (_m, name) => `not command("${name.replace(/"/g, '\\"')}")`);
  // MUGEN allows a bare B in comparisons: statetype = A handled by tokenizer.
  return result;
}

/** Split `player(2), life > 0` into its redirection target and the rest. */
export function splitRedirection(
  source: string,
): { target: string; index: number | null; subIndex: number | null; rest: string } | null {
  const match = REDIRECTION.exec(source);
  if (!match) return null;
  return {
    target: match[1].toLowerCase(),
    index: match[2] === undefined ? null : Number(match[2]),
    subIndex: match[3] === undefined ? null : Number(match[3]),
    rest: match[4],
  };
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === ';') break;
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      let value = '';
      while (j < source.length && source[j] !== quote) {
        if (source[j] === '\\' && j + 1 < source.length) {
          value += source[j + 1];
          j += 2;
        } else {
          value += source[j];
          j++;
        }
      }
      tokens.push({ type: 'str', value, pos: i });
      i = j + 1;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(source[i + 1] ?? ''))) {
      let j = i;
      let seenDot = false;
      while (j < source.length) {
        const c = source[j];
        if (c === '.') { if (seenDot) break; seenDot = true; j++; continue; }
        if (!/[0-9]/.test(c)) break;
        j++;
      }
      tokens.push({ type: 'num', value: source.slice(i, j), pos: i });
      i = j;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i;
      while (j < source.length && /[a-zA-Z0-9_.]/.test(source[j])) j++;
      tokens.push({ type: 'ident', value: source.slice(i, j), pos: i });
      i = j;
      continue;
    }
    const three = source.slice(i, i + 3);
    const two = source.slice(i, i + 2);
    if (three === '**=' || two === '&&' || two === '||' || two === '^^' || two === '<=' || two === '>=' || two === '!=' || two === '==' || two === '**' || two === '<<' || two === '>>') {
      tokens.push({ type: 'op', value: two === '**' ? '**' : two, pos: i });
      i += 2;
      continue;
    }
    if ('+-*/%()<>=!&|^~?:,'.includes(ch)) {
      tokens.push({ type: 'op', value: ch, pos: i });
      i++;
      continue;
    }
    // Unknown character: skip rather than break the whole file.
    i++;
  }
  tokens.push({ type: 'eof', value: '', pos: source.length });
  return tokens;
}

class Parser {
  private tokens: Token[];
  private pos = 0;
  private context: TriggerContext;

  constructor(source: string, context: TriggerContext) {
    /* A redirection applies to the whole expression, so it is resolved here
       rather than in the grammar: the remaining text is evaluated against
       `context.redirect`, which the runtime points at the right fighter. A
       target that does not exist must read as 0/false, never as a handle. */
    const redirection = splitRedirection(source);
    const body = redirection ? redirection.rest : source;
    this.tokens = tokenize(preprocess(body));
    this.context = context;
    this.redirectTarget = redirection;
  }

  private redirectTarget: { target: string; index: number | null; subIndex: number | null; rest: string } | null = null;

  parse(): TriggerValue {
    const value = this.parseTernary();
    if (!this.redirectTarget) return value;
    /* The context supplies a separate evaluator for the redirected entity. A
       missing target (no enemy yet, no helper with that id) is false, which is
       what MUGEN reports - returning the handle would be a different bug. */
    const redirect = this.context.redirect;
    if (!redirect) return 0;
    const resolved = redirect(
      this.redirectTarget.target,
      this.redirectTarget.index,
      this.redirectTarget.subIndex,
    );
    if (!resolved) return 0;
    return resolved(this.redirectTarget.rest);
  }

  private peek(): Token {
    return this.tokens[this.pos];
  }

  private next(): Token {
    return this.tokens[this.pos++];
  }

  /** Look ahead without consuming (`peekAt(1)` is the token after `peek()`). */
  private peekAt(offset: number): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }

  private accept(value: string): boolean {
    if (this.peek().type === 'op' && this.peek().value === value) {
      this.pos++;
      return true;
    }
    if (this.peek().type === 'ident' && this.peek().value === value) {
      this.pos++;
      return true;
    }
    return false;
  }

  private expect(value: string): void {
    if (!this.accept(value)) {
      // Be permissive: MUGEN files contain malformed expressions.
    }
  }

  private parseTernary(): TriggerValue {
    const condition = this.parseOr();
    if (this.accept('?')) {
      const a = this.parseTernary();
      this.expect(':');
      const b = this.parseTernary();
      return truthy(condition) ? a : b;
    }
    return condition;
  }

  private parseOr(): TriggerValue {
    let left = this.parseAnd();
    while (this.peek().type === 'op' && (this.peek().value === '||' || this.peek().value === '^^')) {
      const op = this.next().value;
      const right = this.parseAnd();
      left = op === '^^' ? Number(truthy(left) !== truthy(right)) : Number(truthy(left) || truthy(right));
    }
    return left;
  }

  private parseAnd(): TriggerValue {
    let left = this.parseComparison();
    while (this.peek().type === 'op' && this.peek().value === '&&') {
      this.next();
      const right = this.parseComparison();
      left = Number(truthy(left) && truthy(right));
    }
    return left;
  }

  private parseComparison(): TriggerValue {
    let left = this.parseBitOr();
    while (this.peek().type === 'op' && ['=', '==', '!=', '<', '>', '<=', '>='].includes(this.peek().value)) {
      const op = this.next().value;
      const right = this.parseBitOr();
      switch (op) {
        case '=':
        case '==':
          left = Number(equalValues(left, right));
          break;
        case '!=':
          left = Number(!equalValues(left, right));
          break;
        case '<':
          left = Number(toNumber(left) < toNumber(right));
          break;
        case '>':
          left = Number(toNumber(left) > toNumber(right));
          break;
        case '<=':
          left = Number(toNumber(left) <= toNumber(right));
          break;
        case '>=':
          left = Number(toNumber(left) >= toNumber(right));
          break;
      }
    }
    return left;
  }

  private parseBitOr(): TriggerValue {
    let left = this.parseBitXor();
    while (this.peek().type === 'op' && this.peek().value === '|') {
      this.next();
      left = Math.trunc(toNumber(left)) | Math.trunc(toNumber(this.parseBitXor()));
    }
    return left;
  }

  private parseBitXor(): TriggerValue {
    let left = this.parseBitAnd();
    while (this.peek().type === 'op' && this.peek().value === '^') {
      this.next();
      left = Math.trunc(toNumber(left)) ^ Math.trunc(toNumber(this.parseBitAnd()));
    }
    return left;
  }

  private parseBitAnd(): TriggerValue {
    let left = this.parseShift();
    while (this.peek().type === 'op' && this.peek().value === '&') {
      this.next();
      left = Math.trunc(toNumber(left)) & Math.trunc(toNumber(this.parseShift()));
    }
    return left;
  }

  private parseShift(): TriggerValue {
    let left = this.parseAdd();
    while (this.peek().type === 'op' && (this.peek().value === '<<' || this.peek().value === '>>')) {
      const op = this.next().value;
      const right = Math.trunc(toNumber(this.parseAdd()));
      left = op === '<<' ? Math.trunc(toNumber(left)) << right : Math.trunc(toNumber(left)) >> right;
    }
    return left;
  }

  private parseAdd(): TriggerValue {
    let left = this.parseMul();
    while (this.peek().type === 'op' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.next().value;
      const right = this.parseMul();
      left = op === '+' ? toNumber(left) + toNumber(right) : toNumber(left) - toNumber(right);
    }
    return left;
  }

  private parseMul(): TriggerValue {
    let left = this.parseUnary();
    while (this.peek().type === 'op' && ['*', '/', '%'].includes(this.peek().value)) {
      const op = this.next().value;
      const right = this.parseUnary();
      const b = toNumber(right);
      if (op === '*') left = toNumber(left) * b;
      else if (op === '/') left = b === 0 ? 0 : toNumber(left) / b;
      else left = b === 0 ? 0 : toNumber(left) % b;
    }
    return left;
  }

  private parseUnary(): TriggerValue {
    if (this.accept('-')) return -toNumber(this.parseUnary());
    if (this.accept('+')) return toNumber(this.parseUnary());
    if (this.accept('!')) return Number(!truthy(this.parseUnary()));
    if (this.accept('~')) return ~Math.trunc(toNumber(this.parseUnary()));
    return this.parsePower();
  }

  private parsePower(): TriggerValue {
    let left = this.parsePrimary();
    while (this.peek().type === 'op' && this.peek().value === '**') {
      this.next();
      left = Math.pow(toNumber(left), toNumber(this.parseUnary()));
    }
    return left;
  }

  private parsePrimary(): TriggerValue {
    const token = this.next();
    if (token.type === 'num') return Number(token.value);
    if (token.type === 'str') return token.value;
    if (token.type === 'op' && token.value === '(') {
      const value = this.parseTernary();
      this.expect(')');
      return value;
    }
    if (token.type === 'ident') {
      const name = token.value;
      if (name.toLowerCase() === 'not') return Number(!truthy(this.parseUnary()));
      // Function call.
      if (this.peek().type === 'op' && this.peek().value === '(') {
        this.next();
        const args: TriggerValue[] = [];
        const rawArgs: string[] = [];
        const wordArgs = WORD_ARG_FUNCS.has(name.toLowerCase());
        if (!(this.peek().type === 'op' && this.peek().value === ')')) {
          for (;;) {
            const argToken = this.peek();
            /* A bare word argument stays a word: `gethitvar(isbound)` must
               key on "isbound", not on whatever the trigger `isbound`
               evaluates to. Quoted and numeric arguments parse as usual. */
            if (wordArgs && argToken.type === 'ident' && this.peekAt(1).type === 'op'
                && (this.peekAt(1).value === ')' || this.peekAt(1).value === ',')) {
              this.next();
              args.push(argToken.value);
              rawArgs.push(argToken.value);
            } else {
              const arg = this.parseTernary();
              args.push(arg);
              rawArgs.push(String(arg));
            }
            if (this.accept(',')) continue;
            break;
          }
        }
        this.expect(')');
        return this.callSafe(name, args, rawArgs);
      }
      // Bare argument trigger: p2bodydist X, pos y, animelem 2 etc.
      if (BARE_ARG_FUNCS.has(name.toLowerCase()) && this.peek().type === 'ident') {
        const arg = this.next().value;
        return this.callSafe(name, [arg], [arg]);
      }
      // Constants / known triggers.
      if (KEYWORD_STRINGS.has(name)) return name;
      const called = this.callSafe(name, [], []);
      if (called !== undefined) return called;
      const lower = name.toLowerCase();
      if (lower === 'true') return 1;
      if (lower === 'false') return 0;
      return name;
    }
    return 0;
  }

  private callSafe(name: string, args: TriggerValue[], rawArgs: string[]): TriggerValue {
    try {
      const result = this.context.call(name, args, rawArgs);
      if (result !== undefined) return result;
    } catch {
      /* fall through */
    }
    const constant = this.context.constants[name] ?? this.context.constants[name.toLowerCase()];
    if (typeof constant === 'number') return constant;
    const lower = name.toLowerCase();
    if (KEYWORD_STRINGS.has(name)) return name;
    if (lower === 'true') return 1;
    if (lower === 'false') return 0;
    return 0;
  }
}

export function toNumber(value: TriggerValue): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'boolean') return value ? 1 : 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function truthy(value: TriggerValue): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0 && !Number.isNaN(value);
  return value !== '' && value !== '0';
}

function equalValues(a: TriggerValue, b: TriggerValue): boolean {
  if (typeof a === 'string' || typeof b === 'string') {
    return String(a).toLowerCase() === String(b).toLowerCase();
  }
  return Math.abs(toNumber(a) - toNumber(b)) < 1e-6;
}

const cache = new Map<string, Token[]>();

/** Evaluate a trigger expression. Never throws; malformed expressions yield 0. */
export function evalTrigger(source: string, context: TriggerContext): TriggerValue {
  try {
    const parser = new Parser(source, context);
    return parser.parse();
  } catch {
    return 0;
  }
}

/** Validate and evaluate, returning an error message if parsing failed. */
export function testExpression(source: string, context: TriggerContext): { ok: boolean; value: TriggerValue; error?: string } {
  try {
    const parser = new Parser(source, context);
    const value = parser.parse();
    return { ok: true, value };
  } catch (error) {
    return { ok: false, value: 0, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Evaluate a numeric parameter that may contain a trigger expression. */
export function evalNumber(source: string | number | undefined, context: TriggerContext, fallback = 0): number {
  if (source === undefined) return fallback;
  if (typeof source === 'number') return source;
  return toNumber(evalTrigger(source, context));
}

/** Split a MUGEN comma list, respecting quoted strings. */
export function splitMugenList(source: string): string[] {
  const parts: string[] = [];
  let current = '';
  let inQuote = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '"') {
      inQuote = !inQuote;
      current += ch;
    } else if (ch === ',' && !inQuote) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim() !== '' || parts.length > 0) parts.push(current.trim());
  return parts;
}

export function parsePair(source: string): [string, string] {
  const parts = splitMugenList(source);
  return [parts[0] ?? '', parts[1] ?? ''];
}
