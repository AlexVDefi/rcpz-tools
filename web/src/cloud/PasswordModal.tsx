import { useState } from 'react';
import type { AuthState } from './auth';
import { IconBtn } from '../ui/Panel';
import { IcoX } from '../ui/icons';

// Set-a-new-password dialog, in two modes:
//   'change'   - a signed-in user changing their password. Verifies the current password first
//                (re-authenticate), so an unattended open session can't be used to take over.
//   'recovery' - the user arrived from a password-reset email link (a recovery session). No
//                current password to check; they just set a new one.
export function PasswordModal({ auth, mode, onClose }: {
  auth: AuthState;
  mode: 'change' | 'recovery';
  onClose: () => void;
}) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);
  const email = auth.user?.email || '';

  const close = () => { if (mode === 'recovery') auth.clearRecovery(); onClose(); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErr('');
    if (next.length < 6) { setErr('New password must be at least 6 characters.'); return; }
    if (next !== confirm) { setErr('The new passwords do not match.'); return; }
    setBusy(true);
    try {
      // change mode: confirm the current password by re-authenticating before allowing the change
      if (mode === 'change') {
        const { error } = await auth.signIn(email, current);
        if (error) { setErr('Current password is incorrect.'); setBusy(false); return; }
      }
      const { error } = await auth.updatePassword(next);
      if (error) { setErr(error); setBusy(false); return; }
      // Show the success state. In recovery mode we DON'T clear the recovery flag here - that flag
      // is what keeps this modal mounted, so clearing it now would unmount before "Done". It clears
      // in close() instead.
      setDone(true);
    } catch (e2) { setErr(e2 instanceof Error ? e2.message : String(e2)); setBusy(false); }
  };

  const input = { background: 'var(--well)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, minHeight: 28, padding: '5px 10px', fontSize: 12, width: '100%' } as const;
  const label = { fontSize: 11, color: 'var(--muted)' } as const;
  const submitBtn = { width: '100%', height: 28, fontSize: 12, fontWeight: 600 } as const;
  const heading = mode === 'recovery' ? 'Set a new password' : 'Change password';

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'var(--scrim)', zIndex: 620, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={busy ? undefined : close}>
      <form onClick={(e) => e.stopPropagation()} onSubmit={submit}
        style={{ width: 380, maxWidth: '94vw', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 12, padding: 16, boxShadow: '0 24px 70px var(--scrim)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
          <div style={{ flex: 1, fontSize: 16, fontWeight: 700 }}>{heading}</div>
          <IconBtn small title="Close" disabled={busy} onClick={close}><IcoX /></IconBtn>
        </div>

        {done ? (
          <>
            <div style={{ color: 'var(--ok)', fontSize: 13, lineHeight: 1.5, margin: '4px 0 12px' }}>
              Password updated{mode === 'recovery' ? " and you're signed in" : ''}.
            </div>
            <button type="button" onClick={close} style={submitBtn}>Done</button>
          </>
        ) : (
          <>
            {mode === 'change' && email && <div style={{ color: 'var(--muted)', fontSize: 12, marginBottom: 12 }}>{email}</div>}

            {mode === 'change' && (
              <>
                <label style={label}>Current password</label>
                <input type="password" required autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} style={{ ...input, margin: '4px 0 8px' }} />
              </>
            )}

            <label style={label}>New password</label>
            <input type="password" required minLength={6} autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} style={{ ...input, margin: '4px 0 8px' }} />

            <label style={label}>Confirm new password</label>
            <input type="password" required minLength={6} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} style={{ ...input, margin: '4px 0 4px' }} />

            {err && <div style={{ color: 'var(--danger-soft)', fontSize: 12, margin: '8px 0 0' }}>{err}</div>}

            <button type="submit" disabled={busy} style={{ ...submitBtn, marginTop: 12 }}>
              {busy ? 'Updating' : mode === 'recovery' ? 'Set password' : 'Change password'}
            </button>
          </>
        )}
      </form>
    </div>
  );
}
