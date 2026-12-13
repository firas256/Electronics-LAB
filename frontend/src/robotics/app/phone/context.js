// Phone — React glue shared by the shell and the apps: the phone context, per-app back handlers, saved settings and
// subscriptions to the simulated radio world, the link hub and the terminal log.
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useSyncExternalStore } from 'react';
import { appConfig } from './config.js';

/** { robo, sim, net, hub, running, open(id, arg), toast(text, kind), clockMs(), setTilt({ pitch, roll }), setBack(id, fn) } */
export const PhoneCtx = createContext(null);
export const usePhone = () => useContext(PhoneCtx);

/** The id of the app a component belongs to. */
export const AppCtx = createContext(null);

/** Phone time of day: the clock starts at the time the lab was opened and runs with the simulation. */
const DAY_START = (() => { const d = new Date(); return (d.getHours() * 3600 + d.getMinutes() * 60) * 1000; })();
export const phoneClock = sim => DAY_START + (sim?.time || 0) * 1000;
/** Phone time of day for a moment of simulated time (seconds). */
export const clockAt = t => DAY_START + t * 1000;

/** Back button / gesture / Esc: fn() returns true when the app handled it (closed a page, went back a page…). */
export function useBack(fn) {
  const { setBack } = usePhone();
  const id = useContext(AppCtx);
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => setBack(id, () => ref.current?.() === true), [setBack, id]);
}

/** One app's saved settings (project.phone[id], normalised) and a saver: save(next) or save(cfg => next). */
export function useConfig(id) {
  const { robo } = usePhone();
  const subscribe = useCallback(fn => {
    const offs = [robo.on('phone', fn), robo.on('project', fn)];
    return () => offs.forEach(off => off?.());
  }, [robo]);
  const raw = useSyncExternalStore(subscribe, () => robo.project?.phone?.[id]);
  const cfg = useMemo(() => appConfig({ [id]: raw }, id), [raw, id]);
  const save = useCallback(next => {
    const cur = appConfig(robo.project?.phone, id);
    robo.setPhoneConfig({ [id]: typeof next === 'function' ? next(cur) : next });
  }, [robo, id]);
  return [cfg, save];
}

/** Re-render when an emitter fires: sub(fn) → off. */
function useEvents(sub, deps) {
  const [, force] = useReducer(x => x + 1, 0);
  useEffect(() => sub(force), deps);
}

/** Re-render when the radio world changes (networks, devices, connections). */
export const useNet = net => useEvents(fn => net?.on('change', fn), [net]);
/** Re-render when the active link changes. */
export const useHub = hub => useEvents(fn => hub?.on(fn), [hub]);

/** Re-render when the terminal log grows, at most once per animation frame. */
export function useLog(log) {
  const [, force] = useReducer(x => x + 1, 0);
  useEffect(() => {
    let raf = 0;
    const off = log.on(() => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; force(); }); });
    return () => { off(); cancelAnimationFrame(raf); };
  }, [log]);
}
