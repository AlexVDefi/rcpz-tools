import { useEffect, useState } from 'react';

type UpdateBridge = { check(): Promise<{ version: string } | null>; download(): void };
const bridge = (): UpdateBridge | null => (window as unknown as { pzUpdate?: UpdateBridge }).pzUpdate ?? null;

const SKIP_KEY = 'pz-update-skip';
const readSkip = () => { try { return localStorage.getItem(SKIP_KEY); } catch { return null; } };

export function UpdateNotice() {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    bridge()?.check().then((u) => { if (live && u && u.version !== readSkip()) setVersion(u.version); }).catch(() => {});
    return () => { live = false; };
  }, []);
  if (!version) return null;
  const close = () => setVersion(null);
  const skip = () => { try { localStorage.setItem(SKIP_KEY, version); } catch { /* storage blocked */ } close(); };
  return (
    <div role="status" className="pz-toast" style={{ position: 'fixed', left: 12, bottom: 12, zIndex: 890, alignItems: 'center', padding: '7px 6px 7px 12px', borderLeftWidth: 1 }}>
      <span style={{ marginRight: 4 }}>Version {version} is out</span>
      <button type="button" className="secondary pz-toast-btn" onClick={() => { bridge()?.download(); close(); }}>Download</button>
      <button type="button" className="secondary pz-toast-btn" onClick={skip}>Skip this version</button>
      <button type="button" className="pz-toast-x" aria-label="Dismiss" title="Dismiss" onClick={close}>
        <svg width={11} height={11} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
    </div>
  );
}
