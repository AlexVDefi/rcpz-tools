import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { LINK_STATE_ICON, linkStateText, type LinkJob, type LinkState } from './contract';
import { IcoChevron, IcoExport, IcoList, IcoReset, IcoX } from '../ui/icons';
import { Dialog } from '../ui/Dialog';

export interface BarClip { animName: string; label: string; rel: string; status: 'todo' | 'wip' | 'done'; edited: boolean }

const TONE: Record<LinkState, string> = { out: 'var(--accent-text)', unsent: 'var(--warn)', sent: 'var(--muted)', applied: 'var(--ok)', attention: 'var(--danger)' };

/** A job's state as an icon and the words both apps use for it. */
export function LinkStateBadge({ state, reason, max = 260 }: { state: LinkState; reason?: string; max?: number }) {
  return (
    <span role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: TONE[state], maxWidth: max, minWidth: 0 }} title={linkStateText(state, reason)}>
      <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
        <path d={LINK_STATE_ICON[state]} />
      </svg>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{linkStateText(state, reason)}</span>
    </span>
  );
}

export type EndChoice = 'send' | 'keep' | 'discard';

/** Ending with work Gunworks has not got yet asks what should happen to it. */
function EndDialog({ unit, canSend, onChoose, onClose }: { unit: string; canSend: boolean; onChoose: (c: EndChoice) => void; onClose: () => void }) {
  const btn = { height: 30, padding: '0 12px', fontSize: 12.5 } as const;
  return (
    <Dialog onClose={onClose} labelledBy="gw-end-title" style={{ width: 'min(420px, 94vw)', padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <span id="gw-end-title" style={{ fontSize: 15, fontWeight: 600 }}>End the Gunworks session?</span>
      <span style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.5 }}>Some {unit}s have changes Gunworks Studio doesn't have yet.</span>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
        <button className="secondary" style={btn} onClick={() => onChoose('discard')}>Discard changes</button>
        <button className="secondary" style={btn} onClick={() => onChoose('keep')}>Keep for later</button>
        <button autoFocus style={btn} disabled={!canSend} onClick={() => onChoose('send')}>Send back first</button>
      </div>
    </Dialog>
  );
}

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
      <button className="iconbtn" onClick={() => setOpen((v) => !v)} title="Gun setup: open-action model, shells and props" aria-label="Gun setup" aria-pressed={open}
        style={ib(open)}><IcoGun size={15} /></button>
      {open && <div style={{ ...pop, width: 300 }}>{children}</div>}
    </div>
  );
}

/** The Gunworks session strip: which gun, which steps, and the way back. */
export function GunworksBar({ job, link, lost, unsent, clips, current, busy, loaded, onPick, onSend, onEnd, onList, onReset, onMatch, gun }: {
  job: LinkJob;
  link: { state: LinkState; reason?: string };
  /** The Gunworks Studio tab that opened this is gone, so nothing can be sent. */
  lost: boolean;
  /** Work Gunworks has not got yet. */
  unsent: boolean;
  /** The gun and its steps are in the scene; until then there is nothing safe to send. */
  loaded: boolean;
  clips: BarClip[];
  current: string | null;
  busy: string | null;
  onPick: (rel: string) => void;
  onSend: () => void;
  onEnd: (choice?: EndChoice) => void;
  /** For a long set: show its whole list instead of a chip per clip. */
  onList?: () => void;
  onReset: () => void;
  onMatch: (fromRel: string, blend: number) => void;
  /** The gun setup panel, for a reload session. */
  gun?: ReactNode;
}) {
  const [folded, setFolded] = useState(false);
  const [ending, setEnding] = useState(false);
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
      <LinkStateBadge state={link.state} reason={link.reason} />
      <button disabled={!!busy || lost || !loaded} onClick={onSend} style={{ height: 28, padding: '0 12px 0 10px', fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}
        title={lost ? 'Gunworks Studio was closed' : !loaded ? "The gun and its steps haven't loaded yet" : `Bake these ${unit}s and hand them to Gunworks Studio`}>
        <IcoExport size={14} />{busy ?? 'Send back'}
      </button>
      <button className="iconbtn" onClick={() => setFolded(true)} title="Fold the bar away" aria-label="Fold the bar away" style={ib()}><IcoChevron size={12} rot={180} /></button>
      <button className="iconbtn" onClick={() => (unsent ? setEnding(true) : onEnd())} title="End the session (the scene stays open here)" aria-label="End the session" style={ib()}><IcoX size={12} /></button>
      {ending && createPortal(<EndDialog unit={unit} canSend={!lost && loaded && !busy} onClose={() => setEnding(false)} onChoose={(c) => { setEnding(false); onEnd(c); }} />, document.body)}
    </div>
  );
}
