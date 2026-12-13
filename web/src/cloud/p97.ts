import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchP97Characters, type P97Character, type SteamState } from './steam';

const INTENT_KEY = 'pz-p97-intent';
const LINK = /(?:^|[#&])p97(?:&|$)/;

export interface P97State {
  characters: P97Character[];
  loaded: boolean;
  refresh: () => Promise<P97Character[]>;
  auto: boolean;
  clearAuto: () => void;
}

function takeIntent(): boolean {
  try {
    const had = sessionStorage.getItem(INTENT_KEY) === '1';
    sessionStorage.removeItem(INTENT_KEY);
    return had && /(?:^|[#&])steam=/.test(window.location.hash);
  } catch { return false; }
}

export function useP97(steam: SteamState): P97State {
  const [characters, setCharacters] = useState<P97Character[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [auto, setAuto] = useState(takeIntent);
  const token = steam.steamid ? steam.token : null;
  const tokenRef = useRef(token);
  tokenRef.current = token;

  const refresh = useCallback(async () => {
    const t = tokenRef.current;
    if (!t) { setCharacters([]); return []; }
    const list = (await fetchP97Characters(t)).characters ?? [];
    if (tokenRef.current === t) { setCharacters(list); setLoaded(true); }
    return list;
  }, []);

  useEffect(() => {
    setLoaded(false);
    if (!token) { setCharacters([]); return; }
    refresh().catch(() => { if (tokenRef.current === token) { setCharacters([]); setLoaded(true); } });
  }, [token, refresh]);

  // Coming back to the window asks again (at most every 30 s), so a look synced since sign-in shows up.
  useEffect(() => {
    if (!token) return;
    let last = Date.now();
    const onFocus = () => {
      if (Date.now() - last < 30000) return;
      last = Date.now();
      refresh().catch(() => {});
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [token, refresh]);

  // survivor.rcpz.tools/#p97 is the link Project '97 hands its players: sign in with Steam, then pull.
  useEffect(() => {
    if (!LINK.test(window.location.hash)) return;
    history.replaceState(null, '', window.location.pathname + window.location.search);
    if (tokenRef.current) { setAuto(true); return; }
    if (!steam.configured) return;
    try { sessionStorage.setItem(INTENT_KEY, '1'); } catch { /* storage blocked */ }
    steam.signIn();
  }, []);

  const clearAuto = useCallback(() => setAuto(false), []);
  return { characters, loaded, refresh, auto, clearAuto };
}
