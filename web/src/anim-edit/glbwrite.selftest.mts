// Run: node web/src/anim-edit/glbwrite.selftest.mts [clip.x ...]
import fs from 'node:fs';
import { parseXClip, xClipToGlb } from './glbwrite.ts';

type Q = [number, number, number, number]; // x, y, z, w as lwjgl Quaternion
const mul = (l: Q, r: Q): Q => [
  l[0] * r[3] + l[3] * r[0] + l[1] * r[2] - l[2] * r[1],
  l[1] * r[3] + l[3] * r[1] + l[2] * r[0] - l[0] * r[2],
  l[2] * r[3] + l[3] * r[2] + l[0] * r[1] - l[1] * r[0],
  l[3] * r[3] - l[0] * r[0] - l[1] * r[1] - l[2] * r[2],
];
const inv = (q: Q): Q => [-q[0], -q[1], -q[2], q[3]];
const rot = (q: Q, v: number[]) => { const r = mul(mul(q, [v[0], v[1], v[2], 0]), inv(q)); return [r[0], r[1], r[2]]; };
const M: Q = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2]; // FileTask_LoadAnimation: axis-angle (1, 0, 0, -pi/2)
const MI = inv(M);

function readGlb(bytes: Uint8Array) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jl = dv.getUint32(12, true), json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jl)));
  const binStart = 20 + jl + 8;
  const acc = (i: number) => {
    const a = json.accessors[i], v = json.bufferViews[a.bufferView], n = { SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 }[a.type as string]!;
    const off = binStart + (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
    if (a.componentType === 5126) return new Float32Array(bytes.slice(off, off + a.count * n * 4).buffer);
    return a.componentType === 5121 ? bytes.slice(off, off + a.count * n) : new Uint16Array(bytes.slice(off, off + a.count * n * 2).buffer);
  };
  return { json, acc };
}

let fails = 0;
const check = (name: string, ok: boolean, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) fails++; };

const game = 'D:/Games/Steam/steamapps/common/ProjectZomboid/media/anims_X/Bob/';
const files = process.argv.slice(2).length ? process.argv.slice(2) : ['Bob_Idle.x', 'Bob_Walk.x', 'Bob_IdleToRun.x', 'Bob_Attack2HCrit.x'].map((f) => game + f).filter((f) => fs.existsSync(f));
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8');
  const x = parseXClip(text), glb = xClipToGlb(text);
  const { json, acc } = readGlb(glb);
  const tag = file.split(/[\\/]/).pop();
  check(`${tag}: Dummy01 node, a skinned mesh, one animation named ${x.setName}`, json.nodes.some((n: { name: string }) => n.name === 'Dummy01') && json.meshes.length === 1 && json.skins[0].joints.length >= 30 && json.animations.length === 1 && json.animations[0].name === x.setName);
  const w = acc(json.meshes[0].primitives[0].attributes.WEIGHTS_0) as Float32Array, j = acc(json.meshes[0].primitives[0].attributes.JOINTS_0);
  const weighted = new Set<number>(); for (let i = 0; i < w.length; i += 4) if (w[i] > 0) weighted.add(j[i]);
  check(`${tag}: every joint carries skin weight`, weighted.size === json.skins[0].joints.length);

  // Body skeleton as the game builds it: frames under Dummy01 keep their parent, other top-level frames hang off bone 0.
  const frames = x.frames.filter((f) => !f.mesh), byName = new Map(frames.map((f) => [f.name, f]));
  const parentOf = (n: string) => { if (n === 'Dummy01') return null; const f = byName.get(n)!, p = f.parent >= 0 ? x.frames[f.parent].name : null; return p && byName.has(p) ? p : 'Dummy01'; };
  const keyed = new Set<string>(json.animations[0].channels.map((c: { target: { node: number } }) => json.nodes[c.target.node].name));
  let worstR = 0, worstT = 0, worstS = 0, keys = 0, whoR = '', whoT = '';
  for (const c of json.animations[0].channels) {
    const node = json.nodes[c.target.node].name as string, s = json.animations[0].samplers[c.sampler];
    const times = acc(s.input) as Float32Array, vals = acc(s.output) as Float32Array, src = x.nodes.get(node)!;
    const p = parentOf(node), adjusted = p === 'Dummy01' || (!!p && keyed.has(p));
    for (let k = 0; k < times.length; k++) {
      keys++;
      if (c.target.path === 'rotation') {
        let r: Q = [-vals[k * 4], -vals[k * 4 + 1], vals[k * 4 + 2], vals[k * 4 + 3]]; // MAKE_LEFT_HANDED
        if (adjusted) r = mul(MI, r);
        r = mul(r, M);
        const f = src.r!.vals[k], fn = Math.hypot(...f), want: Q = [-f[1] / fn, -f[2] / fn, -f[3] / fn, f[0] / fn];
        const d = 1 - Math.abs(r[0] * want[0] + r[1] * want[1] + r[2] * want[2] + r[3] * want[3]);
        if (d > worstR) { worstR = d; whoR = `${node}@${src.r!.ticks[k]}`; }
        if (Math.abs(times[k] * x.tps - src.r!.ticks[k]) > 0.5) check(`${tag}: ${node} key time`, false);
      } else if (c.target.path === 'translation') {
        let t = [vals[k * 3] * 0.01, vals[k * 3 + 1] * 0.01, -vals[k * 3 + 2] * 0.01];
        if (adjusted && !node.startsWith('Translation_Data')) t = rot(MI, t);
        const f = src.t!.vals[k], d = Math.hypot(t[0] - f[0], t[1] - f[1], t[2] - f[2]);
        if (d > worstT) { worstT = d; whoT = `${node}@${src.t!.ticks[k]}`; }
      } else {
        const f = src.s!.vals[k]; worstS = Math.max(worstS, Math.abs(vals[k * 3] - f[0]), Math.abs(vals[k * 3 + 1] - f[1]), Math.abs(vals[k * 3 + 2] - f[2]));
      }
    }
  }
  check(`${tag}: game import of the glb gives the .x rotations`, worstR < 1e-6, `(1-|dot| ${worstR.toExponential(1)} ${whoR}, ${keys} keys)`);
  check(`${tag}: game import of the glb gives the .x positions`, worstT < 1e-5, `(${worstT.toExponential(1)} ${whoT})`);
  check(`${tag}: scales pass through`, worstS < 1e-6);
  check(`${tag}: every .x track is in the glb`, [...x.nodes].every(([n, k]) => !(k.r || k.t || k.s) || keyed.has(n)));
}
if (!files.length) check('found clips to test', false);
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
