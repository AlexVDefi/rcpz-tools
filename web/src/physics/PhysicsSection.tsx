import type { CharacterEngine } from '../render/character-engine';
import { Line, Panel, Row, ScrubField, Switch, Tool, useMobileUI } from '../ui/Panel';
import { IcoEye, IcoReset, IcoUser, IcoUsers, Svg } from '../ui/icons';

const note = { fontSize: 11, color: 'var(--muted)', lineHeight: 1.5 } as const;
const IcoJump = ({ size = 14 }: { size?: number }) => <Svg size={size}><path d="M4 20c3-9 13-9 16 0" /><circle cx={12} cy={6} r={2} /></Svg>;

export function PhysicsPanel({ eng, editing, bump, onClose }: { eng: CharacterEngine; editing: boolean; bump: () => void; onClose: () => void }) {
  const on = eng.physicsViewOn();
  const st = on ? eng.physicsPanel() : null;
  const m = useMobileUI();
  const run = (fn: () => void) => { fn(); bump(); };
  const fine = (f: { move: number; turn: number }) => f.move < 0.01 && f.turn < 3;
  const live = st ? st.flights.filter((f) => !f.skip && !fine(f)) : [];
  const held = st ? st.supports.filter((s) => s.on).map((s) => s.label).join(', ') || 'Nothing' : '';
  return (
    <Panel id="physics" title="Physics" onClose={onClose} width={300}
      footer={st && (
        <button disabled={!live.length || !editing} onClick={() => run(() => eng.applyPhysicsFix())} style={{ width: '100%', height: m ? 40 : 28, padding: '0 12px', fontSize: 12 }}
          title={!editing ? 'Open the pose editor first' : live.length ? 'Key into the clip' : 'Nothing to fix'}>
          {editing ? `Apply fix${live.length ? ` (${live.length})` : ''}` : 'Open Pose to apply'}
        </button>
      )}>
      <Row id="phys-view" icon={<IcoEye size={14} />} name="Show on body" state={on ? 'On' : 'Off'} on={on}
        action={<Switch on={on} onChange={(v) => run(() => eng.setPhysicsView(v))} label="" title="Center of mass, path, spin and supports" />} />
      {!st ? (
        on && <div style={note}>Play or pick a clip</div>
      ) : (<>
        <Row id="phys-weight" icon={<IcoUser size={14} />} name="Weight" state={`${Math.round(st.mass)} kg${st.massTyped ? '' : ', from body type'}`}
          action={st.massTyped ? <Tool onClick={() => run(() => eng.setPhysicsMass(null))} title="Estimate from the body type"><IcoReset /></Tool> : undefined}>
          <ScrubField axis="Weight" value={st.mass} step={0.5} wheelStep={1} unit="kg" min={1} max={400} onChange={(v) => run(() => eng.setPhysicsMass(Math.round(v)))} />
        </Row>
        <Row id="phys-supports" icon={<IcoUsers size={14} />} name="Holds the body up" state={held} defaultOpen>
          <div style={{ display: 'flex', gap: 4 }}>
            {st.supports.map((s) => (
              <button key={s.id} type="button" className={`pz-tool${m ? ' pz-mobile' : ''}`} aria-pressed={s.on} onClick={() => run(() => eng.toggleSupport(s.id))}
                title={s.forced ? 'Set by you. Click for automatic' : `${s.on ? 'Holding here' : 'Not holding here'}. Click to change for this stretch`}
                style={{ flex: 1, ...(s.forced ? { border: '1px dashed var(--accent-text)' } : {}) }}>
                {s.label}
              </button>
            ))}
          </div>
        </Row>
        <Row id="phys-flight" icon={<IcoJump />} name="In the air" state={!st.flights.length ? 'Never' : live.length ? `${live.length} to fix` : `${st.flights.length}, all fine`} defaultOpen>
          {st.flights.map((f) => (
            <div key={f.at} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, height: m ? 40 : 28 }}>
              <Switch on={!f.skip} onChange={(v) => run(() => eng.setFlightSkip(f.at, !v))} label="" title="Fix this jump" />
              <button type="button" onClick={() => run(() => eng.seekTick(f.at))} title="Go to the takeoff" style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'var(--text)', whiteSpace: 'nowrap', fontSize: 12 }}>fr {f.from}-{f.to}</button>
              <span style={{ flex: 1, minWidth: 0, color: 'var(--muted)', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'right' }}
                title={`Gravity off by ${f.before.toFixed(1)} m/s² before, ${f.after.toFixed(1)} after. Peak moves ${f.apex >= 0 ? '+' : ''}${(f.apex * 100).toFixed(0)} cm`}>
                {f.skip ? 'Left as is' : fine(f) ? 'Looks right' : `${(f.move * 100).toFixed(0)} cm, ${f.turn.toFixed(0)}°`}
              </span>
            </div>
          ))}
          {st.flights.length > 0 && (<>
            <Line title="Ease in and out of the fix">
              <div style={{ width: 120 }}><ScrubField axis="Blend" value={st.blend} step={0.2} wheelStep={1} unit="fr" min={0} max={15} onChange={(v) => run(() => eng.setPhysicsFix({ blend: Math.round(v) }))} /></div>
            </Line>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 12px' }}>
              <Switch on={st.spin} onChange={(v) => run(() => eng.setPhysicsFix({ spin: v }))} label="Even spin" title="Same spin from takeoff to landing" />
              <Switch on={st.preview} onChange={(v) => run(() => eng.setPhysicsFix({ preview: v }))} label="Show fix" title="Green is small, red is big" />
            </div>
          </>)}
        </Row>
      </>)}
    </Panel>
  );
}
