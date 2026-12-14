# RPG Fighting Game Maker

An RPG Maker–style creation suite where **every battle is resolved as a real
1-on-1 fighting-game duel** on a MUGEN/Ikemen GO–compatible engine, instead of
a turn-based battle handler. Characters and stages can be built natively in the
Fighter/Stage creator, or imported straight from MUGEN folders.

Everything runs as a TypeScript app (Vite + Canvas 2D + Web Audio) and ships as
an Electron desktop app. Built-in art and audio are generated procedurally at
runtime; the only shipped assets are the MUGEN character samples described
below.

## Run it

```bash
npm install
npm run dev        # browser preview at http://localhost:5199
npm run build      # production bundle in dist/
npm start          # build + launch the Electron desktop app
npm test           # vitest: fight engine, MUGEN import, editor, playtest
npm run typecheck  # tsc --noEmit
```

On first launch the welcome screen offers three starting points:

| Template | What you get |
| --- | --- |
| **Full Demo Adventure** | *Cadence of the Chosen*: 7 maps, a town hub, dojo tutorial, four teaching keepers, a final boss, shops, an inn and random encounters |
| **Blank RPG** | One starter map, hero, fighter and stage |
| **Fight Lab Only** | Just the fighting-game tooling for standalone character work |

## Using the editor

* **Maps** – paint with a 3-layer tile system, place characters/events, edit
  event pages (conditions, graphic, trigger, priority, movement route, flags),
  region encounters, parallax and per-map battle stage.
* **Events** – RPG Maker–style command list: text/faces, choices, conditionals,
  switches, variables, self-switches, transfers, movement routes, BGM/SE,
  battles, shops, gold/items, pictures, flashes, shakes, loops, labels, jumps,
  common events and script.
* **Common Events** – shared command lists with autorun/parallel triggers.
* **Database** – actors, classes, skills, items, weapons, armors, enemies,
  troops, states, system terms and battle options (rounds, timer, difficulty,
  gauntlet behaviour, game-over rule). Classes carry **mechanics** – see
  [Classes and mechanics](#classes-and-mechanics).
* **Assets** – import images/audio, inspect generated sprite sheets and tilesets.
* **Fight Lab** – fighter and stage creator, versus test runner, and MUGEN
  import (DEF, SFF v1/v2, AIR, CNS, CMD, ACT). *Import MUGEN → Bundled samples*
  loads Kung Fu Man with one click. Fighters and stages can be re-scaled and
  re-framed in the editor without editing their DEF/SFF data – see
  [Framing and scale overrides](#framing-and-scale-overrides).
* **System** – title screen, music, encounter rate, menu/save toggles, framerate
  overlay, terminology and game-over behaviour, plus the **default controls**
  every exported game starts from (per player, keys or controller buttons).

**Playtest:** `F5` (from the title screen) or `F6` (from the current map),
`Shift+F5` or *Game → Stop* to return to the editor. Saves are autosaved.

## Classes and mechanics

A class in this maker is a fighting-game *language*, not just a stat block. It
owns **how** a move is performed; the character owns **which** move comes out.

That split is the whole design, and it is visible in the Database:

| | Owned by the class | Owned by the character |
| --- | --- | --- |
| Quarter circle forward + punch | ✔ the input | |
| "Ember Palm", state 1000, fires a projectile | | ✔ the move |
| Full circle + kick | ✔ the input | |
| "Hip Throw", state 1200, ends in a grab | | ✔ the move |

So two characters can inherit the same Brawler class and throw completely
different fireballs, and a Caster can answer a quarter circle with an ice ball
while its charged input throws a fireball. Nothing about the class has to change.

### Mechanics
Each mechanic is a named **socket** on the class:

* **Motion** – picked from a library rather than typed: quarter circle forward
  or back, forward + quarter circle forward (dragon punch), half circles, full
  circles, charge back-then-forward, charge down-then-up, double quarter
  circles, dashes and holds. The editor shows each as notation
  (`↓ ↘ →`, `← →`) and writes the MUGEN tokens the input matcher already
  understands.
* **Buttons** – punches (x/y/z), kicks (a/b/c), or none for a hold motion.
* **Variants** – one per strength, or a single move for a super.

The socket key is derived from the motion and button, never hand-written, so
editing a class can never silently orphan the moves fitted to it.

### Moves fitted by character
The right-hand panel of the class editor is per character, because that is where
the state lives. Each strength of each socket takes a name and a fighter state;
anything left unfitted simply does not fire, and says so in the editor.

Fitting happens per duel too: `applyClass` builds a new fighter record whose
command list and state -1 gain the class's moves, leaving the character's own
movelist untouched. A MUGEN character's `QCF_x` keeps working, and a native
fighter keeps its punches. Class commands are namespaced (`class_qcf_punch_x`)
and prepended to state -1, so a completed motion outranks the plain button press
that shares its key – the same ordering MUGEN characters use.

**Try it:** the demo project's Ari (Vanguard) fires on `↓ ↘ → + X`, leaps on
`→ ↓ ↘ → + X` and travels on `↓ ↙ ← + A`; Mira (Arcanist) answers the same
quarter circle with her own spell and adds a charge move. Both are visible in
*Database → Classes* and on the Fight Lab's versus panel.

### Playtest controls

| Action | Keyboard | Controller |
| --- | --- | --- |
| Move | Arrows / WASD | D-pad or left stick |
| Confirm, talk, inspect | Enter / Space, or click the game view | A / Cross |
| Cancel | Esc / Backspace | B / Circle |
| Pause menu | Esc / X, or *Controls* on the title screen | Start |
| Fight – light / heavy punch | J / K | X / Y (Square / Triangle) |
| Fight – light / heavy kick | U / I | A / B (Cross / Circle) |
| Fight – specials | O / L | LB / RB (L1 / R1) |
| Player 2 | I J K L to move, Numpad 1 2 4 5 6 7 8 9 | second controller |

Controllers use the browser's standard gamepad mapping, so an Xbox, DualShock or
Switch Pro pad works without configuration.

### Changing controls

* **In game:** *Controls* on the title screen, or the **Controls** tab in the
  pause menu. Pick an action, click *Rebind*, then press the key **or the
  controller button** you want. Click a chip to remove it, *Reset to Game
  Defaults* to go back to what the maker shipped, *Clear All* to start from
  nothing.
* **In the editor:** *System → Default Controls → Edit Player 1 / 2*. What you
  set there is what every player starts with.
* A player's own changes are stored on their device and take priority over the
  maker's defaults; they never modify the project. Moving a control to another
  action removes it from the first one, so a key can never mean two things.
* The eight fight buttons a character's command list refers to are always
  `x y z a b c`. Rebinding changes which physical control reaches them, never
  the command list itself, so imported MUGEN and Ikemen GO characters keep
  working with any layout.
* Movement is fixed to the arrows / WASD and the d-pad / stick. A character's
  motion commands (`D, DF, F + punch`) read directions positionally, so they are
  deliberately not rebindable.

## Framing and scale overrides

Imported fighters and stages arrive with artwork authored for someone else's
screen. Editing that means unpacking a SFF or hand-editing a DEF, so the editor
stores its own presentation values *beside* the imported data instead. The
original sprites, animations, states and hitboxes are never rewritten, which
means a re-import only discards the presentation tweaks.

### Fighters

**Fight Lab → Fighters → Edit → Visual Scale & Offsets** sets a uniform scale,
a separate width/height scale, an offset from the feet and an optional mirror.
The values live in `fighter.overrides` and are applied when drawing: a fighter
scaled to 1.4 looks larger and nothing else changes - reach, damage, hurtbox and
walk speed are exactly those of the original.

### Stages

**Fight Lab → Stages → Edit** frames the arena, sizes each backdrop and gives
the floor its own artwork:

* **Floor Line** – where the fighters stand, as a percentage of the screen.
  The default is 85% down, which leaves a little ground below their feet and
  room for the sky above. The stage's `floorY` follows the slider, and the
  renderer anchors the whole scene on that line, so changing it re-frames the
  fight without moving anything relative to the ground.
* **Camera Zoom** – `1` is the native 320x240 view, `0.5` shows twice as much
  world at half the sprite size. Moving the floor line is usually better than
  zooming out: the zoom changes how much of the stage you see, the line changes
  where the fight sits in the frame.
* **Layer Size & Stretch** – every layer is sized on its own: *Natural Size*
  (as authored), *Stretch to Fit* (fills the frame, may distort), *Stretch to
  Fill* (fills it uniformly, cropping the overflow) and *Fit Inside* (shows the
  whole image, letterboxed). An extra scale multiplies the result. Nothing is
  written back to the layer's artwork.
* **Floor** – a floor layer that is separate from the stage's `[BG]` art: a
  built-in ground strip (grass, courtyard, packed dirt, cut stone, snow) or an
  imported image. It starts exactly on the floor line, is tiled across the view
  and runs off the bottom of the frame, so it cannot float away from the
  fighters' feet. Imported MUGEN stages default to none and keep drawing their
  own ground layer.

Older projects are migrated on load: stages still on the previous native
default move their floor line to 85%, and the art pinned to the old line moves
with it. A stage a maker has already re-framed, and every imported stage, is
left exactly where it was.

## How the fighting battles work

* A troop's members are fought **one at a time** as sequential duels; between
  duels a preparation screen lets you use items and skills (offensive ones
  weaken the next opponent), and health partially carries over.
* The duel runs the same `FightEngine` as the Fight Lab: MUGEN-style state
  machine, triggers and CNS controllers, hit/guard/counter windows, combos,
  projectiles, throws and knockdowns, rounds and a timer.
* Imported MUGEN characters keep their own animations, states, commands and
  palettes. Missing pieces are filled from built-in fallback states so partial
  characters stay playable, and the import reports what it had to substitute.
* Characters authored for a different resolution stay the right size: a
  `localcoord` other than 320x240 is normalised (sprite scale, hitboxes,
  velocities, gravity, projectile and spark offsets, and the distance triggers
  such as `p2bodydist`). Kung Fu Man 720 declares 1280x720, so he is imported at
  one third scale and plays at the same reach and jump arc as a native fighter.
* Horizontal motion is authored *forwards*. `PosAdd`, `VelSet`, `VelAdd` and
  `PosSet` take an x that means "towards the opponent", so the value is signed
  by the fighter's facing on the way in. Reading it as a raw screen delta made
  every lunge push a left-facing fighter away from his target - the engine's
  logs looked correct while the move visibly stood still.
* The common crouch cycle (10 down, 11 held, 12 up) is engine-driven, so a
  character can hand itself to state 11 from its own attack (KFM's crouching
  punch does) and still stand back up when the stick is released.
* Command parsing follows MUGEN: lower-case `b`/`z` are buttons while `B` is
  back, a simultaneous press such as `x+y` is one step, `F, F` is a double tap
  (holding forward walks, it does not run), and repeated `trigger1` lines are
  ANDed while `trigger2`/`trigger3` are alternatives.
* Throws are real throws. A throw HitDef names two states - `p1stateno` moves
  the attacker into its carry animation, `p2stateno` puts the victim in the
  attacker's file - and the victim is moved along the arc by the attacker's
  `TargetBind` controllers until a `TargetState` flings them and the victim's
  own `SelfState` hands them back to their get-up states. A victim that ships
  none of those states borrows the attacker's, the way MUGEN resolves
  `p2getp1state`.
* A defeated fighter lies down (5150) instead of standing back up: common1.cns
  sends a dead character there from 5110 and that state has no exit.
* Player life at the end of a duel is written back to the RPG party, and
  victory/defeat/escape branches run the event commands you authored.

## Project layout

```
electron/            desktop shell (project storage, menus, IPC bridge)
src/data/            project model, demo factory, procedural art + PNG encoder
src/fight/           fight engine, renderer, runtime, audio
src/fight/mugen/     SFF/AIR/CNS/CMD/DEF/ACT readers and importers, bundled samples
src/editor/          editor shell, map/database/event/assets/system/fight lab
src/game/            playtest runtime: session/state, map scene, interpreter,
                     battles, pause menu + shop, saves, game host
src/styles*.css      editor and game styling
samples/mugen/       complete MUGEN character folders shipped as import samples
tests/               fight engine, MUGEN import, editor smoke, playtest e2e
CONTEXXT_LOG.MD      handoff notes: architecture, MUGEN semantics, next steps
```

## The bundled sample

`samples/mugen/kfm720/` is Elecbyte's **Kung Fu Man**, the standard MUGEN
character everyone uses as a reference, in its MUGEN 1.0 720p re-release.

The bytes are **inlined into the bundle** at build time by
`npm run gen:samples`, rather than emitted as separate asset files. That is not
an optimisation — it is what makes the desktop build work. A packaged app loads
itself over `file://`, where `fetch()` of a relative URL is treated as a
cross-origin request and blocked, so a character loaded from a hashed asset path
would fail to import in exactly the build that ships it. `tests/samples.test.ts`
rigs `fetch` to fail the way `file://` does and asserts the sample still imports.
The folder stays outside `src/` because it is content, not code; the generator
reads it at build time.

He is a good conformance test because he exercises everything the importer is
supposed to handle: SFF v2 with linked palette sprites, indexed and inline
`Clsn` blocks, a command router stored in the `.cmd` file rather than the
`.cns`, double-tap and button-combination commands, a 1280x720 localcoord, and
`common1.cns` states that live in MUGEN rather than the character folder.

## Desktop builds

The app is an Electron shell around the same bundle, so a desktop build is the
web build plus a copy of Electron. `electron/main.cjs` provides project storage
under the OS user-data folder, native menus, and the import/export dialogs.

```
npm run package:desktop          # this platform and architecture
npm run package:desktop:all      # every target this host can build
node scripts/package-desktop.mjs --platform=linux --arch=arm64
node scripts/package-desktop.mjs --dry-run --all
```

Output lands in `release/` (git-ignored). On first use the Electron binary has
to be downloaded; if you cloned without running the install step, the script
tells you to run `node node_modules/electron/install.js`.

### What each host can build

Cross-building an Electron app is less portable than it looks, so this is stated
rather than implied:

| Host | Can build | Notes |
| --- | --- | --- |
| Linux | `linux` x64 / arm64 / armv7l | all native-architecture binaries |
| Windows | `win32`, `linux`, `darwin` | Windows needs no extra tooling |
| macOS | `darwin` x64 / arm64, `linux`, `win32` | Windows needs Wine |

Two things genuinely cannot be done from a single machine, and no packaging
script can change them:

* **Code signing.** A macOS `.app` built on Linux copies correctly but is
  unsigned, and Gatekeeper refuses it on a normal Mac. Apple's signing tooling
  only exists on macOS; the same is true of Authenticode certificates on
  Windows. Unsigned builds are fine locally and for testers who know to allow
  them.
* **A universal binary in one step.** An `arm64` and an `x64` build are two
  separate artifacts. A macOS `.app` can be lipo'd into a universal one, but
  only on macOS.

So the recommended path for "everything, everywhere" is **CI, not a bigger
script**: `.github/workflows/build-desktop.yml` builds all six targets on their own runners —
`windows-latest` for win32 x64/arm64, `macos-13` for darwin x64, `macos-latest`
for darwin arm64, `ubuntu-latest` for linux x64/arm64 — and uploads one archive
per target. Nothing is cross-built, so nothing depends on Wine, and signing
secrets can be added per-platform later without changing the matrix. It runs on
tag pushes (`v*`) and by hand.

The workflow lives in `.github/workflows/build-desktop.yml` and is active.
`tests/desktopPackaging.test.ts` reads it wherever it is placed and fails if a
target goes missing, if a platform is assigned to the wrong host, or if the
packaging script and the matrix disagree about which targets exist.

## Status

Implemented and covered by tests:

* fight engine (rounds, AI, projectiles, combos) and full HUD renderer
* MUGEN character/stage import including a real SFF v2 reader, plus fallbacks
* native fighter/stage generation and the Fight Lab versus test
* the complete editor: maps, events, database, common events, assets, system
* the complete playtest loop: title, maps, events, battles, shops, menu, saves,
  game over, and returning to the editor
* gamepad support on the standard mapping, in-game rebinding for keys *and*
  controller buttons, and maker-authored control defaults per player

Playable export:

* **Export a game as one HTML file.** Editor → Project menu → *Export HTML*
  writes a single self-contained document: the player bundle, the styles and the
  whole project are inlined, so it opens in any browser from a local folder, a
  USB stick or a web server, with nothing else alongside it. There is no server,
  no build step and no installation for the person playing. (`.rfgm` is the
  editor's own format - a backup, not a build.)
* **Export a desktop build: Windows `.exe` or Linux `.sh`.** The same project
  menu offers *Windows .exe* and *Linux .sh*. These wrap the HTML export in a
  tiny Electron shell (`player/main.cjs`) and write a zip containing the game
  folder: on Windows `<name>.exe` (double-click to play), on Linux the
  executable plus a `<name>.sh` launcher. Electron games are always a folder of
  runtime files, so the export is zipped rather than pretending to be one file.
  Exporting for the machine you are on reuses the installed Electron runtime and
  works offline; exporting for the other platform goes through
  `@electron/packager` and downloads that runtime once. macOS is not wired up
  yet.
* **Packaging from the command line.** Builds the same desktop app from an
  already exported HTML file, without the editor:

  ```
  npm run package:game -- --html=MyGame.html [--platform=win32|linux]
      [--arch=x64] [--out=release/games] [--no-zip]
  ```
* The player bundle is generated from `src/game/standaloneEntry.ts` by
  `npm run build:standalone`. Re-run it after changing the game runtime or the
  styles; `tests/standalone.test.ts` boots the real bundle to prove the export
  still runs, and `tests/gamePackaging.test.ts` covers the desktop wrapper.

### How close is the MUGEN import to Ikemen GO?

The bar is "a character someone downloads plays the way its author wrote it".
That is not one number, because the things that break a character fail in three
different ways, and two of them are silent:

| Layer | Weight | State |
| --- | --- | --- |
| Controller vocabulary (55 controllers, all parameters) | 25% | **100%** — every controller in the reference corpus runs |
| Trigger vocabulary | 20% | **99.99%** — 47,610 references across 7 real characters, 4 unanswered |
| Trigger *semantics* (what the trigger returns) | 20% | **~90%** — a few dozen are present but return a constant |
| Effect rendering (`AfterImage`, `Explod` depth/params, `PalFX`) | 12% | **~90%** — trails apply their colour transform; explod `id`/`sprpriority`/`postype` honoured |
| `Helper` parameters | 8% | **16 of Ikemen's 38 read**, but every one the reference corpus uses (see below) |
| Import fidelity (SFF/palette/paths/`[Size]`/localcoord) | 10% | **95%** |
| Ikemen extensions (`.zss`/Lua, `Const` overrides, tag mode) | 5% | **~10%** — ZSS characters do not load at all |

Weighted: **≈95%** for a typical MUGEN-`mugenversion 1.0` character, **≈97%** for
a MUGEN 1.0 character that uses no ZSS and no Lua.

The `Helper` row is deliberately unweighted by parameter count. Ikemen's
`Helper` takes 38 parameters and this engine reads 16 of them, but the 22 it
does not read - `clsnproxy`, `extendsmap`, `inheritchannels`, `kovelocity`,
`preserve`, `standby`, `ownclsnscale`, `ownprojectile`, `map`, `redirectid`, and
the eight collision-box and `size.*` fields - are used **zero** times across the
seven reference characters. Counting them as equal weight would understate how
a real downloaded character behaves, which is the number this table is meant to
answer. `npm run audit:corpus` reports both views.

Parameter coverage is measured the same way as the vocabulary, and it is the
number that was previously invisible:

```
parameter references  36116  (91.90% read)
```

That is newly measurable — the audit reads which keys `runtime.ts` and
`engine.ts` actually ask for, rather than trusting a hand-written list. It is
worth separating from controller coverage because a controller can be fully
implemented and still drop half its parameters: the helper spawns, the explod
appears, and the one key the author relied on is silently ignored. What is left is mostly
`HitDef` polish (`guard.kill`, `ground.cornerpush.veloff`, `forcestand`,
and `guard.hittime`), and the `cornerpush.*` offsets. `hitflag` and HitDef `envshake` are now honoured. and `ModifyExplod`'s
`scale`/`sprpriority`. Getting the number itself right mattered more than any
one key: the scanner had to learn that a controller's parameters can be read in
`engine.ts`, that fall-through `case` labels share one body (`palfx` /
`allpalfx` / `bgpalfx`), and that some controllers delegate to a helper method.
Each of those bugs made coverage look *worse* than it was.

The numbers are measurable rather than asserted:

```
npm run audit:corpus -- <character-folder> [more folders...]
```

It walks every `.cns`/`.cmd`/`.st` file, extracts each controller and trigger
expression, and scores the names against what the runtime implements. The
committed reference corpus (`tests/fixtures/corpus/real-characters.json`) is the
vocabulary of seven characters from a distributed Ikemen GO build, and
`tests/mugenCorpus.test.ts` fails if coverage drops.

Two failure modes are worth knowing about, because both are silent:

* **An unimplemented trigger reads as `true`.** The evaluator answers an unknown
  name with the name itself, and a non-empty string is truthy. A character using
  a trigger the engine lacks does not crash or warn - its condition is simply
  always satisfied. `tests/mugenSemantics.test.ts` now fails if a real match
  evaluates any trigger the engine cannot answer.
* **An unimplemented controller does nothing.** The state plays, the animation
  runs, and the effect the author asked for never appears. `support.ts` keeps
  that list explicitly, with a reason per entry, so the importer can tell the
  player which parts of a character will not behave as authored.

Visual evidence:

* `npm run evidence:render` writes `docs/hitstates.png` - every pose a fighter
  shows while being hit (get-hit, knocked back, launched, knockdown, get up,
  lying defeated), composited from the real imported sprites at their real
  anchors. Two reported bugs here were visual, and an assertion that a sprite
  was *requested* cannot tell you it has pixels or that the pose is legible.
* `npm run evidence:afterimage` writes `docs/afterimage.png` - the same instant
  of a dash with and without an `AfterImage` trail, drawn from the recorded ghost
  frames at their real offsets and fades.
* `npm run evidence:explod` writes `docs/explod-order.png` - the explod draw
  order the renderer uses, one real sprite per layer, with the `sprpriority < 0`
  layers on a distinctly tinted band. "Effects draw behind the fighter" is a
  claim about a picture, so the sheet has to contain the picture.
* `npm run evidence:movement` writes `docs/palm-lunge.png` - KFM's Kung Fu Palm
  played towards the left and towards the right, plotted as position over time
  with "towards the opponent" always up. A move that stood still would draw a
  flat line and a facing-relative delta applied backwards would slope the wrong
  way; the two panels are identical because the lunge is symmetric.
* `npm run evidence:framing` writes `docs/fight-framing.png` and prints the
  screen rectangle each fighter occupies. The camera's numbers were all healthy
  while the sample character was drawn 1272px tall on a 540px canvas with his
  feet below the bottom edge, so the report comes from the renderer's own draw
  calls and the image is composited from the same run.

Not yet built:

* ACT palette-swap authoring UI — characters import with the palette their
  sprites already carry, and authoring alternates is not offered yet.
* Hit-box authoring overlays and frame-by-frame animation editing beyond the
  existing preview.
* Map editor niceties such as a region-painting tool and copy/paste between maps.

## Credits & licensing

MUGEN and Ikemen GO formats are documented by their communities; this project
is an independent implementation. Ikemen GO is MIT licensed. MUGEN characters
and stages remain the property of their original authors — only import content
you have permission to use.
