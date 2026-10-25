import type { AssetSource } from '../platform/fsa-source';
import { clipFrameTicks, ticksPerSecond } from '../anim-edit/xedit';
import type { LinkFile } from './contract';

/** A mod that exists only in memory: the files Gunworks Studio sent, layered over the game. */
export function createMemorySource(files: LinkFile[], opts: { id: string; modName: string }): AssetSource {
  const byPath = new Map<string, Uint8Array>();
  const dirs = new Map<string, Map<string, 'file' | 'dir'>>();
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase();
  const entry = (dir: string) => { let d = dirs.get(dir); if (!d) { d = new Map(); dirs.set(dir, d); } return d; };
  for (const f of files) {
    const parts = f.path.replace(/\\/g, '/').split('/').filter(Boolean);
    byPath.set(norm(f.path), f.bytes);
    for (let i = 0; i < parts.length; i++) {
      const dir = norm(parts.slice(0, i).join('/'));
      entry(dir).set(parts[i], i === parts.length - 1 ? 'file' : 'dir');
    }
  }
  const read = (rel: string) => {
    const b = byPath.get(norm(rel));
    if (!b) throw new Error(`not in the Gunworks session: ${rel}`);
    return b;
  };
  return {
    id: opts.id,
    isMod: true,
    modName: opts.modName,
    async listDir(relDir) {
      const d = dirs.get(norm(relDir));
      return d ? [...d].map(([name, kind]) => ({ name, kind })) : [];
    },
    async readBytes(rel) { return read(rel); },
    async readRange(rel, offset, length) { return read(rel).subarray(offset, offset + length); },
    async readText(rel) { return new TextDecoder('latin1').decode(read(rel)); },
    async stat(rel) { const b = byPath.get(norm(rel)); return b ? { size: b.length, mtimeMs: 0 } : null; },
  };
}

/** Length of an .x AnimationSet in seconds, measured the way Gunworks measures it. */
export function xLengthSeconds(text: string, animSet: string): number {
  const tps = ticksPerSecond(text) || 4800;
  const frames = clipFrameTicks(text, animSet);
  if (frames.length < 2) return 0;
  return Math.max(0.05, Math.round(((frames[frames.length - 1] - frames[0]) / tps) * 1000) / 1000);
}
