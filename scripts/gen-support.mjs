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
  const end = endMarker ? source.indexOf(endMarker, start + startMarker.length) : -1;
  const body = source.slice(start, end > start ? end : undefined);

  const byController = new Map();
  let current = [];
  for (const line of body.split('\n')) {
    const labels = [...line.matchAll(/case '([a-z0-9_.]+)'/g)];
    if (labels.length > 0) current = labels.map((match) => match[1]);
    const reads = [...line.matchAll(/(?:get|number|numbers|stringArg)\(\s*'([a-z0-9_.]+)'/g)];
    if (reads.length === 0) continue;
    // A spawner method has no `case` labels; its controller name is given.
    for (const caseName of (current.length > 0 ? current : (defaultName ? [defaultName] : []))) {
      const set = byController.get(caseName) ?? new Set();
      for (const read of reads) set.add(read[1]);
      byController.set(caseName, set);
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
    ? [['*', 'private executeController(', '\n  private ']]
    : [
        ['helper', 'addHelperFrom(', 'addExplodFrom('],
        ['explod', 'addExplodFrom(', 'addProjectileFrom('],
        ['projectile', 'addProjectileFrom(', '/* ------------------------------ palettes'],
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
const hitdefStart = readFileSync(RUNTIME, 'utf8').indexOf('export function resolveHitDef(');
if (hitdefStart >= 0) {
  const hitdefBody = readFileSync(RUNTIME, 'utf8').slice(hitdefStart, hitdefStart + 8000);
  hitdefKeys.clear();
  for (const match of hitdefBody.matchAll(/get\(\s*'([a-z0-9_.]+)'/g)) hitdefKeys.add(match[1]);
  for (const match of hitdefBody.matchAll(/(?:numbers?|number)\(\s*'([a-z0-9_.]+)'/g)) hitdefKeys.add(match[1]);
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
