import type { Quat, Vec3 } from './xedit';

const qmul = (a: Quat, b: Quat): Quat => [a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3], a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2], a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1], a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]];
const qconj = (q: Quat): Quat => [q[0], -q[1], -q[2], -q[3]];
const qnorm = (q: Quat): Quat => { const n = Math.hypot(...q) || 1; return [q[0] / n, q[1] / n, q[2] / n, q[3] / n]; };

type Frame = { name: string; parent: number; matrix: number[] | null; mesh: boolean };
type Keys = { ticks: number[]; vals: number[][] };
export type XClipKeys = { setName: string; tps: number; frames: Frame[]; nodes: Map<string, { r?: Keys; s?: Keys; t?: Keys }> };

const NUM = '-?\\d+(?:\\.\\d+)?(?:[eE][-+]?\\d+)?';
const KEY_RE = new RegExp(`(\\d+)\\s*;\\s*(\\d+)\\s*;\\s*((?:${NUM}\\s*,?\\s*)+?)\\s*;\\s*;`, 'g');

function blockEnd(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return text.length;
}

function parseFrames(header: string): Frame[] {
  const frames: Frame[] = [], stack: (number | null)[] = [];
  const re = /\b(template\s+\w+\s*\{)|\bFrame\s+([A-Za-z0-9_$.-]+)\s*\{|\bFrameTransformMatrix\s*\{([^}]*)\}|\bMesh\b[^{]*\{|(\{)|(\})/g;
  let m: RegExpExecArray | null;
  const top = () => { for (let i = stack.length - 1; i >= 0; i--) if (stack[i] !== null) return stack[i] as number; return -1; };
  while ((m = re.exec(header))) {
    if (m[1]) { re.lastIndex = blockEnd(header, m.index + m[0].length - 1) + 1; continue; }
    if (m[2]) { frames.push({ name: m[2], parent: top(), matrix: null, mesh: false }); stack.push(frames.length - 1); continue; }
    if (m[3] !== undefined) { const f = top(); if (f >= 0) frames[f].matrix = m[3].split(/[,;\s]+/).filter(Boolean).map(Number).slice(0, 16); continue; }
    if (m[0].startsWith('Mesh')) { const f = top(); if (f >= 0) frames[f].mesh = true; re.lastIndex = blockEnd(header, m.index + m[0].length - 1) + 1; continue; }
    if (m[4]) stack.push(null);
    else if (m[5]) stack.pop();
  }
  return frames;
}

/** The frame tree and the first AnimationSet's R/S/T keys of a PZ clip .x, values as written in the file. */
export function parseXClip(text: string): XClipKeys {
  const tpsM = /AnimTicksPerSecond\s*\{\s*(\d+)\s*;/.exec(text.slice(text.search(/\nAnimTicksPerSecond\s*\{/) + 1));
  const setM = /\nAnimationSet\s+(\S+)\s*\{/.exec(text);
  if (!setM) throw new Error('no AnimationSet in the .x');
  const header = text.slice(0, setM.index);
  const nodes: XClipKeys['nodes'] = new Map();
  const setOpen = setM.index + setM[0].length - 1, setEnd = blockEnd(text, setOpen);
  const animRe = /\bAnimation\s*\w*\s*\{/g;
  animRe.lastIndex = setOpen + 1;
  let a: RegExpExecArray | null;
  while ((a = animRe.exec(text)) && a.index < setEnd) {
    const open = a.index + a[0].length - 1, end = blockEnd(text, open), body = text.slice(open + 1, end);
    animRe.lastIndex = end + 1;
    const name = /\{\s*([^{}\s]+)\s*\}/.exec(body)?.[1];
    if (!name) continue;
    const entry = nodes.get(name) ?? {};
    for (const k of body.matchAll(/AnimationKey\s*\w*\s*\{\s*(\d+)\s*;\s*\d+\s*;([^}]*)\}/g)) {
      const type = Number(k[1]), keys: Keys = { ticks: [], vals: [] };
      for (const v of k[2].matchAll(KEY_RE)) { keys.ticks.push(Number(v[1])); keys.vals.push(v[3].split(',').map((s) => parseFloat(s)).filter((n) => Number.isFinite(n))); }
      if (type === 0) entry.r = keys; else if (type === 1) entry.s = keys; else if (type === 2) entry.t = keys;
    }
    nodes.set(name, entry);
  }
  return { setName: setM[1], tps: tpsM ? Number(tpsM[1]) : 4800, frames: parseFrames(header), nodes };
}

const H = Math.SQRT1_2;
const TURN: Quat = [H, H, 0, 0];
const TURN_INV = qconj(TURN);
const ROOT = 'Dummy01';

const rotate = (q: Quat, v: Vec3): Vec3 => { const r = qmul(qmul(q, [0, v[0], v[1], v[2]]), qconj(q)); return [r[1], r[2], r[3]]; };
const xQuatToApp = (v: number[]): Quat => [v[0], v[1], v[2], -v[3]];
const xVecToApp = (v: number[]): Vec3 => [v[0], v[1], -v[2]];

function matQuat(m: number[][]): Quat {
  const tr = m[0][0] + m[1][1] + m[2][2];
  let w, x, y, z;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; w = s / 4; x = (m[2][1] - m[1][2]) / s; y = (m[0][2] - m[2][0]) / s; z = (m[1][0] - m[0][1]) / s; }
  else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) { const s = Math.sqrt(1 + m[0][0] - m[1][1] - m[2][2]) * 2; w = (m[2][1] - m[1][2]) / s; x = s / 4; y = (m[0][1] + m[1][0]) / s; z = (m[0][2] + m[2][0]) / s; }
  else if (m[1][1] > m[2][2]) { const s = Math.sqrt(1 + m[1][1] - m[0][0] - m[2][2]) * 2; w = (m[0][2] - m[2][0]) / s; x = (m[0][1] + m[1][0]) / s; y = s / 4; z = (m[1][2] + m[2][1]) / s; }
  else { const s = Math.sqrt(1 + m[2][2] - m[0][0] - m[1][1]) * 2; w = (m[1][0] - m[0][1]) / s; x = (m[0][2] + m[2][0]) / s; y = (m[1][2] + m[2][1]) / s; z = s / 4; }
  return qnorm([w, x, y, z]);
}

/** A FrameTransformMatrix (row vectors, left-handed) as the app-space TRS the .x keys map to. */
function frameTrs(mx: number[]): { r: Quat; s: Vec3; t: Vec3 } {
  const c = [[mx[0], mx[4], mx[8]], [mx[1], mx[5], mx[9]], [mx[2], mx[6], mx[10]]];
  const s: Vec3 = [0, 1, 2].map((j) => Math.hypot(c[0][j], c[1][j], c[2][j])) as Vec3;
  const r = c.map((row) => row.map((v, j) => v / (s[j] || 1)));
  const mir = r.map((row, i) => row.map((v, j) => v * (i === 2 ? -1 : 1) * (j === 2 ? -1 : 1)));
  return { r: matQuat(mir), s, t: [mx[12], mx[13], -mx[14]] };
}

/** Inverse of ImportedSkeleton.processAnimation's glb path (x0.01, the -90 X turn) in app space: what the glb
 *  must hold so the game ends up with exactly these .x values. */
function toGlb(name: string, under: boolean) {
  return {
    r: (e: Quat): Quat => qnorm(under ? qmul(qmul(TURN, e), TURN_INV) : qmul(e, TURN_INV)),
    t: (e: Vec3): Vec3 => { const p = under && !name.startsWith('Translation_Data') ? rotate(TURN, e) : e; return [p[0] * 100, p[1] * 100, p[2] * 100]; },
  };
}

type Mat4 = number[];
const compose = (t: Vec3, q: Quat, s: Vec3): Mat4 => {
  const [w, x, y, z] = q, x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
  return [(1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0, (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0, (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0, t[0], t[1], t[2], 1];
};
const mul4 = (a: Mat4, b: Mat4): Mat4 => { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
function invert4(m: Mat4): Mat4 {
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m;
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12, b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  const d = 1 / (b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06);
  return [(a11 * b11 - a12 * b10 + a13 * b09) * d, (a02 * b10 - a01 * b11 - a03 * b09) * d, (a31 * b05 - a32 * b04 + a33 * b03) * d, (a22 * b04 - a21 * b05 - a23 * b03) * d,
    (a12 * b08 - a10 * b11 - a13 * b07) * d, (a00 * b11 - a02 * b08 + a03 * b07) * d, (a32 * b02 - a30 * b05 - a33 * b01) * d, (a20 * b05 - a22 * b02 + a23 * b01) * d,
    (a10 * b10 - a11 * b08 + a13 * b06) * d, (a01 * b08 - a00 * b10 - a03 * b06) * d, (a30 * b04 - a31 * b02 + a33 * b00) * d, (a21 * b02 - a20 * b04 - a23 * b00) * d,
    (a11 * b07 - a10 * b09 - a12 * b06) * d, (a00 * b09 - a01 * b07 + a02 * b06) * d, (a31 * b01 - a30 * b03 - a32 * b00) * d, (a20 * b03 - a21 * b01 + a22 * b00) * d];
}

/** A PZ clip .x rewritten as a .glb the game loads to the same pose: Dummy01 rig, centimetres, a skinned stub mesh. */
export function xClipToGlb(text: string, setName?: string): Uint8Array {
  const x = parseXClip(text);
  const frames = x.frames.filter((f) => !f.mesh);
  if (!frames.some((f) => f.name === ROOT)) throw new Error('the .x has no Dummy01 frame');
  const index = new Map(frames.map((f, i) => [f.name, i]));
  const parentName = (f: Frame) => (f.parent >= 0 ? x.frames[f.parent].name : null);
  const keyed = new Set([...x.nodes].filter(([, k]) => k.r || k.s || k.t).map(([n]) => n));
  const under = (f: Frame) => { const p = parentName(f); return f.name !== ROOT && (!p || !index.has(p) || p === ROOT || keyed.has(p)); };

  const bin: number[][] = []; let byteLen = 0;
  const views: object[] = [], accessors: object[] = [];
  const addData = (arr: Float32Array | Uint8Array | Uint16Array, type: string, componentType: number, count: number, minmax = false) => {
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    views.push({ buffer: 0, byteOffset: byteLen, byteLength: bytes.length });
    bin.push(Array.from(bytes)); byteLen += bytes.length;
    const pad = (4 - (byteLen % 4)) % 4; if (pad) { bin.push(new Array(pad).fill(0)); byteLen += pad; }
    const acc: Record<string, unknown> = { bufferView: views.length - 1, componentType, count, type };
    if (minmax) {
      const n = arr.length / count, mn = new Array(n).fill(Infinity), mx = new Array(n).fill(-Infinity);
      for (let i = 0; i < arr.length; i++) { mn[i % n] = Math.min(mn[i % n], arr[i]); mx[i % n] = Math.max(mx[i % n], arr[i]); }
      acc.min = mn; acc.max = mx;
    }
    accessors.push(acc);
    return accessors.length - 1;
  };

  const defaults = frames.map((f) => {
    const k = x.nodes.get(f.name), conv = toGlb(f.name, under(f));
    const bind = f.matrix ? frameTrs(f.matrix) : { r: [1, 0, 0, 0] as Quat, s: [1, 1, 1] as Vec3, t: [0, 0, 0] as Vec3 };
    return {
      r: conv.r(k?.r ? xQuatToApp(k.r.vals[0]) : bind.r),
      t: conv.t(k?.t ? xVecToApp(k.t.vals[0]) : bind.t),
      s: (k?.s ? k.s.vals[0] : bind.s) as Vec3,
    };
  });
  const world: Mat4[] = [];
  frames.forEach((f, i) => { const local = compose(defaults[i].t, defaults[i].r, defaults[i].s), p = index.get(parentName(f) ?? ''); world[i] = p !== undefined && p < i ? mul4(world[p], local) : local; });

  const gltfNodes: Record<string, unknown>[] = frames.map((f, i) => {
    const d = defaults[i];
    return { name: f.name, translation: d.t, rotation: [d.r[1], d.r[2], d.r[3], d.r[0]], scale: d.s };
  });
  const roots: number[] = [];
  frames.forEach((f, i) => { const p = index.get(parentName(f) ?? ''); if (p === undefined) roots.push(i); else ((gltfNodes[p].children ??= []) as number[]).push(i); });

  const nJ = frames.length, pos = new Float32Array(nJ * 9), joints = nJ < 256 ? new Uint8Array(nJ * 12) : new Uint16Array(nJ * 12), weights = new Float32Array(nJ * 12), ibm = new Float32Array(nJ * 16);
  for (let i = 0; i < nJ; i++) {
    const w = world[i], o = [w[12], w[13], w[14]];
    [[0, 0, 0], [1, 0, 0], [0, 1, 0]].forEach((d, v) => { for (let c = 0; c < 3; c++) pos[i * 9 + v * 3 + c] = o[c] + d[c]; joints[i * 12 + v * 4] = i; weights[i * 12 + v * 4] = 1; });
    ibm.set(invert4(w), i * 16);
  }
  const meshNode = gltfNodes.length;
  gltfNodes.push({ name: 'Body', mesh: 0, skin: 0 });
  roots.push(meshNode);
  const mesh = { name: 'Body', primitives: [{ attributes: {
    POSITION: addData(pos, 'VEC3', 5126, nJ * 3, true),
    JOINTS_0: addData(joints, 'VEC4', nJ < 256 ? 5121 : 5123, nJ * 3),
    WEIGHTS_0: addData(weights, 'VEC4', 5126, nJ * 3),
  } }] };
  const skin = { joints: frames.map((_, i) => i), inverseBindMatrices: addData(ibm, 'MAT4', 5126, nJ) };

  const inputs = new Map<string, number>();
  const input = (ticks: number[]) => {
    const k = ticks.join(',');
    let a = inputs.get(k);
    if (a === undefined) { a = addData(new Float32Array(ticks.map((t) => t / x.tps)), 'SCALAR', 5126, ticks.length, true); inputs.set(k, a); }
    return a;
  };
  const samplers: object[] = [], channels: object[] = [];
  frames.forEach((f, i) => {
    const k = x.nodes.get(f.name); if (!k) return;
    const conv = toGlb(f.name, under(f));
    const add = (path: string, keys: Keys | undefined, map: (v: number[]) => number[], n: number) => {
      if (!keys?.ticks.length) return;
      const out = new Float32Array(keys.vals.length * n);
      keys.vals.forEach((v, j) => out.set(map(v), j * n));
      samplers.push({ input: input(keys.ticks), output: addData(out, n === 4 ? 'VEC4' : 'VEC3', 5126, keys.vals.length), interpolation: 'LINEAR' });
      channels.push({ sampler: samplers.length - 1, target: { node: i, path } });
    };
    add('translation', k.t, (v) => conv.t(xVecToApp(v)), 3);
    add('rotation', k.r, (v) => { const q = conv.r(xQuatToApp(v)); return [q[1], q[2], q[3], q[0]]; }, 4);
    add('scale', k.s, (v) => v.slice(0, 3), 3);
  });

  const json = {
    asset: { version: '2.0', generator: 'PZ Survivor Studio' },
    scene: 0, scenes: [{ nodes: roots }], nodes: gltfNodes, meshes: [mesh], skins: [skin],
    animations: [{ name: setName ?? x.setName, samplers, channels }],
    buffers: [{ byteLength: byteLen }], bufferViews: views, accessors,
  };
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4, total = 12 + 8 + jsonBytes.length + jsonPad + 8 + byteLen;
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.length + jsonPad, true); dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20); out.fill(0x20, 20 + jsonBytes.length, 20 + jsonBytes.length + jsonPad);
  let o = 20 + jsonBytes.length + jsonPad;
  dv.setUint32(o, byteLen, true); dv.setUint32(o + 4, 0x004e4942, true); o += 8;
  for (const b of bin) { out.set(b, o); o += b.length; }
  return out;
}
