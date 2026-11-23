import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Switch } from './ui/Panel';

export type AnimalClip = { id: string; name: string; actor: string; format: string; isMod: boolean; rel: string; modName?: string | null };
export type AnimalDef = {
  key: string; name: string; module: string; label: string; mesh: string; group: string; skeleton: boolean;
  isMod: boolean; modName: string | null; clips: AnimalClip[]; dirs: string[]; prefixes: string[]; animSet: string;
};
export type AnimalTex = { name: string; base: string; isMod: boolean; modName: string | null; dead?: boolean; score?: number };

const secLabel: CSSProperties = { fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', marginBottom: 6 };
const cardStyle = (on: boolean): CSSProperties => ({
  display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 4, padding: 4, borderRadius: 6, cursor: 'pointer', minWidth: 0,
  border: `1px solid ${on ? 'var(--accent)' : 'var(--line)'}`, background: on ? 'var(--accent-soft)' : 'var(--panel)', color: 'var(--text)',
});
const thumbBox: CSSProperties = { aspectRatio: '1', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderRadius: 4, background: 'var(--well)' };
const cardLabel: CSSProperties = { fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'center' };

/** A texture name without its Body/ folder, spaced out for reading. */
export const coatLabel = (t: string | null) => (t ? t.replace(/^.*\//, '').replace(/_/g, ' ') : 'Untextured');

/** The Character tab while an animal is active: its coat and size. */
export function AnimalTab({ def, texture, coats, scale, thumb, onCoat, onScale }: {
  def: AnimalDef | null; texture: string | null; coats: AnimalTex[]; scale: number;
  thumb: (texture: string | null) => ReactNode; onCoat: (name: string | null) => void; onScale: (v: number) => void;
}) {
  const [showDead, setShowDead] = useState(false);
  const shown = coats.filter((c) => showDead || !c.dead || c.name === texture);
  if (!def) return <div style={{ padding: 14, fontSize: 12, color: 'var(--muted)' }} title="Not found in the game or mods">Model not found</div>;
  return (
    <div style={{ padding: 12, overflowY: 'auto', height: '100%', boxSizing: 'border-box' }}>
      <div style={{ fontSize: 14, color: 'var(--text)', marginBottom: 2 }}>{def.label}</div>
      <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 14 }}>{def.group}{def.modName ? ` · ${def.modName}` : ''} · {def.clips.length} animations</div>

      <div style={secLabel}>Size</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
        <input type="range" aria-label="Size" min={0.25} max={3} step={0.01} value={scale} onChange={(e) => onScale(Number(e.target.value))} style={{ flex: 1, accentColor: 'var(--accent)' }} />
        <input type="number" min={0.25} max={3} step={0.05} value={Number(scale.toFixed(2))} onChange={(e) => onScale(Number(e.target.value))}
          style={{ width: 56, height: 24, boxSizing: 'border-box', fontSize: 12, padding: '0 4px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)' }} />
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <div style={{ ...secLabel, marginBottom: 0 }}>Coat</div>
        <Switch on={showDead} onChange={setShowDead} label="Dead coats" title="Show rotting, skinned and butchered coats" />
      </div>
      {!shown.length && <div style={{ fontSize: 11, color: 'var(--muted)' }}>No coats found</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: 6 }}>
        {shown.map((c) => (
          <div key={c.name} onClick={() => onCoat(c.name)} title={c.name + (c.modName ? ` (${c.modName})` : '')} style={cardStyle(c.name === texture)}>
            <div style={thumbBox}>{thumb(c.name)}</div>
            <div style={cardLabel}>{coatLabel(c.name)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** The cast strip's animal list: search, grouped by species, skeletons tucked away. */
export function AnimalPicker({ animals, thumb, onPick }: { animals: AnimalDef[]; thumb: (def: AnimalDef) => ReactNode; onPick: (key: string) => void }) {
  const [q, setQ] = useState('');
  const [bones, setBones] = useState(false);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return animals.filter((a) => (bones || !a.skeleton) && (!s || `${a.label} ${a.group} ${a.modName ?? ''}`.toLowerCase().includes(s)));
  }, [animals, q, bones]);
  if (!animals.length) return <div style={{ padding: '5px 7px', fontSize: 11, color: 'var(--muted)' }}>No animals found</div>;
  return (
    <div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', padding: '2px 2px 6px' }}>
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search animals"
          style={{ flex: 1, minWidth: 0, height: 28, boxSizing: 'border-box', fontSize: 12, padding: '0 8px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)' }} />
        <Switch on={bones} onChange={setBones} label="Skeletons" title="Include skeleton models" />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
        {shown.map((a) => (
          <div key={a.key} onClick={() => onPick(a.key)} title={`${a.label} (${a.group}${a.modName ? `, ${a.modName}` : ''})`} style={cardStyle(false)}>
            <div style={thumbBox}>{thumb(a)}</div>
            <div style={cardLabel}>{a.label}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
