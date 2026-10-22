// Run: node web/src/crowd/crowd.selftest.mts
import { parseCrowdFile, layoutCrowd, pickPoses, pickPosesFor, pickOutfit, coverage, rng, seedOf, DEFAULT_LAYOUT, type Garment } from './crowd.ts';
import { wordMatcher } from '../search.ts';

let fails = 0;
const eq = (what: string, want: unknown, got: unknown) => {
  const ok = JSON.stringify(want) === JSON.stringify(got);
  if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${what}${ok ? '' : `  want ${JSON.stringify(want)} got ${JSON.stringify(got)}`}`);
};

const ann = 'ann_lee\t31\tPZSS1;u=ann_lee;n=Ann Lee;g=f;st=2;h=Bob,10,20,30;c=Base.Tshirt,Tshirt,200,10,5,1,0.25;ph=Base.AssaultRifle,M16;a=Belt Left,Base.HuntingKnife,HuntingKnife';
const bob = 'PZSS1;u=bob;n=Bob;g=m;st=0;ph=Base.Torch,Torch;sh=Base.Pan,Pan,200,100,50';
const file = [ann, '', 'garbage line', bob, 'x\t1\tPZSS1;n=broken'].join('\r\n');
const { entries, skipped } = parseCrowdFile(file);
eq('two looks read, the incomplete one skipped', [2, 1], [entries.length, skipped]);
eq('account and score come from the leading columns', ['ann_lee', 31], [entries[0].account, entries[0].score]);
eq('a bare code falls back to its u field', ['bob', null], [entries[1].account, entries[1].score]);
eq('hands decode with their side and colour', [{ fullType: 'Base.Torch', model: 'Torch', hand: 'right', tint: null }, { fullType: 'Base.Pan', model: 'Pan', hand: 'left', tint: [200, 100, 50] }], entries[1].look.held);
eq('attached gear decodes', [{ location: 'Belt Left', fullType: 'Base.HuntingKnife', model: 'HuntingKnife', tint: null }], entries[0].look.attached);

const slots = layoutCrowd(100, DEFAULT_LAYOUT, rng(seedOf('plz')));
eq('one slot per person', 100, slots.length);
eq('eight rows', 8, new Set(slots.map((s) => s.row)).size);
eq('rank 1 stands in the front row', 0, slots[0].row);
eq('front row is nearest the camera', true, slots.filter((s) => s.row === 0).every((s) => s.pos[2] > Math.max(...slots.filter((x) => x.row === 7).map((x) => x.pos[2]))));
eq('rank 1 is near the centre', true, Math.abs(slots[0].pos[0]) < DEFAULT_LAYOUT.spacing);
eq('rows are staggered', true, Math.abs(slots.filter((s) => s.row === 1).map((s) => s.pos[0]).sort((a, b) => a - b)[0] % DEFAULT_LAYOUT.spacing) > 0.05);
eq('the same seed rebuilds the same photo', JSON.stringify(slots), JSON.stringify(layoutCrowd(100, DEFAULT_LAYOUT, rng(seedOf('plz')))));
eq('a different seed moves people', false, JSON.stringify(slots) === JSON.stringify(layoutCrowd(100, DEFAULT_LAYOUT, rng(seedOf('plz2')))));
eq('fewer people than rows still lays out', 3, layoutCrowd(3, DEFAULT_LAYOUT, rng(1)).length);

const at = (l: Partial<typeof DEFAULT_LAYOUT>) => layoutCrowd(100, { ...DEFAULT_LAYOUT, jitter: 0, turnDeg: 0, ...l }, rng(seedOf('plz')));
const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
const flat = at({});
const turned = at({ yawDeg: 90 });
eq('turning the formation 90 degrees swaps its axes', true, flat.every((s, i) => near(turned[i].pos[0], s.pos[2]) && near(turned[i].pos[2], -s.pos[0])));
eq('and turns everyone with it', true, flat.every((s, i) => near(turned[i].facing, s.facing + Math.PI / 2)));
const curved = at({ curve: 1 });
const edge = flat.filter((s) => s.row === 0).reduce((m, s) => (Math.abs(s.pos[0]) > Math.abs(m.pos[0]) ? s : m));
const edgeCurved = curved[flat.indexOf(edge)];
eq('a curve pulls the row ends back', true, edgeCurved.pos[2] < edge.pos[2] - 0.3);
eq('but leaves the middle of the front row in place', true, near(curved[0].pos[2], flat[0].pos[2]) || Math.abs(curved[0].pos[2] - flat[0].pos[2]) < 0.05);
eq('face camera 0 has everyone look straight ahead', true, at({ faceCamera: 0 }).every((s) => near(s.facing, 0)));
eq('moving the crowd shifts everyone equally', true, at({ offsetX: 2, offsetZ: -1 }).every((s, i) => near(s.pos[0], flat[i].pos[0] + 2) && near(s.pos[2], flat[i].pos[2] - 1)));
const a1 = layoutCrowd(100, DEFAULT_LAYOUT, rng(5)), a2 = layoutCrowd(100, { ...DEFAULT_LAYOUT, curve: 0.6, faceCamera: 1, yawDeg: 0 }, rng(5));
eq('a slider never changes who stands in which row', true, a1.every((s, i) => s.row === a2[i].row));

const poses = pickPoses(entries.concat([{ account: 'c', score: null, look: { ok: true, warnings: [] } }]), [{ name: 'aim', armed: true }, { name: 'wave', armed: false }], rng(7));
eq('armed people get armed poses, the rest the others', ['aim', 'aim', 'wave'], poses);
eq('no armed pose falls back to every pose', ['wave'], pickPoses([entries[0]], [{ name: 'wave', armed: false }], rng(1)));
eq('no poses at all leaves everyone on their clip', [null, null], pickPoses(entries, [], rng(1)));
const pool = [{ name: 'aim', armed: true }, { name: 'wave', armed: false }, { name: 'lean', armed: false }];
eq('re-posing a built crowd with the same seed deals the same poses', pickPoses(entries, pool, rng(seedOf('plz|poses'))), pickPosesFor(entries.map((e) => (e.look.held?.length ?? 0) > 0), pool, rng(seedOf('plz|poses'))));

const closet = new Map<string, Garment>([
  ['Tshirt_WhiteTINT', { name: 'Tshirt_WhiteTINT', location: 'tshirt', allowTint: true }], ['Trousers_Denim', { name: 'Trousers_Denim', location: 'pants', textureChoices: ['a', 'b', 'c'] }],
  ['Shoes_Black', { name: 'Shoes_Black', location: 'shoes' }], ['Socks_Ankle', { name: 'Socks_Ankle', location: 'socks', allowTint: true }], ['Skirt_Knees', { name: 'Skirt_Knees', location: 'skirt', allowTint: true }],
  ['Dress_Knees', { name: 'Dress_Knees', location: 'dress', allowTint: true }], ['Hat_Beany', { name: 'Hat_Beany', location: 'hat', allowTint: true }], ['Glasses_Normal', { name: 'Glasses_Normal', location: 'eyes' }],
]);
const worn = (...l: string[]) => l.map((location) => ({ location }));
const outfit = (gender: 'male' | 'female', on: string[], seed: string) => pickOutfit(gender, worn(...on), (n) => closet.get(n), rng(seedOf(seed)));
const locs = (o: ReturnType<typeof outfit>) => o.map((p) => closet.get(p.name)!.location);
eq('mod body locations count as cover', { torso: true, legs: true, feet: false }, coverage(worn('jacket_open', 'fstrousers')));
eq('underwear and accessories do not', { torso: false, legs: false, feet: false }, coverage(worn('underweartop', 'underwearbottom', 'hat', 'eartop')));
eq('dungarees (pantsextra) cover the legs', true, coverage(worn('pantsextra')).legs);
eq('a mod catsuit covers by the body parts its script lists', { torso: true, legs: true, feet: false }, coverage([{ location: 'kiu3', layer: -1, blood: ['trousers', 'upperbody', 'bag'] }]));
eq('a mod trench coat is not trousers', { torso: true, legs: false, feet: false }, coverage([{ location: 'bathrobecoat', layer: -1, blood: ['longjacket'] }]));
eq('vanilla underwear never counts, whatever its script lists', { torso: false, legs: false, feet: false }, coverage([{ location: 'underweartop', layer: 13, blood: ['shirt'] }, { location: 'underwearbottom', layer: 12, blood: ['groin'] }]));
eq('a dressed survivor is left alone', [], outfit('male', ['tshirt', 'pants'], 'a'));
eq('a shirtless one in trousers too', [], outfit('male', ['pants', 'shoes'], 'a'));
eq('leggings count as dressed legs', [], outfit('female', ['tshirt', 'legs1'], 'a'));
eq('bare legs under a shirt get bottoms and shoes only', true, (() => { const l = locs(outfit('male', ['tshirt'], 'a')); return l.includes('pants') && l.includes('shoes') && !l.includes('tshirt') && !l.includes('hat'); })());
eq('worn shoes are kept', false, locs(outfit('male', ['tshirt', 'shoes'], 'a')).includes('shoes'));
const naked = Array.from({ length: 40 }, (_, i) => outfit('male', ['underwearbottom'], `m${i}`));
eq('a naked man always gets a top, trousers and shoes', true, naked.every((o) => { const l = locs(o); return l.includes('tshirt') && l.includes('pants') && l.includes('shoes'); }));
eq('and never a skirt or a dress', false, naked.some((o) => locs(o).some((l) => l === 'skirt' || l === 'dress')));
const women = Array.from({ length: 60 }, (_, i) => locs(outfit('female', [], `f${i}`)));
eq('a naked woman is always covered top and bottom', true, women.every((l) => l.includes('dress') || (l.includes('tshirt') && (l.includes('pants') || l.includes('skirt')))));
eq('some of them get a dress or a skirt', true, women.some((l) => l.includes('dress')) && women.some((l) => l.includes('skirt')));
eq('only tintable pieces take a colour', true, naked.flat().every((p) => (p.tint != null) === !!closet.get(p.name)!.allowTint));
eq('a texture variant is picked when there are several', true, naked.flat().filter((p) => p.name === 'Trousers_Denim').every((p) => p.textureChoice != null && p.textureChoice >= 0 && p.textureChoice < 3));
eq('the same seed dresses them the same', JSON.stringify(outfit('female', [], 'x')), JSON.stringify(outfit('female', [], 'x')));
eq('an empty catalog dresses nobody', [], pickOutfit('male', [], () => undefined, rng(1)));

const names = ['Lean on wall Saved animations', 'ttrp_accost TTRP Poses', 'ttrp_2haurarest TTRP Poses', 'Bob_SitGround Vanilla', 'Bob_SmokeIdle Vanilla'];
const find = (q: string) => names.filter(wordMatcher(q)).map((n) => n.split(' ')[0]);
eq('an empty search matches everything', 5, find('  ').length);
eq('every word must match, in any order and case', ['Bob_SitGround'], find('GROUND bob'));
eq('the mod name is searchable', ['ttrp_accost', 'ttrp_2haurarest'], find('poses ttrp'));
eq('a minus word leaves matches out', ['ttrp_accost'], find('ttrp -2h'));
eq('only minus words still filter', ['Lean', 'ttrp_accost', 'ttrp_2haurarest'], find('-bob'));
eq('a lone minus is ignored', 5, find('-').length);

console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
