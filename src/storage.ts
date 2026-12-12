/* =========================================================================
   Project storage. Uses the Electron bridge on the desktop and IndexedDB in
   a browser tab. Projects are a single JSON document, so this is simple.
   ========================================================================= */

import { Project, SCHEMA_VERSION } from './data/types';
import type { ProjectSummary } from './global';

export interface ProjectStorage {
  readonly desktop: boolean;
  list(): Promise<ProjectSummary[]>;
  load(id: string): Promise<Project>;
  save(project: Project): Promise<void>;
  remove(id: string): Promise<void>;
  exportProject(project: Project): Promise<boolean>;
  importProject(): Promise<Project | null>;
}

const DB_NAME = 'rfgm';
const DB_STORE = 'projects';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open project database.'));
  });
}

async function idbAll(): Promise<Project[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readonly');
    const request = tx.objectStore(DB_STORE).getAll();
    request.onsuccess = () => resolve(request.result as Project[]);
    request.onerror = () => reject(request.error);
  });
}

async function idbGet(id: string): Promise<Project | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readonly');
    const request = tx.objectStore(DB_STORE).get(id);
    request.onsuccess = () => resolve(request.result as Project | undefined);
    request.onerror = () => reject(request.error);
  });
}

async function idbPut(project: Project): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).put(project);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbDelete(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function normalizeProject(project: Project): Project {
  const safe = project as Project & Record<string, unknown>;
  const out: Project = {
    ...project,
    schemaVersion: SCHEMA_VERSION,
    maps: project.maps ?? [],
    commonEvents: project.commonEvents ?? [],
    switches: project.switches ?? [],
    variables: project.variables ?? [],
    tilesets: project.tilesets ?? [],
    actors: project.actors ?? [],
    classes: project.classes ?? [],
    skills: project.skills ?? [],
    items: project.items ?? [],
    weapons: project.weapons ?? [],
    armors: project.armors ?? [],
    enemies: project.enemies ?? [],
    troops: project.troops ?? [],
    states: project.states ?? [],
    fighters: project.fighters ?? [],
    stages: project.stages ?? [],
    assets: project.assets ?? [],
  };
  out.system = out.system ?? ({} as Project['system']);
  out.system.partyActorIds = out.system.partyActorIds ?? [];
  out.system.battleRounds = out.system.battleRounds ?? 1;
  out.system.battleTimer = out.system.battleTimer ?? 99;
  out.system.defaultStageId = out.system.defaultStageId ?? out.stages[0]?.id ?? '';
  /* Authored control defaults. Left absent when empty so a project only carries
     the block once a maker actually changes something; the input layer falls
     back to the engine defaults either way. */
  if (out.system.bindings) {
    const { player1, player2 } = out.system.bindings;
    out.system.bindings = {
      player1: player1 && typeof player1 === 'object' ? player1 : {},
      player2: player2 && typeof player2 === 'object' ? player2 : {},
    };
  }
  for (const map of out.maps) {
    map.layers = map.layers ?? [];
    map.events = map.events ?? [];
    map.encounters = map.encounters ?? [];
    map.battleStageId = map.battleStageId ?? out.system.defaultStageId;
  }
  void safe;
  return out;
}

export function projectSummary(project: Project): ProjectSummary {
  return {
    id: project.id,
    name: project.name,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    thumbnail: project.thumbnail,
    maps: project.maps.length,
    actors: project.actors.length,
    fighters: project.fighters.length,
  };
}

class BrowserStorage implements ProjectStorage {
  readonly desktop = false;

  async list(): Promise<ProjectSummary[]> {
    const projects = await idbAll();
    return projects
      .map(projectSummary)
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  async load(id: string): Promise<Project> {
    const project = await idbGet(id);
    if (!project) throw new Error('Project not found.');
    return normalizeProject(project);
  }

  async save(project: Project): Promise<void> {
    await idbPut(project);
  }

  async remove(id: string): Promise<void> {
    await idbDelete(id);
  }

  async exportProject(project: Project): Promise<boolean> {
    const blob = new Blob([JSON.stringify(project)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${project.name.replace(/[^\w\- ]+/g, '') || 'project'}.rfgm`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  }

  async importProject(): Promise<Project | null> {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.rfgm,.json,application/json';
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return resolve(null);
        try {
          const parsed = JSON.parse(await file.text()) as Project;
          resolve(normalizeProject(parsed));
        } catch {
          resolve(null);
        }
      };
      input.click();
    });
  }
}

class DesktopStorage implements ProjectStorage {
  readonly desktop = true;
  constructor(private bridge: NonNullable<Window['rfgm']>) {}

  async list(): Promise<ProjectSummary[]> {
    return this.bridge.listProjects();
  }

  async load(id: string): Promise<Project> {
    return normalizeProject(await this.bridge.loadProject(id));
  }

  async save(project: Project): Promise<void> {
    const result = await this.bridge.saveProject(project);
    if (!result.ok) throw new Error('Could not save the project.');
  }

  async remove(id: string): Promise<void> {
    await this.bridge.deleteProject(id);
  }

  async exportProject(project: Project): Promise<boolean> {
    const result = await this.bridge.exportProject(project);
    return result.ok;
  }

  async importProject(): Promise<Project | null> {
    const result = await this.bridge.importProject();
    if (!result.ok || !result.project) return null;
    return normalizeProject(result.project);
  }
}

let cached: ProjectStorage | null = null;

export function getStorage(): ProjectStorage {
  if (!cached) cached = window.rfgm ? new DesktopStorage(window.rfgm) : new BrowserStorage();
  return cached;
}
