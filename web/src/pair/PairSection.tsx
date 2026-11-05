import { useState, type CSSProperties } from 'react';
import type { CharacterEngine, ActorInfo } from '../render/character-engine';

const lbl: CSSProperties = { fontSize: 11, color: 'var(--muted)' };
const field: CSSProperties = { width: 58, fontSize: 11, padding: '2px 4px', borderRadius: 5, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)' };
const sel: CSSProperties = { flex: 1, minWidth: 0, fontSize: 11, padding: '3px 4px', borderRadius: 5, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)' };
const note: CSSProperties = { fontSize: 10, color: 'var(--muted)', marginTop: 6, lineHeight: 1.5 };
const warn: CSSProperties = { fontSize: 10.5, color: 'var(--warn)', marginTop: 6, lineHeight: 1.45 };
const btn = (accent = false): CSSProperties => ({ padding: '4px 9px', fontSize: 11, borderRadius: 6, cursor: 'pointer', border: `1px solid ${accent ? 'var(--accent)' : 'var(--line)'}`, background: accent ? 'var(--accent)' : 'var(--panel)', color: accent ? '#fff' : 'var(--text)' });

type Props = {
  eng: CharacterEngine;
  a: ActorInfo;
  actors: ActorInfo[];
  bump: () => void;
  onExport: () => void;
};

function NumRow({ label, title, value, step, unit, onChange }: { label: string; title: string; value: number; step: number; unit: string; onChange: (v: number) => void }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }} title={title}>
      <span style={{ ...lbl, width: 58 }}>{label}</span>
      <input type="number" step={step} value={Number(value.toFixed(3))} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(v); }} style={field} />
      <span style={{ fontSize: 10, color: 'var(--muted)' }}>{unit}</span>
    </div>
  );
}

export function PairSection({ eng, a, actors, bump, onExport }: Props) {
  const p = eng.pairState();
  const others = actors.filter((x) => x.id !== a.id && !x.animal);
  const [partner, setPartner] = useState('');
  const [role, setRole] = useState<'holds' | 'held'>('holds');
  const pick = others.find((x) => x.id === partner) ?? others[0];

  if (a.animal) return <div style={note}>Animals can't be paired</div>;

  if (!p) {
    if (!others.length) return <div style={note}>Add a second survivor first</div>;
    return (<>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 7 }}>
        <select value={role} onChange={(e) => setRole(e.target.value as 'holds' | 'held')} style={{ ...sel, flex: '0 0 auto' }}>
          <option value="holds">holds</option>
          <option value="held">is held by</option>
        </select>
        <select value={pick?.id ?? ''} onChange={(e) => setPartner(e.target.value)} style={sel}>
          {others.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
      </div>
      <button className="secondary" disabled={!pick} onClick={() => { if (!pick) return; if (role === 'holds') eng.setPair(a.id, pick.id); else eng.setPair(pick.id, a.id); bump(); }}
        title="Link as a paired animation" style={{ ...btn(true), width: '100%', marginTop: 6 }}>Pair</button>
    </>);
  }

  const mine = p.holder === a.id || p.held === a.id;
  const g = p.game;
  return (<>
    <div style={{ fontSize: 11.5, color: 'var(--text)', marginTop: 7 }}>
      <b>{p.holderName}</b> <span style={{ color: 'var(--muted)' }}>holds</span> <b>{p.heldName}</b>
    </div>
    <div style={{ display: 'flex', gap: 5, marginTop: 6, flexWrap: 'wrap' }}>
      <button className="secondary" onClick={() => { eng.swapPair(); bump(); }} title="Swap who holds whom" style={btn()}>swap roles</button>
      <button className="secondary" onClick={() => { eng.clearPair(); bump(); }} title="Unlink them" style={btn()}>unpair</button>
      <button className="secondary" onClick={onExport} title="Export both clips" style={btn(true)}>export pair</button>
    </div>
    {mine && (<>
      <div style={{ ...lbl, marginTop: 10 }}>Placement (holder's frame)</div>
      <NumRow label="Right" title="To the holder's right" value={p.right} step={0.05} unit="tiles" onChange={(v) => { eng.setPairOffset({ right: v }); bump(); }} />
      <NumRow label="Forward" title="Ahead of the holder" value={p.fwd} step={0.05} unit="tiles" onChange={(v) => { eng.setPairOffset({ fwd: v }); bump(); }} />
      <NumRow label="Turn" title="180 = face to face" value={p.yaw} step={5} unit="deg" onChange={(v) => { eng.setPairOffset({ yaw: v }); bump(); }} />
      <div style={{ ...lbl, marginTop: 10 }}>In game (GrappleOffsets)</div>
      <NumRow label="forward" title="m_GrappleOffsetForward" value={g.forward} step={0.05} unit="tiles" onChange={(v) => { eng.setPairGame({ forward: v }); bump(); }} />
      <NumRow label="side" title="PLZ side offset" value={g.side} step={0.05} unit="tiles" onChange={(v) => { eng.setPairGame({ side: v }); bump(); }} />
      <NumRow label="yaw" title="m_GrappleOffsetYaw" value={g.yaw} step={5} unit="deg" onChange={(v) => { eng.setPairGame({ yaw: v }); bump(); }} />
      {!g.exact && <div style={warn}>Side-on turns lose the forward offset in game</div>}
      {g.exact && Math.abs(g.side) > 0.001 && <div style={note}>Side needs the PLZ grapple patch</div>}
      {p.stretch != null && Math.abs(p.stretch - 1) > 0.02 && (<>
        <div style={warn}>{p.heldName}'s clip plays at {Math.round(100 / p.stretch)}% speed in game</div>
        <button className="secondary" onClick={() => { eng.matchHeldLength(); bump(); }} title="Match the holder's length" style={{ ...btn(), marginTop: 5 }}>match held length</button>
      </>)}
      <div style={note}>Drag the held survivor to place it</div>
      <PairPhysics eng={eng} bump={bump} />
    </>)}
  </>);
}

function Slider({ label, title, value, onChange }: { label: string; title: string; value: number; onChange: (v: number) => void }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }} title={title}>
      <span style={{ ...lbl, width: 58 }}>{label}</span>
      <input type="range" min={0} max={100} value={Math.round(value * 100)} onChange={(e) => onChange(Number(e.target.value) / 100)} style={{ flex: 1, minWidth: 0, accentColor: 'var(--accent)' }} />
      <span style={{ fontSize: 10, color: 'var(--muted)', width: 26, textAlign: 'right' }}>{Math.round(value * 100)}</span>
    </div>
  );
}

function PairPhysics({ eng, bump }: { eng: CharacterEngine; bump: () => void }) {
  const st = eng.pairPhysics(), p = eng.pairState();
  if (!st || !p) return null;
  const run = (fn: () => void) => { fn(); bump(); };
  const who = (role: 'holder' | 'held', name: string) => {
    const s = st[role];
    return (
      <div style={{ marginTop: 8 }}>
        <div style={{ fontSize: 11, color: 'var(--text)' }}>{name}</div>
        <NumRow label="Weight" title="Lighter gets yanked further" value={Math.round(s.mass)} step={1} unit="kg" onChange={(v) => run(() => eng.setPairPhysics({ [role]: { mass: v } }))} />
        <Slider label="Hold ground" title="How hard it keeps to where it was keyed" value={s.hold} onChange={(v) => run(() => eng.setPairPhysics({ [role]: { hold: v } }))} />
        <Slider label="Muscle" title="How hard the joints keep their keyed bend" value={s.muscle} onChange={(v) => run(() => eng.setPairPhysics({ [role]: { muscle: v } }))} />
      </div>
    );
  };
  return (
    <div style={{ borderTop: '1px solid var(--line)', marginTop: 10, paddingTop: 8 }}>
      <div style={{ ...lbl, color: 'var(--text)' }}>Physics</div>
      {who('holder', p.holderName)}
      {who('held', p.heldName)}
      <Slider label="Friction" title="How well the feet grip the floor" value={st.friction / 1.5} onChange={(v) => run(() => eng.setPairPhysics({ friction: v * 1.5 }))} />
      <div style={{ display: 'flex', gap: 5, marginTop: 8 }}>
        <button className="secondary" onClick={() => run(() => eng.simulatePairPhysics())} title="Show the reaction as a ghost" style={{ ...btn(!st.ran), flex: 1 }}>Simulate</button>
        <button className="secondary" disabled={!st.ran} onClick={() => run(() => eng.applyPairPhysics())} title="Key the reaction into both clips" style={{ ...btn(st.ran), flex: 1, opacity: st.ran ? 1 : 0.5 }}>Apply</button>
        {(st.ran || st.stale) && <button className="secondary" onClick={() => run(() => eng.clearPairPhysics())} title="Hide the ghost" style={btn()}>clear</button>}
      </div>
      {st.ran && st.moved && <div style={note}>{st.contacts ? `Moves ${p.holderName} up to ${(st.moved[0] * 100).toFixed(0)} cm, ${p.heldName} up to ${(st.moved[1] * 100).toFixed(0)} cm` : 'No hand or foot holds onto the other, so nothing reacts'}</div>}
      {st.stale && <div style={warn}>Changed since: simulate again</div>}
      <div style={note}>To pull, key the holder further away than its arm reaches</div>
    </div>
  );
}
