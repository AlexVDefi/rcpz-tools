import { useState, useEffect } from 'react';

// Reactive phone-sized-viewport check. Drives the mobile layout + the "hosted assets only, no local
// files" path (the File System Access API isn't available on phones anyway). Updates on resize and
// orientation change. Narrow screens, plus short touch screens (a phone on its side is wider than 760px),
// while tablets stay on the desktop layout.
export function useIsMobile(query = '(max-width: 760px), (max-height: 500px) and (pointer: coarse)'): boolean {
  const [match, setMatch] = useState(() => (typeof window !== 'undefined' ? window.matchMedia(query).matches : false));
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setMatch(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);
  return match;
}
