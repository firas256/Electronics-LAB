// Phone app — Settings: Wi‑Fi (networks with signal bars and locks, join with a password, IP, forget) and Bluetooth
// (scan, pair with a PIN, connect / disconnect, paired list, BLE devices), plus "About phone".
import { useEffect, useState } from 'react';
import { useBack, useConfig, useHub, useNet, usePhone } from '../context.js';
import { forgetWifi, joinWifi, leaveWifi } from '../wifi.js';
import { PinSheet } from '../links.jsx';
import { AppBar, Bars, BtGlyph, Empty, Field, Ico, Section, Sheet, Spinner, WifiGlyph, rssiLevel } from '../ui.jsx';

export default function Settings() {
  const { net, hub } = usePhone();
  useNet(net);
  useHub(hub);
  const [page, setPage] = useState('main');
  useBack(() => { if (page !== 'main') { setPage('main'); return true; } return false; });
  if (page === 'wifi') return <WifiPage onBack={() => setPage('main')} />;
  if (page === 'bt') return <BtPage onBack={() => setPage('main')} />;
  if (page === 'about') return <AboutPage onBack={() => setPage('main')} />;
  const wifi = net.phone.wifi.status;
  const paired = net.phone.bt.scan().filter(d => d.paired).length;
  const btLink = hub.link && (hub.link.kind === 'spp' || hub.link.kind === 'ble-uart') ? hub.link.name : null;
  return (
    <div className="ph-page">
      <AppBar title="Settings" />
      <div className="ph-scroll">
        <ul className="ph-list ph-card">
          <li>
            <button type="button" className="ph-row" onClick={() => setPage('wifi')}>
              <span className="ph-row-i wifi"><WifiGlyph level={4} /></span>
              <span className="ph-row-t"><b>Wi‑Fi</b><small>{wifi.connected ? `${wifi.ssid} · ${wifi.ip}` : wifi.connecting ? `Joining ${wifi.joining || 'a network'}…` : 'Not connected'}</small></span>
              {Ico.chevron}
            </button>
          </li>
          <li>
            <button type="button" className="ph-row" onClick={() => setPage('bt')}>
              <span className="ph-row-i bt"><BtGlyph size={16} /></span>
              <span className="ph-row-t"><b>Bluetooth</b><small>{btLink ? `Connected to ${btLink}` : paired ? `${paired} paired device${paired > 1 ? 's' : ''}` : 'On · no devices paired'}</small></span>
              {Ico.chevron}
            </button>
          </li>
          <li>
            <button type="button" className="ph-row" onClick={() => setPage('about')}>
              <span className="ph-row-i about">{Ico.info}</span>
              <span className="ph-row-t"><b>About phone</b><small>Name, addresses</small></span>
              {Ico.chevron}
            </button>
          </li>
        </ul>
        <p className="ph-note">The phone and every board share one simulated radio world: the lab router <b>LabNet</b> (password robotics123) and each board’s own hotspot.</p>
      </div>
    </div>
  );
}

function useScanAnim(deps) {
  const [scanning, setScanning] = useState(true);
  useEffect(() => { setScanning(true); const t = setTimeout(() => setScanning(false), 1200); return () => clearTimeout(t); }, deps);
  return scanning;
}

function WifiPage({ onBack }) {
  const { net, robo, toast, running } = usePhone();
  useNet(net);
  const [cfg] = useConfig('settings');
  const known = net.phone.wifi.known || cfg.known;   // what the phone remembers (saved in the project too)
  const [scanN, setScanN] = useState(0);
  const scanning = useScanAnim([scanN]);
  const [join, setJoin] = useState(null);         // network being joined (password sheet)
  const [busy, setBusy] = useState(null);         // ssid connecting
  const [detail, setDetail] = useState(false);
  const status = net.phone.wifi.status;
  const list = net.phone.wifi.scan();

  const doJoin = async (n, password) => {
    setBusy(n.ssid);
    const res = await joinWifi(net, robo, n.ssid, password);
    setBusy(null);
    if (res.ok) { toast(`Connected to ${n.ssid} · IP ${res.ip}`); setJoin(null); }
    return res;
  };
  const tap = n => {
    if (status.connected && status.ssid === n.ssid) { setDetail(true); return; }
    if (n.secure && known[n.ssid] === undefined) { setJoin(n); return; }
    doJoin(n, known[n.ssid] ?? '').then(res => { if (!res.ok) { toast(res.error, 'error'); if (n.secure) setJoin(n); } });
  };
  const kind = n => (n.kind === 'router' ? 'Lab router' : `Hotspot of ${net.device(n.dev)?.label || 'a board'}`);

  return (
    <div className="ph-page">
      <AppBar title="Wi‑Fi" onBack={onBack}>
        <button type="button" className="ph-ib" onClick={() => setScanN(n => n + 1)} aria-label="Scan again">{Ico.refresh}</button>
      </AppBar>
      <div className="ph-scroll">
        {status.connected && (
          <Section title="Connected">
            <button type="button" className="ph-row ph-card" onClick={() => setDetail(true)}>
              <span className="ph-row-i wifi on"><WifiGlyph level={rssiLevel(status.rssi)} /></span>
              <span className="ph-row-t"><b>{status.ssid}</b><small>IP {status.ip} · {status.network === 'softap' ? 'board hotspot' : 'lab router'}</small></span>
              {Ico.info}
            </button>
          </Section>
        )}
        <Section title="Networks" aside={scanning ? <Spinner label="Scanning" /> : null}>
          {list.filter(n => !(status.connected && n.ssid === status.ssid)).length ? (
            <ul className="ph-list ph-card">
              {list.filter(n => !(status.connected && n.ssid === status.ssid)).map(n => (
                <li key={n.ssid + n.kind}>
                  <button type="button" className="ph-row" onClick={() => tap(n)} disabled={!!busy}>
                    <span className="ph-row-i wifi"><WifiGlyph level={rssiLevel(n.rssi)} /></span>
                    <span className="ph-row-t">
                      <b>{n.ssid}</b>
                      <small>{busy === n.ssid ? (running ? 'Connecting…' : 'Waiting — press Run') : [kind(n), known[n.ssid] !== undefined ? 'Saved' : ''].filter(Boolean).join(' · ')}</small>
                    </span>
                    {busy === n.ssid ? <Spinner label="Connecting" /> : n.secure && <span className="ph-lock" title="Needs a password">{Ico.lock}<span className="ph-sr">Secured</span></span>}
                    <Bars rssi={n.rssi} title={n.ssid} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title={running ? 'No other networks' : 'Simulation paused'}>
              {running ? 'Boards appear here when their sketch calls WiFi.softAP(…).' : 'Press Run to see the networks around the phone.'}
            </Empty>
          )}
        </Section>
      </div>
      {join && <JoinSheet net={join} busy={busy === join.ssid} running={running} saved={known[join.ssid]} onJoin={pw => doJoin(join, pw)} onClose={() => setJoin(null)} />}
      {detail && status.connected && (
        <Sheet title={status.ssid} onClose={() => setDetail(false)}
          actions={<>
            <button type="button" className="ph-btn" onClick={() => { leaveWifi(net); setDetail(false); toast(`Disconnected from ${status.ssid}`); }}>Disconnect</button>
            <button type="button" className="ph-btn danger" onClick={() => { forgetWifi(net, robo, status.ssid); setDetail(false); toast(`Forgot ${status.ssid}`); }}>Forget</button>
          </>}>
          <dl className="ph-dl">
            <dt>IP address</dt><dd>{status.ip}</dd>
            <dt>Signal</dt><dd>{status.rssi} dBm</dd>
            <dt>Network</dt><dd>{status.network === 'softap' ? `Hotspot of ${net.device(status.dev)?.label || 'a board'}` : 'Lab router'}</dd>
            <dt>Phone MAC</dt><dd>{net.phone.mac || '—'}</dd>
          </dl>
        </Sheet>
      )}
    </div>
  );
}

function JoinSheet({ net: n, busy, running, saved, onJoin, onClose }) {
  const [pw, setPw] = useState(saved ?? '');
  const [show, setShow] = useState(false);
  const [err, setErr] = useState(null);
  const submit = async e => {
    e.preventDefault();
    setErr(null);
    const res = await onJoin(pw);
    if (!res.ok) setErr(res.error);
  };
  return (
    <Sheet title={`Join ${n.ssid}`} onClose={onClose}>
      <form className="ph-form" onSubmit={submit}>
        <Field label="Password" error={err} hint={n.kind === 'router' ? 'The lab router’s password is robotics123.' : 'The password the sketch passes to WiFi.softAP(ssid, password).'}>
          {id => (
            <span className="ph-input-w">
              <input id={id} className="ph-input" type={show ? 'text' : 'password'} value={pw} onChange={e => setPw(e.target.value)} autoComplete="off" spellCheck="false" />
              <button type="button" className="ph-ib sm" onClick={() => setShow(s => !s)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>{show ? Ico.eyeOff : Ico.eye}</button>
            </span>
          )}
        </Field>
        <button type="submit" className="ph-btn acc wide" disabled={busy}>
          {busy ? <><Spinner label="Connecting" /> {running ? 'Connecting…' : 'Waiting — press Run'}</> : 'Join'}
        </button>
      </form>
    </Sheet>
  );
}

function BtPage({ onBack }) {
  const { net, hub, toast, open } = usePhone();
  useNet(net);
  useHub(hub);
  const [scanN, setScanN] = useState(0);
  const scanning = useScanAnim([scanN]);
  const [pinFor, setPinFor] = useState(null);
  const [info, setInfo] = useState(null);
  const [pairing, setPairing] = useState(null);
  const all = net.phone.bt.scan();
  const paired = all.filter(d => d.kind === 'classic' && d.paired);
  const avail = all.filter(d => d.kind === 'classic' && !d.paired);
  const ble = all.filter(d => d.kind === 'ble');
  const linkedTo = d => hub.link && (hub.link.kind === 'spp' || hub.link.kind === 'ble-uart') && d.connected;

  const pair = async d => {
    if (d.needsPin) { setPinFor(d); return; }
    setPairing(d.id);
    const r = await net.phone.bt.pair(d.id);
    setPairing(null);
    toast(r.ok ? `Paired with ${d.name}` : r.error, r.ok ? 'info' : 'error');
  };
  const connect = async d => {
    if (linkedTo(d)) { hub.disconnect(); toast(`Disconnected from ${d.name}`); return; }
    const ok = await hub.connectBt(d);
    toast(ok ? `Connected to ${d.name}` : hub.error, ok ? 'info' : 'error');
  };
  const sub = d => [d.label, d.inRange === false ? 'Out of range' : linkedTo(d) ? 'Connected · tap to disconnect' : 'Tap to connect'].filter(Boolean).join(' · ');

  return (
    <div className="ph-page">
      <AppBar title="Bluetooth" onBack={onBack}>
        <button type="button" className="ph-ib" onClick={() => setScanN(n => n + 1)} aria-label="Scan again">{Ico.refresh}</button>
      </AppBar>
      <div className="ph-scroll">
        <div className="ph-row ph-card static">
          <span className="ph-row-i bt on"><BtGlyph size={16} /></span>
          <span className="ph-row-t"><b>Bluetooth is on</b><small>Visible as “{net.phone.name || 'Lab phone'}”</small></span>
        </div>
        <Section title="Paired devices">
          {paired.length ? (
            <ul className="ph-list ph-card">
              {paired.map(d => (
                <li key={d.id} className="ph-row-2">
                  <button type="button" className="ph-row" onClick={() => connect(d)} disabled={d.inRange === false}>
                    <span className={`ph-row-i bt${linkedTo(d) ? ' on' : ''}`}><BtGlyph size={16} /></span>
                    <span className="ph-row-t"><b>{d.name}</b><small>{sub(d)}</small></span>
                    {hub.busy && !hub.link && hub.busy.includes(d.name) ? <Spinner label="Connecting" /> : <Bars rssi={d.rssi} title={d.name} />}
                  </button>
                  <button type="button" className="ph-ib" onClick={() => setInfo(d)} aria-label={`About ${d.name}`}>{Ico.info}</button>
                </li>
              ))}
            </ul>
          ) : <p className="ph-note">No paired devices yet.</p>}
        </Section>
        <Section title="Available devices" aside={scanning ? <Spinner label="Scanning" /> : null}>
          {avail.length ? (
            <ul className="ph-list ph-card">
              {avail.map(d => (
                <li key={d.id}>
                  <button type="button" className="ph-row" onClick={() => pair(d)} disabled={!!pairing}>
                    <span className="ph-row-i bt"><BtGlyph size={16} /></span>
                    <span className="ph-row-t"><b>{d.name}</b><small>{[d.label, pairing === d.id ? 'Pairing…' : d.needsPin ? 'Tap to pair (PIN)' : 'Tap to pair'].filter(Boolean).join(' · ')}</small></span>
                    {pairing === d.id ? <Spinner label="Pairing" /> : <Bars rssi={d.rssi} title={d.name} />}
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="ph-note">Nothing new nearby. HC-05/HC-06 modules and ESP32 sketches with <code>SerialBT.begin("name")</code> show up here while the simulation runs.</p>}
        </Section>
        <Section title="Bluetooth LE">
          {ble.length ? (
            <ul className="ph-list ph-card">
              {ble.map(d => (
                <li key={d.id}>
                  <button type="button" className="ph-row" onClick={() => (d.uart ? connect(d) : open('ble', { id: d.id }))}>
                    <span className={`ph-row-i ble${linkedTo(d) ? ' on' : ''}`}><BtGlyph size={16} /></span>
                    <span className="ph-row-t"><b>{d.name}</b><small>{d.uart ? sub(d) : `${d.label ? d.label + ' · ' : ''}Open in BLE Explorer`}</small></span>
                    <Bars rssi={d.rssi} title={d.name} />
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="ph-note">BLE devices need no pairing: HM-10 modules and ESP32 BLE sketches appear here while they advertise.</p>}
        </Section>
      </div>
      {pinFor && <PinSheet dev={pinFor} onClose={() => setPinFor(null)} onPaired={() => setPinFor(null)} />}
      {info && (
        <Sheet title={info.name} onClose={() => setInfo(null)}
          actions={<button type="button" className="ph-btn danger" onClick={() => { net.phone.bt.unpair(info.id); toast(`Forgot ${info.name}`); setInfo(null); }}>Forget device</button>}>
          <dl className="ph-dl">
            <dt>Address</dt><dd>{info.id}</dd>
            <dt>Part</dt><dd>{info.label || '—'}</dd>
            <dt>Type</dt><dd>Bluetooth Classic (serial port profile)</dd>
            <dt>Signal</dt><dd>{info.rssi == null ? 'Out of range' : `${info.rssi} dBm`}</dd>
          </dl>
          <p className="ph-note">This phone speaks both kinds of Bluetooth. Some real phones (and many apps) talk to projects over
            Bluetooth LE only and never show an HC‑05 or HC‑06: for those, use a BLE module (HM‑10) or an ESP32 BLE sketch.</p>
        </Sheet>
      )}
    </div>
  );
}

function AboutPage({ onBack }) {
  const { net } = usePhone();
  useNet(net);
  const w = net.phone.wifi.status;
  return (
    <div className="ph-page">
      <AppBar title="About phone" onBack={onBack} />
      <div className="ph-scroll">
        <dl className="ph-dl ph-card">
          <dt>Name</dt><dd>{net.phone.name || 'Lab phone'}</dd>
          <dt>Wi‑Fi MAC</dt><dd>{net.phone.mac || '—'}</dd>
          <dt>IP address</dt><dd>{w.connected ? w.ip : 'Not connected'}</dd>
          <dt>Network</dt><dd>{w.connected ? w.ssid : '—'}</dd>
        </dl>
        <p className="ph-note">A simulated phone: everything it does happens in the lab’s simulated time, and the same sketches work with a real phone and real apps that speak the same protocols.</p>
      </div>
    </div>
  );
}
