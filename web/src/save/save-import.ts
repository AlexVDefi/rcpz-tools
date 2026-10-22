// Import a character's look from a Project Zomboid save. Reads players.db (SQLite) fully in
// the browser via sql.js (WASM), then hands the character blob to the shared parser.
// Nothing leaves the machine.
import initSqlJs, { type SqlJsStatic, type Database } from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { parsePlayerSave } from '@shared/save-parser.js';
import { readGlobalModData } from './global-moddata';
import { sanitise, isDefault, pack } from '../body/plz-body';

export interface ParsedChar {
  ok: boolean;
  name?: string; // survivor name from the save
  gender?: 'male' | 'female';
  skinTexture?: number;
  skinTextureName?: string;
  bodyHair?: number;
  hair?: { model: string; color: number[] | null };
  beard?: { model: string; color: number[] | null };
  clothing?: Array<{ fullType: string; clothingItemName: string; tint: number[] | null; textureChoice: number | null; hue: number | null; baseTexture?: number | null }>;
  bodyShape?: string; // a ProjectLifeZoid body code
  username?: string;
  held?: Array<{ fullType: string; model: string; hand: 'right' | 'left'; tint?: number[] | null }>;
  attached?: Array<{ location: string; fullType: string; model: string; tint?: number[] | null }>;
  warnings: string[];
}
export interface SaveEntry {
  mode: string; save: string; name: string; worldVersion: number; lastModified: number; dbFile: FileSystemFileHandle; dir?: FileSystemDirectoryHandle;
  table: 'localPlayers' | 'networkPlayers'; rowId: number; username?: string; isDead: boolean;
}
export interface SaveDiscovery { entries: SaveEntry[]; joinedServers: string[] }

let sqlPromise: Promise<SqlJsStatic> | null = null;
const getSql = () => (sqlPromise ??= initSqlJs({ locateFile: () => wasmUrl }));

async function openDb(dbFile: FileSystemFileHandle): Promise<Database> {
  const bytes = new Uint8Array(await (await dbFile.getFile()).arrayBuffer());
  const SQL = await getSql();
  return new SQL.Database(bytes);
}

const rowsOf = (db: Database, sql: string) => {
  try { return db.exec(sql)[0]?.values ?? []; } catch { return []; } // table absent in older saves
};

// A client's cache of a server it joined: "<host>_<port>_<md5(username)>". The character lives on the server.
const JOINED_SERVER_CACHE = /^(.+)_(\d+)_[0-9a-f]{32}$/;

/** Enumerate characters under a picked folder (accepts the Zomboid root or the Saves folder):
 *  every <mode>/<saveName>/players.db, both the single-player row and every multiplayer row a
 *  host or server keeps. Also reports joined-server caches, which hold no character. */
export async function discoverSaves(root: FileSystemDirectoryHandle): Promise<SaveDiscovery> {
  let savesRoot = root;
  try {
    for await (const e of root.values()) if (e.kind === 'directory' && e.name.toLowerCase() === 'saves') { savesRoot = e as FileSystemDirectoryHandle; break; }
  } catch { /* use root */ }

  const out: SaveEntry[] = [];
  const joined = new Set<string>();
  for await (const mode of savesRoot.values()) {
    if (mode.kind !== 'directory') continue;
    for await (const save of (mode as FileSystemDirectoryHandle).values()) {
      if (save.kind !== 'directory') continue;
      let dbFile: FileSystemFileHandle;
      try { dbFile = await (save as FileSystemDirectoryHandle).getFileHandle('players.db'); } catch {
        const m = JOINED_SERVER_CACHE.exec(save.name);
        if (m) joined.add(`${m[1]}:${m[2]}`);
        continue;
      }
      try {
        const file = await dbFile.getFile();
        const SQL = await getSql();
        const db = new SQL.Database(new Uint8Array(await file.arrayBuffer()));
        const base = { mode: mode.name, save: save.name, lastModified: file.lastModified, dbFile, dir: save as FileSystemDirectoryHandle };
        try {
          const local = rowsOf(db, 'SELECT id, name, worldversion, isDead FROM localPlayers ORDER BY id LIMIT 1')[0];
          if (local) out.push({ ...base, table: 'localPlayers', rowId: Number(local[0]), name: String(local[1] ?? '?'), worldVersion: Number(local[2] ?? 0), isDead: !!local[3] });
          for (const r of rowsOf(db, 'SELECT id, name, worldversion, isDead, username FROM networkPlayers ORDER BY id')) {
            out.push({ ...base, table: 'networkPlayers', rowId: Number(r[0]), name: String(r[1] ?? '?'), worldVersion: Number(r[2] ?? 0), isDead: !!r[3], username: r[4] == null ? undefined : String(r[4]) });
          }
        } finally { db.close(); }
      } catch { /* skip unreadable/locked db */ }
    }
  }
  out.sort((a, b) => b.lastModified - a.lastModified || Number(a.isDead) - Number(b.isDead));
  return { entries: out, joinedServers: [...joined].sort() };
}

/** Read + parse the character look from a save entry. */
export async function importCharacter(entry: SaveEntry): Promise<ParsedChar> {
  const db = await openDb(entry.dbFile);
  try {
    const table = entry.table === 'networkPlayers' ? 'networkPlayers' : 'localPlayers';
    const row = rowsOf(db, `SELECT name, worldversion, data FROM ${table} WHERE id = ${Math.trunc(entry.rowId)}`)[0];
    if (!row) return { ok: false, warnings: ['that character is no longer in this save'] };
    const name = String(row[0] ?? '');
    const out: ParsedChar = { ...(parsePlayerSave(row[2] as Uint8Array, { name, worldVersion: Number(row[1] ?? 247) }) as ParsedChar), name };
    // PLZ keeps one body per account, and it belongs to the account's current character: its newest row.
    const newest = entry.table === 'networkPlayers' && entry.username != null
      && Number(rowsOf(db, `SELECT MAX(id) FROM networkPlayers WHERE username = '${entry.username.replace(/'/g, "''")}'`)[0]?.[0]) === entry.rowId;
    if (newest) {
      const code = await plzBodyCode(entry).catch(() => null);
      if (code) out.bodyShape = code;
    }
    return out;
  } finally { db.close(); }
}

/** The ProjectLifeZoid body type a server save holds for this entry's account, as a body code. */
async function plzBodyCode(entry: SaveEntry): Promise<string | null> {
  if (!entry.dir || !entry.username) return null;
  const file = await (await entry.dir.getFileHandle('global_mod_data.bin')).getFile();
  const all = readGlobalModData(new Uint8Array(await file.arrayBuffer()), 'PLZBoneScale');
  if (!all) return null;
  const want = entry.username.toLowerCase();
  const key = Object.keys(all).find((k) => k === entry.username) ?? Object.keys(all).find((k) => k.toLowerCase() === want);
  const record = key ? all[key] : null;
  const rig = record && typeof record === 'object' ? sanitise(record.rig) : null;
  return rig && !isDefault(rig) ? pack(rig) : null;
}
