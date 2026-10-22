import * as THREE from 'three';
import { GROUPS, type BodyRig } from '../body/plz-body';

const INHERIT = -1, PROP = -2;
const BONE_GROUP = new Map<string, number>([
  ['bip01_head', 'head'], ['bip01_neck', 'neck'], ['bip01_spine', 'belly'], ['bip01_spine1', 'torso'],
  ['bip01_l_clavicle', 'shoulders'], ['bip01_r_clavicle', 'shoulders'], ['bip01_l_upperarm', 'upperArms'], ['bip01_r_upperarm', 'upperArms'],
  ['bip01_l_forearm', 'forearms'], ['bip01_r_forearm', 'forearms'], ['bip01_l_hand', 'hands'], ['bip01_r_hand', 'hands'],
  ['bip01_pelvis', 'hips'], ['bip01_l_thigh', 'thighs'], ['bip01_r_thigh', 'thighs'], ['bip01_l_calf', 'calves'], ['bip01_r_calf', 'calves'],
  ['bip01_l_foot', 'feet'], ['bip01_r_foot', 'feet'],
].map(([b, g]) => [b, GROUPS.indexOf(g as typeof GROUPS[number])]));
const THIGHS = GROUPS.indexOf('thighs');
const FOOT_BLEND = 0.02; // model-space height over which grounding hands over from one foot to the other
const MAX_ANKLE = 0.25;

const isSkeletonNode = (o: THREE.Object3D) => (o as THREE.Bone).isBone || /^(Dummy01|Bip01)/i.test(o.name);

type Layout = {
  nodes: THREE.Object3D[]; parent: Int32Array; direct: Uint8Array; group: Int32Array;
  root: number; footL: number; footR: number;
  chain: THREE.Matrix4[]; ex: Float64Array; ey: Float64Array; ez: Float64Array; index: Map<THREE.Object3D, number>;
};
/** Rest-pose facts about the feet, read once from the body's bind pose, shared by every rig of a survivor. */
export type FootBind = { ankle: number; upAxisL: number; upAxisR: number };

const layouts = new WeakMap<THREE.Object3D, Layout>();

function layoutOf(rigRoot: THREE.Object3D): Layout {
  const hit = layouts.get(rigRoot);
  if (hit) return hit;
  const nodes: THREE.Object3D[] = [];
  rigRoot.traverse((o) => { if (o !== rigRoot && isSkeletonNode(o)) nodes.push(o); });
  const index = new Map(nodes.map((n, i) => [n, i] as const));
  const n = nodes.length;
  const L: Layout = {
    nodes, parent: new Int32Array(n), direct: new Uint8Array(n), group: new Int32Array(n), root: -1, footL: -1, footR: -1,
    chain: nodes.map(() => new THREE.Matrix4()), ex: new Float64Array(n), ey: new Float64Array(n), ez: new Float64Array(n), index,
  };
  nodes.forEach((o, i) => {
    let p: THREE.Object3D | null = o.parent;
    while (p && p !== rigRoot && !index.has(p)) p = p.parent;
    L.parent[i] = p && index.has(p) ? index.get(p)! : -1;
    L.direct[i] = L.parent[i] >= 0 && o.parent === nodes[L.parent[i]] ? 1 : 0;
    const name = o.name.toLowerCase();
    L.group[i] = /^bip01_prop\d$/.test(name) ? PROP : BONE_GROUP.get(name) ?? INHERIT;
    if (name === 'bip01') L.root = i;
    else if (name === 'bip01_l_foot') L.footL = i;
    else if (name === 'bip01_r_foot') L.footR = i;
  });
  layouts.set(rigRoot, L);
  return L;
}

const upAxisOf = (m: THREE.Matrix4) => { const e = m.elements, x = Math.abs(e[1]), y = Math.abs(e[5]), z = Math.abs(e[9]); return x >= y && x >= z ? 0 : y >= z ? 1 : 2; };

const footBinds = new WeakMap<THREE.Object3D, FootBind | null>();
export function footBindFor(bodyRoot: THREE.Object3D): FootBind | null {
  if (!footBinds.has(bodyRoot)) footBinds.set(bodyRoot, footBindOf(bodyRoot));
  return footBinds.get(bodyRoot)!;
}

/** The ankle height and which local axis of each foot points up, from the skin's inverse bind matrices. */
function footBindOf(bodyRoot: THREE.Object3D): FootBind | null {
  let mesh: THREE.SkinnedMesh | null = null;
  bodyRoot.traverse((o) => { if (!mesh && (o as THREE.SkinnedMesh).isSkinnedMesh) mesh = o as THREE.SkinnedMesh; });
  const sm = mesh as THREE.SkinnedMesh | null;
  if (!sm) return null;
  const bones = sm.skeleton.bones;
  const find = (name: string) => bones.findIndex((b) => b.name.toLowerCase() === name);
  const l = find('bip01_l_foot'), r = find('bip01_r_foot');
  if (l < 0 || r < 0) return null;
  const bindL = sm.skeleton.boneInverses[l].clone().invert(), bindR = sm.skeleton.boneInverses[r].clone().invert();
  const ankle = (bindL.elements[13] + bindR.elements[13]) * 0.5;
  return { ankle: ankle < 0 ? 0 : Math.min(ankle, MAX_ANKLE), upAxisL: upAxisOf(bindL), upAxisR: upAxisOf(bindR) };
}

const _inv = new THREE.Matrix4(), _m = new THREE.Matrix4(), _v = new THREE.Vector3(), _up = new THREE.Vector3(), _floor = new THREE.Vector3();
const _vanL = new THREE.Vector3(), _vanR = new THREE.Vector3();

function composeChain(L: Layout, rig: BodyRig, rigInv: THREE.Matrix4) {
  const invU = 1 / rig.overall;
  for (let i = 0; i < L.nodes.length; i++) {
    const node = L.nodes[i], p = L.parent[i], d = L.chain[i], g = L.group[i];
    if (p >= 0 && L.direct[i]) {
      const px = L.ex[p], e = d.copy(node.matrix).elements;
      // Girth (Y/Z) is soft tissue: only the parent's length (X, along the bone) moves this joint.
      e[12] *= px; e[13] *= px; e[14] *= px;
      if (g === THIGHS && L.group[p] !== THIGHS) e[13] *= rig.hipSpacing; // the spine's Y is sideways in the B42 rig
      d.premultiply(L.chain[p]);
    } else d.multiplyMatrices(rigInv, node.matrixWorld);
    if (i === L.root) { L.ex[i] = L.ey[i] = L.ez[i] = 1; }
    else if (g === PROP) { L.ex[i] = L.ey[i] = L.ez[i] = invU; } // a held item keeps its own size
    else if (g >= 0) { const a = rig.bones[GROUPS[g]]; L.ex[i] = a.x; L.ey[i] = a.y; L.ez[i] = a.z; }
    else if (p >= 0) { L.ex[i] = L.ex[p]; L.ey[i] = L.ey[p]; L.ez[i] = L.ez[p]; }
    else { L.ex[i] = L.ey[i] = L.ez[i] = 1; }
  }
}

const effAlong = (L: Layout, i: number, axis: number) => (axis === 0 ? L.ex[i] : axis === 1 ? L.ey[i] : L.ez[i]);

/** How far the composed body must rise so the lower foot stays where the animation planted it. */
function groundLift(L: Layout, feet: FootBind, rigInv: THREE.Matrix4, up: THREE.Vector3): number {
  if (L.footL < 0 || L.footR < 0) return 0;
  const vl = _vanL.setFromMatrixPosition(_m.multiplyMatrices(rigInv, L.nodes[L.footL].matrixWorld)).dot(up);
  const vr = _vanR.setFromMatrixPosition(_m.multiplyMatrices(rigInv, L.nodes[L.footR].matrixWorld)).dot(up);
  const cl = _v.setFromMatrixPosition(L.chain[L.footL]).dot(up), cr = _v.setFromMatrixPosition(L.chain[L.footR]).dot(up);
  const liftL = vl - feet.ankle * (1 - effAlong(L, L.footL, feet.upAxisL)) - cl;
  const liftR = vr - feet.ankle * (1 - effAlong(L, L.footR, feet.upAxisR)) - cr;
  const wL = 1 / (1 + Math.exp((vl - vr) / FOOT_BLEND));
  return liftL * wL + liftR * (1 - wL);
}

/** PLZ's PLZBoneScale.compose: rewrites only matrixWorld (never a local transform, so clips, IK and export are
 *  untouched). The body rig comes first and its foot lift is reused by every other rig, so clothes cannot slide. */
export function shapeRigs(rigRoots: THREE.Object3D[], rig: BodyRig, feet: FootBind | null, floorWorld: THREE.Vector3) {
  let lift: number | null = null;
  const u = rig.overall;
  for (const rigRoot of rigRoots) {
    const L = layoutOf(rigRoot);
    if (!L.nodes.length) continue;
    _inv.copy(rigRoot.matrixWorld).invert();
    _up.set(0, 1, 0).transformDirection(_inv);
    _floor.copy(floorWorld).applyMatrix4(_inv);
    composeChain(L, rig, _inv);
    if (lift == null) lift = feet ? groundLift(L, feet, _inv, _up) : 0;
    // T(floor) S(u) T(-floor) T(lift * up): uniform size about the floor under the survivor, then the lift.
    const k = 1 / u - 1;
    const ox = _up.x * lift + _floor.x * k, oy = _up.y * lift + _floor.y * k, oz = _up.z * lift + _floor.z * k;
    for (let i = 0; i < L.nodes.length; i++) {
      const e = _m.copy(L.chain[i]).elements;
      const sx = L.ex[i] * u, sy = L.ey[i] * u, sz = L.ez[i] * u;
      e[0] *= sx; e[1] *= sx; e[2] *= sx;
      e[4] *= sy; e[5] *= sy; e[6] *= sy;
      e[8] *= sz; e[9] *= sz; e[10] *= sz;
      e[12] = (e[12] + ox) * u; e[13] = (e[13] + oy) * u; e[14] = (e[14] + oz) * u;
      const node = L.nodes[i];
      node.matrixWorld.multiplyMatrices(rigRoot.matrixWorld, _m);
      for (const c of node.children) if (!L.index.has(c)) c.updateMatrixWorld(true); // items are hung on and off bones at any time
    }
  }
}
