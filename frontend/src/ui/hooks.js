import { useCallback, useSyncExternalStore } from 'react';
import { game } from '../game/Game.js';

// Re-render when any of the named game channels change ('ui', 'tick', 'tip', 'toast', 'dmm', 'board').
export function useGame(...channels) {
  const key = channels.join(',');
  const sub = useCallback(fn => { const offs = key.split(',').map(c => game.subscribe(c, fn)); return () => offs.forEach(o => o()); }, [key]);
  return useSyncExternalStore(sub, () => key.split(',').map(c => game.version(c)).join(':'));
}
export { game };
