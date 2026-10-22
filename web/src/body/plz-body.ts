export const GROUPS = ['head', 'neck', 'torso', 'shoulders', 'upperArms', 'forearms', 'hands', 'hips', 'thighs', 'calves', 'feet', 'belly'] as const;
export type GroupId = typeof GROUPS[number];
export type Axes = { x: number; y: number; z: number };
export type BodyRig = { overall: number; stature: number; hipSpacing: number; bones: Record<GroupId, Axes> };

const MIN_SCALE = 0.2, MAX_SCALE = 4.0;
const MIN_HIP_SPACING = 0.5, MAX_HIP_SPACING = 2.0;

export type SectionId = 'build' | 'head' | 'chest' | 'waist' | 'arms' | 'legs';
export const SECTIONS: { id: SectionId; label: string }[] = [
  { id: 'build', label: 'Build' }, { id: 'head', label: 'Head' }, { id: 'chest', label: 'Chest' },
  { id: 'waist', label: 'Waist' }, { id: 'arms', label: 'Arms' }, { id: 'legs', label: 'Legs' },
];

type Target = { group: GroupId | 'overall' | 'stature' | 'hipSpacing'; axes?: string };
export type Control = { id: string; section: SectionId; label: string; tip: string; min: number; max: number; targets: Target[] };

// A bone's local X runs along it, Y is side to side and Z front to back (Male_Skeleton.x bind pose).
export const CONTROLS: Control[] = [
  { id: 'height', section: 'build', label: 'Height', min: 0.92, max: 1.08, targets: [{ group: 'stature' }], tip: 'How tall the character stands. Lengthens the body, arms and legs without making them wider, and grows the whole body a little at the extremes.' },
  { id: 'size', section: 'build', label: 'Size', min: 0.92, max: 1.08, targets: [{ group: 'overall' }], tip: 'Makes the whole body bigger or smaller, every part in proportion.' },
  { id: 'headSize', section: 'head', label: 'Head size', min: 0.94, max: 1.06, targets: [{ group: 'head', axes: 'xyz' }], tip: 'The size of the whole head.' },
  { id: 'neckLength', section: 'head', label: 'Neck length', min: 0.85, max: 1.15, targets: [{ group: 'neck', axes: 'x' }], tip: 'How long the neck is.' },
  { id: 'neckThickness', section: 'head', label: 'Neck thickness', min: 0.90, max: 1.45, targets: [{ group: 'neck', axes: 'yz' }], tip: 'How thick the neck is.' },
  { id: 'shoulderWidth', section: 'chest', label: 'Shoulder width', min: 0.90, max: 1.15, targets: [{ group: 'shoulders', axes: 'x' }], tip: 'How far apart the shoulders sit.' },
  { id: 'torsoLength', section: 'chest', label: 'Torso length', min: 0.94, max: 1.08, targets: [{ group: 'torso', axes: 'x' }, { group: 'belly', axes: 'x' }], tip: 'The length of the whole torso, chest and waist together.' },
  { id: 'chestWidth', section: 'chest', label: 'Chest width', min: 0.90, max: 1.50, targets: [{ group: 'torso', axes: 'y' }], tip: 'How wide the chest and upper back are.' },
  { id: 'chestDepth', section: 'chest', label: 'Chest and belly', min: 0.90, max: 1.60, targets: [{ group: 'torso', axes: 'z' }], tip: 'How deep the chest is, front to back.' },
  { id: 'waistWidth', section: 'waist', label: 'Waist', min: 0.88, max: 1.80, targets: [{ group: 'belly', axes: 'y' }], tip: 'How wide the waist and stomach are, side to side. It does not move the legs.' },
  { id: 'bellyDepth', section: 'waist', label: 'Belly', min: 0.88, max: 2.00, targets: [{ group: 'belly', axes: 'z' }], tip: 'How far the stomach sticks out, front to back.' },
  { id: 'hipWidth', section: 'waist', label: 'Hips', min: 0.90, max: 1.50, targets: [{ group: 'hips', axes: 'y' }], tip: 'How wide the hips and backside are, side to side.' },
  { id: 'hipDepth', section: 'waist', label: 'Hip depth', min: 0.90, max: 1.50, targets: [{ group: 'hips', axes: 'z' }], tip: 'How deep the hips and backside are, front to back.' },
  { id: 'hipSpacing', section: 'waist', label: 'Hip joints', min: 0.80, max: 1.40, targets: [{ group: 'hipSpacing' }], tip: 'Where the legs attach. Lower brings the legs closer together, higher sets them further apart.' },
  { id: 'upperArmLength', section: 'arms', label: 'Upper arm length', min: 0.94, max: 1.06, targets: [{ group: 'upperArms', axes: 'x' }], tip: 'How long the upper arms are.' },
  { id: 'forearmLength', section: 'arms', label: 'Forearm length', min: 0.94, max: 1.06, targets: [{ group: 'forearms', axes: 'x' }], tip: 'How long the forearms are.' },
  // The shoulder cap is skinned mostly to the clavicle, so its girth goes with the upper arm.
  { id: 'upperArmThickness', section: 'arms', label: 'Upper arms', min: 0.88, max: 1.60, targets: [{ group: 'upperArms', axes: 'yz' }, { group: 'shoulders', axes: 'yz' }], tip: 'How thick the upper arms and shoulders are.' },
  { id: 'forearmThickness', section: 'arms', label: 'Forearms', min: 0.88, max: 1.45, targets: [{ group: 'forearms', axes: 'yz' }], tip: 'How thick the forearms are.' },
  { id: 'handSize', section: 'arms', label: 'Hand size', min: 0.92, max: 1.12, targets: [{ group: 'hands', axes: 'xyz' }], tip: 'The size of the hands.' },
  { id: 'thighLength', section: 'legs', label: 'Thigh length', min: 0.94, max: 1.06, targets: [{ group: 'thighs', axes: 'x' }], tip: 'How long the thighs are.' },
  { id: 'calfLength', section: 'legs', label: 'Calf length', min: 0.94, max: 1.06, targets: [{ group: 'calves', axes: 'x' }], tip: 'How long the lower legs are.' },
  { id: 'thighThickness', section: 'legs', label: 'Thighs', min: 0.88, max: 2.00, targets: [{ group: 'thighs', axes: 'yz' }], tip: 'How thick the thighs are.' },
  { id: 'calfThickness', section: 'legs', label: 'Calves', min: 0.88, max: 1.80, targets: [{ group: 'calves', axes: 'yz' }], tip: 'How thick the calves are.' },
  { id: 'footSize', section: 'legs', label: 'Foot size', min: 0.92, max: 1.10, targets: [{ group: 'feet', axes: 'xyz' }], tip: 'The size of the feet.' },
];
export const CONTROL_BY_ID = new Map(CONTROLS.map((c) => [c.id, c] as const));

const limitOf = (group: string) => { const c = CONTROLS.find((x) => x.targets.some((t) => t.group === group))!; return { min: c.min, max: c.max }; };
const STATURE_LIMIT = limitOf('stature');
const STATURE_GROUPS = new Set<string>(['belly', 'torso', 'upperArms', 'forearms', 'thighs', 'calves']);
const STATURE_SIZE_PULL = 0.03;
// Male_Skeleton.x bind pose, floor to crown, in model units. The thigh socket hangs off the belly bone.
const STANDING_CHAIN: [GroupId, number][] = [['feet', 0.080], ['calves', 0.207], ['thighs', 0.238], ['belly', 0.158], ['torso', 0.131], ['neck', 0.034], ['head', 0.170]];
// The readout PLZ shows: the unscaled vanilla models are taken to stand this tall.
export const BASE_HEIGHT_CM = { male: 180, female: 178 } as const;

const isNum = (v: unknown): v is number => typeof v === 'number' && !Number.isNaN(v);
const within = (v: unknown, l: { min: number; max: number }) => (!isNum(v) ? 1 : v < l.min ? l.min : v > l.max ? l.max : v);
const clampScale = (v: unknown) => within(v, { min: MIN_SCALE, max: MAX_SCALE });
const round3 = (v: number) => Math.floor(v * 1000 + 0.5) / 1000;

export function blank(): BodyRig {
  const bones = {} as Record<GroupId, Axes>;
  for (const g of GROUPS) bones[g] = { x: 1, y: 1, z: 1 };
  return { overall: 1, stature: 1, hipSpacing: 1, bones };
}

/** Anything shaped like a PLZ rig table (a ModData record, a decoded code) to a clean rig. */
export function sanitise(raw: unknown): BodyRig {
  const rig = blank();
  if (!raw || typeof raw !== 'object') return rig;
  const r = raw as Record<string, unknown>;
  rig.overall = clampScale(r.overall);
  rig.stature = clampScale(r.stature);
  rig.hipSpacing = within(r.hipSpacing, { min: MIN_HIP_SPACING, max: MAX_HIP_SPACING });
  const bones = r.bones && typeof r.bones === 'object' ? r.bones as Record<string, unknown> : null;
  if (bones) {
    for (const g of GROUPS) {
      const v = bones[g];
      if (typeof v === 'number') { const s = clampScale(v); rig.bones[g] = { x: s, y: s, z: s }; }
      else if (v && typeof v === 'object') { const a = v as Record<string, unknown>; rig.bones[g] = { x: clampScale(a.x), y: clampScale(a.y), z: clampScale(a.z) }; }
    }
    if (bones.belly == null && bones.torso != null) rig.bones.belly = { ...rig.bones.torso };
  }
  return rig;
}

export function isDefault(rig: BodyRig): boolean {
  if (rig.overall !== 1 || rig.stature !== 1 || rig.hipSpacing !== 1) return false;
  return GROUPS.every((g) => { const a = rig.bones[g]; return a.x === 1 && a.y === 1 && a.z === 1; });
}

const statureOf = (rig: BodyRig) => within(rig.stature, STATURE_LIMIT);

/** The whole-body size a height drags along with it, 1.0 at the default height. */
function statureSize(stature: number): number {
  const off = stature - 1;
  const reach = off < 0 ? 1 - STATURE_LIMIT.min : STATURE_LIMIT.max - 1;
  if (reach <= 0) return 1;
  return 1 + STATURE_SIZE_PULL * off * Math.abs(off) / (reach * reach);
}

function statureFactor(rig: BodyRig, group: string, axis: string | null): number {
  if (group === 'overall') return statureSize(statureOf(rig));
  if (axis === 'x' && STATURE_GROUPS.has(group)) return statureOf(rig);
  return 1;
}

/** One slider's value as a rig holds it: the first axis of its first target, less what height added. */
export function controlValue(rig: BodyRig, c: Control): number {
  const t = c.targets[0];
  if (!t.axes) {
    const raw = (rig as unknown as Record<string, unknown>)[t.group];
    return within((isNum(raw) ? raw : 1) / statureFactor(rig, t.group, null), c);
  }
  const axis = t.axes[0] as keyof Axes;
  return within(rig.bones[t.group as GroupId][axis] / statureFactor(rig, t.group, axis), c);
}

function setStature(rig: BodyRig, value: number) {
  const old = statureOf(rig), next = within(value, STATURE_LIMIT);
  for (const g of STATURE_GROUPS) { const a = rig.bones[g as GroupId]; rig.bones[g as GroupId] = { ...a, x: a.x / old * next }; }
  rig.overall = rig.overall / statureSize(old) * statureSize(next);
  rig.stature = next;
}

/** Write one slider into a copy of the rig, clamped to its natural range. */
export function setControl(src: BodyRig, c: Control, value: number): BodyRig {
  const rig: BodyRig = { ...src, bones: { ...src.bones } };
  const v = within(value, c);
  for (const t of c.targets) {
    if (t.group === 'stature') setStature(rig, v);
    else if (!t.axes) (rig as unknown as Record<string, number>)[t.group] = v * statureFactor(rig, t.group, null);
    else {
      const a = { ...rig.bones[t.group as GroupId] };
      for (const axis of t.axes as string) a[axis as keyof Axes] = v * statureFactor(rig, t.group, axis);
      rig.bones[t.group as GroupId] = a;
    }
  }
  return rig;
}

/** Standing height relative to the unchanged body, from the bones between floor and crown. */
export function standingHeight(rig: BodyRig): number {
  let total = 0, scaled = 0;
  for (const [g, len] of STANDING_CHAIN) { total += len; scaled += len * rig.bones[g].x; }
  return rig.overall * scaled / total;
}

/** A rig held to the ranges PLZ allows a player, the same clamp its server applies on commit. */
export function naturalise(raw: unknown): BodyRig {
  const src = sanitise(raw);
  const rig = blank();
  rig.stature = statureOf(src);
  const pull = statureSize(rig.stature);
  rig.overall = round3(within(src.overall / pull, limitOf('overall')) * pull);
  rig.hipSpacing = within(src.hipSpacing, limitOf('hipSpacing'));
  for (const g of GROUPS) {
    const out: Axes = { x: 1, y: 1, z: 1 };
    for (const axis of ['x', 'y', 'z'] as const) {
      const factor = statureFactor(rig, g, axis);
      const c = CONTROLS.find((x) => x.targets.some((t) => t.group === g && t.axes?.includes(axis)));
      out[axis] = round3(c ? within(src.bones[g][axis] / factor, c) * factor : factor);
    }
    rig.bones[g] = out;
  }
  return rig;
}

// Kahlua's %.Nf rounds a decimal tie up (0.97 * 0.95 -> 0.922); toFixed rounds the binary value down.
const fixed = (v: number, d: number) => { const p = 10 ** d, r = Math.round((Math.abs(v) + 1e-12) * p) / p; return (v < 0 && r !== 0 ? '-' : '') + r.toFixed(d); };
const f3 = (v: number) => fixed(v, 3), f4 = (v: number) => fixed(v, 4);

/** The rig as PLZ's wire string: overall;groups;nudge[;h...][;s...]. */
export function pack(raw: unknown): string {
  const rig = sanitise(raw);
  const groups = GROUPS.map((g) => { const a = rig.bones[g]; return a.x === a.y && a.y === a.z ? f3(a.x) : [a.x, a.y, a.z].map(f3).join('/'); });
  const sections = [f3(rig.overall), groups.join(','), [0, 0, 0].map(f4).join('/')];
  if (rig.hipSpacing !== 1) sections.push('h' + f3(rig.hipSpacing));
  if (rig.stature !== 1) sections.push('s' + f3(rig.stature));
  return sections.join(';');
}

const luaNumber = (s: string | undefined) => { if (s == null || s.trim() === '') return null; const n = Number(s.trim()); return Number.isFinite(n) ? n : null; };

/** A PLZ body code back to a rig, or null for anything that is not one. Prop, worn and root offsets
 *  (admin-only channels) are read past and dropped: the studio draws the body, not held-item fixes. */
export function unpack(code: string): BodyRig | null {
  const sections = code.trim().split(';');
  if (sections.length < 3) return null;
  const overall = luaNumber(sections[0]);
  if (overall == null) return null;
  const groups = sections[1].split(',');
  if (groups.length !== GROUPS.length && groups.length !== GROUPS.length - 1) return null; // 11 = written before the belly split
  const bones: Record<string, Axes> = {};
  for (let i = 0; i < groups.length; i++) {
    const uniform = luaNumber(groups[i]);
    if (uniform != null) { bones[GROUPS[i]] = { x: uniform, y: uniform, z: uniform }; continue; }
    const v = groups[i].split('/').map(luaNumber);
    if (v.length !== 3 || v.some((n) => n == null)) return null;
    bones[GROUPS[i]] = { x: v[0]!, y: v[1]!, z: v[2]! };
  }
  if (sections[2].split('/').map(luaNumber).filter((n) => n != null).length !== 3) return null;
  const raw: Record<string, unknown> = { overall, bones };
  for (const s of sections.slice(3)) {
    const n = luaNumber(s.slice(1));
    if (s[0] === 'h') { if (n == null) return null; raw.hipSpacing = n; }
    else if (s[0] === 's') { if (n == null) return null; raw.stature = n; }
  }
  return sanitise(raw);
}

/** Pull a PLZ body code out of anything pasted: a bare code, a look code, or a server log line. */
export function findBodyCode(text: string): string | null {
  const m = /-?\d+(?:\.\d+)?;(?:[\d./-]+,){10,11}[\d./-]+;[-\d./]+(?:;[phsw][^\s;]*)*/.exec(text);
  return m && unpack(m[0]) ? m[0] : null;
}

export type BodyPreset = { id: string; label: string; values: Record<string, number> };
export const PRESETS: BodyPreset[] = [
  { id: 'default', label: 'Default', values: {} },
  { id: 'slim', label: 'Slim', values: { height: 1.02, neckThickness: 0.94, shoulderWidth: 0.96, chestWidth: 0.93, chestDepth: 0.93, waistWidth: 0.92, bellyDepth: 0.90, hipWidth: 0.95, hipDepth: 0.95, upperArmThickness: 0.90, forearmThickness: 0.92, thighThickness: 0.91, calfThickness: 0.93 } },
  { id: 'athletic', label: 'Athletic', values: { neckThickness: 1.06, shoulderWidth: 1.07, chestWidth: 1.07, chestDepth: 1.05, waistWidth: 0.98, bellyDepth: 0.96, hipWidth: 0.98, upperArmThickness: 1.12, forearmThickness: 1.08, thighThickness: 1.08, calfThickness: 1.07 } },
  { id: 'muscular', label: 'Muscular', values: { size: 1.02, neckThickness: 1.18, shoulderWidth: 1.12, chestWidth: 1.14, chestDepth: 1.14, waistWidth: 1.04, upperArmThickness: 1.30, forearmThickness: 1.18, handSize: 1.04, thighThickness: 1.20, calfThickness: 1.15 } },
  { id: 'broad', label: 'Broad', values: { neckThickness: 1.20, shoulderWidth: 1.05, chestWidth: 1.15, chestDepth: 1.18, waistWidth: 1.22, bellyDepth: 1.38, hipWidth: 1.22, hipDepth: 1.20, hipSpacing: 1.05, upperArmThickness: 1.25, forearmThickness: 1.15, thighThickness: 1.32, calfThickness: 1.18 } },
  { id: 'large', label: 'Large', values: { neckThickness: 1.38, shoulderWidth: 1.05, chestWidth: 1.25, chestDepth: 1.35, waistWidth: 1.55, bellyDepth: 1.80, hipWidth: 1.42, hipDepth: 1.40, hipSpacing: 1.15, upperArmThickness: 1.50, forearmThickness: 1.30, handSize: 1.06, thighThickness: 1.75, calfThickness: 1.50, footSize: 1.04 } },
  { id: 'compact', label: 'Compact', values: { height: 0.95, neckLength: 0.92, neckThickness: 1.12, shoulderWidth: 1.08, chestWidth: 1.10, chestDepth: 1.08, waistWidth: 1.10, bellyDepth: 1.12, thighLength: 0.97, calfLength: 0.97, upperArmThickness: 1.15, forearmThickness: 1.12, thighThickness: 1.15, calfThickness: 1.12 } },
  { id: 'tall', label: 'Tall and lean', values: { height: 1.07, neckLength: 1.03, chestWidth: 0.94, chestDepth: 0.93, waistWidth: 0.93, bellyDepth: 0.92, upperArmThickness: 0.90, forearmThickness: 0.92, thighThickness: 0.90, calfThickness: 0.92 } },
  { id: 'small', label: 'Small frame', values: { height: 0.97, size: 0.95, headSize: 1.02, shoulderWidth: 0.94, chestWidth: 0.95, waistWidth: 0.95, upperArmThickness: 0.93, forearmThickness: 0.94, handSize: 0.94, thighThickness: 0.95, calfThickness: 0.95, footSize: 0.93 } },
  { id: 'wideHips', label: 'Wide hips', values: { shoulderWidth: 0.97, chestDepth: 1.08, waistWidth: 0.97, hipWidth: 1.18, hipDepth: 1.18, hipSpacing: 1.06, upperArmThickness: 1.04, thighThickness: 1.18, calfThickness: 1.06 } },
];

export function buildPreset(p: BodyPreset): BodyRig {
  let rig = blank();
  for (const c of CONTROLS) { const v = p.values[c.id]; if (v != null) rig = setControl(rig, c, v); }
  return rig;
}

/** The preset a rig is, or null once it has been customised away from every one of them. */
export function matchPreset(rig: BodyRig): BodyPreset | null {
  return PRESETS.find((p) => CONTROLS.every((c) => Math.abs(controlValue(rig, c) - (p.values[c.id] ?? 1)) <= 0.001)) ?? null;
}
