import { Svg } from './ui/icons';

const IcoDice = ({ size }: { size?: number }) => <Svg size={size}><rect x={3} y={3} width={18} height={18} rx={3} /><circle cx={8} cy={8} r={1.3} fill="currentColor" /><circle cx={16} cy={16} r={1.3} fill="currentColor" /><circle cx={12} cy={12} r={1.3} fill="currentColor" /></Svg>;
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
        <label key={r.label} style={{ display: 'grid', gridTemplateColumns: big ? '84px 1fr' : '66px 1fr', alignItems: 'center', gap: 8, fontSize: big ? 13 : 11, color: 'var(--muted)' }}>
          {r.label}
          <input type="range" min={0} max={1} step={0.005} value={paint[i]}
            onChange={(e) => set(i, +e.currentTarget.value, false)}
            onPointerUp={(e) => set(i, +e.currentTarget.value, true)}
            onKeyUp={(e) => set(i, +e.currentTarget.value, true)}
            style={{ width: '100%', height: big ? 22 : 14, borderRadius: 999, appearance: 'none', WebkitAppearance: 'none', background: r.bg, cursor: 'pointer' }} />
        </label>
      ))}
      <button className="secondary" onClick={onRandom} title="Random factory paint, like a new spawn"
        style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 6, height: big ? 40 : 28, padding: '0 10px', fontSize: big ? 13 : 12, borderRadius: 6 }}>
        <IcoDice size={big ? 16 : 14} />Randomize
      </button>
    </div>
  );
}
