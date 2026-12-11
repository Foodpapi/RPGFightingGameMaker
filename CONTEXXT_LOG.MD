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

* **28/28 tests pass**, `tsc --noEmit` is clean, `vite build` succeeds and
  fingerprints the bundled MUGEN sample.
* The real MUGEN character **Kung Fu Man (720p)** now imports and genuinely
  fights: he walks, runs (double-tap), jumps with a correct arc, punches,
  kicks, blocks, gets hit, is knocked down, gets up, and can win or lose a
  round against the AI or a native fighter.
* He also works end-to-end **inside an RPG battle** (imported → assigned as an
  enemy → fought in the playtest runtime) with no console errors.
* He is still **silent**: `.snd` import does not exist yet.
* Throw/command-grab states are parsed but not simulated (see §7).

Branch state:

| Item | Value |
| --- | --- |
| Branch | `arena/cd7912f3-rpgfightinggamemaker` (do not rename/switch) |
| Base | `main` @ `0da8a44` |
| HEAD | `de8ac36` |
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
3. **CNS collection** — every `cns`/`st`/`stcommon`/`stN` file from `[Files]`,
   **plus the `.cmd` file when it contains `[Statedef ...]`**. This is
   essential: MUGEN stores the command router in the `.cmd`.
4. Sprites from SFF (v1 and v2, linked palettes, RLE5/RLE8/LZ5, raw 8/24/32-bit).
   Group `-1` is MUGEN's "draw nothing" sprite and gets a transparent 1×1 PNG.
5. Animations from AIR, with boxes scaled by `coordScale`.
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
| Common states | `common1.cns` ships with MUGEN, not with the character. States 100/105 (run) are engine-driven; anything unauthored must recover instead of freezing. |
| Knockdown | 5100/5110 are invulnerable and have no pushbox. |

---

## 5. What the last session did (most recent work, in order)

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
| `tests/kfmBattle.test.ts` | import → register as enemy → real RPG battle duel in the playtest runtime, zero console errors |
| `tests/game.test.ts` | maps, events, inn, shop, dungeon battle, saves, menu |
| `tests/editor.test.ts` | mounts every editor tab against the demo project |
| `tests/dom.ts` | jsdom harness (canvas/audio stubs). DOM tests must install it themselves |

Notes and traps:

* `tests/kfm.test.ts` / `tests/kfmBattle.test.ts` are `describe.skipIf`-guarded
  on the sample folder existing, so the suite still runs without `samples/`.
* The KFM suite takes ~23s (importing a real 937 KB SFF each test); the whole
  suite takes ~75s. Import in a `let` if you add many more cases.
* Virtual time does not exist for the game runtime: battle tests use real
  timers (`wait`/`waitFor`) and key holds of ~120 ms.

---

## 7. Known gaps / next steps (ordered by value)

1. **MUGEN sound import (SND).** Characters are silent. `kfm.snd` is a v1 SND
   container (WAV payloads); implement `src/fight/mugen/snd.ts`, attach sounds
   to `Fighter`, and map `PlaySnd` values (`value = group, index`) in the
   runtime instead of the current generic `queueSound('select')`. This is the
   most user-visible remaining gap.
2. **Throws / command grabs.** `TargetBind`, `TargetState`, `TargetLifeAdd`
   are parsed but ignored (case list in `executeController` returns `false`),
   so KFM's throw plays as a close-range strike. Needs a bound-target concept
   in the runtime and the opponent's throw-received states (820/821/822).
3. **`attackdist` / `ReversalDef` / `HitOverride` / `NotHitBy` guards.** KFM
   relies on `ReversalDef` for counters and on `NotHitBy` while lying down;
   lying down is handled natively, the others are not.
4. **`moveguarded`** always returns 0, so guard-cancel combos cannot fire.
5. **AI for imported characters** only uses single-button commands plus its own
   heuristics; it never performs motion inputs. KFM vs KFM works but looks
   simple. `chooseAiAttack` in `engine.ts` is the place to extend.
6. **`common1.cns` parity.** The engine supplies its own common states. If a
   character depends on MUGEN's exact common behaviour, differences will show.
   Shipping a small built-in `common1.cns` interpreter is the long-term fix.
7. **Standalone export.** Projects export/import as JSON, but there is no
   packaged playable build (README "Not yet built").
8. **Editor niceties.** Region painting, map copy/paste, ACT palette authoring.
9. **Performance.** Importing a full 720p character takes ~2.2s and produces a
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
  Test Files  7 passed (7)
       Tests  28 passed (28)
$ node node_modules/vite/bin/vite.js build           # built in ~230ms
  dist/assets/kfm720-*.sff   937.02 kB              # sample fingerprinted
```

KFM import result (current): `scale = 0.3333`, `walkFwd = 3.2`,
`walkBack = 2.933`, `jumpNeutral = 11.2`, `yaccel = 0.5867`, 241 sprites,
118 animations, 74 states, 37 commands, `[Statedef -1]` with 38 controllers,
warnings = localcoord note + engine common state file note.
