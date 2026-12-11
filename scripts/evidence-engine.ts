import { FightStage } from '../src/data/types';
import { FightEngine } from '../src/fight/engine';
import { importMugenFighter } from '../src/fight/mugen/import';

const neutral = () => ({ up: false, down: false, left: false, right: false, buttons: [] as string[] });

/** A settled match with the sample character on both sides, for evidence renders. */
export function createFightEngineForEvidence(
  options: { importFiles: { path: string; data: Uint8Array }[]; def: string },
  stage: FightStage,
): FightEngine {
  const make = () => importMugenFighter(options.importFiles, options.def).value;
  const engine = new FightEngine({
    stage,
    sides: [
      { fighter: make(), ai: false },
      { fighter: make(), ai: false },
    ],
    rounds: 1,
    timerSeconds: 90,
    autoStart: true,
  });
  // Let the round intro finish so the fighters are in their idle states.
  for (let i = 0; i < 130; i++) engine.update(neutral(), neutral());
  return engine;
}
