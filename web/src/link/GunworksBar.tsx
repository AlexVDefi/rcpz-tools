import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { LINK_STATE_ICON, linkStateText, type LinkJob, type LinkState } from './contract';
import { IcoCheck, IcoChevron, IcoExport, IcoList, IcoReset, IcoX } from '../ui/icons';
import { Dialog } from '../ui/Dialog';

export interface BarClip { animName: string; label: string; rel: string; status: 'todo' | 'wip' | 'done'; edited: boolean; group?: string; carried?: boolean; note?: string }

const TONE: Record<LinkState, string> = { out: 'var(--muted)', unsent: 'var(--muted)', sent: 'var(--muted)', applied: 'var(--muted)', attention: 'var(--danger)' };

/** A job's state as an icon and the words both apps use for it. */
export function LinkStateBadge({ state, reason, max = 260, iconOnly = false }: { state: LinkState; reason?: string; max?: number; iconOnly?: boolean }) {
  return (
    <span role="status" aria-label={iconOnly ? linkStateText(state, reason) : undefined} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: TONE[state], maxWidth: max, minWidth: 0 }} title={linkStateText(state, reason)}>
      <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
        <path d={LINK_STATE_ICON[state]} />
      </svg>
      {!iconOnly && <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{linkStateText(state, reason)}</span>}
    </span>
  );
}

export type EndChoice = 'send' | 'keep' | 'discard';

/** Ending with work Gunworks has not got yet asks what should happen to it. */
export function EndDialog({ unit, canSend, onChoose, onClose }: { unit: string; canSend: boolean; onChoose: (c: EndChoice) => void; onClose: () => void }) {
  const btn = { height: 30, padding: '0 12px', fontSize: 12.5 } as const;
  return (
    <Dialog onClose={onClose} labelledBy="gw-end-title" style={{ width: 'min(420px, 94vw)', padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <span id="gw-end-title" style={{ fontSize: 15, fontWeight: 600 }}>End the Gunworks session?</span>
      <span style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.5 }}>Some {unit}s have unsent changes.</span>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
        <button className="secondary" style={btn} onClick={() => onChoose('discard')}>Discard</button>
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

const ib = { width: 28, padding: 0 } as const;
const field = { height: 28, boxSizing: 'border-box', fontSize: 12, padding: '0 6px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)' } as const;
const pop = {
  position: 'absolute', top: '100%', right: 0, marginTop: 6, zIndex: 40, background: 'var(--panel)',
  border: '1px solid var(--line)', borderRadius: 8, padding: 10, boxShadow: '0 8px 24px var(--scrim)',
} as const;

/** Reset the current step, or make it start where another one ends. */
export function ResetForm({ clips, current, unit, onReset, onMatch, onDone }: { clips: BarClip[]; current: string | null; unit: string; onReset: () => void; onMatch: (fromRel: string, blend: number) => void; onDone: () => void }) {
  const here = clips.findIndex((c) => current && current.toLowerCase() === c.rel.toLowerCase());
  const others = clips.filter((_, i) => i !== here);
  const [from, setFrom] = useState('');
  const [blend, setBlend] = useState(6);
  const pick = others.find((c) => c.rel === from) ?? others[Math.max(0, here - 1)] ?? others[0];
  if (here < 0) return <span style={{ padding: '6px 8px', fontSize: 12, color: 'var(--muted)' }}>Open a {unit} first.</span>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <button className="pz-tool" onClick={() => { onReset(); onDone(); }} title="Undo with Ctrl+Z"
        style={{ justifyContent: 'flex-start', gap: 8, padding: '0 8px', fontSize: 12, fontWeight: 500, color: 'var(--text)' }}><IcoReset size={13} />Reset {clips[here].label}</button>
      {others.length > 0 && pick && (<>
        <span aria-hidden="true" style={{ height: 1, margin: '3px 4px', background: 'rgba(255,255,255,.08)' }} />
        <span style={{ padding: '2px 8px 0', fontSize: 11, color: 'var(--muted)' }}>Start where another {unit} ends</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 4px 4px 8px' }}>
          <select value={pick.rel} onChange={(e) => setFrom(e.target.value)} aria-label={`${unit} to start from`} style={{ ...field, flex: 1, minWidth: 0 }}>
            {others.map((c) => <option key={c.rel} value={c.rel}>{c.label}</option>)}
          </select>
          <input type="number" min={0} max={60} value={blend} title="Blend frames" aria-label="Blend frames"
            onChange={(e) => setBlend(Math.max(0, Math.min(60, Math.round(Number(e.target.value) || 0))))} style={{ ...field, width: 46 }} />
          <button className="pz-tool pz-primary" onClick={() => { onMatch(pick.rel, blend); onDone(); }} title="Start where the chosen one ends" style={{ fontSize: 12 }}>Set</button>
        </div>
      </>)}
    </div>
  );
}

function StepMenu({ clips, current, unit, onReset, onMatch }: { clips: BarClip[]; current: string | null; unit: string; onReset: () => void; onMatch: (fromRel: string, blend: number) => void }) {
  const [open, setOpen] = useState(false);
  if (!clips.some((c) => current && current.toLowerCase() === c.rel.toLowerCase())) return null;
  return (
    <div style={{ position: 'relative' }}>
      <button className="pz-tool" onClick={() => setOpen((v) => !v)} title={`Reset this ${unit}`} aria-label={`Reset this ${unit}`} aria-pressed={open} style={ib}><IcoReset size={14} /></button>
      {open && (
        <div style={{ ...pop, width: 280, padding: 4 }}>
          <ResetForm clips={clips} current={current} unit={unit} onReset={onReset} onMatch={onMatch} onDone={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}

function GunMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ position: 'relative' }}>
      <button className="pz-tool" onClick={() => setOpen((v) => !v)} title="Gun setup" aria-label="Gun setup" aria-pressed={open}
        style={ib}><IcoGun size={15} /></button>
      {open && <div style={{ ...pop, width: 300 }}>{children}</div>}
    </div>
  );
}

/** The current step with arrows either side; the name opens every step, each with its progress dot. */
function StepNav({ clips, current, onPick, onList, unit, narrow }: { clips: BarClip[]; current: string | null; onPick: (rel: string) => void; onList?: () => void; unit: string; narrow: boolean }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  const at = clips.findIndex((c) => current && current.toLowerCase() === c.rel.toLowerCase());
  const done = clips.filter((c) => c.status === 'done').length;
  const go = (d: number) => { const n = clips[(Math.max(0, at) + d + clips.length) % clips.length]; if (n) onPick(n.rel); };
  const cap = unit === 'animation' ? 'Animation' : 'Step';
  return (
    <div ref={wrap} style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 0, minWidth: 0 }}>
      <button className="pz-tool" onClick={() => go(-1)} title={`Previous ${unit}`} aria-label={`Previous ${unit}`} style={{ ...ib, width: 24 }}><IcoChevron size={12} rot={90} /></button>
      <button className="pz-tool" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-haspopup="listbox" title={at >= 0 ? clips[at].animName : `Pick a ${unit}`}
        style={{ minWidth: 0, maxWidth: narrow ? 150 : 260, padding: '0 8px', gap: 7, fontSize: 12, color: 'var(--text)', background: open ? 'var(--raised)' : undefined }}>
        {at >= 0 && <Mark clip={clips[at]} />}
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{at >= 0 ? clips[at].label : `Pick a ${unit}`}</span>
        <span style={{ color: 'var(--muted)', fontWeight: 500 }} title={`${done} of ${clips.length} done`}>{done}/{clips.length}{narrow ? '' : ' done'}</span>
        <span style={{ color: 'var(--muted)', display: 'grid' }}><IcoChevron size={10} /></span>
      </button>
      <button className="pz-tool" onClick={() => go(1)} title={`Next ${unit}`} aria-label={`Next ${unit}`} style={{ ...ib, width: 24 }}><IcoChevron size={12} rot={-90} /></button>
      {open && (
        <div role="listbox" aria-label={`${cap}s`} style={{ ...pop, left: 0, right: 'auto', width: 260, maxHeight: 340, overflowY: 'auto', padding: 4, display: 'flex', flexDirection: 'column', gap: 1 }}>
          {clips.map((c, i) => (
            <button key={c.rel} role="option" aria-selected={i === at} onClick={() => { onPick(c.rel); setOpen(false); }} title={c.animName}
              style={{ all: 'unset', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', borderRadius: 6, fontSize: 12, background: i === at ? 'var(--raised)' : 'transparent' }}>
              <Mark clip={c} />
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.label}</span>
              <span style={{ fontSize: 10.5, color: 'var(--muted)' }}>{c.status === 'done' ? 'Done' : c.edited || c.status === 'wip' ? 'Edited' : ''}</span>
            </button>
          ))}
          {onList && (<>
            <span aria-hidden="true" style={{ height: 1, margin: '3px 4px', background: 'rgba(255,255,255,.08)' }} />
            <button onClick={() => { onList(); setOpen(false); }} className="pz-tool"
              style={{ justifyContent: 'flex-start', gap: 8, padding: '0 8px', fontSize: 12, fontWeight: 500, borderRadius: 6 }}><IcoList size={12} />Open in the library</button>
          </>)}
        </div>
      )}
    </div>
  );
}

/** Done is a tick, edited a filled dot, untouched an empty ring. */
function Mark({ clip }: { clip: BarClip }) {
  if (clip.status === 'done') return <span aria-hidden="true" style={{ display: 'grid', width: 10, flexShrink: 0, color: 'var(--text)' }}><IcoCheck size={11} /></span>;
  const edited = clip.edited || clip.status === 'wip';
  return <span aria-hidden="true" style={{ width: 7, height: 7, margin: '0 1.5px', borderRadius: 999, flexShrink: 0, boxSizing: 'border-box', background: edited ? 'var(--text)' : 'transparent', border: edited ? 0 : '1.5px solid var(--muted)' }} />;
}

const sep = <span aria-hidden="true" style={{ width: 1, height: 16, margin: '0 4px', background: 'rgba(255,255,255,.1)', flexShrink: 0 }} />;

/** The Gunworks session: which gun, which step, and the way back. Docks in the app header, or as a toolbar row on the stage. */
export function GunworksBar({ job, link, lost, unsent, clips, current, busy, loaded, onPick, onSend, onEnd, onList, onReset, onMatch, gun, variant = 'strip' }: {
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
  /** 'header' sits in the app header's free middle; 'strip' is a toolbar row across the top of the stage. */
  variant?: 'header' | 'strip';
}) {
  const [ending, setEnding] = useState(false);
  const [width, setWidth] = useState(1000);
  const box = useRef<HTMLDivElement | null>(null);
  const header = variant === 'header';
  useEffect(() => {
    const el = header ? box.current?.parentElement : box.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [header]);
  const unit = job.task === 'grip' ? 'animation' : 'step';
  const narrow = width < 640;
  const due = unsent || link.state === 'out' || link.state === 'attention';
  return (
    <div ref={box} role="toolbar" aria-label="Gunworks session" style={header ? {
      display: 'flex', alignItems: 'center', gap: 2, maxWidth: 820, minWidth: 0, height: 32, boxSizing: 'border-box',
      padding: 2, borderRadius: 9, background: 'var(--well)', fontSize: 12,
    } : {
      display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap', flexShrink: 0, minWidth: 0,
      padding: '4px 6px', borderBottom: '1px solid var(--line)', background: 'var(--panel)', fontSize: 12,
    }}>
      <span title={`${job.title}, from Gunworks Studio (${job.pack.name})`} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 4px 0 8px', color: 'var(--muted)', fontSize: 11.5, fontWeight: 600, whiteSpace: 'nowrap', flexShrink: 0 }}>
        <IcoGun size={14} />{!narrow && (header ? 'Gunworks' : job.title)}
      </span>
      {sep}
      <StepNav clips={clips} current={current} onPick={onPick} onList={onList} unit={unit} narrow={narrow} />
      {header ? sep : <span style={{ flex: 1 }} />}
      <StepMenu clips={clips} current={current} unit={unit === 'animation' ? 'pose' : unit} onReset={onReset} onMatch={onMatch} />
      {gun && <GunMenu>{gun}</GunMenu>}
      {sep}
      <span style={{ padding: '0 6px', display: 'flex', justifyContent: 'flex-end', minWidth: narrow ? 0 : 168 }}><LinkStateBadge state={link.state} reason={link.reason} max={170} iconOnly={narrow} /></span>
      <button className={due ? 'pz-tool pz-primary' : 'pz-tool'} disabled={!!busy || lost || !loaded} onClick={onSend} style={{ fontSize: 12, padding: '0 11px 0 9px', gap: 6 }}
        title={lost ? 'Gunworks Studio was closed' : !loaded ? 'Gun still loading' : 'Bake and send to Gunworks Studio'}>
        <IcoExport size={13} />{busy ?? 'Send back'}
      </button>
      <button className="pz-tool" onClick={() => (unsent ? setEnding(true) : onEnd())} title="End session (scene stays open)" aria-label="End the session" style={ib}><IcoX size={12} /></button>
      {ending && createPortal(<EndDialog unit={unit} canSend={!lost && loaded && !busy} onClose={() => setEnding(false)} onChoose={(c) => { setEnding(false); onEnd(c); }} />, document.body)}
    </div>
  );
}
