import { useEffect, useRef, useState } from 'react';
import { nativeBridge } from './platform/native-fs';
import type { CharacterEngine, SerGrip } from './render/character-engine';

export type PoseData = { clip: string; rel?: string; format?: string; id?: string; lo?: number; hi?: number; lengthScale: number; clipEnd: number | null; freezeAt?: number | null; boneFreeze?: Record<string, number>; bones: Record<string, { tick: number; rot: number[]; pos: number[] }[]>; grips?: SerGrip[]; saved?: number; thumb?: string }; // a saved animation-edit (rel/format/id + lo/hi let the poses browser auto-play the edited clip)

type UsePoseEditorArgs = {
  engineRef: React.RefObject<CharacterEngine | null>;
  editState: { active: boolean; clip: string | null };
  contextKey: string;                                           // active survivor; two actors may have the same clip name but different edit/save state
  saveAsName: string;                                          // owned by the parent (reset from the engine's edit-state callback)
  capture: () => string | undefined;                           // parent's front snapshot (shared with character presets)
  bump: () => void;                                            // request a re-render after mutating the engine
  toast: (msg: string) => void;
  onSavedAs?: (name: string) => void;                          // a "Save as" made a new animation: the parent switches to it
};

// The pose editor's library + export logic: saved-pose presets (localStorage), the panel's local UI
// state (name/collapsed/browser-open), and every bake/save/load operation. Kept out of CharacterViewer
// so the component tree only carries the panel markup.
export function usePoseEditor({ engineRef, editState, contextKey, saveAsName, capture, bump, toast, onSavedAs }: UsePoseEditorArgs) {
  const [posePresets, setPosePresets] = useState<Record<string, PoseData>>(() => { try { return JSON.parse(localStorage.getItem('pz-pose-presets') || '{}'); } catch { return {}; } }); // saved animation-edit "poses"
  useEffect(() => { localStorage.setItem('pz-pose-presets', JSON.stringify(posePresets)); }, [posePresets]);
  const [poseName, setPoseName] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({ bones: true }); // collapsed pose-panel sections (Bones list starts collapsed)
  const [dirty, setDirty] = useState(false);                      // unsaved pose edits since the last save
  const [savedName, setSavedName] = useState<string | null>(null); // the pose name this session's edits were saved under (Ctrl+S overwrites it without re-prompting)
  const [saveOpen, setSaveOpen] = useState(false);                // the "name this pose" modal
  const [saveName, setSaveName] = useState('');
  const [saveAsMode, setSaveAsMode] = useState(false);           // the name modal is making a new animation, not saving this one

  // Save/dirty state belongs to one survivor + source clip. Without the survivor in the key, switching
  // between two actors both playing Bob_Idle leaks "saved" from one onto the other's unsaved edits.
  type SaveSession = { savedName: string | null; dirty: boolean };
  const sessionsRef = useRef(new Map<string, SaveSession>());
  const sessionKey = (clip = editState.clip) => `${contextKey}\u0000${clip || ''}`;
  const remember = (next: SaveSession, clip = editState.clip) => { sessionsRef.current.set(sessionKey(clip), next); };
  // A new clip context restores that actor+clip's save session.
  useEffect(() => {
    const prior = sessionsRef.current.get(sessionKey());
    const next = prior ?? { savedName: null, dirty: engineRef.current?.hasCurrentEdits() ?? false };
    remember(next); setSavedName(next.savedName); setDirty(next.dirty);
  }, [contextKey, editState.clip]); // eslint-disable-line react-hooks/exhaustive-deps
  const markDirty = () => { const next = { savedName, dirty: true }; remember(next); setDirty(true); }; // any bone edit / retime dirties the pose
  const resetSession = () => { remember({ savedName: null, dirty: false }); setSavedName(null); setDirty(false); };

  const savePose = (name: string, asNew = false) => {
    const n = name.trim(); if (!n) { toast('Name the animation first'); return; }
    const d = engineRef.current?.exportClipEdit(asNew);
    if (!d) { toast('Nothing to save yet. Make an edit first.'); return; }
    setPosePresets((p) => ({ ...p, [n]: { ...d, thumb: capture(), saved: Date.now() } }));
    remember({ savedName: n, dirty: false }); setSavedName(n); setDirty(false);
    toast(asNew ? `Saved as "${n}". You're now editing the new animation` : `Saved animation "${n}" in the project`);
    if (asNew) onSavedAs?.(n);
  };
  // Save as: copy the current animation (edited or not) under a new name and carry on editing the copy; the original stays as last saved.
  const requestSaveAs = () => {
    const eng = engineRef.current; if (!eng?.canEditClip()) { toast('Open an animation to save it under a new name'); return; }
    setSaveName(`${savedName || editState.clip || 'Anim'}_Copy`); setSaveAsMode(true); setSaveOpen(true);
  };
  const commitSave = (name: string) => { savePose(name, saveAsMode); setSaveOpen(false); setSaveAsMode(false); };
  const loadPose = (name: string) => {
    const d = posePresets[name], eng = engineRef.current; if (!d || !eng) return;
    if (!editState.active && eng.canEditClip()) eng.enterEditMode();
    eng.applyClipEdit(d); bump();
    remember({ savedName: name, dirty: false }, d.clip || editState.clip); setSavedName(name); setDirty(false); // a loaded pose is "saved" under its name -> Ctrl+S overwrites it
    toast(`Loaded animation "${name}"${d.clip && d.clip !== editState.clip ? ` (made for ${d.clip})` : ''}`);
  };
  const deletePose = (name: string) => {
    setPosePresets((p) => { const n = { ...p }; delete n[name]; return n; });
    if (savedName === name) resetSession();
  };
  const renamePose = (from: string, to: string): boolean => {
    const n = to.trim();
    if (!n || n === from) return false;
    if (posePresets[n]) { toast(`"${n}" is already taken. Pick another name.`); return false; }
    if (!posePresets[from]) return false;
    setPosePresets((p) => { const out: Record<string, PoseData> = {}; for (const [k, v] of Object.entries(p)) out[k === from ? n : k] = v; return out; });
    for (const [k, v] of sessionsRef.current) if (v.savedName === from) sessionsRef.current.set(k, { ...v, savedName: n });
    if (savedName === from) setSavedName(n);
    engineRef.current?.renameSavedPoseRefs(from, n);
    return true;
  };
  /** Add a project's saved poses to the browser-wide library; nothing already in it is replaced or removed. */
  const mergeLibrary = (incoming: Record<string, PoseData>) => {
    setPosePresets((p) => {
      const n = { ...p };
      for (const [name, data] of Object.entries(incoming)) {
        if (n[name] && JSON.stringify(n[name]) === JSON.stringify(data)) continue;
        let key = name, i = 2;
        while (n[key]) key = `${name} ${i++}`;
        n[key] = data;
      }
      return n;
    });
    sessionsRef.current.clear(); setSavedName(null); setDirty(false);
  };
  // Ctrl+S / the floppy button. First save of an edited pose prompts for a name; after that it overwrites silently.
  const requestSave = () => {
    const eng = engineRef.current; if (!eng?.hasCurrentEdits()) { toast('Nothing to save yet. Make an edit first.'); return; }
    if (savedName && posePresets[savedName]) savePose(savedName);
    else { setSaveName(savedName || poseName.trim() || saveAsName.trim() || editState.clip || ''); setSaveAsMode(false); setSaveOpen(true); }
  };
  const quickSave = () => { if (!editState.active) return; savePose(poseName.trim() || saveAsName.trim() || editState.clip || 'pose'); };

  const downloadEditedX = () => {
    const eng = engineRef.current; if (!eng) return;
    const baked = eng.bakeEdits(saveAsName.trim() || undefined);
    if (!baked) { toast('Nothing to save yet. Make an edit first.'); return; }
    const a = document.createElement('a');
    const url = URL.createObjectURL(new Blob([baked.text], { type: 'application/octet-stream' }));
    a.href = url; a.download = baked.name + '.x'; document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
    toast(`Downloaded ${baked.name}.x (${baked.bones} bone${baked.bones === 1 ? '' : 's'})`);
  };
  const saveToFolder = async () => {
    const eng = engineRef.current; const b = nativeBridge();
    if (!eng || !b?.writeFile) { toast('Saving to a folder only works in the desktop app'); return; }
    const baked = eng.bakeEdits(saveAsName.trim() || undefined);
    if (!baked) { toast('Nothing to save yet. Make an edit first.'); return; }
    const dir = await b.pickDirectory('anim-save'); if (!dir) return;
    try { const path = await b.writeFile(dir.replace(/[\\/]$/, '') + '/' + baked.name + '.x', new TextEncoder().encode(baked.text)); toast(`Saved to ${path}`); }
    catch (e) { toast("Couldn't save the file: " + (e instanceof Error ? e.message : String(e))); }
  };

  return { posePresets, poseName, setPoseName, collapsed, setCollapsed, dirty, markDirty, resetSession, savedName, saveOpen, setSaveOpen, saveName, setSaveName, saveAsMode, setSaveAsMode, commitSave, requestSaveAs, savePose, loadPose, deletePose, renamePose, mergeLibrary, quickSave, requestSave, downloadEditedX, saveToFolder };
}

export type PoseEditor = ReturnType<typeof usePoseEditor>;
