/* The single source of truth for "what can this engine answer?".
 *
 * `capability.ts` scores a character against these sets. The trigger set is
 * *generated* from the runtime by `scripts/gen-support.mjs` rather than typed by
 * hand: a hand-written list drifts, and the failure mode is the dangerous
 * direction - the compatibility report would claim a trigger is supported when
 * the evaluator silently returns the name (which is truthy) for it.
 *
 * Regenerate with `npm run gen:support`; `tests/controllers.test.ts` fails if the
 * committed file no longer matches the runtime.
 */

/**
 * Controllers the runtime accepts but deliberately does not act on.
 *
 * These are things a fixed-tick 1v1 fighting simulation with no clipboard, no
 * rumble hardware, no Lua sandbox and no debug log cannot honour. They are
 * listed explicitly with a reason so the compatibility report can say "this
 * character asks for X, which has no effect" instead of pretending it works.
 */
export const CONTROLLER_NO_OPS: ReadonlyMap<string, string> = new Map([
  ['appendtoclipboard', 'clipboard support (the fight engine has no text clipboard)'],
  ['clearclipboard', 'clipboard support (the fight engine has no text clipboard)'],
  ['displaytoclipboard', 'clipboard support (the fight engine has no text clipboard)'],
  ['removetext', 'free-form text rendering (explods cover the common uses)'],
  ['forcefeedback', 'rumble hardware'],
  ['sndpan', 'stereo pan position'],
  ['gamemakeanim', 'animations created at runtime'],
  ['victoryquote', 'the win-screen quote system'],
  ['customboundset', 'per-state custom stage bounds'],
  ['guarddef', 'the guard *definition* table (guard points come from GetHitVar)'],
  ['attackdist', 'attack-distance snapping (hit boxes are used instead)'],
  ['bindtoroot', 'binding a helper to its root (helpers inherit the transform)'],
  ['bindtoplayer', 'binding a helper to a player slot'],
  ['runstate', 'the Lua runstate sandbox'],
  ['stopsnd', 'stopping a sample that is already playing'],
  ['remappal', 'sprite-group palette remaps (named palette slots do work)'],
]);

/**
 * Every trigger/function name the expression evaluator answers.
 *
 * Generated from the runtime switch. See the header for why.
 */
export const TRIGGER_NAMES: readonly string[] = [
  'abs', 'acos', 'actionafterimage', 'afterimage', 'afterimagetime', 'afterimgetime',
  'ai', 'ailevel', 'alive', 'allpalfx', 'angleadd', 'angledraw',
  'anglemul', 'angleset', 'anim', 'animelem', 'animelemexist', 'animelemno',
  'animelemtime', 'animelemtime2', 'animend', 'animexist', 'animlength', 'animtime',
  'animtype', 'appendtoclipboard', 'asin', 'assertspecial', 'atan', 'atan2',
  'attackdist', 'attackmulset', 'authorname', 'back', 'backedge', 'backedgebodydist',
  'backedgedist', 'bgpalfx', 'bindtoparent', 'bindtoplayer', 'bindtoroot', 'bindtotarget',
  'bottomedge', 'camera', 'canrecover', 'ceil', 'chainid', 'changeanim',
  'changeanim2', 'changestate', 'clamp', 'clearclipboard', 'clsn1', 'clsn2',
  'command', 'cond', 'const', 'const240p', 'const480p', 'const720p',
  'cos', 'ctrl', 'ctrlset', 'ctrltime', 'customboundset', 'data.attack',
  'data.defence', 'data.life', 'data.power', 'data.yaccel', 'defencemulset', 'deg',
  'destroyself', 'displaytoclipboard', 'dizzy', 'dizzypoints', 'dizzypointsadd', 'dizzypointsmax',
  'dizzypointsset', 'dizzyset', 'drawgame', 'e', 'enemy', 'enemynear',
  'envcolor', 'envshake', 'exp', 'explod', 'explodbindtime', 'facing',
  'fallenvshake', 'firstattack', 'floor', 'fmod', 'forcefeedback', 'front',
  'frontedge', 'frontedgebodydist', 'frontedgedist', 'fvar', 'fvaradd', 'fvarrangeadd',
  'fvarset', 'gameframe', 'gameheight', 'gamemakeanim', 'gametime', 'gamewidth',
  'gethitvar', 'gravity', 'guardbreak', 'guardbreakset', 'guardcount', 'guarddef',
  'guarded', 'guardpoints', 'guardpointsadd', 'guardpointsmax', 'guardpointsset', 'helper',
  'helpername', 'helpertype', 'hitadd', 'hitby', 'hitbyattr', 'hitcount',
  'hitcountvar', 'hitdef', 'hitdefattr', 'hitdefvar', 'hitfall', 'hitfalldamage',
  'hitfallset', 'hitfallvel', 'hitover', 'hitoverridden', 'hitoverride', 'hitpausetime',
  'hitshakeover', 'hitshakestop', 'hitshaketime', 'hittime', 'hitvel', 'hitvelset',
  'id', 'ifelse', 'inguarddist', 'isbound', 'ishelper', 'ishometeam',
  'left', 'leftedge', 'lerp', 'life', 'lifeadd', 'lifemax',
  'lifemul', 'lifemulset', 'lifeset', 'ln', 'log', 'log2',
  'lose', 'loseko', 'losetime', 'makedust', 'matchno', 'matchover',
  'max', 'min', 'mod', 'modifyexplod', 'movecontact', 'movecountered',
  'moveguarded', 'movehit', 'movehitreset', 'movement.yaccel', 'movereversed', 'movetype',
  'name', 'none', 'notbyused', 'nothitby', 'null', 'numclsn1',
  'numclsn2', 'numenemy', 'numexplod', 'numhelper', 'numpartner', 'numplayer',
  'numproj', 'numprojid', 'numtarget', 'offset', 'p1', 'p1name',
  'p1stateno', 'p2', 'p2backedge', 'p2backedgebodydist', 'p2bodydist', 'p2bodydistx',
  'p2canrecover', 'p2dist', 'p2distx', 'p2facing', 'p2frontedge', 'p2frontedgebodydist',
  'p2life', 'p2movetype', 'p2name', 'p2power', 'p2stateno', 'p2statetype',
  'p3', 'p3name', 'p4', 'p4name', 'palfx', 'palfxvar',
  'palno', 'parent', 'parentdist', 'parentexist', 'parentfacing', 'parentfvar',
  'parentlife', 'parentpower', 'parentstateno', 'parentvar', 'parentvaradd', 'parentvarset',
  'partner', 'pause', 'physics', 'player', 'playerid', 'playeridexist',
  'playerindex', 'playerno', 'playerpush', 'playse', 'playsnd', 'pos',
  'posadd', 'posfreeze', 'posset', 'pow', 'power', 'poweradd',
  'powerset', 'prevmovetype', 'prevstateno', 'projcontact', 'projectile', 'projguarded',
  'projhit', 'projhittime', 'rad', 'random', 'randomrange', 'redlifeadd',
  'redlifeset', 'remappal', 'removeexplod', 'removetext', 'reversaldef', 'right',
  'rightedge', 'root', 'rootdist', 'rootfacing', 'rootfvar', 'rootstateno',
  'rootvar', 'rootvaradd', 'rootvarset', 'round', 'roundno', 'roundnotover',
  'roundsexisted', 'roundstate', 'roundswon', 'roundtime', 'runstate', 'scoreadd',
  'screenbound', 'screenheight', 'screenpos', 'screenwidth', 'selfanimexist', 'selfstate',
  'sign', 'sin', 'size.air.back', 'size.air.front', 'size.ground.back', 'size.ground.front',
  'size.head.pos.x', 'size.head.pos.y', 'size.height', 'size.width', 'size.xscale', 'size.yscale',
  'slidetime', 'sndpan', 'sprpriority', 'sqr', 'sqrt', 'stateno',
  'statetime', 'statetype', 'statetypeset', 'stopsnd', 'superpause', 'sysfv',
  'sysfvar', 'sysfvaradd', 'sysfvarset', 'sysv', 'sysvar', 'sysvaradd',
  'sysvarset', 'tan', 'target', 'targetbind', 'targetcount', 'targetdrop',
  'targetfacing', 'targetlifeadd', 'targetpoweradd', 'targetstate', 'targetveladd', 'targetvelset',
  'teammode', 'teamside', 'teamsize', 'ticks', 'tickspersecond', 'time',
  'timemod', 'timeremaining', 'topedge', 'trans', 'turn', 'turns',
  'uniqhitcount', 'var', 'varadd', 'varrandom', 'varrandomx', 'varrangeset',
  'varset', 'vel', 'veladd', 'velmul', 'velocity.runjump.back.x', 'velocity.runjump.fwd.x',
  'velocity.runjump.up.y', 'velset', 'victoryquote', 'width', 'win', 'winhyper',
  'winko', 'winperfect', 'wintime', 'xvel', 'yvel', 'zoom',
];

/**
 * Every name the runtime answers, controllers and triggers together.
 *
 * Controllers and triggers live in the same switch, so one generated list
 * serves both; `capability.ts` decides what an unanswered *controller* means
 * (nothing happens) versus an unanswered *trigger* (it reads as true).
 */
export const ALL_RUNTIME_NAMES: ReadonlySet<string> = new Set(TRIGGER_NAMES);

/** Lookup form of {@link TRIGGER_NAMES}. */
export const SUPPORTED_TRIGGERS: ReadonlySet<string> = new Set(TRIGGER_NAMES);
