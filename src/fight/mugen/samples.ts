/* =========================================================================
   Bundled MUGEN sample content.

   `samples/` at the repository root holds complete character folders that
   ship with the maker so the Fight Lab has something to import on a fresh
   install. Vite resolves each file to an asset URL at build time; the loader
   fetches those URLs into the same `MugenFile[]` shape the file picker
   produces, so the importer never needs to know where the bytes came from.
   ========================================================================= */

import type { MugenFile } from './import';

export interface BundledSample {
  id: string;
  name: string;
  description: string;
  /** DEF file to import by default. */
  def: string;
  files: { path: string; url: string }[];
}

const assets = import.meta.glob('../../../samples/mugen/**/*', {
  query: '?url',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** Trim the path down to what a MUGEN DEF expects to see (folder-relative). */
function samplePath(assetPath: string): string {
  const marker = '/samples/mugen/';
  const index = assetPath.lastIndexOf(marker);
  return index >= 0 ? assetPath.slice(index + marker.length) : assetPath.replace(/^\.?\//, '');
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
    files: Object.keys(assets)
      .filter((path) => samplePath(path).startsWith(sample.folder))
      .sort()
      .map((path) => ({ path: samplePath(path), url: assets[path] })),
  })).filter((sample) => sample.files.length > 0);
}

/** Fetch a bundled sample into the importer's in-memory file list. */
export async function loadBundledSample(sample: BundledSample): Promise<MugenFile[]> {
  const files: MugenFile[] = [];
  for (const file of sample.files) {
    const response = await fetch(file.url);
    if (!response.ok) throw new Error(`Could not read ${file.path} (${response.status}).`);
    files.push({ path: file.path, data: new Uint8Array(await response.arrayBuffer()) });
  }
  return files;
}
