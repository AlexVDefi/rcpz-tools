import type { LinkJob } from './contract';

const DB = 'pz-gunworks-link';
const STORE = 'jobs';
export const draftKey = (jobId: string) => `gw-session:${jobId}`;

export interface Draft { id: string; title: string; pack: string; savedAt: number; job: LinkJob }

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = run(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally { db.close(); }
}

/** Keep the job a session came with, so unsent work can be picked up again without Gunworks. */
export const keepJob = (job: LinkJob) =>
  tx('readwrite', (s) => s.put({ id: job.id, title: job.title, pack: job.pack.name, savedAt: Date.now(), job } satisfies Draft)).catch(() => undefined);

const unsentHere = (id: string) => { try { return !!(JSON.parse(localStorage.getItem(draftKey(id)) || 'null') as { unsent?: boolean } | null)?.unsent; } catch { return false; } };

/** Sessions with work that never reached Gunworks, newest first. */
export async function listDrafts(): Promise<Draft[]> {
  const all = await tx('readonly', (s) => s.getAll() as IDBRequest<Draft[]>).catch(() => [] as Draft[]);
  return all.filter((d) => unsentHere(d.id)).sort((a, b) => b.savedAt - a.savedAt);
}

export async function dropDraft(id: string) {
  try { localStorage.removeItem(draftKey(id)); } catch { /* nothing kept */ }
  await tx('readwrite', (s) => s.delete(id)).catch(() => undefined);
}
