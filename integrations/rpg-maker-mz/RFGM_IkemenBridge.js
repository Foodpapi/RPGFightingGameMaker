/*:
 * @target MZ
 * @plugindesc v1.1.0 Replaces RPG Maker MZ battles with Ikemen GO duels.
 * @author RPG Fighting Game Maker
 *
 * @help RFGM_IkemenBridge
 * ==========================================================================
 * Hands every battle to Ikemen GO: the MZ battle is not fought in MZ's battle
 * scene - Ikemen matches open in their own window (or inside the game window),
 * and their outcome is applied back to MZ (exp, gold, drops, defeat, escape).
 *
 * A whole troop is fought as a gauntlet: one Ikemen duel per living enemy, in
 * order, with the party leader's remaining life carried from duel to duel.
 *
 * Setup
 * --------------------------------------------------------------------------
 * 1. Put an Ikemen GO release folder next to your game, e.g.
 *      MyGame/ikemen/Ikemen_GO.exe
 *    (the release already ships kfm and a stage, so it runs out of the box)
 * 2. Copy this plugin into js/plugins/ and enable it in the Plugin Manager.
 * 3. Set "Ikemen Folder" to the folder name (default: ikemen).
 *
 * Character mapping
 * --------------------------------------------------------------------------
 * "Actor Characters" and "Enemy Characters" map MZ database ids to Ikemen
 * characters (and optional palette indexes), e.g.
 *    Actor Characters: 1:kfm:1, 2:kfm720:2
 *    Enemy Characters: 1:kfm_zaxis, 2:interactivestage
 * Anything not listed falls back to "Party Character" / "Enemy Character".
 *
 * Fleeing
 * --------------------------------------------------------------------------
 * Ctrl+Alt+F while a duel runs flees the battle when MZ allows it (or resumes
 * the normal MZ battle when it does not). Leaving Ikemen through its own menu
 * does the same. A duel that runs longer than "Duel Timeout" minutes is closed
 * and the normal MZ battle runs instead.
 *
 * Requires the desktop (NW.js) build - a browser deployment has no way to
 * launch Ikemen, so battles fall back to MZ there.
 *
 * @param ikemenFolder
 * @text Ikemen Folder
 * @desc Folder containing Ikemen_GO.exe, relative to the game root.
 * @default ikemen
 *
 * @param ikemenExe
 * @text Ikemen Executable
 * @desc Executable name inside the Ikemen folder.
 * @default Ikemen_GO.exe
 *
 * @param stage
 * @text Stage
 * @desc Ikemen stage name (a .def in stages/, without the extension).
 * @default stage0
 *
 * @param playerOneCharacter
 * @text Party Character
 * @desc Fallback Ikemen character for the party leader (a folder in chars/).
 * @default kfm
 *
 * @param enemyCharacter
 * @text Enemy Character
 * @desc Fallback Ikemen character for an enemy (a folder in chars/).
 * @default kfm720
 *
 * @param actorCharacters
 * @text Actor Characters
 * @desc Per-actor overrides: id:character[:palette], comma separated.
 * @default
 *
 * @param enemyCharacters
 * @text Enemy Characters
 * @desc Per-enemy overrides: id:character[:palette], comma separated.
 * @default
 *
 * @param enemyAiLevel
 * @text Enemy AI Level
 * @desc Ikemen AI level for the enemy side, 1-8.
 * @default 6
 *
 * @param playerAiLevel
 * @text Player AI Level
 * @desc 0 = the player controls P1. 1-8 hands P1 to the AI (for testing).
 * @default 0
 *
 * @param roundTime
 * @text Round Time (seconds)
 * @desc Ikemen round timer. -1 disables it.
 * @default 99
 *
 * @param playerColor
 * @text Party Color
 * @desc Fallback palette index for the party character.
 * @default 1
 *
 * @param enemyColor
 * @text Enemy Color
 * @desc Fallback palette index for the enemy character.
 * @default 2
 *
 * @param embedWindow
 * @text Embed In Game Window
 * @type boolean
 * @default true
 * @desc Cover the MZ window with the Ikemen window (Windows only).
 *
 * @param duelTimeout
 * @text Duel Timeout (minutes)
 * @desc Close a duel that runs longer than this and use the MZ battle. 0 = off.
 * @default 15
 *
 * @param testTroopId
 * @text Auto Battle Test Troop
 * @desc Starts this troop automatically after boot (0 = off). For testing.
 * @default 0
 */

/* global PluginManager, SceneManager, Scene_Battle, Scene_Map, Scene_Gameover, BattleManager, $gameParty, $gameTroop, $gameMessage, AudioManager, Graphics, Window_Base, Rectangle, Sprite, Bitmap, TextManager */

(() => {
  'use strict';

  const PLUGIN_NAME = 'RFGM_IkemenBridge';
  const params = PluginManager.parameters(PLUGIN_NAME);
  const FLEE_KEY = 'Ctrl+Alt+F';

  /**
   * Parse "1:kfm:2, 2:kfm720" into { 1: { character: 'kfm', palette: 2 } }.
   * Entries without a palette leave it undefined so the fallback color wins.
   */
  function parseCharacterMap(raw) {
    const map = {};
    for (const part of String(raw || '').split(',')) {
      const bits = part.split(':').map((piece) => piece.trim());
      if (!bits[0] || !bits[1]) continue;
      const id = Number(bits[0]);
      if (!Number.isFinite(id)) continue;
      map[id] = { character: bits[1], palette: bits[2] ? Number(bits[2]) : undefined };
    }
    return map;
  }

  const CONFIG = {
    ikemenFolder: params.ikemenFolder || 'ikemen',
    ikemenExe: params.ikemenExe || 'Ikemen_GO.exe',
    stage: params.stage || 'stage0',
    playerCharacter: params.playerOneCharacter || 'kfm',
    enemyCharacter: params.enemyCharacter || 'kfm720',
    actorCharacters: parseCharacterMap(params.actorCharacters),
    enemyCharacters: parseCharacterMap(params.enemyCharacters),
    enemyAiLevel: Math.max(1, Math.min(8, Number(params.enemyAiLevel) || 6)),
    playerAiLevel: Math.max(0, Math.min(8, Number(params.playerAiLevel) || 0)),
    roundTime: Number(params.roundTime ?? 99),
    playerColor: Number(params.playerColor) || 1,
    enemyColor: Number(params.enemyColor) || 2,
    embedWindow: params.embedWindow !== 'false',
    duelTimeout: Math.max(0, Number(params.duelTimeout ?? 15)),
    testTroopId: Number(params.testTroopId) || 0,
  };

  const hasNode = typeof require === 'function' && typeof process === 'object';
  let node = null;
  if (hasNode) {
    try {
      node = { path: require('path'), fs: require('fs'), childProcess: require('child_process') };
    } catch {
      node = null;
    }
  }
  if (params.testTroopId && Number(params.testTroopId) > 0) {
    console.log('[IkemenBridge] loaded; node=' + Boolean(node) + ' platform=' + (typeof process !== 'undefined' ? process.platform : '?'));
  }

  let running = false;
  let pendingResult = null;
  let waitScene = null;
  let bridge = null; // { enemies, index, lifeRatio, child, aborted, timer }
  let fleeShortcut = null;

  /** Absolute path of the folder the game was started from. */
  function gameRoot() {
    return node.path.dirname(process.mainModule.filename);
  }

  function ikemenPaths() {
    const dir = node.path.join(gameRoot(), CONFIG.ikemenFolder);
    return { dir, exe: node.path.join(dir, CONFIG.ikemenExe), log: node.path.join(dir, 'mz-battle-result.txt') };
  }

  function ikemenAvailable() {
    if (!node) return false;
    try {
      return node.fs.existsSync(ikemenPaths().exe);
    } catch {
      return false;
    }
  }

  function actorCharacter(actorId) {
    const entry = CONFIG.actorCharacters[actorId];
    return {
      character: entry ? entry.character : CONFIG.playerCharacter,
      palette: entry && entry.palette !== undefined ? entry.palette : CONFIG.playerColor,
    };
  }

  function enemyCharacter(enemyId) {
    const entry = CONFIG.enemyCharacters[enemyId];
    return {
      character: entry ? entry.character : CONFIG.enemyCharacter,
      palette: entry && entry.palette !== undefined ? entry.palette : CONFIG.enemyColor,
    };
  }

  /* ------------------------------- results ------------------------------- */

  /** Read WinSide and the party's remaining life out of Ikemen's Lua table log. */
  function parseResult(logPath) {
    let text = '';
    try {
      text = node.fs.readFileSync(logPath, 'utf8');
    } catch {
      return null;
    }
    const winSide = /\["WinSide"\]\s*=>\s*(-?\d+)/.exec(text);
    if (!winSide) return null;
    const fighters = text.split('["Fighters"]')[1] ?? '';
    const life = /\["Life"\]\s*=>\s*(-?\d+)/.exec(fighters);
    const lifeMax = /\["LifeMax"\]\s*=>\s*(-?\d+)/.exec(fighters);
    return {
      winSide: Number(winSide[1]),
      life: life ? Number(life[1]) : null,
      lifeMax: lifeMax ? Number(lifeMax[1]) : null,
    };
  }

  /* -------------------------------- bridge ------------------------------- */

  function startIkemenBattle() {
    const enemies = $gameTroop.members().filter((enemy) => enemy && enemy.isAlive());
    const leader = $gameParty.leader();
    if (!enemies.length || !leader) {
      SceneManager.push(Scene_Battle);
      return;
    }
    bridge = {
      enemies,
      index: 0,
      lifeRatio: Math.max(0.05, leader.hp / Math.max(1, leader.mhp)),
      child: null,
      aborted: false,
      timer: null,
    };
    running = true;
    AudioManager.stopBgm();
    SceneManager.push(Scene_IkemenWait);
    registerFleeKey();
    runNextDuel();
  }

  /** Start the duel for the current enemy of the gauntlet. */
  function runNextDuel() {
    if (!bridge) return;
    const enemy = bridge.enemies[bridge.index];
    if (!enemy) {
      finish({ kind: 'victory' });
      return;
    }
    const paths = ikemenPaths();
    const leader = $gameParty.leader();
    if (!leader) {
      finish({ kind: 'defeat' });
      return;
    }
    try {
      node.fs.unlinkSync(paths.log);
    } catch {
      /* no previous log */
    }

    const p1 = actorCharacter(leader.actorId);
    const p2 = enemyCharacter(enemy.enemyId());
    const p1Life = Math.max(1, Math.round(bridge.lifeRatio * 1000));
    const p2Life = Math.max(1, Math.round((enemy.hp / Math.max(1, enemy.mhp)) * 1000));
    const args = [
      '-p1', p1.character,
      '-p2', p2.character,
      '-p1.color', String(p1.palette),
      '-p2.color', String(p2.palette),
      '-p1.life', String(p1Life), '-p1.lifeMax', '1000',
      '-p2.life', String(p2Life), '-p2.lifeMax', '1000',
      '-p2.ai', String(CONFIG.enemyAiLevel),
      '-rounds', '1',
      '-windowed',
      '-s', CONFIG.stage,
      '-log', paths.log,
    ];
    if (CONFIG.roundTime >= 0) args.push('-time', String(CONFIG.roundTime));
    if (CONFIG.playerAiLevel > 0) args.push('-p1.ai', String(CONFIG.playerAiLevel));

    if (waitScene) {
      waitScene.setStatus(
        bridge.enemies.length > 1
          ? `Duel ${bridge.index + 1} of ${bridge.enemies.length} - ${enemy.name()}`
          : `Duel - ${enemy.name()}`,
      );
    }
    if (CONFIG.testTroopId > 0) console.log('[IkemenBridge] spawning', paths.exe, args.join(' '));

    let child = null;
    try {
      child = node.childProcess.spawn(paths.exe, args, { cwd: paths.dir, windowsHide: false, stdio: 'ignore' });
    } catch (error) {
      finish({ kind: 'fallback', error: String(error) });
      return;
    }
    bridge.child = child;
    embedIkemenWindow(child.pid);

    if (CONFIG.duelTimeout > 0) {
      bridge.timer = setTimeout(() => {
        if (!bridge || bridge.child !== child) return;
        console.log('[IkemenBridge] duel timed out');
        bridge.aborted = 'timeout';
        try { child.kill(); } catch { /* already gone */ }
      }, CONFIG.duelTimeout * 60000);
    }

    child.on('error', (error) => finish({ kind: 'fallback', error: String(error) }));
    child.on('exit', () => {
      if (bridge && bridge.timer) clearTimeout(bridge.timer);
      if (!bridge) return;
      bridge.child = null;
      if (bridge.aborted) {
        const kind = BattleManager._canEscape ? 'escape' : 'fallback';
        finish({ kind, error: bridge.aborted === 'timeout' ? 'The duel timed out.' : 'You left the duel.' });
        return;
      }
      const parsed = parseResult(paths.log);
      if (!parsed) {
        finish({ kind: BattleManager._canEscape ? 'escape' : 'fallback', error: 'Ikemen closed without a match result.' });
        return;
      }
      const ratio = parsed.life !== null ? Math.max(0, Math.min(1, parsed.life / Math.max(1, parsed.lifeMax || 1000))) : 0;
      bridge.lifeRatio = parsed.winSide === 0 ? Math.max(0.05, ratio) : ratio;
      if (parsed.winSide === 0) {
        bridge.index++;
        if (bridge.index < bridge.enemies.length) {
          // Breather between duels, then the next opponent.
          bridge.timer = setTimeout(() => runNextDuel(), 700);
          return;
        }
        finish({ kind: 'victory' });
      } else {
        finish({ kind: 'defeat' });
      }
    });
  }

  function finish(result) {
    running = false;
    pendingResult = result;
    unregisterFleeKey();
    if (CONFIG.testTroopId > 0) console.log('[IkemenBridge] result', JSON.stringify(result));
    if (waitScene) waitScene.onBridgeResult();
  }

  function abortBridge() {
    if (!bridge || !bridge.child) return;
    bridge.aborted = 'key';
    try { bridge.child.kill(); } catch { /* already gone */ }
  }

  /* ----------------------------- flee hotkey ----------------------------- */

  function registerFleeKey() {
    if (typeof nw === 'undefined' || !nw.App || !nw.App.registerGlobalHotKey) return;
    try {
      fleeShortcut = new nw.Shortcut({ key: FLEE_KEY });
      nw.App.registerGlobalHotKey(fleeShortcut);
      nw.App.on('hotkey', onFleeHotkey);
    } catch {
      fleeShortcut = null;
    }
  }

  function unregisterFleeKey() {
    if (!fleeShortcut || typeof nw === 'undefined' || !nw.App) return;
    try {
      nw.App.unregisterGlobalHotKey(fleeShortcut);
      nw.App.removeListener('hotkey', onFleeHotkey);
    } catch {
      /* ignore */
    }
    fleeShortcut = null;
  }

  function onFleeHotkey(shortcut) {
    if (!running || !bridge) return;
    if (shortcut.key !== FLEE_KEY) return;
    abortBridge();
  }

  /* ----------------------------- window embed ---------------------------- */

  /**
   * Put the Ikemen window over the MZ window with the native helper.
   *
   * The renderer cannot see its own HWND, so the helper looks the parent up by
   * process id (the renderer's parent is the NW.js browser process that owns
   * the window) and falls back to the document title.
   */
  function embedIkemenWindow(childPid) {
    if (!node || process.platform !== 'win32' || !CONFIG.embedWindow) return;
    const candidates = [
      node.path.join(ikemenPaths().dir, 'WindowEmbedder.exe'),
      node.path.join(gameRoot(), 'js', 'plugins', 'WindowEmbedder.exe'),
    ];
    let helper = null;
    for (const candidate of candidates) {
      try {
        if (node.fs.existsSync(candidate)) { helper = candidate; break; }
      } catch {
        /* try the next location */
      }
    }
    if (!helper) return;
    const log = node.path.join(ikemenPaths().dir, 'mz-embed.log');
    const title = (typeof document !== 'undefined' && document.title) ? document.title : '-';
    try {
      const embedder = node.childProcess.spawn(
        helper,
        [String(process.ppid || 0), String(childPid), title || '-', log],
        { detached: true, stdio: 'ignore', windowsHide: true },
      );
      embedder.unref();
    } catch {
      /* the separate Ikemen window still works */
    }
  }

  /* ------------------------------ wait scene ----------------------------- */

  function Scene_IkemenWait() {
    this.initialize(...arguments);
  }
  Scene_IkemenWait.prototype = Object.create(Scene_Base.prototype);
  Scene_IkemenWait.prototype.constructor = Scene_IkemenWait;

  Scene_IkemenWait.prototype.create = function() {
    Scene_Base.prototype.create.call(this);
    this._status = 'A duel begins in Ikemen GO…';
    this.createBackground();
    this.createWindowLayer();
    this.createWaitWindow();
  };

  Scene_IkemenWait.prototype.createBackground = function() {
    this._backSprite = new Sprite(new Bitmap(Graphics.width, Graphics.height));
    this._backSprite.bitmap.fillAll('black');
    this.addChild(this._backSprite);
  };

  Scene_IkemenWait.prototype.createWaitWindow = function() {
    this._waitWindow = new Window_Base(new Rectangle(0, Graphics.height / 2 - 60, Graphics.width, 120));
    this.addWindow(this._waitWindow);
    this.setStatus(this._status);
  };

  Scene_IkemenWait.prototype.setStatus = function(text) {
    this._status = text;
    if (!this._waitWindow) return;
    this._waitWindow.contents.clear();
    this._waitWindow.drawText(text, 0, 0, Graphics.width - 36, 'center');
    this._waitWindow.drawText('Win the duel to continue the story.', 0, 48, Graphics.width - 36, 'center');
  };

  Scene_IkemenWait.prototype.update = function() {
    Scene_Base.prototype.update.call(this);
    if (pendingResult) this.onBridgeResult();
  };

  Scene_IkemenWait.prototype.onBridgeResult = function() {
    if (!pendingResult || !this.isActive()) return;
    const result = pendingResult;
    pendingResult = null;
    waitScene = null;
    this.applyResult(result);
    if (CONFIG.testTroopId > 0 && CONFIG.playerAiLevel > 0) {
      setTimeout(() => {
        console.log('[IkemenBridge] test finished');
        SceneManager.exit();
      }, 1500);
    }
  };

  Scene_IkemenWait.prototype.applyResult = function(result) {
    const lifeRatio = bridge ? bridge.lifeRatio : null;
    bridge = null;
    if (typeof nw !== 'undefined' && nw.Window && nw.Window.get()) nw.Window.get().focus();
    if (result.kind === 'fallback') {
      // Ikemen could not produce a result: play the battle in MZ instead.
      if (result.error) $gameMessage.add(result.error);
      SceneManager.goto(Scene_Battle);
      return;
    }
    if (result.kind === 'escape') {
      $gameParty.removeBattleStates();
      $gameParty.performEscape();
      BattleManager._escaped = true;
      BattleManager.replayBgmAndBgs();
      BattleManager.endBattle(1);
      SceneManager.goto(Scene_Map);
      return;
    }
    const leader = $gameParty.leader();
    if (result.kind === 'victory') {
      const parsed = result.parsed;
      if (leader && lifeRatio !== null) leader.setHp(Math.max(1, Math.round(lifeRatio * leader.mhp)));
      else if (leader && parsed && parsed.life !== null) leader.setHp(Math.max(1, Math.round((parsed.life / Math.max(1, parsed.lifeMax || 1000)) * leader.mhp)));
      $gameParty.removeBattleStates();
      $gameParty.performVictory();
      BattleManager.playVictoryMe();
      BattleManager.replayBgmAndBgs();
      BattleManager.makeRewards();
      BattleManager.gainRewards();
      $gameMessage.add(TextManager.victory.format($gameParty.name()));
      BattleManager.endBattle(0);
      SceneManager.goto(Scene_Map);
      return;
    }
    // defeat
    if (leader) leader.setHp(0);
    BattleManager.playDefeatMe();
    if (BattleManager._canLose) {
      BattleManager.replayBgmAndBgs();
      $gameParty.reviveBattleMembers();
      BattleManager.endBattle(2);
      SceneManager.goto(Scene_Map);
    } else {
      AudioManager.stopBgm();
      BattleManager.endBattle(2);
      SceneManager.goto(Scene_Gameover);
    }
  };

  /* ------------------------------- hooks --------------------------------- */

  const _SceneManager_push = SceneManager.push;
  SceneManager.push = function(sceneClass) {
    if (sceneClass === Scene_Battle && !running && ikemenAvailable()) {
      startIkemenBattle();
      return;
    }
    _SceneManager_push.call(this, sceneClass);
  };

  const _Scene_IkemenWait_start = Scene_IkemenWait.prototype.start;
  Scene_IkemenWait.prototype.start = function() {
    _Scene_IkemenWait_start.call(this);
    waitScene = this;
    if (pendingResult) this.onBridgeResult();
  };

  /* Test hook: start a troop automatically once the first map is up. */
  if (CONFIG.testTroopId > 0) {
    const _Scene_Map_start = Scene_Map.prototype.start;
    let started = false;
    Scene_Map.prototype.start = function() {
      _Scene_Map_start.call(this);
      if (started) return;
      started = true;
      if (CONFIG.testTroopId > 0) console.log('[IkemenBridge] map started; scheduling test troop');
      setTimeout(() => {
        BattleManager.setup(CONFIG.testTroopId, false, false);
        SceneManager.push(Scene_Battle);
      }, 800);
      if (CONFIG.playerAiLevel > 0) {
        setTimeout(() => {
          console.log('[IkemenBridge] test finished');
          SceneManager.exit();
        }, 300000);
      }
    };
  }
})();
