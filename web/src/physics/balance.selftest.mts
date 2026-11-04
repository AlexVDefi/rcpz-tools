// Run: node web/src/physics/balance.selftest.mts
import { supportFix, type P2 } from './balance.ts';

let fails = 0;
const ok = (what: string, pass: boolean, detail = '') => { if (!pass) fails++; console.log(`${pass ? 'ok  ' : 'FAIL'}  ${what}${pass ? '' : `  ${detail}`}`); };
const near = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9;

const feet: P2[] = [[-0.1, -0.05], [-0.1, 0.12], [0.1, -0.05], [0.1, 0.12]];
ok('over both feet needs nothing', near(supportFix([0, 0], feet, 0.02), [0, 0]));
ok('ahead of the toes moves back to them', near(supportFix([0, 0.3], feet, 0), [0, -0.18]), `${supportFix([0, 0.3], feet, 0)}`);
ok('the margin counts as support', near(supportFix([0, 0.13], feet, 0.02), [0, 0]));
ok('just past the margin moves only to the margin', near(supportFix([0, 0.2], feet, 0.02), [0, -0.06]), `${supportFix([0, 0.2], feet, 0.02)}`);
const one: P2[] = [[0.1, -0.05], [0.1, 0.12]];
ok('one foot: a COM between the feet moves over it', near(supportFix([0, 0.03], one, 0), [0.1, 0]), `${supportFix([0, 0.03], one, 0)}`);
ok('one foot: beside it within the margin is fine', near(supportFix([0.08, 0.03], one, 0.03), [0, 0]));
ok('no support asks nothing', near(supportFix([5, 5], [], 0.1), [0, 0]));

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
