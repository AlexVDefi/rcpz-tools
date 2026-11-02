import { useMemo, useRef, useState, useEffect, useLayoutEffect, type ReactNode } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { wordMatcher } from './search';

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
  viewKey, modifiedOf, badge, listExtra, selected, selectableOf, onToggleSelect, footerExtra, clickSelects, selectTitle,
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

  const inputStyle = { background: '#14141a', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, padding: '6px 8px' } as const;
  const tickable = (it: T) => !!onToggleSelect && (selectableOf?.(it) ?? true);
  const tick = (it: T, i: number, e: React.MouseEvent) => { e.stopPropagation(); if (tickable(it)) onToggleSelect!(it, i, e.shiftKey, filtered); };
  const pick = (it: T, i: number, e: React.MouseEvent) => (clickSelects && onToggleSelect ? tick(it, i, e) : onPick(it));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, height: '100%' }}>
      <div style={{ padding: 8, borderBottom: '1px solid var(--line)', display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${items.length}`} style={{ ...inputStyle, flex: '1 1 120px', minWidth: 90 }} />
        <select value={facet} onChange={(e) => setFacet(e.target.value)} style={inputStyle}>
          <option value="">all {facetLabel} ({items.length})</option>
          {facets.map(([f, n]) => <option key={f} value={f}>{f} ({n})</option>)}
        </select>
        {sources.length > 1 && (
          <select value={source} onChange={(e) => setSource(e.target.value)} style={inputStyle} title="Filter by mod">
            <option value="">all sources</option>
            {sources.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        )}
        {tags.length > 0 && (
          <select value={tag} onChange={(e) => setTag(e.target.value)} style={inputStyle} title="Filter by tag">
            <option value="">all tags</option>
            {tags.map(([t, n]) => <option key={t} value={t}>{t} ({n})</option>)}
          </select>
        )}
        <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} style={inputStyle}>
          <option value="name">sort: name A-Z</option>
          <option value="nameDesc">sort: name Z-A</option>
          <option value="facet">sort: {facetLabel}</option>
          <option value="mod">sort: mod first</option>
          {modifiedOf && <option value="modified">sort: last modified</option>}
          {modifiedOf && <option value="modifiedAsc">sort: oldest edit</option>}
        </select>
        <button className="secondary" onClick={() => setModOnly((v) => !v)} style={{ padding: '6px 10px', background: modOnly ? 'var(--accent)' : 'var(--panel)', color: modOnly ? '#fff' : 'var(--text)' }}>modded</button>
        {onToggleFav && (
          <button className="secondary" onClick={() => setFavOnly((v) => !v)} title="Show favorites only"
            style={{ padding: '6px 10px', background: favOnly ? 'var(--accent)' : 'var(--panel)', color: favOnly ? '#fff' : '#f5c518' }}>★</button>
        )}
        {extraControls}
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginLeft: 'auto' }}>
          <div style={{ display: 'flex', border: '1px solid var(--line)', borderRadius: 6, overflow: 'hidden' }}>
            {([['grid', '▦'], ['list', '☰']] as const).map(([v, ico]) => (
              <button key={v} className="secondary" onClick={() => setViewMode(v)} title={v === 'grid' ? 'Grid view' : 'List view'}
                style={{ borderRadius: 0, padding: '6px 9px', background: view === v ? 'var(--accent)' : 'var(--panel)', color: view === v ? '#fff' : 'var(--muted)' }}>{ico}</button>
            ))}
          </div>
          {!list && (
            <div style={{ display: 'flex', border: '1px solid var(--line)', borderRadius: 6, overflow: 'hidden' }} title="Thumbnail size">
              {[1, 2, 3, 4].map((n) => (
                <button key={n} className="secondary" onClick={() => setCols(n)}
                  style={{ borderRadius: 0, padding: '6px 9px', background: cols === n ? 'var(--accent)' : 'var(--panel)', color: cols === n ? '#fff' : 'var(--muted)' }}>{n}</button>
              ))}
            </div>
          )}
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
                  style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${vr.start}px)`, height: ROW_H, boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: 8, padding: '0 10px', cursor: 'pointer', borderBottom: '1px solid #ffffff0d', background: on ? '#5b8cff1f' : ticked ? '#ffffff08' : 'transparent', borderLeft: `2px solid ${on ? 'var(--accent)' : 'transparent'}` }}>
                  {onToggleSelect && (
                    <input type="checkbox" checked={ticked} disabled={!tickable(it)} onClick={(e) => tick(it, start, e)} onChange={() => { /* handled on click, for shift-range */ }}
                      style={{ accentColor: 'var(--accent)', cursor: tickable(it) ? 'pointer' : 'default', opacity: tickable(it) ? 1 : 0.3, flexShrink: 0 }} />
                  )}
                  {badge?.(it)}
                  {onToggleFav && (
                    <span role="button" title={favActive?.(it) ? 'Remove from favorites' : 'Add to favorites'} onClick={(e) => { e.stopPropagation(); onToggleFav(it); }}
                      style={{ fontSize: 14, lineHeight: 1, cursor: 'pointer', color: favActive?.(it) ? '#f5c518' : '#ffffff44', flexShrink: 0 }}>{favActive?.(it) ? '★' : '☆'}</span>
                  )}
                  <span style={{ fontSize: 12.5, color: on ? '#fff' : 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.label}</span>
                  <span style={{ fontSize: 10.5, color: 'var(--muted)', whiteSpace: 'nowrap', flexShrink: 0 }}>{it.facet}{it.isMod && it.source ? ` · ${it.source}` : ''}</span>
                  <span style={{ flex: 1 }} />
                  {listExtra?.(it)}
                  {modifiedOf && <span style={{ fontSize: 10.5, color: 'var(--muted)', whiteSpace: 'nowrap', flexShrink: 0, minWidth: 62, textAlign: 'right' }}>{ago(modifiedOf(it))}</span>}
                </div>
              );
            }
            return (
              <div key={vr.key} style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${vr.start}px)`, height: rowH, display: 'grid', gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: GAP }}>
                {rowItems.map((it, ci) => {
                  const on = active(it), ticked = !!selected?.(it);
                  return (
                    <button key={it.key} onClick={(e) => pick(it, start + ci, e)} title={it.label}
                      style={{ all: 'unset', cursor: 'pointer', border: `1px solid ${on ? 'var(--accent)' : ticked ? '#ffffff55' : 'var(--line)'}`, background: on ? '#5b8cff22' : '#14141a', borderRadius: 8, overflow: 'hidden', display: 'flex', flexDirection: 'column', height: rowH, boxSizing: 'border-box' }}>
                      <div style={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#101014', position: 'relative' }}>
                        {renderThumb ? renderThumb(it) : <span style={{ color: '#3a3a44', fontSize: 26 }}>◻</span>}
                        {/* a real <input> nested in a <button> is invalid markup and swallows its own clicks, so the card's tick is a styled span */}
                        {onToggleSelect && (
                          <span role="checkbox" aria-checked={ticked} title={selectTitle ?? (tickable(it) ? 'Select for export' : 'Nothing to export')} onClick={(e) => tick(it, start + ci, e)}
                            style={{ position: 'absolute', top: 4, left: 4, width: 15, height: 15, borderRadius: 3, display: 'grid', placeItems: 'center', fontSize: 11, lineHeight: 1, zIndex: 1, boxSizing: 'border-box', cursor: tickable(it) ? 'pointer' : 'default', opacity: tickable(it) ? 1 : 0.35, border: `1px solid ${ticked ? 'var(--accent)' : '#ffffff66'}`, background: ticked ? 'var(--accent)' : '#00000099', color: '#fff' }}>{ticked ? '✓' : ''}</span>
                        )}
                        {onToggleFav && (
                          <span role="button" title={favActive?.(it) ? 'Remove from favorites' : 'Add to favorites'} onClick={(e) => { e.stopPropagation(); onToggleFav(it); }}
                            style={{ position: 'absolute', top: 2, left: 4, fontSize: 18, lineHeight: 1, cursor: 'pointer', color: favActive?.(it) ? '#f5c518' : '#ffffff66', textShadow: '0 1px 2px #000' }}>
                            {favActive?.(it) ? '★' : '☆'}
                          </span>
                        )}
                        {it.isMod && <span style={{ position: 'absolute', top: 4, right: 4, background: '#2e7d32cc', color: '#fff', fontSize: 9, padding: '1px 4px', borderRadius: 3 }}>MOD</span>}
                        {overlay?.(it)}
                      </div>
                      <div style={{ padding: '5px 7px', borderTop: '1px solid var(--line)', height: LABEL_H, boxSizing: 'border-box' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          {badge?.(it)}
                          <div style={{ fontSize: 11, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.label}</div>
                        </div>
                        <div style={{ fontSize: 10, color: 'var(--muted)' }}>{modifiedOf?.(it) ? ago(modifiedOf(it)) : it.facet}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
        {!filtered.length && <div style={{ color: 'var(--muted)', padding: 20, textAlign: 'center' }}>No matches.</div>}
      </div>
      <div style={{ padding: '4px 10px', borderTop: '1px solid var(--line)', color: 'var(--muted)', fontSize: 11, display: 'flex', alignItems: 'center', gap: 8 }}>
        <span>{filtered.length} of {items.length}</span>
        <span style={{ flex: 1 }} />
        {footerExtra?.(filtered)}
      </div>
    </div>
  );
}
