import { THREE } from '../render/three-core';
import { buildCurve, evalCurve, DEFAULT_HANDLE, type FKey, type KeyCurve, type ChanHandle, type HandleType, type Interp, type EaseDir } from './fcurve';

export const BONE_CHANNELS = ['rx', 'ry', 'rz', 'px', 'py', 'pz'] as const;
export const SCENE_CHANNELS = ['px', 'py', 'pz'] as const;
export const CAM_VALUES = ['dist', 'yaw', 'pitch', 'roll', 'lens'] as const;
export const CAM_CHANNELS = [...SCENE_CHANNELS, ...CAM_VALUES] as const;
export type CamValue = typeof CAM_VALUES[number];
export type Chan = typeof BONE_CHANNELS[number] | CamValue;
export const CHANNEL_LABEL: Record<Chan, string> = { rx: 'X Euler Rotation', ry: 'Y Euler Rotation', rz: 'Z Euler Rotation', px: 'X Location', py: 'Y Location', pz: 'Z Location', dist: 'Distance', yaw: 'Around', pitch: 'Height', roll: 'Tilt', lens: 'Focal Length' };

export type CurveBoneKey = { tick: number; rot: THREE.Quaternion; pos: THREE.Vector3; auto?: boolean } & KeyCurve;
export type CurvePosKey = { f: number; pos: THREE.Vector3 } & KeyCurve;
export type CamVals = Record<CamValue, number>;
export type CurveCamKey = CurvePosKey & { cam: CamVals };
type Curves = Record<string, FKey[]>;

const DEG = 180 / Math.PI;
const near = (v: number, ref: number) => v + 360 * Math.round((ref - v) / 360);
const eul = new THREE.Euler();

/** Each key's rotation as XYZ Euler degrees, made continuous the way Blender's Euler filter does:
 *  every key takes whichever equivalent angle set sits closest to the previous key. */
export function keyEulers(keys: { rot: THREE.Quaternion }[]): [number, number, number][] {
  const out: [number, number, number][] = [];
  let prev: [number, number, number] | null = null;
  for (const k of keys) {
    eul.setFromQuaternion(k.rot, 'XYZ');
    let e: [number, number, number] = [eul.x * DEG, eul.y * DEG, eul.z * DEG];
    if (prev) {
      const p = prev;
      const a: [number, number, number] = [near(e[0], p[0]), near(e[1], p[1]), near(e[2], p[2])];
      const b: [number, number, number] = [near(e[0] + 180, p[0]), near(180 - e[1], p[1]), near(e[2] + 180, p[2])];
      const dist = (v: number[]) => Math.abs(v[0] - p[0]) + Math.abs(v[1] - p[1]) + Math.abs(v[2] - p[2]);
      e = dist(b) < dist(a) - 1e-6 ? b : a;
    }
    out.push(e); prev = e;
  }
  return out;
}

const INTERP_CODE: Record<string, number> = { constant: 1, linear: 2, bezier: 3, sine: 4, quad: 5, cubic: 6, quart: 7, quint: 8, expo: 9, circ: 10, back: 11, bounce: 12, elastic: 13 };
const HANDLE_CODE: Record<string, number> = { auto_clamped: 1, auto: 2, vector: 3, aligned: 4, free: 5 };
const EASE_CODE: Record<string, number> = { auto: 1, in: 2, out: 3, inout: 4 };
function curveSig(k: KeyCurve, i: number): number {
  let s = (INTERP_CODE[k.interp ?? 'bezier'] ?? 0) * 5.3 + (EASE_CODE[k.easing ?? 'auto'] ?? 0) * 6.1;
  if (k.h) for (const c in k.h) { const h = k.h[c]; s += c.charCodeAt(1) * 0.37 * (HANDLE_CODE[h.hl] * 7.1 + HANDLE_CODE[h.hr] * 8.3 + h.l[0] * 0.0013 + h.l[1] * 0.17 + h.r[0] * 0.0019 + h.r[1] * 0.23); }
  return s * (i + 1);
}
function boneSig(keys: CurveBoneKey[]): number {
  let s = keys.length * 1e6;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i], w = i + 1.618;
    s += w * (k.tick * 0.001 + k.rot.x * 1.3 + k.rot.y * 1.7 + k.rot.z * 2.3 + k.rot.w * 2.9 + k.pos.x * 3.1 + k.pos.y * 3.7 + k.pos.z * 4.1) + curveSig(k, i);
  }
  return s;
}
function posSig(keys: CurvePosKey[]): number {
  let s = keys.length * 1e6;
  for (let i = 0; i < keys.length; i++) { const k = keys[i], w = i + 1.618; s += w * (k.f * 0.01 + k.pos.x * 3.1 + k.pos.y * 3.7 + k.pos.z * 4.1) + curveSig(k, i); }
  return s;
}

function camSig(keys: CurveCamKey[]): number {
  let s = posSig(keys);
  for (let i = 0; i < keys.length; i++) { const c = keys[i].cam, w = i + 2.414; s += w * (c.dist * 1.1 + c.yaw * 0.013 + c.pitch * 0.017 + c.roll * 0.019 + c.lens * 0.0071); }
  return s;
}

const boneCache = new WeakMap<object, { sig: number; curves: Curves; eulers: [number, number, number][] }>();
const posCache = new WeakMap<object, { sig: number; curves: Curves }>();
const camCache = new WeakMap<object, { sig: number; curves: Curves }>();

const input = (k: KeyCurve, chan: string, t: number, v: number) => ({ t, v, interp: k.interp, easing: k.easing, handle: k.h?.[chan] });

/** A bone key list as six resolved channels (Euler degrees + position), cached until the keys change. */
export function boneCurves(keys: CurveBoneKey[]): { curves: Curves; eulers: [number, number, number][] } {
  const sig = boneSig(keys), hit = boneCache.get(keys);
  if (hit && hit.sig === sig) return hit;
  const eulers = keyEulers(keys), curves: Curves = {};
  BONE_CHANNELS.forEach((c, ci) => {
    curves[c] = buildCurve(keys.map((k, i) => input(k, c, k.tick, ci < 3 ? eulers[i][ci] : ci === 3 ? k.pos.x : ci === 4 ? k.pos.y : k.pos.z)));
  });
  const entry = { sig, curves, eulers };
  boneCache.set(keys, entry);
  return entry;
}
export function sceneCurves(keys: CurvePosKey[]): Curves {
  const sig = posSig(keys), hit = posCache.get(keys);
  if (hit && hit.sig === sig) return hit.curves;
  const curves: Curves = {};
  SCENE_CHANNELS.forEach((c, ci) => { curves[c] = buildCurve(keys.map((k) => input(k, c, k.f, ci === 0 ? k.pos.x : ci === 1 ? k.pos.y : k.pos.z))); });
  posCache.set(keys, { sig, curves });
  return curves;
}
/** The camera's look-at point plus its orbit and lens values, one curve each. */
export function camCurves(keys: CurveCamKey[]): Curves {
  const sig = camSig(keys), hit = camCache.get(keys);
  if (hit && hit.sig === sig) return hit.curves;
  const curves: Curves = {};
  SCENE_CHANNELS.forEach((c, ci) => { curves[c] = buildCurve(keys.map((k) => input(k, c, k.f, ci === 0 ? k.pos.x : ci === 1 ? k.pos.y : k.pos.z))); });
  for (const c of CAM_VALUES) curves[c] = buildCurve(keys.map((k) => input(k, c, k.f, k.cam[c])));
  camCache.set(keys, { sig, curves });
  return curves;
}
export function sampleCam(keys: CurveCamKey[], f: number): { target: THREE.Vector3; cam: CamVals } {
  if (keys.length === 1) return { target: keys[0].pos.clone(), cam: { ...keys[0].cam } };
  const c = camCurves(keys), cam = {} as CamVals;
  for (const v of CAM_VALUES) cam[v] = evalCurve(c[v], f);
  return { target: new THREE.Vector3(evalCurve(c.px, f), evalCurve(c.py, f), evalCurve(c.pz, f)), cam };
}

const RAD = Math.PI / 180;
export function sampleBone(keys: CurveBoneKey[], tick: number): { rot: THREE.Quaternion; pos: THREE.Vector3 } {
  if (keys.length === 1) return { rot: keys[0].rot.clone(), pos: keys[0].pos.clone() };
  const { curves: c } = boneCurves(keys);
  const rot = new THREE.Quaternion().setFromEuler(new THREE.Euler(evalCurve(c.rx, tick) * RAD, evalCurve(c.ry, tick) * RAD, evalCurve(c.rz, tick) * RAD, 'XYZ'));
  return { rot, pos: new THREE.Vector3(evalCurve(c.px, tick), evalCurve(c.py, tick), evalCurve(c.pz, tick)) };
}
export function samplePos(keys: CurvePosKey[], f: number): THREE.Vector3 {
  if (keys.length === 1) return keys[0].pos.clone();
  const c = sceneCurves(keys);
  return new THREE.Vector3(evalCurve(c.px, f), evalCurve(c.py, f), evalCurve(c.pz, f));
}

// --- editing ------------------------------------------------------------------------------------

export function copyCurve(k: KeyCurve): KeyCurve {
  const o: KeyCurve = {};
  if (k.interp) o.interp = k.interp;
  if (k.easing) o.easing = k.easing;
  if (k.h) { o.h = {}; for (const c in k.h) { const h = k.h[c]; o.h[c] = { hl: h.hl, hr: h.hr, l: [h.l[0], h.l[1]], r: [h.r[0], h.r[1]] }; } }
  return o;
}
export function curvesEqual(a: KeyCurve, b: KeyCurve): boolean { return JSON.stringify(copyCurve(a)) === JSON.stringify(copyCurve(b)); }
/** Stretch the stored handle time offsets with a retime, so free/aligned handles keep their shape. */
export function scaleHandleTime(k: KeyCurve, ratio: number) {
  if (!k.h || ratio === 1) return;
  for (const c in k.h) { const h = k.h[c]; h.l[0] *= ratio; h.r[0] *= ratio; }
}
/** Legacy linear/smooth scene keys: smooth was a Catmull-Rom path, which Blender's unclamped auto handles reproduce. */
export function legacySceneCurve(e: 'linear' | 'smooth' | undefined): KeyCurve {
  if (e === 'linear') return { interp: 'linear' };
  if (e === 'smooth') { const h: Record<string, ChanHandle> = {}; for (const c of SCENE_CHANNELS) h[c] = { hl: 'auto', hr: 'auto', l: [0, 0], r: [0, 0] }; return { interp: 'bezier', h }; }
  return {};
}

/** Write one channel's value onto a key. Rotation channels rebuild the quaternion from the key's
 *  continuous Euler angles with that one angle replaced. */
export function setChannelValue(k: { rot?: THREE.Quaternion; pos: THREE.Vector3; cam?: CamVals }, chan: Chan, value: number, euler: [number, number, number] | null) {
  if (k.cam && chan in k.cam) k.cam[chan as CamValue] = value;
  else if (chan === 'px') k.pos.x = value; else if (chan === 'py') k.pos.y = value; else if (chan === 'pz') k.pos.z = value;
  else if (k.rot && euler) {
    const e: [number, number, number] = [euler[0], euler[1], euler[2]];
    e[chan === 'rx' ? 0 : chan === 'ry' ? 1 : 2] = value;
    euler[0] = e[0]; euler[1] = e[1]; euler[2] = e[2];
    k.rot.setFromEuler(new THREE.Euler(e[0] * RAD, e[1] * RAD, e[2] * RAD, 'XYZ'));
  }
}

/** Drag one handle to an absolute (time, value), converting types the way Blender's transform does:
 *  grabbing an auto handle makes both sides aligned, grabbing a vector handle frees that side. */
export function moveHandle(k: KeyCurve, chan: string, side: 'l' | 'r', fk: FKey, t: number, v: number) {
  const cur = k.h?.[chan];
  const h: ChanHandle = { hl: cur?.hl ?? DEFAULT_HANDLE.hl, hr: cur?.hr ?? DEFAULT_HANDLE.hr, l: [fk.lx - fk.t, fk.ly - fk.v], r: [fk.rx - fk.t, fk.ry - fk.v] };
  const auto = (x: HandleType) => x === 'auto' || x === 'auto_clamped';
  if (auto(h.hl) || auto(h.hr)) { h.hl = 'aligned'; h.hr = 'aligned'; }
  if (side === 'l' && h.hl === 'vector') h.hl = 'free';
  if (side === 'r' && h.hr === 'vector') h.hr = 'free';
  if (side === 'l') {
    h.l = [Math.min(-1e-3, t - fk.t), v - fk.v];
    if (h.hl === 'aligned' && h.hr === 'aligned') h.r = [h.r[0], -h.l[1] * (h.r[0] / -h.l[0])];
  } else {
    h.r = [Math.max(1e-3, t - fk.t), v - fk.v];
    if (h.hl === 'aligned' && h.hr === 'aligned') h.l = [h.l[0], -h.r[1] * (-h.l[0] / h.r[0])];
  }
  if (!k.h) k.h = {};
  k.h[chan] = h;
}

/** Set the handle type on one or both sides. Leaving auto keeps the handle where it currently sits. */
export function setHandleType(k: KeyCurve, chan: string, fk: FKey, type: HandleType, side: 'l' | 'r' | 'both') {
  const cur = k.h?.[chan];
  const h: ChanHandle = { hl: cur?.hl ?? DEFAULT_HANDLE.hl, hr: cur?.hr ?? DEFAULT_HANDLE.hr, l: [fk.lx - fk.t, fk.ly - fk.v], r: [fk.rx - fk.t, fk.ry - fk.v] };
  if (side !== 'r') h.hl = type;
  if (side !== 'l') h.hr = type;
  if (h.hl === 'aligned' && h.hr === 'aligned') h.r = [h.r[0], -h.l[1] * (h.r[0] / -h.l[0])];
  if (h.hl === 'auto_clamped' && h.hr === 'auto_clamped') { if (k.h) { delete k.h[chan]; if (!Object.keys(k.h).length) delete k.h; } return; }
  if (!k.h) k.h = {};
  k.h[chan] = h;
}
export function setInterp(k: KeyCurve, interp: Interp) { if (interp === 'bezier') delete k.interp; else k.interp = interp; }
export function setEasing(k: KeyCurve, easing: EaseDir) { if (easing === 'auto') delete k.easing; else k.easing = easing; }
