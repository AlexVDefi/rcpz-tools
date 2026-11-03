// Run: node web/src/physics/pair-sim.selftest.mts
import { simulatePair, segmentOfBone, type SimActor, type SimGrip } from './pair-sim.ts';
import { METRES_PER_MODEL_UNIT } from './body-model.ts';
import { add, len, sub, type V3 } from './vec.ts';
import { U, pose } from './test-body.mts';

let fails = 0;
const ok = (what: string, pass: boolean, detail = '') => { if (!pass) fails++; console.log(`${pass ? 'ok  ' : 'FAIL'}  ${what}${pass ? '' : `  ${detail}`}`); };

const mpw = METRES_PER_MODEL_UNIT / U, N = 31, times = Array.from({ length: N }, (_, i) => i / 30);
const m = (x: number) => x / mpw;
const back = (i: number): V3 => [0, 0, -m(0.4) * Math.min(1, i / 20)];
const actor = (at: V3, move: (i: number) => V3, mass: number, hold: number): SimActor =>
  ({ poses: times.map((_, i) => pose((p) => add(add(p, at), move(i)))), mass, hold, muscle: 0.8 });
const handA = pose().Bip01_R_Hand.p;
const bAt: V3 = [0, 0, m(0.35)];
const grip = (w = 1): SimGrip => ({ actor: 0, end: 'rHand', partnerBone: 'Bip01_Spine1', at: times.map(() => handA), w: times.map(() => w) });
const rootMove = (r: ReturnType<typeof simulatePair>, ai: number) => sub(r!.frames[ai][N - 1].lowerTrunk.x, r!.frames[ai][0].lowerTrunk.x).map((v) => v * mpw) as V3;

ok('bones map onto segments', segmentOfBone('Bip01_L_Forearm') === 'lForearm' && segmentOfBone('Bip01_Neck') === 'upperTrunk' && segmentOfBone('Bip01_R_Finger1') === 'rHand' && segmentOfBone('Bip01') === 'lowerTrunk');

const calm = simulatePair([actor([0, 0, 0], () => [0, 0, 0], 80, 0.9), actor(bAt, () => [0, 0, 0], 50, 0.1)], [], { times })!;
ok('no grip: both come back exactly as keyed', calm.drift.every((d) => Math.max(...d) < 1e-9), calm.drift.map((d) => Math.max(...d).toFixed(3)).join(' / '));
const walk = simulatePair([actor([0, 0, 0], back, 80, 0.9), actor(bAt, () => [0, 0, 0], 50, 0.1)], [], { times })!;
ok('no grip: the grabber walks back as keyed', Math.abs(rootMove(walk, 0)[2] + 0.4) < 0.03, `${rootMove(walk, 0)[2].toFixed(3)}`);
ok('no grip: the other one is left alone', len(rootMove(walk, 1)) < 0.03, `${len(rootMove(walk, 1)).toFixed(3)}`);

const pull = simulatePair([actor([0, 0, 0], back, 80, 0.9), actor(bAt, () => [0, 0, 0], 50, 0.1)], [grip()], { times })!;
const dragged = rootMove(pull, 1)[2], kept = rootMove(pull, 0)[2];
ok('a pull drags the held one after the grabber', dragged < -0.15, `${dragged.toFixed(3)} m`);
ok('the grabber still mostly gets its way', kept < -0.3, `${kept.toFixed(3)} m`);
const gap = (k: number) => len(sub(pull.frames[0][k].rHand.x, pull.frames[1][k].upperTrunk.x)) * mpw;
const handGap = Math.abs(gap(N - 1) - gap(0));
ok('the hand stays on the partner', handGap < 0.05, `${handGap.toFixed(3)} m`);

const even = (ma: number, mb: number) => simulatePair([actor([0, 0, 0], back, ma, 0.3), actor(bAt, () => [0, 0, 0], mb, 0.1)], [grip()], { times })!;
const lightB = even(80, 50), heavyB = even(50, 80);
ok('a lighter partner is yanked further', rootMove(lightB, 1)[2] < rootMove(heavyB, 1)[2] - 0.02, `${rootMove(lightB, 1)[2].toFixed(3)} vs ${rootMove(heavyB, 1)[2].toFixed(3)}`);
ok('a heavier partner holds the grabber back more', rootMove(heavyB, 0)[2] > rootMove(lightB, 0)[2] + 0.02, `${rootMove(heavyB, 0)[2].toFixed(3)} vs ${rootMove(lightB, 0)[2].toFixed(3)}`);

const off = simulatePair([actor([0, 0, 0], back, 80, 0.9), actor(bAt, () => [0, 0, 0], 50, 0.1)], [grip(0)], { times })!;
ok('a released grip does nothing', len(rootMove(off, 1)) < 0.03);
const run = () => JSON.stringify(simulatePair([actor([0, 0, 0], back, 80, 0.9), actor(bAt, () => [0, 0, 0], 50, 0.1)], [grip()], { times })!.frames[1][N - 1]);
ok('deterministic', run() === run());

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
