// Run: node web/src/anim-edit/xwrite.selftest.mts
import { xTemplateHeader, xTemplateNodes, writeXClip, appQuatToX, appVecToX } from './xwrite.ts';
import { applyDelta, clipTickSpan, clipFrameTicks, holdSetFrom, holdBonesFrom, qslerp, _internal, type Quat } from './xedit.ts';

const eol = '\r\n';
const template = [
  'xof 0303txt 0032', 'template AnimTicksPerSecond {', ' <9e415a43-7ba6-4a73-8743-b73d47e88476>', ' DWORD AnimTicksPerSecond;', '}', '',
  'Frame Dummy01 {', ' Frame Bip01 {', ' }', '}', '',
  'AnimTicksPerSecond  {', ' 4800;', '}', '',
  'AnimationSet Bob_Idle {', ' Animation {', '  { Dummy01 }',
  '  AnimationKey R {', '   0;', '   2;', '   0;4;0.707107,0.707107,0.000000,0.000000;;,', '   3200;4;0.707107,0.707107,0.000000,0.000000;;;', '  }',
  '  AnimationKey S {', '   1;', '   2;', '   0;3;1.000000,1.000000,1.000000;;,', '   3200;3;1.000000,1.000000,1.000000;;;', '  }',
  '  AnimationKey T {', '   2;', '   2;', '   0;3;0.000000,0.000000,0.000000;;,', '   3200;3;0.000000,0.000000,0.000000;;;', '  }',
  ' }', ' Animation {', '  { Bip01 }',
  '  AnimationKey R {', '   0;', '   1;', '   0;4;0.500000,-0.500000,-0.500000,-0.500000;;;', '  }',
  ' }', '}', ''].join(eol);

let fails = 0;
const check = (name: string, ok: boolean, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) fails++; };

const header = xTemplateHeader(template);
check('header stops before the AnimTicksPerSecond data block', header.includes('template AnimTicksPerSecond') && header.includes('Frame Bip01') && !header.includes('AnimationSet Bob_Idle'));
const nodes = xTemplateNodes(template);
check('template nodes in order', nodes.map((n) => n.name).join(',') === 'Dummy01,Bip01');
check('template first keys', nodes[0].r[0] === 0.707107 && nodes[1].r[1] === -0.5 && nodes[1].t.every((v) => v === 0));

check('app->x quaternion flips z', appQuatToX(0.1, 0.2, 0.3, 0.9).join() === [0.9, 0.1, 0.2, -0.3].join());
check('app->x vector flips z', appVecToX(1, 2, 3).join() === [1, 2, -3].join());

const r: Quat[] = [[1, 0, 0, 0], [0.92388, 0, 0.382683, 0], [1, 0, 0, 0]];
const text = writeXClip(header, 'Converted_Clip', [
  { name: 'Dummy01', ticks: [0, 4800], r: [nodes[0].r, nodes[0].r], s: [[1, 1, 1], [1, 1, 1]], t: [[0, 0, 0], [0, 0, 0]] },
  { name: 'Bip01', ticks: [0, 2400, 4800], r, s: [[1, 1, 1], [1, 1, 1], [1, 1, 1]], t: [[0, 0, 0], [0, 0.5, 0], [0, 0, 0]] },
]);
check('keeps the template line endings', text.split('\n').every((l, i, a) => i === a.length - 1 || l.endsWith('\r')));
check('one AnimationSet, renamed', (text.match(/\nAnimationSet /g) || []).length === 1 && /\nAnimationSet Converted_Clip \{/.test(text));
check('tick span', clipTickSpan(text, 'Converted_Clip').join() === '0,4800');
check('frame ticks', clipFrameTicks(text, 'Converted_Clip').join() === '0,2400,4800');
const blocks = [..._internal.iterBoneKeyBlocks(text, [0, text.length], 'Bip01', 'R')] as [number, number][];
const keys = _internal.parseBodyKeys(text.slice(blocks[0][0], blocks[0][1]), _internal.R_KEY_FULL_SRC) as [number, number[]][];
check('R keys parse back', keys.length === 3 && keys[1][0] === 2400 && Math.abs(keys[1][1][2] - 0.382683) < 1e-6);
const edited = applyDelta(text, 'Bip01', [0.92388, 0.382683, 0, 0], 'Converted_Clip');
check('the pose editor can splice into it', edited.keys === 3 && edited.sets === 1);

const held = holdSetFrom(text, 1200, 'Converted_Clip').text;
const heldBlocks = [..._internal.iterBoneKeyBlocks(held, [0, held.length], 'Bip01', 'R')] as [number, number][];
const heldKeys = _internal.parseBodyKeys(held.slice(heldBlocks[0][0], heldBlocks[0][1]), _internal.R_KEY_FULL_SRC) as [number, number[]][];
const mid = qslerp(r[0], r[1], 0.5);
check('freeze keeps the keys before it', heldKeys[0][0] === 0 && heldKeys[0][1][0] === 1);
check('freeze holds the pose at its tick to the end', heldKeys.length === 3 && heldKeys[1][0] === 1200 && heldKeys[2][0] === 4800 && heldKeys[2][1].every((v, i) => Math.abs(v - mid[i]) < 1e-5) && heldKeys[1][1].every((v, i) => v === heldKeys[2][1][i]));
check('freeze keeps the clip length', clipTickSpan(held, 'Converted_Clip').join() === '0,4800');

const tracksOf = (t: string, bone: string, letter: string, src: string) => { const b = [..._internal.iterBoneKeyBlocks(t, [0, t.length], bone, letter)][0] as [number, number]; return _internal.parseBodyKeys(t.slice(b[0], b[1]), src) as [number, number[]][]; };
const boneHeld = holdBonesFrom(text, [['Bip01', 1200]], 'Converted_Clip');
const bR = tracksOf(boneHeld.text, 'Bip01', 'R', _internal.R_KEY_FULL_SRC), bT = tracksOf(boneHeld.text, 'Bip01', 'T', _internal.T_KEY_FULL_SRC);
check('bone freeze holds that bone from its tick', bR.length === 3 && bR[1][0] === 1200 && bR[2][0] === 4800 && bR[2][1].every((v, i) => Math.abs(v - mid[i]) < 1e-5));
check('bone freeze holds its position track too', bT.length === 3 && Math.abs(bT[2][1][1] - 0.25) < 1e-5);
check('bone freeze leaves other bones playing', boneHeld.count === 3 && tracksOf(boneHeld.text, 'Dummy01', 'R', _internal.R_KEY_FULL_SRC).length === 2 && tracksOf(boneHeld.text, 'Dummy01', 'R', _internal.R_KEY_FULL_SRC)[1][0] === 4800);

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
