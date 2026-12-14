import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { installDom, stubFetch, stubSamplePlayback } from './dom';
import { FightAudio } from '../src/fight/audio';
import { importMugenFighter } from '../src/fight/mugen/import';

/* The audio graph is exercised in jsdom: `stubFetch` serves data URLs and
   `stubSamplePlayback` records every buffer that reaches an AudioContext. */

const KFM_DIR = 'samples/mugen/kfm720';

let cached: Record<string, { src: string }> | null = null;

/** Importing the 937 KB sample takes ~2 s, so it is shared by the three tests. */
function kfmSamples(): Record<string, { src: string }> {
  if (cached) return cached;
  const names = ['kfm720.def', 'kfm720.air', 'kfm720.cns', 'kfm720.sff', 'kfm720.cmd', 'kfm.snd'];
  const files = names.map((name) => ({
    path: `${KFM_DIR}/${name}`,
    data: new Uint8Array(readFileSync(`${KFM_DIR}/${name}`)),
  }));
  cached = importMugenFighter(files, 'kfm720.def').value.sounds ?? {};
  return cached;
}

describe.skipIf(!existsSync(KFM_DIR))('FightAudio character samples', () => {
  it('decodes a banked WAV and plays it on the next trigger', async () => {
    const dom = installDom();
    stubFetch(dom);
    const playback = stubSamplePlayback(dom);
    const audio = new FightAudio();
    const src = kfmSamples()['0,0'].src;

    // First trigger only starts decoding - the fight loop cannot wait a turn.
    audio.playSample(src, 100);
    expect(playback.played).toHaveLength(0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(playback.played).toHaveLength(0);

    // Second trigger is audible.
    audio.playSample(src, 100);
    expect(playback.played).toHaveLength(1);
    expect(playback.played[0].sampleRate).toBe(8000);
    audio.enabled = false;
    dom.window.close();
  });

  it('preloads every sample of a fighter once each', async () => {
    const dom = installDom();
    const fetchStub = stubFetch(dom);
    const playback = stubSamplePlayback(dom);
    const audio = new FightAudio();
    const sources = Object.values(kfmSamples()).map((sample) => sample.src);
    expect(sources).toHaveLength(12);

    audio.preload(sources);
    audio.preload(sources);
    await new Promise((resolve) => setTimeout(resolve, 40));
    // The 12 unique samples were fetched once each, not once per call.
    expect(fetchStub.requests).toHaveLength(12);
    audio.playSample(sources[0], 100);
    expect(playback.played).toHaveLength(1);
    audio.enabled = false;
    dom.window.close();
  });

  it('treats a zero volume PlaySnd as a skip', async () => {
    const dom = installDom();
    stubFetch(dom);
    const playback = stubSamplePlayback(dom);
    const audio = new FightAudio();
    const src = kfmSamples()['0,0'].src;
    audio.preload([src]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    audio.playSample(src, 0);
    expect(playback.played).toHaveLength(0);
    audio.playSample(src, 100);
    expect(playback.played).toHaveLength(1);
    audio.enabled = false;
    dom.window.close();
  });
});
