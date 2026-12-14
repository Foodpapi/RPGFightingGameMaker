/* =========================================================================
   Package an exported game as a desktop application.

   The editor's HTML export is one self-contained page. This module wraps that
   page in a minimal Electron shell (`player/main.cjs`) and produces a desktop
   build of it:

   * On the host platform it reuses the Electron runtime that is already on
     disk - the one running this editor - so exporting works offline and in a
     packaged editor with no extra downloads. The runtime is copied, the app
     bundle is dropped, and the player app is written to `resources/app`.
   * For another platform it asks `@electron/packager` (a dev dependency) to
     fetch the matching Electron runtime. That needs network access, so the
     caller passes the packager in only when it is available.

   Windows ships a `<name>.exe`; Linux ships the executable plus a `<name>.sh`
   launcher. Both are folders - Electron apps always are - so the export is
   zipped for sharing.

   The filesystem helpers are kept separate from the orchestration so the
   interesting parts (staging, runtime copying, launchers, zipping) can be
   tested without packaging a real app.
   ========================================================================= */

import { readFile, readdir, stat, mkdir, writeFile, copyFile, chmod } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

/** Platforms the game export can produce. macOS is not wired up yet. */
export const GAME_PLATFORMS = ['win32', 'linux'];

export const PLATFORM_LABELS = { win32: 'Windows', linux: 'Linux' };

/** The Electron runtime's own app bundles; the player app replaces them. */
const RUNTIME_EXCLUDES = [
  'resources/app',
  'resources/app.asar',
  'resources/app.asar.unpacked',
  'resources/default_app.asar',
];

const PLAYER_MAIN = fileURLToPath(new URL('../player/main.cjs', import.meta.url));

/* ------------------------------- naming --------------------------------- */

/** A name that is safe as a file/folder name on every supported platform. */
export function sanitizeGameName(name) {
  const cleaned = String(name ?? '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);
  return cleaned || 'RPG Fighting Game';
}

/** Lowercase, hyphenated identifier used for executables and package names. */
export function gameSlug(name) {
  const slug = sanitizeGameName(name)
    .toLowerCase()
    .replace(/[^\w.-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  return slug || 'rpg-fighting-game';
}

/** The executable a player double-clicks (or the launcher's target). */
export function gameExecutableName(name, platform) {
  const slug = gameSlug(name);
  return platform === 'win32' ? `${slug}.exe` : slug;
}

export function playerPackageJson(name) {
  return `${JSON.stringify({
    name: gameSlug(name),
    productName: sanitizeGameName(name),
    version: '1.0.0',
    private: true,
    main: 'main.cjs',
  }, null, 2)}\n`;
}

/* ------------------------------- staging -------------------------------- */

export async function stagePlayerApp(appDir, { html, name, mainSource }) {
  await mkdir(appDir, { recursive: true });
  await writeFile(join(appDir, 'game.html'), html, 'utf8');
  await writeFile(join(appDir, 'package.json'), playerPackageJson(name), 'utf8');
  const main = mainSource ?? await readFile(PLAYER_MAIN, 'utf8');
  await writeFile(join(appDir, 'main.cjs'), main, 'utf8');
  return appDir;
}

/* ---------------------------- runtime copying --------------------------- */

async function walkFiles(dir) {
  const found = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...await walkFiles(path));
    else found.push(path);
  }
  return found;
}

function runtimeExcluded(relativePath) {
  const posix = relativePath.split(sep).join('/');
  return RUNTIME_EXCLUDES.some((excluded) => posix === excluded || posix.startsWith(`${excluded}/`));
}

/**
 * Copy an Electron runtime and swap its app for the player.
 *
 * `exeBaseName` is the runtime's executable (`electron.exe` in development,
 * the editor's own `.exe` when packaged). It is renamed to `exeName` in the
 * copy; the editor's app bundle is skipped, and the caller has already staged
 * the player app in `outDir/resources/app`.
 */
export async function copyElectronRuntime({ runtimeDir, outDir, exeBaseName, exeName }) {
  let copied = 0;
  for (const file of await walkFiles(runtimeDir)) {
    const rel = relative(runtimeDir, file);
    if (runtimeExcluded(rel)) continue;
    const isExe = rel === exeBaseName;
    const target = join(outDir, isExe ? exeName : rel);
    await mkdir(join(target, '..'), { recursive: true });
    await copyFile(file, target);
    copied++;
  }
  if (copied === 0) throw new Error(`No Electron runtime found at ${runtimeDir}.`);
  return join(outDir, exeName);
}

/* ------------------------------- launchers ------------------------------ */

export function linuxLauncherScript(exeName, displayName) {
  return `#!/bin/sh
# ${sanitizeGameName(displayName)}
# Runs the packaged game that sits next to this script.
cd "$(dirname "$0")" || exit 1
exec "./${exeName}" "$@"
`;
}

export async function writeLinuxLauncher(outDir, exeName, displayName) {
  const path = join(outDir, `${gameSlug(displayName)}.sh`);
  await writeFile(path, linuxLauncherScript(exeName, displayName), 'utf8');
  // A no-op on Windows, where this only ever runs for a copied build in tests.
  await chmod(path, 0o755);
  return path;
}

/* --------------------------------- zip ---------------------------------- */

/** Extensions worth deflating; Electron binaries are already compressed. */
const TEXT_FILE = /\.(html?|js|mjs|cjs|css|json|txt|md|xml|svg)$/i;

/**
 * Zip a built game folder. Uses fflate (already a dependency) instead of a
 * platform tool so the same code works from the editor and from the CLI.
 */
export async function zipDirectory(srcDir, zipPath) {
  const entries = {};
  for (const file of await walkFiles(srcDir)) {
    const rel = relative(srcDir, file).split(sep).join('/');
    const bytes = new Uint8Array(await readFile(file));
    entries[rel] = [bytes, { level: TEXT_FILE.test(file) ? 6 : 0 }];
  }
  const zipped = zipSync(entries, { level: 0 });
  await writeFile(zipPath, zipped);
  return zipPath;
}

/* ----------------------------- orchestration ---------------------------- */

export function crossBuildHint(platform, hostPlatform) {
  const label = PLATFORM_LABELS[platform] ?? platform;
  const host = PLATFORM_LABELS[hostPlatform] ?? hostPlatform;
  return `Building a ${label} game on ${host} needs @electron/packager and a network connection `
    + `to download the ${label} Electron runtime. Export on a ${label} machine, or run the `
    + 'packaging CLI where the packager is installed.';
}

/**
 * Build the desktop app for one game.
 *
 * Returns `{ appDir, executableName, executablePath }`; the caller owns
 * `workDir` and can zip or move `appDir` afterwards.
 */
export async function buildGameApp({
  html, name, platform, workDir,
  runtime = null,
  packager = null,
  electronVersion = null,
  arch = process.arch,
  hostPlatform = process.platform,
  onProgress = () => {},
}) {
  if (!GAME_PLATFORMS.includes(platform)) {
    throw new Error(`Unsupported game platform "${platform}". Use one of: ${GAME_PLATFORMS.join(', ')}.`);
  }
  if (typeof html !== 'string' || html.length === 0) throw new Error('There is no exported game to package.');
  const displayName = sanitizeGameName(name);
  const slug = gameSlug(displayName);
  const appDir = join(workDir, 'player-app');

  if (platform === hostPlatform && runtime) {
    onProgress('Copying the Electron runtime…');
    const exeName = gameExecutableName(displayName, platform);
    const executablePath = await copyElectronRuntime({
      runtimeDir: runtime.dir,
      outDir: appDir,
      exeBaseName: runtime.exeBaseName,
      exeName,
    });
    // The runtime looks for its app in resources/app; that bundle is ours.
    onProgress('Staging the game…');
    await stagePlayerApp(join(appDir, 'resources', 'app'), { html, name: displayName });
    if (platform === 'linux') await writeLinuxLauncher(appDir, exeName, displayName);
    onProgress('Desktop build ready.');
    return { appDir, executableName: exeName, executablePath };
  }

  if (!packager) throw new Error(crossBuildHint(platform, hostPlatform));

  onProgress('Staging the game…');
  await stagePlayerApp(appDir, { html, name: displayName });

  onProgress(`Packaging for ${PLATFORM_LABELS[platform]}… (the Electron runtime may need to download)`);
  const out = join(workDir, 'packaged');
  const built = await packager({
    dir: appDir,
    name: displayName,
    platform,
    arch,
    out,
    overwrite: true,
    asar: true,
    electronVersion: electronVersion ?? undefined,
    executableName: slug,
    appVersion: '1.0.0',
    buildVersion: '1.0.0',
    ...(platform === 'win32'
      ? {
        win32metadata: {
          CompanyName: 'RPG Fighting Game Maker',
          FileDescription: displayName,
          ProductName: displayName,
        },
      }
      : {}),
  });
  const packagedDir = Array.isArray(built) ? built[0] : built;
  if (!packagedDir) throw new Error('The packager produced no output.');
  const exeName = gameExecutableName(displayName, platform);
  if (platform === 'linux') await writeLinuxLauncher(packagedDir, exeName, displayName);
  onProgress('Desktop build ready.');
  return { appDir: packagedDir, executableName: exeName, executablePath: join(packagedDir, exeName) };
}

/** The runtime of the process running right now, for host-platform builds. */
export function hostRuntime(execPath = process.execPath) {
  return { dir: dirname(execPath), exeBaseName: basename(execPath) };
}
