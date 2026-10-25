import { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { CharacterEngine } from './render/character-engine';
import { agoLabel, type AnimProjectApi } from './useAnimProject';
import { nativeBridge } from './platform/native-fs';
import { isEditableClipFormat } from './anim-edit/xwrite';

// One animation in the browser. Carries everything both the engine (id/name/format/rel) and the
// viewer's playClip (actor/isMod) need, so a row can be handed straight to either.
export type AnimRow = { id: string; name: string; rel: string; format: string; actor: string; isMod: boolean; facet: string; source: string };

type Props = {
  engine: CharacterEngine;
  items: AnimRow[];
  currentClipId: string | null;
  boneTick: number;                    // re-read the engine's edit state after every edit
  onOpen: (c: AnimRow) => void;        // load a clip into the pose editor (edits are kept per clip, so this never loses work)
  onClose: () => void;
  project: AnimProjectApi;             // save / load / autosave of every clip's edits
  bump: () => void;
  toast: (msg: string) => void;
  /** Starts the list filtered, e.g. to the clips of a Gunworks grip session. */
  initialQuery?: string;
};

const ROW_H = 34;
const input = { background: '#14141a', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, padding: '6px 8px', fontSize: 12 } as const;

/** Name tokens worth offering as a one-click filter: CamelCase / underscore words, minus the actor
 *  prefix and bare numbers. PZ names the weapon in the middle or at the end (Bob_AttackFloorRifle,
 *  Bob_AimToIdle_Rifle), so a token match is what groups a weapon's set - a name prefix is not. */
function nameTokens(name: string): string[] {
  const raw = name.replace(/^Bob_?/i, '').split(/[_\s]+|(?=[A-Z][a-z])/g);
  const seen = new Set<string>(), out: string[] = [];
  for (const t of raw) {
    const w = t.trim(); if (w.length < 3 || /^\d+$/.test(w)) continue;
    const k = w.toLowerCase(); if (seen.has(k)) continue;
    seen.add(k); out.push(w);
  }
  return out;
}

/** Browse every animation, hop between them, and bulk-paste the copied node edits onto a chosen set.
 *  Deliberately one surface: picking which animations to paste onto is the same act as finding the
 *  animation you want to look at, and doing both in one list means you can check the result in place. */
export function AnimEditsModal({ engine, items, currentClipId, boneTick, onOpen, onClose, project, bump, toast, initialQuery }: Props) {
  void boneTick; // bumped on every edit: re-reads the engine's clipboard / badge / undo state below
  const [q, setQ] = useState(initialQuery ?? '');
  const [facet, setFacet] = useState('');
  const [source, setSource] = useState('');
  const [editedOnly, setEditedOnly] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [nodesOff, setNodesOff] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<'offset' | 'timeline'>('offset');
  const [skipEdited, setSkipEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ clips: number; bones: number; skipped: number; errors: string[] } | null>(null);
  const lastRow = useRef<number | null>(null); // anchor for shift-range ticking
  const scrollRef = useRef<HTMLDivElement>(null);

  const xfer = engine.nodeXferInfo();
  const editMap = useMemo(() => engine.clipEditMap(), [engine, boneTick]); // rel -> edited bones, refreshed on every edit
  const undoLabel = engine.lastBulkLabel();
  const copyable = engine.copyableNodeCount(); // nodes the "copy from here" shortcut would take
  const stats = useMemo(() => engine.projectStats(), [engine, boneTick]);
  const hasProject = stats.clips > 0 || stats.worklist > 0;
  // Edits whose clip isn't in the loaded game/mods - a project saved against a different mod set. They
  // are kept (re-enable the mod and they come back) but would otherwise read as a phantom count.
  const missing = useMemo(() => { const have = new Set(items.map((i) => i.rel)); return [...editMap.keys()].filter((r) => !have.has(r)).length; }, [items, editMap]);

  const facets = useMemo(() => [...new Set(items.map((i) => i.facet))].sort(), [items]);
  const sources = useMemo(() => [...new Set(items.map((i) => i.source))].sort(), [items]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items.filter((i) => (!needle || i.name.toLowerCase().includes(needle))
      && (!facet || i.facet === facet) && (!source || i.source === source)
      && (!editedOnly || editMap.has(i.rel)));
  }, [items, q, facet, source, editedOnly, editMap]);
  const pastable = shown.filter((i) => isEditableClipFormat(i.format));

  // Tokens of the clip the edits came from, each with how many animations carry it: the one-click route
  // from "I tweaked the rifle idle" to "every rifle animation".
  const tokens = useMemo(() => {
    if (!xfer?.clip) return [];
    return nameTokens(xfer.clip)
      .map((t) => ({ t, n: items.filter((i) => i.name.toLowerCase().includes(t.toLowerCase())).length }))
      .filter((x) => x.n > 1).sort((a, b) => a.n - b.n).slice(0, 4);
  }, [xfer?.clip, items]);

  const rowVirt = useVirtualizer({ count: shown.length, getScrollElement: () => scrollRef.current, estimateSize: () => ROW_H, overscan: 8 });
  useEffect(() => { rowVirt.scrollToOffset(0); }, [q, facet, source, editedOnly]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);

  const selected = items.filter((i) => sel.has(i.id) && isEditableClipFormat(i.format));
  const activeNodes = (xfer?.nodes ?? []).filter((n) => !nodesOff.has(n.bone));

  const toggle = (id: string, idx: number, shift: boolean) => {
    setSel((prev) => {
      const next = new Set(prev);
      const on = !next.has(id);
      const from = shift && lastRow.current != null ? lastRow.current : idx;
      for (let i = Math.min(from, idx); i <= Math.max(from, idx); i++) {
        const r = shown[i]; if (!r || !isEditableClipFormat(r.format)) continue;
        if (on) next.add(r.id); else next.delete(r.id);
      }
      return next;
    });
    lastRow.current = idx;
    setResult(null);
  };
  const pickToken = (t: string) => { setQ(t); setFacet(''); setSource(''); setEditedOnly(false); setResult(null); };
  const selectShown = () => { setSel((p) => { const n = new Set(p); for (const i of pastable) n.add(i.id); return n; }); setResult(null); };

  const apply = async () => {
    if (!xfer || !selected.length || busy) return;
    setBusy(true);
    try {
      const r = await engine.applyNodeEdits(selected, activeNodes.map((n) => n.bone), { mode, skipEdited });
      setResult(r); bump();
      if (r.clips) toast(`pasted ${activeNodes.length} node${activeNodes.length === 1 ? '' : 's'} onto ${r.clips} animation${r.clips === 1 ? '' : 's'}`);
      else toast(r.errors[0] || 'nothing to paste');
    } finally { setBusy(false); }
  };

  const chip = (key: string, active: boolean, onClick: () => void, title: string, children: React.ReactNode) => (
    <button key={key} className="secondary" onClick={onClick} title={title}
      style={{ padding: '3px 9px', fontSize: 11.5, borderRadius: 999, cursor: 'pointer', whiteSpace: 'nowrap', border: `1px solid ${active ? 'var(--accent)' : 'var(--line)'}`, background: active ? 'var(--accent)' : 'var(--panel)', color: active ? '#fff' : 'var(--text)' }}>{children}</button>
  );

  return (
    <div style={{ position: 'fixed', inset: 0, background: '#000000aa', zIndex: 460, display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(940px, 94vw)', height: 'min(760px, 88vh)', display: 'flex', flexDirection: 'column', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, overflow: 'hidden' }}>

        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, padding: '14px 16px 10px' }}>
          <span style={{ fontWeight: 600, fontSize: 15 }}>Animations</span>
          <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>click a row to open it · tick rows to paste onto them</span>
          <span style={{ flex: 1 }} />
          <span role="button" onClick={onClose} title="Close (Esc)" style={{ cursor: 'pointer', color: 'var(--muted)', padding: '0 4px', fontSize: 15 }}>✕</span>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', padding: '8px 16px', margin: '0 0 10px', background: '#00000033', borderTop: '1px solid var(--line)', borderBottom: '1px solid var(--line)' }}>
          <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>
            <b style={{ color: 'var(--text)' }}>Project</b>{stats.clips ? ` · ${stats.clips} animation${stats.clips === 1 ? '' : 's'}, ${stats.bones} bone${stats.bones === 1 ? '' : 's'}` : ' · nothing edited yet'}{stats.worklist ? ` · ${stats.worklist}-clip worklist` : ''}
            {project.savedAt ? <span title="Autosaved to this browser after every edit"> · autosaved {agoLabel(project.savedAt)}</span> : null}
            {missing > 0 && <span title="These edits are for animations that aren't in the currently loaded game / mods. They are kept, not dropped - load that mod set and they come back." style={{ color: '#ffd23f' }}> · {missing} not in this install</span>}
          </span>
          <span style={{ flex: 1 }} />
          {project.restorable && (<>
            {chip('restore', true, project.restore, `Load the ${project.restorable.clips} edited animations${project.restorable.items ? ` and the ${project.restorable.items}-clip worklist` : ''} autosaved ${agoLabel(project.restorable.savedAt) || 'earlier'}`, `↻ restore ${project.restorable.clips || project.restorable.items} from last session`)}
            <span role="button" onClick={() => project.forget()} title="Forget that autosave for good" style={{ cursor: 'pointer', color: 'var(--muted)', fontSize: 12, padding: '0 2px' }}>✕</span>
          </>)}
          <button className="secondary" onClick={project.saveFile} disabled={!hasProject} title="Save every animation's edits to one .json you can reopen or move to another machine"
            style={{ padding: '3px 9px', fontSize: 11.5, borderRadius: 6, border: '1px solid var(--line)', opacity: hasProject ? 1 : 0.5, cursor: hasProject ? 'pointer' : 'default' }}>save…</button>
          {!!nativeBridge()?.writeFile && <button className="secondary" onClick={() => void project.saveToFolder()} disabled={!hasProject} title="Write the project .json straight into a folder you pick"
            style={{ padding: '3px 9px', fontSize: 11.5, borderRadius: 6, border: '1px solid var(--line)', opacity: hasProject ? 1 : 0.5, cursor: hasProject ? 'pointer' : 'default' }}>to folder…</button>}
          <button className="secondary" onClick={project.pickFile} title="Open a saved project (replaces the edits in this session)" style={{ padding: '3px 9px', fontSize: 11.5, borderRadius: 6, border: '1px solid var(--line)' }}>load…</button>
          {!!stats.clips && <button className="secondary" onClick={() => { const n = engine.clearProject(); project.forget(true); bump(); setResult(null); toast(n ? `cleared ${n} animation${n === 1 ? '' : 's'} - Undo to bring them back` : 'nothing to clear'); }}
            title="Drop every animation's edits (undoable)" style={{ padding: '3px 9px', fontSize: 11.5, borderRadius: 6, border: '1px solid var(--line)' }}>clear all</button>}
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', padding: '0 16px 10px' }}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${items.length} animations…`} autoFocus style={{ ...input, flex: '1 1 180px', minWidth: 140 }} />
          <select value={facet} onChange={(e) => setFacet(e.target.value)} style={input}>
            <option value="">all kinds</option>
            {facets.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
          <select value={source} onChange={(e) => setSource(e.target.value)} style={input}>
            <option value="">all sources</option>
            {sources.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
          {chip('edited', editedOnly, () => setEditedOnly((v) => !v), 'Show only animations that carry edits this session', `edited (${editMap.size})`)}
        </div>

        {!!tokens.length && (
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', padding: '0 16px 10px', fontSize: 11.5, color: 'var(--muted)' }}>
            <span>from <b style={{ color: 'var(--text)' }}>{xfer!.clip}</b>:</span>
            {tokens.map(({ t, n }) => chip(t, q.trim().toLowerCase() === t.toLowerCase(), () => pickToken(t), `Filter to the ${n} animations whose name contains "${t}"`, `${t} (${n})`))}
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0 16px 6px', fontSize: 11, color: 'var(--muted)' }}>
          <span>{shown.length} shown{sel.size ? ` · ${sel.size} ticked` : ''}</span>
          <span style={{ flex: 1 }} />
          {!!pastable.length && <button className="secondary" onClick={selectShown} style={{ padding: '2px 8px', fontSize: 11, borderRadius: 6, border: '1px solid var(--line)' }}>tick all {pastable.length} shown</button>}
          {!!sel.size && <button className="secondary" onClick={() => { setSel(new Set()); setResult(null); }} style={{ padding: '2px 8px', fontSize: 11, borderRadius: 6, border: '1px solid var(--line)' }}>clear ticks</button>}
        </div>

        <div ref={scrollRef} style={{ flex: 1, minHeight: 0, overflowY: 'auto', borderTop: '1px solid var(--line)', borderBottom: '1px solid var(--line)' }}>
          {!shown.length && <div style={{ padding: '40px 16px', textAlign: 'center', color: 'var(--muted)', fontSize: 12.5 }}>No animations match.</div>}
          <div style={{ height: rowVirt.getTotalSize(), position: 'relative' }}>
            {rowVirt.getVirtualItems().map((v) => {
              const it = shown[v.index]; if (!it) return null;
              const labels = editMap.has(it.rel) ? engine.nodeLabelsFor(editMap.get(it.rel)!) : null;
              const isCur = it.id === currentClipId;
              const canPaste = isEditableClipFormat(it.format);
              const ticked = sel.has(it.id);
              return (
                <div key={it.id} style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: ROW_H, transform: `translateY(${v.start}px)`, display: 'flex', alignItems: 'center', gap: 8, padding: '0 16px', boxSizing: 'border-box', background: isCur ? '#5b8cff1f' : ticked ? '#ffffff08' : 'transparent', borderLeft: `2px solid ${isCur ? 'var(--accent)' : 'transparent'}` }}>
                  <input type="checkbox" checked={ticked} disabled={!canPaste} title={canPaste ? 'Paste the copied node edits onto this animation' : `${it.format} clips can't be edited (only .x)`}
                    onClick={(e) => { e.stopPropagation(); if (canPaste) toggle(it.id, v.index, e.shiftKey); }} onChange={() => { /* handled on click, for shift */ }}
                    style={{ accentColor: 'var(--accent)', cursor: canPaste ? 'pointer' : 'default', opacity: canPaste ? 1 : 0.3, flexShrink: 0 }} />
                  <div onClick={() => { if (!isCur) onOpen(it); }} title={isCur ? 'Already open' : 'Open this animation in the pose editor'} style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', height: '100%' }}>
                    <span style={{ fontSize: 12.5, color: isCur ? '#fff' : 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.name}</span>
                    <span style={{ fontSize: 10.5, color: 'var(--muted)', whiteSpace: 'nowrap', flexShrink: 0 }}>{it.facet}{it.source !== 'Vanilla' ? ` · ${it.source}` : ''}</span>
                    <span style={{ flex: 1 }} />
                    {labels && <span title={`edited nodes: ${labels.join(', ')}`} style={{ fontSize: 10.5, color: '#33cc66', border: '1px solid #33cc6655', borderRadius: 999, padding: '1px 7px', whiteSpace: 'nowrap', flexShrink: 0 }}>{labels.length} node{labels.length === 1 ? '' : 's'}</span>}
                  </div>
                  {labels && <span role="button" title="Drop this animation's edits" onClick={(e) => { e.stopPropagation(); engine.clearClipEdits([it]); bump(); setResult(null); }}
                    style={{ cursor: 'pointer', color: 'var(--muted)', fontSize: 12, padding: '0 4px', flexShrink: 0 }}>↺</span>}
                </div>
              );
            })}
          </div>
        </div>

        <div style={{ padding: '10px 16px 14px', display: 'flex', flexDirection: 'column', gap: 9 }}>
          {xfer ? (<>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>Copied from <b style={{ color: 'var(--text)' }}>{xfer.clip || 'this animation'}</b>:</span>
              {xfer.nodes.map((n) => chip(n.bone, !nodesOff.has(n.bone), () => { setNodesOff((p) => { const s = new Set(p); if (s.has(n.bone)) s.delete(n.bone); else s.add(n.bone); return s; }); setResult(null); },
                `${n.bones} bone${n.bones === 1 ? '' : 's'}${n.animated ? ', animated over the clip' : ''} - click to include / exclude`, n.label))}
              <span style={{ flex: 1 }} />
              <span role="button" onClick={() => { engine.clearNodeXfer(); bump(); setResult(null); }} title="Forget the copied edits" style={{ cursor: 'pointer', color: 'var(--muted)', fontSize: 12 }}>✕</span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', fontSize: 11.5 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }} title="Write the pose as one constant offset, held for the whole target animation. Length-independent.">
                <input type="radio" checked={mode === 'offset'} onChange={() => { setMode('offset'); setResult(null); }} style={{ accentColor: 'var(--accent)' }} />pose offset
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: xfer.animated ? 'pointer' : 'default', opacity: xfer.animated ? 1 : 0.4 }}
                title={xfer.animated ? 'Copy the whole keyframe timeline, stretched onto each target’s own length.' : 'Nothing copied varies over time, so this is the same as a pose offset.'}>
                <input type="radio" disabled={!xfer.animated} checked={mode === 'timeline'} onChange={() => { setMode('timeline'); setResult(null); }} style={{ accentColor: 'var(--accent)' }} />full timeline
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer', color: 'var(--muted)' }} title="Leave a target's own edit for a node alone instead of overwriting it.">
                <input type="checkbox" checked={skipEdited} onChange={(e) => { setSkipEdited(e.target.checked); setResult(null); }} style={{ accentColor: 'var(--accent)' }} />keep edits already on the target
              </label>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 11.5, color: 'var(--muted)', flex: 1, minWidth: 0 }}>
                {result
                  ? <span style={{ color: result.clips ? '#33cc66' : 'var(--muted)' }}>{result.clips ? `✓ pasted onto ${result.clips} animation${result.clips === 1 ? '' : 's'} (${result.bones} bones)${result.skipped ? ` · ${result.skipped} kept` : ''}` : (result.errors[0] || 'nothing changed')}</span>
                  : `${mode === 'offset' ? 'Holds this offset for the whole' : 'Stretches the copied keyframes over each'} target animation.`}
              </span>
              {undoLabel && <button className="secondary" onClick={() => { engine.undoLastBulk(); bump(); setResult(null); toast('undone'); }} title={`Undo: ${undoLabel}`} style={{ padding: '6px 12px', fontSize: 12, borderRadius: 6, border: '1px solid var(--line)' }}>Undo</button>}
              <button disabled={!selected.length || !activeNodes.length || busy} onClick={apply}
                title={!activeNodes.length ? 'Include at least one node' : !selected.length ? 'Tick the animations to paste onto' : undefined}
                style={{ padding: '8px 16px', fontSize: 12.5, borderRadius: 6, whiteSpace: 'nowrap', cursor: selected.length && activeNodes.length && !busy ? 'pointer' : 'default', border: `1px solid ${selected.length && activeNodes.length ? 'var(--accent)' : 'var(--line)'}`, background: selected.length && activeNodes.length ? 'var(--accent)' : 'var(--panel)', color: selected.length && activeNodes.length ? '#fff' : 'var(--muted)' }}>
                {busy ? 'Pasting…' : `Paste ${activeNodes.length} node${activeNodes.length === 1 ? '' : 's'} onto ${selected.length}`}
              </button>
            </div>
          </>) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 11.5, color: 'var(--muted)', flex: 1, lineHeight: 1.5 }}>
                Nothing copied yet. Pose an animation, select the nodes you changed, then <b style={{ color: 'var(--text)' }}>Copy</b> them here or from the pose panel - you can then paste them onto as many animations as you like.
              </span>
              {undoLabel && <button className="secondary" onClick={() => { engine.undoLastBulk(); bump(); toast('undone'); }} title={`Undo: ${undoLabel}`} style={{ padding: '6px 12px', fontSize: 12, borderRadius: 6, border: '1px solid var(--line)' }}>Undo</button>}
              <button disabled={!copyable} onClick={() => { const n = engine.copyNodeEdits(); bump(); toast(n ? `copied ${n} node${n === 1 ? '' : 's'}` : 'nothing to copy'); }}
                title={copyable ? 'Copy the current animation’s edited nodes' : 'Edit a node on the open animation first'}
                style={{ padding: '8px 16px', fontSize: 12.5, borderRadius: 6, whiteSpace: 'nowrap', cursor: copyable ? 'pointer' : 'default', border: `1px solid ${copyable ? 'var(--accent)' : 'var(--line)'}`, background: copyable ? 'var(--accent)' : 'var(--panel)', color: copyable ? '#fff' : 'var(--muted)' }}>
                Copy {copyable || ''} edited node{copyable === 1 ? '' : 's'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
