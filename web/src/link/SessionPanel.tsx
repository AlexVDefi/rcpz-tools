import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { EndDialog, IcoGun, LinkStateBadge, ResetForm, type BarClip, type EndChoice } from './GunworksBar';
import type { LinkState } from './contract';
import { IconBtn, Tool } from '../ui/Panel';
import { IcoCheck, IcoChevron, IcoExport, IcoLink, IcoReset, IcoSpread, IcoUndo, IcoX } from '../ui/icons';
import { bindLabel, getSettings } from '../settings';

/** What the last apply or join left at each pose, by clip name. */
export type PoseNotes = Record<string, { text: string; title: string; warn?: boolean }>;

const W = 284;
const OPEN_KEY = 'gw-pose-list';
const openRemembered = () => { try { return localStorage.getItem(OPEN_KEY) !== '0'; } catch { return true; } };

/** A pose's done mark: click to flip it. */
function DoneBox({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} aria-label={`${label} done`} title={on ? 'Mark not done' : 'Mark done'} onClick={onClick}
      style={{ all: 'unset', boxSizing: 'border-box', cursor: 'pointer', width: 18, height: 18, borderRadius: 5, display: 'grid', placeItems: 'center', flexShrink: 0, border: `1.5px solid ${on ? 'var(--text)' : 'var(--muted)'}`, background: on ? 'var(--text)' : 'transparent', color: 'var(--panel)' }}>
      {on && <IcoCheck size={12} />}
    </button>
  );
}

/** An icon tool whose panel opens beside the session panel, so it never pushes the list around. */
function Flyout({ icon, label, width, children }: { icon: ReactNode; label: string; width: number; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const btn = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect(), side = btn.current.closest('section')?.getBoundingClientRect() ?? r;
    setAt({ left: side.right + 8, top: Math.max(8, Math.min(r.top - 4, window.innerHeight - 120)) });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [open]);
  return (
    <>
      <button ref={btn} type="button" className="pz-tool" onClick={() => setOpen((v) => !v)} title={label} aria-label={label} aria-pressed={open} aria-expanded={open} style={{ width: 28, padding: 0 }}>{icon}</button>
      {open && at && createPortal(
        <div role="group" aria-label={label} style={{ position: 'fixed', left: at.left, top: at.top, zIndex: 40, width, maxHeight: `calc(100vh - ${at.top + 12}px)`, overflowY: 'auto', boxSizing: 'border-box', padding: 4, background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 8, boxShadow: '0 8px 24px var(--scrim)' }}>
          {children(() => setOpen(false))}
        </div>, document.body)}
    </>
  );
}

const rule = { borderBottom: '1px solid var(--line)', flexShrink: 0 } as const;

/** Everything about a Gunworks session in one panel: which gun, every pose or step, and the way back. */
export function SessionPanel({ title, from, link, lost, unsent, loaded, sending, clips, current, unit, top, bottom, busy, notes, undo, gun, onPick, onDone, onDoneNext, onApply, onJoin, onUndo, onReset, onMatch, onSend, onEnd }: {
  /** The session's name, and the Gunworks project it came from. */
  title: string; from: string;
  link: { state: LinkState; reason?: string };
  /** The Gunworks Studio tab that opened this is gone, so nothing can be sent. */
  lost: boolean;
  /** Work Gunworks has not got yet. */
  unsent: boolean;
  /** The gun and its steps are in the scene; until then there is nothing safe to send. */
  loaded: boolean;
  /** Set while baking and sending, as the words the send button shows. */
  sending: string | null;
  clips: BarClip[]; current: string | null; unit: 'animation' | 'step'; top: number; bottom: number; busy: string | null; notes: PoseNotes;
  /** What Undo would take back, when the last bulk change still can be. */
  undo: string | null;
  /** The gun setup panel, for a reload session. */
  gun?: ReactNode;
  onPick: (rel: string) => void; onDone: (names: string[], done: boolean) => void; onDoneNext: () => void; onApply: () => void;
  /** Reload sessions: choose which steps start where another ends. */
  onJoin?: () => void;
  onUndo: () => void;
  onReset: () => void;
  onMatch: (fromRel: string, blend: number) => void;
  onSend: () => void;
  onEnd: (choice?: EndChoice) => void;
}) {
  const [open, setOpen] = useState(openRemembered);
  const [filter, setFilter] = useState<'all' | 'todo' | 'check'>('all');
  const [ending, setEnding] = useState(false);
  const row = useRef<HTMLDivElement | null>(null);
  useEffect(() => { try { localStorage.setItem(OPEN_KEY, open ? '1' : '0'); } catch { /* per-viewer only */ } }, [open]);
  useEffect(() => { row.current?.scrollIntoView({ block: 'nearest' }); }, [current, open]);
  const done = clips.filter((c) => c.status === 'done').length;
  const here = clips.find((c) => current && c.rel.toLowerCase() === current.toLowerCase());
  const toCheck = clips.filter((c) => notes[c.animName]?.warn), view = filter === 'check' && !toCheck.length ? 'all' : filter;
  const shown = view === 'todo' ? clips.filter((c) => c.status !== 'done' || c === here) : view === 'check' ? clips.filter((c) => toCheck.includes(c) || c === here) : clips;
  const groups = [...new Set(shown.map((c) => c.group ?? ''))];
  const word = unit === 'animation' ? 'pose' : 'step';
  const k = getSettings().keys;
  const due = unsent || link.state === 'out' || link.state === 'attention';
  const canSend = !sending && !lost && loaded;
  return (
    <section aria-label={`Gunworks session: ${title}`} style={{ position: 'absolute', left: 12, top, width: W, maxHeight: `calc(100% - ${top + bottom}px)`, zIndex: 9, display: 'flex', flexDirection: 'column', background: 'var(--float)', border: '1px solid var(--line)', borderRadius: 8, overflow: 'hidden' }}>
      <header style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 4px 7px 11px', ...rule, borderBottom: open ? rule.borderBottom : 'none' }}>
        <span style={{ display: 'grid', color: 'var(--muted)', flexShrink: 0 }} title="From Gunworks Studio"><IcoGun size={15} /></span>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
          <span title={`${title}, from Gunworks Studio (${from})`} style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.25, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, fontSize: 11, color: 'var(--muted)', fontVariantNumeric: 'tabular-nums', lineHeight: 1.25 }}>
            <span style={{ whiteSpace: 'nowrap' }}>{done} of {clips.length} done</span>
            {link.state !== 'out' && <LinkStateBadge state={link.state} reason={link.reason} max={160} />}
          </span>
        </div>
        <IconBtn small title={open ? 'Fold' : 'Unfold'} onClick={() => setOpen((v) => !v)}><IcoChevron rot={open ? 180 : 0} /></IconBtn>
        <IconBtn small title="End the session (the scene stays open)" onClick={() => (unsent ? setEnding(true) : onEnd())}><IcoX size={12} /></IconBtn>
      </header>
      {open && (<>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, padding: '4px 6px', ...rule }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
            <Tool disabled={!!busy || !loaded} onClick={onApply} title={`Copy this ${word}'s edits to other ${word}s (${bindLabel(k.applyTo)})`}><IcoSpread size={14} />Copy edits</Tool>
            {onJoin && <Tool disabled={!!busy || !loaded} onClick={onJoin} title="Fix jumps between steps: stop the body snapping from one step to the next"><IcoLink size={14} />Fix jumps</Tool>}
            <span style={{ flex: 1 }} />
            <Flyout icon={<IcoReset size={14} />} label={`Reset this ${word}`} width={280}>
              {(close) => <ResetForm clips={clips} current={current} unit={word} onReset={onReset} onMatch={onMatch} onDone={close} />}
            </Flyout>
            {gun && <Flyout icon={<IcoGun size={15} />} label="Gun setup" width={300}>{() => <div style={{ padding: 6 }}>{gun}</div>}</Flyout>}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
            <Tool onClick={() => setFilter(view === 'todo' ? 'all' : 'todo')} title={view === 'todo' ? `Show done ${word}s` : `Hide done ${word}s`}>{view === 'todo' ? 'Show done' : 'Hide done'}</Tool>
            <span style={{ flex: 1 }} />
            {toCheck.length > 0 && <Tool onClick={() => setFilter(view === 'check' ? 'all' : 'check')} title={view === 'check' ? `Show every ${word}` : `List the ${word}s where a hand falls short`}>{view === 'check' ? `Show all ${clips.length}` : `${toCheck.length} fall short`}</Tool>}
            {undo && <Tool disabled={!!busy} onClick={onUndo} title={`Undo: ${undo}`}><IcoUndo size={14} />{undo.startsWith('fixed') ? 'Undo last fix' : 'Undo last copy'}</Tool>}
          </div>
        </div>
        <div className="pz-quiet" style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '4px 6px 8px' }}>
          {!loaded && <div style={{ padding: '6px 6px 2px', fontSize: 11.5, color: 'var(--muted)' }}>Loading the gun and its {word}s</div>}
          {groups.map((g) => {
            const rows = shown.filter((c) => (c.group ?? '') === g), all = rows.every((c) => c.status === 'done');
            return (
              <div key={g}>
                {groups.length > 1 && (
                  <div style={{ display: 'flex', alignItems: 'center', padding: '8px 4px 2px 6px' }}>
                    <span style={{ flex: 1, fontSize: 11, color: 'var(--muted)' }}>{g}</span>
                    <button type="button" className="pz-mini" title={all ? `Mark all ${g} not done` : `Mark all ${g} done`} aria-label={all ? `Reopen ${g}` : `Mark ${g} done`} onClick={() => onDone(rows.map((c) => c.animName), !all)} style={{ fontSize: 11, color: 'var(--muted)', padding: '2px 4px' }}>{all ? 'Unmark all' : 'Mark all done'}</button>
                  </div>
                )}
                {rows.map((c) => {
                  const on = c === here, note = notes[c.animName];
                  return (
                    <div key={c.rel} ref={on ? row : undefined} style={{ borderRadius: 6, background: on ? 'var(--raised)' : 'transparent' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 6px', minHeight: 30 }}>
                      <DoneBox on={c.status === 'done'} label={c.label} onClick={() => onDone([c.animName], c.status !== 'done')} />
                      <button type="button" onClick={() => onPick(c.rel)} title={`${c.animName}${c.edited ? ', edited here' : c.carried ? `, copied from another ${word}` : ''}${c.note ? `. ${c.note}` : ''}`} aria-current={on || undefined}
                        style={{ all: 'unset', cursor: 'pointer', flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 6, height: 30, fontSize: 12, color: on ? 'var(--text)' : c.status === 'done' ? 'var(--muted)' : 'var(--text)', fontWeight: on ? 600 : 400 }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.label}</span>
                      </button>
                      {note?.text ? <span title={note.title} style={{ fontSize: 11, color: note.warn ? 'var(--text)' : 'var(--muted)', fontWeight: note.warn ? 600 : 400, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{note.text}</span> : (c.edited || c.carried) && <span style={{ fontSize: 11, color: 'var(--muted)', whiteSpace: 'nowrap' }}>{c.edited ? 'edited' : 'copied'}</span>}
                    </div>
                    {on && c.note && <div style={{ padding: '0 8px 7px 32px', fontSize: 11, lineHeight: 1.45, color: 'var(--muted)' }}>{c.note}</div>}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </>)}
      <footer style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 8, borderTop: '1px solid var(--line)', background: 'var(--well)', flexShrink: 0 }}>
        {open && (
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="secondary" disabled={!here} onClick={() => here && onDone([here.animName], here.status !== 'done')} style={{ flex: 1, height: 30, fontSize: 12, padding: 0 }}>{here?.status === 'done' ? 'Not done' : 'Mark done'}</button>
            <button type="button" className="secondary" disabled={!here} onClick={onDoneNext} title={`Mark done and open the next one left (${bindLabel(k.doneNext)})`} style={{ flex: 1.5, height: 30, fontSize: 12, padding: 0 }}>Done and next</button>
          </div>
        )}
        <button type="button" className={due ? undefined : 'secondary'} disabled={!canSend} onClick={onSend}
          title={lost ? 'Gunworks Studio was closed' : !loaded ? 'Gun still loading' : 'Bake and send to Gunworks Studio'}
          style={{ height: 30, fontSize: 12, padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7 }}>
          <IcoExport size={14} />{sending ?? 'Send back to Gunworks'}
        </button>
      </footer>
      {ending && createPortal(<EndDialog unit={unit} canSend={canSend} onClose={() => setEnding(false)} onChoose={(c) => { setEnding(false); onEnd(c); }} />, document.body)}
    </section>
  );
}
