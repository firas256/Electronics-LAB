// Robotics Lab UI — toasts over the bench: the controller's own messages (saved, opened, can't run…) and its alerts
// (robo.alerts): power trouble and damage the simulation reported, one per cause however often it repeats (a ×N badge
// counts the repeats), with the same live text as the Events list, its fix and a button to find the part
// (logic.js toastItems).
import { robo, useRobo } from '../hooks.js';
import { toastItems } from './logic.js';
import { useUi, ui } from './hooks.js';
import Icon from './icons.jsx';

export default function Toasts({ narrow }) {
  useRobo('ui', 'alerts');
  useUi();
  // point the inspector at the part (and the pin) the message is about, then close the message
  const show = t => {
    const id = String(t.dev).split('/')[0];
    robo.select({ kind: 'device', id });
    ui.set({ focus: { dev: id, pin: t.pin, n: Date.now() }, ...(narrow ? { sheet: 'side' } : {}) });
    t.close();
  };
  return (
    <div className="rb-toasts" role="region" aria-label="Notifications" aria-live="polite">
      {toastItems(robo, ui).map(t => (
        <div key={t.key} className={`rb-toast ${t.tone}`} role={t.tone === 'bad' ? 'alert' : 'status'}>
          <Icon n={t.tone === 'bad' ? 'error' : t.tone === 'warn' ? 'warn' : t.tone === 'ok' ? 'check' : 'info'} size={18} />
          <div className="rb-toast-b">
            {t.title && (
              <b className="rb-toast-t">
                <span>{t.title}</span>
                {t.count > 1 && <span className="rb-toast-n" title={`Reported ${t.count} times`}>×{t.count}</span>}
              </b>
            )}
            <p>{t.text}</p>
            {t.fix && <p className="rb-fix"><Icon n="bulb" size={14} />{t.fix}</p>}
            {t.dev && <button className="rb-link" onClick={() => show(t)}>Show the part</button>}
          </div>
          <button className="rb-ib xs" onClick={t.close} aria-label="Dismiss"><Icon n="close" size={14} /></button>
        </div>
      ))}
    </div>
  );
}
