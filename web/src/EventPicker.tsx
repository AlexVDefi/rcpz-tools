import { useEffect, useMemo, useRef, useState } from 'react';
import { IconBtn } from './ui/Panel';
import { IcoChevron, IcoX } from './ui/icons';

export type EventSection = 'Gun' | 'Hands' | 'Magazines' | 'Rounds' | 'Moving parts' | 'Props' | 'Other parts';
/** One event that can be placed: what it acts on, what it does, and where that thing is listed. */
export type EventChoice = { thing: string; action: string; section: EventSection; noModel?: boolean };

const ORDER: EventSection[] = ['Gun', 'Hands', 'Magazines', 'Rounds', 'Moving parts', 'Props', 'Other parts'];
const RECENT: string[] = [];

/** Pick a thing, then what happens to it; added at the playhead. */
export function EventPicker({ choices, onPick, onClose }: { choices: EventChoice[]; onPick: (index: number) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Set<EventSection>>(() => new Set(ORDER.filter((s) => s !== 'Other parts')));
  const things = useMemo(() => {
    const m = new Map<string, { thing: string; section: EventSection; noModel: boolean; at: number[] }>();
    choices.forEach((c, i) => {
      const k = `${c.section}|${c.thing}`;
      const t = m.get(k) ?? { thing: c.thing, section: c.section, noModel: !!c.noModel, at: [] };
      t.at.push(i); m.set(k, t);
    });
    return [...m.values()];
  }, [choices]);
  const match = (t: (typeof things)[number]) => !q || `${t.thing} ${t.at.map((i) => choices[i].action).join(' ')}`.toLowerCase().includes(q.toLowerCase());
  const shown = things.filter(match);
  const [sel, setSel] = useState<string | null>(() => things.find((t) => t.section === 'Magazines')?.thing ?? things[0]?.thing ?? null);
  const current = shown.find((t) => t.thing === sel) ?? shown[0];
  const recent = RECENT.map((k) => choices.findIndex((c) => `${c.thing}|${c.action}` === k)).filter((i) => i >= 0).slice(0, 4);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => { search.current?.focus(); }, []);
  const pick = (i: number) => {
    const k = `${choices[i].thing}|${choices[i].action}`;
    const at = RECENT.indexOf(k); if (at >= 0) RECENT.splice(at, 1);
    RECENT.unshift(k); RECENT.length = Math.min(RECENT.length, 8);
    onPick(i);
  };
  const row = { all: 'unset', boxSizing: 'border-box', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6, width: '100%', minHeight: 28, padding: '4px 8px', borderRadius: 6, fontSize: 12 } as const;
  return (
    <div role="dialog" aria-label="Add an event" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}
      style={{ width: 'min(520px, 92vw)', display: 'flex', flexDirection: 'column', maxHeight: 'inherit' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '2px 2px 8px 6px' }}>
        <span style={{ fontSize: 13, fontWeight: 600, flex: 1 }}>Add an event here</span>
        <IconBtn small onClick={onClose} title="Close"><IcoX /></IconBtn>
      </div>
      <input ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search, like mag or bolt" aria-label="Search events"
        onKeyDown={(e) => { if (e.key === 'Enter' && current) pick(current.at[0]); }}
        style={{ height: 30, boxSizing: 'border-box', fontSize: 12, padding: '0 10px', margin: '0 2px 8px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)' }} />
      {!q && recent.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, padding: '0 2px 8px' }}>
          {recent.map((i) => (
            <button key={i} type="button" onClick={() => pick(i)} title="Used before"
              style={{ height: 26, padding: '0 9px', fontSize: 11, borderRadius: 999, border: '1px solid var(--line)', background: 'var(--raised)', color: 'var(--text)' }}>{choices[i].thing}: {choices[i].action}</button>
          ))}
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.1fr)', gap: 8, minHeight: 0, flex: 1, borderTop: '1px solid var(--line)', paddingTop: 6 }}>
        <div style={{ overflowY: 'auto', minHeight: 0, paddingRight: 2 }}>
          {!shown.length && <div style={{ padding: 10, fontSize: 12, color: 'var(--muted)' }}>Nothing matches</div>}
          {ORDER.map((s) => {
            const list = shown.filter((t) => t.section === s); if (!list.length) return null;
            const folded = !q && !open.has(s);
            return (
              <div key={s}>
                <button type="button" onClick={() => setOpen((o) => { const n = new Set(o); if (n.has(s)) n.delete(s); else n.add(s); return n; })} aria-expanded={!folded}
                  style={{ ...row, minHeight: 24, fontSize: 11, color: 'var(--muted)' }}>
                  <span style={{ flex: 1 }}>{s}</span><span>{list.length}</span><IcoChevron size={10} rot={folded ? -90 : 0} />
                </button>
                {!folded && list.map((t) => (
                  <button key={t.thing} type="button" onClick={() => setSel(t.thing)} onDoubleClick={() => pick(t.at[0])} aria-pressed={t === current}
                    style={{ ...row, background: t === current ? 'var(--raised)' : 'transparent', fontWeight: t === current ? 600 : 400 }} title={t.noModel ? 'No model to show in Survivor Studio' : t.thing}>
                    <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.thing}</span>
                    {t.noModel && <span style={{ fontSize: 10.5, color: 'var(--muted)', flexShrink: 0 }}>no model</span>}
                  </button>
                ))}
              </div>
            );
          })}
        </div>
        <div style={{ overflowY: 'auto', minHeight: 0, borderLeft: '1px solid var(--line)', paddingLeft: 8 }}>
          {current && (<>
            <div style={{ fontSize: 12, fontWeight: 600, padding: '4px 8px 6px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={current.thing}>{current.thing}</div>
            {current.noModel && <div style={{ fontSize: 11, color: 'var(--muted)', padding: '0 8px 6px' }}>No model here, so you won't see it. The game still will.</div>}
            {current.at.map((i) => (
              <button key={i} type="button" onClick={() => pick(i)} className="secondary"
                style={{ ...row, border: '1px solid var(--line)', marginBottom: 4, background: 'var(--panel)' }}>{choices[i].action}</button>
            ))}
          </>)}
        </div>
      </div>
    </div>
  );
}

/** Where an event's item belongs in the picker, and what its event does in plain words. */
export function eventChoice(m: { label: string; group: string; event: string; value: string }, role: string | undefined, noModel: boolean): EventChoice {
  const thing = m.group.replace(/ \(no model\)$/, '');
  const action = m.event === 'gwPartToHand' ? 'Take it off the gun, into the left hand'
    : m.event === 'gwPartToGun' ? 'Put it back on the gun'
      : m.event === 'gwSetProp' ? (m.value ? 'Hold it in the left hand' : 'Empty the left hand')
        : m.event === 'gwSetHandProp' ? (m.value ? 'Hold it in the right hand' : 'Empty the right hand')
          : m.label;
  if (m.event === 'changeWeaponSprite') return { thing: 'The gun', action: m.value === 'original' ? 'Close the action' : 'Open the action', section: 'Gun' };
  if (!m.value) return { thing: 'Empty a hand', action, section: 'Hands' };
  const n = thing.toLowerCase();
  const section: EventSection = role === 'magazine' || /magazine|\bmag\b|clip/.test(n) ? 'Magazines'
    : role === 'round' || /\d+(\.\d+)?x\d+|gauge|\bmm\b|round|shell|cartridge|bullet/.test(n) ? 'Rounds'
      : /bolt|slide|pump|charging|handle|lever|hammer|cylinder|underbarrel|breech|action|cock|ram ?rod/.test(n) ? 'Moving parts'
        : role === 'prop' ? 'Props'
          : 'Other parts';
  return { thing, action, section, noModel };
}
