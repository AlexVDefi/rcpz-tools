import { METRES_PER_MODEL_UNIT, segmentCom, segmentsOf, unitOf, type Pose, type Segment, type SegmentId } from './body-model.ts';
import { add, addScaled, cross, dot, len, m3Axial, m3AddTo, m3Inv, m3MulV, m3Zero, norm, qConj, qLog, qMul, scale, sub, v3, type M3, type V3 } from './vec.ts';

/** `shift` is root motion the pose does not show; the physics sees it, the reported positions do not. */
export type PhysFrame = { t: number; floorY: number; pose: Pose; shift?: V3 };

export type EndId = 'lFoot' | 'rFoot' | 'lHand' | 'rHand';
export const END_IDS: EndId[] = ['lFoot', 'rFoot', 'lHand', 'rHand'];
export const END_LABELS: Record<EndId, string> = { lFoot: 'L foot', rFoot: 'R foot', lHand: 'L hand', rHand: 'R hand' };

/** Force an end to count as a support (on) or not (off) over frames from..to, inclusive. */
export type FulcrumOverride = { end: EndId; from: number; to: number; on: boolean };

export type AnalyseOpts = {
  mass: number;
  fulcrumHeight?: number;   // metres above the floor
  fulcrumSpeed?: number;    // metres per second
  minAir?: number;          // frames: a shorter airborne run counts as weak support
  gravity?: number;
  overrides?: FulcrumOverride[];
  /** Height of whatever is under a world point on frame i (a fence, a table), or null for the frame's floor. */
  groundAt?: (p: V3, i: number) => number | null;
};

export type EndStat = { id: EndId; p: V3; h: number; speed: number; fulcrum: boolean; forced: boolean };
export type FrameKind = 'air' | 'weak' | 'strong';
/** Positions are in world units; everything else is SI. */
export type FrameStat = { t: number; com: V3; vel: V3; acc: V3; L: V3; omega: V3; inertia: M3; ends: EndStat[]; kind: FrameKind };
export type Interval = { kind: FrameKind; from: number; to: number; accErr: number; lDrift: number };
export type Analysis = { frames: FrameStat[]; intervals: Interval[]; mass: number; unit: number; metresPerWorld: number; gravity: number };

const END_SEG: Record<EndId, SegmentId> = { lFoot: 'lFoot', rFoot: 'rFoot', lHand: 'lHand', rHand: 'rHand' };

function rates(xs: V3[], ts: number[]): { vel: V3[]; acc: V3[] } {
  const n = xs.length, vel: V3[] = [], acc: V3[] = [];
  if (n < 2) return { vel: xs.map(() => v3()), acc: xs.map(() => v3()) };
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    vel.push(scale(sub(xs[b], xs[a]), 1 / (ts[b] - ts[a])));
  }
  for (let i = 0; i < n; i++) {
    const j = Math.max(1, Math.min(n - 2, i));
    if (n < 3) { acc.push(v3()); continue; }
    const d0 = scale(sub(xs[j], xs[j - 1]), 1 / (ts[j] - ts[j - 1])), d1 = scale(sub(xs[j + 1], xs[j]), 1 / (ts[j + 1] - ts[j]));
    acc.push(scale(sub(d1, d0), 2 / (ts[j + 1] - ts[j - 1])));
  }
  return { vel, acc };
}

function segInertia(s: Segment): M3 {
  const axis = sub(s.b, s.a), l = len(axis), u = norm(axis);
  const t = s.rT * s.rT, a = s.rL * s.rL;
  return m3Axial(u, t, a - t, s.mass * l * l);
}

/** Whole-body COM, momentum and support for every frame. `frames` hold world-unit poses at increasing times. */
export function analyse(frames: PhysFrame[], opts: AnalyseOpts): Analysis | null {
  if (!frames.length) return null;
  const unit = unitOf(frames[0].pose);
  if (!unit) return null;
  const mpw = METRES_PER_MODEL_UNIT / unit, g = opts.gravity ?? 9.81;
  const H = opts.fulcrumHeight ?? 0.06, S = opts.fulcrumSpeed ?? 0.6, minAir = opts.minAir ?? 2;
  const ts = frames.map((f) => f.t), n = frames.length;
  const shift = frames.map((f) => f.shift ?? v3());
  const display = (p: V3, i: number) => sub(scale(p, 1 / mpw), shift[i]);
  const segs = frames.map((f, i) => segmentsOf(f.pose, unit, opts.mass).map((s) => ({ ...s, a: scale(add(s.a, shift[i]), mpw), b: scale(add(s.b, shift[i]), mpw) })));
  const ids = segs[0].map((s) => s.id).filter((id) => segs.every((fr) => fr.some((s) => s.id === id)));
  const track = (id: SegmentId) => segs.map((fr) => fr.find((s) => s.id === id)!);
  const tracks = ids.map(track);
  const mass = tracks.reduce((a, tr) => a + tr[0].mass, 0);

  const segCom = tracks.map((tr) => tr.map(segmentCom));
  const segVel = segCom.map((xs) => rates(xs, ts).vel);
  const com: V3[] = [];
  for (let i = 0; i < n; i++) { let c = v3(); for (let k = 0; k < tracks.length; k++) c = addScaled(c, segCom[k][i], tracks[k][i].mass); com.push(scale(c, 1 / mass)); }
  const { vel, acc } = rates(com, ts);

  const omegaOf = (tr: Segment[], i: number): V3 => {
    if (n < 2) return v3();
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    return scale(qLog(qMul(tr[b].q, qConj(tr[a].q))), 1 / (ts[b] - ts[a]));
  };

  const endPts = END_IDS.map((e) => {
    const k = ids.indexOf(END_SEG[e]);
    if (k < 0) return null;
    const pa = tracks[k].map((s) => s.a), pb = tracks[k].map((s) => s.b);
    return { pa, pb, va: rates(pa, ts).vel, vb: rates(pb, ts).vel };
  });
  const forcedAt = (e: EndId, i: number) => { let f: boolean | null = null; for (const o of opts.overrides ?? []) if (o.end === e && i >= o.from && i <= o.to) f = o.on; return f; };

  const out: FrameStat[] = [];
  for (let i = 0; i < n; i++) {
    let L = v3();
    const I = m3Zero();
    for (let k = 0; k < tracks.length; k++) {
      const s = tracks[k][i], Is = segInertia(s), r = sub(segCom[k][i], com[i]);
      L = add(L, add(m3MulV(Is, omegaOf(tracks[k], i)), scale(cross(r, sub(segVel[k][i], vel[i])), s.mass)));
      m3AddTo(I, Is);
      m3AddTo(I, m3Axial(norm(r), dot(r, r), -dot(r, r), s.mass));
    }
    const inv = m3Inv(I);
    const ends: EndStat[] = [];
    END_IDS.forEach((e, j) => {
      const ep = endPts[j]; if (!ep) return;
      const low = ep.pa[i][1] <= ep.pb[i][1];
      const p = display(low ? ep.pa[i] : ep.pb[i], i), speed = len(low ? ep.va[i] : ep.vb[i]);
      const h = (p[1] - (opts.groundAt?.(p, i) ?? frames[i].floorY)) * mpw;
      const forced = forcedAt(e, i);
      ends.push({ id: e, p, h, speed, fulcrum: forced ?? (h <= H && speed <= S), forced: forced != null });
    });
    const kind: FrameKind = ends.some((x) => x.fulcrum) ? 'strong' : ends.some((x) => x.h <= 2 * H && !(x.forced && !x.fulcrum)) ? 'weak' : 'air';
    out.push({ t: ts[i], com: display(com[i], i), vel: vel[i], acc: acc[i], L, omega: inv ? m3MulV(inv, L) : v3(), inertia: I, ends, kind });
  }

  for (const iv of runs(out)) if (iv.kind === 'air' && iv.to - iv.from + 1 < minAir) for (let i = iv.from; i <= iv.to; i++) out[i].kind = 'weak';
  const intervals = runs(out).map((iv) => {
    if (iv.kind !== 'air') return iv;
    let err = 0, cnt = 0, drift = 0;
    for (let i = iv.from + 1; i < iv.to; i++) { err += len(sub(out[i].acc, [0, -g, 0])); cnt++; }
    for (let i = iv.from; i <= iv.to; i++) drift = Math.max(drift, len(sub(out[i].L, out[iv.from].L)));
    return { ...iv, accErr: cnt ? err / cnt : 0, lDrift: drift };
  });
  return { frames: out, intervals, mass, unit, metresPerWorld: mpw, gravity: g };
}

function runs(fr: FrameStat[]): Interval[] {
  const out: Interval[] = [];
  for (let i = 0; i < fr.length; i++) {
    const last = out[out.length - 1];
    if (last && last.kind === fr[i].kind) last.to = i;
    else out.push({ kind: fr[i].kind, from: i, to: i, accErr: 0, lDrift: 0 });
  }
  return out;
}
