'use strict';

// Preload for the studio window (the web UI running inside Electron). Exposes a tiny, safe native
// file bridge as `window.pzDesktop`, which web/src/platform/native-fs.ts wraps into browser-style
// FileSystemDirectoryHandle objects. Native fs has NO File System Access blocklist, so the desktop
// app can open the game even under C:\Program Files. Runs with contextIsolation on.

const { contextBridge, ipcRenderer } = require('electron');
const path = require('path');
const fs = require('fs').promises;

async function readDir(p) {
  try {
    const ents = await fs.readdir(p, { withFileTypes: true });
    // A directory junction/symlink (common in modding setups) reports as a symlink, not a directory,
    // so resolve those by following to the target - otherwise junctioned mod folders get skipped.
    return Promise.all(ents.map(async (e) => {
      let dir = e.isDirectory();
      if (!dir && e.isSymbolicLink()) { try { dir = (await fs.stat(path.join(p, e.name))).isDirectory(); } catch { /* dangling link */ } }
      return { name: e.name, dir };
    }));
  } catch { return []; } // missing dir -> empty, matching the FSA source's listDir
}

async function stat(p) {
  try { const s = await fs.stat(p); return { size: s.size, mtimeMs: s.mtimeMs, dir: s.isDirectory() }; }
  catch { return null; }
}

const readText = (p) => fs.readFile(p, 'utf8');
// return a fresh, exactly-sized Uint8Array so structured-clone across the context bridge stays cheap
const readBytes = async (p) => new Uint8Array(await fs.readFile(p));
const readRange = async (p, offset, length) => {
  const fh = await fs.open(p, 'r');
  try { const buf = Buffer.alloc(length); const { bytesRead } = await fh.read(buf, 0, length, offset); return new Uint8Array(buf.buffer, buf.byteOffset, bytesRead).slice(); }
  finally { await fh.close(); }
};
// Write one file (the animation editor saving an edited .x into a mod folder). Returns the path.
const writeFile = async (p, bytes) => { await fs.writeFile(p, Buffer.from(bytes)); return p; };

// The folder Gunworks Studio and this app share for a session, and the links that open one.
const linkDir = path.join(process.env.APPDATA || path.join(require('os').homedir(), '.config'), 'rcpz-link');
contextBridge.exposeInMainWorld('pzLink', {
  dir: linkDir,
  pending: () => ipcRenderer.invoke('gwlink:pending'),
  onOpen: (cb) => { const h = (_e, url) => cb(url); ipcRenderer.on('gwlink:open', h); return () => ipcRenderer.removeListener('gwlink:open', h); },
  active: (folder, status) => ipcRenderer.send('gwlink:active', folder, status),
});

contextBridge.exposeInMainWorld('pzUpdate', {
  check: () => ipcRenderer.invoke('pzupdate:check'),
  download: () => ipcRenderer.send('pzupdate:download'),
});

contextBridge.exposeInMainWorld('pzDesktop', {
  pickDirectory: (id) => ipcRenderer.invoke('pzdesktop:pick', id), // native folder dialog (main process)
  steamSignIn: (api) => ipcRenderer.invoke('pzdesktop:steam', api),
  steamCancel: () => ipcRenderer.send('pzdesktop:steam-cancel'),
  readDir,
  stat,
  readText,
  readBytes,
  readRange,
  writeFile,
});
