import { add, addScaled, cross, dot, len, m3MulV, qConj, qLog, qMul, qRotate, scale, sub, v3, type M3, type Q4, type V3 } from './vec.ts';

/** A rigid body at its centre of mass. Inertia tensors are in the body's own frame. */
export type Body = { x: V3; q: Q4; v: V3; w: V3; invMass: number; Ib: M3; invIb: M3; px: V3; pq: Q4 };

/** Point `ra` on body a held on point `rb` of body b (or on the world point `rb` when b is null). */
export type Attach = { kind: 'attach'; a: number; ra: V3; b: number | null; rb: V3; compliance: number };
/** Body b turned to `target`: relative to body a when given (b = a * target), else in the world. */
export type Turn = { kind: 'turn'; a: number | null; b: number; target: Q4; compliance: number };
/** Point `r` of a body kept above the floor, with static friction. */
export type Floor = { kind: 'floor'; b: number; r: V3; y: number; friction: number };
export type Constraint = Attach | Turn | Floor;

const normQ = (q: Q4): Q4 => { const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1; return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]; };
const turnBy = (q: Q4, r: V3, s: number): Q4 => {
  const d = qMul([r[0] * s * 0.5, r[1] * s * 0.5, r[2] * s * 0.5, 0], q);
  return normQ([q[0] + d[0], q[1] + d[1], q[2] + d[2], q[3] + d[3]]);
};
export const invIw = (b: Body, v: V3): V3 => qRotate(b.q, m3MulV(b.invIb, qRotate(qConj(b.q), v)));
const Iw = (b: Body, v: V3): V3 => qRotate(b.q, m3MulV(b.Ib, qRotate(qConj(b.q), v)));
export const pointOf = (b: Body, r: V3): V3 => add(b.x, qRotate(b.q, r));

export function makeBody(x: V3, q: Q4, mass: number, IbWorld: M3, IbInvWorld: M3): Body {
  // The tensors come in world axes at pose q; store them in the body frame so they turn with it.
  const toBody = (m: M3): M3 => {
    const cols = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((e) => qRotate(qConj(q), m3MulV(m, qRotate(q, e as V3))));
    return [cols[0][0], cols[1][0], cols[2][0], cols[0][1], cols[1][1], cols[2][1], cols[0][2], cols[1][2], cols[2][2]];
  };
  return { x, q, v: v3(), w: v3(), invMass: mass > 0 ? 1 / mass : 0, Ib: toBody(IbWorld), invIb: toBody(IbInvWorld), px: x, pq: q };
}

function genW(b: Body | undefined, r: V3, n: V3): number {
  if (!b || !b.invMass) return 0;
  const rn = cross(r, n);
  return b.invMass + dot(rn, invIw(b, rn));
}
function push(b: Body | undefined, r: V3, p: V3) {
  if (!b || !b.invMass) return;
  b.x = addScaled(b.x, p, b.invMass);
  b.q = turnBy(b.q, invIw(b, cross(r, p)), 1);
}

export type World = { bodies: Body[]; gravity: V3; damping?: number }; // damping: per second, on both linear and angular velocity

/** One XPBD substep: predict, one pass over every constraint, then velocities from the change. */
export function step(world: World, cons: Constraint[], h: number) {
  const { bodies } = world;
  for (const b of bodies) {
    b.px = b.x; b.pq = b.q;
    if (!b.invMass) continue;
    b.v = addScaled(b.v, world.gravity, h);
    b.x = addScaled(b.x, b.v, h);
    b.w = addScaled(b.w, invIw(b, cross(b.w, Iw(b, b.w))), -h);
    b.q = turnBy(b.q, b.w, h);
  }
  const ah = 1 / (h * h);
  for (const c of cons) {
    if (c.kind === 'attach') {
      const A = bodies[c.a], B = c.b == null ? undefined : bodies[c.b];
      const ra = qRotate(A.q, c.ra), pa = add(A.x, ra);
      const rb = B ? qRotate(B.q, c.rb) : v3(), pb = B ? add(B.x, rb) : c.rb;
      const d = sub(pb, pa), C = len(d);
      if (C < 1e-10) continue;
      const n = scale(d, 1 / C), at = c.compliance * ah;
      const w = genW(A, ra, n) + genW(B, rb, n);
      if (w + at < 1e-12) continue;
      const dl = C / (w + at);
      push(A, ra, scale(n, dl)); push(B, rb, scale(n, -dl));
    } else if (c.kind === 'turn') {
      const A = c.a == null ? undefined : bodies[c.a], B = bodies[c.b];
      const want = A ? qMul(A.q, c.target) : c.target;
      const phi = qLog(qMul(B.q, qConj(want))), th = len(phi);
      if (th < 1e-10) continue;
      const n = scale(phi, 1 / th), at = c.compliance * ah;
      const w = (A && A.invMass ? dot(n, invIw(A, n)) : 0) + (B.invMass ? dot(n, invIw(B, n)) : 0);
      if (w + at < 1e-12) continue;
      const p = scale(n, th / (w + at));
      if (A && A.invMass) A.q = turnBy(A.q, invIw(A, p), 1);
      if (B.invMass) B.q = turnBy(B.q, invIw(B, p), -1);
    } else {
      const B = bodies[c.b], r = qRotate(B.q, c.r), p = add(B.x, r);
      const pen = c.y - p[1];
      if (pen <= 0) continue;
      const up: V3 = [0, 1, 0], wn = genW(B, r, up);
      if (wn < 1e-12) continue;
      const dn = pen / wn;
      push(B, r, scale(up, dn));
      const r2 = qRotate(B.q, c.r), p2 = add(B.x, r2), p0 = add(B.px, qRotate(B.pq, c.r));
      const slip: V3 = [p2[0] - p0[0], 0, p2[2] - p0[2]], sl = len(slip);
      if (sl < 1e-10) continue;
      const t = scale(slip, -1 / sl), wt = genW(B, r2, t);
      if (wt < 1e-12) continue;
      push(B, r2, scale(t, Math.min(sl / wt, c.friction * dn)));
    }
  }
  const keep = Math.max(0, 1 - (world.damping ?? 0) * h);
  for (const b of bodies) {
    if (!b.invMass) continue;
    b.v = scale(sub(b.x, b.px), keep / h);
    const dq = qMul(b.q, qConj(b.pq));
    b.w = scale(dq[3] >= 0 ? [dq[0], dq[1], dq[2]] : [-dq[0], -dq[1], -dq[2]], 2 * keep / h);
  }
}

export const linearMomentum = (bs: Body[]) => bs.reduce((p, b) => (b.invMass ? addScaled(p, b.v, 1 / b.invMass) : p), v3());
export const angularMomentum = (bs: Body[], about: V3) => bs.reduce((L, b) => (b.invMass ? add(L, add(Iw(b, b.w), scale(cross(sub(b.x, about), b.v), 1 / b.invMass))) : L), v3());
