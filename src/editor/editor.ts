/* =========================================================================
   Editor shell: navigation, project header, autosave, undo/redo and tabs.
   ========================================================================= */

import { Project, EditorTab } from '../data/types';
import { deepClone } from '../util';
import { getStorage } from '../storage';
import { button, confirmDialog, h, icon, iconButton, openModal, toast } from '../ui';
import { EditorContext } from './context';
import { MapEditorView } from './mapEditor';
import { DatabaseEditorView } from './databaseEditor';
import { CommonEventsView } from './commonEventsEditor';
import { FightLabView } from './fightLab';
import { AssetsView } from './assetsEditor';
import { SystemEditorView } from './systemEditor';

interface TabDef {
  id: EditorTab;
  label: string;
  icon: string;
  group: string;
  count?: (project: Project) => number;
}

const TABS: TabDef[] = [
  { id: 'maps', label: 'Maps', icon: 'map', group: 'World', count: (p) => p.maps.length },
  { id: 'commonEvents', label: 'Common Events', icon: 'events', group: 'World', count: (p) => p.commonEvents.length },
  { id: 'database', label: 'Database', icon: 'database', group: 'Data', count: (p) => p.actors.length + p.enemies.length },
  { id: 'assets', label: 'Assets', icon: 'image', group: 'Data', count: (p) => p.assets.length },
  { id: 'fightLab', label: 'Fight Lab', icon: 'sword', group: 'Fighting', count: (p) => p.fighters.length },
  { id: 'system', label: 'System', icon: 'gear', group: 'Project' },
];

interface EditorPage {
  mount(): void;
  destroy?(): void;
}

type PageFactory = (root: HTMLElement, ctx: EditorContext) => EditorPage;

export class EditorApp {
  private project: Project;
  private root: HTMLElement;
  private onExit: () => void;
  private tab: EditorTab = 'maps';
  private pageHost: HTMLElement;
  private navHost: HTMLElement;
  private saveIndicator: HTMLElement;
  private statusEl: HTMLElement;
  private undoButton: HTMLButtonElement;
  private redoButton: HTMLButtonElement;
  private page: EditorPage | null = null;
  private game: import('../game/game').GameApp | null = null;
  private history: Project[] = [];
  private future: Project[] = [];
  private saveTimer: number | null = null;
  private saving = false;
  private queuedSave = false;
  private dirty = false;
  private menuCleanup: (() => void)[] = [];
  private maybeBeforeUnload = (event: BeforeUnloadEvent): void => {
    if (!this.dirty) return;
    event.preventDefault();
    event.returnValue = '';
  };

  private ctx: EditorContext;

  constructor(project: Project, root: HTMLElement, onExit: () => void) {
    this.project = project;
    this.root = root;
    this.onExit = onExit;
    const app = this;
    this.ctx = {
      get project() { return app.project; },
      checkpoint: () => this.checkpoint(),
      touch: () => this.touch(),
      saveNow: () => this.saveNow(),
      playtest: (mapId?: number) => this.playtest(mapId),
      testFight: (options) => this.testFight(options),
      setStatus: (text: string) => this.setStatus(text),
    };
    this.pageHost = h('main', { class: 'editor-page' });
    this.navHost = h('nav', { class: 'side-nav' });
    this.saveIndicator = h('span', { class: 'save-indicator', text: 'Saved' });
    this.statusEl = h('div', { class: 'side-nav-footer' });
    this.undoButton = iconButton('undo', 'Undo (Ctrl+Z)', () => this.undo());
    this.redoButton = iconButton('redo', 'Redo (Ctrl+Shift+Z)', () => this.redo());
    this.render();
  }

  /* --------------------------------- shell -------------------------------- */

  private render(): void {
    this.root.replaceChildren();
    const header = h('header', { class: 'editor-header' },
      h('div', { class: 'brand' },
        h('div', { class: 'brand-mark' }, 'R'),
        h('div', null,
          h('strong', { text: 'RPG Fighting' }),
          h('small', { text: 'Game Maker' }),
        ),
      ),
      h('button', {
        class: 'project-chip',
        title: 'Project menu',
        on: { click: () => this.openProjectMenu() },
      },
        this.project.thumbnail
          ? h('img', { src: this.project.thumbnail, alt: '' })
          : h('div', { class: 'brand-mark', style: { width: '26px', height: '26px', fontSize: '12px', borderRadius: '6px', boxShadow: 'none' } }, 'R'),
        h('span', { text: this.project.name }),
        h('span', { class: 'caret' }, icon('down', 13)),
      ),
      h('div', { class: 'header-actions' },
        this.saveIndicator,
        this.undoButton,
        this.redoButton,
        button('Playtest', { icon: 'play', variant: 'ghost', small: true, title: 'Playtest from the starting map (F5)', onClick: () => this.playtest() }),
        h('button', { class: 'btn btn-primary btn-sm playtest-btn', onClick: () => this.playtest(), title: 'Playtest (F5)' },
          icon('play', 14), h('span', { text: 'Play' })),
      ),
    );
    const shell = h('div', { class: 'editor' }, header, this.navHost, this.pageHost);
    this.root.append(shell);
    this.renderNav();
    this.mountTab();
    this.bindKeys();
    this.bindMenus();
    this.updateHistoryButtons();
    this.statusEl.replaceChildren(
      h('strong', { text: this.project.name }),
      h('span', { text: 'Autosave is on. Changes are written locally as you work.' }),
    );
    this.navHost.append(this.statusEl);
    window.addEventListener('beforeunload', this.maybeBeforeUnload);
  }

  private renderNav(): void {
    this.navHost.replaceChildren();
    let currentGroup = '';
    for (const tab of TABS) {
      if (tab.group !== currentGroup) {
        currentGroup = tab.group;
        this.navHost.append(h('div', { class: 'nav-section-label', text: currentGroup }));
      }
      const count = tab.count ? tab.count(this.project) : 0;
      const nav = h('button', {
        class: `nav-item ${this.tab === tab.id ? 'active' : ''}`,
        title: tab.label,
        on: {
          click: () => {
            if (this.tab === tab.id) return;
            this.tab = tab.id;
            this.renderNav();
            this.mountTab();
          },
        },
      }, icon(tab.icon, 16), h('span', { text: tab.label }), count ? h('span', { class: 'nav-count', text: String(count) }) : null);
      this.navHost.append(nav);
    }
  }

  private mountTab(): void {
    this.page?.destroy?.();
    this.pageHost.replaceChildren();
    this.pageHost.className = 'editor-page';
    const root = h('div');
    this.pageHost.append(root);
    let page: EditorPage;
    switch (this.tab) {
      case 'maps':
        page = new MapEditorView(root, this.ctx) as unknown as EditorPage;
        break;
      case 'database':
        page = new DatabaseEditorView(root, this.ctx) as unknown as EditorPage;
        break;
      case 'commonEvents':
        page = new CommonEventsView(root, this.ctx) as unknown as EditorPage;
        break;
      case 'fightLab':
        page = new FightLabView(root, this.ctx) as unknown as EditorPage;
        break;
      case 'assets':
        page = new AssetsView(root, this.ctx) as unknown as EditorPage;
        break;
      case 'system':
        page = new SystemEditorView(root, this.ctx) as unknown as EditorPage;
        break;
      default:
        page = { mount: () => {} };
    }
    this.page = page;
  }

  private setActiveTab(tab: EditorTab): void {
    if (this.tab === tab) return;
    this.tab = tab;
    this.renderNav();
    this.mountTab();
    this.navHost.append(this.statusEl);
  }

  /* --------------------------------- state -------------------------------- */

  checkpoint(): void {
    this.history.push(deepClone(this.project));
    if (this.history.length > 24) this.history.shift();
    this.future = [];
    this.updateHistoryButtons();
    this.dirty = true;
  }

  touch(): void {
    this.dirty = true;
    this.saveIndicator.textContent = 'Unsaved';
    this.saveIndicator.classList.remove('saving');
    this.scheduleSave();
  }

  private scheduleSave(): void {
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.saveNow();
    }, 900);
  }

  async saveNow(): Promise<void> {
    if (this.saving) {
      this.queuedSave = true;
      return;
    }
    this.saving = true;
    this.saveIndicator.textContent = 'Saving…';
    this.saveIndicator.classList.add('saving');
    try {
      this.project.updatedAt = new Date().toISOString();
      await getStorage().save(this.project);
      this.dirty = false;
      this.saveIndicator.textContent = 'Saved';
      this.saveIndicator.classList.remove('saving');
    } catch (error) {
      this.saveIndicator.textContent = 'Save failed';
      this.saveIndicator.classList.remove('saving');
      toast(error instanceof Error ? error.message : 'Could not save the project.', 'error');
    } finally {
      this.saving = false;
      if (this.queuedSave) {
        this.queuedSave = false;
        void this.saveNow();
      }
    }
  }

  /** Save and wait for any in-flight save to finish (used before leaving). */
  private async saveAndWait(): Promise<void> {
    await this.saveNow();
    for (let spins = 0; spins < 40 && this.saving; spins++) {
      await new Promise((resolve) => window.setTimeout(resolve, 25));
    }
    if (this.dirty) await this.saveNow();
  }

  private undo(): void {
    const previous = this.history.pop();
    if (!previous) return;
    this.future.push(deepClone(this.project));
    this.restore(previous);
  }

  private redo(): void {
    const next = this.future.pop();
    if (!next) return;
    this.history.push(deepClone(this.project));
    this.restore(next);
  }

  private restore(project: Project): void {
    this.project = project;
    this.updateHistoryButtons();
    this.renderNav();
    this.mountTab();
    this.navHost.append(this.statusEl);
    this.touch();
  }

  private updateHistoryButtons(): void {
    this.undoButton.disabled = this.history.length === 0;
    this.redoButton.disabled = this.future.length === 0;
  }

  private setStatus(text: string): void {
    const line = this.statusEl.querySelector('span');
    if (line) line.textContent = text;
  }

  /* ------------------------------- project menu ---------------------------- */

  private openProjectMenu(): void {
    const closeAll = (): void => modal.close();
    const save = button('Save Now', { icon: 'save', onClick: () => { closeAll(); void this.saveNow(); } });
    const exportBtn = button('Export .rfgm', {
      icon: 'download',
      onClick: () => {
        void (async () => {
          closeAll();
          const ok = await getStorage().exportProject(this.project);
          if (ok) toast('Project exported.', 'success');
        })();
      },
    });
    /* A playable build, not just a backup. `.rfgm` is an editor file: the person
       you send it to needs this editor to open it. The standalone export is one
       HTML file with the player and the project inlined, so it opens in a
       browser and plays. */
    const playable = button('Export HTML', {
      icon: 'play',
      onClick: () => {
        void (async () => {
          closeAll();
          await this.saveNow();
          try {
            const { downloadStandalone } = await import('../game/standalone');
            const { STANDALONE_SCRIPT, STANDALONE_STYLES } = await import('../game/standaloneAssets');
            const file = downloadStandalone(this.project, {
              script: STANDALONE_SCRIPT,
              styles: STANDALONE_STYLES,
            });
            const megabytes = (STANDALONE_SCRIPT.length + STANDALONE_STYLES.length) / 1_048_576;
            toast(`Exported ${file} (player ${megabytes.toFixed(1)} MB). Open it in any browser.`, 'success');
          } catch (error) {
            toast(error instanceof Error ? error.message : 'Could not build the playable export.', 'error');
          }
        })();
      },
    });
    /* Desktop builds wrap the same HTML export in a small Electron shell. The
       heavy lifting happens in the main process (`game:export`), which copies
       the installed runtime for this platform or asks the packager for another
       one. The bridge only exists in the desktop app. */
    const exportDesktop = (platform: 'win32' | 'linux'): void => {
      void (async () => {
        closeAll();
        await this.saveNow();
        const bridge = window.rfgm;
        if (!bridge?.exportGame) {
          toast('Desktop export is only available in the desktop app.', 'error');
          return;
        }
        const statusLine = h('p', { class: 'modal-text', text: 'Preparing the game…' });
        const statusModal = openModal({
          title: 'Export Playable Game',
          subtitle: platform === 'win32' ? 'Windows build (.exe)' : 'Linux build (.sh launcher)',
          body: h('div', { class: 'form-stack' },
            statusLine,
            h('p', { class: 'field-hint', text: 'This can take a minute: the game runtime is copied and compressed.' }),
          ),
          dismissible: false,
        });
        const unsubscribe = bridge.onGameExportProgress?.((message) => {
          statusLine.textContent = message;
        });
        try {
          const { buildStandaloneHtml } = await import('../game/standalone');
          const { STANDALONE_SCRIPT, STANDALONE_STYLES } = await import('../game/standaloneAssets');
          const html = buildStandaloneHtml(this.project, { script: STANDALONE_SCRIPT, styles: STANDALONE_STYLES });
          const result = await bridge.exportGame({ html, name: this.project.name, platform });
          unsubscribe?.();
          statusModal.close();
          if (result.ok) toast(`Exported ${result.path}`, 'success', 5000);
          else if (!result.canceled) toast(result.error ?? 'The export failed.', 'error', 5000);
        } catch (error) {
          unsubscribe?.();
          statusModal.close();
          toast(error instanceof Error ? error.message : 'Could not export the game.', 'error');
        }
      })();
    };
    const desktopExports = window.rfgm?.exportGame
      ? [
        button('Windows .exe', { icon: 'download', onClick: () => exportDesktop('win32') }),
        button('Linux .sh', { icon: 'download', onClick: () => exportDesktop('linux') }),
      ]
      : [];
    const duplicate = button('Duplicate Project', {
      icon: 'plus',
      onClick: () => {
        void (async () => {
          closeAll();
          const copy = deepClone(this.project);
          copy.id = `project_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
          copy.name = `${this.project.name} Copy`;
          copy.createdAt = new Date().toISOString();
          copy.updatedAt = copy.createdAt;
          await getStorage().save(copy);
          toast('Project duplicated. Find it on the welcome screen.', 'success');
        })();
      },
    });
    const back = button('All Projects', {
      icon: 'folder',
      variant: 'ghost',
      onClick: () => {
        void (async () => {
          closeAll();
          await this.saveNow();
          this.dispose();
          this.onExit();
        })();
      },
    });
    const modal = openModal({
      title: this.project.name,
      subtitle: 'Project actions',
      body: h('div', { class: 'form-stack' },
        h('div', { class: 'inline-row', style: { gap: '8px', flexWrap: 'wrap' } }, save, exportBtn, playable, ...desktopExports, duplicate),
        h('div', { style: { borderTop: '1px solid var(--border-soft)', paddingTop: '12px' } },
          h('div', { style: { fontSize: '12px', color: 'var(--muted-2)', marginBottom: '8px', lineHeight: '1.5' } },
            `${this.project.maps.length} maps · ${this.project.actors.length} actors · ${this.project.fighters.length} fighters · ${this.project.stages.length} stages`,
          ),
          h('div', { class: 'inline-row' }, back),
        ),
      ),
      actions: [],
    });
  }

  /* -------------------------------- playtest ------------------------------ */

  private async playtest(mapId?: number): Promise<void> {
    if (this.game) {
      toast('A playtest is already running.');
      return;
    }
    await this.saveNow();
    try {
      const { GameApp } = await import('../game/game');
      const exiting = mapId !== undefined;
      const game = new GameApp(this.project, {
        onExit: () => this.stopPlaytest(),
        startMapId: mapId,
        // "Playtest from current map" drops straight into the map; a normal
        // playtest starts from the title screen like a real player would.
        skipTitle: exiting,
      });
      this.game = game;
      game.mount();
      this.root.style.display = 'none';
      this.setStatus(exiting ? 'Playtesting from the current map…' : 'Playtest running…');
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Playtest failed to start.', 'error');
    }
  }

  /** Stop the playtest and return to the editor. */
  private stopPlaytest(): void {
    if (!this.game) return;
    const game = this.game;
    this.game = null;
    game.dispose();
    this.root.style.display = '';
    this.setStatus('Returned to the editor.');
    toast('Playtest stopped.', 'info');
  }

  private async testFight(options: { fighterId?: string; opponentId?: string; stageId?: string }): Promise<void> {
    const fighters = this.project.fighters;
    if (fighters.length === 0) { toast('Create a fighter first.', 'error'); return; }
    const p1 = fighters.find((f) => f.id === options.fighterId) ?? fighters[0];
    const p2 = fighters.find((f) => f.id === options.opponentId) ?? fighters.find((f) => f.id !== p1.id) ?? fighters[0];
    const stage = this.project.stages.find((s) => s.id === options.stageId)
      ?? this.project.stages.find((s) => s.id === this.project.system.defaultStageId)
      ?? this.project.stages[0];
    if (!stage) { toast('Create a stage first.', 'error'); return; }
    try {
      const { launchFightTest } = await import('./fightTest');
      launchFightTest(this.project, p1, p2, stage, () => {});
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not start the fight.', 'error');
    }
  }

  private bindKeys(): void {
    const handler = (event: KeyboardEvent): void => {
      if (!this.root.isConnected) { window.removeEventListener('keydown', handler); return; }
      const target = event.target as HTMLElement;
      const typing = target.matches('input, textarea, select') || target.isContentEditable;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void this.saveNow();
      } else if (mod && event.key.toLowerCase() === 'z' && !event.shiftKey && !typing) {
        event.preventDefault();
        this.undo();
      } else if (mod && (event.key.toLowerCase() === 'y' || (event.shiftKey && event.key.toLowerCase() === 'z')) && !typing) {
        event.preventDefault();
        this.redo();
      } else if (event.key === 'F5' && !event.shiftKey) {
        event.preventDefault();
        void this.playtest();
      } else if (event.key === 'F6') {
        event.preventDefault();
        const mapId = this.currentMapId();
        void this.playtest(mapId);
      } else if (event.key === 'F5' && event.shiftKey) {
        event.preventDefault();
        this.stopPlaytest();
      }
    };
    window.addEventListener('keydown', handler);
  }

  private currentMapId(): number | undefined {
    const page = this.page as unknown as { currentMapId?: number } | null;
    return this.tab === 'maps' && typeof page?.currentMapId === 'number' ? page.currentMapId : undefined;
  }

  private bindMenus(): void {
    const bridge = window.rfgm;
    if (!bridge) return;
    const bind = (channel: string, action: () => void): void => {
      this.menuCleanup.push(bridge.onMenu(channel, action));
    };
    bind('menu:save', () => void this.saveNow());
    bind('menu:undo', () => this.undo());
    bind('menu:redo', () => this.redo());
    bind('menu:playtest', () => void this.playtest());
    bind('menu:playtest-map', () => void this.playtest(this.currentMapId()));
    bind('menu:test-fighter', () => {
      this.setActiveTab('fightLab');
      void this.testFight({});
    });
    bind('menu:export', () => {
      void (async () => {
        await this.saveNow();
        const ok = await getStorage().exportProject(this.project);
        if (ok) toast('Project exported.', 'success');
      })();
    });
    bind('menu:import', () => {
      void (async () => {
        try {
          const project = await getStorage().importProject();
          if (!project) return;
          await getStorage().save(project);
          this.dispose();
          this.onExit();
        } catch {
          toast('That file could not be imported.', 'error');
        }
      })();
    });
    // New/Open both return to the project browser, which owns those dialogs.
    bind('menu:new-project', () => this.returnToBrowser(true));
    bind('menu:open-project', () => this.returnToBrowser(false));
    bind('menu:help-mugen', () => {
      openModal({
        title: 'Importing MUGEN Fighters',
        subtitle: 'Chars, stages, SFF, AIR, CNS and CMD',
        body: h('div', { class: 'form-stack' },
          h('p', { class: 'modal-text', text: 'In Fight Lab, drop a character or stage folder onto the import zone. The importer understands SFF v1 and v2 (PCX, PNG, RLE8, RLE5 and LZ5), AIR animations, CNS states, CMD commands, DEF files and ACT palettes.' }),
          h('p', { class: 'modal-text', text: 'Partial characters are welcome. Missing states, animations and commands are filled from the engine defaults so every import is playable. Warnings from the import appear in the result dialog.' }),
          h('p', { class: 'modal-text', text: 'MUGEN assets remain the property of their authors. Only import content you have permission to use.' }),
        ),
        actions: [],
      });
    });
    bind('menu:stop-playtest', () => this.stopPlaytest());
  }

  /** Leave the editor (optionally to open the "New Project" dialog). */
  private async returnToBrowser(newProject: boolean): Promise<void> {
    if (this.dirty) {
      const leave = await confirmDialog(
        'Save changes before leaving this project?',
        { title: 'Unsaved Changes', confirmLabel: 'Save and Leave' },
      );
      if (leave) await this.saveAndWait();
      else if (!(await confirmDialog('Discard unsaved changes?', { title: 'Leave Project', confirmLabel: 'Discard', danger: true }))) return;
    }
    this.dispose();
    if (newProject) window.__rfgmPendingNewProject = true;
    this.onExit();
  }

  /* ------------------------------- lifecycle ------------------------------- */

  dispose(): void {
    if (this.game) {
      this.game.dispose();
      this.game = null;
    }
    // Flush a scheduled autosave so closing the editor never drops edits.
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
      if (this.dirty) void this.saveNow();
    }
    for (const cleanup of this.menuCleanup) cleanup();
    this.menuCleanup = [];
    this.page?.destroy?.();
    window.removeEventListener('beforeunload', this.maybeBeforeUnload);
  }
}
