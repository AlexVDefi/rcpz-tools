import * as THREE from 'three';

export type CarryFrame = 'body' | 'gun' | 'root';
/** u 0..1 through the source clip, position change, rotation change (x y z w), elbow or knee swing in radians. */
export type CarrySample = [u: number, px: number, py: number, pz: number, qx: number, qy: number, qz: number, qw: number, swing: number];
/** One handle's carried change. It sits under the clip's own keys, so an edit made on a pose stacks on top of it. */
export type CarryOp = {
  bone: string;
  kind: 'joint' | 'limb' | 'prop';
  frame?: CarryFrame;
  d: CarrySample[];
  /** Strength over the clip as [u, w]; absent = full strength throughout. */
  w?: [number, number][];
  /** The limb stays where the clip puts it while the torso moves. */
  pin?: true;
  /** The limb goes wherever the gun goes. */
  ride?: true;
  from: string;
};

const r5 = (v: number) => Math.round(v * 1e5) / 1e5;
export const sample = (u: number, p: THREE.Vector3, q: THREE.Quaternion, swing = 0): CarrySample => {
  const s = q.w < 0 ? -1 : 1;
  return [r5(u), r5(p.x), r5(p.y), r5(p.z), r5(q.x * s), r5(q.y * s), r5(q.z * s), r5(q.w * s), r5(swing)];
};
export const isStill = (s: CarrySample): boolean => Math.abs(s[7]) > 0.999999 && Math.hypot(s[1], s[2], s[3]) < 2e-4 && Math.abs(s[8]) < 0.01;

const slot = <T extends readonly number[]>(list: T[], u: number): [T, T, number] => {
  const n = list.length;
  if (n === 1 || u <= list[0][0]) return [list[0], list[0], 0];
  if (u >= list[n - 1][0]) return [list[n - 1], list[n - 1], 0];
  let i = 0; while (i < n - 2 && u > list[i + 1][0]) i++;
  return [list[i], list[i + 1], (u - list[i][0]) / Math.max(1e-6, list[i + 1][0] - list[i][0])];
};

export function weightAt(op: Pick<CarryOp, 'w'>, u: number): number {
  if (!op.w?.length) return 1;
  const [a, b, k] = slot(op.w, u);
  return a[1] + (b[1] - a[1]) * k;
}

/** The change at `u`, already scaled by the op's strength there. */
export function changeAt(op: Pick<CarryOp, 'd' | 'w'>, u: number): { p: THREE.Vector3; q: THREE.Quaternion; swing: number; w: number } {
  const [a, b, k] = slot(op.d, u), w = weightAt(op, u);
  const p = new THREE.Vector3(a[1], a[2], a[3]).lerp(new THREE.Vector3(b[1], b[2], b[3]), k).multiplyScalar(w);
  const q = new THREE.Quaternion(a[4], a[5], a[6], a[7]).normalize().slerp(new THREE.Quaternion(b[4], b[5], b[6], b[7]).normalize(), k);
  return { p, q: new THREE.Quaternion().slerp(q, w), swing: (a[8] + (b[8] - a[8]) * k) * w, w };
}

const ss = (x: number) => { const u = Math.max(0, Math.min(1, x)); return u * u * (3 - 2 * u); };
/** Strength per frame with an ease at either end, on top of `base`; null when it is full strength throughout. */
export function envelope(us: number[], easeIn: number, easeOut: number, base?: number[]): [number, number][] | null {
  const w = us.map((_, i) => (base?.[i] ?? 1) * (easeIn > 0 ? ss(i / easeIn) : 1) * (easeOut > 0 ? ss((us.length - 1 - i) / easeOut) : 1));
  return w.every((v) => v > 0.9995) ? null : us.map((u, i) => [r5(u), r5(w[i])]);
}

export const cloneCarry = (ops: CarryOp[]): CarryOp[] => ops.map((o) => ({ ...o, d: o.d.map((s) => [...s] as CarrySample), ...(o.w ? { w: o.w.map((x) => [x[0], x[1]] as [number, number]) } : {}) }));
export const sameCarry = (a: CarryOp[] | undefined, b: CarryOp[] | undefined): boolean => (!a?.length && !b?.length) || JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
/** `next` over `prev`: a handle carried again replaces its old change, every other one stays. */
export const mergeCarry = (prev: CarryOp[], next: CarryOp[]): CarryOp[] => [...prev.filter((o) => !next.some((n) => n.bone === o.bone)), ...next];

export function readCarry(v: unknown): CarryOp[] {
  if (!Array.isArray(v)) return [];
  return cloneCarry((v as CarryOp[]).filter((o) => o && typeof o.bone === 'string' && Array.isArray(o.d) && o.d.length > 0 && o.d.every((s) => Array.isArray(s) && s.length === 9 && s.every(Number.isFinite))));
}

export type HoldKey = { tick: number; w: number; pos: THREE.Vector3; rot: THREE.Quaternion };
/** A new shared hold with the changes someone made by hand to the last one put back on top. */
export function restack<K extends HoldKey>(next: K[], oldBase: HoldKey[], edited: HoldKey[]): { keys: K[]; fixed: boolean } {
  const base = new Map(oldBase.map((k) => [k.tick, k])), mine = new Map(edited.map((k) => [k.tick, k]));
  let fixed = false;
  const keys = next.map((k) => {
    const b = base.get(k.tick), m = mine.get(k.tick);
    if (!b || !m) return k;
    const moved = b.pos.distanceTo(m.pos) > 1e-5 || Math.abs(b.rot.dot(m.rot)) < 0.9999999, reweighed = Math.abs(b.w - m.w) > 1e-4;
    if (!moved && !reweighed) return k;
    fixed = true;
    return { ...k, w: reweighed ? m.w : k.w, pos: k.pos.clone().add(m.pos).sub(b.pos), rot: k.rot.clone().multiply(b.rot.clone().invert().multiply(m.rot)).normalize() };
  });
  return { keys, fixed };
}
