import fs from 'node:fs';
import path from 'node:path';

// A mod's asset roots: its highest version dir + common/ (each containing media/), like the game.
export function modRoots(modDir) {
  const abs = path.resolve(modDir);
  let entries = [];
  try { entries = fs.readdirSync(abs, { withFileTypes: true }).filter((e) => e.isDirectory()); } catch {}
  const hasMedia = (d) => { try { return fs.statSync(path.join(d, 'media')).isDirectory(); } catch { return false; } };
  const versions = entries.map((e) => e.name).filter((n) => /^\d+(\.\d+)*$/.test(n)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const roots = [];
  const top = versions[versions.length - 1]; // highest version dir
  if (top && hasMedia(path.join(abs, top))) roots.push(path.join(abs, top));
  const common = entries.find((e) => e.name.toLowerCase() === 'common');
  if (common && hasMedia(path.join(abs, common.name))) roots.push(path.join(abs, common.name));
  if (!roots.length && hasMedia(abs)) roots.push(abs);
  return roots;
}

// Read a mod's id + name from its mod.info (the dir itself, common/, or a version dir).
export function readModInfo(modDir) {
  const abs = path.resolve(modDir);
  const dirs = [abs];
  try { for (const e of fs.readdirSync(abs, { withFileTypes: true })) if (e.isDirectory()) dirs.push(path.join(abs, e.name)); } catch {}
  for (const dir of dirs) {
    try {
      const txt = fs.readFileSync(path.join(dir, 'mod.info'), 'utf8');
      const id = (txt.match(/^\s*id\s*=\s*(.+)$/mi) || [])[1]?.trim();
      const name = (txt.match(/^\s*name\s*=\s*(.+)$/mi) || [])[1]?.trim();
      if (id || name) return { id: id || path.basename(abs), name: name || id || path.basename(abs) };
    } catch { /* keep looking */ }
  }
  return { id: path.basename(abs), name: path.basename(abs) };
}

/** Every `<item>/mods/<mod>` under a Workshop content dir, keyed by mod.info id (first item wins). */
export function workshopMods(contentDir) {
  const byId = new Map();
  let items = [];
  try { items = fs.readdirSync(contentDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort(); } catch {}
  for (const item of items) {
    const modsDir = path.join(contentDir, item, 'mods');
    let mods = [];
    try { mods = fs.readdirSync(modsDir, { withFileTypes: true }).filter((e) => e.isDirectory()); } catch { continue; }
    for (const m of mods) {
      const dir = path.join(modsDir, m.name);
      const info = readModInfo(dir);
      if (!byId.has(info.id)) byId.set(info.id, { ...info, dir, workshopId: item });
    }
  }
  return byId;
}
