import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import type { CharacterEngine } from '../render/character-engine';

const GREEN = '#4fd17a', ORANGE = '#ff9a3c';

export function PhysicsSection({ eng, open, head, bump }: { eng: CharacterEngine; open: boolean; head: ReactNode; bump: () => void }) {
  const st = eng.physicsPanel();
  const [mass, setMass] = useState('');
  useEffect(() => { if (st) setMass(String(Math.round(st.mass))); }, [st?.mass]);
  const btn = (on: boolean, primary = false): CSSProperties => ({ flex: 1, padding: '5px 6px', fontSize: 11, borderRadius: 6, border: `1px solid ${primary && on ? 'var(--accent)' : 'var(--line)'}`, background: primary && on ? 'var(--accent)' : 'var(--panel)', color: primary && on ? '#fff' : on ? 'var(--text)' : 'var(--muted)', opacity: on ? 1 : 0.5, cursor: on ? 'pointer' : 'default' });
  const note: CSSProperties = { fontSize: 10, color: 'var(--muted)', lineHeight: 1.5 };
  const check: CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, color: 'var(--muted)', cursor: 'pointer' };
  const run = (fn: () => void) => { fn(); bump(); };
  if (!open) return <div style={{ margin: '2px 0 4px' }}>{head}</div>;
  if (!st) {
    return (
      <div style={{ margin: '2px 0 4px' }}>
        {head}
        <button className="secondary" onClick={() => run(() => eng.setPhysicsView(true))} style={{ ...btn(true), width: '100%', marginTop: 6 }}>Show physics</button>
      </div>
    );
  }
  const fine = (f: { move: number; turn: number }) => f.move < 0.01 && f.turn < 3;
  const live = st.flights.filter((f) => !f.skip && !fine(f));
  const commitMass = () => { const v = Number(mass.replace(',', '.')); run(() => eng.setPhysicsMass(mass.trim() && Number.isFinite(v) ? v : null)); };
  return (
    <div style={{ margin: '2px 0 4px' }}>
      {head}
      <div style={{ marginTop: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, color: 'var(--muted)', marginBottom: 8 }}>
          <span>Weight</span>
          <input value={mass} onChange={(e) => setMass(e.target.value)} onBlur={commitMass} onKeyDown={(e) => { if (e.key === 'Enter') commitMass(); }}
            style={{ width: 46, fontSize: 11, padding: '2px 4px', borderRadius: 5, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)' }} />
          <span>kg</span>
          {st.massTyped
            ? <span role="button" onClick={() => run(() => eng.setPhysicsMass(null))} title="Estimate from the body type" style={{ cursor: 'pointer', textDecoration: 'underline' }}>from body</span>
            : <span>from body type</span>}
        </div>
        <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', marginBottom: 4 }}>Holding the body here</div>
        <div style={{ display: 'flex', gap: 4, marginBottom: 4 }}>
          {st.supports.map((s) => (
            <button key={s.id} className="secondary" onClick={() => run(() => eng.toggleSupport(s.id))}
              title={s.forced ? 'Set by you. Click for automatic' : s.on ? 'Not holding here' : 'Holding here'}
              style={{ flex: 1, padding: '4px 2px', fontSize: 10.5, borderRadius: 6, border: `1px solid ${s.forced ? '#fff' : s.on ? GREEN : 'var(--line)'}`, background: s.on ? 'rgba(79,209,122,.18)' : 'var(--panel)', color: s.on ? GREEN : 'var(--muted)' }}>
              {s.label}{s.forced ? ' *' : ''}
            </button>
          ))}
        </div>
        <div style={{ ...note, marginBottom: 8 }}>Click to change it for this stretch. * is set by you.</div>
        <div style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', marginBottom: 4 }}>In the air</div>
        {!st.flights.length && <div style={{ ...note, marginBottom: 8 }}>Never leaves the ground.</div>}
        {st.flights.map((f) => (
          <div key={f.at} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, marginBottom: 4 }}>
            <input type="checkbox" checked={!f.skip} onChange={(e) => run(() => eng.setFlightSkip(f.at, !e.target.checked))} title="Fix this jump" style={{ margin: 0, accentColor: '#5b8cff' }} />
            <span role="button" onClick={() => run(() => eng.seekTick(f.at))} title="Go to the takeoff" style={{ cursor: 'pointer', color: ORANGE, whiteSpace: 'nowrap' }}>{f.from}-{f.to}</span>
            <span style={{ flex: 1, minWidth: 0, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
              title={`Off by ${f.before.toFixed(1)} m/s² before, ${f.after.toFixed(1)} after. Highest point ${f.apex >= 0 ? '+' : ''}${(f.apex * 100).toFixed(0)} cm`}>
              {f.skip ? 'left as is' : fine(f) ? 'looks right' : `${(f.move * 100).toFixed(0)} cm, ${f.turn.toFixed(0)}°`}
            </span>
          </div>
        ))}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 10.5, color: 'var(--muted)', margin: '8px 0 6px' }}>
          <span title="Frames to ease in and out of the fix">Blend</span>
          <input type="number" min={0} max={15} value={st.blend} onChange={(e) => run(() => eng.setPhysicsFix({ blend: Number(e.target.value) }))}
            style={{ width: 40, fontSize: 11, padding: '2px 4px', borderRadius: 5, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)' }} />
          <span>frames</span>
        </div>
        <label style={check} title="Same spin from takeoff to landing">
          <input type="checkbox" checked={st.spin} onChange={(e) => run(() => eng.setPhysicsFix({ spin: e.target.checked }))} style={{ margin: 0, accentColor: '#5b8cff' }} />
          Keep the spin even
        </label>
        <label style={{ ...check, marginTop: 4 }} title="Green is a small fix, red is a big one">
          <input type="checkbox" checked={st.preview} onChange={(e) => run(() => eng.setPhysicsFix({ preview: e.target.checked }))} style={{ margin: 0, accentColor: '#5b8cff' }} />
          Show the fix
        </label>
        <button className="secondary" disabled={!live.length} onClick={() => run(() => eng.applyPhysicsFix())} style={{ ...btn(live.length > 0, true), width: '100%', marginTop: 8 }}
          title={live.length ? 'Key the fix into the body root' : 'Nothing to fix'}>Apply fix</button>
      </div>
    </div>
  );
}
