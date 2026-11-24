import { useEffect, useState } from 'react';
import type { CharacterEngine } from '../render/character-engine';
import { Panel, Section, Switch, Tool, useMobileUI } from '../ui/Panel';
import { IcoReset } from '../ui/icons';

const note = { fontSize: 11, color: 'var(--muted)', lineHeight: 1.5 } as const;
const field = { height: 24, boxSizing: 'border-box', fontSize: 12, padding: '0 5px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)' } as const;

export function PhysicsPanel({ eng, editing, bump, onClose }: { eng: CharacterEngine; editing: boolean; bump: () => void; onClose: () => void }) {
  const on = eng.physicsViewOn();
  const st = on ? eng.physicsPanel() : null;
  const [mass, setMass] = useState('');
  const m = useMobileUI();
  useEffect(() => { if (st) setMass(String(Math.round(st.mass))); }, [st?.mass]);
  const run = (fn: () => void) => { fn(); bump(); };
  const fine = (f: { move: number; turn: number }) => f.move < 0.01 && f.turn < 3;
  const live = st ? st.flights.filter((f) => !f.skip && !fine(f)) : [];
  const commitMass = () => { const v = Number(mass.replace(',', '.')); run(() => eng.setPhysicsMass(mass.trim() && Number.isFinite(v) ? v : null)); };
  return (
    <Panel id="physics" title="Physics" onClose={onClose} width={300}
      footer={st && (
        <button disabled={!live.length || !editing} onClick={() => run(() => eng.applyPhysicsFix())} style={{ width: '100%', height: m ? 40 : 28, padding: '0 12px', fontSize: 12 }}
          title={!editing ? 'Open the pose editor to key the fix' : live.length ? 'Key the fix into the clip' : 'Nothing to fix'}>
          {editing ? `Apply fix${live.length ? ` (${live.length})` : ''}` : 'Open Pose to apply'}
        </button>
      )}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <Switch on={on} onChange={(v) => run(() => eng.setPhysicsView(v))} label="Show on body" title="Center of mass, its path, the spin and what holds the body up" />
      </div>
      {!st ? (
        on && <div style={note}>Play or pick a clip</div>
      ) : (<>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--muted)', marginBottom: 12 }}>
          <span style={{ color: 'var(--text)' }}>Weight</span>
          <input value={mass} onChange={(e) => setMass(e.target.value)} onBlur={commitMass} onKeyDown={(e) => { if (e.key === 'Enter') commitMass(); }} aria-label="Weight in kg" style={{ ...field, width: 52 }} />
          <span style={{ fontSize: 11 }}>kg</span>
          <span style={{ flex: 1 }} />
          {st.massTyped
            ? <Tool onClick={() => run(() => eng.setPhysicsMass(null))} title="Estimate from the body type"><IcoReset /></Tool>
            : <span style={{ fontSize: 11 }}>From body type</span>}
        </div>
        <Section id="phys-supports" label="What holds the body up">
          <div style={{ display: 'flex', gap: 4 }}>
            {st.supports.map((s) => (
              <button key={s.id} type="button" className={`pz-tool${m ? ' pz-mobile' : ''}`} aria-pressed={s.on} onClick={() => run(() => eng.toggleSupport(s.id))}
                title={s.forced ? 'You set this (dashed). Click to make it automatic' : `${s.on ? 'Holding here' : 'Not holding here'}. Click to change it for this stretch`}
                style={{ flex: 1, ...(s.forced ? { border: '1px dashed var(--accent-text)' } : {}) }}>
                {s.label}
              </button>
            ))}
          </div>
        </Section>
        <Section id="phys-flight" label={`In the air${st.flights.length ? ` (${st.flights.length})` : ''}`}>
          {!st.flights.length && <div style={note}>Never leaves the ground</div>}
          {st.flights.map((f) => (
            <div key={f.at} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, height: m ? 40 : 28 }}>
              <Switch on={!f.skip} onChange={(v) => run(() => eng.setFlightSkip(f.at, !v))} label="" title="Fix this jump" />
              <button type="button" onClick={() => run(() => eng.seekTick(f.at))} title="Go to the takeoff" style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'var(--warn)', whiteSpace: 'nowrap', fontSize: 12 }}>fr {f.from}-{f.to}</button>
              <span style={{ flex: 1, minWidth: 0, color: 'var(--muted)', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'right' }}
                title={`Gravity is off by ${f.before.toFixed(1)} m/s² before the fix, ${f.after.toFixed(1)} after. The fix moves the highest point ${f.apex >= 0 ? '+' : ''}${(f.apex * 100).toFixed(0)} cm`}>
                {f.skip ? 'Left as is' : fine(f) ? 'Looks right' : `${(f.move * 100).toFixed(0)} cm, ${f.turn.toFixed(0)}°`}
              </span>
            </div>
          ))}
          {st.flights.length > 0 && (<>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--muted)', margin: '8px 0' }} title="Frames to ease in and out of the fix">
              <span style={{ color: 'var(--text)' }}>Blend</span>
              <input type="number" min={0} max={15} value={st.blend} onChange={(e) => run(() => eng.setPhysicsFix({ blend: Number(e.target.value) }))} aria-label="Blend frames" style={{ ...field, width: 44 }} />
              <span style={{ fontSize: 11 }}>frames</span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 12px' }}>
              <Switch on={st.spin} onChange={(v) => run(() => eng.setPhysicsFix({ spin: v }))} label="Even spin" title="Same spin from takeoff to landing" />
              <Switch on={st.preview} onChange={(v) => run(() => eng.setPhysicsFix({ preview: v }))} label="Show fix" title="Green is a small fix, red is a big one" />
            </div>
          </>)}
        </Section>
      </>)}
    </Panel>
  );
}
