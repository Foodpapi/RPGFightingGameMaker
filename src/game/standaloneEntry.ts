/* =========================================================================
   The player that runs inside a standalone export.

   This is a separate entrypoint from `main.ts`: an exported game boots straight
   into the runtime with the project that was inlined into the page, and never
   pulls in the editor, the welcome screen or the asset browser. Vite builds it
   as its own bundle (see `scripts/build-standalone.mjs`), and the export dialog
   inlines that bundle into the HTML it writes.

   Keep this file tiny. Anything it imports lands in every exported game.
   ========================================================================= */

import '../styles.css';
import '../styles-game.css';
import { GameApp } from './game';
import { readStandalonePayload, STANDALONE_FORMAT } from './standalone';

function fail(message: string): void {
  const boot = document.getElementById('standalone-boot');
  const card = boot?.querySelector('.boot-card');
  if (card) {
    const line = document.createElement('p');
    line.textContent = message;
    line.style.color = '#e2725b';
    card.replaceChildren(line);
  }
  // Also surface it in the console: a player who reports "it is a black screen"
  // gives us nothing to work with otherwise.
  console.error(`[standalone] ${message}`);
}

function boot(): void {
  // A full viewport for the game: the export has no chrome around it.
  document.body.style.margin = '0';
  document.body.style.overflow = 'hidden';

  const { payload, error } = readStandalonePayload(document);
  if (error || !payload) {
    fail(error ?? 'This page does not contain a game export.');
    return;
  }

  const boot = document.getElementById('standalone-boot');
  boot?.remove();

  try {
    const game = new GameApp(payload.project, {
      skipTitle: payload.title === false && payload.startMapId !== undefined,
      startMapId: payload.startMapId,
      // There is no editor to return to, so exiting a standalone build reloads
      // the page, which is the only way back to the title screen.
      onExit: () => window.location.reload(),
    });
    game.mount();
    document.documentElement.dataset.rfgmStandalone = 'running';
  } catch (thrown) {
    fail(thrown instanceof Error ? thrown.message : 'The game could not start.');
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}

// A quick sanity check for the export dialog: the page says what it is.
if (document.body) document.body.dataset.rfgmStandaloneFormat = STANDALONE_FORMAT;
