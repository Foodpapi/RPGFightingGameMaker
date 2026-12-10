/* =========================================================================
   Game save slots. Saves are small JSON documents kept in localStorage,
   separate from the project files. Three slots plus a "last used" pointer.
   ========================================================================= */

import { GameSave } from '../data/types';

const PREFIX = 'rfgm:save';
const LAST = 'rfgm:last-slot';

export const SAVE_SLOTS = 3;

export class SaveStore {
  private key(projectId: string, slot: number): string {
    return `${PREFIX}:${projectId}:${slot}`;
  }

  list(projectId: string): (GameSave | null)[] {
    return Array.from({ length: SAVE_SLOTS }, (_, index) => this.load(projectId, index + 1));
  }

  load(projectId: string, slot: number): GameSave | null {
    try {
      const raw = localStorage.getItem(this.key(projectId, slot));
      if (!raw) return null;
      const parsed = JSON.parse(raw) as GameSave;
      if (!parsed || parsed.version !== 1 || parsed.projectId !== projectId) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  write(save: GameSave): boolean {
    try {
      localStorage.setItem(this.key(save.projectId, save.slot), JSON.stringify(save));
      localStorage.setItem(`${LAST}:${save.projectId}`, String(save.slot));
      return true;
    } catch {
      return false;
    }
  }

  remove(projectId: string, slot: number): void {
    try {
      localStorage.removeItem(this.key(projectId, slot));
    } catch {
      /* ignore */
    }
  }

  latest(projectId: string): GameSave | null {
    try {
      const raw = localStorage.getItem(`${LAST}:${projectId}`);
      if (raw) {
        const slot = Number(raw);
        const save = this.load(projectId, slot);
        if (save) return save;
      }
    } catch {
      /* ignore */
    }
    let best: GameSave | null = null;
    for (const save of this.list(projectId)) {
      if (!save) continue;
      if (!best || save.savedAt > best.savedAt) best = save;
    }
    return best;
  }

  hasAny(projectId: string): boolean {
    return this.latest(projectId) !== null;
  }

  /** Remove all saves for a project (used when a project is deleted). */
  clearProject(projectId: string): void {
    for (let slot = 1; slot <= SAVE_SLOTS; slot++) this.remove(projectId, slot);
    try {
      localStorage.removeItem(`${LAST}:${projectId}`);
    } catch {
      /* ignore */
    }
  }
}

let store: SaveStore | null = null;

export function getSaveStore(): SaveStore {
  if (!store) store = new SaveStore();
  return store;
}
