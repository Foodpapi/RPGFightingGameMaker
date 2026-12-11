/* Does this engine really answer what real characters ask for?
 *
 * `capability.ts` scores one character. This module scores a set of them, which
 * is the question a player actually has: "I downloaded a random character from
 * a MUGEN archive - will it play?" A single flagship character is a bad proxy,
 * because the characters an engine ships as demos are the ones its author has
 * already made work.
 *
 * The numbers here are reference-weighted: a trigger used 400 times in a
 * `common1.cns`-style file counts 400 times, because that is 400 places where
 * getting it wrong changes what the character does.
 */

import { auditCharacter, triggerNames } from './capability.ts';
import type { CapabilityReport, UnsupportedItem, CapabilitySupport } from './capability.ts';

/** A character reduced to what the audit needs: its state list and triggers. */
export interface CorpusEntry {
  name: string;
  states: { id: number; controllers: { type: string; triggers: string[] }[] }[];
}

export interface CorpusReport {
  characters: number;
  /** Every character scored, worst first - the one to fix next. */
  perCharacter: { name: string; report: CapabilityReport }[];
  /** Union of what the corpus asked for and the engine could not answer. */
  missingTriggers: UnsupportedItem[];
  missingControllers: UnsupportedItem[];
  /** Share of trigger references answered across the whole corpus. */
  triggerCoverage: number;
  controllerCoverage: number;
  /** Reference-weighted overall share. */
  overall: number;
  totals: { triggerReferences: number; controllerReferences: number };
}

/** Score several characters and merge their gaps. */
export function auditCorpus(entries: CorpusEntry[], support: CapabilitySupport): CorpusReport {
  const perCharacter = entries
    .map((entry) => ({ name: entry.name, report: auditCharacter(entry.states, support) }))
    .sort((a, b) => a.report.overall - b.report.overall);

  const merge = (pick: (report: CapabilityReport) => UnsupportedItem[]): UnsupportedItem[] => {
    const merged = new Map<string, UnsupportedItem>();
    for (const { report } of perCharacter) {
      for (const item of pick(report)) {
        const existing = merged.get(item.name);
        if (!existing) {
          merged.set(item.name, { ...item, states: [...item.states] });
          continue;
        }
        existing.references += item.references;
        for (const state of item.states) {
          if (!existing.states.includes(state)) existing.states.push(state);
        }
      }
    }
    return [...merged.values()].sort((a, b) => b.references - a.references);
  };

  const triggerReferences = perCharacter.reduce((total, entry) => total + entry.report.totals.triggerReferences, 0);
  const controllerReferences = perCharacter.reduce((total, entry) => total + entry.report.totals.controllerReferences, 0);
  const missingTriggerRefs = perCharacter.reduce(
    (total, entry) => total + entry.report.missingTriggers.reduce((sum, item) => sum + item.references, 0), 0,
  );
  const missingControllerRefs = perCharacter.reduce(
    (total, entry) => total + entry.report.missingControllers.reduce((sum, item) => sum + item.references, 0), 0,
  );
  const references = triggerReferences + controllerReferences;
  const answered = references - missingTriggerRefs - missingControllerRefs;

  return {
    characters: entries.length,
    perCharacter,
    missingTriggers: merge((report) => report.missingTriggers),
    missingControllers: merge((report) => report.missingControllers),
    triggerCoverage: triggerReferences === 0 ? 1 : (triggerReferences - missingTriggerRefs) / triggerReferences,
    controllerCoverage: controllerReferences === 0 ? 1 : (controllerReferences - missingControllerRefs) / controllerReferences,
    overall: references === 0 ? 1 : answered / references,
    totals: { triggerReferences, controllerReferences },
  };
}

/** Re-export so callers do not need to reach into `capability`. */
export { triggerNames };
