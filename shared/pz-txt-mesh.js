const ELEMENT_FLOATS = { VertexArray: 3, NormalArray: 3, TangentArray: 3, TextureCoordArray: 2, BlendWeightArray: 4, BlendIndexArray: 4 };

/** Static geometry only: skinned files still parse, their blend lines are just skipped. */
export function parsePzTxtMesh(text) {
  const lines = String(text).replace(/^﻿/, '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  let i = 0;
  i += 2; // version, model name
  const elementCount = parseInt(lines[i++], 10);
  i++; // stride size
  const elements = [];
  for (let e = 0; e < elementCount; e++) { i++; elements.push(lines[i++]); }
  const vertexCount = parseInt(lines[i++], 10);
  const pos = new Float32Array(vertexCount * 3), nrm = new Float32Array(vertexCount * 3), uv = new Float32Array(vertexCount * 2);
  let uvSeen = false;
  for (let v = 0; v < vertexCount; v++) {
    let firstUv = true;
    for (const el of elements) {
      const f = lines[i++].split(',').map((s) => parseFloat(s));
      if (el === 'VertexArray') pos.set(f.slice(0, 3), v * 3);
      else if (el === 'NormalArray') nrm.set(f.slice(0, 3), v * 3);
      else if (el === 'TextureCoordArray' && firstUv) { uv.set(f.slice(0, 2), v * 2); firstUv = false; uvSeen = true; }
      else if (!(el in ELEMENT_FLOATS)) throw new Error(`unknown vertex element ${el}`);
    }
  }
  const faceCount = parseInt(lines[i++], 10);
  const idx = new Uint32Array(faceCount * 3);
  for (let f = 0; f < faceCount; f++) { const t = lines[i++].split(',').map((s) => parseInt(s, 10)); idx[f * 3] = t[0]; idx[f * 3 + 1] = t[1]; idx[f * 3 + 2] = t[2]; }
  return { positions: pos, normals: nrm, uvs: uvSeen ? uv : null, indices: idx };
}

/** The parsed mesh as glb bytes, so it loads through the same path as converted .fbx/.x meshes. */
export function pzTxtMeshToGlb(text, name = 'mesh') {
  const m = parsePzTxtMesh(text);
  const parts = [m.positions, m.normals, ...(m.uvs ? [m.uvs] : []), m.indices];
  const views = [], accessors = [];
  let off = 0;
  for (const p of parts) { views.push({ buffer: 0, byteOffset: off, byteLength: p.byteLength }); off += p.byteLength; }
  const n = m.positions.length / 3;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < n; v++) for (let k = 0; k < 3; k++) { const x = m.positions[v * 3 + k]; if (x < min[k]) min[k] = x; if (x > max[k]) max[k] = x; }
  accessors.push({ bufferView: 0, componentType: 5126, count: n, type: 'VEC3', min, max });
  accessors.push({ bufferView: 1, componentType: 5126, count: n, type: 'VEC3' });
  const attributes = { POSITION: 0, NORMAL: 1 };
  if (m.uvs) { accessors.push({ bufferView: 2, componentType: 5126, count: n, type: 'VEC2' }); attributes.TEXCOORD_0 = 2; }
  accessors.push({ bufferView: views.length - 1, componentType: 5125, count: m.indices.length, type: 'SCALAR' });
  const json = {
    asset: { version: '2.0', generator: 'pz-txt-mesh' },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name, mesh: 0 }],
    meshes: [{ name, primitives: [{ attributes, indices: accessors.length - 1 }] }],
    buffers: [{ byteLength: off }], bufferViews: views, accessors,
  };
  const enc = new TextEncoder().encode(JSON.stringify(json));
  const jsonLen = (enc.length + 3) & ~3, binLen = (off + 3) & ~3;
  const out = new Uint8Array(12 + 8 + jsonLen + 8 + binLen);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, jsonLen, true); dv.setUint32(16, 0x4e4f534a, true);
  out.set(enc, 20); out.fill(0x20, 20 + enc.length, 20 + jsonLen);
  const b = 20 + jsonLen;
  dv.setUint32(b, binLen, true); dv.setUint32(b + 4, 0x004e4942, true);
  let p = b + 8;
  for (const part of parts) { out.set(new Uint8Array(part.buffer, part.byteOffset, part.byteLength), p); p += part.byteLength; }
  return out;
}
