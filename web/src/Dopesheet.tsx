import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { CharacterEngine, LaneKind, SceneKeyRef, PhysicsSummary } from './render/character-engine';
import { KIND_TONE } from './render/physics-overlay';
import type { Interp } from './anim-edit/fcurve';
import { GraphEditor } from './GraphEditor';
import { ClipBar, ClipMenu, plainClipName } from './TimelineClip';
import type { SeqCatalogItem } from './sequence';
import { bindLabel, getSettings, matchBind } from './settings';
import { IconMenu, ToolGroup } from './ui/Panel';
import { IcoCamera, IcoUnfreeze, IcoChevron, IcoCopy, IcoFilter, IcoHere, IcoKey, IcoLoop, IcoMinus, IcoMore, IcoMove, IcoPaste, IcoPause, IcoPin, IcoPlay, IcoPlus, IcoRecord, IcoReset, IcoRestart, IcoSearch, IcoSliders, IcoSnow, IcoTrash, IcoUser, IcoX, Svg } from './ui/icons';

export const keyId = (b: string, t: number) => b + '@' + t; // dopesheet keyframe selection id
export const parseKeySel = (s: Set<string>) => [...s].map((id) => { const i = id.lastIndexOf('@'); return { bone: id.slice(0, i), tick: +id.slice(i + 1) }; });
export const sceneKeyId = (kind: LaneKind, id: string, f: number) => kind + ':' + id + '@' + f;
/** One selection set holds both kinds. Bone names carry no colon, so the prefix is unambiguous. */
export const splitKeySel = (sel: Set<string>) => {
  const bones: { bone: string; tick: number }[] = [], scene: SceneKeyRef[] = [];
  for (const { bone, tick } of parseKeySel(sel)) {
    const c = bone.indexOf(':');
    if (c > 0 && (bone.startsWith('actor:') || bone.startsWith('prop:') || bone.startsWith('camera:'))) scene.push({ kind: bone.slice(0, c) as LaneKind, id: bone.slice(c + 1), frame: tick });
    else bones.push({ bone, tick });
  }
  return { bones, scene };
};

// --- toolbar building blocks -----------------------------------------------------------------
// Press-and-hold to keep stepping: fires once, then repeats after a short delay until release.
function RepeatButton({ onStep, title, className, children }: { onStep: () => void; title: string; className?: string; children: ReactNode }) {
  const ids = useRef<{ to: number; iv: number }>({ to: 0, iv: 0 });
  const stop = () => { clearTimeout(ids.current.to); clearInterval(ids.current.iv); ids.current = { to: 0, iv: 0 }; };
  const start = (e: React.PointerEvent) => { if (e.button !== 0) return; e.preventDefault(); stop(); onStep(); ids.current.to = window.setTimeout(() => { ids.current.iv = window.setInterval(onStep, 55); }, 320); };
  useEffect(() => stop, []);
  return <button type="button" className={className} title={title} aria-label={title} onPointerDown={start} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}>{children}</button>;
}
// A value that reads as formatted text (e.g. "12 fr") but becomes a free-type field on click.
function NumField({ value, display, onCommit, integer, min, max, title, width = 54 }: { value: number; display: string; onCommit: (n: number) => void; integer?: boolean; min?: number; max?: number; title?: string; width?: number }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const commit = () => { setEditing(false); const n = integer ? parseInt(draft, 10) : parseFloat(draft); if (!Number.isNaN(n)) { let v = n; if (min != null) v = Math.max(min, v); if (max != null) v = Math.min(max, v); onCommit(v); } };
  if (editing) return (
    <input autoFocus className="ds-val ds-val-edit" style={{ width }} value={draft} inputMode={integer ? 'numeric' : 'decimal'}
      onChange={(e) => setDraft(e.target.value.replace(integer ? /[^0-9]/g : /[^0-9.]/g, ''))}
      onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); else if (e.key === 'Escape') setEditing(false); }} />
  );
  return <button type="button" className="ds-val" style={{ width }} title={title ?? 'Click to type'} onClick={() => { setDraft(integer ? String(Math.round(value)) : String(value)); setEditing(true); }}>{display}</button>;
}
// One-off icons drawn on a 16-unit grid, scaled into the shared 24-unit icon at the same stroke weight.
const ico = (children: ReactNode) => <Svg><g transform="scale(1.5)" strokeWidth={1.2}>{children}</g></Svg>;
const IcoEnds = () => ico(<><line x1="3" y1="3.5" x2="3" y2="12.5" /><line x1="13" y1="3.5" x2="13" y2="12.5" /><rect x="6.4" y="6.4" width="3.2" height="3.2" transform="rotate(45 8 8)" fill="currentColor" stroke="none" /></>);
const IcoClipEnd = () => ico(<><path d="M12.5 3 V13" /><path d="M2.5 8 H9.5" /><path d="M7 5.5 L9.5 8 L7 10.5" /></>);
const IcoStretch = () => ico(<><path d="M2 8 H14" /><path d="M5 5 L2 8 L5 11" /><path d="M11 5 L14 8 L11 11" /></>);
const IcoFit = () => ico(<><path d="M3 6 V3 H6" /><path d="M13 6 V3 H10" /><path d="M3 10 V13 H6" /><path d="M13 10 V13 H10" /></>);
const IcoPath = () => ico(<><path d="M2.5 12 C5 12 4 5 7 5 S11 11 13.5 11" /><circle cx="2.5" cy="12" r="1.3" fill="currentColor" stroke="none" /><circle cx="13.5" cy="11" r="1.3" fill="currentColor" stroke="none" /></>);
const IcoConstant = () => ico(<path d="M2.5 12 H7.5 V5 H13.5" />);
const IcoLinear = () => ico(<path d="M2.5 12 L7 5 L13.5 10" />);
const IcoBezier = () => ico(<path d="M2.5 12 C6 12 5 5 8 5 S10.5 10 13.5 10" />);
const IcoSmooth = () => ico(<><path d="M2 12.5 C4.5 12.5 5 6 8 6 S11.5 3.5 14 3.5" /><circle cx="5.2" cy="9" r="1" /><circle cx="8" cy="6" r="1" /><circle cx="11" cy="4.6" r="1" /></>);
const IcoGraph = () => ico(<><path d="M2.5 12.5 C5.5 12.5 6 3.5 9 3.5 S11.5 9 13.5 9" /><line x1="2.5" y1="14" x2="13.5" y2="14" strokeWidth={0.8} /></>);
const IcoDope = () => ico(<path d="M5 2.8 L7.2 5 L5 7.2 L2.8 5 Z M11 2.8 L13.2 5 L11 7.2 L8.8 5 Z M8 8.8 L10.2 11 L8 13.2 L5.8 11 Z" />);
const IcoFlag = () => ico(<path d="M4 14 V2.5 M4 3 H11.5 L9.7 5.8 L11.5 8.5 H4" />);
const IcoSwap = () => ico(<path d="M3 5.5 H13 M10.5 3 L13 5.5 L10.5 8 M13 10.5 H3 M5.5 8 L3 10.5 L5.5 13" />);

/** The timeline sits outside the panel layout context, so its tools take the phone flag directly. */
export function SheetTool({ m, title, on, rec, disabled, onClick, children }: { m?: boolean; title: string; on?: boolean; rec?: boolean; disabled?: boolean; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void; children: ReactNode }) {
  return (
    <button type="button" className={`pz-tool${rec && on ? ' pz-danger' : ''}${m ? ' pz-mobile' : ''}`} title={title} aria-label={title} aria-pressed={on} disabled={disabled} onClick={onClick}>{children}</button>
  );
}
function Seg<T extends string>({ m, value, options, onChange }: { m?: boolean; value: T | null; options: { id: T; icon: ReactNode; title: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" className="pz-group">
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={o.id === value} title={o.title} aria-label={o.title} className={`pz-seg${m ? ' pz-mobile' : ''}`} style={{ padding: m ? '0 10px' : '0 6px' }} onClick={() => onChange(o.id)}>{o.icon}</button>
      ))}
    </div>
  );
}
function Stepper({ icon, title, minus, plus, onMinus, onPlus, children }: { icon: ReactNode; title: string; minus: string; plus: string; onMinus: () => void; onPlus: () => void; children: ReactNode }) {
  return (
    <span className="pz-group ds-stepper" title={title}>
      <span className="ds-pre">{icon}</span>
      <RepeatButton className="pz-tool ds-step" title={minus} onStep={onMinus}><IcoMinus size={13} /></RepeatButton>
      {children}
      <RepeatButton className="pz-tool ds-step" title={plus} onStep={onPlus}><IcoPlus size={13} /></RepeatButton>
    </span>
  );
}
function SecHead({ h, label, open, onClick, extra }: { h: number; label: string; open: boolean; onClick: () => void; extra?: ReactNode }) {
  return (
    <div style={{ height: h, display: 'flex', alignItems: 'center', gap: 4, userSelect: 'none', overflow: 'hidden', whiteSpace: 'nowrap' }}>
      <button type="button" className="pz-rowbtn" onClick={onClick} aria-expanded={open} title={open ? 'Collapse' : 'Expand'} style={{ flex: '0 1 auto', gap: 4, fontSize: 11, fontWeight: 600, lineHeight: 1, color: 'var(--muted)' }}>
        <IcoChevron size={9} rot={open ? 0 : -90} />{label}
      </button>
      {extra}
    </div>
  );
}

/** A lane of named events placed as fractions of the clip, e.g. a linked app's markers. */
export type EventLane = {
  label: string;
  items: { label: string; title: string; timePc: number }[];
  palette: { group: string; label: string }[];
  onAdd: (paletteIndex: number, timePc: number) => void;
  onMove: (index: number, timePc: number) => void;
  onRemove: (index: number) => void;
};

export type TimelineSeq = { catalog: SeqCatalogItem[]; currentId: string | null; build: (actorId: string) => void; building: string | null };

type DopesheetProps = {
  seq?: TimelineSeq | null;
  engine: CharacterEngine;
  boneTick: number;                                             // parent bumps this to force a re-read of engine values
  bump: () => void;                                             // request a parent re-render after mutating the engine
  keySel: Set<string>;
  setKeySel: React.Dispatch<React.SetStateAction<Set<string>>>;
  scrubbingRef: React.MutableRefObject<boolean>;                // shared with the transport scrub + onFrame
  playheadRef: React.RefObject<HTMLDivElement>;                 // positioned by the parent's onFrame without a re-render
  trackGeomRef: React.MutableRefObject<{ pad: number; usable: number; frames: number }>; // scene-frame->px mapping, read by onSceneFrame
  onToast: (msg: string) => void;
  playing: boolean; onTogglePlay: () => void; onReplay: () => void; // transport (folded into the toolbar so it's all one row)
  loop: boolean; onToggleLoop: () => void;
  speed: number; onSpeed: (s: number) => void;
  isMobile?: boolean;                                           // wrap the toolbar + drop the growing spacers on a narrow screen
  onClose?: () => void;                                         // present when the sheet is open outside pose editing
  events?: EventLane | null;
  physics?: PhysicsSummary | null;                              // support intervals drawn under the ruler while the physics view is on
  posing?: boolean;                                             // the pose editor is open: other survivors fold away unless the viewer chose otherwise
  clipLabel?: (name: string) => string;                         // the readable name a clip goes by on its bar
};
const PHYS_LABEL = { air: 'airborne', weak: 'weak support', strong: 'support' } as const;

export function Dopesheet({ engine, boneTick, bump, keySel, setKeySel, scrubbingRef, playheadRef, trackGeomRef, onToast, playing, onTogglePlay, onReplay, loop, onToggleLoop, speed, onSpeed, isMobile, onClose, events = null, physics = null, seq = null, posing = false, clipLabel = plainClipName }: DopesheetProps) {
  const [clipMenu, setClipMenu] = useState<{ id: string; left: number; bottom: number } | null>(null);
  const [evOpen, setEvOpen] = useState(true);
  const [evSel, setEvSel] = useState<number | null>(null);
  const [evDrag, setEvDrag] = useState<{ i: number; tp: number; moved: boolean } | null>(null);
  const [evMenu, setEvMenu] = useState(false);
  const evAt = useRef({ left: 10, bottom: 200 }); // the sheet clips its children, so the menu floats in the window above the button that opened it
  const toggleEvMenu = (el: Element) => {
    const r = el.getBoundingClientRect();
    evAt.current = { left: Math.max(8, Math.min(r.left, window.innerWidth - 260)), bottom: Math.max(8, window.innerHeight - r.top + 6) };
    setEvMenu((m) => !m);
  };
  const [zoom, setZoom] = useState(1);            // horizontal zoom (1 = fit)
  const [mode, setMode] = useState<'dope' | 'graph'>(() => { try { return localStorage.getItem('pz-ds-mode') === 'graph' ? 'graph' : 'dope'; } catch { return 'dope'; } });
  const hoverRef = useRef(false);
  const [mobMore, setMobMore] = useState(false);  // mobile: reveal the advanced controls (retime/trim/zoom/toggles/speed)
  const [showPaths, setShowPaths] = useState(() => engine.showPathsOn());
  // The scene section lists one lane per survivor; null = just the selected one once the scene is a crowd.
  const [soloPref, setSoloPref] = useState<boolean | null>(() => { const v = localStorage.getItem('pz-ds-solo'); return v === '1' ? true : v === '0' ? false : null; });
  const [selOnly, setSelOnly] = useState(true);   // per-bone rows show only the selected bone(s), not the whole chain a handle drives
  const autoKey = engine.autoKeyOn();                                     // posing writes a key at the current time; read live so the hotkey and the button agree
  const [markerSel, setMarkerSel] = useState<number | null>(null);
  const [markerEdit, setMarkerEdit] = useState<number | null>(null);
  const [markerDrag, setMarkerDrag] = useState<{ tick: number; to: number; x0: number; moved: boolean } | null>(null);
  const [autoEnds, setAutoEnds] = useState(() => engine.autoEndpointsOn()); // first edit of a bone keys the first + last frame
  const [keyDrag, setKeyDrag] = useState<{ bone: string; from: number; grabFrac: number; curFrac: number } | null>(null); // a keyframe (group) being dragged
  const [freezeDrag, setFreezeDrag] = useState<{ key: string; tick: number } | null>(null); // a frozen part's start being dragged
  const [freezeSel, setFreezeSel] = useState<string | null>(null); // the frozen part lane clicked last
  const selFreezeRef = useRef<string[] | null>(null);
  const [keyBox, setKeyBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null); // rubber-band box (ruler-local px)
  const [viewW, setViewW] = useState(0);            // scroll-viewport width, so the timeline can fill the panel and grey the area past the animation end
  const scrollRef = useRef<HTMLDivElement>(null);   // horizontal scroll viewport
  const rulerRef = useRef<HTMLDivElement>(null);    // track area, for mapping cursor x to a tick
  const fittedRef = useRef(false);
  const autoFitRef = useRef(true);                  // keep the whole scene in view as it grows, until the user zooms by hand                  // fit-to-panel done once the viewport width is known
  const thumbRef = useRef<HTMLDivElement>(null);    // custom slim scrollbar thumb
  const thumbDragRef = useRef<{ startX: number; startLeft: number } | null>(null);
  const panRef = useRef<{ startX: number; startLeft: number; startY: number; startTop: number } | null>(null); // middle-mouse drag pan (X + Y)
  const boxRef = useRef<{ x0: number; y0: number } | null>(null);
  const endDragRef = useRef(false);                  // dragging the clip-end marker on the timeline
  const zoomRef = useRef(1);                          // live zoom for the native wheel handler (avoids a stale closure)
  const baseWidthRef = useRef(1);                     // timeline width in px at zoom 1 (px-per-frame * frames)
  const pendingScrollRef = useRef<number | null>(null); // scrollLeft to apply after a wheel-zoom re-render (cursor-anchored)
  zoomRef.current = zoom;
  const [sections, setSections] = useState<{ scene: boolean; bones: boolean }>(() => {
    try { const v = JSON.parse(localStorage.getItem('pz-ds-sections') || ''); if (v && typeof v === 'object') return { scene: !!v.scene, bones: !!v.bones }; } catch { /* default */ }
    return { scene: false, bones: false };
  });
  const [lanesH, setLanesH] = useState(() => { const v = parseInt(localStorage.getItem('pz-ds-lanes') || '', 10); return Number.isFinite(v) && v >= 60 && v <= 600 ? v : 168; }); // resizable max height of the bone-lane area; overflow scrolls
  const lanesVpRef = useRef<HTMLDivElement>(null);  // vertical scroll viewport for the per-bone lanes
  const gutterVpRef = useRef<HTMLDivElement>(null); // the bone-label column, scrolled in lockstep with the lanes
  const resizeRef = useRef<{ startY: number; startH: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(Infinity); // tallest the lanes can get; the pose editor panel and compass live in the rest of the viewport
  useLayoutEffect(() => {
    const bar = rootRef.current?.parentElement, host = bar?.offsetParent as HTMLElement | null | undefined;
    if (!bar || !host) return;
    const measure = () => { const vp = lanesVpRef.current; if (!vp) return; setRoom(Math.round(host.clientHeight * (!isMobile ? 0.6 : host.clientHeight < 420 ? 0.2 : 0.4)) - (bar.offsetHeight - vp.offsetHeight)); };
    const ro = new ResizeObserver(measure); ro.observe(host); ro.observe(bar); measure();
    return () => ro.disconnect();
  }, [isMobile]);
  const lanesShown = isMobile && room < 60 ? 0 : Math.max(60, Math.min(lanesH, room)); // a phone on its side has no room for lanes: the summary row still shows and scrubs the keys
  const syncGutterScroll = useCallback(() => { const vp = lanesVpRef.current, g = gutterVpRef.current; if (vp && g) g.scrollTop = vp.scrollTop; }, []); // labels follow the lanes' vertical scroll
  useEffect(() => { localStorage.setItem('pz-ds-lanes', String(lanesH)); }, [lanesH]);
  useEffect(() => { localStorage.setItem('pz-ds-sections', JSON.stringify(sections)); }, [sections]);
  useEffect(() => { try { localStorage.setItem('pz-ds-mode', mode); } catch { /* storage blocked */ } }, [mode]);
  const toggleMode = useCallback(() => setMode((m) => m === 'dope' ? 'graph' : 'dope'), []);
  useEffect(() => { // Ctrl+Tab over the sheet swaps to the graph editor, as in Blender; the graph editor handles its own
    if (mode !== 'dope') return;
    const onKey = (e: KeyboardEvent) => { if (hoverRef.current && e.ctrlKey && e.key === 'Tab') { e.preventDefault(); e.stopImmediatePropagation(); toggleMode(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [mode, toggleMode]);
  const allKeyIdsRef = useRef<() => string[]>(() => []);
  useEffect(() => { // A over the sheet selects every visible key, Alt+A clears; over the 3D view the viewer selects nodes instead
    if (mode !== 'dope') return;
    const onKey = (e: KeyboardEvent) => {
      if (!hoverRef.current) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const k = getSettings().keys;
      if (matchBind(e, k.selectAll)) { e.preventDefault(); e.stopImmediatePropagation(); setKeySel(new Set(allKeyIdsRef.current())); }
      else if (matchBind(e, k.deselectAll)) { e.preventDefault(); e.stopImmediatePropagation(); setKeySel(new Set()); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [mode, setKeySel]);
  useLayoutEffect(() => { syncGutterScroll(); }, [lanesH, syncGutterScroll]);
  const updateThumb = useCallback(() => { // size + place the custom thumb from the scroll state; hidden when nothing overflows
    const sc = scrollRef.current, th = thumbRef.current; if (!sc || !th) return;
    const cw = sc.clientWidth, sw = sc.scrollWidth;
    if (sw <= cw + 1) { th.style.display = 'none'; return; } // nothing to scroll
    th.style.display = 'block';
    th.style.width = `${(cw / sw) * 100}%`;
    th.style.left = `${(sc.scrollLeft / sw) * 100}%`;
  }, []);
  useLayoutEffect(() => { if (pendingScrollRef.current != null && scrollRef.current) { scrollRef.current.scrollLeft = pendingScrollRef.current; pendingScrollRef.current = null; } updateThumb(); }, [zoom, updateThumb]); // apply a cursor-anchored zoom, then resize the thumb
  // Fit all frames to the panel once the viewport width is known. On mobile the bottom bar has not laid out
  // when the mount effect first runs (clientWidth 0), so re-run when viewW is measured, then only once.
  useLayoutEffect(() => { if (fittedRef.current) return; const cw = scrollRef.current?.clientWidth || viewW; if (cw > 2 && baseWidthRef.current > 0) { fittedRef.current = true; pendingScrollRef.current = 0; setZoom(Math.max(0.02, (cw - 2) / baseWidthRef.current)); } }, [viewW]);
  useEffect(() => { // wheel: zoom in/out, anchored to the cursor (Blender-style; native listener so preventDefault works)
    const el = scrollRef.current; if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const z = zoomRef.current, bw = baseWidthRef.current;
      const rect = el.getBoundingClientRect(), cursorX = e.clientX - rect.left, innerW = bw * z;
      const frac = innerW > 0 ? (el.scrollLeft + cursorX) / innerW : 0;
      const nz = Math.max(0.02, Math.min(40, +(z * (e.deltaY < 0 ? 1.25 : 1 / 1.25)).toFixed(3)));
      pendingScrollRef.current = frac * (bw * nz) - cursorX; // keep the frame under the cursor fixed
      autoFitRef.current = false;
      setZoom(nz);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);
  useEffect(() => { const el = scrollRef.current; if (!el) return; const ro = new ResizeObserver(() => setViewW(el.clientWidth)); ro.observe(el); setViewW(el.clientWidth); return () => ro.disconnect(); }, []); // track the viewport width so the ruler can fill it

  void boneTick; const eng = engine;
  const tl = eng.keyframeTimeline(); const [lo, hi] = tl.range; const span = Math.max(1, hi - lo);
  const st = eng.sceneTimeline();
  const frames = tl.frames;                            // real (rounded) frame ticks within the clip range
  const frameStep = tl.frameCount > 1 ? Math.max(1e-3, (tl.scaledEnd - lo) / (tl.frameCount - 1)) : Math.max(1, span); // tick interval between clip frames
  // The ruler is SCENE frames. With one survivor at offset 0, speed 1 and the scene length taken from
  // the clip, these are the same numbers the clip-frame labels always showed.
  const SF = Math.max(1, st.frames);
  const baseWidth = Math.max(140, (SF + 1) * 14); baseWidthRef.current = baseWidth; // px at zoom 1, proportional to the scene length
  const innerW = baseWidth * zoom;
  const PAD = 6, PAD_R = PAD + 12, usable = Math.max(1, innerW - PAD - PAD_R); trackGeomRef.current = { pad: PAD, usable, frames: SF }; // inset so edge diamonds/labels stay inside the track; the right inset also clears the bone lanes' scrollbar, which would swallow clicks on last-frame keys
  const xOfF = (f: number) => PAD + (f / SF) * usable;  // the ONE scene-frame -> x mapping
  // Where the active survivor's clip sits on the scene ruler, and back again for editing its keys.
  const cs = st.clip;
  const tickToF = (tick: number, loop = 0) => cs ? cs.start + loop * cs.len + ((tick - cs.lo) / Math.max(1e-6, cs.hi - cs.lo)) * cs.len : tick;
  const fToTick = (f: number) => cs ? cs.lo + ((f - cs.start) / Math.max(1e-6, cs.len)) * (cs.hi - cs.lo) : f;
  const dfToTick = (df: number) => cs ? df * (cs.hi - cs.lo) / Math.max(1e-6, cs.len) : df;
  const xOfTick = (t: number) => xOfF(tickToF(t));
  const clampZoom = (z: number) => Math.max(0.02, Math.min(40, +z.toFixed(3)));
  useLayoutEffect(() => { // the scene grew or shrank (a clip moved, a sequence was built): keep it all in view
    if (!fittedRef.current || !autoFitRef.current) return;
    const cw = scrollRef.current?.clientWidth; if (!cw) return;
    pendingScrollRef.current = 0; setZoom(Math.max(0.02, (cw - 2) / baseWidth));
  }, [SF]); // eslint-disable-line react-hooks/exhaustive-deps
  const doFit = () => { autoFitRef.current = true; const cw = scrollRef.current?.clientWidth; if (cw) { pendingScrollRef.current = 0; setZoom(Math.max(0.02, (cw - 2) / baseWidth)); requestAnimationFrame(updateThumb); } };
  const kid = keyId, parseSel = parseKeySel;
  const selSet = selOnly ? new Set(eng.selectedBoneNames()) : null; // per-bone rows: only the bone(s) actually selected
  type Lane = (typeof tl.tracks)[number] & { freeze?: (typeof tl.boneFreeze)[number] };
  const freezeLanes: Lane[] = tl.boneFreeze.map((g) => ({ bone: `freeze:${g.bones.join(",")}`, keys: [], autoKeys: [], freeze: g }));
  const selTargets = eng.freezeTargets(eng.selectedBoneNames());
  const selFrozen = selTargets.length > 0 && selTargets.every((b) => eng.boneFreezeTick(b) != null);
  const keyTracks = (selSet ? tl.tracks.filter((t) => selSet.has(t.bone) || (t.grip && [...selSet].some((b) => eng.gripHandFor(b) === t.grip!.hand || eng.followLaneFor(b) === t.bone || eng.contactFor(b) === t.grip!.hand))) : tl.tracks).filter((t) => t.keys.length);
  const tracks: Lane[] = [...freezeLanes, ...keyTracks];
  const partner = eng.pairPartnerLane();
  const objLanes = st.lanes.filter((L) => L.kind !== 'camera').length;
  const solo = soloPref ?? (posing || objLanes > 12), activeLane = eng.activeActorId();
  const sceneLanes = solo ? st.lanes.filter((L) => L.kind === 'camera' || (L.kind === 'actor' && L.id === activeLane)) : st.lanes;
  const folded = solo ? objLanes - sceneLanes.filter((L) => L.kind !== 'camera').length : 0; // survivors and props tucked into the "others" row
  const actorCount = st.lanes.filter((L) => L.kind === 'actor').length;
  const activeName = st.lanes.find((L) => L.kind === 'actor' && L.id === activeLane)?.label ?? 'Survivor';
  const activeClip = st.lanes.find((L) => L.kind === 'actor' && L.id === activeLane)?.clip;
  const activeClipName = activeClip && activeClip.len > 0 && !activeClip.segments ? clipLabel(activeClip.name) : null;
  const makeActive = (id: string) => { if (id !== activeLane) { eng.setActiveActorId(id); bump(); } };
  const toggleSolo = () => { const next = !solo; setSoloPref(next); try { localStorage.setItem('pz-ds-solo', next ? '1' : '0'); } catch { /* per-viewer convenience only */ } };
  const selRefs = parseKeySel(keySel).map(({ bone, tick }) => ({ owner: bone, t: tick }));
  const interpNow = selRefs.length ? eng.keyCurveState(selRefs).interp : null;
  const setInterp = (interp: Interp) => { eng.setKeyCurves(selRefs, { interp }); bump(); };
  const fracAt = (clientX: number) => { const r = rulerRef.current?.getBoundingClientRect(); return r && r.width > 0 ? Math.max(0, Math.min(1, (clientX - r.left - PAD) / usable)) : 0; };
  const snap = (tick: number) => frames.length ? frames.reduce((best, f) => Math.abs(f - tick) < Math.abs(best - tick) ? f : best, frames[0]) : Math.round(tick);
  const frameAt = (clientX: number) => Math.max(0, Math.min(SF, Math.round(fracAt(clientX) * SF))); // the playhead and scene keys snap to whole scene frames
  const mono = 'ui-monospace,SFMono-Regular,Menlo,monospace';
  const pxPerFrame = usable / SF;                                                   // px between scene-frame lines
  const gridStep = Math.max(1, Math.ceil(6 / Math.max(0.01, pxPerFrame)));           // keep >= ~6px between drawn lines
  const labelStep = gridStep * Math.max(1, Math.round(48 / (pxPerFrame * gridStep))); // a frame number roughly every 48px
  const HEAD = 19, LANE = 15, SUM = 15, SECH = 16;  // ruler header, lane, summary and section-header heights (px)
  const ACT = 22, OTH = 16;                          // a survivor's row (its clip, with position keys on the bar's top edge) and the folded "others" row
  const laneH = (L: (typeof sceneLanes)[number]) => (L.kind === 'actor' ? ACT : LANE);
  const sceneTops = sceneLanes.reduce<number[]>((acc, _L, i) => { acc.push(i ? acc[i - 1] + laneH(sceneLanes[i - 1]) : 0); return acc; }, []);
  const sceneLanesH = sceneLanes.reduce((sum, L) => sum + laneH(L), 0);
  const sceneBlockH = SECH + (sections.scene ? 0 : sceneLanesH + (folded ? OTH : 0) + (partner ? LANE : 0)); // the SCENE section, pinned above the scrolling bone lanes
  const EVL = 28, evBlockH = events ? SECH + (evOpen ? EVL : 0) : 0;
  const bonesTop = sceneBlockH + evBlockH + SECH;
  const sceneLaneTop = (i: number) => HEAD + SECH + (sceneTops[i] ?? 0);
  const laneTop = (ti: number) => HEAD + bonesTop + SUM + ti * LANE; // y of bone lane `ti` inside the ruler
  const summaryTicks = [...new Set(tl.tracks.flatMap((t) => t.keys))].sort((a, b) => a - b);
  const gutterW = isMobile ? 0 : 92;
  const frameIds = (tick: number) => tl.tracks.filter((t) => t.keys.includes(tick) || t.autoKeys.includes(tick)).map((t) => kid(t.bone, tick));
  allKeyIdsRef.current = () => {
    const ids = summaryTicks.flatMap(frameIds);
    for (const t of tracks) for (const tick of t.keys) ids.push(kid(t.bone, tick));
    if (!sections.scene) for (const L of sceneLanes) for (const k of L.keys) ids.push(sceneKeyId(L.kind, L.id, k.frame));
    return ids;
  };
  const SUMMARY = 'sum'; // sentinel keyDrag.bone for a whole-frame (summary) drag
  const fullW = Math.max(innerW, viewW);
  const lastX = xOfF(SF);                           // the scene end; everything to its right is greyed
  const clipEndX = cs ? xOfF(cs.start + cs.len) : lastX; // where the ACTIVE clip ends on the scene ruler
  // Scene-frame lines, plus a guaranteed line under every key so nothing floats between them.
  const gridLines: { key: number; x: number; label: number; major: boolean; beyond: boolean }[] = [];
  for (let i = 0; i <= SF; i++) { if (i % gridStep) continue; gridLines.push({ key: i, x: xOfF(i), label: i, major: i % labelStep === 0, beyond: false }); }
  for (let i = SF + gridStep; ; i += gridStep) { const x = xOfF(i); if (x >= fullW) break; gridLines.push({ key: i, x, label: i, major: i % labelStep === 0, beyond: true }); }
  for (const t of summaryTicks) if (t >= lo && t <= hi) gridLines.push({ key: 1e6 + t, x: xOfTick(t), label: 0, major: false, beyond: false });
  const endFrames = tl.clipEnd != null ? Math.max(2, Math.round((tl.clipEnd - lo) / frameStep) + 1) : tl.frameCount; // the clip end as a CLIP frame count
  const frameNo = (tick: number) => Math.round((tick - lo) / frameStep) + 1; // a tick as a CLIP frame number
  const freezeFrame = tl.freezeAt != null ? frameNo(tl.freezeAt) : null;
  const freezeTickAt = (clientX: number) => Math.max(lo, Math.min(tl.scaledEnd, snap(fToTick(fracAt(clientX) * SF))));
  const freezeHere = () => { eng.setBonesFrozen(selTargets, eng.currentTick()); bump(); };
  const unfreezeGroup = (bones: string[]) => { eng.setBonesFrozen(bones, null); bump(); };
  const selFreezeTitle = !selTargets.length ? 'Select a handle first' : selFrozen ? 'Move freeze to playhead' : 'Freeze selected at playhead';
  const selFreeze = freezeLanes.find((l) => l.bone === freezeSel)?.freeze ?? null;
  selFreezeRef.current = selFreeze?.bones ?? null;
  const pickFreeze = (key: string) => { setFreezeSel(key); if (keySel.size) setKeySel(new Set()); };
  const setEndFrames = (n: number) => { eng.setClipEnd(Math.round(lo + (Math.max(2, n) - 1) * frameStep)); bump(); };
  const fracAtFree = (clientX: number) => { const r = rulerRef.current?.getBoundingClientRect(); return r && r.width > 0 ? Math.max(0, (clientX - r.left - PAD) / usable) : 0; }; // no upper clamp: the scene follows the clip, so its end IS the ruler edge
  type KeyDrag = NonNullable<typeof keyDrag>;
  const selSplit = splitKeySel(keySel);
  // The whole selection moves as one block: the shift is clamped so no selected key leaves the clip range (bones) or goes below frame 0 (scene).
  const dragFrames = (kd: KeyDrag) => {
    let min = -Infinity, max = Infinity;
    for (const k of selSplit.bones) { const f = tickToF(k.tick); min = Math.max(min, tickToF(lo) - f); max = Math.min(max, tickToF(hi) - f); }
    for (const k of selSplit.scene) min = Math.max(min, -k.frame);
    return Math.max(min, Math.min(max, (kd.curFrac - kd.grabFrac) * SF));
  };
  const commitKeyDrag = (kd: KeyDrag) => {
    const dF = dragFrames(kd), ref = kd.bone.includes(':') ? selSplit.bones[0]?.tick : kd.from;
    const dt = ref == null ? 0 : snap(ref + dfToTick(dF)) - ref, d = Math.round(dF);
    const next = new Set<string>();
    if (dt !== 0 && selSplit.bones.length) for (const m of eng.moveKeys(selSplit.bones, dt)) next.add(kid(m.bone, m.tick));
    if (d !== 0 && selSplit.scene.length) for (const m of eng.moveSceneKeys(selSplit.scene, d)) next.add(sceneKeyId(m.kind, m.id, m.frame));
    if (next.size) { setKeySel(next); bump(); }
    setKeyDrag(null);
  };
  const evSpan = Math.max(1, hi - lo);
  const evX = (tp: number) => xOfTick(lo + Math.max(0, Math.min(1, tp)) * evSpan);
  const evNudge = (tp: number, frames: number) => Math.round(Math.max(0, Math.min(1, tp + (frames * frameStep) / evSpan)) * 10000) / 10000;
  const evKey = (e: React.KeyboardEvent<HTMLButtonElement>, i: number, tp: number) => {
    if (!events) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault(); e.stopPropagation();
      const next = evNudge(tp, (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1));
      if (next !== tp) events.onMove(i, next);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault(); e.stopPropagation();
      const lane = e.currentTarget.parentElement;
      events.onRemove(i); setEvSel(null);
      window.setTimeout(() => (lane?.querySelectorAll<HTMLElement>('button')[Math.max(0, i - 1)])?.focus(), 0);
    }
  };
  const evTpAt = (clientX: number) => Math.round(Math.max(0, Math.min(1, (snap(fToTick(fracAt(clientX) * SF)) - lo) / evSpan)) * 10000) / 10000;
  useEffect(() => {
    if (evSel == null || !events) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || (e.key !== 'Delete' && e.key !== 'Backspace')) return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      e.preventDefault(); events.onRemove(evSel); setEvSel(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [evSel, events]);
  useEffect(() => { if (keySel.size) setFreezeSel(null); }, [keySel]);
  useEffect(() => {
    if (markerSel == null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      e.preventDefault(); e.stopImmediatePropagation(); eng.removeMarker(markerSel); setMarkerSel(null); bump();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [markerSel, eng, bump]);
  useEffect(() => {
    if (!freezeSel) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      const bones = selFreezeRef.current; if (!bones) return;
      e.preventDefault(); e.stopImmediatePropagation(); // the viewer's own Delete would remove a selected prop instead
      eng.setBonesFrozen(bones, null); setFreezeSel(null); bump();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [freezeSel, eng, bump]);
  const endTickFromX = (clientX: number) => { const t = fToTick(fracAtFree(clientX) * SF); const g = frameStep > 0 ? lo + Math.round((t - lo) / frameStep) * frameStep : Math.round(t); return Math.round(Math.max(lo + frameStep * 1.5, g)); }; // cursor -> clip end tick (unclamped, so dragging right extends)
  const m = !!isMobile;
  const toggleAutoKey = () => { eng.setAutoKey(!autoKey); bump(); };
  const addMarker = () => { const mk = eng.addMarkerAtPlayhead(); if (mk) { setMarkerSel(mk.tick); bump(); } };
  const toggleAutoEnds = () => { const n = !autoEnds; setAutoEnds(n); eng.setAutoEndpoints(n); };
  const keyPose = () => { eng.addKeyAtCurrent(); bump(); };
  const lengthCtl = (
    <Stepper icon={<IcoStretch />} title="Clip speed" minus="Shorter" plus="Longer"
      onMinus={() => { eng.setLengthScale(eng.lengthScaleOf() / 1.06); bump(); }} onPlus={() => { eng.setLengthScale(eng.lengthScaleOf() * 1.06); bump(); }}>
      <NumField value={tl.lengthScale} display={`${tl.lengthScale.toFixed(2)}x`} width={m ? 52 : 44} title="Length multiplier" onCommit={(n) => { eng.setLengthScale(n); bump(); }} />
    </Stepper>
  );
  const endCtl = (<>
    <Stepper icon={<IcoClipEnd />} title="Clip end" minus="Trim a frame" plus="Extend a frame" onMinus={() => { eng.nudgeClipEnd(-1); bump(); }} onPlus={() => { eng.nudgeClipEnd(1); bump(); }}>
      <NumField value={endFrames} display={String(endFrames)} integer min={2} width={m ? 48 : 36} title="End frame" onCommit={setEndFrames} />
    </Stepper>
    {tl.clipEnd != null && <SheetTool m={m} title="Reset to full length" onClick={() => { eng.setClipEnd(null); bump(); }}><IcoReset /></SheetTool>}
  </>);
  const freezeCtl = (
    <ToolGroup>
      <SheetTool m={m} on={tl.freezeAt != null} title={`${freezeFrame != null ? `Whole body frozen at frame ${freezeFrame}. Click to move to playhead` : 'Freeze whole body at playhead'} (${bindLabel(getSettings().keys.freezeBody)})`} onClick={() => { eng.setFreezeAt(eng.currentTick()); bump(); }}><IcoSnow /></SheetTool>
      {tl.freezeAt != null && <SheetTool m={m} title="Unfreeze whole body" onClick={() => { eng.setFreezeAt(null); bump(); }}><IcoUnfreeze /></SheetTool>}
      <SheetTool m={m} on={selFrozen} disabled={!selTargets.length} title={selFreezeTitle} onClick={freezeHere}><IcoPin /></SheetTool>
      {selFrozen && <SheetTool m={m} title="Unfreeze selected" onClick={() => unfreezeGroup(selTargets)}><IcoUnfreeze /></SheetTool>}
    </ToolGroup>
  );
  const eventCtl = events && <SheetTool m={m} on={evMenu} title="Add event" onClick={(e) => toggleEvMenu(e.currentTarget)}><IcoFlag /></SheetTool>;
  const zoomCtl = (
    <Stepper icon={<IcoSearch size={13} />} title="Zoom (or scroll)" minus="Zoom out" plus="Zoom in" onMinus={() => { autoFitRef.current = false; setZoom((z) => clampZoom(z / 1.15)); }} onPlus={() => { autoFitRef.current = false; setZoom((z) => clampZoom(z * 1.15)); }}>
      <span className="ds-val" style={{ width: m ? 46 : 40, cursor: 'default' }}>{zoom < 1 ? zoom.toFixed(2) : zoom.toFixed(1)}x</span>
    </Stepper>
  );
  const speedCtl = (
    <select value={speed} onChange={(e) => onSpeed(Number(e.target.value))} title="Playback speed" style={{ height: m ? 40 : 28, boxSizing: 'border-box', background: 'var(--well)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, padding: '0 6px', fontSize: 12, fontFamily: mono, cursor: 'pointer' }}>
      {[0.25, 0.5, 1, 2].map((s) => <option key={s} value={s}>{s}x</option>)}
    </select>
  );
  const grp = { display: 'inline-flex', alignItems: 'center', gap: 6 } as const;
  return (
    <div ref={rootRef} style={{ position: 'relative', padding: '8px 10px 9px', borderBottom: '1px solid var(--line)', userSelect: 'none', WebkitUserSelect: 'none' }} onPointerEnter={() => { hoverRef.current = true; }} onPointerLeave={() => { hoverRef.current = false; }}>
      <style>{`
        .ds-lbl{font-size:11px;font-weight:600;color:var(--muted)}
        .ds-chip{flex-shrink:0;white-space:nowrap;font-size:11px;font-weight:600;color:var(--muted);font-variant-numeric:tabular-nums;padding:2px 8px;border:1px solid var(--line);border-radius:999px}
        .ds-bar .pz-group>.pz-tool{height:24px;min-width:24px;padding:0 4px;border-radius:6px}
        .ds-pre{display:grid;place-items:center;padding:0 2px 0 5px;color:var(--muted)}
        .ds-stepper .ds-step{height:24px;min-width:22px;padding:0;border-radius:6px}
        .ds-val{box-sizing:border-box;height:24px;padding:0 2px;margin:0;border:0;border-radius:4px;background:transparent;color:var(--text);font-size:12px;font-variant-numeric:tabular-nums;font-family:${mono};display:inline-flex;align-items:center;justify-content:center;cursor:text;transition:background .12s}
        .ds-val:hover{background:var(--raised)}
        .ds-val-edit{display:inline-block;text-align:center;outline:none;background:var(--accent-soft)}
        .ds-key{transition:transform .08s ease}
        .ds-frz{position:absolute;top:0;bottom:0;width:11px;margin-left:-5.5px;cursor:ew-resize;touch-action:none;z-index:3}
        .ds-frz>div{position:absolute;left:50%;top:2px;bottom:2px;width:3px;margin-left:-1.5px;border-radius:4px;background:#96e6ff;transition:width .1s,margin-left .1s}
        .ds-frz:hover>div{width:5px;margin-left:-2.5px}
        .ds-frz[data-sel]>div{background:var(--sel)}
        .ds-frzx{flex-shrink:0;width:13px;height:13px;display:grid;place-items:center;border-radius:4px;color:rgba(150,230,255,.55);cursor:pointer}
        .ds-frzx:hover{color:var(--danger)}
        .ds-key:hover{transform:rotate(45deg) scale(1.3)!important;z-index:2}
        .ds-mob .ds-stepper .ds-step{height:36px;min-width:32px}
        .ds-mob .ds-val{height:36px}
        .ds-scroll::-webkit-scrollbar{display:none}
        .ds-lanes{scrollbar-width:thin;scrollbar-color:var(--line) transparent}
        .ds-lanes::-webkit-scrollbar{width:9px;height:0}
        .ds-lanes::-webkit-scrollbar-thumb{background:var(--line);border-radius:999px;border:2px solid transparent;background-clip:content-box}
        .ds-lanes::-webkit-scrollbar-thumb:hover{background:var(--muted);background-clip:content-box}
        .ds-lanes::-webkit-scrollbar-track{background:transparent}
        .ds-grip{display:flex;align-items:center;justify-content:center;cursor:ns-resize;touch-action:none}
        .ds-grip>div{width:34px;height:3px;border-radius:999px;background:var(--line);transition:background .12s}
        .ds-grip:hover>div{background:var(--muted)}
      `}</style>
      <div className="ds-grip" title="Drag to resize" style={{ height: isMobile ? 16 : 9, margin: isMobile ? '-8px -10px 4px' : '-8px -10px 4px', borderTopLeftRadius: 8, borderTopRightRadius: 8 }}
        onPointerDown={(e) => { e.preventDefault(); (e.currentTarget as Element).setPointerCapture(e.pointerId); resizeRef.current = { startY: e.clientY, startH: lanesShown }; }}
        onPointerMove={(e) => { const r = resizeRef.current; if (!r) return; setLanesH(Math.max(60, Math.min(600, room, r.startH + (r.startY - e.clientY)))); }}
        onPointerUp={(e) => { if (!resizeRef.current) return; resizeRef.current = null; try { (e.currentTarget as Element).releasePointerCapture(e.pointerId); } catch { /* not captured */ } }}
        onPointerCancel={() => { resizeRef.current = null; }}><div /></div>
      {!isMobile && (
      <div className="ds-bar" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 14px', marginBottom: 8 }}>
        <div role="group" aria-label="Play" style={grp}>
          <span className="ds-lbl" aria-hidden>Play</span>
          <ToolGroup>
            <SheetTool title={`${playing ? 'Pause' : 'Play'} (${bindLabel(getSettings().keys.playPause)})`} onClick={onTogglePlay}>{playing ? <IcoPause /> : <IcoPlay />}</SheetTool>
            <SheetTool title="Play from start" onClick={onReplay}><IcoRestart /></SheetTool>
            <SheetTool on={loop} title={`Loop ${loop ? 'on' : 'off'}`} onClick={onToggleLoop}><IcoLoop /></SheetTool>
          </ToolGroup>
          {speedCtl}
        </div>
        <div role="group" aria-label="Length" style={grp}>
          <span className="ds-lbl" aria-hidden>Length</span>
          {lengthCtl}
          {endCtl}
          {freezeCtl}
        </div>
        <div role="group" aria-label="Keys" style={grp}>
          <span className="ds-lbl" aria-hidden>Keys</span>
          <ToolGroup>
            <SheetTool rec on={autoKey} title={`Auto-key ${autoKey ? 'on' : 'off'} (${bindLabel(getSettings().keys.autoKey)})`} onClick={toggleAutoKey}><IcoRecord /></SheetTool>
            <SheetTool title={`Key the pose (${bindLabel(getSettings().keys.keyPose)})`} onClick={keyPose}><IcoKey /></SheetTool>
            <SheetTool title={`Add marker (${bindLabel(getSettings().keys.addMarker)})`} onClick={addMarker}><IcoFlag /></SheetTool>
            <SheetTool title="Key survivor position" onClick={() => { eng.addSceneKeyAtPlayhead(); bump(); }}><IcoMove /></SheetTool>
            <SheetTool title="Key camera" onClick={() => { const f = eng.keyCameraAtPlayhead(); bump(); onToast(`Keyed camera at frame ${f}`); }}><IcoCamera /></SheetTool>
          </ToolGroup>
          {eventCtl}
        </div>
        <span style={{ flex: 1 }} />
        <Seg value={mode} onChange={setMode} options={[{ id: 'dope', icon: <IcoDope />, title: 'Dope sheet (Ctrl+Tab)' }, { id: 'graph', icon: <IcoGraph />, title: 'Graph editor (Ctrl+Tab)' }]} />
        {zoomCtl}
        <IconMenu icon={<IcoMore />} title="More options" items={[
          { label: 'Auto-ends: first edit also keys both ends', icon: <IcoEnds />, badge: autoEnds ? 'On' : 'Off', onClick: toggleAutoEnds },
          { label: 'Survivor paths', icon: <IcoPath />, badge: showPaths ? 'On' : 'Off', onClick: () => { const n = !showPaths; setShowPaths(n); eng.setShowPaths(n); } },
          { label: 'Selected handle only', icon: <IcoFilter />, badge: selOnly ? 'On' : 'Off', onClick: () => setSelOnly((v) => !v) },
          { label: 'Fit to view', icon: <IcoFit />, onClick: doFit },
        ]} />
        {onClose && <SheetTool title="Close timeline" onClick={onClose}><IcoX size={14} /></SheetTool>}
      </div>
      )}
      {isMobile && (
        <div className="ds-mob" style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <SheetTool m title={playing ? 'Pause' : 'Play'} onClick={onTogglePlay}>{playing ? <IcoPause /> : <IcoPlay />}</SheetTool>
            <SheetTool m title="Play from start" onClick={onReplay}><IcoRestart /></SheetTool>
            <SheetTool m title="Key the pose" onClick={keyPose}><IcoKey /></SheetTool>
            <SheetTool m title="Add marker" onClick={addMarker}><IcoFlag /></SheetTool>
            <SheetTool m rec on={autoKey} title={`Auto-key ${autoKey ? 'on' : 'off'}`} onClick={toggleAutoKey}><IcoRecord /></SheetTool>
            <SheetTool m on={mode === 'graph'} title={mode === 'graph' ? 'Dope sheet' : 'Graph editor'} onClick={toggleMode}><IcoGraph /></SheetTool>
            <span className="ds-chip">{frames.length} fr</span>
            <span style={{ flex: 1 }} />
            <SheetTool m on={mobMore} title="More options" onClick={() => setMobMore((v) => !v)}><IcoSliders /></SheetTool>
          </div>
          {mobMore && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '8px 0 4px', borderTop: '1px solid var(--line)' }}>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                {lengthCtl}
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>{endCtl}</span>
                {freezeCtl}
                {eventCtl}
              </div>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                {zoomCtl}
                <SheetTool m title="Fit to view" onClick={doFit}><IcoFit /></SheetTool>
                {speedCtl}
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <SheetTool m on={autoEnds} title="First edit also keys both ends" onClick={toggleAutoEnds}><IcoEnds />Auto-ends</SheetTool>
                <SheetTool m on={selOnly} title="Show selected handle only" onClick={() => setSelOnly((v) => !v)}><IcoFilter />Selected only</SheetTool>
                {objLanes > 1 && <SheetTool m on={solo} title={solo ? 'Show everyone' : `Show only ${activeName}`} onClick={toggleSolo}><IcoUser />Focus on {activeName}</SheetTool>}
                <SheetTool m on={loop} title="Loop playback" onClick={onToggleLoop}><IcoLoop />Loop</SheetTool>
              </div>
            </div>
          )}
        </div>
      )}
      {keySel.size > 0 && (
        <div className={m ? undefined : 'ds-bar'} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
          <span className="ds-chip" style={{ borderColor: 'var(--sel)', color: 'var(--sel)' }}>{keySel.size} key{keySel.size === 1 ? '' : 's'}</span>
          {!isMobile && <span style={{ flex: 1 }} />}
          <ToolGroup>
            <SheetTool m={m} title="Copy keys" onClick={() => { const n = eng.copyKeys(parseSel(keySel)); onToast(`Copied ${n} keyframe${n === 1 ? '' : 's'}`); }}><IcoCopy /></SheetTool>
            <SheetTool m={m} disabled={!eng.keyClipboardSize()} title="Paste at playhead" onClick={() => { const p = eng.pasteKeysAt(eng.currentTick()); setKeySel(new Set(p.map((mv) => kid(mv.bone, mv.tick)))); bump(); }}><IcoPaste /></SheetTool>
            <SheetTool m={m} title="Delete keys" onClick={() => { eng.deleteKeys(parseSel(keySel)); setKeySel(new Set()); bump(); }}><IcoTrash /></SheetTool>
          </ToolGroup>
          <Seg<Interp> m={m} value={interpNow as Interp | null} onChange={setInterp} options={[
            { id: 'constant', icon: <IcoConstant />, title: 'Constant (hold until next key)' },
            { id: 'linear', icon: <IcoLinear />, title: 'Linear (even speed)' },
            { id: 'bezier', icon: <IcoBezier />, title: 'Bezier (ease in and out)' },
          ]} />
          <SheetTool m={m} title={`Smooth keys (${bindLabel(getSettings().keys.smoothKeys)})`} onClick={() => { eng.smoothKeys(selRefs); bump(); onToast('Smoothed keys'); }}><IcoSmooth /></SheetTool>
          <SheetTool m={m} title="Clear selection" onClick={() => setKeySel(new Set())}><IcoX size={14} /></SheetTool>
        </div>
      )}
      {selFreeze && (
        <div className={m ? undefined : 'ds-bar'} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <span className="ds-chip" style={{ color: 'var(--text)' }}>{selFreeze.label} frozen from frame {frameNo(selFreeze.tick)}</span>
          {!isMobile && <span style={{ flex: 1 }} />}
          <ToolGroup>
            <SheetTool m={m} title="Freeze from playhead" onClick={() => { eng.setBonesFrozen(selFreeze.bones, eng.currentTick()); bump(); }}><IcoHere /></SheetTool>
            <SheetTool m={m} title="Unfreeze (Delete)" onClick={() => { unfreezeGroup(selFreeze.bones); setFreezeSel(null); }}><IcoUnfreeze /></SheetTool>
          </ToolGroup>
          <SheetTool m={m} title="Clear selection" onClick={() => setFreezeSel(null)}><IcoX size={14} /></SheetTool>
        </div>
      )}
      {clipMenu && (
        <ClipMenu engine={eng} actorId={clipMenu.id} at={clipMenu} catalog={seq?.catalog ?? []} currentId={seq?.currentId ?? null}
          building={seq?.building === clipMenu.id} onBuild={(id) => seq?.build(id)} onClose={() => setClipMenu(null)} bump={bump} />
      )}
      {events && evMenu && (
        <div onPointerDown={(e) => e.stopPropagation()} style={{ position: 'fixed', left: evAt.current.left, bottom: evAt.current.bottom, zIndex: 60, minWidth: 240, maxHeight: Math.max(160, Math.min(420, window.innerHeight - evAt.current.bottom - 16)), overflow: 'auto', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 8, padding: 6, boxShadow: '0 8px 24px var(--scrim)' }}>
          <div style={{ display: 'flex', alignItems: 'center', padding: '2px 6px 6px' }}>
            <span style={{ flex: 1, fontSize: 11, color: 'var(--muted)' }}>Add at the playhead</span>
            <SheetTool title="Close" onClick={() => setEvMenu(false)}><IcoX /></SheetTool>
          </div>
          {[...new Set(events.palette.map((m) => m.group))].map((g) => (
            <div key={g} style={{ marginBottom: 4 }}>
              <div className="ds-lbl" style={{ padding: '4px 6px' }}>{g}</div>
              {events.palette.map((m, i) => m.group !== g ? null : (
                <button key={i} type="button" className="secondary" onClick={() => { events.onAdd(i, eng.playheadFrac()); setEvMenu(false); }}
                  style={{ display: 'block', width: '100%', textAlign: 'left', padding: '4px 8px', fontSize: 12, border: 'none', background: 'transparent' }}>{m.label}</button>
              ))}
            </div>
          ))}
        </div>
      )}
      {mode === 'graph' ? (
        <GraphEditor engine={eng} boneTick={boneTick} bump={bump} keySel={keySel} setKeySel={setKeySel} height={Math.min(Math.max(150, lanesH), Math.round(window.innerHeight * 0.4))} isMobile={isMobile} onToggleMode={toggleMode} />
      ) : (
      <div style={{ display: 'flex', gap: gutterW ? 6 : 0 }}>
        {gutterW > 0 && (
        <div style={{ width: gutterW, flexShrink: 0 }}>
          <div style={{ height: HEAD }} />
          <SecHead h={SECH} label="Scene" open={!sections.scene} onClick={() => setSections((v) => ({ ...v, scene: !v.scene }))}
            extra={objLanes > 1 && <button type="button" className="pz-mini" aria-pressed={solo} onClick={(e) => { e.stopPropagation(); toggleSolo(); }} title={solo ? 'Show everyone' : `Show only ${activeName}`} style={{ marginLeft: 4, padding: '1px 5px', borderRadius: 999, fontSize: 10, border: `1px solid ${solo ? 'transparent' : 'var(--line)'}`, color: solo ? 'var(--accent-text)' : 'var(--muted)', background: solo ? 'var(--accent-soft)' : 'transparent' }}>Focus</button>} />
          {!sections.scene && sceneLanes.map((L) => L.kind === 'actor' ? (
            <button key={L.kind + L.id} type="button" className="pz-rowbtn" onClick={() => makeActive(L.id)} aria-current={L.id === activeLane ? true : undefined}
              title={L.id === activeLane ? `${L.label}, posing now` : `Pose ${L.label}`}
              style={{ width: '100%', height: laneH(L), fontSize: 11, fontWeight: L.id === activeLane ? 600 : 400, color: L.id === activeLane ? 'var(--text)' : 'var(--muted)', opacity: L.hidden ? 0.45 : 1, overflow: 'hidden', whiteSpace: 'nowrap', borderLeft: `2px solid ${L.id === activeLane ? 'var(--accent)' : 'transparent'}`, paddingLeft: 4, borderRadius: 0 }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{L.label}</span>
            </button>
          ) : (
            <div key={L.kind + L.id} title={`${L.label}${L.follow ? ' (follows another object)' : ''}`}
              style={{ height: laneH(L), fontSize: 11, color: 'var(--muted)', opacity: L.hidden ? 0.45 : 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: `${laneH(L)}px`, paddingLeft: 6 }}>{L.label}</div>
          ))}
          {!sections.scene && folded > 0 && (
            <button type="button" className="pz-rowbtn" onClick={toggleSolo} title="Show everyone"
              style={{ width: '100%', height: OTH, fontSize: 10.5, color: 'var(--muted)', fontStyle: 'italic', paddingLeft: 6, whiteSpace: 'nowrap', overflow: 'hidden' }}>+{folded} more</button>
          )}
          {!sections.scene && partner && (
            <button type="button" className="pz-rowbtn" onClick={() => { eng.setActiveActorId(partner.id); bump(); }} title={`Pose ${partner.label}`}
              style={{ width: '100%', height: LANE, gap: 4, fontSize: 11, color: 'var(--text)', overflow: 'hidden', whiteSpace: 'nowrap' }}><span style={{ display: 'grid', flexShrink: 0, color: 'var(--muted)' }}><IcoSwap /></span><span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{partner.label}</span></button>
          )}
          {events && (<>
            <SecHead h={SECH} label={events.label} open={evOpen} onClick={() => setEvOpen((v) => !v)}
              extra={<button type="button" className="pz-mini" title="Add event" aria-label="Add event" onClick={(e) => { e.stopPropagation(); toggleEvMenu(e.currentTarget); }}
                style={{ marginLeft: 6, width: 14, height: 14, borderRadius: 999, border: '1px solid var(--line)', color: 'var(--text)' }}><IcoPlus size={10} /></button>} />
            {evOpen && <div style={{ height: EVL }} />}
          </>)}
          <div title={`Keys for ${activeName}${activeClipName ? `, ${activeClipName}` : ''}`}>
            <SecHead h={SECH} label={actorCount > 1 ? activeName : 'Handles'} open={!sections.bones} onClick={() => setSections((v) => ({ ...v, bones: !v.bones }))} />
          </div>
          {summaryTicks.length > 0 && <div title="Every keyed frame" style={{ height: SUM, fontSize: 11, color: 'var(--muted)', lineHeight: `${SUM}px`, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{isMobile ? 'All' : 'Summary'}</div>}
          <div ref={gutterVpRef} style={{ height: sections.bones ? 0 : lanesShown, overflowY: 'hidden', paddingBottom: sections.bones ? 0 : 2 }}>
            {tracks.map((t) => t.freeze ? (
              <div key={t.bone} className="ds-frzlbl" style={{ height: LANE, display: 'flex', alignItems: 'center', gap: 2, fontSize: 11, color: '#96e6ff', lineHeight: `${LANE}px`, fontWeight: freezeSel === t.bone ? 700 : undefined }}>
                <button type="button" className="pz-rowbtn" onClick={() => pickFreeze(t.bone)} title={`${t.freeze.label} frozen from frame ${frameNo(t.freeze.tick)}`} aria-pressed={freezeSel === t.bone}
                  style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.freeze.label}</button>
                <button type="button" className="ds-frzx pz-mini" title="Unfreeze" aria-label={`Unfreeze ${t.freeze.label}`} onClick={(e) => { e.stopPropagation(); unfreezeGroup(t.freeze!.bones); if (freezeSel === t.bone) setFreezeSel(null); }}><IcoX size={10} /></button>
              </div>
            ) :<div key={t.bone} title={t.grip ? `${t.grip.label} (filled = hold, hollow = release)` : t.bone} style={{ height: LANE, fontSize: 11, color: t.grip ? (t.grip.contact ? '#ff9f43' : '#2ee6c8') : 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: `${LANE}px` }}>{t.grip ? t.grip.label : t.bone.replace(/^Bip01_?/, '')}</div>)}
          </div>
        </div>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div ref={scrollRef} className="ds-scroll" onScroll={updateThumb} style={{ overflowX: 'scroll', overflowY: 'hidden', scrollbarWidth: 'none' }}>
            <div ref={rulerRef} style={{ position: 'relative', width: `${fullW}px`, minHeight: tracks.length ? undefined : 56, overflow: 'hidden', cursor: 'crosshair', touchAction: 'pan-y' }}
            onMouseDown={(e) => e.preventDefault()} // no text selection / focus, and kills middle-click autoscroll
            onPointerDown={(e) => {
              if (e.button === 1) { (e.currentTarget as Element).setPointerCapture(e.pointerId); panRef.current = { startX: e.clientX, startLeft: scrollRef.current?.scrollLeft ?? 0, startY: e.clientY, startTop: lanesVpRef.current?.scrollTop ?? 0 }; return; } // middle-drag = pan (X + Y)
              if (e.button !== 0) return; (e.currentTarget as Element).setPointerCapture(e.pointerId);
              const r = rulerRef.current!.getBoundingClientRect(); const x = e.clientX - r.left, y = e.clientY - r.top;
              boxRef.current = { x0: x, y0: y }; setKeyBox({ x0: x, y0: y, x1: x, y1: y }); // plain left-drag in the lanes = rubber-band select (scrubbing lives on the header strip)
            }}
            onPointerMove={(e) => {
              if (boxRef.current) { const r = rulerRef.current!.getBoundingClientRect(); setKeyBox({ x0: boxRef.current.x0, y0: boxRef.current.y0, x1: e.clientX - r.left, y1: e.clientY - r.top }); return; }
              if (panRef.current) { if (!(e.buttons & 4)) { panRef.current = null; return; } if (scrollRef.current) scrollRef.current.scrollLeft = panRef.current.startLeft - (e.clientX - panRef.current.startX); if (lanesVpRef.current) lanesVpRef.current.scrollTop = panRef.current.startTop - (e.clientY - panRef.current.startY); return; }
            }}
            onPointerUp={(e) => {
              if (boxRef.current) {
                const r = rulerRef.current!.getBoundingClientRect(), x1 = e.clientX - r.left, y1 = e.clientY - r.top;
                const minX = Math.min(boxRef.current.x0, x1), maxX = Math.max(boxRef.current.x0, x1), minY = Math.min(boxRef.current.y0, y1), maxY = Math.max(boxRef.current.y0, y1);
                if (maxX - minX < 3 && maxY - minY < 3) { if (!e.shiftKey) setKeySel(new Set()); setEvSel(null); setFreezeSel(null); setMarkerSel(null); } // a click on empty space clears the selection
                else {
                  const picked = new Set<string>();
                  const sumTop = HEAD + bonesTop;
                  if (!sections.bones && summaryTicks.length && sumTop + SUM >= minY && sumTop <= maxY) for (const tick of summaryTicks) { const x = xOfTick(tick); if (x >= minX && x <= maxX) frameIds(tick).forEach((id) => picked.add(id)); } // summary diamonds stand for every key on their frame
                  const vScroll = lanesVpRef.current?.scrollTop ?? 0; // lanes scroll independently of the pinned header, so shift each lane's y by the scroll
                  tracks.forEach((t, ti) => { const top = laneTop(ti) - vScroll, bot = top + LANE; if (bot < minY || top > maxY) return; for (const tick of t.keys) { const x = xOfTick(tick); if (x >= minX && x <= maxX) picked.add(kid(t.bone, tick)); } });
                  if (!sections.scene) sceneLanes.forEach((L, i) => { const top = sceneLaneTop(i), bot = top + laneH(L); if (bot < minY || top > maxY) return; for (const k of L.keys) { const x = xOfF(k.frame); if (x >= minX && x <= maxX) picked.add(sceneKeyId(L.kind, L.id, k.frame)); } }); // scene lanes are pinned, so no scroll correction
                  setKeySel((prev) => e.shiftKey ? new Set([...prev, ...picked]) : picked); // shift adds to the selection, otherwise replace
                }
                boxRef.current = null; setKeyBox(null);
              }
              panRef.current = null; try { (e.currentTarget as Element).releasePointerCapture(e.pointerId); } catch { /* not captured */ }
            }}
            onPointerCancel={() => { panRef.current = null; boxRef.current = null; setKeyBox(null); }}
            onLostPointerCapture={() => { panRef.current = null; boxRef.current = null; setKeyBox(null); }}>
            {gridLines.map((g) => (
              <div key={g.key} style={{ position: 'absolute', left: `${g.x}px`, top: g.major ? 0 : HEAD, bottom: 0, width: 1, marginLeft: -0.5, background: g.beyond ? 'rgba(255,255,255,.04)' : g.major ? 'rgba(255,255,255,.13)' : 'rgba(255,255,255,.05)', pointerEvents: 'none', zIndex: 0 }}>
                {g.major && <span style={{ position: 'absolute', top: 4, left: 3, fontSize: 10, color: g.beyond ? 'rgba(255,255,255,.22)' : 'var(--muted)', fontFamily: mono, fontVariantNumeric: 'tabular-nums', pointerEvents: 'none' }}>{g.label}</span>}
              </div>
            ))}
            {fullW > lastX + 1 && <div title="Past scene end" style={{ position: 'absolute', left: `${lastX}px`, top: 0, width: `${fullW - lastX}px`, bottom: 0, background: 'rgba(0,0,0,.4)', pointerEvents: 'none', zIndex: 1 }} />}
            {cs && <div title="Active clip" style={{ position: 'absolute', left: `${xOfF(cs.start)}px`, width: `${Math.max(2, clipEndX - xOfF(cs.start))}px`, top: 0, bottom: 0, background: 'rgba(255,176,52,.07)', borderLeft: '1px solid rgba(255,176,52,.55)', pointerEvents: 'none', zIndex: 1 }} />}
            {cs && cs.loops > 1 && cs.len * pxPerFrame >= 6 && Array.from({ length: cs.loops - 1 }, (_, i) => xOfF(cs.start + (i + 2) * cs.len)).filter((x) => x <= lastX + 0.5).map((x) => (
              <div key={'loop' + x} title="Loop point" style={{ position: 'absolute', left: `${x}px`, top: 0, bottom: 0, width: 0, borderLeft: '1px dashed rgba(255,176,52,.3)', pointerEvents: 'none', zIndex: 1 }} />
            ))}
            <div style={{ position: 'absolute', left: `${clipEndX}px`, top: 0, bottom: 0, width: 2, marginLeft: -1, background: 'rgba(255,176,52,.85)', pointerEvents: 'none', zIndex: 5 }} />
            {tl.freezeAt != null && <div title="Frozen from here" style={{ position: 'absolute', left: `${xOfTick(tl.freezeAt)}px`, width: `${Math.max(0, clipEndX - xOfTick(tl.freezeAt))}px`, top: 0, bottom: 0, background: 'rgba(150,230,255,.13)', borderLeft: '2px solid rgba(150,230,255,.95)', pointerEvents: 'none', zIndex: 2 }} />}
            {/* grabbable in the ruler only, so keys on the last frame stay clickable in the lanes below */}
            <div title="Drag to trim or extend" style={{ position: 'absolute', left: `${clipEndX}px`, top: 0, height: HEAD, width: 13, marginLeft: -6.5, cursor: 'ew-resize', zIndex: 6, touchAction: 'none' }}
              onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); endDragRef.current = true; }}
              onPointerMove={(e) => { if (!endDragRef.current) return; const t = endTickFromX(e.clientX); if (t !== tl.clipEnd) { eng.setClipEnd(t); bump(); } }}
              onPointerUp={(e) => { endDragRef.current = false; try { (e.currentTarget as Element).releasePointerCapture(e.pointerId); } catch { /* not captured */ } }}
              onPointerCancel={() => { endDragRef.current = false; }} onLostPointerCapture={() => { endDragRef.current = false; }}>
              <div style={{ position: 'absolute', left: '50%', top: 3, width: 8, height: 8, marginLeft: -4, transform: 'rotate(45deg)', background: 'var(--warn)', border: '1px solid rgba(0,0,0,.5)', pointerEvents: 'none' }} />
            </div>
            {physics?.intervals.map((iv, i) => (
              <div key={'ph' + i} aria-label={PHYS_LABEL[iv.kind]} style={{ position: 'absolute', left: `${xOfTick(iv.from)}px`, width: `${Math.max(1, xOfTick(iv.to) - xOfTick(iv.from))}px`, top: HEAD - 4, height: 3, background: `var(--${KIND_TONE[iv.kind]})`, opacity: 0.9, pointerEvents: 'none', zIndex: 2 }} />
            ))}
            <div ref={playheadRef} style={{ position: 'absolute', top: 0, bottom: 0, width: 2, marginLeft: -1, background: 'var(--accent)', pointerEvents: 'none', zIndex: 3 }}>
              <div style={{ position: 'absolute', top: 0, left: '50%', transform: 'translateX(-50%)', width: 0, height: 0, borderLeft: '4px solid transparent', borderRight: '4px solid transparent', borderTop: '5px solid var(--accent)' }} />
            </div>
            <div title="Drag to scrub" style={{ height: HEAD, borderBottom: '1px solid rgba(255,255,255,.12)', background: 'rgba(255,255,255,.04)', cursor: 'ew-resize' }}
              onPointerDown={(e) => {
                if (e.button === 1) { e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); panRef.current = { startX: e.clientX, startLeft: scrollRef.current?.scrollLeft ?? 0, startY: e.clientY, startTop: lanesVpRef.current?.scrollTop ?? 0 }; return; }
                if (e.button !== 0) return; e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); scrubbingRef.current = true; eng.seekScene(frameAt(e.clientX));
              }}
              onPointerMove={(e) => {
                if (panRef.current) { if (!(e.buttons & 4)) { panRef.current = null; return; } if (scrollRef.current) scrollRef.current.scrollLeft = panRef.current.startLeft - (e.clientX - panRef.current.startX); if (lanesVpRef.current) lanesVpRef.current.scrollTop = panRef.current.startTop - (e.clientY - panRef.current.startY); return; }
                if (scrubbingRef.current) { if (!(e.buttons & 1)) { scrubbingRef.current = false; return; } eng.seekScene(frameAt(e.clientX)); }
              }}
              onPointerUp={(e) => { scrubbingRef.current = false; panRef.current = null; try { (e.currentTarget as Element).releasePointerCapture(e.pointerId); } catch { /* not captured */ } }}
              onPointerCancel={() => { scrubbingRef.current = false; panRef.current = null; }} onLostPointerCapture={() => { scrubbingRef.current = false; panRef.current = null; }} />
            {eng.markerList().map((mk) => {
              const tick = markerDrag?.tick === mk.tick ? markerDrag.to : mk.tick, x = xOfTick(tick), sel = markerSel === mk.tick;
              const tickAt = (clientX: number) => snap(fToTick(fracAtFree(clientX) * SF));
              return (
                <div key={'mk' + mk.tick} style={{ position: 'absolute', left: `${x}px`, top: 0, bottom: 0, width: 0, borderLeft: `1px dashed ${sel ? 'var(--accent)' : 'rgba(255,255,255,.32)'}`, pointerEvents: 'none', zIndex: 7 }}>
                  {markerEdit === mk.tick ? (
                    <input autoFocus defaultValue={mk.name} aria-label="Marker name" onPointerDown={(e) => e.stopPropagation()}
                      onBlur={(e) => { eng.renameMarker(mk.tick, e.target.value); setMarkerEdit(null); bump(); }}
                      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setMarkerEdit(null); }}
                      style={{ position: 'absolute', top: 1, left: 0, width: 96, height: 16, boxSizing: 'border-box', fontSize: 10, padding: '0 4px', borderRadius: '0 4px 4px 0', pointerEvents: 'auto' }} />
                  ) : (
                    <div title={`${mk.name}, frame ${frameNo(mk.tick)}. Drag to move, double-click to rename, right-click to remove`}
                      onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); setMarkerSel(mk.tick); setMarkerDrag({ tick: mk.tick, to: mk.tick, x0: e.clientX, moved: false }); }}
                      onPointerMove={(e) => { if (!markerDrag || markerDrag.tick !== mk.tick) return; const moved = markerDrag.moved || Math.abs(e.clientX - markerDrag.x0) > 3; setMarkerDrag({ ...markerDrag, moved, to: moved ? tickAt(e.clientX) : mk.tick }); }}
                      onPointerUp={(e) => {
                        const d = markerDrag; setMarkerDrag(null); try { (e.currentTarget as Element).releasePointerCapture(e.pointerId); } catch { /* not captured */ }
                        if (!d) return;
                        if (d.moved && d.to !== d.tick) { eng.moveMarker(d.tick, d.to); setMarkerSel(d.to); } else eng.seekTick(mk.tick);
                        bump();
                      }}
                      onDoubleClick={(e) => { e.stopPropagation(); setMarkerEdit(mk.tick); }}
                      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); eng.removeMarker(mk.tick); setMarkerSel(null); bump(); }}
                      style={{ position: 'absolute', top: 1, left: 0, height: 16, maxWidth: 120, padding: '0 6px', borderRadius: '0 4px 4px 0', background: sel ? 'var(--accent)' : 'var(--raised)', color: sel ? 'var(--on-accent)' : 'var(--text)', fontSize: 10, lineHeight: '16px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', pointerEvents: 'auto', cursor: markerDrag?.tick === mk.tick ? 'grabbing' : 'grab', userSelect: 'none', touchAction: 'none' }}>
                      {mk.name}
                    </div>
                  )}
                </div>
              );
            })}
            {(() => {
              const df = keyDrag ? dragFrames(keyDrag) / SF : 0; // live offset as a fraction of the scene ruler, shared by every selected key
              const summaryDrag = !!keyDrag && keyDrag.bone === SUMMARY;
              return (<>
              <div style={{ height: SECH }} />
              {!sections.scene && sceneLanes.map((L, li) => (
                <div key={L.kind + L.id} style={{ height: laneH(L), position: 'relative', background: L.kind === 'actor' && L.id === activeLane && actorCount > 1 ? 'color-mix(in srgb, var(--accent) 8%, transparent)' : li % 2 ? 'rgba(255,255,255,.018)' : 'transparent' }}>
                  {L.kind === 'actor' && L.clip && (
                    <ClipBar engine={eng} actorId={L.id} clip={L.clip} fps={st.fps} xOfF={xOfF} pxPerFrame={pxPerFrame} lastX={lastX}
                      top={3} height={ACT - 6} active={L.id === activeLane} bump={bump} label={clipLabel(L.clip.name)} owner={gutterW ? undefined : L.label}
                      onOpen={(el) => { makeActive(L.id); const r = el.getBoundingClientRect(); setClipMenu({ id: L.id, left: r.left, bottom: Math.max(8, window.innerHeight - r.top + 6) }); }} />
                  )}
                  {L.kind === 'actor' && !L.clip && (
                    <button type="button" className="pz-rowbtn" onClick={() => makeActive(L.id)} style={{ position: 'absolute', left: PAD, top: 3, height: ACT - 6, fontSize: 10, color: 'var(--muted)' }}>{gutterW ? '' : `${L.label}: `}No clip</button>
                  )}
                  {L.keys.map((k) => {
                    const id = sceneKeyId(L.kind, L.id, k.frame), selected = keySel.has(id);
                    const primary = !!keyDrag && keyDrag.bone === `${L.kind}:${L.id}` && keyDrag.from === k.frame;
                    const shown = Math.max(0, Math.min(1, k.frame / SF + (keyDrag && selected ? df : 0)));
                    return (
                      <div key={k.frame} className="ds-key" title={`Frame ${k.frame}, ${k.interp} (right-click to delete)`}
                        onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); if (e.shiftKey) { setKeySel((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; }); return; } if (!keySel.has(id)) setKeySel(new Set([id])); const gf = fracAt(e.clientX); setKeyDrag({ bone: `${L.kind}:${L.id}`, from: k.frame, grabFrac: gf, curFrac: gf }); }}
                        onPointerMove={(e) => { if (primary) { if (!(e.buttons & 1)) { setKeyDrag(null); return; } setKeyDrag((kd) => kd ? { ...kd, curFrac: fracAt(e.clientX) } : null); } }}
                        onPointerUp={(e) => { e.stopPropagation(); if (primary) commitKeyDrag(keyDrag!); }}
                        onPointerCancel={() => setKeyDrag(null)} onLostPointerCapture={() => { if (primary) setKeyDrag(null); }}
                        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); eng.deleteSceneKeys([{ kind: L.kind, id: L.id, frame: k.frame }]); setKeySel((prev) => { const n = new Set(prev); n.delete(id); return n; }); bump(); }}
                        style={{ position: 'absolute', left: `${PAD + shown * usable}px`, top: L.kind === 'actor' ? -1 : 3, width: 9, height: 9, marginLeft: -5, transform: 'rotate(45deg)', background: selected ? 'var(--sel)' : k.interp === 'bezier' ? '#cc66ff' : 'var(--accent)', border: '1px solid rgba(0,0,0,.55)', boxShadow: selected ? '0 0 0 1.5px var(--sel), 0 0 0 3px rgba(255,210,63,.25)' : '0 0 0 1px rgba(255,255,255,.07)', zIndex: selected ? 4 : 3, cursor: 'grab' }} />
                    );
                  })}
                </div>
              ))}
              {!sections.scene && folded > 0 && (
                <div title={`${folded} more folded away. Click Focus to show everyone`} style={{ height: OTH, position: 'relative', background: 'repeating-linear-gradient(135deg, transparent 0 6px, rgba(255,255,255,.025) 6px 12px)' }} />
              )}
              {!sections.scene && partner && (
                <div style={{ height: LANE, position: 'relative', background: 'rgba(170,179,197,.05)' }}>
                  <div title={`${partner.label}'s clip`} style={{ position: 'absolute', left: xOfF(partner.start), width: Math.max(2, xOfF(partner.start + partner.len) - xOfF(partner.start)), top: 6, height: 3, borderRadius: 4, background: 'rgba(170,179,197,.22)', pointerEvents: 'none' }} />
                  {partner.frames.map((f) => (
                    <div key={f} className="ds-key" title={`Go to frame ${Math.round(f)}`}
                      onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); eng.seekScene(f); bump(); }}
                      style={{ position: 'absolute', left: `${xOfF(f)}px`, top: 4, width: 7, height: 7, marginLeft: -4, transform: 'rotate(45deg)', background: 'var(--well)', border: '1.5px solid #aab3c5', zIndex: 1, cursor: 'pointer' }} />
                  ))}
                </div>
              )}
              {events && (<>
                <div style={{ height: SECH }} />

                {evOpen && (
                  <div style={{ height: EVL, position: 'relative', background: 'rgba(255,176,52,.05)' }}>
                    {events.items.map((it, i) => {
                      const tp = evDrag && evDrag.i === i ? evDrag.tp : it.timePc, on = evSel === i;
                      return (
                        <button type="button" key={i} className="pz-mini" title={`${it.title}. Drag or arrows to move, Delete to remove`}
                          aria-label={`${it.label}, at ${Math.round(tp * 100)}% of the clip`}
                          onFocus={() => setEvSel(i)}
                          onKeyDown={(e) => evKey(e, i, it.timePc)}
                          onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); setEvSel(i); setEvDrag({ i, tp: it.timePc, moved: false }); }}
                          onPointerMove={(e) => { if (!evDrag || evDrag.i !== i || !(e.buttons & 1)) return; setEvDrag({ i, tp: evTpAt(e.clientX), moved: true }); }}
                          onPointerUp={(e) => { e.stopPropagation(); const d = evDrag; setEvDrag(null); if (d && d.i === i && d.moved && d.tp !== it.timePc) events.onMove(i, d.tp); }}
                          onPointerCancel={() => setEvDrag(null)}
                          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); events.onRemove(i); setEvSel(null); }}
                          style={{ position: 'absolute', left: `${evX(tp)}px`, top: 2, height: EVL - 4, maxWidth: 150, display: 'flex', placeItems: 'unset', alignItems: 'center', gap: 4, paddingRight: 6, borderLeft: `2px solid ${on ? 'var(--sel)' : 'var(--warn)'}`, background: on ? 'rgba(255,210,63,.22)' : 'rgba(255,176,52,.16)', borderRadius: '0 4px 4px 0', fontSize: 10, lineHeight: 1, color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', cursor: 'grab', zIndex: on ? 3 : 2, touchAction: 'none' }}>
                          <span style={{ paddingLeft: 4, overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.label}</span>
                        </button>
                      );
                    })}
                    {!events.items.length && <span style={{ position: 'absolute', left: PAD + 4, top: 4, fontSize: 10, color: 'var(--muted)', pointerEvents: 'none', whiteSpace: 'nowrap' }}>No events</span>}
                  </div>
                )}
              </>)}
              <div style={{ height: SECH }} />
              {sections.bones ? null : summaryTicks.length > 0 && (
                <div style={{ height: SUM, position: 'relative', background: 'rgba(255,255,255,.05)' }}>
                  {summaryTicks.map((tick) => {
                    const ids = frameIds(tick), allSel = ids.length > 0 && ids.every((id) => keySel.has(id)), anySel = ids.some((id) => keySel.has(id));
                    const primary = summaryDrag && keyDrag!.from === tick, moving = !!keyDrag && anySel;
                    const origFrac = tickToF(tick) / SF, shownFrac = moving ? Math.max(0, Math.min(1, origFrac + df)) : origFrac;
                    return (
                      <div key={tick} className="ds-key" title={`Frame ${frameNo(tick)}, all keys`}
                        onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); if (e.shiftKey) { setKeySel((prev) => { const n = new Set(prev); const all = ids.every((id) => n.has(id)); ids.forEach((id) => all ? n.delete(id) : n.add(id)); return n; }); return; } if (!(ids.length > 0 && ids.every((id) => keySel.has(id)))) setKeySel(new Set(ids)); const gf = fracAt(e.clientX); setKeyDrag({ bone: SUMMARY, from: tick, grabFrac: gf, curFrac: gf }); }} // keep an existing multi-frame selection when grabbing a frame that's already in it
                        onPointerMove={(e) => { if (primary) { if (!(e.buttons & 1)) { setKeyDrag(null); return; } setKeyDrag((kd) => kd ? { ...kd, curFrac: fracAt(e.clientX) } : null); } }}
                        onPointerUp={(e) => { e.stopPropagation(); if (primary) commitKeyDrag(keyDrag!); }}
                        onPointerCancel={() => setKeyDrag(null)} onLostPointerCapture={() => { if (primary) setKeyDrag(null); }}
                        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); eng.deleteKeys(parseSel(new Set(ids))); setKeySel((prev) => { const n = new Set(prev); ids.forEach((id) => n.delete(id)); return n; }); bump(); }}
                        style={{ position: 'absolute', left: `${PAD + shownFrac * usable}px`, top: 3, width: 9, height: 9, marginLeft: -5, transform: 'rotate(45deg)', background: allSel ? 'var(--sel)' : anySel ? '#ffe6a0' : '#c3ccdd', border: '1px solid rgba(0,0,0,.6)', boxShadow: allSel ? '0 0 0 1.5px var(--sel), 0 0 0 3px rgba(255,210,63,.25)' : '0 0 0 1px rgba(255,255,255,.14)', zIndex: allSel || anySel ? 2 : 1, cursor: 'grab' }} />
                    );
                  })}
                </div>
              )}
              <div ref={lanesVpRef} className="ds-lanes" onScroll={syncGutterScroll} style={{ height: sections.bones ? 0 : lanesShown, overflowX: 'hidden', overflowY: 'auto', touchAction: 'pan-y', paddingBottom: sections.bones ? 0 : 2 }}>{/* the rotated key diamonds overhang their row by ~1px: without this a lone lane grows a scrollbar */}
              {!sections.bones && !tracks.length && (
                <div style={{ height: Math.min(lanesShown, 48), display: 'grid', placeItems: 'center', fontSize: 11.5, color: 'var(--muted)', pointerEvents: 'none' }}>
                  {selOnly && !eng.selectedBoneNames().length ? 'Pick a handle to see its keys' : `No keys on ${actorCount > 1 ? activeName : 'this animation'} yet`}
                </div>
              )}
              {(sections.bones ? [] : tracks).map((t, ti) => (
                <div key={t.bone} style={{ height: LANE, position: 'relative', background: ti % 2 ? 'rgba(255,255,255,.018)' : 'transparent' }}>
                  {t.freeze && (() => {
                    const g = t.freeze, dragging = freezeDrag?.key === t.bone, at = dragging ? freezeDrag!.tick : g.tick, x0 = xOfTick(at);
                    const off = (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); unfreezeGroup(g.bones); if (freezeSel === t.bone) setFreezeSel(null); };
                    const sel = freezeSel === t.bone;
                    return (<>
                      <div title={`${g.label} frozen from frame ${frameNo(at)} (Delete unfreezes)`} onContextMenu={off}
                        onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); pickFreeze(t.bone); }}
                        style={{ position: 'absolute', left: x0, width: Math.max(0, clipEndX - x0), top: 3, height: LANE - 6, borderRadius: '0 3px 3px 0', background: 'linear-gradient(90deg, rgba(150,230,255,.3), rgba(150,230,255,.12))', boxShadow: sel ? 'inset 0 0 0 1px var(--sel)' : undefined, fontSize: 10, lineHeight: `${LANE - 6}px`, paddingLeft: 7, boxSizing: 'border-box', color: '#d6f5ff', whiteSpace: 'nowrap', overflow: 'hidden', cursor: 'pointer' }}>{isMobile ? g.label : null}</div>
                      <div className="ds-frz" data-sel={sel || undefined} title={dragging ? `Frame ${frameNo(at)}` : 'Drag to move'} style={{ left: x0 }} onContextMenu={off}
                        onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); pickFreeze(t.bone); setFreezeDrag({ key: t.bone, tick: g.tick }); }}
                        onPointerMove={(e) => { if (!dragging) return; const tk = freezeTickAt(e.clientX); if (tk !== freezeDrag!.tick) setFreezeDrag({ key: t.bone, tick: tk }); }}
                        onPointerUp={(e) => { e.stopPropagation(); const d = freezeDrag; setFreezeDrag(null); if (d && d.key === t.bone && d.tick !== g.tick) { eng.setBonesFrozen(g.bones, d.tick); bump(); } }}
                        onPointerCancel={() => setFreezeDrag(null)} onLostPointerCapture={() => { if (dragging) setFreezeDrag(null); }}><div /></div>
                    </>);
                  })()}
                  {t.grip && (() => { // held stretches as a bar, easing stretches as a fading ramp
                    const on = new Set(t.grip.on), ks = t.keys, segs: { x0: number; x1: number; a: number; b: number }[] = [];
                    const edge = (x: number) => Math.max(PAD, Math.min(PAD + usable, x));
                    if (ks.length && on.has(ks[0])) segs.push({ x0: xOfTick(lo), x1: xOfTick(ks[0]), a: 1, b: 1 });
                    for (let i = 0; i < ks.length - 1; i++) { const a = on.has(ks[i]) ? 1 : 0, b = on.has(ks[i + 1]) ? 1 : 0; if (a || b) segs.push({ x0: xOfTick(ks[i]), x1: xOfTick(ks[i + 1]), a, b }); }
                    if (ks.length && on.has(ks[ks.length - 1])) segs.push({ x0: xOfTick(ks[ks.length - 1]), x1: xOfTick(hi), a: 1, b: 1 });
                    const rgb = t.grip.contact ? '255,159,67' : '46,230,200';
                    return segs.map((s, i) => <div key={'g' + i} style={{ position: 'absolute', left: edge(s.x0), width: Math.max(0, edge(s.x1) - edge(s.x0)), top: 5, height: 5, borderRadius: 4, pointerEvents: 'none', background: `linear-gradient(90deg, rgba(${rgb},${0.08 + 0.32 * s.a}), rgba(${rgb},${0.08 + 0.32 * s.b}))` }} />);
                  })()}
                  {t.keys.map((tick) => {
                    const id = kid(t.bone, tick), selected = keySel.has(id), primary = !!keyDrag && keyDrag.bone === t.bone && keyDrag.from === tick;
                    const moving = !!keyDrag && selected;
                    const origFrac = tickToF(tick) / SF, shownFrac = moving ? Math.max(0, Math.min(1, origFrac + df)) : origFrac;
                    return (
                      <div key={tick} className="ds-key" title={`Frame ${frameNo(tick)} (right-click to delete)`}
                        onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); if (e.shiftKey) { setKeySel((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; }); return; } if (!keySel.has(id)) setKeySel(new Set([id])); const gf = fracAt(e.clientX); setKeyDrag({ bone: t.bone, from: tick, grabFrac: gf, curFrac: gf }); }}
                        onPointerMove={(e) => { if (primary) { if (!(e.buttons & 1)) { setKeyDrag(null); return; } setKeyDrag((kd) => kd ? { ...kd, curFrac: fracAt(e.clientX) } : null); } }}
                        onPointerUp={(e) => { e.stopPropagation(); if (primary) commitKeyDrag(keyDrag!); }}
                        onPointerCancel={() => setKeyDrag(null)} onLostPointerCapture={() => { if (primary) setKeyDrag(null); }}
                        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); if (selected && keySel.size > 1) { eng.deleteKeys(parseSel(keySel)); setKeySel(new Set()); } else eng.deleteKey(t.bone, tick); bump(); }}
                        style={{ position: 'absolute', left: `${PAD + shownFrac * usable}px`, top: 3, width: 9, height: 9, marginLeft: -5, transform: 'rotate(45deg)', background: selected ? 'var(--sel)' : t.grip ? (t.grip.on.includes(tick) ? (t.grip.contact ? '#ff9f43' : '#2ee6c8') : 'var(--well)') : '#3ec96b', border: t.grip && !selected ? `1.5px solid ${t.grip.contact ? '#ff9f43' : '#2ee6c8'}` : '1px solid rgba(0,0,0,.55)', boxShadow: selected ? '0 0 0 1.5px var(--sel), 0 0 0 3px rgba(255,210,63,.25)' : '0 0 0 1px rgba(255,255,255,.07)', zIndex: selected ? 2 : 1, cursor: 'grab' }} />
                    );
                  })}
                </div>
              ))}
              </div>
              </>);
            })()}
            {keyBox && <div style={{ position: 'absolute', left: Math.min(keyBox.x0, keyBox.x1), top: Math.min(keyBox.y0, keyBox.y1), width: Math.abs(keyBox.x1 - keyBox.x0), height: Math.abs(keyBox.y1 - keyBox.y0), border: '1px solid var(--accent)', background: 'var(--accent-soft)', pointerEvents: 'none', zIndex: 4 }} />}
            </div>
          </div>
          <div style={{ position: 'relative', height: 5, marginTop: 3 }}>
            <div ref={thumbRef} title="Drag to scroll"
              onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); thumbDragRef.current = { startX: e.clientX, startLeft: scrollRef.current?.scrollLeft ?? 0 }; }}
              onPointerMove={(e) => { const d = thumbDragRef.current, sc = scrollRef.current; if (!d || !sc) return; if (!(e.buttons & 1)) { thumbDragRef.current = null; return; } sc.scrollLeft = d.startLeft + (e.clientX - d.startX) * (sc.scrollWidth / Math.max(1, sc.clientWidth)); }}
              onPointerUp={(e) => { thumbDragRef.current = null; try { (e.currentTarget as Element).releasePointerCapture(e.pointerId); } catch { /* not captured */ } }}
              onPointerCancel={() => { thumbDragRef.current = null; }} onLostPointerCapture={() => { thumbDragRef.current = null; }}
              style={{ position: 'absolute', top: 0, height: 5, width: 0, minWidth: 20, borderRadius: 4, background: 'var(--muted)', opacity: 0.55, cursor: 'grab', display: 'none' }} />
          </div>
        </div>
      </div>
      )}
    </div>
  );
}
