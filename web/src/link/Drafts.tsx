import { useCallback, useEffect, useState } from 'react';
import type { LinkJob } from './contract';
import { dropDraft, listDrafts, type Draft } from './draft-store';
import { IcoGun } from './GunworksBar';

const strip = {
  position: 'absolute', top: 52, left: '50%', transform: 'translateX(-50%)', zIndex: 30, maxWidth: 'calc(100% - 24px)', width: 440,
  background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px', fontSize: 12.5,
  boxShadow: '0 6px 24px var(--scrim)', display: 'flex', flexDirection: 'column', gap: 8,
} as const;
const small = { height: 26, padding: '0 10px', fontSize: 12 } as const;

function useDrafts() {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const reload = useCallback(() => { void listDrafts().then(setDrafts); }, []);
  useEffect(reload, [reload]);
  return { drafts, reload };
}

function DraftList({ drafts, onResume, onDropped }: { drafts: Draft[]; onResume: (job: LinkJob) => void; onDropped: () => void }) {
  return (
    <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
      {drafts.map((d) => (
        <li key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={`${d.title}, ${d.pack}`}>
            {d.title} <span style={{ color: 'var(--muted)', fontSize: 11 }}>{d.pack}</span>
          </span>
          <button className="secondary" style={small} onClick={() => onResume(d.job)}>Resume</button>
          <button className="secondary" style={small} onClick={() => { void dropDraft(d.id).then(onDropped); }} title="Throw away the unsent work">Discard</button>
        </li>
      ))}
    </ul>
  );
}

/** Opened from Gunworks Studio, before a job arrives; and what to do when none does. */
export function GunworksWaiting({ onResume, onDismiss }: { onResume: (job: LinkJob) => void; onDismiss: () => void }) {
  const { drafts, reload } = useDrafts();
  const [slow, setSlow] = useState(false);
  useEffect(() => { const id = window.setTimeout(() => setSlow(true), 15000); return () => clearTimeout(id); }, []);
  return (
    <div role="status" style={strip}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <IcoGun />
        <span style={{ flex: 1 }}>
          {slow ? 'Nothing came from Gunworks Studio. Open the job again from the gun there.' : 'Waiting for Gunworks Studio'}
        </span>
        {!slow && <span className="spinner" aria-hidden="true" />}
        <button className="secondary" style={small} onClick={onDismiss}>Dismiss</button>
      </div>
      {drafts.length > 0 && (
        <>
          <span style={{ fontSize: 11.5, color: 'var(--muted)' }}>Unsent work from earlier sessions</span>
          <DraftList drafts={drafts} onResume={onResume} onDropped={reload} />
        </>
      )}
    </div>
  );
}

/** Sessions left with work Gunworks never got, kept here to pick up again. */
export function GunworksDrafts({ onResume }: { onResume: (job: LinkJob) => void }) {
  const { drafts, reload } = useDrafts();
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  if (!drafts.length || hidden) return null;
  if (!open) {
    return (
      <button className="secondary" onClick={() => setOpen(true)} aria-expanded={false}
        style={{ position: 'absolute', top: 52, left: '50%', transform: 'translateX(-50%)', zIndex: 30, height: 28, padding: '0 10px', fontSize: 12, borderRadius: 999, display: 'flex', alignItems: 'center', gap: 6, color: 'var(--warn)' }}>
        <IcoGun size={13} />Unsent Gunworks work ({drafts.length})
      </button>
    );
  }
  return (
    <div role="dialog" aria-label="Unsent Gunworks work" style={strip}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <IcoGun />
        <span style={{ flex: 1, fontWeight: 600 }}>Unsent Gunworks work</span>
        <button className="secondary" style={small} onClick={() => { setOpen(false); setHidden(true); }}>Hide</button>
      </div>
      <DraftList drafts={drafts} onResume={(job) => { setOpen(false); onResume(job); }} onDropped={reload} />
    </div>
  );
}
