import { analyse, type AnalyseOpts, type Analysis, type PhysFrame } from './analysis.ts';
import type { Pose } from './body-model.ts';
import { add, addScaled, len, lerp, m3AddTo, m3Inv, m3MulV, m3Zero, qAxisAngle, qMul, qRotate, scale, sub, v3, type M3, type Q4, type V3 } from './vec.ts';

/** A rigid move of the whole pose on one frame: turn by `rot` about `pivot`, then shift by `move` (world units). */
export type FrameFix = { pivot: V3; rot: Q4; move: V3 };
export type FlightFix = {
  from: number; to: number;
  maxMove: number;   // metres
  maxTurn: number;   // degrees
  apexShift: number; // metres the highest COM point moved, + is higher
  accErrBefore: number; accErrAfter: number; lDriftBefore: number; lDriftAfter: number;
};
export type TouchupOpts = { blend?: number; spin?: boolean; skip?: number[]; iterations?: number };
export type Touchup = { fixes: (FrameFix | null)[]; flights: FlightFix[]; frames: PhysFrame[]; after: Analysis };

const ID: Q4 = [0, 0, 0, 1];
const smooth = (x: number) => x * x * (3 - 2 * x);
const qExp = (r: V3): Q4 => { const a = len(r); return a < 1e-12 ? [0, 0, 0, 1] : qAxisAngle(r, a); };

export function fixPose(pose: Pose, f: FrameFix): Pose {
  const out: Pose = {};
  for (const [n, b] of Object.entries(pose)) out[n] = { p: add(add(f.pivot, qRotate(f.rot, sub(b.p, f.pivot))), f.move), q: qMul(f.rot, b.q) };
  return out;
}

/** Ballistic correction of every airborne interval: the COM on the parabola through its takeoff and landing
 *  points, and one constant angular momentum chosen so the added turn is gone again by landing. */
export function touchup(frames: PhysFrame[], res: Analysis, aopts: AnalyseOpts, opts: TouchupOpts = {}): Touchup {
  const n = frames.length, mpw = res.metresPerWorld, g = res.gravity, ts = frames.map((f) => f.t);
  const blend = opts.blend ?? 3, spin = opts.spin ?? true, iters = opts.iterations ?? 3, skip = new Set(opts.skip ?? []);
  const flights = res.intervals.filter((iv) => iv.kind === 'air' && iv.to > iv.from && !skip.has(iv.from));
  const fixes: (FrameFix | null)[] = frames.map(() => null);
  const shiftSI = (i: number) => scale(frames[i].shift ?? v3(), mpw);
  const comSI = (r: Analysis, i: number) => add(scale(r.frames[i].com, mpw), shiftSI(i));
  const out: FlightFix[] = [];

  for (const iv of flights) {
    const s0 = Math.max(0, iv.from - 1), s1 = Math.min(n - 1, iv.to + 1);
    const t0 = ts[s0], t1 = ts[s1], c0 = comSI(res, s0), c1 = comSI(res, s1);
    const k = Math.min(blend, Math.floor((s1 - s0) / 3));
    let apexBefore = -Infinity, apexAfter = -Infinity, maxMove = 0;
    for (let i = iv.from; i <= iv.to; i++) {
      const u = (ts[i] - t0) / (t1 - t0), c = comSI(res, i);
      const want = add(lerp(c0, c1, u), [0, (g / 2) * (ts[i] - t0) * (t1 - ts[i]), 0]);
      const w = k > 0 ? smooth(Math.min(1, Math.min(i - s0, s1 - i) / k)) : 1;
      const d = scale(sub(want, c), w);
      apexBefore = Math.max(apexBefore, c[1]); apexAfter = Math.max(apexAfter, c[1] + d[1]);
      maxMove = Math.max(maxMove, len(d));
      fixes[i] = { pivot: res.frames[i].com, rot: ID, move: scale(d, 1 / mpw) };
    }
    out.push({ from: iv.from, to: iv.to, maxMove, maxTurn: 0, apexShift: apexAfter - apexBefore, accErrBefore: iv.accErr, accErrAfter: 0, lDriftBefore: iv.lDrift, lDriftAfter: 0 });
  }

  let cur = frames.map((f, i) => (fixes[i] ? { ...f, pose: fixPose(f.pose, fixes[i]!) } : f));
  let after = analyse(cur, aopts) ?? res;
  if (spin) {
    for (let it = 0; it < iters; it++) {
      for (const iv of flights) {
        const W = m3Zero(), WL = v3(), h: number[] = [], invs: M3[] = [];
        for (let i = iv.from; i <= iv.to; i++) {
          const inv = m3Inv(after.frames[i].inertia) ?? m3Zero(), dt = ts[i] - ts[Math.max(0, i - 1)];
          h.push(dt); invs.push(inv);
          const s: M3 = inv.map((x) => x * dt) as M3;
          m3AddTo(W, s);
          const l = m3MulV(s, after.frames[i].L);
          WL[0] += l[0]; WL[1] += l[1]; WL[2] += l[2];
        }
        const Wi = m3Inv(W); if (!Wi) continue;
        const Lstar = m3MulV(Wi, WL);
        let theta = v3();
        for (let i = iv.from; i <= iv.to; i++) {
          const j = i - iv.from, w = m3MulV(invs[j], sub(Lstar, after.frames[i].L));
          theta = addScaled(theta, w, h[j]);
          const f = fixes[i]!, step = qExp(theta);
          fixes[i] = { pivot: f.pivot, rot: qMul(step, f.rot), move: f.move };
        }
      }
      cur = frames.map((f, i) => (fixes[i] ? { ...f, pose: fixPose(f.pose, fixes[i]!) } : f));
      after = analyse(cur, aopts) ?? after;
    }
  }

  for (const fl of out) {
    let turn = 0;
    for (let i = fl.from; i <= fl.to; i++) { const r = fixes[i]!.rot; turn = Math.max(turn, 2 * Math.acos(Math.min(1, Math.abs(r[3]))) * 180 / Math.PI); }
    fl.maxTurn = turn;
    let err = 0, cnt = 0, drift = 0;
    for (let i = fl.from + 1; i < fl.to; i++) { err += len(sub(after.frames[i].acc, [0, -g, 0])); cnt++; }
    for (let i = fl.from; i <= fl.to; i++) drift = Math.max(drift, len(sub(after.frames[i].L, after.frames[fl.from].L)));
    fl.accErrAfter = cnt ? err / cnt : 0; fl.lDriftAfter = drift;
  }
  return { fixes, flights: out, frames: cur, after };
}
