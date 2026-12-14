/* Party membership and save round-trips.

   The `partyMember` event command mutates the party at runtime (Mira joins in
   town, Brann in the dojo, Sunni in the marsh), and the party list is what a
   save carries. These pin both halves: recruitment is idempotent and joins at
   full health, and a save taken afterwards comes back with the same members. */

import { describe, expect, it } from 'vitest';
import { createDemoProject } from '../src/data/factory';
import { GameSession } from '../src/game/state';

describe('party membership', () => {
  it('starts with Rook only and recruits the others on demand', () => {
    const project = createDemoProject('Party Test');
    const session = new GameSession(project);
    expect(session.party.map((entry) => entry.actorId)).toEqual([1]);

    expect(session.addPartyMember(2)).toBe(true);
    expect(session.addPartyMember(2)).toBe(false); // already in the party
    const mira = session.entryOf(2)!;
    expect(mira.hp).toBe(session.maxHp(2));
    expect(mira.mp).toBe(session.maxMp(2));
    expect(mira.level).toBe(session.actorOf(2)!.initialLevel);

    expect(session.removePartyMember(2)).toBe(true);
    expect(session.party.map((entry) => entry.actorId)).toEqual([1]);
    expect(session.removePartyMember(2)).toBe(false);
  });

  it('keeps recruited members through a save round trip', () => {
    const project = createDemoProject('Party Save Test');
    const session = new GameSession(project);
    session.addPartyMember(2);
    session.addPartyMember(3);
    const save = session.toSave(1);

    const loaded = new GameSession(project, save);
    expect(loaded.party.map((entry) => entry.actorId).sort()).toEqual([1, 2, 3]);
  });

  it('the demo starts with one actor in the system party', () => {
    const project = createDemoProject('Party Defaults');
    expect(project.system.partyActorIds).toEqual([1]);
  });
});
