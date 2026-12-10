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
  }
}
