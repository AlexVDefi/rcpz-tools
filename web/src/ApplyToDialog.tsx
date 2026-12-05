import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { CarryOptions, CharacterEngine } from './render/character-engine';
import { Dialog } from './ui/Dialog';
import { Chip, IconBtn, ScrubField, Tool } from './ui/Panel';
import { IcoCheck, IcoX } from './ui/icons';

export type ApplyTarget = { rel: string; name: string; label: string; group: string; done: boolean; carried: boolean };
export type ApplyRun = { ids: string[]; time: 'hold' | 'timeline'; rels: string[]; opts: CarryOptions };
export type PoseUnit = 'pose' | 'step' | 'animation';

const head: CSSProperties = { fontSize: 12, fontWeight: 600, color: 'var(--text)', margin: '18px 0 6px' };
const OPT_KEY = 'pz-apply-to';
const DEFAULTS: CarryOptions = { left: 'spot', right: 'body', release: true, easeIn: 0, easeOut: 0 };
const remembered = (): CarryOptions => {
  try {
    const v = JSON.parse(localStorage.getItem(OPT_KEY) || '{}') as Partial<CarryOptions>;
    return { ...DEFAULTS, ...(v.left === 'shift' || v.left === 'body' ? { left: v.left } : {}), ...(v.right === 'gun' ? { right: 'gun' } : {}), release: v.release !== false };
  } catch { return DEFAULTS; }
};
export const plainPart = (label: string, id: string) => (id === 'Bip01_Prop1' ? 'Held item' : id === 'Bip01_Prop2' ? 'Left-hand item' : label.replace(/^R /, 'Right ').replace(/^L /, 'Left ').replace(/^./, (c) => c.toUpperCase()));
const listed = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** One question with its answers, each with a short example under it. */
function Ask<T extends string>({ title, value, onChange, options }: { title: string; value: T; onChange: (v: T) => void; options: { id: T; label: string; eg: string }[] }) {
  return (
    <fieldset style={{ border: 'none', margin: '20px 0 0', padding: 0, minWidth: 0 }}>
      <legend style={{ ...head, margin: 0, padding: '0 0 4px' }}>{title}</legend>
      {options.map((o) => (
        <label key={o.id} style={{ display: 'grid', gridTemplateColumns: '16px minmax(0, 1fr)', gap: '0 8px', alignItems: 'start', padding: '5px 0', cursor: 'pointer' }}>
          <input type="radio" name={title} checked={value === o.id} onChange={() => onChange(o.id)} style={{ margin: '2px 0 0', accentColor: 'var(--accent)' }} />
          <span style={{ fontSize: 12 }}>{o.label}<span style={{ display: 'block', fontSize: 11, color: 'var(--muted)', lineHeight: 1.35 }}>{o.eg}</span></span>
        </label>
      ))}
    </fieldset>
  );
}

/** Pick what to copy from this pose, how it should move in the others, and which others. */
export function ApplyToDialog({ engine, targets, unit, from, preset, initial, onClose, onRun, onKeep }: {
  engine: CharacterEngine; targets: ApplyTarget[]; unit: PoseUnit; from: string; preset?: string[];
  /** Targets to start ticked, instead of all of them. */
  initial?: string[];
  onClose: () => void; onRun: (r: ApplyRun) => void;
  /** Take the edit now and paste it later, onto whatever is picked then. */
  onKeep?: (r: Omit<ApplyRun, 'rels'>) => void;
}) {
  const items = useMemo(() => engine.carryables(), [engine]);
  const [ids, setIds] = useState<Set<string>>(() => { const p = items.filter((i) => preset?.includes(i.id)).map((i) => i.id); return new Set(p.length ? p : items.map((i) => i.id)); });
  const [opts, setOpts] = useState<CarryOptions>(remembered);
  const [time, setTime] = useState<'hold' | 'timeline'>('hold');
  const [sel, setSel] = useState<Set<string>>(() => new Set(initial?.length ? initial : targets.length <= 250 ? targets.map((t) => t.rel) : []));
  const anchor = useRef<string | null>(null);
  const [q, setQ] = useState('');
  const units = `${unit}s`, count = (n: number) => `${n} ${n === 1 ? unit : units}`;
  const picked = items.filter((i) => ids.has(i.id));
  const set = (o: Partial<CarryOptions>) => setOpts((v) => ({ ...v, ...o }));
  const toggle = (rels: string[], on: boolean) => setSel((s) => { const n = new Set(s); for (const r of rels) if (on) n.add(r); else n.delete(r); return n; });
  const match = targets.filter((t) => !q || `${t.label} ${t.name}`.toLowerCase().includes(q.toLowerCase()));
  const shown = match.slice(0, 300), hidden = match.length - shown.length;
  const groups = [...new Set(shown.map((t) => t.group))];
  const animated = picked.some((i) => i.animated), left = picked.some((i) => i.kind === 'hand'), right = picked.some((i) => i.id === 'Bip01_R_Hand');
  const gunMoves = right || picked.some((i) => i.id === 'Bip01_Prop1');
  const grip = left && opts.left !== 'body';
  const open = targets.filter((t) => !t.done);
  const tick = (rel: string, on: boolean, range: boolean) => {
    const order = shown.map((t) => t.rel), a = anchor.current ? order.indexOf(anchor.current) : -1, b = order.indexOf(rel);
    toggle(range && a >= 0 && b >= 0 ? order.slice(Math.min(a, b), Math.max(a, b) + 1) : [rel], on);
    anchor.current = rel;
  };
  const remember = () => { try { localStorage.setItem(OPT_KEY, JSON.stringify({ left: opts.left, right: opts.right, release: opts.release })); } catch { /* per-viewer only */ } };
  const run = () => {
    remember();
    onRun({ ids: [...ids], time: animated ? time : 'hold', rels: targets.filter((t) => sel.has(t.rel)).map((t) => t.rel), opts });
  };
  const keep = () => { remember(); onKeep?.({ ids: [...ids], time: animated ? time : 'hold', opts }); };
  const movers = picked.filter((i) => !(i.kind === 'hand' && grip)).map((i) => plainPart(i.label, i.id).toLowerCase());
  const says = [
    movers.length ? `move the ${listed(movers)} the same way` : '',
    grip ? (opts.left === 'spot' ? 'put the left hand on the same spot on the gun' : 'nudge the left hand grip by the same amount') : gunMoves && !left ? 'keep the left hand with the gun' : '',
  ].filter(Boolean);
  const summary = !picked.length ? 'Tick something to copy.' : !sel.size ? `Tick the ${units} to copy to.` : `In ${count(sel.size)}, this will ${says.join(' and ')}.`;
  const fade = (k: 'easeIn' | 'easeOut', axis: string, title: string) => <ScrubField axis={axis} title={title} value={opts[k]} step={0.1} wheelStep={0.5} min={0} max={30} unit="frames" onChange={(v) => set({ [k]: Math.round(v) })} />;
  const section = (title: string, body: ReactNode) => <div><div style={head}>{title}</div>{body}</div>;
  return (
    <Dialog onClose={onClose} labelledBy="apply-title" zIndex={450} style={{ width: 760, maxWidth: '94vw', height: 'min(680px, 90vh)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', padding: '14px 14px 10px 18px', borderBottom: '1px solid var(--line)' }}>
        <span id="apply-title" style={{ fontWeight: 600, fontSize: 14, flex: 1 }}>Copy your edits from {from} to other {units}</span>
        <IconBtn small onClick={onClose} title="Close"><IcoX /></IconBtn>
      </div>
      <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 340px) minmax(0, 1fr)' }}>
        <div style={{ padding: '0 18px 18px', overflowY: 'auto', borderRight: '1px solid var(--line)' }}>
          {section('What to copy', (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {items.map((i) => <Chip key={i.id} on={ids.has(i.id)} label={plainPart(i.label, i.id)} onChange={(on) => setIds((s) => { const n = new Set(s); if (on) n.add(i.id); else n.delete(i.id); return n; })} />)}
            </div>
          ))}
          {right && <Ask title="Right hand" value={opts.right} onChange={(v) => set({ right: v })} options={[
            { id: 'body', label: 'Move it the same way', eg: 'Best for most edits' },
            { id: 'gun', label: 'Follow where the gun points', eg: 'Best for sliding the gun forward or back' },
          ]} />}
          {left && <Ask title="Left hand" value={opts.left} onChange={(v) => set({ left: v })} options={[
            { id: 'spot', label: 'Hold the gun right here', eg: 'Best for a foregrip' },
            { id: 'shift', label: `Nudge each ${unit}'s own grip`, eg: `Best when ${units} grip in different places` },
            { id: 'body', label: 'Move it the same way', eg: "Best when it isn't holding the gun" },
          ]} />}
          {(grip || (gunMoves && !left)) && <Ask title="While reloading, shoving or vaulting" value={opts.release ? 'leave' : 'stay'} onChange={(v) => set({ release: v === 'leave' })} options={[
            { id: 'leave', label: 'Let the left hand move freely', eg: 'Best for most guns' },
            { id: 'stay', label: 'Keep the left hand on the gun', eg: 'Best if it should never let go' },
          ]} />}
          {animated && <Ask title="Your edit moves over time" value={time} onChange={setTime} options={[
            { id: 'hold', label: 'Copy this frame only', eg: 'Held from start to end' },
            { id: 'timeline', label: 'Copy the whole movement', eg: 'Stretched to fit each length' },
          ]} />}
          {unit !== 'pose' && section('Fade your edit in and out', (<>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
              {fade('easeIn', 'In', `Fade in over the first frames`)}
              {fade('easeOut', 'Out', `Fade out over the last frames`)}
            </div>
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>0 is off. 30 frames is 1 second.</div>
          </>))}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div style={{ padding: '0 14px' }}><div style={{ ...head, marginBottom: 8 }}>Copy to these {units}</div></div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 14px 10px', borderBottom: '1px solid var(--line)' }}>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label={`Search ${units}`} style={{ flex: 1, minWidth: 0, height: 28, boxSizing: 'border-box', fontSize: 12, padding: '0 8px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)' }} />
            <Tool title={`Tick every ${unit} shown`} onClick={() => toggle(shown.map((t) => t.rel), true)}>All</Tool>
            <Tool title="Untick all" onClick={() => setSel(new Set())}>None</Tool>
            {open.length > 0 && open.length < targets.length && <Tool title={`Tick ${units} not marked done`} onClick={() => setSel(new Set(open.map((t) => t.rel)))}>Not done</Tool>}
            <span style={{ fontSize: 11, color: 'var(--muted)', whiteSpace: 'nowrap' }} title="Shift-click ticks every one in between">Shift-click: range</span>
          </div>
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '4px 8px 10px' }}>
            {!match.length && <div style={{ padding: 12, fontSize: 12, color: 'var(--muted)' }}>No {units} match</div>}
            {groups.map((g) => {
              const rows = shown.filter((t) => t.group === g), all = rows.every((t) => sel.has(t.rel)), some = rows.some((t) => sel.has(t.rel));
              return (
                <div key={g}>
                  {groups.length > 1 && (
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 600, padding: '10px 8px 4px', cursor: 'pointer' }}>
                      <input type="checkbox" checked={all} ref={(el) => { if (el) el.indeterminate = some && !all; }} onChange={() => toggle(rows.map((t) => t.rel), !all)} style={{ margin: 0, accentColor: 'var(--accent)' }} />{g}
                    </label>
                  )}
                  {rows.map((t) => (
                    <label key={t.rel} title={t.name} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: groups.length > 1 ? '4px 8px 4px 28px' : '4px 8px', borderRadius: 6, fontSize: 12, cursor: 'pointer' }}>
                      <input type="checkbox" checked={sel.has(t.rel)} onChange={() => undefined} onClick={(e) => tick(t.rel, e.currentTarget.checked, e.shiftKey)} style={{ margin: 0, accentColor: 'var(--accent)' }} />
                      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.label}</span>
                      {t.carried && <span style={{ fontSize: 11, color: 'var(--muted)' }}>copied before</span>}
                      {t.done && <span title="Marked done" style={{ display: 'grid', color: 'var(--muted)' }}><IcoCheck size={12} /></span>}
                    </label>
                  ))}
                </div>
              );
            })}
            {hidden > 0 && <div style={{ padding: '8px', fontSize: 11, color: 'var(--muted)' }}>{hidden} more. Search to narrow.</div>}
          </div>
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px 10px 18px', borderTop: '1px solid var(--line)' }}>
        <div aria-live="polite" style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 1.4 }}>{summary}<span style={{ display: 'block', fontSize: 11, color: 'var(--muted)' }}>It won't undo changes you made there.</span></div>
        <button className="secondary" onClick={onClose} style={{ height: 30, padding: '0 12px', fontSize: 12, borderRadius: 6 }}>Cancel</button>
        {onKeep && <button className="secondary" disabled={!picked.length} onClick={keep} title={`Copy now and paste onto other ${units} later`} style={{ height: 30, padding: '0 12px', fontSize: 12, borderRadius: 6 }}>Paste later</button>}
        <Tool primary disabled={!picked.length || !sel.size} title={`Copy to ${count(sel.size)}`} onClick={run}>Copy to {count(sel.size)}</Tool>
      </div>
    </Dialog>
  );
}
