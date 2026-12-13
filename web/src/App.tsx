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
import { mergeJobFiles } from './link/merge';
import type { LinkJob } from './link/contract';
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
import { useP97 } from './cloud/p97';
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
import { ShortcutHelp } from './ShortcutHelp';
import type { ProjectInfo } from './ProjectsModal';
import { IconBtn } from './ui/Panel';
import { Dialog, dialogOpen } from './ui/Dialog';
import { Toasts } from './ui/Toasts';
import { UpdateNotice } from './ui/UpdateNotice';
import { IcoAlert, IcoBlocks, IcoCheck, IcoChevron, IcoDownload, IcoExpand, IcoFolder, IcoFolderDown, IcoFolderOpen, IcoGear, IcoGlobe, IcoHelp, IcoHome, IcoLink, IcoPlus, IcoPuzzle, IcoRefresh, IcoSearch, IcoShare, IcoTrash, IcoUser, IcoUsers, IcoX } from './ui/icons';
import logoUrl from './assets/logo.png';
import kofiUrl from './assets/kofi_symbol.svg';

const NAV_H_DESKTOP = 28;
const NAV_H_MOBILE = 36; // touch target
const SM_BTN = { height: 28, padding: '0 10px', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 } as const;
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
  const steamUi = steam.configured ? steam : undefined;
  const p97 = useP97(steam);
  useEffect(() => { if (steam.justArrived && steam.returnTo === 'mods' && !p97.auto) setView('mods'); }, [steam.justArrived]);
  useEffect(() => { if (p97.auto && index != null) setView('character'); }, [p97.auto, index]);
  const [authOpen, setAuthOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState<false | 'camera' | 'keys'>(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  useEffect(() => {
    if (view !== 'character') return;
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== '?' || dialogOpen() || e.ctrlKey || e.metaKey || e.altKey || (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable))) return;
      e.preventDefault(); setKeysOpen(true);
    };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, [view]);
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
        setError("No mods found there. Pick Zomboid/mods, Zomboid/Workshop or Steam's 108600 folder.");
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
    setSourcesOpen(false); setView('overview');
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
  const linkFiles = useRef<{ id: string; files: LinkJob['files'] } | null>(null);
  const hadIndex = useRef(false);
  useEffect(() => { // the Overview is the first-run page: once game files are indexed, the app opens in the editor
    if (index != null && !hadIndex.current) setView((v) => (v === 'overview' ? 'character' : v));
    hadIndex.current = index != null;
  }, [index]);
  useEffect(() => { if ((gunworks.job || gunworks.status === 'mismatch') && index != null) setView('character'); }, [gunworks.job, gunworks.status, index]);
  useEffect(() => {
    const job = gunworks.job;
    if (!job || !linkKey || phase !== 'ready' || !assetSource || linkIndexed === linkKey) return;
    const files = linkFiles.current?.id === job.id ? mergeJobFiles(linkFiles.current.files, job.files) : job.files;
    const sig = files.map((f) => `${f.path}:${f.bytes.length}:${f.bytes.reduce((h, b) => (h * 31 + b) | 0, 0)}`).join('|');
    if (sig === linkFilesSig.current) { setLinkIndexed(linkKey); return; } // same files: a rebuild would only reload the body and drop what it holds
    linkFilesSig.current = sig;
    linkFiles.current = { id: job.id, files };
    linkSources.current = [createMemorySource(files, { id: `gunworks:${linkKey}`, modName: `Gunworks: ${job.pack.name}` })];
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
        setError(`"${h.name}" isn't a Project Zomboid install. Pick the folder with "media" in it.`);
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
    else setError('Folder access denied. Click Reconnect.');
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
  const ico = isMobile ? 17 : 15;
  const replayTour = () => window.dispatchEvent(new Event('pz-replay-tour'));
  const homeButton = <NavBtn title="Overview" onClick={() => setView('overview')}><IcoHome size={ico} /></NavBtn>;
  const mobileCharView = isMobile && view === 'character';
  const pro = proMode && wide && !isMobile && !!ctx;
  const sourcesBody = (
    <>
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap', minHeight: 28 }}>
          <b style={{ fontSize: 13 }}>Sources</b>
          {phase === 'scanning' && <span style={{ color: 'var(--muted)', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}><span className="spinner" />Scanning</span>}
          {relayering && assetSource === 'hosted' && (
            <span style={{ marginLeft: 'auto', color: 'var(--muted)', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}><span className="spinner" />Updating</span>
          )}
          {phase !== 'scanning' && assetSource !== 'hosted' && hostedAvailable && (
            <button className="secondary" onClick={() => useHosted()} style={{ ...SM_BTN, marginLeft: 'auto' }}>Use built-in assets</button>
          )}
        </div>
        {assetSource === 'hosted' ? (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span title="Hosted online. No install needed." style={{ flex: 1, minWidth: 200, fontWeight: 600, fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 8, height: 8, borderRadius: 999, background: 'var(--ok)', display: 'inline-block' }} />
                Built-in vanilla assets
              </span>
              {canUseLocal && <button className="secondary" onClick={useLocalFiles} disabled={phase === 'scanning'} style={SM_BTN}><IcoFolderOpen size={14} />Use my game files</button>}
            </div>

            {(() => {
              const busy = phase === 'scanning';
              const tabs: ModTab[] = [];
              if (hostedMods.length > 0) tabs.push({
                key: 'community', label: 'Community mods', title: 'Community mods', onToggle: toggleHostedMod, onSetMany: setManyHostedMods,
                items: hostedMods.map((m) => ({ id: m.modId, title: m.title, author: m.author, enabled: enabledMods.includes(m.modId), preview: m.preview })),
              });
              if (canUseLocal) tabs.push({
                key: 'local', label: 'Your installed mods', onToggle: toggleLocalMod, onSetMany: setManyLocalMods,
                items: mods.map((m) => ({ id: m.modId, title: m.name, author: m.author, enabled: !disabledLocal.includes(m.modId), poster: m.poster })),
                controls: mods.length > 0 ? (
                  <>
                    <button className="iconbtn" onClick={loadLocalMods} disabled={busy} title="Change mods folder" aria-label="Change mods folder"><IcoFolderOpen size={14} /></button>
                    <button className="iconbtn danger" onClick={clearLocalMods} disabled={busy} title="Unload mods" aria-label="Unload mods"><IcoTrash size={14} /></button>
                  </>
                ) : undefined,
                empty: savedWorkshop ? (
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    <button className="secondary" onClick={reconnectLocalMods} disabled={busy} title="Access resets on reload" style={SM_BTN}><IcoLink size={14} />Reconnect {savedWorkshop.name}</button>
                    <button className="iconbtn" onClick={loadLocalMods} disabled={busy} title="Change mods folder" aria-label="Change mods folder"><IcoFolderOpen size={14} /></button>
                  </div>
                ) : (
                  <button className="secondary" onClick={loadLocalMods} disabled={busy} title="Pick Zomboid/mods, Zomboid/Workshop or Steam's workshop/content/108600 (not under Program Files)" style={SM_BTN}><IcoFolderDown size={14} />Load my mods</button>
                ),
              });
              return tabs.length > 0 ? <ModsPanel tabs={tabs} busy={busy} onTab={setActiveModTab} /> : null;
            })()}
          </>
        ) : (
          <>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <FolderChip label="Game install" name={installHandle?.name} connected={!!installHandle && !needPerm}
                warn={needPerm ? 'Reconnect needed' : undefined} action={needPerm ? 'Reconnect' : (installHandle ? 'Change' : 'Choose')} onAction={needPerm ? reconnect : pickInstall} disabled={phase === 'scanning'}
                hint={<>The folder with <b>media</b> in it. In Steam: right-click <b>Project Zomboid</b> → <b>Manage</b> → <b>Browse local files</b>. Usually <code>Steam\steamapps\common\ProjectZomboid</code>.</>} />
              <FolderChip label="Mods" name={mods.length ? `${mods.length} mods found` : undefined} connected={mods.length > 0}
                action={mods.length ? 'Change' : 'Add'} onAction={pickWorkshop} disabled={phase === 'scanning'}
                hint={<>Optional. Pick <code>Zomboid\mods</code>, <code>Zomboid\Workshop</code> or Steam's <code>workshop\content\108600</code>. Or <code>Zomboid</code> for both.</>} />
            </div>
            {!isDesktop && <div style={{ marginTop: 12 }}><ProgramFilesHelp /></div>}
          </>
        )}
        {error && <p style={{ color: 'var(--danger-soft)', fontSize: 12, margin: '10px 0 0' }}>Error: {error}</p>}
        {/* the safety/why-it-needs-files disclaimer: on the local-files path, or the installed-mods tab */}
        {(assetSource !== 'hosted' || activeModTab === 'local') && <div style={{ marginTop: 12 }}><SafetyInfo /></div>}
      </div>

      {mods.length > 0 && assetSource !== 'hosted' && (
        <div className="card">
          {(() => {
            const busy = phase === 'scanning';
            const tab: ModTab = {
              key: 'local', label: 'Mods', title: 'Mods',
              onToggle: toggleMod, onSetMany: setManyModsLocal, onLabel: 'Active', offLabel: 'Inactive',
              items: mods.map((m) => ({ id: m.key, title: m.name, author: m.author, enabled: activeKeys.includes(m.key), poster: m.poster })),
              note: <>{activeMods.length} of {mods.length} active<span className="infoi">i<span className="tip">{assetSource === 'local' ? 'Changes apply right away.' : 'Pick mods, then scan.'} Mods enabled first win conflicts.</span></span></>,
              status: relayering ? <><span className="spinner" />{scan ? `Updating ${scan.source}/${scan.total}${scan.name ? `: ${scan.name}` : ''}` : 'Updating'}</> : undefined,
              onRescan: installHandle ? applyMods : undefined,
              rescanTitle: assetSource === 'local' ? 'Rescan from disk' : 'Scan game and enabled mods',
            };
            return <ModsPanel tabs={[tab]} busy={busy} divided={false} />;
          })()}
        </div>
      )}

      {index != null && langs.length > 1 && (
        <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <b style={{ fontSize: 13 }}>Item names</b>
          <span style={{ color: 'var(--muted)', fontSize: 12, flex: 1, minWidth: 160 }}>Item and clothing names only, not the app.</span>
          <LanguageSelect langs={langs} value={itemLang} onChange={setItemLang} loading={langLoading} />
        </div>
      )}

      {counts && (
        <div className="card">
          <b style={{ fontSize: 13 }}>Library</b>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 8, margin: '12px 0 4px' }}>
            {([['Clothing', counts.clothing, counts.modClothing ? `${counts.modClothing} modded` : null], ['Held items', counts.held, null], ['Animations', counts.clips, null], ['Hair', `${counts.hairM + counts.hairF}`, `${counts.hairM} M · ${counts.hairF} F`], ['Beards', counts.beards, null]] as const).map(([label, n, sub]) => (
              <div key={label} style={{ background: 'var(--well)', border: '1px solid var(--line)', borderRadius: 8, padding: '12px 14px' }}>
                <div style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.1 }}>{n}</div>
                <div style={{ color: 'var(--muted)', fontSize: 12, marginTop: 2 }}>{label}</div>
                {sub && <div style={{ color: 'var(--accent-text)', fontSize: 11, marginTop: 3 }}>{sub}</div>}
              </div>
            ))}
          </div>
          <CacheInfo />
        </div>
      )}
    </>
  );

  return (
    <div style={{ maxWidth: wide ? 'none' : 1000, margin: wide ? 0 : '0 auto', padding: pro ? 0 : wide ? (isMobile ? '10px 10px' : '14px 20px') : (isMobile ? '14px 12px 30px' : '26px 24px 48px') }}>
      {!pro && <header style={{ position: 'relative', display: 'flex', flexDirection: isMobile ? 'column' : 'row', alignItems: isMobile ? 'stretch' : 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: isMobile ? 8 : 12 }}>
        {/* top row: title (left) and, on mobile, the account + help controls (right) */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, width: isMobile ? '100%' : 'auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: isMobile ? 8 : 12, minWidth: 0 }}>
            <img src={logoUrl} alt="PZ Survivor Studio" width={32} height={32} style={{ width: isMobile ? 28 : 32, height: isMobile ? 28 : 32, borderRadius: 8, objectFit: 'cover', display: 'block', border: '1px solid var(--line)', flexShrink: 0 }} />
            <div style={{ minWidth: 0, fontSize: isMobile ? 14 : 16, fontWeight: 700, lineHeight: 1.1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>PZ Survivor Studio</div>
            {!isMobile && view === 'character' && <ProjectsButton info={projectInfo} onClick={() => setProjectsOpen(true)} />}
          </div>
          {isMobile && (auth.configured || steam.configured || index != null) && (
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
              {mobileCharView ? (
                <>
                  <MobileMenu auth={auth} steam={steam} view={view} setView={setView} onSignIn={() => setAuthOpen(true)} onChangePassword={() => setChangePwOpen(true)} onDeleteAccount={() => setDeleteOpen(true)} />
                  {index != null && <NavBtn title="Sources" active={sourcesOpen} dot={relayering} onClick={() => setSourcesOpen(true)}><IcoBlocks size={ico} /></NavBtn>}
                </>
              ) : (
                <>
                  {index != null && view !== 'character' && (
                    <button onClick={() => setView('character')} title="Back to the editor"
                      style={{ height: NAV_H_MOBILE, padding: '0 16px', fontSize: 13, fontWeight: 600 }}>
                      Editor
                    </button>
                  )}
                  <MobileMenu auth={auth} steam={steam} view={view} setView={setView} onSignIn={() => setAuthOpen(true)} onChangePassword={() => setChangePwOpen(true)} onDeleteAccount={() => setDeleteOpen(true)} />
                </>
              )}
              {view === 'character' && <ProjectsButton info={projectInfo} onClick={() => setProjectsOpen(true)} />}
              {view === 'character' && <NavBtn title="Search (Ctrl+K)" onClick={() => window.dispatchEvent(new Event('pz-search'))}><IcoSearch size={ico} /></NavBtn>}
              {view === 'character' && <NavBtn title="Settings" onClick={() => setSettingsOpen('camera')}><IcoGear size={ico} /></NavBtn>}
              <HelpButton extra={creditLinks} onShortcuts={view === 'character' ? () => setKeysOpen(true) : undefined} onReplayTour={view === 'character' ? replayTour : undefined} />
            </div>
          )}
        </div>
        {!isMobile && (index != null || auth.configured || steam.configured) && (
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            {index != null && view !== 'character' && (
              <button onClick={() => setView('character')} title="Back to the editor" style={{ height: NAV_H_DESKTOP, padding: '0 12px', fontSize: 12, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 6, marginRight: 6 }}><IcoUser size={14} />Editor</button>
            )}
            {index != null && view === 'character' && (
              <button className="secondary" onClick={() => setSourcesOpen(true)} title="Game files, mods and item names" aria-expanded={sourcesOpen}
                style={{ height: NAV_H_DESKTOP, padding: '0 10px', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6, marginRight: 6 }}>
                {relayering ? <span className="spinner" /> : <IcoBlocks size={14} />}Sources
              </button>
            )}
            {view !== 'overview' && homeButton}
            {auth.user && <NavBtn title="Shared renders" active={view === 'shared'} onClick={() => setView('shared')}><IcoShare size={ico} /></NavBtn>}
            {steam.configured && <NavBtn title="Host your mods" active={view === 'mods'} onClick={() => setView('mods')}><IcoPuzzle size={ico} /></NavBtn>}
            {isAdmin && <NavBtn title="Admin" onClick={() => setAdminOpen(true)}><IcoUsers size={ico} /></NavBtn>}
            {(auth.configured || steamUi) && <AccountChip auth={auth} steam={steamUi} from={view} onSignIn={() => setAuthOpen(true)} onChangePassword={() => setChangePwOpen(true)} onDeleteAccount={() => setDeleteOpen(true)} />}
            {view === 'character' && <NavBtn title="Settings" onClick={() => setSettingsOpen('camera')}><IcoGear size={ico} /></NavBtn>}
            {wide && <NavBtn title="Pro mode: hide the header" onClick={() => setProMode(true)}><IcoExpand size={ico} /></NavBtn>}
            <HelpButton onShortcuts={view === 'character' ? () => setKeysOpen(true) : undefined} onReplayTour={view === 'character' ? replayTour : undefined} />
          </div>
        )}
      </header>}

      {settingsOpen && <SettingsModal initialTab={settingsOpen} onClose={() => setSettingsOpen(false)} />}
      {keysOpen && <ShortcutHelp onClose={() => setKeysOpen(false)} onRebind={() => { setKeysOpen(false); setSettingsOpen('keys'); }} />}
      {authOpen && <AuthModal auth={auth} steam={steamUi} from={view} onClose={() => setAuthOpen(false)} />}
      {deleteOpen && auth.user && (
        <DeleteAccountModal auth={auth} uploads={uploads} onClose={() => setDeleteOpen(false)}
          onDeleted={() => { setDeleteOpen(false); setView('overview'); }} />
      )}
      {changePwOpen && auth.user && <PasswordModal auth={auth} mode="change" onClose={() => setChangePwOpen(false)} />}
      {auth.recovery && <PasswordModal auth={auth} mode="recovery" onClose={() => { /* clearRecovery handled inside */ }} />}
      {adminOpen && isAdmin && auth.session && <AdminPanel token={auth.session.access_token} onClose={() => setAdminOpen(false)} />}

      {phase === 'unsupported' && (
        <div className="card" style={{ marginTop: 40, maxWidth: 480, marginInline: 'auto', textAlign: 'center', borderColor: 'var(--danger)' }}>
          <div style={{ display: 'grid', placeItems: 'center', color: 'var(--danger)', marginBottom: 8 }}><IcoAlert size={28} /></div>
          <strong style={{ fontSize: 16 }}>Needs a Chromium browser</strong>
          <p style={{ color: 'var(--muted)', fontSize: 13, margin: '6px 0 0' }}>Use Chrome, Edge, Brave or Opera.</p>
        </div>
      )}

      {phase !== 'unsupported' && view === 'overview' && firstRun && !pendingLocal && isMobile && (
        <section style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', textAlign: 'center', gap: 16, minHeight: 'calc(100dvh - 140px)', padding: '0 6px' }}>
          <img src={`${import.meta.env.BASE_URL}pz-character-2026-07-23T09-04-53.png`} alt="A rendered Project Zomboid survivor" style={{ width: 'auto', maxWidth: 'min(70%, 300px)', maxHeight: '38vh', objectFit: 'contain', filter: 'drop-shadow(0 10px 26px var(--scrim))' }} />
          <div>
            <h2 style={{ fontSize: 16, margin: '0 0 6px', lineHeight: 1.3 }}>Bring your survivors to life</h2>
            <p style={{ color: 'var(--muted)', fontSize: 13, lineHeight: 1.5, margin: 0 }}>Dress, pose and export PNG, GIF or MP4.</p>
          </div>
          <button onClick={() => useHosted()} style={{ height: 40, padding: '0 28px', fontSize: 13, fontWeight: 600 }}>Open the editor</button>
          {error && <p style={{ color: 'var(--danger-soft)', fontSize: 12, margin: 0 }}>Error: {error}</p>}
        </section>
      )}

      {phase !== 'unsupported' && view === 'overview' && firstRun && !pendingLocal && !isMobile && (
        <section style={{ marginTop: 32, maxWidth: 560, marginInline: 'auto', textAlign: 'center' }}>
          <img src={`${import.meta.env.BASE_URL}pz-character-2026-07-23T09-04-53.png`} alt="A rendered Project Zomboid survivor" style={{ display: 'block', margin: '0 auto', width: 'auto', maxHeight: 220, objectFit: 'contain', filter: 'drop-shadow(0 10px 26px var(--scrim))' }} />
          <h2 style={{ fontSize: 16, margin: '14px 0 4px', lineHeight: 1.3 }}>Bring your survivors to life</h2>
          <p style={{ color: 'var(--muted)', fontSize: 13, lineHeight: 1.5, margin: 0 }}>Dress, pose and export PNG, GIF or MP4.</p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap', marginTop: 18 }}>
            {hostedAvailable && (
              <button onClick={() => useHosted()} title="Nothing to install. Works on any device."
                style={{ height: 36, padding: '0 22px', fontSize: 13, fontWeight: 600 }}>Use built-in assets</button>
            )}
            {canUseLocal && (
              <button className={hostedAvailable ? 'secondary' : ''} onClick={pickInstall}
                style={{ height: 36, padding: '0 14px', fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}><IcoFolderOpen />Use my game files</button>
            )}
            {canUseLocal && (
              <span className="infoi">i<span className="tip" style={{ textAlign: 'left' }}>Pick the folder with <code>media/</code>. Your mods load too.{isDesktop ? '' : ' Chromium browsers only.'}</span></span>
            )}
            {hostedAvailable && !fsaSupported && (
              <span className="infoi">i<span className="tip" style={{ textAlign: 'left' }}>Your own files need Chrome, Edge, Brave or Opera on a computer.</span></span>
            )}
          </div>
          {error && <p style={{ color: 'var(--danger-soft)', fontSize: 12, marginTop: 14 }}>Error: {error}</p>}
          {canUseLocal && (
            <div style={{ marginTop: 28, display: 'grid', gap: 8, textAlign: 'left' }}>
              <SafetyInfo />
              {/* the desktop app reads any folder natively, so the browser-only C:\Program Files help is web-only */}
              {!isDesktop && <ProgramFilesHelp />}
            </div>
          )}
        </section>
      )}

      {phase !== 'unsupported' && view === 'overview' && (!firstRun || pendingLocal) && (
        <div className="overview-enter" style={{ marginTop: 16, display: 'grid', gap: 12, gridTemplateColumns: 'minmax(0, 1fr)' }}>
          {sourcesBody}
        </div>
      )}

      {index != null && ctx && (
        <div style={{ marginTop: pro ? 0 : 12, display: view === 'character' ? undefined : 'none' }}><CharacterViewer hidden={view !== 'character'} proMode={pro} onExitProMode={() => setProMode(false)} ctx={ctx} index={index} auth={auth} p97={p97} onRequestSignIn={() => setAuthOpen(true)} uploads={uploads} displayNames={displayNames} onOpenShared={() => setView('shared')}
          gunworks={gunworks} gunworksReady={!!linkKey && linkIndexed === linkKey}
          projectsOpen={projectsOpen} onProjectsClose={() => setProjectsOpen(false)} onOpenProjects={() => setProjectsOpen(true)} onProjectInfo={setProjectInfo} /></div>
      )}

      {view === 'shared' && auth.user && <SharedGallery uploads={uploads} />}

      {view === 'mods' && steam.configured && <ModderDashboard steam={steam} />}

      {/* desktop: fixed corner chip. mobile: folded into the Help popout (see accountAndHelp above). */}
      {!isMobile && !pro && <div className="credit">{creditLinks}</div>}

      {sourcesOpen && index != null && (
        <Dialog onClose={() => setSourcesOpen(false)} labelledBy="sources-title" zIndex={180}
          scrimStyle={{ justifyContent: 'flex-end', alignItems: 'stretch', padding: 0 }}
          style={{ width: 'min(620px, 100vw)', maxWidth: '100vw', height: '100%', borderRadius: 0, borderWidth: '0 0 0 1px', overflow: 'auto', background: 'var(--bg)' }}>
          <ModalHead id="sources-title" title="Sources" onClose={() => setSourcesOpen(false)} />
          <div style={{ display: 'grid', gap: 12, padding: 12 }}>{sourcesBody}</div>
        </Dialog>
      )}
      {overlay && <ScanOverlay scan={scan} closing={overlay === 'out'} hosted={scanHosted} />}
      <Toasts />
      {isDesktop && <UpdateNotice />}
      {!agreedTerms && <TermsGate onAgree={() => { localStorage.setItem('pz-terms-agreed', '1'); setAgreedTerms(true); }} />}
    </div>
  );
}

const MODAL = { width: '100%', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 12, boxShadow: '0 24px 70px var(--scrim)' } as const;
const POPOVER = { position: 'absolute', right: 0, top: 'calc(100% + 6px)', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 8, zIndex: 130, boxShadow: '0 14px 40px var(--scrim)' } as const;
const MENU_ITEM = { display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', padding: '7px 10px', border: 0, borderRadius: 6, background: 'transparent', color: 'var(--text)', fontSize: 12, cursor: 'pointer' } as const;

function NavBtn({ title, onClick, active, dot, children }: { title: string; onClick: () => void; active?: boolean; dot?: boolean; children: ReactNode }) {
  const s = useIsMobile() ? NAV_H_MOBILE : NAV_H_DESKTOP;
  return (
    <button type="button" className="secondary" title={title} aria-label={title} aria-pressed={active} onClick={onClick}
      style={{ position: 'relative', display: 'grid', placeItems: 'center', width: s, height: s, padding: 0, flexShrink: 0, borderRadius: 6,
        borderColor: active ? 'var(--accent)' : 'var(--line)', background: active ? 'var(--accent-soft)' : 'var(--panel)', color: active ? 'var(--accent-text)' : 'var(--text)' }}>
      {children}
      {dot && <span style={{ position: 'absolute', top: -2, right: -2, width: 7, height: 7, borderRadius: 999, background: 'var(--sel)', border: '1px solid var(--well)', pointerEvents: 'none' }} />}
    </button>
  );
}

function ModalHead({ id, title, onClose }: { id?: string; title: ReactNode; onClose: () => void }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 12px 12px 16px', borderBottom: '1px solid var(--line)', flexShrink: 0 }}>
      <span id={id} style={{ flex: 1, minWidth: 0, fontSize: 14, fontWeight: 600 }}>{title}</span>
      <IconBtn small title="Close" onClick={onClose}><IcoX /></IconBtn>
    </div>
  );
}

function useOutsideClose(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: Event) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    window.addEventListener('mousedown', onDoc); window.addEventListener('touchstart', onDoc);
    return () => { window.removeEventListener('mousedown', onDoc); window.removeEventListener('touchstart', onDoc); };
  }, [open, close]);
  return ref;
}

// First-visit (web) / first-launch (desktop) gate: acknowledge that this is an unofficial fan tool and
// agree to the Indie Stone Terms before using it. Shown once, then remembered in localStorage.
function TermsGate({ onAgree }: { onAgree: () => void }) {
  const TERMS = 'https://projectzomboid.com/blog/support/terms-conditions/';
  const p = { color: 'var(--muted)', fontSize: 13, lineHeight: 1.6, margin: '8px 0 0' } as const;
  return (
    <Dialog labelledBy="terms-title" zIndex={600} style={{ ...MODAL, maxWidth: 460, padding: 20 }}>
        <div id="terms-title" style={{ fontSize: 16, fontWeight: 700 }}>Welcome to PZ Survivor Studio</div>
        <p style={{ ...p, marginTop: 10 }}>
          PZ Survivor Studio is an unofficial, non-commercial fan app. It has <b style={{ color: 'var(--text)' }}>no affiliation or connection to The Indie Stone</b>.
          Thanks to The Indie Stone for making <a href="https://projectzomboid.com/" target="_blank" rel="noopener noreferrer">Project Zomboid</a>.
        </p>
        <p style={p}>
          By using this app and its Project Zomboid assets, you agree to the <a href={TERMS} target="_blank" rel="noopener noreferrer">Indie Stone Terms &amp; Conditions</a>. Anything you make with these assets must follow those Terms too.
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
          <button onClick={onAgree} data-autofocus style={{ height: 28, padding: '0 16px', fontSize: 12, fontWeight: 600 }}>I agree</button>
        </div>
    </Dialog>
  );
}

function BurgerIcon({ size = 17 }: { size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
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
  const close = useCallback(() => setOpen(false), []);
  const ref = useOutsideClose(open, close);
  const steamUi = steam.configured ? steam : undefined;
  const item = (label: string, onClick: () => void, danger?: boolean) => (
    <button onClick={() => { setOpen(false); onClick(); }} style={{ ...MENU_ITEM, padding: '10px 12px', fontSize: 13, color: danger ? 'var(--danger-soft)' : 'var(--text)' }}>{label}</button>
  );
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <NavBtn title="Menu" active={open} onClick={() => setOpen((v) => !v)}><BurgerIcon /></NavBtn>
      {open && (
        <div style={{ ...POPOVER, width: 216, padding: 6 }}>
          {view !== 'overview' && item('Overview', () => setView('overview'))}
          {steam.configured && view !== 'mods' && item('Modders', () => setView('mods'))}
          {auth.user && view !== 'shared' && item('Shared', () => setView('shared'))}
          {auth.configured && auth.ready && (auth.user ? (
            <>
              <div style={{ height: 1, background: 'var(--line)', margin: '4px 0' }} />
              <div style={{ fontSize: 11, color: 'var(--muted)', padding: '4px 12px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{auth.user.email || 'Account'}</div>
              {item('Change password', onChangePassword)}
              {item(steamUi?.steamid ? 'Sign out of email' : 'Sign out', () => auth.signOut())}
              {item('Delete account', onDeleteAccount, true)}
            </>
          ) : item(steamUi?.steamid ? 'Sign in with email' : 'Sign in', onSignIn))}
          {steamUi && (steamUi.steamid ? (
            <>
              <div style={{ height: 1, background: 'var(--line)', margin: '4px 0' }} />
              <div style={{ fontSize: 11, color: 'var(--muted)', padding: '4px 12px' }}>Steam {steamUi.steamid}</div>
              {item(auth.user ? 'Sign out of Steam' : 'Sign out', () => steamUi.signOut())}
            </>
          ) : (auth.user || !auth.configured) && item('Sign in with Steam', () => steamUi.signIn(view)))}
        </div>
      )}
    </div>
  );
}

function GithubIcon({ size = 16 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .5C5.73.5.5 5.73.5 12a11.5 11.5 0 0 0 7.86 10.92c.58.1.79-.25.79-.56v-1.95c-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.18 1.18a11 11 0 0 1 5.79 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.58.24 2.75.12 3.04.74.8 1.18 1.83 1.18 3.08 0 4.41-2.69 5.38-5.25 5.67.41.36.78 1.05.78 2.12v3.14c0 .31.2.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.73 18.27.5 12 .5Z" /></svg>;
}
function HistoryIcon({ size = 14 }: { size?: number }) {
  return <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-7" /><path d="M3 3v5h5" /><path d="M12 7v5l3 2" /></svg>;
}

// Player-facing changelog dialog (opened from Help). Content lives in changelog.ts.
function ChangelogModal({ onClose }: { onClose: () => void }) {
  return (
    <Dialog onClose={onClose} labelledBy="changelog-title" zIndex={620} style={{ ...MODAL, maxWidth: 540, maxHeight: '82vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <ModalHead id="changelog-title" title="What's new" onClose={onClose} />
        <div style={{ overflow: 'auto', padding: '0 16px 16px' }}>
          {CHANGELOG.map((e, i) => (
            <div key={i} style={{ marginTop: 12 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 13, fontWeight: 700 }}>{e.title}</span>
                {e.date && <span style={{ fontSize: 11, color: 'var(--muted)' }}>{e.date}</span>}
              </div>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18, color: 'var(--muted)', fontSize: 13, lineHeight: 1.6 }}>
                {e.items.map((it, j) => <li key={j} style={{ marginBottom: 4 }}>{it}</li>)}
              </ul>
            </div>
          ))}
        </div>
    </Dialog>
  );
}

function ProjectsButton({ info, onClick }: { info: ProjectInfo; onClick: () => void }) {
  const mobile = useIsMobile();
  const saved = !!info.name && !info.dirty;
  const state = saved ? 'Saved' : 'Unsaved';
  return (
    <button type="button" className="secondary" onClick={onClick} title="Projects" aria-label={`Projects. ${info.name ?? 'Untitled'}, ${state}`}
      style={{ height: mobile ? NAV_H_MOBILE : NAV_H_DESKTOP, padding: '0 10px', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0, maxWidth: mobile ? 150 : 320, flexShrink: 1 }}>
      <IcoFolder size={mobile ? 17 : 15} />
      {!mobile && <span style={{ fontWeight: 600, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{info.name ?? 'Untitled'}</span>}
      <span style={{ flexShrink: 0, color: saved ? 'var(--muted)' : 'var(--sel)', fontSize: 11 }}>{state}</span>
    </button>
  );
}

function HelpButton({ extra, onShortcuts, onReplayTour }: { extra?: ReactNode; onShortcuts?: () => void; onReplayTour?: () => void }) {
  const [open, setOpen] = useState(false);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useOutsideClose(open, close);
  const size = useIsMobile() ? 17 : 15;
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <NavBtn title="Help" active={open} onClick={() => setOpen((v) => !v)}><IcoHelp size={size} /></NavBtn>
      {open && (
        <div style={{ ...POPOVER, width: 280, padding: 12 }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>Help and feedback</div>
          <div style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 }}>
            Email <a href="mailto:alexredchili@gmail.com">alexredchili@gmail.com</a> or join the Discord.
          </div>
          <a href="https://discord.gg/EEd2QdyYX" target="_blank" rel="noopener noreferrer"
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 12, height: 28, borderRadius: 6, background: '#5865F2', color: 'var(--on-accent)', fontWeight: 600, fontSize: 12, textDecoration: 'none' }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M19.27 5.33A16.7 16.7 0 0 0 15 4l-.2.4c1.9.46 2.78 1.13 3.7 1.96A15.6 15.6 0 0 0 12 5c-2.28 0-4.4.5-6.5 1.36.92-.83 1.96-1.55 3.7-1.96L9 4a16.7 16.7 0 0 0-4.27 1.33C2.36 8.82 1.6 12.75 2 16.63a16.9 16.9 0 0 0 5.06 2.56l.6-.83c-.55-.2-1.06-.45-1.55-.75l.38-.28a11.6 11.6 0 0 0 11.02 0l.38.28c-.49.3-1 .55-1.55.75l.6.83A16.7 16.7 0 0 0 22 16.63c.46-4.5-.73-8.4-2.73-11.3ZM8.9 14.66c-.98 0-1.79-.9-1.79-2s.79-2.02 1.79-2.02 1.8.91 1.79 2.02c0 1.1-.8 2-1.79 2Zm6.2 0c-.98 0-1.79-.9-1.79-2s.79-2.02 1.79-2.02 1.8.91 1.79 2.02c0 1.1-.79 2-1.79 2Z" /></svg>
            Join the Discord
          </a>
          <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
            <button className="secondary" onClick={() => { setOpen(false); setChangelogOpen(true); }}
              style={{ ...SM_BTN, flex: 1, justifyContent: 'center', borderRadius: 6 }}>
              <HistoryIcon />Changelog
            </button>
            {onShortcuts && (
              <button className="secondary" onClick={() => { setOpen(false); onShortcuts(); }} title="Keyboard shortcuts (?)"
                style={{ ...SM_BTN, flex: 1, justifyContent: 'center', borderRadius: 6 }}>Shortcuts</button>
            )}
            <a href={REPO_URL} target="_blank" rel="noopener noreferrer" title="rcpz-tools on GitHub" aria-label="rcpz-tools on GitHub"
              style={{ display: 'grid', placeItems: 'center', width: 28, height: 28, borderRadius: 6, border: '1px solid var(--line)', background: 'var(--panel)', color: 'var(--text)', textDecoration: 'none' }}>
              <GithubIcon size={15} />
            </a>
          </div>
          {onReplayTour && (
            <button className="secondary" onClick={() => { setOpen(false); onReplayTour(); }}
              style={{ ...SM_BTN, width: '100%', marginTop: 6, justifyContent: 'center', borderRadius: 6 }}>Replay tour</button>
          )}
          {extra && <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--line)' }}>{extra}</div>}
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
  const selFont = { fontSize: 12, fontFamily: 'inherit', fontWeight: 400 } as const;
  // A native <select> sizes to its WIDEST option. Measure the SELECTED label instead so the control
  // shrinks to fit the current language (+ room for the dropdown arrow).
  const sizerRef = useRef<HTMLSpanElement>(null);
  const [selW, setSelW] = useState<number>();
  useEffect(() => { if (sizerRef.current) setSelW(sizerRef.current.offsetWidth); }, [label]);
  return (
    <div title="Language for item names only" style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 4, background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 6, height: NAV_H_DESKTOP, padding: '0 2px 0 7px' }}>
      {loading ? <span className="spinner" /> : <span style={{ display: 'grid', color: 'var(--muted)' }}><IcoGlobe size={14} /></span>}
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Item name language"
        style={{ background: 'transparent', color: 'var(--text)', border: 0, cursor: 'pointer', ...selFont, width: selW != null ? selW + 22 : 'auto' }}>
        {langs.map((l) => <option key={l} value={l} style={{ background: 'var(--panel)' }}>{languageLabel(l)}</option>)}
      </select>
      <span ref={sizerRef} aria-hidden style={{ position: 'absolute', left: -9999, top: 0, visibility: 'hidden', whiteSpace: 'nowrap', ...selFont }}>{label}</span>
    </div>
  );
}

// Header account control for the optional online feature: a Sign in button when logged out, or
// the signed-in email as a small menu (Sign out / Delete account) when logged in.
function AccountChip({ auth, steam, from, onSignIn, onChangePassword, onDeleteAccount }: { auth: AuthState; steam?: SteamState; from: View; onSignIn: () => void; onChangePassword: () => void; onDeleteAccount: () => void }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useOutsideClose(open, close);
  if (auth.configured && !auth.ready) return null;
  const steamid = steam?.steamid ?? null;
  if (!auth.user && !steamid) return <NavBtn title="Sign in" onClick={onSignIn}><IcoUser /></NavBtn>;
  const email = auth.user ? auth.user.email || 'Account' : null;
  const head = { fontSize: 11, color: 'var(--muted)', padding: '6px 10px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const;
  const rule = <div style={{ height: 1, background: 'var(--line)', margin: '4px 0' }} />;
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <NavBtn title={`Account: ${email ?? 'Steam'}`} active={open} onClick={() => setOpen((v) => !v)}><IcoUser /></NavBtn>
      {open && (
        <div style={{ ...POPOVER, width: 210, padding: 4, zIndex: 120 }}>
          {email ? (
            <>
              <div title={email} style={head}>{email}</div>
              <button onClick={() => { setOpen(false); onChangePassword(); }} style={MENU_ITEM}>Change password</button>
              <button onClick={() => { setOpen(false); auth.signOut(); }} style={MENU_ITEM}>{steamid ? 'Sign out of email' : 'Sign out'}</button>
            </>
          ) : auth.configured && <button onClick={() => { setOpen(false); onSignIn(); }} title="For sharing renders" style={MENU_ITEM}>Sign in with email</button>}
          {steam && (
            <>
              {rule}
              {steamid ? (
                <>
                  <div title={steamid} style={head}>Steam {steamid}</div>
                  <button onClick={() => { setOpen(false); steam.signOut(); }} style={MENU_ITEM}>{email ? 'Sign out of Steam' : 'Sign out'}</button>
                </>
              ) : <button onClick={() => { setOpen(false); steam.signIn(from); }} title="Your mods and your Project '97 character" style={MENU_ITEM}>Sign in with Steam</button>}
            </>
          )}
          {email && (
            <>
              {rule}
              <button onClick={() => { setOpen(false); onDeleteAccount(); }} title="Delete your account and shares" style={{ ...MENU_ITEM, color: 'var(--danger-soft)' }}>Delete account</button>
            </>
          )}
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
        <div className="scan-title">{closing ? 'Ready' : hosted ? 'Loading built-in assets' : 'Scanning your game files'}</div>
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
  const code = { background: 'var(--panel)', padding: '1px 5px', borderRadius: 4, fontSize: 12 } as const;
  return (
    <details className="safety" style={DETAILS}>
      <summary style={SUMMARY}>
        <span style={{ ...BADGE, color: 'var(--warn)' }}><IcoAlert size={13} /></span>
        Getting a "contains system files" error?
        <span className="chev" style={{ marginLeft: 'auto', color: 'var(--muted)' }}><IcoChevron /></span>
      </summary>
      <div style={DETAILS_BODY}>
        <p>Browsers block web pages from reading <code style={code}>C:\Program Files</code>, where Steam installs games by default.</p>
        <p style={{ margin: '10px 0 0' }}>Use the free <b style={{ color: 'var(--text)' }}>desktop app</b>. It can open your game from <b>any folder, including <code style={code}>C:\Program Files</code></b>.</p>
        <a href={DESKTOP_APP_URL} target="_blank" rel="noopener noreferrer"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 12, height: 28, padding: '0 12px', borderRadius: 6, background: 'var(--accent)', color: 'var(--on-accent)', fontWeight: 600, fontSize: 12, textDecoration: 'none' }}><IcoDownload size={14} />Get the desktop app</a>
        <p style={{ margin: '12px 0 0', fontSize: 12 }}>It only <b>reads</b> your game files, runs on your PC, and uploads nothing unless you share a render. Windows may warn on first launch because the app isn't code-signed. Click <b>More info → Run anyway</b>.</p>
      </div>
    </details>
  );
}

// Plain-language explanation of why the tool reads local files and why that is safe.
function SafetyInfo() {
  return (
    <details className="safety" style={DETAILS}>
      <summary style={SUMMARY}>
        <span style={{ ...BADGE, background: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l8 3.1v5.2c0 4.9-3.4 9.2-8 10.5-4.6-1.3-8-5.6-8-10.5V5.1z" /></svg>
        </span>
        Why does it need my files, and is it safe?
        <span className="chev" style={{ marginLeft: 'auto', color: 'var(--muted)' }}><IcoChevron /></span>
      </summary>
      <div style={DETAILS_BODY}>
        {isDesktop ? (
          <>
            <h4>Why it needs your files</h4>
            <p>Survivors are made of 3D models, textures and scripts in the game folder and in mods. The app reads those to show them like the game does. Importing a character reads that save's <code>players.db</code>.</p>
            <h4>What it does with them</h4>
            <p>It <b>reads</b> them into memory to make thumbnails and render the survivor. Everything, exports included, happens on your computer.</p>
            <h4>Why it can't harm your game</h4>
            <p><b>Read-only.</b> It never changes, moves or deletes your game files or saves. It only writes exports and projects to a folder you pick, and its Gunworks Studio link files to <code>%APPDATA%\rcpz-link</code>.</p>
            <p><b>Only what you pick.</b> It reads only the folders you choose: your game, your mods or a save. Unlike the browser version it can open any folder, including <code>C:\Program Files</code>, and it remembers your folder for next time.</p>
            {cloudConfigured ? (
              <p><b>Your game files never leave your PC.</b> Game files, saves and mods are never uploaded. Only a render you choose to share online can leave, after you sign in.</p>
            ) : (
              <p><b>Nothing is uploaded.</b> Everything runs on your PC. No game file, save or mod is ever sent anywhere.</p>
            )}
            <p><b>You stay in control.</b> Close the app and it stops reading your files. Your projects, saved animations and characters, settings and a cache of thumbnails and meshes stay on this PC and are never sent anywhere. Clear the cache with the trash button next to <b>Thumbnail cache</b>.</p>
          </>
        ) : (
          <>
            <h4>Why it needs your files</h4>
            <p>Survivors are made of 3D models, textures and scripts in the game folder and in Workshop mods. The tool reads those to show them like the game does. Importing a character reads that save's <code>players.db</code>.</p>
            <h4>What it does with them</h4>
            <p>It <b>reads</b> them into your browser's memory to make thumbnails and render the survivor. Everything, exports included, happens on your computer.</p>
            <h4>Why it can't harm your game</h4>
            <p><b>Read-only.</b> The browser only gives this page <i>read</i> access, and there's no code here that changes files. It can't create, write, move, rename or delete anything, so it can't break your game or saves.</p>
            <p><b>Only the folder you pick.</b> The browser lets the page see just that folder, nothing else on your PC, and only in this tab. It remembers which folder, but you allow access again each session.</p>
            {cloudConfigured ? (
              <p><b>Your game files never leave your PC.</b> This is a static page with no server of its own. A strict Content-Security-Policy makes your browser block every request except to this app{hostedAvailable ? ', its asset server, Workshop thumbnails' : ''} and its optional sign-in and sharing service. Game files, saves and mods are never uploaded. The only thing that can leave is a render you choose to share.</p>
            ) : (
              <p><b>Nothing is uploaded, and the browser enforces it.</b> This is a static page with no server. A strict Content-Security-Policy makes your browser block <i>every</i> request except the page's own code{hostedAvailable ? ', its asset server and Workshop thumbnails' : ''}, so no game file, save or mod can leave your PC, even through a bug.</p>
            )}
            <p><b>You stay in control.</b> Close the tab and all access ends. Your projects, saved animations and characters, settings and a cache of thumbnails and meshes stay in this browser and are never sent anywhere. Clear the cache with the trash button next to <b>Thumbnail cache</b>.</p>
          </>
        )}
      </div>
    </details>
  );
}

function FolderChip({ label, name, connected, warn, action, onAction, disabled, hint }: {
  label: string; name?: string; connected: boolean; warn?: string; action: string; onAction: () => void; disabled?: boolean; hint?: ReactNode;
}) {
  return (
    <div style={{ flex: '1 1 240px', minWidth: 220, display: 'flex', alignItems: 'center', gap: 12, background: 'var(--well)', border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px' }}>
      <div style={{ width: 28, height: 28, borderRadius: 6, display: 'grid', placeItems: 'center', flexShrink: 0, background: 'var(--raised)', color: connected ? 'var(--ok)' : warn ? 'var(--warn)' : 'var(--muted)' }}>
        {connected ? <IcoCheck size={14} /> : warn ? <IcoAlert size={14} /> : <IcoPlus size={14} />}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 11, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
          {label}
          {hint && <span className="infoi">i<span className="tip" onClick={(e) => e.stopPropagation()}>{hint}</span></span>}
        </div>
        <div style={{ fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: warn ? 'var(--warn)' : 'var(--text)' }}>{warn || name || 'Not connected'}</div>
      </div>
      <button className="secondary" onClick={onAction} disabled={disabled} style={SM_BTN}>{action}</button>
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
    <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--line)', color: 'var(--muted)', fontSize: 12, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      <span>Thumbnail cache <b style={{ color: 'var(--text)' }}>{mb}</b>{count != null ? ` · ${count} thumbnails` : ''}</span>
      <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
        <button className="iconbtn" onClick={refresh} title="Refresh cache size" aria-label="Refresh cache size"><IcoRefresh size={14} /></button>
        <button className="iconbtn danger" onClick={clear} disabled={busy} title="Clear cache (reloads the page)" aria-label="Clear cache">{busy ? <span className="spinner" /> : <IcoTrash size={14} />}</button>
      </span>
    </div>
  );
}

const DETAILS = { background: 'var(--well)', border: '1px solid var(--line)', borderRadius: 8 } as const;
const SUMMARY = { padding: '10px 12px', fontWeight: 600, fontSize: 13, display: 'flex', alignItems: 'center', gap: 8 } as const;
const BADGE = { width: 22, height: 22, borderRadius: 6, background: 'var(--raised)', display: 'grid', placeItems: 'center', flexShrink: 0 } as const;
const DETAILS_BODY = { padding: '2px 14px 14px', color: 'var(--muted)', fontSize: 13, lineHeight: 1.6 } as const;
