import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { auditCorpus } from '../src/fight/mugen/corpus';
import { triggerNames } from '../src/fight/mugen/capability';
import { ALL_RUNTIME_NAMES, CONTROLLER_NO_OPS, PARAMETER_KEYS, SUPPORTED_TRIGGERS } from '../src/fight/mugen/support';

/* A character that "imports" is not the same as a character that *works*.
 *
 * The fixtures are the controller and trigger vocabulary of seven real
 * characters taken from a distributed Ikemen GO build: two flavours of Kung Fu
 * Man, Kung Fu Girl (which leans on hundreds of `name`/`authorname` checks),
 * Reika Murasame, Mako Mayama, Suave Dude, Red Dragon and Shin Gouki. Between
 * them they use 8k trigger expressions, which is a far better proxy for "a
 * character someone downloads" than the engine's own demo character, because
 * the demo is the one the author has already made work.
 *
 * The floors below are deliberately just under the current score. A new gap
 * should be a decision, not a surprise, so the test fails when coverage drops
 * and the author has to either implement the thing or lower the floor on
 * purpose.
 */

interface Fixture {
  controllers: string[];
  triggers: string[];
  /** `controller.key` pairs the corpus sets, for parameter coverage. */
  params?: string[];
}

const fixtures = JSON.parse(
  readFileSync('tests/fixtures/corpus/real-characters.json', 'utf8'),
) as Record<string, Fixture>;

const support = {
  known: ALL_RUNTIME_NAMES,
  controllerNoOps: CONTROLLER_NO_OPS,
  triggers: SUPPORTED_TRIGGERS,
  parameters: PARAMETER_KEYS,
};

/* One state per character, with every controller and every trigger expression
   the character uses. The fixture stores distinct expressions, so this counts
   vocabulary rather than repetition. */
const entries = Object.entries(fixtures).map(([name, fixture]) => {
  const states: { id: number; controllers: { type: string; triggers: string[] }[] }[] = [{
    id: 0,
    controllers: fixture.controllers.map((type) => ({ type, triggers: [] as string[] })),
  }];
  if (fixture.triggers.length > 0) {
    // A second state carries the expressions, on a controller every character
    // already has, so the trigger half is scored without inventing a name.
    states.push({ id: 1, controllers: [{ type: 'changestate', triggers: fixture.triggers }] });
  }
  if (fixture.params && fixture.params.length > 0) {
    /* Parameter coverage is scored through real controllers: group the keys by
       the controller they belong to and hand each group to one controller. */
    const byController = new Map<string, { key: string; value: string }[]>();
    for (const entry of fixture.params) {
      const [controller, key] = entry.split('.');
      const list = byController.get(controller!) ?? [];
      list.push({ key: key!, value: '1' });
      byController.set(controller!, list);
    }
    states.push({
      id: 2,
      controllers: [...byController].map(([type, params]) => ({ type, triggers: [] as string[], params })),
    });
  }
  return { name, states };
});

/* Names in the fixture that are *not* Ikemen triggers or controllers. Each is
   either a character's own invention or an artefact of reading the files with a
   line scanner instead of the importer's full parser. They are listed so the
   corpus test fails on a genuinely new gap rather than on known noise. */
const NOT_IKEMEN = new Set([
  'gamemode',   // Suave Dude tests its own mode through a custom var alias
  'suavemode',  // ...and this one
  'a',          // a `type = a` line whose controller name was on the next line
  'tagin',      // a tag-mode controller from a screenpack-specific character
]);

const real = (name: string): boolean => !NOT_IKEMEN.has(name);

describe('real-character corpus', () => {
  it('answers essentially every trigger real characters use', () => {
    const report = auditCorpus(entries, support);
    const missing = report.missingTriggers.map((item) => item.name).filter(real);
    expect(missing, `unanswered triggers: ${missing.join(', ')}`).toEqual([]);
    // The floor is the current score rounded down. It exists so a *drop* is a
    // deliberate decision rather than a surprise; raise it as gaps close.
    expect(report.triggerCoverage).toBeGreaterThanOrEqual(0.997);
  });

  it('answers every controller real characters run', () => {
    const report = auditCorpus(entries, support);
    const missing = report.missingControllers.map((item) => item.name).filter(real);
    expect(missing, `unanswered controllers: ${missing.join(', ')}`).toEqual([]);
    expect(report.controllerCoverage).toBeGreaterThanOrEqual(0.991);
  });

  it('scores every character as fully supported bar known exceptions', () => {
    const report = auditCorpus(entries, support);
    for (const { name, report: one } of report.perCharacter) {
      const gaps = [...one.missingControllers, ...one.missingTriggers].map((item) => item.name);
      const unexpected = gaps.filter(real);
      expect(unexpected, `${name} has new gaps: ${unexpected.join(', ')}`).toEqual([]);
    }
  });

  it('reads the parameters real characters set on behaviour controllers', () => {
    /* A controller can be fully implemented and still ignore half its
       parameters - the helper spawns, the explod appears, and the one key the
       author depended on is silently dropped. This floor exists so parameter
       coverage cannot quietly regress. Raise it as gaps close.

       Note the fixture counts each *distinct* key once, whereas
       `npm run audit:corpus` weights by how often a key is actually set, so the
       CLI reports a higher number (71%) than this floor. Both are useful: the
       CLI says how much of a typical character is affected, this says how many
       distinct features are missing. */
    const report = auditCorpus(entries, support);
    expect(report.totals.parameterReferences).toBeGreaterThan(0);
    expect(report.parameterCoverage).toBeGreaterThanOrEqual(0.42);
  });

  it('parses comparison right-hand sides out of trigger expressions', () => {
    // Regression guards for the scanner. Each of these produced a bogus
    // "missing trigger" before the scanner understood its shape.
    expect(triggerNames('statetype != A')).toEqual(['statetype']);
    expect(triggerNames('hitdefattr = SC, NA, SA, HA')).toEqual(['hitdefattr']);
    expect(triggerNames('Hitdefattr = ,AA,AT,HP')).toEqual(['hitdefattr']);
    expect(triggerNames('roundstate = 0')).toEqual(['roundstate']);
    expect(triggerNames('enemy, name = "Kung Fu Man"')).toEqual(['enemy', 'name']);
    expect(triggerNames('const(data.sparkno) = 1')).toEqual(['const']);
    expect(triggerNames('gethitvar(fall.yvel) > 0')).toEqual(['gethitvar']);
    expect(triggerNames('(ctrl || stateno = 40) && random < 100')).toEqual(['ctrl', 'stateno', 'random']);
  });
});
