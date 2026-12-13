// Robotics Lab — React glue for the controller (APP.md "Controller (A)"): the one `robo` instance the whole app
// shares, and useRobo(...channels), which re-renders a component when any of those channels is emitted.
//   const r = useRobo('project', 'sel');   // r === robo
// Channels: 'project', 'sel', 'tool', 'hover', 'run', 'tick' (~10 Hz while running), 'serial', 'events', 'compile',
// 'mission', 'view', 'ui', plus 'code' (sketch text/tabs changed), 'phone' (phone settings changed), 'file' and
// 'alerts' (robo.alerts changed: power and damage alerts, merged by cause).
import { useCallback, useSyncExternalStore } from 'react';
import { RoboController } from './controller.js';

export const robo = new RoboController();

// The browser boots the controller as soon as the lab's code loads (server status, stars, settings); its frame loop
// runs while a scene is mounted or a program runs.
if (typeof window !== 'undefined') {
  robo.boot();
  if (import.meta.env?.DEV) window.__robo = robo;
}

export function useRobo(...channels) {
  return useRoboOf(robo, ...channels);
}

// Same, for another controller instance (the dev playground runs its own so it never touches the user's autosave).
export function useRoboOf(ctl, ...channels) {
  const key = channels.join(',');
  const subscribe = useCallback(fn => {
    const offs = key.split(',').filter(Boolean).map(ch => ctl.on(ch, fn));
    return () => offs.forEach(off => off());
  }, [ctl, key]);
  useSyncExternalStore(subscribe, () => key.split(',').map(ch => ctl.version(ch)).join(':'));
  return ctl;
}
