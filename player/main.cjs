/* =========================================================================
   Electron shell for an exported game.

   A standalone export is one HTML file; this shell turns it into a desktop
   app. It is deliberately tiny and dependency-free: a window that loads
   `game.html`, no menu, no Node access from the page, and F11 for fullscreen.

   `scripts/package-game.mjs` (and the editor's export dialog) copy this file
   next to the exported HTML and package the result with an Electron runtime.
   ========================================================================= */

const { app, BrowserWindow, Menu, shell } = require('electron');
const path = require('node:path');

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 720,
    minWidth: 640,
    minHeight: 360,
    backgroundColor: '#04060a',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      // The game is untrusted-ish content (it embeds a project file), so it
      // gets a plain sandboxed page with no bridge to the main process.
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.loadFile(path.join(__dirname, 'game.html'));

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') {
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
      event.preventDefault();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  // A game has no application menu; the in-game pause menu is the menu.
  Menu.setApplicationMenu(null);
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  app.quit();
});
