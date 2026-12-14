/* The shipped Cadence demo adventure.

   The demo is data: seven maps of events pointing at troops, items, switches and
   other maps by number. Nothing type-checks those numbers, and a typo is only
   discovered by walking there in the game - or by this test. It validates every
   cross-reference, then does a coarse reachability pass (transfers included) so
   a door to nowhere fails here instead of in a playthrough. */

import { describe, expect, it } from 'vitest';
import { createDemoProject } from '../src/data/factory';
import { Command, Condition, GameMap, MapEvent, Project } from '../src/data/types';

const project = createDemoProject('Cadence Test');

const mapIds = new Set(project.maps.map((map) => map.id));
const troopIds = new Set(project.troops.map((troop) => troop.id));
const enemyIds = new Set(project.enemies.map((enemy) => enemy.id));
const fighterIds = new Set(project.fighters.map((fighter) => fighter.id));
const itemIds = new Set(project.items.map((item) => item.id));
const weaponIds = new Set(project.weapons.map((weapon) => weapon.id));
const armorIds = new Set(project.armors.map((armor) => armor.id));
const stateIds = new Set(project.states.map((state) => state.id));
const actorIds = new Set(project.actors.map((actor) => actor.id));
const switchIds = new Set(project.switches.map((entry) => entry.id));
const variableIds = new Set(project.variables.map((entry) => entry.id));
const assetIds = new Set(project.assets.map((asset) => asset.id));
const commonEventIds = new Set(project.commonEvents.map((event) => event.id));

function walkCondition(condition: Condition, where: string): void {
  if (condition.kind === 'switch') expect(switchIds.has(condition.id), `${where}: unknown switch ${condition.id}`).toBe(true);
  if (condition.kind === 'variable') {
    expect(variableIds.has(condition.id), `${where}: unknown variable ${condition.id}`).toBe(true);
    if (condition.operand === 'variable' && condition.varId !== undefined) {
      expect(variableIds.has(condition.varId), `${where}: unknown variable ${condition.varId}`).toBe(true);
    }
  }
  if (condition.kind === 'actor') expect(actorIds.has(condition.id), `${where}: unknown actor ${condition.id}`).toBe(true);
  if (condition.kind === 'item') {
    const ids = condition.itemType === 'item' ? itemIds : condition.itemType === 'weapon' ? weaponIds : armorIds;
    expect(ids.has(condition.id), `${where}: unknown ${condition.itemType} ${condition.id}`).toBe(true);
  }
}

function walkCommands(commands: Command[], where: string, visitExtra?: (command: Command) => void): void {
  for (const command of commands) {
    visitExtra?.(command);
    switch (command.type) {
      case 'choices':
        for (const option of command.options) walkCommands(option.commands, `${where} choice "${option.text}"`, visitExtra);
        break;
      case 'conditional':
        walkCondition(command.condition, where);
        walkCommands(command.then, where, visitExtra);
        walkCommands(command.else, where, visitExtra);
        break;
      case 'switch':
        expect(switchIds.has(command.id), `${where}: unknown switch ${command.id}`).toBe(true);
        break;
      case 'variable':
        expect(variableIds.has(command.id), `${where}: unknown variable ${command.id}`).toBe(true);
        if (command.operandKind === 'variable' && command.varId !== undefined) {
          expect(variableIds.has(command.varId), `${where}: unknown variable ${command.varId}`).toBe(true);
        }
        break;
      case 'battle':
        expect(troopIds.has(command.troopId), `${where}: unknown troop ${command.troopId}`).toBe(true);
        walkCommands(command.victory, where, visitExtra);
        walkCommands(command.defeat, where, visitExtra);
        walkCommands(command.escape, where, visitExtra);
        break;
      case 'shop':
        for (const good of command.goods) {
          const ids = good.kind === 'item' ? itemIds : good.kind === 'weapon' ? weaponIds : armorIds;
          expect(ids.has(good.id), `${where}: shop sells unknown ${good.kind} ${good.id}`).toBe(true);
        }
        break;
      case 'changeItem': {
        const ids = command.kind === 'item' ? itemIds : command.kind === 'weapon' ? weaponIds : armorIds;
        expect(ids.has(command.id), `${where}: unknown ${command.kind} ${command.id}`).toBe(true);
        break;
      }
      case 'changeActorStat':
        if (command.actorId) expect(actorIds.has(command.actorId), `${where}: unknown actor ${command.actorId}`).toBe(true);
        break;
      case 'partyMember':
        expect(actorIds.has(command.actorId), `${where}: unknown actor ${command.actorId}`).toBe(true);
        break;
      case 'recoverAll':
        if (command.actorId) expect(actorIds.has(command.actorId), `${where}: unknown actor ${command.actorId}`).toBe(true);
        break;
      case 'changeState':
        expect(actorIds.has(command.actorId), `${where}: unknown actor ${command.actorId}`).toBe(true);
        expect(stateIds.has(command.stateId), `${where}: unknown state ${command.stateId}`).toBe(true);
        break;
      case 'loop':
        walkCommands(command.commands, where, visitExtra);
        if (command.breakCondition) walkCondition(command.breakCondition, where);
        break;
      case 'callCommon':
        expect(commonEventIds.has(command.id), `${where}: unknown common event ${command.id}`).toBe(true);
        break;
      case 'showPicture':
        expect(assetIds.has(command.assetId), `${where}: unknown asset ${command.assetId}`).toBe(true);
        break;
      default:
        break;
    }
  }
}

describe('Cadence demo adventure', () => {
  it('every map event references things that exist', () => {
    for (const map of project.maps) {
      for (const event of map.events) {
        const where = `${map.name} / ${event.name}`;
        for (const page of event.pages) {
          if (page.graphic.type === 'fighter') {
            expect(fighterIds.has(page.graphic.fighterId ?? ''), `${where}: unknown fighter graphic`).toBe(true);
          }
          if (page.graphic.type === 'asset') {
            expect(assetIds.has(page.graphic.assetId ?? ''), `${where}: unknown asset graphic`).toBe(true);
          }
          if (page.conditions.switch1) expect(switchIds.has(page.conditions.switch1.id), `${where}: unknown switch`).toBe(true);
          if (page.conditions.switch2) expect(switchIds.has(page.conditions.switch2.id), `${where}: unknown switch`).toBe(true);
          if (page.conditions.variable) expect(variableIds.has(page.conditions.variable.id), `${where}: unknown variable`).toBe(true);
          walkCommands(page.commands, where, (command) => {
            if (command.type !== 'transfer') return;
            const target = project.maps.find((entry) => entry.id === command.mapId);
            expect(target, `${where}: transfer to missing map ${command.mapId}`).toBeTruthy();
            if (!target) return;
            expect(command.x >= 0 && command.x < target.width, `${where}: transfer x ${command.x} outside ${target.name}`).toBe(true);
            expect(command.y >= 0 && command.y < target.height, `${where}: transfer y ${command.y} outside ${target.name}`).toBe(true);
            expect(isPassable(target, command.x, command.y), `${where}: transfer lands on an impassable tile in ${target.name} (${command.x},${command.y})`).toBe(true);
          });
        }
      }
    }
  });

  it('the database cross-references hold', () => {
    for (const enemy of project.enemies) {
      expect(fighterIds.has(enemy.fighterId), `${enemy.name} has no fighter`).toBe(true);
      if (enemy.stageId) expect(project.stages.some((stage) => stage.id === enemy.stageId)).toBe(true);
    }
    for (const troop of project.troops) {
      expect(troop.members.length, `${troop.name} has no members`).toBeGreaterThan(0);
      for (const member of troop.members) expect(enemyIds.has(member.enemyId), `${troop.name} -> enemy ${member.enemyId}`).toBe(true);
    }
    for (const actor of project.actors) {
      expect(fighterIds.has(actor.fighterId), `${actor.name} has no fighter`).toBe(true);
    }
    for (const map of project.maps) {
      for (const encounter of map.encounters) expect(troopIds.has(encounter.troopId), `${map.name} -> troop ${encounter.troopId}`).toBe(true);
    }
  });

  it('the whole Cadence road is reachable from the start', () => {
    const reachable = reachableTiles(project);
    for (const map of project.maps) {
      expect([...reachable].some((key) => key.startsWith(`${map.id}:`)), `map ${map.name} is unreachable`).toBe(true);
    }
    // Every trial keeper can actually be reached and fought.
    for (const [mapId, eventName] of [[3, 'Skyshrike Harpy'], [4, 'Bog Mireling'], [5, 'Stone Ogre'], [6, 'Shield Acolyte'], [7, 'Garrick']] as const) {
      const map = project.maps.find((entry) => entry.id === mapId)!;
      const event = map.events.find((entry) => entry.name === eventName);
      expect(event, `${eventName} is missing from ${map.name}`).toBeTruthy();
      if (!event) continue;
      const nearby = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]
        .some(([dx, dy]) => reachable.has(`${mapId}:${event.x + dx}:${event.y + dy}`));
      expect(nearby, `${eventName} cannot be reached from the start`).toBe(true);
    }
  });

  it('starts on a walkable tile in Hearthmere', () => {
    const start = project.maps.find((map) => map.id === project.system.startMapId);
    expect(start?.name).toBe('Hearthmere');
    expect(isPassable(start!, project.system.startX, project.system.startY)).toBe(true);
  });
});

/* ----------------------------- reachability ----------------------------- */

function isPassable(map: GameMap, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return false;
  const tileset = project.tilesets.find((entry) => entry.id === map.tilesetId);
  for (let layer = map.layers.length - 1; layer >= 0; layer--) {
    const value = map.layers[layer]?.[y]?.[x] ?? 0;
    if (!value) continue;
    const flag = tileset?.flags[value - 1];
    return flag ? flag.passable : true;
  }
  return true;
}

function eventTransfers(event: MapEvent): { mapId: number; x: number; y: number }[] {
  const found: { mapId: number; x: number; y: number }[] = [];
  const visit = (commands: Command[]): void => {
    for (const command of commands) {
      if (command.type === 'transfer') found.push({ mapId: command.mapId, x: command.x, y: command.y });
      else if (command.type === 'choices') command.options.forEach((option) => visit(option.commands));
      else if (command.type === 'conditional') { visit(command.then); visit(command.else); }
      else if (command.type === 'battle') { visit(command.victory); visit(command.defeat); visit(command.escape); }
      else if (command.type === 'loop') visit(command.commands);
    }
  };
  for (const page of event.pages) visit(page.commands);
  return found;
}

/**
 * Coarse flood fill over (map, tile) pairs. Events never block: a trial can be
 * beaten and a gate is walk-through, so treating them as walls would only
 * produce false negatives. A transfer is an edge from the event's own tile and
 * from every tile beside it, which covers both touch and action triggers.
 */
function reachableTiles(project: Project): Set<string> {
  const start = `${project.system.startMapId}:${project.system.startX}:${project.system.startY}`;
  const seen = new Set<string>([start]);
  const queue = [start];
  const edges = new Map<string, { mapId: number; x: number; y: number }[]>();
  for (const map of project.maps) {
    for (const event of map.events) {
      const targets = eventTransfers(event);
      if (targets.length === 0) continue;
      const spots = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];
      for (const [dx, dy] of spots) {
        const key = `${map.id}:${event.x + dx}:${event.y + dy}`;
        edges.set(key, [...(edges.get(key) ?? []), ...targets]);
      }
    }
  }
  while (queue.length) {
    const key = queue.pop()!;
    const [mapId, x, y] = key.split(':').map(Number);
    const map = project.maps.find((entry) => entry.id === mapId);
    if (!map) continue;
    const visit = (nextKey: string): void => {
      if (seen.has(nextKey)) return;
      seen.add(nextKey);
      queue.push(nextKey);
    };
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (isPassable(map, nx, ny)) visit(`${mapId}:${nx}:${ny}`);
    }
    for (const target of edges.get(key) ?? []) {
      const targetMap = project.maps.find((entry) => entry.id === target.mapId);
      if (targetMap && isPassable(targetMap, target.x, target.y)) visit(`${target.mapId}:${target.x}:${target.y}`);
    }
  }
  return seen;
}
