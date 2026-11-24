import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { LinkModelPick, LinkPalm } from './contract';
import { IcoHandOpen, IcoPlus, IcoSearch, IcoX } from '../ui/icons';
import { Dialog } from '../ui/Dialog';

export interface ModelChoice { key: string; name: string; module: string; mesh: string; texture?: string; scale: number; pack: boolean; attachments?: Record<string, { offset: number[]; rotate: number[]; scale?: number }> }
export type GwPick = LinkModelPick & { held: string };
export interface GwPropSetup { fullType: string; label: string; model: GwPick }
export interface GwSetup { open?: GwPick | null; props: GwPropSetup[]; palm?: Record<string, LinkPalm> }
export interface FixedProp { fullType: string; label: string; role: string }

const muted = { fontSize: 11, color: 'var(--muted)' } as const;
const small = { height: 24, padding: '0 8px', fontSize: 12, borderRadius: 6 } as const;
const ib = { width: 26, height: 26 } as const;
const ibOn = { ...ib, borderColor: 'transparent', background: 'var(--accent-soft)', color: 'var(--accent-text)' } as const;
const field = { boxSizing: 'border-box', height: 28, fontSize: 12, padding: '0 8px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)' } as const;

function ModelPicker({ models, title, onPick, onClose }: { models: ModelChoice[]; title: string; onPick: (m: ModelChoice) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (m: ModelChoice) => { const s = `${m.name} ${m.module} ${m.mesh}`.toLowerCase(); return words.every((w) => s.includes(w)); };
    return models.filter(hit).sort((a, b) => Number(b.pack) - Number(a.pack)).slice(0, 300);
  }, [models, q]);
  return (
    <Dialog onClose={onClose} labelledBy="gunsetup-title" zIndex={480} style={{ width: 'min(520px, 96vw)', height: 'min(560px, 88vh)', display: 'flex', flexDirection: 'column', gap: 8, padding: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span id="gunsetup-title" style={{ fontWeight: 600, fontSize: 14 }}>{title}</span>
          <span style={{ flex: 1 }} />
          <button className="iconbtn" onClick={onClose} title="Close" aria-label="Close" style={ib}><IcoX /></button>
        </div>
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${models.length} models`} aria-label="Search models" style={field}
          onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); (e.currentTarget.nextElementSibling?.querySelector('button') as HTMLElement | null)?.focus(); } }} />
        <div role="group" aria-label="Models" style={{ flex: 1, overflow: 'auto', border: '1px solid var(--line)', borderRadius: 6 }}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            const t = e.target as HTMLElement, n = (e.key === 'ArrowDown' ? t.nextElementSibling : t.previousElementSibling) as HTMLElement | null;
            if (n?.tagName === 'BUTTON') { e.preventDefault(); n.focus(); }
          }}>
          {shown.map((m) => (
            <button type="button" key={m.key} onClick={() => onPick(m)} title={m.mesh} className="pz-rowbtn"
              style={{ boxSizing: 'border-box', width: '100%', alignItems: 'baseline', padding: '4px 8px', borderBottom: '1px solid var(--line)', fontSize: 12 }}>
              <span style={{ fontWeight: m.pack ? 600 : 400 }}>{m.pack ? m.name.replace(/^GW_/, '') : m.name}</span>
              <span style={{ ...muted, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.pack ? 'this pack' : m.mesh}</span>
            </button>
          ))}
          {!shown.length && <div style={{ ...muted, padding: 10 }}>No models match</div>}
        </div>
    </Dialog>
  );
}

function PalmEditor({ palm, onChange, onTop, onClose }: { palm: LinkPalm; onChange: (p: LinkPalm) => void; onTop: () => void; onClose: () => void }) {
  const num = (v: number, step: number, set: (n: number) => void, title: string) => (
    <input type="number" step={step} value={Number(v.toFixed(4))} title={title} onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) set(n); }}
      style={{ ...field, width: 62, height: 24, padding: '0 4px' }} />
  );
  const set = (k: 'offset' | 'rotate', i: number, n: number) => { const v = [...palm[k]] as [number, number, number]; v[i] = n; onChange({ ...palm, [k]: v }); };
  const row = { display: 'flex', alignItems: 'center', gap: 4 } as const;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '6px 0 4px 10px', borderLeft: '2px solid var(--accent)', marginLeft: 2 }}>
      <div style={row}><span style={{ ...muted, width: 44 }}>Offset</span>{[0, 1, 2].map((i) => num(palm.offset[i], 0.005, (n) => set('offset', i, n), ['X', 'Y', 'Z'][i]))}</div>
      <div style={row}><span style={{ ...muted, width: 44 }}>Rotate</span>{[0, 1, 2].map((i) => num(palm.rotate[i], 5, (n) => set('rotate', i, n), ['X', 'Y', 'Z'][i] + ' degrees'))}</div>
      <div style={row}>
        <button className="secondary" style={small} onClick={onTop}>Top of hand</button>
        <button className="secondary" style={small} onClick={() => onChange({ offset: [0, 0, 0], rotate: [0, 0, 0] })}>Wrist</button>
        <span style={{ flex: 1 }} />
        <button className="iconbtn" onClick={onClose} title="Close" aria-label="Close" style={ib}><IcoX /></button>
      </div>
    </div>
  );
}

/** The gun's open model and the props its hands carry, picked here and sent back with the clips. */
export function GunSetup({ setup, openLabel, fixedProps, models, onOpen, onAddProp, onPropModel, onRemoveProp, palmOf, onPalm, onPalmTop, palmEdit, onPalmEdit }: {
  setup: GwSetup;
  /** The open model the session came with, when there is one. */
  openLabel: string | null;
  fixedProps: FixedProp[];
  models: ModelChoice[];
  onOpen: (m: ModelChoice | null) => void;
  onAddProp: (label: string, m: ModelChoice) => void;
  onPropModel: (fullType: string, m: ModelChoice) => void;
  onRemoveProp: (fullType: string) => void;
  /** Where a prop sits in the right palm now. */
  palmOf: (fullType: string) => LinkPalm;
  onPalm: (fullType: string, palm: LinkPalm) => void;
  onPalmTop: (fullType: string) => void;
  /** The prop whose palm is being placed; it shows in the right hand meanwhile. */
  palmEdit: string | null;
  onPalmEdit: (fullType: string | null) => void;
}) {
  const [picking, setPicking] = useState<{ title: string; take: (m: ModelChoice) => void } | null>(null);
  const [label, setLabel] = useState('Round');
  const open = setup.open === undefined ? openLabel : setup.open ? setup.open.name.replace(/^GW_/, '') : null;
  const row = { display: 'flex', alignItems: 'center', gap: 6 } as const;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <span style={muted}>Open-action model</span>
      <div style={row}>
        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12 }}>{open ?? 'None'}</span>
        <button className="iconbtn" style={ib} onClick={() => setPicking({ title: 'Open-action model', take: (m) => onOpen(m) })} title="Choose the open-action model" aria-label="Choose the open-action model"><IcoSearch size={14} /></button>
        {open && <button className="iconbtn" style={ib} onClick={() => onOpen(null)} title="Remove the open-action model and its open events" aria-label="Remove the open-action model"><IcoX /></button>}
      </div>
      <span style={muted}>Shells and props</span>
      {setup.props.map((p) => (
        <div key={p.fullType}>
          <div style={{ ...row, fontSize: 12 }} title={p.fullType}>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.label} <span style={muted}>{p.model.name.replace(/^GW_/, '')}</span></span>
            <button className="iconbtn" style={palmEdit === p.fullType ? ibOn : ib} aria-pressed={palmEdit === p.fullType} onClick={() => onPalmEdit(palmEdit === p.fullType ? null : p.fullType)} title="Where it sits in the right hand" aria-label="Palm position"><IcoHandOpen size={14} /></button>
            <button className="iconbtn" style={ib} onClick={() => setPicking({ title: `Model for ${p.label}`, take: (m) => onPropModel(p.fullType, m) })} title="Choose its model" aria-label="Choose its model"><IcoSearch size={14} /></button>
            <button className="iconbtn" style={ib} onClick={() => onRemoveProp(p.fullType)} title="Remove it and its events" aria-label="Remove"><IcoX /></button>
          </div>
          {palmEdit === p.fullType && <PalmEditor palm={palmOf(p.fullType)} onChange={(v) => onPalm(p.fullType, v)} onTop={() => onPalmTop(p.fullType)} onClose={() => onPalmEdit(null)} />}
        </div>
      ))}
      {fixedProps.map((p) => (
        <div key={p.fullType}>
          <div style={{ ...row, fontSize: 12 }} title={p.fullType}>
            <span style={{ flex: 1 }}>{p.label}</span><span style={muted}>{p.role}</span>
            <button className="iconbtn" style={palmEdit === p.fullType ? ibOn : ib} aria-pressed={palmEdit === p.fullType} onClick={() => onPalmEdit(palmEdit === p.fullType ? null : p.fullType)} title="Where it sits in the right hand" aria-label="Palm position"><IcoHandOpen size={14} /></button>
          </div>
          {palmEdit === p.fullType && <PalmEditor palm={palmOf(p.fullType)} onChange={(v) => onPalm(p.fullType, v)} onTop={() => onPalmTop(p.fullType)} onClose={() => onPalmEdit(null)} />}
        </div>
      ))}

      <div style={row}>
        <input value={label} onChange={(e) => setLabel(e.target.value)} style={{ ...field, flex: 1, minWidth: 0, height: 26 }} title="New prop name" />
        <button className="iconbtn add" style={ib} disabled={!label.trim()} onClick={() => setPicking({ title: `Model for ${label.trim()}`, take: (m) => onAddProp(label.trim(), m) })} title="Add a prop" aria-label="Add a prop"><IcoPlus size={14} /></button>
      </div>
      {picking && createPortal(<ModelPicker models={models} title={picking.title} onClose={() => setPicking(null)} onPick={(m) => { picking.take(m); setPicking(null); }} />, document.body)}
    </div>
  );
}
