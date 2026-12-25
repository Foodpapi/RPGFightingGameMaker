/* =========================================================================
   Project storage. Uses the Electron bridge on the desktop and IndexedDB in
   a browser tab. Projects are a single JSON document, so this is simple.
   ========================================================================= */

import { Project, SCHEMA_VERSION } from './data/types';
import { resolveCadenceSettings } from './cadencev6/settings';
import { DEFAULT_FLOOR_LINE, DEFAULT_STAGE_ZOOM } from './data/art';
import { VIEW_TOP, VIEW_HEIGHT, clampFloorLine } from './fight/framing';

/** The floor line native stages were generated with before the framing change. */
const OLD_NATIVE_FLOOR = 176;
/** Where that line sat as a fraction of the view: (176 - 60) / 180. */
const OLD_NATIVE_LINE = (OLD_NATIVE_FLOOR - 60) / 180;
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
  // Keep the block absent on legacy projects so their original presentation is
  // unchanged. New/edited projects store a complete normalized settings object.
  if (out.system.cadence) out.system.cadence = resolveCadenceSettings(out.system.cadence);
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
  /* Class mechanics and the per-character moves fitted to them are optional:
     a project authored before classes taught inputs loads as stat-blocks-only,
     and the editor offers the presets from there. Normalise the shape so the
     rest of the app can read `mechanics` and `moves` without null checks. */
  for (const cls of out.classes) {
    if (!Array.isArray(cls.mechanics)) cls.mechanics = [];
  }
  for (const fighter of out.fighters) {
    if (!Array.isArray(fighter.moves)) fighter.moves = [];
  }
  for (const stage of out.stages) migrateNativeStage(stage);
  for (const stage of out.stages) migrateFloorFraming(stage);
  for (const fighter of out.fighters) normalizeFighterOverrides(fighter);
  for (const map of out.maps) {
    map.layers = map.layers ?? [];
    map.events = map.events ?? [];
    map.encounters = map.encounters ?? [];
    map.battleStageId = map.battleStageId ?? out.system.defaultStageId;
  }
  void safe;
  return out;
}

/**
 * Bring a stage created by an older build up to the current framing.
 *
 * Native stages used to put the floor at y = 200 and start at `zoom = 1`. The
 * renderer's view is 180 world units tall and the floor line is its fixed
 * point, so that floor line hung the fighters off the bottom of the canvas:
 * the sample character was drawn 1272px tall on a 540px canvas, with his feet
 * below the screen. Native stages now use a floor of 176 and open at
 * `DEFAULT_STAGE_ZOOM`.
 *
 * The test is the exact old default (`source: 'native'`, `floorY === 200`,
 * `zoom === 1`), so a stage a maker has already adjusted is left alone, and
 * imported MUGEN stages - whose `zoffset` *is* their floor and whose art is
 * authored against it - are never touched.
 */
function migrateNativeStage(stage: Project['stages'][number]): void {
  if (stage.source !== 'native' || stage.floorY !== 200) return;
  /* A file written before stages carried a zoom has none; the engine treats
     that as 1, which is exactly the framing being migrated away from. */
  if ((stage.zoom ?? 1) !== 1) return;
  const delta = stage.floorY - OLD_NATIVE_FLOOR;
  stage.floorY = OLD_NATIVE_FLOOR;
  /* Everything at or below the old floor line moves up with it, so ground and
     foreground art stays glued to the fighters' feet. */
  for (const layer of stage.layers) {
    if (layer.y >= 200 - 8) layer.y -= delta;
  }
  stage.zoom = DEFAULT_STAGE_ZOOM;
}

/**
 * Give every stage an explicit floor framing.
 *
 * Stages used to derive their floor line from `floorY` alone, which put the
 * fighters' feet about 64% of the way down the screen: a band of empty sky on
 * top of the frame and the ground trimmed short at the bottom. The line is now
 * a stage property, and the native default is 85% down - feet near the floor of
 * the screen, where a fighting game's ground belongs.
 *
 * A stage saved before this existed has no `floor`. Imported stages are left
 * exactly where their author put them (their `zoffset` is the composition);
 * native stages on the old default move to the new one, and the art that was
 * pinned to the old floor line moves with it so the ground still meets the
 * fighters' feet. A stage a maker has already re-framed is never touched.
 */
function migrateFloorFraming(stage: Project['stages'][number]): void {
  if (stage.floor) {
    stage.floor.line = clampFloorLine(stage.floor.line);
    return;
  }
  const legacyLine = clampFloorLine((stage.floorY - VIEW_TOP) / VIEW_HEIGHT);
  stage.floor = { src: '', line: legacyLine, thickness: 80 };
  if (stage.source === 'mugen') return;
  if (Math.abs(legacyLine - OLD_NATIVE_LINE) > 0.005) return;
  stage.floor.line = DEFAULT_FLOOR_LINE;
  const oldFloor = stage.floorY;
  stage.floorY = VIEW_TOP + DEFAULT_FLOOR_LINE * VIEW_HEIGHT;
  const delta = stage.floorY - oldFloor;
  for (const layer of stage.layers) {
    if (layer.y >= oldFloor - 8) layer.y += delta;
  }
}

/**
 * Keep the editor's overrides in a shape the renderer can trust.
 *
 * Overrides are presentation only and are stored beside the imported fighter,
 * so normalising them can never damage the original art, states or hitboxes.
 * Absent values are dropped rather than written as `undefined`, so a fighter
 * with no tweaks carries no override block at all.
 */
function normalizeFighterOverrides(fighter: Project['fighters'][number]): void {
  const raw = fighter.overrides;
  if (!raw || typeof raw !== 'object') {
    delete fighter.overrides;
    return;
  }
  const clean: NonNullable<Project['fighters'][number]['overrides']> = {};
  const num = (value: unknown, min: number, max: number): number | undefined => {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n)) return undefined;
    return Math.max(min, Math.min(max, n));
  };
  const scale = num(raw.scale, 0.1, 8);
  if (scale !== undefined && scale !== 1) clean.scale = scale;
  const scaleX = num(raw.scaleX, 0.1, 8);
  if (scaleX !== undefined) clean.scaleX = scaleX;
  const scaleY = num(raw.scaleY, 0.1, 8);
  if (scaleY !== undefined) clean.scaleY = scaleY;
  const offsetX = num(raw.offsetX, -400, 400);
  if (offsetX) clean.offsetX = offsetX;
  const offsetY = num(raw.offsetY, -400, 400);
  if (offsetY) clean.offsetY = offsetY;
  if (raw.mirror === true) clean.mirror = true;
  if (Object.keys(clean).length === 0) delete fighter.overrides;
  else fighter.overrides = clean;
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
