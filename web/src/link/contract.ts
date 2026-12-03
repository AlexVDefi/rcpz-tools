// Mirrored in pz-gunworks-studio core/link/contract.ts and pz-icon-maker web/src/link/contract.ts; a test in each repo keeps them identical.

export const LINK_VERSION = 2;
export const LINK_CHANNEL = 'rcpz-gunworks-link';
export const GUNWORKS_APP = 'pz-gunworks-studio';
export const SURVIVOR_APP = 'pz-survivor-studio';
/** Served by Survivor Studio's dev server and site, so Gunworks can tell it is there. */
export const SURVIVOR_PROBE = 'gunworks-link.json';
export const SURVIVOR_DEV_URL = 'http://localhost:5173/';
export const SURVIVOR_SITE_URL = 'https://survivor.rcpz.tools/';

/** How often Survivor Studio says it still has a session open. */
export const HEARTBEAT_MS = 5000;
/** How long Gunworks waits for Survivor Studio to say a job arrived. */
export const OPEN_TIMEOUT_MS = 30000;
/** No heartbeat for this long means Survivor Studio is gone. */
export const SILENT_MS = HEARTBEAT_MS * 4;

/** Where a job stands. Both apps show these with the same words and icons. */
export type LinkState = 'out' | 'unsent' | 'sent' | 'applied' | 'attention';
export const LINK_STATES: readonly LinkState[] = ['out', 'unsent', 'sent', 'applied', 'attention'];
export const LINK_STATE_LABEL: Record<LinkState, string> = {
  out: 'Open in Survivor Studio',
  unsent: 'Unsent changes',
  sent: 'Sent back, not applied yet',
  applied: 'Applied',
  attention: 'Needs attention',
};
/** Path data for a 24 by 24 icon drawn with a 2 px round stroke. */
export const LINK_STATE_ICON: Record<LinkState, string> = {
  out: 'M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
  unsent: 'M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z',
  sent: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 6v6l4 2',
  applied: 'M20 6 9 17l-5-5',
  attention: 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3ZM12 9v4M12 17h.01',
};
export const linkStateText = (state: LinkState, reason?: string | null): string =>
  state === 'attention' && reason ? `${LINK_STATE_LABEL.attention}: ${reason}` : LINK_STATE_LABEL[state];

/** One file of the in-memory mod Survivor Studio layers over the game for a session. */
export interface LinkFile { path: string; bytes: Uint8Array }

/** An animation event, as a fraction of the clip. */
export interface LinkEvent { event: string; timePc: number; value?: string }

export type LinkTask = 'reload' | 'grip';

export interface LinkClip {
  /** Gunworks' clip id; results come back under it. */
  key: string;
  label: string;
  group: string;
  /** The AnimationSet name the baked clip carries. */
  animName: string;
  /** Path of the clip to start from, in `files` or the game: media/anims_X/Bob/<name>.x */
  base: string;
  /** For a grip: the game's clip this one replaces. */
  replaces?: string;
  /** A line about the step worth knowing before editing it. */
  note?: string;
  events: LinkEvent[];
  done?: boolean;
}

/** An item the character can hold or the gun can swap to during a clip. */
export interface LinkItem {
  /** Gunworks full type, as the events name it. */
  fullType: string;
  label: string;
  role: 'gun' | 'open' | 'magazine' | 'round' | 'part' | 'prop';
  /** The model script name Survivor Studio lists it under. */
  held: string;
}

/** An event Survivor Studio can place: the exact event Gunworks writes for it. */
export interface LinkMarker { label: string; group: string; event: string; value: string }

/** Which send of a job a result was made from. */
export interface LinkBasis { revision: number; inputsHash: string }

export interface LinkJob {
  type: 'job';
  v: number;
  app: typeof GUNWORKS_APP;
  /** Stable per gun and task, so reopening continues the same session. */
  id: string;
  /** Goes up on every send. */
  revision: number;
  /** What Gunworks owns in this job, hashed; a result based on another hash is stale. */
  inputsHash: string;
  title: string;
  pack: { name: string; modId: string };
  gun: { fullType: string; label: string; held: string; twoHanded: boolean };
  task: LinkTask;
  items: LinkItem[];
  markers: LinkMarker[];
  clips: LinkClip[];
  files: LinkFile[];
  /** Survivor Studio's own edit state from the last send-back; Gunworks never reads it. */
  state: unknown | null;
}

/** A model picked in Survivor Studio: a game model to borrow by path, or one of the pack's own (packModel). */
export interface LinkModelPick { name: string; mesh: string; texture?: string; scale?: number; packModel?: string }
/** A prop set up in Survivor Studio, such as the round the hand loads. fullType sits in the gun's module. */
export interface LinkPropSetup { fullType: string; label: string; model: LinkModelPick }
/** Where a prop sits in the right palm: its model's GunworksReloadHand attachment, in model-script units and degrees. */
export interface LinkPalm { offset: [number, number, number]; rotate: [number, number, number] }
/** The gun setup chosen in Survivor Studio. open: null takes the open model away; absent leaves it. palm is keyed by item full type. */
export interface LinkSetup { open?: LinkModelPick | null; props?: LinkPropSetup[]; palm?: Record<string, LinkPalm> }

export interface LinkResultClip {
  key: string;
  animName: string;
  /** The baked .x, AnimationSet already named animName. */
  x: string;
  lengthSeconds: number;
  edited: boolean;
  done: boolean;
  events: LinkEvent[];
}

export interface LinkResult {
  type: 'result';
  v: number;
  app: typeof SURVIVOR_APP;
  jobId: string;
  revision: number;
  basedOn: LinkBasis;
  sentAt: number;
  clips: LinkResultClip[];
  state: unknown;
  setup?: LinkSetup;
}

/** Gunworks' answer to a result. */
export interface LinkApplied { type: 'applied'; jobId: string; revision: number; sentAt: number; applied: number; problem?: string }

/** Survivor Studio sends opened when a job arrives, a heartbeat on change and every HEARTBEAT_MS, and closed
 *  at the end (Gunworks may send closed too). On desktop the latest one is status.json beside the job. */
export interface LinkPresence {
  type: 'opened' | 'heartbeat' | 'closed';
  v: number;
  app: string;
  jobId: string;
  revision: number;
  state: LinkState;
  reason?: string;
  at: number;
}

export type LinkMessage =
  | { type: 'hello'; v: number; app: string }
  | { type: 'request-job'; v: number }
  | LinkJob
  | LinkResult
  | LinkApplied
  | LinkPresence;

export interface LinkEnvelope { channel: typeof LINK_CHANNEL; msg: LinkMessage }

export const envelope = (msg: LinkMessage): LinkEnvelope => ({ channel: LINK_CHANNEL, msg });

export function openEnvelope(data: unknown): LinkMessage | null {
  if (!data || typeof data !== 'object') return null;
  const e = data as Partial<LinkEnvelope>;
  if (e.channel !== LINK_CHANNEL || !e.msg || typeof e.msg !== 'object') return null;
  return e.msg as LinkMessage;
}

export const isPresence = (msg: LinkMessage): msg is LinkPresence =>
  msg.type === 'opened' || msg.type === 'heartbeat' || msg.type === 'closed';

/** Survivor Studio's path for a clip file named after its AnimationSet. */
export const clipRel = (name: string): string => `media/anims_X/Bob/${name}.x`;

const OWNED_ROLES: ReadonlySet<LinkItem['role']> = new Set(['gun', 'magazine', 'round', 'part']);

/** A hash of what Gunworks owns in a job: the steps, their base clips, the gun and its items. The open model,
 *  props, events and sign-off are Survivor Studio's while a job is out, so they stay out of it. */
export function jobInputsHash(job: Pick<LinkJob, 'task' | 'gun' | 'clips' | 'items' | 'files'>): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  const feed = (n: number) => { h1 = Math.imul(h1 ^ n, 2654435761); h2 = Math.imul(h2 ^ n, 1597334677); };
  const text = (s: string) => { for (let i = 0; i < s.length; i++) feed(s.charCodeAt(i)); feed(0x1f); };
  text(job.task); text(job.gun.fullType); text(job.gun.held);
  for (const c of job.clips) {
    text(c.key); text(c.animName); text(c.base); text(c.replaces ?? '');
    const f = job.files.find((x) => x.path === c.base);
    if (f) for (let i = 0; i < f.bytes.length; i++) feed(f.bytes[i]);
    feed(0x1e);
  }
  for (const i of job.items) if (OWNED_ROLES.has(i.role)) { text(i.role); text(i.fullType); text(i.held); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

// ---- the desktop route: a shared folder and a URL Survivor Studio registers when it runs

export const LINK_SCHEME = 'pz-survivor-studio';
export const LINK_DIR_NAME = 'rcpz-link';
export const JOB_FILE = 'job.json';
export const RESULT_FILE = 'result.json';
export const APPLIED_FILE = 'applied.json';
export const STATUS_FILE = 'status.json';
export const jobFolder = (jobId: string): string => jobId.replace(/[^A-Za-z0-9_-]+/g, '_');
export const linkUrl = (folder: string): string => `${LINK_SCHEME}://gunworks/${folder}`;
export const folderFromUrl = (url: string): string | null => /^pz-survivor-studio:\/\/gunworks\/([A-Za-z0-9_-]+)/.exec(url)?.[1] ?? null;

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** A job as the text written to job.json; file bytes travel as base64. */
export const encodeJob = (job: LinkJob): string =>
  JSON.stringify({ ...job, files: job.files.map((f) => ({ path: f.path, b64: toBase64(f.bytes) })) });

export function decodeJob(text: string): LinkJob | null {
  try {
    const raw = JSON.parse(text) as Omit<LinkJob, 'files'> & { files: Array<{ path: string; b64: string }> };
    if (raw.type !== 'job' || raw.v !== LINK_VERSION) return null;
    return { ...raw, files: raw.files.map((f) => ({ path: f.path, bytes: fromBase64(f.b64) })) };
  } catch { return null; }
}

/** The text of status.json, or null when it is not one. */
export function decodePresence(text: string): LinkPresence | null {
  try {
    const raw = JSON.parse(text) as Partial<LinkPresence>;
    if (!raw || (raw.type !== 'opened' && raw.type !== 'heartbeat' && raw.type !== 'closed')) return null;
    if (typeof raw.jobId !== 'string' || typeof raw.revision !== 'number' || typeof raw.at !== 'number') return null;
    return raw as LinkPresence;
  } catch { return null; }
}
