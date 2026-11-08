import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { CharacterEngine, LaneKind, SceneKeyRef, PhysicsSummary } from './render/character-engine';
import { KIND_TONE } from './render/physics-overlay';
import type { Interp } from './anim-edit/fcurve';
import { GraphEditor } from './GraphEditor';
import { getSettings, matchBind } from './settings';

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
// compact functional icons (currentColor, ~15px)
const ico = (children: ReactNode, opts?: { fill?: string; sw?: number }) => (
  <svg width={15} height={15} viewBox="0 0 16 16" fill={opts?.fill ?? 'none'} stroke="currentColor" strokeWidth={opts?.sw ?? 1.5} strokeLinecap="round" strokeLinejoin="round" style={{ display: 'block' }}>{children}</svg>
);
const IcoMinus = () => ico(<line x1="3.5" y1="8" x2="12.5" y2="8" />, { sw: 1.7 });
const IcoPlus = () => ico(<><line x1="8" y1="3.5" x2="8" y2="12.5" /><line x1="3.5" y1="8" x2="12.5" y2="8" /></>, { sw: 1.7 });
const IcoDiamond = () => (<svg width={13} height={13} viewBox="0 0 16 16" style={{ display: 'block' }}><rect x="4.2" y="4.2" width="7.6" height="7.6" rx="1" transform="rotate(45 8 8)" fill="currentColor" /></svg>);
const IcoRecord = ({ on }: { on: boolean }) => (<svg width={15} height={15} viewBox="0 0 16 16" style={{ display: 'block' }}><circle cx="8" cy="8" r="5" fill={on ? '#ff3b3b' : 'none'} stroke={on ? '#ff3b3b' : 'currentColor'} strokeWidth="1.5" /></svg>);
const IcoEnds = () => ico(<><line x1="3" y1="3.5" x2="3" y2="12.5" /><line x1="13" y1="3.5" x2="13" y2="12.5" /><rect x="6.4" y="6.4" width="3.2" height="3.2" transform="rotate(45 8 8)" fill="currentColor" stroke="none" /></>);
const IcoFit = () => ico(<><path d="M3 6 V3 H6" /><path d="M13 6 V3 H10" /><path d="M3 10 V13 H6" /><path d="M13 10 V13 H10" /></>);
const IcoFilter = () => ico(<path d="M2.5 3.5 H13.5 L9.3 8.3 V12.5 L6.7 11 V8.3 Z" />);
const IcoReset = () => ico(<><path d="M12.8 8 a4.8 4.8 0 1 1 -1.4 -3.4" /><path d="M13.6 2.6 V4.8 H11.4" /></>);
const IcoSliders = () => ico(<><line x1="3" y1="5" x2="13" y2="5" /><circle cx="6" cy="5" r="1.6" fill="currentColor" stroke="none" /><line x1="3" y1="11" x2="13" y2="11" /><circle cx="10" cy="11" r="1.6" fill="currentColor" stroke="none" /></>);
const IcoCopy = () => ico(<><rect x="5.5" y="5.5" width="7" height="7" rx="1.3" /><path d="M3.5 10.5 V4 A1.3 1.3 0 0 1 4.8 2.7 H10.5" /></>);
const IcoPaste = () => ico(<><rect x="3.5" y="3" width="9" height="10.5" rx="1.3" /><path d="M6 3 V2.2 H10 V3" /><line x1="6" y1="7.2" x2="10" y2="7.2" /><line x1="6" y1="9.8" x2="10" y2="9.8" /></>);
const IcoTrash = () => ico(<><path d="M3.5 4.5 H12.5" /><path d="M5.5 4.5 V3.2 H10.5 V4.5" /><path d="M4.7 4.5 L5.2 12.4 A1 1 0 0 0 6.2 13.3 H9.8 A1 1 0 0 0 10.8 12.4 L11.3 4.5" /></>);
const IcoClose = () => ico(<><line x1="4" y1="4" x2="12" y2="12" /><line x1="12" y1="4" x2="4" y2="12" /></>);
const IcoPlay = () => (<svg width={12} height={12} viewBox="0 0 16 16" style={{ display: 'block' }}><path d="M4.5 3 L12.5 8 L4.5 13 Z" fill="currentColor" /></svg>);
const IcoPause = () => (<svg width={12} height={12} viewBox="0 0 16 16" style={{ display: 'block' }}><rect x="4" y="3.3" width="3" height="9.4" rx="1" fill="currentColor" /><rect x="9" y="3.3" width="3" height="9.4" rx="1" fill="currentColor" /></svg>);
const IcoReplay = () => ico(<><path d="M12.8 8 a4.8 4.8 0 1 1 -1.4 -3.4" /><path d="M13.6 2.6 V4.8 H11.4" /></>);
const IcoPin = () => ico(<><path d="M8 2 L8 9" /><circle cx="8" cy="11" r="2.2" fill="currentColor" stroke="none" /></>);
const IcoCamera = () => ico(<><rect x="2" y="5" width="9" height="7" rx="1.3" /><path d="M11 7.5 L14 5.8 V11.2 L11 9.5" /></>);
const IcoPath = () => ico(<><path d="M2.5 12 C5 12 4 5 7 5 S11 11 13.5 11" /><circle cx="2.5" cy="12" r="1.3" fill="currentColor" stroke="none" /><circle cx="13.5" cy="11" r="1.3" fill="currentColor" stroke="none" /></>);
const IcoConstant = () => ico(<><path d="M2.5 12 H7.5 V5 H13.5" /></>);
const IcoLinear = () => ico(<><path d="M2.5 12 L7 5 L13.5 10" /></>);
const IcoBezier = () => ico(<><path d="M2.5 12 C6 12 5 5 8 5 S10.5 10 13.5 10" /></>);
const IcoSmooth = () => ico(<><path d="M2 12.5 C4.5 12.5 5 6 8 6 S11.5 3.5 14 3.5" /><circle cx="5.2" cy="9" r="1" /><circle cx="8" cy="6" r="1" /><circle cx="11" cy="4.6" r="1" /></>);
const IcoGraph = () => ico(<><path d="M2.5 12.5 C5.5 12.5 6 3.5 9 3.5 S11.5 9 13.5 9" /><line x1="2.5" y1="14" x2="13.5" y2="14" strokeWidth={1} /></>);
function SecHead({ h, label, open, onClick, extra }: { h: number; label: string; open: boolean; onClick: () => void; extra?: ReactNode }) {
  return (
    <div onClick={onClick} title={open ? 'Collapse' : 'Expand'}
      style={{ height: h, display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer', userSelect: 'none', fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.12em', color: 'var(--muted)', overflow: 'hidden', whiteSpace: 'nowrap' }}>
      <span style={{ fontSize: 7, display: 'inline-block', width: 8, transform: open ? 'none' : 'rotate(-90deg)' }}>{'\u25bc'}</span>{label}{extra}
    </div>
  );
}
const IcoLoop = () => ico(<><path d="M3.5 7.2 V6.4 A2.7 2.7 0 0 1 6.2 3.7 H10.6" /><path d="M9 2.2 L11 3.7 L9 5.2" /><path d="M12.5 8.8 V9.6 A2.7 2.7 0 0 1 9.8 12.3 H5.4" /><path d="M7 10.8 L5 12.3 L7 13.8" /></>);

/** A lane of named events placed as fractions of the clip, e.g. a linked app's markers. */
export type EventLane = {
  label: string;
  items: { label: string; title: string; timePc: number }[];
  palette: { group: string; label: string }[];
  onAdd: (paletteIndex: number, timePc: number) => void;
  onMove: (index: number, timePc: number) => void;
  onRemove: (index: number) => void;
};

type DopesheetProps = {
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
};
const PHYS_LABEL = { air: 'airborne', weak: 'weak support', strong: 'support' } as const;

export function Dopesheet({ engine, boneTick, bump, keySel, setKeySel, scrubbingRef, playheadRef, trackGeomRef, onToast, playing, onTogglePlay, onReplay, loop, onToggleLoop, speed, onSpeed, isMobile, onClose, events = null, physics = null }: DopesheetProps) {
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
  const [autoKey, setAutoKey] = useState(() => engine.autoKeyOn());       // posing writes a key at the current time
  const [autoEnds, setAutoEnds] = useState(() => engine.autoEndpointsOn()); // first edit of a bone keys the first + last frame
  const [keyDrag, setKeyDrag] = useState<{ bone: string; from: number; grabFrac: number; curFrac: number } | null>(null); // a keyframe (group) being dragged
  const [freezeDrag, setFreezeDrag] = useState<{ key: string; tick: number } | null>(null); // a frozen part's start being dragged
  const [freezeSel, setFreezeSel] = useState<string | null>(null); // the frozen part lane clicked last
  const selFreezeRef = useRef<string[] | null>(null);
  const [keyBox, setKeyBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null); // rubber-band box (ruler-local px)
  const [viewW, setViewW] = useState(0);            // scroll-viewport width, so the timeline can fill the panel and grey the area past the animation end
  const scrollRef = useRef<HTMLDivElement>(null);   // horizontal scroll viewport
  const rulerRef = useRef<HTMLDivElement>(null);    // track area, for mapping cursor x to a tick
  const fittedRef = useRef(false);                  // fit-to-panel done once the viewport width is known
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
  const doFit = () => { const cw = scrollRef.current?.clientWidth; if (cw) { pendingScrollRef.current = 0; setZoom(Math.max(0.02, (cw - 2) / baseWidth)); requestAnimationFrame(updateThumb); } };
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
  const solo = soloPref ?? objLanes > 12, activeLane = eng.activeActorId();
  const sceneLanes = solo ? st.lanes.filter((L) => L.kind === 'camera' || (L.kind === 'actor' && L.id === activeLane)) : st.lanes;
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
  const HEAD = 19, LANE = 15, SUM = 15, SECH = 14;  // ruler header, lane, summary and section-header heights (px)
  const sceneRows = sections.scene ? 0 : sceneLanes.length + (partner ? 1 : 0);
  const sceneBlockH = SECH + sceneRows * LANE;      // the SCENE section, pinned above the scrolling bone lanes
  const EVL = 20, evBlockH = events ? SECH + (evOpen ? EVL : 0) : 0;
  const bonesTop = sceneBlockH + evBlockH + SECH;
  const sceneLaneTop = (i: number) => HEAD + SECH + i * LANE;
  const laneTop = (ti: number) => HEAD + bonesTop + SUM + ti * LANE; // y of bone lane `ti` inside the ruler
  const summaryTicks = [...new Set(tl.tracks.flatMap((t) => t.keys))].sort((a, b) => a - b);
  const gutterW = isMobile ? 0 : 66;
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
  const selFreezeTitle = !selTargets.length ? 'Select a node first' : selFrozen ? 'Move selected freeze here' : 'Freeze selected at playhead';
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
  const evTpAt = (clientX: number) => Math.round(Math.max(0, Math.min(1, (snap(fToTick(fracAt(clientX) * SF)) - lo) / evSpan)) * 10000) / 10000;
  useEffect(() => {
    if (evSel == null || !events) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      e.preventDefault(); events.onRemove(evSel); setEvSel(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [evSel, events]);
  useEffect(() => { if (keySel.size) setFreezeSel(null); }, [keySel]);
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
  return (
    <div ref={rootRef} style={{ position: 'relative', padding: '8px 10px 9px', borderBottom: '1px solid rgba(255,255,255,.07)', userSelect: 'none', WebkitUserSelect: 'none' }} onPointerEnter={() => { hoverRef.current = true; }} onPointerLeave={() => { hoverRef.current = false; }}>
      <style>{`
        .ds-lbl{font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:.15em;color:var(--muted)}
        .ds-chip{flex-shrink:0;white-space:nowrap;font-size:9.5px;font-weight:600;color:var(--muted);font-variant-numeric:tabular-nums;font-family:${mono};padding:2px 7px;border:1px solid rgba(255,255,255,.1);border-radius:20px}
        .ds-ico{box-sizing:border-box;width:26px;height:26px;padding:0;margin:0;line-height:0;font-size:0;display:inline-flex;align-items:center;justify-content:center;border-radius:7px;border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.02);color:var(--text);cursor:pointer;transition:background .12s,border-color .12s,transform .05s,color .12s}
        .ds-ico:hover{background:rgba(255,255,255,.08);border-color:rgba(255,255,255,.24)}
        .ds-ico:active{transform:translateY(1px)}
        .ds-ico[data-on]{background:var(--accent);border-color:transparent;color:#fff}
        .ds-ico[data-on]:hover{filter:brightness(1.12)}
        .ds-ico[data-rec]{background:rgba(255,59,59,.14);border-color:rgba(255,59,59,.5)}
        .ds-ico:disabled{opacity:.38;cursor:default;transform:none}
        .ds-seg{box-sizing:border-box;display:inline-flex;align-items:stretch;height:26px;border:1px solid rgba(255,255,255,.1);border-radius:7px;overflow:hidden;background:rgba(255,255,255,.02)}
        .ds-step{box-sizing:border-box;border:0;padding:0;margin:0;line-height:0;font-size:0;background:transparent;color:var(--text);cursor:pointer;width:23px;display:inline-flex;align-items:center;justify-content:center;transition:background .12s,transform .05s}
        .ds-step:hover{background:rgba(255,255,255,.1)}
        .ds-step:active{transform:translateY(1px)}
        .ds-val{box-sizing:border-box;padding:0 2px;margin:0;border:0;border-left:1px solid rgba(255,255,255,.09);border-right:1px solid rgba(255,255,255,.09);background:transparent;color:var(--text);font-size:11px;font-variant-numeric:tabular-nums;font-family:${mono};display:inline-flex;align-items:center;justify-content:center;cursor:text;transition:background .12s}
        .ds-val:hover{background:rgba(255,255,255,.07)}
        .ds-val-edit{display:inline-block;text-align:center;outline:none;background:rgba(91,140,255,.18);color:#fff}
        .ds-key{transition:transform .08s ease}
        .ds-mode{box-sizing:border-box;border:0;margin:0;padding:0 9px;white-space:nowrap;background:transparent;color:var(--muted);font-size:10.5px;font-weight:600;cursor:pointer;transition:background .12s,color .12s}
        .ds-mode:hover{background:rgba(255,255,255,.07);color:var(--text)}
        .ds-mode[data-on]{background:var(--accent);color:#fff}
        .ds-mode:disabled{opacity:.38;cursor:default;background:transparent;color:var(--muted)}
        .ds-frz{position:absolute;top:0;bottom:0;width:11px;margin-left:-5.5px;cursor:ew-resize;touch-action:none;z-index:3}
        .ds-frz>div{position:absolute;left:50%;top:2px;bottom:2px;width:3px;margin-left:-1.5px;border-radius:2px;background:#96e6ff;transition:width .1s,margin-left .1s}
        .ds-frz:hover>div{width:5px;margin-left:-2.5px}
        .ds-frz[data-sel]>div{background:#ffd23f}
        .ds-frzx{flex-shrink:0;width:13px;height:13px;line-height:12px;text-align:center;border-radius:3px;font-size:12px;color:rgba(150,230,255,.55);cursor:pointer}
        .ds-frzx:hover{background:rgba(255,90,90,.2);color:#ff7a7a}
        .ds-key:hover{transform:rotate(45deg) scale(1.3)!important;z-index:2}
        .ds-mob .ds-ico{width:31px;height:31px;border-radius:8px}
        .ds-mob .ds-seg{height:31px;border-radius:8px}
        .ds-mob .ds-step{width:28px}
        .ds-mob .ds-val{font-size:12px}
        .ds-scroll::-webkit-scrollbar{display:none}
        .ds-lanes{scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.28) transparent}
        .ds-lanes::-webkit-scrollbar{width:9px;height:0}
        .ds-lanes::-webkit-scrollbar-thumb{background:rgba(255,255,255,.24);border-radius:5px;border:2px solid transparent;background-clip:content-box}
        .ds-lanes::-webkit-scrollbar-thumb:hover{background:rgba(255,255,255,.4);background-clip:content-box}
        .ds-lanes::-webkit-scrollbar-track{background:transparent}
        .ds-grip{display:flex;align-items:center;justify-content:center;cursor:ns-resize;touch-action:none}
        .ds-grip>div{width:34px;height:3px;border-radius:3px;background:rgba(255,255,255,.2);transition:background .12s}
        .ds-grip:hover>div{background:rgba(255,255,255,.42)}
      `}</style>
      <div className="ds-grip" title="Drag to resize" style={{ height: isMobile ? 16 : 9, margin: isMobile ? '-8px -10px 5px' : '-8px -10px 4px', borderTopLeftRadius: 10, borderTopRightRadius: 10 }}
        onPointerDown={(e) => { e.preventDefault(); (e.currentTarget as Element).setPointerCapture(e.pointerId); resizeRef.current = { startY: e.clientY, startH: lanesShown }; }}
        onPointerMove={(e) => { const r = resizeRef.current; if (!r) return; setLanesH(Math.max(60, Math.min(600, room, r.startH + (r.startY - e.clientY)))); }}
        onPointerUp={(e) => { if (!resizeRef.current) return; resizeRef.current = null; try { (e.currentTarget as Element).releasePointerCapture(e.pointerId); } catch { /* not captured */ } }}
        onPointerCancel={() => { resizeRef.current = null; }}><div /></div>
      {!isMobile && (
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBottom: 8 }}>
        <button type="button" className="ds-ico" title={playing ? 'Pause' : 'Play'} onClick={onTogglePlay}>{playing ? <IcoPause /> : <IcoPlay />}</button>
        <button type="button" className="ds-ico" title="Play from the start" onClick={onReplay}><IcoReplay /></button>
        <span style={{ width: 1, height: 18, background: 'rgba(255,255,255,.1)', margin: '0 1px' }} />
        <span className="ds-seg" style={{ flexShrink: 0 }} title="Dope sheet or graph (Ctrl+Tab)">
          <button type="button" className="ds-mode" data-on={mode === 'dope' || undefined} onClick={() => setMode('dope')}>Dope Sheet</button>
          <button type="button" className="ds-mode" data-on={mode === 'graph' || undefined} onClick={() => setMode('graph')}>Graph</button>
        </span>
        <span className="ds-chip">{frames.length} fr</span>
        <span className="ds-lbl" style={{ marginLeft: 4 }}>len</span>
        <span className="ds-seg" style={{ flexShrink: 0 }} title="Stretch or squash the clip">
          <RepeatButton className="ds-step" title="Shorter" onStep={() => { eng.setLengthScale(eng.lengthScaleOf() / 1.06); bump(); }}><IcoMinus /></RepeatButton>
          <NumField value={tl.lengthScale} display={`${tl.lengthScale.toFixed(2)}x`} width={48} title="Length multiplier" onCommit={(n) => { eng.setLengthScale(n); bump(); }} />
          <RepeatButton className="ds-step" title="Longer" onStep={() => { eng.setLengthScale(eng.lengthScaleOf() * 1.06); bump(); }}><IcoPlus /></RepeatButton>
        </span>
        <span className="ds-lbl">end</span>
        <span className="ds-seg" style={{ flexShrink: 0 }} title="Trim or extend the clip end">
          <RepeatButton className="ds-step" title="Trim a frame" onStep={() => { eng.nudgeClipEnd(-1); bump(); }}><IcoMinus /></RepeatButton>
          <NumField value={endFrames} display={`${endFrames} fr`} integer min={2} width={48} title="End frame" onCommit={setEndFrames} />
          <RepeatButton className="ds-step" title="Extend a frame" onStep={() => { eng.nudgeClipEnd(1); bump(); }}><IcoPlus /></RepeatButton>
        </span>
        {tl.clipEnd != null && <button type="button" className="ds-ico" title="Reset to full length" onClick={() => { eng.setClipEnd(null); bump(); }}><IcoReset /></button>}
        <span className="ds-lbl">freeze</span>
        <span className="ds-seg" style={{ flexShrink: 0 }}>
          <button type="button" className="ds-mode" data-on={tl.freezeAt != null || undefined} title={freezeFrame != null ? `Whole body frozen at frame ${freezeFrame}, click to move here` : 'Freeze whole body at playhead'} onClick={() => { eng.setFreezeAt(eng.currentTick()); bump(); }}>all</button>
          <button type="button" className="ds-mode" data-on={selFrozen || undefined} disabled={!selTargets.length} title={selFreezeTitle} onClick={freezeHere}>selected</button>
        </span>
        {tl.freezeAt != null && <button type="button" className="ds-ico" title="Unfreeze whole body" onClick={() => { eng.setFreezeAt(null); bump(); }}><IcoReset /></button>}
        {selFrozen && <button type="button" className="ds-ico" style={{ color: '#96e6ff' }} title="Unfreeze selected" onClick={() => unfreezeGroup(selTargets)}><IcoReset /></button>}
        {events && <span className="ds-seg" style={{ flexShrink: 0 }} title="Add an event at the playhead"><button type="button" className="ds-mode" data-on={evMenu || undefined} onClick={(e) => toggleEvMenu(e.currentTarget)}>+ event</button></span>}
        <span style={{ flex: 1 }} />
        <button type="button" className="ds-ico" data-rec={autoKey || undefined} title={`Auto-key ${autoKey ? 'on' : 'off'}`} onClick={() => { const n = !autoKey; setAutoKey(n); eng.setAutoKey(n); }}><IcoRecord on={autoKey} /></button>
        <button type="button" className="ds-ico" data-on={autoEnds || undefined} title={`Auto-ends ${autoEnds ? 'on' : 'off'}, first edit also keys both ends`} onClick={() => { const n = !autoEnds; setAutoEnds(n); eng.setAutoEndpoints(n); }}><IcoEnds /></button>
        <button type="button" className="ds-ico" style={{ color: '#3ec96b' }} title="Key the pose" onClick={() => { eng.addKeyAtCurrent(); bump(); }}><IcoDiamond /></button>
        <button type="button" className="ds-ico" style={{ color: '#cc66ff' }} title="Key survivor position" onClick={() => { eng.addSceneKeyAtPlayhead(); bump(); }}><IcoPin /></button>
        <button type="button" className="ds-ico" style={{ color: '#ffb034' }} title="Key the camera" onClick={() => { const f = eng.keyCameraAtPlayhead(); bump(); onToast(`camera keyed at frame ${f}`); }}><IcoCamera /></button>
        <button type="button" className="ds-ico" data-on={showPaths || undefined} title={`Survivor paths ${showPaths ? 'on' : 'off'}`} onClick={() => { const n = !showPaths; setShowPaths(n); eng.setShowPaths(n); }}><IcoPath /></button>
        <span style={{ width: 1, height: 18, background: 'rgba(255,255,255,.1)', margin: '0 1px' }} />
        <button type="button" className="ds-ico" data-on={selOnly || undefined} title={selOnly ? 'Show all edited bones' : 'Show selected bone only'} onClick={() => setSelOnly((v) => !v)}><IcoFilter /></button>
        <button type="button" className="ds-ico" title="Fit to view" onClick={doFit}><IcoFit /></button>
        <span className="ds-seg" title="Zoom (or scroll)">
          <RepeatButton className="ds-step" title="Zoom out" onStep={() => setZoom((z) => clampZoom(z / 1.15))}><IcoMinus /></RepeatButton>
          <span className="ds-val" style={{ width: 42, cursor: 'default' }}>{zoom < 1 ? zoom.toFixed(2) : zoom.toFixed(1)}x</span>
          <RepeatButton className="ds-step" title="Zoom in" onStep={() => setZoom((z) => clampZoom(z * 1.15))}><IcoPlus /></RepeatButton>
        </span>
        <span style={{ width: 1, height: 18, background: 'rgba(255,255,255,.1)', margin: '0 1px' }} />
        <button type="button" className="ds-ico" data-on={loop || undefined} title={`Loop ${loop ? 'on' : 'off'}`} onClick={onToggleLoop}><IcoLoop /></button>
        <select value={speed} onChange={(e) => onSpeed(Number(e.target.value))} title="Playback speed" style={{ height: 26, boxSizing: 'border-box', background: 'rgba(255,255,255,.02)', color: 'var(--text)', border: '1px solid rgba(255,255,255,.1)', borderRadius: 7, padding: '0 4px', fontSize: 11, fontFamily: mono, cursor: 'pointer' }}>
          {[0.25, 0.5, 1, 2].map((s) => <option key={s} value={s}>{s}x</option>)}
        </select>
        {onClose && <button type="button" className="ds-ico" title="Close the timeline" onClick={onClose}><IcoClose /></button>}
      </div>
      )}
      {isMobile && (() => {
        const optLbl: React.CSSProperties = { fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.06em', color: 'var(--muted)' };
        const grp: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 8 };
        const tog = (on: boolean, rec = false): React.CSSProperties => ({ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 31, padding: '0 12px', fontSize: 12, fontWeight: 500, borderRadius: 999, cursor: 'pointer', border: `1px solid ${on ? (rec ? 'rgba(255,59,59,.55)' : 'var(--accent)') : 'var(--line)'}`, background: on ? (rec ? 'rgba(255,59,59,.16)' : 'var(--accent)') : '#16161d', color: on ? (rec ? '#ff7a6b' : '#fff') : 'var(--text)' });
        const dot = (on: boolean, rec = false) => <span style={{ width: 10, height: 10, borderRadius: 999, flexShrink: 0, background: on ? (rec ? '#ff5b5b' : '#fff') : 'transparent', border: `2px solid ${on ? (rec ? '#ff5b5b' : '#fff') : 'var(--muted)'}` }} />;
        return (
        <div className="ds-mob" style={{ display: 'flex', flexDirection: 'column', gap: 9, marginBottom: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <button type="button" className="ds-ico" title={playing ? 'Pause' : 'Play'} onClick={onTogglePlay}>{playing ? <IcoPause /> : <IcoPlay />}</button>
            <button type="button" className="ds-ico" title="Play from the start" onClick={onReplay}><IcoReplay /></button>
            <button type="button" className="ds-ico" style={{ color: '#3ec96b' }} title="Key the pose" onClick={() => { eng.addKeyAtCurrent(); bump(); }}><IcoDiamond /></button>
            <button type="button" className="ds-ico" data-rec={autoKey || undefined} title={`Auto-key ${autoKey ? 'on' : 'off'}`} onClick={() => { const n = !autoKey; setAutoKey(n); eng.setAutoKey(n); }}><IcoRecord on={autoKey} /></button>
            <button type="button" className="ds-ico" data-on={mode === 'graph' || undefined} title={mode === 'graph' ? 'Dope sheet' : 'Graph editor'} onClick={toggleMode}><IcoGraph /></button>
            <span className="ds-chip" style={{ marginLeft: 2 }}>{frames.length} fr</span>
            <span style={{ flex: 1 }} />
            <button type="button" className="ds-ico" data-on={mobMore || undefined} title="More options" onClick={() => setMobMore((v) => !v)}><IcoSliders /></button>
          </div>
          {mobMore && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 11, padding: '10px 2px 3px', borderTop: '1px solid rgba(255,255,255,.08)' }}>
              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={grp}><span style={optLbl}>Length</span>
                  <span className="ds-seg">
                    <RepeatButton className="ds-step" title="Shorter" onStep={() => { eng.setLengthScale(eng.lengthScaleOf() / 1.06); bump(); }}><IcoMinus /></RepeatButton>
                    <NumField value={tl.lengthScale} display={`${tl.lengthScale.toFixed(2)}x`} width={52} title="Length multiplier" onCommit={(n) => { eng.setLengthScale(n); bump(); }} />
                    <RepeatButton className="ds-step" title="Longer" onStep={() => { eng.setLengthScale(eng.lengthScaleOf() * 1.06); bump(); }}><IcoPlus /></RepeatButton>
                  </span>
                </span>
                <span style={grp}><span style={optLbl}>End</span>
                  <span className="ds-seg">
                    <RepeatButton className="ds-step" title="Trim a frame" onStep={() => { eng.nudgeClipEnd(-1); bump(); }}><IcoMinus /></RepeatButton>
                    <NumField value={endFrames} display={`${endFrames} fr`} integer min={2} width={52} title="End frame" onCommit={setEndFrames} />
                    <RepeatButton className="ds-step" title="Extend a frame" onStep={() => { eng.nudgeClipEnd(1); bump(); }}><IcoPlus /></RepeatButton>
                  </span>
                  {tl.clipEnd != null && <button type="button" className="ds-ico" title="Reset to full length" onClick={() => { eng.setClipEnd(null); bump(); }}><IcoReset /></button>}
                </span>
                <span style={grp}><span style={optLbl}>Freeze</span>
                  <span className="ds-seg" style={{ flexShrink: 0 }}>
                    <button type="button" className="ds-mode" data-on={tl.freezeAt != null || undefined} title={freezeFrame != null ? `Whole body frozen at frame ${freezeFrame}, click to move here` : 'Freeze whole body at playhead'} onClick={() => { eng.setFreezeAt(eng.currentTick()); bump(); }}>all</button>
                    <button type="button" className="ds-mode" data-on={selFrozen || undefined} disabled={!selTargets.length} title={selFreezeTitle} onClick={freezeHere}>selected</button>
                  </span>
                  {tl.freezeAt != null && <button type="button" className="ds-ico" title="Unfreeze whole body" onClick={() => { eng.setFreezeAt(null); bump(); }}><IcoReset /></button>}
                  {selFrozen && <button type="button" className="ds-ico" style={{ color: '#96e6ff' }} title="Unfreeze selected" onClick={() => unfreezeGroup(selTargets)}><IcoReset /></button>}
                </span>
                {events && <span style={grp}><span className="ds-seg" style={{ flexShrink: 0 }} title="Add an event at the playhead"><button type="button" className="ds-mode" data-on={evMenu || undefined} onClick={(e) => toggleEvMenu(e.currentTarget)}>+ event</button></span></span>}
              </div>
              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={grp}><span style={optLbl}>Zoom</span>
                  <span className="ds-seg">
                    <RepeatButton className="ds-step" title="Zoom out" onStep={() => setZoom((z) => clampZoom(z / 1.15))}><IcoMinus /></RepeatButton>
                    <span className="ds-val" style={{ width: 46, cursor: 'default' }}>{zoom < 1 ? zoom.toFixed(2) : zoom.toFixed(1)}x</span>
                    <RepeatButton className="ds-step" title="Zoom in" onStep={() => setZoom((z) => clampZoom(z * 1.15))}><IcoPlus /></RepeatButton>
                  </span>
                </span>
                <button type="button" onClick={doFit} style={tog(false)}>Fit</button>
                <span style={grp}><span style={optLbl}>Speed</span>
                  <select value={speed} onChange={(e) => onSpeed(Number(e.target.value))} style={{ height: 31, boxSizing: 'border-box', background: '#16161d', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 8, padding: '0 6px', fontSize: 12, fontFamily: mono, cursor: 'pointer' }}>
                    {[0.25, 0.5, 1, 2].map((s) => <option key={s} value={s}>{s}x</option>)}
                  </select>
                </span>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" onClick={() => { const n = !autoEnds; setAutoEnds(n); eng.setAutoEndpoints(n); }} style={tog(autoEnds)} title="First edit also keys both ends">{dot(autoEnds)}Auto-ends</button>
                <button type="button" onClick={() => setSelOnly((v) => !v)} style={tog(selOnly)} title="Show selected bone only">{dot(selOnly)}Selected only</button>
                {objLanes > 1 && <button type="button" onClick={toggleSolo} style={tog(solo)} title="Show selected survivor only">{dot(solo)}Selected survivor only</button>}
                <button type="button" onClick={onToggleLoop} style={tog(loop)} title="Loop playback">{dot(loop)}Loop</button>
              </div>
            </div>
          )}
        </div>
        );
      })()}
      {keySel.size > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
          <span className="ds-chip" style={{ borderColor: 'rgba(255,210,63,.45)', color: '#ffd23f' }}>{keySel.size} key{keySel.size === 1 ? '' : 's'} selected</span>
          {!isMobile && <span style={{ flex: 1 }} />}
          <button type="button" className="ds-ico" title="Copy keys" onClick={() => { const n = eng.copyKeys(parseSel(keySel)); onToast(`copied ${n} keyframe${n === 1 ? '' : 's'}`); }}><IcoCopy /></button>
          <button type="button" className="ds-ico" disabled={!eng.keyClipboardSize()} title="Paste at playhead" onClick={() => { const p = eng.pasteKeysAt(eng.currentTick()); setKeySel(new Set(p.map((m) => kid(m.bone, m.tick)))); bump(); }}><IcoPaste /></button>
          <button type="button" className="ds-ico" title="Delete keys" onClick={() => { eng.deleteKeys(parseSel(keySel)); setKeySel(new Set()); bump(); }}><IcoTrash /></button>
          <button type="button" className="ds-ico" data-on={interpNow === 'constant' || undefined} title="Constant (hold until next key)" onClick={() => setInterp('constant')}><IcoConstant /></button>
          <button type="button" className="ds-ico" data-on={interpNow === 'linear' || undefined} title="Linear (even speed)" onClick={() => setInterp('linear')}><IcoLinear /></button>
          <button type="button" className="ds-ico" data-on={interpNow === 'bezier' || undefined} title="Bezier (ease in and out)" onClick={() => setInterp('bezier')}><IcoBezier /></button>
          <button type="button" className="ds-ico" title="Smooth (don't stop at each key)" onClick={() => { eng.smoothKeys(selRefs); bump(); onToast('smoothed the selected keys'); }}><IcoSmooth /></button>
          <button type="button" className="ds-ico" title="Clear selection" onClick={() => setKeySel(new Set())}><IcoClose /></button>
        </div>
      )}
      {selFreeze && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
          <span className="ds-chip" style={{ borderColor: 'rgba(150,230,255,.5)', color: '#96e6ff' }}>{selFreeze.label} frozen from frame {frameNo(selFreeze.tick)}</span>
          {!isMobile && <span style={{ flex: 1 }} />}
          <span className="ds-seg" style={{ flexShrink: 0 }}>
            <button type="button" className="ds-mode" title="Freeze from the playhead instead" onClick={() => { eng.setBonesFrozen(selFreeze.bones, eng.currentTick()); bump(); }}>move here</button>
            <button type="button" className="ds-mode" title="Unfreeze (Delete)" onClick={() => { unfreezeGroup(selFreeze.bones); setFreezeSel(null); }}>unfreeze</button>
          </span>
          <button type="button" className="ds-ico" title="Clear selection" onClick={() => setFreezeSel(null)}><IcoClose /></button>
        </div>
      )}
      {events && evMenu && (
        <div onPointerDown={(e) => e.stopPropagation()} style={{ position: 'fixed', left: evAt.current.left, bottom: evAt.current.bottom, zIndex: 60, minWidth: 240, maxHeight: Math.max(160, Math.min(420, window.innerHeight - evAt.current.bottom - 16)), overflow: 'auto', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 8, padding: 6, boxShadow: '0 8px 24px #0009' }}>
          <div style={{ display: 'flex', alignItems: 'center', padding: '2px 6px 6px' }}>
            <span style={{ flex: 1, fontSize: 11, color: 'var(--muted)' }}>Add at the playhead</span>
            <button type="button" className="ds-ico" title="Close" onClick={() => setEvMenu(false)}><IcoClose /></button>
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
            extra={objLanes > 1 && <span role="button" onClick={(e) => { e.stopPropagation(); toggleSolo(); }} title={solo ? `Show all ${objLanes}` : 'Show selected survivor only'} style={{ marginLeft: 6, padding: '0 5px', borderRadius: 999, letterSpacing: 0, border: `1px solid ${solo ? 'var(--accent)' : 'var(--line)'}`, color: solo ? '#fff' : 'var(--muted)', background: solo ? 'var(--accent)' : 'transparent' }}>{solo ? `1/${objLanes}` : 'all'}</span>} />
          {!sections.scene && sceneLanes.map((L) => (
            <div key={L.kind + L.id} title={`${L.label}${L.follow ? ' (follows another)' : ''}`}
              style={{ height: LANE, fontSize: 10.5, color: L.hidden ? 'rgba(255,255,255,.28)' : 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: `${LANE}px` }}>{L.label}</div>
          ))}
          {!sections.scene && partner && (
            <div role="button" onClick={() => { eng.setActiveActorId(partner.id); bump(); }} title={`Pose ${partner.label}`}
              style={{ height: LANE, fontSize: 10.5, color: '#aab3c5', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: `${LANE}px`, cursor: 'pointer' }}>{'⇄'} {partner.label}</div>
          )}
          {events && (<>
            <SecHead h={SECH} label={events.label} open={evOpen} onClick={() => setEvOpen((v) => !v)}
              extra={<span role="button" title="Add an event at the playhead" onClick={(e) => { e.stopPropagation(); toggleEvMenu(e.currentTarget); }}
                style={{ marginLeft: 6, padding: '0 5px', borderRadius: 999, letterSpacing: 0, border: '1px solid var(--line)', color: 'var(--text)' }}>+</span>} />
            {evOpen && <div style={{ height: EVL }} />}
          </>)}
          <SecHead h={SECH} label={`Bones${tl.frameCount ? ` (${tl.frameCount} fr)` : ''}`} open={!sections.bones} onClick={() => setSections((v) => ({ ...v, bones: !v.bones }))} />
          {summaryTicks.length > 0 && <div title="Every keyed frame" style={{ height: SUM, fontSize: 10, fontWeight: 600, letterSpacing: '.03em', color: 'var(--muted)', lineHeight: `${SUM}px`, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{isMobile ? 'all' : 'summary'}</div>}
          <div ref={gutterVpRef} style={{ height: sections.bones ? 0 : lanesShown, overflowY: 'hidden', paddingBottom: sections.bones ? 0 : 2 }}>
            {tracks.map((t) => t.freeze ? (
              <div key={t.bone} className="ds-frzlbl" role="button" onClick={() => pickFreeze(t.bone)} title={`${t.freeze.label} frozen from frame ${frameNo(t.freeze.tick)}`}
                style={{ height: LANE, display: 'flex', alignItems: 'center', gap: 2, fontSize: 10.5, color: '#96e6ff', lineHeight: `${LANE}px`, cursor: 'pointer', fontWeight: freezeSel === t.bone ? 700 : undefined }}>
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.freeze.label}</span>
                <span role="button" className="ds-frzx" title="Unfreeze" onClick={(e) => { e.stopPropagation(); unfreezeGroup(t.freeze!.bones); if (freezeSel === t.bone) setFreezeSel(null); }}>×</span>
              </div>
            ) :<div key={t.bone} title={t.grip ? `${t.grip.label} (filled holds, hollow lets go)` : t.bone} style={{ height: LANE, fontSize: 10.5, color: t.grip ? (t.grip.contact ? '#ff9f43' : '#2ee6c8') : 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: `${LANE}px` }}>{t.grip ? t.grip.label : t.bone.replace(/^Bip01_?/, '')}</div>)}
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
                if (maxX - minX < 3 && maxY - minY < 3) { if (!e.shiftKey) setKeySel(new Set()); setEvSel(null); setFreezeSel(null); } // a click on empty space clears the selection
                else {
                  const picked = new Set<string>();
                  const sumTop = HEAD + bonesTop;
                  if (!sections.bones && summaryTicks.length && sumTop + SUM >= minY && sumTop <= maxY) for (const tick of summaryTicks) { const x = xOfTick(tick); if (x >= minX && x <= maxX) frameIds(tick).forEach((id) => picked.add(id)); } // summary diamonds stand for every key on their frame
                  const vScroll = lanesVpRef.current?.scrollTop ?? 0; // lanes scroll independently of the pinned header, so shift each lane's y by the scroll
                  tracks.forEach((t, ti) => { const top = laneTop(ti) - vScroll, bot = top + LANE; if (bot < minY || top > maxY) return; for (const tick of t.keys) { const x = xOfTick(tick); if (x >= minX && x <= maxX) picked.add(kid(t.bone, tick)); } });
                  if (!sections.scene) sceneLanes.forEach((L, i) => { const top = sceneLaneTop(i), bot = top + LANE; if (bot < minY || top > maxY) return; for (const k of L.keys) { const x = xOfF(k.frame); if (x >= minX && x <= maxX) picked.add(sceneKeyId(L.kind, L.id, k.frame)); } }); // scene lanes are pinned, so no scroll correction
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
                {g.major && <span style={{ position: 'absolute', top: 4, left: 3, fontSize: 9, color: g.beyond ? 'rgba(255,255,255,.22)' : 'var(--muted)', fontFamily: mono, fontVariantNumeric: 'tabular-nums', pointerEvents: 'none' }}>{g.label}</span>}
              </div>
            ))}
            {fullW > lastX + 1 && <div title="Past the end of the scene" style={{ position: 'absolute', left: `${lastX}px`, top: 0, width: `${fullW - lastX}px`, bottom: 0, background: 'rgba(0,0,0,.4)', pointerEvents: 'none', zIndex: 1 }} />}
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
              <div style={{ position: 'absolute', left: '50%', top: 3, width: 8, height: 8, marginLeft: -4, transform: 'rotate(45deg)', background: '#ffb034', border: '1px solid rgba(0,0,0,.5)', pointerEvents: 'none' }} />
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
            {(() => {
              const df = keyDrag ? dragFrames(keyDrag) / SF : 0; // live offset as a fraction of the scene ruler, shared by every selected key
              const summaryDrag = !!keyDrag && keyDrag.bone === SUMMARY;
              return (<>
              <div style={{ height: SECH }} />
              {!sections.scene && sceneLanes.map((L, li) => (
                <div key={L.kind + L.id} style={{ height: LANE, position: 'relative', background: li % 2 ? 'rgba(255,255,255,.018)' : 'transparent' }}>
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
                        style={{ position: 'absolute', left: `${PAD + shown * usable}px`, top: 3, width: 9, height: 9, marginLeft: -5, transform: 'rotate(45deg)', background: selected ? '#ffd23f' : k.interp === 'bezier' ? '#cc66ff' : '#5b8cff', border: '1px solid rgba(0,0,0,.55)', boxShadow: selected ? '0 0 0 1.5px #ffd23f, 0 0 0 3px rgba(255,210,63,.25)' : '0 0 0 1px rgba(255,255,255,.07)', zIndex: selected ? 2 : 1, cursor: 'grab' }} />
                    );
                  })}
                </div>
              ))}
              {!sections.scene && partner && (
                <div style={{ height: LANE, position: 'relative', background: 'rgba(170,179,197,.05)' }}>
                  <div title={`${partner.label}'s clip`} style={{ position: 'absolute', left: xOfF(partner.start), width: Math.max(2, xOfF(partner.start + partner.len) - xOfF(partner.start)), top: 6, height: 3, borderRadius: 2, background: 'rgba(170,179,197,.22)', pointerEvents: 'none' }} />
                  {partner.frames.map((f) => (
                    <div key={f} className="ds-key" title={`Go to frame ${Math.round(f)}`}
                      onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); eng.seekScene(f); bump(); }}
                      style={{ position: 'absolute', left: `${xOfF(f)}px`, top: 4, width: 7, height: 7, marginLeft: -4, transform: 'rotate(45deg)', background: '#14141a', border: '1.5px solid #aab3c5', zIndex: 1, cursor: 'pointer' }} />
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
                        <div key={i} title={`${it.title}. Drag to move, right-click to remove`}
                          onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); setEvSel(i); setEvDrag({ i, tp: it.timePc, moved: false }); }}
                          onPointerMove={(e) => { if (!evDrag || evDrag.i !== i || !(e.buttons & 1)) return; setEvDrag({ i, tp: evTpAt(e.clientX), moved: true }); }}
                          onPointerUp={(e) => { e.stopPropagation(); const d = evDrag; setEvDrag(null); if (d && d.i === i && d.moved && d.tp !== it.timePc) events.onMove(i, d.tp); }}
                          onPointerCancel={() => setEvDrag(null)}
                          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); events.onRemove(i); setEvSel(null); }}
                          style={{ position: 'absolute', left: `${evX(tp)}px`, top: 2, height: EVL - 4, maxWidth: 150, display: 'flex', alignItems: 'center', gap: 4, paddingRight: 6, borderLeft: `2px solid ${on ? '#ffd23f' : '#ffb034'}`, background: on ? 'rgba(255,210,63,.22)' : 'rgba(255,176,52,.16)', borderRadius: '0 4px 4px 0', fontSize: 9.5, lineHeight: 1, color: on ? '#fff' : 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', cursor: 'grab', zIndex: on ? 3 : 2, touchAction: 'none' }}>
                          <span style={{ paddingLeft: 4, overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.label}</span>
                        </div>
                      );
                    })}
                    {!events.items.length && <span style={{ position: 'absolute', left: PAD + 4, top: 4, fontSize: 9.5, color: 'rgba(255,255,255,.3)', pointerEvents: 'none', whiteSpace: 'nowrap' }}>none yet: + adds one at the playhead</span>}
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
                      <div key={tick} className="ds-key" title={`Frame ${tick}, all keys`}
                        onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); if (e.shiftKey) { setKeySel((prev) => { const n = new Set(prev); const all = ids.every((id) => n.has(id)); ids.forEach((id) => all ? n.delete(id) : n.add(id)); return n; }); return; } if (!(ids.length > 0 && ids.every((id) => keySel.has(id)))) setKeySel(new Set(ids)); const gf = fracAt(e.clientX); setKeyDrag({ bone: SUMMARY, from: tick, grabFrac: gf, curFrac: gf }); }} // keep an existing multi-frame selection when grabbing a frame that's already in it
                        onPointerMove={(e) => { if (primary) { if (!(e.buttons & 1)) { setKeyDrag(null); return; } setKeyDrag((kd) => kd ? { ...kd, curFrac: fracAt(e.clientX) } : null); } }}
                        onPointerUp={(e) => { e.stopPropagation(); if (primary) commitKeyDrag(keyDrag!); }}
                        onPointerCancel={() => setKeyDrag(null)} onLostPointerCapture={() => { if (primary) setKeyDrag(null); }}
                        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); eng.deleteKeys(parseSel(new Set(ids))); setKeySel((prev) => { const n = new Set(prev); ids.forEach((id) => n.delete(id)); return n; }); bump(); }}
                        style={{ position: 'absolute', left: `${PAD + shownFrac * usable}px`, top: 3, width: 9, height: 9, marginLeft: -5, transform: 'rotate(45deg)', background: allSel ? '#ffd23f' : anySel ? '#ffe6a0' : '#c3ccdd', border: '1px solid rgba(0,0,0,.6)', boxShadow: allSel ? '0 0 0 1.5px #ffd23f, 0 0 0 3px rgba(255,210,63,.25)' : '0 0 0 1px rgba(255,255,255,.14)', zIndex: allSel || anySel ? 2 : 1, cursor: 'grab' }} />
                    );
                  })}
                </div>
              )}
              <div ref={lanesVpRef} className="ds-lanes" onScroll={syncGutterScroll} style={{ height: sections.bones ? 0 : lanesShown, overflowX: 'hidden', overflowY: 'auto', touchAction: 'pan-y', paddingBottom: sections.bones ? 0 : 2 }}>{/* the rotated key diamonds overhang their row by ~1px: without this a lone lane grows a scrollbar */}
              {(sections.bones ? [] : tracks).map((t, ti) => (
                <div key={t.bone} style={{ height: LANE, position: 'relative', background: ti % 2 ? 'rgba(255,255,255,.018)' : 'transparent' }}>
                  {t.freeze && (() => {
                    const g = t.freeze, dragging = freezeDrag?.key === t.bone, at = dragging ? freezeDrag!.tick : g.tick, x0 = xOfTick(at);
                    const off = (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); unfreezeGroup(g.bones); if (freezeSel === t.bone) setFreezeSel(null); };
                    const sel = freezeSel === t.bone;
                    return (<>
                      <div title={`${g.label} frozen from frame ${frameNo(at)}. Click to select, Delete unfreezes`} onContextMenu={off}
                        onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); pickFreeze(t.bone); }}
                        style={{ position: 'absolute', left: x0, width: Math.max(0, clipEndX - x0), top: 3, height: LANE - 6, borderRadius: '0 3px 3px 0', background: 'linear-gradient(90deg, rgba(150,230,255,.3), rgba(150,230,255,.12))', boxShadow: sel ? 'inset 0 0 0 1px #ffd23f' : undefined, fontSize: 9, lineHeight: `${LANE - 6}px`, paddingLeft: 7, boxSizing: 'border-box', color: '#d6f5ff', whiteSpace: 'nowrap', overflow: 'hidden', cursor: 'pointer' }}>{isMobile ? g.label : null}</div>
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
                    return segs.map((s, i) => <div key={'g' + i} style={{ position: 'absolute', left: edge(s.x0), width: Math.max(0, edge(s.x1) - edge(s.x0)), top: 5, height: 5, borderRadius: 3, pointerEvents: 'none', background: `linear-gradient(90deg, rgba(${rgb},${0.08 + 0.32 * s.a}), rgba(${rgb},${0.08 + 0.32 * s.b}))` }} />);
                  })()}
                  {t.keys.map((tick) => {
                    const id = kid(t.bone, tick), selected = keySel.has(id), primary = !!keyDrag && keyDrag.bone === t.bone && keyDrag.from === tick;
                    const moving = !!keyDrag && selected;
                    const origFrac = tickToF(tick) / SF, shownFrac = moving ? Math.max(0, Math.min(1, origFrac + df)) : origFrac;
                    return (
                      <div key={tick} className="ds-key" title={`Tick ${tick} (right-click to delete)`}
                        onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); if (e.shiftKey) { setKeySel((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; }); return; } if (!keySel.has(id)) setKeySel(new Set([id])); const gf = fracAt(e.clientX); setKeyDrag({ bone: t.bone, from: tick, grabFrac: gf, curFrac: gf }); }}
                        onPointerMove={(e) => { if (primary) { if (!(e.buttons & 1)) { setKeyDrag(null); return; } setKeyDrag((kd) => kd ? { ...kd, curFrac: fracAt(e.clientX) } : null); } }}
                        onPointerUp={(e) => { e.stopPropagation(); if (primary) commitKeyDrag(keyDrag!); }}
                        onPointerCancel={() => setKeyDrag(null)} onLostPointerCapture={() => { if (primary) setKeyDrag(null); }}
                        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); if (selected && keySel.size > 1) { eng.deleteKeys(parseSel(keySel)); setKeySel(new Set()); } else eng.deleteKey(t.bone, tick); bump(); }}
                        style={{ position: 'absolute', left: `${PAD + shownFrac * usable}px`, top: 3, width: 9, height: 9, marginLeft: -5, transform: 'rotate(45deg)', background: selected ? '#ffd23f' : t.grip ? (t.grip.on.includes(tick) ? (t.grip.contact ? '#ff9f43' : '#2ee6c8') : '#14141a') : '#3ec96b', border: t.grip && !selected ? `1.5px solid ${t.grip.contact ? '#ff9f43' : '#2ee6c8'}` : '1px solid rgba(0,0,0,.55)', boxShadow: selected ? '0 0 0 1.5px #ffd23f, 0 0 0 3px rgba(255,210,63,.25)' : '0 0 0 1px rgba(255,255,255,.07)', zIndex: selected ? 2 : 1, cursor: 'grab' }} />
                    );
                  })}
                </div>
              ))}
              </div>
              </>);
            })()}
            {keyBox && <div style={{ position: 'absolute', left: Math.min(keyBox.x0, keyBox.x1), top: Math.min(keyBox.y0, keyBox.y1), width: Math.abs(keyBox.x1 - keyBox.x0), height: Math.abs(keyBox.y1 - keyBox.y0), border: '1px solid var(--accent)', background: 'rgba(91,140,255,.14)', pointerEvents: 'none', zIndex: 4 }} />}
            </div>
          </div>
          <div style={{ position: 'relative', height: 5, marginTop: 3 }}>
            <div ref={thumbRef} title="Drag to scroll"
              onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); thumbDragRef.current = { startX: e.clientX, startLeft: scrollRef.current?.scrollLeft ?? 0 }; }}
              onPointerMove={(e) => { const d = thumbDragRef.current, sc = scrollRef.current; if (!d || !sc) return; if (!(e.buttons & 1)) { thumbDragRef.current = null; return; } sc.scrollLeft = d.startLeft + (e.clientX - d.startX) * (sc.scrollWidth / Math.max(1, sc.clientWidth)); }}
              onPointerUp={(e) => { thumbDragRef.current = null; try { (e.currentTarget as Element).releasePointerCapture(e.pointerId); } catch { /* not captured */ } }}
              onPointerCancel={() => { thumbDragRef.current = null; }} onLostPointerCapture={() => { thumbDragRef.current = null; }}
              style={{ position: 'absolute', top: 0, height: 5, width: 0, minWidth: 20, borderRadius: 3, background: 'var(--muted)', opacity: 0.55, cursor: 'grab', display: 'none' }} />
          </div>
        </div>
      </div>
      )}
    </div>
  );
}
