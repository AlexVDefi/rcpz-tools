import * as THREE from 'three';

const DEG = Math.PI / 180;
const DOWN = new THREE.Vector3(0, -1, 0);

const LIMBS = [
  { side: 'L', chain: ['UpperArm', 'Forearm', 'Hand'], angle: 'arm' },
  { side: 'R', chain: ['UpperArm', 'Forearm', 'Hand'], angle: 'arm' },
  { side: 'L', chain: ['Thigh', 'Calf', 'Foot'], angle: 'leg' },
  { side: 'R', chain: ['Thigh', 'Calf', 'Foot'], angle: 'leg' },
];

function boneMap(root) {
  const m = new Map();
  root.traverse((o) => { if (o.isBone || o.type === 'Bone' || /^bip01/i.test(o.name || '')) m.set(o.name.toLowerCase(), o); });
  return m;
}

/** Remember the bind pose once, so re-posing always starts from it. */
function rest(root) {
  if (root.userData.__rest) return root.userData.__rest;
  const r = new Map();
  root.traverse((o) => { if (/^(bip01|dummy01)/i.test(o.name || '')) r.set(o, o.quaternion.clone()); });
  root.userData.__rest = r;
  return r;
}

const wp = (o) => o.getWorldPosition(new THREE.Vector3());

/** Hang a rigid accessory off `boneName` of a skeleton whose own meshes are dropped. */
export function mountOnBone(rigRoot, item, boneName) {
  const meshes = [];
  rigRoot.traverse((o) => { if (o.isMesh) meshes.push(o); });
  for (const m of meshes) m.parent.remove(m);
  const want = String(boneName).toLowerCase();
  let bone = null;
  rigRoot.traverse((o) => { if (!bone && (o.name || '').toLowerCase() === want) bone = o; });
  if (!bone) return null;
  bone.add(item);
  return rigRoot;
}

/** Rotate `bone` (about its own pivot) so the direction toward `child` becomes `target`. */
function aim(bone, child, target) {
  const dir = wp(child).sub(wp(bone));
  if (dir.lengthSq() < 1e-12) return;
  const delta = new THREE.Quaternion().setFromUnitVectors(dir.normalize(), target);
  const world = bone.getWorldQuaternion(new THREE.Quaternion()).premultiply(delta);
  const parent = bone.parent ? bone.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
  bone.quaternion.copy(parent.invert().multiply(world));
  bone.updateMatrixWorld(true);
}

/** Symmetric A-pose, aimed in world space so any rig framing works; `armAngle: null` keeps the bind pose. */
export function applyDisplayPose(root, opts = {}) {
  const parent = root.parent;
  if (parent) parent.remove(root);   // pose in the rig's own upright frame, not the icon camera's
  try { return poseUpright(root, opts); }
  finally { if (parent) parent.add(root); }
}

function poseUpright(root, { armAngle = 30, legAngle = 3 }) {
  const r = rest(root);
  for (const [o, q] of r) o.quaternion.copy(q);
  root.updateMatrixWorld(true);
  if (armAngle === null || armAngle === undefined) return false;

  const bones = boneMap(root);
  const pelvis = bones.get('bip01_pelvis') || bones.get('bip01');
  if (!pelvis) return false;
  const centre = wp(pelvis);
  let posed = false;
  for (const limb of LIMBS) {
    const [a, b, c] = limb.chain.map((n) => bones.get(`bip01_${limb.side}_${n}`.toLowerCase()));
    if (!a || !b) continue;
    const out = wp(a).sub(centre);
    out.y = 0;
    if (out.lengthSq() < 1e-10) continue;
    out.normalize();
    const ang = (limb.angle === 'arm' ? armAngle : legAngle) * DEG;
    const target = DOWN.clone().multiplyScalar(Math.cos(ang)).addScaledVector(out, Math.sin(ang)).normalize();
    aim(a, b, target);
    if (c) aim(b, c, target);
    posed = true;
  }
  return posed;
}
