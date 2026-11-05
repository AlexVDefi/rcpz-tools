const FALLBACK = { accent: '#5b8cff', ok: '#33cc66', warn: '#ffb034', danger: '#ff6b6b', sel: '#ffd23f', teal: '#33cc99', text: '#e7e7ea', muted: '#9a9aa6' };
export type Tone = keyof typeof FALLBACK;

/** The CSS palette tokens from index.css, for three.js overlays that cannot use var(). */
export function tone(name: Tone): string {
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
    if (/^#[0-9a-f]{6}/i.test(v)) return v.slice(0, 7);
  } catch { /* no DOM: tests */ }
  return FALLBACK[name];
}
export const toneHex = (name: Tone): number => parseInt(tone(name).slice(1), 16);
