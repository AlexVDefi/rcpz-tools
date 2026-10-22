import { useMemo, useRef, useState, type ReactNode } from 'react';
import { AssetGrid, type GridItem } from '../AssetGrid';

type View = 'all' | 'picked' | 'unpicked' | 'holding';
const VIEWS: [View, string][] = [['all', 'All'], ['picked', 'Picked'], ['unpicked', 'Not picked'], ['holding', 'Holding']];

/** The group photo's pose pool as a thumbnail browser: every saved pose and animation, picked by click, by shift-range or in bulk. */
export function PosePickerModal<T extends GridItem>({ items, keyOf, picked, armed, onPick, onArm, renderThumb, onClose }: {
  items: T[]; keyOf: (item: T) => string; picked: Set<string>; armed: (key: string) => boolean;
  onPick: (keys: string[], on: boolean) => void; onArm: (keys: string[], on: boolean) => void;
  renderThumb: (item: T) => ReactNode; onClose: () => void;
}) {
  const [view, setView] = useState<View>('all');
  const shown = useMemo(() => (view === 'all' ? items : items.filter((it) => {
    const k = keyOf(it);
    return view === 'picked' ? picked.has(k) : view === 'unpicked' ? !picked.has(k) : armed(k);
  })), [items, view, picked, armed]); // eslint-disable-line react-hooks/exhaustive-deps
  const anchor = useRef<{ view: View; index: number } | null>(null);
  const toggle = (item: T, index: number, shift: boolean, visible: T[]) => {
    const on = !picked.has(keyOf(item));
    const from = shift && anchor.current?.view === view ? anchor.current.index : index;
    onPick(visible.slice(Math.min(from, index), Math.max(from, index) + 1).map(keyOf), on);
    anchor.current = { view, index };
  };

  const chip = (on: boolean) => ({ padding: '6px 10px', fontSize: 12, borderRadius: 0, background: on ? 'var(--accent)' : 'var(--panel)', color: on ? '#fff' : 'var(--muted)' }) as const;
  const bulk = { padding: '5px 10px', fontSize: 12 } as const;
  const holdPill = (key: string) => (
    <span role="button" onClick={(e) => { e.stopPropagation(); onArm([key], !armed(key)); }} title="a pose for someone holding an item: click to switch"
      style={{ fontSize: 10, padding: '1px 7px', borderRadius: 999, cursor: 'pointer', whiteSpace: 'nowrap', border: `1px solid ${armed(key) ? 'var(--accent)' : '#ffffff44'}`, background: armed(key) ? 'var(--accent)' : '#000000aa', color: armed(key) ? '#fff' : '#ffffff99' }}>holding</span>
  );
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: '#000000aa', zIndex: 500, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 1180, maxWidth: '95vw', height: '88vh', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 10px 30px #00000080' }}>
        <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ fontWeight: 600 }}>Poses for the group photo</span>
          <span style={{ fontSize: 12, color: 'var(--muted)', flex: 1 }}>{picked.size} picked. Click to pick, shift-click for a range. Search takes several words, and -word leaves matches out.</span>
          <button onClick={onClose} style={{ padding: '6px 16px' }}>Done</button>
        </div>
        <div style={{ flex: 1, minHeight: 0 }}>
          <AssetGrid<T>
            items={shown}
            facetLabel="categories"
            viewKey="group-poses"
            active={(it) => picked.has(keyOf(it))}
            onPick={() => { /* clicks tick */ }}
            clickSelects
            selectTitle="pick for the group photo"
            selected={(it) => picked.has(keyOf(it))}
            onToggleSelect={toggle}
            renderThumb={renderThumb}
            overlay={(it) => <span style={{ position: 'absolute', bottom: 4, left: 4 }}>{holdPill(keyOf(it))}</span>}
            listExtra={(it) => holdPill(keyOf(it))}
            extraControls={(
              <div style={{ display: 'flex', border: '1px solid var(--line)', borderRadius: 6, overflow: 'hidden' }}>
                {VIEWS.map(([v, label]) => <button key={v} className="secondary" onClick={() => setView(v)} style={chip(view === v)}>{label}{v === 'picked' ? ` ${picked.size}` : ''}</button>)}
              </div>
            )}
            footerExtra={(visible) => {
              const keys = visible.map(keyOf), on = keys.filter((k) => picked.has(k)).length;
              return (
                <span style={{ display: 'flex', gap: 6, alignItems: 'center', padding: '4px 0' }}>
                  <span>{on} of these picked</span>
                  <button className="secondary" disabled={!keys.length || on === keys.length} onClick={() => onPick(keys, true)} title="pick everything the search and filters show" style={bulk}>Pick all {keys.length}</button>
                  <button className="secondary" disabled={!on} onClick={() => onPick(keys, false)} title="unpick everything the search and filters show" style={bulk}>Unpick shown</button>
                  <button className="secondary" disabled={!keys.length} onClick={() => onArm(keys, true)} title="mark everything shown as a pose for someone holding an item" style={bulk}>Holding on</button>
                  <button className="secondary" disabled={!keys.length} onClick={() => onArm(keys, false)} title="mark everything shown as a pose for empty hands" style={bulk}>Holding off</button>
                  <button className="secondary" disabled={!picked.size} onClick={() => onPick([...picked], false)} title="unpick every pose and animation, shown or not" style={bulk}>Clear all</button>
                </span>
              );
            }} />
        </div>
      </div>
    </div>
  );
}
