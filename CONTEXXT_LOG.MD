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

* **37/37 tests pass**, `tsc --noEmit` is clean, `vite build` succeeds and
  fingerprints the bundled MUGEN sample (`.sff` and `.snd`).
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
* Throw/command-grab states are parsed but not simulated (see §7).

Branch state:

| Item | Value |
| --- | --- |
| Branch | `arena/cd7912f3-rpgfightinggamemaker` (do not rename/switch) |
| Base | `main` @ `0da8a44` |
| HEAD | see `git log -1` (this doc lands with the SND import commit) |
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
                      nativeArt.ts (generated fighters/stats)
src/fight/mugen/      sff.ts, air.ts, cns.ts, cmd.ts, def/ini.ts, import.ts
                      (fighter/stage importers), samples.ts (bundled content)
src/editor/           editor shell + one file per tab: mapEditor, eventEditor,
                      commonEventsEditor, databaseEditor, assetsEditor,
                      systemEditor, fightLab, fightTest, commandForms, welcome
src/game/             playtest runtime: game.ts (host), state/session, mapScene,
                      interpreter (event commands), battle.ts (RPG duel flow),
                      pauseMenu/shop, save.ts, audio
tests/                see §6
electron/             desktop shell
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

The CMD/specials session (Kung Fu Man now actually performs every move in the
command list) found **five** genuine bugs stacked on top of each other. Each was
invisible on its own, which is why "the matcher looks right" kept being wrong:

1. **`SetState`-style writes went to `var(0)`.** `cns.ts` keeps the controller's
   target as the raw key (`{key: 'var(1)', value: '0'}`); the runtime looked for
   `v`/`var`/`value` and wrote index 0, value 0. Every `VarSet`/`VarAdd`/
   `VarRangeSet`/`VarRandom`/`FVarSet`/`FVarAdd` was a no-op. KFM gates *all* of
   his specials on `trigger1 = var(1)`, so none of them could ever fire.
2. **Missing controllers.** `SelfState`, `HitOverride`, `ReversalDef`, the
   `Target*` family, `HitVelSet`, `AfterImageTime`, `ColorMul`, `EnvColor`,
   `BGPalFX`, `DisplayToClipboard` had no case at all (silently ignored).
   `superpause`/`pause` now queue a real global pause through `world.queuePause`.
3. **`$` was read as "held".** `$F,x` (`blocking`) then fired from a walk, so
   punching while walking gave the counter stance (state 1300) instead of a
   punch. `$` is a *fresh press* (diagonals allowed).
4. **The matcher was a greedy backwards scan.** It could not distinguish a
   dragon punch from the quarter circle it contains. Replaced with MUGEN's
   per-alternative slot machine (`completed[]`, `stepTimers[]`, `time` window).
5. **Frame comparison used `indexOf`.** Identical consecutive frames (standing
   still, walking forward) are equal by value, so "the previous frame" was
   always the first of the run and every direction looked freshly pressed.
   The matcher now tracks the index, and `push` advances every machine so a
   lazily-created one cannot miss the frame that created it.

Result, measured in `FightEngine` (`tests/kfm.test.ts`):
`QCF+x → 1000`, `QCF+y → 1010`, `QCF+b → 1410`, `QCB+x → 1200`,
`QCB+y → 1210`, `F,D,DF+x → 1100` (upper, *not* the palm), `D,DF,F,D,DF,F+x`
with power → `3000` (Triple KFPalm), `D,DB,B,D,DB,B+x` with power → `3050`
(Smash KF Upper), walk-then-punch → `200` (normal punch), double-tap forward →
`100` (run). Palm/super hits connect for 72-90 damage on the dummy.


Commit `3482cf7` — *Make the Kung Fu Man sample import and fight correctly*:

1. `git mv src/data/chars/kfm720 samples/mugen/kfm720`.
2. Fixed the eight import/runtime bugs listed in §4.3 (`.cmd` router,
   `localcoord`, command syntax, hitboxes, trigger groups, looping, common
   states, `Turn`).
3. Added `src/fight/mugen/samples.ts` + a "Bundled samples" section in the
   Fight Lab import dialog, so KFM loads with one click.
4. Tidied warnings (common state files are explained, not error-reported),
   `-1,0` transparent sprite, zlib level 6 for PNGs (import 5.8s → 2.2s).
5. Added `tests/kfm.test.ts`, `tests/kfmBattle.test.ts`,
   `tests/mugenSemantics.test.ts`; updated README.

Commit `de8ac36` — *Fix jumping for imported characters*:

1. Jump velocities are x,y pairs; only the y of `jump.neu` is the height.
2. Accept both `jump.neutral` and `jump.neu`.
3. `setState(40, true, true)` so entering the jump state keeps the impulse.
4. Jump start ends on state time (its animation is often a single frame);
   state 41 keeps velocity.
5. Gravity applies on the frame an airborne state begins.

Measured after the fix: KFM jump peak ≈ 101 world units over ~36 airborne
frames; a native fighter peaks ≈ 65. Both land in state 0.

Commit *Add MUGEN sound import* (this doc's commit):

1. New `src/fight/mugen/snd.ts`: `parseSnd` walks the `ElecbyteSnd` linked
   list, validates each RIFF/WAVE payload, and reports duplicates, truncation
   and FLAC payloads as warnings instead of failing the import.
2. `Fighter.sounds` (`FighterSound { src, duration, sampleRate }`) keyed
   `"group,index"`; the importer fills it from `[Files] sound`.
3. Runtime: `parseSoundRef` understands `F`/`S` prefixes; `PlaySnd` resolves
   through the bank (`playBankedSound`) and only falls back to the synthesized
   `'select'` cue when the slot is empty. HitDef `hitsound`/`guardsound` now
   play real samples from the attacker's bank.
4. `FightWorld.queueSample` → `FightEngine.queueSample`/`drainSamples`, wired
   into both the Fight Lab overlay and the RPG battle loop.
5. `FightAudio.playSample`/`preload`: data URL → `decodeAudioData`, cached per
   data URL; both call sites preload during the round intro so the first hit
   is already audible. Failure is remembered as `null` and never retried.
6. Tests: +6 in `tests/kfm.test.ts` (bank shape, PlaySnd routing, hit sample,
   guard sample, container layout, rejection) and `tests/audio.test.ts` (3).

Commit *Fix SFF sprite decoding* (this doc's commit):

1. `decodeRle8`, `decodeRle5`, `decodeLz5` are now literal ports of Ikemen's
   `Rle8Decode`/`Rle5Decode`/`Lz5Decode`, with `export` so they can be unit
   tested. KFM is 100% LZ5 (`format 4`) and was rendering as streaks because
   of two things: the LZ5 else-if that mapped `d & 0xc0 == 0` to `n = 0`, and
   an extra `runLength = 1` in the RLE5 explicit-colour branch.
2. Palette lookup now uses the sprite's `palidx` with Ikemen's clamp, instead
   of `Math.min(paletteIndex, palettes.length - 1)` smeared over the table;
   palettes keep their declared colour count and links resolve properly.
3. `preloadFighterImages()` in `render.ts`, called by the Fight Lab overlay and
   the RPG battle, starts decoding every kept sprite before the round so a
   freshly imported fighter is never a shadow-only frame.
4. `tests/sff.test.ts`: decoder-level fixtures for all three formats plus real
   sheet assertions (281 sprites, no warnings, <= 20 colours, identical
   palettes across poses, portrait sprites, preload coverage).

Gotcha worth remembering: the sub-header's `group`/`index` are **32-bit**, not
the 16-bit pair the older MUGEN docs imply (`num [2]int32` in Ikemen's
`sound.go`). Reading them as 16-bit reads `index` as 0 and makes the second
sample overwrite the first - `kfm.snd` then looks like five copies of `0,0`.

---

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
| `tests/dom.ts` | jsdom harness (canvas/audio stubs). DOM tests must install it themselves. `stubFetch` serves data URLs, `stubSamplePlayback` records started buffers |

Notes and traps:

* `tests/kfm.test.ts` / `tests/kfmBattle.test.ts` are `describe.skipIf`-guarded
  on the sample folder existing, so the suite still runs without `samples/`.
* The KFM suite takes ~23s (importing a real 937 KB SFF each test); the whole
  suite takes ~75s. Import in a `let` if you add many more cases.
* Virtual time does not exist for the game runtime: battle tests use real
  timers (`wait`/`waitFor`) and key holds of ~120 ms.

---

## 7. Known gaps / next steps (ordered by value)

1. **Throws / command grabs.** `TargetBind`, `TargetState`, `TargetLifeAdd`
   are parsed but ignored (case list in `executeController` returns `false`),
   so KFM's throw plays as a close-range strike. Needs a bound-target concept
   in the runtime and the opponent's throw-received states (820/821/822).
2. **`attackdist` / `ReversalDef` / `HitOverride` / `NotHitBy` guards.** KFM
   relies on `ReversalDef` for counters and on `NotHitBy` while lying down;
   lying down is handled natively, the others are not.
3. **`moveguarded`** always returns 0, so guard-cancel combos cannot fire.
4. **AI for imported characters** only uses single-button commands plus its own
   heuristics; it never performs motion inputs. KFM vs KFM works but looks
   simple. `chooseAiAttack` in `engine.ts` is the place to extend.
5. **`common1.cns` parity.** The engine supplies its own common states. If a
   character depends on MUGEN's exact common behaviour, differences will show.
   Shipping a small built-in `common1.cns` interpreter is the long-term fix.
6. **Standalone export.** Projects export/import as JSON, but there is no
   packaged playable build (README "Not yet built").
7. **Editor niceties.** Region painting, map copy/paste, ACT palette authoring.
8. **Performance.** Importing a full 720p character takes ~2.2s and produces a
   ~1.75 MB fighter JSON (mostly sprite data URLs). Acceptable today; a sprite
   atlas or blob store would help for multiple characters.

---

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
  Test Files  9 passed (9)
       Tests  56 passed (56)
$ node node_modules/vite/bin/vite.js build           # built in ~200ms
  dist/assets/kfm720-*.sff   937.02 kB              # sample fingerprinted
  dist/assets/kfm-*.snd       76.63 kB              # sound bank fingerprinted
```

KFM import result (current): `scale = 0.3333`, `walkFwd = 3.2`,
`walkBack = 2.933`, `jumpNeutral = 11.2`, `yaccel = 0.5867`, 241 sprites,
118 animations, 74 states, 37 commands, `[Statedef -1]` with 38 controllers,
**12 sounds**, warnings = localcoord note + engine common state file note.

Sound bank (`kfm.snd`, v4): keys `0,0`–`0,4`, `1,1`, `5,0`, `6,0`, `11,0`,
`40,0`, `100,0`, `800,0`; sample rates 8 kHz / 11.025 kHz / 22.05 kHz; total
audio ≈ 5.9 s. `hitsound = 5,0` and `guardsound = 6,0` on his light punch, and
`PlaySnd value = 0,0` on state 200, all come from this file.
