import { useMemo, useRef, useState, type ReactNode } from 'react';
import { AssetGrid, type GridItem } from '../AssetGrid';
import { Segmented, Tool } from '../ui/Panel';
import { IcoCheck, IcoCheckAll, IcoHandGrab, IcoHandOpen, IcoMinus, IcoTrash } from '../ui/icons';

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

  const holdPill = (key: string) => (
    <span role="button" aria-pressed={armed(key)} onClick={(e) => { e.stopPropagation(); onArm([key], !armed(key)); }} title={armed(key) ? 'Holds an item (click to toggle)' : 'Empty-handed (click to toggle)'}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, height: 18, padding: '0 6px', fontSize: 10, borderRadius: 999, cursor: 'pointer', whiteSpace: 'nowrap', border: `1px solid ${armed(key) ? 'var(--accent)' : 'var(--line)'}`, background: armed(key) ? 'var(--accent-soft)' : 'var(--scrim)', color: armed(key) ? 'var(--accent-text)' : 'var(--muted)' }}>
      <IcoHandGrab size={11} />{armed(key) ? 'Holding' : ''}
    </span>
  );
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'var(--scrim)', zIndex: 500, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 1180, maxWidth: '95vw', height: '88vh', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 12, display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 10px 30px rgba(0,0,0,.5)' }}>
        <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 14, fontWeight: 600 }}>Group photo poses</span>
          <span className="infoi">i<span className="tip">Click a pose to pick it. <b>Shift-click</b> picks a range. Search <b>-word</b> to exclude.</span></span>
          <span style={{ fontSize: 11, color: 'var(--muted)', flex: 1 }}>{picked.size} picked</span>
          <button onClick={onClose} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 28, padding: '0 12px', fontSize: 12 }}><IcoCheck size={14} />Done</button>
        </div>
        <div style={{ flex: 1, minHeight: 0 }}>
          <AssetGrid<T>
            items={shown}
            facetLabel="categories"
            viewKey="group-poses"
            active={(it) => picked.has(keyOf(it))}
            onPick={() => { /* clicks tick */ }}
            clickSelects
            selectTitle="Pick for the photo"
            selected={(it) => picked.has(keyOf(it))}
            onToggleSelect={toggle}
            renderThumb={renderThumb}
            overlay={(it) => <span style={{ position: 'absolute', bottom: 4, left: 4 }}>{holdPill(keyOf(it))}</span>}
            listExtra={(it) => holdPill(keyOf(it))}
            extraControls={(
              <Segmented value={view} onChange={setView} options={VIEWS.map(([v, label]) => ({ id: v, label: v === 'picked' ? `${label} ${picked.size}` : label }))} />
            )}
            footerExtra={(visible) => {
              const keys = visible.map(keyOf), on = keys.filter((k) => picked.has(k)).length;
              return (
                <span style={{ display: 'flex', gap: 4, alignItems: 'center', padding: '2px 0' }}>
                  <span style={{ marginRight: 4 }}>{on} picked here</span>
                  <Tool disabled={!keys.length || on === keys.length} onClick={() => onPick(keys, true)} title={`Pick all ${keys.length} shown`}><IcoCheckAll /></Tool>
                  <Tool disabled={!on} onClick={() => onPick(keys, false)} title="Unpick shown"><IcoMinus /></Tool>
                  <Tool disabled={!keys.length} onClick={() => onArm(keys, true)} title="Mark shown as holding an item"><IcoHandGrab /></Tool>
                  <Tool disabled={!keys.length} onClick={() => onArm(keys, false)} title="Mark shown as empty-handed"><IcoHandOpen /></Tool>
                  <Tool disabled={!picked.size} onClick={() => onPick([...picked], false)} title="Unpick all, shown or not"><IcoTrash /></Tool>
                </span>
              );
            }} />
        </div>
      </div>
    </div>
  );
}
