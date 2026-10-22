// Run: node web/src/render/anim.fbx.selftest.mts <MaleBody.x> <clip.fbx>... [--info <clip.fbx>...]
// Plays each fbx clip on the body skeleton through normaliseClip and checks the body's skin deforms the way the clip
// file's own skin does: (clipBone * clipInverseBind)^-1 * (bodyBone * bodyInverseBind) must be one transform for every bone.
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { normaliseClip, captureSkeletonBind, boneRestMap } from './anim.ts';
import { createMeshConverter } from '../../../shared/mesh-converter.js';

const conv = createMeshConverter();
type Glb = { json: any; bin: Uint8Array };
async function load(file: string): Promise<Glb> {
  const glb = await conv.convertToGlb(new Uint8Array(fs.readFileSync(file)), path.extname(file).slice(1).toLowerCase());
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const jsonLen = dv.getUint32(12, true);
  return { json: JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen))), bin: glb.subarray(20 + jsonLen + 8) };
}
function floats(g: Glb, i: number, n: number) {
  const acc = g.json.accessors[i], bv = g.json.bufferViews[acc.bufferView];
  const off = g.bin.byteOffset + (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  return new Float32Array(g.bin.buffer.slice(off, off + acc.count * n * 4));
}
function build(g: Glb): THREE.Object3D {
  const joints = new Set<number>((g.json.skins ?? []).flatMap((s: any) => s.joints));
  const objs: THREE.Object3D[] = g.json.nodes.map((n: any, i: number) => {
    const o = joints.has(i) ? new THREE.Bone() : new THREE.Object3D();
    o.name = n.name;
    if (n.matrix) new THREE.Matrix4().fromArray(n.matrix).decompose(o.position, o.quaternion, o.scale);
    else { if (n.translation) o.position.fromArray(n.translation); if (n.rotation) o.quaternion.fromArray(n.rotation); if (n.scale) o.scale.fromArray(n.scale); }
    return o;
  });
  g.json.nodes.forEach((n: any, i: number) => (n.children ?? []).forEach((c: number) => objs[i].add(objs[c])));
  const root = new THREE.Object3D();
  for (const i of g.json.scenes[g.json.scene ?? 0].nodes) root.add(objs[i]);
  root.updateMatrixWorld(true);
  return root;
}
function inverseBinds(g: Glb): Map<string, THREE.Matrix4> {
  const out = new Map<string, THREE.Matrix4>();
  for (const skin of g.json.skins ?? []) {
    const f = floats(g, skin.inverseBindMatrices, 16);
    skin.joints.forEach((j: number, k: number) => { const name = g.json.nodes[j].name; if (!out.has(name)) out.set(name, new THREE.Matrix4().fromArray(f, k * 16)); });
  }
  return out;
}
function clipOf(g: Glb): THREE.AnimationClip {
  const a = g.json.animations[0];
  const tracks = a.channels.map((ch: any) => {
    const s = a.samplers[ch.sampler], name = g.json.nodes[ch.target.node].name;
    return ch.target.path === 'rotation' ? new THREE.QuaternionKeyframeTrack(`${name}.quaternion`, floats(g, s.input, 1), floats(g, s.output, 4))
      : new THREE.VectorKeyframeTrack(`${name}.${ch.target.path === 'translation' ? 'position' : 'scale'}`, floats(g, s.input, 1), floats(g, s.output, 3));
  });
  return new THREE.AnimationClip(a.name, -1, tracks);
}

const args = process.argv.slice(2), bodyFile = args.shift()!;
const split = args.indexOf('--info'), strict = split < 0 ? args : args.slice(0, split), info = split < 0 ? [] : args.slice(split + 1);
const bodyG = await load(bodyFile), bodyInv = inverseBinds(bodyG);
const warn = console.warn; console.warn = () => { /* clips key helper nodes the body does not have */ };
let fails = 0;
for (const file of [...strict, ...info]) {
  const g = await load(file), raw = clipOf(g), clipInv = inverseBinds(g);
  const body = build(bodyG), clipScene = build(g);
  const norm = normaliseClip(raw, 'fbx', { clipScene, bodySkel: captureSkeletonBind(build(bodyG)), clipRest: boneRestMap(clipScene), bodyRest: boneRestMap(build(bodyG)) });
  let worst = 0, who = '', size = 0; const off1 = new Set<string>();
  for (const part of [0.25, 0.5, 0.75]) {
    const own = build(g), ownMixer = new THREE.AnimationMixer(own), mixer = new THREE.AnimationMixer(body);
    ownMixer.clipAction(raw).play(); ownMixer.setTime(raw.duration * part);
    mixer.clipAction(norm.clip).play(); mixer.setTime(raw.duration * part);
    body.rotation.x = norm.rootRotationX;
    own.updateMatrixWorld(true); body.updateMatrixWorld(true);
    const turns = new Map<string, THREE.Quaternion>();
    for (const [name, inv] of clipInv) {
      const a = own.getObjectByName(name), b = body.getObjectByName(name), bodyBind = bodyInv.get(name);
      if (!a || !b || !bodyBind) continue;
      const x = a.matrixWorld.clone().multiply(inv).invert().multiply(b.matrixWorld.clone().multiply(bodyBind));
      const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
      x.decompose(p, q, s); turns.set(name, q);
    }
    const ref = turns.get('Bip01_Pelvis')!;
    for (const [name, q] of turns) { const off = 2 * Math.acos(Math.min(1, Math.abs(ref.dot(q)))) * 180 / Math.PI; if (off > worst) { worst = off; who = name; } if (off >= 1) off1.add(name.replace('Bip01_', '')); }
    const at = (n: string) => body.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());
    size = Math.max(size, at('Bip01_Head').distanceTo(at('Bip01_L_Foot')));
    mixer.stopAllAction(); mixer.uncacheRoot(body);
  }
  const reported = info.includes(file);
  const ok = worst < 1 && size > 0.2 && size < 1.2;
  if (!ok && !reported) fails++;
  console.log(`${ok ? 'ok  ' : reported ? 'info' : 'FAIL'}  ${path.basename(file)}: root turn ${norm.rootRotationX.toFixed(2)}, skin off the clip's own by up to ${worst.toFixed(1)} deg${worst >= 1 ? ` (${[...off1].join(', ')})` : ''}, head to foot ${size.toFixed(2)}`);
}
console.warn = warn;
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
