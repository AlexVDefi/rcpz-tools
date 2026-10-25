import { useEffect, useState, useCallback, useMemo, useRef, type ReactNode } from 'react';
import { buildAssetIndex } from '@shared/asset-index.js';
import { listClothing, listClips, listHair, listHeldItems } from '@shared/character-core.js';
import { createFsaAssetSource } from './platform/fsa-source';
import { loadHostedSource } from './platform/hosted-source';
import { discoverWorkshopMods, modSources, type DiscoveredMod } from './platform/mod-discovery';
import { idbCache, hasPermission, requestPermission, storageUsage } from './platform/idb';
import { pickDirectory, saveDir, loadDir, fileAccessSupported, isDesktop } from './platform/platform';
import { converter } from './render/converter';
import { useGunworksLink } from './link/session';
import { createMemorySource } from './link/memory-source';
import type { AssetSource } from './platform/fsa-source';
import { CharacterViewer } from './CharacterViewer';
import { SharedGallery } from './SharedGallery';
import { ModderDashboard } from './ModderDashboard';
import { AdminPanel } from './AdminPanel';
import { adminCheck } from './cloud/api';
import { ModsPanel, type ModTab } from './ModsBrowser';
import { useIsMobile } from './useIsMobile';
import { useSteam, type SteamState } from './cloud/steam';
import { fetchHostedMods, type HostedMod } from './cloud/hosted-mods';
import { useAuth, type AuthState } from './cloud/auth';
import { useCloudUploads } from './cloud/uploads';
import { AuthModal } from './cloud/AuthModal';
import { DeleteAccountModal } from './cloud/DeleteAccountModal';
import { PasswordModal } from './cloud/PasswordModal';
import { cloudConfigured } from './cloud/config';
import { listLanguages, loadItemNames, languageLabel, type DisplayNames } from './item-names';
import { CHANGELOG } from './changelog';
import { SettingsModal } from './SettingsModal';
import type { ProjectInfo } from './ProjectsModal';
import logoUrl from './assets/logo.png';
import kofiUrl from './assets/kofi_symbol.svg';

const NAV_H = 36; // uniform height for all header controls
const REPO_URL = 'https://github.com/AlexVDefi/rcpz-tools'; // rcpz-tools source repo
const DESKTOP_APP_URL = REPO_URL + '/releases'; // desktop app download
const INSTALL_KEY = 'pz-install';
const WORKSHOP_KEY = 'pz-workshop';
const ACTIVE_KEY = 'pz-active-mods';
const SOURCE_KEY = 'pz-asset-source'; // remembers the last choice: 'local' | 'hosted'
const HOSTED_LOCAL_OFF_KEY = 'pz-hosted-local-off'; // set once the user removes local mods in hosted mode, so boot doesn't re-load them
const fsaSupported = fileAccessSupported; // true in the desktop app (native fs) or an FSA-capable browser
// Hosted vanilla asset bundle (baked by tools/bake-assets.mjs, served from R2). When set, the app
// offers a no-install path that works on ANY browser - local files/mods still need Chromium FSA.
const HOSTED_ASSETS_URL = ((import.meta.env.VITE_HOSTED_ASSETS_URL as string) || '').trim();
const hostedAvailable = !!HOSTED_ASSETS_URL;
const usable = fsaSupported || hostedAvailable; // the app is usable if either path is available

type Phase = 'unsupported' | 'idle' | 'need-permission' | 'scanning' | 'ready' | 'error';
type View = 'overview' | 'character' | 'shared' | 'mods';
type ScanStep = 'scripts' | 'clothing' | 'anims';
type Scan = { source: number; total: number; step: ScanStep; count: number; name: string };
const SCAN_STEPS: ScanStep[] = ['scripts', 'clothing', 'anims'];
const STEP_NAME: Record<ScanStep, string> = { scripts: 'Scripts', clothing: 'Clothing', anims: 'Animations' };
const STEP_VERB: Record<ScanStep, string> = { scripts: 'Reading scripts', clothing: 'Reading clothing', anims: 'Indexing animations' };
// Hosted assets are fetched from the CDN, not read off disk - so the loading modal must not claim
// to be "reading your game files" (that wording is kept for the local-install path).
const STEP_VERB_HOSTED: Record<ScanStep, string> = { scripts: 'Loading scripts', clothing: 'Loading clothing', anims: 'Indexing animations' };
interface Counts { clothing: number; clips: number; held: number; hairM: number; hairF: number; beards: number; modClothing: number; }

// Sanity-check a picked folder before scanning it: a real PZ install has a `media` folder that
// itself contains scripts/lua/clothing. Rejects wrong folders (and the `media` folder itself) with
// a clear message instead of silently scanning nothing. Works for both FSA and native handles.
async function looksLikePzInstall(dir: FileSystemDirectoryHandle): Promise<boolean> {
  try {
    let media: FileSystemDirectoryHandle | null = null;
    for await (const e of dir.values()) {
      if (e.kind === 'directory' && e.name.toLowerCase() === 'media') { media = e as FileSystemDirectoryHandle; break; }
    }
    if (!media) return false;
    for await (const e of media.values()) {
      if (e.kind === 'directory' && ['scripts', 'lua', 'clothing'].includes(e.name.toLowerCase())) return true;
    }
    return false;
  } catch { return false; }
}

export function App() {
  const [phase, setPhase] = useState<Phase>(usable ? 'idle' : 'unsupported');
  const [assetSource, setAssetSource] = useState<'local' | 'hosted' | null>(null); // which path built the current index
  const [hostedMods, setHostedMods] = useState<HostedMod[]>([]); // community mods available to layer over hosted vanilla
  const [enabledMods, setEnabledMods] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('pz-enabled-mods') || '[]'); } catch { return []; } });
  const [disabledLocal, setDisabledLocal] = useState<string[]>([]); // locally-loaded mods the user toggled off (session only; default all on)
  const [activeModTab, setActiveModTab] = useState(''); // which ModsPanel tab is showing (hosted path), for the safety disclaimer
  const [savedWorkshop, setSavedWorkshop] = useState<FileSystemDirectoryHandle | null>(null); // remembered mods folder awaiting a one-click reconnect after a reload dropped its permission
  const [relayering, setRelayering] = useState(false); // a debounced mod-toggle re-layer is pending/running (shows a small spinner, not the full modal)
  const [agreedTerms, setAgreedTerms] = useState(() => localStorage.getItem('pz-terms-agreed') === '1'); // first-visit Indie Stone terms gate
  const [pendingLocal, setPendingLocal] = useState(false); // user chose "use my game files" from hosted but hasn't picked an install yet
  const [, setProgress] = useState(''); // load/scan status string (kept for its side effects; no longer shown)
  const [scan, setScan] = useState<Scan | null>(null);
  const [overlay, setOverlay] = useState<'in' | 'out' | null>(null); // scan modal: fading in, fading out, or gone
  const [scanHosted, setScanHosted] = useState(false); // the in-progress load is hosted assets (CDN), not local files
  const [charName, setCharName] = useState<string | null>(null); // name of the loaded saved character
  const [error, setError] = useState('');
  const [counts, setCounts] = useState<Counts | null>(null);
  const [index, setIndex] = useState<unknown>(null);
  const [view, setView] = useState<View>('overview');
  const [proMode, setProModeState] = useState(() => { try { return localStorage.getItem('pz-pro-mode') === '1'; } catch { return false; } });
  const setProMode = useCallback((on: boolean) => { setProModeState(on); try { localStorage.setItem('pz-pro-mode', on ? '1' : '0'); } catch { /* storage blocked */ } }, []);
  const [installHandle, setInstallHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [needPerm, setNeedPerm] = useState(false);
  const [mods, setMods] = useState<DiscoveredMod[]>([]);
  const [activeKeys, setActiveKeys] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(ACTIVE_KEY) || '[]'); } catch { return []; } });
  const auth = useAuth();
  const steam = useSteam();
  // Land on the Mods view right after returning from Steam sign-in.
  useEffect(() => { if (steam.justArrived) setView('mods'); }, [steam.justArrived]);
  const [authOpen, setAuthOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [projectInfo, setProjectInfo] = useState<ProjectInfo>({ name: null, dirty: false });
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [changePwOpen, setChangePwOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  // Whether to reveal the admin UI. Cosmetic only: the server re-checks the email on every /admin call,
  // so this just decides if the button shows. The Worker (not the client) decides who is actually admin.
  const [isAdmin, setIsAdmin] = useState(false);
  const uploads = useCloudUploads(auth.session);
  // the Shared tab only exists while signed in - if the session ends (sign out / account deleted)
  // while it's open, fall back to the overview.
  useEffect(() => { if (view === 'shared' && auth.ready && !auth.user) setView('overview'); }, [view, auth.ready, auth.user]);
  // Ask the server "am I admin?" whenever the session changes. True only for the ADMIN_EMAIL account.
  useEffect(() => {
    let live = true;
    const tok = auth.session?.access_token;
    if (!tok) { setIsAdmin(false); return; }
    adminCheck(tok).then((ok) => { if (live) setIsAdmin(ok); }).catch(() => { if (live) setIsAdmin(false); });
    return () => { live = false; };
  }, [auth.session]);

  // ---- item display-name translations (item names only, not the whole UI) ----
  const [itemLang, setItemLang] = useState('EN');
  const [langs, setLangs] = useState<string[]>([]);
  const [displayNames, setDisplayNames] = useState<DisplayNames | null>(null);
  const [langLoading, setLangLoading] = useState(false);
  // discover which languages the current sources offer (cheap: dir listings only). Runs on rescan.
  useEffect(() => {
    if (!index) { setLangs([]); setDisplayNames(null); return; }
    let live = true;
    listLanguages(index)
      .then((ls) => { if (!live) return; setLangs(ls); if (!ls.includes(itemLang)) setItemLang('EN'); })
      .catch(() => { if (live) setLangs([]); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);
  // load the chosen language's ItemName files (English by default; other languages only when picked).
  useEffect(() => {
    if (!index) return;
    let live = true;
    setLangLoading(true);
    loadItemNames(index, itemLang)
      .then((dn) => { if (live) setDisplayNames(dn); })
      .catch(() => { if (live) setDisplayNames(null); })
      .finally(() => { if (live) setLangLoading(false); });
    return () => { live = false; };
  }, [index, itemLang]);

  const ctx = useMemo(() => (index ? { resolver: (index as { resolver: unknown }).resolver, converter } : null), [index]);
  const activeMods = useMemo(() => activeKeys.map((k) => mods.find((m) => m.key === k)).filter(Boolean) as DiscoveredMod[], [activeKeys, mods]);
  useEffect(() => { localStorage.setItem(ACTIVE_KEY, JSON.stringify(activeKeys)); }, [activeKeys]);

  const fadeTimer = useRef<number | null>(null);
  const restoredRef = useRef(false); // the session-restore effect must run exactly once, not on every callback identity change
  const relayerTimer = useRef<number | null>(null); // debounce timer for mod-toggle re-layers
  const pendingLayer = useRef<{ community: HostedMod[]; local: DiscoveredMod[] } | null>(null); // latest desired layer, applied when the debounce fires
  const hostedSourceCache = useRef(new Map<string, Awaited<ReturnType<typeof loadHostedSource>>>()); // immutable hosted bundles (vanilla + community) reused across re-layers, so toggling never re-fetches them
  const linkSources = useRef<AssetSource[]>([]); // a Gunworks Studio session's files, layered over everything else
  const lastHosted = useRef<{ baseUrl: string; community: HostedMod[]; local: DiscoveredMod[] } | null>(null);
  const scanCache = useRef(new Map<string, unknown>()); // per-source scan results reused across rebuilds (hosted AND local), so toggling a mod only reads the newly-enabled source from disk
  const pendingLocalActive = useRef<DiscoveredMod[] | null>(null); // latest desired local mod set, applied when the debounce fires
  // `quiet` re-scans with just a small spinner (used when auto-syncing a mod toggle); a full rebuild shows
  // the scan modal. Unchanged sources are reused from scanCache, so a toggle only reads the new mod's files.
  const rebuild = useCallback(async (installH: FileSystemDirectoryHandle, active: DiscoveredMod[], quiet = false) => {
    if (quiet) setRelayering(true);
    else {
      if (relayerTimer.current) { clearTimeout(relayerTimer.current); relayerTimer.current = null; } pendingLocalActive.current = null; setRelayering(false);
      scanCache.current.clear(); // a full rebuild reads fresh from disk (install change / reconnect / manual rescan); quiet toggles reuse the cache
      // show the scan overlay in the SAME render as phase='scanning' (batched), so it's the first thing on screen.
      if (fadeTimer.current) { clearTimeout(fadeTimer.current); fadeTimer.current = null; }
      setPhase('scanning'); setOverlay('in');
    }
    setError(''); setScanHosted(false); setPendingLocal(false);
    const t0 = performance.now();
    try {
      const sources = [...linkSources.current, ...modSources(active), createFsaAssetSource(installH, { id: 'install', isMod: false })];
      const idx = await buildAssetIndex(sources, { cache: scanCache.current, onProgress: (p: Scan) => setScan(p) });
      const clothing = listClothing(idx);
      const { hair, beards } = listHair(idx);
      setCounts({
        clothing: clothing.length, clips: listClips(idx).length, held: listHeldItems(idx).length,
        hairM: hair.male.length, hairF: hair.female.length, beards: beards.length,
        modClothing: clothing.filter((c: { isMod: boolean }) => c.isMod).length,
      });
      setIndex(idx);
      setAssetSource('local'); localStorage.setItem(SOURCE_KEY, 'local');
      setProgress(`scanned ${sources.length} root${sources.length === 1 ? '' : 's'} in ${((performance.now() - t0) / 1000).toFixed(1)}s`);
      if (!quiet) setPhase('ready');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); if (!quiet) setPhase('error'); }
    finally {
      if (quiet) { setRelayering(false); setScan(null); }
      else { setOverlay('out'); fadeTimer.current = window.setTimeout(() => { setOverlay(null); setScan(null); fadeTimer.current = null; }, 480); }
    }
  }, []);
  // Debounce local mod-toggle rebuilds: rapid toggles collapse into one quiet re-scan ~350ms after the last.
  const scheduleLocalRebuild = useCallback((active: DiscoveredMod[]) => {
    if (assetSource !== 'local' || !installHandle) return;
    pendingLocalActive.current = active;
    setRelayering(true);
    if (relayerTimer.current) clearTimeout(relayerTimer.current);
    relayerTimer.current = window.setTimeout(() => {
      relayerTimer.current = null;
      const a = pendingLocalActive.current; pendingLocalActive.current = null;
      if (a) rebuild(installHandle, a, true);
    }, 350);
  }, [assetSource, installHandle, rebuild]);

  // Load a hosted asset bundle (tools/bake-assets.mjs) instead of a local install. Produces
  // the same index the FSA path does, so the rest of the app is unchanged. Reached via
  // ?assets=<baseUrl> for now; becomes the no-install default once R2-hosted.
  // `quiet` re-layers without the full scan modal (just a small spinner) - used when toggling mods,
  // where the disruptive overlay felt jarring. The vanilla + community bundles are immutable, so they
  // are cached and reused across re-layers; only the (cheap) index rebuild and local-mod re-read run.
  const rebuildHosted = useCallback(async (baseUrl: string, communityMods: HostedMod[] = [], localModList: DiscoveredMod[] = [], quiet = false) => {
    if (quiet) setRelayering(true);
    else {
      // a full rebuild supersedes any pending toggle re-layer (whose args would be stale)
      if (relayerTimer.current) { clearTimeout(relayerTimer.current); relayerTimer.current = null; } pendingLayer.current = null; setRelayering(false);
      if (fadeTimer.current) { clearTimeout(fadeTimer.current); fadeTimer.current = null; } setPhase('scanning'); setOverlay('in');
    }
    setError(''); setScanHosted(true); setPendingLocal(false);
    lastHosted.current = { baseUrl, community: communityMods, local: localModList };
    const t0 = performance.now();
    try {
      const cache = hostedSourceCache.current;
      const getHosted = async (url: string, id: string) => {
        const hit = cache.get(url); if (hit) return hit;
        const res = await loadHostedSource(url, { id }); cache.set(url, res); return res;
      };
      const { source: vanilla, manifest } = await getHosted(baseUrl, 'hosted');
      // Higher-priority sources layered over vanilla: the user's own installed mods first, then the
      // enabled community mods, then vanilla (so anything local overrides community overrides vanilla).
      const communitySources = [];
      for (const m of communityMods) {
        try { const { source } = await getHosted(m.url, `hostedmod:${m.modId}`); communitySources.push(source); }
        catch { /* a mod bundle that fails to load is skipped, not fatal */ }
      }
      const localSources = modSources(localModList); // FSA sources over the user's installed mods
      const idx = await buildAssetIndex([...linkSources.current, ...localSources, ...communitySources, vanilla], { cache: scanCache.current, ...(quiet ? {} : { onProgress: (p: Scan) => setScan(p) }) });
      const clothing = listClothing(idx);
      const { hair, beards } = listHair(idx);
      setCounts({
        clothing: clothing.length, clips: listClips(idx).length, held: listHeldItems(idx).length,
        hairM: hair.male.length, hairF: hair.female.length, beards: beards.length,
        modClothing: clothing.filter((c: { isMod: boolean }) => c.isMod).length,
      });
      setIndex(idx);
      setAssetSource('hosted'); localStorage.setItem(SOURCE_KEY, 'hosted');
      setInstallHandle(null);
      const extras = [communitySources.length && `${communitySources.length} community`, localModList.length && `${localModList.length} local mod${localModList.length === 1 ? '' : 's'}`].filter(Boolean).join(' + ');
      setProgress(`built-in assets${extras ? ` + ${extras}` : ''} (${manifest.version}) in ${((performance.now() - t0) / 1000).toFixed(1)}s`);
      if (!quiet) setPhase('ready');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); if (!quiet) setPhase('error'); }
    finally {
      if (quiet) { setRelayering(false); setScan(null); }
      else { setOverlay('out'); fadeTimer.current = window.setTimeout(() => { setOverlay(null); setScan(null); fadeTimer.current = null; }, 480); }
    }
  }, []);
  // Debounce mod-toggle re-layers: rapid toggles collapse into a single quiet rebuild ~350ms after the
  // last one. The checkbox state updates instantly; only the (spinner-only) index rebuild is deferred.
  const scheduleRelayer = useCallback((community: HostedMod[], local: DiscoveredMod[]) => {
    if (assetSource !== 'hosted' || !HOSTED_ASSETS_URL) return;
    pendingLayer.current = { community, local };
    setRelayering(true); // instant feedback during the debounce window
    if (relayerTimer.current) clearTimeout(relayerTimer.current);
    relayerTimer.current = window.setTimeout(() => {
      relayerTimer.current = null;
      const p = pendingLayer.current; pendingLayer.current = null;
      if (p) rebuildHosted(HOSTED_ASSETS_URL, p.community, p.local, true);
    }, 350);
  }, [assetSource, rebuildHosted]);

  // Load the configured hosted bundle (the "Start now" / "built-in assets" path).
  const useHosted = useCallback(async (localOverride?: DiscoveredMod[]) => {
    if (!HOSTED_ASSETS_URL) return;
    let list = hostedMods;
    if (!list.length) { list = await fetchHostedMods(); if (list.length) setHostedMods(list); } // ready enabled-mod restore
    const local = (localOverride ?? mods).filter((m) => !disabledLocal.includes(m.modId));
    rebuildHosted(HOSTED_ASSETS_URL, list.filter((m) => enabledMods.includes(m.modId)), local);
  }, [rebuildHosted, hostedMods, enabledMods, mods, disabledLocal]);
  // Enable/disable a community mod: persist the choice instantly, then debounce a quiet re-layer.
  const toggleHostedMod = useCallback((modId: string) => {
    const next = enabledMods.includes(modId) ? enabledMods.filter((x) => x !== modId) : [...enabledMods, modId];
    setEnabledMods(next); localStorage.setItem('pz-enabled-mods', JSON.stringify(next));
    scheduleRelayer(hostedMods.filter((m) => next.includes(m.modId)), mods.filter((m) => !disabledLocal.includes(m.modId)));
  }, [enabledMods, hostedMods, mods, disabledLocal, scheduleRelayer]);
  // Enable/disable one locally-loaded mod (session only); debounce a quiet re-layer.
  const toggleLocalMod = useCallback((modId: string) => {
    const next = disabledLocal.includes(modId) ? disabledLocal.filter((x) => x !== modId) : [...disabledLocal, modId];
    setDisabledLocal(next);
    scheduleRelayer(hostedMods.filter((m) => enabledMods.includes(m.modId)), mods.filter((m) => !next.includes(m.modId)));
  }, [disabledLocal, hostedMods, enabledMods, mods, scheduleRelayer]);
  // Bulk enable/disable community mods (Select all / Deselect all over the filtered set).
  const setManyHostedMods = useCallback((ids: string[], enable: boolean) => {
    const set = new Set(ids);
    const next = enable ? [...new Set([...enabledMods, ...ids])] : enabledMods.filter((x) => !set.has(x));
    setEnabledMods(next); localStorage.setItem('pz-enabled-mods', JSON.stringify(next));
    scheduleRelayer(hostedMods.filter((m) => next.includes(m.modId)), mods.filter((m) => !disabledLocal.includes(m.modId)));
  }, [enabledMods, hostedMods, mods, disabledLocal, scheduleRelayer]);
  // Bulk enable/disable locally-loaded mods.
  const setManyLocalMods = useCallback((ids: string[], enable: boolean) => {
    const set = new Set(ids);
    const next = enable ? disabledLocal.filter((x) => !set.has(x)) : [...new Set([...disabledLocal, ...ids])];
    setDisabledLocal(next);
    scheduleRelayer(hostedMods.filter((m) => enabledMods.includes(m.modId)), mods.filter((m) => !next.includes(m.modId)));
  }, [disabledLocal, hostedMods, enabledMods, mods, scheduleRelayer]);
  // "Load locally installed mods" while on hosted assets: pick a mods folder, discover, layer over vanilla.
  const loadLocalMods = useCallback(async () => {
    let h: FileSystemDirectoryHandle | null = null;
    try { h = await pickDirectory('pz-workshop'); } catch (e) { setError((e as Error).message); return; }
    if (!h) return;
    setError(''); setScanHosted(true); setScan(null); setPhase('scanning'); setOverlay('in');
    try {
      await saveDir(WORKSHOP_KEY, h);
      localStorage.removeItem(HOSTED_LOCAL_OFF_KEY); // explicitly loading mods re-enables restore on boot
      const discovered = await discoverWorkshopMods(h);
      if (!discovered.length) {
        setError('No mods found there. Point at your Zomboid/mods, Zomboid/Workshop, or the Steam 108600 folder.');
        setOverlay('out'); setPhase('ready'); window.setTimeout(() => setOverlay(null), 480); return;
      }
      setMods(discovered); setDisabledLocal([]); setSavedWorkshop(null); // freshly loaded: all on
      rebuildHosted(HOSTED_ASSETS_URL, hostedMods.filter((m) => enabledMods.includes(m.modId)), discovered);
    } catch (e) { setError((e as Error).message); setOverlay('out'); setPhase('ready'); window.setTimeout(() => setOverlay(null), 480); }
  }, [rebuildHosted, hostedMods, enabledMods]);
  // Re-grant read access to the mods folder remembered from a previous session (one click, no re-pick),
  // then discover + layer. requestPermission needs this user gesture; queryPermission can't restore it silently.
  const reconnectLocalMods = useCallback(async () => {
    if (!savedWorkshop) return;
    if (!(await requestPermission(savedWorkshop))) return; // user declined the re-grant prompt
    localStorage.removeItem(HOSTED_LOCAL_OFF_KEY);
    setError(''); setScanHosted(true); setScan(null); setPhase('scanning'); setOverlay('in');
    try {
      const discovered = await discoverWorkshopMods(savedWorkshop);
      setMods(discovered); setDisabledLocal([]); setSavedWorkshop(null);
      rebuildHosted(HOSTED_ASSETS_URL, hostedMods.filter((m) => enabledMods.includes(m.modId)), discovered);
    } catch (e) { setError((e as Error).message); setOverlay('out'); setPhase('ready'); window.setTimeout(() => setOverlay(null), 480); }
  }, [savedWorkshop, rebuildHosted, hostedMods, enabledMods]);
  const clearLocalMods = useCallback(() => {
    setMods([]); setDisabledLocal([]); setSavedWorkshop(null);
    localStorage.setItem(HOSTED_LOCAL_OFF_KEY, '1'); // stay removed across reloads (boot skips re-discovery)
    if (HOSTED_ASSETS_URL) rebuildHosted(HOSTED_ASSETS_URL, hostedMods.filter((m) => enabledMods.includes(m.modId)), []);
  }, [rebuildHosted, hostedMods, enabledMods]);
  // "Use my game files instead": leave hosted and show the full local onboarding (Sources + disclaimers).
  const useLocalFiles = useCallback(() => {
    localStorage.setItem(SOURCE_KEY, 'local'); // so nothing auto-restores hosted over this choice
    if (relayerTimer.current) { clearTimeout(relayerTimer.current); relayerTimer.current = null; } pendingLayer.current = null; setRelayering(false); // drop any pending toggle re-layer
    setIndex(null); setCounts(null); setAssetSource(null); setMods([]); setScanHosted(false); setError(''); setPendingLocal(true);
  }, []);
  // Fetch the community mods available to layer, once, when a hosted bundle is configured.
  useEffect(() => { if (hostedAvailable) fetchHostedMods().then(setHostedMods).catch(() => {}); }, []);

  // ?assets=<baseUrl> loads a hosted bundle (dev/validation override; prod uses HOSTED_ASSETS_URL).
  useEffect(() => {
    const url = new URLSearchParams(window.location.search).get('assets');
    if (url) rebuildHosted(url);
  }, [rebuildHosted]);

  // Restore the last session on load, honouring the LAST-USED source: if they last chose the built-in
  // assets, load those (even when a local install is still granted); otherwise restore a granted local
  // install (Chromium). First-time visitors get the source-choice screen.
  useEffect(() => {
    if (restoredRef.current) return; // run once; not on every rebuild/useHosted identity change
    restoredRef.current = true;
    if (new URLSearchParams(window.location.search).get('assets')) return; // ?assets= effect owns this load
    (async () => {
      const lastHosted = hostedAvailable && localStorage.getItem(SOURCE_KEY) === 'hosted';
      if (fsaSupported && !lastHosted) {
        const inst = await loadDir(INSTALL_KEY);
        if (inst) {
          if (!(await hasPermission(inst))) { setInstallHandle(inst); setNeedPerm(true); return; }
          // Committed to a scan: set the handle AND raise the modal in one batched render, so the
          // Sources card and the modal appear on the same frame (no sources-without-modal flash),
          // and the modal covers mod discovery (reading every mod.info) as well as the rebuild.
          setInstallHandle(inst); setPhase('scanning'); setOverlay('in');
          let discovered: DiscoveredMod[] = [];
          try {
            const ws = await loadDir(WORKSHOP_KEY);
            if (ws && await hasPermission(ws)) { discovered = await discoverWorkshopMods(ws); setMods(discovered); }
          } catch { /* discovery is best-effort; fall through to a vanilla rebuild so the modal never sticks */ }
          const active = JSON.parse(localStorage.getItem(ACTIVE_KEY) || '[]').map((k: string) => discovered.find((m) => m.key === k)).filter(Boolean) as DiscoveredMod[];
          rebuild(inst, active);
          return;
        }
      }
      if (lastHosted) {
        // Returning hosted user: also restore the mods folder they had loaded. If its read permission
        // survived the reload, re-discover silently; otherwise remember the handle for a one-click reconnect.
        let localMods: DiscoveredMod[] = [];
        if (localStorage.getItem(HOSTED_LOCAL_OFF_KEY) !== '1') { // the user hasn't removed their local mods
          try {
            const ws = await loadDir(WORKSHOP_KEY);
            if (ws) {
              if (await hasPermission(ws)) { localMods = await discoverWorkshopMods(ws); setMods(localMods); }
              else setSavedWorkshop(ws);
            }
          } catch { /* best-effort; fall through to a vanilla+community rebuild */ }
        }
        useHosted(localMods);
      }
    })();
  }, [rebuild, useHosted]);

  // A Gunworks session's gun, clips and models join the index as one more mod, on top of the rest.
  const gunworks = useGunworksLink();
  const [linkIndexed, setLinkIndexed] = useState<string | null>(null);
  const linkKey = gunworks.job ? `${gunworks.job.id}#${gunworks.job.revision}` : null;
  const linkFilesSig = useRef<string | null>(null);
  useEffect(() => { if (gunworks.job) setView('character'); }, [gunworks.job]);
  useEffect(() => {
    const job = gunworks.job;
    if (!job || !linkKey || phase !== 'ready' || !assetSource || linkIndexed === linkKey) return;
    const sig = job.files.map((f) => `${f.path}:${f.bytes.length}:${f.bytes.reduce((h, b) => (h * 31 + b) | 0, 0)}`).join('|');
    if (sig === linkFilesSig.current) { setLinkIndexed(linkKey); return; } // same files: a rebuild would only reload the body and drop what it holds
    linkFilesSig.current = sig;
    linkSources.current = [createMemorySource(job.files, { id: `gunworks:${linkKey}`, modName: `Gunworks: ${job.pack.name}` })];
    void (async () => {
      if (assetSource === 'local' && installHandle) await rebuild(installHandle, activeMods, true);
      else if (assetSource === 'hosted' && lastHosted.current) await rebuildHosted(lastHosted.current.baseUrl, lastHosted.current.community, lastHosted.current.local, true);
      setLinkIndexed(linkKey);
    })();
  }, [gunworks.job, linkKey, phase, assetSource, installHandle, activeMods, rebuild, rebuildHosted, linkIndexed]);

  const pickInstall = useCallback(async () => {
    try {
      const h = await pickDirectory('pz-install');
      if (!h) return; // cancelled
      if (!(await looksLikePzInstall(h))) {
        setError(`"${h.name}" is not a Project Zomboid install. Pick the folder that contains the "media" folder - e.g. …\\steamapps\\common\\ProjectZomboid.`);
        return;
      }
      setError('');
      await saveDir(INSTALL_KEY, h); setInstallHandle(h); setNeedPerm(false);
      rebuild(h, activeMods);
    } catch (e) { setError((e as Error).message); }
  }, [rebuild, activeMods]);

  const reconnect = useCallback(async () => {
    if (!installHandle) return;
    if (await requestPermission(installHandle)) { setNeedPerm(false); rebuild(installHandle, activeMods); }
    else setError('Permission denied.');
  }, [installHandle, rebuild, activeMods]);

  const pickWorkshop = useCallback(async () => {
    try {
      const h = await pickDirectory('pz-workshop');
      if (!h) return; // cancelled
      await saveDir(WORKSHOP_KEY, h);
      setProgress('discovering mods…');
      // enumeration only (reads each mod.info) - no media scan yet, so it's fast. The user
      // then picks which mods to load and hits Apply, so they never wait on mods they don't want.
      const found = await discoverWorkshopMods(h, (n) => setProgress(`found ${n} mods…`));
      setMods(found);
      setProgress(`found ${found.length} mods; enable the ones you want and scan`);
    } catch (e) { if ((e as Error).name !== 'AbortError') setError((e as Error).message); }
  }, []);

  const activeFrom = (keys: string[]) => keys.map((k) => mods.find((m) => m.key === k)).filter(Boolean) as DiscoveredMod[];
  // Toggling a mod auto-syncs: the checkbox flips instantly, then a debounced quiet re-scan applies it.
  const toggleMod = (key: string) => {
    const next = activeKeys.includes(key) ? activeKeys.filter((k) => k !== key) : [...activeKeys, key];
    setActiveKeys(next); scheduleLocalRebuild(activeFrom(next));
  };
  // enable/disable a batch (Select all / Deselect all in the mods panel); enabling appends in the given order
  const setManyModsLocal = (keys: string[], enabled: boolean) => {
    const have = new Set(activeKeys), rm = new Set(keys);
    const next = enabled ? [...activeKeys, ...keys.filter((k) => !have.has(k))] : activeKeys.filter((k) => !rm.has(k));
    setActiveKeys(next); scheduleLocalRebuild(activeFrom(next));
  };
  const applyMods = () => { if (installHandle) rebuild(installHandle, activeMods); }; // full re-scan (rebuild drops the cache when not quiet)
  const wide = view === 'character' && index != null;

  const firstRun = !installHandle && !counts;
  // On phones the File System Access API isn't available, so there's no local-files path at all - the
  // app runs purely on the hosted built-in assets + community mods. `canUseLocal` gates every bit of
  // local-file UI; on desktop it's exactly `fsaSupported`, so nothing there changes.
  const isMobile = useIsMobile();
  const canUseLocal = fsaSupported && !isMobile;

  // "Made by RedChili" + Ko-fi: a fixed corner chip on desktop, folded into the Help popout on mobile.
  const creditLinks = (
    <>
      <a className="watermark" href="https://steamcommunity.com/id/mreastman/myworkshopfiles/?appid=108600" target="_blank" rel="noopener noreferrer" title="RedChili on the Steam Workshop">Made by RedChili</a>
      <a className="kofi-link" href="https://ko-fi.com/redchili" target="_blank" rel="noopener noreferrer" title="Support RedChili on Ko-fi" aria-label="Support RedChili on Ko-fi"><img src={kofiUrl} alt="" /></a>
    </>
  );
  // reused in the header nav (desktop / mobile row 2) and, in the mobile character view, pulled up next
  // to Help in the top row (where Sign in + Modders are hidden to keep the 3D view clean).
  const homeButton = (
    <button className="secondary" title="Overview" aria-label="Overview" onClick={() => setView('overview')} style={{ height: NAV_H, width: isMobile ? NAV_H : undefined, padding: isMobile ? 0 : '0 14px', display: isMobile ? 'grid' : undefined, placeItems: isMobile ? 'center' : undefined, lineHeight: isMobile ? 1 : undefined }}>{isMobile ? <HomeIcon /> : 'Overview'}</button>
  );
  const mobileCharView = isMobile && view === 'character';
  const pro = proMode && wide && !isMobile && !!ctx;

  return (
    <div style={{ maxWidth: wide ? 'none' : 1000, margin: wide ? 0 : '0 auto', padding: pro ? 0 : wide ? (isMobile ? '10px 10px' : '14px 20px') : (isMobile ? '14px 12px 30px' : '26px 24px 48px') }}>
      {!pro && <header style={{ position: 'relative', display: 'flex', flexDirection: isMobile ? 'column' : 'row', alignItems: isMobile ? 'stretch' : 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: isMobile ? 8 : 12 }}>
        {/* top row: title (left) and, on mobile, the account + help controls (right) */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, width: isMobile ? '100%' : 'auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: isMobile ? 8 : 12, minWidth: 0 }}>
            <img src={logoUrl} alt="PZ Survivor Studio" width={38} height={38} style={{ width: isMobile ? 28 : 38, height: isMobile ? 28 : 38, borderRadius: 9, objectFit: 'cover', display: 'block', border: '1px solid var(--line)', flexShrink: 0 }} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: isMobile ? 15.5 : 19, fontWeight: 700, lineHeight: 1.1, whiteSpace: isMobile ? 'nowrap' : undefined, overflow: 'hidden', textOverflow: 'ellipsis' }}>PZ Survivor Studio</div>
              {!isMobile && <div style={{ color: 'var(--muted)', fontSize: 12.5 }}>Dress, pose and export your survivors</div>}
            </div>
            {!isMobile && view === 'character' && <ProjectsButton info={projectInfo} onClick={() => setProjectsOpen(true)} />}
          </div>
          {isMobile && (auth.configured || steam.configured || index != null) && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0 }}>
              {mobileCharView ? (
                <>
                  <MobileMenu auth={auth} steam={steam} view={view} setView={setView} onSignIn={() => setAuthOpen(true)} onChangePassword={() => setChangePwOpen(true)} onDeleteAccount={() => setDeleteOpen(true)} />
                  {index != null && langs.length > 1 && <LanguageGlobe langs={langs} value={itemLang} onChange={setItemLang} loading={langLoading} />}
                </>
              ) : (
                <>
                  {index != null && view !== 'character' && (
                    <button onClick={() => setView('character')} title="Open the character studio"
                      style={{ height: NAV_H, padding: '0 16px', fontWeight: 600, boxShadow: '0 2px 10px #5b8cff55' }}>
                      Start
                    </button>
                  )}
                  <MobileMenu auth={auth} steam={steam} view={view} setView={setView} onSignIn={() => setAuthOpen(true)} onChangePassword={() => setChangePwOpen(true)} onDeleteAccount={() => setDeleteOpen(true)} />
                </>
              )}
              {view === 'character' && <ProjectsButton info={projectInfo} compact onClick={() => setProjectsOpen(true)} />}
              {view === 'character' && <SettingsGear onClick={() => setSettingsOpen(true)} />}
              <HelpButton extra={creditLinks} />
            </div>
          )}
        </div>
        {charName && !isMobile && view === 'character' && <div title="Loaded character" style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', fontSize: 23, fontWeight: 600, color: 'var(--text)', pointerEvents: 'none', whiteSpace: 'nowrap', maxWidth: '40%', overflow: 'hidden', textOverflow: 'ellipsis' }}>{charName}</div>}
        {!isMobile && (index != null || auth.configured || steam.configured) && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {view !== 'overview' && !mobileCharView && homeButton}
            {index != null && view !== 'character' && (
              <button onClick={() => setView('character')} style={{ height: NAV_H, padding: '0 18px', fontWeight: 600, boxShadow: '0 2px 10px #5b8cff55' }}>Character viewer →</button>
            )}
            {auth.user && (
              <button className="secondary" onClick={() => setView('shared')} style={{ height: NAV_H, padding: '0 14px', borderColor: view === 'shared' ? 'var(--accent)' : 'var(--line)', color: view === 'shared' ? '#fff' : 'var(--text)' }}>Shared</button>
            )}
            {steam.configured && view !== 'mods' && !mobileCharView && (
              <button className="secondary" onClick={() => setView('mods')} title="Host your Workshop mods" style={{ height: NAV_H, padding: '0 14px' }}>Modders</button>
            )}
            {isAdmin && (
              <button className="secondary" onClick={() => setAdminOpen(true)} title="Users and modders" style={{ height: NAV_H, padding: '0 14px', borderColor: 'var(--accent)', color: 'var(--accent)' }}>Admin</button>
            )}
            {!isMobile && auth.configured && <AccountChip auth={auth} onSignIn={() => setAuthOpen(true)} onChangePassword={() => setChangePwOpen(true)} onDeleteAccount={() => setDeleteOpen(true)} />}
            {!isMobile && index != null && langs.length > 1 && <LanguageSelect langs={langs} value={itemLang} onChange={setItemLang} loading={langLoading} />}
            {!isMobile && view === 'character' && <SettingsGear onClick={() => setSettingsOpen(true)} />}
            {!isMobile && wide && <ProModeButton onClick={() => setProMode(true)} />}
            {!isMobile && <HelpButton />}
          </div>
        )}
      </header>}

      {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
      {authOpen && <AuthModal auth={auth} onClose={() => setAuthOpen(false)} />}
      {deleteOpen && auth.user && (
        <DeleteAccountModal auth={auth} uploads={uploads} onClose={() => setDeleteOpen(false)}
          onDeleted={() => { setDeleteOpen(false); setView('overview'); }} />
      )}
      {changePwOpen && auth.user && <PasswordModal auth={auth} mode="change" onClose={() => setChangePwOpen(false)} />}
      {auth.recovery && <PasswordModal auth={auth} mode="recovery" onClose={() => { /* clearRecovery handled inside */ }} />}
      {adminOpen && isAdmin && auth.session && <AdminPanel token={auth.session.access_token} onClose={() => setAdminOpen(false)} />}

      {phase === 'unsupported' && (
        <div className="card" style={{ marginTop: 40, maxWidth: 560, marginInline: 'auto', textAlign: 'center', background: '#2c2226', borderColor: '#5a3a3a' }}>
          <div style={{ fontSize: 30, marginBottom: 8 }}>◈</div>
          <strong style={{ fontSize: 16 }}>This tool needs a Chromium browser</strong>
          <p style={{ color: 'var(--muted)', margin: '8px 0 0' }}>Reading files from your PC uses the File System Access API, supported only by Chrome, Edge, Brave and Opera.</p>
        </div>
      )}

      {phase !== 'unsupported' && view === 'overview' && firstRun && !pendingLocal && isMobile && (
        <section style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', textAlign: 'center', gap: 20, minHeight: 'calc(100dvh - 140px)', padding: '0 6px' }}>
          <img src={`${import.meta.env.BASE_URL}pz-character-2026-07-23T09-04-53.png`} alt="A rendered Project Zomboid survivor" style={{ width: 'auto', maxWidth: 'min(70%, 300px)', maxHeight: '38vh', objectFit: 'contain', filter: 'drop-shadow(0 10px 26px #000a)' }} />
          <div>
            <h2 style={{ fontSize: 24, margin: '0 0 14px', lineHeight: 1.25 }}>Bring your survivors to life in the browser</h2>
            <p style={{ color: 'var(--muted)', fontSize: 14.5, lineHeight: 1.65, margin: 0 }}>
              Browse every outfit, weapon and animation, dress and pose a character, and export stills, GIFs and MP4s - right in your browser, nothing to install.
            </p>
          </div>
          <button onClick={() => useHosted()} style={{ padding: '13px 30px', fontSize: 16, fontWeight: 600 }}>Enter app</button>
          {error && <p style={{ color: '#ff8a8a', margin: 0 }}>Error: {error}</p>}
        </section>
      )}

      {phase !== 'unsupported' && view === 'overview' && firstRun && !pendingLocal && !isMobile && (
        <section style={{ marginTop: 40, maxWidth: 760, marginInline: 'auto' }}>
          <div style={{ textAlign: 'center', marginBottom: 26 }}>
            <h2 style={{ fontSize: 26, margin: '0 0 12px', lineHeight: 1.2 }}>Bring your survivors to life in the browser</h2>
            <p style={{ color: 'var(--muted)', fontSize: 15, lineHeight: 1.6, margin: 0 }}>
              Browse every outfit, weapon and animation, dress and pose a character, and export stills, GIFs or MP4s. Choose how to load the game's assets.
            </p>
          </div>
          {/* Two balanced cards: same title + pitch + button + one footer line each, equal height. */}
          <div style={{ display: 'grid', gap: 14, alignItems: 'stretch', gridTemplateColumns: hostedAvailable && canUseLocal ? 'repeat(auto-fit, minmax(290px, 1fr))' : '1fr' }}>
            {hostedAvailable && (
              <div className="card" style={{ display: 'flex', flexDirection: 'column', textAlign: 'left' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <b style={{ fontSize: 15.5 }}>Use the built-in assets</b>
                  <span style={{ background: 'var(--accent)', color: '#fff', fontSize: 10.5, fontWeight: 600, borderRadius: 999, padding: '2px 8px', letterSpacing: 0.3 }}>NO SETUP</span>
                </div>
                <p style={{ color: 'var(--muted)', fontSize: 13.5, lineHeight: 1.6, margin: '9px 0 16px', flex: 1 }}>
                  Start right away with the vanilla Project Zomboid assets, hosted online. No download, works on any device - phones and non-Chromium browsers included.
                </p>
                <button onClick={() => useHosted()} style={{ padding: '10px 18px', fontSize: 14.5 }}>Start now</button>
                <div style={{ color: 'var(--muted)', fontSize: 12, marginTop: 8 }}>Nothing to install, no file permissions to grant.</div>
              </div>
            )}
            {canUseLocal && (
              <div className="card" style={{ display: 'flex', flexDirection: 'column', textAlign: 'left' }}>
                <b style={{ fontSize: 15.5 }}>Use my own game files</b>
                <p style={{ color: 'var(--muted)', fontSize: 13.5, lineHeight: 1.6, margin: '9px 0 16px', flex: 1 }}>
                  Load vanilla assets from your own Project Zomboid install, and pick up your installed <b>mods</b> too. Modded content is only available this way{isDesktop ? '' : ', and needs a Chromium browser'}.
                </p>
                <button className={hostedAvailable ? 'secondary' : ''} onClick={pickInstall} style={{ padding: '10px 18px', fontSize: 14.5 }}>Choose install folder…</button>
                <div style={{ color: 'var(--muted)', fontSize: 12, marginTop: 8 }}>The folder that contains <code>media/</code>.</div>
              </div>
            )}
          </div>
          {hostedAvailable && !fsaSupported && !isMobile && (
            <p style={{ color: 'var(--muted)', fontSize: 12.5, textAlign: 'center', marginTop: 14 }}>
              Want to use your own game files or mods? Open this on a desktop in a Chromium browser (Chrome, Edge, Brave, Opera).
            </p>
          )}
          {/* Local-path details, grouped and clearly scoped: none of it applies to the built-in assets. */}
          {canUseLocal && (
            <div style={{ marginTop: 18, border: '1px solid var(--line)', borderRadius: 10, background: '#101014', padding: '13px 14px 15px' }}>
              {hostedAvailable && (
                <div style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.55 }}>
                  <b style={{ color: 'var(--text)', fontSize: 13 }}>Using your own game files?</b> Worth knowing before you do. The <b style={{ color: 'var(--text)' }}>built-in assets need none of this</b> - you'd only point at your own install to include <b style={{ color: 'var(--text)' }}>mods</b>.
                </div>
              )}
              <SafetyInfo />
              {/* the desktop app reads any folder natively, so the browser-only C:\Program Files help is web-only */}
              {!isDesktop && <div style={{ marginTop: 8 }}><ProgramFilesHelp /></div>}
            </div>
          )}
          {error && <p style={{ color: '#ff8a8a', marginTop: 18, textAlign: 'center' }}>Error: {error}</p>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center', marginTop: 26 }}>
            {['Grids & thumbnails', 'Dress, pose & animate', 'Import from a save', 'Export PNG / GIF / MP4'].map((f) => (
              <span key={f} style={{ background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 999, padding: '6px 13px', fontSize: 12.5, color: 'var(--muted)' }}>{f}</span>
            ))}
          </div>
        </section>
      )}

      {phase !== 'unsupported' && view === 'overview' && (!firstRun || pendingLocal) && (
        <div className="overview-enter" style={{ marginTop: 18, display: 'grid', gap: 14, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          <div className="card">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
              <b style={{ fontSize: 13 }}>Sources</b>
              {phase === 'scanning' && <span style={{ color: 'var(--muted)', fontSize: 12.5 }}><span className="spinner" /> scanning…</span>}
              {/* top-right: a transient "updating…" while re-layering; on the local path, a way back to built-in */}
              {relayering && assetSource === 'hosted' && (
                <span style={{ marginLeft: 'auto', color: 'var(--muted)', fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}><span className="spinner" /> updating…</span>
              )}
              {phase !== 'scanning' && assetSource !== 'hosted' && hostedAvailable && (
                <button className="secondary" onClick={() => useHosted()} style={{ marginLeft: 'auto', height: 28, padding: '0 12px', fontSize: 12.5 }}>Switch to built-in assets</button>
              )}
            </div>
            {assetSource === 'hosted' ? (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <div style={{ flex: 1, minWidth: 240 }}>
                    <div style={{ fontWeight: 600, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 7 }}>
                      <span style={{ width: 8, height: 8, borderRadius: 999, background: '#4ac07a', display: 'inline-block' }} />
                      Built-in vanilla assets
                    </div>
                    <div style={{ color: 'var(--muted)', fontSize: 12.5, marginTop: 4 }}>Loaded from the hosted library, no game install needed.</div>
                  </div>
                  {canUseLocal && <button className="secondary" onClick={useLocalFiles} disabled={phase === 'scanning'} style={{ padding: '7px 13px', fontSize: 12.5 }}>Use my game files instead</button>}
                </div>

                {(() => {
                  const busy = phase === 'scanning';
                  const tabs: ModTab[] = [];
                  if (hostedMods.length > 0) tabs.push({
                    key: 'community', label: 'Community mods', title: 'Community Mods', onToggle: toggleHostedMod, onSetMany: setManyHostedMods,
                    items: hostedMods.map((m) => ({ id: m.modId, title: m.title, author: m.author, enabled: enabledMods.includes(m.modId), preview: m.preview })),
                  });
                  if (canUseLocal) tabs.push({
                    key: 'local', label: 'Your installed mods', onToggle: toggleLocalMod, onSetMany: setManyLocalMods,
                    items: mods.map((m) => ({ id: m.modId, title: m.name, author: m.author, enabled: !disabledLocal.includes(m.modId), poster: m.poster })),
                    note: <>Loaded from your PC. <InfoDot text={<>Point at your <code>Zomboid/mods</code>, your <code>Zomboid/Workshop</code>, or the Steam <code>...workshop/content/108600</code> folder - as long as it is <b>not</b> under <code>C:\Program Files</code> (browsers cannot read there).</>} /></>,
                    controls: mods.length > 0 ? (
                      <>
                        <button className="secondary" onClick={loadLocalMods} disabled={busy} style={{ padding: '5px 11px', fontSize: 12 }}>Change</button>
                        <button className="secondary" onClick={clearLocalMods} disabled={busy} style={{ padding: '5px 11px', fontSize: 12 }}>Remove</button>
                      </>
                    ) : undefined,
                    empty: savedWorkshop ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start' }}>
                        <div style={{ color: 'var(--muted)', fontSize: 12 }}>Your mods folder <code>{savedWorkshop.name}</code> is remembered from last time - reconnect to use it again (a reload drops file access for security).</div>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          <button onClick={reconnectLocalMods} disabled={busy} style={{ padding: '6px 12px', fontSize: 12.5 }}>Reconnect {savedWorkshop.name}</button>
                          <button className="secondary" onClick={loadLocalMods} disabled={busy} style={{ padding: '6px 12px', fontSize: 12.5 }}>Choose a different folder</button>
                        </div>
                      </div>
                    ) : (
                      <button className="secondary" onClick={loadLocalMods} disabled={busy} style={{ padding: '6px 12px', fontSize: 12.5 }}>Load locally installed mods</button>
                    ),
                  });
                  return tabs.length > 0 ? <ModsPanel tabs={tabs} busy={busy} onTab={setActiveModTab} /> : null;
                })()}
              </>
            ) : (
              <>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <FolderChip label="Game install" name={installHandle?.name} connected={!!installHandle && !needPerm}
                    warn={needPerm ? 'reconnect needed' : undefined} action={needPerm ? 'Reconnect' : (installHandle ? 'Change' : 'Choose')} onAction={needPerm ? reconnect : pickInstall} disabled={phase === 'scanning'}
                    hint={<>The Project Zomboid install folder, which contains a <b>media</b> folder. On Steam: right-click <b>Project Zomboid</b> → <b>Manage</b> → <b>Browse local files</b>. Typical path: <code>Steam\steamapps\common\ProjectZomboid</code>.</>} />
                  <FolderChip label="Mods" name={mods.length ? `${mods.length} mods found` : undefined} connected={mods.length > 0}
                    action={mods.length ? 'Change' : 'Add'} onAction={pickWorkshop} disabled={phase === 'scanning'}
                    hint={<>Point at any mods folder and it works out the layout: your Steam Workshop content (<code>steamapps\workshop\content\108600</code>), your <code>Zomboid\mods</code>, or <code>Zomboid\Workshop</code> - or the <code>Zomboid</code> folder to get both. Optional, only needed for modded content.</>} />
                </div>
                {!isDesktop && <div style={{ marginTop: 12 }}><ProgramFilesHelp /></div>}
              </>
            )}
            {error && <p style={{ color: '#ff8a8a', margin: '10px 0 0' }}>Error: {error}</p>}
            {/* the safety/why-it-needs-files disclaimer: on the local-files path, or the installed-mods tab */}
            {(assetSource !== 'hosted' || activeModTab === 'local') && <SafetyInfo />}
          </div>

          {mods.length > 0 && assetSource !== 'hosted' && (
            <div className="card">
              {(() => {
                const busy = phase === 'scanning';
                const tab: ModTab = {
                  key: 'local', label: 'Mods', title: 'Mods',
                  onToggle: toggleMod, onSetMany: setManyModsLocal, onLabel: 'Active', offLabel: 'Inactive',
                  items: mods.map((m) => ({ id: m.key, title: m.name, author: m.author, enabled: activeKeys.includes(m.key), poster: m.poster })),
                  note: <>{activeMods.length} of {mods.length} active. {assetSource === 'local' ? 'Toggling a mod applies automatically.' : 'Enable the ones you want, then scan.'} Earlier-enabled mods override later ones.</>,
                  status: relayering ? <><span className="spinner" /> {scan ? `updating ${scan.source}/${scan.total}${scan.name ? ` - ${scan.name}` : ''}` : 'updating…'}</> : undefined,
                  onRescan: installHandle ? applyMods : undefined,
                  rescanTitle: assetSource === 'local' ? 'Force a full re-scan from disk (after editing mod files)' : 'Scan the game install + enabled mods',
                };
                return <ModsPanel tabs={[tab]} busy={busy} divided={false} />;
              })()}
            </div>
          )}

          {counts && (
            <div className="card">
              <b style={{ fontSize: 13 }}>Library</b>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 10, margin: '14px 0 4px' }}>
                {([['Clothing', counts.clothing, counts.modClothing ? `${counts.modClothing} modded` : null], ['Held items', counts.held, null], ['Animations', counts.clips, null], ['Hair', `${counts.hairM + counts.hairF}`, `${counts.hairM} M · ${counts.hairF} F`], ['Beards', counts.beards, null]] as const).map(([label, n, sub]) => (
                  <div key={label} style={{ background: '#14141a', border: '1px solid var(--line)', borderRadius: 9, padding: '12px 14px' }}>
                    <div style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.1 }}>{n}</div>
                    <div style={{ color: 'var(--muted)', fontSize: 12, marginTop: 2 }}>{label}</div>
                    {sub && <div style={{ color: 'var(--accent)', fontSize: 11, marginTop: 3 }}>{sub}</div>}
                  </div>
                ))}
              </div>
              <CacheInfo />
            </div>
          )}
        </div>
      )}

      {index != null && view === 'character' && ctx && (
        <div style={{ marginTop: pro ? 0 : 12 }}><CharacterViewer proMode={pro} onExitProMode={() => setProMode(false)} ctx={ctx} index={index} onCharacterName={setCharName} auth={auth} onRequestSignIn={() => setAuthOpen(true)} uploads={uploads} displayNames={displayNames} onOpenShared={() => setView('shared')}
          gunworks={gunworks} gunworksReady={!!linkKey && linkIndexed === linkKey}
          projectsOpen={projectsOpen} onProjectsClose={() => setProjectsOpen(false)} onProjectInfo={setProjectInfo} /></div>
      )}

      {view === 'shared' && auth.user && <SharedGallery uploads={uploads} />}

      {view === 'mods' && steam.configured && <ModderDashboard steam={steam} />}

      {/* desktop: fixed corner chip. mobile: folded into the Help popout (see accountAndHelp above). */}
      {!isMobile && !pro && <div className="credit">{creditLinks}</div>}

      {overlay && <ScanOverlay scan={scan} closing={overlay === 'out'} hosted={scanHosted} />}
      {!agreedTerms && <TermsGate onAgree={() => { localStorage.setItem('pz-terms-agreed', '1'); setAgreedTerms(true); }} />}
    </div>
  );
}

// First-visit (web) / first-launch (desktop) gate: acknowledge that this is an unofficial fan tool and
// agree to the Indie Stone Terms before using it. Shown once, then remembered in localStorage.
function TermsGate({ onAgree }: { onAgree: () => void }) {
  const TERMS = 'https://projectzomboid.com/blog/support/terms-conditions/';
  const link = { color: 'var(--accent)' };
  return (
    <div style={{ position: 'fixed', inset: 0, background: '#000d', display: 'grid', placeItems: 'center', zIndex: 600, padding: 20 }}>
      <div className="card" style={{ maxWidth: 500, width: '100%' }}>
        <b style={{ fontSize: 17 }}>Welcome to PZ Survivor Studio</b>
        <p style={{ color: 'var(--muted)', fontSize: 13.5, lineHeight: 1.65, margin: '12px 0 0' }}>
          PZ Survivor Studio is a fan-made, unofficial app made for non-commercial purposes, with <b style={{ color: 'var(--text)' }}>no affiliation or connection to The Indie Stone</b>.
        </p>
        <p style={{ color: 'var(--muted)', fontSize: 13.5, lineHeight: 1.65, margin: '10px 0 0' }}>
          Thanks to The Indie Stone for creating <a href="https://projectzomboid.com/" target="_blank" rel="noopener noreferrer" style={link}>Project Zomboid</a>, which made this app possible.
        </p>
        <p style={{ color: 'var(--muted)', fontSize: 13.5, lineHeight: 1.65, margin: '10px 0 0' }}>
          By using this app and the Project Zomboid assets it needs, you agree to the <a href={TERMS} target="_blank" rel="noopener noreferrer" style={link}>Indie Stone Terms &amp; Conditions</a>. Any project you create using these assets must also comply with those Terms.
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 18 }}>
          <button onClick={onAgree} style={{ padding: '9px 18px', fontSize: 14 }}>I agree, continue</button>
        </div>
      </div>
    </div>
  );
}

// Help / support popover: a question-mark button that reveals how to get in touch (email + Discord).
// Lucide "house" icon, used for the compact Overview button on mobile.
function HomeIcon({ size = 18 }: { size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" />
      <path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  );
}

// Lucide "globe" icon for the mobile item-name language control.
function GlobeIcon({ size = 18 }: { size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" /><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" /><path d="M2 12h20" />
    </svg>
  );
}

// Mobile item-name language control: a globe icon that opens a picker. Makes clear it only changes
// item/clothing NAMES, not the app's interface language.
function LanguageGlobe({ langs, value, onChange, loading }: { langs: string[]; value: string; onChange: (l: string) => void; loading: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: Event) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('mousedown', onDoc); window.addEventListener('touchstart', onDoc);
    return () => { window.removeEventListener('mousedown', onDoc); window.removeEventListener('touchstart', onDoc); };
  }, [open]);
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button className="secondary" title="Item name language" aria-label="Item name language" onClick={() => setOpen((v) => !v)}
        style={{ display: 'grid', placeItems: 'center', width: NAV_H, height: NAV_H, padding: 0, background: open ? 'var(--accent)' : 'var(--panel)', color: open ? '#fff' : 'var(--text)' }}>
        {loading ? <span className="spinner" /> : <GlobeIcon />}
      </button>
      {open && (
        <div style={{ position: 'absolute', right: 0, top: 'calc(100% + 6px)', width: 232, maxHeight: '62vh', overflow: 'auto', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, padding: 10, zIndex: 130, boxShadow: '0 14px 40px #000000aa' }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 4 }}>Item name language</div>
          <div style={{ fontSize: 11.5, color: 'var(--muted)', lineHeight: 1.5, marginBottom: 9 }}>Only changes the language of item and clothing <b style={{ color: 'var(--text)' }}>names</b> - not the app's interface.</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {langs.map((l) => (
              <button key={l} onClick={() => { onChange(l); setOpen(false); }}
                style={{ textAlign: 'left', padding: '9px 10px', fontSize: 13.5, cursor: 'pointer', background: l === value ? 'var(--accent)' : 'transparent', color: l === value ? '#fff' : 'var(--text)', border: 'none', borderRadius: 6 }}>{languageLabel(l)}</button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// Lucide "menu" (burger) and "person-standing" (studio) icons for the mobile header.
function BurgerIcon({ size = 18 }: { size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="4" x2="20" y1="6" y2="6" /><line x1="4" x2="20" y1="12" y2="12" /><line x1="4" x2="20" y1="18" y2="18" />
    </svg>
  );
}
// Mobile header overflow menu: Sign in / account + Modders + Shared, tucked behind a burger so the
// top row stays compact.
function MobileMenu({ auth, steam, view, setView, onSignIn, onChangePassword, onDeleteAccount }: {
  auth: AuthState; steam: SteamState; view: View; setView: (v: View) => void;
  onSignIn: () => void; onChangePassword: () => void; onDeleteAccount: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: Event) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('mousedown', onDoc); window.addEventListener('touchstart', onDoc);
    return () => { window.removeEventListener('mousedown', onDoc); window.removeEventListener('touchstart', onDoc); };
  }, [open]);
  const item = (label: string, onClick: () => void, danger?: boolean) => (
    <button onClick={() => { setOpen(false); onClick(); }} style={{ width: '100%', textAlign: 'left', padding: '10px 12px', border: 0, background: 'transparent', color: danger ? '#ff8a8a' : 'var(--text)', fontSize: 13.5, borderRadius: 6, cursor: 'pointer' }}>{label}</button>
  );
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button className="secondary" title="Menu" aria-label="Menu" onClick={() => setOpen((v) => !v)}
        style={{ display: 'grid', placeItems: 'center', width: NAV_H, height: NAV_H, padding: 0, background: open ? 'var(--accent)' : 'var(--panel)', color: open ? '#fff' : 'var(--text)' }}>
        <BurgerIcon />
      </button>
      {open && (
        <div style={{ position: 'absolute', right: 0, top: 'calc(100% + 6px)', width: 216, background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, padding: 6, zIndex: 130, boxShadow: '0 14px 40px #000000aa' }}>
          {view !== 'overview' && item('Overview', () => setView('overview'))}
          {steam.configured && view !== 'mods' && item('Modders', () => setView('mods'))}
          {auth.user && view !== 'shared' && item('Shared', () => setView('shared'))}
          {auth.configured && auth.ready && (auth.user ? (
            <>
              <div style={{ height: 1, background: 'var(--line)', margin: '4px 0' }} />
              <div style={{ fontSize: 11.5, color: 'var(--muted)', padding: '4px 12px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{auth.user.email || 'account'}</div>
              {item('Change password…', onChangePassword)}
              {item('Sign out', () => auth.signOut())}
              {item('Delete account…', onDeleteAccount, true)}
            </>
          ) : item('Sign in (Optional)', onSignIn))}
        </div>
      )}
    </div>
  );
}

// GitHub mark + a "history" glyph for the changelog control.
function GithubIcon({ size = 18 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .5C5.73.5.5 5.73.5 12a11.5 11.5 0 0 0 7.86 10.92c.58.1.79-.25.79-.56v-1.95c-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.18 1.18a11 11 0 0 1 5.79 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.58.24 2.75.12 3.04.74.8 1.18 1.83 1.18 3.08 0 4.41-2.69 5.38-5.25 5.67.41.36.78 1.05.78 2.12v3.14c0 .31.2.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.73 18.27.5 12 .5Z" /></svg>;
}
function HistoryIcon({ size = 16 }: { size?: number }) {
  return <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-7" /><path d="M3 3v5h5" /><path d="M12 7v5l3 2" /></svg>;
}

// Player-facing changelog dialog (opened from Help). Content lives in changelog.ts.
function ChangelogModal({ onClose }: { onClose: () => void }) {
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: '#000d', display: 'grid', placeItems: 'center', zIndex: 620, padding: 20 }}>
      <div onClick={(e) => e.stopPropagation()} className="card" style={{ maxWidth: 540, width: '100%', maxHeight: '82vh', overflow: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <b style={{ fontSize: 17 }}>What&rsquo;s new</b>
          <button className="secondary" onClick={onClose} aria-label="Close" style={{ width: 30, height: 30, padding: 0, display: 'grid', placeItems: 'center', flexShrink: 0 }}>✕</button>
        </div>
        {CHANGELOG.map((e, i) => (
          <div key={i} style={{ marginTop: 16 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 14, fontWeight: 700 }}>{e.title}</span>
              {e.date && <span style={{ fontSize: 12, color: 'var(--muted)' }}>{e.date}</span>}
            </div>
            <ul style={{ margin: '8px 0 0', paddingLeft: 18, color: 'var(--muted)', fontSize: 13, lineHeight: 1.6 }}>
              {e.items.map((it, j) => <li key={j} style={{ marginBottom: 5 }}>{it}</li>)}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

function ProjectsButton({ info, compact, onClick }: { info: ProjectInfo; compact?: boolean; onClick: () => void }) {
  return (
    <button className="secondary" onClick={onClick} aria-label="Projects"
      title={info.name ? `Project: ${info.name}${info.dirty ? ' (unsaved changes)' : ''}` : 'Save and open projects'}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 7, height: NAV_H, padding: compact ? '0 9px' : '0 12px', marginLeft: compact ? 0 : 10, maxWidth: 220 }}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
        <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      </svg>
      {!compact && <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{info.name ?? 'Projects'}</span>}
      {info.dirty && <span aria-label="unsaved changes" style={{ width: 7, height: 7, borderRadius: 999, background: '#ffd23f', flexShrink: 0 }} />}
    </button>
  );
}

function SettingsGear({ onClick }: { onClick: () => void }) {
  return (
    <button className="secondary" title="Settings" aria-label="Settings" onClick={onClick}
      style={{ display: 'grid', placeItems: 'center', width: NAV_H, height: NAV_H, padding: 0 }}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="3.1" />
        <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-2.87 1.2V21a2 2 0 0 1-4 0v-.09a1.7 1.7 0 0 0-2.87-1.2l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.5-.94H3a2 2 0 0 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 .94-1.5V3a2 2 0 0 1 4 0v.09A1.7 1.7 0 0 0 15 4.6a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9v.01a1.7 1.7 0 0 0 1.5.94H21a2 2 0 0 1 0 4h-.09a1.7 1.7 0 0 0-1.51.99z" />
      </svg>
    </button>
  );
}

function ProModeButton({ onClick }: { onClick: () => void }) {
  return (
    <button className="secondary" title="Pro mode: hide the header and give the canvas the whole screen" aria-label="Pro mode" onClick={onClick}
      style={{ display: 'grid', placeItems: 'center', width: NAV_H, height: NAV_H, padding: 0 }}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
      </svg>
    </button>
  );
}

function HelpButton({ extra }: { extra?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('mousedown', onDoc);
    return () => window.removeEventListener('mousedown', onDoc);
  }, [open]);
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button className="secondary" title="Help & support" aria-label="Help and support" onClick={() => setOpen((v) => !v)}
        style={{ display: 'grid', placeItems: 'center', width: NAV_H, height: NAV_H, padding: 0, background: open ? 'var(--accent)' : 'var(--panel)', color: open ? '#fff' : 'var(--text)' }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" /><path d="M9.6 9.4a2.4 2.4 0 0 1 4.4 1.3c0 1.6-2 1.7-2.4 3.1" /><path d="M12 17.1h.01" />
        </svg>
      </button>
      {open && (
        <div style={{ position: 'absolute', right: 0, top: 'calc(100% + 6px)', width: 288, background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, padding: 14, zIndex: 130, boxShadow: '0 14px 40px #000000aa' }}>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Help &amp; feedback</div>
          <div style={{ fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.6 }}>
            Having issues or want to give some feedback? Email me at <a href="mailto:alexredchili@gmail.com">alexredchili@gmail.com</a> or join my Discord.
          </div>
          <a href="https://discord.gg/EEd2QdyYX" target="_blank" rel="noopener noreferrer"
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 12, padding: '9px 12px', borderRadius: 8, background: '#5865F2', color: '#fff', fontWeight: 600, fontSize: 13, textDecoration: 'none' }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19.27 5.33A16.7 16.7 0 0 0 15 4l-.2.4c1.9.46 2.78 1.13 3.7 1.96A15.6 15.6 0 0 0 12 5c-2.28 0-4.4.5-6.5 1.36.92-.83 1.96-1.55 3.7-1.96L9 4a16.7 16.7 0 0 0-4.27 1.33C2.36 8.82 1.6 12.75 2 16.63a16.9 16.9 0 0 0 5.06 2.56l.6-.83c-.55-.2-1.06-.45-1.55-.75l.38-.28a11.6 11.6 0 0 0 11.02 0l.38.28c-.49.3-1 .55-1.55.75l.6.83A16.7 16.7 0 0 0 22 16.63c.46-4.5-.73-8.4-2.73-11.3ZM8.9 14.66c-.98 0-1.79-.9-1.79-2s.79-2.02 1.79-2.02 1.8.91 1.79 2.02c0 1.1-.8 2-1.79 2Zm6.2 0c-.98 0-1.79-.9-1.79-2s.79-2.02 1.79-2.02 1.8.91 1.79 2.02c0 1.1-.79 2-1.79 2Z" /></svg>
            Join the Discord
          </a>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button className="secondary" onClick={() => { setOpen(false); setChangelogOpen(true); }}
              style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, padding: '9px 12px', borderRadius: 8, fontSize: 13, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)' }}>
              <HistoryIcon /> Changelog
            </button>
            <a href={REPO_URL} target="_blank" rel="noopener noreferrer" title="rcpz-tools on GitHub" aria-label="rcpz-tools on GitHub"
              style={{ display: 'grid', placeItems: 'center', width: 40, borderRadius: 8, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)', textDecoration: 'none' }}>
              <GithubIcon />
            </a>
          </div>
          {extra && <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--line)' }}>{extra}</div>}
        </div>
      )}
      {changelogOpen && <ChangelogModal onClose={() => setChangelogOpen(false)} />}
    </div>
  );
}

// Picks the language used for item/clothing NAMES only (not the whole UI). English by default;
// other languages' translation files are read on demand when picked. Lives to the right of the
// account control.
function LanguageSelect({ langs, value, onChange, loading }: { langs: string[]; value: string; onChange: (l: string) => void; loading: boolean }) {
  const label = languageLabel(value);
  const selFont = { fontSize: 12.5, fontFamily: 'inherit', fontWeight: 400 } as const;
  // A native <select> sizes to its WIDEST option. Measure the SELECTED label instead so the control
  // shrinks to fit the current language (+ room for the dropdown arrow).
  const sizerRef = useRef<HTMLSpanElement>(null);
  const [selW, setSelW] = useState<number>();
  useEffect(() => { if (sizerRef.current) setSelW(sizerRef.current.offsetWidth); }, [label]);
  return (
    <div title="Language for item and clothing names only. It does not change the app's language." style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 6, background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 8, height: NAV_H, padding: '0 8px' }}>
      {loading
        ? <span className="spinner" />
        : <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" strokeWidth={1.8} aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.5 3.8 5.7 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.7-3.8-9S9.5 5.5 12 3z" /></svg>}
      {/* the always-visible "Item names" label makes the scope obvious - this is NOT the app language */}
      <span style={{ fontSize: 11.5, color: 'var(--muted)', whiteSpace: 'nowrap' }}>Item names</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} title="Language for item and clothing names only. It does not change the app's language."
        style={{ background: 'transparent', color: 'var(--text)', border: 0, cursor: 'pointer', ...selFont, width: selW != null ? selW + 22 : 'auto' }}>
        {langs.map((l) => <option key={l} value={l} style={{ background: 'var(--panel)' }}>{languageLabel(l)}</option>)}
      </select>
      {/* hidden sizer: same font as the select, measured to width the control to the selected label */}
      <span ref={sizerRef} aria-hidden style={{ position: 'absolute', left: -9999, top: 0, visibility: 'hidden', whiteSpace: 'nowrap', ...selFont }}>{label}</span>
    </div>
  );
}

// Header account control for the optional online feature: a Sign in button when logged out, or
// the signed-in email as a small menu (Sign out / Delete account) when logged in.
function AccountChip({ auth, onSignIn, onChangePassword, onDeleteAccount }: { auth: AuthState; onSignIn: () => void; onChangePassword: () => void; onDeleteAccount: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('mousedown', onDoc);
    return () => window.removeEventListener('mousedown', onDoc);
  }, [open]);
  if (!auth.ready) return null;
  if (!auth.user) return <button className="secondary" onClick={onSignIn} style={{ height: NAV_H, padding: '0 12px', fontSize: 13 }}>Sign in (Optional)</button>;
  const email = auth.user.email || 'account';
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button className="secondary" onClick={() => setOpen((v) => !v)} title="Account"
        style={{ display: 'flex', alignItems: 'center', gap: 7, height: NAV_H, padding: '0 10px', maxWidth: 190 }}>
        <span title={email} style={{ fontSize: 12.5, color: 'var(--text)', maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{email}</span>
        <span style={{ color: 'var(--muted)', fontSize: 10 }}>▾</span>
      </button>
      {open && (
        <div style={{ position: 'absolute', right: 0, top: 'calc(100% + 6px)', width: 210, background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 9, padding: 6, zIndex: 120, boxShadow: '0 14px 40px #000000aa' }}>
          <button className="secondary" onClick={() => { setOpen(false); onChangePassword(); }} style={{ width: '100%', textAlign: 'left', padding: '8px 10px', border: 0, background: 'transparent' }}>Change password…</button>
          <button className="secondary" onClick={() => { setOpen(false); auth.signOut(); }} style={{ width: '100%', textAlign: 'left', padding: '8px 10px', border: 0, background: 'transparent' }}>Sign out</button>
          <div style={{ height: 1, background: 'var(--line)', margin: '4px 0' }} />
          <button className="secondary" onClick={() => { setOpen(false); onDeleteAccount(); }} title="Permanently delete your account and shared items"
            style={{ width: '100%', textAlign: 'left', padding: '8px 10px', border: 0, background: 'transparent', color: '#ff8a8a' }}>Delete account…</button>
        </div>
      )}
    </div>
  );
}

// Full-screen scanning modal: blurs the page behind it, shows a live progress bar + step chips,
// then fades out to reveal the freshly-scanned library.
function ScanOverlay({ scan, closing, hosted }: { scan: Scan | null; closing: boolean; hosted: boolean }) {
  const stepIdx = scan ? SCAN_STEPS.indexOf(scan.step) : 0;
  // scan === null is the "preparing" window (discovering mods, before per-source progress
  // reports start): show a small shimmering bar, not a full one that reads as done/stuck.
  const pct = closing ? 100 : !scan ? 6 : Math.min(99, Math.round(((scan.source - 1) * 3 + stepIdx + 1) / (scan.total * 3) * 100));
  const verbs = hosted ? STEP_VERB_HOSTED : STEP_VERB;
  // Hosted: the vanilla source reports its name as "Game install"; relabel it, and name mod sources.
  const sub = !scan ? 'Preparing…'
    : hosted ? (scan.name && scan.name !== 'Game install' ? `Mod: ${scan.name}` : 'Built-in library')
    : `Source ${scan.source} of ${scan.total} · ${scan.name}`;
  return (
    <div className={'scan-overlay' + (closing ? ' closing' : '')} role="status" aria-live="polite">
      <div className="scan-card">
        <img src={logoUrl} className="scan-logo" width={54} height={54} alt="" />
        <div className="scan-title">{closing ? 'Ready' : hosted ? 'Loading the built-in assets' : 'Scanning your game files'}</div>
        <div className="scan-sub">{sub}</div>
        <div className="scan-bar"><div className="scan-bar-fill" style={{ width: pct + '%' }} /></div>
        <div className="scan-steps">
          {SCAN_STEPS.map((st, i) => (
            <div key={st} className={'scan-step' + (closing || i < stepIdx ? ' done' : i === stepIdx ? ' active' : '')}>
              <span className="scan-step-dot" />{STEP_NAME[st]}
            </div>
          ))}
        </div>
        <div className="scan-detail">{scan && !closing ? <>{verbs[scan.step]}… <b>{scan.count.toLocaleString()}</b> found</> : 'Building your library…'}</div>
      </div>
    </div>
  );
}

// Guidance for the common "can't open this folder because it contains system files" error: the
// browser refuses to read C:\Program Files, so we point people at the desktop app, which doesn't
// have that restriction. Web-only (the desktop app hides this).
function ProgramFilesHelp() {
  const code = { background: '#00000066', padding: '1px 5px', borderRadius: 4, fontSize: 12 } as const;
  return (
    <details className="safety" style={{ background: '#14141a', border: '1px solid var(--line)', borderRadius: 9 }}>
      <summary style={{ padding: '11px 13px', fontWeight: 600, fontSize: 13, display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ width: 22, height: 22, borderRadius: 6, background: '#3a3320', color: '#e0c060', display: 'grid', placeItems: 'center', flexShrink: 0, fontWeight: 700 }}>!</span>
        Game on your C: drive? Getting a "contains system files" error?
        <span className="chev" style={{ marginLeft: 'auto', color: 'var(--muted)' }}>▾</span>
      </summary>
      <div style={{ padding: '2px 14px 14px', color: 'var(--muted)', fontSize: 13, lineHeight: 1.6 }}>
        <p>That message comes from your browser, not this tool: for security, browsers won't let web pages read <code style={code}>C:\Program Files</code> (Steam's default location), and they can't override it.</p>
        <p style={{ margin: '10px 0 0' }}>The easy fix is the free <b style={{ color: 'var(--text)' }}>desktop app</b> - the exact same PZ Survivor Studio, installed on your PC. It uses Windows' normal file access instead of the browser's, so it opens your game <b>anywhere, including <code style={code}>C:\Program Files</code></b>, with nothing else to set up.</p>
        <a href={DESKTOP_APP_URL} target="_blank" rel="noopener noreferrer"
          style={{ display: 'inline-block', marginTop: 12, padding: '9px 16px', borderRadius: 8, background: 'var(--accent)', color: '#fff', fontWeight: 600, fontSize: 13, textDecoration: 'none' }}>Download the desktop app →</a>
        <p style={{ margin: '12px 0 0', fontSize: 12.5 }}>It's just as safe: the same tool, it only <b>reads</b> your game files to display them, everything runs on your own machine, and nothing is uploaded unless you choose to share a render. On first launch Windows may say the publisher is unknown (the app isn't code-signed, which is normal for small free tools) - click <b>More info → Run anyway</b>.</p>
      </div>
    </details>
  );
}

// Plain-language explanation of why the tool reads local files and why that is safe.
function SafetyInfo() {
  return (
    <details className="safety" style={{ marginTop: 12, background: '#14141a', border: '1px solid var(--line)', borderRadius: 9 }}>
      <summary style={{ padding: '11px 13px', fontWeight: 600, fontSize: 13, display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ width: 22, height: 22, borderRadius: 6, background: '#1c2748', color: '#7ea6ff', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l8 3.1v5.2c0 4.9-3.4 9.2-8 10.5-4.6-1.3-8-5.6-8-10.5V5.1z" /></svg>
        </span>
        Why does it need my files, and is it safe?
        <span className="chev" style={{ marginLeft: 'auto', color: 'var(--muted)' }}>▾</span>
      </summary>
      <div style={{ padding: '2px 14px 14px', color: 'var(--muted)', fontSize: 13, lineHeight: 1.6 }}>
        {isDesktop ? (
          <>
            <h4>Why it needs your files</h4>
            <p>Project Zomboid stores its characters as 3D models, textures and scripts inside the game's folder (and inside mods). To show and dress a character exactly like the game does, the app has to read those files. To import a character's look, it reads that save's <code>players.db</code>.</p>
            <h4>What it does with them</h4>
            <p>It only <b>reads</b> them, into memory, to build the thumbnails and render the 3D character. Every step - reading files, converting models, drawing the character, exporting images - happens on your own computer.</p>
            <h4>Why it can't harm your files or your game</h4>
            <p><b>Read-only.</b> The app only ever reads your game files to display them. It never creates, writes, moves, renames or deletes anything, so it cannot change or break your game or your saves.</p>
            <p><b>Only what you point it at.</b> It reads only the folders you choose - your game install, your mods, or a save. As a desktop app it uses your operating system's own file access rather than the browser's sandbox, so it can open your game anywhere (including under <code>C:\Program Files</code>) and it remembers your folder so you don't pick it again each time.</p>
            {cloudConfigured ? (
              <p><b>Your game files never leave your machine.</b> Everything runs locally on your PC. Your game files, saves and mods are only ever read and are never uploaded - the only thing that can leave your machine is a render you explicitly choose to share online (which needs you to sign in), and only that render.</p>
            ) : (
              <p><b>Nothing is uploaded.</b> Everything runs locally on your PC; no game file, save or mod is ever sent anywhere.</p>
            )}
            <p><b>You stay in control.</b> Close the app and it stops reading your files. The only things kept are small local caches (thumbnails and converted meshes) on your PC, which you can wipe anytime with the <b>Clear</b> button. They are never sent anywhere.</p>
          </>
        ) : (
          <>
            <h4>Why it needs your files</h4>
            <p>Project Zomboid stores its characters as 3D models, textures and scripts inside the game's folder (and inside workshop mods). To show and dress a character exactly like the game does, the tool has to read those files. To import a character's look, it reads that save's <code>players.db</code>.</p>
            <h4>What it does with them</h4>
            <p>It only <b>reads</b> them, into your browser's memory, to build the thumbnails and render the 3D character. Every step (reading files, converting models, drawing the character, exporting images) happens on your own computer.</p>
            <h4>Why it can't harm your files or your game</h4>
            <p><b>Read-only.</b> The browser only ever grants this page permission to <i>read</i>. It cannot create, write, move, rename or delete anything, and there is no code here that modifies files, so it cannot change or break your game or your saves.</p>
            <p><b>Only the folder you choose.</b> The File System Access API is sandboxed by the browser: the page can see only the exact folder you pick, nothing else on your PC, and only for this tab. The permission isn't remembered, so you grant it again each session.</p>
            {cloudConfigured ? (
              <p><b>Your game files never leave your machine.</b> This is a static page with no server of its own. A strict Content-Security-Policy tells your browser to block every network request except to this app and, only if you choose to sign in, its optional sign-in and sharing service. Your game files, saves and mods are read-only and are never uploaded - the only thing that can ever leave your machine is a render you explicitly click to share, and only that render.</p>
            ) : (
              <p><b>Nothing is uploaded, and the browser enforces it.</b> There is no server behind this; it's a static page. A strict Content-Security-Policy instructs your browser to block <i>any</i> network request except loading the page's own code, so no game file, save or mod can leave your machine even if there were a bug.</p>
            )}
            <p><b>You stay in control.</b> Close the tab and all access ends. The only things kept are small local caches (thumbnails and converted meshes) in your browser's own storage, which you can wipe anytime with the <b>Clear</b> button. They are never sent anywhere.</p>
          </>
        )}
      </div>
    </details>
  );
}

// Small "i" info button that reveals a popover on click - inline field help.
function InfoDot({ text }: { text: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <span style={{ position: 'relative', display: 'inline-flex' }}>
      <button type="button" onClick={() => setOpen((o) => !o)} onBlur={() => window.setTimeout(() => setOpen(false), 150)} aria-label="More info"
        style={{ width: 17, height: 17, borderRadius: 999, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--muted)', fontSize: 11, fontWeight: 700, cursor: 'pointer', padding: 0, lineHeight: '15px' }}>i</button>
      {open && (
        <span style={{ position: 'absolute', top: 22, left: 0, zIndex: 30, width: 290, maxWidth: '80vw', background: '#14141a', border: '1px solid var(--line)', borderRadius: 8, padding: '9px 11px', fontSize: 12, lineHeight: 1.55, color: 'var(--muted)', boxShadow: '0 6px 24px #0009' }}>{text}</span>
      )}
    </span>
  );
}

function FolderChip({ label, name, connected, warn, action, onAction, disabled, hint }: {
  label: string; name?: string; connected: boolean; warn?: string; action: string; onAction: () => void; disabled?: boolean; hint?: React.ReactNode;
}) {
  return (
    <div style={{ flex: '1 1 240px', minWidth: 220, display: 'flex', alignItems: 'center', gap: 11, background: '#14141a', border: '1px solid var(--line)', borderRadius: 9, padding: '11px 12px' }}>
      <div style={{ width: 30, height: 30, borderRadius: 7, display: 'grid', placeItems: 'center', fontSize: 15, flexShrink: 0, background: connected ? '#1e3a24' : warn ? '#3a3320' : '#20202a', color: connected ? '#5fd07a' : warn ? '#e0c060' : 'var(--muted)' }}>{connected ? '✓' : warn ? '!' : '+'}</div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 12, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
          {label}
          {hint && <span className="infoi">i<span className="tip" onClick={(e) => e.stopPropagation()}>{hint}</span></span>}
        </div>
        <div style={{ fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: warn ? '#e0c060' : 'var(--text)' }}>{warn || name || 'not connected'}</div>
      </div>
      <button className="secondary" onClick={onAction} disabled={disabled} style={{ padding: '5px 11px', fontSize: 12.5, flexShrink: 0 }}>{action}</button>
    </div>
  );
}

function CacheInfo() {
  const [bytes, setBytes] = useState<number | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => { setBytes(await storageUsage()); setCount(await idbCache.count().catch(() => null)); }, []);
  useEffect(() => { refresh(); }, [refresh]);
  const clear = useCallback(async () => { setBusy(true); await idbCache.clear(); location.reload(); }, []);
  const mb = bytes != null ? (bytes / 1e6).toFixed(1) + ' MB' : 'n/a';
  return (
    <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--line)', color: 'var(--muted)', fontSize: 12.5, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
      <span>Thumbnail cache <b style={{ color: 'var(--text)' }}>{mb}</b>{count != null ? ` · ${count} thumbnails` : ''}</span>
      <span style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
        <button className="secondary" onClick={refresh} style={{ padding: '4px 10px', fontSize: 12 }}>refresh</button>
        <button className="secondary" onClick={clear} disabled={busy} style={{ padding: '4px 10px', fontSize: 12 }}>{busy ? 'clearing…' : 'Clear'}</button>
      </span>
    </div>
  );
}
