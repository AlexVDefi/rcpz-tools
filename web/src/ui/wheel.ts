import { useEffect, useRef } from 'react';

export type WheelStep = { dir: 1 | -1; shift: boolean; ctrl: boolean };

const WHEELABLE = '[data-wheel], input[type=range], input[type=number]';
const PASS_MS = 350;
let owner: Element | null = null, lastT = 0;

const setValue = (el: HTMLInputElement, v: string) => Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, v);

/** The step the page asked for; a fine Ctrl change loosens el.step to 'any', so the original is kept aside. */
function baseStep(el: HTMLInputElement): string { return el.dataset.pzStep ?? el.step; }
function loosen(el: HTMLInputElement) { if (el.dataset.pzStep == null) el.dataset.pzStep = el.step; el.step = 'any'; }

function stepNative(el: HTMLInputElement, s: WheelStep) {
  const min = el.min === '' ? -Infinity : Number(el.min), max = el.max === '' ? Infinity : Number(el.max), step = baseStep(el);
  const st = (step === '' || step === 'any' ? (Number.isFinite(max - min) ? (max - min) / 100 : 1) : Number(step)) * (s.shift ? 10 : s.ctrl ? 0.1 : 1);
  const dec = (String(st).split('.')[1] ?? '').length;
  if (s.ctrl) loosen(el);
  setValue(el, Math.min(max, Math.max(min, (Number(el.value) || 0) + s.dir * st)).toFixed(dec));
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Ctrl-drag on a slider moves it at a tenth of the pointer, relative to where the thumb already is. */
function onSliderDown(e: PointerEvent) {
  const el = e.target as HTMLInputElement;
  if (e.button !== 0 || !e.ctrlKey || !(el instanceof HTMLInputElement) || el.type !== 'range' || el.disabled) return;
  e.preventDefault();
  const min = Number(el.min || 0), max = Number(el.max || 100), w = el.getBoundingClientRect().width || 1;
  let raw = e.clientX, v = Number(el.value);
  loosen(el);
  try { el.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer has nothing to capture */ }
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: e.clientX, clientY: e.clientY }));
  const move = (m: PointerEvent) => {
    v = Math.min(max, Math.max(min, v + (m.clientX - raw) / w * (max - min) * (m.ctrlKey ? 0.1 : 1))); raw = m.clientX;
    setValue(el, String(v)); el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const up = (u: PointerEvent) => {
    el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('lostpointercapture', up);
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: u.clientX, clientY: u.clientY }));
  };
  el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('lostpointercapture', up);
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
  window.addEventListener('pointerdown', onSliderDown, { capture: true });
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
