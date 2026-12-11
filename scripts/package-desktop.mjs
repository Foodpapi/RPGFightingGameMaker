/* Package the maker as a desktop application.
 *
 *   node scripts/package-desktop.mjs                    # this platform, host arch
 *   node scripts/package-desktop.mjs --all              # every target this host can build
 *   node scripts/package-desktop.mjs --target=win32     # one platform
 *   node scripts/package-desktop.mjs --arch=arm64       # one arch
 *   node scripts/package-desktop.mjs --dry-run          # print what it would build
 *
 * ## What can be built where
 *
 * This is the part people get wrong, so it is stated rather than guessed. An
 * Electron app is a copy of a *native* Electron binary plus the app's own files.
 * Cross-building is therefore only possible where the packaging tool can fetch a
 * prebuilt binary for that platform and produce the surrounding format:
 *
 *   host  | targets
 *   ------+---------------------------------------------------------------
 *   linux | linux (x64, arm64, armv7l)            - all native-arch binaries
 *   win   | win32 (x64, arm64, ia32), linux, darwin
 *   mac   | darwin (x64, arm64), linux, win32      - needs the toolchain below
 *
 * Two hard limits are worth knowing before running this:
 *
 * 1. **Code signing only works on the target's own host.** A macOS `.app` built
 *    on Linux copies correctly but is unsigned, so Gatekeeper refuses it on a
 *    normal Mac. Apple's signing tooling only exists on macOS. The same applies
 *    to a Windows installer with an Authenticode certificate. Unsigned builds are
 *    fine for local use and for testers who right-click -> Open, and that is what
 *    this script produces.
 * 2. **Windows and macOS need Wine and a macOS host respectively** for the .exe
 *    and .app packaging steps. Without them the build stops with a clear message
 *    instead of producing something that looks finished but is not.
 *
 * The reliable answer for "every platform, every arch" is therefore not a bigger
 * local script - it is a CI matrix, where each target is built on its own runner.
 * `ci/build-desktop.yml` in this repository does exactly that, and it is the
 * recommended path. (It sits in `ci/` rather than `.github/workflows/` so it can
 * be committed without the `workflows` token scope; its header has the one-line
 * `git mv` that activates it.) This script exists so a single platform can be
 * packaged locally without waiting for CI.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { platform, arch } from 'node:os';

const OUT = 'release';
const APP_ROOT = '.';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name) => {
  const hit = args.find((arg) => arg.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};

/** Every target the product is meant to run on, with the format each needs. */
const TARGETS = [
  { platform: 'linux', arch: 'x64' },
  { platform: 'linux', arch: 'arm64' },
  { platform: 'win32', arch: 'x64' },
  { platform: 'win32', arch: 'arm64' },
  { platform: 'darwin', arch: 'x64' },
  { platform: 'darwin', arch: 'arm64' },
];

/* `@electron/packager` takes Node's platform names; be explicit so a typo fails
   loudly instead of building something plausible. */
const PLATFORM_ALIASES = {
  win: 'win32', win32: 'win32', windows: 'win32',
  mac: 'darwin', macos: 'darwin', darwin: 'darwin', osx: 'darwin',
  linux: 'linux',
};
const ARCH_ALIASES = { x64: 'x64', x86_64: 'x64', arm64: 'arm64', aarch64: 'arm64', ia32: 'ia32', armv7l: 'armv7l' };

function parseTarget(raw) {
  const p = PLATFORM_ALIASES[raw];
  if (!p) {
    console.error(`Unknown platform "${raw}". Use one of: ${Object.keys(PLATFORM_ALIASES).join(', ')}.`);
    process.exit(1);
  }
  return p;
}
function parseArch(raw) {
  const a = ARCH_ALIASES[raw];
  if (!a) {
    console.error(`Unknown arch "${raw}". Use one of: ${Object.keys(ARCH_ALIASES).join(', ')}.`);
    process.exit(1);
  }
  return a;
}

/** Can this host produce a runnable build for that target? */
function hostCanBuild(target) {
  const host = platform();
  if (target.platform === host) return { ok: true };
  if (host === 'linux' && target.platform !== 'linux') {
    return {
      ok: false,
      reason: `Cross-building ${target.platform} from Linux needs Wine for the packaging step, `
        + 'and the result would still be unsigned. Build it on a '
        + `${target.platform === 'darwin' ? 'macOS' : 'Windows'} runner instead - see `
        + 'ci/build-desktop.yml.',
    };
  }
  if (host === 'darwin') {
    // The archive layout is portable; signing is not, and Windows needs Wine.
    if (target.platform === 'win32') {
      return { ok: false, reason: 'Building a Windows .exe on macOS needs Wine.' };
    }
    return { ok: true, note: 'built on macOS; unsigned, so not notarised for distribution' };
  }
  if (host === 'win32') return { ok: true, note: 'unsigned unless an Authenticode certificate is configured' };
  return { ok: false, reason: `No packaging recipe for host ${host}.` };
}

function main() {
  const dryRun = flag('dry-run');
  const wantAll = flag('all');

  const onlyPlatform = value('platform') ? parseTarget(value('platform')) : null;
  const onlyArch = value('arch') ? parseArch(value('arch')) : null;

  let targets;
  if (wantAll) targets = TARGETS;
  else if (onlyPlatform) targets = TARGETS.filter((t) => t.platform === onlyPlatform);
  else targets = [{ platform: platform(), arch: onlyArch ?? arch() }];
  if (onlyArch) targets = targets.filter((t) => t.arch === onlyArch);
  if (targets.length === 0) {
    console.error('No targets matched. Check --platform/--arch.');
    process.exit(1);
  }

  /* The app is HTML + JS; the build has to exist before it can be packaged, and
     a stale `dist/` is the classic "my fix is not in the build" bug. */
  if (!existsSync('dist/index.html')) {
    console.log('dist/ is missing - building first.');
    if (!dryRun) execFileSync('node', ['scripts/check-standalone.mjs'], { stdio: 'inherit' });
    if (!dryRun) execFileSync('npx', ['vite', 'build'], { stdio: 'inherit' });
  }

  const refusals = [];
  for (const target of targets) {
    const { ok, reason, note } = hostCanBuild(target);
    const label = `${target.platform}-${target.arch}`;
    if (!ok) {
      refusals.push({ label, reason });
      continue;
    }
    /* A dry run is a plan, not an attempt - it should work on a fresh clone
       before the Electron binary has ever been downloaded. */
    if (!dryRun && !existsSync(join('node_modules', 'electron', 'dist'))) {
      console.error(
        '\nThe Electron binary is not installed, so nothing can be packaged yet.\n'
        + 'It is downloaded by Electron\'s own postinstall step, which needs network\n'
        + 'access to github.com/electron/electron/releases. Run:\n\n'
        + '  node node_modules/electron/install.js\n',
      );
      process.exit(1);
    }
    console.log(`\n=== ${label}${note ? ` (${note})` : ''} ===`);
    if (dryRun) {
      console.log(`would run: npx electron-packager ${APP_ROOT} "RPG Fighting Game Maker" `
        + `--platform=${target.platform} --arch=${target.arch} --out=${OUT}`);
      continue;
    }
    execFileSync(
      'npx',
      [
        'electron-packager', APP_ROOT, 'RPG Fighting Game Maker',
        `--platform=${target.platform}`,
        `--arch=${target.arch}`,
        `--out=${OUT}`,
        // Metadata for the packaged bundle.
        '--app-version=0.1.0',
        '--build-version=0.1.0',
        '--electron-version=' + readFileSync(join('node_modules', 'electron', 'package.json'), 'utf8').match(/"version":\s*"([^"]+)"/)[1],
        // A deterministic, minimal app: only what the app needs to run.
        '--ignore=^/tests',
        '--ignore=^/docs',
        '--ignore=^/scripts',
        '--ignore=^/samples',
        '--ignore=^/release',
        '--ignore=^/src$',
        '--ignore=^/dist-standalone',
        '--overwrite',
        // The package name is what the user double-clicks, so set it apart from
        // the npm package name (which is lowercase-hyphenated).
        '--executable-name=RPG Fighting Game Maker',
        '--app-bundle-id=com.rpgfightinggamemaker.app',
        ...(target.platform === 'win32'
          ? ['--win32metadata.CompanyName=RPG Fighting Game Maker',
            '--win32metadata.FileDescription=An RPG Maker-style engine with MUGEN fighting battles']
          : []),
      ],
      { stdio: 'inherit' },
    );
  }

  if (refusals.length > 0) {
    console.log('\nSkipped targets:');
    for (const { label, reason } of refusals) console.log(`  ${label}: ${reason}`);
    console.log('\nUse the GitHub Actions workflow for a complete matrix: it runs each target on its own runner, '
      + 'so nothing is cross-built and macOS/Windows signing is possible.');
  }

  if (!dryRun) {
    console.log(`\nPackaged builds are in ${OUT}/`);
    reportSizes();
  }
}

/** Print what came out, so a build that produced nothing is obvious. */
function reportSizes() {
  if (!existsSync(OUT)) return;
  for (const name of readdirSync(OUT)) {
    const path = join(OUT, name);
    try {
      const bytes = dirSize(path);
      console.log(`  ${name}  ${(bytes / 1024 / 1024).toFixed(1)} MB`);
    } catch {
      /* not a directory; ignore */
    }
  }
}

function dirSize(path) {
  let total = 0;
  for (const name of readdirSync(path)) {
    const child = join(path, name);
    const info = statSync(child);
    total += info.isDirectory() ? dirSize(child) : info.size;
  }
  return total;
}

main();
