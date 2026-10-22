export type Vec3 = [number, number, number];

export type CameraShot = {
  target: Vec3;
  distance: number;
  yaw: number;               // degrees around the target, 0 = from the front, positive = to the camera's right
  pitch: number;             // degrees above the horizon, positive looks down
  roll: number;
  lens: number | null;       // focal length in mm on a 35 mm wide frame; null = the stock 35 degree view
  fstop: number | null;      // null = everything sharp
  focus: number | null;      // metres from the camera; null = on the target
  focusActor: string | null; // a survivor the focus follows, ahead of `focus`
};

export type SavedView = { name: string; shot: CameraShot };

export type CameraInfo = {
  shot: CameraShot;
  mode: 'orbit' | 'iso';
  position: Vec3;
  lensMm: number;            // the focal length in effect, also when `shot.lens` is null
  fovH: number;
  focusAt: number;
  blur: { supported: boolean; have: number; want: number } | null;
  anim: { keys: number; frame: number; onKey: boolean; changed: boolean } | null;
};

export const FILM_WIDTH = 35;
export const STOCK_FOV = 35;
export const LENS_MIN = 10, LENS_MAX = 400;
export const FSTOP_MIN = 0.05, FSTOP_MAX = 32;
export const DIST_MIN = 0.25, DIST_MAX = 400;

const DEG = Math.PI / 180;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export function wrapDeg(d: number): number {
  const w = ((d + 180) % 360 + 360) % 360 - 180;
  return w === -180 ? 180 : w;
}

export function orbitToAngles(theta: number, phi: number): { yaw: number; pitch: number } {
  return { yaw: wrapDeg(90 - theta / DEG), pitch: 90 - phi / DEG };
}

export function anglesToOrbit(yaw: number, pitch: number): { theta: number; phi: number } {
  return { theta: (90 - yaw) * DEG, phi: (90 - clamp(pitch, -87, 87)) * DEG };
}

export function shotPosition(s: Pick<CameraShot, 'target' | 'distance' | 'yaw' | 'pitch'>): Vec3 {
  const flat = s.distance * Math.cos(s.pitch * DEG);
  return [s.target[0] + flat * Math.sin(s.yaw * DEG), s.target[1] + s.distance * Math.sin(s.pitch * DEG), s.target[2] + flat * Math.cos(s.yaw * DEG)];
}

export function aimFrom(position: Vec3, target: Vec3): { distance: number; yaw: number; pitch: number } {
  const dx = position[0] - target[0], dy = position[1] - target[1], dz = position[2] - target[2];
  const distance = Math.hypot(dx, dy, dz);
  if (distance < 1e-6) return { distance: DIST_MIN, yaw: 0, pitch: 0 };
  return { distance, yaw: wrapDeg(Math.atan2(dx, dz) / DEG), pitch: Math.asin(clamp(dy / distance, -1, 1)) / DEG };
}

// Same film model as three's setFocalLength: the 35 mm side is the longer one.
export function fovForLens(mm: number, aspect: number): number {
  return 2 * Math.atan(FILM_WIDTH / Math.max(aspect, 1) / 2 / mm) / DEG;
}

export function lensForFov(fovV: number, aspect: number): number {
  return FILM_WIDTH / Math.max(aspect, 1) / 2 / Math.tan(fovV * DEG / 2);
}

export function fovHorizontal(fovV: number, aspect: number): number {
  return 2 * Math.atan(Math.tan(fovV * DEG / 2) * aspect) / DEG;
}

/** The distance that keeps the target the same size after a change of field of view. */
export function dollyFor(distance: number, fovBefore: number, fovAfter: number): number {
  return distance * Math.tan(fovBefore * DEG / 2) / Math.tan(fovAfter * DEG / 2);
}

const frac = (v: number) => v - Math.floor(v);

/** Point `i` of a low-discrepancy sequence over the unit disk; point 0 is the centre, so one sample is the pinhole view. */
export function lensDisk(i: number): [number, number] {
  const a = 2 * frac(0.5 + i * 0.7548776662466927) - 1, b = 2 * frac(0.5 + i * 0.5698402909980532) - 1;
  if (a === 0 && b === 0) return [0, 0];
  const wide = Math.abs(a) > Math.abs(b);
  const r = wide ? a : b, t = wide ? (Math.PI / 4) * (b / a) : Math.PI / 2 - (Math.PI / 4) * (a / b);
  return [r * Math.cos(t), r * Math.sin(t)];
}

function halton(i: number, base: number): number {
  let f = 1, r = 0;
  for (let n = i; n > 0; n = Math.floor(n / base)) { f /= base; r += f * (n % base); }
  return r;
}

export function pixelJitter(i: number): [number, number] {
  return i === 0 ? [0, 0] : [halton(i, 2) - 0.5, halton(i, 3) - 0.5];
}

/** Radius in pixels of the blur disk for a point `depth` metres in front of the lens. `scaleX` is projection[0]. */
export function blurRadiusPx(aperture: number, focus: number, depth: number, scaleX: number, widthPx: number): number {
  if (depth <= 0 || focus <= 0) return 0;
  return (aperture / 2) * scaleX * Math.abs(1 / depth - 1 / focus) * (widthPx / 2);
}

export function samplesForBlur(radiusPx: number, cap: number): number {
  return clamp(Math.ceil(radiusPx * radiusPx * 0.5), Math.min(24, cap), cap);
}

export function cleanShot(raw: unknown): CameraShot | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const t = Array.isArray(o.target) ? o.target.map(num) : [];
  const distance = num(o.distance), yaw = num(o.yaw), pitch = num(o.pitch);
  if (t.length !== 3 || t.some((v) => v == null) || distance == null || yaw == null || pitch == null) return null;
  const lens = num(o.lens), fstop = num(o.fstop), focus = num(o.focus);
  return {
    target: t as Vec3, distance: clamp(distance, DIST_MIN, DIST_MAX), yaw: wrapDeg(yaw), pitch: clamp(pitch, -87, 87), roll: wrapDeg(num(o.roll) ?? 0),
    lens: lens == null ? null : clamp(lens, LENS_MIN, LENS_MAX),
    fstop: fstop == null || fstop <= 0 ? null : clamp(fstop, FSTOP_MIN, FSTOP_MAX),
    focus: focus == null || focus <= 0 ? null : focus,
    focusActor: typeof o.focusActor === 'string' ? o.focusActor : null,
  };
}
