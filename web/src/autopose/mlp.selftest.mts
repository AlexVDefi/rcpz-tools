// Run: node web/src/autopose/mlp.selftest.mts
import fs from 'node:fs';
import { forward, loadModel, pickLevel, type Manifest } from './mlp.ts';
import { canonOf, fromCanon, predict, toCanon, type P3 } from './apply.ts';

let fails = 0;
const ok = (what: string, pass: boolean, detail = '') => { if (!pass) fails++; console.log(`${pass ? 'ok  ' : 'FAIL'}  ${what}${pass ? '' : `  ${detail}`}`); };

const dir = new URL('./weights/', import.meta.url);
if (!fs.existsSync(new URL('autopose.json', dir))) { console.log('no AutoPose weights on this machine: run tools/autopose/train.py first, nothing tested'); process.exit(0); }
const manifest: Manifest = JSON.parse(fs.readFileSync(new URL('autopose.json', dir), 'utf8'));
const model = await loadModel(manifest, async (f) => { const b = fs.readFileSync(new URL(f, dir)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); });
const probe: Record<string, { in: number[][]; out: number[][] }> = JSON.parse(fs.readFileSync(new URL('./mlp.probe.json', import.meta.url), 'utf8'));

Object.keys(manifest.levels).forEach((name, li) => {
  let worst = 0;
  probe[name].in.forEach((x, s) => { const y = forward(model.levels[li], x); probe[name].out[s].forEach((v, i) => { worst = Math.max(worst, Math.abs(v - y[i])); }); });
  ok(`${name}: the forward pass matches numpy`, worst <= 1e-5, `off by ${worst}`);
});
ok('every level reaches its inputs to every joint', model.levels.every((l) => l.layers[l.layers.length - 1][1] === model.joints.length * 3));
ok('a full pin set picks the deepest level', pickLevel(model, new Set(model.joints)) === model.levels[model.levels.length - 1]);
ok('the six main points pick the first', pickLevel(model, new Set(model.levels[0].inputs)) === model.levels[0]);
ok('missing a main point picks none', pickLevel(model, new Set(model.levels[0].inputs.slice(1))) === null);

const stand: Record<string, P3> = { Bip01_Pelvis: [0.3, 0.525, -0.2], Bip01_L_Thigh: [0.39, 0.525, -0.2], Bip01_R_Thigh: [0.21, 0.525, -0.2], Bip01_L_Calf: [0.39, 0.287, -0.2], Bip01_R_Calf: [0.21, 0.287, -0.2], Bip01_L_Foot: [0.39, 0.08, -0.2], Bip01_R_Foot: [0.21, 0.08, -0.2] };
const c = canonOf(stand)!;
const back = fromCanon(c, toCanon(c, [1.1, 0.7, 0.4]));
ok('the canonical frame round-trips', Math.hypot(back[0] - 1.1, back[1] - 0.7, back[2] - 0.4) < 1e-12);
const r = toCanon(c, stand.Bip01_R_Thigh);
ok('the right hip lands on +X', r[0] > 0 && Math.abs(r[2]) < 1e-12 && Math.abs(r[1]) < 1e-12, `${r}`);
const k = probe.l1.in[0], pinned: Record<string, P3> = {};
model.levels[0].inputs.forEach((j, i) => { pinned[j] = fromCanon(c, [k[i * 3], k[i * 3 + 1], k[i * 3 + 2]]); });
const pred = predict(model, model.levels[0], c, pinned)!;
const want = probe.l1.out[0], idx = model.joints.indexOf('Bip01_Head'), got = toCanon(c, pred.Bip01_Head);
ok('predict works through the canonical frame', Math.hypot(got[0] - want[idx * 3], got[1] - want[idx * 3 + 1], got[2] - want[idx * 3 + 2]) < 1e-5);

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
