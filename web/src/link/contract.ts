// Mirrored in pz-gunworks-studio core/link/contract.ts and pz-icon-maker web/src/link/contract.ts; bump LINK_VERSION on any change.

export const LINK_VERSION = 1;
export const LINK_CHANNEL = 'rcpz-gunworks-link';
export const GUNWORKS_APP = 'pz-gunworks-studio';
export const SURVIVOR_APP = 'pz-survivor-studio';
/** Served by Survivor Studio's dev server and site, so Gunworks can tell it is there. */
export const SURVIVOR_PROBE = 'gunworks-link.json';
export const SURVIVOR_DEV_URL = 'http://localhost:5173/';
export const SURVIVOR_SITE_URL = 'https://survivor.rcpz.tools/';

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

export interface LinkJob {
  type: 'job';
  v: number;
  app: typeof GUNWORKS_APP;
  /** Stable per gun and task, so reopening continues the same session. */
  id: string;
  revision: number;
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
  sentAt: number;
  clips: LinkResultClip[];
  state: unknown;
  setup?: LinkSetup;
}

export type LinkMessage =
  | { type: 'hello'; v: number; app: string }
  | { type: 'request-job'; v: number }
  | LinkJob
  | LinkResult
  | { type: 'applied'; jobId: string; revision: number; applied: number; problem?: string };

export interface LinkEnvelope { channel: typeof LINK_CHANNEL; msg: LinkMessage }

export const envelope = (msg: LinkMessage): LinkEnvelope => ({ channel: LINK_CHANNEL, msg });

export function openEnvelope(data: unknown): LinkMessage | null {
  if (!data || typeof data !== 'object') return null;
  const e = data as Partial<LinkEnvelope>;
  if (e.channel !== LINK_CHANNEL || !e.msg || typeof e.msg !== 'object') return null;
  return e.msg as LinkMessage;
}

/** Survivor Studio's path for a clip file named after its AnimationSet. */
export const clipRel = (name: string): string => `media/anims_X/Bob/${name}.x`;

// ---- the desktop route: a shared folder and a URL Survivor Studio registers when it runs

export const LINK_SCHEME = 'pz-survivor-studio';
export const LINK_DIR_NAME = 'rcpz-link';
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
