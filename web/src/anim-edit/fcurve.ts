export type Interp = 'constant' | 'linear' | 'bezier' | 'sine' | 'quad' | 'cubic' | 'quart' | 'quint' | 'expo' | 'circ' | 'back' | 'bounce' | 'elastic';
export type EaseDir = 'auto' | 'in' | 'out' | 'inout';
export type HandleType = 'auto_clamped' | 'auto' | 'vector' | 'aligned' | 'free';
/** One channel's handle settings on a key. l/r are (time, value) offsets from the key, used by aligned/free. */
export type ChanHandle = { hl: HandleType; hr: HandleType; l: [number, number]; r: [number, number] };
/** Curve settings carried by a keyframe. interp undefined = Bezier, a missing channel = auto-clamped. */
export interface KeyCurve { interp?: Interp; easing?: EaseDir; h?: Record<string, ChanHandle> }
/** A key with every handle resolved to absolute (time, value) coordinates. */
export type FKey = { t: number; v: number; interp: Interp; easing: EaseDir; hl: HandleType; hr: HandleType; lx: number; ly: number; rx: number; ry: number };

export const INTERPS: { id: Interp; label: string; group: 'interpolation' | 'easing' | 'dynamic' }[] = [
  { id: 'constant', label: 'Constant', group: 'interpolation' },
  { id: 'linear', label: 'Linear', group: 'interpolation' },
  { id: 'bezier', label: 'Bezier', group: 'interpolation' },
  { id: 'sine', label: 'Sinusoidal', group: 'easing' },
  { id: 'quad', label: 'Quadratic', group: 'easing' },
  { id: 'cubic', label: 'Cubic', group: 'easing' },
  { id: 'quart', label: 'Quartic', group: 'easing' },
  { id: 'quint', label: 'Quintic', group: 'easing' },
  { id: 'expo', label: 'Exponential', group: 'easing' },
  { id: 'circ', label: 'Circular', group: 'easing' },
  { id: 'back', label: 'Back', group: 'dynamic' },
  { id: 'bounce', label: 'Bounce', group: 'dynamic' },
  { id: 'elastic', label: 'Elastic', group: 'dynamic' },
];
export const EASINGS: { id: EaseDir; label: string }[] = [
  { id: 'auto', label: 'Automatic easing' },
  { id: 'in', label: 'Ease in' },
  { id: 'out', label: 'Ease out' },
  { id: 'inout', label: 'Ease in and out' },
];
export const HANDLE_TYPES: { id: HandleType; label: string }[] = [
  { id: 'free', label: 'Free' },
  { id: 'vector', label: 'Vector' },
  { id: 'aligned', label: 'Aligned' },
  { id: 'auto', label: 'Automatic' },
  { id: 'auto_clamped', label: 'Auto clamped' },
];

const isAuto = (h: HandleType) => h === 'auto' || h === 'auto_clamped';
export const DEFAULT_HANDLE: ChanHandle = { hl: 'auto_clamped', hr: 'auto_clamped', l: [0, 0], r: [0, 0] };

export type CurveInput = { t: number; v: number; interp?: Interp; easing?: EaseDir; handle?: ChanHandle };

/** Resolve a sorted key list into absolute handles, exactly as Blender recalculates an F-curve. */
export function buildCurve(pts: CurveInput[]): FKey[] {
  const n = pts.length;
  const out: FKey[] = pts.map((p) => {
    const h = p.handle ?? DEFAULT_HANDLE;
    return { t: p.t, v: p.v, interp: p.interp ?? 'bezier', easing: p.easing ?? 'auto', hl: h.hl, hr: h.hr, lx: p.t + h.l[0], ly: p.v + h.l[1], rx: p.t + h.r[0], ry: p.v + h.r[1] };
  });
  if (n < 2) { for (const k of out) { k.lx = k.t - 1; k.ly = k.v; k.rx = k.t + 1; k.ry = k.v; } return out; }
  for (let i = 0; i < n; i++) {
    const k = out[i], prev = i > 0 ? out[i - 1] : null, next = i < n - 1 ? out[i + 1] : null;
    const p1t = prev ? prev.t : 2 * k.t - next!.t, p1v = prev ? prev.v : 2 * k.v - next!.v;
    const p3t = next ? next.t : 2 * k.t - p1t, p3v = next ? next.v : 2 * k.v - p1v;
    const dat = k.t - p1t, dav = k.v - p1v, dbt = p3t - k.t, dbv = p3v - k.v;
    let lenA = dat || 1, lenB = dbt || 1;
    if (isAuto(k.hl) || isAuto(k.hr)) {
      const tx = dbt / lenB + dat / lenA, ty = dbv / lenB + dav / lenA;
      const len = tx * 2.5614;
      if (len !== 0) {
        let leftViolate = false, rightViolate = false;
        lenA = Math.min(lenA, 5 * lenB); lenB = Math.min(lenB, 5 * lenA);
        if (isAuto(k.hl)) {
          const s = lenA / len; k.lx = k.t - tx * s; k.ly = k.v - ty * s;
          if (k.hl === 'auto_clamped' && prev && next) {
            const y1 = prev.v - k.v, y2 = next.v - k.v;
            if ((y1 <= 0 && y2 <= 0) || (y1 >= 0 && y2 >= 0)) k.ly = k.v;
            else if (y1 <= 0 ? prev.v > k.ly : prev.v < k.ly) { k.ly = prev.v; leftViolate = true; }
          }
        }
        if (isAuto(k.hr)) {
          const s = lenB / len; k.rx = k.t + tx * s; k.ry = k.v + ty * s;
          if (k.hr === 'auto_clamped' && prev && next) {
            const y1 = prev.v - k.v, y2 = next.v - k.v;
            if ((y1 <= 0 && y2 <= 0) || (y1 >= 0 && y2 >= 0)) k.ry = k.v;
            else if (y1 <= 0 ? next.v < k.ry : next.v > k.ry) { k.ry = next.v; rightViolate = true; }
          }
        }
        if (leftViolate || rightViolate) {
          const h1x = k.lx - k.t, h2x = k.t - k.rx;
          if (leftViolate) k.ry = k.v + ((k.v - k.ly) / h1x) * h2x;
          else k.ly = k.v + ((k.v - k.ry) / h2x) * h1x;
        }
      }
    }
    if (k.hl === 'vector') { k.lx = k.t - dat / 3; k.ly = k.v - dav / 3; }
    if (k.hr === 'vector') { k.rx = k.t + dbt / 3; k.ry = k.v + dbv / 3; }
    // Constant extrapolation: the first and last auto keys ease in/out flat.
    if (isAuto(k.hl) && isAuto(k.hr) && (i === 0 || i === n - 1)) { k.ly = k.v; k.ry = k.v; }
    if (k.hl !== 'free' && k.hr !== 'free') {
      if (k.hl === 'aligned' && k.hr !== 'aligned') alignSide(k, 'l');
      else if (k.hr === 'aligned' && k.hl !== 'aligned') alignSide(k, 'r');
    }
    k.lx = Math.min(k.lx, k.t - 1e-3); k.rx = Math.max(k.rx, k.t + 1e-3);
  }
  return out;
}

/** Point the `side` handle opposite its partner, keeping its own time length. */
function alignSide(k: FKey, side: 'l' | 'r') {
  if (side === 'l') {
    const ox = k.rx - k.t, oy = k.ry - k.v, len = Math.max(1e-6, k.t - k.lx);
    if (Math.abs(ox) > 1e-9) { k.lx = k.t - len; k.ly = k.v - oy * (len / ox); }
  } else {
    const ox = k.t - k.lx, oy = k.v - k.ly, len = Math.max(1e-6, k.rx - k.t);
    if (Math.abs(ox) > 1e-9) { k.rx = k.t + len; k.ry = k.v + oy * (len / ox); }
  }
}

/** Handles cannot reach past the neighbouring key in time, or the segment would loop back on itself. */
function correctBezpart(v1t: number, v2: [number, number], v3: [number, number], v4t: number, v1v: number, v4v: number) {
  const len = v4t - v1t, h1t = v1t - v2[0], h1v = v1v - v2[1], h2t = v4t - v3[0], h2v = v4v - v3[1];
  const len1 = Math.abs(h1t), len2 = Math.abs(h2t);
  if (len1 + len2 === 0) return;
  if (len1 > len) { const f = len / len1; v2[0] = v1t - f * h1t; v2[1] = v1v - f * h1v; }
  if (len2 > len) { const f = len / len2; v3[0] = v4t - f * h2t; v3[1] = v4v - f * h2v; }
}

const bez = (a: number, b: number, c: number, d: number, u: number) => { const m = 1 - u; return m * m * m * a + 3 * m * m * u * b + 3 * m * u * u * c + u * u * u * d; };
const bezD = (a: number, b: number, c: number, d: number, u: number) => { const m = 1 - u; return 3 * m * m * (b - a) + 6 * m * u * (c - b) + 3 * u * u * (d - c); };

function evalBezier(a: FKey, b: FKey, t: number): number {
  if (Math.abs(a.v - b.v) < 1e-7 && Math.abs(a.ry - a.v) < 1e-7 && Math.abs(b.ly - b.v) < 1e-7) return a.v;
  const v2: [number, number] = [a.rx, a.ry], v3: [number, number] = [b.lx, b.ly];
  correctBezpart(a.t, v2, v3, b.t, a.v, b.v);
  let lo = 0, hi = 1, u = (t - a.t) / (b.t - a.t);
  for (let i = 0; i < 24; i++) {
    const x = bez(a.t, v2[0], v3[0], b.t, u) - t;
    if (Math.abs(x) < 1e-7) break;
    if (x > 0) hi = u; else lo = u;
    const d = bezD(a.t, v2[0], v3[0], b.t, u);
    const nu = d > 1e-9 ? u - x / d : NaN;
    u = nu > lo && nu < hi ? nu : (lo + hi) / 2;
  }
  return bez(a.v, v2[1], v3[1], b.v, u);
}

const BACK = 1.70158;
type Ease = (t: number, b: number, c: number, d: number) => number;
const easeIn: Record<string, Ease> = {
  sine: (t, b, c, d) => -c * Math.cos((t / d) * (Math.PI / 2)) + c + b,
  quad: (t, b, c, d) => { t /= d; return c * t * t + b; },
  cubic: (t, b, c, d) => { t /= d; return c * t * t * t + b; },
  quart: (t, b, c, d) => { t /= d; return c * t * t * t * t + b; },
  quint: (t, b, c, d) => { t /= d; return c * t * t * t * t * t + b; },
  expo: (t, b, c, d) => t === 0 ? b : c * (Math.pow(2, 10 * (t / d - 1)) - 2 ** -10) / (1 - 2 ** -10) + b,
  circ: (t, b, c, d) => { t /= d; return -c * (Math.sqrt(Math.max(0, 1 - t * t)) - 1) + b; },
  back: (t, b, c, d) => { t /= d; return c * t * t * ((BACK + 1) * t - BACK) + b; },
  bounce: (t, b, c, d) => c - bounceOut(d - t, 0, c, d) + b,
  elastic: (t, b, c, d) => elasticIn(t, b, c, d),
};
function bounceOut(t: number, b: number, c: number, d: number) {
  t /= d;
  if (t < 1 / 2.75) return c * (7.5625 * t * t) + b;
  if (t < 2 / 2.75) { t -= 1.5 / 2.75; return c * (7.5625 * t * t + 0.75) + b; }
  if (t < 2.5 / 2.75) { t -= 2.25 / 2.75; return c * (7.5625 * t * t + 0.9375) + b; }
  t -= 2.625 / 2.75; return c * (7.5625 * t * t + 0.984375) + b;
}
const decay = (t: number) => (Math.pow(2, 10 * t) - 2 ** -10) / (1 - 2 ** -10);
function elasticIn(t: number, b: number, c: number, d: number) {
  if (t === 0) return b;
  if ((t /= d) === 1) return b + c;
  t -= 1; const p = d * 0.3, s = p / 4;
  return -(c * decay(t) * Math.sin((t * d - s) * (2 * Math.PI) / p)) + b;
}
function elasticOut(t: number, b: number, c: number, d: number) {
  if (t === 0) return b;
  if ((t /= d) === 1) return b + c;
  t = -t; const p = d * 0.3, s = p / 4;
  return (c * decay(t) * Math.sin((t * d - s) * (2 * Math.PI) / p)) + c + b;
}
const easeOut: Record<string, Ease> = {
  sine: (t, b, c, d) => c * Math.sin((t / d) * (Math.PI / 2)) + b,
  quad: (t, b, c, d) => { t /= d; return -c * t * (t - 2) + b; },
  cubic: (t, b, c, d) => { t = t / d - 1; return c * (t * t * t + 1) + b; },
  quart: (t, b, c, d) => { t = t / d - 1; return -c * (t * t * t * t - 1) + b; },
  quint: (t, b, c, d) => { t = t / d - 1; return c * (t * t * t * t * t + 1) + b; },
  expo: (t, b, c, d) => t === 0 ? b : c * (1 - (Math.pow(2, -10 * t / d) - 2 ** -10) / (1 - 2 ** -10)) + b,
  circ: (t, b, c, d) => { t = t / d - 1; return c * Math.sqrt(Math.max(0, 1 - t * t)) + b; },
  back: (t, b, c, d) => { t = t / d - 1; return c * (t * t * ((BACK + 1) * t + BACK) + 1) + b; },
  bounce: bounceOut,
  elastic: elasticOut,
};
// In-and-out is the in curve over the first half and the out curve over the second, as Penner defines it.
const easeInOut = (kind: string): Ease => (t, b, c, d) => t < d / 2
  ? easeIn[kind](t * 2, 0, c, d) * 0.5 + b
  : easeOut[kind](t * 2 - d, 0, c, d) * 0.5 + c * 0.5 + b;
/** Blender's "Automatic Easing": ease in for the transitional curves, ease out for the dynamic ones. */
const autoDir = (kind: Interp): 'in' | 'out' => (kind === 'back' || kind === 'bounce' || kind === 'elastic') ? 'out' : 'in';

/** Value of a resolved curve at time t; held flat before the first and after the last key. */
export function evalCurve(keys: FKey[], t: number): number {
  const n = keys.length;
  if (!n) return 0;
  if (t <= keys[0].t) return keys[0].v;
  if (t >= keys[n - 1].t) return keys[n - 1].v;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (keys[m].t <= t) lo = m; else hi = m; }
  const a = keys[lo], b = keys[hi], d = b.t - a.t;
  if (d <= 0 || a.interp === 'constant') return a.v;
  if (a.interp === 'linear') return a.v + (b.v - a.v) * ((t - a.t) / d);
  if (a.interp === 'bezier') return evalBezier(a, b, t);
  const dir = a.easing === 'auto' ? autoDir(a.interp) : a.easing;
  const f = dir === 'in' ? easeIn[a.interp] : dir === 'out' ? easeOut[a.interp] : easeInOut(a.interp);
  return f(t - a.t, a.v, b.v - a.v, d);
}
