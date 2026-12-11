/* Bundled by `render-evidence.mjs` so the evidence image uses the app's own
 * MUGEN importer, animation lookup and PNG encoder. */

import { encodePng } from '../src/data/png';
import { FightStage } from '../src/data/types';
import { getBuiltinStage } from '../src/data/art';
import { createFightEngineForEvidence } from './evidence-engine';

const neutral = () => ({ up: false, down: false, left: false, right: false, buttons: [] as string[] });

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

export interface TrailFrame {
  frame: string;
  sprite: { src: string; w: number; h: number; ax: number; ay: number } | null;
  /** Horizontal offset from the fighter's current position, in world units. */
  dx: number;
}

/**
 * The ghost frames of a live `AfterImage`, oldest first.
 *
 * The trail is the one effect whose *correctness is its picture*: the controller
 * can be parsed, the timer can tick, the array can be populated, and the screen
 * can still show no trail because the renderer never draws it. Returning the
 * geometry and the sprite identities lets `render-evidence` composite exactly
 * what the renderer would, so the image is evidence rather than decoration.
 */
export function buildTrailSheet(options: {
  importFiles: { path: string; data: Uint8Array }[];
  def: string;
  /** World units the fighter travels between snapshots. */
  step?: number;
  length?: number;
}): {
  trail: TrailFrame[];
  fighterX: number;
  blend: string;
  timegap: number;
  /** The fighter's own frame, so a panel with an empty trail still shows a body. */
  body: TrailFrame;
  encodePng: typeof encodePng;
} {
  const engine = createFightEngineForEvidence(options, stage());
  const fighter = engine.fighters[0];
  const step = options.step ?? 9;
  const length = options.length ?? 6;

  // Park the fighter where the trail has room, then run the effect.
  fighter.x = 140;
  fighter.afterImage = { time: 40, timegap: 1, length, blend: 'add', palette: null };
  fighter.afterImageTime = 40;
  fighter.afterImageFrames = [];
  for (let i = 0; i < length + 1; i++) {
    fighter.x += step;
    engine.update(neutral(), neutral());
  }

  const trail = fighter.afterImageFrames.map((ghost) => {
    const anim = fighter.animationFor(ghost.animNo);
    const frame = anim?.frames[Math.min(ghost.frameIndex, (anim?.frames.length ?? 1) - 1)];
    const sprite = frame ? fighter.spriteFor(frame.sprite) : undefined;
    return {
      frame: frame ? String(frame.sprite) : '',
      sprite: sprite ?? null,
      dx: ghost.x - fighter.x,
    };
  });
  // The body's own frame comes from the fighter, not from the trail: with
  // `length = 0` there are no ghosts at all, and a panel that draws nothing
  // would make the comparison meaningless.
  const bodyFrame = fighter.currentFrame();
  const bodySprite = bodyFrame ? fighter.spriteFor(bodyFrame.sprite) : undefined;
  const body: TrailFrame = {
    frame: bodyFrame ? String(bodyFrame.sprite) : '',
    sprite: bodySprite ?? null,
    dx: 0,
  };

  return {
    trail,
    body,
    fighterX: fighter.x,
    blend: fighter.afterImage?.blend ?? 'add',
    timegap: fighter.afterImage?.timegap ?? 1,
    encodePng,
  };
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
