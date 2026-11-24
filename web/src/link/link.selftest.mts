// Run: node web/src/link/link.selftest.mts  (GUNWORKS_REPO points at the Gunworks checkout to compare against)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { jobInputsHash, LINK_STATE_ICON, LINK_STATE_LABEL, LINK_STATES, LINK_VERSION, linkStateText, type LinkJob } from './contract.ts';
import { addedSteps, mergeJobFiles } from './merge.ts';

let fails = 0;
const eq = (what: string, want: unknown, got: unknown) => {
  const ok = JSON.stringify(want) === JSON.stringify(got);
  if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${what}${ok ? '' : `  want ${JSON.stringify(want)} got ${JSON.stringify(got)}`}`);
};

const here = path.dirname(fileURLToPath(import.meta.url));
const theirs = path.join(process.env.GUNWORKS_REPO || 'C:/dev/pz-gunworks-studio', 'core/link/contract.ts');
if (fs.existsSync(theirs)) {
  const norm = (f: string) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
  eq('contract.ts matches Gunworks Studio apart from line endings', true, norm(theirs) === norm(path.join(here, 'contract.ts')));
} else console.log(`skip  no Gunworks checkout at ${theirs}`);

const probe = JSON.parse(fs.readFileSync(path.join(here, '../../public/gunworks-link.json'), 'utf8')) as { link: number };
eq('link version 2, and the probe Gunworks reads says so', [2, 2], [LINK_VERSION, probe.link]);
eq('five states, each with words and an icon', [5, 5, 5], [LINK_STATES.length, Object.keys(LINK_STATE_LABEL).length, Object.keys(LINK_STATE_ICON).length]);
eq('the words both apps show', ['Open in Survivor Studio', 'Unsent changes', 'Sent back, not applied yet', 'Applied', 'Needs attention: Gunworks took this back'],
  LINK_STATES.map((s) => linkStateText(s, s === 'attention' ? 'Gunworks took this back' : 'ignored')));

const bytes = (t: string) => new TextEncoder().encode(t);
const f = (p: string, t: string) => ({ path: p, bytes: bytes(t) });
const first = [f('media/anims_X/Bob/A.x', 'a1'), f('media/anims_X/Bob/B.x', 'b1'), f('media/scripts/GunworksLink.txt', 's1')];
const resent = [f('media/anims_X/Bob/b.x', 'b2'), f('media/anims_X/Bob/C.x', 'c1'), f('media/scripts/GunworksLink.txt', 's2')];
const merged = mergeJobFiles(first, resent);
eq('a resend keeps dropped files, replaces changed ones and adds new ones', ['media/anims_X/Bob/A.x:a1', 'media/anims_X/Bob/C.x:c1', 'media/anims_X/Bob/b.x:b2', 'media/scripts/GunworksLink.txt:s2'],
  merged.map((x) => `${x.path}:${new TextDecoder().decode(x.bytes)}`).sort());
eq('only the new steps join the worklist', ['Bob_Gun_rackAim'], addedSteps(['Bob_Gun_load', 'BOB_GUN_RACK'], [{ animName: 'Bob_Gun_load' }, { animName: 'Bob_Gun_rack' }, { animName: 'Bob_Gun_rackAim' }]).map((c) => c.animName));

const job = {
  task: 'reload', gun: { fullType: 'M.Gun', label: 'Gun', held: 'GW_Gun', twoHanded: true },
  clips: [{ key: 'c1', label: 'Reload', group: 'Reload', animName: 'Bob_Gun_load', base: 'media/anims_X/Bob/Bob_Gun_load.x', events: [] }],
  items: [{ fullType: 'M.Gun', label: 'Gun', role: 'gun', held: 'GW_Gun' }, { fullType: 'M.Gun_Open', label: 'Open', role: 'open', held: 'GW_Open' }],
  files: [f('media/anims_X/Bob/Bob_Gun_load.x', 'xof 0303')],
} as unknown as LinkJob;
const h = jobInputsHash(job);
eq('the open model and events do not move the hash', [h, h], [
  jobInputsHash({ ...job, items: job.items.filter((i) => i.role !== 'open') }),
  jobInputsHash({ ...job, clips: job.clips.map((c) => ({ ...c, events: [{ event: 'x', timePc: 0.5 }], done: true })) }),
]);
eq('a different base clip does', true, jobInputsHash({ ...job, files: [f('media/anims_X/Bob/Bob_Gun_load.x', 'xof 0303 ')] }) !== h);

if (fails) { console.log(`${fails} failed`); process.exit(1); }
console.log('all passed');
