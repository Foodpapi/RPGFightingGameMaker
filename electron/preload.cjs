const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('rfgm', {
  isDesktop: true,
  platform: process.platform,
  listProjects: () => ipcRenderer.invoke('project:list'),
  loadProject: (id) => ipcRenderer.invoke('project:load', id),
  saveProject: (project) => ipcRenderer.invoke('project:save', project),
  deleteProject: (id) => ipcRenderer.invoke('project:delete', id),
  exportProject: (project) => ipcRenderer.invoke('project:export', project),
  importProject: () => ipcRenderer.invoke('project:import'),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  onMenu: (channel, cb) => {
    const allowed = [
      'menu:new-project',
      'menu:open-project',
      'menu:save',
      'menu:import',
      'menu:export',
      'menu:undo',
      'menu:redo',
      'menu:playtest',
      'menu:playtest-map',
      'menu:test-fighter',
      'menu:stop-playtest',
      'menu:help-mugen',
    ];
    if (!allowed.includes(channel)) return () => {};
    const listener = () => cb();
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
});
