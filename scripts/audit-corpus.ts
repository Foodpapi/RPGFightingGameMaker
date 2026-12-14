/* Measure how much of real characters this engine can actually answer.
 *
 *   node --experimental-strip-types scripts/audit-corpus.ts <folder> [<folder>...]
 *
 * Each folder is a character: its .cns/.cmd/.st files are scanned for
 * controllers and trigger expressions, and every name is scored against what
 * the runtime implements. The headline number is *reference-weighted* - a
 * trigger used 400 times counts 400 times - because that is the honest measure
 * of "how much of this character behaves as written".
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
// Node's type-stripping loader needs the extension; the bundler prefers it too.
import { auditCorpus } from '../src/fight/mugen/corpus.ts';
import type { CorpusEntry } from '../src/fight/mugen/corpus.ts';
import { ALL_RUNTIME_NAMES, CONTROLLER_NO_OPS, PARAMETER_KEYS, SUPPORTED_TRIGGERS } from '../src/fight/mugen/support.ts';

const folders = process.argv.slice(2);
if (folders.length === 0) {
  console.error('usage: audit-corpus.ts <character-folder> [more...]');
  process.exit(2);
}

const walk = (dir: string, out: string[] = []): string[] => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
};

/** Read a character's states the way the importer does: `[State n]` blocks. */
function readCharacter(folder: string): CorpusEntry {
  const states = new Map<number, {
    id: number;
    controllers: { type: string; triggers: string[]; params: { key: string; value: string }[] }[];
  }>();
  for (const file of walk(folder)) {
    if (!/\.(cns|cmd|st)$/i.test(file)) continue;
    // Windows-1252 is what MUGEN files almost always are; latin1 never throws.
    const lines = readFileSync(file, 'latin1').split(/\r?\n/);
    let current: {
      id: number;
      controllers: { type: string; triggers: string[]; params: { key: string; value: string }[] }[];
    } | null = null;
    let controller: { type: string; triggers: string[]; params: { key: string; value: string }[] } | null = null;
    for (const raw of lines) {
      const line = raw.replace(/;.*$/, '').trim();
      if (!line) continue;
      const header = /^\[([^\]]+)\]/.exec(line);
      if (header) {
        const state = /^state\s+(-?\d+)/i.exec(header[1]);
        if (state) {
          const id = Number(state[1]);
          current = states.get(id) ?? { id, controllers: [] };
          states.set(id, current);
          controller = null;
        } else if (/^statedef\b/i.test(header[1])) {
          current = null;
          controller = null;
        }
        continue;
      }
      if (!current) continue;
      const type = /^type\s*=\s*([a-z0-9_]+)/i.exec(line);
      if (type) {
        controller = { type: type[1].toLowerCase(), triggers: [], params: [] };
        current.controllers.push(controller);
        continue;
      }
      const trigger = /^trigger\w*\s*=\s*(.+)$/i.exec(line);
      if (trigger && controller) {
        controller.triggers.push(trigger[1]);
        continue;
      }
      // Everything else inside a [State] block is a controller parameter.
      const param = /^([a-z0-9_.]+)\s*=\s*(.*)$/i.exec(line);
      if (param && controller) controller.params.push({ key: param[1].toLowerCase(), value: param[2] });
    }
  }
  return { name: basename(folder), states: [...states.values()] };
}

const entries = folders.map(readCharacter);
const report = auditCorpus(entries, {
  known: ALL_RUNTIME_NAMES,
  controllerNoOps: CONTROLLER_NO_OPS,
  triggers: SUPPORTED_TRIGGERS,
  parameters: PARAMETER_KEYS,
});

const pct = (value: number): string => `${(value * 100).toFixed(2)}%`;
console.log(`characters ${report.characters}`);
console.log(`trigger references   ${report.totals.triggerReferences}  (${pct(report.triggerCoverage)} answered)`);
console.log(`controller references ${report.totals.controllerReferences}  (${pct(report.controllerCoverage)} answered)`);
console.log(`parameter references  ${report.totals.parameterReferences}  (${pct(report.parameterCoverage)} read)`);
console.log(`overall               ${pct(report.overall)}`);
console.log('');
for (const { name, report: one } of report.perCharacter) {
  const gaps = [...one.missingControllers, ...one.missingTriggers];
  const detail = gaps.length === 0
    ? 'complete'
    : gaps.slice(0, 6).map((gap) => `${gap.name} x${gap.references}`).join(', ');
  console.log(`${pct(one.overall).padStart(7)}  ${name}  ${detail}`);
}
if (report.missingControllers.length > 0 || report.missingTriggers.length > 0) {
  console.log('');
  if (report.missingControllers.length > 0) {
    console.log('unimplemented controllers: ' + report.missingControllers.map((item) => `${item.name}(${item.references})`).join(' '));
  }
  if (report.missingTriggers.length > 0) {
    console.log('unimplemented triggers:    ' + report.missingTriggers.map((item) => `${item.name}(${item.references})`).join(' '));
  }
  if (report.missingParameters.length > 0) {
    console.log('ignored parameters:        ' + report.missingParameters
      .slice(0, 30)
      .map((item) => `${item.controller}.${item.key}(${item.references})`)
      .join(' '));
  }
}
