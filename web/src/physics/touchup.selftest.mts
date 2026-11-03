// Run: node web/src/physics/touchup.selftest.mts
import { analyse, type AnalyseOpts } from './analysis.ts';
import { touchup } from './touchup.ts';
import { add, len, qAxisAngle, qRotate, sub, type V3 } from './vec.ts';
import { clip, pose } from './test-body.mts';

let fails = 0;
const ok = (what: string, pass: boolean, detail = '') => { if (!pass) fails++; console.log(`${pass ? 'ok  ' : 'FAIL'}  ${what}${pass ? '' : `  ${detail}`}`); };

const N = 36, A = 10, B = 25, g = 9.81;
const still = analyse(clip(2, () => pose()), { mass: 80 })!;
const mpw = still.metresPerWorld, c0 = still.frames[0].com;
const aopts: AnalyseOpts = { mass: 80, overrides: [{ end: 'lFoot', from: A, to: B, on: false }, { end: 'rFoot', from: A, to: B, on: false }] };
const jump = (axis: V3 | null, turn: number) => clip(N, (t, i) => {
  const u = Math.max(0, Math.min(1, (i - (A - 1)) / (B + 1 - (A - 1))));
  const off: V3 = [0.8 * u / mpw, 0.5 * Math.sin(Math.PI * u) / mpw, 0];
  if (!axis) return pose((p) => add(p, off));
  const q = qAxisAngle(axis, turn * Math.sin(Math.PI * u) ** 2);
  return pose((p) => add(add(qRotate(q, sub(p, c0)), c0), off), q);
});
const same = (a: ReturnType<typeof jump>, b: ReturnType<typeof jump>, i: number) => Object.keys(a[i].pose).every((n) => len(sub(a[i].pose[n].p, b[i].pose[n].p)) < 1e-12);

const raw = jump(null, 0), before = analyse(raw, aopts)!;
ok('the jump has one airborne interval', before.intervals.filter((iv) => iv.kind === 'air').length === 1, before.frames.map((f) => f.kind[0]).join(''));
ok('a sine-shaped jump is not ballistic', before.intervals.find((iv) => iv.kind === 'air')!.accErr > 3);
const hard = touchup(raw, before, aopts, { blend: 0, spin: false });
const fl = hard.flights[0];
ok('no blend: the COM falls at g the whole flight', fl.accErrAfter < 1e-6, `${fl.accErrAfter}`);
ok('support frames are left alone', [0, A - 1, B + 1, N - 1].every((i) => hard.fixes[i] === null && same(hard.frames, raw, i)));
ok('the correction is reported in metres', fl.maxMove > 0.01 && fl.maxMove < 0.5, `${fl.maxMove}`);
const soft = touchup(raw, before, aopts, { blend: 3, spin: false });
const mid = soft.after.frames.slice(A + 4, B - 3).map((f) => len(sub(f.acc, [0, -g, 0])));
ok('blend: ballistic in the middle', Math.max(...mid) < 1e-6, `${Math.max(...mid)}`);
ok('blend: eases in at takeoff', len(soft.fixes[A]!.move) < len(hard.fixes[A]!.move));

for (const [name, axis] of [['somersault', [1, 0, 0]], ['tilted', [0.3, 0.8, 0.5]]] as [string, V3][]) {
  const src = jump(axis, 0.6), b0 = analyse(src, aopts)!;
  const tu = touchup(src, b0, aopts, { blend: 0, spin: true });
  const f = tu.flights[0];
  ok(`${name}: momentum holds in the air`, f.lDriftAfter < 0.15 * f.lDriftBefore, `${f.lDriftBefore.toFixed(2)} -> ${f.lDriftAfter.toFixed(2)}`);
  ok(`${name}: landing pose is untouched`, tu.fixes[B + 1] === null && same(tu.frames, src, B + 1));
  ok(`${name}: the turn it removed matches the one put in`, Math.abs(f.maxTurn - 0.6 * 180 / Math.PI) < 6, `${f.maxTurn.toFixed(1)} deg`);
  ok(`${name}: still ballistic after the turn`, f.accErrAfter < 1e-6, `${f.accErrAfter}`);
}

const again = touchup(raw, before, aopts, { blend: 3 });
ok('deterministic', JSON.stringify(again.fixes) === JSON.stringify(touchup(raw, before, aopts, { blend: 3 }).fixes));
ok('skip leaves an interval alone', touchup(raw, before, aopts, { skip: [A] }).fixes.every((x) => x === null));

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
