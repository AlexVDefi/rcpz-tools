import { useState, type CSSProperties } from 'react';
import type { CharacterEngine, ActorInfo } from '../render/character-engine';
import { Tool } from '../ui/Panel';
import { IcoCheck, IcoExport, IcoLink, IcoPlay, IcoX, Svg } from '../ui/icons';

const lbl: CSSProperties = { fontSize: 11, color: 'var(--muted)' };
const head: CSSProperties = { fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--muted)', marginTop: 12 };
const field: CSSProperties = { width: 58, height: 24, boxSizing: 'border-box', fontSize: 12, padding: '0 4px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)' };
const sel: CSSProperties = { flex: 1, minWidth: 0, height: 24, fontSize: 12, padding: '0 4px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)' };
const note: CSSProperties = { fontSize: 11, color: 'var(--muted)', marginTop: 6, lineHeight: 1.5 };
const warn: CSSProperties = { fontSize: 11, color: 'var(--warn)', marginTop: 6, lineHeight: 1.45 };
const btn = (primary: boolean): CSSProperties => ({ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, height: 28, padding: '0 10px', fontSize: 12, ...(primary ? {} : { background: 'var(--panel)', color: 'var(--text)', border: '1px solid var(--line)' }) });
const IcoSwap = () => <Svg><path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7" /></Svg>;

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
      <span style={lbl}>{unit}</span>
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
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
        <select value={role} onChange={(e) => setRole(e.target.value as 'holds' | 'held')} style={{ ...sel, flex: '0 0 auto' }} aria-label="Role">
          <option value="holds">Holds</option>
          <option value="held">Is held by</option>
        </select>
        <select value={pick?.id ?? ''} onChange={(e) => setPartner(e.target.value)} style={sel} aria-label="Partner">
          {others.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        <button disabled={!pick} onClick={() => { if (!pick) return; if (role === 'holds') eng.setPair(a.id, pick.id); else eng.setPair(pick.id, a.id); bump(); }}
          title="Link as a paired animation" style={btn(true)}><IcoLink size={13} />Pair</button>
      </div>
    );
  }

  const mine = p.holder === a.id || p.held === a.id;
  const g = p.game;
  return (<>
    <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 6 }}>
      <div style={{ flex: 1, minWidth: 0, fontSize: 12, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        <b>{p.holderName}</b> <span style={{ color: 'var(--muted)' }}>holds</span> <b>{p.heldName}</b>
      </div>
      <Tool onClick={() => { eng.swapPair(); bump(); }} title="Swap who holds whom"><IcoSwap /></Tool>
      <Tool onClick={() => { eng.clearPair(); bump(); }} title="Unpair"><IcoX size={15} /></Tool>
      <Tool onClick={onExport} title="Export both clips"><IcoExport /></Tool>
    </div>
    {mine && (<>
      <div style={head} title="Measured from the holder. Drag the held survivor to place it.">Placement</div>
      <NumRow label="Right" title="To the holder's right" value={p.right} step={0.05} unit="tiles" onChange={(v) => { eng.setPairOffset({ right: v }); bump(); }} />
      <NumRow label="Forward" title="Ahead of the holder" value={p.fwd} step={0.05} unit="tiles" onChange={(v) => { eng.setPairOffset({ fwd: v }); bump(); }} />
      <NumRow label="Turn" title="180 is face to face" value={p.yaw} step={5} unit="deg" onChange={(v) => { eng.setPairOffset({ yaw: v }); bump(); }} />
      <div style={head} title="Where the game puts the held survivor">In game</div>
      <NumRow label="Forward" title="Ahead of the holder, in game" value={g.forward} step={0.05} unit="tiles" onChange={(v) => { eng.setPairGame({ forward: v }); bump(); }} />
      <NumRow label="Side" title="To the holder's side, in game. Needs ProjectLifeZoid's grapple patch" value={g.side} step={0.05} unit="tiles" onChange={(v) => { eng.setPairGame({ side: v }); bump(); }} />
      <NumRow label="Turn" title="180 is face to face, in game" value={g.yaw} step={5} unit="deg" onChange={(v) => { eng.setPairGame({ yaw: v }); bump(); }} />
      {!g.exact && <div style={warn}>Side-on turns lose the forward offset in game</div>}
      {g.exact && Math.abs(g.side) > 0.001 && <div style={note}>Side needs ProjectLifeZoid's grapple patch</div>}
      {p.stretch != null && Math.abs(p.stretch - 1) > 0.02 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
          <span style={{ ...warn, marginTop: 0, flex: 1 }}>{p.heldName}'s clip plays at {Math.round(100 / p.stretch)}% speed in game</span>
          <button onClick={() => { eng.matchHeldLength(); bump(); }} title="Match the holder's length" style={btn(false)}>Match length</button>
        </div>
      )}
      <PairPhysics eng={eng} bump={bump} />
    </>)}
  </>);
}

function Slider({ label, title, value, onChange }: { label: string; title: string; value: number; onChange: (v: number) => void }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }} title={title}>
      <span style={{ ...lbl, width: 58 }}>{label}</span>
      <input type="range" aria-label={label} min={0} max={100} value={Math.round(value * 100)} onChange={(e) => onChange(Number(e.target.value) / 100)} style={{ flex: 1, minWidth: 0, accentColor: 'var(--accent)' }} />
      <span style={{ ...lbl, width: 26, textAlign: 'right' }}>{Math.round(value * 100)}</span>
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
        <div style={{ fontSize: 12, color: 'var(--text)' }}>{name}</div>
        <NumRow label="Weight" title="The lighter one gets pulled further" value={Math.round(s.mass)} step={1} unit="kg" onChange={(v) => run(() => eng.setPairPhysics({ [role]: { mass: v } }))} />
        <Slider label="Hold ground" title="How hard it stays where it was keyed" value={s.hold} onChange={(v) => run(() => eng.setPairPhysics({ [role]: { hold: v } }))} />
        <Slider label="Muscle" title="How hard the joints keep their keyed bend" value={s.muscle} onChange={(v) => run(() => eng.setPairPhysics({ [role]: { muscle: v } }))} />
      </div>
    );
  };
  return (
    <div style={{ borderTop: '1px solid var(--line)', marginTop: 12, paddingTop: 8 }}>
      <div style={{ ...head, marginTop: 0 }} title="To pull, key the holder further away than its arm reaches">Pull reaction</div>
      {who('holder', p.holderName)}
      {who('held', p.heldName)}
      <Slider label="Friction" title="How well the feet grip the floor" value={st.friction / 1.5} onChange={(v) => run(() => eng.setPairPhysics({ friction: v * 1.5 }))} />
      <div style={{ display: 'flex', gap: 4, marginTop: 8 }}>
        <button onClick={() => run(() => eng.simulatePairPhysics())} title="Show the reaction as a ghost" style={{ ...btn(!st.ran), flex: 1 }}><IcoPlay size={13} />Simulate</button>
        <button disabled={!st.ran} onClick={() => run(() => eng.applyPairPhysics())} title="Key the reaction into both clips" style={{ ...btn(st.ran), flex: 1 }}><IcoCheck size={13} />Apply</button>
        {(st.ran || st.stale) && <Tool onClick={() => run(() => eng.clearPairPhysics())} title="Hide the ghost"><IcoX size={15} /></Tool>}
      </div>
      {st.ran && st.moved && <div style={note}>{st.contacts ? `Moves ${p.holderName} up to ${(st.moved[0] * 100).toFixed(0)} cm, ${p.heldName} up to ${(st.moved[1] * 100).toFixed(0)} cm` : 'No hand or foot holds onto the other, so nothing reacts'}</div>}
      {st.stale && <div style={warn}>Settings changed, simulate again</div>}
    </div>
  );
}
