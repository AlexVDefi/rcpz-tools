import { useCallback, useEffect, useState } from 'react';
import { nativeBridge } from './platform/native-fs';
import type { CharacterEngine } from './render/character-engine';

// The animation project: every clip's pose edits in one document. Edits accumulate across clips as you
// work (the engine keeps them per clip for the whole session), so a bulk paste across thirty animations
// is a lot of work sitting in volatile state - this autosaves it and lets you carry it to another
// machine. Saved as the engine's own AnimProject JSON, so a file and the autosave are the same shape.

const KEY = 'pz-anim-project';
const CAP = 4_000_000; // localStorage is ~5MB; leave room for the app's other keys rather than throwing

type Stored = { savedAt?: number; clips?: unknown[]; worklist?: { items?: unknown[] } | null };

export type AnimProjectApi = ReturnType<typeof useAnimProject>;

type Args = {
  engineRef: React.RefObject<CharacterEngine | null>;
  boneTick: number;          // bumped on every edit: what schedules an autosave
  bump: () => void;
  toast: (msg: string) => void;
};

export function useAnimProject({ engineRef, boneTick, bump, toast }: Args) {
  const [savedAt, setSavedAt] = useState<number | null>(null);      // last autosave
  const [restorable, setRestorable] = useState<{ clips: number; items: number; savedAt: number } | null>(null);
  const [quotaHit, setQuotaHit] = useState(false);

  // What's already in storage from a previous session, offered as a restore rather than applied behind
  // the user's back: loading a project silently would change how the character looks with no cause.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY); if (!raw) return;
      const d = JSON.parse(raw) as Stored;
      const items = d?.worklist?.items?.length ?? 0;
      if ((Array.isArray(d?.clips) && d.clips.length) || items) setRestorable({ clips: d.clips?.length ?? 0, items, savedAt: d.savedAt ?? 0 });
    } catch { localStorage.removeItem(KEY); } // corrupt: nothing to offer
  }, []);

  // Debounced autosave. It never writes an EMPTY project: the restore offer above is still pending on
  // load, and a blank autosave landing first would wipe the very thing it is offering to restore.
  // Clearing the store is therefore an explicit act ("forget"), never a side effect of having no edits.
  useEffect(() => {
    const eng = engineRef.current; if (!eng) return;
    const id = setTimeout(() => {
      try {
        const p = eng.exportProject();
        if (!p.clips.length && !p.setDeltas.length && !p.worklist?.items.length) return;
        const json = JSON.stringify({ ...p, savedAt: Date.now() });
        if (json.length > CAP) { if (!quotaHit) { setQuotaHit(true); toast('The project is too large to autosave. Save it to a file instead.'); } return; }
        localStorage.setItem(KEY, json);
        setSavedAt(Date.now()); setQuotaHit(false);
      } catch { if (!quotaHit) { setQuotaHit(true); toast("Couldn't autosave the project. Browser storage may be full."); } } // best-effort: private mode / quota
    }, 1500);
    return () => clearTimeout(id);
  }, [boneTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const restore = useCallback(() => {
    const eng = engineRef.current; if (!eng) return;
    try {
      const d = JSON.parse(localStorage.getItem(KEY) || 'null');
      const r = eng.importProject(d);
      setRestorable(null); bump();
      toast(`Restored ${r.clips} edited animation${r.clips === 1 ? '' : 's'}${r.worklist ? ` and a ${r.worklist}-clip worklist` : ''}`);
    } catch (e) { toast("Couldn't restore the project: " + (e instanceof Error ? e.message : String(e))); setRestorable(null); }
  }, [engineRef, bump, toast]);

  const dismissRestore = useCallback(() => setRestorable(null), []);

  const forget = useCallback((quiet = false) => { localStorage.removeItem(KEY); setRestorable(null); setSavedAt(null); if (!quiet) toast('Cleared the autosaved project'); }, [toast]);

  const projectJson = useCallback(() => {
    const eng = engineRef.current; if (!eng) return null;
    const p = eng.exportProject();
    if (!p.clips.length && !p.setDeltas.length && !p.worklist?.items.length) { toast('Nothing to save yet. Edit an animation or load a worklist first.'); return null; }
    return JSON.stringify({ ...p, savedAt: Date.now() }, null, 2);
  }, [engineRef, toast]);

  const saveFile = useCallback(() => {
    const json = projectJson(); if (!json) return;
    const a = document.createElement('a');
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    a.href = url; a.download = 'pz-anim-project.json'; document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
    toast('Downloaded pz-anim-project.json');
  }, [projectJson, toast]);

  const saveToFolder = useCallback(async () => {
    const b = nativeBridge(); if (!b?.writeFile) { toast('Saving to a folder only works in the desktop app'); return; }
    const json = projectJson(); if (!json) return;
    const dir = await b.pickDirectory('anim-project'); if (!dir) return;
    try { const path = await b.writeFile(dir.replace(/[\\/]$/, '') + '/pz-anim-project.json', new TextEncoder().encode(json)); toast(`Saved to ${path}`); }
    catch (e) { toast("Couldn't save the project: " + (e instanceof Error ? e.message : String(e))); }
  }, [projectJson, toast]);

  const loadFile = useCallback(async (file: File) => {
    const eng = engineRef.current; if (!eng) return;
    try {
      const r = eng.importProject(JSON.parse(await file.text()));
      setRestorable(null); bump();
      toast(`Loaded ${r.clips} edited animation${r.clips === 1 ? '' : 's'}${r.worklist ? ` and a ${r.worklist}-clip worklist` : ''} from ${file.name}`);
    } catch (e) { toast("Couldn't load the project: " + (e instanceof Error ? e.message : String(e))); }
  }, [engineRef, bump, toast]);

  /** Open the OS file picker for a .json project (Electron renders Chromium, so this works in both). */
  const pickFile = useCallback(() => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'application/json,.json';
    inp.onchange = () => { const f = inp.files?.[0]; if (f) void loadFile(f); };
    inp.click();
  }, [loadFile]);

  return { savedAt, restorable, restore, dismissRestore, forget, saveFile, saveToFolder, pickFile, loadFile };
}

/** "just now" / "4 min ago" / "2 h ago" - a relative stamp the autosave line can show without a timer. */
export function agoLabel(t: number | null): string {
  if (!t) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
}
