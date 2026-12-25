/* Tiny synthesized fighting-game sound effects (no audio assets required). */

import { FightSound } from './runtime';
import { SpatialAudioBus } from '../cadencev6/spatialAudio';
import type { CadenceSettings } from '../cadencev6/settings';

export class FightAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private cadence: CadenceSettings | null = null;
  private spatialBus: SpatialAudioBus | null = null;
  /** Decoded character samples, keyed by their data URL. */
  private samples = new Map<string, AudioBuffer | null>();
  private pending = new Map<string, Promise<AudioBuffer | null>>();
  enabled = true;
  volume = 0.35;

  ensure(): AudioContext | null {
    if (!this.enabled) return null;
    if (this.ctx) return this.ctx;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    this.connectMaster();
    return this.ctx;
  }

  /** Apply optional project audio settings before or after the context starts. */
  configure(settings?: CadenceSettings): void {
    this.cadence = settings ?? null;
    if (this.ctx) this.connectMaster();
  }

  private connectMaster(): void {
    if (!this.ctx || !this.master) return;
    this.master.disconnect();
    this.spatialBus?.dispose();
    this.spatialBus = null;
    // Positional HRTF needs source positions from the fight event queue. The
    // convolution setting is safe to apply globally to the existing master bus.
    if (this.cadence?.convolutionReverb) {
      this.spatialBus = new SpatialAudioBus(this.ctx, {
        spatial: false,
        reverb: true,
        wet: 0.35,
        reverbParams: { decay: this.cadence.reverbDecay },
      });
      this.master.connect(this.spatialBus.input);
    } else {
      this.master.connect(this.ctx.destination);
    }
  }

  resume(): void {
    const ctx = this.ensure();
    if (ctx && ctx.state === 'suspended') void ctx.resume();
  }

  play(name: FightSound): void {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    const now = ctx.currentTime;
    switch (name) {
      case 'hit':
        this.noise(ctx, now, 0.09, 900, 0.5);
        this.tone(ctx, now, 0.07, 150, 'square', 0.24, 60);
        break;
      case 'block':
        this.tone(ctx, now, 0.06, 420, 'square', 0.15, 240);
        this.noise(ctx, now, 0.05, 2600, 0.12);
        break;
      case 'ko':
        this.tone(ctx, now, 0.55, 220, 'sawtooth', 0.28, 55);
        this.noise(ctx, now, 0.4, 400, 0.25);
        break;
      case 'whoosh':
        this.noise(ctx, now, 0.12, 1600, 0.18);
        break;
      case 'fireball':
        this.tone(ctx, now, 0.24, 180, 'sawtooth', 0.16, 620);
        this.noise(ctx, now, 0.2, 1200, 0.15);
        break;
      case 'super':
        this.tone(ctx, now, 0.3, 330, 'triangle', 0.2, 660);
        this.tone(ctx, now + 0.06, 0.32, 440, 'triangle', 0.2, 880);
        break;
      case 'select':
        this.tone(ctx, now, 0.07, 660, 'square', 0.12, 990);
        break;
    }
  }

  /**
   * Play one sample from an imported character's sound bank.
   *
   * Browsers decode `audio/wav` natively, so the source data URL goes
   * straight into `decodeAudioData`. Decoding is asynchronous and the fight
   * loop is not: the first time a slot plays there is nothing to hear yet, so
   * the file is decoded for the next time it fires. Every later swing, hit and
   * voice is then sample accurate.
   */
  playSample(src: string, volume = 100): void {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    const gain = Math.max(0, Math.min(1, volume / 100));
    if (gain <= 0) return;
    const buffer = this.samples.get(src);
    if (buffer === undefined) {
      // Start decoding now and remember the slot so the next hit is audible.
      void this.decode(src);
      return;
    }
    if (!buffer) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const env = ctx.createGain();
    env.gain.value = gain;
    source.connect(env);
    env.connect(this.master);
    source.start(ctx.currentTime);
  }

  /** Kick off decoding for every sample of a fighter that just entered the ring. */
  preload(sources: Iterable<string>): void {
    if (!this.enabled) return;
    for (const src of sources) void this.decode(src);
  }

  private decode(src: string): Promise<AudioBuffer | null> {
    if (!this.enabled) return Promise.resolve(null);
    const existing = this.pending.get(src);
    if (existing) return existing;
    const ctx = this.ensure();
    if (!ctx) return Promise.resolve(null);
    const task = (async (): Promise<AudioBuffer | null> => {
      try {
        const bytes = await fetch(src).then((response) => response.arrayBuffer());
        const buffer = await ctx.decodeAudioData(bytes);
        this.samples.set(src, buffer);
        return buffer;
      } catch {
        // A malformed sample must never break the fight; remember the failure
        // so it is not retried every frame.
        this.samples.set(src, null);
        return null;
      } finally {
        this.pending.delete(src);
      }
    })();
    this.pending.set(src, task);
    return task;
  }

  private tone(
    ctx: AudioContext, at: number, duration: number, startFreq: number,
    type: OscillatorType, gain: number, endFreq?: number,
  ): void {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, at);
    if (endFreq !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), at + duration);
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(gain, at + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    osc.connect(env);
    env.connect(this.master!);
    osc.start(at);
    osc.stop(at + duration + 0.02);
  }

  private noise(ctx: AudioContext, at: number, duration: number, cutoff: number, gain: number): void {
    const length = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / length);
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    const env = ctx.createGain();
    env.gain.setValueAtTime(gain, at);
    env.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    source.connect(filter);
    filter.connect(env);
    env.connect(this.master!);
    source.start(at);
  }
}
