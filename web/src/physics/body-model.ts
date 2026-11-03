import { BASE_HEIGHT_CM, type BodyRig, type GroupId } from '../body/plz-body.ts';
import { add, dist, lerp, qRotate, scale, type Q4, type V3 } from './vec.ts';

export type BonePose = { p: V3; q: Q4 };
export type Pose = Record<string, BonePose>;

export type SegmentId = 'head' | 'upperTrunk' | 'midTrunk' | 'lowerTrunk'
  | 'lUpperArm' | 'lForearm' | 'lHand' | 'rUpperArm' | 'rForearm' | 'rHand'
  | 'lThigh' | 'lShank' | 'lFoot' | 'rThigh' | 'rShank' | 'rFoot';

/** de Leva 1996 (male): mass share, COM along the segment from `a`, radii of gyration as a share of its length. */
export type SegmentDef = { id: SegmentId; mass: number; com: number; rT: number; rL: number; rot: string; group: GroupId };

export const SEGMENTS: SegmentDef[] = [
  { id: 'head', mass: 0.0694, com: 0.50, rT: 0.369, rL: 0.312, rot: 'Bip01_Head', group: 'head' },
  { id: 'upperTrunk', mass: 0.1596, com: 0.4934, rT: 0.585, rL: 0.659, rot: 'Bip01_Spine1', group: 'torso' },
  { id: 'midTrunk', mass: 0.1633, com: 0.5498, rT: 0.4325, rL: 0.468, rot: 'Bip01_Spine', group: 'belly' },
  { id: 'lowerTrunk', mass: 0.1117, com: 0.3885, rT: 0.583, rL: 0.587, rot: 'Bip01_Pelvis', group: 'hips' },
  { id: 'lUpperArm', mass: 0.0271, com: 0.5772, rT: 0.277, rL: 0.158, rot: 'Bip01_L_UpperArm', group: 'upperArms' },
  { id: 'lForearm', mass: 0.0162, com: 0.4574, rT: 0.2705, rL: 0.121, rot: 'Bip01_L_Forearm', group: 'forearms' },
  { id: 'lHand', mass: 0.0061, com: 0.79, rT: 0.5705, rL: 0.401, rot: 'Bip01_L_Hand', group: 'hands' },
  { id: 'rUpperArm', mass: 0.0271, com: 0.5772, rT: 0.277, rL: 0.158, rot: 'Bip01_R_UpperArm', group: 'upperArms' },
  { id: 'rForearm', mass: 0.0162, com: 0.4574, rT: 0.2705, rL: 0.121, rot: 'Bip01_R_Forearm', group: 'forearms' },
  { id: 'rHand', mass: 0.0061, com: 0.79, rT: 0.5705, rL: 0.401, rot: 'Bip01_R_Hand', group: 'hands' },
  { id: 'lThigh', mass: 0.1416, com: 0.4095, rT: 0.329, rL: 0.149, rot: 'Bip01_L_Thigh', group: 'thighs' },
  { id: 'lShank', mass: 0.0433, com: 0.4459, rT: 0.252, rL: 0.103, rot: 'Bip01_L_Calf', group: 'calves' },
  { id: 'lFoot', mass: 0.0137, com: 0.4415, rT: 0.251, rL: 0.124, rot: 'Bip01_L_Foot', group: 'feet' },
  { id: 'rThigh', mass: 0.1416, com: 0.4095, rT: 0.329, rL: 0.149, rot: 'Bip01_R_Thigh', group: 'thighs' },
  { id: 'rShank', mass: 0.0433, com: 0.4459, rT: 0.252, rL: 0.103, rot: 'Bip01_R_Calf', group: 'calves' },
  { id: 'rFoot', mass: 0.0137, com: 0.4415, rT: 0.251, rL: 0.124, rot: 'Bip01_R_Foot', group: 'feet' },
];

// Male_Skeleton.x bind pose in model units (the same chain plz-body measures height with).
const THIGH_LEN = 0.238, CALF_LEN = 0.207, HEAD_LEN = 0.170, HAND_LEN = 0.049;
// PZ bodies have no toe bone. The foot's local +X runs down to the sole and -Z out to the toes.
const TOE: V3 = [0.072, 0, -0.11], HEEL: V3 = [0.072, 0, 0.035];
const CHAIN_HEIGHT = 1.018;
export const METRES_PER_MODEL_UNIT = BASE_HEIGHT_CM.male / 100 / CHAIN_HEIGHT;
export const DEFAULT_MASS_KG = 80;
// Where de Leva's three trunk segments split the hip-to-neck line.
const TRUNK_SPLIT = [0.275, 0.68];

/** World units per model unit, from the leg bones (their length holds in any pose). */
export function unitOf(pose: Pose): number | null {
  const legs: number[] = [];
  for (const s of ['L', 'R']) {
    const t = pose[`Bip01_${s}_Thigh`], c = pose[`Bip01_${s}_Calf`], f = pose[`Bip01_${s}_Foot`];
    if (t && c && f) legs.push(dist(t.p, c.p) + dist(c.p, f.p));
  }
  if (!legs.length) return null;
  return legs.reduce((a, b) => a + b, 0) / legs.length / (THIGH_LEN + CALF_LEN);
}

/** Total mass for a body type: volume follows each part's three scales, weighted by that part's share. */
export function massOf(rig: BodyRig | null, base = DEFAULT_MASS_KG): number {
  if (!rig) return base;
  let v = 0;
  for (const s of SEGMENTS) { const a = rig.bones[s.group]; v += s.mass * a.x * a.y * a.z; }
  return base * rig.overall ** 3 * v;
}

export type Segment = { id: SegmentId; a: V3; b: V3; q: Q4; mass: number; com: number; rT: number; rL: number };

/** A point fixed in a bone's own frame, `local` in model units. */
function boneLocal(pose: Pose, bone: string, local: V3, unit: number): V3 | null {
  const b = pose[bone];
  return b ? add(b.p, scale(qRotate(b.q, local), unit)) : null;
}
function polyAt(pts: V3[], frac: number): V3 {
  const seg: number[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) { const l = dist(pts[i - 1], pts[i]); seg.push(l); total += l; }
  let left = frac * total;
  for (let i = 0; i < seg.length; i++) {
    if (left <= seg[i] || i === seg.length - 1) return lerp(pts[i], pts[i + 1], seg[i] > 1e-12 ? Math.min(1, left / seg[i]) : 0);
    left -= seg[i];
  }
  return pts[0];
}

/** Each segment's end points in world units for one pose, with `unit` world units per model unit.
 *  Masses are the shares of `total` kg, renormalised over the segments the rig has. */
export function segmentsOf(pose: Pose, unit: number, total: number): Segment[] {
  const P = (n: string) => pose[n]?.p ?? null;
  const ends = new Map<SegmentId, [V3, V3]>();
  const hipL = P('Bip01_L_Thigh'), hipR = P('Bip01_R_Thigh'), spine = P('Bip01_Spine'), spine1 = P('Bip01_Spine1'), neck = P('Bip01_Neck');
  if (hipL && hipR && spine && spine1 && neck) {
    const line = [lerp(hipL, hipR, 0.5), spine, spine1, neck];
    const s0 = polyAt(line, TRUNK_SPLIT[0]), s1 = polyAt(line, TRUNK_SPLIT[1]);
    ends.set('lowerTrunk', [line[0], s0]); ends.set('midTrunk', [s0, s1]); ends.set('upperTrunk', [s1, neck]);
  }
  const head = P('Bip01_Head');
  if (neck && head) { const crown = boneLocal(pose, 'Bip01_Head', [HEAD_LEN, 0, 0], unit); if (crown) ends.set('head', [neck, crown]); }
  for (const [s, k] of [['L', 'l'], ['R', 'r']] as const) {
    const ua = P(`Bip01_${s}_UpperArm`), fa = P(`Bip01_${s}_Forearm`), h = P(`Bip01_${s}_Hand`);
    if (ua && fa) ends.set(`${k}UpperArm`, [ua, fa]);
    if (fa && h) ends.set(`${k}Forearm`, [fa, h]);
    if (h) { const tip = P(`Bip01_${s}_Finger1`) ?? boneLocal(pose, `Bip01_${s}_Hand`, [HAND_LEN, 0, 0], unit); if (tip) ends.set(`${k}Hand`, [h, tip]); }
    const th = P(`Bip01_${s}_Thigh`), ca = P(`Bip01_${s}_Calf`), ft = P(`Bip01_${s}_Foot`);
    if (th && ca) ends.set(`${k}Thigh`, [th, ca]);
    if (ca && ft) ends.set(`${k}Shank`, [ca, ft]);
    if (ft) ends.set(`${k}Foot`, [boneLocal(pose, `Bip01_${s}_Foot`, HEEL, unit)!, boneLocal(pose, `Bip01_${s}_Foot`, TOE, unit)!]);
  }
  const have = SEGMENTS.filter((d) => ends.has(d.id));
  const share = have.reduce((a, d) => a + d.mass, 0);
  return have.map((d) => {
    const [a, b] = ends.get(d.id)!;
    return { id: d.id, a, b, q: pose[d.rot]?.q ?? [0, 0, 0, 1], mass: total * d.mass / share, com: d.com, rT: d.rT, rL: d.rL };
  });
}

export const segmentCom = (s: Segment): V3 => lerp(s.a, s.b, s.com);
