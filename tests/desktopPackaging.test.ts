/* Desktop packaging must actually cover what the README claims.
 *
 * Two failure modes this guards against, both of which are invisible by
 * inspection:
 *
 * 1. The build matrix quietly loses a target - someone edits the YAML, drops
 *    `darwin-arm64`, and nobody notices until a Mac user cannot run the app.
 * 2. The workflow file is moved into `.github/workflows/` and stops matching the
 *    script's own notion of which targets exist.
 *
 * The CI file lives in `ci/` rather than `.github/workflows/` because pushing a
 * workflow needs a token scope the automation did not have; see the header of
 * that file. It is a complete workflow either way, and this test treats it as
 * one. */

import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';

/** The workflow, wherever it currently lives. */
function workflowPath(): string {
  for (const path of ['ci/build-desktop.yml', '.github/workflows/build-desktop.yml']) {
    if (existsSync(path)) return path;
  }
  throw new Error('No desktop build workflow found.');
}

/** Every platform/arch pair the product is meant to ship. */
const REQUIRED = [
  ['linux', 'x64'],
  ['linux', 'arm64'],
  ['win32', 'x64'],
  ['win32', 'arm64'],
  ['darwin', 'x64'],
  ['darwin', 'arm64'],
] as const;

describe('desktop build matrix', () => {
  it('builds every platform and architecture', () => {
    const yaml = readFileSync(workflowPath(), 'utf8');
    const missing = REQUIRED.filter(
      ([platform, arch]) => !new RegExp(`platform:\\s*${platform},\\s*arch:\\s*${arch}\\b`).test(yaml),
    );
    expect(missing.map(([p, a]) => `${p}-${a}`)).toEqual([]);
  });

  it('runs each target on a matching host rather than cross-building', () => {
    /* Cross-building is what needs Wine and what produces unsigned, unrunnable
       artifacts. A darwin entry on ubuntu-latest would "succeed" and be useless. */
    const yaml = readFileSync(workflowPath(), 'utf8');
    const entries = [...yaml.matchAll(/\{\s*host:\s*([\w.-]+),\s*platform:\s*(\w+),\s*arch:\s*(\w+)/g)]
      .map((m) => ({ host: m[1]!, platform: m[2]!, arch: m[3]! }));
    expect(entries.length).toBe(REQUIRED.length);

    for (const entry of entries) {
      if (entry.platform === 'win32') expect(entry.host).toMatch(/^windows-/);
      else if (entry.platform === 'darwin') expect(entry.host).toMatch(/^macos-/);
      else expect(entry.host).toMatch(/^ubuntu-/);
    }

    /* macOS arm64 must be built on an Apple-silicon runner: macos-13 is Intel. */
    const arm = entries.find((entry) => entry.platform === 'darwin' && entry.arch === 'arm64');
    expect(arm?.host).not.toBe('macos-13');
  });

  it('does not claim to sign, because signing only works on the target OS', () => {
    /* If a signing step is ever added it has to be conditional and per-platform.
       An unconditional signing step would fail the whole matrix. */
    const yaml = readFileSync(workflowPath(), 'utf8');
    if (/codesign|certificate|CSC_LINK|notarize/i.test(yaml)) {
      expect(yaml).toMatch(/if:\s/);
    }
  });

  it('the packaging script knows the same targets as the workflow', async () => {
    const script = readFileSync('scripts/package-desktop.mjs', 'utf8');
    for (const [platform, arch] of REQUIRED) {
      expect(script).toContain(`platform: '${platform}', arch: '${arch}'`);
    }
  });
});
