import { forward, type AutoPoseModel, type Level } from './mlp.ts';

export type P3 = [number, number, number];
const LEG = 0.445; // thigh + calf in model units, the same scale the dataset was cut to

/** The frame the nets were trained in: pelvis at the origin, the hips' right side on +X, leg length = 0.445. */
export type Canon = { o: P3; yaw: number; unit: number };

export function canonOf(j: Record<string, P3>): Canon | null {
  const n = (k: string) => j[`Bip01_${k}`];
  const [lt, rt, lc, rc, lf, rf, pel] = [n('L_Thigh'), n('R_Thigh'), n('L_Calf'), n('R_Calf'), n('L_Foot'), n('R_Foot'), n('Pelvis')];
  if (!lt || !rt || !lc || !rc || !lf || !rf || !pel) return null;
  const d = (a: P3, b: P3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const unit = (d(lt, lc) + d(lc, lf) + d(rt, rc) + d(rc, rf)) / 2 / LEG;
  return { o: pel, yaw: Math.atan2(rt[2] - lt[2], rt[0] - lt[0]), unit };
}

export function toCanon(c: Canon, p: P3): P3 {
  const x = (p[0] - c.o[0]) / c.unit, y = (p[1] - c.o[1]) / c.unit, z = (p[2] - c.o[2]) / c.unit, cy = Math.cos(-c.yaw), sy = Math.sin(-c.yaw);
  return [x * cy - z * sy, y, x * sy + z * cy];
}

export function fromCanon(c: Canon, p: P3): P3 {
  const cy = Math.cos(c.yaw), sy = Math.sin(c.yaw), x = p[0] * cy - p[2] * sy, z = p[0] * sy + p[2] * cy;
  return [c.o[0] + x * c.unit, c.o[1] + p[1] * c.unit, c.o[2] + z * c.unit];
}

/** Every joint, in world space, from whichever joints `given` holds (a masked model). A pairs model also reads the pose
 *  the body starts from, and answers how that body moves to meet the given joints. */
export function predictMasked(model: AutoPoseModel, c: Canon, given: Record<string, P3>, from?: Record<string, P3>): Record<string, P3> {
  const n = model.joints.length, lead = model.pairs ? n * 3 : 0, x = new Array<number>(lead + n * 4).fill(0);
  if (model.pairs) model.joints.forEach((name, i) => { const p = from?.[name]; if (!p) return; const q = toCanon(c, p); x[i * 3] = q[0]; x[i * 3 + 1] = q[1]; x[i * 3 + 2] = q[2]; });
  model.joints.forEach((name, i) => { const p = given[name]; if (!p) return; const q = toCanon(c, p); x[lead + i * 3] = q[0]; x[lead + i * 3 + 1] = q[1]; x[lead + i * 3 + 2] = q[2]; x[lead + n * 3 + i] = 1; });
  const y = forward(model.levels[0], x), out: Record<string, P3> = {};
  model.joints.forEach((name, i) => { out[name] = fromCanon(c, [y[i * 3], y[i * 3 + 1], y[i * 3 + 2]]); });
  return out;
}

/** Every joint the model knows, predicted in world space from the level's inputs taken from `j`. */
export function predict(model: AutoPoseModel, level: Level, c: Canon, j: Record<string, P3>): Record<string, P3> | null {
  const x: number[] = [];
  for (const name of level.inputs) { const p = j[name]; if (!p) return null; x.push(...toCanon(c, p)); }
  const y = forward(level, x), out: Record<string, P3> = {};
  model.joints.forEach((name, i) => { out[name] = fromCanon(c, [y[i * 3], y[i * 3 + 1], y[i * 3 + 2]]); });
  return out;
}
