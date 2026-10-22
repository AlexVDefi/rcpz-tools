import { useState } from 'react';
import { CONTROLS, SECTIONS, PRESETS, BASE_HEIGHT_CM, blank, buildPreset, controlValue, setControl, standingHeight, matchPreset, isDefault, pack, unpack, findBodyCode, type BodyRig, type SectionId, type Control } from './body/plz-body';

const unescapeLook = (s: string) => s.replace(/%([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));

function heightText(rig: BodyRig, gender: 'male' | 'female', charScale: number) {
  const cm = Math.floor(BASE_HEIGHT_CM[gender] * standingHeight(rig) * charScale + 0.5);
  const inches = Math.floor(cm / 2.54 + 0.5);
  return `${Math.floor(inches / 12)}'${inches % 12}"  ${cm} cm`;
}

/** PLZ's body type editor: the same sliders, limits and presets, and codes that move between the two. */
export default function BodyTypePanel({ shape, gender, charScale, onChange }: {
  shape: BodyRig | null;
  gender: 'male' | 'female';
  charScale: number;
  onChange: (rig: BodyRig | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<SectionId>('build');
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [note, setNote] = useState('');
  const rig = shape ?? blank();
  const preset = matchPreset(rig);
  const summary = preset ? preset.label : 'Custom';
  const commit = (next: BodyRig) => onChange(isDefault(next) ? null : next);
  const setValue = (c: Control, v: number) => commit(setControl(rig, c, v));
  const chip = (on: boolean) => ({ borderRadius: 6, padding: '6px 9px', minWidth: 0, background: on ? 'var(--accent)' : '#14141a', color: on ? '#fff' : 'var(--text)', border: '1px solid var(--line)' }) as const;

  const copyCode = async () => {
    try { await navigator.clipboard.writeText(pack(rig)); setNote('Body code copied.'); } catch { setNote('Could not reach the clipboard.'); }
  };
  const applyPaste = () => {
    const code = findBodyCode(unescapeLook(pasteText));
    const parsed = code ? unpack(code) : null;
    if (!parsed) { setNote('No body code found in that text. Paste a PLZ body code or a Survivor Studio look code.'); return; }
    commit(parsed); setPasteOpen(false); setPasteText(''); setNote('Body type applied.');
  };

  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 8, margin: '0 0 12px' }}>
      <button className="secondary" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', background: 'transparent', border: 'none', color: 'var(--text)' }}>
        <span style={{ fontSize: 12.5, fontWeight: 600 }}>Body type</span>
        <span style={{ fontSize: 11, color: shape ? 'var(--accent)' : 'var(--muted)' }}>{summary}</span>
        <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--muted)' }}>{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div style={{ padding: '0 10px 10px' }}>
          <div style={{ fontSize: 11, color: 'var(--muted)', lineHeight: 1.4, margin: '0 0 8px' }}>
            ProjectLifeZoid&apos;s body type editor, with its sliders, limits and presets. A PLZ character&apos;s body comes along when you import its look code or its server save.
          </div>
          <label style={{ color: 'var(--muted)', fontSize: 12 }}>Start from</label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '4px 0 10px' }}>
            {PRESETS.map((p) => (
              <button key={p.id} className="secondary" onClick={() => commit(buildPreset(p))} style={chip(preset?.id === p.id)}>{p.label}</button>
            ))}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', border: '1px solid var(--line)', borderRadius: 6, overflow: 'hidden', margin: '0 0 8px' }}>
            {SECTIONS.map((s) => (
              <button key={s.id} className="secondary" onClick={() => setSection(s.id)}
                style={{ flex: 1, borderRadius: 0, padding: '6px 4px', minWidth: 0, background: section === s.id ? 'var(--accent)' : 'var(--panel)', color: section === s.id ? '#fff' : 'var(--muted)' }}>{s.label}</button>
            ))}
          </div>
          {section === 'build' && <div style={{ fontSize: 12, color: 'var(--text)', margin: '0 0 6px' }} title="Standing height with this body type and the body scale above">{heightText(rig, gender, charScale)}</div>}
          {CONTROLS.filter((c) => c.section === section).map((c) => {
            const v = controlValue(rig, c);
            return (
              <div key={c.id} style={{ margin: '0 0 6px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: Math.abs(v - 1) > 1e-6 ? 'var(--text)' : 'var(--muted)' }}>
                  <span title={c.tip}>{c.label}</span>
                  <span style={{ fontVariantNumeric: 'tabular-nums' }}>{Math.floor(v * 100 + 0.5)}%</span>
                </div>
                <input type="range" min={c.min} max={c.max} step={0.01} value={v} title={`${c.tip} Double-click to reset.`}
                  onChange={(e) => setValue(c, Number(e.target.value))} onDoubleClick={() => setValue(c, 1)}
                  onContextMenu={(e) => { e.preventDefault(); setValue(c, 1); }}
                  style={{ width: '100%', accentColor: 'var(--accent)' }} />
              </div>
            );
          })}
          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            <button className="secondary" onClick={() => void copyCode()} disabled={!shape} title="Copy this body as a PLZ body code" style={{ flex: 1, padding: '7px 8px' }}>Copy code</button>
            <button className="secondary" onClick={() => { setPasteOpen((o) => !o); setNote(''); }} title="Paste a PLZ body code or a look code" style={{ flex: 1, padding: '7px 8px' }}>Paste code</button>
            <button className="secondary" onClick={() => { onChange(null); setNote(''); }} disabled={!shape} title="Back to the default body" style={{ flex: 1, padding: '7px 8px' }}>Reset</button>
          </div>
          {pasteOpen && (
            <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
              <input value={pasteText} onChange={(e) => setPasteText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') applyPaste(); }}
                placeholder="1.000;1.000,1.100/1.050/1.050,..." autoFocus style={{ flex: 1, minWidth: 0 }} />
              <button className="secondary" onClick={applyPaste} style={{ padding: '6px 10px' }}>Apply</button>
            </div>
          )}
          {note && <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6 }}>{note}</div>}
        </div>
      )}
    </div>
  );
}
