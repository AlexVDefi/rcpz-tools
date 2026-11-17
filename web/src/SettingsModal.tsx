import { useEffect, useState } from 'react';
import { getSettings, setSettings, resetSettings, subscribeSettings, KEY_ACTIONS, NODE_ROLES, bindLabel, bindKeyOf, type Settings, type CamButton, type Bind } from './settings';
import { IconBtn, Segmented, Switch, Tool } from './ui/Panel';
import { IcoReset, IcoX } from './ui/icons';

const CAM_BUTTONS: { id: CamButton; label: string }[] = [
  { id: 'left', label: 'Left mouse' },
  { id: 'right', label: 'Right mouse' },
  { id: 'middle', label: 'Middle (wheel) button' },
];

const TAB_NOTE: Record<'camera' | 'keys' | 'nodes', string | null> = {
  camera: 'Zoom is always the scroll wheel. Selecting, posing and placing props always use left mouse.',
  keys: 'Shortcuts only work in the character viewer, not while typing.',
  nodes: null,
};

const input = { background: 'var(--well)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, height: 28, padding: '0 8px', fontSize: 12 } as const;
const row = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 40, padding: '6px 0', borderBottom: '1px solid var(--line)' } as const;
const lbl = { fontSize: 13, color: 'var(--text)' } as const;
const val = { fontSize: 11, color: 'var(--muted)', fontVariantNumeric: 'tabular-nums', minWidth: 36, textAlign: 'right' } as const;
const hidden = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' } as const;

export function SettingsModal({ onClose, initialTab = 'camera' }: { onClose: () => void; initialTab?: 'camera' | 'keys' | 'nodes' }) {
  const [s, setS] = useState<Settings>(getSettings());
  const [tab, setTab] = useState<'camera' | 'keys' | 'nodes'>(initialTab);
  const [capturing, setCapturing] = useState<string | null>(null);
  useEffect(() => {
    if (capturing) return;
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, [capturing, onClose]);

  useEffect(() => subscribeSettings(setS), []);
  const apply = (next: Settings) => setSettings(next); // live: the engine + keybind handler react via the store
  const patchCam = (p: Partial<Settings['camera']>) => {
    const cam = { ...s.camera, ...p };
    if (p.orbit && p.orbit === s.camera.pan) cam.pan = s.camera.orbit; // keep orbit/pan on distinct buttons
    if (p.pan && p.pan === s.camera.orbit) cam.orbit = s.camera.pan;
    apply({ ...s, camera: cam });
  };
  const patchNodes = (p: Partial<Settings['nodes']>) => apply({ ...s, nodes: { ...s.nodes, ...p } });
  const setColor = (id: string, hex: string) => apply({ ...s, nodes: { ...s.nodes, colors: { ...s.nodes.colors, [id]: hex } } });

  // Keybind capture: while listening, the next keypress (other than Escape) becomes the bind.
  useEffect(() => {
    const action = capturing; if (!action) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') { setCapturing(null); return; }
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return; // wait for the real key
      const b: Bind = { key: bindKeyOf(e) };
      if (e.ctrlKey || e.metaKey) b.ctrl = true;
      if (e.shiftKey) b.shift = true;
      if (e.altKey) b.alt = true;
      apply({ ...getSettings(), keys: { ...getSettings().keys, [action]: b } });
      setCapturing(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [capturing]); // eslint-disable-line react-hooks/exhaustive-deps

  const slider = (label: string, title: string, value: number, min: number, max: number, shown: string, onChange: (v: number) => void) => (
    <div style={row}>
      <span style={lbl} title={title}>{label}</span>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
        <input type="range" min={min} max={max} step={0.05} value={value} onChange={(e) => onChange(+e.target.value)} aria-label={label} style={{ width: 180, accentColor: 'var(--accent)' }} />
        <span style={val}>{shown}</span>
      </span>
    </div>
  );
  const toggle = (label: string, title: string, on: boolean, onChange: (v: boolean) => void) => (
    <div style={row}>
      <span style={lbl} title={title}>{label}</span>
      <Switch on={on} onChange={onChange} title={title} label={<span style={hidden}>{label}</span>} />
    </div>
  );
  const note = TAB_NOTE[tab];

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'var(--scrim)', zIndex: 500, display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 560, maxWidth: '94vw', maxHeight: '86vh', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 12, display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 24px 70px var(--scrim)' }}>
        <div style={{ padding: '12px 12px 12px 16px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ flex: 1, fontWeight: 600, fontSize: 14 }}>Settings</span>
          <IconBtn small title="Close" onClick={onClose}><IcoX /></IconBtn>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 16px', borderBottom: '1px solid var(--line)' }}>
          <Segmented value={tab} onChange={setTab} options={[{ id: 'camera', label: 'Camera' }, { id: 'keys', label: 'Keybinds' }, { id: 'nodes', label: 'Pose nodes' }]} />
          {note && <span className="infoi">i<span className="tip">{note}</span></span>}
          <span style={{ flex: 1 }} />
          <span style={{ fontSize: 12, color: 'var(--muted)' }} title="Show debug buttons, like Export character data">Developer</span>
          <Switch on={s.devMode} onChange={(v) => apply({ ...s, devMode: v })} title="Developer mode: show debug buttons, like Export character data" label={<span style={hidden}>Developer mode</span>} />
        </div>

        <div style={{ padding: '4px 16px 12px', overflow: 'auto' }}>
          {tab === 'camera' && (<>
            <div style={row}>
              <span style={lbl} title="Drag to rotate the camera">Orbit</span>
              <select value={s.camera.orbit} onChange={(e) => patchCam({ orbit: e.target.value as CamButton })} aria-label="Orbit button" style={{ ...input, minWidth: 170 }}>
                {CAM_BUTTONS.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
              </select>
            </div>
            <div style={row}>
              <span style={lbl} title="Drag to move the camera">Pan</span>
              <select value={s.camera.pan} onChange={(e) => patchCam({ pan: e.target.value as CamButton })} aria-label="Pan button" style={{ ...input, minWidth: 170 }}>
                {CAM_BUTTONS.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
              </select>
            </div>
            {slider('Rotate speed', 'Camera rotate speed', s.camera.rotateSpeed, 0.25, 3, `${s.camera.rotateSpeed.toFixed(2)}x`, (v) => patchCam({ rotateSpeed: v }))}
            {slider('Zoom speed', 'Scroll zoom speed', s.camera.zoomSpeed, 0.25, 3, `${s.camera.zoomSpeed.toFixed(2)}x`, (v) => patchCam({ zoomSpeed: v }))}
            {toggle('Invert scroll zoom', 'Scroll up zooms out instead of in', s.camera.invertZoom, (v) => patchCam({ invertZoom: v }))}
          </>)}

          {tab === 'keys' && KEY_ACTIONS.map((a) => {
            const on = capturing === a.id;
            return (
              <div key={a.id} style={row}>
                <span style={lbl}>{a.label}</span>
                <button className="secondary" onClick={() => setCapturing(a.id)} title="Click, then press new keys"
                  style={{ minWidth: 150, height: 28, padding: '0 12px', fontSize: 12, borderRadius: 6, fontFamily: on ? undefined : 'ui-monospace, monospace', borderColor: on ? 'var(--accent)' : 'var(--line)', background: on ? 'var(--accent-soft)' : 'var(--panel)', color: on ? 'var(--accent-text)' : 'var(--text)' }}>
                  {on ? 'Press keys (Esc cancels)' : bindLabel(s.keys[a.id])}
                </button>
              </div>
            );
          })}

          {tab === 'nodes' && (<>
            {slider('Node size', 'Pose node size', s.nodes.scale, 0.4, 2.5, `${s.nodes.scale.toFixed(2)}x`, (v) => patchNodes({ scale: v }))}
            {slider('Node opacity', 'Pose node opacity', s.nodes.opacity, 0.1, 1, `${Math.round(s.nodes.opacity * 100)}%`, (v) => patchNodes({ opacity: v }))}
            {slider('Selected opacity', 'Selected or hovered node opacity', s.nodes.selectedOpacity, 0.1, 1, `${Math.round(s.nodes.selectedOpacity * 100)}%`, (v) => patchNodes({ selectedOpacity: v }))}
            {NODE_ROLES.map((r) => (
              <div key={r.id} style={row}>
                <span style={lbl}>{r.label}</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontFamily: 'ui-monospace, monospace', fontSize: 11, color: 'var(--muted)' }}>{s.nodes.colors[r.id]}</span>
                  <input type="color" value={s.nodes.colors[r.id]} onChange={(e) => setColor(r.id, e.target.value)} aria-label={`${r.label} colour`} style={{ width: 34, height: 24, padding: 0, border: '1px solid var(--line)', borderRadius: 6, background: 'transparent', cursor: 'pointer' }} />
                </span>
              </div>
            ))}
          </>)}
        </div>

        <div style={{ padding: '10px 16px', borderTop: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Tool title="Reset all settings to defaults" onClick={() => { if (confirm('Reset all settings to defaults?')) resetSettings(); }}><IcoReset /></Tool>
          <button onClick={onClose} style={{ height: 28, padding: '0 16px', fontSize: 12, fontWeight: 600 }}>Done</button>
        </div>
      </div>
    </div>
  );
}
