/* Bundled by `movement-evidence.mjs`: plays KFM's Kung Fu Palm towards the left
 * and towards the right and reports the path he actually travels.
 *
 * A movement bug is a claim about where a character ends up, and the engine's
 * own numbers cannot settle it: `PosAdd x = 80` fired correctly while KFM was
 * being thrown *away* from his opponent, because the value is authored forwards
 * and was being applied as screen-right. So this records the real positions the
 * fight engine produces, in both directions, and the caller paints them. */

import { encodePng } from '../src/data/png';
import { FightStage } from '../src/data/types';
import { createFightEngineForEvidence } from './evidence-engine';
import { DEFAULT_STAGE_ZOOM, StageTheme, getBuiltinStage } from '../src/data/art';

export { encodePng };

const neutral = () => ({ up: false, down: false, left: false, right: false, buttons: [] as string[] });

export interface PalmRun {
  /** Facing the run was played with: +1 right, -1 left. */
  facing: 1 | -1;
  /** X at the moment the move started and after it finished. */
  start: number;
  end: number;
  /** Closest approach to the opponent. */
  closest: number;
  /** Every sampled x, so the path can be drawn. */
  samples: number[];
  state: number;
}

export interface MovementReport {
  stage: { leftBound: number; rightBound: number };
  runs: PalmRun[];
}

function stage(theme: StageTheme = 'verdant'): FightStage {
  const builtin = getBuiltinStage(theme);
  return {
    id: 'stage_movement',
    name: builtin.name,
    author: 'movement',
    source: 'native',
    width: builtin.width,
    floorY: builtin.floorY,
    floor: { src: '', line: builtin.floorLine, thickness: 80 },
    leftBound: 20,
    rightBound: builtin.width - 20,
    zoom: DEFAULT_STAGE_ZOOM,
    layers: builtin.layers.map((layer) => ({ ...layer, frames: [{ src: layer.src, ticks: 1 }] })),
    bgm: '',
    warnings: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Run state 1000 (Light Kung Fu Palm) with the opponent on one side.
 *
 * The fighters are placed well apart so the palm never connects: this is about
 * the attacker's own movement, not the hit reaction.
 */
function runPalm(
  options: { importFiles: { path: string; data: Uint8Array }[]; def: string },
  facingRight: boolean,
  theme: StageTheme,
): PalmRun {
  const stageDef = stage(theme);
  const engine = createFightEngineForEvidence(options, stageDef);
  const attacker = engine.fighters[0];
  const opponent = engine.fighters[1];
  attacker.x = facingRight ? 260 : 560;
  opponent.x = facingRight ? 760 : 60;
  engine.update(neutral(), neutral());
  const facing = attacker.facing;
  const start = attacker.x;
  attacker.setState(1000, true);
  const samples: number[] = [attacker.x];
  let closest = Math.abs(opponent.x - attacker.x);
  for (let i = 0; i < 34; i++) {
    engine.update(neutral(), neutral());
    samples.push(attacker.x);
    closest = Math.min(closest, Math.abs(opponent.x - attacker.x));
  }
  return { facing, start, end: attacker.x, closest, samples, state: attacker.stateNo };
}

export function runMovement(
  options: { importFiles: { path: string; data: Uint8Array }[]; def: string },
  theme: StageTheme = 'verdant',
): MovementReport {
  const stageDef = stage(theme);
  return {
    stage: { leftBound: stageDef.leftBound, rightBound: stageDef.rightBound },
    runs: [runPalm(options, true, theme), runPalm(options, false, theme)],
  };
}
