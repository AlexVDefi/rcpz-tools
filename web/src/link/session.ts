import { useCallback, useEffect, useRef, useState } from 'react';
import {
  APPLIED_FILE, decodeJob, envelope, folderFromUrl, GUNWORKS_APP, HEARTBEAT_MS, isPresence, jobFolder, LINK_VERSION, openEnvelope,
  RESULT_FILE, STATUS_FILE, SURVIVOR_APP,
  type LinkApplied, type LinkJob, type LinkMessage, type LinkPresence, type LinkResult, type LinkState,
} from './contract';
import { keepJob } from './draft-store';

export type LinkStatus = 'off' | 'waiting' | 'connected' | 'closed' | 'mismatch';
export interface LinkAck { revision: number; sentAt: number; applied: number; problem?: string }

/** Opened by Gunworks Studio, which marks the address so a plain visit never waits for it. */
export const linkRequested = (): boolean => new URLSearchParams(window.location.search).has('gunworks');

interface DesktopLink { dir: string; pending(): Promise<string | null>; onOpen(cb: (url: string) => void): () => void; active?(folder: string | null, status: string | null): void }
interface DesktopFs { readText(p: string): Promise<string>; writeFile(p: string, bytes: Uint8Array): Promise<string>; stat(p: string): Promise<{ mtimeMs: number } | null> }
const desktop = (): { link: DesktopLink; fs: DesktopFs } | null => {
  const w = window as unknown as { pzLink?: DesktopLink; pzDesktop?: DesktopFs };
  return w.pzLink && w.pzDesktop ? { link: w.pzLink, fs: w.pzDesktop } : null;
};

export interface GunworksLink {
  status: LinkStatus;
  /** The link version Gunworks Studio spoke, when it differs from this app's. */
  peerVersion: number | null;
  job: LinkJob | null;
  /** Gunworks' answer to the latest send. */
  ack: LinkAck | null;
  /** A send Gunworks has not answered yet. */
  pending: { revision: number; sentAt: number } | null;
  /** Gunworks took the job back to edit it there. */
  takenBack: boolean;
  send(result: Omit<LinkResult, 'type' | 'v' | 'app'>): boolean;
  /** Where this side stands, for Gunworks: sent now and with every heartbeat. */
  report(state: LinkState, reason?: string): void;
  /** Leave the session; the scene stays as it is. */
  end(final?: LinkState): void;
  /** Open a kept job again, with or without Gunworks. */
  resume(job: LinkJob): void;
}

const ACK_WAIT_MS = 30000;

export function useGunworksLink(): GunworksLink {
  const requested = useRef(linkRequested()).current;
  const [status, setStatus] = useState<LinkStatus>(requested ? 'waiting' : 'off');
  const [job, setJob] = useState<LinkJob | null>(null);
  const [ack, setAck] = useState<LinkAck | null>(null);
  const [pending, setPending] = useState<{ revision: number; sentAt: number } | null>(null);
  const [takenBack, setTakenBack] = useState(false);
  const [peerVersion, setPeerVersion] = useState<number | null>(null);
  const origin = useRef<string | null>(null);
  const folder = useRef<string | null>(null);
  const jobRef = useRef<LinkJob | null>(null);
  const last = useRef<{ state: LinkState; reason?: string }>({ state: 'out' });

  const post = useCallback((msg: LinkMessage, to?: string) => {
    const opener = window.opener as Window | null;
    if (!opener || opener.closed) { if (!desktop() && jobRef.current) setStatus('closed'); return false; }
    opener.postMessage(envelope(msg), to ?? origin.current ?? '*');
    return true;
  }, []);

  /** opened, heartbeat or closed, to the opener on the web and to status.json on desktop. */
  const presence = useCallback((type: LinkPresence['type']) => {
    const j = jobRef.current;
    if (!j) return;
    const msg: LinkPresence = { type, v: LINK_VERSION, app: SURVIVOR_APP, jobId: j.id, revision: j.revision, state: last.current.state, ...(last.current.reason ? { reason: last.current.reason } : {}), at: Date.now() };
    const d = desktop();
    if (d && folder.current) {
      const text = JSON.stringify(msg);
      void d.fs.writeFile(`${d.link.dir}/${folder.current}/${STATUS_FILE}`, new TextEncoder().encode(text)).catch(() => undefined);
      d.link.active?.(type === 'closed' ? null : folder.current, type === 'closed' ? null : text);
    } else post(msg);
  }, [post]);

  const take = useCallback((next: LinkJob, from: string | null) => {
    setPeerVersion(null);
    origin.current = from;
    jobRef.current = next;
    last.current = { state: 'out' };
    setJob(next); setAck(null); setPending(null); setTakenBack(false);
    setStatus('connected');
    void keepJob(next);
    presence('opened');
  }, [presence]);

  useEffect(() => {
    if (!requested) return;
    const onMessage = (e: MessageEvent) => {
      if (e.source !== window.opener) return;
      const msg = openEnvelope(e.data);
      if (!msg) return;
      if (msg.type === 'job') {
        if (msg.v !== LINK_VERSION) { setPeerVersion(msg.v); setStatus('mismatch'); return; }
        take(msg, e.origin);
      } else if (msg.type === 'applied') {
        setAck({ revision: msg.revision, sentAt: msg.sentAt, applied: msg.applied, problem: msg.problem });
        setPending((p) => (p && p.revision === msg.revision && p.sentAt === msg.sentAt ? null : p));
      } else if (isPresence(msg) && msg.type === 'closed' && msg.app === GUNWORKS_APP && msg.jobId === jobRef.current?.id) {
        setTakenBack(true);
      }
    };
    window.addEventListener('message', onMessage);
    post({ type: 'hello', v: LINK_VERSION, app: SURVIVOR_APP }, '*');
    post({ type: 'request-job', v: LINK_VERSION }, '*');
    return () => window.removeEventListener('message', onMessage);
  }, [requested, post, take]);

  // The desktop app is opened by a link naming a folder that holds the job; results go back beside it.
  useEffect(() => {
    const d = desktop();
    if (!d) return;
    const open = async (url: string | null) => {
      const f = url ? folderFromUrl(url) : null;
      if (!f) return;
      const text = await d.fs.readText(`${d.link.dir}/${f}/job.json`).catch(() => '');
      const next = decodeJob(text);
      if (!next) {
        const v = (() => { try { const raw = JSON.parse(text) as { type?: string; v?: unknown }; return raw.type === 'job' && typeof raw.v === 'number' ? raw.v : null; } catch { return null; } })();
        if (v !== null && v !== LINK_VERSION) { setPeerVersion(v); setStatus('mismatch'); }
        return;
      }
      folder.current = f;
      take(next, null);
    };
    void d.link.pending().then(open);
    return d.link.onOpen((url) => void open(url));
  }, [take]);

  // A heartbeat while a session is open, so Gunworks can tell a closed tab from a quiet one.
  useEffect(() => {
    if (!job) return;
    const id = window.setInterval(() => presence('heartbeat'), HEARTBEAT_MS);
    const bye = () => presence('closed');
    window.addEventListener('pagehide', bye);
    return () => { clearInterval(id); window.removeEventListener('pagehide', bye); };
  }, [job, presence]);

  // Desktop answers arrive as applied.json; it is read whenever it changes, so a later Apply anyway lands too.
  useEffect(() => {
    const d = desktop();
    if (!d || !job || !folder.current) return;
    const dir = `${d.link.dir}/${folder.current}`;
    let seen = '';
    let live = true;
    const read = async () => {
      const st = await d.fs.stat(`${dir}/${APPLIED_FILE}`).catch(() => null);
      const m = String(st?.mtimeMs ?? '');
      if (!live || !m || m === seen) return;
      seen = m;
      const a = JSON.parse(await d.fs.readText(`${dir}/${APPLIED_FILE}`).catch(() => 'null')) as LinkApplied | null;
      if (!a || a.jobId !== job.id) return;
      setAck({ revision: a.revision, sentAt: a.sentAt, applied: a.applied, problem: a.problem });
      setPending((p) => (p && p.revision === a.revision && p.sentAt === a.sentAt ? null : p));
    };
    void d.fs.stat(`${dir}/${APPLIED_FILE}`).then((st) => { seen = String(st?.mtimeMs ?? ''); });
    const id = window.setInterval(() => void read(), 1000);
    return () => { live = false; clearInterval(id); };
  }, [job]);

  // An answer that never comes is said so; on desktop Gunworks picks the work up the next time it opens.
  useEffect(() => {
    if (!pending) return;
    const id = window.setTimeout(() => {
      setPending(null);
      setAck({ ...pending, applied: 0, problem: desktop() ? 'Gunworks Studio has not picked this up yet. It will when it opens this project.' : "Gunworks Studio didn't answer. Check that it's open on this gun." });
    }, ACK_WAIT_MS);
    return () => clearTimeout(id);
  }, [pending]);

  const send = useCallback((r: Omit<LinkResult, 'type' | 'v' | 'app'>) => {
    const result: LinkResult = { type: 'result', v: LINK_VERSION, app: SURVIVOR_APP, ...r };
    const d = desktop();
    if (d && folder.current) {
      void d.fs.writeFile(`${d.link.dir}/${folder.current}/${RESULT_FILE}`, new TextEncoder().encode(JSON.stringify(result)));
      setPending({ revision: r.revision, sentAt: r.sentAt });
      return true;
    }
    if (!post(result)) return false;
    setPending({ revision: r.revision, sentAt: r.sentAt });
    return true;
  }, [post]);

  const report = useCallback((state: LinkState, reason?: string) => {
    if (last.current.state === state && last.current.reason === reason) return;
    last.current = { state, reason };
    presence('heartbeat');
  }, [presence]);

  const end = useCallback((final?: LinkState) => {
    if (final) last.current = { state: final };
    presence('closed');
    jobRef.current = null;
    setJob(null); setStatus('off'); setPeerVersion(null); setPending(null); setTakenBack(false); folder.current = null;
    const url = new URL(window.location.href); url.searchParams.delete('gunworks');
    window.history.replaceState(null, '', url.toString());
  }, [presence]);

  const resume = useCallback((kept: LinkJob) => {
    const d = desktop();
    if (d) folder.current = jobFolder(kept.id);
    take(kept, origin.current);
    const opener = window.opener as Window | null;
    if (!d && (!opener || opener.closed)) setStatus('closed');
  }, [take]);

  return { status, peerVersion, job, ack, pending, takenBack, send, report, end, resume };
}
