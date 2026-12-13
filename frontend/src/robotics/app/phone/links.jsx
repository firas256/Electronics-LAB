// Phone — choosing the link the controller apps talk over: the link bar at the top of Terminal / Controller /
// Sliders / Tilt, the connect sheet (Bluetooth Classic, BLE UART, TCP, WebSocket or UDP) and the PIN prompt.
import { useId, useRef, useState } from 'react';
import { usePhone, useHub, useNet, useConfig } from './context.js';
import { Bars, Empty, Field, Ico, Seg, Sheet, Spinner } from './ui.jsx';
import { startMode } from './hub.js';

const MODE_LABELS = { bt: 'Classic', ble: 'BLE UART', tcp: 'TCP', ws: 'WebSocket', udp: 'UDP' };

/** IP addresses of the boards the phone could reach (for the host fields). */
function boardAddresses(net) {
  const out = [];
  for (const b of net?.boards || []) {
    if (b.wifi?.ip) out.push({ ip: b.wifi.ip, label: `${b.label} on ${b.wifi.ssid}` });
    if (b.wifi?.ap?.ip) out.push({ ip: b.wifi.ap.ip, label: `${b.label} hotspot "${b.wifi.ap.ssid}"` });
  }
  return out;
}

export function LinkBar({ modes, onOpen }) {
  const { hub, net, running } = usePhone();
  useHub(hub);
  useNet(net);              // a board leaving the bench takes the Reconnect offer away
  const state = hub.link ? 'ok' : hub.busy ? 'busy' : 'off';
  const problem = hub.problem;
  return (
    <div className={`ph-linkbar ${state}`}>
      <span className={`ph-dot ${state}`} aria-hidden="true" />
      <span className="ph-linkbar-t" aria-live="polite">
        {hub.link ? <><b>{hub.link.name}</b><small>{[hub.label.split(' · ')[0], hub.link.board].filter(Boolean).join(' · ')}</small></>
          : hub.busy ? <><b>{hub.busy}</b><small>{running ? 'Please wait' : 'Waiting for the simulation — press Run'}</small></>
            : <><b>Not connected</b><small className={problem ? 'ph-linkbar-why' : undefined} title={problem || undefined}>{problem || `Connect over ${modes.map(m => MODE_LABELS[m]).join(', ')}`}</small></>}
      </span>
      {hub.link || hub.busy
        ? <button type="button" className="ph-btn-s" onClick={() => hub.disconnect()}>{hub.busy ? 'Cancel' : 'Disconnect'}</button>
        : hub.reconnectTo
          ? <>
            <button type="button" className="ph-ib sm" onClick={onOpen} aria-label="Connect to another device" title="Connect to another device">{Ico.link}</button>
            <button type="button" className="ph-btn-s acc" onClick={() => hub.reconnect()} aria-label={`Reconnect to ${hub.reconnectTo}`}>Reconnect</button>
          </>
          : <button type="button" className="ph-btn-s acc" onClick={onOpen}>Connect</button>}
    </div>
  );
}

/** Pair with a Classic device that asks for a PIN. */
export function PinSheet({ dev, onClose, onPaired }) {
  const { net, toast } = usePhone();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const pair = async e => {
    e.preventDefault();
    setBusy(true); setErr(null);
    const r = await net.phone.bt.pair(dev.id, pin);
    setBusy(false);
    if (r.ok) { toast(`Paired with ${dev.name}`); onPaired(); } else setErr(r.error);
  };
  return (
    <Sheet title={`Pair with ${dev.name}`} onClose={onClose}>
      <form onSubmit={pair} className="ph-form">
        <p className="ph-note">{dev.name} asks for a PIN. HC-05 and HC-06 modules use <b>1234</b> unless someone changed it (a few use 0000).</p>
        <Field label="PIN" error={err}>
          {id => <input id={id} className="ph-input" inputMode="numeric" autoComplete="off" maxLength={16} value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))} />}
        </Field>
        <button type="submit" className="ph-btn acc wide" disabled={busy || !pin}>{busy ? <><Spinner label="Pairing" /> Pairing…</> : 'Pair'}</button>
      </form>
    </Sheet>
  );
}

/**
 * Connect sheet. modes: which link kinds this app offers. The chosen mode and addresses are remembered in the
 * terminal's settings (shared, so every app starts from the last link used).
 */
export function ConnectSheet({ modes, onClose }) {
  const { net, hub, toast } = usePhone();
  useNet(net);
  const [term, saveTerm] = useConfig('terminal');
  const [ctl, saveCtl] = useConfig('controller');
  const [mode, setMode] = useState(() => startMode(modes, term.mode, net.phone.bt.scan(), net.phone.wifi.status.connected));
  const [pinFor, setPinFor] = useState(null);
  const [host, setHost] = useState(term.host);
  const [port, setPort] = useState(String(term.port));
  const [udpPort, setUdpPort] = useState(String(term.udpPort));
  const [listen, setListen] = useState(String(term.listenPort));
  const [wsUrl, setWsUrl] = useState(ctl.wsUrl);
  const listId = useId();
  const wifi = net.phone.wifi.status;
  const devices = net.phone.bt.scan();
  const classic = devices.filter(d => d.kind === 'classic');
  const ble = devices.filter(d => d.kind === 'ble');
  const addrs = boardAddresses(net);

  const pick = m => { setMode(m); if (m !== 'ws') saveTerm(t => ({ ...t, mode: m })); };
  const done = ok => { if (ok) { toast(`Connected · ${hub.label}`); onClose(); } };
  const connectBt = async d => {
    if (d.kind === 'classic' && d.needsPin && !d.paired) { setPinFor(d); return; }
    onClose();
    const ok = await hub.connectBt(d);
    if (ok) toast(`Connected · ${hub.label}`); else if (hub.error) toast(hub.error, 'error');
  };
  const portOk = v => /^\d+$/.test(v) && +v > 0 && +v < 65536;
  const tcp = async e => {
    e.preventDefault();
    saveTerm(t => ({ ...t, mode: 'tcp', host: host.trim(), port: +port }));
    done(await hub.connectTcp(host.trim(), +port));
  };
  const udp = async e => {
    e.preventDefault();
    saveTerm(t => ({ ...t, mode: 'udp', host: host.trim(), udpPort: +udpPort, listenPort: +listen }));
    done(await hub.useUdp(host.trim(), +udpPort, +listen));
  };
  const ws = async e => {
    e.preventDefault();
    const url = /^wss?:\/\//i.test(wsUrl.trim()) ? wsUrl.trim() : `ws://${wsUrl.trim()}`;
    saveCtl(c => ({ ...c, wsUrl: url }));
    done(await hub.connectWs(url));
  };
  const needWifi = ['tcp', 'udp', 'ws'].includes(mode) && !wifi.connected;

  const devRow = d => (
    <li key={d.id}>
      <button type="button" className="ph-row" onClick={() => connectBt(d)} disabled={d.kind === 'ble' && !d.uart || d.inRange === false}>
        <span className="ph-row-t">
          <b>{d.name}</b>
          <small>{d.kind === 'ble' && !d.uart ? 'No serial (UART) service — use BLE Explorer' : [d.label, d.paired ? 'Paired' : d.needsPin ? 'PIN needed' : '', d.inRange === false ? 'Out of range' : ''].filter(Boolean).join(' · ')}</small>
        </span>
        {d.connected && <span className="ph-badge ok">Connected</span>}
        <Bars rssi={d.rssi} />
      </button>
    </li>
  );

  return (
    <>
      <Sheet title="Connect" onClose={onClose}>
        <Seg label="Link type" value={mode} onChange={pick} options={modes.map(m => ({ id: m, label: MODE_LABELS[m] }))} small />
        {mode === 'bt' && (classic.length
          ? <ul className="ph-list">{classic.map(devRow)}</ul>
          : <Empty title="No Bluetooth Classic devices">Add an HC-05 or HC-06 module, or an ESP32 whose sketch starts <code>SerialBT.begin("name")</code>, then press Run.</Empty>)}
        {mode === 'ble' && (ble.length
          ? <ul className="ph-list">{ble.map(devRow)}</ul>
          : <Empty title="No BLE devices advertising">Add an HM-10 module, or an ESP32 / ESP32-C3 whose sketch starts BLE advertising, then press Run.</Empty>)}
        {needWifi && <p className="ph-note warn">The phone is not on Wi‑Fi. Join the robot’s network in Settings first.</p>}
        {(mode === 'tcp' || mode === 'udp') && (
          <form className="ph-form" onSubmit={mode === 'tcp' ? tcp : udp}>
            <Field label="Robot’s IP address" hint={addrs.length ? 'Pick a board from the list or type its IP.' : 'The sketch prints it on the Serial Monitor.'}>
              {id => <input id={id} className="ph-input" list={listId} value={host} onChange={e => setHost(e.target.value)} inputMode="decimal" autoComplete="off" spellCheck="false" />}
            </Field>
            <datalist id={listId}>{addrs.map(a => <option key={a.ip + a.label} value={a.ip}>{a.label}</option>)}</datalist>
            {mode === 'tcp'
              ? <Field label="Port" hint="WiFiServer server(23) listens on 23.">{id => <input id={id} className="ph-input" value={port} onChange={e => setPort(e.target.value)} inputMode="numeric" />}</Field>
              : <div className="ph-2col">
                <Field label="Send to port">{id => <input id={id} className="ph-input" value={udpPort} onChange={e => setUdpPort(e.target.value)} inputMode="numeric" />}</Field>
                <Field label="Listen on port">{id => <input id={id} className="ph-input" value={listen} onChange={e => setListen(e.target.value)} inputMode="numeric" />}</Field>
              </div>}
            <button type="submit" className="ph-btn acc wide" disabled={!host.trim() || (mode === 'tcp' ? !portOk(port) : !portOk(udpPort) || !portOk(listen))}>
              {mode === 'tcp' ? 'Connect' : 'Use UDP'}
            </button>
          </form>
        )}
        {mode === 'ws' && (
          <form className="ph-form" onSubmit={ws}>
            <Field label="WebSocket address" hint="WebSocketsServer uses port 81 (ws://IP:81/); an AsyncWebSocket uses its path (ws://IP/ws).">
              {id => <input id={id} className="ph-input" value={wsUrl} onChange={e => setWsUrl(e.target.value)} autoComplete="off" spellCheck="false" />}
            </Field>
            <button type="submit" className="ph-btn acc wide" disabled={!wsUrl.trim()}>Connect</button>
          </form>
        )}
      </Sheet>
      {pinFor && <PinSheet dev={pinFor} onClose={() => setPinFor(null)} onPaired={() => { const d = pinFor; setPinFor(null); connectBt({ ...d, paired: true }); }} />}
    </>
  );
}

/** Sends from Controller / Sliders / Tilt: a short "sent" read-out and a nudge when there is no link. */
export function useSender() {
  const { hub, toast } = usePhone();
  const [last, setLast] = useState('');
  const nudged = useRef(0);
  const send = msg => {
    if (!msg) return false;
    if (!hub.send(msg)) {
      if (!hub.busy && Date.now() - nudged.current > 2500) { nudged.current = Date.now(); toast('Not connected: tap Connect first.', 'warn'); }
      return false;
    }
    setLast(msg);
    return true;
  };
  return [send, last];
}
