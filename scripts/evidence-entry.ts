/* Bundled by `render-evidence.mjs` so the evidence image uses the app's own
 * MUGEN importer, animation lookup and PNG encoder. */

import { encodePng } from '../src/data/png';
import { FightStage } from '../src/data/types';
import { getBuiltinStage } from '../src/data/art';
import { createFightEngineForEvidence } from './evidence-engine';

export interface EvidencePose {
  state: number;
  frame: string;
  sprite: { src: string; w: number; h: number; ax: number; ay: number } | null;
}

export function buildSheet(options: {
  states: number[];
  importFiles: { path: string; data: Uint8Array }[];
  def: string;
}): { poses: EvidencePose[]; encodePng: typeof encodePng } {
  const engine = createFightEngineForEvidence(options, stage());
  const victim = engine.fighters[1];
  const poses = options.states.map((state) => {
    victim.setState(state, true);
    const frame = victim.currentFrame();
    const sprite = frame ? victim.spriteFor(frame.sprite) : undefined;
    return {
      state,
      frame: frame ? String(frame.sprite) : '',
      sprite: sprite ?? null,
    };
  });
  return { poses, encodePng };
}

function stage(): FightStage {
  const builtin = getBuiltinStage('verdant');
  return {
    id: 'stage_evidence',
    name: builtin.name,
    author: 'evidence',
    source: 'native',
    width: builtin.width,
    floorY: builtin.floorY,
    leftBound: 20,
    rightBound: builtin.width - 20,
    zoom: 1,
    layers: builtin.layers.map((layer) => ({ ...layer, frames: [{ src: layer.src, ticks: 1 }] })),
    bgm: '',
    warnings: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}
