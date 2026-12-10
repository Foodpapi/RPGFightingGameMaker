/* =========================================================================
   Procedural game audio. Music themes are generated from their track name,
   so any project has a soundtrack without shipping audio files. Sound
   effects are tiny synthesized cues.
   ========================================================================= */

import { hashString } from '../util';

interface MusicStyle {
  bpm: number;
  root: number;
  scale: number[];
  lead: OscillatorType;
  bass: OscillatorType;
  brightness: number;
  arp: boolean;
}

const MAJOR = [0, 2, 4, 5, 7, 9, 11, 12];
const MINOR = [0, 2, 3, 5, 7, 8, 10, 12];
const PENTA = [0, 3, 5, 7, 10, 12];

function styleFor(name: string): MusicStyle {
  const key = name.toLowerCase();
  const seed = Math.abs(hashString(key));
  if (/gameover|defeat|sorrow|death/.test(key)) {
    return { bpm: 56, root: 110, scale: MINOR, lead: 'triangle', bass: 'sine', brightness: 0.25, arp: false };
  }
  if (/victory|fanfare|triumph/.test(key)) {
    return { bpm: 132, root: 196, scale: MAJOR, lead: 'square', bass: 'triangle', brightness: 0.7, arp: true };
  }
  if (/battle|boss|fight|duel|dojo/.test(key)) {
    return { bpm: 148 + (seed % 16), root: 98, scale: MINOR, lead: 'sawtooth', bass: 'square', brightness: 0.75, arp: true };
  }
  if (/ruin|dungeon|cave|keep|dark|shadow/.test(key)) {
    return { bpm: 68, root: 130, scale: MINOR, lead: 'triangle', bass: 'sine', brightness: 0.3, arp: false };
  }
  if (/snow|frost|ice|winter/.test(key)) {
    return { bpm: 82, root: 220, scale: PENTA, lead: 'sine', bass: 'triangle', brightness: 0.5, arp: true };
  }
  if (/forest|wood|verdant|field/.test(key)) {
    return { bpm: 96, root: 174, scale: PENTA, lead: 'triangle', bass: 'sine', brightness: 0.45, arp: false };
  }
  if (/title|theme|menu/.test(key)) {
    return { bpm: 76, root: 164, scale: MAJOR, lead: 'triangle', bass: 'sine', brightness: 0.4, arp: false };
  }
  return { bpm: 92, root: 196, scale: MAJOR, lead: 'triangle', bass: 'sine', brightness: 0.5, arp: false };
}

export class GameAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private timer: number | null = null;
  private nextNote = 0;
  private step = 0;
  private style: MusicStyle = styleFor('title');
  private melody: number[] = [];
  private bassLine: number[] = [];
  private currentTrack: string | null = null;

  volume = 0.7;
  musicVolume = 0.55;
  sfxVolume = 0.85;

  ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(this.ctx.destination);
    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = this.musicVolume;
    this.musicGain.connect(this.master);
    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.value = this.sfxVolume;
    this.sfxGain.connect(this.master);
    return this.ctx;
  }

  resume(): void {
    const ctx = this.ensure();
    if (ctx && ctx.state === 'suspended') void ctx.resume();
  }

  setVolumes(music: number, sfx: number): void {
    this.musicVolume = Math.max(0, Math.min(1, music));
    this.sfxVolume = Math.max(0, Math.min(1, sfx));
    if (this.musicGain) this.musicGain.gain.value = this.musicVolume;
    if (this.sfxGain) this.sfxGain.gain.value = this.sfxVolume;
  }

  /* --------------------------------- music -------------------------------- */

  playMusic(name: string, volume = 1): void {
    const track = name.trim() || 'theme';
    if (this.currentTrack === track) return;
    const ctx = this.ensure();
    if (!ctx) return;
    this.stopMusic();
    this.currentTrack = track;
    this.style = styleFor(track);
    this.buildPattern(track);
    this.nextNote = ctx.currentTime + 0.08;
    this.step = 0;
    this.musicGain!.gain.cancelScheduledValues(ctx.currentTime);
    this.musicGain!.gain.setValueAtTime(this.musicVolume * Math.max(0.15, Math.min(1, volume)), ctx.currentTime);
    this.tick();
    this.timer = window.setInterval(() => this.tick(), 90);
  }

  stopMusic(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    this.currentTrack = null;
    if (this.ctx && this.musicGain) {
      this.musicGain.gain.cancelScheduledValues(this.ctx.currentTime);
      this.musicGain.gain.setValueAtTime(0, this.ctx.currentTime);
    }
  }

  get playing(): string | null {
    return this.currentTrack;
  }

  private buildPattern(track: string): void {
    const seed = Math.abs(hashString(track));
    let value = seed || 1;
    const rand = (): number => {
      value = (value * 1664525 + 1013904223) % 4294967296;
      return value / 4294967296;
    };
    const scale = this.style.scale;
    this.melody = Array.from({ length: 16 }, () => {
      const roll = rand();
      if (roll < 0.18) return -1;
      return scale[Math.floor(rand() * scale.length)] + (rand() < 0.2 ? 12 : 0);
    });
    this.bassLine = Array.from({ length: 8 }, () => {
      const degree = rand() < 0.6 ? 0 : 4;
      return scale[degree];
    });
    this.bassLine[0] = scale[0];
    this.bassLine[4] = scale[Math.min(scale.length - 1, 3)];
  }

  private tick(): void {
    const ctx = this.ctx;
    if (!ctx || !this.currentTrack) return;
    const stepDuration = 60 / this.style.bpm / 2;
    while (this.nextNote < ctx.currentTime + 0.35) {
      this.scheduleStep(ctx, this.step, this.nextNote);
      this.step = (this.step + 1) % 16;
      this.nextNote += stepDuration;
    }
  }

  private scheduleStep(ctx: AudioContext, step: number, at: number): void {
    const style = this.style;
    const stepDuration = 60 / style.bpm / 2;
    const melody = this.melody[step];
    if (melody >= 0) {
      const freq = style.root * Math.pow(2, melody / 12);
      const gain = 0.05 * style.brightness * (step % 4 === 0 ? 1.25 : 0.85);
      this.tone(ctx, at, stepDuration * 1.7, freq, style.lead, gain, this.musicGain!);
    }
    if (step % 2 === 0) {
      const bass = this.bassLine[(step / 2) % this.bassLine.length];
      const freq = style.root / 2 * Math.pow(2, bass / 12);
      this.tone(ctx, at, stepDuration * 3.6, freq, style.bass, 0.09, this.musicGain!);
    }
    if (style.arp && step % 4 === 2) {
      const arp = style.root * Math.pow(2, style.scale[(step / 2) % style.scale.length] / 12) * 2;
      this.tone(ctx, at, stepDuration * 0.9, arp, 'sine', 0.025, this.musicGain!);
    }
    if (step % 8 === 0) {
      this.noise(ctx, at, 0.06, 5200, 0.02, this.musicGain!);
    }
  }

  /* ---------------------------------- sfx --------------------------------- */

  playSe(name: string, volume = 1): void {
    const ctx = this.ensure();
    if (!ctx || !this.sfxGain) return;
    const at = ctx.currentTime + 0.005;
    const vol = Math.max(0, Math.min(1.5, volume));
    const key = name.toLowerCase();
    const tone = (duration: number, start: number, type: OscillatorType, gain: number, end?: number, delay = 0): void => {
      this.tone(ctx, at + delay, duration, start, type, gain * vol, this.sfxGain!, end);
    };
    if (/confirm|select|ok|accept/.test(key)) {
      tone(0.05, 660, 'square', 0.12);
      tone(0.07, 990, 'square', 0.1, 990, 0.045);
    } else if (/cancel|back/.test(key)) {
      tone(0.08, 440, 'square', 0.1, 240);
    } else if (/cursor|move|tick/.test(key)) {
      tone(0.035, 880, 'square', 0.06);
    } else if (/door|open/.test(key)) {
      this.noise(ctx, at, 0.18, 800, 0.08, this.sfxGain);
      tone(0.2, 180, 'sine', 0.06, 140);
    } else if (/chest|treasure/.test(key)) {
      [523, 659, 784, 1047].forEach((freq, index) => tone(0.12, freq, 'triangle', 0.09, undefined, index * 0.07));
    } else if (/item|heal|recover|sparkle/.test(key)) {
      [440, 660, 880].forEach((freq, index) => tone(0.14, freq, 'sine', 0.09, undefined, index * 0.055));
    } else if (/save|chime/.test(key)) {
      [523, 784, 1047, 1319].forEach((freq, index) => tone(0.3, freq, 'triangle', 0.08, undefined, index * 0.09));
    } else if (/battle|encounter|alert/.test(key)) {
      tone(0.22, 220, 'sawtooth', 0.16, 440);
      tone(0.16, 330, 'square', 0.1, 660, 0.1);
    } else if (/victory|fanfare/.test(key)) {
      [523, 523, 659, 784, 1047].forEach((freq, index) => tone(index === 4 ? 0.5 : 0.16, freq, 'triangle', 0.11, undefined, index * 0.13));
    } else if (/defeat|gameover|lose/.test(key)) {
      [330, 294, 262, 196].forEach((freq, index) => tone(0.35, freq, 'triangle', 0.1, freq * 0.8, index * 0.16));
    } else if (/level|levelup/.test(key)) {
      [523, 659, 784, 1047, 1319].forEach((freq, index) => tone(0.2, freq, 'square', 0.07, undefined, index * 0.06));
    } else if (/gold|coin|buy/.test(key)) {
      tone(0.06, 1319, 'square', 0.08);
      tone(0.12, 1760, 'square', 0.06, 1760, 0.06);
    } else if (/buzz|error|denied/.test(key)) {
      tone(0.16, 110, 'square', 0.12, 90);
    } else if (/hit|impact/.test(key)) {
      this.noise(ctx, at, 0.09, 900, 0.09, this.sfxGain);
      tone(0.06, 150, 'square', 0.08, 60);
    } else if (/escape|whoosh|run/.test(key)) {
      this.noise(ctx, at, 0.16, 2000, 0.06, this.sfxGain);
    } else if (/fire|flame/.test(key)) {
      this.noise(ctx, at, 0.25, 1400, 0.09, this.sfxGain);
    } else if (/ice|frost/.test(key)) {
      tone(0.2, 1400, 'sine', 0.07, 800);
      tone(0.16, 1900, 'sine', 0.05, 1200, 0.03);
    } else if (/thunder|shock/.test(key)) {
      this.noise(ctx, at, 0.24, 2600, 0.1, this.sfxGain);
      tone(0.12, 90, 'sawtooth', 0.1, 50);
    } else {
      tone(0.07, 620, 'triangle', 0.08);
    }
  }

  dispose(): void {
    this.stopMusic();
    if (this.ctx) {
      try {
        void this.ctx.close();
      } catch {
        /* ignore */
      }
      this.ctx = null;
    }
    this.master = null;
    this.musicGain = null;
    this.sfxGain = null;
  }

  private tone(
    ctx: AudioContext, at: number, duration: number, startFreq: number,
    type: OscillatorType, gain: number, dest: AudioNode, endFreq?: number,
  ): void {
    if (gain <= 0 || duration <= 0) return;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, startFreq), at);
    if (endFreq !== undefined && endFreq > 0) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), at + duration);
    }
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0001, gain), at + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    osc.connect(env);
    env.connect(dest);
    osc.start(at);
    osc.stop(at + duration + 0.03);
  }

  private noise(ctx: AudioContext, at: number, duration: number, cutoff: number, gain: number, dest: AudioNode): void {
    if (gain <= 0) return;
    const length = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 1.5);
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    const env = ctx.createGain();
    env.gain.setValueAtTime(Math.max(0.0001, gain), at);
    env.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    source.connect(filter);
    filter.connect(env);
    env.connect(dest);
    source.start(at);
  }
}
