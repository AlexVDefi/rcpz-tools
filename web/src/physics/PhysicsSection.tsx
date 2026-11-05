import { useEffect, useState } from 'react';
import type { CharacterEngine } from '../render/character-engine';
import { Panel, Section, Switch, ui } from '../ui/Panel';

export function PhysicsPanel({ eng, editing, bump, onClose }: { eng: CharacterEngine; editing: boolean; bump: () => void; onClose: () => void }) {
  const on = eng.physicsViewOn();
  const st = on ? eng.physicsPanel() : null;
  const [mass, setMass] = useState('');
  useEffect(() => { if (st) setMass(String(Math.round(st.mass))); }, [st?.mass]);
  const run = (fn: () => void) => { fn(); bump(); };
  const fine = (f: { move: number; turn: number }) => f.move < 0.01 && f.turn < 3;
  const live = st ? st.flights.filter((f) => !f.skip && !fine(f)) : [];
  const commitMass = () => { const v = Number(mass.replace(',', '.')); run(() => eng.setPhysicsMass(mass.trim() && Number.isFinite(v) ? v : null)); };
  const check = { display: 'flex', alignItems: 'center', gap: 7, fontSize: 11.5, color: 'var(--text)', cursor: 'pointer' } as const;
  return (
    <Panel id="physics" title="Physics" onClose={onClose} width={300}
      footer={st && (
        <button className="secondary" disabled={!live.length || !editing} onClick={() => run(() => eng.applyPhysicsFix())} style={{ ...ui.btn(live.length > 0 && editing, true), width: '100%' }}
          title={!editing ? 'Open the pose editor to key the fix' : live.length ? 'Key the fix into the body root' : 'Nothing to fix'}>
          {editing ? `Apply fix${live.length ? ` (${live.length})` : ''}` : 'Open Pose to apply the fix'}
        </button>
      )}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
        <Switch on={on} onChange={(v) => run(() => eng.setPhysicsView(v))} label="Show on the body" title="Centre of mass, spin and supports" />
      </div>
      {!st ? (
        <div style={ui.note}>{on ? 'Play or pick a clip to read its physics.' : 'Turn on to see the centre of mass, its path, the spin and what holds the body up.'}</div>
      ) : (<>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--muted)', marginBottom: 10 }}>
          <span style={{ color: 'var(--text)' }}>Weight</span>
          <input value={mass} onChange={(e) => setMass(e.target.value)} onBlur={commitMass} onKeyDown={(e) => { if (e.key === 'Enter') commitMass(); }} style={{ ...ui.field, width: 52 }} />
          <span>kg</span>
          <span style={{ flex: 1 }} />
          {st.massTyped
            ? <button type="button" onClick={() => run(() => eng.setPhysicsMass(null))} title="Estimate from the body type" style={{ background: 'none', border: 'none', padding: 0, color: 'var(--accent)', cursor: 'pointer', fontSize: 11 }}>from body</button>
            : <span style={{ fontSize: 11 }}>from body type</span>}
        </div>
        <Section id="phys-supports" label="Holding the body here">
          <div style={{ display: 'flex', gap: 4 }}>
            {st.supports.map((s) => (
              <button key={s.id} className="secondary" onClick={() => run(() => eng.toggleSupport(s.id))}
                title={s.forced ? 'Set by you. Click for automatic' : s.on ? 'Not holding here' : 'Holding here'}
                style={{ flex: 1, padding: '5px 2px', fontSize: 11, borderRadius: 6, border: `1px solid ${s.on ? 'var(--ok)' : 'var(--line)'}`, borderStyle: s.forced ? 'dashed' : 'solid', background: 'var(--panel)', color: s.on ? 'var(--ok)' : 'var(--muted)' }}>
                {s.label}
              </button>
            ))}
          </div>
          <div style={{ ...ui.note, marginTop: 6 }}>Click to change it for this stretch. Dashed is set by you.</div>
        </Section>
        <Section id="phys-flight" label={`In the air${st.flights.length ? ` (${st.flights.length})` : ''}`}>
          {!st.flights.length && <div style={ui.note}>Never leaves the ground.</div>}
          {st.flights.map((f) => (
            <div key={f.at} style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 11.5, height: 24 }}>
              <input type="checkbox" checked={!f.skip} onChange={(e) => run(() => eng.setFlightSkip(f.at, !e.target.checked))} title="Fix this jump" style={{ margin: 0, accentColor: 'var(--accent)' }} />
              <button type="button" onClick={() => run(() => eng.seekTick(f.at))} title="Go to the takeoff" style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'var(--warn)', whiteSpace: 'nowrap', fontSize: 11.5 }}>fr {f.from}-{f.to}</button>
              <span style={{ flex: 1, minWidth: 0, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'right' }}
                title={`Off by ${f.before.toFixed(1)} m/s² before, ${f.after.toFixed(1)} after. Highest point ${f.apex >= 0 ? '+' : ''}${(f.apex * 100).toFixed(0)} cm`}>
                {f.skip ? 'left as is' : fine(f) ? 'looks right' : `${(f.move * 100).toFixed(0)} cm, ${f.turn.toFixed(0)}°`}
              </span>
            </div>
          ))}
          {st.flights.length > 0 && (<>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--muted)', margin: '8px 0 6px' }}>
              <span title="Frames to ease in and out of the fix" style={{ color: 'var(--text)' }}>Blend</span>
              <input type="number" min={0} max={15} value={st.blend} onChange={(e) => run(() => eng.setPhysicsFix({ blend: Number(e.target.value) }))} style={{ ...ui.field, width: 44 }} />
              <span>frames</span>
            </div>
            <label style={check} title="Same spin from takeoff to landing">
              <input type="checkbox" checked={st.spin} onChange={(e) => run(() => eng.setPhysicsFix({ spin: e.target.checked }))} style={{ margin: 0, accentColor: 'var(--accent)' }} />
              Keep the spin even
            </label>
            <label style={{ ...check, marginTop: 6 }} title="Green is a small fix, red is a big one">
              <input type="checkbox" checked={st.preview} onChange={(e) => run(() => eng.setPhysicsFix({ preview: e.target.checked }))} style={{ margin: 0, accentColor: 'var(--accent)' }} />
              Show the fix
            </label>
          </>)}
        </Section>
      </>)}
    </Panel>
  );
}
