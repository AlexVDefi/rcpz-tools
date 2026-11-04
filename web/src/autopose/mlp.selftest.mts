// Run: node web/src/autopose/mlp.selftest.mts
import fs from 'node:fs';
import { forward, loadModel, type Manifest } from './mlp.ts';
import { canonOf, fromCanon, predictMasked, toCanon, type P3 } from './apply.ts';

let fails = 0;
const ok = (what: string, pass: boolean, detail = '') => { if (!pass) fails++; console.log(`${pass ? 'ok  ' : 'FAIL'}  ${what}${pass ? '' : `  ${detail}`}`); };

const dir = new URL('./weights/', import.meta.url);
if (!fs.existsSync(new URL('autopose.json', dir))) { console.log('no AutoPose weights on this machine: run tools/autopose/train_torch.py first, nothing tested'); process.exit(0); }
const manifest: Manifest = JSON.parse(fs.readFileSync(new URL('autopose.json', dir), 'utf8'));
const model = await loadModel(manifest, async (f) => { const b = fs.readFileSync(new URL(f, dir)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); });
const probe: Record<string, { in: number[][]; out: number[][] }> = JSON.parse(fs.readFileSync(new URL('./mlp.probe.json', import.meta.url), 'utf8'));

const pr = probe.pairs ?? probe.masked;
ok('the model is the masked kind', model.masked && model.levels.length === 1);
let worst = 0;
pr.in.forEach((x, s) => { const y = forward(model.levels[0], x); pr.out[s].forEach((v, i) => { worst = Math.max(worst, Math.abs(v - y[i])); }); });
ok('the forward pass matches torch', worst <= 1e-4, `off by ${worst}`);

const J = model.joints.length, lead = model.pairs ? J * 3 : 0, x0 = pr.in[0], given: Record<string, P3> = {}, from: Record<string, P3> = {};
const stand: Record<string, P3> = { Bip01_Pelvis: [0.3, 0.525, -0.2], Bip01_L_Thigh: [0.39, 0.525, -0.2], Bip01_R_Thigh: [0.21, 0.525, -0.2], Bip01_L_Calf: [0.39, 0.287, -0.2], Bip01_R_Calf: [0.21, 0.287, -0.2], Bip01_L_Foot: [0.39, 0.08, -0.2], Bip01_R_Foot: [0.21, 0.08, -0.2] };
const c = canonOf(stand)!;
model.joints.forEach((name, i) => {
  if (model.pairs) from[name] = fromCanon(c, [x0[i * 3], x0[i * 3 + 1], x0[i * 3 + 2]]);
  if (x0[lead + J * 3 + i] > 0.5) given[name] = fromCanon(c, [x0[lead + i * 3], x0[lead + i * 3 + 1], x0[lead + i * 3 + 2]]);
});
const pred = predictMasked(model, c, given, from), want = pr.out[0];
const off = Math.max(...model.joints.map((n, i) => { const g = toCanon(c, pred[n]); return Math.hypot(g[0] - want[i * 3], g[1] - want[i * 3 + 1], g[2] - want[i * 3 + 2]); }));
ok('predictMasked works through the canonical frame', off < 1e-4, `${off}`);
const back = fromCanon(c, toCanon(c, [1.1, 0.7, 0.4]));
ok('the canonical frame round-trips', Math.hypot(back[0] - 1.1, back[1] - 0.7, back[2] - 0.4) < 1e-12);

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
