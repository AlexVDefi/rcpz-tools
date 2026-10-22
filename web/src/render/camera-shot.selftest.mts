// Run: node web/src/render/camera-shot.selftest.mts
import { orbitToAngles, anglesToOrbit, shotPosition, aimFrom, fovForLens, lensForFov, dollyFor, lensDisk, pixelJitter, blurRadiusPx, samplesForBlur, cleanShot, wrapDeg } from './camera-shot.ts';

let fails = 0;
const ok = (what: string, pass: boolean, detail = '') => { if (!pass) fails++; console.log(`${pass ? 'ok  ' : 'FAIL'}  ${what}${pass ? '' : `  ${detail}`}`); };
const near = (what: string, want: number, got: number, tol = 1e-6) => ok(what, Math.abs(want - got) <= tol, `want ${want} got ${got}`);

near('the front view is yaw 0', 0, orbitToAngles(Math.PI / 2, Math.PI / 2).yaw);
near('eye level is pitch 0', 0, orbitToAngles(Math.PI / 2, Math.PI / 2).pitch);
near('18 degrees down round trips', 18, orbitToAngles(0, anglesToOrbit(0, 18).phi).pitch);
near('yaw round trips through the orbit angle', -135, orbitToAngles(anglesToOrbit(-135, 0).theta, 1).yaw);
near('yaw wraps', -170, wrapDeg(190));
near('180 stays 180', 180, wrapDeg(-180));

const front = shotPosition({ target: [1, 2, 3], distance: 10, yaw: 0, pitch: 0 });
ok('yaw 0 puts the camera on +Z of the target', Math.abs(front[0] - 1) < 1e-9 && Math.abs(front[1] - 2) < 1e-9 && Math.abs(front[2] - 13) < 1e-9, JSON.stringify(front));
const right = shotPosition({ target: [0, 0, 0], distance: 10, yaw: 90, pitch: 0 });
ok('yaw 90 puts the camera on +X', Math.abs(right[0] - 10) < 1e-9 && Math.abs(right[2]) < 1e-9, JSON.stringify(right));
near('pitch 30 lifts the camera by half the distance', 5, shotPosition({ target: [0, 0, 0], distance: 10, yaw: 40, pitch: 30 })[1]);

const shot = { target: [0.4, 1.1, -2] as [number, number, number], distance: 7.5, yaw: -62, pitch: 23 };
const back = aimFrom(shotPosition(shot), shot.target);
near('a position gives back its distance', shot.distance, back.distance);
near('a position gives back its yaw', shot.yaw, back.yaw);
near('a position gives back its pitch', shot.pitch, back.pitch);
near('a camera on its target does not divide by zero', 0, aimFrom([1, 1, 1], [1, 1, 1]).yaw);

near('35 mm sees 53.13 degrees across a wide frame', 53.130102, 2 * Math.atan(Math.tan(fovForLens(35, 3) * Math.PI / 360) * 3) * 180 / Math.PI, 1e-5);
near('35 mm sees 53.13 degrees up a tall frame', 53.130102, fovForLens(35, 0.5), 1e-5);
near('a lens round trips through its field of view', 85, lensForFov(fovForLens(85, 1.78), 1.78));
const d2 = dollyFor(4, fovForLens(35, 2), fovForLens(70, 2));
near('twice the focal length doubles the distance for the same framing', 8, d2);

ok('lens sample 0 is the centre', lensDisk(0)[0] === 0 && lensDisk(0)[1] === 0);
ok('pixel jitter 0 is the pixel centre', pixelJitter(0)[0] === 0 && pixelJitter(0)[1] === 0);
let outside = 0, sx = 0, sy = 0, rr = 0;
const N = 256, quad = [0, 0, 0, 0];
for (let i = 0; i < N; i++) {
  const [x, y] = lensDisk(i);
  if (Math.hypot(x, y) > 1 + 1e-9) outside++;
  sx += x; sy += y; rr += x * x + y * y;
  quad[(x >= 0 ? 0 : 1) + (y >= 0 ? 0 : 2)]++;
}
ok('every lens sample is on the disk', outside === 0, `${outside} outside`);
ok('the lens samples are centred', Math.abs(sx / N) < 0.03 && Math.abs(sy / N) < 0.03, `${sx / N}, ${sy / N}`);
near('the lens samples fill the disk evenly', 0.5, rr / N, 0.03);
ok('each quadrant gets its share', quad.every((q) => Math.abs(q - N / 4) <= 6), JSON.stringify(quad));
let early = 0;
for (let i = 0; i < 16; i++) { const [x, y] = lensDisk(i); early += x * x + y * y; }
near('a short prefix already covers the disk', 0.5, early / 16, 0.12);
let jmax = 0;
for (let i = 0; i < 64; i++) { const [x, y] = pixelJitter(i); jmax = Math.max(jmax, Math.abs(x), Math.abs(y)); }
ok('pixel jitter stays inside the pixel', jmax <= 0.5, String(jmax));

near('a point on the focus plane is sharp', 0, blurRadiusPx(0.02, 10, 10, 2, 4000));
ok('blur grows away from the focus plane', blurRadiusPx(0.02, 10, 20, 2, 4000) > blurRadiusPx(0.02, 10, 12, 2, 4000));
near('blur is linear in the aperture', 2 * blurRadiusPx(0.02, 10, 20, 2, 4000), blurRadiusPx(0.04, 10, 20, 2, 4000));
near('behind the camera counts as no blur', 0, blurRadiusPx(0.02, 10, -1, 2, 4000));
ok('more blur asks for more samples', samplesForBlur(20, 400) > samplesForBlur(8, 400));
near('samples stop at the cap', 400, samplesForBlur(200, 400));
near('a low cap wins over the floor', 12, samplesForBlur(0, 12));

ok('a v2 scene without a camera reads as none', cleanShot(undefined) === null);
ok('a half-written camera is rejected', cleanShot({ target: [0, 1], distance: 3, yaw: 0, pitch: 0 }) === null);
const c = cleanShot({ target: [0, 1, 0], distance: 9999, yaw: 370, pitch: 120, roll: 5, lens: 2, fstop: 0, focus: -3, focusActor: 7 });
ok('out of range values are pulled back in', !!c && c.distance === 400 && c.yaw === 10 && c.pitch === 87 && c.lens === 10 && c.fstop === null && c.focus === null && c.focusActor === null, JSON.stringify(c));

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
