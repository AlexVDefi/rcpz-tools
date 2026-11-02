import { migrate, type SceneDoc } from './scene-doc';
import { idbProjects } from './platform/idb';
import type { PoseData } from './usePoseEditor';

export const PROJECT_KIND = 'pz-survivor-studio-project';

export type ExportNaming = { affix: 'prefix' | 'suffix'; text: string };

/** Everything a workspace holds. The scene carries each survivor's look, placement, clip and animation
 *  edits (worklist included), plus the built tiles, props and timeline. The same shape is the .json file. */
export type ProjectFile = {
  kind: typeof PROJECT_KIND;
  version: 1;
  name: string;
  savedAt: number;
  scene: SceneDoc;
  savedAnimations: Record<string, PoseData>;
  exportNaming?: ExportNaming;
};

export type ProjectStats = { survivors: number; props: number; tiles: number; edited: number; worklist: number; saved: number };
export type ProjectRecord = { id: string; name: string; createdAt: number; savedAt: number; thumb?: string; stats: ProjectStats; data: ProjectFile };
/** The open project, and the fingerprint of the workspace when it was last saved or opened. */
export type CurrentProject = { id: string; name: string; sig: string };

export function parseProjectFile(raw: unknown): ProjectFile {
  const o = raw as Partial<ProjectFile> | null;
  if (!o || typeof o !== 'object' || o.kind !== PROJECT_KIND) throw new Error('not a PZ Survivor Studio project');
  if (o.version !== 1) throw new Error(`project format ${String(o.version)} is newer than this app`);
  const scene = migrate(o.scene);
  if (!scene || !scene.characters.length) throw new Error('the project has no scene');
  return {
    kind: PROJECT_KIND, version: 1,
    name: String(o.name || 'Untitled'), savedAt: Number(o.savedAt) || 0,
    scene,
    savedAnimations: o.savedAnimations && typeof o.savedAnimations === 'object' ? o.savedAnimations : {},
    ...(o.exportNaming ? { exportNaming: { affix: o.exportNaming.affix === 'prefix' ? 'prefix' : 'suffix', text: String(o.exportNaming.text ?? '') } } : {}),
  };
}

export function projectStats(p: ProjectFile): ProjectStats {
  const rels = new Set<string>();
  let worklist = 0;
  for (const c of p.scene.characters) {
    for (const e of c.anim?.clips ?? []) rels.add(e.rel);
    worklist = Math.max(worklist, c.anim?.worklist?.items.length ?? 0);
  }
  return { survivors: p.scene.characters.length, props: p.scene.props?.length ?? 0, tiles: p.scene.tiles?.length ?? 0, edited: rels.size, worklist, saved: Object.keys(p.savedAnimations).length };
}

export function statsLine(s: ProjectStats): string {
  const n = (v: number, one: string, many = one + 's') => `${v} ${v === 1 ? one : many}`;
  const parts = [n(s.survivors, 'survivor')];
  if (s.edited) parts.push(n(s.edited, 'edited clip'));
  if (s.saved) parts.push(n(s.saved, 'saved animation'));
  if (s.worklist) parts.push(`${s.worklist}-clip worklist`);
  if (s.tiles) parts.push(n(s.tiles, 'tile'));
  if (s.props) parts.push(n(s.props, 'prop'));
  return parts.join(' · ');
}

const AFFIX_KEY = 'pz-export-affix', AFFIX_TEXT_KEY = 'pz-export-affix-text';
export function readExportNaming(): ExportNaming {
  try { return { affix: localStorage.getItem(AFFIX_KEY) === 'prefix' ? 'prefix' : 'suffix', text: localStorage.getItem(AFFIX_TEXT_KEY) ?? '_Edited' }; }
  catch { return { affix: 'suffix', text: '_Edited' }; }
}
export function writeExportNaming(n: ExportNaming) {
  try { localStorage.setItem(AFFIX_KEY, n.affix); localStorage.setItem(AFFIX_TEXT_KEY, n.text); } catch { /* private mode */ }
}

const CURRENT_KEY = 'pz-current-project';
export function readCurrentProject(): CurrentProject | null {
  try { const v = JSON.parse(localStorage.getItem(CURRENT_KEY) || 'null'); return v && typeof v.id === 'string' && typeof v.name === 'string' ? v : null; }
  catch { return null; }
}
export function writeCurrentProject(c: CurrentProject | null) {
  try { if (c) localStorage.setItem(CURRENT_KEY, JSON.stringify(c)); else localStorage.removeItem(CURRENT_KEY); } catch { /* private mode */ }
}

/** FNV-1a plus the length: a cheap fingerprint for "has the workspace changed since the save". */
function fingerprint(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36) + '.' + s.length.toString(36);
}

/** Survivor ids are minted per session and which one is selected is not an edit, so a survivor is
 *  fingerprinted by its place in the cast. */
export function workspaceFingerprint(scene: SceneDoc, saved: Record<string, PoseData>, naming: ExportNaming): string {
  const { activeId: _active, ...rest } = scene; void _active;
  const idx = new Map(rest.characters.map((c, i) => [c.id ?? '', String(i)]));
  const characters = rest.characters.map((c) => ({ ...c, id: undefined, follow: c.follow ? { ...c.follow, target: idx.get(c.follow.target) ?? '' } : c.follow }));
  const props = rest.props?.map((p) => (p.attach && p.attach.kind !== 'prop' && p.attach.actorId ? { ...p, attach: { ...p.attach, actorId: idx.get(p.attach.actorId) ?? '' } } : p));
  const shot = <T extends { focusActor: string | null }>(s: T): T => ({ ...s, focusActor: s.focusActor ? idx.get(s.focusActor) ?? null : null });
  const camera = rest.camera && shot(rest.camera), cameras = rest.cameras?.map((v) => ({ ...v, shot: shot(v.shot) }));
  return fingerprint(JSON.stringify({ scene: { ...rest, characters, props, camera, cameras }, saved, naming }));
}

export const newProjectId = () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);

export function uniqueName(base: string, taken: Iterable<string>): string {
  const have = new Set([...taken].map((n) => n.toLowerCase()));
  if (!have.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) { const n = `${base} ${i}`; if (!have.has(n.toLowerCase())) return n; }
}

export const projectFileName = (name: string) => `${name.trim().replace(/[^\w\- ]+/g, '').replace(/\s+/g, '_') || 'project'}.pzproject.json`;

export const projectLibrary = {
  async list(): Promise<ProjectRecord[]> {
    const all = (await idbProjects.all()) as ProjectRecord[];
    return all.filter((r) => r && r.id && r.data).sort((a, b) => b.savedAt - a.savedAt);
  },
  get: async (id: string) => (await idbProjects.get(id)) as ProjectRecord | undefined,
  put: (r: ProjectRecord) => idbProjects.put(r.id, r),
  remove: (id: string) => idbProjects.remove(id),
};
