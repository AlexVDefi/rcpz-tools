import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Segmented, Switch, Tool } from './ui/Panel';
import { IcoChevron, IcoExpand, IcoKey, IcoMinus, IcoReset, IcoSave, IcoTarget, IcoTrash, IcoX, Svg } from './ui/icons';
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
const input = { background: 'var(--well)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, padding: '0 6px', height: 24, fontSize: 12, width: '100%', boxSizing: 'border-box', minWidth: 0 } as const;
const heading = { color: 'var(--muted)', fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.05em' } as const;
const hint = { color: 'var(--muted)', fontSize: 11, lineHeight: 1.45 } as const;
const IcoAim = () => <Svg><circle cx={12} cy={12} r={7} /><path d="M12 2v4M12 18v4M2 12h4M18 12h4" /></Svg>;

function Head({ label, children, first }: { label: string; children?: ReactNode; first?: boolean }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 4, minHeight: 28, margin: first ? '0 0 4px' : '12px 0 4px' }}>
      <span style={{ ...heading, flex: 1 }}>{label}</span>
      {children}
    </div>
  );
}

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
    <label title={title} style={{ display: 'grid', gridTemplateColumns: '78px 1fr 64px 16px', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--muted)', marginBottom: 4, opacity: disabled ? 0.45 : 1 }}>
      <span>{label}</span>
      <input type="range" disabled={disabled} min={log ? Math.log(min) : min} max={log ? Math.log(max) : max} step={log ? 0.001 : step} value={pos}
        onChange={(e) => onChange(log ? Math.exp(Number(e.target.value)) : Number(e.target.value))} style={{ accentColor: 'var(--accent)', minWidth: 0 }} />
      <NumField value={value} step={step} digits={digits} disabled={disabled} onCommit={(v) => onChange(clamp(v))} />
      <span>{unit}</span>
    </label>
  );
}

function Triple({ label, title, value, disabled, onChange }: { label: string; title: string; value: Vec3; disabled?: boolean; onChange: (v: Vec3) => void }) {
  return (
    <div title={title} style={{ display: 'grid', gridTemplateColumns: '78px repeat(3, 1fr)', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--muted)', marginBottom: 4, opacity: disabled ? 0.45 : 1 }}>
      <span>{label}</span>
      {([0, 1, 2] as const).map((i) => (
        <NumField key={i} value={value[i]} step={0.1} disabled={disabled} title={`${title} ${'XYZ'[i]}${i === 1 ? ' (up)' : ''}`}
          onCommit={(v) => { const next = [...value] as Vec3; next[i] = v; onChange(next); }} />
      ))}
    </div>
  );
}

/** Lens, position, depth of field and saved views for the studio camera. `solved` greys what a crowd fit works out by itself. */
export type CamViews = { value: string; options: { id: string; label: string; title?: string }[]; onChange: (id: string) => void };

export function CameraPanel({ cam, picking, solved = false, views }: { cam: CameraCtl; picking: boolean; solved?: boolean; views?: CamViews }) {
  const info = useSyncExternalStore(cam.store.subscribe, cam.store.get);
  const [keep, setKeep] = useState(() => { try { return localStorage.getItem(KEEP_KEY) !== '0'; } catch { return true; } });
  useEffect(() => { try { localStorage.setItem(KEEP_KEY, keep ? '1' : '0'); } catch { /* a convenience only */ } }, [keep]);
  const [viewName, setViewName] = useState('');
  useEffect(() => cam.cancelPick, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!info) return <div style={hint}>Camera not ready</div>;
  const s = info.shot, iso = info.mode === 'iso', blurOn = s.fstop != null;
  const focusName = s.focusActor ? cam.nameOf(s.focusActor) : null;
  const focusLine = focusName ? `on ${focusName}, ${info.focusAt.toFixed(2)} m away` : s.focus != null ? `${info.focusAt.toFixed(2)} m from the camera` : `on the look-at point, ${info.focusAt.toFixed(2)} m away`;
  const save = () => { cam.saveView(viewName); setViewName(''); };

  return (
    <div>
      {views && (
        <div style={{ marginBottom: 6 }}>
          <Segmented value={views.value} options={views.options} onChange={views.onChange} />
        </div>
      )}
      {iso && !views && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, border: '1px solid var(--line)', borderRadius: 6, padding: '6px 8px', marginBottom: 4 }}>
          <span style={{ ...hint, flex: 1 }} title="The iso camera has a fixed angle and no lens">Iso camera</span>
          <button className="secondary" onClick={cam.free} style={{ height: 24, padding: '0 8px', fontSize: 12 }}>Free camera</button>
        </div>
      )}

      <Head label="Lens" first>
        <Tool disabled={iso || s.lens == null} onClick={() => cam.set({ lens: null }, { keepFraming: keep })} title="Reset to the default lens"><IcoReset /></Tool>
      </Head>
      <Row label="Focal length" title="Short is wide, long flattens depth" value={info.lensMm} min={12} max={300} step={1} log unit="mm" digits={1} disabled={iso}
        onChange={(v) => cam.set({ lens: v }, { keepFraming: keep })} />
      <div style={{ marginBottom: 6 }}>
        <Segmented value={s.lens != null && LENSES.includes(s.lens) ? String(s.lens) : ''} disabled={iso}
          options={LENSES.map((mm) => ({ id: String(mm), label: String(mm), title: `${mm} mm` }))} onChange={(v) => cam.set({ lens: Number(v) }, { keepFraming: keep })} />
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <Switch on={keep} onChange={setKeep} label="Keep size" title="Keep the subject the same size: the camera moves to make up for the lens" />
        <span style={{ ...hint, marginLeft: 'auto' }}>{info.fovH.toFixed(0)}° wide</span>
      </div>

      <Head label="Position">
        <Tool onClick={cam.fit} title="Fit everyone from this angle"><IcoExpand /></Tool>
        <Tool disabled={solved} onClick={cam.aim} title="Aim at the selected survivor"><IcoAim /></Tool>
        <Tool onClick={cam.reset} title="Reset to a level front view, standard lens, no blur"><IcoReset /></Tool>
      </Head>
      <Row label="Distance" title={solved ? 'Keep framed (group photo) sets this' : 'Distance to the look-at point (mouse wheel)'} value={s.distance} min={DIST_MIN} max={DIST_MAX} step={0.1} log unit="m" disabled={solved}
        onChange={(v) => cam.set({ distance: v })} />
      <Row label="Around" title="0 is front, 180 is behind" value={s.yaw} min={-180} max={180} step={1} unit="°" digits={1} disabled={iso}
        onChange={(v) => cam.set({ yaw: v })} />
      <Row label="Height" title="Look down or up" value={s.pitch} min={-60} max={87} step={1} unit="°" digits={1} disabled={iso}
        onChange={(v) => cam.set({ pitch: v })} />
      <Row label="Tilt" title="Roll the horizon" value={s.roll} min={-45} max={45} step={0.5} unit="°" digits={1} disabled={iso}
        onChange={(v) => cam.set({ roll: v })} />
      <Triple label="Looks at" title={solved ? 'Keep framed (group photo) sets this' : 'Look-at point'} value={s.target} disabled={solved} onChange={(v) => cam.set({ target: v })} />
      <Triple label="Camera at" title={solved ? 'Keep framed (group photo) sets this' : 'Camera position'} value={info.position} disabled={solved || iso} onChange={cam.setPosition} />

      {cam.keys && (() => {
        const k = cam.keys, a = info.anim;
        const keyTitle = !a ? 'Key the camera at the playhead. Key a shot, move the playhead, key the next.' : a.changed ? "Changes you haven't keyed reset when the playhead moves" : "Key the camera at the playhead. Depth of field isn't keyed.";
        return (
          <>
            <Head label="Animate">
              {a && <span style={hint}>{a.keys} key{a.keys === 1 ? '' : 's'}</span>}
            </Head>
            <div style={{ display: 'flex', gap: 4, alignItems: 'center', marginBottom: 6 }}>
              <Tool disabled={!a} onClick={() => k.step(-1)} title="Previous camera key"><IcoChevron size={15} rot={90} /></Tool>
              <button className="secondary" disabled={iso} onClick={k.add} title={keyTitle}
                style={{ height: 28, padding: '0 10px', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap', ...(a?.changed ? { borderColor: 'var(--warn)', color: 'var(--warn)' } : {}) }}>
                <IcoKey size={13} />{a?.onKey ? `Update key ${a.frame}` : a ? `Key frame ${a.frame}` : 'Key camera'}
              </button>
              <Tool disabled={!a} onClick={() => k.step(1)} title="Next camera key"><IcoChevron size={15} rot={-90} /></Tool>
              <span style={{ flex: 1 }} />
              <Tool disabled={!a?.onKey} onClick={k.remove} title="Delete the key at the playhead"><IcoMinus /></Tool>
              {a && <Tool onClick={() => { if (window.confirm('Delete all camera keys? The camera stays where it is.')) k.clear(); }} title="Delete all camera keys (the camera stays put)"><IcoTrash /></Tool>}
            </div>
          </>
        );
      })()}

      <Head label="Depth of field">
        {blurOn && info.blur && !info.blur.supported && <span style={{ ...hint, color: 'var(--danger-soft)' }} title="Not supported by this graphics driver">Not supported</span>}
        {blurOn && info.blur?.supported && info.blur.have < info.blur.want && <span style={hint}>Sharpening {info.blur.have}/{info.blur.want}</span>}
      </Head>
      <div style={{ marginBottom: 6 }}>
        <Segmented value={blurOn ? 'blur' : 'sharp'} onChange={(v) => cam.set({ fstop: v === 'blur' ? (s.fstop ?? 2.8) : null })}
          options={[{ id: 'sharp', label: 'All sharp' }, { id: 'blur', label: 'Blur', disabled: iso }]} />
      </div>
      {blurOn && (
        <>
          <Row label="Aperture f/" title="Lower blurs more, so does a longer lens" value={s.fstop!} min={0.05} max={22} step={0.1} log unit="" digits={2}
            onChange={(v) => cam.set({ fstop: v })} />
          <div style={{ marginBottom: 6 }}>
            <Segmented value={STOPS.includes(s.fstop!) ? String(s.fstop) : ''} options={STOPS.map((f) => ({ id: String(f), label: String(f), title: `f/${f}` }))}
              onChange={(v) => cam.set({ fstop: Number(v) })} />
          </div>
          <Row label="Focus" title="Focus distance. Changing it stops following a survivor" value={info.focusAt} min={0.2} max={150} step={0.1} log unit="m"
            onChange={(v) => cam.set({ focus: v, focusActor: null })} />
          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            <Tool active={picking} onClick={() => (picking ? cam.cancelPick() : cam.pickFocus())} title={picking ? 'Click a survivor in the view' : 'Pick in the view: focus follows the survivor you click'}><IcoTarget /></Tool>
            <Tool active={s.focus == null && !s.focusActor} onClick={() => cam.set({ focus: null, focusActor: null })} title="Focus on the look-at point"><IcoAim /></Tool>
            <span style={{ ...hint, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={`Sharp ${focusLine}`}>Sharp {focusLine}</span>
          </div>
        </>
      )}

      <Head label="Saved views" />
      <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
        <input value={viewName} onChange={(e) => setViewName(e.target.value)} placeholder={`View ${cam.views.length + 1}`} style={{ ...input, height: 28 }}
          onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />
        <Tool onClick={save} title="Save view (replaces one with the same name)"><IcoSave /></Tool>
      </div>
      {cam.views.map((v) => (
        <div key={v.name} className="pz-row" style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, borderRadius: 6 }}>
          <button type="button" onClick={() => cam.applyView(v)} title="Go to this view"
            style={{ flex: 1, minWidth: 0, height: 28, padding: '0 8px', background: 'transparent', color: 'var(--text)', border: 0, fontSize: 12, textAlign: 'left', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {v.name}<span style={{ color: 'var(--muted)', fontSize: 11, marginLeft: 6 }}>{v.shot.lens ? `${+v.shot.lens.toFixed(0)} mm` : 'Standard'}{v.shot.fstop ? ` f/${+v.shot.fstop.toFixed(1)}` : ''}</span>
          </button>
          <button type="button" className="iconbtn danger" onClick={() => cam.deleteView(v.name)} title="Delete view" aria-label="Delete view"><IcoX /></button>
        </div>
      ))}
    </div>
  );
}
