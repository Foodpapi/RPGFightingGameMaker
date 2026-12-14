/* =========================================================================
   Welcome / project browser.
   ========================================================================= */

import { createDemoProject, createEmptyProject, createFightOnlyProject } from '../data/factory';
import { Project } from '../data/types';
import type { ProjectSummary } from '../global';
import { getStorage } from '../storage';
import { confirmDialog, formatRelative, h, icon, iconButton, openModal, toast } from '../ui';
import { makeTitleBackground } from '../data/art';
import { uid } from '../util';

export interface WelcomeHost {
  openEditor(project: Project): void;
  showHelp(): void;
}

let heroArt: string | null = null;

export class WelcomeScreen {
  private root: HTMLElement;
  private host: WelcomeHost;
  private projects: ProjectSummary[] = [];

  constructor(root: HTMLElement, host: WelcomeHost) {
    this.root = root;
    this.host = host;
  }

  async mount(): Promise<void> {
    this.root.className = 'welcome';
    this.root.replaceChildren(h('div', { class: 'welcome-inner' },
      h('div', { class: 'welcome-brand' },
        h('div', { class: 'brand-mark' }, 'R'),
        h('div', null,
          h('h1', { text: 'RPG Fighting Game Maker' }),
          h('p', { text: 'Worlds to explore. Fights to remember.' }),
        ),
      ),
      this.renderHero(),
      h('div', { class: 'section-head' },
        h('h3', { text: 'Your Projects' }),
        h('div', { class: 'inline-row' },
          h('button', { class: 'btn btn-ghost btn-sm', on: { click: () => this.importProject() } }, icon('upload', 14), h('span', { text: 'Import' })),
          h('button', { class: 'btn btn-primary btn-sm', on: { click: () => this.newProjectDialog() } }, icon('plus', 14), h('span', { text: 'New Project' })),
        ),
      ),
      h('div', { class: 'project-grid', id: 'project-grid' }),
      h('div', { class: 'welcome-footer' },
        h('span', { text: 'Projects are stored locally. Export a .rfgm file to back one up or move it to another machine.' }),
        h('span', { text: 'v0.1.0 · Built with an Ikemen GO–style fight engine' }),
      ),
    ));
    await this.refreshProjects();
    this.wireDropImport();
  }

  private renderHero(): HTMLElement {
    if (!heroArt) heroArt = makeTitleBackground('Cadence of the Chosen');
    return h('div', { class: 'welcome-hero' },
      h('div', null,
        h('h2', { html: 'Make an RPG.<br><em>Fight for every step.</em>' }),
        h('p', {
          text:
            'A complete RPG Maker–style creation suite where every battle becomes a 1-on-1 fighting game duel. ' +
            'Build maps and stories, design fighters and stages, then import your favourite MUGEN characters.',
        }),
        h('div', { class: 'hero-actions' },
          h('button', { class: 'btn btn-primary', on: { click: () => this.newProjectDialog('demo') } }, icon('play', 16), h('span', { text: 'Create Demo Adventure' })),
          h('button', { class: 'btn btn-ghost', on: { click: () => this.newProjectDialog() } }, icon('plus', 16), h('span', { text: 'Blank Project' })),
        ),
        h('div', { class: 'hero-stats' },
          h('div', { class: 'hero-stat' }, h('strong', { text: 'Maps & Events' }), h('span', { text: 'RPG Maker toolkit' })),
          h('div', { class: 'hero-stat' }, h('strong', { text: 'Fighting Battles' }), h('span', { text: 'Ikemen-style duels' })),
          h('div', { class: 'hero-stat' }, h('strong', { text: 'MUGEN Import' }), h('span', { text: 'SFF · AIR · CNS · DEF' })),
        ),
      ),
      h('div', { class: 'hero-preview' },
        h('img', { src: heroArt, alt: 'Game preview' }),
        h('div', { class: 'hero-preview-badge' }, icon('sparkles', 14), h('span', null, 'Demo world: ', h('strong', { text: 'Cadence of the Chosen' }))),
      ),
    );
  }

  private async refreshProjects(): Promise<void> {
    const grid = this.root.querySelector<HTMLElement>('#project-grid');
    if (!grid) return;
    try {
      this.projects = await getStorage().list();
    } catch {
      this.projects = [];
    }
    grid.replaceChildren();
    if (this.projects.length === 0) {
      grid.append(h('div', { class: 'welcome-empty' },
        icon('folder', 28),
        h('div', { text: 'No projects yet. Create one to start building.' }),
        h('div', { class: 'inline-row' },
          h('button', { class: 'btn btn-primary btn-sm', on: { click: () => this.newProjectDialog('demo') } }, h('span', { text: 'Create the demo adventure' })),
        ),
      ));
      return;
    }
    for (const project of this.projects) {
      const card = h('div', { class: 'project-card', on: { click: () => this.open(project.id) } },
        h('div', {
          class: 'project-thumb',
          style: project.thumbnail ? { backgroundImage: `url("${project.thumbnail}")` } : {},
        }, project.thumbnail ? null : icon('map', 26)),
        h('div', { class: 'project-body' },
          h('h4', { text: project.name }),
          h('div', { class: 'project-meta' },
            h('span', { text: `Updated ${formatRelative(project.updatedAt)}` }),
            project.maps !== undefined ? h('span', { text: `${project.maps} map${project.maps === 1 ? '' : 's'}` }) : null,
            project.fighters !== undefined ? h('span', { text: `${project.fighters} fighters` }) : null,
          ),
          h('div', { class: 'project-card-actions' },
            iconButton('download', 'Export project', () => void this.exportProject(project.id)),
            iconButton('trash', 'Delete project', () => void this.deleteProject(project), { danger: true }),
          ),
        ),
      );
      grid.append(card);
    }
  }

  private async open(id: string): Promise<void> {
    try {
      const project = await getStorage().load(id);
      this.host.openEditor(project);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not open the project.', 'error');
    }
  }

  async openProject(project: Project): Promise<void> {
    this.host.openEditor(project);
  }

  /** Public entry point used by the application menu. */
  openNewProjectDialog(preset: 'demo' | 'blank' | 'fight' = 'demo'): void {
    this.newProjectDialog(preset);
  }

  /** Public entry point used by the application menu. */
  async importProjectFile(): Promise<void> {
    await this.importProject();
  }

  private async exportProject(id: string): Promise<void> {
    try {
      const project = await getStorage().load(id);
      const ok = await getStorage().exportProject(project);
      if (ok) toast('Project exported.', 'success');
    } catch {
      toast('Export failed.', 'error');
    }
  }

  private async deleteProject(project: ProjectSummary): Promise<void> {
    const yes = await confirmDialog(`Delete “${project.name}” permanently? This cannot be undone.`, {
      title: 'Delete Project', confirmLabel: 'Delete', danger: true,
    });
    if (!yes) return;
    await getStorage().remove(project.id);
    toast('Project deleted.', 'info');
    await this.refreshProjects();
  }

  private async importProject(): Promise<void> {
    try {
      const project = await getStorage().importProject();
      if (!project) return;
      // Give imported projects a fresh ID when they collide with an existing one.
      const existing = await getStorage().list();
      if (existing.some((p) => p.id === project.id)) {
        project.id = uid('project');
        project.name = `${project.name} (Imported)`;
      }
      project.updatedAt = new Date().toISOString();
      await getStorage().save(project);
      toast(`Imported “${project.name}”.`, 'success');
      this.host.openEditor(project);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Import failed.', 'error');
    }
  }

  private newProjectDialog(preset: 'demo' | 'blank' | 'fight' = 'demo'): void {
    let template: 'demo' | 'blank' | 'fight' = preset;
    const nameInput = h('input', { class: 'input', type: 'text', placeholder: 'My Adventure' });
    nameInput.value = preset === 'demo' ? 'Cadence of the Chosen' : preset === 'fight' ? 'Fight Lab' : 'My Adventure';
    const create = async (): Promise<void> => {
      const name = nameInput.value.trim() || 'Untitled Adventure';
      modal.close();
      await this.buildProject(template, name);
    };
    const cards: HTMLElement[] = [];
    const renderTemplates = (): void => {
      const definitions: { id: 'demo' | 'blank' | 'fight'; title: string; text: string }[] = [
        { id: 'demo', title: 'Full Demo Adventure', text: 'Cadence of the Chosen: a teaching quest across seven maps where every enemy trains one fighting-game habit before the final boss.' },
        { id: 'blank', title: 'Blank RPG', text: 'A minimal world with one starter map, hero, fighter and stage. Build your own story from scratch.' },
        { id: 'fight', title: 'Fight Lab Only', text: 'Just the fighting-game tools and a versus lab. Great for MUGEN imports and character design.' },
      ];
      for (const card of cards) card.remove();
      cards.length = 0;
      definitions.forEach((def) => {
        const card = h('button', {
          class: `template-card ${template === def.id ? 'selected' : ''}`,
          on: {
            click: () => {
              template = def.id;
              if (nameInput.value === 'Cadence of the Chosen' || nameInput.value === 'My Adventure' || nameInput.value === 'Fight Lab') {
                nameInput.value = def.id === 'demo' ? 'Cadence of the Chosen' : def.id === 'fight' ? 'Fight Lab' : 'My Adventure';
              }
              renderTemplates();
            },
          },
        }, h('strong', { text: def.title }), h('span', { text: def.text }));
        cards.push(card);
        templateGrid.append(card);
      });
    };
    const templateGrid = h('div', { class: 'template-grid' });
    renderTemplates();
    const modal = openModal({
      title: 'New Project',
      subtitle: 'Choose a starting point. You can change everything later.',
      body: h('div', { class: 'form-stack' },
        h('label', { class: 'field' }, h('span', { class: 'field-label', text: 'Project Name' }), nameInput),
        templateGrid,
      ),
      actions: [],
    });
    // Replace footer with custom actions after creation (openModal needs them upfront).
    const footer = modal.root.querySelector<HTMLElement>('.modal-foot');
    const cancel = h('button', { class: 'btn btn-ghost', on: { click: () => modal.close() } }, h('span', { text: 'Cancel' }));
    const createBtn = h('button', { class: 'btn btn-primary', on: { click: () => void create() } }, h('span', { text: 'Create Project' }));
    if (footer) footer.append(cancel, createBtn);
    else modal.body.append(h('div', { class: 'inline-row' }, cancel, createBtn));
    nameInput.focus();
    nameInput.select();
    nameInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') void create();
    });
  }

  private async buildProject(template: 'demo' | 'blank' | 'fight', name: string): Promise<void> {
    const loading = h('div', { class: 'modal-overlay' },
      h('div', { class: 'modal', style: { width: '320px' } },
        h('div', { class: 'modal-body', style: { textAlign: 'center', padding: '34px 20px' } },
          h('div', { class: 'spinner' }),
          h('div', { text: template === 'demo' ? 'Building the demo world…' : 'Creating project…' }),
          h('div', { style: { color: 'var(--muted-2)', fontSize: '11px', marginTop: '6px' }, text: 'Generating art, fighters and stages.' }),
        ),
      ),
    );
    document.body.append(loading);
    await new Promise((resolve) => setTimeout(resolve, 40));
    try {
      const project = template === 'demo'
        ? createDemoProject(name)
        : template === 'fight'
          ? createFightOnlyProject(name)
          : createEmptyProject(name);
      await getStorage().save(project);
      loading.remove();
      this.host.openEditor(project);
      await this.refreshProjects();
    } catch (error) {
      loading.remove();
      toast(error instanceof Error ? error.message : 'Could not create the project.', 'error');
    }
  }

  private wireDropImport(): void {
    const onDrop = async (event: DragEvent): Promise<void> => {
      event.preventDefault();
      const file = event.dataTransfer?.files?.[0];
      if (!file) return;
      try {
        const project = JSON.parse(await file.text()) as Project;
        if (!project.id || !project.maps) throw new Error('Not a project file.');
        const existing = await getStorage().list();
        if (existing.some((p) => p.id === project.id)) project.id = uid('project');
        project.updatedAt = new Date().toISOString();
        await getStorage().save(project);
        toast(`Imported “${project.name}”.`, 'success');
        this.host.openEditor(project);
      } catch {
        toast('That file is not a valid .rfgm project.', 'error');
      }
    };
    window.addEventListener('dragover', (event) => {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
    });
    window.addEventListener('drop', (event) => void onDrop(event));
  }
}
