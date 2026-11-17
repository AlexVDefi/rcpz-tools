import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { wordMatcher } from './search';
import { Segmented } from './ui/Panel';
import { IcoBookmark, IcoFilm, IcoSearch, IcoShirt, IcoSword } from './ui/icons';

export type PaletteKind = 'clothing' | 'held' | 'anim' | 'saved';
export type PaletteItem = { key: string; kind: PaletteKind; label: string; sub?: string; search: string; on?: boolean };

const KINDS: { id: 'all' | PaletteKind; label: string }[] = [
  { id: 'all', label: 'All' }, { id: 'clothing', label: 'Clothing' }, { id: 'held', label: 'Items' }, { id: 'anim', label: 'Animations' }, { id: 'saved', label: 'Saved poses' },
];
const ICON: Record<PaletteKind, ReactNode> = { clothing: <IcoShirt size={14} />, held: <IcoSword size={14} />, anim: <IcoFilm size={14} />, saved: <IcoBookmark size={14} /> };
const ON_LABEL: Record<PaletteKind, string> = { clothing: 'Worn', held: 'Held', anim: 'Playing', saved: 'Open' };
const LIMIT = 60;

export function CommandPalette({ items, onPick, onClose }: { items: () => PaletteItem[]; onPick: (it: PaletteItem) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<'all' | PaletteKind>('all');
  const [cur, setCur] = useState(0);
  const [tick, setTick] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const all = useMemo(items, [tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const hits = useMemo(() => {
    const match = wordMatcher(q), lq = q.trim().toLowerCase();
    const out = all.filter((it) => (kind === 'all' || it.kind === kind) && match(it.search));
    if (lq) out.sort((a, b) => Number(!a.label.toLowerCase().startsWith(lq)) - Number(!b.label.toLowerCase().startsWith(lq)) || a.label.length - b.label.length);
    return out;
  }, [all, q, kind]);
  const shown = hits.slice(0, LIMIT);
  useEffect(() => { setCur(0); }, [q, kind]);
  useEffect(() => { listRef.current?.querySelector(`[data-i="${cur}"]`)?.scrollIntoView({ block: 'nearest' }); }, [cur]);

  const pick = (it: PaletteItem | undefined, keepOpen: boolean) => {
    if (!it) return;
    onPick(it);
    if (keepOpen) setTimeout(() => setTick((t) => t + 1), 250); else onClose();
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setCur((c) => Math.min(shown.length - 1, c + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setCur((c) => Math.max(0, c - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(shown[cur], e.shiftKey); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
    else if (e.key === 'Tab') {
      e.preventDefault();
      const i = KINDS.findIndex((k) => k.id === kind);
      setKind(KINDS[(i + (e.shiftKey ? KINDS.length - 1 : 1)) % KINDS.length].id);
    }
  };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'var(--scrim)', zIndex: 520, display: 'flex', justifyContent: 'center', alignItems: 'flex-start', paddingTop: '12vh' }} onMouseDown={onClose}>
      <div role="dialog" aria-label="Search everything" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKey}
        style={{ width: 600, maxWidth: '94vw', maxHeight: '70vh', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 12, display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 24px 70px var(--scrim)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderBottom: '1px solid var(--line)' }}>
          <span style={{ display: 'grid', color: 'var(--muted)' }}><IcoSearch size={15} /></span>
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search everything" aria-label="Search"
            style={{ flex: 1, minWidth: 0, border: 'none', outline: 'none', background: 'transparent', color: 'var(--text)', fontSize: 14 }} />
          <kbd style={kbd}>Esc</kbd>
        </div>
        <div style={{ padding: '8px 14px', borderBottom: '1px solid var(--line)', overflowX: 'auto' }}>
          <Segmented value={kind} onChange={setKind} options={KINDS.map((k) => ({ id: k.id, label: k.label }))} />
        </div>
        <div ref={listRef} style={{ overflow: 'auto', padding: 4, minHeight: 0 }}>
          {!shown.length && <div style={{ padding: 20, textAlign: 'center', fontSize: 12, color: 'var(--muted)' }}>No matches</div>}
          {shown.map((it, i) => (
            <div key={it.kind + it.key} data-i={i} role="option" aria-selected={i === cur}
              onMouseMove={() => { if (cur !== i) setCur(i); }} onClick={(e) => pick(it, e.shiftKey)}
              style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 10px', borderRadius: 6, cursor: 'pointer', background: i === cur ? 'var(--raised)' : 'transparent' }}>
              <span style={{ display: 'grid', color: 'var(--muted)', flexShrink: 0 }}>{ICON[it.kind]}</span>
              <span style={{ flex: 1, minWidth: 0, fontSize: 13, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.label}</span>
              {it.on && <span style={{ fontSize: 11, color: 'var(--ok)' }}>{ON_LABEL[it.kind]}</span>}
              {it.sub && <span style={{ fontSize: 11, color: 'var(--muted)', flexShrink: 0, maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.sub}</span>}
            </div>
          ))}
          {hits.length > LIMIT && <div style={{ padding: '6px 10px', fontSize: 11, color: 'var(--muted)' }}>{hits.length - LIMIT} more, keep typing</div>}
        </div>
        <div className="pz-hide-touch" style={{ display: 'flex', gap: 14, padding: '7px 14px', borderTop: '1px solid var(--line)', fontSize: 11, color: 'var(--muted)' }}>
          <span><kbd style={kbd}>Enter</kbd> open</span>
          <span><kbd style={kbd}>Shift+Enter</kbd> keep searching</span>
          <span><kbd style={kbd}>Tab</kbd> type</span>
        </div>
      </div>
    </div>
  );
}

const kbd = { fontFamily: 'inherit', fontSize: 10, padding: '1px 5px', borderRadius: 4, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--muted)' } as const;
