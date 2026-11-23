import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

const stack: HTMLElement[] = [];

/** True while any Dialog is open, so global shortcuts leave the scene behind it alone. */
export const dialogOpen = () => stack.length > 0;

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';
const focusables = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.offsetParent !== null || n === document.activeElement);

type DialogProps = {
  /** Esc and a click on the backdrop call this. Leave it out while the dialog must not be dismissed. */
  onClose?: () => void;
  label?: string;
  labelledBy?: string;
  /** A backdrop click closes the dialog. Off for forms that hold typed input. */
  scrimCloses?: boolean;
  zIndex?: number;
  align?: 'center' | 'top';
  scrimStyle?: CSSProperties;
  style?: CSSProperties;
  className?: string;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  children: ReactNode;
};

/** A modal: labelled, traps focus, closes on Esc, and hands focus back to whatever opened it. */
export function Dialog({ onClose, label, labelledBy, scrimCloses = true, zIndex = 400, align = 'center', scrimStyle, style, className, onKeyDown, children }: DialogProps) {
  const panel = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const closeRef = useRef(onClose); closeRef.current = onClose;
  const downOnScrim = useRef(false);

  useEffect(() => {
    const el = panel.current!;
    stack.push(el);
    if (!el.contains(document.activeElement)) (el.querySelector<HTMLElement>('[autofocus], [data-autofocus]') ?? el).focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== el || e.defaultPrevented) return;
      if (e.key === 'Escape') { if (closeRef.current) { e.preventDefault(); closeRef.current(); } return; }
      if (e.key !== 'Tab') return;
      const f = focusables(el);
      if (!f.length) { e.preventDefault(); el.focus(); return; }
      const first = f[0], last = f[f.length - 1], at = document.activeElement;
      if (e.shiftKey && (at === first || at === el || !el.contains(at))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (at === last || !el.contains(at))) { e.preventDefault(); first.focus(); }
    };
    const onFocusIn = (e: FocusEvent) => {
      if (stack[stack.length - 1] !== el) return;
      const t = e.target as Node | null;
      if (t && !el.contains(t)) el.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('focusin', onFocusIn);
      const i = stack.indexOf(el); if (i >= 0) stack.splice(i, 1);
      const top = stack[stack.length - 1];
      // StrictMode's rehearsal cleanup leaves the panel mounted; handing focus back then would undo autoFocus.
      if (!el.isConnected && opener?.isConnected && (!top || top.contains(opener))) opener.focus({ preventScroll: true });
    };
  }, [opener]);

  return (
    <div
      onMouseDown={(e) => { downOnScrim.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (e.target === e.currentTarget && downOnScrim.current && scrimCloses) onClose?.(); downOnScrim.current = false; }}
      style={{ position: 'fixed', inset: 0, background: 'var(--scrim)', zIndex, display: 'flex', alignItems: align === 'top' ? 'flex-start' : 'center', justifyContent: 'center', padding: align === 'top' ? '12vh 16px 16px' : 16, ...scrimStyle }}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label={labelledBy ? undefined : label} aria-labelledby={labelledBy} tabIndex={-1} className={className} onKeyDown={onKeyDown}
        style={{ background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 12, boxShadow: '0 24px 70px var(--scrim)', maxWidth: '96vw', outline: 'none', ...style }}>
        {children}
      </div>
    </div>
  );
}
