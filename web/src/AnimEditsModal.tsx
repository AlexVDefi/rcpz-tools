import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { CharacterEngine } from './render/character-engine';
import { agoLabel, type AnimProjectApi } from './useAnimProject';
import { nativeBridge } from './platform/native-fs';
import { isEditableClipFormat } from './anim-edit/xwrite';
import { IconSegmented, Segmented, Switch, Tool, ToolGroup } from './ui/Panel';
import { IcoCheckAll, IcoCopy, IcoFilm, IcoFolderDown, IcoFolderOpen, IcoGrid, IcoList, IcoPaste, IcoPencil, IcoReset, IcoSave, IcoSearch, IcoTrash, IcoUndo, IcoX } from './ui/icons';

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
  renderThumb?: (c: AnimRow) => ReactNode;
};

const ROW_H = 36, GAP = 8, PAD = 10, LABEL_H = 44;
const CARD_TARGET = [116, 152, 204];
const VIEW_KEY = 'pz-grid-view:animBrowser', SIZE_KEY = 'pz-anim-browser-size';
const field = { height: 30, boxSizing: 'border-box', background: 'var(--well)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 7, fontSize: 12.5 } as const;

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
export function AnimEditsModal({ engine, items, currentClipId, boneTick, onOpen, onClose, project, bump, toast, initialQuery, renderThumb }: Props) {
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
  const [view, setView] = useState<'grid' | 'list'>(() => { try { return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'; } catch { return 'grid'; } });
  const [size, setSize] = useState(() => { try { const n = Number(localStorage.getItem(SIZE_KEY)); return n >= 1 && n <= 3 ? n : 2; } catch { return 2; } });
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = scrollRef.current; if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el); setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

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

  const list = view === 'list';
  const inner = Math.max(0, width - PAD * 2);
  const cols = list ? 1 : Math.max(2, Math.round((inner + GAP) / (CARD_TARGET[size - 1] + GAP)));
  const cardW = inner ? Math.floor((inner - (cols - 1) * GAP) / cols) : CARD_TARGET[size - 1];
  const rowH = list ? ROW_H : cardW + LABEL_H;
  const rowVirt = useVirtualizer({ count: Math.ceil(shown.length / cols), getScrollElement: () => scrollRef.current, estimateSize: () => rowH + (list ? 0 : GAP), overscan: list ? 8 : 3 });
  useEffect(() => { rowVirt.measure(); }, [rowH, cols, list, rowVirt]);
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

  const setViewMode = (v: 'grid' | 'list') => { setView(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* per-viewer convenience only */ } };
  const setSizePref = (n: number) => { setSize(n); try { localStorage.setItem(SIZE_KEY, String(n)); } catch { /* per-viewer convenience only */ } };
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

  const chip = (key: string, active: boolean, onClick: () => void, title: string, children: React.ReactNode) => (
    <button key={key} type="button" className="pz-tool" aria-pressed={active} onClick={onClick} title={title} style={{ height: 26, padding: '0 10px', borderRadius: 999, border: `1px solid ${active ? 'transparent' : 'var(--line)'}`, fontWeight: 500 }}>{children}</button>
  );
  const editedBadge = (labels: string[]) => (
    <span title={`Edited: ${labels.join(', ')}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 10.5, fontWeight: 600, color: 'var(--ok)', background: '#0e0e13d9', border: '1px solid #33cc6655', borderRadius: 999, padding: '1px 7px', whiteSpace: 'nowrap', flexShrink: 0 }}><IcoPencil size={10} />{labels.length}</span>
  );
  const clearEdits = (it: AnimRow) => { engine.clearClipEdits([it]); bump(); setResult(null); };
  const tickBox = (it: AnimRow, idx: number, ticked: boolean, canPaste: boolean) => (
    <span role="checkbox" aria-checked={ticked} title={canPaste ? 'Tick to paste onto (Shift for a range)' : 'Only .x clips can be edited'}
      onClick={(e) => { e.stopPropagation(); if (canPaste) toggle(it.id, idx, e.shiftKey); }}
      style={{ width: 16, height: 16, borderRadius: 4, display: 'grid', placeItems: 'center', flexShrink: 0, boxSizing: 'border-box', cursor: canPaste ? 'pointer' : 'default', opacity: canPaste ? 1 : 0.3, border: `1px solid ${ticked ? 'var(--accent)' : '#ffffff55'}`, background: ticked ? 'var(--accent)' : '#00000099', color: '#fff' }}>
      {ticked && <svg width={10} height={10} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3.4} strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>}
    </span>
  );

  return (
    <div style={{ position: 'fixed', inset: 0, background: '#000000aa', zIndex: 460, display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(1120px, 94vw)', height: 'min(840px, 90vh)', display: 'flex', flexDirection: 'column', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 12, overflow: 'hidden', boxShadow: '0 24px 60px -16px rgba(0,0,0,.85)' }}>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '10px 10px 10px 16px', borderBottom: '1px solid var(--line)' }}>
          <div style={{ minWidth: 0, marginRight: 'auto' }}>
            <div style={{ fontWeight: 600, fontSize: 15, lineHeight: 1.25 }}>Animations</div>
            <div style={{ fontSize: 11.5, color: 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {stats.clips ? `${plural(stats.clips, 'animation')} edited, ${plural(stats.bones, 'bone')}` : 'Nothing edited yet'}{stats.worklist ? ` · ${stats.worklist}-clip worklist` : ''}
              {project.savedAt ? <span title="Autosaves in this browser"> · autosaved {agoLabel(project.savedAt)}</span> : null}
              {missing > 0 && <span title="Their mod isn't loaded, but the edits are kept" style={{ color: 'var(--sel)' }}> · {missing} not in this install</span>}
            </div>
          </div>
          {project.restorable && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 1, padding: 2, borderRadius: 9, background: 'rgba(91,140,255,.14)', border: '1px solid rgba(91,140,255,.3)' }}>
              <button type="button" className="pz-tool" onClick={project.restore} title={`Autosaved ${agoLabel(project.restorable.savedAt) || 'earlier'}`} style={{ color: '#c4d5ff', padding: '0 9px', height: 24 }}>
                <IcoReset size={13} />Restore {project.restorable.clips || project.restorable.items} from last session
              </button>
              <button type="button" className="pz-tool" onClick={() => project.forget()} title="Discard the autosave" aria-label="Discard the autosave" style={{ height: 24, minWidth: 24, padding: 0 }}><IcoX size={11} /></button>
            </span>
          )}
          <ToolGroup>
            <Tool onClick={project.saveFile} disabled={!hasProject} title="Save project as .json"><IcoSave /></Tool>
            {!!nativeBridge()?.writeFile && <Tool onClick={() => void project.saveToFolder()} disabled={!hasProject} title="Save project .json to a folder"><IcoFolderDown /></Tool>}
            <Tool onClick={project.pickFile} title="Open a project (replaces current edits)"><IcoFolderOpen /></Tool>
            <Tool disabled={!stats.clips} onClick={() => { const n = engine.clearProject(); project.forget(true); bump(); setResult(null); toast(n ? `cleared ${plural(n, 'animation')} - Undo to bring them back` : 'nothing to clear'); }} title="Clear all edits (undoable)"><IcoTrash /></Tool>
          </ToolGroup>
          <Tool onClick={onClose} title="Close (Esc)"><IcoX size={14} /></Tool>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', padding: '10px 16px' }}>
          <label style={{ ...field, flex: '1 1 220px', minWidth: 160, display: 'flex', alignItems: 'center', gap: 7, padding: '0 9px', cursor: 'text' }}>
            <span style={{ color: 'var(--muted)', display: 'grid' }}><IcoSearch size={14} /></span>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${items.length} animations`} autoFocus
              style={{ flex: 1, minWidth: 0, height: '100%', border: 0, outline: 'none', background: 'transparent', color: 'var(--text)', fontSize: 12.5 }} />
            {q && <button type="button" className="pz-tool" onClick={() => setQ('')} title="Clear search" aria-label="Clear search" style={{ height: 20, minWidth: 20, padding: 0 }}><IcoX size={10} /></button>}
          </label>
          <select value={facet} onChange={(e) => setFacet(e.target.value)} title="Kind" style={{ ...field, padding: '0 8px', maxWidth: 150 }}>
            <option value="">All kinds</option>
            {facets.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
          <select value={source} onChange={(e) => setSource(e.target.value)} title="Source" style={{ ...field, padding: '0 8px', maxWidth: 220 }}>
            <option value="">All sources</option>
            {sources.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
          <Tool active={editedOnly} onClick={() => setEditedOnly((v) => !v)} title="Show edited only"><IcoPencil size={14} />{editMap.size}</Tool>
          <IconSegmented value={view} onChange={setViewMode} options={[{ id: 'grid', icon: <IcoGrid size={14} />, title: 'Thumbnails' }, { id: 'list', icon: <IcoList size={14} />, title: 'List' }]} />
          {!list && <IconSegmented value={String(size)} onChange={(v) => setSizePref(Number(v))} options={[{ id: '1', icon: 'S', title: 'Small thumbnails' }, { id: '2', icon: 'M', title: 'Medium thumbnails' }, { id: '3', icon: 'L', title: 'Large thumbnails' }]} />}
        </div>

        {!!tokens.length && (
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', padding: '0 16px 10px', fontSize: 11.5, color: 'var(--muted)' }}>
            <span>Like <b style={{ color: 'var(--text)', fontWeight: 600 }}>{xfer!.clip}</b></span>
            {tokens.map(({ t, n }) => chip(t, q.trim().toLowerCase() === t.toLowerCase(), () => pickToken(t), `Show names with "${t}"`, `${t} ${n}`))}
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '0 10px 6px 16px', minHeight: 28, fontSize: 11.5, color: 'var(--muted)' }}>
          <span>{shown.length} shown{sel.size ? ` · ${sel.size} ticked` : ''}</span>
          <span style={{ flex: 1 }} />
          {!!pastable.length && <Tool onClick={selectShown} title={`Tick all ${pastable.length} shown`}><IcoCheckAll size={14} />Tick all</Tool>}
          {!!sel.size && <Tool onClick={() => { setSel(new Set()); setResult(null); }} title="Clear ticks"><IcoX size={11} />Clear</Tool>}
        </div>

        <div ref={scrollRef} style={{ flex: 1, minHeight: 0, overflowY: 'auto', borderTop: '1px solid var(--line)', borderBottom: '1px solid var(--line)', background: '#00000026', padding: list ? 0 : PAD }}>
          {!shown.length && <div style={{ padding: '48px 16px', textAlign: 'center', color: 'var(--muted)', fontSize: 12.5 }}>No animations match.</div>}
          <div style={{ height: rowVirt.getTotalSize(), position: 'relative' }}>
            {rowVirt.getVirtualItems().map((v) => {
              const start = v.index * cols;
              if (list) {
                const it = shown[start]; if (!it) return null;
                const labels = editMap.has(it.rel) ? engine.nodeLabelsFor(editMap.get(it.rel)!) : null;
                const isCur = it.id === currentClipId, canPaste = isEditableClipFormat(it.format), ticked = sel.has(it.id);
                return (
                  <div key={it.id} className="pz-row" style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: ROW_H, transform: `translateY(${v.start}px)`, display: 'flex', alignItems: 'center', gap: 10, padding: '0 10px 0 14px', boxSizing: 'border-box', borderBottom: '1px solid #ffffff0a', background: isCur ? '#5b8cff1f' : ticked ? '#ffffff08' : undefined, borderLeft: `2px solid ${isCur ? 'var(--accent)' : 'transparent'}` }}>
                    {tickBox(it, start, ticked, canPaste)}
                    <div onClick={() => { if (!isCur) onOpen(it); }} title={isCur ? 'Already open' : 'Open in the pose editor'} style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', height: '100%' }}>
                      <span style={{ fontSize: 12.5, color: isCur ? '#fff' : 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.name}</span>
                      <span style={{ fontSize: 11, color: 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flexShrink: 2 }}>{it.facet}{it.source !== 'Vanilla' ? ` · ${it.source}` : ''}</span>
                      <span style={{ flex: 1 }} />
                      {labels && editedBadge(labels)}
                    </div>
                    {labels && <Tool onClick={() => clearEdits(it)} title="Clear this animation's edits"><IcoReset size={13} /></Tool>}
                  </div>
                );
              }
              return (
                <div key={v.key} style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: rowH, transform: `translateY(${v.start}px)`, display: 'grid', gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: GAP }}>
                  {shown.slice(start, start + cols).map((it, ci) => {
                    const idx = start + ci;
                    const labels = editMap.has(it.rel) ? engine.nodeLabelsFor(editMap.get(it.rel)!) : null;
                    const isCur = it.id === currentClipId, canPaste = isEditableClipFormat(it.format), ticked = sel.has(it.id);
                    return (
                      <div key={it.id} className="pz-card" onClick={() => { if (!isCur) onOpen(it); }} title={isCur ? `${it.name} (open)` : `${it.name}: open in the pose editor`}
                        style={{ cursor: 'pointer', border: `1px solid ${isCur ? 'var(--accent)' : ticked ? '#ffffff66' : 'var(--line)'}`, background: isCur ? '#5b8cff22' : '#14141a', borderRadius: 9, overflow: 'hidden', display: 'flex', flexDirection: 'column', height: rowH, boxSizing: 'border-box', minWidth: 0 }}>
                        <div style={{ flex: 1, minHeight: 0, position: 'relative', background: '#101014', display: 'grid', placeItems: 'center' }}>
                          {renderThumb ? renderThumb(it) : <span style={{ color: '#3a3a44' }}><IcoFilm size={26} /></span>}
                          <span style={{ position: 'absolute', top: 6, left: 6, zIndex: 1 }}>{tickBox(it, idx, ticked, canPaste)}</span>
                          {labels && <span style={{ position: 'absolute', top: 5, right: 5, zIndex: 1 }}>{editedBadge(labels)}</span>}
                          {labels && <span style={{ position: 'absolute', bottom: 4, right: 4, zIndex: 1, borderRadius: 7, background: '#0e0e13d9' }} onClick={(e) => e.stopPropagation()}><Tool onClick={() => clearEdits(it)} title="Clear this animation's edits"><IcoReset size={13} /></Tool></span>}
                        </div>
                        <div style={{ padding: '6px 8px', borderTop: '1px solid var(--line)', height: LABEL_H, boxSizing: 'border-box' }}>
                          <div style={{ fontSize: 11.5, color: isCur ? '#fff' : 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.name}</div>
                          <div style={{ fontSize: 10.5, color: 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.facet}{it.source !== 'Vanilla' ? ` · ${it.source}` : ''}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>

        <div style={{ padding: '10px 16px 12px', display: 'flex', flexDirection: 'column', gap: 9 }}>
          {xfer ? (<>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ color: '#a9c1ff', display: 'grid' }}><IcoCopy size={14} /></span>
              <span style={{ fontSize: 12, color: 'var(--text)', fontWeight: 600 }}>{xfer.clip || 'This animation'}</span>
              {xfer.nodes.map((n) => chip(n.bone, !nodesOff.has(n.bone), () => { setNodesOff((p) => { const s = new Set(p); if (s.has(n.bone)) s.delete(n.bone); else s.add(n.bone); return s; }); setResult(null); },
                `${plural(n.bones, 'bone')}${n.animated ? ', animated' : ''} (click to toggle)`, n.label))}
              <span style={{ flex: 1 }} />
              <Tool onClick={() => { engine.clearNodeXfer(); bump(); setResult(null); }} title="Forget the copied edits"><IcoX size={11} /></Tool>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ width: 230 }}>
                <Segmented value={mode} onChange={(v) => { setMode(v); setResult(null); }} options={[
                  { id: 'offset', label: 'Pose offset', title: 'Hold the pose for the whole clip' },
                  { id: 'timeline', label: 'Full timeline', disabled: !xfer.animated, title: xfer.animated ? 'Copy the keys, stretched to each clip' : 'Nothing copied moves over time' },
                ]} />
              </div>
              <Switch on={skipEdited} onChange={(v) => { setSkipEdited(v); setResult(null); }} label="Keep edits on the target" title="Animations that already have edits on these nodes keep theirs" />
              <span style={{ fontSize: 11.5, flex: 1, minWidth: 0, textAlign: 'right', color: result?.clips ? 'var(--ok)' : 'var(--muted)' }}>
                {result ? (result.clips ? `Pasted onto ${plural(result.clips, 'animation')} (${result.bones} bones)${result.skipped ? ` · ${result.skipped} kept` : ''}` : (result.errors[0] || 'Nothing changed')) : null}
              </span>
              {undoLabel && <Tool onClick={() => { engine.undoLastBulk(); bump(); setResult(null); toast('undone'); }} title={`Undo: ${undoLabel}`}><IcoUndo /></Tool>}
              <button type="button" className="pz-tool pz-primary" disabled={!selected.length || !activeNodes.length || busy} onClick={apply} style={{ height: 32 }}
                title={!activeNodes.length ? 'Pick at least one node' : !selected.length ? 'Tick animations first' : undefined}>
                <IcoPaste size={14} />{busy ? 'Pasting' : `Paste ${plural(activeNodes.length, 'node')} onto ${selected.length}`}
              </button>
            </div>
          </>) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 11.5, color: 'var(--muted)', flex: 1 }}>Copy your edited nodes, then tick the animations to paste them onto.</span>
              {undoLabel && <Tool onClick={() => { engine.undoLastBulk(); bump(); toast('undone'); }} title={`Undo: ${undoLabel}`}><IcoUndo /></Tool>}
              <button type="button" className="pz-tool pz-primary" disabled={!copyable} style={{ height: 32 }} title={copyable ? undefined : 'Edit a node first'}
                onClick={() => { const n = engine.copyNodeEdits(); bump(); toast(n ? `copied ${plural(n, 'node')}` : 'nothing to copy'); }}>
                <IcoCopy size={14} />Copy {copyable ? plural(copyable, 'edited node') : 'edited nodes'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
