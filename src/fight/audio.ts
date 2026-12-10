/* Tiny synthesized fighting-game sound effects (no audio assets required). */

import { FightSound } from './runtime';

export class FightAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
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
    this.master.connect(this.ctx.destination);
    return this.ctx;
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
