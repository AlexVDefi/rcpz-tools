// Run: node web/src/render/carry.selftest.mts
import * as THREE from 'three';
import { changeAt, envelope, isStill, mergeCarry, readCarry, restack, sameCarry, sample, sampleHold, thinHold, weightAt, type CarryOp, type HoldKey } from './carry.ts';

let fails = 0;
const ok = (what: string, v: boolean, got?: unknown) => { if (!v) fails++; console.log(`${v ? 'ok  ' : 'FAIL'}  ${what}${v || got === undefined ? '' : `  got ${JSON.stringify(got)}`}`); };
const near = (a: number, b: number, e = 1e-4) => Math.abs(a - b) < e;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const Q = (deg: number) => new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), deg * Math.PI / 180);
const op = (o: Partial<CarryOp>): CarryOp => ({ bone: 'Bip01_R_Hand', kind: 'limb', d: [sample(0, V(0.1, 0, 0), Q(20))], from: 'A', ...o });

ok('one sample holds through the clip', near(changeAt(op({}), 0.9).p.x, 0.1) && near(changeAt(op({}), 0.9).q.angleTo(Q(20)), 0));
const two = op({ d: [sample(0, V(0, 0, 0), Q(0)), sample(1, V(0.2, 0, 0), Q(40))] });
ok('two samples interpolate', near(changeAt(two, 0.5).p.x, 0.1) && near(changeAt(two, 0.5).q.angleTo(Q(20)), 0, 1e-3));
ok('strength scales the move and the turn', near(changeAt(op({ w: [[0, 0.5], [1, 0.5]] }), 0.3).p.x, 0.05) && near(changeAt(op({ w: [[0, 0.5], [1, 0.5]] }), 0.3).q.angleTo(Q(10)), 0, 1e-3));
ok('strength interpolates between frames', near(weightAt({ w: [[0, 0], [1, 1]] }, 0.25), 0.25));
ok('full strength needs no envelope', envelope([0, 0.5, 1], 0, 0) === null);
const env = envelope([0, 0.25, 0.5, 0.75, 1], 2, 2)!;
ok('an ease starts and ends at nothing and reaches full in between', env[0][1] === 0 && env[4][1] === 0 && env[2][1] === 1, env);
ok('a rest sample reads as still, a moved one does not', isStill(sample(0, V(0, 0, 0), Q(0))) && !isStill(sample(0, V(0.01, 0, 0), Q(0))));
const merged = mergeCarry([op({}), op({ bone: 'Bip01_Spine1', kind: 'joint' })], [op({ from: 'B' })]);
ok('carrying a handle again replaces only that handle', merged.length === 2 && merged.find((o) => o.bone === 'Bip01_R_Hand')!.from === 'B');
ok('survives JSON', sameCarry(readCarry(JSON.parse(JSON.stringify(merged))), merged));
ok('a damaged layer is dropped', readCarry([{ bone: 'x', d: [[0, 1]] }, null, 5]).length === 0);

const key = (tick: number, x: number, deg: number, w = 1): HoldKey => ({ tick, w, pos: V(x, 0, 0), rot: Q(deg) });
const oldBase = [key(0, 0, 0), key(10, 0, 0), key(20, 0, 0)];
const mine = [key(0, 0, 0), key(10, 0.02, 15), key(20, 0, 0, 0)];
const r = restack([key(0, 0.5, 90), key(10, 0.5, 90), key(20, 0.5, 90)], oldBase, mine);
ok('an untouched frame takes the new hold', near(r.keys[0].pos.x, 0.5) && near(r.keys[0].rot.angleTo(Q(90)), 0));
ok('a fixed frame keeps its fix on top of the new hold', near(r.keys[1].pos.x, 0.52) && near(r.keys[1].rot.angleTo(Q(105)), 0, 1e-3));
ok('a hand let go by hand stays let go', r.keys[2].w === 0 && near(r.keys[2].pos.x, 0.5));
ok('says there was something to keep', r.fixed && !restack([key(0, 1, 0)], oldBase, oldBase).fixed);

const ease = (x: number) => x * x * (3 - 2 * x), wOf = (i: number) => (i < 20 ? 1 : i < 28 ? 1 - ease((i - 20) / 8) : i < 40 ? 0 : i < 46 ? ease((i - 40) / 6) : 1);
const smooth = Array.from({ length: 61 }, (_, i) => key(i * 160, 0.12, 15, wOf(i)));
const thin = thinHold(smooth), worstW = Math.max(...smooth.map((k) => Math.abs(sampleHold(thin, k.tick)!.w - k.w)));
ok('a 61 frame grip that lets go and grips again keeps a handful of keys', thin.length <= 8, thin.length);
ok('and its strength plays back within 0.02', worstW <= 0.02, worstW);
const flat = Array.from({ length: 40 }, (_, i) => key(i * 160, 0.3, 10));
ok('a hold that never changes is two keys', thinHold(flat).length === 2, thinHold(flat).length);
const sparseOld = [key(0, 0, 0), key(3200, 0, 0)], myFix = [key(0, 0, 0), key(1600, 0.02, 0), key(3200, 0, 0)];
const moved = restack([key(0, 0.5, 0), key(3200, 0.5, 0)], sparseOld, myFix);
ok('a fix on its own key, between the shared ones, survives a new hold', moved.fixed && Math.abs(sampleHold(moved.keys, 1600)!.pos.x - 0.52) < 1e-6 && Math.abs(sampleHold(moved.keys, 0)!.pos.x - 0.5) < 1e-6);
ok('and stays sparse', moved.keys.length <= 3, moved.keys.length);
const denseOld = smooth.map((k) => ({ ...k, pos: k.pos.clone(), rot: k.rot.clone() }));
ok('an old per-frame hold with no fixes comes back thinned', restack(thin, denseOld, denseOld).keys.length === thin.length);

if (fails) { console.log(`${fails} failed`); process.exit(1); }
console.log('all passed');
