# RPG Fighting Game Maker

An RPG Maker–style creation suite where **every battle is resolved as a real
1-on-1 fighting-game duel** on a MUGEN/Ikemen GO–compatible engine, instead of
a turn-based battle handler. Characters and stages can be built natively in the
Fighter/Stage creator, or imported straight from MUGEN folders.

Everything runs as a TypeScript app (Vite + Canvas 2D + Web Audio) and ships as
an Electron desktop app. There are no external art or audio assets: sprites,
tilesets, portraits, stages and music are generated procedurally at runtime.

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
| **Full Demo Adventure** | *Emberfall Chronicle*: 4 maps, NPCs, shops, an inn, random encounters, a mid-boss and a final boss |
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
  gauntlet behaviour, game-over rule).
* **Assets** – import images/audio, inspect generated sprite sheets and tilesets.
* **Fight Lab** – fighter and stage creator, versus test runner, and MUGEN
  import (DEF, SFF v1/v2, AIR, CNS, CMD, ACT).
* **System** – title screen, music, encounter rate, menu/save toggles, framerate
  overlay, terminology and game-over behaviour.

**Playtest:** `F5` (from the title screen) or `F6` (from the current map),
`Shift+F5` or *Game → Stop* to return to the editor. Saves are autosaved.

### Playtest controls

| Action | Keys |
| --- | --- |
| Move | Arrows / WASD |
| Confirm, talk, inspect | Enter / Space / Z / J, or click the game view |
| Cancel, pause menu | Esc / X / K |
| Fight – movement | Arrows |
| Fight – punch | J K L |
| Fight – kick | U I O |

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
* Player life at the end of a duel is written back to the RPG party, and
  victory/defeat/escape branches run the event commands you authored.

## Project layout

```
electron/            desktop shell (project storage, menus, IPC bridge)
src/data/            project model, demo factory, procedural art + PNG encoder
src/fight/           fight engine, renderer, runtime, audio
src/fight/mugen/     SFF/AIR/CNS/CMD/DEF/ACT readers and importers
src/editor/          editor shell, map/database/event/assets/system/fight lab
src/game/            playtest runtime: session/state, map scene, interpreter,
                     battles, pause menu + shop, saves, game host
src/styles*.css      editor and game styling
tests/               fight engine, MUGEN import, editor smoke, playtest e2e
```

## Status

Implemented and covered by tests:

* fight engine (rounds, AI, projectiles, combos) and full HUD renderer
* MUGEN character/stage import including a real SFF v2 reader, plus fallbacks
* native fighter/stage generation and the Fight Lab versus test
* the complete editor: maps, events, database, common events, assets, system
* the complete playtest loop: title, maps, events, battles, shops, menu, saves,
  game over, and returning to the editor

Not yet built:

* `.rfgm` project **export as a standalone playable build** – projects export as
  JSON today (import/export works), but there is no standalone runtime package
  yet.
* MUGEN sound (SND) import and ACT palette-swap authoring UI.
* Map editor niceties such as a region-painting tool and copy/paste between maps.

## Credits & licensing

MUGEN and Ikemen GO formats are documented by their communities; this project
is an independent implementation. Ikemen GO is MIT licensed. MUGEN characters
and stages remain the property of their original authors — only import content
you have permission to use.
