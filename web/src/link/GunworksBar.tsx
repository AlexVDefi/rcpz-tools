import { useState, type ReactNode } from 'react';
import type { LinkJob } from './contract';
import type { LinkAck, LinkStatus } from './session';
import { IcoChevron, IcoExport, IcoList, IcoReset, IcoX } from '../ui/icons';

export interface BarClip { animName: string; label: string; rel: string; status: 'todo' | 'wip' | 'done'; edited: boolean }

export const IcoGun = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 11h13l3-3 2 2-3 3v3h-4l-2 3H7l-1-3H3z" />
  </svg>
);

const ib = (on = false) => ({ width: 28, height: 28, ...(on ? { borderColor: 'transparent', background: 'var(--accent-soft)', color: 'var(--accent-text)' } : {}) }) as const;
const field = { height: 28, boxSizing: 'border-box', fontSize: 12, padding: '0 6px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)' } as const;
const pop = {
  position: 'absolute', top: '100%', right: 0, marginTop: 6, zIndex: 40, background: 'var(--panel)',
  border: '1px solid var(--line)', borderRadius: 8, padding: 10, boxShadow: '0 8px 24px var(--scrim)',
} as const;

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
      <button className="iconbtn" onClick={() => setOpen((v) => !v)} title="Reset or match this step" aria-label="Reset or match this step" aria-pressed={open} style={ib(open)}><IcoReset size={14} /></button>
      {open && (
        <div style={{ ...pop, width: 250, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <button className="secondary" onClick={() => { onReset(); setOpen(false); }} title="Undo with Ctrl+Z"
            style={{ height: 28, padding: '0 10px', fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}><IcoReset size={13} />Reset {clips[here].label}</button>
          {others.length > 0 && pick && (
            <div style={row}>
              <select value={pick.rel} onChange={(e) => setFrom(e.target.value)} title="Start from the end of this step" style={{ ...field, flex: 1, minWidth: 0 }}>
                {others.map((c) => <option key={c.rel} value={c.rel}>{c.label}</option>)}
              </select>
              <input type="number" min={0} max={60} value={blend} title="Frames to blend back into this step"
                onChange={(e) => setBlend(Math.max(0, Math.min(60, Math.round(Number(e.target.value) || 0))))} style={{ ...field, width: 46 }} />
              <button onClick={() => { onMatch(pick.rel, blend); setOpen(false); }} title="Start this step from the end of the chosen one" style={{ height: 28, padding: '0 10px', fontSize: 12 }}>Match</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function GunMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ position: 'relative' }}>
      <button className="iconbtn" onClick={() => setOpen((v) => !v)} title="Gun setup: open model, shells and props" aria-label="Gun setup" aria-pressed={open}
        style={ib(open)}><IcoGun size={15} /></button>
      {open && <div style={{ ...pop, width: 300 }}>{children}</div>}
    </div>
  );
}

/** The Gunworks session strip: which gun, which steps, and the way back. */
export function GunworksBar({ job, status, ack, clips, current, busy, loaded, onPick, onSend, onEnd, onList, onReset, onMatch, gun }: {
  job: LinkJob;
  /** The gun and its steps are in the scene; until then there is nothing safe to send. */
  loaded: boolean;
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
  const unit = job.task === 'grip' ? 'animation' : 'step';
  if (folded) {
    return (
      <button className="secondary" onClick={() => setFolded(false)} title="Show the Gunworks session"
        style={{ position: 'absolute', top: 52, left: '50%', transform: 'translateX(-50%)', zIndex: 30, height: 28, padding: '0 10px', fontSize: 12, borderRadius: 999, display: 'flex', alignItems: 'center', gap: 6 }}>
        <IcoGun size={13} />{job.title}<IcoChevron size={11} />
      </button>
    );
  }
  const dot = (c: BarClip) => (c.status === 'done' ? 'var(--ok)' : c.edited || c.status === 'wip' ? 'var(--warn)' : 'var(--muted)');
  return (
    <div style={{
      position: 'absolute', top: 52, left: '50%', transform: 'translateX(-50%)', zIndex: 30,
      display: 'flex', alignItems: 'center', gap: 8, width: 'min(920px, calc(100% - 24px))', flexWrap: 'wrap',
      background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 8, padding: '6px 8px 6px 10px',
      boxShadow: '0 6px 24px var(--scrim)', fontSize: 12,
    }}>
      <span title={`Gunworks Studio, ${job.pack.name}`} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap' }}>
        <IcoGun />{job.title}
      </span>
      {onList ? (() => {
        const at = clips.findIndex((c) => current && current.toLowerCase() === c.rel.toLowerCase());
        const done = clips.filter((c) => c.status === 'done').length;
        const go = (d: number) => { const n = clips[(Math.max(0, at) + d + clips.length) % clips.length]; if (n) onPick(n.rel); };
        return (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button className="iconbtn" onClick={() => go(-1)} title="Previous animation" aria-label="Previous animation" style={ib()}><IcoChevron size={12} rot={90} /></button>
            <span style={{ fontWeight: 600, maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={at >= 0 ? clips[at].animName : ''}>{at >= 0 ? clips[at].label : 'Pick one'}</span>
            <button className="iconbtn" onClick={() => go(1)} title="Next animation" aria-label="Next animation" style={ib()}><IcoChevron size={12} rot={-90} /></button>
            <span style={{ color: 'var(--muted)', fontSize: 11, whiteSpace: 'nowrap' }} title={`${done} of ${clips.length} signed off`}>{done}/{clips.length}</span>
            <button className="iconbtn" onClick={onList} title="All animations" aria-label="All animations" style={ib()}><IcoList size={14} /></button>
          </div>
        );
      })() : (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {clips.map((c) => (
            <button key={c.rel} className="secondary" onClick={() => onPick(c.rel)} title={c.animName} aria-current={current && current.toLowerCase() === c.rel.toLowerCase() ? true : undefined}
              style={{
                display: 'flex', alignItems: 'center', gap: 6, height: 24, padding: '0 8px', fontSize: 12,
                ...(current && current.toLowerCase() === c.rel.toLowerCase() ? { background: 'var(--raised)', borderColor: 'var(--muted)' } : {}),
              }}>
              <span style={{ width: 7, height: 7, borderRadius: 999, background: dot(c) }} />
              {c.label}
            </button>
          ))}
        </div>
      )}
      <span style={{ flex: 1 }} />
      <StepMenu clips={clips} current={current} onReset={onReset} onMatch={onMatch} />
      {gun && <GunMenu>{gun}</GunMenu>}
      {lost || ack ? (
        <span style={{ color: lost || ack?.problem ? 'var(--danger)' : 'var(--muted)', fontSize: 11, maxWidth: 220 }}
          title={lost ? 'The Gunworks Studio tab that opened this session is gone. Open the session again from Gunworks.' : undefined}>
          {lost ? 'Gunworks closed' : ack!.problem ?? `${ack!.applied} ${unit}${ack!.applied === 1 ? '' : 's'} sent`}
        </span>
      ) : null}
      <button disabled={!!busy || lost || !loaded} onClick={onSend} style={{ height: 28, padding: '0 12px 0 10px', fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}
        title={lost ? 'Gunworks Studio was closed' : !loaded ? 'The gun and its steps have not loaded' : `Bake these ${unit}s and hand them to Gunworks Studio`}>
        <IcoExport size={14} />{busy ?? 'Send back'}
      </button>
      <button className="iconbtn" onClick={() => setFolded(true)} title="Fold the bar away" aria-label="Fold the bar away" style={ib()}><IcoChevron size={12} rot={180} /></button>
      <button className="iconbtn" onClick={onEnd} title="End the session; the scene stays open here" aria-label="End the session" style={ib()}><IcoX size={12} /></button>
    </div>
  );
}
