'use strict';

// The Survivor Studio desktop app's main window: it runs the SAME web UI (character viewer,
// translations, scene menu, export, optional cloud sign-in/share) built for the desktop
// (web/dist-desktop). Native file access comes from ../preload.js, so it can open the game anywhere,
// including C:\Program Files. The icon-maker is a separate app / download.

const { app, BrowserWindow, ipcMain, dialog, Menu, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { installUpdateCheck } = require('./update');

const INDEX = path.join(__dirname, '..', '..', 'web', 'dist-desktop', 'index.html');
let mainWin = null;

// Gunworks Studio opens a session with a pz-survivor-studio:// link; one window takes every link.
const LINK_SCHEME = 'pz-survivor-studio';
const linkIn = (argv) => argv.find((a) => typeof a === 'string' && a.startsWith(LINK_SCHEME + '://')) || null;
let pendingLink = linkIn(process.argv);
if (process.defaultApp) app.setAsDefaultProtocolClient(LINK_SCHEME, process.execPath, [app.getAppPath()]);
else app.setAsDefaultProtocolClient(LINK_SCHEME);
if (!app.requestSingleInstanceLock()) app.quit();

// The Gunworks session the page has open, so its end reaches Gunworks even when the window closes mid-write.
const LINK_DIR = path.join(process.env.APPDATA || path.join(require('os').homedir(), '.config'), 'rcpz-link');
let activeLink = null;
function closeLink() {
  if (!activeLink) return;
  try {
    const status = JSON.parse(activeLink.status);
    fs.writeFileSync(path.join(LINK_DIR, activeLink.folder, 'status.json'), JSON.stringify({ ...status, type: 'closed', at: Date.now() }));
  } catch { /* Gunworks falls back to the missing heartbeat */ }
  activeLink = null;
}
app.on('second-instance', (_e, argv) => {
  const url = linkIn(argv);
  if (!mainWin) { if (url) pendingLink = url; return; }
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.focus();
  if (url) mainWin.webContents.send('gwlink:open', url);
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1360, height: 900, minWidth: 900, minHeight: 600,
    title: 'PZ Survivor Studio',
    backgroundColor: '#1e1e22',
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // The preload needs Node's fs to expose the native file bridge; a sandboxed preload can't
      // require('fs'), so disable the sandbox (contextIsolation still isolates the page).
      sandbox: false,
      // The window only ever loads our own local build; turning off webSecurity lets it load ES
      // modules over file:// and reach the sign-in/share backend (cross-origin) without a CORS shim.
      webSecurity: false,
      backgroundThrottling: false,
    },
  });
  win.loadFile(INDEX);
  // external links (Discord, Ko-fi, Steam, share URLs) open in the OS browser, not a new window
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // Electron gives the page's unsaved-edits guard no dialog of its own and silently keeps the window open.
  win.webContents.on('will-prevent-unload', (e) => {
    const choice = dialog.showMessageBoxSync(win, { type: 'question', buttons: ['Leave', 'Stay'], defaultId: 1, cancelId: 1, title: 'PZ Survivor Studio', message: 'Unsaved pose edits', detail: 'Leave anyway?' });
    if (choice === 0) e.preventDefault();
  });
  win.on('closed', () => { mainWin = null; closeLink(); });
  return win;
}

function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'File', submenu: [{ role: 'quit' }] },
    { label: 'View', submenu: [
      { role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' },
      { type: 'separator' },
      { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
      { type: 'separator' }, { role: 'togglefullscreen' },
    ] },
  ]));
}

app.whenReady().then(() => {
  ipcMain.handle('pzdesktop:pick', async () => {
    const win = BrowserWindow.getFocusedWindow() || mainWin;
    const res = await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: 'Choose a folder' });
    return res.canceled || !res.filePaths.length ? null : res.filePaths[0];
  });
  ipcMain.handle('gwlink:pending', () => { const url = pendingLink; pendingLink = null; return url; });
  ipcMain.on('gwlink:active', (_e, folder, status) => {
    activeLink = typeof folder === 'string' && /^[A-Za-z0-9_-]+$/.test(folder) && typeof status === 'string' ? { folder, status } : null;
  });
  installUpdateCheck();
  buildMenu();
  mainWin = createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) mainWin = createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
