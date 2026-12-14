const { app, BrowserWindow, Menu, ipcMain, dialog, shell } = require('electron');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');

const isDev = !!process.env.ELECTRON_START_URL;
let mainWindow = null;

function projectsRoot() {
  return path.join(app.getPath('userData'), 'projects');
}

async function ensureProjectsRoot() {
  await fs.mkdir(projectsRoot(), { recursive: true });
}

function safeId(id) {
  return String(id).replace(/[^a-zA-Z0-9_-]/g, '_');
}

async function listProjects() {
  await ensureProjectsRoot();
  const entries = await fs.readdir(projectsRoot(), { withFileTypes: true });
  const out = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    try {
      const raw = await fs.readFile(path.join(projectsRoot(), e.name, 'project.json'), 'utf8');
      const data = JSON.parse(raw);
      out.push({
        id: data.id,
        name: data.name,
        createdAt: data.createdAt,
        updatedAt: data.updatedAt,
        thumbnail: data.thumbnail || null,
        maps: data.maps ? data.maps.length : 0,
        actors: data.actors ? data.actors.length : 0,
        fighters: data.fighters ? data.fighters.length : 0,
      });
    } catch {
      /* ignore corrupted project */
    }
  }
  return out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

async function readProject(id) {
  await ensureProjectsRoot();
  const file = path.join(projectsRoot(), safeId(id), 'project.json');
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

async function writeProject(project) {
  await ensureProjectsRoot();
  if (!project || !project.id) throw new Error('Invalid project');
  const dir = path.join(projectsRoot(), safeId(project.id));
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, 'project.json');
  const tmp = file + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(project), 'utf8');
  await fs.rename(tmp, file);
  return { ok: true, path: file };
}

function buildMenu() {
  const send = (channel) => () => mainWindow && mainWindow.webContents.send(channel);
  const template = [
    {
      label: 'File',
      submenu: [
        { label: 'New Project…', accelerator: 'CmdOrCtrl+N', click: send('menu:new-project') },
        { label: 'Open Project…', accelerator: 'CmdOrCtrl+O', click: send('menu:open-project') },
        { type: 'separator' },
        { label: 'Save Project', accelerator: 'CmdOrCtrl+S', click: send('menu:save') },
        { label: 'Import Project (.rfgm)…', click: send('menu:import') },
        { label: 'Export Project (.rfgm)…', accelerator: 'CmdOrCtrl+Shift+S', click: send('menu:export') },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: send('menu:undo') },
        { label: 'Redo', accelerator: 'CmdOrCtrl+Shift+Z', click: send('menu:redo') },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'Game',
      submenu: [
        { label: '▶ Playtest', accelerator: 'F5', click: send('menu:playtest') },
        { label: 'Playtest From Current Map', accelerator: 'F6', click: send('menu:playtest-map') },
        { label: 'Fighter Test', accelerator: 'F7', click: send('menu:test-fighter') },
        { type: 'separator' },
        { label: 'Stop', accelerator: 'Shift+F5', click: send('menu:stop-playtest') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'MUGEN Import Guide',
          click: () => mainWindow && mainWindow.webContents.send('menu:help-mugen'),
        },
        {
          label: 'Ikemen GO on GitHub',
          click: () => shell.openExternal('https://github.com/ikemen-engine/Ikemen-GO'),
        },
        {
          label: 'About RPG Fighting Game Maker',
          click: () =>
            dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: 'About',
              message: 'RPG Fighting Game Maker',
              detail:
                'An RPG Maker-inspired creation suite with MUGEN / Ikemen GO style fighting battles.\n\nVersion 0.1.0',
            }),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1560,
    height: 980,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#10131a',
    title: 'RPG Fighting Game Maker',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());

  if (isDev) {
    mainWindow.loadURL(process.env.ELECTRON_START_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.handle('project:list', listProjects);
ipcMain.handle('project:load', (_e, id) => readProject(id));
ipcMain.handle('project:save', (_e, project) => writeProject(project));
ipcMain.handle('project:delete', async (_e, id) => {
  await fs.rm(path.join(projectsRoot(), safeId(id)), { recursive: true, force: true });
  return { ok: true };
});
ipcMain.handle('project:export', async (_e, project) => {
  const res = await dialog.showSaveDialog(mainWindow, {
    title: 'Export Project',
    defaultPath: `${safeId(project.name || 'project')}.rfgm`,
    filters: [{ name: 'RPG Fighting Game Maker Project', extensions: ['rfgm', 'json'] }],
  });
  if (res.canceled || !res.filePath) return { ok: false };
  await fs.writeFile(res.filePath, JSON.stringify(project), 'utf8');
  return { ok: true, path: res.filePath };
});
ipcMain.handle('project:import', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Import Project',
    properties: ['openFile'],
    filters: [{ name: 'RPG Fighting Game Maker Project', extensions: ['rfgm', 'json'] }],
  });
  if (res.canceled || !res.filePaths[0]) return { ok: false };
  const data = JSON.parse(await fs.readFile(res.filePaths[0], 'utf8'));
  return { ok: true, project: data };
});
ipcMain.handle('app:open-external', (_e, url) => {
  if (typeof url === 'string' && url.startsWith('https://')) return shell.openExternal(url);
  return false;
});

/* Package the playable HTML export as a desktop game. The renderer builds the
   standalone page (it owns the project) and sends it here, where the file
   system and the Electron runtime live. */
ipcMain.handle('game:export', async (_e, request) => {
  const { html, name, platform } = request ?? {};
  if (typeof html !== 'string' || html.length === 0) return { ok: false, error: 'There is no game to export.' };
  if (platform !== 'win32' && platform !== 'linux') return { ok: false, error: 'Unsupported platform.' };

  const safeName = String(name || 'game').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'game';
  const res = await dialog.showSaveDialog(mainWindow, {
    title: 'Export Playable Game',
    defaultPath: `${safeName}-${platform === 'win32' ? 'windows' : 'linux'}.zip`,
    filters: [{ name: 'Zip archive', extensions: ['zip'] }],
  });
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };

  const progress = (message) => {
    if (mainWindow) mainWindow.webContents.send('game:export-progress', message);
  };
  let workDir = null;
  try {
    const mod = await import('./gamePackage.mjs');
    workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rfgm-export-'));

    /* The host runtime is always reused; only another platform needs the
       packager, which is a dev dependency and may legitimately be absent. */
    let packager = null;
    if (platform !== process.platform) {
      try {
        ({ packager } = await import('@electron/packager'));
      } catch {
        packager = null;
      }
    }

    const { appDir } = await mod.buildGameApp({
      html,
      name,
      platform,
      workDir,
      runtime: mod.hostRuntime(),
      packager,
      electronVersion: process.versions.electron ?? null,
      hostPlatform: process.platform,
      onProgress: progress,
    });
    progress('Compressing the build…');
    await mod.zipDirectory(appDir, res.filePath);
    return { ok: true, path: res.filePath };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    if (workDir) await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
});

app.whenReady().then(() => {
  buildMenu();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
