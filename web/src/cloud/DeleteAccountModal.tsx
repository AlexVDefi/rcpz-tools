import { useState } from 'react';
import type { AuthState } from './auth';
import type { CloudUploads } from './uploads';
import { deleteAccount } from './api';
import { fmtBytes } from './config';
import { IconBtn } from '../ui/Panel';
import { IcoX } from '../ui/icons';

// Permanently-delete-account dialog. States plainly that this also deletes every shared item, and
// requires the user to type DELETE so it can't happen by a stray click. On success it signs the
// user out and hands control back to the app.
export function DeleteAccountModal({ auth, uploads, onClose, onDeleted }: {
  auth: AuthState;
  uploads: CloudUploads;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const email = auth.user?.email || 'your account';
  const shareCount = uploads.rows.length;
  const armed = confirm.trim().toUpperCase() === 'DELETE';

  const doDelete = async () => {
    if (!armed || busy || !auth.session) return;
    setErr(''); setBusy(true);
    try {
      await deleteAccount(auth.session.access_token);
      await auth.signOut();
      onDeleted();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const btn = { flex: 1, height: 28, fontSize: 12 } as const;

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'var(--scrim)', zIndex: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={busy ? undefined : onClose}>
      <div onClick={(e) => e.stopPropagation()}
        style={{ width: 420, maxWidth: '94vw', background: 'var(--panel)', border: '1px solid var(--danger)', borderRadius: 12, padding: 16, boxShadow: '0 24px 70px var(--scrim)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <div style={{ flex: 1, fontSize: 16, fontWeight: 700, color: 'var(--danger-soft)' }}>Delete your account</div>
          <IconBtn small title="Close" disabled={busy} onClick={onClose}><IcoX /></IconBtn>
        </div>

        <p style={{ color: 'var(--text)', fontSize: 13, lineHeight: 1.6, margin: '4px 0 10px' }}>
          This permanently deletes <b>{email}</b> and <b>everything you've shared</b>: every uploaded render and every
          share link. Links you gave out will stop working. <b>This can't be undone.</b>
        </p>

        <div style={{ background: 'var(--well)', border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', fontSize: 12, color: 'var(--muted)', lineHeight: 1.6, marginBottom: 12 }}>
          You have <b style={{ color: 'var(--text)' }}>{shareCount}</b> shared item{shareCount === 1 ? '' : 's'} ({fmtBytes(uploads.used)}). All of it will be deleted.
          <br />Nothing on your computer (game, saves, mods, local exports) is touched.
        </div>

        <label style={{ fontSize: 11, color: 'var(--muted)' }}>Type <b style={{ color: 'var(--text)' }}>DELETE</b> to confirm</label>
        <input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoFocus disabled={busy} placeholder="DELETE"
          style={{ width: '100%', margin: '4px 0 4px', background: 'var(--well)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, minHeight: 28, padding: '5px 10px', fontSize: 12 }} />

        {err && <div style={{ color: 'var(--danger-soft)', fontSize: 12, margin: '6px 0 0' }}>{err}</div>}

        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button className="secondary" onClick={onClose} disabled={busy} style={btn}>Cancel</button>
          <button onClick={doDelete} disabled={!armed || busy}
            style={{ ...btn, fontWeight: 600, background: armed ? 'var(--danger)' : 'var(--panel)', color: armed ? 'var(--on-accent)' : 'var(--muted)', border: armed ? '0' : '1px solid var(--line)' }}>
            {busy ? 'Deleting' : 'Delete permanently'}
          </button>
        </div>
      </div>
    </div>
  );
}
