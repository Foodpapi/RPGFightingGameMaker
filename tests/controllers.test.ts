/* State-controller coverage.

   A MUGEN character is a list of states full of controllers. An unimplemented
   controller is worse than a broken one: the state simply never does what its
   author wrote, and the fight silently diverges from the reference engine.
   Importing "any character and have it work" therefore starts with covering the
   documented controller set, so this test pins the list. */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CONTROLLER_NO_OPS, SUPPORTED_TRIGGERS } from '../src/fight/mugen/support';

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
  'guarddef', 'attackdist', 'bindtoroot', 'bindtoplayer', 'runstate', 'stopsnd',
  // `remappal` swaps to an imported alternate palette when the character ships
  // one (tests/palette.test.ts), but a `dest` that names a sprite group,image
  // pair instead of a palette slot is still ignored.
  'remappal',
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

/** Every trigger documented for MUGEN / Ikemen GO characters. */
const DOCUMENTED_TRIGGERS = `
  abs actionafterimage anim animelem animelemno animelemtime animelemtime2 animelemexist animend animtime
  backedge backedgebodydist backedgedist bottomedge camera zoom command cond const cos ctrl
  drawgame e exp facing floor frontedge frontedgebodydist frontedgedist fvar gethitvar
  gameheight gametime gamewidth hitbyattr hitcount hitdefattr hitdefvar hitfall hitover hitpausetime
  hitshakeover hitvel id ifelse inguarddist ishelper ishometeam leftedge life lifemax ln lose loseko
  losetime matchno matchover max min mod movecontact moveguarded movehit movetype numenemy numexplod numhelper
  numpartner numproj p2backedge p2backedgebodydist p2dist p2bodydist p2facing p2frontedge p2life p2movetype
  p2power p2stateno p2statetype physics playerindex playerno pos power prevstateno prevmovetype random
  rootdist roundno roundsexisted roundstate screenheight screenwidth screenpos selfanimexist sin sqrt
  stateno statetime statetype tan teamside ticks time timeremaining topedge uniqhitcount var vel win winhyper
  winperfect wintime const240p const480p const720p
`.trim().split(/\s+/);

describe('state trigger coverage', () => {
  const callTrigger = readFileSync('src/fight/runtime.ts', 'utf8');
  const start = callTrigger.indexOf('private callTrigger(');
  const body = callTrigger.slice(start, callTrigger.indexOf('\n  private ', start + 30));
  const implemented = new Set(
    Array.from(body.matchAll(/case '([a-z0-9_.]+)'/g)).map((match) => match[1]),
  );

  it('evaluates every documented trigger', () => {
    const missing = DOCUMENTED_TRIGGERS.filter((name) => !implemented.has(name));
    expect(missing, `unhandled triggers: ${missing.join(', ')}`).toHaveLength(0);
  });

  it('drives get-hit progress from the timers common1.cns expects', () => {
    // `hitover` is `hittime < 0` and `hitshakeover` is `hitshaketime <= 0`
    // (char.go hitOver/hitShakeOver), so both must be reported from the timers
    // rather than guessed from the state number.
    expect(body).toMatch(/case 'hitover':[\s\S]{0,120}hitStun <= 0/);
    expect(body).toMatch(/case 'hitshakeover':[\s\S]{0,120}hitShakeTime <= 0/);
  });
});

describe('the published capability lists', () => {
  const source = readFileSync('src/fight/runtime.ts', 'utf8');
  const implemented = new Set(
    Array.from(source.matchAll(/case '([a-z0-9_.]+)'/g)).map((match) => match[1]),
  );

  /* `support.ts` is what the compatibility report tells a player, and it is
     generated from the runtime by `scripts/gen-support.mjs`. A stale copy would
     claim a trigger the evaluator cannot answer - and an unanswered trigger
     reads as truthy, so the report would be wrong in the direction that
     matters. */
  it('is generated from the runtime, not hand-maintained', () => {
    const missing = [...implemented].filter((name) => !SUPPORTED_TRIGGERS.has(name));
    const extra = [...SUPPORTED_TRIGGERS].filter((name) => !implemented.has(name));
    expect(extra, `support.ts claims unsupported triggers: ${extra.join(', ')}`).toEqual([]);
    expect(missing, `support.ts is stale, missing: ${missing.join(', ')} (run npm run gen:support)`).toEqual([]);
  });

  it('claims no controller no-op the runtime does not handle', () => {
    const notHandled = [...CONTROLLER_NO_OPS.keys()].filter((name) => !implemented.has(name));
    expect(notHandled, `support.ts lists unknown controllers: ${notHandled.join(', ')}`).toEqual([]);
  });

  it('marks every accepted no-op controller with a reason', () => {
    for (const [name, reason] of CONTROLLER_NO_OPS) {
      expect(reason.length, `${name} needs a human-readable reason`).toBeGreaterThan(10);
    }
  });
});
