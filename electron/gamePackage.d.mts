/* Types for electron/gamePackage.mjs, which is plain JS so the Electron main
   process can load it without a build step. */

export type GamePlatform = 'win32' | 'linux';

export interface GameRuntime {
  /** Directory containing the Electron executable and its resources. */
  dir: string;
  /** The executable's file name inside `dir`, e.g. `electron.exe`. */
  exeBaseName: string;
}

export interface BuildGameAppOptions {
  html: string;
  name: string;
  platform: GamePlatform;
  workDir: string;
  runtime?: GameRuntime | null;
  packager?: ((options: Record<string, unknown>) => Promise<string[] | string>) | null;
  electronVersion?: string | null;
  arch?: string;
  hostPlatform?: string;
  onProgress?: (message: string) => void;
}

export interface BuildGameAppResult {
  appDir: string;
  executableName: string;
  executablePath: string;
}

export const GAME_PLATFORMS: GamePlatform[];
export const PLATFORM_LABELS: Record<GamePlatform, string>;

export function sanitizeGameName(name: string): string;
export function gameSlug(name: string): string;
export function gameExecutableName(name: string, platform: GamePlatform): string;
export function playerPackageJson(name: string): string;
export function stagePlayerApp(
  appDir: string,
  options: { html: string; name: string; mainSource?: string },
): Promise<string>;
export function copyElectronRuntime(options: {
  runtimeDir: string;
  outDir: string;
  exeBaseName: string;
  exeName: string;
}): Promise<string>;
export function linuxLauncherScript(exeName: string, displayName: string): string;
export function writeLinuxLauncher(outDir: string, exeName: string, displayName: string): Promise<string>;
export function zipDirectory(srcDir: string, zipPath: string): Promise<string>;
export function crossBuildHint(platform: string, hostPlatform: string): string;
export function buildGameApp(options: BuildGameAppOptions): Promise<BuildGameAppResult>;
export function hostRuntime(execPath?: string): GameRuntime;
