/* =========================================================================
   Event command interpreter. Executes the nested command AST with labels,
   jumps, loops, common-event calls, messages, shops, transfers and battles.
   Presentation is delegated to a host so the interpreter is testable.
   ========================================================================= */

import {
  ChoiceOption, Command, Condition, Effect, GameMap, MoveCommand, Project, ShopGood,
} from '../data/types';
import { evalNumericExpression } from '../util';
import { GameSession } from './state';

export type BattleOutcome = 'victory' | 'defeat' | 'escape';

export interface BattleRequest {
  troopId: number;
  stageId?: string;
  canEscape: boolean;
  canLose: boolean;
}

export interface EventHost {
  showText(command: Extract<Command, { type: 'text' }>): Promise<void>;
  showChoices(prompt: string, options: ChoiceOption[], cancelOption: number, speaker: string): Promise<number>;
  transfer(mapId: number, x: number, y: number, direction: 2 | 4 | 6 | 8, fade: boolean): Promise<void>;
  battle(request: BattleRequest): Promise<BattleOutcome>;
  shop(goods: ShopGood[], purchaseOnly: boolean): Promise<void>;
  openMenu(): Promise<void>;
  saveScreen(): Promise<void>;
  gameOver(): Promise<void>;
  flash(color: 'white' | 'black' | 'red' | 'gold', duration: number): Promise<void>;
  shake(power: number, duration: number): Promise<void>;
  showPicture(pictureId: number, assetId: string, x: number, y: number, scale: number, opacity: number): void;
  erasePicture(pictureId: number): void;
  waitFrames(frames: number): Promise<void>;
  waitForInput(key: 'confirm' | 'cancel' | 'any'): Promise<void>;
  playBgm(name: string, volume: number, loop: boolean): void;
  playSe(name: string, volume: number): void;
  stopBgm(): void;
  moveRoute(eventId: number, route: MoveCommand[], wait: boolean): Promise<void>;
  eraseEvent(eventId: number): void;
}

interface InterpreterContext {
  mapId: number;
  eventId: number;
}

class BreakSignal {}
class StopSignal {}
class JumpSignal {
  constructor(public name: string) {}
}

export class EventInterpreter {
  private project: Project;
  private session: GameSession;
  private host: EventHost;
  private context: InterpreterContext;
  private depth = 0;
  private stopped = false;

  constructor(project: Project, session: GameSession, host: EventHost, context: InterpreterContext) {
    this.project = project;
    this.session = session;
    this.host = host;
    this.context = context;
  }

  stop(): void {
    this.stopped = true;
  }

  async run(commands: Command[]): Promise<void> {
    try {
      await this.runList(commands);
    } catch (error) {
      if (error instanceof StopSignal || error instanceof BreakSignal || error instanceof JumpSignal) return;
      throw error;
    }
  }

  /* ------------------------------- execution ------------------------------ */

  private async runList(commands: Command[]): Promise<void> {
    const labels = new Map<string, number>();
    commands.forEach((command, index) => {
      if (command.type === 'label') labels.set(command.name, index);
    });
    let index = 0;
    while (index < commands.length) {
      if (this.stopped) return;
      const command = commands[index];
      try {
        await this.execute(command);
        index++;
      } catch (error) {
        if (error instanceof JumpSignal && labels.has(error.name)) {
          index = labels.get(error.name)!;
          continue;
        }
        throw error;
      }
    }
  }

  private async execute(command: Command): Promise<void> {
    switch (command.type) {
      case 'text': {
        const text: Extract<Command, { type: 'text' }> = {
          ...command,
          text: this.interpolate(command.text),
          speaker: this.interpolate(command.speaker),
        };
        await this.host.showText(text);
        break;
      }
      case 'choices': {
        const options = command.options.map((option) => ({
          ...option,
          text: this.interpolate(option.text),
        }));
        const index = await this.host.showChoices(this.interpolate(command.prompt), options, command.cancelOption, '');
        const chosen = options[index];
        if (chosen) await this.runList(chosen.commands);
        break;
      }
      case 'conditional': {
        if (this.evaluate(command.condition)) await this.runList(command.then);
        else await this.runList(command.else);
        break;
      }
      case 'switch':
        this.session.setSwitch(command.id, command.value);
        break;
      case 'variable': {
        let operand = command.value;
        if (command.operandKind === 'variable') {
          operand = this.session.variableValue(command.varId ?? command.id);
        } else if (command.operandKind === 'random') {
          const min = command.min ?? 0;
          const max = command.max ?? command.value;
          operand = min + Math.floor(Math.random() * (Math.max(min, max) - min + 1));
        }
        const current = this.session.variableValue(command.id);
        let next = current;
        switch (command.operation) {
          case 'set': next = operand; break;
          case 'add': next = current + operand; break;
          case 'sub': next = current - operand; break;
          case 'mul': next = current * operand; break;
          case 'div': next = operand === 0 ? current : current / operand; break;
          case 'mod': next = operand === 0 ? current : current % operand; break;
        }
        this.session.setVariable(command.id, next);
        break;
      }
      case 'selfSwitch':
        this.session.setSelfSwitch(this.context.mapId, this.context.eventId, command.letter, command.value);
        break;
      case 'transfer':
        await this.host.transfer(command.mapId, command.x, command.y, command.direction, command.fade);
        break;
      case 'moveRoute':
        await this.host.moveRoute(command.eventId, command.route, command.wait);
        break;
      case 'wait':
        await this.host.waitFrames(Math.max(0, command.frames));
        break;
      case 'playBgm':
        this.host.playBgm(command.name, command.volume, command.loop);
        break;
      case 'playSe':
        this.host.playSe(command.name, command.volume);
        break;
      case 'stopBgm':
        this.host.stopBgm();
        break;
      case 'battle': {
        const outcome = await this.host.battle({
          troopId: command.troopId,
          stageId: command.stageId,
          canEscape: command.canEscape,
          canLose: command.canLose,
        });
        if (outcome === 'victory') await this.runList(command.victory);
        else if (outcome === 'escape') await this.runList(command.escape);
        else {
          await this.runList(command.defeat);
          if (!command.canLose) throw new StopSignal();
        }
        break;
      }
      case 'shop':
        await this.host.shop(command.goods, command.purchaseOnly);
        break;
      case 'changeGold': {
        const delta = command.operation === 'add' ? command.amount : -command.amount;
        this.session.gold = Math.max(0, this.session.gold + delta);
        break;
      }
      case 'partyMember':
        this.session.setPartyMember(command.actorId, command.operation === 'add');
        break;
      case 'changeItem':
        this.session.addItem(command.kind, command.id, command.operation === 'add' ? command.amount : -command.amount);
        break;
      case 'changeActorStat':
        this.changeActorStat(command);
        break;
      case 'recoverAll': {
        const actorId = command.actorId || this.session.leader()?.actorId;
        if (actorId) this.session.recoverAll(actorId);
        break;
      }
      case 'changeState': {
        const entry = this.session.entryOf(command.actorId);
        if (entry) {
          if (command.operation === 'add' && !entry.states.some((state) => state.stateId === command.stateId)) {
            const def = this.project.states.find((state) => state.id === command.stateId);
            entry.states.push({ stateId: command.stateId, turns: def?.duration ?? 3 });
          } else if (command.operation === 'remove') {
            entry.states = entry.states.filter((state) => state.stateId !== command.stateId);
          }
        }
        break;
      }
      case 'comment':
        break;
      case 'loop': {
        let iterations = 0;
        while (iterations++ < 100000) {
          if (command.breakCondition && this.evaluate(command.breakCondition)) break;
          try {
            await this.runList(command.commands);
          } catch (error) {
            if (error instanceof BreakSignal) break;
            throw error;
          }
          await this.host.waitFrames(1);
        }
        break;
      }
      case 'break':
        throw new BreakSignal();
      case 'label':
        break;
      case 'jump':
        throw new JumpSignal(command.name);
      case 'callCommon': {
        const common = this.project.commonEvents.find((event) => event.id === command.id);
        if (!common) break;
        if (this.depth >= 12) break;
        this.depth++;
        try {
          await this.runList(common.commands);
        } finally {
          this.depth--;
        }
        break;
      }
      case 'showPicture':
        this.host.showPicture(command.pictureId, command.assetId, command.x, command.y, command.scale, command.opacity);
        break;
      case 'erasePicture':
        this.host.erasePicture(command.pictureId);
        break;
      case 'flashScreen':
        await this.host.flash(command.color, command.duration);
        break;
      case 'shakeScreen':
        await this.host.shake(command.power, command.duration);
        break;
      case 'openMenu':
        await this.host.openMenu();
        break;
      case 'saveScreen':
        await this.host.saveScreen();
        break;
      case 'gameOver':
        await this.host.gameOver();
        throw new StopSignal();
      case 'eraseEvent':
        this.host.eraseEvent(this.context.eventId);
        break;
      case 'waitForInput':
        await this.host.waitForInput(command.key);
        break;
      case 'script':
        this.runScript(command.code);
        break;
    }
  }

  private changeActorStat(command: Extract<Command, { type: 'changeActorStat' }>): void {
    if (command.stat === 'gold') {
      if (command.operation === 'add') this.session.gold = Math.max(0, this.session.gold + command.amount);
      else if (command.operation === 'sub') this.session.gold = Math.max(0, this.session.gold - command.amount);
      else this.session.gold = Math.max(0, command.amount);
      return;
    }
    const actorId = command.actorId || this.session.leader()?.actorId;
    if (!actorId) return;
    const entry = this.session.entryOf(actorId);
    const actor = this.session.actorOf(actorId);
    if (!entry || !actor) return;
    switch (command.stat) {
      case 'level': {
        const value = command.operation === 'add' ? entry.level + command.amount
          : command.operation === 'sub' ? entry.level - command.amount : command.amount;
        entry.level = Math.max(1, Math.min(actor.maxLevel, Math.round(value)));
        this.session.recoverAll(actorId);
        break;
      }
      case 'exp': {
        if (command.operation === 'add') this.session.awardExp(command.amount);
        else if (command.operation === 'sub') entry.exp = Math.max(0, entry.exp - command.amount);
        else entry.exp = Math.max(0, command.amount);
        break;
      }
      case 'hp':
      case 'mp':
      case 'tp': {
        const max = command.stat === 'hp' ? this.session.maxHp(actorId)
          : command.stat === 'mp' ? this.session.maxMp(actorId) : 100;
        const current = entry[command.stat];
        const value = command.operation === 'add' ? current + command.amount
          : command.operation === 'sub' ? current - command.amount : command.amount;
        entry[command.stat] = Math.max(0, Math.min(max, Math.round(value)));
        break;
      }
    }
  }

  /* ------------------------------ conditions ------------------------------ */

  evaluate(condition: Condition): boolean {
    switch (condition.kind) {
      case 'switch':
        return this.session.switchValue(condition.id) === condition.value;
      case 'variable': {
        const left = this.session.variableValue(condition.id);
        const right = condition.operand === 'variable'
          ? this.session.variableValue(condition.varId ?? condition.id)
          : condition.value;
        switch (condition.op) {
          case '==': return left === right;
          case '!=': return left !== right;
          case '>': return left > right;
          case '>=': return left >= right;
          case '<': return left < right;
          case '<=': return left <= right;
          default: return false;
        }
      }
      case 'selfSwitch':
        return this.session.selfSwitch(this.context.mapId, this.context.eventId, condition.letter) === condition.value;
      case 'actor': {
        const inParty = this.session.party.some((entry) => entry.actorId === condition.id);
        return inParty === condition.inParty;
      }
      case 'item': {
        const has = this.session.countItem(condition.itemType, condition.id) > 0;
        return has === condition.has;
      }
      case 'gold': {
        const gold = this.session.gold;
        switch (condition.op) {
          case '>': return gold > condition.value;
          case '>=': return gold >= condition.value;
          case '<': return gold < condition.value;
          case '<=': return gold <= condition.value;
          case '==': return gold === condition.value;
          default: return false;
        }
      }
      case 'script':
        return this.evalScriptNumber(condition.code) !== 0;
      default:
        return false;
    }
  }

  /* ------------------------------ utilities ------------------------------- */

  private interpolate(text: string): string {
    if (!text) return '';
    let output = text;
    output = output.replace(/\\v\[(\d+)\]/gi, (_, id: string) => String(this.session.variableValue(Number(id))));
    output = output.replace(/\\n\[(\d+)\]/gi, (_, id: string) => this.session.actorOf(Number(id))?.name ?? '');
    output = output.replace(/\\g/gi, this.project.system.currency);
    output = output.replace(/\\[cCsS]\d+/g, '');
    output = output.replace(/\\[{}|!.]/g, '');
    output = output.replace(/\\\\/g, '\\');
    return output;
  }

  private evalScriptNumber(code: string): number {
    try {
      return evalNumericExpression(code, (id) => this.session.variableValue(id), {
        gold: this.session.gold,
        steps: this.session.encounters,
        time: this.session.playtime,
      });
    } catch {
      return 0;
    }
  }

  private runScript(code: string): void {
    try {
      const game = {
        variable: (id: number) => this.session.variableValue(id),
        setVariable: (id: number, value: number) => this.session.setVariable(id, value),
        switch: (id: number) => this.session.switchValue(id),
        setSwitch: (id: number, value: boolean) => this.session.setSwitch(id, value),
        addGold: (amount: number) => { this.session.gold = Math.max(0, this.session.gold + amount); },
        addItem: (kind: 'item' | 'weapon' | 'armor', id: number, amount = 1) => this.session.addItem(kind, id, amount),
        heal: () => this.session.recoverAllMembers(),
      };
      // Project scripts are authored content in a local desktop game; they
      // intentionally have access to the session and project.
      const fn = new Function('game', 'session', 'project', `"use strict";\n${code}`);
      fn(game, this.session, this.project);
    } catch (error) {
      console.warn('Event script failed:', error);
    }
  }

  /* ------------------------------- accessors ------------------------------ */

  get map(): GameMap | undefined {
    return this.project.maps.find((map) => map.id === this.context.mapId);
  }
}

export { BreakSignal, StopSignal, JumpSignal };
