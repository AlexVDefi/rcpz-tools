import { useEffect, useRef, useState } from 'react';
import type { BarClip } from './GunworksBar';
import { IconBtn, Tool } from '../ui/Panel';
import { IcoCheck, IcoChevron, IcoLink, IcoSpread, IcoUndo } from '../ui/icons';
import { bindLabel, getSettings } from '../settings';

/** What the last apply or join left at each pose, by clip name. */
export type PoseNotes = Record<string, { text: string; title: string; warn?: boolean }>;

const W = 284;
const wide = { height: 30, padding: '0 10px', fontSize: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7 } as const;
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

/** Every pose or step of a Gunworks session: where you are, what is done, and the next one. */
export function SessionPanel({ clips, current, unit, top, bottom, busy, notes, undo, onPick, onDone, onDoneNext, onApply, onJoin, onUndo }: {
  clips: BarClip[]; current: string | null; unit: 'animation' | 'step'; top: number; bottom: number; busy: string | null; notes: PoseNotes;
  /** What Undo would take back, when the last bulk change still can be. */
  undo: string | null;
  onPick: (rel: string) => void; onDone: (names: string[], done: boolean) => void; onDoneNext: () => void; onApply: () => void;
  /** Reload sessions: choose which steps start where another ends. */
  onJoin?: () => void;
  onUndo: () => void;
}) {
  const [open, setOpen] = useState(openRemembered);
  const [filter, setFilter] = useState<'all' | 'todo' | 'check'>('all');
  const row = useRef<HTMLDivElement | null>(null);
  useEffect(() => { try { localStorage.setItem(OPEN_KEY, open ? '1' : '0'); } catch { /* per-viewer only */ } }, [open]);
  useEffect(() => { row.current?.scrollIntoView({ block: 'nearest' }); }, [current, open]);
  const done = clips.filter((c) => c.status === 'done').length;
  const here = clips.find((c) => current && c.rel.toLowerCase() === current.toLowerCase());
  const toCheck = clips.filter((c) => notes[c.animName]?.warn), view = filter === 'check' && !toCheck.length ? 'all' : filter;
  const shown = view === 'todo' ? clips.filter((c) => c.status !== 'done' || c === here) : view === 'check' ? clips.filter((c) => toCheck.includes(c) || c === here) : clips;
  const groups = [...new Set(shown.map((c) => c.group ?? ''))];
  const title = unit === 'animation' ? 'Poses' : 'Steps', word = unit === 'animation' ? 'pose' : 'step';
  const k = getSettings().keys;
  return (
    <section aria-label={title} style={{ position: 'absolute', left: 12, top, width: W, maxHeight: open ? `calc(100% - ${top + bottom}px)` : undefined, zIndex: 9, display: 'flex', flexDirection: 'column', background: 'var(--float)', border: '1px solid var(--line)', borderRadius: 8, overflow: 'hidden' }}>
      <header style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 6px 7px 12px', borderBottom: open ? '1px solid var(--line)' : 'none', flexShrink: 0 }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>{title}</span>
        <span style={{ flex: 1, fontSize: 11, color: 'var(--muted)', fontVariantNumeric: 'tabular-nums' }}>{done} of {clips.length} done</span>
        <IconBtn small title={open ? 'Fold' : 'Unfold'} onClick={() => setOpen((v) => !v)}><IcoChevron rot={open ? 180 : 0} /></IconBtn>
      </header>
      {open && (<>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 8, borderBottom: '1px solid var(--line)', flexShrink: 0 }}>
          <button type="button" className="secondary" disabled={!!busy} onClick={onApply} style={wide} title={`Copy this ${word}'s edits (${bindLabel(k.applyTo)})`}><IcoSpread size={14} />Copy edits to other {word}s</button>
          {onJoin && <button type="button" className="secondary" disabled={!!busy} onClick={onJoin} style={wide} title="Stop the body snapping between steps"><IcoLink size={14} />Fix jumps between steps</button>}
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <Tool onClick={() => setFilter(view === 'todo' ? 'all' : 'todo')} title={view === 'todo' ? `Show done ${word}s` : `Hide done ${word}s`}>{view === 'todo' ? 'Show done' : 'Hide done'}</Tool>
            <span style={{ flex: 1 }} />
            {toCheck.length > 0 && <Tool onClick={() => setFilter(view === 'check' ? 'all' : 'check')} title={view === 'check' ? `Show every ${word}` : `List the ${word}s where a hand falls short`}>{view === 'check' ? `Show all ${clips.length}` : `${toCheck.length} fall short`}</Tool>}
            {undo && <Tool disabled={!!busy} onClick={onUndo} title={`Undo: ${undo}`}><IcoUndo size={14} />{undo.startsWith('fixed') ? 'Undo last fix' : 'Undo last copy'}</Tool>}
          </div>
        </div>
        <div className="pz-quiet" style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '4px 6px 8px' }}>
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
      <footer style={{ display: 'flex', gap: 6, padding: 8, borderTop: '1px solid var(--line)', background: 'var(--well)', flexShrink: 0 }}>
        <button type="button" className="secondary" disabled={!here} onClick={() => here && onDone([here.animName], here.status !== 'done')} style={{ flex: 1, height: 30, fontSize: 12, padding: 0 }}>{here?.status === 'done' ? 'Not done' : 'Mark done'}</button>
        <button type="button" disabled={!here} onClick={onDoneNext} title={`Mark done and open the next one left (${bindLabel(k.doneNext)})`} style={{ flex: 1.5, height: 30, fontSize: 12, padding: 0 }}>Done and next</button>
      </footer>
    </section>
  );
}
