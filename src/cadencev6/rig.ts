/* =========================================================================
   CadenceV6 — 2D animation, IK, blend spaces and spring chains
   -------------------------------------------------------------------------
   This is a 2D transform/pose toolkit, not 3D vertex skinning. It provides
   control hierarchies, CCD/FABRIK limb solves, 1D/2D pose blending, a small
   hierarchical state machine, root/foot locking, spline chains and springs.
   ========================================================================= */

export interface Vec2 { x: number; y: number }
export type Pose = Record<string, number>;

const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/* --------------------------- transform hierarchy ------------------------- */

export interface Bone {
  id: string;
  parent?: string;
  position: Vec2;
  rotation: number;
  scale: Vec2;
  worldPosition: Vec2;
  worldRotation: number;
  worldScale: Vec2;
}

export class ControlRig {
  readonly bones = new Map<string, Bone>();

  addBone(id: string, options: { parent?: string; x?: number; y?: number; rotation?: number; scale?: number } = {}): Bone {
    const bone: Bone = {
      id,
      parent: options.parent,
      position: { x: options.x ?? 0, y: options.y ?? 0 },
      rotation: options.rotation ?? 0,
      scale: { x: options.scale ?? 1, y: options.scale ?? 1 },
      worldPosition: { x: 0, y: 0 },
      worldRotation: 0,
      worldScale: { x: 1, y: 1 },
    };
    this.bones.set(id, bone);
    this.updateWorld();
    return bone;
  }

  setPose(id: string, pose: Partial<Pose>): void {
    const bone = this.bones.get(id);
    if (!bone) return;
    if (pose.x !== undefined) bone.position.x = pose.x;
    if (pose.y !== undefined) bone.position.y = pose.y;
    if (pose.rotation !== undefined) bone.rotation = pose.rotation;
    if (pose.scaleX !== undefined) bone.scale.x = pose.scaleX;
    if (pose.scaleY !== undefined) bone.scale.y = pose.scaleY;
    this.updateWorld();
  }

  getWorld(id: string): { position: Vec2; rotation: number; scale: Vec2 } | null {
    const bone = this.bones.get(id);
    if (!bone) return null;
    return { position: { ...bone.worldPosition }, rotation: bone.worldRotation, scale: { ...bone.worldScale } };
  }

  updateWorld(): void {
    const visit = (id: string, seen: Set<string>): void => {
      if (seen.has(id)) return;
      seen.add(id);
      const bone = this.bones.get(id);
      if (!bone) return;
      const parent = bone.parent ? this.bones.get(bone.parent) : undefined;
      if (!parent) {
        bone.worldPosition = { ...bone.position };
        bone.worldRotation = bone.rotation;
        bone.worldScale = { ...bone.scale };
      } else {
        visit(parent.id, seen);
        const cos = Math.cos(parent.worldRotation);
        const sin = Math.sin(parent.worldRotation);
        const x = bone.position.x * parent.worldScale.x;
        const y = bone.position.y * parent.worldScale.y;
        bone.worldPosition = {
          x: parent.worldPosition.x + x * cos - y * sin,
          y: parent.worldPosition.y + x * sin + y * cos,
        };
        bone.worldRotation = parent.worldRotation + bone.rotation;
        bone.worldScale = {
          x: parent.worldScale.x * bone.scale.x,
          y: parent.worldScale.y * bone.scale.y,
        };
      }
      for (const candidate of this.bones.values()) if (candidate.parent === id) visit(candidate.id, seen);
    };
    for (const bone of this.bones.values()) visit(bone.id, new Set());
  }
}

/* --------------------------------- IK ----------------------------------- */

function lengths(points: Vec2[]): number[] {
  const result: number[] = [];
  for (let i = 0; i < points.length - 1; i++) result.push(Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y));
  return result;
}

/** Cyclic coordinate descent for a 2D joint chain. Returns the solved points. */
export function solveCCD(points: Vec2[], target: Vec2, iterations = 8): Vec2[] {
  const result = points.map((p) => ({ ...p }));
  if (result.length < 2) return result;
  for (let iteration = 0; iteration < iterations; iteration++) {
    for (let i = result.length - 2; i >= 0; i--) {
      const joint = result[i];
      const end = result[result.length - 1];
      const before = Math.atan2(end.y - joint.y, end.x - joint.x);
      const after = Math.atan2(target.y - joint.y, target.x - joint.x);
      const angle = after - before;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      for (let j = i + 1; j < result.length; j++) {
        const dx = result[j].x - joint.x;
        const dy = result[j].y - joint.y;
        result[j].x = joint.x + dx * cos - dy * sin;
        result[j].y = joint.y + dx * sin + dy * cos;
      }
    }
  }
  return result;
}

/** FABRIK with a fixed root and a reachable/clamped target. */
export function solveFABRIK(points: Vec2[], target: Vec2, iterations = 10): Vec2[] {
  const result = points.map((p) => ({ ...p }));
  if (result.length < 2) return result;
  const root = { ...result[0] };
  const lens = lengths(result);
  const total = lens.reduce((a, b) => a + b, 0);
  const distance = Math.hypot(target.x - root.x, target.y - root.y);
  const goal = distance > total ? {
    x: root.x + (target.x - root.x) * total / Math.max(0.0001, distance),
    y: root.y + (target.y - root.y) * total / Math.max(0.0001, distance),
  } : { ...target };
  for (let iteration = 0; iteration < iterations; iteration++) {
    result[result.length - 1] = { ...goal };
    for (let i = result.length - 2; i >= 0; i--) {
      const dx = result[i].x - result[i + 1].x;
      const dy = result[i].y - result[i + 1].y;
      const d = Math.max(0.0001, Math.hypot(dx, dy));
      result[i] = { x: result[i + 1].x + dx / d * lens[i], y: result[i + 1].y + dy / d * lens[i] };
    }
    result[0] = root;
    for (let i = 0; i < result.length - 1; i++) {
      const dx = result[i + 1].x - result[i].x;
      const dy = result[i + 1].y - result[i].y;
      const d = Math.max(0.0001, Math.hypot(dx, dy));
      result[i + 1] = { x: result[i].x + dx / d * lens[i], y: result[i].y + dy / d * lens[i] };
    }
  }
  return result;
}

export function solveIK(points: Vec2[], target: Vec2, method: 'ccd' | 'fabrik' = 'fabrik'): Vec2[] {
  return method === 'ccd' ? solveCCD(points, target) : solveFABRIK(points, target);
}

/** A twist/rotor helper for a spline-driven tail, cape or bendy prop. */
export function splineChain(points: Vec2[], samplesPerSegment = 8): Vec2[] {
  if (points.length < 2) return points.map((p) => ({ ...p }));
  const out: Vec2[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    for (let step = 0; step < samplesPerSegment; step++) {
      const t = step / samplesPerSegment;
      const t2 = t * t;
      const t3 = t2 * t;
      out.push({
        x: 0.5 * ((2 * p1.x) + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        y: 0.5 * ((2 * p1.y) + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
      });
    }
  }
  out.push({ ...points[points.length - 1] });
  return out;
}

/* ------------------------------ blend spaces ----------------------------- */

export class BlendSpace {
  private readonly dimensions: 1 | 2;
  private readonly rows: { x: number; y?: number; pose: Pose }[];

  constructor(dimensions: 1 | 2, rows: { x: number; y?: number; pose: Pose }[]) {
    this.dimensions = dimensions;
    this.rows = rows.map((row) => ({ ...row, pose: { ...row.pose } }));
    if (this.rows.length === 0) throw new Error('A blend space needs at least one pose.');
  }

  sample(x: number, y = 0): Pose {
    if (this.dimensions === 1 || this.rows.length === 1) {
      const sorted = [...this.rows].sort((a, b) => a.x - b.x);
      if (x <= sorted[0].x) return { ...sorted[0].pose };
      if (x >= sorted[sorted.length - 1].x) return { ...sorted[sorted.length - 1].pose };
      for (let i = 0; i < sorted.length - 1; i++) {
        const a = sorted[i];
        const b = sorted[i + 1];
        if (x >= a.x && x <= b.x) {
          const t = (x - a.x) / Math.max(0.0001, b.x - a.x);
          return blendPoses(a.pose, b.pose, t);
        }
      }
    }
    // Inverse-distance weighting is a compact 2D blend-space fallback. It is
    // continuous and does not require a rectangular authoring grid.
    let total = 0;
    const weights = this.rows.map((row) => {
      const d = Math.hypot(row.x - x, (row.y ?? 0) - y);
      const w = 1 / Math.max(0.05, d * d);
      total += w;
      return w;
    });
    const out: Pose = {};
    for (const key of Object.keys(this.rows[0].pose)) {
      out[key] = this.rows.reduce((sum, row, i) => sum + (row.pose[key] ?? 0) * weights[i], 0) / Math.max(0.0001, total);
    }
    return out;
  }
}

export function blendPoses(a: Pose, b: Pose, t: number): Pose {
  const amount = clamp(t, 0, 1);
  const out: Pose = {};
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) out[key] = lerp(a[key] ?? 0, b[key] ?? 0, amount);
  return out;
}

/* -------------------------- states and behaviour ------------------------- */

export interface StateDefinition<T> {
  id: string;
  enter?: (context: T) => void;
  update?: (context: T, dt: number) => void;
  exit?: (context: T) => void;
}

export interface Transition<T> {
  from: string;
  to: string;
  condition: (context: T) => boolean;
}

/** A small hierarchical-state-machine helper for NPCs and effect timelines. */
export class StateMachine<T> {
  private states = new Map<string, StateDefinition<T>>();
  private transitions: Transition<T>[] = [];
  current: string | null = null;

  add(state: StateDefinition<T>): void { this.states.set(state.id, state); }
  on(from: string, to: string, condition: (context: T) => boolean): void { this.transitions.push({ from, to, condition }); }

  start(id: string, context: T): void {
    if (!this.states.has(id)) throw new Error(`Unknown state: ${id}`);
    const previous = this.current;
    if (previous) this.states.get(previous)?.exit?.(context);
    this.current = id;
    this.states.get(id)?.enter?.(context);
  }

  update(context: T, dt: number): void {
    if (!this.current) return;
    for (const transition of this.transitions) {
      if (transition.from === this.current && transition.condition(context)) {
        this.start(transition.to, context);
        break;
      }
    }
    if (this.current) this.states.get(this.current)?.update?.(context, dt);
  }
}

export type BehaviorResult = 'running' | 'success' | 'failure';
export interface BehaviorNode<T> {
  run(context: T, dt: number): BehaviorResult;
}

/** Tiny behavior-tree composite for simple NPC routines. */
export class BehaviorTree<T> {
  constructor(private readonly root: BehaviorNode<T>) {}
  tick(context: T, dt: number): BehaviorResult { return this.root.run(context, dt); }
}

/* -------------------------- root motion / springs ------------------------ */

export interface FootPlant {
  x: number;
  y: number;
  locked: boolean;
}

/** Apply root motion while keeping selected feet world-locked. */
export function applyRootMotion(
  root: Vec2, delta: Vec2, feet: FootPlant[], facing: 1 | -1 = 1,
): { root: Vec2; feet: FootPlant[] } {
  const nextRoot = { x: root.x + delta.x * facing, y: root.y + delta.y };
  const nextFeet = feet.map((foot) => foot.locked ? { ...foot } : { ...foot, x: foot.x + delta.x * facing, y: foot.y + delta.y });
  return { root: nextRoot, feet: nextFeet };
}

export class SpringChain {
  private points: { position: Vec2; previous: Vec2; pinned: boolean }[];
  private readonly restLength: number;
  private readonly stiffness: number;
  private readonly damping: number;

  constructor(points: Vec2[], options: { restLength?: number; stiffness?: number; damping?: number; pinned?: number[] } = {}) {
    this.points = points.map((p, i) => ({ position: { ...p }, previous: { ...p }, pinned: options.pinned?.includes(i) ?? i === 0 }));
    this.restLength = options.restLength ?? (points.length > 1 ? Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y) : 1);
    this.stiffness = options.stiffness ?? 0.35;
    this.damping = options.damping ?? 0.92;
  }

  update(dt = 1 / 60, gravity = 0): Vec2[] {
    const step = Math.min(0.05, Math.max(0.001, dt));
    for (const p of this.points) {
      if (p.pinned) continue;
      const velocity = { x: (p.position.x - p.previous.x) * this.damping, y: (p.position.y - p.previous.y) * this.damping + gravity * step * step };
      p.previous = { ...p.position };
      p.position.x += velocity.x;
      p.position.y += velocity.y;
    }
    // Several distance-constraint passes keep the chain stable at low FPS.
    for (let pass = 0; pass < 4; pass++) {
      for (let i = 0; i < this.points.length - 1; i++) {
        const a = this.points[i];
        const b = this.points[i + 1];
        const dx = b.position.x - a.position.x;
        const dy = b.position.y - a.position.y;
        const d = Math.max(0.0001, Math.hypot(dx, dy));
        const difference = (d - this.restLength) / d * this.stiffness;
        if (!a.pinned) { a.position.x += dx * difference; a.position.y += dy * difference; }
        if (!b.pinned) { b.position.x -= dx * difference; b.position.y -= dy * difference; }
      }
    }
    return this.points.map((p) => ({ ...p.position }));
  }

  pin(index: number, position: Vec2): void {
    const p = this.points[index];
    if (!p) return;
    p.pinned = true;
    p.position = { ...position };
    p.previous = { ...position };
  }
}
