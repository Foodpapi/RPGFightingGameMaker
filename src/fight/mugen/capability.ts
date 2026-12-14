/* What a character asks for, and what this engine can answer.
 *
 * The gap between "imports" and "plays as its author intended" is almost never
 * a crash. It is an unimplemented trigger reading as `1` (the evaluator returns
 * the name, and a non-empty string is truthy), an unimplemented controller
 * quietly doing nothing, or a helper/explod that never appears. All three fail
 * silently, so an importer that only reports "63 sprites were missing" tells you
 * what is *broken*, not what is *unsupported*.
 *
 * This module walks the parsed character - every state, controller and trigger
 * in every CNS/CMD file - and reports each name against what the runtime
 * implements. The result is a per-character compatibility sheet, which is the
 * only honest way to say "this character will play correctly" or "these three
 * features are missing".
 */

/** Controller names the runtime has a `case` for (the authoritative list). */
export interface CapabilitySupport {
  /** Every name the runtime has a `case` for (controllers and triggers share it). */
  known: ReadonlySet<string>;
  /** Controllers the runtime deliberately accepts as no-ops, with a reason. */
  controllerNoOps: ReadonlyMap<string, string>;
  /** Runtime answers this trigger/function. */
  triggers: ReadonlySet<string>;
  /**
   * Parameter keys the runtime reads, by controller.
   *
   * A controller can be fully implemented and still ignore half its parameters.
   * That is the failure mode with the worst ratio of damage to visibility: the
   * helper spawns, the explod appears, and the one key the author relied on is
   * silently dropped.
   */
  parameters?: ReadonlyMap<string, ReadonlySet<string>>;
}

export interface UnsupportedItem {
  name: string;
  /** How many times the character refers to it across its files. */
  references: number;
  /** States that use it, for pointing the author at the right place. */
  states: number[];
  kind: 'controller' | 'trigger';
}

/**
 * Controllers whose parameters change behaviour (rather than only presentation
 * or bookkeeping). These are the ones where an ignored key is a visible bug, so
 * they are the ones worth reporting per-key.
 */
export const PARAMETER_CONTROLLERS: readonly string[] = [
  'helper', 'explod', 'modifyexplod', 'bindtotarget', 'bindtoparent', 'targetbind',
  'hitdef', 'projectile', 'palfx', 'afterimage', 'envshake', 'width', 'playerpush',
];

/** A controller parameter the runtime never reads. */
export interface UnsupportedParameter {
  controller: string;
  key: string;
  references: number;
}

export interface CapabilityReport {
  /** Controllers with no runtime behaviour at all. */
  missingControllers: UnsupportedItem[];
  /** Controllers that run but do nothing, with the reason. */
  noopControllers: UnsupportedItem[];
  /** Trigger names the runtime cannot answer (they read as truthy). */
  missingTriggers: UnsupportedItem[];
  /** Share of controller references the engine actually acts on, 0..1. */
  controllerCoverage: number;
  /** Share of trigger references the engine can evaluate, 0..1. */
  triggerCoverage: number;
  /** A single headline number: references answered / references seen. */
  overall: number;
  /** Parameters on behaviour-changing controllers that the runtime ignores. */
  missingParameters: UnsupportedParameter[];
  /** Share of parameter references on those controllers that are read. */
  parameterCoverage: number;
  totals: {
    controllers: number;
    controllerReferences: number;
    triggers: number;
    triggerReferences: number;
    parameterReferences: number;
  };
}

/** Anything the runtime never sees because it is a keyword or a parameter. */
/*
 * Keywords and section keys that look like calls but are not triggers.
 *
 * `time` and `value` are deliberately absent: both are real triggers, and
 * excluding them silently under-reported coverage by exactly the triggers most
 * characters use most. `value` is the `[State]` redirect in `ChangeState`; the
 * scanner only sees trigger expressions, where `value` is MUGEN's own trigger.
 */
const NOT_TRIGGERS = new Set([
  'if', 'else', 'true', 'false', 'not', 'and', 'or', 'xor',
  'trigger1', 'trigger2', 'triggerall', 'persistent', 'ignorehitpause',
]);

/**
 * Extract trigger expressions from a controller's already-parsed trigger lines.
 *
 * The parser keeps the raw expression text (`controller.triggers`), so this is
 * a token scan rather than a second parser: take every identifier that is
 * followed by `(`, `=`, `!=`, `<`, `>` or the end of the expression, and drop
 * the ones on the right of a comparison (those are values, not calls). The
 * distinction that matters is `life > 0` (call) versus `stateno = 200` (call
 * plus a literal), so identifiers followed by an operator are still calls.
 */
export function triggerNames(expression: string): string[] {
  const names: string[] = [];
  // A quoted string is a value, never a call: `name = "Kung Fu Man"` must not
  // contribute the words in the name. Strip the contents but keep the quotes so
  // the comparison scrub below still sees a right-hand side.
  const source = expression.replace(/"[^"]*"/g, '""');

  // Walk the expression separating *grouping* parentheses from *call*
  // parentheses. `(ctrl || stateno = 40)` is a parenthesised condition and its
  // calls count; `ifelse(a, b, c)` is a function call and only `ifelse` counts,
  // because the arguments are values this walk must not treat as triggers.
  // Telling them apart is a look-behind: an opening bracket that follows an
  // identifier is a call, one that follows an operator (or starts the string)
  // is grouping.
  let out = '';
  for (let i = 0; i < source.length; i++) {
    if (source[i] !== '(') {
      out += source[i];
      continue;
    }
    const before = out.trimEnd();
    const isCall = /[a-z0-9_]$/i.test(before);
    if (!isCall) {
      out += '(';
      continue;
    }
    // Skip the balanced argument list, keeping the function name already in
    // `out`.
    let depth = 0;
    for (; i < source.length; i++) {
      if (source[i] === '(') depth++;
      else if (source[i] === ')') {
        depth--;
        if (depth === 0) break;
      }
    }
    out += ' ';
  }

  const segments = [out];

  for (const raw of segments) {
    // Drop the right-hand side of every comparison. It may be a comma-separated
    // run of literals (`hitdefattr = SC, NA, SA, HA`), a number, a bare
    // statetype letter or a quoted string; none of them are calls. The
    // lookbehind keeps the trigger's own last letter (`roundstate = 0` must not
    // decay into `roundstat`).
    const scrubbed = raw.replace(
      /(?<![<>!=])(?:<=|>=|!=|==|=|<|>)(?:\s*,\s*|\s*(?:"[^"]*"|-?\d+(?:\.\d+)?(?:[a-z]\w*)?|-?[a-z0-9_]+(?:\.[a-z0-9_]+)?))*/gi,
      ' ',
    );
    for (const match of scrubbed.matchAll(/([a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)*)/gi)) {
      const name = match[1].toLowerCase();
      if (NOT_TRIGGERS.has(name)) continue;
      // Single letters are statetype/movetype literals (`A`, `S`, `C`, `L`) and
      // axis arguments (`p2bodydist X`), never triggers.
      if (name.length < 2) continue;
      names.push(name);
    }
  }
  return names;
}

function add(
  bucket: Map<string, UnsupportedItem>,
  name: string,
  kind: UnsupportedItem['kind'],
  state: number,
): void {
  const existing = bucket.get(name);
  if (existing) {
    existing.references++;
    if (!existing.states.includes(state)) existing.states.push(state);
    return;
  }
  bucket.set(name, { name, references: 1, states: [state], kind });
}

/**
 * Score one character's parsed states against the runtime's capability sets.
 *
 * `states` is the character's own state list (the importer's output), which is
 * exactly what the runtime receives - so this measures the character as it will
 * actually be played, not as its files are written.
 */
export function auditCharacter(
  states: {
    id: number;
    controllers: {
      type: string;
      triggers: string[];
      /** `{ key, value }` pairs, when the caller has them. */
      params?: { key: string; value: string }[];
    }[];
  }[],
  support: CapabilitySupport,
): CapabilityReport {
  const missingControllers = new Map<string, UnsupportedItem>();
  const noopControllers = new Map<string, UnsupportedItem>();
  const missingTriggers = new Map<string, UnsupportedItem>();
  const missingParameters = new Map<string, UnsupportedParameter>();
  let controllerReferences = 0;
  let triggerReferences = 0;
  let parameterReferences = 0;

  for (const state of states) {
    for (const controller of state.controllers) {
      const type = controller.type.toLowerCase();
      controllerReferences++;
      if (!support.known.has(type)) add(missingControllers, type, 'controller', state.id);
      else if (support.controllerNoOps.has(type)) add(noopControllers, type, 'controller', state.id);

      /* Parameter coverage, only for controllers where a dropped key changes
         behaviour (see PARAMETER_CONTROLLERS). Counting every key on every
         controller would fold in section headers and `trigger` lines. */
      if (support.parameters && PARAMETER_CONTROLLERS.includes(type) && controller.params) {
        const known = support.parameters.get(type) ?? new Set<string>();
        for (const param of controller.params) {
          const key = param.key.toLowerCase();
          if (key.startsWith('trigger') || key === 'persistent' || key === 'ignorehitpause') continue;
          parameterReferences++;
          if (known.has(key)) continue;
          const id = `${type}:${key}`;
          const existing = missingParameters.get(id);
          if (existing) existing.references++;
          else missingParameters.set(id, { controller: type, key, references: 1 });
        }
      }

      for (const expression of controller.triggers) {
        for (const name of triggerNames(expression)) {
          triggerReferences++;
          if (!support.triggers.has(name)) add(missingTriggers, name, 'trigger', state.id);
        }
      }
    }
  }

  const answeredControllers = controllerReferences
    - [...missingControllers.values()].reduce((total, item) => total + item.references, 0);
  const answeredTriggers = triggerReferences
    - [...missingTriggers.values()].reduce((total, item) => total + item.references, 0);
  const answeredParameters = parameterReferences
    - [...missingParameters.values()].reduce((total, item) => total + item.references, 0);
  const references = controllerReferences + triggerReferences;
  const answered = answeredControllers + answeredTriggers;

  return {
    missingControllers: [...missingControllers.values()].sort((a, b) => b.references - a.references),
    noopControllers: [...noopControllers.values()].sort((a, b) => b.references - a.references),
    missingTriggers: [...missingTriggers.values()].sort((a, b) => b.references - a.references),
    controllerCoverage: controllerReferences === 0 ? 1 : answeredControllers / controllerReferences,
    triggerCoverage: triggerReferences === 0 ? 1 : answeredTriggers / triggerReferences,
    overall: references === 0 ? 1 : answered / references,
    missingParameters: [...missingParameters.values()].sort((a, b) => b.references - a.references),
    parameterCoverage: parameterReferences === 0 ? 1 : answeredParameters / parameterReferences,
    totals: {
      controllers: new Set(states.flatMap((state) => state.controllers.map((c) => c.type.toLowerCase()))).size,
      controllerReferences,
      triggers: new Set(states.flatMap((state) => state.controllers.flatMap((c) => c.triggers.flatMap(triggerNames)))).size,
      triggerReferences,
      parameterReferences,
    },
  };
}
