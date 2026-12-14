/* =========================================================================
   Standalone export: turn a project into one self-contained HTML file.

   Until now a project could be exported as `.rfgm` JSON, which only the editor
   can open - there was no way to hand someone a playable copy of the game. This
   module builds a single HTML document with the player bundle, the styles and
   the whole project inlined, so the recipient opens a file and plays.

   Two decisions worth knowing:

   * Everything is inlined. A standalone build that lazy-loads chunks or fetch()es
     a project file breaks the moment it is opened from `file://` (CORS) or sent
     to someone who keeps it in a random folder. The player is small; the project
     JSON is usually the bulk of the file.

   * The project is passed as a `data-` attribute, not as a JSON string literal
     inside a `<script>`. JSON embedded in a script tag has to escape `</script>`
     and `<!--`, and gets it subtly wrong as soon as a project name contains
     them. HTML-escaped attribute text has no such failure mode, and `dataset`
     hands the code back a plain string.

   The build itself is pure - it takes the player script and stylesheet as
   arguments - so it can be tested without Vite.
   ========================================================================= */

import { Project } from '../data/types';

/** What a standalone page needs from the app shell. */
export interface StandaloneAssets {
  /** The compiled `standaloneEntry.ts`, as JavaScript text. */
  script: string;
  /** CSS text to inline (the player needs no CSS files at runtime). */
  styles: string;
}

export interface StandaloneOptions {
  /** Display name, also used for the document title. Defaults to the project name. */
  name?: string;
  /** Text under the title on the boot screen. */
  subtitle?: string;
  /**
   * Start at the title screen (default) or drop straight into the first map.
   * An export meant to be played should keep the title screen: it is the only
   * place the player can start a new game or load a save.
   */
  title?: boolean;
  /** Map to start on when `title` is false. Defaults to the first map. */
  startMapId?: number;
}

/** Everything the player needs to run one project. */
export interface StandalonePayload {
  project: Project;
  /** Which map to start on; 0/undefined means the title screen. */
  startMapId?: number;
  /** Show the title screen instead of dropping straight into the map. */
  title?: boolean;
  exportedAt: string;
}

export const STANDALONE_ATTRIBUTE = 'data-rfgm-project';
export const STANDALONE_FORMAT = 'rfgm-standalone';
export const STANDALONE_VERSION = 1;

/** Escape text for use inside a double-quoted HTML attribute. */
export function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * A `<script>` body must not be able to close its own tag. The player is our own
 * compiled bundle, but it embeds project data, so the guard is cheap insurance
 * against a project string that contains `</script`.
 */
export function escapeScript(script: string): string {
  return script.replace(/<\/script/gi, '<\\/script');
}

/** Filesystem-safe name for the exported file. */
export function standaloneFileName(project: Project): string {
  const base = project.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-');
  return `${base || 'game'}.html`;
}

export function buildStandalonePayload(project: Project, options: StandaloneOptions = {}): StandalonePayload {
  const wantsTitle = options.title !== false;
  return {
    project,
    // Without a title screen there is nowhere to start except a map, so fall
    // back to the first one rather than booting into nothing.
    startMapId: wantsTitle ? undefined : (options.startMapId ?? project.maps[0]?.id),
    title: wantsTitle,
    exportedAt: new Date().toISOString(),
  };
}

/**
 * The standalone document. `STANDALONE_ATTRIBUTE` carries the payload; the
 * boot script reads it, reports a missing project instead of failing silently,
 * and starts the real game runtime.
 */
export function buildStandaloneHtml(project: Project, assets: StandaloneAssets, options: StandaloneOptions = {}): string {
  const payload = buildStandalonePayload(project, options);
  const title = options.name ?? project.name ?? 'RPG Fighting Game';
  const subtitle = options.subtitle ?? '';
  const json = escapeAttribute(JSON.stringify(payload));
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeAttribute(title)}</title>
<style>
${assets.styles}
  html, body { margin: 0; height: 100%; background: #0b0e14; }
  #standalone-boot {
    position: fixed; inset: 0; display: flex; align-items: center; justify-content: center;
    background: #0b0e14; color: #cfd6e4; font: 14px/1.6 system-ui, sans-serif; z-index: 50;
  }
  #standalone-boot .boot-card { text-align: center; max-width: 32rem; padding: 2rem; }
  #standalone-boot h1 { font-size: 1.1rem; letter-spacing: .08em; text-transform: uppercase; margin: 0 0 .5rem; color: #f0a23a; }
  #standalone-boot p { margin: .25rem 0; color: #8a93a6; }
</style>
</head>
<body data-rfgm-format="${STANDALONE_FORMAT}" data-rfgm-version="${STANDALONE_VERSION}">
<div id="standalone-boot">
  <div class="boot-card">
    <h1>${escapeAttribute(title)}</h1>
    <p>${escapeAttribute(subtitle || 'Loading…')}</p>
  </div>
</div>
<script type="application/json" id="rfgm-standalone-payload" ${STANDALONE_ATTRIBUTE}="${json}"></script>
<script type="module">
${escapeScript(assets.script)}
</script>
</body>
</html>
`;
}

/**
 * Read the inlined project out of a standalone document. Used by the player on
 * boot and by the tests; it never throws, so a truncated or hand-edited export
 * reports a clear error rather than a blank screen.
 */
export function readStandalonePayload(root: ParentNode = document): { payload: StandalonePayload | null; error: string | null } {
  const holder = root.querySelector<HTMLElement>(`#rfgm-standalone-payload[${STANDALONE_ATTRIBUTE}]`);
  if (!holder) return { payload: null, error: 'This page does not contain a game export.' };
  const raw = holder.getAttribute(STANDALONE_ATTRIBUTE);
  if (!raw) return { payload: null, error: 'The exported game data is empty.' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { payload: null, error: 'The exported game data is corrupted.' };
  }
  const payload = parsed as StandalonePayload;
  if (!payload || typeof payload !== 'object' || !payload.project || !Array.isArray(payload.project.maps)) {
    return { payload: null, error: 'The exported game data is not an RPG Fighting Game project.' };
  }
  return { payload, error: null };
}

/** Trigger a download of the standalone build. No-op outside a DOM. */
export function downloadStandalone(project: Project, assets: StandaloneAssets, options: StandaloneOptions = {}): string {
  const html = buildStandaloneHtml(project, assets, options);
  const blob = new Blob([html], { type: 'text/html' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = standaloneFileName(project);
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return standaloneFileName(project);
}
