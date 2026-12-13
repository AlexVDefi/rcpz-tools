import { useEffect, useRef, useState } from 'react';
import type { AuthState } from './auth';
import type { SteamState } from './steam';
import { isDesktop } from '../platform/platform';
import { IconBtn } from '../ui/Panel';
import { IcoX } from '../ui/icons';
import { Dialog } from '../ui/Dialog';

// Email + password sign-in / sign-up dialog for the optional online sharing feature, plus a
// "forgot password" mode that emails a reset link.
export function AuthModal({ auth, steam, from, onClose }: { auth: AuthState; steam?: SteamState; from?: string; onClose: () => void }) {
  const [mode, setMode] = useState<'in' | 'up' | 'reset'>('in');
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');

  const hadSteam = useRef(!!steam?.steamid);
  useEffect(() => { if (steam?.steamid && !hadSteam.current) onClose(); }, [steam?.steamid]);
  useEffect(() => () => { steam?.cancel(); }, []);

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
        else if (needsConfirm) setInfo('Account created. Check your email to confirm, then sign in.');
        else onClose();
      } else {
        const { error } = await auth.resetPassword(email.trim());
        if (error) setErr(error);
        else setInfo(isDesktop ? 'Check your email. Set the new password in your browser, then sign in here.' : 'If that email has an account, a reset link is on its way.');
      }
    } catch (e2) { setErr(e2 instanceof Error ? e2.message : String(e2)); }
    finally { setBusy(false); }
  };

  const input = { background: 'var(--well)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: 6, minHeight: 28, padding: '5px 10px', fontSize: 12, width: '100%' } as const;
  const label = { fontSize: 11, color: 'var(--muted)' } as const;
  const title = mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create an account' : 'Reset your password';
  const offerSteam = mode === 'in' && !!steam?.configured && !steam.steamid;
  const hint = mode === 'reset' ? "We'll email you a reset link." : offerSteam ? 'Email shares renders. Steam does the rest.' : 'Only needed to share renders online.';
  const cta = busy ? 'Please wait' : mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create account' : 'Send reset link';

  return (
    <Dialog onClose={onClose} labelledBy="auth-title" scrimCloses={false} style={{ width: 360, maxWidth: '92vw', padding: 16 }}>
      <form onSubmit={submit}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12 }}>
          <div id="auth-title" style={{ fontSize: 16, fontWeight: 700 }}>{title}</div>
          <span className="infoi">i<span className="tip">{hint}</span></span>
          <span style={{ flex: 1 }} />
          <IconBtn small title="Close" onClick={onClose}><IcoX /></IconBtn>
        </div>

        {offerSteam && steam && (
          <>
            <button type="button" className="secondary" disabled={steam.waiting} onClick={() => steam.signIn(from)}
              style={{ width: '100%', height: 32, fontSize: 12, fontWeight: 600, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
              {steam.waiting && <span className="spinner" />}{steam.waiting ? 'Finish in your browser' : 'Continue with Steam'}
            </button>
            <div style={{ ...label, textAlign: 'center', marginTop: 6 }}>
              Host your mods. Load your <a href="https://project97.life" target="_blank" rel="noopener noreferrer" title="A Project Zomboid roleplay server" style={{ color: 'var(--text)' }}>Project '97</a> character.
            </div>
            {steam.error && <div style={{ color: 'var(--danger-soft)', fontSize: 12, marginTop: 6 }}>{steam.error}</div>}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '12px 0 10px', ...label }}>
              <span style={{ flex: 1, height: 1, background: 'var(--line)' }} />or email<span style={{ flex: 1, height: 1, background: 'var(--line)' }} />
            </div>
          </>
        )}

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
            <button type="button" className="pz-link" onClick={() => swap('reset')} style={{ fontSize: 11 }}>Forgot password?</button>
          </div>
        )}

        {err && <div style={{ color: 'var(--danger-soft)', fontSize: 12, margin: '8px 0 0' }}>{err}</div>}
        {info && <div style={{ color: 'var(--ok)', fontSize: 12, margin: '8px 0 0' }}>{info}</div>}

        <button type="submit" disabled={busy} style={{ width: '100%', height: 28, marginTop: 12, fontSize: 12, fontWeight: 600 }}>
          {cta}
        </button>

        <div style={{ textAlign: 'center', marginTop: 12, fontSize: 12, color: 'var(--muted)' }}>
          {mode === 'in' ? (
            <>No account? <button type="button" className="pz-link" onClick={() => swap('up')}>Create one</button></>
          ) : mode === 'up' ? (
            <>Already have one? <button type="button" className="pz-link" onClick={() => swap('in')}>Sign in</button></>
          ) : (
            <>Remembered it? <button type="button" className="pz-link" onClick={() => swap('in')}>Back to sign in</button></>
          )}
        </div>
      </form>
    </Dialog>
  );
}
