const ROWS = [
  { label: 'Hue', bg: 'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)' },
  { label: 'Saturation', bg: 'linear-gradient(to right, #888, #c33)' },
  { label: 'Brightness', bg: 'linear-gradient(to right, #111, #eee)' },
];

/** Hue/saturation/brightness for a parked vehicle. Dragging repaints live; releasing records one undo step. */
export function VehiclePaint({ paint, onPaint, onRandom, big = false }: { paint: number[]; onPaint: (paint: number[], commit: boolean) => void; onRandom: () => void; big?: boolean }) {
  const set = (i: number, v: number, commit: boolean) => { const p = [...paint]; p[i] = v; onPaint(p, commit); };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: big ? 10 : 6 }}>
      {ROWS.map((r, i) => (
        <label key={r.label} style={{ display: 'grid', gridTemplateColumns: big ? '84px 1fr' : '66px 1fr', alignItems: 'center', gap: 8, fontSize: big ? 12.5 : 11, color: 'var(--muted)' }}>
          {r.label}
          <input type="range" min={0} max={1} step={0.005} value={paint[i]}
            onChange={(e) => set(i, +e.currentTarget.value, false)}
            onPointerUp={(e) => set(i, +e.currentTarget.value, true)}
            onKeyUp={(e) => set(i, +e.currentTarget.value, true)}
            style={{ width: '100%', height: big ? 22 : 14, borderRadius: 999, appearance: 'none', WebkitAppearance: 'none', background: r.bg, cursor: 'pointer' }} />
        </label>
      ))}
      <button className="secondary" onClick={onRandom} title="A random factory colour, the way the game paints a freshly spawned car"
        style={{ alignSelf: 'flex-start', padding: big ? '8px 14px' : '4px 9px', fontSize: big ? 12.5 : 11, borderRadius: big ? 10 : 6, cursor: 'pointer', border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)' }}>random factory paint</button>
    </div>
  );
}
