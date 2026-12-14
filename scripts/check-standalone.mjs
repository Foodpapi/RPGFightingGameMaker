/* Fail when the exportable player bundle is older than the game it plays.
 *
 * The bundle in `src/game/standaloneAssets.ts` is committed so the app builds
 * without a codegen step. The cost of that convenience is staleness: change the
 * fight engine, forget `npm run build:standalone`, and every exported game keeps
 * the old behaviour while the editor previews the new one. Nothing crashes, so
 * nothing tells you.
 *
 * `npm run build` and `npm test` both run this check (see package.json and
 * tests/standalone.test.ts), so a stale bundle is a build failure rather than a
 * silent difference between what you tested and what you shipped.
 */

import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sourceHash } from './build-standalone.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const generated = `${root}/src/game/standaloneAssets.ts`;

const text = await readFile(generated, 'utf8').catch(() => null);
if (!text) {
  console.error('The standalone player bundle is missing. Run `npm run build:standalone`.');
  process.exit(1);
}
const match = /STANDALONE_SOURCE_HASH = "([^"]+)"/.exec(text);
if (!match) {
  console.error('The standalone bundle has no source hash. Run `npm run build:standalone`.');
  process.exit(1);
}
const expected = await sourceHash(root);
if (match[1] !== expected) {
  console.error(
    `The standalone player bundle is stale (built from ${match[1]}, sources are ${expected}).\n` +
    'Exported games would ship old behaviour. Run `npm run build:standalone`.',
  );
  process.exit(1);
}
console.log(`standalone bundle is up to date (${expected}).`);
