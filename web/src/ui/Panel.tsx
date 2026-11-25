import { Children, createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { useWheelStep } from './wheel';

export type PanelId = 'equip' | 'scene' | 'camera' | 'pose' | 'physics' | 'model' | 'prop';
export type FloatPos = { x: number; y: number };

export type PanelLayout = {
  isMobile: boolean;
  top: number;
  bottom: number;
  width: number;
  height: number;
  floating: Partial<Record<PanelId, FloatPos>>;
  order: PanelId[];
  detach: (id: PanelId, width: number) => void;
  dock: (id: PanelId) => void;
  move: (id: PanelId, pos: FloatPos) => void;
  focus: (id: PanelId) => void;
  sheetOpen: boolean;
  setSheetOpen: (v: boolean) => void;
  tabs?: { id: PanelId; label: string }[];
  show?: (id: PanelId) => void;
  inFlow?: boolean; // rendered inside a docked column rather than over the viewport

};

const FLOAT_KEY = 'pz-panels-floating';
const loadFloating = (): Partial<Record<PanelId, FloatPos>> => { try { return JSON.parse(localStorage.getItem(FLOAT_KEY) || '{}'); } catch { return {}; } };
const saveFloating = (f: Partial<Record<PanelId, FloatPos>>) => { try { localStorage.setItem(FLOAT_KEY, JSON.stringify(f)); } catch { /* a per-viewer convenience only */ } };

export const PanelLayoutContext = createContext<PanelLayout | null>(null);

/** One docked slot under the toolbar column and above the timeline; any panel can be torn off into a window that remembers where it was left. */
export function usePanelLayout(viewport: RefObject<HTMLElement | null>, toolbar: RefObject<HTMLElement | null>, bottomBarH: number, isMobile: boolean): PanelLayout {
  const [size, setSize] = useState({ width: 0, height: 0, top: 54 });
  const [floating, setFloating] = useState(loadFloating);
  const [order, setOrder] = useState<PanelId[]>([]);
  const [sheetOpen, setSheetOpen] = useState(true);
  useLayoutEffect(() => {
    const v = viewport.current, t = toolbar.current; if (!v) return;
    const measure = () => {
      const vr = v.getBoundingClientRect(), tr = t?.getBoundingClientRect();
      setSize({ width: vr.width, height: vr.height, top: tr ? Math.round(tr.bottom - vr.top + 8) : 54 });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(v); if (t) ro.observe(t);
    return () => ro.disconnect();
  }, [viewport, toolbar]);
  const update = useCallback((fn: (f: Partial<Record<PanelId, FloatPos>>) => Partial<Record<PanelId, FloatPos>>) => setFloating((f) => { const n = fn(f); saveFloating(n); return n; }), []);
  const focus = useCallback((id: PanelId) => setOrder((o) => (o[o.length - 1] === id ? o : [...o.filter((x) => x !== id), id])), []);
  return {
    isMobile, top: size.top, bottom: bottomBarH + 24, width: size.width, height: size.height, floating: isMobile ? {} : floating, order,
    detach: (id) => { update((f) => ({ ...f, [id]: f[id] ?? { x: 12, y: size.top } })); focus(id); }, // the character stands mid-view, so a torn-off window starts at the left edge
    dock: (id) => update((f) => { const n = { ...f }; delete n[id]; return n; }),
    move: (id, pos) => update((f) => ({ ...f, [id]: pos })),
    focus,
    sheetOpen, setSheetOpen,
  };
}

export const useMobileUI = () => !!useContext(PanelLayoutContext)?.isMobile;

export function useIsFloating(id: PanelId): boolean {
  const L = useContext(PanelLayoutContext);
  return !!L?.floating[id];
}

type PanelProps = { id: PanelId; title: ReactNode; sub?: ReactNode; width?: number; actions?: ReactNode; footer?: ReactNode; onClose: () => void; children: ReactNode; tour?: string; closeTitle?: string };

export function Panel({ id, title, sub, width = 320, actions, footer, onClose, children, tour, closeTitle }: PanelProps) {
  const L = useContext(PanelLayoutContext);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  if (!L) return null;
  if (L.inFlow && !L.floating[id]) return (
    <section data-tour={tour} aria-label={typeof title === 'string' ? title : undefined} style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <PanelHeader L={L} id={id} title={title} sub={sub} actions={actions} onClose={onClose} closeTitle={closeTitle} w={width} />
      <div className="pz-quiet" style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', overflowX: 'hidden', padding: '10px 12px 12px' }}>{children}</div>
      {footer && <footer style={{ flexShrink: 0, borderTop: '1px solid var(--line)', padding: '8px 12px', background: 'var(--well)' }}>{footer}</footer>}
    </section>
  );
  if (L.isMobile) return <Sheet L={L} id={id} title={title} sub={sub} actions={actions} footer={footer} onClose={onClose} tour={tour} closeTitle={closeTitle}>{children}</Sheet>;
  const w = width;
  const fl = L.floating[id];
  const clampX = (x: number) => Math.min(Math.max(8, x), Math.max(8, L.width - w - 8));
  const clampY = (y: number) => Math.min(Math.max(8, y), Math.max(8, L.height - L.bottom - 80));
  const place: CSSProperties = fl
    ? { left: clampX(fl.x), top: clampY(fl.y), maxHeight: Math.max(120, L.height - clampY(fl.y) - L.bottom), zIndex: 20 + Math.max(0, L.order.indexOf(id)) }
    : { right: L.isMobile ? 6 : 12, top: L.top, maxHeight: Math.max(120, L.height - L.top - L.bottom), zIndex: 10 };
  const onDown = (e: React.PointerEvent) => {
    if (!fl || e.button !== 0 || (e.target as HTMLElement).closest('button,input,select')) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = { dx: e.clientX - clampX(fl.x), dy: e.clientY - clampY(fl.y) };
  };
  const onMove = (e: React.PointerEvent) => { const d = drag.current; if (d) L.move(id, { x: clampX(e.clientX - d.dx), y: clampY(e.clientY - d.dy) }); };
  const onUp = () => { drag.current = null; };
  return (
    <section data-tour={tour} aria-label={typeof title === 'string' ? title : undefined} onPointerDownCapture={() => fl && L.focus(id)}
      style={{ position: 'absolute', ...place, width: w, display: 'flex', flexDirection: 'column', background: 'var(--float)', border: '1px solid var(--line)', borderRadius: 8, boxShadow: fl ? '0 18px 40px -12px rgba(0,0,0,.8)' : '0 12px 34px -14px rgba(0,0,0,.7)', overflow: 'hidden' }}>
      <header onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onLostPointerCapture={onUp}
        style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 8px 8px 12px', borderBottom: '1px solid var(--line)', cursor: fl ? 'move' : 'default', userSelect: 'none', flexShrink: 0 }}>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'baseline', gap: 7 }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap' }}>{title}</span>
          {sub && <span style={{ fontSize: 11, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sub}</span>}
        </div>
        {actions}
        {!L.isMobile && (
          <IconBtn small title={fl ? 'Dock' : 'Pop out'} onClick={() => (fl ? L.dock(id) : L.detach(id, w))}>
            {fl ? <IcoDock /> : <IcoDetach />}
          </IconBtn>
        )}
        <IconBtn small title={closeTitle ?? 'Close'} onClick={onClose}><IcoClose /></IconBtn>
      </header>
      <div className="pz-quiet" style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', overflowX: 'hidden', padding: '10px 12px 12px' }}>{children}</div>
      {footer && <footer style={{ flexShrink: 0, borderTop: '1px solid var(--line)', padding: '8px 12px', background: 'var(--well)' }}>{footer}</footer>}
    </section>
  );
}

function PanelHeader({ L, id, title, sub, actions, onClose, closeTitle, w }: { L: PanelLayout; id: PanelId; title: ReactNode; sub?: ReactNode; actions?: ReactNode; onClose: () => void; closeTitle?: string; w: number }) {
  return (
    <header style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 8px 8px 12px', borderBottom: '1px solid var(--line)', flexShrink: 0 }}>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'baseline', gap: 7 }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap' }}>{title}</span>
        {sub && <span style={{ fontSize: 11, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sub}</span>}
      </div>
      {actions}
      <IconBtn small title="Pop out" onClick={() => L.detach(id, w)}><IcoDetach /></IconBtn>
      <IconBtn small title={closeTitle ?? 'Close'} onClick={onClose}><IcoClose /></IconBtn>
    </header>
  );
}

/** On a phone every panel is one bottom sheet above the timeline: tabs switch panels, the grab bar folds it down to its header so the character stays in view. */
function Sheet({ L, id, title, sub, actions, footer, onClose, children, tour, closeTitle }: Omit<PanelProps, 'width'> & { L: PanelLayout }) {
  const open = L.sheetOpen, tabs = L.tabs ?? [];
  const bottom = Math.max(6, L.bottom - 18), side = L.width > L.height * 1.25; // a phone on its side is too short to stack a sheet over the timeline
  const place: CSSProperties = side
    ? { right: 6, top: L.top, width: Math.min(380, Math.round(L.width * 0.5)), maxHeight: L.height - L.top - 6 }
    : { left: 6, right: 6, bottom, maxHeight: open ? Math.max(160, Math.min(L.height * 0.48, L.height - L.top - bottom)) : undefined };
  return (
    <section data-tour={tour} aria-label={typeof title === 'string' ? title : undefined}
      style={{ position: 'absolute', ...place, zIndex: 25, display: 'flex', flexDirection: 'column', background: 'var(--float)', border: '1px solid var(--line)', borderRadius: 12, boxShadow: '0 -10px 30px -12px rgba(0,0,0,.8)', overflow: 'hidden' }}>
      <button type="button" onClick={() => L.setSheetOpen(!open)} aria-label={open ? 'Fold panel' : 'Open panel'} aria-expanded={open}
        style={{ flexShrink: 0, height: 20, padding: 0, background: 'none', border: 'none', display: 'grid', placeItems: 'center', cursor: 'pointer', touchAction: 'none' }}>
        <span style={{ width: 40, height: 4, borderRadius: 999, background: 'var(--line)' }} />
      </button>
      <header style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 6px 8px 10px', borderBottom: open ? '1px solid var(--line)' : 'none', flexShrink: 0 }}>
        {tabs.length > 1 ? (
          <div role="tablist" style={{ flex: 1, minWidth: 0, display: 'flex', gap: 4, overflowX: 'auto', scrollbarWidth: 'none' }}>
            {tabs.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={t.id === id} onClick={() => { L.show?.(t.id); L.setSheetOpen(true); }}
                style={{ flexShrink: 0, height: 36, padding: '0 11px', borderRadius: 999, fontSize: 13, fontWeight: 600, border: `1px solid ${t.id === id ? 'var(--accent)' : 'var(--line)'}`, background: t.id === id ? 'var(--raised)' : 'var(--panel)', color: 'var(--text)', cursor: 'pointer', whiteSpace: 'nowrap' }}>{t.label}</button>
            ))}
          </div>
        ) : (
          <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'baseline', gap: 7 }}>
            <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap' }}>{title}</span>
            {sub && <span style={{ fontSize: 12, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sub}</span>}
          </div>
        )}
        {tabs.length <= 1 && actions}
        {tabs.length <= 1 && <IconBtn small title={closeTitle ?? 'Close'} onClick={onClose}><IcoClose /></IconBtn>}
      </header>
      {open && <div className="pz-quiet" style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', overflowX: 'hidden', padding: '10px 14px 14px', overscrollBehavior: 'contain' }}>{children}</div>}
      {open && footer && <footer style={{ flexShrink: 0, borderTop: '1px solid var(--line)', padding: '8px 12px', background: 'var(--well)' }}>{footer}</footer>}
    </section>
  );
}

const SEC_KEY = 'pz-sections';
const loadSections = (): Record<string, boolean> => { try { return JSON.parse(localStorage.getItem(SEC_KEY) || '{}'); } catch { return {}; } };

/** Open state of a collapsible section, kept per viewer across sessions. */
export function useSection(id: string, defaultOpen = true): [boolean, () => void] {
  const [open, setOpen] = useState(() => loadSections()[id] ?? defaultOpen);
  useEffect(() => { if (!id) return; try { localStorage.setItem(SEC_KEY, JSON.stringify({ ...loadSections(), [id]: open })); } catch { /* per-viewer only */ } }, [id, open]);
  return [open, () => setOpen((v) => !v)];
}

/** A titled row: icon, name, its current state and one action, with the details folded away under it. */
export function Row({ id, icon, name, nameTitle, state, stateTitle, on, action, warn, defaultOpen = false, open: openProp, onToggle, dim, children }: {
  id: string; icon?: ReactNode; name: ReactNode; nameTitle?: string; state?: ReactNode; stateTitle?: string; on?: boolean;
  action?: ReactNode; warn?: ReactNode; defaultOpen?: boolean; open?: boolean; onToggle?: () => void; dim?: boolean; children?: ReactNode;
}) {
  const [stored, toggleStored] = useSection(openProp === undefined ? id : '', defaultOpen);
  const o = openProp ?? stored, toggle = onToggle ?? toggleStored;
  const m = useMobileUI(), more = Children.toArray(children).length > 0, open = o && more;
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: m ? 48 : 40 }}>
        <button type="button" onClick={more ? toggle : undefined} aria-expanded={more ? open : undefined} disabled={!more} title={nameTitle}
          style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', background: 'none', border: 'none', cursor: more ? 'pointer' : 'default', color: 'var(--text)', textAlign: 'left', opacity: 1 }}>
          {icon && <span style={{ display: 'grid', color: on === false ? 'var(--muted)' : 'var(--text)', flexShrink: 0 }}>{icon}</span>}
          <span style={{ fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flexShrink: 0, maxWidth: '70%', opacity: dim ? 0.45 : 1 }}>{name}</span>
          {state != null && <span title={stateTitle} style={{ fontSize: 11, color: on ? 'var(--text)' : 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{state}</span>}
          {more && <span style={{ display: 'grid', color: 'var(--muted)', flexShrink: 0, marginLeft: 'auto' }}><IcoChev open={open} /></span>}
        </button>
        {action}
      </div>
      {warn}
      {open && <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingBottom: 12 }}>{children}</div>}
    </div>
  );
}

export function Section({ id, label, defaultOpen = true, right, icon, state, children }: { id: string; label: ReactNode; defaultOpen?: boolean; right?: ReactNode; icon?: ReactNode; state?: ReactNode; children: ReactNode }) {
  return <Row id={id} icon={icon} name={label} state={state} action={right} defaultOpen={defaultOpen}>{children}</Row>;
}

export const Line = ({ children, title }: { children: ReactNode; title?: string }) => <div title={title} style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>{children}</div>;
export const Gap = () => <span style={{ flex: 1 }} />;
/** Equal columns of fields, e.g. X Y Z. */
export const Fields = ({ cols, children }: { cols: number; children: ReactNode }) => <div style={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: 6 }}>{children}</div>;
const IcoChev = ({ open }: { open: boolean }) => <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .12s' }}><path d="M6 9l6 6 6-6" /></svg>;

export function Switch({ on, onChange, label, title, disabled }: { on: boolean; onChange: (v: boolean) => void; label: ReactNode; title?: string; disabled?: boolean }) {
  const m = useMobileUI(), tw = m ? 40 : 28, th = m ? 24 : 16;
  return (
    <button type="button" role="switch" aria-checked={on} disabled={disabled} title={title} onClick={() => onChange(!on)}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: 0, background: 'none', border: 'none', cursor: disabled ? 'default' : 'pointer', color: disabled ? 'var(--muted)' : 'var(--text)', fontSize: 12, opacity: disabled ? 0.55 : 1, whiteSpace: 'nowrap' }}>
      <span style={{ position: 'relative', width: tw, height: th, borderRadius: 999, flexShrink: 0, background: on ? 'var(--accent)' : 'var(--line)', transition: 'background .12s' }}>
        <span style={{ position: 'absolute', top: 2, left: on ? tw - th + 2 : 2, width: th - 4, height: th - 4, borderRadius: 999, background: 'var(--text)', transition: 'left .12s' }} />
      </span>
      {label}
    </button>
  );
}

export function IconBtn({ onClick, title, active, disabled, small, badge, dot, children }: { onClick: () => void; title: string; active?: boolean; disabled?: boolean; small?: boolean; badge?: string; dot?: boolean; children: ReactNode }) {
  const m = useMobileUI(), s = m ? (small ? 36 : 40) : small ? 24 : 28;
  return (
    <button type="button" className="secondary" onClick={onClick} title={title} aria-label={title} aria-pressed={active} disabled={disabled}
      style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4, height: s, minWidth: s, padding: badge ? '0 7px' : 0, flexShrink: 0, borderRadius: 6,
        border: `1px solid ${active ? 'var(--accent)' : small ? 'transparent' : 'var(--line)'}`, background: active ? 'var(--accent-soft)' : small ? 'transparent' : 'var(--panel)',
        color: active ? 'var(--accent-text)' : small ? 'var(--muted)' : 'var(--text)', opacity: disabled ? 0.4 : 1, cursor: disabled ? 'default' : 'pointer' }}>
      {children}{badge && <span style={{ fontSize: 11, color: active ? 'var(--accent-text)' : 'var(--muted)' }}>{badge}</span>}
      {dot && <span style={{ position: 'absolute', top: -2, right: -2, width: 7, height: 7, borderRadius: 999, background: 'var(--sel)', border: '1px solid var(--well)', pointerEvents: 'none' }} />}
    </button>
  );
}

export function SliderRow({ label, value, min, max, step, digits = 0, onChange }: { label: string; value: number; min: number; max: number; step: number; digits?: number; onChange: (v: number) => void }) {
  const m = useMobileUI();
  return (
    <div style={{ display: 'grid', gridTemplateColumns: m ? '16px 1fr 64px' : '14px 1fr 52px', alignItems: 'center', gap: m ? 12 : 8, height: m ? 40 : 24 }}>
      <span style={{ fontSize: 11, color: 'var(--muted)' }}>{label}</span>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} style={{ width: '100%', minWidth: 0, margin: 0, accentColor: 'var(--accent)' }} />
      <input type="number" aria-label={`${label} value`} step={step} value={Number(value.toFixed(digits))} onChange={(e) => onChange(Number(e.target.value))}
        style={{ width: '100%', boxSizing: 'border-box', fontSize: 11, padding: '3px 5px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)' }} />
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, disabled }: { value: T; options: { id: T; label: string; title?: string; disabled?: boolean }[]; onChange: (v: T) => void; disabled?: boolean }) {
  const m = useMobileUI();
  return (
    <div role="radiogroup" className="pz-group" style={{ display: 'flex', opacity: disabled ? 0.5 : 1 }}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={o.id === value} title={o.title} disabled={disabled || o.disabled} onClick={() => onChange(o.id)}
          className={`pz-seg${m ? ' pz-mobile' : ''}`} style={{ flex: 1 }}>{o.label}</button>
      ))}
    </div>
  );
}

export function Chip({ on, onChange, label, title }: { on: boolean; onChange: (v: boolean) => void; label: string; title?: string }) {
  const m = useMobileUI();
  return (
    <button type="button" aria-pressed={on} title={title} onClick={() => onChange(!on)}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: m ? 36 : 26, padding: '0 10px', borderRadius: 999, fontSize: m ? 13 : 12, cursor: 'pointer', whiteSpace: 'nowrap',
        border: `1px solid ${on ? 'var(--accent)' : 'var(--line)'}`, background: 'var(--panel)', color: on ? 'var(--text)' : 'var(--muted)' }}>
      <span style={{ width: 8, height: 8, borderRadius: 999, background: on ? 'var(--accent)' : 'transparent', border: on ? 'none' : '1px solid var(--muted)' }} />{label}
    </button>
  );
}

/** A small menu that opens above its button (it lives in panel footers). */
export function Menu({ label, items }: { label: ReactNode; items: { label: string; onClick: () => void; badge?: string }[] }) {
  const [open, setOpen] = useState(false);
  const m = useMobileUI();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', off);
    return () => window.removeEventListener('pointerdown', off);
  }, [open]);
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" className="secondary" aria-expanded={open} onClick={() => setOpen((v) => !v)} style={{ ...ui.btn(true), flex: 'none', height: m ? 40 : 28, padding: '0 10px', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
        {label}<svg width={10} height={10} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" style={{ transform: open ? 'rotate(180deg)' : 'none' }}><path d="M6 15l6-6 6 6" /></svg>
      </button>
      {open && (
        <div role="menu" style={{ position: 'absolute', right: 0, bottom: 'calc(100% + 6px)', minWidth: 200, padding: 4, borderRadius: 8, background: 'var(--panel)', border: '1px solid var(--line)', boxShadow: '0 12px 30px -10px rgba(0,0,0,.8)', zIndex: 5 }}>
          {items.map((it) => (
            <button key={it.label} type="button" role="menuitem" onClick={() => { setOpen(false); it.onClick(); }}
              style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 8, padding: m ? '11px 10px' : '7px 9px', borderRadius: 6, border: 'none', background: 'transparent', color: 'var(--text)', fontSize: m ? 13.5 : 12, textAlign: 'left', cursor: 'pointer' }}
              onPointerEnter={(e) => { e.currentTarget.style.background = 'var(--line)'; }} onPointerLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}>
              <span style={{ flex: 1 }}>{it.label}</span>{it.badge && <span style={{ fontSize: 11, color: 'var(--muted)' }}>{it.badge}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Tool({ onClick, title, active, disabled, danger, primary, children }: { onClick: () => void; title: string; active?: boolean; disabled?: boolean; danger?: boolean; primary?: boolean; children: ReactNode }) {
  const m = useMobileUI();
  return (
    <button type="button" className={`pz-tool${danger ? ' pz-danger' : ''}${primary ? ' pz-primary' : ''}${m ? ' pz-mobile' : ''}`} onClick={onClick} title={title} aria-label={title}
      aria-pressed={active === undefined ? undefined : active} disabled={disabled}>{children}</button>
  );
}

export function ToolGroup({ children }: { children: ReactNode }) { return <div className="pz-group">{children}</div>; }

export function IconSegmented<T extends string>({ value, options, onChange }: { value: T; options: { id: T; icon: ReactNode; label?: string; title: string; disabled?: boolean }[]; onChange: (v: T) => void }) {
  const m = useMobileUI();
  return (
    <div role="radiogroup" className="pz-group">
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={o.id === value} title={o.title} aria-label={o.title} disabled={o.disabled}
          className={`pz-seg${m ? ' pz-mobile' : ''}`} onClick={() => onChange(o.id)}>{o.icon}{o.label}</button>
      ))}
    </div>
  );
}

/** A number field whose axis letter drags to scrub and that steps on scroll (Shift faster, Ctrl finer). */
export function ScrubField({ axis, value, step, wheelStep = step * 2, digits = 0, unit, min, max, onChange, onScrub, disabled, title }: { axis: string; value: number; step: number; wheelStep?: number; digits?: number; unit?: string; min?: number; max?: number; onChange: (v: number) => void; onScrub?: (on: boolean) => void; disabled?: boolean; title?: string }) {
  const m = useMobileUI();
  const drag = useRef<{ x: number; v: number } | null>(null);
  const clamp = (v: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
  const [text, setText] = useState<string | null>(null);
  const wheel = useWheelStep<HTMLLabelElement>((s) => onChange(clamp(+(value + s.dir * wheelStep * (s.shift ? 10 : s.ctrl ? 0.1 : 1)).toFixed(Math.max(digits, 0) + 2))), onScrub);
  return (
    <label ref={wheel} data-wheel aria-disabled={disabled || undefined} title={title} className={`pz-field${m ? ' pz-mobile' : ''}`} style={disabled ? { opacity: 0.45, pointerEvents: 'none' } : undefined}>
      <span title={`Drag to change ${axis}`}
        onPointerDown={(e) => { if (e.button !== 0 || disabled) return; e.preventDefault(); (e.currentTarget as Element).setPointerCapture(e.pointerId); drag.current = { x: e.clientX, v: value }; onScrub?.(true); }}
        onPointerMove={(e) => { const d = drag.current; if (!d) return; const k = e.shiftKey ? 10 : e.ctrlKey ? 0.1 : 1; onChange(clamp(+(d.v + (e.clientX - d.x) * step * k).toFixed(Math.max(digits, 0) + 2))); }}
        onPointerUp={() => { if (drag.current) { drag.current = null; onScrub?.(false); } }}
        onLostPointerCapture={() => { if (drag.current) { drag.current = null; onScrub?.(false); } }}>{axis}</span>
      <input inputMode="decimal" disabled={disabled} value={text ?? value.toFixed(digits)} onFocus={(e) => { setText(value.toFixed(digits)); e.currentTarget.select(); }}
        onChange={(e) => { setText(e.target.value); const v = Number(e.target.value); if (e.target.value.trim() !== '' && Number.isFinite(v)) onChange(clamp(v)); }}
        onBlur={() => setText(null)} onKeyDown={(e) => { if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur(); }} />
      {unit && <em>{unit}</em>}
    </label>
  );
}

/** A menu behind a toolbar icon; items carry an icon, an optional badge and a destructive tone. */
export function IconMenu({ icon, title, items }: { icon: ReactNode; title: string; items: { label: string; icon?: ReactNode; onClick: () => void; badge?: string; disabled?: boolean; danger?: boolean }[] }) {
  const [open, setOpen] = useState(false);
  const m = useMobileUI();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', off); window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('pointerdown', off); window.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <Tool title={title} active={open} onClick={() => setOpen((v) => !v)}>{icon}</Tool>
      {open && (
        <div role="menu" style={{ position: 'absolute', right: 0, bottom: 'calc(100% + 8px)', minWidth: 236, padding: 4, borderRadius: 8, background: 'var(--panel)', border: '1px solid var(--line)', boxShadow: '0 18px 40px -12px rgba(0,0,0,.85)', zIndex: 5 }}>
          {items.map((it) => (
            <button key={it.label} type="button" role="menuitem" disabled={it.disabled} onClick={() => { setOpen(false); it.onClick(); }}
              style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 10, padding: m ? '11px 10px' : '7px 9px', borderRadius: 6, border: 'none', background: 'transparent', color: it.danger ? 'var(--danger)' : 'var(--text)', fontSize: m ? 13 : 12, textAlign: 'left', cursor: it.disabled ? 'default' : 'pointer', opacity: it.disabled ? 0.4 : 1 }}
              onPointerEnter={(e) => { if (!it.disabled) e.currentTarget.style.background = 'rgba(255,255,255,.06)'; }} onPointerLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}>
              <span style={{ display: 'grid', placeItems: 'center', width: 16, color: it.danger ? 'var(--danger)' : 'var(--muted)' }}>{it.icon}</span>
              <span style={{ flex: 1 }}>{it.label}</span>{it.badge && <span style={{ fontSize: 11, color: 'var(--muted)', padding: '1px 6px', borderRadius: 999, background: 'rgba(255,255,255,.06)' }}>{it.badge}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export const ui = {
  label: { fontSize: 11, fontWeight: 500, color: 'var(--muted)' } as CSSProperties,
  note: { fontSize: 11, color: 'var(--muted)', lineHeight: 1.5 } as CSSProperties,
  btn: (on = true, primary = false, danger = false): CSSProperties => ({ flex: 1, padding: '6px 8px', fontSize: 12, borderRadius: 6, border: `1px solid ${danger ? 'var(--danger)' : primary && on ? 'var(--accent)' : 'transparent'}`, background: primary && on ? 'var(--accent)' : 'var(--raised)', color: danger ? 'var(--danger)' : primary && on ? 'var(--on-accent)' : on ? 'var(--text)' : 'var(--muted)', opacity: on ? 1 : 0.5, cursor: on ? 'pointer' : 'default' }),
  field: { fontSize: 11, padding: '3px 5px', borderRadius: 6, border: '1px solid var(--line)', background: 'var(--well)', color: 'var(--text)' } as CSSProperties,
};

const IcoClose = () => <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>;
const IcoDetach = () => <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><rect x={3} y={8} width={13} height={13} rx={2} /><path d="M10 3h11v11" /><path d="M21 3l-8 8" /></svg>;
const IcoDock = () => <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><rect x={3} y={3} width={18} height={18} rx={2} /><path d="M15 3v18" /></svg>;
