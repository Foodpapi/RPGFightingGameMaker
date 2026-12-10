import { Project } from '../data/types';

/** Services the editor tabs use to mutate and persist the project. */
export interface EditorContext {
  readonly project: Project;
  /** Snapshot the project for undo before a mutation. */
  checkpoint(): void;
  /** Mark the project dirty and autosave. */
  touch(): void;
  /** Save immediately. */
  saveNow(): Promise<void>;
  /** Launch the playtest, optionally at a map. */
  playtest(mapId?: number): void;
  /** Open the fight lab's versus test with optional selections. */
  testFight(options: { fighterId?: string; opponentId?: string; stageId?: string }): void;
  /** Transient status text in the footer. */
  setStatus(text: string): void;
}
