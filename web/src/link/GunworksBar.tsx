import { useState } from 'react';
import type { LinkJob } from './contract';
import type { LinkAck, LinkStatus } from './session';

export interface BarClip { animName: string; label: string; rel: string; status: 'todo' | 'wip' | 'done'; edited: boolean }

/** The Gunworks session strip: which gun, which steps, and the way back. */
export function GunworksBar({ job, status, ack, clips, current, busy, onPick, onSend, onEnd, onList }: {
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
