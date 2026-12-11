/* State-controller coverage.

   A MUGEN character is a list of states full of controllers. An unimplemented
   controller is worse than a broken one: the state simply never does what its
   author wrote, and the fight silently diverges from the reference engine.
   Importing "any character and have it work" therefore starts with covering the
   documented controller set, so this test pins the list. */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/** Every state controller documented for MUGEN / Ikemen GO characters. */
const DOCUMENTED_CONTROLLERS = `
  afterimage afterimagetime allpalfx angleadd angledraw anglemul angleset
  appendtoclipboard assertspecial attackdist attackmulset bgpalfx bindtoparent
  bindtoroot bindtotarget changeanim changeanim2 changestate clearclipboard
  ctrlset defencemulset destroyself displaytoclipboard envcolor envshake explod
  explodbindtime forcefeedback gamemakeanim gravity guarddef helper hitadd hitby
  hitdef hitfalldamage hitfallset hitfallvel hitoverride hitvelset lifeadd lifeset
  lifemulset makedust modifyexplod movehitreset nothitby null offset palfx
  parentvaradd parentvarset pause playerpush playsnd posadd posfreeze posset
  poweradd powerset projectile remappal removeexplod removetext reversaldef
  runstate screenbound selfstate sndpan sprpriority statetypeset stopsnd superpause
  targetbind targetdrop targetfacing targetlifeadd targetpoweradd targetstate
  targetveladd targetvelset trans turn varadd varrandom varrangeset varset veladd
  velmul velset victoryquote width zoom
`.trim().split(/\s+/);

/** Controllers the engine knowingly treats as accepted no-ops. */
const ACCEPTED_NO_OPS = new Set([
  'appendtoclipboard', 'clearclipboard', 'displaytoclipboard', 'removetext',
  'forcefeedback', 'sndpan', 'gamemakeanim', 'victoryquote', 'customboundset',
  'guardpointsadd', 'guardpointsset', 'dizzypointsadd', 'dizzypointsset',
  'guarddef', 'attackdist', 'bindtoroot', 'bindtoplayer', 'palfx', 'allpalfx',
  'bgpalfx', 'remappal', 'runstate', 'stopsnd',
]);

describe('state controller coverage', () => {
  const source = readFileSync('src/fight/runtime.ts', 'utf8');
  const implemented = new Set(
    Array.from(source.matchAll(/case '([a-z0-9_]+)'/g)).map((match) => match[1]),
  );

  it('handles every documented controller, or accepts it as an explicit no-op', () => {
    const missing = DOCUMENTED_CONTROLLERS.filter((name) => !implemented.has(name));
    expect(missing, `unhandled controllers: ${missing.join(', ')}`).toHaveLength(0);
  });

  it('treats no controller as merely unknown', () => {
    // Every name above must appear in the switch, not just be silently skipped:
    // a fall-through default would hide typos in character CNS files.
    const explicit = DOCUMENTED_CONTROLLERS.every((name) => implemented.has(name));
    expect(explicit).toBe(true);
  });

  it('keeps the accepted no-op list honest', () => {
    // Anything listed as a no-op must actually be present in the switch, so the
    // list cannot drift into documenting controllers that do not exist.
    for (const name of ACCEPTED_NO_OPS) {
      expect(implemented.has(name), `${name} should be handled explicitly`).toBe(true);
    }
  });
});
