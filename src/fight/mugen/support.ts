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

/**
 * The parameter keys the runtime reads, per controller.
 *
 * Generated from `runtime.ts` by `scripts/gen-support.mjs`. A controller can be
 * fully implemented and still ignore half its parameters, which is the failure
 * with the worst ratio of damage to visibility: the helper spawns, the explod
 * appears, and the one key the author depended on is silently dropped.
 */
export const PARAMETER_KEYS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['afterimage', new Set(['framegap', 'length', 'paladd', 'palbright', 'palcontrast', 'palmul', 'palpostbright', 'pos', 'time', 'timegap', 'trans'])],
  ['afterimagetime', new Set(['time'])],
  ['afterimgetime', new Set(['time'])],
  ['allpalfx', new Set(['add', 'add2', 'mul', 'mul2', 'sinadd', 'statetype', 'time'])],
  ['angleadd', new Set(['pos', 'time'])],
  ['angledraw', new Set(['pos', 'time'])],
  ['anglemul', new Set(['pos', 'time'])],
  ['angleset', new Set(['pos', 'time'])],
  ['assertspecial', new Set(['flag', 'flag2'])],
  ['attackmulset', new Set(['value'])],
  ['bgpalfx', new Set(['add', 'add2', 'mul', 'mul2', 'sinadd', 'statetype', 'time'])],
  ['bindtoparent', new Set(['pos', 'time'])],
  ['bindtotarget', new Set(['pos', 'time'])],
  ['changeanim', new Set(['value'])],
  ['changeanim2', new Set(['elem', 'value'])],
  ['changestate', new Set(['value'])],
  ['ctrlset', new Set(['value'])],
  ['defencemulset', new Set(['value'])],
  ['destroyself', new Set(['recovertime'])],
  ['dizzypointsadd', new Set(['absolute', 'value'])],
  ['dizzypointsset', new Set(['value'])],
  ['dizzyset', new Set(['value'])],
  ['envcolor', new Set(['color', 'time', 'under'])],
  ['envshake', new Set(['ampl', 'amplitude', 'freq', 'phase', 'time'])],
  ['explod', new Set(['anim', 'behind', 'bindtime', 'blend', 'facing', 'gravity', 'id', 'ontop', 'opacity', 'ownpal', 'pausemovetime', 'pos', 'pos.x', 'pos.y', 'postype', 'postype.x', 'postype.y', 'projanim', 'random', 'removeongethit', 'removetime', 'scale', 'sprpriority', 'supermove', 'supermovetime', 'time', 'trans', 'under', 'vel', 'vel.x', 'vel.y', 'velocity.x', 'velocity.y', 'vfacing'])],
  ['explodbindtime', new Set(['id', 'value'])],
  ['gravity', new Set(['value'])],
  ['guardbreakset', new Set(['value'])],
  ['guardpointsadd', new Set(['absolute', 'value'])],
  ['guardpointsset', new Set(['value'])],
  ['helper', new Set(['anim', 'bindtime', 'facing', 'gravity', 'helper.limit', 'helpertype', 'id', 'immortal', 'inheritjuggle', 'keyctrl', 'name', 'ownpal', 'pausemovetime', 'pos', 'pos.x', 'pos.y', 'pos.z', 'postype', 'postype.x', 'postype.y', 'projanim', 'projgravity', 'projremovetime', 'projscale', 'remappal', 'removetime', 'scale', 'size', 'size.xscale', 'size.yscale', 'startx', 'starty', 'stateno', 'supermovetime', 'time', 'value', 'velocity', 'xscale', 'yscale'])],
  ['hitadd', new Set(['value'])],
  ['hitby', new Set(['pos', 'time'])],
  ['hitdef', new Set(['air.animtype', 'air.hittime', 'air.slidetime', 'air.velocity', 'airguard.velocity', 'animtype', 'attr', 'damage', 'dizzypoints', 'envshake.ampl', 'envshake.amplitude', 'envshake.freq', 'envshake.time', 'fall', 'fall.animtype', 'fall.recover', 'fall.recovertime', 'getpower', 'givepower', 'ground.hittime', 'ground.slidetime', 'ground.type', 'ground.velocity', 'guard.hittime', 'guard.sparkno', 'guard.velocity', 'guardflag', 'guardpoints', 'guardsound', 'hitdamage', 'hitflag', 'hitsound', 'p1stateno', 'p2getp1state', 'p2stateno', 'pausetime', 'priority', 'sparkno', 'sparkxy', 'yaccel'])],
  ['hitfalldamage', new Set(['value'])],
  ['hitfallset', new Set(['value', 'xvel', 'yvel'])],
  ['hitfallvel', new Set(['x', 'y'])],
  ['hitoverride', new Set(['attr', 'stateno', 'time'])],
  ['hitvelset', new Set(['value', 'x', 'y'])],
  ['lifeadd', new Set(['value'])],
  ['lifemul', new Set(['value'])],
  ['lifemulset', new Set(['value'])],
  ['lifeset', new Set(['value'])],
  ['makedust', new Set(['pos', 'spacing'])],
  ['modifyexplod', new Set(['alpha', 'anim', 'bindtime', 'facing', 'id', 'index', 'pos', 'pos.x', 'pos.y', 'postype', 'removetime', 'scale', 'sprpriority', 'trans', 'vel', 'vel.x', 'vel.y'])],
  ['nothitby', new Set(['pos', 'time'])],
  ['offset', new Set(['value', 'x', 'y'])],
  ['palfx', new Set(['add', 'add2', 'mul', 'mul2', 'pos', 'sinadd', 'statetype', 'time'])],
  ['pause', new Set(['pos', 'time'])],
  ['playerpush', new Set(['pos', 'time'])],
  ['playsnd', new Set(['value'])],
  ['posset', new Set(['x', 'y'])],
  ['poweradd', new Set(['value'])],
  ['powerset', new Set(['value'])],
  ['projectile', new Set(['anim', 'behind', 'bindtime', 'blend', 'facing', 'gravity', 'id', 'ontop', 'opacity', 'ownpal', 'pausemovetime', 'pos', 'pos.x', 'pos.y', 'postype', 'postype.x', 'postype.y', 'projanim', 'projgravity', 'projremovetime', 'projscale', 'random', 'removeongethit', 'removetime', 'scale', 'sprpriority', 'startx', 'starty', 'supermove', 'supermovetime', 'time', 'trans', 'under', 'vel', 'vel.x', 'vel.y', 'velocity', 'velocity.x', 'velocity.y', 'vfacing'])],
  ['redlifeadd', new Set(['value'])],
  ['redlifeset', new Set(['value'])],
  ['remappal', new Set(['dest', 'source'])],
  ['removeexplod', new Set(['id'])],
  ['reversaldef', new Set(['attr', 'p1stateno', 'reversal.attr'])],
  ['scoreadd', new Set(['value'])],
  ['screenbound', new Set(['pos', 'time'])],
  ['selfstate', new Set(['value'])],
  ['sprpriority', new Set(['value'])],
  ['statetypeset', new Set(['movetype', 'physics', 'statetype'])],
  ['superpause', new Set(['pos', 'time'])],
  ['targetbind', new Set(['pos', 'time', 'value'])],
  ['targetdrop', new Set(['x', 'y'])],
  ['trans', new Set(['pos', 'time'])],
  ['velmul', new Set(['x', 'y'])],
  ['velset', new Set(['value', 'x', 'y'])],
  ['width', new Set(['pos', 'time', 'value'])],
  ['zoom', new Set(['bound', 'scale', 'time', 'value'])],
]);






























