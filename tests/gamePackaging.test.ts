/* Desktop game packaging.

   `electron/gamePackage.mjs` turns the standalone HTML export into a Windows
   `.exe` or a Linux app with a `.sh` launcher. The Electron packaging step
   itself is slow and needs the Electron runtime, so these tests cover the
   parts that are pure logic or plain file work: naming, staging, copying a
   runtime (including the app bundles that must NOT be copied), launchers and
   the zip. The orchestration is exercised with a fake runtime and a fake
   packager, which is enough to pin the contract each one has to satisfy. */

import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import {
  buildGameApp,
  copyElectronRuntime,
  crossBuildHint,
  gameExecutableName,
  gameSlug,
  linuxLauncherScript,
  playerPackageJson,
  sanitizeGameName,
  stagePlayerApp,
  writeLinuxLauncher,
  zipDirectory,
} from '../electron/gamePackage.mjs';

async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'rfgm-package-test-'));
}

async function write(path: string, content: string): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, content, 'utf8');
}

describe('game packaging', () => {
  it('sanitizes names for every supported file system', () => {
    expect(sanitizeGameName('Ember / Road: Act 1?')).toBe('Ember Road Act 1');
    expect(sanitizeGameName('  <>:"|  ')).toBe('RPG Fighting Game');
    expect(sanitizeGameName('')).toBe('RPG Fighting Game');
    expect(sanitizeGameName('A'.repeat(200)).length).toBe(64);
  });

  it('names executables per platform', () => {
    expect(gameSlug('Ember Road')).toBe('ember-road');
    expect(gameSlug('???')).toBe('rpg-fighting-game');
    expect(gameExecutableName('Ember Road', 'win32')).toBe('ember-road.exe');
    expect(gameExecutableName('Ember Road', 'linux')).toBe('ember-road');
  });

  it('writes a minimal player package', () => {
    const pkg = JSON.parse(playerPackageJson('Ember Road')) as Record<string, unknown>;
    expect(pkg.main).toBe('main.cjs');
    expect(pkg.productName).toBe('Ember Road');
    expect(pkg.name).toBe('ember-road');
  });

  it('stages the HTML, package and shell together', async () => {
    const dir = await tempDir();
    try {
      const app = join(dir, 'app');
      await stagePlayerApp(app, { html: '<html>game</html>', name: 'Ember Road', mainSource: '// shell' });
      expect(await readFile(join(app, 'game.html'), 'utf8')).toBe('<html>game</html>');
      expect(await readFile(join(app, 'main.cjs'), 'utf8')).toBe('// shell');
      const pkg = JSON.parse(await readFile(join(app, 'package.json'), 'utf8')) as { main: string };
      expect(pkg.main).toBe('main.cjs');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('copies a runtime but drops the old app bundle', async () => {
    const dir = await tempDir();
    try {
      const runtime = join(dir, 'electron');
      await write(join(runtime, 'electron.exe'), 'exe');
      await write(join(runtime, 'resources', 'default_app.asar'), 'default');
      await write(join(runtime, 'resources', 'app.asar'), 'editor app');
      await write(join(runtime, 'resources', 'app', 'index.html'), 'editor');
      await write(join(runtime, 'resources', 'elevate.exe'), 'elevate');
      await write(join(runtime, 'locales', 'en-US.pak'), 'locale');

      const out = join(dir, 'out');
      const exe = await copyElectronRuntime({
        runtimeDir: runtime,
        outDir: out,
        exeBaseName: 'electron.exe',
        exeName: 'My Game.exe',
      });

      expect(exe).toBe(join(out, 'My Game.exe'));
      expect(await readFile(join(out, 'My Game.exe'), 'utf8')).toBe('exe');
      await expect(stat(join(out, 'electron.exe'))).rejects.toThrow();
      await expect(stat(join(out, 'resources', 'app.asar'))).rejects.toThrow();
      await expect(stat(join(out, 'resources', 'default_app.asar'))).rejects.toThrow();
      await expect(stat(join(out, 'resources', 'app'))).rejects.toThrow();
      expect(await readFile(join(out, 'resources', 'elevate.exe'), 'utf8')).toBe('elevate');
      expect(await readFile(join(out, 'locales', 'en-US.pak'), 'utf8')).toBe('locale');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('writes a Linux launcher that runs the binary beside it', async () => {
    const dir = await tempDir();
    try {
      const launcher = await writeLinuxLauncher(dir, 'ember-road', 'Ember Road');
      expect(launcher.endsWith('ember-road.sh')).toBe(true);
      const text = await readFile(launcher, 'utf8');
      expect(text.startsWith('#!/bin/sh')).toBe(true);
      expect(text).toContain('cd "$(dirname "$0")"');
      expect(text).toContain('exec "./ember-road" "$@"');
      expect(linuxLauncherScript('game', 'Game')).toContain('exec "./game" "$@"');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('zips a build with text files deflated', async () => {
    const dir = await tempDir();
    try {
      const app = join(dir, 'app');
      await write(join(app, 'game.html'), '<html>'.repeat(1000));
      await write(join(app, 'resources', 'app', 'main.cjs'), '// shell');
      const zipPath = join(dir, 'game.zip');
      await zipDirectory(app, zipPath);

      const entries = unzipSync(new Uint8Array(await readFile(zipPath)));
      expect(Object.keys(entries).sort()).toEqual(['game.html', 'resources/app/main.cjs']);
      expect(new TextDecoder().decode(entries['game.html'])).toBe('<html>'.repeat(1000));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('builds from the host runtime and renames its executable', async () => {
    const dir = await tempDir();
    try {
      const runtime = join(dir, 'runtime');
      await write(join(runtime, 'electron.exe'), 'exe');
      await write(join(runtime, 'resources', 'default_app.asar'), 'default');
      const work = join(dir, 'work');
      await mkdir(work, { recursive: true });

      const result = await buildGameApp({
        html: '<html>playable</html>',
        name: 'Ember Road',
        platform: 'win32',
        hostPlatform: 'win32',
        workDir: work,
        runtime: { dir: runtime, exeBaseName: 'electron.exe' },
      });

      expect(result.executableName).toBe('ember-road.exe');
      expect(await readFile(join(result.appDir, 'ember-road.exe'), 'utf8')).toBe('exe');
      expect(await readFile(join(result.appDir, 'resources', 'app', 'game.html'), 'utf8')).toBe('<html>playable</html>');
      // The player app replaced the runtime's default app.
      const pkg = JSON.parse(await readFile(join(result.appDir, 'resources', 'app', 'package.json'), 'utf8')) as { main: string };
      expect(pkg.main).toBe('main.cjs');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('uses the packager for another platform, with a launcher on Linux', async () => {
    const dir = await tempDir();
    try {
      const work = join(dir, 'work');
      await mkdir(work, { recursive: true });
      const calls: Record<string, unknown>[] = [];
      const packager = async (options: Record<string, unknown>): Promise<string[]> => {
        calls.push(options);
        const out = join(String(options.out), `Ember Road-${String(options.platform)}-${String(options.arch)}`);
        await write(join(out, 'ember-road'), 'binary');
        return [out];
      };
      const result = await buildGameApp({
        html: '<html>playable</html>',
        name: 'Ember Road',
        platform: 'linux',
        hostPlatform: 'win32',
        workDir: work,
        packager,
        arch: 'x64',
        electronVersion: '45.0.0',
      });
      expect(calls).toHaveLength(1);
      expect(calls[0].platform).toBe('linux');
      expect(calls[0].executableName).toBe('ember-road');
      expect(result.appDir.endsWith('Ember Road-linux-x64')).toBe(true);
      const launcher = join(result.appDir, 'ember-road.sh');
      expect((await readFile(launcher, 'utf8')).includes('exec "./ember-road" "$@"')).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('explains cross-builds when no packager is available', async () => {
    const dir = await tempDir();
    try {
      await expect(buildGameApp({
        html: '<html></html>',
        name: 'Game',
        platform: 'linux',
        hostPlatform: 'win32',
        workDir: dir,
      })).rejects.toThrow(/needs @electron\/packager/);
      expect(crossBuildHint('linux', 'win32')).toMatch(/Linux/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
