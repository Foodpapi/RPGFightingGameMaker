/* Package an exported game as a desktop app (Windows .exe / Linux .sh).

 * Usage:
 *
 *   node scripts/package-game.mjs --html=MyGame.html
 *   node scripts/package-game.mjs --html=MyGame.html --platform=linux
 *   node scripts/package-game.mjs --html=MyGame.html --platform=win32 --no-zip
 *
 * Options:
 *   --html=path       A standalone export produced by "Export Playable Game (.html)".
 *   --name=text       Game name. Defaults to the page's <title>.
 *   --platform=...    win32 | linux. Defaults to this machine's platform.
 *   --arch=...        x64 (default), arm64, ...
 *   --out=dir         Where to write the build. Defaults to release/games.
 *   --no-zip          Leave the app folder unzipped.
 *
 * On the host platform the Electron runtime already installed in node_modules
 * is reused, so this works offline. Cross-platform builds go through
 * @electron/packager and download the target runtime once.
 */

import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir, platform as hostPlatform, arch as hostArch } from 'node:os';
import { join } from 'node:path';
import {
  buildGameApp, gameSlug, GAME_PLATFORMS, PLATFORM_LABELS, zipDirectory,
} from '../electron/gamePackage.mjs';

const args = process.argv.slice(2);
const value = (name) => {
  const hit = args.find((arg) => arg.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};
const flag = (name) => args.includes(`--${name}`);

function fail(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

const htmlPath = value('html');
if (!htmlPath || !existsSync(htmlPath)) fail('Pass an exported game page: --html=MyGame.html');

const html = await readFile(htmlPath, 'utf8');
const titleMatch = /<title>([^<]*)<\/title>/i.exec(html);
const name = value('name') || (titleMatch ? titleMatch[1].trim() : '') || 'RPG Fighting Game';

const platform = value('platform') || hostPlatform();
if (!GAME_PLATFORMS.includes(platform)) {
  fail(`Unsupported platform "${platform}". This exporter builds: ${GAME_PLATFORMS.join(', ')}.`);
}
const arch = value('arch') || (platform === hostPlatform() ? hostArch() : 'x64');
const outDir = value('out') || join('release', 'games');

/* Reuse the installed runtime for host builds; it is what `electron .` runs. */
let runtime = null;
const electronDist = join('node_modules', 'electron', 'dist');
if (platform === hostPlatform() && existsSync(electronDist)) {
  runtime = { dir: electronDist, exeBaseName: platform === 'win32' ? 'electron.exe' : 'electron' };
}

let packager = null;
let electronVersion = null;
try {
  electronVersion = JSON.parse(await readFile(join('node_modules', 'electron', 'package.json'), 'utf8')).version;
} catch {
  /* not installed; the packager will pick a version */
}

const workDir = await mkdtemp(join(tmpdir(), 'rfgm-game-'));
try {
  if (!runtime) {
    try {
      ({ packager } = await import('@electron/packager'));
    } catch {
      fail(`This machine has no Electron runtime to copy and @electron/packager is not installed.\nRun \`npm install\` first.`);
    }
  }

  console.log(`Building ${name} for ${PLATFORM_LABELS[platform]} (${arch})…`);
  const { appDir, executablePath } = await buildGameApp({
    html,
    name,
    platform,
    arch,
    workDir,
    runtime,
    packager,
    electronVersion,
    onProgress: (message) => console.log(`  ${message}`),
  });

  const target = join(outDir, `${gameSlug(name)}-${platform}-${arch}`);
  await rm(target, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  await cp(appDir, target, { recursive: true });

  console.log(`\nApp: ${executablePath.replace(appDir, target)}`);
  if (!flag('no-zip')) {
    console.log('Zipping…');
    const zip = await zipDirectory(target, `${target}.zip`);
    console.log(`Zip: ${zip}`);
  }
  console.log(`\nDone. ${join(target)}`);
} finally {
  await rm(workDir, { recursive: true, force: true });
}
