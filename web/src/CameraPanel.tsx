import { useEffect, useState, useSyncExternalStore } from 'react';
import { DIST_MAX, DIST_MIN, type CameraInfo, type CameraShot, type SavedView, type Vec3 } from './render/camera-shot';

export type CamStore = { get: () => CameraInfo | null; set: (i: CameraInfo) => void; subscribe: (fn: () => void) => () => void };

export function createCamStore(): CamStore {
  let info: CameraInfo | null = null;
  const subs = new Set<() => void>();
  return {
    get: () => info,
    set: (i) => { info = i; for (const f of subs) f(); },
    subscribe: (fn) => { subs.add(fn); return () => { subs.delete(fn); }; },
  };
}

export type CameraCtl = {
  store: CamStore;
  set: (patch: Partial<CameraShot>, opt?: { keepFraming?: boolean }) => void;
  setPosition: (p: Vec3) => void;
  fit: () => void;
  aim: () => void;
  reset: () => void;
  free: () => void;
  pickFocus: () => void;
  cancelPick: () => void;
  nameOf: (actorId: string) => string | null;
  views: SavedView[];
  saveView: (name: string) => void;
  applyView: (v: SavedView) => void;
  deleteView: (name: string) => void;
  keys?: { add: () => void; remove: () => void; clear: () => void; step: (dir: -1 | 1) => void };
};

const LENSES = [18, 24, 35, 50, 85, 135, 200];
const STOPS = [1.4, 2, 2.8, 4, 5.6, 8, 11];
const KEEP_KEY = 'pz-cam-keep-framing';
const input = { background: '#14141a', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, padding: '4px 6px', fontSize: 12, width: '100%', boxSizing: 'border-box', minWidth: 0 } as const;
const heading = { color: 'var(--muted)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '.05em', display: 'block', margin: '12px 0 6px' } as const;
const chip = (on: boolean, off = false) => ({ padding: '4px 8px', borderRadius: 6, fontSize: 11.5, background: on ? 'var(--accent)' : 'var(--panel)', color: on ? '#fff' : 'var(--text)', opacity: off ? 0.4 : 1 }) as const;
const hint = { color: 'var(--muted)', fontSize: 11, lineHeight: 1.45 } as const;

function NumField({ value, onCommit, step = 0.1, disabled, title, digits = 2 }: { value: number; onCommit: (v: number) => void; step?: number; disabled?: boolean; title?: string; digits?: number }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? String(+value.toFixed(digits));
  return (
    <input type="number" value={shown} step={step} disabled={disabled} title={title} style={{ ...input, opacity: disabled ? 0.45 : 1 }}
      onFocus={() => setDraft(String(+value.toFixed(digits)))} onBlur={() => setDraft(null)}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
      onChange={(e) => { setDraft(e.target.value); const v = Number(e.target.value); if (e.target.value.trim() !== '' && Number.isFinite(v)) onCommit(v); }} />
  );
}

function Row({ label, title, value, min, max, step, log, unit, digits, disabled, onChange }: {
  label: string; title: string; value: number; min: number; max: number; step: number; log?: boolean; unit: string; digits?: number; disabled?: boolean; onChange: (v: number) => void;
}) {
  const clamp = (v: number) => Math.max(min, Math.min(max, v));
  const pos = log ? Math.log(clamp(value)) : clamp(value);
  return (
    <label title={title} style={{ display: 'grid', gridTemplateColumns: '78px 1fr 64px 16px', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--muted)', marginBottom: 5, opacity: disabled ? 0.45 : 1 }}>
      <span>{label}</span>
      <input type="range" disabled={disabled} min={log ? Math.log(min) : min} max={log ? Math.log(max) : max} step={log ? 0.001 : step} value={pos}
        onChange={(e) => onChange(log ? Math.exp(Number(e.target.value)) : Number(e.target.value))} style={{ accentColor: '#5b8cff', minWidth: 0 }} />
      <NumField value={value} step={step} digits={digits} disabled={disabled} onCommit={(v) => onChange(clamp(v))} />
      <span>{unit}</span>
    </label>
  );
}

function Triple({ label, title, value, disabled, onChange }: { label: string; title: string; value: Vec3; disabled?: boolean; onChange: (v: Vec3) => void }) {
  return (
    <div title={title} style={{ display: 'grid', gridTemplateColumns: '78px repeat(3, 1fr)', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--muted)', marginBottom: 5, opacity: disabled ? 0.45 : 1 }}>
      <span>{label}</span>
      {([0, 1, 2] as const).map((i) => (
        <NumField key={i} value={value[i]} step={0.1} disabled={disabled} title={`${title} (${'XYZ'[i]}; Y is up)`}
          onCommit={(v) => { const next = [...value] as Vec3; next[i] = v; onChange(next); }} />
      ))}
    </div>
  );
}

/** Lens, position, depth of field and saved views for the studio camera. `solved` greys what a crowd fit works out by itself. */
export function CameraPanel({ cam, picking, solved = false }: { cam: CameraCtl; picking: boolean; solved?: boolean }) {
  const info = useSyncExternalStore(cam.store.subscribe, cam.store.get);
  const [keep, setKeep] = useState(() => { try { return localStorage.getItem(KEEP_KEY) !== '0'; } catch { return true; } });
  useEffect(() => { try { localStorage.setItem(KEEP_KEY, keep ? '1' : '0'); } catch { /* a convenience only */ } }, [keep]);
  const [viewName, setViewName] = useState('');
  useEffect(() => cam.cancelPick, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!info) return <div style={hint}>The camera is not ready yet.</div>;
  const s = info.shot, iso = info.mode === 'iso', blurOn = s.fstop != null;
  const focusName = s.focusActor ? cam.nameOf(s.focusActor) : null;
  const focusLine = focusName ? `on ${focusName}, ${info.focusAt.toFixed(2)} m away` : s.focus != null ? `${info.focusAt.toFixed(2)} m from the camera` : `on the look-at point, ${info.focusAt.toFixed(2)} m away`;

  return (
    <div>
      {iso && (
        <div style={{ ...hint, border: '1px solid var(--line)', borderRadius: 6, padding: 8, marginBottom: 4 }}>
          The PZ iso camera has a fixed angle and no lens. Distance and the look-at point still work.
          <button className="secondary" onClick={cam.free} style={{ ...chip(false), display: 'block', marginTop: 6 }}>Switch to the free camera</button>
        </div>
      )}

      <label style={{ ...heading, marginTop: 0 }}>Lens</label>
      <Row label="Focal length" title="Short lenses see wide and stretch depth, long lenses flatten the scene" value={info.lensMm} min={12} max={300} step={1} log unit="mm" digits={1} disabled={iso}
        onChange={(v) => cam.set({ lens: v }, { keepFraming: keep })} />
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 6 }}>
        {LENSES.map((mm) => <button key={mm} className="secondary" disabled={iso} onClick={() => cam.set({ lens: mm }, { keepFraming: keep })} style={chip(s.lens === mm, iso)}>{mm}</button>)}
        <button className="secondary" disabled={iso || s.lens == null} onClick={() => cam.set({ lens: null }, { keepFraming: keep })} title="back to the studio's standard view" style={chip(false, iso || s.lens == null)}>Standard</button>
      </div>
      <label style={{ ...hint, display: 'flex', gap: 6, alignItems: 'center' }} title="Moves the camera closer or further as the lens changes, so only the perspective changes">
        <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />keep the subject the same size
        <span style={{ marginLeft: 'auto' }}>{info.fovH.toFixed(0)}° wide</span>
      </label>

      <label style={heading}>Position</label>
      <Row label="Distance" title={solved ? 'Worked out by keep framed' : 'How far the camera is from the point it looks at; the mouse wheel does the same'} value={s.distance} min={DIST_MIN} max={DIST_MAX} step={0.1} log unit="m" disabled={solved}
        onChange={(v) => cam.set({ distance: v })} />
      <Row label="Around" title="Walk the camera around the look-at point: 0 is from the front, 180 from behind" value={s.yaw} min={-180} max={180} step={1} unit="°" digits={1} disabled={iso}
        onChange={(v) => cam.set({ yaw: v })} />
      <Row label="Height" title="Raise the camera so it looks down, or lower it to look up" value={s.pitch} min={-60} max={87} step={1} unit="°" digits={1} disabled={iso}
        onChange={(v) => cam.set({ pitch: v })} />
      <Row label="Tilt" title="Roll the camera for a slanted horizon" value={s.roll} min={-45} max={45} step={0.5} unit="°" digits={1} disabled={iso}
        onChange={(v) => cam.set({ roll: v })} />
      <Triple label="Looks at" title={solved ? 'Worked out by keep framed' : 'The point the camera turns around and looks at'} value={s.target} disabled={solved} onChange={(v) => cam.set({ target: v })} />
      <Triple label="Camera at" title={solved ? 'Worked out by keep framed' : 'Where the camera stands; it keeps looking at the same point'} value={info.position} disabled={solved || iso} onChange={cam.setPosition} />
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
        <button className="secondary" onClick={cam.fit} title="Fit everyone in the frame from this angle" style={chip(false)}>Fit everyone</button>
        <button className="secondary" disabled={solved} onClick={cam.aim} title="Look at the selected survivor" style={chip(false, solved)}>Look at selected</button>
        <button className="secondary" onClick={cam.reset} title="Level, standard lens, sharp, front view of the selected survivor" style={chip(false)}>Reset</button>
      </div>

      {cam.keys && (() => {
        const k = cam.keys, a = info.anim;
        return (
          <>
            <label style={heading}>Animate</label>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center', marginBottom: 6 }}>
              <button className="secondary" disabled={!a} onClick={() => k.step(-1)} title="Go to the previous camera key" style={chip(false, !a)}>‹</button>
              <button className="secondary" disabled={iso} onClick={k.add} title="Key the look-at point, distance, angle, tilt and focal length at the playhead"
                style={{ ...chip(!!a?.changed, iso), ...(a?.changed ? { background: '#c9822b' } : {}) }}>{a?.onKey ? `Update key ${a.frame}` : a ? `Key frame ${a.frame}` : 'Key camera'}</button>
              <button className="secondary" disabled={!a} onClick={() => k.step(1)} title="Go to the next camera key" style={chip(false, !a)}>›</button>
              <button className="secondary" disabled={!a?.onKey} onClick={k.remove} title="Remove the camera key at the playhead" style={chip(false, !a?.onKey)}>Remove key</button>
              {a && <button className="secondary" onClick={k.clear} title="Remove every camera key; the camera stays where it is" style={{ ...chip(false), marginLeft: 'auto' }}>Clear</button>}
            </div>
            <div style={hint}>
              {!a ? 'Key the camera, move the playhead, frame the next shot and key again: playback and exports fly between the keys. The Camera lane in the timeline holds them.'
                : a.changed ? `Not keyed yet: key it, or the camera snaps back to its keys when the playhead moves. ${a.keys} key${a.keys === 1 ? '' : 's'}.`
                : `${a.keys} key${a.keys === 1 ? '' : 's'}. Depth of field is not keyed.`}
            </div>
          </>
        );
      })()}

      <label style={heading}>Depth of field</label>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 6 }}>
        <div style={{ display: 'flex', border: '1px solid var(--line)', borderRadius: 6, overflow: 'hidden' }}>
          <button className="secondary" onClick={() => cam.set({ fstop: null })} style={{ ...chip(!blurOn), borderRadius: 0 }}>All sharp</button>
          <button className="secondary" disabled={iso} onClick={() => cam.set({ fstop: s.fstop ?? 2.8 })} style={{ ...chip(blurOn, iso), borderRadius: 0 }}>Blur</button>
        </div>
        {blurOn && info.blur && !info.blur.supported && <span style={{ ...hint, color: '#ff8a8a' }}>not supported by this graphics driver</span>}
        {blurOn && info.blur?.supported && info.blur.have < info.blur.want && <span style={hint}>sharpening {info.blur.have}/{info.blur.want}</span>}
      </div>
      {blurOn && (
        <>
          <Row label="Aperture f/" title="A low number is a wide open lens: a thin sharp zone and a soft background" value={s.fstop!} min={0.05} max={22} step={0.1} log unit="" digits={2}
            onChange={(v) => cam.set({ fstop: v })} />
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 6 }}>
            {STOPS.map((f) => <button key={f} className="secondary" onClick={() => cam.set({ fstop: f })} style={chip(s.fstop === f)}>f/{f}</button>)}
          </div>
          <Row label="Focus" title="Distance from the camera to what is sharp; moving it lets go of a survivor it was following" value={info.focusAt} min={0.2} max={150} step={0.1} log unit="m"
            onChange={(v) => cam.set({ focus: v, focusActor: null })} />
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 4 }}>
            <button className="secondary" onClick={() => (picking ? cam.cancelPick() : cam.pickFocus())} title="Then click a survivor in the view: the focus stays on them when they or the camera move" style={chip(picking)}>{picking ? 'Click a survivor…' : 'Pick in the view'}</button>
            <button className="secondary" onClick={() => cam.set({ focus: null, focusActor: null })} title="Keep the look-at point sharp" style={chip(s.focus == null && !s.focusActor)}>Look-at point</button>
          </div>
          <div style={hint}>Sharp {focusLine}. As with a real lens, a wide shot from far away only blurs a little: use a longer lens or a lower f-number for more.</div>
        </>
      )}

      <label style={heading}>Saved views</label>
      <div style={{ display: 'flex', gap: 6 }}>
        <input value={viewName} onChange={(e) => setViewName(e.target.value)} placeholder={`View ${cam.views.length + 1}`} style={input}
          onKeyDown={(e) => { if (e.key === 'Enter') { cam.saveView(viewName); setViewName(''); } }} />
        <button className="secondary" onClick={() => { cam.saveView(viewName); setViewName(''); }} title="Remember this camera with the scene; the same name replaces it" style={{ ...chip(false), whiteSpace: 'nowrap' }}>Save view</button>
      </div>
      {cam.views.map((v) => (
        <div key={v.name} style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, fontSize: 12 }}>
          <button className="secondary" onClick={() => cam.applyView(v)} title="Go to this view" style={{ ...chip(false), flex: 1, textAlign: 'left', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {v.name}<span style={{ color: 'var(--muted)', marginLeft: 6 }}>{v.shot.lens ? `${+v.shot.lens.toFixed(0)} mm` : 'standard'}{v.shot.fstop ? ` f/${+v.shot.fstop.toFixed(1)}` : ''}</span>
          </button>
          <span role="button" onClick={() => cam.deleteView(v.name)} title="forget this view" style={{ cursor: 'pointer', color: 'var(--muted)', padding: '0 4px' }}>✕</span>
        </div>
      ))}
    </div>
  );
}
