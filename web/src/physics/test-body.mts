import type { Pose } from './body-model.ts';
import type { PhysFrame } from './analysis.ts';
import { qMul, scale, type Q4, type V3 } from './vec.ts';

const STAND: Record<string, V3> = {
  Bip01: [0, 0.525, 0], Bip01_Pelvis: [0, 0.525, 0], Bip01_Spine: [0, 0.6, 0], Bip01_Spine1: [0, 0.75, 0], Bip01_Neck: [0, 0.814, 0], Bip01_Head: [0, 0.848, 0],
};
for (const [s, x] of [['L', 1], ['R', -1]] as const) {
  Object.assign(STAND, {
    [`Bip01_${s}_Thigh`]: [0.09 * x, 0.525, 0], [`Bip01_${s}_Calf`]: [0.09 * x, 0.287, 0], [`Bip01_${s}_Foot`]: [0.09 * x, 0.08, 0],
    [`Bip01_${s}_UpperArm`]: [0.18 * x, 0.78, 0], [`Bip01_${s}_Forearm`]: [0.18 * x, 0.53, 0], [`Bip01_${s}_Hand`]: [0.18 * x, 0.31, 0], [`Bip01_${s}_Finger1`]: [0.18 * x, 0.26, 0],
  });
}
const H = Math.SQRT1_2;
// foot +X to the sole, -Z to the toes; head +X up, as on the PZ rig
const BASE_Q: Record<string, Q4> = { Bip01_L_Foot: [H, -H, 0, 0], Bip01_R_Foot: [H, -H, 0, 0], Bip01_Head: [0, 0, H, H] };
export const U = 2;

/** A standing survivor in world units, each point mapped by `move` and every bone turned by `rot`. */
export function pose(move: (p: V3) => V3 = (p) => p, rot: Q4 = [0, 0, 0, 1]): Pose {
  const out: Pose = {};
  for (const [n, p] of Object.entries(STAND)) out[n] = { p: move(scale(p, U)), q: qMul(rot, BASE_Q[n] ?? [0, 0, 0, 1]) };
  return out;
}

export const clip = (n: number, at: (t: number, i: number) => Pose, fps = 30, shift?: (t: number) => V3): PhysFrame[] =>
  Array.from({ length: n }, (_, i) => ({ t: i / fps, floorY: 0, pose: at(i / fps, i), ...(shift ? { shift: shift(i / fps) } : {}) }));
