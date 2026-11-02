import { useState, type ReactNode } from 'react';
import type { LinkJob } from './contract';
import type { LinkAck, LinkStatus } from './session';

export interface BarClip { animName: string; label: string; rel: string; status: 'todo' | 'wip' | 'done'; edited: boolean }

/** The Gunworks session strip: which gun, which steps, and the way back. */
function StepMenu({ clips, current, onReset, onMatch }: { clips: BarClip[]; current: string | null; onReset: () => void; onMatch: (fromRel: string, blend: number) => void }) {
  const [open, setOpen] = useState(false);
  const here = clips.findIndex((c) => current && current.toLowerCase() === c.rel.toLowerCase());
  const others = clips.filter((_, i) => i !== here);
  const [from, setFrom] = useState('');
  const [blend, setBlend] = useState(6);
  const pick = others.find((c) => c.rel === from) ?? others[Math.max(0, here - 1)] ?? others[0];
  if (here < 0) return null;
  const row = { display: 'flex', alignItems: 'center', gap: 6 } as const;
  return (
    <div style={{ position: 'relative' }}>
      <button className="secondary" onClick={() => setOpen((v) => !v)} title="Reset or match this step" style={{ padding: '4px 9px', fontSize: 12 }}>Step ▾</button>
      {open && (
        <div style={{ position: 'absolute', top: '100%', right: 0, marginTop: 6, zIndex: 40, width: 260, display: 'flex', flexDirection: 'column', gap: 8, background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 8, padding: 10, boxShadow: '0 8px 24px #000a' }}>
          <button className="secondary" onClick={() => { onReset(); setOpen(false); }} title="Undo with Ctrl+Z" style={{ padding: '5px 9px', fontSize: 12 }}>Reset {clips[here].label} to default</button>
          {others.length > 0 && pick && (<>
            <span style={{ fontSize: 11, color: 'var(--muted)' }}>Start from the end of</span>
            <div style={row}>
              <select value={pick.rel} onChange={(e) => setFrom(e.target.value)} style={{ flex: 1, minWidth: 0, fontSize: 12, padding: '3px 4px' }}>
                {others.map((c) => <option key={c.rel} value={c.rel}>{c.label}</option>)}
              </select>
            </div>
            <div style={row}>
              <span style={{ fontSize: 11, color: 'var(--muted)' }} title="Frames to blend back into this step">Blend</span>
              <input type="number" min={0} max={60} value={blend} onChange={(e) => setBlend(Math.max(0, Math.min(60, Math.round(Number(e.target.value) || 0))))} style={{ width: 48, fontSize: 12, padding: '2px 4px' }} />
              <span style={{ fontSize: 11, color: 'var(--muted)' }}>frames</span>
              <span style={{ flex: 1 }} />
              <button onClick={() => { onMatch(pick.rel, blend); setOpen(false); }} style={{ padding: '4px 10px', fontSize: 12 }}>Match</button>
            </div>
          </>)}
        </div>
      )}
    </div>
  );
}

function GunMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ position: 'relative' }}>
      <button className="secondary" onClick={() => setOpen((v) => !v)} title="Open model, shells and props" style={{ padding: '4px 9px', fontSize: 12 }}>Gun ▾</button>
      {open && (
        <div style={{ position: 'absolute', top: '100%', right: 0, marginTop: 6, zIndex: 40, width: 300, background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 8, padding: 10, boxShadow: '0 8px 24px #000a' }}>
          {children}
        </div>
      )}
    </div>
  );
}

export function GunworksBar({ job, status, ack, clips, current, busy, onPick, onSend, onEnd, onList, onReset, onMatch, gun }: {
  job: LinkJob;
  status: LinkStatus;
  ack: LinkAck | null;
  clips: BarClip[];
  current: string | null;
  busy: string | null;
  onPick: (rel: string) => void;
  onSend: () => void;
  onEnd: () => void;
  /** For a long set: show its whole list instead of a chip per clip. */
  onList?: () => void;
  onReset: () => void;
  onMatch: (fromRel: string, blend: number) => void;
  /** The gun setup panel, for a reload session. */
  gun?: ReactNode;
}) {
  const lost = status === 'closed';
  const [folded, setFolded] = useState(false);
  if (folded) {
    return (
      <button className="secondary" onClick={() => setFolded(false)} title="Show the Gunworks session"
        style={{ position: 'absolute', top: 52, left: '50%', transform: 'translateX(-50%)', zIndex: 30, padding: '4px 12px', fontSize: 12, borderRadius: 14 }}>
        Gunworks · {job.title} ▾
      </button>
    );
  }
  const dot = (c: BarClip) => (c.status === 'done' ? '#5fd38a' : c.edited || c.status === 'wip' ? '#e8b64c' : 'var(--muted)');
  return (
    <div style={{
      position: 'absolute', top: 52, left: '50%', transform: 'translateX(-50%)', zIndex: 30,
      display: 'flex', alignItems: 'center', gap: 10, width: 'min(920px, calc(100% - 24px))', flexWrap: 'wrap',
      background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, padding: '7px 10px',
      boxShadow: '0 6px 24px #0008', fontSize: 12.5,
    }}>
      <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.25, minWidth: 0 }}>
        <span style={{ fontSize: 9.5, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--muted)' }}>Gunworks · {job.pack.name}</span>
        <span style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{job.title}</span>
      </div>
      {onList ? (() => {
        const at = clips.findIndex((c) => current && current.toLowerCase() === c.rel.toLowerCase());
        const done = clips.filter((c) => c.status === 'done').length;
        const go = (d: number) => { const n = clips[(Math.max(0, at) + d + clips.length) % clips.length]; if (n) onPick(n.rel); };
        return (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ color: 'var(--muted)', whiteSpace: 'nowrap' }}>{done} of {clips.length} done</span>
            <button className="secondary" onClick={() => go(-1)} title="Previous animation" style={{ padding: '4px 8px', fontSize: 12 }}>◀</button>
            <span style={{ fontWeight: 600, maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={at >= 0 ? clips[at].animName : ''}>{at >= 0 ? clips[at].label : 'Pick one'}</span>
            <button className="secondary" onClick={() => go(1)} title="Next animation" style={{ padding: '4px 8px', fontSize: 12 }}>▶</button>
            <button className="secondary" onClick={onList} style={{ padding: '4px 9px', fontSize: 12 }}>All animations</button>
          </div>
        );
      })() : (
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
        {clips.map((c) => (
          <button key={c.rel} className="secondary" onClick={() => onPick(c.rel)} title={c.animName}
            style={{
              display: 'flex', alignItems: 'center', gap: 6, padding: '4px 9px', fontSize: 12,
              outline: current && current.toLowerCase() === c.rel.toLowerCase() ? '2px solid var(--accent)' : undefined,
            }}>
            <span style={{ width: 7, height: 7, borderRadius: 4, background: dot(c) }} />
            {c.label}
          </button>
        ))}
      </div>
      )}
      <StepMenu clips={clips} current={current} onReset={onReset} onMatch={onMatch} />
      {gun && <GunMenu>{gun}</GunMenu>}

      <button disabled={!!busy || lost} onClick={onSend} style={{ padding: '5px 12px', fontSize: 12.5 }}
        title={lost ? 'The Gunworks Studio tab that opened this session is gone. Open the session again from Gunworks.' : 'Bake these steps and hand them to Gunworks Studio'}>
        {busy ?? 'Send back to Gunworks'}
      </button>
      <span style={{ color: lost ? 'var(--danger, #e66)' : 'var(--muted)', fontSize: 11.5, maxWidth: 260 }}>
        {lost ? 'Gunworks Studio was closed.' : ack ? (ack.problem ?? `Gunworks took ${ack.applied} ${job.task === 'grip' ? 'animation' : 'step'}${ack.applied === 1 ? '' : 's'}.`) : null}
      </span>
      <button className="secondary" onClick={onEnd} title="Leave the session; the scene stays open here" style={{ padding: '4px 8px', fontSize: 11.5 }}>Done</button>
      <button className="secondary" onClick={() => setFolded(true)} title="Fold the bar away" style={{ padding: '4px 8px', fontSize: 11.5 }}>▴</button>
    </div>
  );
}
