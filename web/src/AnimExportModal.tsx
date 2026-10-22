import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AssetGrid, type GridItem } from './AssetGrid';
import { nativeBridge } from './platform/native-fs';
import { makeZip } from './anim-edit/zip';
import { isEditableClipFormat } from './anim-edit/xwrite';
import { STATUS_COLOR, STATUS_LABEL, STATUS_MARK, nextStatus, worklistProgress, type WorklistStatus } from './anim-worklist';
import { readExportNaming, writeExportNaming } from './projects';
import type { CharacterEngine } from './render/character-engine';
import type { PoseData } from './usePoseEditor';

export type ExportClip = GridItem & { id: string; name: string; rel: string; format: string };
type ExportRow<T extends ExportClip> = T & { savedPose?: { name: string; data: PoseData; base: T } };

type Props<T extends ExportClip> = {
  engine: CharacterEngine;
  clips: T[];                                  // every clip in the loaded game / mods
  savedPoses: Record<string, PoseData>;         // named reusable edits, shared by every survivor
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
export function AnimExportModal<T extends ExportClip>({ engine, clips, savedPoses, currentClip, saveAsName, setSaveAsName, savable, boneTick, renderThumb, onDownloadX, onSaveToFolder, onClose, bump, toast }: Props<T>) {
  void boneTick; // re-reads the engine's edit map / worklist below on every edit
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [scope, setScope] = useState<'edited' | 'worklist' | 'all'>('edited');
  const [affix, setAffix] = useState<'prefix' | 'suffix'>(() => readExportNaming().affix);
  const [affixText, setAffixText] = useState(() => readExportNaming().text);
  const [busy, setBusy] = useState<'zip' | 'folder' | null>(null);

  useEffect(() => { writeExportNaming({ affix, text: affixText }); }, [affix, affixText]);
  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);

  const work = engine.worklist();
  const editMap = useMemo(() => engine.clipEditMap(), [engine, boneTick]);
  const editedAt = useMemo(() => { const m = new Map<string, number>(); for (const c of engine.editedClips()) m.set(c.rel, c.editedAt); return m; }, [engine, boneTick]);
  const editedRels = useMemo(() => engine.editedClipRels(), [engine, boneTick]); // a retime with no bone edits still bakes, so this is wider than editMap
  const progress = useMemo(() => worklistProgress(work), [work, boneTick]);
  const savedRows = useMemo<ExportRow<T>[]>(() => {
    const out: ExportRow<T>[] = [];
    for (const [name, data] of Object.entries(savedPoses)) {
      const base = clips.find((c) => (data.rel && c.rel === data.rel) || (data.id && c.id === data.id))
        ?? clips.find((c) => c.name === data.clip);
      if (!base) continue;
      out.push({ ...base, id: `saved-pose:${name}`, key: `saved-pose:${name}`, name, label: name,
        rel: `saved-pose:${name}`, format: data.format || base.format, facet: 'Saved animations',
        source: 'Saved animations', isMod: false, search: `${name} ${data.clip}`.toLowerCase(),
        savedPose: { name, data, base } } as ExportRow<T>);
    }
    return out;
  }, [clips, savedPoses]);
  const allRows = useMemo<ExportRow<T>[]>(() => [...savedRows, ...(clips as ExportRow<T>[])], [savedRows, clips]);

  // Worklist clips the loaded game / mods do not carry. Shown as a count rather than silently dropped:
  // a list written against another mod set would otherwise read as a shorter list.
  const missing = useMemo(() => {
    if (!work) return 0;
    const have = new Set(clips.map((c) => c.name.toLowerCase()));
    return work.items.filter((i) => !have.has(i.name.toLowerCase())).length;
  }, [work, clips]);

  // Each scope re-facets the same clips: the worklist by its own groups, everything else by kind.
  const shown = useMemo(() => {
    const rows = scope === 'edited' ? allRows.filter((c) => !!c.savedPose || editedRels.has(c.rel))
      : scope === 'worklist' ? allRows.filter((c) => !c.savedPose && !!engine.worklistItem(c.name))
      : allRows;
    if (scope === 'all') return rows;
    return rows.map((c) => { const w = engine.worklistItem(c.name); return w ? { ...c, facet: w.group } : c; });
  }, [allRows, scope, editedRels, engine, boneTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const exportable = (c: ExportRow<T>) => isEditableClipFormat(c.format) && (!!c.savedPose || editedRels.has(c.rel));
  const selected = useMemo(() => allRows.filter((c) => sel.has(c.id) && exportable(c)), [allRows, sel, editedRels]); // eslint-disable-line react-hooks/exhaustive-deps

  // Anchor for shift-range ticking. A render-local would reset on every keystroke in the search box.
  const lastIdx = useRef<number | null>(null);
  const toggle = (it: ExportRow<T>, idx: number, shift: boolean, visible: ExportRow<T>[]) => {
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
    const prefix = affix === 'prefix' ? text : '', suffix = affix === 'suffix' ? text : '';
    const ordinary = selected.filter((c) => !c.savedPose);
    const result = await engine.bakeAll(clips, { prefix, suffix, only: ordinary.map((c) => c.rel) });
    for (const row of selected) {
      if (!row.savedPose) continue;
      try {
        const baked = await engine.bakeClipEdit(row.savedPose.base, row.savedPose.data, prefix + row.savedPose.name + suffix);
        result.files.push({ rel: row.rel, ...baked });
      } catch (e) { result.errors.push(`${row.savedPose.name}: ${String((e as Error)?.message ?? e)}`); }
    }
    return result;
  };

  const exportZip = async () => {
    if (!selected.length || busy) return;
    setBusy('zip');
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
    } finally { setBusy(null); }
  };

  const exportToFolder = async () => {
    const b = nativeBridge();
    if (!b?.writeFile) { toast('folder export is desktop-only'); return; }
    if (!selected.length || busy) return;
    setBusy('folder');
    try {
      const { files, errors } = await bake();
      if (!files.length) { toast('nothing to export' + (errors.length ? ': ' + errors[0] : '')); return; }
      const dir =await b.pickDirectory('anim-bulk-export'); if (!dir) return;
      const root = dir.replace(/[\\/]$/, '');
      let n = 0;
      for (const f of files) { await b.writeFile(`${root}/${f.name}.x`, new TextEncoder().encode(f.text)); n++; }
      toast(`wrote ${n} clip${n === 1 ? '' : 's'} to ${root}${errors.length ? ` (${errors.length} skipped)` : ''}`);
    } catch (e) { toast('export failed: ' + (e instanceof Error ? e.message : String(e))); }
    finally { setBusy(null); }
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

  const statusBadge = (c: ExportRow<T>) => {
    if (c.savedPose) return null;
    const w = engine.worklistItem(c.name);
    if (!w) return null;
    return (
      <span role="button" title={`${STATUS_LABEL[w.status]} - click to cycle`}
        onClick={(e) => { e.stopPropagation(); engine.setClipStatus(c.name, nextStatus(w.status)); bump(); }}
        style={{ color: STATUS_COLOR[w.status], fontSize: 12, lineHeight: 1, cursor: 'pointer', flexShrink: 0 }}>{STATUS_MARK[w.status]}</span>
    );
  };

  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  const ready = !!selected.length && !busy;
  const xFiles = selected.length === 1 ? '1 .x file' : `${selected.length || ''} .x files`.trimStart();
  const exportBtn = { ...btn(ready), padding: '9px 18px', fontSize: 12.5, opacity: ready ? 1 : 0.6, cursor: ready ? 'pointer' : 'default' };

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
          {([['edited', `edited (${editedRels.size + savedRows.length})`], ['worklist', `worklist (${progress.total})`], ['all', `all (${allRows.length})`]] as const).map(([k, label]) => (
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
          <AssetGrid<ExportRow<T>>
            key={scope}
            items={shown as ExportRow<T>[]}
            facetLabel={scope === 'worklist' ? 'groups' : 'categories'}
            viewKey="export"
            active={(it) => it.name === currentClip}
            onPick={(it) => { if (exportable(it)) setSel((p) => { const n = new Set(p); if (n.has(it.id)) n.delete(it.id); else n.add(it.id); return n; }); }}
            renderThumb={(it) => it.savedPose?.data.thumb
              ? <img src={it.savedPose.data.thumb} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              : renderThumb?.(it)}
            modifiedOf={(it) => it.savedPose?.data.saved ?? editedAt.get(it.rel)}
            badge={statusBadge}
            selected={(it) => sel.has(it.id)}
            selectableOf={exportable}
            onToggleSelect={toggle}
            listExtra={(it) => {
              if (it.savedPose) { const n = Object.keys(it.savedPose.data.bones || {}).length; return <span style={{ fontSize: 10.5, color: '#33cc66', border: '1px solid #33cc6655', borderRadius: 999, padding: '1px 7px', whiteSpace: 'nowrap' }}>{n} node{n === 1 ? '' : 's'} · saved</span>; }
              const bones = editMap.get(it.rel);
              if (bones) return <span style={{ fontSize: 10.5, color: '#33cc66', border: '1px solid #33cc6655', borderRadius: 999, padding: '1px 7px', whiteSpace: 'nowrap' }}>{bones.length} node{bones.length === 1 ? '' : 's'}</span>;
              if (editedRels.has(it.rel)) return <span style={{ fontSize: 10.5, color: '#33cc66', border: '1px solid #33cc6655', borderRadius: 999, padding: '1px 7px', whiteSpace: 'nowrap' }}>retimed</span>;
              return <span style={{ fontSize: 10.5, color: 'var(--muted)', whiteSpace: 'nowrap' }}>{isEditableClipFormat(it.format) ? 'not edited' : `${it.format} clip`}</span>;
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
            <button disabled={!selected.length || !!busy} onClick={() => void exportToFolder()}
              title={selected.length ? `Bake the ${selected.length} ticked clips and write each one as its own .x straight into a folder you pick, nothing to unzip` : 'Tick the animations to export (only edited ones can be baked)'}
              style={exportBtn}>
              {busy === 'folder' ? 'Baking…' : `Export ${xFiles} to folder…`}
            </button>
          )}
          <button disabled={!selected.length || !!busy} onClick={() => void exportZip()}
            title={selected.length ? `Bake the ${selected.length} ticked clips and download them together in one .zip` : 'Tick the animations to export (only edited ones can be baked)'}
            style={exportBtn}>
            {busy === 'zip' ? 'Baking…' : `Export ${xFiles} as .zip`}
          </button>
        </div>
      </div>
    </div>
  );
}
