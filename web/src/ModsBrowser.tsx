// Shared tabbed mods browser used by both the studio overview (community-hosted / locally-installed
// mods) and the Modders dashboard (a modder's own Workshop mods). Each tab supplies a normalized
// item list plus its own toggle / bulk-set handlers; the browser adds search, an enabled/disabled
// filter, grid or list view, select/deselect-all, and pagination. Card design is identical
// everywhere so the three surfaces look the same.
import { useState, useEffect, type ReactNode } from 'react';
import { IconSegmented, Tool } from './ui/Panel';
import { IcoCheckAll, IcoChevron, IcoGrid, IcoImage, IcoList, IcoMinus, IcoRefresh, IcoSearch } from './ui/icons';

// Absolute-fill so the thumbnail box keeps its own aspect ratio (the image, being out of flow,
// can't stretch the box to its natural height); `contain` shows the whole poster, letterboxed.
const FILL = { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', display: 'block' } as const;
const FILL_PLACEHOLDER = { position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: 'var(--line)' } as const;

const GRID_PER_PAGE = 8;  // 2 rows of 4, so the pager stays in view without scrolling
const LIST_PER_PAGE = 10; // compact rows fit more per page

export type ModItem = {
  id: string;
  title: string;
  author?: string | null;
  subtitle?: ReactNode;             // overrides the "by <author>" line (e.g. size + Workshop link)
  enabled: boolean;
  preview?: string | null;          // hosted preview URL (community / Workshop)
  poster?: FileSystemFileHandle;    // local mod poster/icon file
  busy?: boolean;                   // per-card pending (e.g. saving a permission change)
};
export type ModTab = {
  key: string;
  label: string;
  items: ModItem[];
  onToggle: (id: string) => void;
  onSetMany?: (ids: string[], enabled: boolean) => void; // present => show Select all / Deselect all
  onLabel?: string;   // filter wording for enabled items, default "Enabled"
  offLabel?: string;  // filter wording for disabled items, default "Disabled"
  title?: string;     // section heading shown when this is the only tab (no tab-bar to label it)
  note?: ReactNode;
  controls?: ReactNode;
  status?: ReactNode;                 // shown in the panel header (e.g. an "updating" spinner + progress)
  onRescan?: () => void;              // present => a refresh icon by Select all / Deselect all
  rescanTitle?: string;
  empty?: ReactNode;
};

const Placeholder = () => <div style={FILL_PLACEHOLDER}><IcoImage size={22} /></div>;

// Thumbnail for a locally-loaded mod: reads its poster/icon file into an object URL, revoked on unmount.
function LocalPoster({ handle }: { handle?: FileSystemFileHandle }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let dead = false; let made: string | null = null;
    if (handle) handle.getFile().then((f) => { if (dead) return; made = URL.createObjectURL(f); setUrl(made); }).catch(() => {});
    else setUrl(null);
    return () => { dead = true; if (made) URL.revokeObjectURL(made); };
  }, [handle]);
  return url
    ? <img src={url} alt="" loading="lazy" style={FILL} />
    : <Placeholder />;
}

// Thumbnail for a mod card: a hosted preview URL, a local poster handle, or a placeholder. Must sit
// inside a position:relative box (the grid/list thumbnail wrappers) - the image fills it absolutely.
export function ModThumb({ preview, poster }: { preview?: string | null; poster?: FileSystemFileHandle }) {
  if (preview) return <img src={preview} alt="" loading="lazy" style={FILL} />;
  if (poster) return <LocalPoster handle={poster} />;
  return <Placeholder />;
}

export function ModsPanel({ tabs, busy, onTab, divided = true }: { tabs: ModTab[]; busy: boolean; onTab?: (key: string) => void; divided?: boolean }) {
  const [active, setActive] = useState(0);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'on' | 'off'>('all');
  const [view, setView] = useState<'grid' | 'list'>(() => (localStorage.getItem('pz-mods-view') === 'list' ? 'list' : 'grid'));
  const [page, setPage] = useState(0);
  const idx = Math.min(active, tabs.length - 1);
  const tab = tabs[idx];
  const items = tab.items;
  const perPage = view === 'grid' ? GRID_PER_PAGE : LIST_PER_PAGE;
  useEffect(() => { setPage(0); }, [idx, query, filter, items.length, perPage]); // any of these invalidates the current page
  useEffect(() => { onTab?.(tab.key); }, [tab.key, onTab]); // let the host react to the active tab
  const chooseView = (v: 'grid' | 'list') => { setView(v); localStorage.setItem('pz-mods-view', v); };

  const q = query.trim().toLowerCase();
  const enabledCount = items.filter((m) => m.enabled).length;
  const onLabel = tab.onLabel ?? 'Enabled';
  const offLabel = tab.offLabel ?? 'Disabled';
  const filtered = items.filter((m) => {
    if (filter === 'on' && !m.enabled) return false;
    if (filter === 'off' && m.enabled) return false;
    return !q || `${m.title} ${m.author || ''}`.toLowerCase().includes(q);
  });
  const pages = Math.max(1, Math.ceil(filtered.length / perPage));
  const p = Math.min(page, pages - 1);
  const shown = filtered.slice(p * perPage, p * perPage + perPage);
  const field = { height: 28, padding: '0 8px', fontSize: 12, background: 'var(--well)', border: '1px solid var(--line)', borderRadius: 6, color: 'var(--text)' } as const;
  const cardBusy = (m: ModItem) => busy || !!m.busy;
  const check = (m: ModItem) => <input type="checkbox" checked={m.enabled} disabled={cardBusy(m)} onChange={() => tab.onToggle(m.id)} style={{ width: 16, height: 16, accentColor: 'var(--accent)', flexShrink: 0 }} />;

  return (
    <div style={divided ? { marginTop: 12, borderTop: '1px solid var(--line)', paddingTop: 12 } : undefined}>
      {(tabs.length > 1 || tab.controls) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {tabs.length > 1 && (
            <div role="radiogroup" className="pz-group">
              {tabs.map((t, i) => (
                <button key={t.key} type="button" role="radio" aria-checked={i === idx} className="pz-seg" onClick={() => setActive(i)}>
                  {t.label}<span style={{ fontWeight: 400, color: 'var(--muted)' }}>{t.items.length}</span>
                </button>
              ))}
            </div>
          )}
          {tab.controls && <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>{tab.controls}</span>}
        </div>
      )}
      {tabs.length === 1 && tab.title && <div style={{ fontSize: 13, fontWeight: 600, margin: '2px 0 0' }}>{tab.title}</div>}
      {(tab.note || tab.status) && <div style={{ color: 'var(--muted)', fontSize: 11, margin: '8px 0 0', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>{tab.note}{tab.status && <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6 }}>{tab.status}</span>}</div>}

      {items.length === 0 ? (
        <div style={{ marginTop: 12 }}>{tab.empty}</div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 6, margin: '12px 0', flexWrap: 'wrap', alignItems: 'center' }}>
            <label style={{ ...field, flex: 1, minWidth: 150, display: 'flex', alignItems: 'center', gap: 6, padding: '0 0 0 8px', color: 'var(--muted)' }}>
              <IcoSearch size={13} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" aria-label="Search name or author" title="Search name or author"
                style={{ flex: 1, minWidth: 0, height: '100%', border: 0, background: 'transparent', color: 'var(--text)', fontSize: 12, outline: 'none', padding: '0 8px 0 0' }} />
            </label>
            <select value={filter} onChange={(e) => setFilter(e.target.value as 'all' | 'on' | 'off')} aria-label="Filter" style={field}>
              <option value="all">All ({items.length})</option>
              <option value="on">{onLabel} ({enabledCount})</option>
              <option value="off">{offLabel} ({items.length - enabledCount})</option>
            </select>
            {tab.onSetMany && <Tool title="Select all shown" onClick={() => tab.onSetMany!(filtered.map((m) => m.id), true)} disabled={busy}><IcoCheckAll /></Tool>}
            {tab.onSetMany && <Tool title="Deselect all shown" onClick={() => tab.onSetMany!(filtered.map((m) => m.id), false)} disabled={busy}><IcoMinus /></Tool>}
            {tab.onRescan && <Tool title={tab.rescanTitle ?? 'Rescan'} onClick={tab.onRescan} disabled={busy}><IcoRefresh /></Tool>}
            <IconSegmented value={view} onChange={chooseView} options={[
              { id: 'grid', icon: <IcoGrid size={14} />, title: 'Grid view' },
              { id: 'list', icon: <IcoList size={14} />, title: 'List view' },
            ]} />
          </div>
          {shown.length === 0 ? (
            <div style={{ color: 'var(--muted)', fontSize: 12, padding: '8px 0 4px' }}>No mods match. Try another search or filter.</div>
          ) : view === 'grid' ? (
            // Every card is the same shape: fixed 4/3 thumbnail (contain-fit) + a 2-line title slot.
            <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', alignItems: 'start' }}>
              {shown.map((m) => (
                // whole card is a label, so clicking anywhere toggles (interactive descendants like the
                // Workshop link don't, per the HTML label spec)
                <label key={m.id} className="card" style={{ padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column', borderColor: m.enabled ? 'var(--accent)' : 'var(--line)', cursor: cardBusy(m) ? 'wait' : 'pointer', userSelect: 'none' }}>
                  <div style={{ position: 'relative', aspectRatio: '4 / 3', background: 'var(--well)', flexShrink: 0, overflow: 'hidden' }}><ModThumb preview={m.preview} poster={m.poster} /></div>
                  <div style={{ padding: '8px 10px 10px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ fontSize: 12, fontWeight: 600, lineHeight: 1.3, height: '2.6em', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{m.title}</div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ flex: 1, minWidth: 0, color: 'var(--muted)', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.subtitle ?? (m.author ? `by ${m.author}` : '')}</span>
                      {check(m)}
                    </div>
                  </div>
                </label>
              ))}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {shown.map((m) => (
                <label key={m.id} className="card" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '6px 10px', borderColor: m.enabled ? 'var(--accent)' : 'var(--line)', cursor: cardBusy(m) ? 'wait' : 'pointer' }}>
                  <div style={{ position: 'relative', width: 54, height: 32, flexShrink: 0, borderRadius: 4, overflow: 'hidden', background: 'var(--well)' }}><ModThumb preview={m.preview} poster={m.poster} /></div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.title}</div>
                    {/* always render the second line so every row is the same height. When there's no author
                        (common for local mods; hosted mods carry the author from the hosting API), say so. */}
                    <div style={{ color: 'var(--muted)', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.subtitle ?? (m.author ? `by ${m.author}` : 'Unknown author')}</div>
                  </div>
                  {check(m)}
                </label>
              ))}
            </div>
          )}
          {pages > 1 && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 12 }}>
              <Tool title="Previous page" onClick={() => setPage(p - 1)} disabled={p === 0}><IcoChevron size={14} rot={90} /></Tool>
              <span style={{ color: 'var(--muted)', fontSize: 11 }}>{p + 1} / {pages}</span>
              <Tool title="Next page" onClick={() => setPage(p + 1)} disabled={p >= pages - 1}><IcoChevron size={14} rot={-90} /></Tool>
            </div>
          )}
        </>
      )}
    </div>
  );
}
