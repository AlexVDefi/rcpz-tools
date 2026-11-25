import { THREE, makeVehicleMaterial } from './three-core';
import { glbToGltf, bytesToTexture } from './loaders';

/** One vehicle's parts in PZ units, as shared/vehicles.js resolveVehicle hands them over. */
export type VehicleAsset = {
  key: string; skin: number;
  body: { glb: Uint8Array; texture: Uint8Array | null; pos: number[]; rot: number[]; scale: number[]; turn?: boolean };
  wheels: { id: string; glb: Uint8Array; texture: Uint8Array | null; pos: number[]; scale: number[]; rot?: number[] }[];
};
type Lighting = { ambient?: number[]; keyDir?: number[]; keyColour?: number[] };

export async function assembleVehicle(v: VehicleAsset, paint: number[], lighting: Lighting): Promise<THREE.Group> {
  const root = new THREE.Group();
  const blank = () => { const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); t.needsUpdate = true; return t; };
  const texCache = new Map<Uint8Array | null, Promise<THREE.Texture>>();
  const tex = (b: Uint8Array | null) => { let t = texCache.get(b); if (!t) { t = b ? bytesToTexture(b, false) : Promise.resolve(blank()); texCache.set(b, t); } return t; };
  const part = async (glb: Uint8Array, mat: THREE.Material, pos: number[], scale: number[], rot?: number[], turn = false) => {
    const p = (await glbToGltf(glb)).scene;
    p.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals();
      m.material = mat; m.frustumCulled = false;
    });
    p.position.fromArray(pos); p.scale.fromArray(scale);
    if (rot) p.rotation.set(rot[0] * Math.PI / 180, rot[1] * Math.PI / 180, rot[2] * Math.PI / 180, 'XYZ');
    if (turn) p.rotateY(Math.PI);
    root.add(p);
  };
  await part(v.body.glb, makeVehicleMaterial(await tex(v.body.texture), lighting, paint), v.body.pos, v.body.scale, v.body.rot, v.body.turn);
  const wheelMats = new Map<Uint8Array | null, THREE.Material>();
  for (const w of v.wheels) {
    let m = wheelMats.get(w.texture); if (!m) { m = makeVehicleMaterial(await tex(w.texture), lighting, null); wheelMats.set(w.texture, m); }
    await part(w.glb, m, w.pos, w.scale, w.rot);
  }
  return root;
}
