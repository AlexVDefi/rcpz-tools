import { METRES_PER_MODEL_UNIT, segmentCom, segmentsOf, unitOf, type Pose, type Segment, type SegmentId } from './body-model.ts';
import { add, len, lerp, m3Axial, norm, qConj, qLog, qMul, qRotate, scale, sub, v3, type Q4, type V3 } from './vec.ts';
import { makeBody, step, type Body, type Constraint, type World } from './xpbd.ts';

export type SimActor = {
  poses: Pose[];     // world units, one per frame, as Studio draws them
  mass: number;      // kg
  hold: number;      // 0..1, how hard the root keeps to its keyed place
  muscle: number;    // 0..1, how hard each joint keeps to its keyed bend
};
/** A hand or foot of `actor` held on a point of the partner. `at` is that point in world units per frame, `w` its 0..1 weight. */
export type SimGrip = { actor: 0 | 1; end: 'lHand' | 'rHand' | 'lFoot' | 'rFoot'; partnerBone: string; at: (V3 | null)[]; w: number[] };
export type PairSimOpts = { times: number[]; substeps?: number; friction?: number; gravity?: number; damping?: number };
/** Per actor, per frame, each segment's body: centre in world units and orientation. */
export type SimFrame = Record<SegmentId, { x: V3; q: Q4 }>;
export type PairSimResult = { frames: SimFrame[][]; authored: SimFrame[][]; drift: number[][]; metresPerWorld: number };

const PARENT: Partial<Record<SegmentId, SegmentId>> = {
  midTrunk: 'lowerTrunk', upperTrunk: 'midTrunk', head: 'upperTrunk',
  lUpperArm: 'upperTrunk', lForearm: 'lUpperArm', lHand: 'lForearm', rUpperArm: 'upperTrunk', rForearm: 'rUpperArm', rHand: 'rForearm',
  lThigh: 'lowerTrunk', lShank: 'lThigh', lFoot: 'lShank', rThigh: 'lowerTrunk', rShank: 'rThigh', rFoot: 'rShank',
};
const END_BONE: Record<SimGrip['end'], string> = { lHand: 'Bip01_L_Hand', rHand: 'Bip01_R_Hand', lFoot: 'Bip01_L_Foot', rFoot: 'Bip01_R_Foot' };

/** The body segment a bone rides on. */
export function segmentOfBone(bone: string): SegmentId {
  const side = /_L_/.test(bone) ? 'l' : /_R_/.test(bone) ? 'r' : null;
  if (side) {
    if (/Clavicle/.test(bone)) return 'upperTrunk';
    if (/UpperArm/.test(bone)) return `${side}UpperArm`;
    if (/Forearm/.test(bone)) return `${side}Forearm`;
    if (/Hand|Finger|Prop/.test(bone)) return `${side}Hand`;
    if (/Thigh/.test(bone)) return `${side}Thigh`;
    if (/Calf/.test(bone)) return `${side}Shank`;
    if (/Foot|Toe/.test(bone)) return `${side}Foot`;
  }
  if (/Head|Jaw/.test(bone)) return 'head';
  if (/Neck|Spine1/.test(bone)) return 'upperTrunk';
  if (/Spine/.test(bone)) return 'midTrunk';
  return 'lowerTrunk';
}

const slerp = (a: Q4, b: Q4, u: number): Q4 => { const d = qLog(qMul(b, qConj(a))), l = len(d); return l < 1e-12 ? a : qMul(qAxisAngle(d, l * u), a); };
function qAxisAngle(axis: V3, angle: number): Q4 { const n = norm(axis), s = Math.sin(angle / 2); return [n[0] * s, n[1] * s, n[2] * s, Math.cos(angle / 2)]; }
const BALANCE = 0.6;
const logCompliance = (stiff: number, loose: number, k: number) => 10 ** (loose + (stiff - loose) * Math.max(0, Math.min(1, k)));

type Built = { segs: Segment[][]; keyed: SimFrame[] };

/** Both survivors as rigid segments that follow their keyed motion through soft drives, joined at the
 *  contacts, so the force between them is solved on both bodies at once. */
export function simulatePair(actors: [SimActor, SimActor], grips: SimGrip[], opts: PairSimOpts): PairSimResult | null {
  const n = opts.times.length;
  if (n < 2 || actors.some((a) => a.poses.length !== n)) return null;
  const unit = unitOf(actors[0].poses[0]); if (!unit) return null;
  const mpw = METRES_PER_MODEL_UNIT / unit, si = (p: V3) => scale(p, mpw), g = opts.gravity ?? 9.81;
  const subs = opts.substeps ?? 16, mu = opts.friction ?? 0.8;

  const built: Built[] = actors.map((a) => {
    const segs = a.poses.map((p) => segmentsOf(p, unit, a.mass).map((s) => ({ ...s, a: si(s.a), b: si(s.b) })));
    const keyed = segs.map((fr) => Object.fromEntries(fr.map((s) => [s.id, { x: segmentCom(s), q: s.q }])) as SimFrame);
    return { segs, keyed };
  });
  const ids = built.map((b) => b.segs[0].map((s) => s.id));

  const index: Map<SegmentId, number>[] = [];
  const makeBodies = (): Body[] => {
    const out: Body[] = [];
    index.length = 0;
    actors.forEach((_, ai) => {
      const m = new Map<SegmentId, number>();
      for (const s of built[ai].segs[0]) {
        const axis = sub(s.b, s.a), l = Math.max(1e-3, len(axis)), u = norm(axis);
        const I = m3Axial(u, s.rT * s.rT, s.rL * s.rL - s.rT * s.rT, s.mass * l * l);
        const Iinv = m3Axial(u, 1 / (s.rT * s.rT), 1 / (s.rL * s.rL) - 1 / (s.rT * s.rT), 1 / (s.mass * l * l));
        const b = makeBody(segmentCom(s), s.q, s.mass, I, Iinv);
        const next = built[ai].keyed[1][s.id], dt = opts.times[1] - opts.times[0];
        b.v = scale(sub(next.x, b.x), 1 / dt);
        b.w = scale(qLog(qMul(next.q, qConj(b.q))), 1 / dt);
        m.set(s.id, out.length); out.push(b);
      }
      index.push(m);
    });
    return out;
  };
  const bodies = makeBodies();

  const local = (pw: V3, q: Q4, x: V3): V3 => qRotate(qConj(q), sub(pw, x));
  const fixed: Constraint[] = [];
  const under = (from: SegmentId, to: SegmentId): boolean => { for (let p = PARENT[from]; p; p = PARENT[p]) if (p === to) return true; return false; };
  const subMass = built.map((b) => new Map(b.segs[0].map((s) => [s.id, b.segs[0].filter((t) => t.id === s.id || under(t.id, s.id)).reduce((m, t) => m + t.mass, 0)])));
  actors.forEach((_, ai) => {
    const segs0 = new Map(built[ai].segs[0].map((s) => [s.id, s]));
    for (const id of ids[ai]) {
      const pid = PARENT[id]; if (!pid || !index[ai].has(pid)) continue;
      const joint = id.endsWith('Foot') ? segs0.get(pid)!.b : segs0.get(id)!.a;
      const A = bodies[index[ai].get(pid)!], B = bodies[index[ai].get(id)!];
      fixed.push({ kind: 'attach', a: index[ai].get(pid)!, ra: local(joint, A.q, A.x), b: index[ai].get(id)!, rb: local(joint, B.q, B.x), compliance: 0 });
    }
    const foot = (k: 'lFoot' | 'rFoot') => {
      const s = segs0.get(k), bi = index[ai].get(k); if (!s || bi == null) return;
      // The floor sits where the clip itself puts the sole, so an untouched pose never pops up or sinks.
      ([['a', s.a], ['b', s.b]] as const).forEach(([end, pt]) => {
        const y = Math.min(...built[ai].segs.map((fr) => fr.find((x) => x.id === k)?.[end][1] ?? Infinity));
        fixed.push({ kind: 'floor', b: bi, r: local(pt, bodies[bi].q, bodies[bi].x), y, friction: mu });
      });
    };
    foot('lFoot'); foot('rFoot');
  });

  const drives = (k0: number, k1: number, u: number): Constraint[] => {
    const out: Constraint[] = [];
    actors.forEach((a, ai) => {
      const kf = (id: SegmentId) => { const A = built[ai].keyed[k0][id], B = built[ai].keyed[k1][id]; return { x: lerp(A.x, B.x, u), q: slerp(A.q, B.q, u) }; };
      for (const id of ids[ai]) {
        const pid = PARENT[id]; if (!pid || !index[ai].has(pid)) continue;
        const target = qMul(qConj(kf(pid).q), kf(id).q);
        out.push({ kind: 'turn', a: index[ai].get(pid)!, b: index[ai].get(id)!, target, compliance: logCompliance(-7, -2, a.muscle) / subMass[ai].get(id)! });
      }
      if (a.hold > 0) {
        const root = index[ai].get('lowerTrunk'); if (root == null) return;
        const r = kf('lowerTrunk');
        out.push({ kind: 'attach', a: root, ra: v3(), b: null, rb: r.x, compliance: logCompliance(-7, 0, a.hold) / a.mass });
        // Balance stays at least moderate: with nothing keeping it upright a weakly held body just tips over.
        out.push({ kind: 'turn', a: null, b: root, target: r.q, compliance: logCompliance(-7, 0, Math.max(a.hold, BALANCE)) / (a.mass * 0.1) });
      }
    });
    return out;
  };

  const gripAt = (k0: number, k1: number, u: number): Constraint[] => {
    const out: Constraint[] = [];
    for (const gr of grips) {
      const w = gr.w[k0] + (gr.w[k1] - gr.w[k0]) * u;
      const at0 = gr.at[k0], at1 = gr.at[k1];
      if (w < 0.02 || !at0 || !at1) continue;
      const own = gr.actor, other = (1 - own) as 0 | 1;
      const handSeg = gr.end as SegmentId, partSeg = segmentOfBone(gr.partnerBone);
      const hi = index[own].get(handSeg), pi = index[other].get(partSeg); if (hi == null || pi == null) continue;
      const kH = (k: number) => built[own].keyed[k][handSeg], kP = (k: number) => built[other].keyed[k][partSeg];
      const endW = (k: number) => si(actors[own].poses[k][END_BONE[gr.end]].p);
      const rh = qRotate(qConj(kH(k0).q), sub(endW(k0), kH(k0).x)), rh1 = qRotate(qConj(kH(k1).q), sub(endW(k1), kH(k1).x));
      const rp = qRotate(qConj(kP(k0).q), sub(si(at0), kP(k0).x)), rp1 = qRotate(qConj(kP(k1).q), sub(si(at1), kP(k1).x));
      out.push({ kind: 'attach', a: hi, ra: lerp(rh, rh1, u), b: pi, rb: lerp(rp, rp1, u), compliance: 1e-6 / Math.max(1e-3, w) });
    }
    return out;
  };

  const run = (withGrips: boolean): SimFrame[][] => {
    const world: World = { bodies: makeBodies(), gravity: [0, -g, 0], damping: opts.damping ?? 2 };
    const out: SimFrame[][] = actors.map(() => []);
    const record = () => actors.forEach((_, ai) => out[ai].push(Object.fromEntries(ids[ai].map((id) => { const b = world.bodies[index[ai].get(id)!]; return [id, { x: b.x, q: b.q }]; })) as SimFrame));
    record();
    for (let k = 1; k < n; k++) {
      const h = (opts.times[k] - opts.times[k - 1]) / subs;
      for (let s = 1; s <= subs; s++) {
        const u = s / subs;
        step(world, [...fixed, ...drives(k - 1, k, u), ...(withGrips ? gripAt(k - 1, k, u) : [])], h);
      }
      record();
    }
    return out;
  };
  // Only what the contacts change is kept: the same sim without them is the baseline, so the drives'
  // own small sag under gravity cancels out and an untouched pair comes back exactly as keyed.
  const pulled = run(true), base = run(false);
  const frames = built.map((b, ai) => b.keyed.map((f, k) => Object.fromEntries(ids[ai].map((id) => {
    const p = pulled[ai][k][id], o = base[ai][k][id], a = f[id];
    return [id, { x: scale(add(a.x, sub(p.x, o.x)), 1 / mpw), q: qMul(qMul(p.q, qConj(o.q)), a.q) }];
  })) as SimFrame));
  const authored = built.map((b) => b.keyed.map((f) => Object.fromEntries(Object.entries(f).map(([id, v]) => [id, { x: scale(v.x, 1 / mpw), q: v.q }])) as SimFrame));
  const drift = frames.map((fs, ai) => fs.map((f, k) => Math.max(...Object.keys(f).map((id) => len(sub(f[id as SegmentId].x, authored[ai][k][id as SegmentId].x)) * mpw))));
  return { frames, authored, drift, metresPerWorld: mpw };
}
