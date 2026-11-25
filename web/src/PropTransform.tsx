import type { CharacterEngine, PropXfValues } from './render/character-engine';
import { ScrubField } from './ui/Panel';

type Kind = 'pos' | 'rot' | 'scale';
const ROWS: { kind: Kind; label: string; title: string; step: number; wheel: number; digits: number; unit?: string; min?: number; max?: number }[] = [
  { kind: 'pos', label: 'Position', title: 'Position in the scene', step: 0.005, wheel: 0.05, digits: 2 },
  { kind: 'rot', label: 'Rotation', title: 'Rotation in degrees', step: 0.5, wheel: 15, digits: 1, unit: '°', min: -180, max: 180 },
  { kind: 'scale', label: 'Size', title: '1 is the size it was placed at', step: 0.005, wheel: 0.1, digits: 2, min: 0.01 },
];

/** Position, rotation and size fields for the one selected prop or vehicle. */
export function PropTransform({ engine, xf }: { engine: CharacterEngine; xf: PropXfValues }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {ROWS.map((r) => (
        <div key={r.kind} title={r.title} style={{ display: 'grid', gridTemplateColumns: '52px repeat(3, minmax(0, 1fr))', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: 11, color: 'var(--muted)' }}>{r.label}</span>
          {([0, 1, 2] as const).map((i) => (
            <ScrubField key={i} axis={'XYZ'[i]} value={xf[r.kind][i]} step={r.step} wheelStep={r.wheel} digits={r.digits} unit={r.unit} min={r.min} max={r.max}
              onScrub={(on) => engine.propXfBatch(on)} onChange={(v) => engine.setSelectedPropXf(r.kind, i, v)} />
          ))}
        </div>
      ))}
    </div>
  );
}
