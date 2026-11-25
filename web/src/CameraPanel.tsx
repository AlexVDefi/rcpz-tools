import { useEffect, useState, useSyncExternalStore } from 'react';
import { Fields, Gap, Line, Row, ScrubField, Segmented, Switch, Tool } from './ui/Panel';
import { IcoBookmark, IcoCamera, IcoChevron, IcoExpand, IcoKey, IcoMinus, IcoMove, IcoReset, IcoSave, IcoTarget, IcoTrash, IcoX, Svg } from './ui/icons';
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
const input = { background: 'var(--well)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, padding: '0 6px', height: 28, fontSize: 12, width: '100%', boxSizing: 'border-box', minWidth: 0 } as const;
const hint = { color: 'var(--muted)', fontSize: 11, lineHeight: 1.45 } as const;
const IcoAim = () => <Svg><circle cx={12} cy={12} r={7} /><path d="M12 2v4M12 18v4M2 12h4M18 12h4" /></Svg>;

function Triple({ label, title, value, disabled, onChange }: { label: string; title: string; value: Vec3; disabled?: boolean; onChange: (v: Vec3) => void }) {
  return (
    <div title={title} style={{ display: 'grid', gridTemplateColumns: '58px repeat(3, minmax(0, 1fr))', alignItems: 'center', gap: 6 }}>
      <span style={{ ...hint, opacity: disabled ? 0.45 : 1 }}>{label}</span>
      {([0, 1, 2] as const).map((i) => (
        <ScrubField key={i} axis={'XYZ'[i]} value={value[i]} step={0.01} wheelStep={0.1} digits={2} disabled={disabled}
          onChange={(v) => { const next = [...value] as Vec3; next[i] = v; onChange(next); }} />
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
  const focusLine = focusName ? `on ${focusName}, ${info.focusAt.toFixed(2)} m away` : s.focus != null ? `${info.focusAt.toFixed(2)} m away` : `on look-at point, ${info.focusAt.toFixed(2)} m away`;
  const save = () => { cam.saveView(viewName); setViewName(''); };
  const a = cam.keys ? info.anim : null;
  const blurWarn = blurOn && info.blur && !info.blur.supported ? 'Not supported by this graphics driver' : blurOn && info.blur?.supported && info.blur.have < info.blur.want ? `Sharpening ${info.blur.have}/${info.blur.want}` : null;

  return (
    <div>
      {views && <div style={{ marginBottom: 4 }}><Segmented value={views.value} options={views.options} onChange={views.onChange} /></div>}
      {iso && !views && (
        <Line>
          <span style={{ ...hint, flex: 1 }} title="Fixed angle, no lens">Iso camera</span>
          <Tool onClick={cam.free} title="Free camera">Free camera</Tool>
        </Line>
      )}

      <Row id="cam-lens" icon={<IcoCamera size={14} />} name="Lens" state={iso ? 'Fixed' : `${info.lensMm.toFixed(0)} mm, ${info.fovH.toFixed(0)}° wide`}
        action={!iso && s.lens != null ? <Tool onClick={() => cam.set({ lens: null }, { keepFraming: keep })} title="Reset lens"><IcoReset /></Tool> : undefined}>
        {!iso && (<>
          <ScrubField axis="Focal" title="Short is wide, long flattens depth" value={info.lensMm} step={0.5} wheelStep={5} digits={1} unit="mm" min={12} max={300}
            onChange={(v) => cam.set({ lens: v }, { keepFraming: keep })} />
          <Segmented value={s.lens != null && LENSES.includes(s.lens) ? String(s.lens) : ''}
            options={LENSES.map((mm) => ({ id: String(mm), label: String(mm), title: `${mm} mm` }))} onChange={(v) => cam.set({ lens: Number(v) }, { keepFraming: keep })} />
          <Switch on={keep} onChange={setKeep} label="Keep size" title="Camera moves to keep the subject's size" />
        </>)}
      </Row>

      <Row id="cam-position" icon={<IcoMove size={14} />} name="Position" state={`${s.distance.toFixed(2)} m away`}
        action={<Tool onClick={cam.reset} title="Reset camera"><IcoReset /></Tool>}>
        <Line>
          <Tool onClick={cam.fit} title="Fit everyone"><IcoExpand />Fit</Tool>
          <Tool disabled={solved} onClick={cam.aim} title="Aim at selection"><IcoAim />Aim</Tool>
        </Line>
        <Fields cols={2}>
          <ScrubField axis="Dist" title={solved ? 'Set by Keep framed' : 'Distance to look-at point'} value={s.distance} step={0.01} wheelStep={0.1} digits={2} unit="m" min={DIST_MIN} max={DIST_MAX} disabled={solved}
            onChange={(v) => cam.set({ distance: v })} />
          <ScrubField axis="Around" title="0 is front, 180 is behind" value={s.yaw} step={0.5} wheelStep={5} digits={1} unit="°" min={-180} max={180} disabled={iso}
            onChange={(v) => cam.set({ yaw: v })} />
          <ScrubField axis="Height" title="Look down or up" value={s.pitch} step={0.5} wheelStep={5} digits={1} unit="°" min={-60} max={87} disabled={iso}
            onChange={(v) => cam.set({ pitch: v })} />
          <ScrubField axis="Tilt" title="Roll the horizon" value={s.roll} step={0.25} wheelStep={1} digits={1} unit="°" min={-45} max={45} disabled={iso}
            onChange={(v) => cam.set({ roll: v })} />
        </Fields>
        <Triple label="Looks at" title={solved ? 'Set by Keep framed' : 'Look-at point'} value={s.target} disabled={solved} onChange={(v) => cam.set({ target: v })} />
        <Triple label="Camera at" title={solved ? 'Set by Keep framed' : 'Camera position'} value={info.position} disabled={solved || iso} onChange={cam.setPosition} />
      </Row>

      {cam.keys && (() => {
        const k = cam.keys;
        const keyTitle = !a ? 'Key camera at playhead' : a.changed ? 'Unkeyed changes reset when the playhead moves' : 'Key camera (not depth of field)';
        return (
          <Row id="cam-anim" icon={<IcoKey size={14} />} name="Animate" state={a ? `${a.keys} key${a.keys === 1 ? '' : 's'}${a.changed ? ', unkeyed changes' : ''}` : 'Not keyed'} on={!!a?.onKey}
            action={<span className="pz-rowact"><Tool disabled={iso} onClick={k.add} title={keyTitle}><IcoKey size={13} />{a?.onKey ? 'Update' : 'Key'}</Tool></span>}>
            {a && (
              <Line>
                <Tool onClick={() => k.step(-1)} title="Previous camera key"><IcoChevron size={15} rot={90} /></Tool>
                <span style={hint}>Frame {a.frame}</span>
                <Tool onClick={() => k.step(1)} title="Next camera key"><IcoChevron size={15} rot={-90} /></Tool>
                <Gap />
                <Tool disabled={!a.onKey} onClick={k.remove} title="Delete this key"><IcoMinus /></Tool>
                <Tool onClick={() => { if (window.confirm('Delete all camera keys? The camera stays put.')) k.clear(); }} title="Delete all camera keys"><IcoTrash /></Tool>
              </Line>
            )}
          </Row>
        );
      })()}

      <Row id="cam-dof" icon={<IcoTarget size={14} />} name="Depth of field" state={blurOn ? `f/${+s.fstop!.toFixed(1)}` : 'All sharp'} on={blurOn}
        action={<Switch on={blurOn} disabled={iso} onChange={(v) => cam.set({ fstop: v ? (s.fstop ?? 2.8) : null })} label="" title={iso ? 'Not in the iso camera' : 'Blur what is out of focus'} />}
        warn={blurWarn ? <div style={{ ...hint, color: 'var(--warn)', margin: '-4px 0 8px' }}>{blurWarn}</div> : undefined}>
        {blurOn && (<>
          <ScrubField axis="f/" title="Lower blurs more" value={s.fstop!} step={0.02} wheelStep={0.2} digits={2} min={0.05} max={22} onChange={(v) => cam.set({ fstop: v })} />
          <Segmented value={STOPS.includes(s.fstop!) ? String(s.fstop) : ''} options={STOPS.map((f) => ({ id: String(f), label: String(f), title: `f/${f}` }))}
            onChange={(v) => cam.set({ fstop: Number(v) })} />
          <ScrubField axis="Focus" title="Setting this stops following a survivor" value={info.focusAt} step={0.01} wheelStep={0.1} digits={2} unit="m" min={0.2} max={150}
            onChange={(v) => cam.set({ focus: v, focusActor: null })} />
          <Line>
            <Tool active={picking} onClick={() => (picking ? cam.cancelPick() : cam.pickFocus())} title={picking ? 'Click a survivor' : 'Focus on a survivor'}><IcoTarget /></Tool>
            <Tool active={s.focus == null && !s.focusActor} onClick={() => cam.set({ focus: null, focusActor: null })} title="Focus on look-at point"><IcoAim /></Tool>
            <span style={{ ...hint, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={`Sharp ${focusLine}`}>Sharp {focusLine}</span>
          </Line>
        </>)}
      </Row>

      <Row id="cam-views" icon={<IcoBookmark size={14} />} name="Saved views" state={cam.views.length ? `${cam.views.length}` : 'None'}>
        <Line>
          <input value={viewName} onChange={(e) => setViewName(e.target.value)} placeholder={`View ${cam.views.length + 1}`} style={input}
            onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />
          <Tool onClick={save} title="Save view (same name overwrites)"><IcoSave /></Tool>
        </Line>
        {cam.views.map((v) => (
          <div key={v.name} className="pz-row" style={{ display: 'flex', alignItems: 'center', gap: 6, borderRadius: 6 }}>
            <button type="button" onClick={() => cam.applyView(v)} title="Go to this view"
              style={{ flex: 1, minWidth: 0, height: 28, padding: '0 8px', background: 'transparent', color: 'var(--text)', border: 0, fontSize: 12, textAlign: 'left', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {v.name}<span style={{ color: 'var(--muted)', fontSize: 11, marginLeft: 6 }}>{v.shot.lens ? `${+v.shot.lens.toFixed(0)} mm` : 'Standard'}{v.shot.fstop ? ` f/${+v.shot.fstop.toFixed(1)}` : ''}</span>
            </button>
            <button type="button" className="iconbtn danger" onClick={() => cam.deleteView(v.name)} title="Delete view" aria-label="Delete view"><IcoX /></button>
          </div>
        ))}
      </Row>
    </div>
  );
}
