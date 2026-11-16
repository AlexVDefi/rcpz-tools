import { useCallback, useEffect, useState } from 'react';
import { nativeBridge } from './platform/native-fs';
import { agoLabel } from './useAnimProject';
import { newProjectId, parseProjectFile, projectFileName, projectLibrary, projectStats, statsLine, uniqueName, type CurrentProject, type ProjectRecord } from './projects';
import { IconBtn, Tool } from './ui/Panel';
import { IcoCopy, IcoDownload, IcoFolderOpen, IcoPencil, IcoPlus, IcoSave, IcoSaveAs, IcoTrash, IcoUser, IcoX } from './ui/icons';

export type ProjectInfo = { name: string | null; dirty: boolean };

type Props = {
  current: CurrentProject | null;
  dirty: boolean;
  onClose: () => void;
  onSave: (asName?: string) => Promise<boolean>;   // no name: overwrite the open project
  onOpen: (rec: ProjectRecord) => Promise<boolean>;
  onNew: () => Promise<boolean>;
  onCurrentRenamed: (name: string) => void;
  onCurrentDeleted: () => void;
  toast: (msg: string) => void;
};

const input = { background: 'var(--well)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, height: 28, padding: '0 8px', fontSize: 12 } as const;
const btn = { height: 28, padding: '0 12px', fontSize: 12, borderRadius: 6, whiteSpace: 'nowrap' as const, display: 'inline-flex', alignItems: 'center', gap: 6 };

const whenLabel = (t: number) => (Date.now() - t < 86_400_000 ? agoLabel(t) : new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }));

export function ProjectsModal({ current, dirty, onClose, onSave, onOpen, onNew, onCurrentRenamed, onCurrentDeleted, toast }: Props) {
  const [records, setRecords] = useState<ProjectRecord[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [saveAs, setSaveAs] = useState<string | null>(null);         // the "save as a new project" name, while that field is open
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ label: string; run: () => Promise<boolean> } | null>(null);
  const [askName, setAskName] = useState('');

  const refresh = useCallback(async () => {
    try { setRecords(await projectLibrary.list()); }
    catch (e) { setRecords([]); toast('could not read the project library: ' + (e instanceof Error ? e.message : String(e))); }
  }, [toast]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key !== 'Escape' || busy) return; if (ask) setAsk(null); else onClose(); };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, [onClose, busy, ask]);

  const names = (records ?? []).map((r) => r.name);

  const run = async (label: string, fn: () => Promise<boolean>) => {
    setAsk(null); setBusy(label);
    try { if (await fn()) onClose(); } finally { setBusy(null); }
  };
  // Opening or starting anything replaces the workspace, so unsaved work gets one chance to be kept.
  const guarded = (label: string, fn: () => Promise<boolean>) => {
    if (current && !dirty) { void run(label, fn); return; }
    setAskName(current?.name ?? 'Untitled'); setAsk({ label, run: fn });
  };
  const saveThen = async () => {
    if (!ask) return;
    const next = ask;
    setBusy('saving…');
    const ok = current ? await onSave() : await onSave(askName.trim() || 'Untitled');
    setBusy(null);
    if (ok) void run(next.label, next.run);
  };

  const doSave = async (asName?: string) => {
    setBusy('saving…');
    try { if (await onSave(asName)) { setSaveAs(null); await refresh(); } } finally { setBusy(null); }
  };

  const rename = async (r: ProjectRecord, name: string) => {
    const n = name.trim(); setRenaming(null);
    if (!n || n === r.name) return;
    await projectLibrary.put({ ...r, name: n, data: { ...r.data, name: n } });
    if (current?.id === r.id) onCurrentRenamed(n);
    await refresh();
  };
  const duplicate = async (r: ProjectRecord) => {
    const now = Date.now(), name = uniqueName(`${r.name} copy`, names);
    await projectLibrary.put({ ...r, id: newProjectId(), name, createdAt: now, savedAt: now, data: { ...r.data, name } });
    await refresh();
  };
  const remove = async (r: ProjectRecord) => {
    setDeleting(null);
    await projectLibrary.remove(r.id);
    if (current?.id === r.id) onCurrentDeleted();
    await refresh();
    toast(`deleted project "${r.name}"`);
  };
  const exportFile = async (r: ProjectRecord) => {
    const bytes = new TextEncoder().encode(JSON.stringify(r.data));
    const fileName = projectFileName(r.name);
    const b = nativeBridge();
    if (b?.writeFile) {
      const dir = await b.pickDirectory('project-export'); if (!dir) return;
      try { toast(`exported to ${await b.writeFile(dir.replace(/[\\/]$/, '') + '/' + fileName, bytes)}`); }
      catch (e) { toast('export failed: ' + (e instanceof Error ? e.message : String(e))); }
      return;
    }
    const a = document.createElement('a');
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/json' }));
    a.href = url; a.download = fileName; document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
    toast(`exported ${fileName}`);
  };
  const importFile = () => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'application/json,.json';
    inp.onchange = async () => {
      const f = inp.files?.[0]; if (!f) return;
      try {
        const data = parseProjectFile(JSON.parse(await f.text()));
        const now = Date.now(), name = uniqueName(data.name, names);
        const rec: ProjectRecord = { id: newProjectId(), name, createdAt: now, savedAt: data.savedAt || now, stats: projectStats(data), data: { ...data, name } };
        await projectLibrary.put(rec);
        await refresh();
        guarded(`opening "${name}"`, () => onOpen(rec));
      } catch (e) { toast('could not import: ' + (e instanceof Error ? e.message : String(e))); }
    };
    inp.click();
  };

  const locked = !!busy;
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'var(--scrim)', zIndex: 400, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={() => { if (!busy) onClose(); }}>
      <div onClick={(e) => e.stopPropagation()} style={{ position: 'relative', width: 760, maxWidth: '96vw', maxHeight: '88vh', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 12, display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 24px 70px var(--scrim)' }}>
        <div style={{ padding: '12px 12px 12px 16px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ flex: 1, fontWeight: 600, fontSize: 14 }}>Projects</span>
          <IconBtn small title="Close (Esc)" onClick={() => { if (!busy) onClose(); }}><IcoX /></IconBtn>
        </div>

        <div style={{ padding: '10px 16px', borderBottom: '1px solid var(--line)', background: 'var(--well)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {current ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 600, fontSize: 13, maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={`Open project: ${current.name}`}>{current.name}</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--muted)' }}>
                <span style={{ width: 7, height: 7, borderRadius: 999, background: dirty ? 'var(--sel)' : 'var(--ok)' }} />{dirty ? 'Unsaved changes' : 'Saved'}
              </span>
              <span style={{ flex: 1 }} />
              <Tool title="Save as a new project" active={saveAs != null} disabled={locked} onClick={() => setSaveAs(saveAs == null ? uniqueName(`${current.name} copy`, names) : null)}><IcoSaveAs /></Tool>
              <button disabled={locked} onClick={() => void doSave()} title="Save over this project" style={{ ...btn, fontWeight: 600 }}><IcoSave size={14} />Save</button>
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <input value={saveAs ?? ''} onChange={(e) => setSaveAs(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && saveAs?.trim()) void doSave(saveAs.trim()); }}
                placeholder="Project name" title="Not saved as a project yet" style={{ ...input, flex: '1 1 200px' }} />
              <button disabled={locked || !saveAs?.trim()} onClick={() => void doSave(saveAs!.trim())} style={{ ...btn, fontWeight: 600 }}><IcoSave size={14} />Save project</button>
            </div>
          )}
          {current && saveAs != null && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input autoFocus value={saveAs} onChange={(e) => setSaveAs(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && saveAs.trim()) void doSave(saveAs.trim()); if (e.key === 'Escape') { e.stopPropagation(); setSaveAs(null); } }}
                placeholder="New project name" style={{ ...input, flex: 1 }} />
              <button className="secondary" disabled={locked || !saveAs.trim()} onClick={() => void doSave(saveAs.trim())} style={btn}>Save copy</button>
            </div>
          )}
        </div>

        <div style={{ padding: '8px 12px 8px 16px', display: 'flex', alignItems: 'center', gap: 4 }}>
          <span style={{ fontWeight: 600, fontSize: 13 }}>Your projects</span>
          {!!records?.length && <span style={{ fontSize: 11, color: 'var(--muted)', marginLeft: 4 }}>{records.length}</span>}
          <span style={{ flex: 1 }} />
          <Tool title="New project: start over with one blank survivor" disabled={locked} onClick={() => guarded('starting a new project', onNew)}><IcoPlus /></Tool>
          <Tool title="Import a .pzproject.json file" disabled={locked} onClick={importFile}><IcoFolderOpen /></Tool>
        </div>

        <div style={{ flex: 1, minHeight: 120, overflow: 'auto', padding: '0 16px 16px', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {records == null ? <div style={{ color: 'var(--muted)', padding: 24, textAlign: 'center' }}><span className="spinner" /></div>
            : !records.length ? (
              <div style={{ color: 'var(--muted)', fontSize: 13, textAlign: 'center', padding: '36px 12px' }}>No projects yet.</div>
            ) : records.map((r) => {
              const isCurrent = current?.id === r.id;
              return (
                <div key={r.id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: 8, borderRadius: 8, border: `1px solid ${isCurrent ? 'var(--accent)' : 'var(--line)'}`, background: isCurrent ? 'var(--accent-soft)' : 'transparent' }}>
                  <button className="secondary" disabled={locked} onClick={() => guarded(`opening "${r.name}"`, () => onOpen(r))} title={`Open ${r.name}`}
                    style={{ width: 54, height: 70, padding: 0, flexShrink: 0, overflow: 'hidden', borderRadius: 6, display: 'grid', placeItems: 'center', background: 'var(--well)', color: 'var(--muted)' }}>
                    {r.thumb ? <img src={r.thumb} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <IcoUser size={20} />}
                  </button>
                  <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                    {renaming?.id === r.id ? (
                      <input autoFocus value={renaming.name} onChange={(e) => setRenaming({ id: r.id, name: e.target.value })}
                        onKeyDown={(e) => { if (e.key === 'Enter') void rename(r, renaming.name); if (e.key === 'Escape') { e.stopPropagation(); setRenaming(null); } }}
                        onBlur={() => void rename(r, renaming.name)} style={{ ...input, height: 24 }} />
                    ) : (
                      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', minWidth: 0 }}>
                        <span style={{ fontWeight: 600, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.name}>{r.name}</span>
                        {isCurrent && <span style={{ fontSize: 11, color: 'var(--accent-text)', whiteSpace: 'nowrap' }}>Open{dirty ? ' · unsaved' : ''}</span>}
                      </div>
                    )}
                    <span style={{ fontSize: 11, color: 'var(--muted)', lineHeight: 1.45 }}>Saved {whenLabel(r.savedAt)} · {statsLine(r.stats)}</span>
                  </div>
                  {deleting === r.id ? (
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
                      <span style={{ fontSize: 12, color: 'var(--danger-soft)' }}>Delete for good?</span>
                      <button className="secondary" onClick={() => setDeleting(null)} style={btn}>Keep</button>
                      <button onClick={() => void remove(r)} style={{ ...btn, background: 'var(--danger)', color: 'var(--on-accent)' }}>Delete</button>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end', flexShrink: 0 }}>
                      <Tool title="Rename" disabled={locked} onClick={() => setRenaming({ id: r.id, name: r.name })}><IcoPencil /></Tool>
                      <Tool title="Duplicate" disabled={locked} onClick={() => void duplicate(r)}><IcoCopy /></Tool>
                      <Tool title="Export as .pzproject.json" disabled={locked} onClick={() => void exportFile(r)}><IcoDownload /></Tool>
                      <Tool title="Delete" disabled={locked} onClick={() => setDeleting(r.id)}><IcoTrash /></Tool>
                      <button className="secondary" disabled={locked} onClick={() => guarded(`opening "${r.name}"`, () => onOpen(r))} title={isCurrent ? 'Reload last save' : `Open ${r.name}`} style={{ ...btn, marginLeft: 4 }}>{isCurrent ? 'Reopen' : 'Open'}</button>
                    </div>
                  )}
                </div>
              );
            })}
        </div>

        {(ask || busy) && (
          <div style={{ position: 'absolute', inset: 0, background: 'var(--scrim)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
            {busy ? (
              <div style={{ fontSize: 13, color: 'var(--text)', display: 'inline-flex', alignItems: 'center', gap: 8 }}><span className="spinner" />{busy.charAt(0).toUpperCase() + busy.slice(1).replace(/…$/, '')}</div>
            ) : ask && (
              <div style={{ width: 440, maxWidth: '100%', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 12, padding: 16 }}>
                <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 6 }}>{current ? 'Unsaved changes' : 'Keep the current workspace?'}</div>
                <div style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.5, marginBottom: 12 }}>
                  {current ? <>Save the changes to <b style={{ color: 'var(--text)' }}>{current.name}</b> before {ask.label}?</> : <>It isn't saved as a project. Save it before {ask.label}, or it is replaced.</>}
                </div>
                {!current && (
                  <input autoFocus value={askName} onChange={(e) => setAskName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void saveThen(); }}
                    placeholder="Project name" style={{ ...input, width: '100%', boxSizing: 'border-box', marginBottom: 12 }} />
                )}
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                  <button className="secondary" onClick={() => setAsk(null)} style={btn}>Cancel</button>
                  <button className="secondary" onClick={() => void run(ask.label, ask.run)} style={btn}>{current ? "Don't save" : 'Discard it'}</button>
                  <button onClick={() => void saveThen()} style={{ ...btn, fontWeight: 600 }}>{current ? 'Save first' : 'Save as project'}</button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
