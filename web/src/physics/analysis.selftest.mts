// Run: node web/src/physics/analysis.selftest.mts
import { blank } from '../body/plz-body.ts';
import { DEFAULT_MASS_KG, SEGMENTS, massOf, unitOf } from './body-model.ts';
import { analyse } from './analysis.ts';
import { add, len, qAxisAngle, qConj, qMul, qRotate, scale, sub, type V3 } from './vec.ts';
import { U, clip, pose } from './test-body.mts';

let fails = 0;
const ok = (what: string, pass: boolean, detail = '') => { if (!pass) fails++; console.log(`${pass ? 'ok  ' : 'FAIL'}  ${what}${pass ? '' : `  ${detail}`}`); };
const near = (what: string, want: number, got: number, tol: number) => ok(what, Math.abs(want - got) <= tol, `want ${want} got ${got}`);

near('mass shares add to one', 1, SEGMENTS.reduce((a, s) => a + s.mass, 0), 1e-9);
near('default body weighs the default', DEFAULT_MASS_KG, massOf(blank()), 1e-9);
ok('a bigger body weighs more', massOf({ ...blank(), overall: 1.1 }) > massOf(blank()) * 1.3);
near('unit comes from the legs', U, unitOf(pose())!, 1e-9);

const still = analyse(clip(30, () => pose()), { mass: 80 })!;
ok('standing: every frame is strong support', still.frames.every((f) => f.kind === 'strong'));
near('standing: no momentum', 0, Math.max(...still.frames.map((f) => len(f.L))), 1e-9);
const comH = still.frames[0].com[1] * still.metresPerWorld;
ok('standing: COM sits near the hips', comH > 0.85 && comH < 1.1, `${comH}`);
near('standing: mass is the total', 80, still.mass, 1e-9);
const soles = still.frames[0].ends.filter((e) => e.id.endsWith('Foot')).map((e) => e.h);
ok('standing: the soles touch the floor', soles.length === 2 && soles.every((h) => Math.abs(h) < 0.03), `${soles}`);

const slide = 1.4 / still.metresPerWorld;
const treadmill = clip(20, (t) => pose((p) => add(p, [0, 0, -slide * t])));
const inPlace = analyse(treadmill.map((f, i) => ({ ...f, shift: [0, 0, slide * i / 30] as V3 })), { mass: 80 })!;
ok('root motion: a foot planted against the travel is support', inPlace.frames.every((f) => f.kind === 'strong'));
near('root motion: the body is not moving', 0, len(inPlace.frames[10].vel), 1e-9);
near('root motion: COM is reported where the pose draws it', -slide * 10 / 30, inPlace.frames[10].com[2] - still.frames[0].com[2], 1e-9);
ok('without root motion the same feet slide', analyse(treadmill, { mass: 80 })!.frames.every((f) => f.kind !== 'strong'));

const g = 9.81, lift = 0.5 / still.metresPerWorld, vx = 1.2, vy = 1.5;
const fall = analyse(clip(12, (t) => pose((p) => add(p, [vx * t / still.metresPerWorld, lift + (vy * t - g * t * t / 2) / still.metresPerWorld, 0]))), { mass: 80 })!;
ok('flight: every frame is airborne', fall.frames.every((f) => f.kind === 'air'), fall.frames.map((f) => f.kind[0]).join(''));
near('flight: COM falls at g', -g, fall.frames[8].acc[1], 1e-6);
near('flight: horizontal speed holds', vx, fall.frames[8].vel[0], 1e-6);
near('flight: interval reads no extra force', 0, fall.intervals[0].accErr, 1e-6);

const c0 = still.frames[0].com, up = 0.6 / still.metresPerWorld;
for (const [name, axis, w] of [['twist', [0, 1, 0], 3], ['somersault', [1, 0, 0], 4], ['tilted', [0.3, 0.8, 0.5], 5]] as [string, V3, number][]) {
  const spin = analyse(clip(20, (t) => {
    const q = qAxisAngle(axis, w * t);
    return pose((p) => add(add(qRotate(q, sub(p, c0)), c0), [0, up, 0]), qMul(q, [0, 0, 0, 1]));
  }), { mass: 80 })!;
  const L = spin.frames.map((f, i) => qRotate(qConj(qAxisAngle(axis, w * i / 30)), f.L)), ref = L[1];
  const drift = Math.max(...L.slice(1, -1).map((l) => len(sub(l, ref)))) / len(ref);
  ok(`${name}: momentum holds in the body frame within 1%`, drift < 0.01, `${(drift * 100).toFixed(3)}%`);
  if (name === 'somersault') {
    const wd = Math.max(...spin.frames.slice(1, -1).map((f) => len(sub(f.L, spin.frames[1].L)))) / len(spin.frames[1].L);
    ok('somersault, a principal axis: world momentum holds within 1%', wd < 0.01, `${(wd * 100).toFixed(3)}%`);
  }
  const om = spin.frames[10].omega, want = scale(axis, w / len(axis));
  ok(`${name}: body spin reads back`, len(sub(om, want)) / w < 0.01, `${om.map((x) => x.toFixed(3))}`);
}

const off = analyse(clip(30, () => pose()), { mass: 80, overrides: [{ end: 'lFoot', from: 5, to: 10, on: false }, { end: 'rFoot', from: 5, to: 10, on: false }] })!;
ok('forced off: those frames lose support', off.frames.slice(5, 11).every((f) => f.kind === 'air') && off.frames[4].kind === 'strong' && off.frames[11].kind === 'strong');
ok('forced off: one airborne interval', off.intervals.length === 3 && off.intervals[1].kind === 'air' && off.intervals[1].from === 5 && off.intervals[1].to === 10);
const blip = analyse(clip(30, () => pose()), { mass: 80, overrides: [{ end: 'lFoot', from: 7, to: 7, on: false }, { end: 'rFoot', from: 7, to: 7, on: false }] })!;
ok('a one-frame hop is weak, not airborne', blip.frames[7].kind === 'weak');
const hand = analyse(clip(10, () => pose()), { mass: 80, overrides: [{ end: 'rHand', from: 0, to: 9, on: true }] })!;
const handY = still.frames[0].ends.find((e) => e.id === 'rHand')!.p[1];
const ledge = analyse(clip(10, () => pose()), { mass: 80, groundAt: (p) => (p[0] < 0 ? handY - 0.01 / still.metresPerWorld : null) })!;
ok('a still hand resting on a ledge is support', ledge.frames.every((f) => f.ends.find((e) => e.id === 'rHand')!.fulcrum && !f.ends.find((e) => e.id === 'lHand')!.fulcrum));
ok('forced on: the hand counts', hand.frames.every((f) => f.ends.find((e) => e.id === 'rHand')!.fulcrum));

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
