import { useState } from 'react';
import type { AuthState } from './auth';
import { IconBtn } from '../ui/Panel';
import { IcoX } from '../ui/icons';

// Email + password sign-in / sign-up dialog for the optional online sharing feature, plus a
// "forgot password" mode that emails a reset link.
export function AuthModal({ auth, onClose }: { auth: AuthState; onClose: () => void }) {
  const [mode, setMode] = useState<'in' | 'up' | 'reset'>('in');
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');

  const swap = (m: 'in' | 'up' | 'reset') => { setMode(m); setErr(''); setInfo(''); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErr(''); setInfo(''); setBusy(true);
    try {
      if (mode === 'in') {
        const { error } = await auth.signIn(email.trim(), pw);
        if (error) setErr(error); else onClose();
      } else if (mode === 'up') {
        const { error, needsConfirm } = await auth.signUp(email.trim(), pw);
        if (error) setErr(error);
        else if (needsConfirm) setInfo('Account created. Check your email for a confirmation link, then sign in.');
        else onClose();
      } else {
        const { error } = await auth.resetPassword(email.trim());
        if (error) setErr(error);
        else setInfo('If an account exists for that email, a password-reset link is on its way. Open it to set a new password.');
      }
    } catch (e2) { setErr(e2 instanceof Error ? e2.message : String(e2)); }
    finally { setBusy(false); }
  };

  const input = { background: 'var(--well)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, minHeight: 28, padding: '5px 10px', fontSize: 12, width: '100%' } as const;
  const label = { fontSize: 11, color: 'var(--muted)' } as const;
  const title = mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create an account' : 'Reset your password';
  const hint = mode === 'reset' ? "We'll email you a link to set a new password." : 'Only needed to share renders online.';
  const cta = busy ? 'Please wait' : mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create account' : 'Send reset link';

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'var(--scrim)', zIndex: 400, display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={onClose}>
      <form onClick={(e) => e.stopPropagation()} onSubmit={submit}
        style={{ width: 360, maxWidth: '92vw', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 12, padding: 16, boxShadow: '0 24px 70px var(--scrim)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12 }}>
          <div style={{ fontSize: 16, fontWeight: 700 }}>{title}</div>
          <span className="infoi">i<span className="tip">{hint}</span></span>
          <span style={{ flex: 1 }} />
          <IconBtn small title="Close" onClick={onClose}><IcoX /></IconBtn>
        </div>

        <label style={label}>Email</label>
        <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} style={{ ...input, margin: '4px 0 8px' }} />

        {mode !== 'reset' && (
          <>
            <label style={label}>Password</label>
            <input type="password" required minLength={6} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} value={pw} onChange={(e) => setPw(e.target.value)} style={{ ...input, margin: '4px 0 4px' }} />
          </>
        )}

        {mode === 'in' && (
          <div style={{ textAlign: 'right', marginTop: 4 }}>
            <a role="button" onClick={() => swap('reset')} style={{ cursor: 'pointer', fontSize: 11 }}>Forgot password?</a>
          </div>
        )}

        {err && <div style={{ color: 'var(--danger-soft)', fontSize: 12, margin: '8px 0 0' }}>{err}</div>}
        {info && <div style={{ color: 'var(--ok)', fontSize: 12, margin: '8px 0 0' }}>{info}</div>}

        <button type="submit" disabled={busy} style={{ width: '100%', height: 28, marginTop: 12, fontSize: 12, fontWeight: 600 }}>
          {cta}
        </button>

        <div style={{ textAlign: 'center', marginTop: 12, fontSize: 12, color: 'var(--muted)' }}>
          {mode === 'in' ? (
            <>No account? <a role="button" onClick={() => swap('up')} style={{ cursor: 'pointer' }}>Create one</a></>
          ) : mode === 'up' ? (
            <>Already have one? <a role="button" onClick={() => swap('in')} style={{ cursor: 'pointer' }}>Sign in</a></>
          ) : (
            <>Remembered it? <a role="button" onClick={() => swap('in')} style={{ cursor: 'pointer' }}>Back to sign in</a></>
          )}
        </div>
      </form>
    </div>
  );
}
