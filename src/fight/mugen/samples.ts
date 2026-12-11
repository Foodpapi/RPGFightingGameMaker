/* =========================================================================
   Bundled MUGEN sample content.

   `samples/` at the repository root holds complete character folders that
   ship with the maker so the Fight Lab has something to import on a fresh
   install. The bytes are inlined by `scripts/gen-sample-assets.mjs` rather than
   emitted as separate asset files, because a packaged desktop build loads this
   app over `file://`, where `fetch()` of a relative URL is blocked as a
   cross-origin request. The loader hands the importer the same `MugenFile[]`
   shape the file picker produces, so the importer never knows the difference.
   ========================================================================= */

import type { MugenFile } from './import';
import { SAMPLE_ASSET_DATA } from './sampleAssets';

export interface BundledSample {
  id: string;
  name: string;
  description: string;
  /** DEF file to import by default. */
  def: string;
  files: { path: string; url: string }[];
}

/**
 * Decode a base64 string into bytes.
 *
 * `atob` exists in the browser and in Electron's renderer, which is the only
 * place this runs. Kept local rather than reaching for `Buffer` so the module
 * stays usable in the packaged app, where Node globals are not on the context.
 */
function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const SAMPLES: { id: string; name: string; description: string; folder: string; def: string }[] = [
  {
    id: 'kfm720',
    name: 'Kung Fu Man (720p)',
    description: 'Elecbyte’s Kung Fu Man, the reference MUGEN character, re-released for 1280x720. '
      + 'Full moveset: three punches, three kicks, throws, a quarter-circle palm and the Smash Kung Fu Upper super.',
    folder: 'kfm720/',
    def: 'kfm720/kfm720.def',
  },
];

/** Character folders compiled into the app, ready to import with one click. */
export function bundledSamples(): BundledSample[] {
  return SAMPLES.map((sample) => ({
    id: sample.id,
    name: sample.name,
    description: sample.description,
    def: sample.def,
    files: Object.keys(SAMPLE_ASSET_DATA)
      .filter((path) => path.startsWith(sample.folder))
      .sort()
      .map((path) => ({ path, url: path })),
  })).filter((sample) => sample.files.length > 0);
}

/**
 * Load a bundled sample into the importer's in-memory file list.
 *
 * Reads the inlined bytes directly. This used to `fetch()` a Vite asset URL,
 * which works over http but **not** on `file://` - the origin a packaged desktop
 * build runs under - where the browser treats a relative fetch as a
 * cross-origin request and refuses it. Loading a sample is therefore synchronous
 * now, and the function stays `async` only so callers do not have to change.
 */
export async function loadBundledSample(sample: BundledSample): Promise<MugenFile[]> {
  return sample.files.map((file) => {
    const base64 = SAMPLE_ASSET_DATA[file.path];
    if (base64 === undefined) {
      throw new Error(`Bundled sample file ${file.path} is missing from the build.`);
    }
    return { path: file.path, data: base64ToBytes(base64) };
  });
}
