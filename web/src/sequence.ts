import type { SeqEntry } from './render/character-engine';

export type { SeqEntry };
export type SeqCatalogItem = { id: string; name: string; rel: string; format: string; savedPose?: { name: string; base: { id: string; name: string; rel: string; format: string } } };

/** The single sequence older versions kept in the browser, before each survivor had its own. */
export const SEQ_STORE = 'pz-sequence';
export const DEFAULT_BLEND = 0.25;

export function entryOf(c: SeqCatalogItem): SeqEntry {
  const base = c.savedPose?.base ?? c;
  return {
    key: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    rel: base.rel, id: base.id, format: base.format, name: c.name,
    ...(c.savedPose ? { savedName: c.savedPose.name } : {}),
    loops: 1, blend: DEFAULT_BLEND,
  };
}

export const sigOf = (entries: SeqEntry[]) => JSON.stringify(entries.map((e) => [e.rel, e.savedName ?? '', e.loops, e.blend]));
