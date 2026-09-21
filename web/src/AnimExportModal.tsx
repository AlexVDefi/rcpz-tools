import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AssetGrid, type GridItem } from './AssetGrid';
import { nativeBridge } from './platform/native-fs';
import { makeZip } from './anim-edit/zip';
import { STATUS_COLOR, STATUS_LABEL, STATUS_MARK, nextStatus, worklistProgress, type WorklistStatus } from './anim-worklist';
import type { CharacterEngine } from './render/character-engine';

export type ExportClip = GridItem & { id: string; name: string; rel: string; format: string };

type Props<T extends ExportClip> = {
  engine: CharacterEngine;
  clips: T[];                                  // every clip in the loaded game / mods
  currentClip: string | null;
  saveAsName: string;
  setSaveAsName: (v: string) => void;
  savable: boolean;                            // the open clip carries edits worth baking
  boneTick: number;                            // re-read the engine's edit + worklist state after every change
  renderThumb?: (item: T) => ReactNode;
  onDownloadX: () => void;
  onSaveToFolder: () => void;
  onClose: () => void;
  bump: () => void;
  toast: (msg: string) => void;
};

const input = { background: '#14141a', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, padding: '7px 9px', fontSize: 12.5 } as const;
const btn = (on: boolean) => ({ padding: '6px 11px', fontSize: 11.5, borderRadius: 6, cursor: 'pointer', whiteSpace: 'nowrap' as const, border: `1px solid ${on ? 'var(--accent)' : 'var(--line)'}`, background: on ? 'var(--accent)' : 'var(--panel)', color: on ? '#fff' : 'var(--text)' });

/** Save the open animation, and bulk-bake any number of others in one go.
 *
 *  The picker is the same grid/list the Animate tab uses, so finding a clip to export is the same act
 *  as finding one to edit: thumbnails or a compact list, sorted by name or by when you last touched it. */
export function AnimExportModal<T extends ExportClip>({ engine, clips, currentClip, saveAsName, setSaveAsName, savable, boneTick, renderThumb, onDownloadX, onSaveToFolder, onClose, bump, toast }: Props<T>) {
  void boneTick; // re-reads the engine's edit map / worklist below on every edit
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [scope, setScope] = useState<'edited' | 'worklist' | 'all'>('edited');
  const [affix, setAffix] = useState<'prefix' | 'suffix'>(() => (localStorage.getItem('pz-export-affix') === 'prefix' ? 'prefix' : 'suffix'));
  const [affixText, setAffixText] = useState(() => localStorage.getItem('pz-export-affix-text') ?? '_Edited');
  const [busy, setBusy] = useState(false);

  useEffect(() => { localStorage.setItem('pz-export-affix', affix); localStorage.setItem('pz-export-affix-text', affixText); }, [affix, affixText]);
  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);

  const work = engine.worklist();
  const editMap = useMemo(() => engine.clipEditMap(), [engine, boneTick]);
  const editedAt = useMemo(() => { const m = new Map<string, number>(); for (const c of engine.editedClips()) m.set(c.rel, c.editedAt); return m; }, [engine, boneTick]);
  const editedRels = useMemo(() => engine.editedClipRels(), [engine, boneTick]); // a retime with no bone edits still bakes, so this is wider than editMap
  const progress = useMemo(() => worklistProgress(work), [work, boneTick]);

  // Worklist clips the loaded game / mods do not carry. Shown as a count rather than silently dropped:
  // a list written against another mod set would otherwise read as a shorter list.
  const missing = useMemo(() => {
    if (!work) return 0;
    const have = new Set(clips.map((c) => c.name.toLowerCase()));
    return work.items.filter((i) => !have.has(i.name.toLowerCase())).length;
  }, [work, clips]);

  // Each scope re-facets the same clips: the worklist by its own groups, everything else by kind.
  const shown = useMemo(() => {
    const rows = scope === 'edited' ? clips.filter((c) => editedRels.has(c.rel))
      : scope === 'worklist' ? clips.filter((c) => !!engine.worklistItem(c.name))
      : clips;
    if (scope === 'all') return rows;
    return rows.map((c) => { const w = engine.worklistItem(c.name); return w ? { ...c, facet: w.group } : c; });
  }, [clips, scope, editedRels, engine, boneTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const exportable = (c: T) => c.format === 'x' && editedRels.has(c.rel);
  const selected = useMemo(() => clips.filter((c) => sel.has(c.id) && exportable(c)), [clips, sel, editedRels]); // eslint-disable-line react-hooks/exhaustive-deps

  // Anchor for shift-range ticking. A render-local would reset on every keystroke in the search box.
  const lastIdx = useRef<number | null>(null);
  const toggle = (it: T, idx: number, shift: boolean, visible: T[]) => {
    setSel((prev) => {
      const next = new Set(prev);
      const on = !next.has(it.id);
      const from = shift && lastIdx.current != null ? lastIdx.current : idx;
      for (let i = Math.min(from, idx); i <= Math.max(from, idx); i++) {
        const r = visible[i]; if (!r || !exportable(r)) continue;
        if (on) next.add(r.id); else next.delete(r.id);
      }
      return next;
    });
    lastIdx.current = idx;
  };

  const bake = async () => {
    const text = affixText.trim();
    return engine.bakeAll(clips, { prefix: affix === 'prefix' ? text : '', suffix: affix === 'suffix' ? text : '', only: selected.map((c) => c.rel) });
  };

  const exportZip = async () => {
    if (!selected.length || busy) return;
    setBusy(true);
    try {
      const { files, errors } = await bake();
      if (!files.length) { toast('nothing to export' + (errors.length ? ': ' + errors[0] : '')); return; }
      const zip = makeZip(files.map((f) => ({ name: f.name + '.x', bytes: new TextEncoder().encode(f.text) })));
      const a = document.createElement('a');
      const url = URL.createObjectURL(new Blob([zip as BlobPart], { type: 'application/zip' }));
      a.href = url; a.download = (affix === 'prefix' && affixText.trim() ? affixText.trim().replace(/_+$/, '') + '-' : '') + 'anims.zip';
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
      toast(`exported ${files.length} clip${files.length === 1 ? '' : 's'}${errors.length ? ` (${errors.length} skipped)` : ''}`);
    } finally { setBusy(false); }
  };

  const exportToFolder = async () => {
    const b = nativeBridge();
    if (!b?.writeFile) { toast('folder export is desktop-only'); return; }
    if (!selected.length || busy) return;
    setBusy(true);
    try {
      const { files, errors } = await bake();
      if (!files.length) { toast('nothing to export' + (errors.length ? ': ' + errors[0] : '')); return; }
      const dir = await b.pickDirectory('anim-bulk-export'); if (!dir) return;
      const root = dir.replace(/[\\/]$/, '');
      let n = 0;
      for (const f of files) { await b.writeFile(`${root}/${f.name}.x`, new TextEncoder().encode(f.text)); n++; }
      toast(`wrote ${n} clip${n === 1 ? '' : 's'} to ${root}${errors.length ? ` (${errors.length} skipped)` : ''}`);
    } catch (e) { toast('export failed: ' + (e instanceof Error ? e.message : String(e))); }
    finally { setBusy(false); }
  };

  const markSelected = (status: WorklistStatus) => {
    const names = selected.map((c) => c.name);
    const onList = names.filter((n) => engine.worklistItem(n)).length;
    const n = engine.setClipStatus(names, status);
    bump();
    toast(n ? `marked ${n} ${STATUS_LABEL[status]}`
      : onList ? `already ${STATUS_LABEL[status]}`
      : 'none of the ticked clips are on the worklist');
  };

  const statusBadge = (c: T) => {
    const w = engine.worklistItem(c.name);
    if (!w) return null;
    return (
      <span role="button" title={`${STATUS_LABEL[w.status]} - click to cycle`}
        onClick={(e) => { e.stopPropagation(); engine.setClipStatus(c.name, nextStatus(w.status)); bump(); }}
        style={{ color: STATUS_COLOR[w.status], fontSize: 12, lineHeight: 1, cursor: 'pointer', flexShrink: 0 }}>{STATUS_MARK[w.status]}</span>
    );
  };

  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <div style={{ position: 'fixed', inset: 0, background: '#000000bb', zIndex: 470, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(1180px, 96vw)', height: 'min(880px, 92vh)', display: 'flex', flexDirection: 'column', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, overflow: 'hidden' }}>

        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, padding: '14px 16px 10px' }}>
          <span style={{ fontWeight: 600, fontSize: 15 }}>Save &amp; export animations</span>
          <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>the open clip on its own, or any number at once</span>
          <span style={{ flex: 1 }} />
          <span role="button" onClick={onClose} title="Close (Esc)" style={{ cursor: 'pointer', color: 'var(--muted)', padding: '0 4px', fontSize: 15 }}>✕</span>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', padding: '10px 16px', background: '#00000033', borderTop: '1px solid var(--line)', borderBottom: '1px solid var(--line)' }}>
          <span style={{ fontSize: 11.5, color: 'var(--muted)', whiteSpace: 'nowrap' }}>This animation</span>
          <input value={saveAsName} onChange={(e) => setSaveAsName(e.target.value)} placeholder={currentClip || 'AnimationSet name'}
            title="Name the AnimationSet so vanilla is never overwritten. Clear it to overwrite the clip in place."
            style={{ ...input, flex: '1 1 220px', minWidth: 160 }} />
          <button disabled={!savable} onClick={() => { onDownloadX(); onClose(); }} title={savable ? 'Bake the edits into an .x and download it' : 'Edit a bone or retime the clip first'}
            style={{ ...btn(savable), padding: '7px 14px', fontSize: 12.5, cursor: savable ? 'pointer' : 'default', opacity: savable ? 1 : 0.55 }}>Download .x</button>
          {!!nativeBridge()?.writeFile && (
            <button className="secondary" disabled={!savable} onClick={() => { onSaveToFolder(); onClose(); }} title="Write the edited .x into a mod folder you pick"
              style={{ ...btn(false), padding: '7px 14px', fontSize: 12.5, opacity: savable ? 1 : 0.55, cursor: savable ? 'pointer' : 'default' }}>Save to folder…</button>
          )}
        </div>

        {!!work && (
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '9px 16px', borderBottom: '1px solid var(--line)' }}>
            <span style={{ fontSize: 11.5, color: 'var(--text)', fontWeight: 600, whiteSpace: 'nowrap', maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis' }}>{work.name}</span>
            <div style={{ flex: '1 1 160px', height: 6, borderRadius: 999, background: '#ffffff14', overflow: 'hidden', minWidth: 80 }}>
              <div style={{ width: `${pct}%`, height: '100%', background: STATUS_COLOR.done, transition: 'width .2s' }} />
            </div>
            <span style={{ fontSize: 11.5, color: 'var(--muted)', whiteSpace: 'nowrap' }}>
              <b style={{ color: STATUS_COLOR.done }}>{progress.done}</b> done · {progress.wip} in progress · {progress.todo} to do · {progress.total} total
              {missing > 0 && <span title="On the list, but not in the currently loaded game / mods." style={{ color: '#ffd23f' }}> · {missing} not in this install</span>}
            </span>
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '9px 16px 8px' }}>
          <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>Show</span>
          {([['edited', `edited (${editedRels.size})`], ['worklist', `worklist (${progress.total})`], ['all', `all (${clips.length})`]] as const).map(([k, label]) => (
            (k !== 'worklist' || !!work) && <button key={k} className="secondary" onClick={() => setScope(k)} style={btn(scope === k)}>{label}</button>
          ))}
          <span style={{ flex: 1 }} />
          {!!selected.length && !!work && (<>
            <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>Mark ticked</span>
            {(['todo', 'wip', 'done'] as const).map((s) => (
              <button key={s} className="secondary" onClick={() => markSelected(s)} title={`Mark the ${selected.length} ticked as ${STATUS_LABEL[s]}`}
                style={{ ...btn(false), color: STATUS_COLOR[s] }}>{STATUS_MARK[s]} {STATUS_LABEL[s]}</button>
            ))}
          </>)}
        </div>

        <div style={{ flex: 1, minHeight: 0, borderTop: '1px solid var(--line)', borderBottom: '1px solid var(--line)' }}>
          <AssetGrid<T>
            key={scope}
            items={shown as T[]}
            facetLabel={scope === 'worklist' ? 'groups' : 'categories'}
            viewKey="export"
            active={(it) => it.name === currentClip}
            onPick={(it) => { if (exportable(it)) setSel((p) => { const n = new Set(p); if (n.has(it.id)) n.delete(it.id); else n.add(it.id); return n; }); }}
            renderThumb={renderThumb}
            modifiedOf={(it) => editedAt.get(it.rel)}
            badge={statusBadge}
            selected={(it) => sel.has(it.id)}
            selectableOf={exportable}
            onToggleSelect={toggle}
            listExtra={(it) => {
              const bones = editMap.get(it.rel);
              if (bones) return <span style={{ fontSize: 10.5, color: '#33cc66', border: '1px solid #33cc6655', borderRadius: 999, padding: '1px 7px', whiteSpace: 'nowrap' }}>{bones.length} node{bones.length === 1 ? '' : 's'}</span>;
              if (editedRels.has(it.rel)) return <span style={{ fontSize: 10.5, color: '#33cc66', border: '1px solid #33cc6655', borderRadius: 999, padding: '1px 7px', whiteSpace: 'nowrap' }}>retimed</span>;
              return <span style={{ fontSize: 10.5, color: 'var(--muted)', whiteSpace: 'nowrap' }}>{it.format === 'x' ? 'not edited' : `${it.format} clip`}</span>;
            }}
            footerExtra={(visible) => {
              const pick = visible.filter(exportable);
              return (
                <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <span>{sel.size ? `${sel.size} ticked` : 'nothing ticked'}</span>
                  {!!pick.length && <button className="secondary" onClick={() => setSel((p) => { const n = new Set(p); for (const i of pick) n.add(i.id); return n; })} style={{ padding: '2px 8px', fontSize: 11, borderRadius: 6, border: '1px solid var(--line)' }}>tick all {pick.length} shown</button>}
                  {!!sel.size && <button className="secondary" onClick={() => setSel(new Set())} style={{ padding: '2px 8px', fontSize: 11, borderRadius: 6, border: '1px solid var(--line)' }}>clear ticks</button>}
                </span>
              );
            }} />
        </div>

        <div style={{ display: 'flex', gap: 9, alignItems: 'center', flexWrap: 'wrap', padding: '11px 16px 14px' }}>
          <span style={{ fontSize: 11.5, color: 'var(--muted)', whiteSpace: 'nowrap' }}>Rename each set with a</span>
          <select value={affix} onChange={(e) => setAffix(e.target.value as 'prefix' | 'suffix')} style={input}>
            <option value="prefix">prefix</option>
            <option value="suffix">suffix</option>
          </select>
          <input value={affixText} onChange={(e) => setAffixText(e.target.value)} placeholder={affix === 'prefix' ? 'Child_' : '_Edited'}
            title="Goes on the AnimationSet name and the filename, so vanilla is never overwritten"
            style={{ ...input, width: 130 }} />
          <span style={{ fontSize: 11, color: 'var(--muted)', fontFamily: 'ui-monospace, monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {(affix === 'prefix' ? affixText : '') + (selected[0]?.name || currentClip || 'Bob_Idle') + (affix === 'suffix' ? affixText : '')}.x
          </span>
          <span style={{ flex: 1 }} />
          {!!nativeBridge()?.writeFile && (
            <button className="secondary" disabled={!selected.length || busy} onClick={() => void exportToFolder()} title="Write every ticked clip straight into a folder you pick"
              style={{ ...btn(false), padding: '8px 14px', fontSize: 12.5, opacity: selected.length && !busy ? 1 : 0.5, cursor: selected.length && !busy ? 'pointer' : 'default' }}>To folder…</button>
          )}
          <button disabled={!selected.length || busy} onClick={() => void exportZip()}
            title={selected.length ? `Bake and download the ${selected.length} ticked clips` : 'Tick the animations to export (only edited ones can be baked)'}
            style={{ ...btn(!!selected.length && !busy), padding: '9px 18px', fontSize: 12.5, opacity: selected.length && !busy ? 1 : 0.6, cursor: selected.length && !busy ? 'pointer' : 'default' }}>
            {busy ? 'Baking…' : `Export ${selected.length || ''} (.zip)`}
          </button>
        </div>
      </div>
    </div>
  );
}
