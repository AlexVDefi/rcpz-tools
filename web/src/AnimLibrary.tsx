import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AssetGrid, type GridItem } from './AssetGrid';
import type { CharacterEngine } from './render/character-engine';
import { isEditableClipFormat } from './anim-edit/xwrite';
import { STATUS_LABEL, worklistProgress, type WorklistStatus } from './anim-worklist';
import type { PoseData } from './usePoseEditor';
import { Segmented, Switch, Tool, ToolGroup } from './ui/Panel';
import { IcoCheck, IcoCheckAll, IcoCopy, IcoDownload, IcoList, IcoPaste, IcoPencil, IcoReset, IcoTrash, IcoUndo, IcoX, Svg } from './ui/icons';

export type LibScope = 'all' | 'edited' | 'saved' | 'worklist';
export type LibClip = GridItem & { id: string; name: string; rel: string; format: string; savedPose?: { name: string; data: PoseData } };

type Props<T extends LibClip> = {
  engine: CharacterEngine | null;
  clips: T[];
  saved: T[];
  scope: LibScope;
  setScope: (s: LibScope) => void;
  currentClipId: string | null;
  boneTick: number;
  bump: () => void;
  toast: (msg: string) => void;
  onPick: (it: T) => void;
  renderThumb: (it: T) => ReactNode;
  badge?: (it: T) => ReactNode;
  modifiedOf?: (it: T) => number | undefined;
  onWorklist: () => void;
  onExport: (rows: T[]) => void;
  onDeleteSaved: (name: string) => void;
  onRenameSaved: (from: string, to: string) => boolean;
};

const STATUS_TONE: Record<WorklistStatus, string> = { todo: 'var(--muted)', wip: 'var(--warn)', done: 'var(--ok)' };
const IcoStatus = ({ s }: { s: WorklistStatus }) => (
  <Svg size={13}><circle cx={12} cy={12} r={7} fill={s === 'done' ? 'currentColor' : 'none'} />{s === 'wip' && <path d="M12 5a7 7 0 0 1 0 14z" fill="currentColor" />}</Svg>
);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const pill = { fontSize: 11, color: 'var(--ok)', border: '1px solid var(--line)', borderRadius: 999, padding: '1px 7px', whiteSpace: 'nowrap' } as const;
const bar = { display: 'flex', alignItems: 'center', gap: 6, padding: '6px 8px', borderTop: '1px solid var(--line)', flexWrap: 'wrap' } as const;

/** Every animation in one place: browse, filter to what you edited, saved or planned, then act on a selection. */
export function AnimLibrary<T extends LibClip>({ engine, clips, saved, scope, setScope, currentClipId, boneTick, bump, toast, onPick, renderThumb, badge, modifiedOf, onWorklist, onExport, onDeleteSaved, onRenameSaved }: Props<T>) {
  void boneTick;
  const work = engine?.worklist() ?? null;
  const progress = worklistProgress(work);
  const editedRels = useMemo(() => engine?.editedClipRels() ?? new Set<string>(), [engine, boneTick]);
  const editMap = useMemo(() => engine?.clipEditMap() ?? new Map<string, string[]>(), [engine, boneTick]);
  const xfer = engine?.nodeXferInfo() ?? null;
  const copyable = engine?.copyableNodeCount() ?? 0;
  const undoLabel = engine?.lastBulkLabel() ?? null;

  const effective: LibScope = scope === 'worklist' && !work ? 'all' : scope;
  const edited = useMemo(() => clips.filter((c) => editedRels.has(c.rel)), [clips, editedRels]);
  const items = useMemo<T[]>(() => {
    if (effective === 'edited') return edited;
    if (effective === 'saved') return saved;
    if (effective === 'worklist' && engine) {
      const out: T[] = [];
      for (const c of clips) { const w = engine.worklistItem(c.name); if (w) out.push({ ...c, facet: w.group }); }
      return out;
    }
    return [...saved, ...clips];
  }, [effective, edited, saved, clips, engine, boneTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const [sel, setSel] = useState<Set<string>>(new Set());
  const [nodesOff, setNodesOff] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<'offset' | 'timeline'>('offset');
  const [keepTarget, setKeepTarget] = useState(false);
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<{ from: string; to: string } | null>(null);
  const lastIdx = useRef<number | null>(null);
  useEffect(() => { setSel(new Set()); lastIdx.current = null; }, [effective]);
  useEffect(() => { setRenaming(null); }, [sel]);

  const selectable = (it: T) => !!it.savedPose || isEditableClipFormat(it.format);
  const picked = items.filter((i) => sel.has(i.id));
  const exportable = picked.filter((i) => !!i.savedPose || editedRels.has(i.rel));
  const pastable = picked.filter((i) => !i.savedPose && isEditableClipFormat(i.format));
  const clearable = picked.filter((i) => !i.savedPose && editMap.has(i.rel));
  const savedPicked = picked.filter((i) => !!i.savedPose);
  const onList = picked.filter((i) => !i.savedPose && engine?.worklistItem(i.name));
  const activeNodes = (xfer?.nodes ?? []).filter((n) => !nodesOff.has(n.bone));

  const toggle = (it: T, idx: number, shift: boolean, visible: T[]) => {
    setSel((prev) => {
      const next = new Set(prev);
      const on = !next.has(it.id);
      const from = shift && lastIdx.current != null ? lastIdx.current : idx;
      for (let i = Math.min(from, idx); i <= Math.max(from, idx); i++) {
        const r = visible[i]; if (!r || !selectable(r)) continue;
        if (on) next.add(r.id); else next.delete(r.id);
      }
      return next;
    });
    lastIdx.current = idx;
  };

  const paste = async () => {
    if (!engine || !xfer || !pastable.length || !activeNodes.length || busy) return;
    setBusy(true);
    try {
      const r = await engine.applyNodeEdits(pastable as never, activeNodes.map((n) => n.bone), { mode, skipEdited: keepTarget });
      bump();
      toast(r.clips ? `Pasted onto ${plural(r.clips, 'animation')}${r.skipped ? `, kept ${r.skipped} existing edits` : ''}` : (r.errors[0] || 'Nothing to paste'));
    } finally { setBusy(false); }
  };
  const clearEdits = () => {
    if (!engine) return;
    const n = engine.clearClipEdits(clearable as never);
    bump(); toast(n ? `Cleared edits on ${plural(n, 'animation')}. Undo brings them back.` : 'Nothing to clear');
  };
  const deleteSaved = () => {
    const names = savedPicked.map((i) => i.savedPose!.name);
    if (!names.length || !window.confirm(`Delete ${names.length === 1 ? `the saved animation "${names[0]}"` : plural(names.length, 'saved animation')}? This can't be undone.`)) return;
    for (const n of names) onDeleteSaved(n);
    setSel(new Set());
  };
  const commitRename = () => {
    if (!renaming) return;
    if (renaming.to.trim() === renaming.from || !renaming.to.trim()) { setRenaming(null); return; }
    if (onRenameSaved(renaming.from, renaming.to)) { toast(`Renamed to "${renaming.to.trim()}"`); setSel(new Set()); }
  };
  const mark = (s: WorklistStatus) => {
    if (!engine) return;
    const n = engine.setClipStatus(onList.map((i) => i.name), s);
    bump(); toast(n ? `Marked ${n} ${STATUS_LABEL[s]}` : `Already ${STATUS_LABEL[s]}`);
  };

  const scopes = [
    { id: 'all' as const, label: 'All', title: 'Every animation' },
    { id: 'edited' as const, label: `Edited ${edited.length}`, title: 'Animations you changed' },
    { id: 'saved' as const, label: `Saved ${saved.length}`, title: 'Saved animations, kept in this browser for every project' },
    ...(work ? [{ id: 'worklist' as const, label: `Worklist ${progress.total}`, title: `${work.name}: ${progress.done} of ${progress.total} done` }] : []),
  ];
  const empty = effective === 'saved' ? 'No saved animations yet. Save one from the pose editor.'
    : effective === 'edited' ? 'Nothing edited yet. Open an animation and pose it.'
    : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, height: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 8px', borderBottom: '1px solid var(--line)' }}>
        <div style={{ flex: 1, minWidth: 0 }}><Segmented<LibScope> value={effective} onChange={setScope} options={scopes} /></div>
        <Tool onClick={onWorklist} active={effective === 'worklist'} title={work ? `Worklist: ${progress.done} of ${progress.total} done` : 'Import a worklist'}><IcoList size={15} /></Tool>
      </div>

      {empty && !items.length ? (
        <div style={{ flex: 1, display: 'grid', placeItems: 'center', padding: 24, textAlign: 'center', fontSize: 12, color: 'var(--muted)' }}>{empty}</div>
      ) : (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          <AssetGrid<T>
            key={effective}
            items={items}
            facetLabel={effective === 'worklist' ? 'groups' : 'categories'}
            viewKey="anim"
            active={(it) => it.id === currentClipId}
            onPick={onPick}
            modifiedOf={modifiedOf}
            badge={badge}
            renderThumb={renderThumb}
            selected={(it) => sel.has(it.id)}
            selectableOf={selectable}
            onToggleSelect={toggle}
            selectTitle="Select (Shift for a range)"
            onRename={(it) => { if (it.savedPose) setRenaming({ from: it.savedPose.name, to: it.savedPose.name }); }}
            listExtra={(it) => {
              if (it.savedPose) { const n = Object.keys(it.savedPose.data.bones || {}).length; return <span style={pill}>Saved{n ? ` · ${plural(n, 'handle')}` : ''}</span>; }
              const n = editMap.get(it.rel)?.length;
              if (n) return <span style={pill}>{plural(n, 'handle')}</span>;
              return editedRels.has(it.rel) ? <span style={pill}>Retimed</span> : null;
            }}
            extraControls={(
              <ToolGroup>
                <Tool disabled={!copyable} onClick={() => { const n = engine?.copyNodeEdits() ?? 0; bump(); toast(n ? `Copied ${plural(n, 'handle')}. Select animations to paste onto.` : 'Nothing to copy'); }}
                  title={copyable ? `Copy ${plural(copyable, 'edited handle')} from the open animation` : 'Copy edits (edit a handle first)'}><IcoCopy size={15} /></Tool>
                {undoLabel && <Tool onClick={() => { engine?.undoLastBulk(); bump(); toast('Undone'); }} title={`Undo: ${undoLabel}`}><IcoUndo size={15} /></Tool>}
              </ToolGroup>
            )}
            footerExtra={(visible) => {
              const all = visible.filter(selectable);
              return (
                <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                  {!!all.length && <Tool onClick={() => setSel((p) => { const n = new Set(p); for (const i of all) n.add(i.id); return n; })} title={`Select all ${all.length} shown`}><IcoCheckAll size={14} /></Tool>}
                </span>
              );
            }} />
        </div>
      )}

      {xfer && (
        <div style={{ ...bar, background: 'var(--well)' }}>
          <span style={{ display: 'grid', color: 'var(--accent-text)' }} title="Copied edits"><IcoCopy size={14} /></span>
          <span style={{ fontSize: 12, fontWeight: 600, maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={xfer.clip || 'This animation'}>{xfer.clip || 'This animation'}</span>
          {xfer.nodes.map((n) => (
            <button key={n.bone} type="button" className="pz-tool" aria-pressed={!nodesOff.has(n.bone)} title={`${plural(n.bones, 'bone')}${n.animated ? ', animated' : ''}`}
              onClick={() => setNodesOff((p) => { const s = new Set(p); if (s.has(n.bone)) s.delete(n.bone); else s.add(n.bone); return s; })}
              style={{ height: 24, padding: '0 8px', borderRadius: 999, border: '1px solid var(--line)', fontWeight: 500 }}>{n.label}</button>
          ))}
          <span style={{ flex: 1 }} />
          <Tool onClick={() => { engine?.clearNodeXfer(); bump(); }} title="Clear copied edits"><IcoX /></Tool>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%' }}>
            <div style={{ width: 200 }}>
              <Segmented value={mode} onChange={setMode} options={[
                { id: 'offset', label: 'Pose', title: 'Hold the copied pose for the whole clip' },
                { id: 'timeline', label: 'Timeline', disabled: !xfer.animated, title: xfer.animated ? 'Copy the keys, stretched to each clip' : "The copied handles don't move over time" },
              ]} />
            </div>
            <Switch on={keepTarget} onChange={setKeepTarget} label="Keep theirs" title="Animations that already edit these handles keep their own edits" />
            <span style={{ flex: 1 }} />
            <button type="button" className="pz-tool pz-primary" disabled={!pastable.length || !activeNodes.length || busy} onClick={() => void paste()}
              title={!pastable.length ? 'Select animations to paste onto' : `Paste onto ${plural(pastable.length, 'animation')}`}>
              <IcoPaste size={14} />{busy ? 'Pasting' : pastable.length ? `Paste onto ${pastable.length}` : 'Paste'}
            </button>
          </div>
        </div>
      )}

      {renaming && (
        <div style={bar}>
          <input autoFocus value={renaming.to} aria-label="New name" onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setRenaming({ ...renaming, to: e.target.value })}
            onKeyDown={(e) => { if (e.key === 'Enter') commitRename(); else if (e.key === 'Escape') { e.stopPropagation(); setRenaming(null); } }}
            style={{ flex: 1, minWidth: 0, height: 26, boxSizing: 'border-box', background: 'var(--well)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, padding: '0 8px', fontSize: 12 }} />
          <Tool primary onClick={commitRename} title="Rename (Enter)"><IcoCheck size={14} /></Tool>
          <Tool onClick={() => setRenaming(null)} title="Cancel (Esc)"><IcoX /></Tool>
        </div>
      )}
      {!!picked.length && !renaming && (
        <div style={bar}>
          <span style={{ fontSize: 12, fontWeight: 600 }}>{picked.length} selected</span>
          <Tool onClick={() => setSel(new Set())} title="Clear selection"><IcoX /></Tool>
          <span style={{ flex: 1 }} />
          {!!onList.length && (
            <ToolGroup>
              {(['todo', 'wip', 'done'] as const).map((s) => (
                <Tool key={s} onClick={() => mark(s)} title={`Mark ${STATUS_LABEL[s]}`}><span style={{ display: 'grid', color: STATUS_TONE[s] }}><IcoStatus s={s} /></span></Tool>
              ))}
            </ToolGroup>
          )}
          {!!clearable.length && <Tool onClick={clearEdits} title={`Clear edits on ${plural(clearable.length, 'animation')} (undoable)`}><IcoReset size={15} /></Tool>}
          {savedPicked.length === 1 && picked.length === 1 && <Tool onClick={() => setRenaming({ from: savedPicked[0].savedPose!.name, to: savedPicked[0].savedPose!.name })} title="Rename"><IcoPencil size={15} /></Tool>}
          {!!savedPicked.length && <Tool danger onClick={deleteSaved} title={`Delete ${plural(savedPicked.length, 'saved animation')}`}><IcoTrash size={15} /></Tool>}
          <button type="button" className={`pz-tool${xfer ? '' : ' pz-primary'}`} disabled={!exportable.length} onClick={() => onExport(exportable)}
            title={exportable.length ? `Export ${plural(exportable.length, 'animation')} as .x` : 'Only edited or saved animations can be exported'}>
            <IcoDownload size={14} />Export{exportable.length ? ` ${exportable.length}` : ''}
          </button>
        </div>
      )}
    </div>
  );
}
