// "Modders" top-level view: a modder signs in with Steam, sees the Workshop mods their account
// published (ownership is inherent - GetUserFiles only returns their own items), and toggles
// which ones may have their assets hosted so players can use them with no local install. Uses the
// shared ModsPanel so it matches the studio's community / installed mod browsers.
import { useEffect, useState, useCallback } from 'react';
import { type SteamState, fetchSteamMods, fetchModPermissions, setModPermission, type SteamMod } from './cloud/steam';
import { ModsPanel, type ModTab } from './ModsBrowser';
import { Tool } from './ui/Panel';
import { IcoRefresh } from './ui/icons';

const CONTACT_EMAIL = 'alexredchili@gmail.com';
const kb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function ModderDashboard({ steam }: { steam: SteamState }) {
  const token = steam.token;
  const [mods, setMods] = useState<SteamMod[] | null>(null);
  const [perm, setPerm] = useState<Record<string, 'allowed' | 'revoked'>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true); setError(null);
    try {
      const [m, p] = await Promise.all([fetchSteamMods(token), fetchModPermissions(token)]);
      setMods(m.mods);
      const map: Record<string, 'allowed' | 'revoked'> = {};
      for (const row of p.permissions) map[row.publishedfileid] = row.status;
      setPerm(map);
    } catch (e) { setError(`Couldn't load your Workshop mods. ${e instanceof Error ? e.message : String(e)}`); }
    finally { setLoading(false); }
  }, [token]);

  useEffect(() => { if (token) load(); else { setMods(null); setPerm({}); } }, [token, load]);

  const toggle = useCallback(async (id: string, allow: boolean) => {
    if (!token) return;
    const prev = perm[id];
    setBusy((b) => ({ ...b, [id]: true })); setError(null);
    setPerm((p) => ({ ...p, [id]: allow ? 'allowed' : 'revoked' })); // optimistic
    try { await setModPermission(token, id, allow); }
    catch (e) { setPerm((p) => ({ ...p, [id]: prev })); setError(`Couldn't change hosting for that mod. ${e instanceof Error ? e.message : String(e)}`); }
    finally { setBusy((b) => ({ ...b, [id]: false })); }
  }, [token, perm]);

  // Toggle a mod's hosting consent (the header line carries the blanket "you have the right" confirmation).
  const onToggle = useCallback((id: string) => { toggle(id, perm[id] !== 'allowed'); }, [perm, toggle]);
  // Select all / Deselect all over the filtered set: only flip the ones not already in the target state.
  const onSetMany = useCallback((ids: string[], enable: boolean) => {
    ids.forEach((id) => { if ((perm[id] === 'allowed') !== enable) toggle(id, enable); });
  }, [perm, toggle]);

  const contact = (
    <>Questions, or want assets taken down? Email <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.</>
  );

  // --- signed out ---
  if (!token) {
    return (
      <section style={{ marginTop: 40, maxWidth: 520, marginInline: 'auto', textAlign: 'center' }}>
        <h2 style={{ fontSize: 16, margin: '0 0 6px' }}>Share your mod, no install required</h2>
        <p style={{ color: 'var(--muted)', fontSize: 13, lineHeight: 1.5, margin: '0 0 18px' }}>
          Players use your mod here without installing it. Pick which of your Workshop mods to allow.
        </p>
        <button onClick={steam.signIn} title="Steam only lists mods you published, so there are no IDs to paste"
          style={{ height: 36, padding: '0 20px', fontSize: 13, fontWeight: 600 }}>
          Sign in through Steam
        </button>
        {steam.error && <p style={{ color: 'var(--danger-soft)', fontSize: 12, marginTop: 14 }}>{steam.error}</p>}
        <p style={{ color: 'var(--muted)', fontSize: 11, lineHeight: 1.5, marginTop: 20 }}>
          You can turn any mod off at any time. Allowing a mod confirms you have the right to have its assets hosted. {contact}
        </p>
      </section>
    );
  }

  // --- signed in ---
  const allowedCount = Object.values(perm).filter((s) => s === 'allowed').length;
  const tab: ModTab = {
    key: 'mine',
    label: 'Your Workshop mods',
    onToggle,
    onSetMany,
    onLabel: 'Allowed',
    offLabel: 'Not allowed',
    items: (mods ?? []).map((m) => ({
      id: m.id,
      title: m.title || `Workshop item ${m.id}`,
      enabled: perm[m.id] === 'allowed',
      preview: m.preview,
      busy: !!busy[m.id],
      subtitle: <>{kb(m.size)} · <a href={`https://steamcommunity.com/sharedfiles/filedetails/?id=${m.id}`} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} title="Open on the Steam Workshop" style={{ color: 'var(--muted)' }}>Workshop</a></>,
    })),
    note: <span className="infoi">i<span className="tip">Allowed mods are copied from the Workshop and hosted so anyone can use them. Turn one off to have its assets removed.</span></span>,
  };

  return (
    <div className="overview-enter" style={{ marginTop: 16, display: 'grid', gap: 12 }}>
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 200 }}>
            <b style={{ fontSize: 14 }}>Host your mods</b>
            <div style={{ color: 'var(--muted)', fontSize: 11, marginTop: 2 }} title={`Signed in as ${steam.steamid}`}>{allowedCount} allowed</div>
          </div>
          <Tool title="Refresh" onClick={load} disabled={loading}>{loading ? <span className="spinner" /> : <IcoRefresh />}</Tool>
          <button className="secondary" onClick={steam.signOut} title={`Signed in as ${steam.steamid}`} style={{ height: 28, padding: '0 10px', fontSize: 12 }}>Sign out</button>
        </div>
        <p style={{ color: 'var(--muted)', fontSize: 11, lineHeight: 1.5, margin: '10px 0 0' }}>
          Allowing a mod confirms you have the right to host all its assets, including parts made by other contributors. {contact}
        </p>
        {error && <p style={{ color: 'var(--danger-soft)', fontSize: 12, margin: '8px 0 0' }}>{error}</p>}
      </div>

      {loading && !mods && <div className="card" style={{ color: 'var(--muted)', fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}><span className="spinner" />Loading your Workshop mods</div>}
      {mods && mods.length === 0 && (
        <div className="card" style={{ color: 'var(--muted)', fontSize: 12 }}>No published PZ mods found. If your Workshop is private, make it public and refresh.</div>
      )}
      {mods && mods.length > 0 && (
        <div className="card"><ModsPanel tabs={[tab]} busy={loading} divided={false} /></div>
      )}
    </div>
  );
}
