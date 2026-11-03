// Run: node web/src/physics/xpbd.selftest.mts
import { makeBody, step, linearMomentum, angularMomentum, pointOf, type Body, type Constraint, type World } from './xpbd.ts';
import { len, m3Inv, qAxisAngle, qLog, qMul, qConj, sub, type M3, type V3 } from './vec.ts';

let fails = 0;
const ok = (what: string, pass: boolean, detail = '') => { if (!pass) fails++; console.log(`${pass ? 'ok  ' : 'FAIL'}  ${what}${pass ? '' : `  ${detail}`}`); };

const box = (m: number, a: number, b: number, c: number): M3 => [m * (b * b + c * c) / 12, 0, 0, 0, m * (a * a + c * c) / 12, 0, 0, 0, m * (a * a + b * b) / 12];
const body = (x: V3, m: number, I: M3 = box(m, 0.3, 0.5, 0.2)) => makeBody(x, [0, 0, 0, 1], m, I, m3Inv(I)!);
const run = (w: World, cons: Constraint[], secs: number, sub = 20, fps = 30) => { const h = 1 / fps / sub; for (let i = 0; i < Math.round(secs * fps * sub); i++) step(w, cons, h); };

const fall = { bodies: [body([0, 10, 0], 5)], gravity: [0, -9.81, 0] as V3 };
run(fall, [], 1);
ok('free fall drops g/2 in a second', Math.abs((10 - fall.bodies[0].x[1]) - 9.81 / 2) < 0.05, `${10 - fall.bodies[0].x[1]}`);

const spinner = body([0, 0, 0], 8, box(8, 0.2, 0.6, 1.0));
spinner.w = [2, 1.5, 0.5];
const spin = { bodies: [spinner], gravity: [0, 0, 0] as V3 };
const L0 = angularMomentum(spin.bodies, [0, 0, 0]);
run(spin, [], 2, 40);
const L1 = angularMomentum(spin.bodies, [0, 0, 0]);
ok('a free tumbling body keeps its momentum within 1%', len(sub(L1, L0)) / len(L0) < 0.01, `${(100 * len(sub(L1, L0)) / len(L0)).toFixed(2)}%`);

const heavy = body([0, 0, 0], 80), light = body([1, 0, 0], 50);
const pair = { bodies: [heavy, light], gravity: [0, 0, 0] as V3 };
run(pair, [{ kind: 'attach', a: 0, ra: [0, 0, 0], b: 1, rb: [0, 0, 0], compliance: 0 }], 2);
ok('a pull meets in the middle of mass', Math.abs(light.x[0] - heavy.x[0]) < 0.01, `gap ${light.x[0] - heavy.x[0]}`);
ok('the light body moves 1.6x as far', Math.abs((1 - light.x[0]) / heavy.x[0] - 1.6) < 0.01, `${((1 - light.x[0]) / heavy.x[0]).toFixed(3)}`);
ok('no momentum appears from nowhere', len(linearMomentum(pair.bodies)) < 1e-6, `${len(linearMomentum(pair.bodies))}`);

const turner = body([0, 0, 0], 3), want = qAxisAngle([0.2, 1, 0.4], 1.2);
const tw = { bodies: [turner], gravity: [0, 0, 0] as V3 };
run(tw, [{ kind: 'turn', a: null, b: 0, target: want, compliance: 1e-4 }], 2);
ok('a turn drive settles on its target', len(qLog(qMul(turner.q, qConj(want)))) < 0.01, `${len(qLog(qMul(turner.q, qConj(want))))}`);
const p0 = body([0, 0, 0], 3), c0 = body([0, 0, 0.5], 1), rel = qAxisAngle([1, 0, 0], 0.7);
const chain = { bodies: [p0, c0], gravity: [0, 0, 0] as V3 };
run(chain, [{ kind: 'attach', a: 0, ra: [0, 0, 0.25], b: 1, rb: [0, 0, -0.25], compliance: 0 }, { kind: 'turn', a: 0, b: 1, target: rel, compliance: 1e-5 }], 2);
ok('a joint drive bends the child relative to its parent', len(qLog(qMul(c0.q, qConj(qMul(p0.q, rel))))) < 0.02);
ok('the joint stays together', len(sub(pointOf(p0, [0, 0, 0.25]), pointOf(c0, [0, 0, -0.25]))) < 1e-3);

const drop = body([0, 1, 0], 4);
const fl = { bodies: [drop], gravity: [0, -9.81, 0] as V3 };
const feet: Constraint[] = [[-0.15, -0.25, -0.1], [0.15, -0.25, -0.1], [-0.15, -0.25, 0.1], [0.15, -0.25, 0.1]].map((r) => ({ kind: 'floor', b: 0, r: r as V3, y: 0, friction: 1 }));
run(fl, feet, 2);
ok('a dropped body comes to rest on the floor', Math.abs(drop.x[1] - 0.25) < 0.01 && len(drop.v) < 0.05, `y ${drop.x[1].toFixed(3)} v ${len(drop.v).toFixed(3)}`);
const slide: Body = body([0, 0.25, 0], 4);
slide.v = [2, 0, 0];
const sw = { bodies: [slide], gravity: [0, -9.81, 0] as V3 };
run(sw, feet.map((c) => ({ ...c, friction: 0.6 })), 2);
const slid = slide.x[0];
ok('friction stops a sliding body', len(slide.v) < 0.05 && slid > 0.05 && slid < 1.5, `slid ${slid.toFixed(3)} v ${len(slide.v).toFixed(3)}`);
const ice: Body = body([0, 0.25, 0], 4);
ice.v = [2, 0, 0];
run({ bodies: [ice], gravity: [0, -9.81, 0] }, feet.map((c) => ({ ...c, friction: 0 })), 1);
ok('no friction, no stopping', Math.abs(ice.x[0] - 2) < 0.05, `${ice.x[0]}`);

const det = () => { const a = body([0, 1, 0], 4); a.w = [1, 2, 3]; const w = { bodies: [a], gravity: [0, -9.81, 0] as V3 }; run(w, feet, 1); return JSON.stringify(a); };
ok('deterministic', det() === det());

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
