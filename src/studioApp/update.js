'use strict';

const { app, ipcMain, shell } = require('electron');

const REPO = 'AlexVDefi/rcpz-tools';
const LATEST = `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASE_URL = new RegExp(`^https://github\\.com/${REPO}/releases/`);
const STUDIO_ZIP = /^PZ-Survivor-Studio-.*-win-x64\.zip$/;

const parse = (v) => { const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v).trim()); return m ? [+m[1], +m[2], +m[3]] : null; };
function newer(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

async function fetchLatest() {
  const current = parse(app.getVersion());
  if (!current) return null;
  const res = await fetch(LATEST, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'pz-survivor-studio' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return null;
  const rel = await res.json();
  const latest = parse(rel.tag_name);
  if (!latest || !newer(latest, current)) return null;
  const zip = process.platform === 'win32' && Array.isArray(rel.assets) ? rel.assets.find((a) => STUDIO_ZIP.test(a.name)) : null;
  const url = [zip && zip.browser_download_url, rel.html_url].find((u) => typeof u === 'string' && RELEASE_URL.test(u));
  return url ? { version: latest.join('.'), url } : null;
}

function installUpdateCheck() {
  const found = fetchLatest().catch(() => null);
  ipcMain.handle('pzupdate:check', async () => { const u = await found; return u ? { version: u.version } : null; });
  ipcMain.on('pzupdate:download', async () => { const u = await found; if (u) shell.openExternal(u.url); });
}

module.exports = { installUpdateCheck };
