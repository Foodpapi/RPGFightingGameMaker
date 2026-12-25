/* =========================================================================
   CadenceV6 — Spatial audio, HRTF and convolution reverb
   -------------------------------------------------------------------------
   Web Audio provides real HRTF panning and ConvolverNode convolution. Distance
   attenuation and a low-pass occlusion filter are calculated here. Reverb
   impulse responses are synthesized deterministically, so no audio assets are
   required. All browser nodes are optional at runtime: headless tests and
   browsers without PannerNode simply use the non-spatial path.
   ========================================================================= */

export type DistanceModel = 'inverse' | 'linear' | 'exponential';

export interface SpatialSource { x: number; y: number; z?: number }
export interface SpatialListener { x: number; y: number; z?: number }
export interface SpatialPosition extends SpatialSource {}

export function distance(a: SpatialSource, b: SpatialListener): number {
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0));
}

export function inverseAttenuation(
  src: SpatialSource, listener: SpatialListener,
  refDistance = 1, maxDistance = 50, rolloff = 1,
): number {
  const d = distance(src, listener);
  if (d <= refDistance) return 1;
  if (d >= maxDistance) return 0;
  const denominator = refDistance + Math.max(0.0001, rolloff) * (d - refDistance);
  return Math.max(0, Math.min(1, refDistance / denominator));
}

export function linearAttenuation(
  src: SpatialSource, listener: SpatialListener, refDistance = 1, maxDistance = 50,
): number {
  const d = distance(src, listener);
  if (d <= refDistance) return 1;
  if (d >= maxDistance) return 0;
  return Math.max(0, Math.min(1, 1 - (d - refDistance) / Math.max(0.0001, maxDistance - refDistance)));
}

export function exponentialAttenuation(
  src: SpatialSource, listener: SpatialListener,
  refDistance = 1, maxDistance = 50, rolloff = 1,
): number {
  const d = distance(src, listener);
  if (d <= refDistance) return 1;
  if (d >= maxDistance) return 0;
  return Math.max(0, Math.min(1, Math.pow(refDistance / Math.max(0.0001, d), Math.max(0.0001, rolloff))));
}

export function attenuationFor(
  model: DistanceModel, src: SpatialSource, listener: SpatialListener,
  refDistance = 1, maxDistance = 50, rolloff = 1,
): number {
  if (model === 'linear') return linearAttenuation(src, listener, refDistance, maxDistance);
  if (model === 'exponential') return exponentialAttenuation(src, listener, refDistance, maxDistance, rolloff);
  return inverseAttenuation(src, listener, refDistance, maxDistance, rolloff);
}

/** Distance/material-driven low-pass cutoff for acoustic occlusion. */
export function occlusionCutoff(
  src: SpatialSource, listener: SpatialListener,
  occlusion = 0, materialAbsorb = 1, sampleRate = 48000,
): number {
  const far = Math.min(1, distance(src, listener) / 30);
  const blocked = Math.min(1, Math.max(0, occlusion) * Math.max(0, materialAbsorb));
  const openness = 1 - Math.max(far * 0.4, blocked);
  const minFrequency = 400;
  const maxFrequency = Math.max(minFrequency, sampleRate / 2);
  return Math.max(120, Math.min(maxFrequency, minFrequency * Math.pow(maxFrequency / minFrequency, openness)));
}

export interface ReverbParams {
  decay: number;
  damping: number;
  size: number;
  earlyReflections: number;
}

export const DEFAULT_REVERB: ReverbParams = { decay: 1.8, damping: 0.5, size: 0.5, earlyReflections: 6 };

/** Synthesize a deterministic mono impulse response for a ConvolverNode. */
export function synthesizeImpulseResponse(
  params: ReverbParams, sampleRate = 48000, seed = 1,
): Float32Array {
  const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48000;
  const decay = Number.isFinite(params.decay) ? Math.max(0.01, Math.min(30, params.decay)) : DEFAULT_REVERB.decay;
  const length = Math.max(1, Math.floor(decay * rate));
  const ir = new Float32Array(length);
  let state = seed >>> 0 || 1;
  const random = (): number => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return (state / 0xffffffff) * 2 - 1;
  };
  const damping = Number.isFinite(params.damping) ? Math.max(0, Math.min(1, params.damping)) : DEFAULT_REVERB.damping;
  let low = 0;
  for (let i = 0; i < length; i++) {
    const envelope = Math.pow(0.001, i / Math.max(1, length));
    const coefficient = 0.08 + damping * 0.75;
    low += (random() - low) * coefficient;
    ir[i] = low * envelope;
  }
  const size = Number.isFinite(params.size) ? Math.max(0, Math.min(10, params.size)) : DEFAULT_REVERB.size;
  const predelay = Math.floor(size * 0.0015 * rate);
  const taps = Number.isFinite(params.earlyReflections)
    ? Math.min(64, Math.max(0, Math.floor(params.earlyReflections))) : DEFAULT_REVERB.earlyReflections;
  for (let tap = 0; tap < taps; tap++) {
    const position = predelay + Math.floor(((tap + 1) / (taps + 1)) * 0.05 * rate);
    if (position < length) ir[position] += random() * 0.6 * (1 - tap / Math.max(1, taps));
  }
  let peak = 0;
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(ir[i]));
  if (peak > 0) for (let i = 0; i < length; i++) ir[i] /= peak;
  return ir;
}

export interface SpatialAudioOptions {
  spatial?: boolean;
  reverb?: boolean;
  wet?: number;
  reverbParams?: Partial<ReverbParams>;
  destination?: AudioNode;
  refDistance?: number;
  maxDistance?: number;
  rolloff?: number;
}

export interface AudioRoute {
  input: AudioNode;
  cleanup(): void;
}

const noop = (): void => {};

/** Copy as much of the impulse as a lightweight AudioBuffer stub can hold. */
function writeImpulse(buffer: AudioBuffer, impulse: Float32Array): void {
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    data.set(impulse.subarray(0, Math.min(data.length, impulse.length)));
  }
}

/**
 * Owns the dry bus and optional convolution send. Call `route()` for each
 * short source and call its cleanup when the source ends.
 */
export class SpatialAudioBus {
  readonly ctx: AudioContext;
  readonly input: GainNode;
  private destination: AudioNode;
  private options: Required<Pick<SpatialAudioOptions, 'spatial' | 'reverb' | 'wet'>> & {
    reverbParams: ReverbParams;
    refDistance: number;
    maxDistance: number;
    rolloff: number;
  };
  private reverbInput: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private wetGain: GainNode | null = null;

  constructor(ctx: AudioContext, options: SpatialAudioOptions = {}) {
    this.ctx = ctx;
    this.destination = options.destination ?? ctx.destination;
    this.options = {
      spatial: options.spatial ?? true,
      reverb: options.reverb ?? false,
      wet: options.wet ?? 0.35,
      reverbParams: { ...DEFAULT_REVERB, ...options.reverbParams },
      refDistance: options.refDistance ?? 1,
      maxDistance: options.maxDistance ?? 50,
      rolloff: options.rolloff ?? 1,
    };
    this.input = ctx.createGain();
    this.input.connect(this.destination);
    this.ensureReverb();
  }

  setOptions(options: SpatialAudioOptions): void {
    const destinationChanged = Boolean(options.destination && options.destination !== this.destination);
    this.options = {
      ...this.options,
      ...options,
      reverbParams: { ...this.options.reverbParams, ...options.reverbParams },
    };
    if (options.destination) this.destination = options.destination;
    if (destinationChanged) {
      this.input.disconnect();
      this.input.connect(this.destination);
    }
    // Rebuild the send when toggling or changing its impulse parameters. This
    // also removes a previous send when reverb is switched off.
    this.rebuildReverb();
  }

  private rebuildReverb(): void {
    this.reverbInput?.disconnect();
    this.convolver?.disconnect();
    this.wetGain?.disconnect();
    this.reverbInput = null;
    this.convolver = null;
    this.wetGain = null;
    this.ensureReverb();
  }

  private ensureReverb(): void {
    if (!this.options.reverb || this.reverbInput) return;
    if (typeof this.ctx.createConvolver !== 'function' || typeof this.ctx.createBuffer !== 'function') return;
    this.reverbInput = this.ctx.createGain();
    this.convolver = this.ctx.createConvolver();
    this.wetGain = this.ctx.createGain();
    this.wetGain.gain.value = this.options.wet;
    const ir = synthesizeImpulseResponse(this.options.reverbParams, this.ctx.sampleRate, 1);
    const buffer = this.ctx.createBuffer(2, ir.length, this.ctx.sampleRate);
    writeImpulse(buffer, ir);
    this.convolver.buffer = buffer;
    // The bus input feeds both the dry destination and the convolution send.
    // Individual sources therefore do not need a second, duplicate send.
    this.input.connect(this.reverbInput);
    this.reverbInput.connect(this.convolver);
    this.convolver.connect(this.wetGain);
    this.wetGain.connect(this.destination);
  }

  /** Create a source input. Non-spatial sources share the dry bus directly. */
  route(
    position?: SpatialPosition,
    listener: SpatialListener = { x: 0, y: 0, z: 0 },
    occlusion = 0,
    distanceModel: DistanceModel = 'inverse',
  ): AudioRoute {
    if (!this.options.spatial || !position || typeof this.ctx.createPanner !== 'function') {
      return { input: this.input, cleanup: noop };
    }
    const panner = this.ctx.createPanner();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    panner.panningModel = 'HRTF';
    panner.distanceModel = distanceModel;
    panner.refDistance = this.options.refDistance;
    panner.maxDistance = this.options.maxDistance;
    panner.rolloffFactor = this.options.rolloff;
    const x = position.x - listener.x;
    const y = position.y - listener.y;
    const z = (position.z ?? 0) - (listener.z ?? 0);
    if (panner.positionX) {
      panner.positionX.value = x;
      panner.positionY.value = y;
      panner.positionZ.value = z;
    } else {
      panner.setPosition(x, y, z);
    }
    filter.type = 'lowpass';
    filter.frequency.value = occlusionCutoff(position, listener, occlusion, 1, this.ctx.sampleRate);
    // PannerNode performs distance attenuation; the extra gain is reserved for
    // occlusion/send control and deliberately stays at unity.
    gain.gain.value = 1;
    panner.connect(filter);
    filter.connect(gain);
    gain.connect(this.input);
    return {
      input: panner,
      cleanup: () => {
        panner.disconnect();
        filter.disconnect();
        gain.disconnect();
      },
    };
  }

  dispose(): void {
    this.input.disconnect();
    this.reverbInput?.disconnect();
    this.convolver?.disconnect();
    this.wetGain?.disconnect();
  }
}

/** Standalone HRTF source wrapper retained for small integrations/tests. */
export class HrtfPanner {
  private readonly bus: SpatialAudioBus | null;
  private current: AudioRoute | null = null;
  readonly params: {
    model: DistanceModel;
    refDistance: number;
    maxDistance: number;
    rolloff: number;
    occlusion: number;
    materialAbsorb: number;
  };

  constructor(ctx: AudioContext | null, params: Partial<HrtfPanner['params']> = {}) {
    this.params = {
      model: 'inverse', refDistance: 1, maxDistance: 50, rolloff: 1,
      occlusion: 0, materialAbsorb: 1, ...params,
    };
    this.bus = ctx ? new SpatialAudioBus(ctx, {
      spatial: true,
      refDistance: this.params.refDistance,
      maxDistance: this.params.maxDistance,
      rolloff: this.params.rolloff,
    }) : null;
    if (this.bus) this.current = this.bus.route({ x: 0, y: 0 });
  }

  get inputNode(): AudioNode | null { return this.current?.input ?? null; }

  update(src: SpatialSource, listener: SpatialListener): number {
    const gain = attenuationFor(this.params.model, src, listener, this.params.refDistance, this.params.maxDistance, this.params.rolloff);
    if (!this.bus) return gain;
    this.current?.cleanup();
    this.current = this.bus.route(src, listener, this.params.occlusion * this.params.materialAbsorb, this.params.model);
    return gain;
  }

  dispose(): void {
    this.current?.cleanup();
    this.bus?.dispose();
  }
}

/** A rectangular reverb zone with its own convolution impulse response. */
export class ConvolutionReverb {
  readonly params: ReverbParams;
  wet = 0.4;
  private ctx: AudioContext | null;
  private readonly input: GainNode | null = null;
  private readonly output: GainNode | null = null;
  private readonly bounds?: { x: number; y: number; width: number; height: number };

  constructor(
    ctx: AudioContext | null,
    params: Partial<ReverbParams> = {},
    bounds?: { x: number; y: number; width: number; height: number },
  ) {
    this.ctx = ctx;
    this.params = { ...DEFAULT_REVERB, ...params };
    this.bounds = bounds;
    if (!ctx || typeof ctx.createConvolver !== 'function' || typeof ctx.createBuffer !== 'function') return;
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    const dry = ctx.createGain();
    const convolver = ctx.createConvolver();
    const wet = ctx.createGain();
    wet.gain.value = this.wet;
    const ir = synthesizeImpulseResponse(this.params, ctx.sampleRate, 1);
    const buffer = ctx.createBuffer(2, ir.length, ctx.sampleRate);
    writeImpulse(buffer, ir);
    convolver.buffer = buffer;
    this.input.connect(dry);
    dry.connect(this.output);
    this.input.connect(convolver);
    convolver.connect(wet);
    wet.connect(this.output);
  }

  contains(point: SpatialSource): boolean {
    if (!this.bounds) return true;
    const b = this.bounds;
    return point.x >= b.x && point.x <= b.x + b.width && point.y >= b.y && point.y <= b.y + b.height;
  }

  zoneGain(listenerInside: boolean): number { return listenerInside ? this.wet : 0; }
  get inputNode(): AudioNode | null { return this.input; }
  get outputNode(): AudioNode | null { return this.output; }

  dispose(): void {
    this.input?.disconnect();
    this.output?.disconnect();
    this.ctx = null;
  }
}
