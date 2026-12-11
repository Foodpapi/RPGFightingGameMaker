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

writeFileSync(SUPPORT, file.replace(pattern, literal));
console.log(`${SUPPORT}: ${names.length} names from ${RUNTIME}`);
