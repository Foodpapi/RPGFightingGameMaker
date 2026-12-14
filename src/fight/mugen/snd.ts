/* =========================================================================
   MUGEN / Ikemen GO sound bank reader (.snd).

   The container is a tiny linked list of WAV payloads:

     header   12 bytes  "ElecbyteSnd\0"
              2 bytes   version   (4 for MUGEN 1.0)
              2 bytes   version2
              4 bytes   number of sounds
              4 bytes   offset of the first sub-header

     sub-hdr  4 bytes   next sub-header offset (0 ends the chain)
              4 bytes   payload length
              4 bytes   group   (signed)
              4 bytes   index   (signed)
     payload  `length` bytes of a complete RIFF/WAVE file

   Character `.def` files point at one of these with `sound = kfm.snd`; state
   controllers then play an entry by (group, index) with PlaySnd, and HitDefs
   name their own pair in `hitsound` / `guardsound`.

   Browsers decode `audio/wav` natively, so the payload is kept verbatim and
   exposed as a data URL: no resampling, no re-encoding, no size regressions.
   MUGEN 1.1 characters sometimes store FLAC inside the same container; those
   are reported and skipped rather than silently producing broken audio.
   ========================================================================= */

import { bytesToDataUrl } from '../../util';

export interface SndSound {
  group: number;
  index: number;
  /** `data:audio/wav;base64,...` ready for an AudioBufferSourceNode. */
  src: string;
  /** Playback length in seconds, from the WAV chunk headers. */
  duration: number;
  sampleRate: number;
}

export interface SndFile {
  version: number;
  /** Keyed `"group,index"` - the same key PlaySnd and HitDef use. */
  sounds: Map<string, SndSound>;
  warnings: string[];
}

export const soundKey = (group: number, index: number): string => `${group},${index}`;

function ascii(bytes: Uint8Array, at: number, length: number): string {
  let out = '';
  for (let i = 0; i < length && at + i < bytes.length; i++) out += String.fromCharCode(bytes[at + i]);
  return out;
}

function u16(bytes: Uint8Array, at: number): number {
  return bytes[at] | (bytes[at + 1] << 8);
}

function u32(bytes: Uint8Array, at: number): number {
  return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
}

function i32(bytes: Uint8Array, at: number): number {
  const value = u32(bytes, at);
  return value > 0x7fffffff ? value - 0x100000000 : value;
}

/** Read the sample rate and length out of a RIFF/WAVE payload. */
export function wavInfo(bytes: Uint8Array): { sampleRate: number; duration: number } | null {
  if (bytes.length < 44 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WAVE') return null;
  let at = 12;
  let sampleRate = 0;
  let blockAlign = 0;
  let dataSize = 0;
  while (at + 8 <= bytes.length) {
    const id = ascii(bytes, at, 4);
    const size = u32(bytes, at + 4);
    const body = at + 8;
    if (id === 'fmt ' && body + 16 <= bytes.length) {
      sampleRate = u32(bytes, body + 4);
      blockAlign = u16(bytes, body + 12);
    } else if (id === 'data') {
      dataSize = Math.min(size, bytes.length - body);
      break;
    }
    // Chunks are word aligned; odd sizes carry a pad byte.
    at = body + size + (size & 1);
  }
  if (!sampleRate || !blockAlign || !dataSize) return null;
  return { sampleRate, duration: dataSize / (sampleRate * blockAlign) };
}

export function parseSnd(data: Uint8Array): SndFile {
  const warnings: string[] = [];
  const sounds = new Map<string, SndSound>();
  if (data.length < 24 || ascii(data, 0, 12) !== 'ElecbyteSnd\u0000') {
    throw new Error('Not a MUGEN sound bank (missing the ElecbyteSnd header).');
  }
  const version = u16(data, 12);
  const count = u32(data, 16);
  let offset = u32(data, 20);
  if (count > 0x10000) throw new Error(`Sound bank claims ${count} entries; that is not plausible.`);

  const visited = new Set<number>();
  for (let i = 0; i < count; i++) {
    if (offset === 0) {
      if (i > 0) warnings.push(`Sound bank ends after ${i} of ${count} entries.`);
      break;
    }
    if (visited.has(offset)) {
      warnings.push('Sound bank has a loop in its entry chain; reading stopped.');
      break;
    }
    if (offset + 16 > data.length) {
      warnings.push(`Sound entry ${i} points past the end of the file.`);
      break;
    }
    visited.add(offset);
    const next = u32(data, offset);
    const length = u32(data, offset + 4);
    const group = i32(data, offset + 8);
    const index = i32(data, offset + 12);
    const body = offset + 16;
    if (length === 0 || body + length > data.length) {
      warnings.push(`Sound ${group},${index} is truncated; it was skipped.`);
      offset = next;
      continue;
    }
    const payload = data.subarray(body, body + length);
    const key = soundKey(group, index);
    if (sounds.has(key)) {
      warnings.push(`Sound ${key} appears more than once; the first copy is used.`);
      offset = next;
      continue;
    }
    if (ascii(payload, 0, 4) === 'fLaC') {
      warnings.push(`Sound ${key} is FLAC instead of WAV; browsers do not decode MUGEN's raw FLAC, so it was skipped.`);
      offset = next;
      continue;
    }
    const info = wavInfo(payload);
    if (!info) {
      warnings.push(`Sound ${key} does not hold a readable WAV payload; it was skipped.`);
      offset = next;
      continue;
    }
    sounds.set(key, {
      group,
      index,
      src: bytesToDataUrl(payload, 'audio/wav'),
      duration: info.duration,
      sampleRate: info.sampleRate,
    });
    offset = next;
  }
  if (sounds.size === 0 && count > 0) {
    warnings.push('No playable sounds were found in the sound bank.');
  }
  return { version, sounds, warnings };
}
