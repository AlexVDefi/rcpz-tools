import type { LinkJob } from './contract';

const DB = 'pz-gunworks-link';
const STORE = 'jobs', WORK = 'work';
export const draftKey = (jobId: string) => `gw-session:${jobId}`;

export interface Draft { id: string; title: string; pack: string; savedAt: number; job: LinkJob }

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 2);
    req.onupgradeneeded = () => { for (const n of [STORE, WORK]) if (!req.result.objectStoreNames.contains(n)) req.result.createObjectStore(n, { keyPath: 'id' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>, store = STORE): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = run(db.transaction(store, mode).objectStore(store));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally { db.close(); }
}

/** Keep the job a session came with, so unsent work can be picked up again without Gunworks. */
export const keepJob = (job: LinkJob) =>
  tx('readwrite', (s) => s.put({ id: job.id, title: job.title, pack: job.pack.name, savedAt: Date.now(), job } satisfies Draft)).catch(() => undefined);

/** A session's edits that Gunworks may not have yet. */
export interface Work { basedOn: number; unsent?: boolean }
const legacyWork = <T extends Work>(id: string): T | null => { try { return JSON.parse(localStorage.getItem(draftKey(id)) || 'null') as T | null; } catch { return null; } };

/** Store a session's edits; false when they could not be kept. */
export async function keepWork(id: string, work: Work): Promise<boolean> {
  try { await tx('readwrite', (s) => s.put({ id, work }), WORK); } catch { return false; }
  try { localStorage.removeItem(draftKey(id)); } catch { /* an older copy stays behind */ }
  return true;
}
export async function readWork<T extends Work>(id: string): Promise<T | null> {
  const kept = await tx('readonly', (s) => s.get(id) as IDBRequest<{ work: T } | undefined>, WORK).catch(() => undefined);
  return kept?.work ?? legacyWork<T>(id);
}

/** Sessions with work that never reached Gunworks, newest first. */
export async function listDrafts(): Promise<Draft[]> {
  const all = await tx('readonly', (s) => s.getAll() as IDBRequest<Draft[]>).catch(() => [] as Draft[]);
  const unsent = await Promise.all(all.map(async (d) => !!(await readWork(d.id))?.unsent));
  return all.filter((_, i) => unsent[i]).sort((a, b) => b.savedAt - a.savedAt);
}

export async function dropDraft(id: string) {
  try { localStorage.removeItem(draftKey(id)); } catch { /* nothing kept */ }
  await tx('readwrite', (s) => s.delete(id), WORK).catch(() => undefined);
  await tx('readwrite', (s) => s.delete(id)).catch(() => undefined);
}
