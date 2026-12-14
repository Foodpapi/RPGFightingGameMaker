/* The demo roster's cross-references.

   Fighters, enemies, troops and map encounters form a chain: an enemy names a
   fighter, a troop names enemies, a map names troops. Every link is a plain
   number in the data model, so a typo produces a very confusing failure at
   playtime (a duel against nothing, a random encounter that never fires)
   rather than an error. These tests walk the chain for the shipped demo. */

import { describe, expect, it } from 'vitest';
import { createDemoProject } from '../src/data/factory';

describe('default roster', () => {
  const project = createDemoProject('Roster Test');

  it('every enemy points at a real fighter', () => {
    const fighterIds = new Set(project.fighters.map((fighter) => fighter.id));
    const missing = project.enemies.filter((enemy) => !fighterIds.has(enemy.fighterId));
    expect(missing.map((enemy) => enemy.name)).toEqual([]);
  });

  it('every troop member points at a real enemy', () => {
    const enemyIds = new Set(project.enemies.map((enemy) => enemy.id));
    const broken = project.troops.flatMap((troop) =>
      troop.members
        .filter((member) => !enemyIds.has(member.enemyId))
        .map((member) => `${troop.name} -> enemy ${member.enemyId}`),
    );
    expect(broken).toEqual([]);
  });

  it('every map encounter points at a real troop', () => {
    const troopIds = new Set(project.troops.map((troop) => troop.id));
    const broken = project.maps.flatMap((map) =>
      map.encounters
        .filter((encounter) => !troopIds.has(encounter.troopId))
        .map((encounter) => `${map.name} -> troop ${encounter.troopId}`),
    );
    expect(broken).toEqual([]);
  });

  it('includes the humanoid and animal wanderers', () => {
    const names = new Set(project.enemies.map((enemy) => enemy.name));
    for (const name of ['Saltfang Pirate', 'Ember Soldier', 'Skyshrike Harpy', 'Dire Wolf', 'Cave Bear', 'Stormcrow']) {
      expect(names.has(name), `missing enemy ${name}`).toBe(true);
    }
    // ...and each has a troop, so it can be fought from the database.
    const troopEnemies = new Set(project.troops.flatMap((troop) => troop.members.map((member) => member.enemyId)));
    for (const enemy of project.enemies) {
      if (!names.has(enemy.name)) continue;
      expect(troopEnemies.has(enemy.id), `${enemy.name} has no troop`).toBe(true);
    }
  });

  it('includes the five Cadence keepers', () => {
    const names = new Set(project.enemies.map((enemy) => enemy.name));
    for (const name of ['Skyshrike Harpy', 'Bog Mireling', 'Stone Ogre', 'Shield Acolyte', 'Garrick']) {
      expect(names.has(name), `missing keeper ${name}`).toBe(true);
    }
  });

  it('every fighter is playable: portrait, animations and states', () => {
    for (const fighter of project.fighters) {
      expect(fighter.portrait, `${fighter.name} has no portrait`).toBeTruthy();
      expect(fighter.animations.length, `${fighter.name} has no animations`).toBeGreaterThan(0);
      expect(fighter.states.length, `${fighter.name} has no states`).toBeGreaterThan(0);
      expect(fighter.sprites && Object.keys(fighter.sprites).length).toBeGreaterThan(0);
    }
  });

  it('Rook starts with no specials; Mira is a master', () => {
    const rook = project.fighters.find((fighter) => fighter.id === 'fighter_rook')!;
    // No native special commands, and every fitted class move waits for the
    // fireball lesson (switch 9).
    expect(rook.commands.some((command) => command.name === 'Fireball' || command.name === 'Rising Star')).toBe(false);
    expect((rook.moves ?? []).length).toBeGreaterThan(0);
    expect((rook.moves ?? []).every((move) => move.requiredSwitch === 9)).toBe(true);

    const mira = project.fighters.find((fighter) => fighter.id === 'fighter_mira')!;
    expect((mira.moves ?? []).length).toBeGreaterThan(0);
    expect((mira.moves ?? []).every((move) => !move.requiredSwitch)).toBe(true);
  });
});
