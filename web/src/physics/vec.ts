export type V3 = [number, number, number];
export type Q4 = [number, number, number, number]; // x, y, z, w
export type M3 = [number, number, number, number, number, number, number, number, number]; // row major

export const v3 = (x = 0, y = 0, z = 0): V3 => [x, y, z];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V3) => Math.sqrt(dot(a, a));
export const dist = (a: V3, b: V3) => len(sub(a, b));
export const lerp = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const norm = (a: V3): V3 => { const l = len(a); return l > 1e-12 ? scale(a, 1 / l) : [0, 0, 0]; };
export const addScaled = (a: V3, b: V3, s: number): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];

export const qMul = (a: Q4, b: Q4): Q4 => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
export const qConj = (q: Q4): Q4 => [-q[0], -q[1], -q[2], q[3]];
export const qAxisAngle = (axis: V3, angle: number): Q4 => { const n = norm(axis), s = Math.sin(angle / 2); return [n[0] * s, n[1] * s, n[2] * s, Math.cos(angle / 2)]; };
export const qRotate = (q: Q4, v: V3): V3 => {
  const u: V3 = [q[0], q[1], q[2]], t = scale(cross(u, v), 2);
  return add(add(v, scale(t, q[3])), cross(u, t));
};
/** The rotation vector (axis times angle) of `q`, shortest way round. */
export const qLog = (q: Q4): V3 => {
  const s = q[3] < 0 ? -1 : 1, x = q[0] * s, y = q[1] * s, z = q[2] * s, w = Math.min(1, q[3] * s);
  const vl = Math.sqrt(x * x + y * y + z * z);
  if (vl < 1e-12) return [0, 0, 0];
  const k = 2 * Math.atan2(vl, w) / vl;
  return [x * k, y * k, z * k];
};

export const m3Zero = (): M3 => [0, 0, 0, 0, 0, 0, 0, 0, 0];
export const m3AddTo = (a: M3, b: M3) => { for (let i = 0; i < 9; i++) a[i] += b[i]; };
export const m3MulV = (m: M3, v: V3): V3 => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
/** s * (a * I + b * u u^T). */
export const m3Axial = (u: V3, a: number, b: number, s: number): M3 => [
  s * (a + b * u[0] * u[0]), s * b * u[0] * u[1], s * b * u[0] * u[2],
  s * b * u[1] * u[0], s * (a + b * u[1] * u[1]), s * b * u[1] * u[2],
  s * b * u[2] * u[0], s * b * u[2] * u[1], s * (a + b * u[2] * u[2]),
];
export const m3Inv = (m: M3): M3 | null => {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-18) return null;
  const k = 1 / det;
  return [A * k, -(b * i - c * h) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, -(a * f - c * d) * k, C * k, -(a * h - b * g) * k, (a * e - b * d) * k];
};
