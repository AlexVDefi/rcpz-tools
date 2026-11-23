import { useCallback, useEffect, useRef, useState } from 'react';
import {
  decodeJob, envelope, folderFromUrl, LINK_VERSION, openEnvelope, SURVIVOR_APP,
  type LinkJob, type LinkMessage, type LinkResult,
} from './contract';

export type LinkStatus = 'off' | 'waiting' | 'connected' | 'closed' | 'mismatch';
export interface LinkAck { revision: number; applied: number; problem?: string }

/** Opened by Gunworks Studio, which marks the address so a plain visit never waits for it. */
export const linkRequested = (): boolean => new URLSearchParams(window.location.search).has('gunworks');

interface DesktopLink { dir: string; pending(): Promise<string | null>; onOpen(cb: (url: string) => void): () => void }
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
  ack: LinkAck | null;
  send(result: Omit<LinkResult, 'type' | 'v' | 'app'>): boolean;
  /** Leave the session; the scene stays as it is. */
  end(): void;
}

export function useGunworksLink(): GunworksLink {
  const requested = useRef(linkRequested()).current;
  const [status, setStatus] = useState<LinkStatus>(requested ? 'waiting' : 'off');
  const [job, setJob] = useState<LinkJob | null>(null);
  const [ack, setAck] = useState<LinkAck | null>(null);
  const [peerVersion, setPeerVersion] = useState<number | null>(null);
  const origin = useRef<string | null>(null);
  const folder = useRef<string | null>(null);

  const post = useCallback((msg: LinkMessage, to?: string) => {
    const opener = window.opener as Window | null;
    if (!opener || opener.closed) { setStatus('closed'); return false; }
    opener.postMessage(envelope(msg), to ?? origin.current ?? '*');
    return true;
  }, []);

  useEffect(() => {
    if (!requested) return;
    const onMessage = (e: MessageEvent) => {
      if (e.source !== window.opener) return;
      const msg = openEnvelope(e.data);
      if (!msg) return;
      if (msg.type === 'job') {
        if (msg.v !== LINK_VERSION) { setPeerVersion(msg.v); setStatus('mismatch'); return; }
        setPeerVersion(null);
        origin.current = e.origin;
        setJob(msg);
        setAck(null);
        setStatus('connected');
      } else if (msg.type === 'applied') {
        setAck({ revision: msg.revision, applied: msg.applied, problem: msg.problem });
      }
    };
    window.addEventListener('message', onMessage);
    post({ type: 'hello', v: LINK_VERSION, app: SURVIVOR_APP }, '*');
    post({ type: 'request-job', v: LINK_VERSION }, '*');
    return () => window.removeEventListener('message', onMessage);
  }, [requested, post]);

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
      setPeerVersion(null);
      folder.current = f;
      setJob(next);
      setAck(null);
      setStatus('connected');
    };
    void d.link.pending().then(open);
    return d.link.onOpen((url) => void open(url));
  }, []);

  const send = useCallback((r: Omit<LinkResult, 'type' | 'v' | 'app'>) => {
    const result: LinkResult = { type: 'result', v: LINK_VERSION, app: SURVIVOR_APP, ...r };
    const d = desktop();
    if (d && folder.current) {
      const dir = `${d.link.dir}/${folder.current}`;
      void (async () => {
        await d.fs.writeFile(`${dir}/result.json`, new TextEncoder().encode(JSON.stringify(result)));
        for (let i = 0; i < 40; i++) {
          await new Promise((res) => setTimeout(res, 750));
          const a = JSON.parse(await d.fs.readText(`${dir}/applied.json`).catch(() => 'null')) as (LinkAck & { revision: number; sentAt?: number }) | null;
          if (a && a.revision === r.revision && a.sentAt === r.sentAt) { setAck(a); return; }
        }
        setAck({ revision: r.revision, applied: 0, problem: 'Gunworks Studio has not picked this up. Is it open on this gun?' });
      })();
      return true;
    }
    return post(result);
  }, [post]);

  const end = useCallback(() => {
    setJob(null); setStatus('off'); setPeerVersion(null); folder.current = null;
    const url = new URL(window.location.href); url.searchParams.delete('gunworks');
    window.history.replaceState(null, '', url.toString());
  }, []);

  return { status, peerVersion, job, ack, send, end };
}
