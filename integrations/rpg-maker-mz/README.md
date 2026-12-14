# Ikemen GO battles for RPG Maker MZ

`RFGM_IkemenBridge.js` is an RPG Maker MZ plugin that hands battles to
[Ikemen GO](https://github.com/ikemen-engine/Ikemen-GO). When a battle starts,
MZ does not open its own battle scene: an Ikemen match opens in its own window.
When the match ends, Ikemen writes its result log, and the plugin applies the
outcome back to MZ - victory rewards, defeat, or the party leader's remaining
HP.

## Requirements

- RPG Maker MZ deployed as a desktop game (NW.js). A browser deployment has no
  way to launch Ikemen, so battles fall back to the normal MZ battle there.
- An Ikemen GO release folder (Windows/Linux build) placed next to the game.
  The official release ships with `kfm`, `kfm720` and a stage, so it runs out of
  the box.

## Install

1. Copy the Ikemen GO release next to your game, for example:

   ```
   MyGame/
     ikemen/
       Ikemen_GO.exe
       chars/
       stages/
       ...
   ```

2. Copy `RFGM_IkemenBridge.js` into `MyGame/js/plugins/`.
3. Enable **RFGM_IkemenBridge** in RPG Maker MZ's Plugin Manager.
4. Set the parameters:

   | Parameter | Meaning | Default |
   | --- | --- | --- |
   | Ikemen Folder | Folder containing the executable, relative to the game root | `ikemen` |
   | Ikemen Executable | Executable name | `Ikemen_GO.exe` |
   | Stage | Ikemen stage name (`.def` without extension) | `stage0` |
   | Party Character | Fallback Ikemen character for the party leader | `kfm` |
   | Enemy Character | Fallback Ikemen character for enemies | `kfm720` |
   | Actor Characters | Per-actor overrides, `id:character[:palette]`, comma separated | empty |
   | Enemy Characters | Per-enemy overrides, `id:character[:palette]`, comma separated | empty |
   | Enemy AI Level | Ikemen AI level for the enemy (1-8) | `6` |
   | Player AI Level | 0 = player controls P1; 1-8 = AI controls P1 (testing) | `0` |
   | Round Time | Ikemen round timer in seconds (-1 disables) | `99` |
   | Party Color / Enemy Color | Fallback palette indexes | `1` / `2` |
   | Embed In Game Window | Cover the MZ window with the Ikemen window (Windows only) | `true` |
   | Duel Timeout | Close a duel after this many minutes (0 = off) | `15` |
   | Auto Battle Test Troop | Starts this troop after boot (0 = off), for testing | `0` |

   For example, `Enemy Characters: 1:kfm720:2, 2:kfm_zaxis:1` fights enemy 1
   as `kfm720` with palette 2 and enemy 2 as `kfm_zaxis` with palette 1.

## Same-window mode (Windows)

By default the Ikemen match opens in its own window. With **Embed In Game
Window** on (the default) the plugin also starts `WindowEmbedder.exe`, a tiny
native helper that turns the Ikemen window into a frameless overlay locked
exactly over the MZ window's client area (and hidden from the taskbar), so the
duel appears to run inside the RPG window. When Ikemen exits, the overlay
disappears and MZ is revealed again. (A child-window reparent was tried first;
SDL/OpenGL loses its surface that way, so the overlay keeps the Ikemen window
top-level and just makes it look and sit like part of MZ.)

`WindowEmbedder.exe` must sit next to `Ikemen_GO.exe` (or in `js/plugins/`).
Its source is `WindowEmbedder.cs`; rebuild it with the .NET Framework compiler:

```
C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /target:exe /out:WindowEmbedder.exe WindowEmbedder.cs
```

If the helper is missing, the match simply stays in its own window.

## How a battle maps

- **P1** is the party leader, with starting life taken from their HP ratio and
  the character picked from the actor mapping.
- **P2** is the next living enemy, with AI level from the parameters and the
  character picked from the enemy mapping.
- A troop is a **gauntlet**: one Ikemen duel per living enemy, in order, with
  the leader's remaining life carried between duels. Winning every duel grants
  the troop's exp, gold and drops as usual; losing any duel runs MZ's normal
  defeat handling (game over, or continue when the battle allows losing).
- The party leader's remaining Ikemen life is carried back to their HP.
- **Fleeing:** Ctrl+Alt+F during a duel leaves it. If MZ allows escaping, the
  battle ends as an escape; otherwise the normal MZ battle resumes. Leaving
  Ikemen through its own menu does the same.
- If Ikemen cannot be launched or exits without a result, the normal MZ battle
  is played instead, so the game never soft-locks. A duel running longer than
  the configured timeout is closed the same way.

The result log is Ikemen's own `-log` output (a Lua table containing
`WinSide`, `Life` and `LifeMax`), written to `ikemen/mz-battle-result.txt` and
read after each process exits.

## Limitations

- The embedding helper is Windows-only. On other platforms the duels run in
  their own window; everything else works the same.
- The Ikemen controls are Ikemen's own (configure them in its options menu).
- Ikemen plays its own music; MZ's battle BGM is not used.
- Team battles (multiple party members on screen) are not mapped: P1 is the
  party leader alone.

## Troubleshooting

- **`TypeError: Cannot read property 'clamp' of undefined` at map load.** This
  is an MZ project problem, not the bridge: `data/System.json` is missing fields
  the corescript reads. Add them under `advanced`:
  `"windowOpacity": 192`, `"screenScale": 1`, `"picturesUpperLimit": 100`.
  It happens when a project's data files and corescript come from different MZ
  versions.
- **The Ikemen window does not open.** Check that "Ikemen Folder" points at the
  folder containing the executable and that the executable name matches. Errors
  appear in the NW.js developer console.
- **The normal MZ battle ran instead.** That is the fallback: Ikemen was not
  found, the match produced no result log, or the deployment is not NW.js.
- **Ikemen quits with a stage error.** Set "Stage" to a stage that exists in
  `ikemen/stages` (`stage0` ships with the release).
