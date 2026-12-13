// Phone app — BLE Explorer: scan (names, RSSI, advertised services), connect, browse services and characteristics,
// read / write (text, hex or bytes), subscribe to notifications with a live log, and use any writable characteristic
// as the serial link of Terminal / Controller / Sliders / Tilt.
import { useEffect, useRef, useState } from 'react';
import { uuidName } from '../../../sim/net/index.js';
import { clockAt, useBack, useConfig, useHub, useNet, usePhone } from '../context.js';
import { VALUE_FORMATS, decodeAs, encodeAs, fmtClock } from '../codec.js';
import { AppBar, Bars, Empty, Ico, Seg, Spinner } from '../ui.jsx';

const PROP_LABEL = { read: 'Read', write: 'Write', writeNoResponse: 'Write no resp.', notify: 'Notify', indicate: 'Indicate' };
const MAX_NOTES = 200;
const handled = new WeakSet();     // requests from Settings ("open this device") already acted on
const serviceName = u => { const n = uuidName(u, 'service'); return n === 'Custom service' ? u : n; };

export default function BleExplorer({ arg }) {
  const { net, hub, toast, robo } = usePhone();
  useNet(net);
  useHub(hub);
  const [cfg, save] = useConfig('ble');
  const [connecting, setConnecting] = useState(null);
  const [view, setView] = useState('list');
  const [values, setValues] = useState({});         // char key → { bytes, t }
  const [inputs, setInputs] = useState({});
  const [subs, setSubs] = useState({});              // char key → true
  const [notes, setNotes] = useState([]);
  const [noResp, setNoResp] = useState({});
  const offs = useRef({});
  const gatt = hub.gatt && hub.gatt.connected !== false ? hub.gatt : null;
  const time = () => robo.sim?.time || 0;

  const clearState = () => { Object.values(offs.current).forEach(off => off?.()); offs.current = {}; setSubs({}); setValues({}); setNotes([]); };
  useEffect(() => { if (!gatt) { clearState(); setView('list'); } }, [gatt]);
  useEffect(() => () => { Object.values(offs.current).forEach(off => off?.()); offs.current = {}; }, []);
  useBack(() => { if (view === 'device') { setView('list'); return true; } return false; });

  const connect = async d => {
    if (gatt && gatt.id === d.id) { setView('device'); return; }
    if (gatt) { gatt.close(); hub.setGatt(null); clearState(); }
    setConnecting(d.id);
    try {
      const g = await net.phone.ble.connect(d.id);
      hub.setGatt(g);
      setView('device');
      toast(`Connected to ${d.name}`);
    } catch (e) { toast(e.message, 'error'); }
    setConnecting(null);
  };
  const disconnect = () => { gatt?.close(); hub.setGatt(null); clearState(); setView('list'); };

  // opened from Settings with a device: connect to it
  useEffect(() => {
    if (!arg?.id || handled.has(arg)) return;
    handled.add(arg);              // once per request, not again when the panel is shown again
    const d = net.phone.bt.scan().find(x => x.id === arg.id);
    if (d) connect(d);
  }, [arg]);

  const key = (s, c) => `${s.uuid}/${c.uuid}`;
  const read = async (s, c) => {
    try { const b = await c.read(); setValues(v => ({ ...v, [key(s, c)]: { bytes: b, t: time() } })); }
    catch (e) { toast(e.message, 'error'); }
  };
  const write = async (s, c, e) => {
    e.preventDefault();
    const r = encodeAs(cfg.format, inputs[key(s, c)] ?? '');
    if (!r.ok) { toast(r.error, 'error'); return; }
    const canW = c.props.includes('write'), canNR = c.props.includes('writeNoResponse');
    const withResp = canW && !(canNR && noResp[key(s, c)]);
    try { await c.write(r.bytes, withResp); toast(`Wrote ${r.bytes.length} byte${r.bytes.length === 1 ? '' : 's'}`); }
    catch (err) { toast(err.message, 'error'); }
  };
  const toggleSub = (s, c) => {
    const k = key(s, c);
    if (offs.current[k]) { offs.current[k](); delete offs.current[k]; setSubs(x => ({ ...x, [k]: false })); return; }
    try {
      offs.current[k] = c.subscribe(b => setNotes(n => [...n.slice(-(MAX_NOTES - 1)), { id: Math.random(), t: time(), name: c.name, bytes: b }]));
      setSubs(x => ({ ...x, [k]: true }));
    } catch (err) { toast(err.message, 'error'); }
  };
  const useAsLink = async (s, c) => {
    const notify = c.props.includes('notify') || c.props.includes('indicate') ? c : s.characteristics.find(x => x.props.includes('notify') || x.props.includes('indicate')) || null;
    const ok = await hub.useGatt(gatt, { name: `${gatt.name || 'BLE'} · ${c.name}`, write: c, notify });
    toast(ok ? 'Terminal, Controller, Sliders and Tilt now send to this characteristic.' : hub.error, ok ? 'info' : 'error');
  };

  if (view === 'device' && gatt) {
    return (
      <div className="ph-page">
        <AppBar title={gatt.name || 'BLE device'} sub={`${gatt.id} · MTU ${gatt.mtu}`} onBack={() => setView('list')} backLabel="Back to the device list">
          <button type="button" className="ph-btn-s" onClick={disconnect}>Disconnect</button>
        </AppBar>
        <div className="ph-toolbar">
          <Seg label="Show values as" value={cfg.format} onChange={f => save({ format: f })} options={VALUE_FORMATS} small />
          {typeof gatt.requestMtu === 'function' && gatt.mtu < 100 && (
            <button type="button" className="ph-chip" onClick={async () => toast(`MTU is now ${await gatt.requestMtu(247)}`)}>Ask for MTU 247</button>
          )}
        </div>
        <div className="ph-scroll">
          {gatt.services.map(s => (
            <details key={s.uuid} className="ph-svc ph-card" open={s.uuid !== '1800'}>
              <summary><b>{s.name}</b><code>{s.uuid}</code></summary>
              {s.characteristics.map(c => {
                const k = key(s, c), v = values[k];
                const canWrite = c.props.includes('write') || c.props.includes('writeNoResponse');
                const canSub = c.props.includes('notify') || c.props.includes('indicate');
                return (
                  <div key={c.uuid} className="ph-char">
                    <div className="ph-char-h">
                      <span><b>{c.name}</b><code>{c.uuid}</code></span>
                      <span className="ph-props">{c.props.map(p => <i key={p}>{PROP_LABEL[p] || p}</i>)}</span>
                    </div>
                    {v && <p className="ph-char-v"><time>{fmtClock(clockAt(v.t), true)}</time><code>{decodeAs(cfg.format, v.bytes) || '(empty)'}</code></p>}
                    <div className="ph-char-a">
                      {c.props.includes('read') && <button type="button" className="ph-chip" onClick={() => read(s, c)}>Read</button>}
                      {canSub && <button type="button" className={`ph-chip${subs[k] ? ' on' : ''}`} aria-pressed={!!subs[k]} onClick={() => toggleSub(s, c)}>{Ico.bell}{subs[k] ? 'Subscribed' : 'Subscribe'}</button>}
                      {canWrite && <button type="button" className="ph-chip" onClick={() => useAsLink(s, c)} title="Use as the serial link of the other apps">{Ico.link}Use as link</button>}
                    </div>
                    {canWrite && (
                      <form className="ph-char-w" onSubmit={e => write(s, c, e)}>
                        <input className="ph-input mono" value={inputs[k] ?? ''} onChange={e => setInputs(x => ({ ...x, [k]: e.target.value }))}
                          aria-label={`Value to write to ${c.name} (${cfg.format})`} placeholder={cfg.format === 'hex' ? '01 FF' : cfg.format === 'uint8' ? '90, 45' : 'text, \\n for newline'} spellCheck="false" autoComplete="off" />
                        <button type="submit" className="ph-send sm" aria-label={`Write to ${c.name}`}>{Ico.send}</button>
                        {c.props.includes('write') && c.props.includes('writeNoResponse') && (
                          <label className="ph-check"><input type="checkbox" checked={!!noResp[k]} onChange={e => setNoResp(x => ({ ...x, [k]: e.target.checked }))} />No response</label>
                        )}
                      </form>
                    )}
                  </div>
                );
              })}
            </details>
          ))}
          <section className="ph-notes">
            <div className="ph-sec-h"><h3>Notifications</h3>{notes.length > 0 && <button type="button" className="ph-chip" onClick={() => setNotes([])}>Clear</button>}</div>
            {notes.length ? (
              <div className="ph-term sm" role="log" aria-live="polite">
                {notes.map(n => <div key={n.id} className="ph-tl rx"><time>{fmtClock(clockAt(n.t), true)}</time><span className="ph-tl-d">{n.name}</span><span className="ph-tl-x">{decodeAs(cfg.format, n.bytes)}</span></div>)}
              </div>
            ) : <p className="ph-note">Subscribe to a characteristic that notifies to see its updates here.</p>}
          </section>
        </div>
      </div>
    );
  }

  const list = net.phone.bt.scan().filter(d => d.kind === 'ble');
  return (
    <div className="ph-page">
      <AppBar title="BLE Explorer" sub={list.length ? `${list.length} device${list.length > 1 ? 's' : ''} advertising` : 'Scanning…'} />
      <div className="ph-scroll">
        {gatt && (
          <button type="button" className="ph-row ph-card" onClick={() => setView('device')}>
            <span className="ph-row-t"><b>{gatt.name || gatt.id}</b><small>Connected · open services</small></span>
            {Ico.chevron}
          </button>
        )}
        {list.length ? (
          <ul className="ph-list ph-cards">
            {list.map(d => (
              <li key={d.id}>
                <button type="button" className="ph-dev ph-card" onClick={() => connect(d)} disabled={!!connecting}>
                  <span className="ph-dev-h">
                    <b>{d.name}</b>
                    {connecting === d.id ? <Spinner label="Connecting" /> : <Bars rssi={d.rssi} title={d.name} />}
                  </span>
                  <small>{d.id}{d.label ? ` · ${d.label}` : ''}{d.rssi != null ? ` · ${d.rssi} dBm` : ''}</small>
                  {d.services?.length > 0 && <span className="ph-props">{d.services.map(u => <i key={u}>{serviceName(u)}</i>)}</span>}
                  <span className="ph-dev-c">{gatt?.id === d.id ? 'Connected' : connecting === d.id ? 'Connecting…' : 'Connect'}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <Empty icon={Ico.refresh} title="No BLE devices advertising">
            An HM-10 module, or an ESP32 / ESP32-C3 sketch that calls <code>BLEDevice::startAdvertising()</code>, shows up here while the simulation runs.
          </Empty>
        )}
      </div>
    </div>
  );
}
