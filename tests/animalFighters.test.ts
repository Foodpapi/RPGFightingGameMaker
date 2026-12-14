/* Animal fighters.

   Beasts and birds use the same fighting state machine and move list as the
   humanoids - only the drawing and the hitboxes differ. These tests pin both
   halves of that promise: the full animation set exists (so no state points at
   a missing frame), and the boxes stay inside the sprite canvas (a hurt box
   past the axis would make the fighter impossible to hit or hit from nowhere). */

import { describe, expect, it } from 'vitest';
import { ANIMAL_SPECIES, createNativeFighter, speciesBodyPlan } from '../src/fight/nativeArt';

/** Every animation the native move set drives. */
const REQUIRED_ANIMS = [
  0, 10, 20, 21, 40, 41, 50, 100, 200, 300, 400, 1000, 1100,
  120, 130, 140, 150, 5000, 5010, 5100, 5110, 5120,
];

describe('animal fighters', () => {
  for (const entry of ANIMAL_SPECIES) {
    it(`${entry.name}: complete move set with animal art and sane boxes`, () => {
      const fighter = createNativeFighter({ name: entry.name, species: entry.id, palette: 'shadow' });
      expect(fighter.species).toBe(entry.id);
      expect(fighter.portrait).toMatch(/^data:image\/png/);

      const ids = new Set(fighter.animations.map((anim) => anim.id));
      for (const id of REQUIRED_ANIMS) expect(ids.has(id), `missing animation ${id}`).toBe(true);

      for (const anim of fighter.animations) {
        // The projectile helper has no body of its own.
        if (anim.id === 1010) continue;
        for (const frame of anim.frames) {
          expect(frame.clsn2.length, `anim ${anim.id} has no hurt box`).toBeGreaterThan(0);
          const box = frame.clsn2[0];
          expect(box.x2).toBeGreaterThan(box.x1);
          expect(box.y2).toBeGreaterThan(box.y1);
          // The sprite is 112x144 with its axis at (56, 132): local space is
          // x -56..56, y -132..0 at the feet.
          expect(box.x1).toBeGreaterThanOrEqual(-56);
          expect(box.x2).toBeLessThanOrEqual(56);
          expect(box.y1).toBeGreaterThanOrEqual(-132);
          expect(box.y2).toBeLessThanOrEqual(0);
        }
      }

      // Every attack animation must actually threaten something.
      for (const id of [100, 200, 300, 400, 1100]) {
        const anim = fighter.animations.find((candidate) => candidate.id === id)!;
        expect(anim.frames.some((frame) => frame.clsn1.length > 0), `anim ${id} has no attack box`).toBe(true);
      }
    });
  }

  it('draws animals differently from humanoids', () => {
    const human = createNativeFighter({ name: 'Human', palette: 'shadow' });
    const wolf = createNativeFighter({ name: 'Wolf', palette: 'shadow', species: 'wolf' });
    const idleSprite = (fighter: typeof human): string =>
      fighter.sprites[fighter.animations.find((anim) => anim.id === 0)!.frames[0].sprite].src;
    expect(idleSprite(wolf)).not.toBe(idleSprite(human));
    expect(wolf.portrait).not.toBe(human.portrait);
  });

  it('maps each species to its body plan', () => {
    expect(speciesBodyPlan('wolf')).toBe('quadruped');
    expect(speciesBodyPlan('bear')).toBe('quadruped');
    expect(speciesBodyPlan('crow')).toBe('bird');
    expect(speciesBodyPlan('harpy')).toBe('bird');
  });
});
