// Robotics Lab UI — React glue for the page's view store, plus small shared hooks.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { ui } from './store.js';

const sub = fn => ui.subscribe(fn);
const snap = () => ui.version;
// re-render when anything in the UI store changes
export function useUi() {
  useSyncExternalStore(sub, snap);
  return ui;
}

// true while the window matches the media query (narrow layouts)
export function useMedia(query) {
  const get = () => typeof matchMedia === 'function' && matchMedia(query).matches;
  const [on, setOn] = useState(get);
  useEffect(() => {
    const mq = matchMedia(query), fn = () => setOn(mq.matches);
    fn();
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, [query]);
  return on;
}
export const NARROW = '(max-width: 1099px)';  // catalog and inspector become drawers, so the bench gets the width
export const PHONE = '(max-width: 699px)';    // dock and phone become full-screen sheets, header collapses

// throttled re-render for live numbers (the controller ticks ~10 Hz; panels with heavy rows refresh slower)
export function useEvery(ms, on = true) {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!on) return undefined;
    const t = setInterval(() => setN(n => n + 1), ms);
    return () => clearInterval(t);
  }, [ms, on]);
}

export { ui };
