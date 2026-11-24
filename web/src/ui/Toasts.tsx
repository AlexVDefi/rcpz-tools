import { useEffect, useState } from 'react';

export type ToastKind = 'info' | 'success' | 'error';
export type ToastAction = { label: string; run: () => void };
type Item = { id: number; kind: ToastKind; text: string; action?: ToastAction };

let items: Item[] = [];
let nextId = 1;
const subs = new Set<(v: Item[]) => void>();
const timers = new Map<number, number>();
const emit = () => subs.forEach((f) => f(items));

export function dismissToast(id: number) {
  clearTimeout(timers.get(id)); timers.delete(id);
  items = items.filter((t) => t.id !== id); emit();
}

/** Show a message in the toast region. Errors stay longer and carry an action (Copy by default). */
export function toast(text: string, opts: { kind?: ToastKind; action?: ToastAction } = {}): number {
  if (!text) return 0;
  const kind = opts.kind ?? 'info';
  const action = opts.action ?? (kind === 'error' ? { label: 'Copy', run: () => { void navigator.clipboard?.writeText(text).catch(() => {}); } } : undefined);
  const id = nextId++;
  items = [...items.filter((t) => t.text !== text), { id, kind, text, action }].slice(-4);
  timers.set(id, window.setTimeout(() => dismissToast(id), kind === 'error' ? 12000 : kind === 'success' ? 5000 : 4000));
  emit();
  return id;
}
export const toastError = (text: string, action?: ToastAction) => toast(text, { kind: 'error', action });
export const toastSuccess = (text: string, action?: ToastAction) => toast(text, { kind: 'success', action });

const ERROR_RE = /^(error|export error)\b|\bfail(ed|s)?\b|could ?n[o']t|can't|cannot|isn't in the loaded|not in the loaded|not found in your game|no longer exists|too large|denied/i;
const SUCCESS_RE = /^(downloaded|saved|wrote|exported|sent|copied)\b/i;
/** For callers that only pass text: errors and successes are recognised by their wording. */
export const notify = (text: string) => toast(text, { kind: ERROR_RE.test(text) ? 'error' : SUCCESS_RE.test(text) ? 'success' : 'info' });

const TONE: Record<ToastKind, { border: string; color: string; mark: string }> = {
  info: { border: 'var(--line)', color: 'var(--text)', mark: 'var(--muted)' },
  success: { border: 'var(--ok)', color: 'var(--text)', mark: 'var(--ok)' },
  error: { border: 'var(--danger)', color: 'var(--text)', mark: 'var(--danger)' },
};

export function Toasts() {
  const [list, setList] = useState(items);
  useEffect(() => { subs.add(setList); return () => { subs.delete(setList); }; }, []);
  return (
    <div role="status" aria-live="polite" className="pz-toasts">
      {list.map((t) => (
        <div key={t.id} className="pz-toast" style={{ borderColor: TONE[t.kind].border, color: TONE[t.kind].color }}>
          <span aria-hidden style={{ width: 8, height: 8, borderRadius: 999, flexShrink: 0, background: TONE[t.kind].mark, marginTop: 5 }} />
          <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{t.kind === 'error' && <span className="pz-sr">Error: </span>}{t.text}</span>
          {t.action && <button type="button" className="secondary pz-toast-btn" onClick={() => { t.action!.run(); dismissToast(t.id); }}>{t.action.label}</button>}
          <button type="button" className="pz-toast-x" aria-label="Dismiss" title="Dismiss" onClick={() => dismissToast(t.id)}>
            <svg width={11} height={11} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>
      ))}
    </div>
  );
}
