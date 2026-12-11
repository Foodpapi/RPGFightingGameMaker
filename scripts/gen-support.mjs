/* Regenerate the capability lists from the runtime source.
 *
 * A hand-maintained list of "supported triggers" rots. Worse, it rots in the
 * direction that matters: the compatibility report is what has to be believed,
 * and the expression evaluator answers an unknown name with the name itself -
 * which is truthy - so a wrong entry turns "unimplemented" into "works".
 *
 * This reads the controller switch out of `runtime.ts` and writes
 * `src/fight/mugen/support.ts`. `tests/controllers.test.ts` fails when the
 * committed file no longer matches, so the two cannot drift.
 */

import { readFileSync, writeFileSync } from 'node:fs';

const RUNTIME = 'src/fight/runtime.ts';
const SUPPORT = 'src/fight/mugen/support.ts';

const source = readFileSync(RUNTIME, 'utf8');

/** Names with a `case 'x':` in the runtime, excluding the display-only switch. */
const names = [...new Set(
  Array.from(source.matchAll(/case '([a-z0-9_.]+)'/g), (match) => match[1]),
)].sort();

/*
 * Parameter coverage, per controller, by reading which keys the runtime actually
 * asks for. Extracted rather than hand-listed on purpose: a hand-maintained list
 * is exactly how "Helper takes 36 parameters but we read 8" stayed invisible.
 *
 * Each `case 'a', 'b':` block in `executeController` is scanned for string
 * literals passed to the parameter readers (`get`, `number`, `numbers`,
 * `stringArg`). Blocks that fall through share their parameter set, which is
 * correct for aliases like `palfx`/`allpalfx`.
 */
function parameterVocabulary(source, startMarker, endMarker, defaultName) {
  const start = source.indexOf(startMarker);
  if (start < 0) return new Map();
  /* Slice to an explicit end marker rather than guessing where the method ends:
     the regex for "next method" silently matched an arrow function inside the
     body and cut every controller after it, which is why `Helper` and `Explod`
     reported as reading no parameters at all. */
  /* With no explicit end marker, find the next method declaration after this
     one - a method body is delimited by the next `  name(` at the same indent.
     Passing a fixed string instead is how the `ModifyExplod` region swallowed
     `HitDef` and `PalFX` and reported their parameters under the wrong name. */
  let end = -1;
  if (endMarker) {
    end = source.indexOf(endMarker, start + startMarker.length);
  } else {
    /* Anchor on the access modifier. Without it the pattern matched prose in
       the doc comment above the *next* method ("`bindtime` re-resolves the..."),
       so the region ran long and reported a neighbour's parameters. */
    const nextMethod = /\n  (?:private|public|protected|static)\s/g;
    nextMethod.lastIndex = start + startMarker.length;
    const match = nextMethod.exec(source);
    if (match) end = match.index;
  }
  const body = source.slice(start, end > start ? end : undefined);

  const byController = new Map();
  const lines = body.split('\n');

  /* Brace depth at the start of each line, ignoring braces inside strings and
     comments. This is what delimits a `case` arm: the arm runs from its label
     until the next label at the same depth. Tracking it line by line is the only
     way to tell `case 'bgpalfx': { ... }` (arm ends at the closing brace) from a
     fall-through group (`case 'a': case 'b': ...`). */
  const depths = [];
  let depth = 0;
  let inBlockComment = false;
  for (const line of lines) {
    depths.push(depth);
    let inString = null;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      const next = line[i + 1];
      if (inBlockComment) {
        if (ch === '*' && next === '/') { inBlockComment = false; i++; }
        continue;
      }
      if (inString) {
        if (ch === '\\') { i++; continue; }
        if (ch === inString) inString = null;
        continue;
      }
      if (ch === '/' && next === '*') { inBlockComment = true; i++; continue; }
      if (ch === '/' && next === '/') break;
      if (ch === '"' || ch === "'" || ch === '`') { inString = ch; continue; }
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
    }
  }

  const labels = lines.map((line) => [...line.matchAll(/case '([a-z0-9_.]+)'/g)].map((m) => m[1]));
  const reads = lines.map((line) => [...line.matchAll(/(?:get|numbers?|number|stringArg|pair)\(\s*'([a-z0-9_.]+)'/g)].map((m) => m[1]));

  /* Build the arms: consecutive label lines at the same depth form one group,
     and the group owns everything up to the next label at that depth. */
  for (let i = 0; i < lines.length; i++) {
    if (labels[i].length === 0) continue;
    /* The arm's depth is the depth *at the label*, not at the end of the line:
       `case 'x': {` opens a brace on the same line, so comparing end-of-line
       depths made two fall-through labels look like different arms. */
    /* `depths[i]` is the depth at the *start* of the line, which is exactly the
       depth the label sits at - a trailing `{` has not been counted yet. An
       earlier version tried to re-scan the line for the `case` keyword and its
       slice test never matched, so every arm depth came back as the end-of-line
       depth and fall-through groups were split apart. */
    const armDepth = depths[i];

    /* Collect the whole fall-through group first: consecutive label lines at the
       same depth, each optionally followed by another label line. Then the arm
       body is everything up to the next label line at this depth. */
    const group = [];
    let j = i;
    while (j < lines.length && labels[j].length > 0 && depths[j] === armDepth) {
      group.push(...labels[j]);
      j++;
    }
    let armEnd = j;
    while (armEnd < lines.length) {
      if (labels[armEnd].length > 0 && depths[armEnd] <= armDepth) break;
      armEnd++;
    }
    for (let k = j; k < armEnd; k++) {
      for (const key of reads[k]) {
        for (const caseName of group) {
          const set = byController.get(caseName) ?? new Set();
          set.add(key);
          byController.set(caseName, set);
        }
      }
    }
    i = armEnd - 1;
  }

  // A spawner method has no `case` labels; its controller name is given.
  if (defaultName) {
    const all = new Set();
    for (const line of reads) for (const key of line) all.add(key);
    if (all.size > 0) {
      const set = byController.get(defaultName) ?? new Set();
      for (const key of all) set.add(key);
      byController.set(defaultName, set);
    }
  }
  return byController;
}

/* A controller's parameters are read wherever its resolver lives: `runtime.ts`
   for most, but `Helper`/`Explod`/`Projectile` are built in `engine.ts` and the
   `HitDef` family in `runtime.ts`'s `resolveHitDef`. Scanning only the
   controller switch reported `helper.stateno` and `hitdef.damage` as "ignored",
   which was a measurement bug rather than a real gap - and a very misleading
   one, since it made parameter coverage look 20x worse than it is. */
const SOURCES = [RUNTIME, 'src/fight/engine.ts'];
const parameters = new Map();
for (const path of SOURCES) {
  const text = readFileSync(path, 'utf8');
  // Where each controller's parameters are actually read.
  const regions = path === RUNTIME
    ? [
        ['*', 'private executeController(', '\n  private '],
        /* These two are reached from the switch but read their own parameters,
           so the switch alone reports them as reading nothing. Following one
           level of delegation is what makes `ModifyExplod` and the target
           controllers measurable. */
        ['targetbind', '  private applyTargetController(', null],
      ]
    : [
        // These must be listed in source order: each region ends where the next
        // one begins, so `ModifyExplod` has to precede `Helper` (it does in the
        // file) or its region swallows the helper spawner.
        ['modifyexplod', '  modifyExplodFrom(', '  addHelperFrom('],
        ['helper', '  addHelperFrom(', '  addExplodFrom('],
        ['explod', '  addExplodFrom(', '  addProjectileFrom('],
        ['projectile', '  addProjectileFrom(', '/* ------------------------------ palettes'],
      ];
  // The spawner regions come from `engine.ts` but live in `text`, which is the
  // file being scanned; the runtime switch keeps the controller names it finds.
  for (const [controller, startMarker, endMarker] of regions) {
    const found = parameterVocabulary(
      text, startMarker, endMarker, controller === '*' ? null : controller,
    );
    if (controller !== '*') {
      const all = new Set();
      for (const keys of found.values()) for (const key of keys) all.add(key);
      const set = parameters.get(controller) ?? new Set();
      for (const key of all) set.add(key);
      parameters.set(controller, set);
      continue;
    }
    for (const [name, keys] of found) {
      const set = parameters.get(name) ?? new Set();
      for (const key of keys) set.add(key);
      parameters.set(name, set);
    }
  }
}
/* `HitDef` is one controller whose keys are read by a dedicated resolver. */
const hitdefKeys = new Set(
  [...readFileSync(RUNTIME, 'utf8').matchAll(/get\(\s*'([a-z0-9_.]+)'/g)].map((match) => match[1]),
);
// Only the keys that appear inside `resolveHitDef`, not the whole file.
const runtimeSource = readFileSync(RUNTIME, 'utf8');
const hitdefStart = runtimeSource.indexOf('export function resolveHitDef(');
if (hitdefStart >= 0) {
  /* Slice to the *end of the function*, not a fixed 8000 characters. The cap cut
     `resolveHitDef` off partway, so every key defined after it - `sparkxy`
     (609 references), `guard.hittime`, `air.type`, `envshake.*` - was reported
     as ignored even though the function reads it. Braces are counted from the
     opening `{` of the body so a nested object literal cannot end it early. */
  const open = runtimeSource.indexOf('{', hitdefStart);
  let depth = 0;
  let hitdefEnd = runtimeSource.length;
  for (let i = open; i < runtimeSource.length; i++) {
    const ch = runtimeSource[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) { hitdefEnd = i + 1; break; }
    }
  }
  const hitdefBody = runtimeSource.slice(hitdefStart, hitdefEnd);
  hitdefKeys.clear();
  /* `pair(...)` reads a two-value parameter, which is how `sparkxy` and the
     cornerpush offsets are written, so it belongs in the accessor list. */
  for (const match of hitdefBody.matchAll(/(?:get|numbers?|number|pair)\(\s*'([a-z0-9_.]+)'/g)) {
    hitdefKeys.add(match[1]);
  }
}
if (hitdefKeys.size > 0) parameters.set('hitdef', hitdefKeys);

const file = readFileSync(SUPPORT, 'utf8');
const pattern = /export const TRIGGER_NAMES: readonly string\[\] = [\s\S]*?\];\n/;
if (!pattern.test(file)) {
  console.error('Could not find TRIGGER_NAMES in ' + SUPPORT + '; is the file shape still right?');
  process.exit(1);
}

const lines = [];
for (let i = 0; i < names.length; i += 6) {
  lines.push("  '" + names.slice(i, i + 6).join("', '") + "',");
}
const literal = `export const TRIGGER_NAMES: readonly string[] = [\n${lines.join('\n')}\n];\n`;

/* Serialise the parameter map. A controller with no direct reads is omitted
   rather than emitted empty, so "we read nothing" and "we do not know" stay
   distinguishable. */
const paramPattern = /export const PARAMETER_KEYS: ReadonlyMap<string, ReadonlySet<string>> = new Map\(\[[\s\S]*?\n\]\);/;
const paramLines = ['export const PARAMETER_KEYS: ReadonlyMap<string, ReadonlySet<string>> = new Map(['];
for (const [controller, keys] of [...parameters].sort((a, b) => a[0].localeCompare(b[0]))) {
  if (keys.size === 0) continue;
  const list = [...keys].sort().map((key) => `'${key}'`).join(', ');
  paramLines.push(`  ['${controller}', new Set([${list}])],`);
}
paramLines.push(']);');
const paramLiteral = paramLines.join('\n') + '\n';

let output = file.replace(pattern, literal);
if (!paramPattern.test(output)) {
  console.error('Could not find PARAMETER_KEYS in ' + SUPPORT + '; is the file shape still right?');
  process.exit(1);
}
output = output.replace(paramPattern, paramLiteral);
writeFileSync(SUPPORT, output);
console.log(`${SUPPORT}: ${names.length} names, ${parameters.size} controllers with parameters, from ${RUNTIME}`);
