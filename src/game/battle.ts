/* =========================================================================
   RPG battles as sequential fighting-game duels. A troop's members are
   fought one at a time; between duels the player can use items and skills
   from a preparation screen. Runs the full FightEngine and renderer.
   ========================================================================= */

import {
  Enemy, Fighter, FightStage, Project, Skill, Troop,
} from '../data/types';
import { DEFAULT_FLOOR_LINE, DEFAULT_STAGE_ZOOM, getBuiltinStage } from '../data/art';
import { createNativeFighter } from '../fight/nativeArt';
import { FightEngine } from '../fight/engine';
import { FightRenderer, preloadFighterImages } from '../fight/render';
import { FightKeyboard, P1_CONTROLS } from '../fight/input';
import { FightAudio } from '../fight/audio';
import { button, h, icon, iconButton } from '../ui';
import { GameAudio } from './audio';
import { BattleOutcome } from './interpreter';
import { GameSession } from './state';
import { applyClass } from '../data/classMoves';
import { resolveCadenceSettings } from '../cadencev6/settings';

export interface BattleHost {
  project: Project;
  session: GameSession;
  audio: GameAudio;
  toast(text: string): void;
  onOpen?(): void;
  onClose?(): void;
}

interface BattleBuff {
  stat: 'atk' | 'def' | 'mat' | 'mdf';
  amount: number;
  duels: number;
}

const DUEL_STEP = 1 / 60;

/** A duel step before the input layer is ready (or after it is torn down). */
const EMPTY_INPUT = { up: false, down: false, left: false, right: false, buttons: [] };

export class BattleSession {
  private host: BattleHost;
  private project: Project;
  private session: GameSession;
  private audio: GameAudio;
  private troop: Troop;
  private options: { stageId?: string; canEscape: boolean; canLose: boolean };
  private overlay: HTMLElement;
  private canvas: HTMLCanvasElement;
  private renderer: FightRenderer;
  private fightAudio = new FightAudio();
  private keyboard: FightKeyboard | null = null;
  private engine: FightEngine | null = null;
  private opponents: Enemy[] = [];
  private opponentIndex = 0;
  private actorId = 0;
  private lifeFraction = 1;
  private buffs: BattleBuff[] = [];
  private pendingDamage = 0;
  private raf = 0;
  private duelActive = false;
  private paused = false;
  private retreatRequested = false;
  private duelResolve: ((result: 'win' | 'lose' | 'escape') => void) | null = null;
  private previousTime = 0;
  private accumulated = 0;
  private topStatus: HTMLElement;
  private hint: HTMLElement;
  private pauseVeil: HTMLElement | null = null;
  private stage: FightStage;
  private battleBgm: string;
  private onKey = (event: KeyboardEvent): void => {
    if (!this.duelActive) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.togglePause();
    }
  };
  private disposed = false;

  constructor(host: BattleHost, troop: Troop, options: { stageId?: string; canEscape: boolean; canLose: boolean }) {
    this.host = host;
    this.project = host.project;
    this.session = host.session;
    this.audio = host.audio;
    this.troop = troop;
    this.options = options;
    this.opponents = troop.members
      .map((member) => this.project.enemies.find((enemy) => enemy.id === member.enemyId))
      .filter((enemy): enemy is Enemy => Boolean(enemy));
    if (this.opponents.length === 0) {
      const fallback = this.project.enemies[0];
      if (fallback) this.opponents = [fallback];
    }
    this.stage = this.resolveStage();
    this.battleBgm = troop.bgm || this.project.system.battleBgm || 'battle';
    this.canvas = h('canvas');
    const cadence = this.project.system.cadence
      ? resolveCadenceSettings(this.project.system.cadence) : undefined;
    this.renderer = new FightRenderer(this.canvas, cadence);
    this.fightAudio.configure(cadence);
    this.topStatus = h('div', { class: 'battle-status' });
    this.hint = h('div', { class: 'fight-overlay-bottom' },
      h('span', { text: P1_CONTROLS }),
    );
    this.overlay = h('div', { class: 'fight-fullscreen battle-fullscreen' });
    this.overlay.append(this.canvas, this.buildTopBar(), this.hint);
  }

  /* -------------------------------- lifecycle ----------------------------- */

  async run(): Promise<BattleOutcome> {
    this.host.onOpen?.();
    this.audio.playMusic(this.battleBgm);
    this.fightAudio.resume();
    document.body.append(this.overlay);
    window.addEventListener('keydown', this.onKey);

    const alive = this.session.party.find((entry) => entry.hp > 0);
    if (!alive) {
      this.showStaticResult('DEFEAT', 'There is no one left standing.', []);
      await this.waitForContinue();
      return this.finish('defeat');
    }
    this.actorId = alive.actorId;
    const maxHp = this.session.maxHp(alive.actorId);
    this.lifeFraction = Math.max(0.08, Math.min(1, alive.hp / Math.max(1, maxHp)));

    if (this.opponents.length === 0) {
      this.showStaticResult('VICTORY', this.troop.victoryText ?? 'The path is clear.', []);
      await this.waitForContinue();
      return this.finish('victory');
    }

    while (this.opponentIndex < this.opponents.length) {
      const choice = await this.prepareDuel();
      if (choice === 'escape') return this.finish('escape');
      if (choice === 'defeat') return this.finish('defeat');
      const result = await this.runDuel();
      if (result === 'escape') {
        this.showStaticResult('ESCAPED', 'You slip away from the fight.', []);
        await this.waitForContinue();
        return this.finish('escape');
      }
      if (result === 'lose') {
        const text = this.troop.defeatText ?? 'The world goes dark…';
        this.showStaticResult('DEFEAT', text, []);
        await this.waitForContinue();
        return this.finish('defeat');
      }
      this.opponentIndex++;
      this.pendingDamage = 0;
      for (const buff of this.buffs) buff.duels--;
      this.buffs = this.buffs.filter((buff) => buff.duels > 0);
      if (this.opponentIndex < this.opponents.length) {
        this.lifeFraction = Math.min(1, this.lifeFraction + 0.18);
        const entry = this.session.entryOf(this.actorId);
        if (entry) entry.hp = Math.max(1, Math.round(this.lifeFraction * this.session.maxHp(this.actorId)));
      }
    }

    const summary = this.awardRewards();
    this.audio.playMusic(this.project.system.victoryBgm || 'victory');
    this.audio.playSe('victory');
    this.showStaticResult('VICTORY', this.troop.victoryText ?? 'The battle is won.', summary);
    await this.waitForContinue();
    return this.finish('victory');
  }

  private finish(outcome: BattleOutcome): BattleOutcome {
    if (this.disposed) return outcome;
    this.disposed = true;
    this.duelActive = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.keyboard?.detach();
    window.removeEventListener('keydown', this.onKey);
    this.pauseVeil?.remove();
    this.overlay.remove();
    this.fightAudio.enabled = false;
    this.audio.stopMusic();
    this.host.onClose?.();
    return outcome;
  }

  /* --------------------------------- stages ------------------------------- */

  private resolveStage(): FightStage {
    const id = this.options.stageId
      ?? this.troop.stageId
      ?? this.session.map?.battleStageId
      ?? this.project.system.defaultStageId;
    const stage = this.project.stages.find((entry) => entry.id === id)
      ?? this.project.stages.find((entry) => entry.id === this.session.map?.battleStageId)
      ?? this.project.stages[0];
    if (stage) return stage;
    const built = getBuiltinStage('verdant');
    return {
      id: 'fallback_stage', name: 'Verdant Cliffs', author: 'RPG Fighting Game Maker', source: 'native',
      width: built.width, floorY: built.floorY,
      floor: { src: '', line: built.floorLine ?? DEFAULT_FLOOR_LINE, thickness: 80 },
      leftBound: 16, rightBound: built.width - 16, zoom: DEFAULT_STAGE_ZOOM,
      layers: built.layers.map((layer) => ({ ...layer, frames: [{ src: layer.src, ticks: 12 }] })),
      bgm: '', warnings: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
  }

  /* --------------------------------- top bar ------------------------------ */

  private buildTopBar(): HTMLElement {
    return h('div', { class: 'fight-overlay-top battle-top' },
      h('div', { class: 'fight-overlay-names' },
        icon('sword', 15),
        h('strong', { text: this.troop.name }),
        h('span', { class: 'battle-status' }, this.topStatus),
      ),
      h('div', { class: 'inline-row' },
        h('button', { class: 'btn btn-ghost btn-sm', onClick: () => this.togglePause() }, icon('clock', 13), h('span', { text: 'Pause' })),
        iconButton('close', 'Forfeit battle', () => this.requestRetreat(true)),
      ),
    );
  }

  /* -------------------------------- preparation --------------------------- */

  private prepareDuel(): Promise<'fight' | 'escape' | 'defeat'> {
    return new Promise((resolve) => {
      const enemy = this.opponents[this.opponentIndex];
      const veil = h('div', { class: 'battle-prep-veil' });
      const body = h('div', { class: 'pause-body' });
      const panel = h('div', { class: 'pause-panel battle-prep-panel' });
      let notice = '';
      const close = (): void => { veil.remove(); };

      const actor = this.session.actorOf(this.actorId);
      const entry = this.session.entryOf(this.actorId);
      const maxHp = this.session.maxHp(this.actorId);
      const maxMp = this.session.maxMp(this.actorId);
      const enemyFighter = this.fighterFor(enemy?.fighterId);
      const playerFighter = this.fighterFor(actor?.fighterId);
      const stageName = this.stage.name;
      const buffLines = this.buffs.map((buff) => `${buff.stat.toUpperCase()} +${buff.amount}% (${buff.duels} duel${buff.duels === 1 ? '' : 's'})`);

      const render = (): void => {
        body.replaceChildren();
        const notices = [
          notice ? h('div', { class: 'menu-notice', text: notice }) : null,
          this.pendingDamage > 0 ? h('p', { class: 'field-hint', text: `The next opponent begins with ${Math.round(this.pendingDamage)}% less life.` }) : null,
          buffLines.length ? h('p', { class: 'field-hint', text: `Active: ${buffLines.join(' · ')}` }) : null,
        ].filter((node): node is HTMLDivElement | HTMLParagraphElement => node !== null);
        body.append(
          h('div', { class: 'battle-prep-head' },
            h('div', { class: 'battle-prep-actor' },
              playerFighter?.portrait ? h('img', { src: playerFighter.portrait, alt: '' }) : null,
              h('strong', { text: actor?.name ?? 'Hero' }),
              h('small', { text: `Lv ${entry?.level ?? 1} · ${entry?.hp ?? 0}/${maxHp} HP · ${entry?.mp ?? 0}/${maxMp} MP` }),
            ),
            h('div', { class: 'battle-prep-vs' },
              h('span', { text: `Duel ${this.opponentIndex + 1} / ${this.opponents.length}` }),
              h('strong', { text: 'VS' }),
              h('small', { text: stageName }),
            ),
            h('div', { class: 'battle-prep-actor' },
              enemyFighter?.portrait ? h('img', { src: enemyFighter.portrait, alt: '' }) : null,
              h('strong', { text: enemy?.name ?? 'Opponent' }),
              h('small', { text: `Lv ${enemy?.level ?? 1} · ${enemy?.description ?? ''}` }),
            ),
          ),
          ...notices,
          h('div', { class: 'battle-prep-actions' },
            button('Fight!', { icon: 'sword', variant: 'primary', onClick: () => { close(); resolve('fight'); } }),
            button('Items', { icon: 'database', variant: 'ghost', onClick: () => this.prepItems(body, render) }),
            button('Skills', { icon: 'sparkles', variant: 'ghost', onClick: () => this.prepSkills(body, render) }),
            ...(this.options.canEscape
              ? [button('Retreat', { icon: 'undo', variant: 'ghost', onClick: () => { close(); resolve('escape'); } })]
              : []),
          ),
          h('p', { class: 'field-hint', text: 'Items and skills used here happen before the duel. Offensive ones weaken the next opponent.' }),
        );
      };
      render();
      const head = h('div', { class: 'pause-head' },
        h('h2', { text: 'Battle Preparation' }),
        h('div', { class: 'inline-row' },
          h('span', { class: 'badge accent', text: `${this.troop.name}` }),
          iconButton('close', 'Retreat', () => { close(); resolve(this.options.canEscape ? 'escape' : 'fight'); }),
        ),
      );
      panel.append(head, body);
      veil.append(panel);
      this.overlay.append(veil);
    });
  }

  private prepItems(body: HTMLElement, back: () => void): void {
    body.replaceChildren();
    const items = this.project.items
      .map((item) => ({ item, count: this.session.countItem('item', item.id) }))
      .filter((entry) => entry.count > 0 && entry.item.occasion !== 'menu');
    body.append(h('div', { class: 'inline-row', style: { justifyContent: 'space-between', marginBottom: '8px' } },
      h('strong', { text: 'Battle Items' }),
      button('Back', { icon: 'chevron', variant: 'ghost', small: true, onClick: back }),
    ));
    if (items.length === 0) body.append(h('p', { class: 'menu-hint', text: 'No battle items in the pack.' }));
    for (const { item, count } of items) {
      body.append(h('button', {
        class: 'menu-row',
        on: {
          click: () => {
            const offensive = item.effects.some((effect) => (effect.type === 'hp' && effect.amount < 0) || effect.type === 'addState');
            const lines: string[] = [];
            if (offensive) {
              const percent = item.effects
                .filter((effect) => effect.type === 'hp' && effect.amount < 0)
                .reduce((sum, effect) => sum + (effect.type === 'hp' ? (effect.percent ? Math.abs(effect.amount) : Math.min(45, Math.abs(effect.amount) / 40)) : 0), 0);
              this.pendingDamage = Math.min(80, this.pendingDamage + percent);
              lines.push(`${item.name} will weaken the next opponent by ${Math.round(percent)}%.`);
            } else if (item.scope === 'allAllies') {
              for (const pair of this.session.partyMembers()) lines.push(...this.session.applyEffects(pair.actor.id, item.effects, { battle: true }));
            } else {
              lines.push(...this.session.applyEffects(this.actorId, item.effects, { battle: true }));
            }
            if (item.consumable) this.session.removeItem('item', item.id, 1);
            this.audio.playSe(offensive ? 'fire' : 'heal');
            this.host.toast(lines.slice(0, 1).join(' ') || `${item.name} used.`);
            back();
          },
        },
      },
        h('span', { class: 'party-copy' },
          h('strong', { text: `${item.name} ×${count}` }),
          h('small', { text: item.description || 'Battle item' }),
        ),
        h('span', { class: 'shop-price', text: item.occasion === 'battle' ? 'Battle' : 'Use' }),
      ));
    }
  }

  private prepSkills(body: HTMLElement, back: () => void): void {
    body.replaceChildren();
    const entry = this.session.entryOf(this.actorId);
    const skills = this.session.skillsFor(this.actorId).filter((skill) => skill.occasion !== 'menu');
    body.append(h('div', { class: 'inline-row', style: { justifyContent: 'space-between', marginBottom: '8px' } },
      h('strong', { text: `Skills · ${entry?.mp ?? 0} MP` }),
      button('Back', { icon: 'chevron', variant: 'ghost', small: true, onClick: back }),
    ));
    if (skills.length === 0) body.append(h('p', { class: 'menu-hint', text: 'No battle skills learned.' }));
    for (const skill of skills) {
      const affordable = (entry?.mp ?? 0) >= skill.mpCost;
      body.append(h('button', {
        class: `menu-row ${affordable ? '' : 'disabled'}`,
        disabled: !affordable,
        on: { click: () => this.usePrepSkill(skill, back) },
      },
        h('span', { class: 'party-copy' },
          h('strong', { text: skill.name }),
          h('small', { text: skill.description || `${skill.kind} skill` }),
        ),
        h('span', { class: 'shop-price', text: `${skill.mpCost} MP` }),
      ));
    }
  }

  private usePrepSkill(skill: Skill, back: () => void): void {
    const entry = this.session.entryOf(this.actorId);
    if (!entry || entry.mp < skill.mpCost) {
      this.host.toast('Not enough MP.');
      return;
    }
    entry.mp -= skill.mpCost;
    const offensive = skill.kind === 'damage' || skill.kind === 'special' || skill.effects.some((effect) => effect.type === 'hp' && effect.amount < 0);
    let line: string;
    if (offensive) {
      const percent = Math.min(60, Math.max(8, skill.power / 4));
      this.pendingDamage = Math.min(80, this.pendingDamage + percent);
      line = `${skill.name} will weaken the next opponent by ${Math.round(percent)}%.`;
    } else {
      const lines = this.session.applyEffects(this.actorId, skill.effects, { battle: true });
      line = lines.slice(0, 1).join(' ') || `${skill.name} was used.`;
      for (const effect of skill.effects) {
        if (effect.type === 'buff') {
          const stat = effect.stat === 'atk' || effect.stat === 'def' || effect.stat === 'mat' || effect.stat === 'mdf' ? effect.stat : 'atk';
          this.buffs.push({ stat, amount: effect.amount, duels: Math.max(1, effect.duration) });
        }
      }
    }
    this.audio.playSe(skill.animation === 'none' ? 'sparkle' : skill.animation);
    this.host.toast(line);
    back();
  }

  /* ---------------------------------- duels ------------------------------- */

  private fighterFor(fighterId: string | undefined): Fighter {
    const base = this.project.fighters.find((fighter) => fighter.id === fighterId)
      ?? this.project.fighters[0]
      ?? createNativeFighter({ id: 'battle_fallback', name: 'Fighter', displayName: 'Fighter', palette: 'azure', archetype: 'brawler' });
    return this.withActorClass(base);
  }

  /**
   * Give a fighter the mechanics of the class whose actor uses it.
   *
   * A class owns the inputs and the character owns the states, so the join has
   * to happen per duel: the same fighter record can be shared by two actors in
   * different classes, and `applyClass` returns a new record rather than
   * mutating that shared one. Enemy sides are left alone - an enemy's movelist
   * is its own, and there is no actor class to inherit there.
   */
  private withActorClass(fighter: Fighter): Fighter {
    const actor = this.project.actors.find((candidate) => candidate.fighterId === fighter.id);
    const cls = actor ? this.project.classes.find((candidate) => candidate.id === actor.classId) : undefined;
    return applyClass(fighter, cls);
  }

  /**
   * Hide commands whose unlock switch is off.
   *
   * A command is the only way into its state, so dropping it from the list is
   * a complete lock: the state -1 router stays but can never match. Used for
   * story-gated moves such as Rook's fireball; the Fight Lab ignores switches
   * on purpose, so a move can always be tested there.
   */
  private unlockedFighter(fighter: Fighter): Fighter {
    const commands = fighter.commands.filter(
      (command) => !command.requiredSwitch || this.session.switchValue(command.requiredSwitch),
    );
    if (commands.length === fighter.commands.length) return fighter;
    return { ...fighter, commands };
  }

  private runDuel(): Promise<'win' | 'lose' | 'escape'> {
    const enemy = this.opponents[this.opponentIndex];
    const actor = this.session.actorOf(this.actorId);
    const playerFighter = this.unlockedFighter(this.fighterFor(actor?.fighterId));
    const enemyFighter = this.fighterFor(enemy?.fighterId);
    const playerScales = this.session.fighterScales(this.actorId);
    const enemyScales = this.session.enemyScales(enemy.id, enemy.aiDifficulty);
    const attackBuff = 1 + this.buffs.filter((buff) => buff.stat === 'atk' || buff.stat === 'mat').reduce((sum, buff) => sum + buff.amount, 0) / 100;
    const defenceBuff = 1 + this.buffs.filter((buff) => buff.stat === 'def' || buff.stat === 'mdf').reduce((sum, buff) => sum + buff.amount, 0) / 100;
    const playerLife = Math.max(1, Math.round(playerScales.life * this.lifeFraction));
    const enemyLife = Math.max(1, Math.round(enemyScales.life * (1 - Math.min(0.8, this.pendingDamage / 100))));
    this.topStatus.textContent = `${this.opponentIndex + 1}/${this.opponents.length}`;
    this.hint.textContent = P1_CONTROLS;
    this.engine = new FightEngine({
      stage: this.stage,
      sides: [
        {
          fighter: playerFighter,
          name: actor?.name ?? playerFighter.displayName,
          ai: false,
          life: playerLife,
          attackScale: playerScales.attackScale * attackBuff,
          defenceScale: playerScales.defenceScale * defenceBuff,
        },
        {
          fighter: enemyFighter,
          name: enemy?.name ?? enemyFighter.displayName,
          ai: true,
          aiLevel: 1,
          life: enemyLife,
          attackScale: enemyScales.attackScale,
          defenceScale: enemyScales.defenceScale,
        },
      ],
      rounds: Math.max(1, this.project.system.battleRounds),
      timerSeconds: Math.max(10, this.project.system.battleTimer),
      difficulty: enemy?.aiDifficulty ?? this.project.system.fightDifficulty,
      autoStart: true,
    });
    // Warm the characters' voices during the round intro so the first hit of
    // the duel is audible; decoding is asynchronous in every browser.
    preloadFighterImages([playerFighter, enemyFighter]);
    this.fightAudio.preload([
      ...Object.values(playerFighter.sounds ?? {}).map((sample) => sample.src),
      ...Object.values(enemyFighter.sounds ?? {}).map((sample) => sample.src),
    ]);
    this.duelActive = true;
    /* Resolved here rather than at construction so a player who rebinds in the
       pause menu is honoured by the very next duel. */
    this.keyboard = FightKeyboard.forProject({
      projectId: this.project.id,
      defaults: this.project.system.bindings,
      twoPlayer: false,
    });
    this.keyboard.attach();
    this.previousTime = performance.now();
    this.accumulated = 0;
    return new Promise((resolve) => {
      this.duelResolve = resolve;
      const frame = (now: number): void => {
        if (!this.duelActive || !this.engine) return;
        const delta = Math.min(0.2, (now - this.previousTime) / 1000);
        this.previousTime = now;
        if (!this.paused) {
          this.accumulated += delta;
          let steps = 0;
          while (this.accumulated >= DUEL_STEP && steps < 6) {
            this.engine.update(this.keyboard?.getInput(0) ?? EMPTY_INPUT, null);
            for (const sound of this.engine.drainSounds()) this.fightAudio.play(sound);
            for (const sample of this.engine.drainSamples()) this.fightAudio.playSample(sample.src, sample.volume);
            this.accumulated -= DUEL_STEP;
            steps++;
          }
          this.renderer.render(this.engine, { showControls: false });
          if (this.engine.isComplete) this.finishDuel();
        }
        this.raf = requestAnimationFrame(frame);
      };
      this.raf = requestAnimationFrame(frame);
    });
  }

  private finishDuel(): void {
    const engine = this.engine;
    if (!engine || !this.duelResolve) return;
    this.duelActive = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.keyboard?.detach();
    const entry = this.session.entryOf(this.actorId);
    if (entry) {
      this.lifeFraction = Math.max(0, Math.min(1, engine.left.life / Math.max(1, engine.left.maxLife)));
      entry.hp = Math.max(0, Math.round(this.lifeFraction * this.session.maxHp(this.actorId)));
    }
    const resolve = this.duelResolve;
    this.duelResolve = null;
    this.engine = null;
    this.fightAudio.enabled = false;
    resolve(engine.result?.winner === 0 ? 'win' : 'lose');
  }

  private requestRetreat(fromButton: boolean): void {
    if (this.duelActive) {
      if (!this.options.canEscape && !fromButton) return;
      this.retreatRequested = true;
      this.paused = false;
      this.pauseVeil?.remove();
      this.pauseVeil = null;
      this.duelActive = false;
      if (this.raf) cancelAnimationFrame(this.raf);
      this.keyboard?.detach();
      const resolve = this.duelResolve;
      this.duelResolve = null;
      resolve?.('escape');
    } else {
      this.host.toast(this.options.canEscape ? 'Retreating…' : 'You cannot escape this battle.');
    }
  }

  private togglePause(): void {
    if (!this.duelActive) return;
    this.paused = !this.paused;
    if (!this.paused) {
      this.pauseVeil?.remove();
      this.pauseVeil = null;
      this.previousTime = performance.now();
      return;
    }
    const veil = h('div', { class: 'battle-pause-veil' });
    const panel = h('div', { class: 'pause-panel', style: { width: 'min(80%, 380px)' } },
      h('div', { class: 'pause-head' }, h('h2', { text: 'Paused' })),
      h('div', { class: 'pause-body' },
        h('div', { class: 'menu-list' },
          button('Resume', { icon: 'play', variant: 'primary', onClick: () => this.togglePause() }),
          button('Retreat', {
            icon: 'undo', variant: 'ghost',
            disabled: !this.options.canEscape,
            onClick: () => { this.togglePause(); this.requestRetreat(false); },
          }),
        ),
        h('p', { class: 'field-hint', text: this.options.canEscape ? 'Escape leaves the battle. Your progress in this fight is lost.' : 'This battle cannot be escaped.' }),
      ),
    );
    veil.append(panel);
    this.overlay.append(veil);
    this.pauseVeil = veil;
  }

  /* --------------------------------- results ------------------------------ */

  private awardRewards(): string[] {
    const enemies = this.opponents;
    const exp = enemies.reduce((sum, enemy) => sum + Math.max(0, enemy.exp), 0);
    const gold = enemies.reduce((sum, enemy) => sum + Math.max(0, enemy.gold), 0);
    this.session.gold += gold;
    const lines: string[] = [];
    if (exp > 0) {
      const levelUps = this.session.awardExp(exp);
      lines.push(`+${exp} ${this.project.system.terms.exp}`);
      lines.push(...levelUps);
      if (levelUps.length) this.audio.playSe('levelup');
    }
    if (gold > 0) lines.push(`+${gold} ${this.project.system.currency}`);
    for (const enemy of enemies) {
      for (const drop of enemy.drops) {
        if (Math.random() * 100 >= drop.chance) continue;
        this.session.addItem(drop.kind, drop.id, 1);
        const name = drop.kind === 'item'
          ? this.project.items.find((item) => item.id === drop.id)?.name
          : drop.kind === 'weapon'
            ? this.project.weapons.find((item) => item.id === drop.id)?.name
            : this.project.armors.find((item) => item.id === drop.id)?.name;
        lines.push(`Found ${name ?? 'an item'}.`);
      }
    }
    const entry = this.session.entryOf(this.actorId);
    if (entry) {
      entry.states = entry.states.filter((state) => {
        const def = this.project.states.find((candidate) => candidate.id === state.stateId);
        return !def?.removeOnVictory;
      });
    }
    if (lines.length === 0) lines.push('The battle is won.');
    return lines;
  }

  private showStaticResult(title: string, text: string, details: string[]): void {
    this.keyboard?.detach();
    if (this.raf) cancelAnimationFrame(this.raf);
    this.pauseVeil?.remove();
    const veil = h('div', { class: 'fight-result battle-result' });
    const hint = h('div', { class: 'battle-result-hint', text: 'Press Enter or click Continue' });
    const continueButton = button('Continue', {
      icon: 'play', variant: 'primary',
      onClick: () => { window.removeEventListener('keydown', key); veil.remove(); this.staticResolve?.(); },
    });
    const key = (event: KeyboardEvent): void => {
      if (event.key === 'Enter' || event.key === ' ' || event.key === 'z' || event.key === 'Z') {
        event.preventDefault();
        continueButton.click();
      }
    };
    window.addEventListener('keydown', key, true);
    veil.append(
      h('div', { class: `fight-result-title ${title === 'DEFEAT' ? 'defeat' : title === 'ESCAPED' ? 'escape' : ''}`, text: title }),
      h('div', { class: 'fight-result-sub', text }),
    );
    if (details.length) {
      veil.append(h('div', { class: 'battle-rewards' }, ...details.map((line) => h('div', { text: line }))));
    }
    veil.append(hint, h('div', { class: 'inline-row', style: { marginTop: '14px' } }, continueButton));
    this.overlay.append(veil);
  }

  private staticResolve: (() => void) | null = null;

  private waitForContinue(): Promise<void> {
    return new Promise((resolve) => {
      this.staticResolve = resolve;
    });
  }
}
