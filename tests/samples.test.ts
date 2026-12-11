/* Bundled samples must load without any network request.

   The desktop build loads the app over `file://`, where `fetch()` of a relative
   URL is treated as cross-origin and blocked. The sample character used to be
   loaded that way, so "Kung Fu Man" - the one-click demo in the Fight Lab - was
   the first thing to break in a packaged .exe. These tests rig `fetch` to fail
   the way `file://` does and assert the sample still imports. */

import { describe, expect, it, vi } from 'vitest';
import { bundledSamples, loadBundledSample } from '../src/fight/mugen/samples';
import { importMugenFighter } from '../src/fight/mugen/import';

describe('bundled samples', () => {
  it('loads every sample file without touching the network', async () => {
    // Any fetch at all is a failure: on file:// this is what throws.
    const fetchSpy = vi.fn(() => Promise.reject(new Error('blocked on file://')));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    try {
      const samples = bundledSamples();
      expect(samples.length).toBeGreaterThan(0);
      for (const sample of samples) {
        const files = await loadBundledSample(sample);
        expect(files.length).toBeGreaterThan(0);
        // Every file has real bytes, not an empty placeholder.
        for (const file of files) expect(file.data.length).toBeGreaterThan(0);
      }
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('imports the sample character from the inlined bytes', async () => {
    const sample = bundledSamples()[0]!;
    const files = await loadBundledSample(sample);
    const result = importMugenFighter(files, sample.def);
    // A parsed fighter with its animations and palettes is what "it worked" means.
    expect(result.value.animations.length).toBeGreaterThan(0);
    expect(Object.keys(result.value.sprites).length).toBeGreaterThan(0);
  });

  it('keeps the sample DEF and its referenced folders together', async () => {
    /* The importer resolves `spr = kfm720.sff` relative to the DEF, so the file
       list has to carry full folder-relative paths. A flattened list would import
       as an empty fighter. */
    const sample = bundledSamples()[0]!;
    const files = await loadBundledSample(sample);
    const paths = files.map((file) => file.path);
    expect(paths).toContain(sample.def);
    expect(paths.some((path) => path.endsWith('.sff'))).toBe(true);
    expect(paths.some((path) => path.endsWith('.snd'))).toBe(true);
  });
});
