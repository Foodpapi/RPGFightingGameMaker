/* =========================================================================
   RPG Fighting Game Maker — application entrypoint.
   Switches between the welcome/project browser and the full editor.
   ========================================================================= */

import './styles.css';
import './styles-game.css';
import { Project } from './data/types';
import { WelcomeScreen } from './editor/welcome';
import { EditorApp } from './editor/editor';
import { h, openModal, toast } from './ui';

const root = document.getElementById('app');
if (!root) throw new Error('Application root is missing.');

let editor: EditorApp | null = null;
let welcome: WelcomeScreen | null = null;
let welcomeBindings: (() => void)[] = [];

function disposeCurrent(): void {
  editor?.dispose();
  editor = null;
  welcome = null;
  delete window.__rfgmOpenNewProject;
  for (const binding of welcomeBindings) binding();
  welcomeBindings = [];
  root!.replaceChildren();
  root!.style.display = '';
}

async function showWelcome(): Promise<void> {
  disposeCurrent();
  const screen = new WelcomeScreen(root!, {
    openEditor: (project) => openEditor(project),
    showHelp: () => showMugenHelp(),
  });
  welcome = screen;
  await screen.mount();
  window.__rfgmOpenNewProject = () => screen.openNewProjectDialog();
  bindWelcomeMenus(screen);
  if (window.__rfgmPendingNewProject) {
    delete window.__rfgmPendingNewProject;
    screen.openNewProjectDialog();
  }
}

function openEditor(project: Project): void {
  if (editor) return;
  welcome = null;
  root!.replaceChildren();
  editor = new EditorApp(project, root!, () => {
    editor?.dispose();
    editor = null;
    void showWelcome();
  });
}

function bindWelcomeMenus(screen: WelcomeScreen): void {
  const bridge = window.rfgm;
  if (!bridge) return;
  welcomeBindings.push(
    bridge.onMenu('menu:new-project', () => screen.openNewProjectDialog()),
    bridge.onMenu('menu:open-project', () => { /* Projects are listed on screen. */ }),
    bridge.onMenu('menu:import', () => void screen.importProjectFile()),
    bridge.onMenu('menu:help-mugen', () => showMugenHelp()),
  );
}

function showMugenHelp(): void {
  const modal = openModal({
    title: 'MUGEN & Ikemen GO Import',
    subtitle: 'Playable imports, not just pictures',
    body: h('div', { class: 'form-stack' },
      h('p', { class: 'modal-text', text: 'The Fight Lab accepts character and stage folders from MUGEN or Ikemen GO. It reads DEF, SFF (v1/v2), AIR, CNS, CMD and ACT files directly in the app.' }),
      h('p', { class: 'modal-text', text: 'Imported characters run on the same 2D fighting engine as native fighters: movement, guarding, hit reactions, combos, projectiles, throws and knockdowns are all supported. Missing pieces are filled with built-in fallback states so partial characters remain playable.' }),
      h('p', { class: 'modal-text', text: 'Start in Fight Lab → Import MUGEN. Drop an entire folder, then test the character against any opponent in the versus test.' }),
      h('p', { class: 'field-hint', text: 'MUGEN assets remain the property of their original authors. Import only content you are permitted to use.' }),
    ),
    actions: [],
  });
  void modal;
}

window.addEventListener('error', (event) => {
  console.error(event.error ?? event.message);
});

window.addEventListener('unhandledrejection', (event) => {
  console.error(event.reason);
  const message = event.reason instanceof Error ? event.reason.message : 'An unexpected error occurred.';
  toast(message, 'error');
});

void showWelcome();
