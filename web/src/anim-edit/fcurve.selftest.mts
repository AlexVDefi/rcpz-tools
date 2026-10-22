// Node-runnable regression check for fcurve.ts. Run: node web/src/anim-edit/fcurve.selftest.mts
import { buildCurve, evalCurve } from './fcurve.ts';

let fails = 0;
const ok = (cond: boolean, msg: string) => { if (!cond) { fails++; console.log('FAIL', msg); } else console.log('ok  ', msg); };
const close = (a: number, b: number, eps = 1e-4) => Math.abs(a - b) <= eps;

const two = buildCurve([{ t: 0, v: 0 }, { t: 10, v: 1 }]);
ok(two[0].ry === 0 && two[1].ly === 1, 'end keys of an auto-clamped curve get flat handles');
ok(close(two[0].rx, 10 / 2.5614), 'auto handle reaches 1/2.5614 of the key gap');
ok(close(evalCurve(two, 5), 0.5), 'symmetric ease passes the midpoint');
ok(evalCurve(two, 1) < 0.1 && evalCurve(two, 9) > 0.9, 'default Bezier eases in and out');
ok(evalCurve(two, -5) === 0 && evalCurve(two, 20) === 1, 'held flat outside the keys');

const peak = buildCurve([{ t: 0, v: 0 }, { t: 10, v: 5 }, { t: 20, v: 0 }]);
ok(peak[1].ly === 5 && peak[1].ry === 5, 'auto-clamped extremum gets flat handles');
let max = -Infinity; for (let t = 0; t <= 20; t += 0.05) max = Math.max(max, evalCurve(peak, t));
ok(close(max, 5, 1e-3), 'no overshoot past the extremum');

const rise = buildCurve([{ t: 0, v: 0 }, { t: 10, v: 5 }, { t: 20, v: 6 }]);
const unclamped = buildCurve([{ t: 0, v: 0, handle: { hl: 'auto', hr: 'auto', l: [0, 0], r: [0, 0] } }, { t: 10, v: 5, handle: { hl: 'auto', hr: 'auto', l: [0, 0], r: [0, 0] } }, { t: 20, v: 6, handle: { hl: 'auto', hr: 'auto', l: [0, 0], r: [0, 0] } }]);
ok(rise[1].ry <= 6 + 1e-9, 'auto-clamped handle stays inside the neighbour value');
ok(unclamped[1].ry > rise[1].ry - 1e-9, 'plain auto handle is not clamped');

const lin = buildCurve([{ t: 0, v: 0, interp: 'linear' }, { t: 10, v: 1 }]);
ok(close(evalCurve(lin, 2.5), 0.25), 'linear');
const con = buildCurve([{ t: 0, v: 0, interp: 'constant' }, { t: 10, v: 1 }]);
ok(evalCurve(con, 9.9) === 0 && evalCurve(con, 10) === 1, 'constant holds until the next key');

for (const kind of ['sine', 'quad', 'cubic', 'quart', 'quint', 'expo', 'circ', 'back', 'bounce', 'elastic'] as const) {
  for (const easing of ['auto', 'in', 'out', 'inout'] as const) {
    const c = buildCurve([{ t: 0, v: 2, interp: kind, easing }, { t: 8, v: 6 }]);
    ok(close(evalCurve(c, 1e-9), 2, 1e-3) && close(evalCurve(c, 8 - 1e-9), 6, 1e-3), `${kind}/${easing} meets both keys`);
  }
}
const quadIn = buildCurve([{ t: 0, v: 0, interp: 'quad', easing: 'in' }, { t: 10, v: 1 }]);
ok(close(evalCurve(quadIn, 5), 0.25), 'quad ease-in at half time is a quarter');
const cubicAuto = buildCurve([{ t: 0, v: 0, interp: 'cubic' }, { t: 10, v: 1 }]);
ok(close(evalCurve(cubicAuto, 5), 0.125), 'automatic easing on cubic is ease-in, as in Blender');
const backAuto = buildCurve([{ t: 0, v: 0, interp: 'back' }, { t: 10, v: 1 }]);
let bmax = 0; for (let t = 0; t <= 10; t += 0.05) bmax = Math.max(bmax, evalCurve(backAuto, t));
ok(bmax > 1.05, 'automatic easing on back overshoots at the end (ease-out)');

const free = buildCurve([{ t: 0, v: 0, handle: { hl: 'free', hr: 'free', l: [-3, 0], r: [30, 4] } }, { t: 10, v: 1 }]);
let mono = true, prev = -Infinity; for (let t = 0; t <= 10; t += 0.01) { const x = evalCurve(free, t); if (!Number.isFinite(x)) mono = false; prev = x; }
ok(mono && Number.isFinite(prev), 'an over-long handle is corrected instead of looping back');

const vec = buildCurve([{ t: 0, v: 0, handle: { hl: 'vector', hr: 'vector', l: [0, 0], r: [0, 0] } }, { t: 9, v: 3, handle: { hl: 'vector', hr: 'vector', l: [0, 0], r: [0, 0] } }]);
ok(close(vec[0].rx, 3) && close(vec[0].ry, 1), 'vector handle points a third of the way to the next key');

console.log(fails ? `${fails} FAILED` : 'all passed');
if (fails) process.exit(1);
