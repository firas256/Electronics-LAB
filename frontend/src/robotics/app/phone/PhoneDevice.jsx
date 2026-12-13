// Phone — the device: frame, status bar, home screen, app switching (with recents), back button / edge-swipe / Esc,
// the "Simulation paused" banner and toasts. Apps stay alive once opened (a page in the Browser keeps running, a
// controller keeps its state) until closed from the recents view. The shell's state is kept per controller, so
// hiding and showing the phone panel brings you back where you were.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRoboOf } from '../hooks.js';
import { APPS, appById, stackOrder } from './config.js';
import { AppCtx, PhoneCtx, phoneClock, useHub, useNet } from './context.js';
import { hubFor } from './hub.js';
import { watchPhoneMemory, wifiSummary } from './wifi.js';
import { fmtClock } from './codec.js';
import { AppIcon, Battery, BtGlyph, Ico, WifiGlyph, rssiLevel } from './ui.jsx';
import Settings from './apps/Settings.jsx';
import Terminal from './apps/Terminal.jsx';
import Controller from './apps/Controller.jsx';
import Sliders from './apps/Sliders.jsx';
import Browser from './apps/Browser.jsx';
import BleExplorer from './apps/BleExplorer.jsx';
import Tilt from './apps/Tilt.jsx';
import './phone.css';

const VIEWS = { settings: Settings, terminal: Terminal, controller: Controller, sliders: Sliders, browser: Browser, ble: BleExplorer, tilt: Tilt };
const ANIM_MS = 220;
const shells = new WeakMap();          // robo → { opened, cur, args }

export default function PhoneDevice({ robo, frame = true }) {
  useRoboOf(robo, 'run', 'project');
  const sim = robo.sim;
  const net = sim?.net || null;
  const running = !!robo.running;
  const hub = useMemo(() => (net ? hubFor(net, () => robo.sim?.time || 0) : null), [net, robo]);

  const saved = shells.get(robo) || { opened: [], cur: null, args: {} };
  const [opened, setOpened] = useState(saved.opened);
  const [cur, setCur] = useState(saved.cur);
  const [args, setArgs] = useState(saved.args);
  const [leaving, setLeaving] = useState(null);
  const [recents, setRecents] = useState(false);
  const [toast, setToast] = useState(null);
  const [tilt, setTilt] = useState(null);
  const backs = useRef({});
  useEffect(() => { shells.set(robo, { opened, cur, args }); }, [robo, opened, cur, args]);

  const open = useCallback((id, arg) => {
    if (!appById(id)) return;
    setOpened(o => [...o.filter(x => x !== id), id]);
    if (arg !== undefined) setArgs(a => ({ ...a, [id]: arg }));
    setRecents(false);
    setLeaving(null);
    setCur(id);
  }, []);
  const home = useCallback(() => {
    setRecents(false);
    setCur(c => {
      if (c) { setLeaving(c); setTimeout(() => setLeaving(l => (l === c ? null : l)), ANIM_MS); }
      return null;
    });
  }, []);
  const back = useCallback(() => {
    if (recents) { setRecents(false); return true; }
    if (!cur) return false;
    if (backs.current[cur]?.()) return true;
    home();
    return true;
  }, [cur, recents, home]);
  const closeApp = id => {
    setOpened(o => o.filter(x => x !== id));
    if (cur === id) setCur(null);
    setArgs(a => { const { [id]: _drop, ...rest } = a; return rest; });
  };
  const setBack = useCallback((id, fn) => {
    backs.current[id] = fn;
    return () => { if (backs.current[id] === fn) delete backs.current[id]; };
  }, []);

  const toastTimer = useRef(0);
  const say = useCallback((text, kind = 'info') => {
    clearTimeout(toastTimer.current);
    setToast({ text, kind, n: Date.now() });
    toastTimer.current = setTimeout(() => setToast(null), kind === 'error' ? 5000 : 2800);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  // the phone joins a known Wi‑Fi network by itself (sim/net/phone.js) and remembers networks and pairings: keep them
  // saved in the project, and say when it joined on its own
  useEffect(() => watchPhoneMemory(robo), [robo]);
  useEffect(() => net?.on('phone-wifi', e => { if (e?.auto) say(`Joined ${e.ssid} · IP ${e.ip}`); }), [net, say]);

  const ctx = useMemo(() => ({ robo, sim, net, hub, running, open, home, toast: say, clockMs: () => phoneClock(robo.sim), setTilt, setBack }),
    [robo, sim, net, hub, running, open, home, say, setBack]);

  // Esc = back (inside an app); the edge swipe is handled by the strip on the left of the screen
  const onKey = e => {
    if (e.key === 'Escape' && (cur || recents) && !e.defaultPrevented) { e.stopPropagation(); back(); }
  };
  const swipe = useRef(null);
  const [pull, setPull] = useState(0);
  const edgeDown = e => { swipe.current = { x: e.clientX, id: e.pointerId }; e.currentTarget.setPointerCapture(e.pointerId); };
  const edgeMove = e => { if (swipe.current) setPull(Math.max(0, Math.min(90, e.clientX - swipe.current.x))); };
  const edgeUp = () => { if (swipe.current && pull > 56) back(); swipe.current = null; setPull(0); };

  const tiltStyle = tilt && (tilt.pitch || tilt.roll) ? { transform: `perspective(1100px) rotateX(${(tilt.pitch * 0.45).toFixed(2)}deg) rotateY(${(tilt.roll * 0.45).toFixed(2)}deg)` } : undefined;
  const bare = !frame;

  return (
    <PhoneCtx.Provider value={ctx}>
      <div className={`ph-root${bare ? ' bare' : ''}`}>
        <div className={`ph-device${bare ? ' bare' : ''}`} style={tiltStyle}>
          {!bare && <><i className="ph-key ph-key-a" /><i className="ph-key ph-key-b" /><i className="ph-key ph-key-c" /></>}
          <div className={`ph-screen${!cur || leaving ? ' home' : ''}`} onKeyDown={onKey}>
            {!bare && <i className="ph-cam" aria-hidden="true" />}
            <StatusBar robo={robo} net={net} hub={hub} />
            {!running && <Paused robo={robo} />}
            {!net && <div className="ph-banner warn" role="status">This simulation has no radios. Reload the lab to use the phone.</div>}
            <div className="ph-stage">
              <Home hidden={!!cur && !leaving} onOpen={open} net={net} hub={hub} robo={robo} entering={!!leaving} />
              {net && stackOrder(opened).map(id => {
                const View = VIEWS[id];
                const shown = id === cur || id === leaving;
                return (
                  <div key={id} className={`ph-app${id === cur ? ' ph-in' : ''}${id === leaving ? ' ph-out' : ''}`} hidden={!shown} inert={id !== cur ? true : undefined}
                    role="region" aria-label={appById(id).name}>
                    <AppCtx.Provider value={id}><View arg={args[id]} active={id === cur} /></AppCtx.Provider>
                  </div>
                );
              })}
              {recents && <Recents opened={opened} cur={cur} onPick={open} onClose={closeApp} onDone={() => setRecents(false)} />}
              <div className="ph-edge" onPointerDown={edgeDown} onPointerMove={edgeMove} onPointerUp={edgeUp} onPointerCancel={edgeUp} aria-hidden="true">
                {pull > 0 && <span className="ph-pull" style={{ width: 14 + pull * 0.35, opacity: Math.min(1, pull / 56) }}>{Ico.back}</span>}
              </div>
              {toast && <div key={toast.n} className={`ph-toast ${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'}>{toast.text}</div>}
            </div>
            <nav className="ph-nav" aria-label="Phone navigation">
              <button type="button" onClick={back} aria-label="Back" disabled={!cur && !recents}>{Ico.back}</button>
              <button type="button" onClick={home} aria-label="Home" className="ph-nav-home"><i /></button>
              <button type="button" onClick={() => setRecents(r => !r)} aria-label="Open apps" aria-pressed={recents} disabled={!opened.length}>{Ico.recents}</button>
            </nav>
          </div>
        </div>
      </div>
    </PhoneCtx.Provider>
  );
}

function StatusBar({ robo, net, hub }) {
  useRoboOf(robo, 'tick', 'run');
  useNet(net);
  useHub(hub);
  const t = robo.sim?.time || 0;
  const wifi = net?.phone.wifi.status;
  const bt = hub?.link && (hub.link.kind === 'spp' || hub.link.kind === 'ble-uart') || !!hub?.gatt;
  const batt = Math.max(12, 91 - Math.floor(t / 240));
  return (
    <div className="ph-status">
      <span className="ph-time">{fmtClock(phoneClock(robo.sim))}</span>
      <span className="ph-status-r">
        {bt && <span className="ph-st-bt" title="Bluetooth connected"><BtGlyph /><span className="ph-sr">Bluetooth connected</span></span>}
        {wifi?.connected && (
          <span className="ph-st-wifi" title={`${wifi.ssid} · ${wifi.ip}`}>
            <WifiGlyph level={rssiLevel(wifi.rssi)} />
            <span className="ph-st-ssid">{wifi.ssid}</span>
          </span>
        )}
        <Battery pct={batt} />
      </span>
    </div>
  );
}

function Paused({ robo }) {
  return (
    <div className="ph-banner" role="status">
      <span>Simulation paused — press Run</span>
      <button type="button" onClick={() => robo.run()}>{Ico.play}<span>Run</span></button>
    </div>
  );
}

function Home({ hidden, onOpen, net, hub, robo, entering }) {
  useNet(net);
  useHub(hub);
  useRoboOf(robo, 'tick');
  const wifi = wifiSummary(net?.phone.wifi.status);
  const now = phoneClock(robo.sim);
  const day = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <div className={`ph-home${entering ? ' ph-back-in' : ''}`} hidden={hidden}>
      <div className="ph-clock" aria-hidden="true">
        <b>{fmtClock(now)}</b>
        <span>{day}</span>
      </div>
      <button type="button" className="ph-widget" onClick={() => onOpen('settings')}>
        <span className={`ph-dot${wifi.ok ? ' ok' : wifi.busy ? ' busy' : ''}`} />
        <span className="ph-widget-t">
          <b>{wifi.title}</b>
          <small>{wifi.sub}</small>
        </span>
        <span className={`ph-dot${hub?.link ? ' ok' : hub?.busy ? ' busy' : ''}`} />
        <span className="ph-widget-t">
          <b>{hub?.link ? hub.link.name : hub?.busy ? 'Connecting…' : 'No link'}</b>
          <small>{hub?.link ? hub.label.split(' · ')[0] : 'Bluetooth, BLE or Wi‑Fi'}</small>
        </span>
      </button>
      <ul className="ph-grid">
        {APPS.map(a => (
          <li key={a.id}>
            <button type="button" className="ph-launch" onClick={() => onOpen(a.id)}>
              <AppIcon app={a} />
              <span>{a.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Recents({ opened, cur, onPick, onClose, onDone }) {
  return (
    <div className="ph-recents" role="dialog" aria-label="Open apps">
      <div className="ph-recents-h">
        <h2>Open apps</h2>
        <button type="button" className="ph-chip" onClick={() => { opened.forEach(onClose); onDone(); }}>Close all</button>
      </div>
      <ul>
        {[...opened].reverse().map(id => {
          const a = appById(id);
          return (
            <li key={id} className={id === cur ? 'cur' : ''}>
              <button type="button" className="ph-rcard" onClick={() => onPick(id)}>
                <AppIcon app={a} size={36} />
                <span>{a.name}</span>
              </button>
              <button type="button" className="ph-ib sm" onClick={() => onClose(id)} aria-label={`Close ${a.name}`}>{Ico.close}</button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
