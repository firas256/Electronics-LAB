// Mechanics Lab — React glue: re-render a component when one of the store's channels changes.
import { useCallback, useSyncExternalStore } from 'react';

export function useLab(lab, ...channels) {
  const key = channels.join(',');
  const subscribe = useCallback(fn => {
    const offs = key.split(',').map(ch => lab.subscribe(ch, fn));
    return () => offs.forEach(off => off());
  }, [lab, key]);
  useSyncExternalStore(subscribe, () => key.split(',').map(ch => lab.version(ch)).join(':'));
  return lab;
}
