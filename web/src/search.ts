/** A search box's matcher: every word must appear in the text, and a word led by `-` must not. */
export function wordMatcher(query: string): (text: string) => boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const need = words.filter((w) => !w.startsWith('-')), skip = words.filter((w) => w.length > 1 && w.startsWith('-')).map((w) => w.slice(1));
  if (!need.length && !skip.length) return () => true;
  return (text) => { const hay = text.toLowerCase(); return need.every((w) => hay.includes(w)) && !skip.some((w) => hay.includes(w)); };
}
