import { useMemo, useRef, useState, useEffect, useLayoutEffect, type ReactNode } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { wordMatcher } from './search';
import { IconSegmented, Tool, useMobileUI } from './ui/Panel';
import { IcoCheck, IcoGrid, IcoImage, IcoList, IcoPuzzle, IcoSearch, IcoSort, IcoStar, IcoStarFill, Svg } from './ui/icons';

// `label` is what's shown; `search` (optional) is extra haystack text matched by the search box in
// addition to the label - used to keep the raw item/model name searchable when the label is a
// translated display name.
export interface GridItem { key: string; label: string; facet: string; isMod: boolean; source?: string; search?: string; }

const GAP = 8;
const PAD = 8;
const LABEL_H = 40;
const ROW_H = 34; // list view
// The size control picks a target card width, not a literal column count: the same setting then gives
// 2 columns in the narrow side panel and 5 in the wide export modal, instead of one enormous card.
const CARD_TARGET = [340, 220, 160, 120];

type Sort = 'name' | 'nameDesc' | 'facet' | 'mod' | 'modified' | 'modifiedAsc';

const SIZES = [
  { id: '1', title: 'Large thumbnails', icon: <Svg size={14}><rect x={4} y={4} width={16} height={16} rx={2} /></Svg> },
  { id: '2', title: 'Medium thumbnails', icon: <Svg size={14}><rect x={4} y={4} width={7} height={7} rx={1} /><rect x={13} y={4} width={7} height={7} rx={1} /><rect x={4} y={13} width={7} height={7} rx={1} /><rect x={13} y={13} width={7} height={7} rx={1} /></Svg> },
  { id: '3', title: 'Small thumbnails', icon: <Svg size={14}>{[4, 10, 16].flatMap((y) => [4, 10, 16].map((x) => <rect key={`${x}${y}`} x={x} y={y} width={4} height={4} rx={0.5} />))}</Svg> },
  { id: '4', title: 'Tiny thumbnails', icon: <Svg size={14}>{[4, 9, 14, 19].flatMap((y) => [4, 9, 14, 19].map((x) => <circle key={`${x}${y}`} cx={x} cy={y} r={0.9} fill="currentColor" />))}</Svg> },
];

/** "4 min ago" / "2 h ago" / "3 d ago" - the list view's last-modified cell. */
function ago(t: number | undefined): string {
  if (!t) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

// A virtualized grid/list of asset cards with search, a facet filter, sort, a vanilla/modded
// toggle, and a column-size control (bigger/smaller thumbnails). Cards scale with the
// chosen column count and the panel width, so it stays responsive as the split is dragged.
export function AssetGrid<T extends GridItem>({
  items, facetLabel, active, onPick, renderThumb, facetOrder, extraControls, favActive, onToggleFav, tagsOf, overlay, minRows,
  viewKey, modifiedOf, badge, listExtra, selected, selectableOf, onToggleSelect, footerExtra, clickSelects, selectTitle, onRename,
}: {
  items: T[];
  facetLabel: string;
  active: (item: T) => boolean;
  onPick: (item: T) => void;
  renderThumb?: (item: T) => ReactNode;
  facetOrder?: string[];
  extraControls?: ReactNode;
  favActive?: (item: T) => boolean;
  onToggleFav?: (item: T) => void;
  tagsOf?: (item: T) => string[];
  overlay?: (item: T) => ReactNode; // extra per-cell control drawn over the thumbnail (e.g. hand toggle)
  minRows?: number; // floor the scroll area to this many card rows (so it stays usable when stacked under tall pickers); the panel scrolls to reach it
  viewKey?: string;                            // remembers grid-vs-list per surface (the tab and the export picker differ)
  modifiedOf?: (item: T) => number | undefined; // supplying it adds the two "last modified" sorts and the list's time cell
  badge?: (item: T) => ReactNode;               // small status mark drawn before the label, in both views
  listExtra?: (item: T) => ReactNode;           // trailing cell in a list row
  selected?: (item: T) => boolean;              // supplying it (with onToggleSelect) puts a tick box on every entry
  selectableOf?: (item: T) => boolean;
  onToggleSelect?: (item: T, index: number, shift: boolean, visible: T[]) => void;
  footerExtra?: (visible: T[]) => ReactNode; // gets what is currently shown, so "tick all shown" can act on it
  clickSelects?: boolean;                       // a click anywhere on an entry ticks it (shift = range), for a pure picker
  selectTitle?: string;
  onRename?: (item: T) => void;                 // F2 on an entry
}) {
  const [q, setQ] = useState('');
  const [facet, setFacet] = useState('');
  const [source, setSource] = useState('');
  const [tag, setTag] = useState('');
  const [modOnly, setModOnly] = useState(false);
  const [favOnly, setFavOnly] = useState(false);
  const [sort, setSort] = useState<Sort>('name');
  const [view, setView] = useState<'grid' | 'list'>(() => (localStorage.getItem(`pz-grid-view${viewKey ? ':' + viewKey : ''}`) === 'list' ? 'list' : 'grid'));
  const [colPref, setColPref] = useState<number>(() => Number(localStorage.getItem('pz-grid-cols')) || 2);
  const [width, setWidth] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  const dupLabels = useMemo(() => {
    const n = new Map<string, number>();
    for (const it of items) n.set(it.label, (n.get(it.label) || 0) + 1);
    return new Set([...n].filter(([, c]) => c > 1).map(([l]) => l));
  }, [items]);
  const subOf = (it: T) => (dupLabels.has(it.label) && it.key !== it.label ? `${it.facet} · ${it.key.replace(/^.*[.\/]/, '')}` : it.facet);
  const facets = useMemo(() => {
    const counts = new Map<string, number>();
    for (const it of items) counts.set(it.facet, (counts.get(it.facet) || 0) + 1);
    const rank = (f: string) => { const i = facetOrder?.indexOf(f) ?? -1; return i < 0 ? 999 : i; };
    return [...counts.entries()].sort((a, b) => (rank(a[0]) - rank(b[0])) || a[0].localeCompare(b[0]));
  }, [items, facetOrder]);

  const sources = useMemo(() => {
    const set = new Set<string>();
    for (const it of items) if (it.source) set.add(it.source);
    return [...set].sort((a, b) => (a === 'Vanilla' ? -1 : b === 'Vanilla' ? 1 : a.localeCompare(b)));
  }, [items]);

  const tags = useMemo(() => {
    if (!tagsOf) return [] as [string, number][];
    const counts = new Map<string, number>();
    for (const it of items) for (const t of tagsOf(it)) counts.set(t, (counts.get(t) || 0) + 1);
    return [...counts.entries()].sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]));
  }, [items, tagsOf]);

  const filtered = useMemo(() => {
    const matches = wordMatcher(q);
    const rows = items.filter((it) =>
      (!facet || it.facet === facet) && (!modOnly || it.isMod) && (!favOnly || !!favActive?.(it)) && (!source || it.source === source) && (!tag || !!tagsOf?.(it).includes(tag)) && matches(`${it.search || it.label} ${it.source ?? ''}`));
    // an unmodified entry sorts last under either time order, so the never-touched never displace real work
    const mt = (it: T) => modifiedOf?.(it) ?? 0;
    return rows.slice().sort((a, b) =>
      sort === 'mod' ? (Number(b.isMod) - Number(a.isMod)) || a.label.localeCompare(b.label)
      : sort === 'facet' ? a.facet.localeCompare(b.facet) || a.label.localeCompare(b.label)
      : sort === 'nameDesc' ? b.label.localeCompare(a.label)
      : sort === 'modified' ? (mt(b) - mt(a)) || a.label.localeCompare(b.label)
      : sort === 'modifiedAsc' ? ((mt(a) || Infinity) - (mt(b) || Infinity)) || a.label.localeCompare(b.label)
      : a.label.localeCompare(b.label));
  }, [items, q, facet, source, tag, tagsOf, modOnly, favOnly, favActive, sort, modifiedOf]);

  // Measure BEFORE paint (layout effect) so a fresh mount - e.g. the key={kind} remount when switching
  // hair<->beard - never paints a frame at the width=0 fallback card size (which, with a minRows floor,
  // would flash the whole grid height). The ResizeObserver keeps it in sync on later resizes.
  useLayoutEffect(() => {
    const el = scrollRef.current; if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el); setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  // When a hidden tab pane (display:none, clientWidth 0) is shown again, measure the now-real width
  // synchronously before paint - no one-frame flash at the width=0 fallback card size while the
  // ResizeObserver catches up. Guarded to width===0 so it fires ONCE per hidden->shown transition and
  // can never ping-pong: the container's minHeight grows with the card size (== width), so chasing every
  // delta lets an ancestor scrollbar toggle the width back and forth into an infinite render loop. The
  // ResizeObserver above owns all later (nonzero) resizes.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && el.clientWidth && width === 0) setWidth(el.clientWidth);
  });

  const setCols = (n: number) => { setColPref(n); localStorage.setItem('pz-grid-cols', String(n)); };
  const setViewMode = (v: 'grid' | 'list') => { setView(v); localStorage.setItem(`pz-grid-view${viewKey ? ':' + viewKey : ''}`, v); };
  const list = view === 'list';
  const target = CARD_TARGET[Math.min(Math.max(colPref, 1), CARD_TARGET.length) - 1];
  const cols = list ? 1 : Math.max(1, width ? Math.round((width - PAD * 2 + GAP) / (target + GAP)) : colPref);
  const cardW = width ? Math.floor((width - PAD * 2 - (cols - 1) * GAP) / cols) : 120;
  const rowH = list ? ROW_H : cardW + LABEL_H;
  const rowCount = Math.ceil(filtered.length / cols);
  const rowVirt = useVirtualizer({ count: rowCount, getScrollElement: () => scrollRef.current, estimateSize: () => rowH + (list ? 0 : GAP), overscan: list ? 8 : 3 });
  // the estimateSize closure changes when card size changes (panel drag / column count / view);
  // force the virtualizer to recompute row positions so the layout reflows live
  useEffect(() => { rowVirt.measure(); }, [rowH, cols, list, rowVirt]);

  const m = useMobileUI(), ctrlH = m ? 40 : 28;
  const inputStyle = { height: ctrlH, boxSizing: 'border-box', background: 'var(--well)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, padding: '0 6px', fontSize: 12, minWidth: 0 } as const;
  const tickable = (it: T) => !!onToggleSelect && (selectableOf?.(it) ?? true);
  const tick = (it: T, i: number, e: React.MouseEvent) => { e.stopPropagation(); if (tickable(it)) onToggleSelect!(it, i, e.shiftKey, filtered); };
  const pick = (it: T, i: number, e: React.MouseEvent) => (clickSelects && onToggleSelect ? tick(it, i, e) : onPick(it));
  const favTitle = (it: T) => (favActive?.(it) ? 'Remove from favorites' : 'Add to favorites');
  const renameKey = (e: React.KeyboardEvent, it: T) => { if (e.key === 'F2' && onRename) { e.preventDefault(); onRename(it); } };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, height: '100%' }}>
      <div style={{ padding: 8, borderBottom: '1px solid var(--line)', display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <label style={{ ...inputStyle, flex: '1 1 140px', display: 'flex', alignItems: 'center', gap: 6, padding: '0 8px', cursor: 'text' }}>
          <span style={{ display: 'grid', color: 'var(--muted)', flexShrink: 0 }}><IcoSearch size={13} /></span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${items.length}`} aria-label="Search"
            style={{ flex: 1, minWidth: 0, height: '100%', padding: 0, border: 0, outline: 'none', background: 'transparent', color: 'var(--text)', fontSize: 12 }} />
        </label>
        <select value={facet} onChange={(e) => setFacet(e.target.value)} style={{ ...inputStyle, flex: '0 1 auto', maxWidth: 160 }} title={`Filter by ${facetLabel}`}>
          <option value="">All {facetLabel}</option>
          {facets.map(([f, n]) => <option key={f} value={f}>{f} ({n})</option>)}
        </select>
        {sources.length > 1 && (
          <select value={source} onChange={(e) => setSource(e.target.value)} style={{ ...inputStyle, flex: '0 1 auto', maxWidth: 140 }} title="Filter by mod">
            <option value="">All sources</option>
            {sources.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        )}
        {tags.length > 0 && (
          <select value={tag} onChange={(e) => setTag(e.target.value)} style={{ ...inputStyle, flex: '0 1 auto', maxWidth: 140 }} title="Filter by tag">
            <option value="">All tags</option>
            {tags.map(([t, n]) => <option key={t} value={t}>{t} ({n})</option>)}
          </select>
        )}
        <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
          {onToggleFav && (
            <Tool active={favOnly} onClick={() => setFavOnly((v) => !v)} title="Favorites only">
              {favOnly ? <span style={{ display: 'grid', color: 'var(--sel)' }}><IcoStarFill size={15} /></span> : <IcoStar size={15} />}
            </Tool>
          )}
          <Tool active={modOnly} onClick={() => setModOnly((v) => !v)} title="Modded only"><IcoPuzzle size={15} /></Tool>
          <label title="Sort" style={{ ...inputStyle, display: 'flex', alignItems: 'center', gap: 4, padding: '0 0 0 7px', cursor: 'pointer' }}>
            <span style={{ display: 'grid', color: 'var(--muted)', flexShrink: 0 }}><IcoSort size={13} /></span>
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort"
              style={{ height: '100%', border: 0, outline: 'none', background: 'transparent', color: 'var(--text)', fontSize: 12, padding: '0 4px', cursor: 'pointer' }}>
              <option value="name">Name A-Z</option>
              <option value="nameDesc">Name Z-A</option>
              <option value="facet">By {facetLabel}</option>
              <option value="mod">Mods first</option>
              {modifiedOf && <option value="modified">Last modified</option>}
              {modifiedOf && <option value="modifiedAsc">Oldest edit</option>}
            </select>
          </label>
          {extraControls}
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginLeft: 'auto' }}>
          {!list && <IconSegmented value={String(Math.min(Math.max(colPref, 1), SIZES.length))} onChange={(v) => setCols(Number(v))} options={SIZES} />}
          <IconSegmented value={view} onChange={setViewMode} options={[
            { id: 'grid', icon: <IcoGrid size={14} />, title: 'Grid view' },
            { id: 'list', icon: <IcoList size={14} />, title: 'List view' },
          ]} />
        </div>
      </div>

      <div ref={scrollRef} style={{ overflow: 'auto', flex: 1, padding: list ? 0 : PAD, minHeight: minRows ? minRows * (rowH + GAP) + PAD * 2 : undefined }}>
        <div style={{ height: rowVirt.getTotalSize(), position: 'relative' }}>
          {rowVirt.getVirtualItems().map((vr) => {
            const start = vr.index * cols;
            const rowItems = filtered.slice(start, start + cols);
            if (list) {
              const it = rowItems[0]; if (!it) return null;
              const on = active(it), ticked = !!selected?.(it);
              return (
                <div key={vr.key} onClick={(e) => pick(it, start, e)} title={it.label}
                  style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${vr.start}px)`, height: ROW_H, boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 8, padding: '0 10px', cursor: 'pointer', borderBottom: '1px solid var(--line)', background: on ? 'var(--accent-soft)' : ticked ? 'var(--well)' : 'transparent', borderLeft: `2px solid ${on ? 'var(--accent)' : 'transparent'}` }}>
                  {onToggleSelect && (
                    <input type="checkbox" checked={ticked} disabled={!tickable(it)} aria-label={`Select ${it.label}`} onClick={(e) => tick(it, start, e)} onChange={() => { /* handled on click, for shift-range */ }}
                      style={{ accentColor: 'var(--accent)', cursor: tickable(it) ? 'pointer' : 'default', opacity: tickable(it) ? 1 : 0.3, flexShrink: 0 }} />
                  )}
                  {badge?.(it)}
                  {onToggleFav && (
                    <button type="button" className="pz-mini" aria-pressed={!!favActive?.(it)} title={favTitle(it)} aria-label={favTitle(it)} onClick={(e) => { e.stopPropagation(); onToggleFav(it); }}
                      style={{ color: favActive?.(it) ? 'var(--sel)' : 'var(--muted)', opacity: favActive?.(it) ? 1 : 0.6 }}>{favActive?.(it) ? <IcoStarFill size={14} /> : <IcoStar size={14} />}</button>
                  )}
                  <button type="button" className="pz-rowbtn" aria-pressed={on} onKeyDown={(e) => renameKey(e, it)}>
                    <span style={{ fontSize: 12, color: 'var(--text)', fontWeight: on ? 600 : 400, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.label}</span>
                    <span style={{ fontSize: 11, color: 'var(--muted)', whiteSpace: 'nowrap', flexShrink: 0 }}>{subOf(it)}{it.isMod && it.source ? ` · ${it.source}` : ''}</span>
                  </button>
                  {listExtra?.(it)}
                  {modifiedOf && <span style={{ fontSize: 11, color: 'var(--muted)', whiteSpace: 'nowrap', flexShrink: 0, minWidth: 62, textAlign: 'right' }}>{ago(modifiedOf(it))}</span>}
                </div>
              );
            }
            return (
              <div key={vr.key} style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${vr.start}px)`, height: rowH, display: 'grid', gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: GAP }}>
                {rowItems.map((it, ci) => {
                  const on = active(it), ticked = !!selected?.(it);
                  return (
                    <div key={it.key} onClick={(e) => pick(it, start + ci, e)} title={it.label}
                      style={{ position: 'relative', minWidth: 0, cursor: 'pointer', border: `1px solid ${on ? 'var(--accent)' : ticked ? 'var(--muted)' : 'var(--line)'}`, background: on ? 'var(--accent-soft)' : 'var(--well)', borderRadius: 8, overflow: 'hidden', display: 'flex', flexDirection: 'column', height: rowH, boxSizing: 'border-box' }}>
                      <button type="button" className="pz-cardbtn" aria-label={it.label} aria-pressed={on} onKeyDown={(e) => renameKey(e, it)}>
                        {renderThumb ? renderThumb(it) : <span style={{ display: 'grid', color: 'var(--line)' }}><IcoImage size={26} /></span>}
                        {it.isMod && <span title={it.source ? `Mod: ${it.source}` : 'Modded'} style={{ position: 'absolute', top: 4, right: 4, background: 'var(--ok)', color: 'var(--well)', fontSize: 10, fontWeight: 600, lineHeight: '14px', padding: '0 4px', borderRadius: 4 }}>Mod</span>}
                      </button>
                      <div className="pz-ovl" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: LABEL_H, pointerEvents: 'none' }}>
                        {onToggleSelect && (
                          <button type="button" role="checkbox" aria-checked={ticked} disabled={!tickable(it)} title={selectTitle ?? (tickable(it) ? 'Select for export' : 'Nothing to export')} aria-label={`Select ${it.label}`} onClick={(e) => tick(it, start + ci, e)}
                            style={{ all: 'unset', pointerEvents: 'auto', position: 'absolute', top: 4, left: 4, width: 15, height: 15, borderRadius: 4, display: 'grid', placeItems: 'center', boxSizing: 'border-box', cursor: tickable(it) ? 'pointer' : 'default', opacity: tickable(it) ? 1 : 0.35, border: `1px solid ${ticked ? 'var(--accent)' : 'var(--muted)'}`, background: ticked ? 'var(--accent)' : 'var(--scrim)', color: 'var(--on-accent)' }}>{ticked && <IcoCheck size={11} />}</button>
                        )}
                        {onToggleFav && (
                          <button type="button" className="pz-mini" aria-pressed={!!favActive?.(it)} title={favTitle(it)} aria-label={favTitle(it)} onClick={(e) => { e.stopPropagation(); onToggleFav(it); }}
                            style={{ position: 'absolute', top: 4, left: onToggleSelect ? 23 : 4, color: favActive?.(it) ? 'var(--sel)' : 'var(--muted)', filter: 'drop-shadow(0 1px 1px var(--scrim))' }}>
                            {favActive?.(it) ? <IcoStarFill size={16} /> : <IcoStar size={16} />}
                          </button>
                        )}
                        {overlay?.(it)}
                      </div>
                      <div style={{ padding: '5px 7px', borderTop: '1px solid var(--line)', height: LABEL_H, boxSizing: 'border-box' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          {badge?.(it)}
                          <div style={{ fontSize: 12, lineHeight: 1.3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.label}</div>
                        </div>
                        <div style={{ fontSize: 11, lineHeight: 1.3, color: 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{modifiedOf?.(it) ? ago(modifiedOf(it)) : subOf(it)}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
        {!filtered.length && <div style={{ color: 'var(--muted)', fontSize: 12, padding: 20, textAlign: 'center' }}>No matches</div>}
      </div>
      <div style={{ padding: '4px 10px', borderTop: '1px solid var(--line)', color: 'var(--muted)', fontSize: 11, display: 'flex', alignItems: 'center', gap: 8 }}>
        <span>{filtered.length} of {items.length}</span>
        <span style={{ flex: 1 }} />
        {footerExtra?.(filtered)}
      </div>
    </div>
  );
}
