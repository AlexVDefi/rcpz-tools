// Parity check against PLZ's own Lua run on Kahlua (plz-body.oracle.txt). Run: node web/src/body/plz-body.selftest.mts
import fs from 'node:fs';
import { PRESETS, CONTROLS, CONTROL_BY_ID, blank, buildPreset, pack, unpack, naturalise, setControl, controlValue, standingHeight, findBodyCode, matchPreset, isDefault } from './plz-body.ts';

const want = new Map(fs.readFileSync(new URL('./plz-body.oracle.txt', import.meta.url), 'utf8').trim().split(/\r?\n/).map((l) => { const s = l.slice('ORACLE '.length); const i = s.indexOf('='); return [s.slice(0, i), s.slice(i + 1)] as const; }));
const got = new Map<string, string>();
for (const p of PRESETS) {
  const rig = buildPreset(p);
  got.set(`preset.${p.id}`, pack(rig));
  got.set(`height.${p.id}`, standingHeight(rig).toFixed(6));
  got.set(`nat.${p.id}`, pack(naturalise(rig)));
}
let rig = blank();
for (const [id, v] of [['torsoLength', 1.05], ['height', 0.93], ['size', 1.07], ['thighLength', 1.03], ['height', 1.06]] as const) rig = setControl(rig, CONTROL_BY_ID.get(id)!, v);
got.set('seq', pack(rig));
for (const c of CONTROLS) got.set(`cv.${c.id}`, controlValue(rig, c).toFixed(6));
const ex = blank();
ex.overall = 3; ex.bones.head = { x: 4, y: 4, z: 4 }; ex.bones.shoulders = { x: 1.1, y: 2, z: 0.3 }; ex.hipSpacing = 1.9; ex.stature = 1.2;
got.set('extreme', pack(ex));
got.set('extreme.nat', pack(naturalise(ex)));
got.set('rt', pack(unpack('1.020;1.000,1.100/1.050/1.050,1.030,1.000,1.000,1.000,1.000,1.000,1.000,1.000,1.000,1.200;0.0000/0.0000/0.0000;h1.100;s1.040')));

let fails = 0;
const ok = (cond: boolean, msg: string) => { if (!cond) { fails++; console.log('FAIL', msg); } };
for (const [k, v] of want) ok(got.get(k) === v, `${k}: lua ${v} / ts ${got.get(k)}`);
ok(got.size === want.size, `same keys (${got.size} vs ${want.size})`);
for (const p of PRESETS) ok(matchPreset(buildPreset(p))?.id === p.id, `preset ${p.id} matches itself`);
ok(isDefault(blank()) && !isDefault(buildPreset(PRESETS[1])), 'isDefault');
const code = pack(buildPreset(PRESETS[5]));
ok(findBodyCode(`[PLZBoneScale] Tester3 set their body type: ${code}`) === code, 'finds a code in a server log line');
ok(findBodyCode('nothing here') === null, 'no code in plain text');
ok(pack(unpack(code)) === code, 'pack/unpack round trip');
console.log(fails ? `${fails} FAILED` : `ALL ${want.size + PRESETS.length + 5} PASSED`);
process.exit(fails ? 1 : 0);
