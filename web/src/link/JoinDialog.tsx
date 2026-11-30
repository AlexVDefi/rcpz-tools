import { useState } from 'react';
import { Dialog } from '../ui/Dialog';
import { IconBtn, ScrubField, Tool } from '../ui/Panel';
import { IcoX } from '../ui/icons';

export type JoinStep = { rel: string; label: string };
export type JoinPair = { from: string; to: string };

const COLS = '16px minmax(0, 1fr) minmax(0, 1fr) 84px';

/** Steps whose first pose doesn't match where the step before them ends. Big gaps start unticked: they are usually an alternative, not the next step. */
export function JoinDialog({ steps, gap, onClose, onRun }: { steps: JoinStep[]; gap: (from: string, to: string) => number; onClose: () => void; onRun: (pairs: JoinPair[], blend: number) => void }) {
  const [rows, setRows] = useState(() => steps.slice(1).map((s, i) => { const g = gap(steps[i].rel, s.rel); return { to: s.rel, from: steps[i].rel, on: g > 0.003 && g < 0.15 && !/aim/i.test(s.label) }; }));
  const [blend, setBlend] = useState(6);
  const set = (to: string, v: Partial<(typeof rows)[number]>) => setRows((r) => r.map((x) => (x.to === to ? { ...x, ...v } : x)));
  const picked = rows.filter((r) => r.on);
  return (
    <Dialog onClose={onClose} labelledBy="join-title" zIndex={450} style={{ width: 560, maxWidth: '94vw', maxHeight: '84vh', display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', alignItems: 'center', padding: '14px 14px 10px 18px', borderBottom: '1px solid var(--line)' }}>
        <span id="join-title" style={{ fontWeight: 600, fontSize: 14, flex: 1 }}>Fix jumps between steps</span>
        <IconBtn small onClick={onClose} title="Close"><IcoX /></IconBtn>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '12px 18px' }}>
        <div style={{ fontSize: 12, marginBottom: 14, lineHeight: 1.45 }}>If a step starts in a different pose than the last one ended, the body snaps. This moves the start of each ticked step to match.</div>
        <div style={{ display: 'grid', gridTemplateColumns: COLS, gap: 10, fontSize: 11, color: 'var(--muted)', paddingBottom: 4, borderBottom: '1px solid var(--line)' }}>
          <span /><span>Step</span><span>Plays after</span><span style={{ textAlign: 'right' }}>Jump</span>
        </div>
        {rows.map((r) => {
          const g = gap(r.from, r.to) * 100, label = steps.find((s) => s.rel === r.to)!.label;
          return (
            <div key={r.to} style={{ display: 'grid', gridTemplateColumns: COLS, alignItems: 'center', gap: 10, minHeight: 38, fontSize: 12 }}>
              <input type="checkbox" aria-label={`Fix the jump into ${label}`} checked={r.on} onChange={(e) => set(r.to, { on: e.target.checked })} style={{ margin: 0, accentColor: 'var(--accent)' }} />
              <span style={{ minWidth: 0, padding: '4px 0' }} title={label}><span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 }}>{label}</span>{g >= 15 && <span style={{ display: 'block', fontSize: 11, color: 'var(--muted)' }}>Tick only if it plays next</span>}</span>
              <select aria-label={`Step that plays before ${label}`} value={r.from} onChange={(e) => set(r.to, { from: e.target.value })}
                style={{ height: 28, fontSize: 12, padding: '0 6px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)', minWidth: 0 }}>
                {steps.filter((s) => s.rel !== r.to).map((s) => <option key={s.rel} value={s.rel}>{s.label}</option>)}
              </select>
              <span title="Furthest the hands, feet or head move" style={{ textAlign: 'right', color: g < 0.3 ? 'var(--muted)' : 'var(--text)', fontVariantNumeric: 'tabular-nums' }}>{g < 0.3 ? 'None' : `${g.toFixed(1)} cm`}</span>
            </div>
          );
        })}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px 10px 18px', borderTop: '1px solid var(--line)' }}>
        <span style={{ fontSize: 12 }}>Smooth over</span>
        <div style={{ width: 104 }}><ScrubField axis="" title="30 frames is 1 second" value={blend} step={0.1} wheelStep={0.5} min={0} max={60} unit="frames" onChange={(v) => setBlend(Math.round(v))} /></div>
        <span style={{ fontSize: 12, color: 'var(--muted)' }}>{(blend / 30).toFixed(1)} seconds</span>
        <span style={{ flex: 1 }} />
        <button className="secondary" onClick={onClose} style={{ height: 30, padding: '0 12px', fontSize: 12, borderRadius: 6 }}>Cancel</button>
        <Tool primary disabled={!picked.length} title="Fix the ticked jumps" onClick={() => onRun(picked.map(({ from, to }) => ({ from, to })), blend)}>Fix {picked.length} jump{picked.length === 1 ? '' : 's'}</Tool>
      </div>
    </Dialog>
  );
}
