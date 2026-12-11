# CONTEXXT_LOG.MD

> Handoff document. Read this first if you are continuing this project. It
> describes what the project is, what has been built, how it is tested, what is
> broken or missing, and exactly where the last session stopped.
>
> All repository state below reflects branch `arena/cd7912f3-rpgfightinggamemaker`
> at commit `de8ac36`. Whenever this file disagrees with the code, the code wins;
> update this file as you go.

---

## 1. What the project is

**RPG Fighting Game Maker** — an RPG Maker–style engine, editor and playtest
runtime with exactly one substitution: **there is no turn-based battle system**.
Every RPG encounter is resolved as a real, playable **MUGEN / Ikemen GO–style
1-on-1 fighting-game duel** running on the app's own fighting engine.

The deliverable is a *maker*, not a game:

* A full RPG Maker–style editor (maps, events, database, common events, assets,
  system) whose battle result is delegated to the fight engine.
* A **Fighter/Stage creator** (Fight Lab) that is part of the same app, with a
  versus test runner.
* A **MUGEN importer** so real MUGEN characters and stages can be brought in
  instead of being authored by hand. This is the part that received all of the
  most recent work, and where the remaining risk lives.

Stack: TypeScript, Vite, Canvas 2D, Web Audio, no framework. Ships as a desktop
app via Electron (`electron/main.cjs`, `electron/preload.cjs`). Tests use Vitest
(node environment, plus a jsdom harness in `tests/dom.ts`).

---

## 2. Current status (one screen)

* **150/150 tests pass** across 18 files, `tsc --noEmit` is clean, `vite build`
  succeeds and fingerprints the bundled MUGEN sample (`.sff` and `.snd`).
* The real MUGEN character **Kung Fu Man (720p)** now imports and genuinely
  fights: he walks, runs (double-tap), jumps with a correct arc, punches,
  kicks, blocks, gets hit, is knocked down, gets up, and can win or lose a
  round against the AI or a native fighter.
* He also works end-to-end **inside an RPG battle** (imported → assigned as an
  enemy → fought in the playtest runtime) with no console errors.
* He now **sounds** like himself: `kfm.snd` is imported (12 WAVs), `PlaySnd`
  resolves `F`-prefixed (group,index) pairs through his bank, and HitDef
  `hitsound`/`guardsound` play the authored samples from the attacker's bank.
  Characters without a bank keep the synthesized cues.
* **The special/revenge bar fills on hit.** Ikemen's damage-derived defaults
  (`getpower = 0.7 x damage`, `givepower = 0.6 x damage`, guard half) and a
  `[Statedef]` header `poweradd` are both honoured, so a fighter that never
  wrote `getpower` still builds meter.
* **A fighter can never render as nothing.** While artwork is missing or still
  decoding a silhouette sized from the fighter's own hurt boxes is drawn.
* **Throws work.** A connected throw puts the victim into the attacker's state
  table (KFM's 820) with the victim's own sprites, then releases it to the
  floor. `[Size]`, Clsn3 and real body distances made the throw trigger at all.
* **Imports use the full MUGEN vocabulary**: 55/55 documented controllers and
  120/120 documented triggers, with `tests/controllers.test.ts` pinning both.
* **The AI fights with real inputs.** Imported characters' AI plays the
  authored movelist - quarter circles, charges, double-taps - through the same
  input matcher a human uses, instead of faking `Command`. See §7 item 5.
* **Common states now match `data/common1.cns`.** Jumping lands on the
  character's own jump-down animation, guarding is a real state chain
  (guard start -> stance -> guard hit -> knockback -> stance), and the loser of
  a round stays on the floor. The engine used to use the wrong state numbers
  for all of it.
* **A game can be handed to someone else.** *Export Playable Game* writes a
  single HTML file - player, styles and project inlined - that opens in a
  browser and plays, with no editor, server or install.
* Remaining fidelity gaps are the editor niceties (see §7).

Branch state:

| Item | Value |
| --- | --- |
| Branch | `arena/cd7912f3-rpgfightinggamemaker` (do not rename/switch) |
| Base | `main` @ `0da8a44` |
| HEAD | see `git log -1` |
| Open PR | #1 (`Arena/cd7912f3 rpgfightinggamemaker`) |
| Dev server | Vite on `0.0.0.0:5199`, live preview |

---

## 3. Repository map

```
samples/mugen/kfm720/ Complete MUGEN character used as the conformance sample
src/data/             project model (types.ts), demo factory, procedural art,
                      dependency-free PNG encoder (png.ts)
src/fight/            engine.ts (rounds/AI/flow), runtime.ts (the fighter state
                      machine), render.ts (canvas + HUD), input.ts, audio.ts,
                      aiMotion.ts (turns a `[Command]` into per-frame AI input),
                      nativeArt.ts (generated fighters/stats)
src/fight/mugen/      sff.ts, air.ts, cns.ts, cmd.ts, def/ini.ts, import.ts
                      (fighter/stage importers), samples.ts (bundled content),
                      commonStates.ts + commonControllers.ts (data/common1.cns)
src/editor/           editor shell + one file per tab: mapEditor, eventEditor,
                      commonEventsEditor, databaseEditor, assetsEditor,
                      systemEditor, fightLab, fightTest, commandForms, welcome
src/game/             playtest runtime: game.ts (host), state/session, mapScene,
                      interpreter (event commands), battle.ts (RPG duel flow),
                      pauseMenu/shop, save.ts, audio
tests/                see §6
electron/             desktop shell
scripts/              build-standalone.mjs (generates the exportable player bundle)
README.md             user-facing docs (run, tour, controls, limitations)
CONTEXXT_LOG.MD       this file
```

`src/` is ~21k lines across 44 TypeScript files. `samples/` is deliberately
outside `src/` because it is content, not code — Vite fingerprints it and
`src/fight/mugen/samples.ts` resolves it through `import.meta.glob`, so deleting
the folder degrades gracefully (no samples listed, everything else works).

---

## 4. Architecture you must understand before changing anything

### 4.1 Fight model

* `Fighter` (`src/data/types.ts`) is the asset record: `sprites` (PNG data
  URLs), `animations` (frames with `clsn1`/`clsn2` boxes), `states`
  (`FighterState[]` with `controllers`), `commands`, `stats`, `scale`,
  `coordScale`, `constants` (MUGEN constant names → numbers), `warnings`.
* `FighterRuntime` (`src/fight/runtime.ts`) is one fighter in one match: a
  MUGEN-style state machine. Each tick it:
  1. pushes the input snapshot into `CommandMatcher`,
  2. runs `[Statedef -1]` (the command router) over the current state,
  3. runs the current state's controllers,
  4. applies engine movement (walk/crouch/jump/run), physics, transitions.
  Trigger expressions are evaluated by `src/fight/expression.ts`.
* `FightEngine` (`src/fight/engine.ts`) owns two runtimes, the round flow, the
  AI, collision (`pushApart`, `resolveHits`), projectiles/explods, and the
  result. `src/game/battle.ts` drives one sequential duel per troop member.

### 4.2 The importer

`importMugenFighter(files, preferredDef?)` in `src/fight/mugen/import.ts`,
in this order:

1. Info/Files resolution via `FileIndex` (path/basename tolerant, DEF picker).
2. **Coordinate space** — reads `localcoord` from `[Info]` and derives
   `coordScale = 240 / localcoord.height` (1 for native 320×240).
2. **CNS collection** — every `cns`/`st`/`stcommon`/`stN` file from `[Files]`,
   **plus the `.cmd` file when it contains `[Statedef ...]`**. This is
   essential: MUGEN stores the command router in the `.cmd`.
4. Sprites from SFF (v1 and v2, linked palettes, RLE5/RLE8/LZ5, raw 8/24/32-bit,
   PNG passthrough for formats 10-12).
   Group `-1` is MUGEN's "draw nothing" sprite and gets a transparent 1×1 PNG.
5. Animations from AIR, with boxes scaled by `coordScale`.
5b. **Sounds** from `[Files] sound = *.snd` (`parseSnd` in `mugen/snd.ts`):
   a linked list of 16-byte sub-headers (`next`, `length`, 32-bit `group`,
   32-bit `index`) each followed by a complete RIFF/WAVE payload. Payloads
   are kept byte-for-byte as `audio/wav` data URLs on
   `Fighter.sounds["group,index"]`; WAV timings come from the chunk headers.
5c. Sprites are decoded to RGBA and PNG **before** any animation is read, so
   `parseSff` is the only place that knows about palettes, LZ5 or axis points.
6. Stats from `[Data]`/`[Velocity]`/`[Movement]`/`[Size]`, with signs
   normalised (jumps/`walk.back` become positive magnitudes) and scaled by
   `coordScale`. Jump entries are x,y **pairs** (`jump.neu = 0,-33.6`), and
   MUGEN 1.0 renamed `jump.neutral` → `jump.neu`; both are handled.
7. States via `parseCns` + `withFallbackStates`, then drop unreferenced sprites.
8. Warnings: localcoord scaling, engine common state files, missing sprites.

`coordScale` is stored on the `Fighter` and read by the runtime as
`unitScale`. Anything in a controller/HitDef/trigger that is *authored in local
units* must be multiplied by `unitScale` (velocities, positions, accelerations,
hitbox offsets, spark offsets, projectile/explod offsets) — and anything
*compared against an authored constant* must be divided by it (distance
triggers such as `p2bodydist`, `pos`, `vel`, `screenpos`, `inguarddist`).

### 4.3 MUGEN semantics that were wrong and are now right

These were each silently breaking characters while the importer still reported
success. **Do not regress them**; `tests/mugenSemantics.test.ts` guards most.

| Area | Rule |
| --- | --- |
| Buttons | Lower-case `b`/`z` are buttons; upper-case `B` is "back". Lower-case `s` is Start. |
| Combinations | `x+y` is **one** step requiring both pressed together, never `x` then `y`. |
| Double taps | `F, F` requires the direction to be **released** in between; holding forward walks, it does not run. |
| Holds | `holdfwd`/`holdback`/`holdup`/`holddown` evaluate against the live direction; a diagonal satisfies its cardinals. |
| Trigger groups | Repeated `trigger1` lines are **ANDed**; `trigger2`, `trigger3` are **alternatives**. `StateController.triggerGroups` holds them. |
| AIR boxes | `Clsn2Default`/`Clsn1: n` headers are followed by either bare `x1,y1,x2,y2` lines or indexed `Clsn2[0] = …` lines; both must be read. Per-frame groups apply to the **next** frame. |
| Looping | An AIR action loops only if it declares `LoopStart`; `loopStart = -1` means play once and hold. |
| `-1,0` sprite | Draw nothing, not "missing asset". |
| Common states | `common1.cns` ships with MUGEN, not with the character. States 100/105 (run) are engine-driven; anything unauthored must recover instead of freezing. When substituting the 5000-series, pick the animation by **animation id** - testing sprite keys there made every fallback state play animation 0, so a hit opponent stood back up in their idle pose instead of rendering their own hit and knockdown art. `5100`/`5110` are aliased both ways because characters author one or the other. |
| Knockdown | 5100/5110 are invulnerable and have no pushbox. |
| SFF links | A sprite header with `dataLength == 0` is a **link**: follow `indexOfPrevious` until a non-empty entry, then read the pixels from *that* entry - group, number and axis stay the requesting entry's. 41 of KFM's 241 sprites are links; treating them as empty leaves the whole falling-down animation invisible. |
| SFF RLE5/RLE8/LZ5 | Port Ikemen's `image.go` **literally**, including its `i < len-1` guards and its odd `rl`/`dl` loop. A merely plausible decoder throws no error and yields streaked, half-black sprites. RLE5 run lengths are *repeats after the first pixel* (`rl+1` pixels); an explicit colour does **not** reset `rl`. LZ5 has **no** "`d & 0xc0 == 0` means n=0" case — inventing one drops every 1..64-byte back-reference to a single black pixel. |
| SFF palettes | Resolve by the sprite header's `palidx`, **not** by table position, and clamp to the last palette (`kfm720.sff` has 8 palettes of 32 and 256 colours, and sprites index 6/7). Keep the file's own RGBA; only 2.0.0.0 (`Version[2] == 0`) has padding instead of alpha. |
| PlaySnd | `value = group, index`; `F5,2` / `S0,0` carry a bank prefix, not a number. Both banks resolve to the character's own sound file here (the maker ships no global bank). Volume is 0..100 with 100 = unity gain. |
| HitDef sounds | `hitsound` / `guardsound` are (group,index) pairs read from the **attacker's** bank, not the defender's. |
| Command matching | One stateful slot machine per command alternative: `completed[]`, `stepTimers[]`, and a window of `time` frames. Step `i` only fires while `completed[i-1]`, and completing it clears `completed[i-1]` so a step cannot be reused. A greedy backwards scan cannot tell a dragon punch (`F, D, DF, x`) from a quarter circle (`D, DF, F, x`); the slot machine can. |
| Direction steps | A bare direction step needs the stick to match it **exactly** on that frame. A diagonal does not satisfy its own cardinals mid-motion (MUGEN's `Min(intended, -conflict)` inside `State()`); without the conflict term a rolling quarter circle keeps completing the `D` of a DP and the fireball comes out instead. |
| `$` and `~` | `$F` is MUGEN's `State() == 2`: pressed this frame, diagonals allowed. It is **not** "held" - treating it as held made every punch thrown while walking trigger KFM's `blocking` counter stance. `~D` is "not going down now", i.e. already held last frame (or absent). |
| Identical steps | `F, F` must not both complete on one frame: `stepTimers[i-1]` has to have advanced first. |
| Var controllers | The target is the parameter **key** (`var(1) = 0`), and the value is that same pair's right-hand side. Reading only `v`/`var`/`value` routes every write to index 0 and writes zero - which left KFM's `var(1)` combo gate (the gate on *every* special move) permanently 0. |
| Stateful buffers | A command machine must be fed every frame in order (`push` advances all of them). Creating one lazily and replaying history drops the frame it was created on, so the second tap of a double tap never registers. Compare frames by position, never by `indexOf` - identical consecutive frames are equal by value. |

---

## 5. What the last session did (most recent work, in order)

This session closed the two reported bugs and then worked through Ikemen GO's
loader to raise import fidelity. Commits `f666467`, `b4db497`, `1385ae9`,
`5e3fb3c`, `043c200`.

**Meter bar (`f666467`).** The user's report was exact: the special bar never
filled. `resolveHitDef` defaulted `getpower`/`givepower` to `0, 0`, and KFM's CNS
writes neither, so landing a hit moved no meter at all. Ikemen does **not**
default them to zero - it derives them from damage through
`default.attack.lifetopowermul` (0.7) and `default.gethit.lifetopowermul` (0.6),
with guard gain half and super moves at 0 (char.go ~1063-1091). Ported exactly.
A `[Statedef]` header `poweradd` (KFM writes `poweradd = 10` in state 200) was
also never applied; it is now granted once on entry. A 23-damage jab yields
10 + floor(0.7x23) = **26** attacker and floor(0.6x23) = **13** defender.

**Invisible defender (`f666467`).** Art, decode and axes were already proven
good, so the elimination was structural: `drawFighter` returned early whenever
the animation, frame or sprite was missing, or while an image had not finished
decoding. That is exactly the reported symptom (an empty gap while being hit).
Now it always draws: a body silhouette sized from the fighter's own hurt boxes
stands in whenever artwork is unresolvable, failed decodes are retried once,
and the ground shadow draws before either branch. `tests/render.test.ts` pins
both invariants with a recording canvas.

**Ikemen loader audit.** Four commits, each driven by reading Ikemen's source
(`char.go` load/loadFx, `compiler.go`, `common1.cns.zss`, `common.go`):

- **Get-hit chain.** The engine jumped straight to a knocked-back state chosen
  from the attack's `fall` flag. Ikemen picks from the *victim's stance* - 5000
  stand, 5010 crouch, 5020 air - holds it in the shaking state for the victim's
  pause, and only then applies knockback (5001/5011) or launches (5030 ->
  5035 -> 5040/5050). That chain is now what runs, with the fallback states for
  characters relying on `data/common1.cns` using the same numbers.
- **Knockback direction.** HitDef velocities are authored relative to the
  attacker (negative X = away) and resolved by Ikemen as `v * -byf`. The engine
  multiplied by the *victim's* facing, so a landed hit could push the victim
  into the attacker. Native artwork also authored positive X, and is corrected.
- **Path resolution.** DEF references now resolve like `SearchFile`: comments
  stripped, backslashes normalised, quotes ignored, case-insensitive, preferring
  the referring file's directory. `.st` state files load like `.cns`.
- **`[Size]` and Clsn3.** The DEF `[Size]` block was never read at all, and the
  AIR parser only understood Clsn1/Clsn2. Clsn3 is the size box and the real
  source of body distances; `p2bodydist` had been subtracting a hard-coded 24
  world units, which is 3x wrong for a 720p character. Fixing it is what lets
  KFM's throw trigger at all (its gate is `p2bodydist X < 12`).
- **Throws.** `p2stateno`/`p1stateno`/`p2getp1state` are resolved; a connected
  throw puts the victim into the attacker's state table (KFM 820) running the
  attacker's controllers, with the victim's own sprites. `GetHitVar(isbound)`
  keeps its release guard honest, `SelfState` releases the borrow, and the
  engine's get-up timeline no longer overrides the borrowed state. Also added
  `ChangeAnim2`, `HitVelSet`, `SprPriority` (per-fighter: a state template is
  shared and must not be mutated) and the full GetHitVar set.
- **Command matching: charge duration, and late-created machines.** Two bugs
  made motions unobservable. (a) `~30$D` had its tick count parsed and then
  re-normalised away, leaving `~$D`, so a single-frame tap of down armed every
  charge move; the count is now kept on the key and `heldForLongEnough` walks
  the history for a continuous hold (a diagonal counts for its cardinals, which
  is why 29 frames of down plus the `DF` frame is exactly 30). (b) A command
  machine is only created when a trigger first reads `Command = "..."`. A state
  that becomes reachable on the motion's *last* frame therefore got a machine
  that had never watched the quarter circle, and the move silently never came
  out; a freshly created machine now replays the retained history.
- **Full controller and trigger sets.** All 55 documented controllers and all
  120 documented triggers are now handled (194 and ~120 cases respectively).
  Gameplay-relevant ones are real: life/red-life/score, AttackMulSet /
  DefenceMulSet scaling damage, HitAdd / MoveHitReset, HitFallSet / HitFallVel /
  HitFallDamage, TargetDrop, parent/root vars, MakeDust, RemoveExplod /
  ExplodBindTime, Offset, Gravity, EnvironmentColor and Zoom (both ticked by the
  engine and read by the renderer). Clipboard, rumble, sound panning, guard and
  dizzy point meters and the palette controllers are explicit no-ops.
  `hitover`/`hitshakeover` report from the real timers (`hittime < 0`,
  `hitshaketime <= 0`), which is what `common1.cns` gates on.

## 6. Tests

Run with `node node_modules/vitest/vitest.mjs run` (plain `npx` is blocked in
the sandbox; `node_modules/.bin/vitest` also works). Typecheck with
`node node_modules/typescript/bin/tsc --noEmit`. Build with
`node node_modules/vite/bin/vite.js build`.

| File | Covers |
| --- | --- |
| `tests/fight.test.ts` | native fighter generation, round loop, jab, INI/AIR/CMD/CNS parsers |
| `tests/import.test.ts` | in-memory SFF v2 writer → DEF/CMD/CNS/AIR/SFF import → engine fight; stage import; minimal fallback |
| `tests/mugenSemantics.test.ts` | regressions for every parser bug in §4.3 |
| `tests/kfm.test.ts` | the real sample: localcoord normalisation, `.cmd` router, command matching, punch connecting, AI-vs-AI match, jump arc, walk vs run, knockdown |
| `tests/sff.test.ts` | RLE8/RLE5/LZ5 decoders against hand-built streams; the real sheet (281 sprites, palette identity across poses, transparency, portrait, image preload) |
| `tests/audio.test.ts` | `FightAudio` sample path in jsdom: decode-on-first-trigger, `preload` dedupe, zero-volume skip |
| `tests/kfmBattle.test.ts` | import → register as enemy → real RPG battle duel in the playtest runtime, zero console errors |
| `tests/game.test.ts` | maps, events, inn, shop, dungeon battle, saves, menu |
| `tests/editor.test.ts` | mounts every editor tab against the demo project |
| `scripts/render-evidence.mjs` + `docs/hitstates.png` | renders every get-hit/knockdown pose from the real importer, so visual claims can be inspected |
| `tests/standalone.test.ts` | one-file game export: no external refs, payload round trip, script-tag escaping, and the real bundle booted in jsdom |
| `tests/commonStates.test.ts` | the common1.cns table: state numbers, guard chain 120/130/150/151, jump arc 40/50/52 landing on anim 47, loser stays down |
| `tests/aiMotion.test.ts` | charge parsing (`~30$D`), motion planning, late-created command machines, and a seeded AI-vs-AI match that performs real motions |
| `tests/dom.ts` | jsdom harness (canvas/audio stubs). DOM tests must install it themselves. `stubFetch` serves data URLs, `stubSamplePlayback` records started buffers |

Notes and traps:

* `tests/kfm.test.ts` / `tests/kfmBattle.test.ts` are `describe.skipIf`-guarded
  on the sample folder existing, so the suite still runs without `samples/`.
* The KFM suite takes ~25s and the whole suite ~4.5min (every test that imports
  the real 937 KB SFF pays for it). Import in a `let` if you add many more cases.
* Virtual time does not exist for the game runtime: battle tests use real
  timers (`wait`/`waitFor`) and key holds of ~120 ms.

---

## 7. Known gaps / next steps (ordered by value)

1. ~~Helpers.~~ **Done.** `Helper` now spawns a real sub-character: its own
   state machine, variables, position, facing and lifetime, drawn and ticked
   independently, able to attack on its parent's behalf. `NumHelper(id)`,
   `Helper(id)`, `IsHelper(id,index)`, `ParentDist`, `RootDist`, `ParentVar`,
   `RootVar`, `ParentStateNo` and friends all read live values. See
   `tests/helpers.test.ts`.
2. ~~Palettes.~~ **Done.** `PalFX`/`AllPalFX`/`BGPalFX` implement MUGEN's channel
   transform (`out = ((in+add)*mul/256 + add2)*mul2/256`, plus a `sinadd` wave)
   and genuinely recolour pixels through a cached canvas pass; `PalFXVar` reads
   the live effect. `pal2`..`pal12` .act files are imported as alternate sprite
   sets and `RemapPal` switches between them. Verified against KFM's own
   authored "Blink Yellow" super flash and a synthetic yellow-pulse .act. See
   `tests/palette.test.ts`.
3. ~~Guard and dizzy points.~~ **Done.** `[Data] dizzyPoints`/`guardPoints`
   (both default 1000) drain on hits and blocks, refill after a 60-tick
   cooldown, and reaching zero runs the Dizzy (5300/5301) or Guard Break
   (5400/5401) sequence. Point damage defaults follow Ikemen
   (`1.8 * damage` dizzy, `1.5 * guard`, supers drain none/fewer), as does
   `ctrl` reading through the stun flags. `DizzySet`/`GuardBreakSet` and all
   four point controllers work. See `tests/points.test.ts`.
4. ~~Explod `postype`.~~ **Done.** All seven anchors resolve (`p1`, `p2`,
   `front`, `back`, `left`, `right`, `none`), following Ikemen's own
   `Explod.setPos` rather than `helperPos` - the two differ, notably in that
   `front`/`back` offsets are *not* mirrored by facing. `bindtime` (default 1)
   pins an explod to its anchor, and `ModifyExplod` now re-targets an existing
   explod instead of spawning a duplicate. See `tests/postype.test.ts`.
5. ~~AI motion inputs.~~ **Done.** The AI no longer declares a command: it
   *performs* it. `aiMotion.ts` turns an authored `[Command]` into a frame
   sequence - walk the face-relative legs of the motion, press chorded buttons
   on one frame, press the attack button on the last - and the engine feeds it
   one frame per tick through the real `CommandMatcher`. Charge moves
   (`~30$D, DF, F, x`) emit their charge frames first. A soak of 8000 frames
   shows KFM's AI genuinely executing `QCF_x`, `QCB_xy`, `upper_x`,
   `SmashKFUpper` (double-charge DP), `FF` runs and `holdfwd` walks, with
   `aiCommand` never set. Two matcher bugs surfaced and were fixed on the way:
   the charge duration in `~30$D` was parsed and then discarded by the
   normaliser (a one-frame tap armed every charge move), and a command machine
   created on the frame the motion *finished* had never watched the motion, so
   it could not match a state that only became reachable at the end. See
   `tests/aiMotion.test.ts`.
6. ~~`common1.cns` parity.~~ **Done for the state table and its bodies.**
   `src/fight/mugen/commonStates.ts` transcribes every state header in
   Ikemen's `data/common1.cns.zss` (998 lines) and `commonControllers.ts` the
   controller bodies of the states that are pure state logic, so one table now
   serves both the importer's fallbacks and the runtime. The engine's numbering
   was wrong and had been for a while: it called 130 "Low Guard", 140 "Air
   Guard" and 150 the victory pose, and used 50 for the landing (KFM ships no
   animation 50 at all - the landing is 52 with animation 47). Fixing it made
   three visible things work that never had:

   * the jump plays `40 -> 50 -> 52` and lands on the character's own
     jump-down animation instead of snapping to idle;
   * the guard chain runs `120 -> 130 -> 150 -> 151 -> 130` (crouch: `131 ->
     152`), so a blocking fighter shows its guard stance and its guard-hit
     shake rather than walking and flickering;
   * the loser of a round stays down in 5040/5050 instead of standing back up,
     and the winner takes its own win pose (KFM: 180 -> 181).

   Two more bugs fell out of the work. A thrown victim left its throw on the
   first frame because `GetHitVar(isbound)` was never cleared when the borrowed
   state table was released - KFM's own `[State 820, 2]` escape fired
   immediately. And the get-hit knockback was being discarded: the engine
   applied the pending velocity *after* switching into a state that zeroes it,
   so a jab shook the victim for 14 frames and then left them standing still.
   A 20k-frame AI-vs-AI soak now runs the whole chain (5000/5001/5010/5011/
   5020/5030/5100/5120), 9 round transitions, no NaN. See
   `tests/commonStates.test.ts`.

   Still not an *interpreter*: a character that overrides a common state with
   its own logic keeps its own controllers (that path is unchanged and now
   explicit via `FighterState.common`), but the engine does not parse
   `common1.cns` at runtime - it transcribes it.
7. ~~Standalone export.~~ **Done.** The project menu's *Export Playable Game
   (.html)* writes one self-contained document: the player bundle, the styles
   and the whole project inlined, no external references at all. `standalone.ts`
   builds the page and `standaloneEntry.ts` is a second, editor-free entrypoint
   (a separate Vite build, `npm run build:standalone`, committed as
   `src/game/standaloneAssets.ts` as a single IIFE - a module script or a
   dynamic import would break when the page is opened from `file://`). The
   payload travels as an HTML-escaped attribute rather than a JSON string inside
   a `<script>`, so a project name containing `</script>` cannot end the
   document early. A demo export is ~1.9 MB. `tests/standalone.test.ts` builds a
   page and **executes the real bundle in jsdom** to prove it reaches the title
   screen, so a broken entrypoint cannot ship as a well-formed black screen.
8. **Editor niceties.** Region painting, map copy/paste, ACT palette authoring.
   (`TargetBind`/`TargetState`/`TargetDrop` and `p1stateno` were the other
   items on this list; they turned out to be engine bugs rather than missing
   features and are fixed - see §9.)
9. **Performance.** Importing a full 720p character takes ~2.2s and produces a
   ~1.75 MB fighter JSON (mostly sprite data URLs). A sprite atlas or blob store
   would help for multiple characters.

## 8. How to work here (practical)

* Branch: stay on `arena/cd7912f3-rpgfightinggamemaker`. Push only to it.
  Open PR is #1.
* Commit style: imperative subject, then a body that explains the *why* and the
  user-visible effect. The history is written to be readable.
* Before claiming a fix works on KFM, run `tests/kfm.test.ts` **and** drive him
  in `FightEngine` directly — several bugs (jump impulse, run state, -1 router)
  only appeared in play, not in parsing.
* If you change `src/fight/mugen/air.ts`, `cmd.ts` or `cns.ts`, run
  `tests/mugenSemantics.test.ts` and `tests/fight.test.ts`: the semantics are
  subtle and an earlier attempt at the AIR box fix silently shifted hitbox
  timing by one frame.
* Editing `src/data/types.ts` (`Fighter`, `StateController`) affects the editor
  forms and saved projects; keep new fields optional.
* Dev server: Vite already runs on `0.0.0.0:5199`. If it is gone, start it with
  `start_process` (`npm run dev`); the platform proxies it for the user.
* No browser/Playwright in the sandbox, so UI work is verified through jsdom
  tests and by asserting geometry numerically (see the sprite/scale assertions
  in `tests/kfm.test.ts`).

---

## 9. Verification snapshot (last run)

```
$ node node_modules/typescript/bin/tsc --noEmit      # clean, no output
$ node node_modules/vitest/vitest.mjs run
  Test Files  18 passed (18)
       Tests  150 passed (150)
$ node node_modules/vite/bin/vite.js build           # built in ~216ms
```

`tests/controllers.test.ts` pins the controller and trigger lists, so a gap in
either cannot reappear silently.

Reported-bug verification (last run):

```
POWER start=0 peak=26        # landing KFM's jab fills the bar
ART   frames=80 framesWithoutArtwork=0   # defender art resolves every frame
```

Sprite visibility during a hit (the user's other unconfirmed report). Now
checked at the pixel level rather than "a drawImage was issued": the test walks
every get-hit/knockdown/get-up/defeated state, resolves the sprite the renderer
would use, decodes its PNG and requires >10% opaque pixels plus a non-zero,
non-transparent transform. Measured for KFM: 36-52% opaque pixels in every hit
state. `npm run evidence:render` writes the same poses to `docs/hitstates.png`
so the claim can be looked at, not just asserted.

Power bar (the user's complaint was "it should fill when you hit the enemy" -
the runtime number was already right, but nothing checked that the HUD *painted*
it, so "fixed" could not be confirmed). `tests/render.test.ts` now reads the fill
rectangles the renderer actually issues:

```
power 0.0 -> fill widths [0, 0]        (nothing painted, safe)
power 0.5 -> fill widths [150, 150]    (both sides, mirrored)
power 1.0 -> fill widths [300, 300]
```

The bar also shows level ticks at each 1/3 of the meter, which is where
`power >= 1000` makes a super affordable - the old bar drew an unexplained tick
at 1/2, which reads as "one bar" and is not.

Throws (the fix that took the longest to find three separate bugs to explain):

```
SEQ A810@0 V820@0 V821@43 A20@73 V5120@84 V0@104    # KFM throws a plain fighter
peak = 787 world units above the floor, victim loses 390/980 life
```

Three things had to be fixed together, and each one alone looked like "throws
sort of work":
1. `p1stateno` was parsed and never acted on, so the attacker stayed in 800 and
   the carry animation never ran.
2. `TargetBind` / `TargetState` shared a `case` with `TargetDrop`, so *every*
   bind released the victim (KFM binds thirteen times per throw). The victim
   fell out of 820 on the first frame.
3. `gethitvar(isbound)` returned 0 always, because the expression parser
   evaluated the bare word `isbound` as a trigger call and passed its numeric
   result as the key. So even a correct binding made the victim's `SelfState`
   guard `!gethitvar(isbound)` fire immediately. Every `gethitvar`/`hitdefvar`
   read in every character was dead for the same reason.

Plus two state-machine corrections found on the way: `onLand` snapped any
grounded state that was not 0/20/21 back to neutral (which alone bounced a
bound victim out of 820), and a KO'd fighter cycled 5040 -> 5120 -> 0 forever
instead of lying down in 5150.

3-round AI-vs-AI soak (KFM vs KFM, 20k frames): `roundState` reached 4 (match
over) with no NaN in x/y/life/power, 9 round transitions. 41 distinct states
observed, including the common1.cns chains that used to be unreachable:
jump `40/50/52`, guard `130/131/140/150/151`, victory `180/181`, and the whole
get-hit sequence `5000/5001/5010/5011/5020/5030/5100/5120`.

Standalone export (demo project, all 4 maps):

```
bytes=2036759 (1.94 MB)  script tags=2  external refs=0  payload parses=yes
```

...and the exported page boots: jsdom runs the inlined bundle, the boot overlay
is removed, `.game-title-screen` mounts with a menu, and a canvas exists.
