import { Project } from './data/types';

export interface DesktopBridge {
  isDesktop: true;
  platform: string;
  listProjects(): Promise<ProjectSummary[]>;
  loadProject(id: string): Promise<Project>;
  saveProject(project: Project): Promise<{ ok: boolean; path?: string }>;
  deleteProject(id: string): Promise<{ ok: boolean }>;
  exportProject(project: Project): Promise<{ ok: boolean; path?: string }>;
  importProject(): Promise<{ ok: boolean; project?: Project }>;
  openExternal(url: string): Promise<boolean>;
  /** Ask the project browser to open its New Project dialog. */
  openNewProject?(): void;
  onMenu(channel: string, callback: () => void): () => void;
}

export interface ProjectSummary {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  thumbnail?: string | null;
  maps?: number;
  actors?: number;
  fighters?: number;
}

declare global {
  interface Window {
    rfgm?: DesktopBridge;
    /** Bridge hook installed by the welcome screen (desktop builds). */
    __rfgmOpenNewProject?: () => void;
    /** Set by the editor so the project browser opens "New Project" on return. */
    __rfgmPendingNewProject?: boolean;
  }
}
