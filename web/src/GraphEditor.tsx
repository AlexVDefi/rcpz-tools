import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CharacterEngine, GraphChannel, GraphEdit } from './render/character-engine';
import { evalCurve, INTERPS, EASINGS, HANDLE_TYPES, type FKey, type HandleType } from './anim-edit/fcurve';
import type { Chan } from './anim-edit/keycurves';
import { keyId, splitKeySel } from './Dopesheet';

// Blender's default theme colours for the graph editor.
const CHAN_COLOR: Record<Chan, string> = { rx: '#e05252', ry: '#58c458', rz: '#5782e6', px: '#ff9a9a', py: '#9ae89a', pz: '#9ab8ff', dist: '#e0e0e0', yaw: '#ffb034', pitch: '#d68cff', roll: '#5fd6d6', lens: '#f2d45c' };
const CHAN_SHORT: Record<Chan, string> = { rx: 'X Rotation', ry: 'Y Rotation', rz: 'Z Rotation', px: 'X Location', py: 'Y Location', pz: 'Z Location', dist: 'Distance', yaw: 'Around', pitch: 'Height', roll: 'Tilt', lens: 'Focal Length' };
const HANDLE_COLOR: Record<HandleType, [string, string]> = {
  auto_clamped: ['#994030', '#f0af90'], auto: ['#909000', '#f0ff40'], vector: ['#409030', '#40c030'], aligned: ['#803060', '#f090a0'], free: ['#6a6a6a', '#e8e8e8'],
};
const KEY_SEL = '#ff8500';
const HEAD = 19;

type Part = 'key' | 'l' | 'r';
type Pt = { id: string; owner: string; chan: Chan; t: number; part: Part; x: number; y: number };
type Norm = { mid: number; half: number };
type View = { f0: number; f1: number; v0: number; v1: number };
type DragItem = { owner: string; chan: Chan; t0: number; part: Part; ot: number; ov: number; unit: 'tick' | 'frame' };
type Drag = { sx: number; sy: number; started: boolean; modal: boolean; axis: 'x' | 'y' | null; items: DragItem[]; norms: Map<string, Norm>; moves: { owner: string; t0: number; t: number }[] };
type Menu = { kind: 'interp' | 'easing' | 'handle'; x: number; y: number };

export const pointId = (owner: string, chan: Chan, t: number, part: Part) => owner + '|' + chan + '|' + t + '|' + part;
const parsePoint = (id: string) => { const [owner, chan, t, part] = id.split('|'); return { owner, chan: chan as Chan, t: +t, part: part as Part }; };

function niceStep(range: number, px: number, minPx: number) {
  const raw = range * minPx / Math.max(1, px), p = Math.pow(10, Math.floor(Math.log10(raw || 1))), n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

type Props = {
  engine: CharacterEngine;
  boneTick: number;
  bump: () => void;
  keySel: Set<string>;
  setKeySel: React.Dispatch<React.SetStateAction<Set<string>>>;
  height: number;
  isMobile?: boolean;
  onToggleMode: () => void;
};

export function GraphEditor({ engine: eng, boneTick, bump, keySel, setKeySel, height, isMobile, onToggleMode }: Props) {
  void boneTick;
  const st = eng.sceneTimeline(), cs = st.clip, SF = Math.max(1, st.frames);
  const tickToF = (t: number) => cs ? cs.start + ((t - cs.lo) / Math.max(1e-6, cs.hi - cs.lo)) * cs.len : t;
  const fToTick = (f: number) => cs ? cs.lo + ((f - cs.start) / Math.max(1e-6, cs.len)) * (cs.hi - cs.lo) : f;
  const dfToTick = (df: number) => cs ? df * (cs.hi - cs.lo) / Math.max(1e-6, cs.len) : df;
  const affected = eng.affectedForSelection(), tl = eng.keyframeTimeline();
  const edited = tl.tracks.filter((t) => t.keys.length && !t.grip).map((t) => t.bone);
  const shownBones = affected.filter((b) => edited.includes(b));
  const bones = shownBones.length ? shownBones : edited;
  const channels = eng.graphChannels(bones, st.lanes.filter((L) => L.keys.length).map((L) => ({ kind: L.kind, id: L.id })));

  const [vis, setVis] = useState<Record<string, boolean>>({});
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [normalize, setNormalize] = useState(() => { try { return localStorage.getItem('pz-graph-norm') === '1'; } catch { return false; } });
  const [allHandles, setAllHandles] = useState(false);
  const [sel, setSel] = useState<Set<string>>(() => new Set());
  const [menu, setMenu] = useState<Menu | null>(null);
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const viewRef = useRef<View | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const ptsRef = useRef<Pt[]>([]);
  const dragRef = useRef<Drag | null>(null);
  const panRef = useRef<{ x: number; y: number; view: View; zoom: boolean } | null>(null);
  const scrubRef = useRef(false);
  const hoverRef = useRef(false);
  const mouseRef = useRef({ x: 0, y: 0 });
  const dirtyRef = useRef(true);
  const lastFrameRef = useRef(-1);
  const pushedSelRef = useRef('');
  useEffect(() => { try { localStorage.setItem('pz-graph-norm', normalize ? '1' : '0'); } catch { /* storage blocked */ } }, [normalize]);

  const isFlat = (c: GraphChannel) => c.keys.every((k) => Math.abs(k.v - c.keys[0].v) < 1e-6);
  const visible = (c: GraphChannel) => !collapsed[c.owner] && (vis[c.id] ?? !isFlat(c));
  const normOf = (c: GraphChannel): Norm => {
    if (!normalize) return { mid: 0, half: 1 };
    let lo = Infinity, hi = -Infinity; for (const k of c.keys) { lo = Math.min(lo, k.v); hi = Math.max(hi, k.v); }
    return hi - lo < 1e-6 ? { mid: lo, half: 1 } : { mid: (lo + hi) / 2, half: (hi - lo) / 2 };
  };
  const norms = new Map(channels.map((c) => [c.id, dragRef.current?.norms.get(c.id) ?? normOf(c)]));
  const toF = (c: { unit: 'tick' | 'frame' }, t: number) => c.unit === 'tick' ? tickToF(t) : t;
  const toT = (c: { unit: 'tick' | 'frame' }, f: number) => c.unit === 'tick' ? fToTick(f) : f;

  // Pull an outside change of the dopesheet selection in; our own pushes come back identical and are skipped.
  const keySelSig = [...keySel].sort().join(',');
  useEffect(() => {
    if (keySelSig === pushedSelRef.current) return;
    const want = new Set(keySel), next = new Set<string>();
    for (const c of channels) c.keys.forEach((k, i) => { if (!c.hidden[i] && want.has(keyId(c.owner, k.t))) next.add(pointId(c.owner, c.chan, k.t, 'key')); });
    pushedSelRef.current = keySelSig;
    setSel(next);
  }, [keySelSig]); // eslint-disable-line react-hooks/exhaustive-deps
  const commitSel = (next: Set<string>) => {
    setSel(next);
    const ids = new Set<string>(); for (const id of next) { const p = parsePoint(id); ids.add(keyId(p.owner, p.t)); }
    pushedSelRef.current = [...ids].sort().join(',');
    setKeySel(ids);
    dirtyRef.current = true;
  };

  const viewAll = (onlySel = false) => {
    let f0 = Infinity, f1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const c of channels) {
      if (!visible(c)) continue;
      const n = norms.get(c.id)!;
      c.keys.forEach((k, i) => {
        if (c.hidden[i] || (onlySel && !sel.has(pointId(c.owner, c.chan, k.t, 'key')))) return;
        const f = toF(c, k.t), v = (k.v - n.mid) / n.half;
        f0 = Math.min(f0, f); f1 = Math.max(f1, f); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
      });
    }
    if (!isFinite(f0)) { if (onlySel) return viewAll(false); f0 = 0; f1 = SF; v0 = -1; v1 = 1; }
    if (f1 - f0 < 2) { f0 -= 1; f1 += 1; }
    if (v1 - v0 < 1e-3) { v0 -= 1; v1 += 1; }
    const pf = (f1 - f0) * 0.06, pv = (v1 - v0) * 0.12;
    viewRef.current = { f0: f0 - pf, f1: f1 + pf, v0: v0 - pv, v1: v1 + pv };
    dirtyRef.current = true;
  };
  const chanSig = channels.map((c) => c.id).join(',');
  useEffect(() => { if (!dragRef.current) viewAll(); }, [chanSig, normalize]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const el = wrapRef.current; if (!el) return;
    const ro = new ResizeObserver(() => { setSize({ w: el.clientWidth, h: el.clientHeight }); dirtyRef.current = true; });
    ro.observe(el); setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const geo = () => {
    const v = viewRef.current ?? { f0: 0, f1: SF, v0: -1, v1: 1 }, W = size.w, H = size.h, gh = Math.max(1, H - HEAD);
    return {
      v, W, H,
      x: (f: number) => ((f - v.f0) / (v.f1 - v.f0)) * W,
      y: (d: number) => HEAD + (1 - (d - v.v0) / (v.v1 - v.v0)) * gh,
      f: (x: number) => v.f0 + (x / Math.max(1, W)) * (v.f1 - v.f0),
      d: (y: number) => v.v0 + (1 - (y - HEAD) / gh) * (v.v1 - v.v0),
      dfPerPx: (v.f1 - v.f0) / Math.max(1, W), dvPerPx: (v.v1 - v.v0) / gh,
    };
  };
  const handleShown = (c: GraphChannel, i: number, side: 'l' | 'r') => side === 'r' ? c.keys[i].interp === 'bezier' && i < c.keys.length - 1 : i > 0 && c.keys[i - 1].interp === 'bezier';

  const stateRef = useRef({ channels, sel, norms, visible, allHandles, toF, toT, SF, geo, handleShown });
  stateRef.current = { channels, sel, norms, visible, allHandles, toF, toT, SF, geo, handleShown };
  dirtyRef.current = true;

  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const frame = eng.sceneFrameNow();
      if (!dirtyRef.current && Math.abs(frame - lastFrameRef.current) < 1e-4) return;
      dirtyRef.current = false; lastFrameRef.current = frame;
      const cv = canvasRef.current, S = stateRef.current, g = S.geo(); if (!cv || g.W < 2 || g.H < 2) return;
      const dpr = window.devicePixelRatio || 1;
      if (cv.width !== Math.round(g.W * dpr) || cv.height !== Math.round(g.H * dpr)) { cv.width = Math.round(g.W * dpr); cv.height = Math.round(g.H * dpr); }
      const ctx = cv.getContext('2d')!; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#131318'; ctx.fillRect(0, 0, g.W, g.H);
      const endX = g.x(S.SF); if (endX < g.W) { ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(Math.max(0, endX), HEAD, g.W - Math.max(0, endX), g.H - HEAD); }
      ctx.font = '9px ui-monospace,SFMono-Regular,Menlo,monospace'; ctx.textBaseline = 'top';
      const fStep = Math.max(1, Math.round(niceStep(g.v.f1 - g.v.f0, g.W, 56)));
      for (let f = Math.ceil(g.v.f0 / fStep) * fStep; f <= g.v.f1; f += fStep) {
        const x = Math.round(g.x(f)) + 0.5;
        ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.fillRect(x, HEAD, 1, g.H - HEAD);
        ctx.fillStyle = '#8a8a96'; ctx.fillText(String(f), x + 3, 5);
      }
      const vStep = niceStep(g.v.v1 - g.v.v0, g.H - HEAD, 34);
      for (let d = Math.ceil(g.v.v0 / vStep) * vStep; d <= g.v.v1; d += vStep) {
        const y = Math.round(g.y(d)) + 0.5;
        ctx.fillStyle = Math.abs(d) < vStep * 1e-3 ? 'rgba(255,255,255,.16)' : 'rgba(255,255,255,.06)'; ctx.fillRect(0, y, g.W, 1);
        ctx.fillStyle = '#6f6f7a'; ctx.fillText(+d.toFixed(4) + '', 4, y + 2);
      }
      ctx.fillStyle = 'rgba(255,255,255,.04)'; ctx.fillRect(0, 0, g.W, HEAD); ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.fillRect(0, HEAD - 1, g.W, 1);
      const pts: Pt[] = [];
      for (const c of S.channels) {
        if (!S.visible(c)) continue;
        const n = S.norms.get(c.id)!, disp = (v: number) => (v - n.mid) / n.half, col = CHAN_COLOR[c.chan];
        const kf0 = S.toF(c, c.keys[0].t), kf1 = S.toF(c, c.keys[c.keys.length - 1].t);
        ctx.lineWidth = 1.5; ctx.setLineDash(c.chan === 'px' || c.chan === 'py' || c.chan === 'pz' ? [5, 3] : []);
        const selCurve = c.keys.some((k) => S.sel.has(pointId(c.owner, c.chan, k.t, 'key')));
        ctx.strokeStyle = col; ctx.globalAlpha = selCurve ? 1 : 0.72;
        ctx.beginPath();
        for (let x = 0; x <= g.W; x += 2) {
          const f = g.f(x), y = g.y(disp(evalCurve(c.keys, S.toT(c, f))));
          if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.globalAlpha = 0.5; ctx.setLineDash([2, 3]); ctx.strokeStyle = '#131318';
        ctx.beginPath(); ctx.moveTo(0, g.y(disp(c.keys[0].v))); ctx.lineTo(g.x(kf0), g.y(disp(c.keys[0].v)));
        ctx.moveTo(g.x(kf1), g.y(disp(c.keys[c.keys.length - 1].v))); ctx.lineTo(g.W, g.y(disp(c.keys[c.keys.length - 1].v))); ctx.stroke();
        ctx.globalAlpha = 1; ctx.setLineDash([]);
        c.keys.forEach((k: FKey, i) => {
          const kx = g.x(S.toF(c, k.t)), ky = g.y(disp(k.v));
          if (c.hidden[i]) { ctx.fillStyle = 'rgba(255,255,255,.28)'; ctx.fillRect(kx - 1.5, ky - 1.5, 3, 3); return; }
          const kid = pointId(c.owner, c.chan, k.t, 'key'), keySelected = S.sel.has(kid);
          const lid = pointId(c.owner, c.chan, k.t, 'l'), rid = pointId(c.owner, c.chan, k.t, 'r');
          if (S.allHandles || keySelected || S.sel.has(lid) || S.sel.has(rid)) {
            for (const side of ['l', 'r'] as const) {
              if (!S.handleShown(c, i, side)) continue;
              const hx = g.x(S.toF(c, side === 'l' ? k.lx : k.rx)), hy = g.y(disp(side === 'l' ? k.ly : k.ry));
              const id = side === 'l' ? lid : rid, hsel = keySelected || S.sel.has(id), [cOff, cOn] = HANDLE_COLOR[side === 'l' ? k.hl : k.hr];
              ctx.strokeStyle = hsel ? cOn : cOff; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(kx, ky); ctx.lineTo(hx, hy); ctx.stroke();
              ctx.fillStyle = hsel ? cOn : cOff; ctx.beginPath(); ctx.arc(hx, hy, 3, 0, Math.PI * 2); ctx.fill();
              ctx.strokeStyle = '#000'; ctx.stroke();
              pts.push({ id, owner: c.owner, chan: c.chan, t: k.t, part: side, x: hx, y: hy });
            }
          }
          ctx.fillStyle = keySelected ? KEY_SEL : '#e8e8ec'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.rect(kx - 3.5, ky - 3.5, 7, 7); ctx.fill(); ctx.stroke();
          pts.push({ id: kid, owner: c.owner, chan: c.chan, t: k.t, part: 'key', x: kx, y: ky });
        });
      }
      ptsRef.current = pts;
      const px = Math.round(g.x(frame)) + 0.5;
      ctx.fillStyle = '#5b8cff'; ctx.fillRect(px - 1, 0, 2, g.H);
      ctx.beginPath(); ctx.moveTo(px - 5, 0); ctx.lineTo(px + 5, 0); ctx.lineTo(px, 6); ctx.fill();
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [eng]);

  const local = (e: { clientX: number; clientY: number }) => { const r = canvasRef.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const hit = (x: number, y: number): Pt | null => {
    let best: Pt | null = null, bd = 64;
    for (const p of ptsRef.current) { const d = (p.x - x) ** 2 + (p.y - y) ** 2; if (d < bd || (d === bd && p.part !== 'key')) { bd = d; best = p; } }
    return best;
  };
  const chanOf = (owner: string, chan: Chan) => channels.find((c) => c.owner === owner && c.chan === chan);

  // A handle whose key is also selected rides along with the key, so it is not moved on its own.
  const dragItems = (ids: Set<string>) => {
    const items: DragItem[] = [];
    for (const id of ids) {
      const p = parsePoint(id), c = chanOf(p.owner, p.chan); if (!c) continue;
      if (p.part !== 'key' && ids.has(pointId(p.owner, p.chan, p.t, 'key'))) continue;
      const k = c.keys.find((x) => x.t === p.t); if (!k) continue;
      items.push({ owner: p.owner, chan: p.chan, t0: p.t, part: p.part, unit: c.unit, ot: p.part === 'key' ? k.t : p.part === 'l' ? k.lx : k.rx, ov: p.part === 'key' ? k.v : p.part === 'l' ? k.ly : k.ry });
    }
    return items;
  };
  const beginDrag = (sx: number, sy: number, modal: boolean) => {
    const items = dragItems(sel);
    if (!items.length) return false;
    dragRef.current = { sx, sy, started: modal, modal, axis: null, items, norms: new Map(norms), moves: [] };
    if (modal) eng.graphBegin([...new Set(items.map((i) => i.owner))]);
    return true;
  };
  const updateDrag = (x: number, y: number) => {
    const d = dragRef.current; if (!d) return;
    if (!d.started) { if (Math.abs(x - d.sx) + Math.abs(y - d.sy) < 4) return; d.started = true; eng.graphBegin([...new Set(d.items.map((i) => i.owner))]); }
    const g = geo(), dF = d.axis === 'y' ? 0 : (x - d.sx) * g.dfPerPx, dD = d.axis === 'x' ? 0 : -(y - d.sy) * g.dvPerPx;
    const edits: GraphEdit[] = d.items.map((it) => {
      const n = d.norms.get(it.owner + ':' + it.chan) ?? { mid: 0, half: 1 };
      return { owner: it.owner, t0: it.t0, chan: it.chan, part: it.part, t: it.ot + (it.unit === 'tick' ? dfToTick(dF) : dF), v: it.ov + dD * n.half };
    });
    d.moves = eng.graphApply(edits);
  };
  const endDrag = (commit: boolean) => {
    const d = dragRef.current; dragRef.current = null; if (!d) return;
    if (!d.started) return;
    eng.graphEnd(commit);
    if (commit && d.moves.some((m) => m.t !== m.t0)) {
      const remap = new Map(d.moves.map((m) => [m.owner + '@' + m.t0, m.t]));
      const next = new Set<string>();
      for (const id of sel) { const p = parsePoint(id), t = remap.get(p.owner + '@' + p.t); next.add(t != null ? pointId(p.owner, p.chan, t, p.part) : id); }
      commitSel(next);
    }
    bump();
  };

  const selectedRefs = () => {
    const seen = new Set<string>(), out: { owner: string; t: number }[] = [];
    for (const id of sel) { const p = parsePoint(id), k = p.owner + '@' + p.t; if (!seen.has(k)) { seen.add(k); out.push({ owner: p.owner, t: p.t }); } }
    return out;
  };
  const handleRefs = () => [...sel].map((id) => { const p = parsePoint(id); return { owner: p.owner, t: p.t, chan: p.chan, side: p.part === 'key' ? 'both' as const : p.part }; });
  const applyMenu = (kind: Menu['kind'], value: string) => {
    setMenu(null);
    if (kind === 'handle') eng.setKeyCurves(handleRefs(), { handle: value as HandleType });
    else eng.setKeyCurves(selectedRefs(), kind === 'interp' ? { interp: value as never } : { easing: value as never });
    bump();
  };
  const deleteSelected = () => {
    const ids = new Set<string>(); for (const id of sel) { const p = parsePoint(id); if (p.part === 'key') ids.add(keyId(p.owner, p.t)); }
    const { bones: b, scene } = splitKeySel(ids);
    if (b.length) eng.deleteKeys(b); if (scene.length) eng.deleteSceneKeys(scene);
    commitSel(new Set()); bump();
  };
  const selectAll = () => { const next = new Set<string>(); for (const c of channels) if (visible(c)) c.keys.forEach((k, i) => { if (!c.hidden[i]) next.add(pointId(c.owner, c.chan, k.t, 'key')); }); commitSel(next); };

  const actRef = useRef({ beginDrag, updateDrag, endDrag, deleteSelected, selectAll, viewAll, commitSel, onToggleMode, hasSel: sel.size > 0 });
  actRef.current = { beginDrag, updateDrag, endDrag, deleteSelected, selectAll, viewAll, commitSel, onToggleMode, hasSel: sel.size > 0 };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const A = actRef.current, d = dragRef.current, k = e.key.toLowerCase();
      if (d?.modal) {
        const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
        if (k === 'escape') { stop(); A.endDrag(false); return; }
        if (k === 'enter') { stop(); A.endDrag(true); return; }
        if (k === 'x' || k === 'y') { stop(); d.axis = d.axis === k ? null : k; A.updateDrag(mouseRef.current.x, mouseRef.current.y); return; }
        return;
      }
      if (!hoverRef.current) return;
      const take = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      if (e.ctrlKey && k === 'tab') { take(); A.onToggleMode(); return; }
      if (e.ctrlKey && k === 'e') { take(); if (A.hasSel) setMenu({ kind: 'easing', ...mouseRef.current }); return; }
      if (e.ctrlKey || e.metaKey) return;
      if (k === 't') { take(); if (A.hasSel) setMenu({ kind: 'interp', ...mouseRef.current }); return; }
      if (k === 'v') { take(); if (A.hasSel) setMenu({ kind: 'handle', ...mouseRef.current }); return; }
      if (k === 'g') { take(); A.beginDrag(mouseRef.current.x, mouseRef.current.y, true); return; }
      if (k === 'home') { take(); A.viewAll(); return; }
      if (k === '.' || k === 'f') { take(); A.viewAll(true); return; }
      if (k === 'a' && e.altKey) { take(); A.commitSel(new Set()); return; }
      if (k === 'a') { take(); A.selectAll(); return; }
      if (k === 'x' || k === 'delete' || k === 'backspace') { take(); if (A.hasSel) A.deleteSelected(); return; }
      if (k === 'escape' && menuRef.current) { take(); setMenu(null); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const menuRef = useRef(menu); menuRef.current = menu;

  useEffect(() => {
    const el = canvasRef.current; if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = viewRef.current; if (!v) return;
      const g = geo(), { x, y } = local(e), s = e.deltaY < 0 ? 1 / 1.2 : 1.2, fc = g.f(x), dc = g.d(y);
      const zx = !e.shiftKey, zy = !e.ctrlKey;
      viewRef.current = { f0: zx ? fc + (v.f0 - fc) * s : v.f0, f1: zx ? fc + (v.f1 - fc) * s : v.f1, v0: zy ? dc + (v.v0 - dc) * s : v.v0, v1: zy ? dc + (v.v1 - dc) * s : v.v1 };
      dirtyRef.current = true;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });

  const onPointerDown = (e: React.PointerEvent) => {
    const { x, y } = local(e); mouseRef.current = { x, y };
    if (menu) setMenu(null);
    const d = dragRef.current;
    if (d?.modal) { e.preventDefault(); endDrag(e.button !== 2); return; }
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    if (e.button === 1) { e.preventDefault(); panRef.current = { x: e.clientX, y: e.clientY, view: { ...viewRef.current! }, zoom: e.ctrlKey }; return; }
    if (e.button !== 0) return;
    if (y < HEAD) { scrubRef.current = true; eng.seekScene(Math.max(0, Math.min(SF, Math.round(geo().f(x))))); return; }
    const p = hit(x, y);
    if (!p) { setBox({ x0: x, y0: y, x1: x, y1: y }); return; }
    if (e.shiftKey) { const next = new Set(sel); if (next.has(p.id)) { next.delete(p.id); commitSel(next); return; } next.add(p.id); commitSel(next); }
    else if (!sel.has(p.id)) commitSel(new Set([p.id]));
    const items = dragItems(e.shiftKey || sel.has(p.id) ? new Set([...sel, p.id]) : new Set([p.id]));
    if (items.length) dragRef.current = { sx: x, sy: y, started: false, modal: false, axis: null, items, norms: new Map(norms), moves: [] };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const { x, y } = local(e); mouseRef.current = { x, y };
    const pan = panRef.current;
    if (pan) {
      const g = geo(), dx = e.clientX - pan.x, dy = e.clientY - pan.y, v = pan.view;
      if (pan.zoom) {
        const sx = Math.exp(-dx / 150), sy = Math.exp(dy / 150), cf = (v.f0 + v.f1) / 2, cd = (v.v0 + v.v1) / 2;
        viewRef.current = { f0: cf + (v.f0 - cf) * sx, f1: cf + (v.f1 - cf) * sx, v0: cd + (v.v0 - cd) * sy, v1: cd + (v.v1 - cd) * sy };
      } else viewRef.current = { f0: v.f0 - dx * g.dfPerPx, f1: v.f1 - dx * g.dfPerPx, v0: v.v0 + dy * g.dvPerPx, v1: v.v1 + dy * g.dvPerPx };
      dirtyRef.current = true; return;
    }
    if (scrubRef.current) { eng.seekScene(Math.max(0, Math.min(SF, Math.round(geo().f(x))))); return; }
    if (box) { setBox({ ...box, x1: x, y1: y }); return; }
    if (dragRef.current) updateDrag(x, y);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    panRef.current = null; scrubRef.current = false;
    if (box) {
      const x0 = Math.min(box.x0, box.x1), x1 = Math.max(box.x0, box.x1), y0 = Math.min(box.y0, box.y1), y1 = Math.max(box.y0, box.y1);
      setBox(null);
      if (x1 - x0 < 3 && y1 - y0 < 3) { if (!e.shiftKey) commitSel(new Set()); return; }
      const picked = ptsRef.current.filter((p) => p.part === 'key' && p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1).map((p) => p.id);
      commitSel(e.shiftKey ? new Set([...sel, ...picked]) : new Set(picked));
      return;
    }
    if (dragRef.current && !dragRef.current.modal) endDrag(true);
  };

  const groups = useMemo(() => {
    const m = new Map<string, GraphChannel[]>();
    for (const c of channels) { let l = m.get(c.owner); if (!l) { l = []; m.set(c.owner, l); } l.push(c); }
    return [...m];
  }, [chanSig, boneTick]); // eslint-disable-line react-hooks/exhaustive-deps
  const cstate = sel.size ? eng.keyCurveState(handleRefs()) : null;
  const listW = isMobile ? 104 : 150;
  const btn: React.CSSProperties = { height: 22, padding: '0 8px', fontSize: 11, borderRadius: 6, border: '1px solid rgba(255,255,255,.12)', background: 'rgba(255,255,255,.03)', color: 'var(--text)', cursor: 'pointer' };
  const on: React.CSSProperties = { ...btn, background: 'var(--accent)', borderColor: 'transparent', color: '#fff' };
  const selStyle: React.CSSProperties = { ...btn, padding: '0 4px' };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <button type="button" style={normalize ? on : btn} title="Normalize: scale every curve to the -1..1 range so rotations and locations share one view" onClick={() => setNormalize((v) => !v)}>Normalize</button>
        <button type="button" style={btn} title="Frame all curves (Home)" onClick={() => viewAll()}>View All</button>
        <button type="button" style={btn} title="Frame the selected keys (F or numpad .)" disabled={!sel.size} onClick={() => viewAll(true)}>Frame Selected</button>
        <button type="button" style={allHandles ? on : btn} title="Draw the handles of every key, not only the selected ones" onClick={() => { setAllHandles((v) => !v); dirtyRef.current = true; }}>All Handles</button>
        <span style={{ flex: 1 }} />
        <select style={selStyle} disabled={!sel.size} value={cstate?.interp && cstate.interp !== 'mixed' ? cstate.interp : ''} title="Interpolation mode of the selected keys (T)" onChange={(e) => e.target.value && applyMenu('interp', e.target.value)}>
          <option value="">{cstate?.interp === 'mixed' ? 'Mixed' : 'Interpolation'}</option>
          {INTERPS.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
        </select>
        <select style={selStyle} disabled={!sel.size} value={cstate?.easing && cstate.easing !== 'mixed' ? cstate.easing : ''} title="Easing of the selected keys (Ctrl+E); applies to the easing interpolation modes" onChange={(e) => e.target.value && applyMenu('easing', e.target.value)}>
          <option value="">{cstate?.easing === 'mixed' ? 'Mixed' : 'Easing'}</option>
          {EASINGS.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
        </select>
        <select style={selStyle} disabled={!sel.size} value={cstate?.handle && cstate.handle !== 'mixed' ? cstate.handle : ''} title="Handle type of the selected keys or handles (V)" onChange={(e) => e.target.value && applyMenu('handle', e.target.value)}>
          <option value="">{cstate?.handle === 'mixed' ? 'Mixed' : 'Handle Type'}</option>
          {HANDLE_TYPES.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
        </select>
      </div>
      <div style={{ display: 'flex', gap: 6, height }}>
        <div style={{ width: listW, flexShrink: 0, overflowY: 'auto', fontSize: 10.5, color: 'var(--muted)', paddingTop: HEAD }}>
          {!groups.length && <div style={{ padding: '6px 2px', lineHeight: 1.4 }}>Key a bone or a survivor's position to see its curves.</div>}
          {groups.map(([owner, chans]) => (
            <div key={owner}>
              <div onClick={() => setCollapsed((c) => ({ ...c, [owner]: !c[owner] }))} title={owner}
                style={{ height: 17, display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer', fontWeight: 700, color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                <span style={{ fontSize: 7, width: 8, display: 'inline-block', transform: collapsed[owner] ? 'rotate(-90deg)' : 'none' }}>{'▼'}</span>{chans[0].label}
              </div>
              {!collapsed[owner] && chans.map((c) => {
                const shown = visible(c);
                return (
                  <div key={c.id} style={{ height: 17, display: 'flex', alignItems: 'center', gap: 5, paddingLeft: 10, whiteSpace: 'nowrap' }}>
                    <span onClick={() => setVis((v) => ({ ...v, [c.id]: !shown }))} title={shown ? 'Hide this curve' : 'Show this curve'}
                      style={{ width: 9, height: 9, borderRadius: 2, flexShrink: 0, cursor: 'pointer', background: shown ? CHAN_COLOR[c.chan] : 'transparent', border: `1.5px solid ${CHAN_COLOR[c.chan]}` }} />
                    <span title="Click to select every key on this curve (shift adds)" style={{ cursor: 'pointer', opacity: shown ? 1 : 0.5, overflow: 'hidden', textOverflow: 'ellipsis' }}
                      onClick={(e) => { const ids = c.keys.filter((_, i) => !c.hidden[i]).map((k) => pointId(c.owner, c.chan, k.t, 'key')); if (!shown) setVis((v) => ({ ...v, [c.id]: true })); commitSel(e.shiftKey ? new Set([...sel, ...ids]) : new Set(ids)); }}>
                      {c.kind === 'camera' && (c.chan === 'px' || c.chan === 'py' || c.chan === 'pz') ? `Look-at ${c.chan[1].toUpperCase()}` : CHAN_SHORT[c.chan]}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div ref={wrapRef} style={{ flex: 1, minWidth: 0, position: 'relative', borderRadius: 6, overflow: 'hidden', border: '1px solid rgba(255,255,255,.08)' }}
          onPointerEnter={() => { hoverRef.current = true; }} onPointerLeave={() => { hoverRef.current = false; }}>
          <canvas ref={canvasRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', touchAction: 'none', cursor: dragRef.current?.modal ? 'move' : 'crosshair' }}
            onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
            onPointerCancel={() => { panRef.current = null; scrubRef.current = false; setBox(null); if (dragRef.current) endDrag(false); }}
            onContextMenu={(e) => { e.preventDefault(); if (dragRef.current) endDrag(false); }}
            onMouseDown={(e) => e.preventDefault()}
            title="Drag keys or handles. Box-select on empty space. Wheel zooms (Ctrl: time only, Shift: value only), middle-drag pans, Ctrl+middle-drag scales. G grabs (X/Y lock an axis), T interpolation, V handle type, Ctrl+E easing, Home frames all." />
          {box && <div style={{ position: 'absolute', left: Math.min(box.x0, box.x1), top: Math.min(box.y0, box.y1), width: Math.abs(box.x1 - box.x0), height: Math.abs(box.y1 - box.y0), border: '1px solid var(--accent)', background: 'rgba(91,140,255,.14)', pointerEvents: 'none' }} />}
          {menu && (
            <div style={{ position: 'absolute', left: Math.min(menu.x, Math.max(0, size.w - 190)), top: Math.min(menu.y, Math.max(0, size.h - 240)), width: 180, maxHeight: Math.max(120, size.h - 8), overflowY: 'auto', zIndex: 5, background: '#1b1b22', border: '1px solid rgba(255,255,255,.14)', borderRadius: 7, boxShadow: '0 10px 30px #000a', padding: '4px 0', fontSize: 11.5 }}
              onPointerDown={(e) => e.stopPropagation()}>
              <div style={{ padding: '3px 10px 5px', fontSize: 10, fontWeight: 700, color: 'var(--muted)' }}>
                {menu.kind === 'interp' ? 'Set Keyframe Interpolation' : menu.kind === 'easing' ? 'Set Keyframe Easing' : 'Set Keyframe Handle Type'}
              </div>
              {(menu.kind === 'interp' ? INTERPS.map((i, n) => ({ id: i.id, label: i.label, head: n === 0 || INTERPS[n - 1].group !== i.group ? ({ interpolation: 'Interpolation', easing: 'Easing (by strength)', dynamic: 'Dynamic Effects' } as const)[i.group] : null }))
                : (menu.kind === 'easing' ? EASINGS : HANDLE_TYPES).map((i) => ({ id: i.id as string, label: i.label, head: null as string | null }))).map((i) => (
                <div key={i.id}>
                  {i.head && <div style={{ padding: '5px 10px 2px', fontSize: 9.5, textTransform: 'uppercase', letterSpacing: '.08em', color: 'var(--muted)' }}>{i.head}</div>}
                  <div onClick={() => applyMenu(menu.kind, i.id)} style={{ padding: '4px 14px', cursor: 'pointer', color: 'var(--text)' }}
                    onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.background = 'rgba(91,140,255,.25)'; }} onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.background = 'transparent'; }}>{i.label}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
