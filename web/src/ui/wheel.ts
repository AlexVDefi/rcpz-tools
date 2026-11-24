import { useEffect, useRef } from 'react';

export type WheelStep = { dir: 1 | -1; shift: boolean; ctrl: boolean };

const WHEELABLE = '[data-wheel], input[type=range], input[type=number]';
const PASS_MS = 350;
let owner: Element | null = null, lastT = 0;

function stepNative(el: HTMLInputElement, s: WheelStep) {
  const min = el.min === '' ? -Infinity : Number(el.min), max = el.max === '' ? Infinity : Number(el.max);
  const st = el.step === '' || el.step === 'any' ? (Number.isFinite(max - min) ? (max - min) / 100 : 1) : Number(el.step);
  const dec = (String(st).split('.')[1] ?? '').length;
  const v = Math.min(max, Math.max(min, (Number(el.value) || 0) + s.dir * st * (s.shift ? 10 : 1)));
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, v.toFixed(dec));
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function onWheel(e: WheelEvent) {
  const now = performance.now(), d = e.deltaY || e.deltaX;
  const el = (e.target as Element | null)?.closest?.(WHEELABLE) ?? null;
  const scrolling = now - lastT < PASS_MS && owner !== el; // a scroll that drifts onto a field keeps scrolling
  lastT = now;
  if (!el || !d || scrolling || (el as HTMLInputElement).disabled || el.getAttribute('aria-disabled') === 'true') { if (!scrolling) owner = null; return; }
  owner = el;
  e.preventDefault();
  const s: WheelStep = { dir: d < 0 ? 1 : -1, shift: e.shiftKey, ctrl: e.ctrlKey };
  if (el instanceof HTMLInputElement) stepNative(el, s);
  else el.dispatchEvent(new CustomEvent<WheelStep>('pz-wheel', { detail: s }));
}

export function installWheelSteps() {
  window.addEventListener('wheel', onWheel, { passive: false, capture: true });
}

/** Scroll over the element to step it; the batch callback wraps a burst of notches into one undo step. */
export function useWheelStep<E extends HTMLElement>(onStep: (s: WheelStep) => void, onBatch?: (on: boolean) => void) {
  const ref = useRef<E>(null);
  const fns = useRef({ onStep, onBatch });
  fns.current = { onStep, onBatch };
  useEffect(() => {
    const el = ref.current; if (!el) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const h = (ev: Event) => {
      if (!timer) fns.current.onBatch?.(true); else clearTimeout(timer);
      timer = setTimeout(() => { timer = null; fns.current.onBatch?.(false); }, 400);
      fns.current.onStep((ev as CustomEvent<WheelStep>).detail);
    };
    el.addEventListener('pz-wheel', h);
    return () => { el.removeEventListener('pz-wheel', h); if (timer) { clearTimeout(timer); fns.current.onBatch?.(false); } };
  }, []);
  return ref;
}
