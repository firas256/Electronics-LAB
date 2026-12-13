// Phone app — Browser: opens the pages a sketch serves (http://IP or name.local) over the simulated Wi‑Fi. HTML runs
// in a sandboxed iframe (scripts and forms only — no same-origin, no network) with the shim that routes links, forms,
// fetch, XMLHttpRequest, EventSource and WebSocket to the board through the page bridge. Address bar, back, reload,
// a start page listing the boards on the phone's network, friendly error pages, and the page's own messages.
import { useEffect, useRef, useState } from 'react';
import { useBack, useConfig, useNet, usePhone } from '../context.js';
import { describeFailure, parseAddress, resolveUrl } from '../address.js';
import { createFrameBridge, EXPAND_EVENT, GONE_ERROR, headerOf, httpFollow, STATUS_TEXT } from '../bridge.js';
import { bytesToText, toBase64, toBytes } from '../codec.js';
import { preparePage } from '../page.js';
import { Ico, Sheet } from '../ui.jsx';
import { pageRoom } from './room.js';

const MAX_LOGS = 60;
// The open page and its history, per radio world: they outlive the Browser while the phone is hidden. On phones the
// phone is a bottom sheet that closes whenever another panel opens (to move a sensor's slider, say), and coming back
// should show the same page, not the start page. The page is shown again from what the board sent (its script starts
// over, like a phone browser restoring a tab); nothing is asked of the board until the page asks.
const kept = new WeakMap();

export default function Browser({ active = true }) {
  const { net, robo, running } = usePhone();
  useNet(net);
  const [cfg, save] = useConfig('browser');
  const [keep] = useState(() => kept.get(net) || null);
  const [addr, setAddr] = useState(keep?.addr ?? cfg.url);
  const [hist, setHist] = useState(keep?.hist ?? { list: [], i: -1 });
  const [page, setPage] = useState(keep?.page ?? { kind: 'start', token: 0 });
  const [loading, setLoading] = useState(false);
  const [logs, setLogs] = useState([]);
  const [showLogs, setShowLogs] = useState(false);
  const [alertMsg, setAlertMsg] = useState(null);
  const [addrErr, setAddrErr] = useState(null);
  const seq = useRef(keep?.page?.token ?? 0);
  useEffect(() => { kept.set(net, { page, hist, addr }); }, [net, page, hist, addr]);
  const frame = useRef(null);
  const loads = useRef(0);
  const input = useRef(null);

  // Phones: a page taller than the screen (the web car's joystick below the fold in a half-open bottom sheet) asks
  // the lab to open the phone's sheet fully, and gives that room back when the Browser closes or goes to the
  // background, or shows a page that fits (room.js)
  const room = useRef(null);
  useEffect(() => {
    const r = pageRoom(snap => window.dispatchEvent(new CustomEvent(EXPAND_EVENT, { detail: { snap } })));
    room.current = r;
    return () => { r.dispose(); if (room.current === r) room.current = null; };
  }, []);
  useEffect(() => { room.current?.show(page.token, page.kind); }, [page.token, page.kind]);
  useEffect(() => { room.current?.active(active); }, [active]);

  const finish = (token, next, req, mode) => {
    if (token !== seq.current) return;
    setLoading(false);
    setPage({ ...next, token });
    setLogs([]);
    setShowLogs(false);
    loads.current = 0;
    if (next.url) setAddr(next.url);
    if (mode === 'push' && req) {
      const entry = { ...req, url: next.url || req.url };
      setHist(h => { const list = [...h.list.slice(0, h.i + 1), entry]; return { list, i: list.length - 1 }; });
      if (next.kind !== 'error') save(c => ({ ...c, url: entry.url, recent: [entry.url, ...c.recent.filter(u => u !== entry.url)].slice(0, 6) }));
    }
  };

  /** Load a request: mode 'push' (new page), 'stay' (reload / back / forward). */
  const load = async (req, mode = 'push') => {
    const token = ++seq.current;
    setLoading(true);
    setAddrErr(null);
    // links and forms of a page follow the address bar's rules: http only, lab network only
    const chk = parseAddress(req.url.replace(/^https:/i, 'http:'));
    const bad = !chk.ok ? chk.error : /^https:/i.test(req.url) ? parseAddress(req.url).error : null;
    if (bad) { finish(token, { kind: 'error', url: req.url, title: 'Can’t open this address', text: bad, tips: [] }, req, mode); return; }
    const wifi = net.phone.wifi.status;
    if (!wifi.connected) { finish(token, { ...describeFailure({}, { url: req.url, wifi }), kind: 'error', url: req.url }, req, mode); return; }
    const res = await httpFollow(net.phone, req);
    if (token !== seq.current) return;
    if (res.error) { finish(token, { ...describeFailure(res, { url: req.url, wifi: net.phone.wifi.status }), kind: 'error', url: req.url }, req, mode); return; }
    const url = res.url;
    const type = String(res.type || headerOf(res.headers, 'content-type') || '').toLowerCase();
    const bytes = toBytes(res.body ?? '');
    const status = res.status;
    // the board that served the page: a page outlives it (another design opened, the board removed), see the bridge
    const from = res.dev ? net.device?.(res.dev) : null;
    const base = { url, status, statusText: res.statusText || STATUS_TEXT[status] || '', dev: res.dev || null, devType: from?.type || null, board: from?.label || '' };
    if (!bytes.length && status >= 400) { finish(token, { ...base, ...httpProblem(status, url), kind: 'error' }, req, mode); return; }
    if (type.includes('html') || (!type && /^\s*</.test(bytesToText(bytes.subarray(0, 64))))) {
      const p = await preparePage(bytesToText(bytes), { url, load: u => httpFollow(net.phone, { method: 'GET', url: u }) });
      finish(token, { kind: 'html', ...base, ...p }, req, mode);
    } else if (type.startsWith('image/')) {
      finish(token, { kind: 'image', ...base, src: `data:${type.split(';')[0]};base64,${toBase64(bytes)}` }, req, mode);
    } else if (!type || /^text\/|json|javascript|xml|csv/.test(type)) {
      let text = bytesToText(bytes);
      if (type.includes('json')) { try { text = JSON.stringify(JSON.parse(text), null, 2); } catch { /* show it as sent */ } }
      finish(token, { kind: 'text', ...base, text, type }, req, mode);
    } else {
      finish(token, { kind: 'binary', ...base, size: bytes.length, type }, req, mode);
    }
  };

  const go = req => load({ method: 'GET', headers: {}, ...req }, 'push');
  const reload = () => { const e = hist.list[hist.i]; if (e) load({ method: 'GET', url: e.url, headers: {} }, 'stay'); };
  const back = () => {
    if (hist.i <= 0) { if (page.kind !== 'start') { seq.current++; setLoading(false); setPage({ kind: 'start', token: seq.current }); setHist({ list: [], i: -1 }); return true; } return false; }
    const i = hist.i - 1;
    setHist(h => ({ ...h, i }));
    load({ method: 'GET', url: hist.list[i].url, headers: {} }, 'stay');
    return true;
  };
  const stop = () => { seq.current++; setLoading(false); };
  const startPage = () => { seq.current++; setLoading(false); setPage({ kind: 'start', token: seq.current }); setHist({ list: [], i: -1 }); };
  const api = useRef({});
  api.current = { go, reload, back };
  useBack(() => back());

  const submit = e => {
    e.preventDefault();
    const r = parseAddress(addr);
    if (!r.ok) { setAddrErr(r.error); return; }
    input.current?.blur();
    go({ url: r.url });
  };

  // the page's bridge: messages from this page's frame only
  useEffect(() => {
    if (page.kind !== 'html') return undefined;
    const { token, dev, devType, board, url } = page;
    const bridge = createFrameBridge({
      phone: net.phone, url,
      post: m => frame.current?.contentWindow?.postMessage(m, '*'),
      navigate: n => (n.reload ? api.current.reload() : n.back ? api.current.back() : api.current.go(n)),
      log: l => setLogs(ls => [...ls.slice(-(MAX_LOGS - 1)), l]),
      title: t => setPage(p => (p.token === token ? { ...p, title: t || p.title } : p)),
      alert: t => setAlertMsg(t),
      // the page's height and its screen's: a page taller than the screen asks for more room (see room above)
      size: sz => room.current?.size(token, sz),
      // the board that served this page left the bench: after a few failed tries the page is replaced by an explanation
      gone: () => { if (!dev || typeof net.device !== 'function') return false; const d = net.device(dev); return !d || d.type !== devType; },
      onGone: () => setPage(p => (p.token === token ? gonePage(p, board) : p)),
    });
    const onMsg = e => { if (frame.current && e.source === frame.current.contentWindow) bridge.handle(e.data); };
    window.addEventListener('message', onMsg);
    return () => { window.removeEventListener('message', onMsg); bridge.dispose(); };
  }, [page.token, page.kind, page.url, page.dev, page.devType, page.board, net]);

  // <meta http-equiv="refresh">: reload (or go on) after the delay, while the simulation runs
  useEffect(() => {
    const r = page.kind === 'html' && page.refresh;
    if (!r) return undefined;
    let timer = 0;
    const fire = () => {
      if (!robo.running) { timer = setTimeout(fire, 1000); return; }
      const next = r.url && resolveUrl(r.url, page.url);
      if (next) api.current.go({ url: next }); else api.current.reload();
    };
    timer = setTimeout(fire, Math.max(0.5, r.seconds) * 1000);
    return () => clearTimeout(timer);
  }, [page.token, page.kind, page.refresh, page.url, robo]);

  const onFrameLoad = () => {
    loads.current++;
    if (loads.current > 1) {
      setPage(p => ({ kind: 'error', token: p.token, url: p.url, title: 'The page tried to leave', text: 'The page tried to open an address on its own (not through a link, a form or fetch), which the phone cannot follow.',
        tips: ['Use a link (<a href="/path">) or set location.href = "/path" in the page’s script.'] }));
    }
  };

  const title = page.kind === 'html' ? page.title || hostOf(page.url) : page.kind === 'start' ? 'Start' : hostOf(page.url);
  const errs = logs.filter(l => l.level !== 'info').length;

  return (
    <div className="ph-page ph-browser">
      <form className="ph-addr" onSubmit={submit} role="search">
        <button type="button" className="ph-ib sm" onClick={back} disabled={page.kind === 'start' && !loading} aria-label="Back">{Ico.back}</button>
        <span className="ph-addr-f">
          {Ico.globe}
          <input ref={input} value={addr} onChange={e => { setAddr(e.target.value); setAddrErr(null); }} onFocus={e => e.target.select()}
            aria-label="Address" placeholder="192.168.4.1 or robot.local" inputMode="url" autoComplete="off" autoCapitalize="off" spellCheck="false" enterKeyHint="go" aria-invalid={!!addrErr} />
        </span>
        {loading
          ? <button type="button" className="ph-ib sm" onClick={stop} aria-label="Stop loading">{Ico.stop}</button>
          : <button type="button" className="ph-ib sm" onClick={reload} disabled={hist.i < 0} aria-label="Reload">{Ico.refresh}</button>}
      </form>
      {loading && <div className="ph-progress" role="progressbar" aria-label={running ? 'Loading' : 'Waiting for the simulation'} />}
      {addrErr && <p className="ph-addr-err" role="alert">{addrErr}</p>}
      <div className="ph-view" aria-busy={loading}>
        {page.kind === 'start' && <StartPage net={net} recent={cfg.recent} onGo={url => { setAddr(url); go({ url }); }} />}
        {page.kind === 'html' && (
          <iframe key={page.token} ref={frame} className="ph-frame" title={title} sandbox="allow-scripts allow-forms" srcDoc={page.srcdoc}
            referrerPolicy="no-referrer" onLoad={onFrameLoad} />
        )}
        {page.kind === 'text' && <pre className="ph-textpage" tabIndex={0}>{page.text || '(empty answer)'}</pre>}
        {page.kind === 'image' && <div className="ph-imgpage"><img src={page.src} alt={`Image from ${hostOf(page.url)}`} /></div>}
        {page.kind === 'binary' && <div className="ph-errpage"><h3>Nothing to show</h3><p>The robot sent {page.size} bytes of {page.type || 'data'}, which a browser downloads instead of showing.</p></div>}
        {page.kind === 'error' && <ErrorPage page={page} running={running} onRetry={reload} canRetry={hist.i >= 0} onStart={startPage} />}
      </div>
      {(page.kind === 'html' || page.kind === 'text') && (page.status >= 400 || logs.length > 0 || page.notes?.length > 0) && (
        <div className="ph-pagebar">
          {page.status >= 400 && <span className="ph-badge bad">{page.status} {page.statusText}</span>}
          {(logs.length > 0 || page.notes?.length > 0) && (
            <button type="button" className={`ph-chip${errs ? ' bad' : ''}`} onClick={() => setShowLogs(v => !v)} aria-expanded={showLogs}>
              {errs ? `${errs} page error${errs > 1 ? 's' : ''}` : `${logs.length + (page.notes?.length || 0)} page message${logs.length + (page.notes?.length || 0) > 1 ? 's' : ''}`}
            </button>
          )}
        </div>
      )}
      {showLogs && (
        <div className="ph-pagelog" role="log" aria-label="Messages from the page">
          {(page.notes || []).map((n, i) => <p key={`n${i}`} className="warn">{n}</p>)}
          {logs.map((l, i) => <p key={i} className={l.level}>{l.text}</p>)}
        </div>
      )}
      {alertMsg !== null && (
        <Sheet title={hostOf(page.url) + ' says'} onClose={() => setAlertMsg(null)} actions={<button type="button" className="ph-btn acc" onClick={() => setAlertMsg(null)}>OK</button>}>
          <p className="ph-alert">{alertMsg}</p>
        </Sheet>
      )}
    </div>
  );
}

const hostOf = url => { try { return new URL(url).host; } catch { return url || ''; } };

// the error page that replaces a page whose board left the bench (its script was still trying to reconnect)
const gonePage = (p, board) => ({
  kind: 'error', token: p.token, url: p.url, gone: true,
  title: GONE_ERROR.replace(/\.$/, ''),
  text: `${board ? `${board} served this page` : 'The board that served this page'}, but it is no longer part of the design (another design was opened, or the board was removed), so the phone stopped the page’s attempts to reconnect.`,
  tips: ['The start page lists the boards on the network now.', 'Open the design again and press Run to use this page.'],
});

function httpProblem(status, url) {
  const path = (() => { try { return new URL(url).pathname; } catch { return url; } })();
  if (status === 404) {
    return { title: '404 — no page here', text: `The robot answered, but its sketch has no page at ${path}.`,
      tips: [`Add server.on("${path}", handler) to the sketch, or check the address.`, 'server.onNotFound(…) lets the sketch answer unknown pages.'] };
  }
  return { title: `${status} ${STATUS_TEXT[status] || 'Error'}`, text: `The robot answered ${status} with an empty page.`, tips: [] };
}

function ErrorPage({ page, running, onRetry, canRetry, onStart }) {
  return (
    <div className="ph-errpage" role="alert">
      <span className="ph-errpage-i" aria-hidden="true">{Ico.globe}</span>
      <h3>{page.title}</h3>
      <p>{page.text}</p>
      {page.tips?.length > 0 && <ul>{page.tips.map((t, i) => <li key={i}>{t}</li>)}</ul>}
      {!running && !page.gone && <p className="ph-note warn">The simulation is paused: press Run, then try again.</p>}
      <div className="ph-errpage-a">
        {page.gone && <button type="button" className="ph-btn acc" onClick={onStart}>Start page</button>}
        {canRetry && <button type="button" className={`ph-btn${page.gone ? '' : ' acc'}`} onClick={onRetry}>Try again</button>}
      </div>
    </div>
  );
}

/** Boards the phone can open, from the radio world (and why the others are out of reach). */
function StartPage({ net, recent, onGo }) {
  const wifi = net.phone.wifi.status;
  const rows = [];
  for (const b of net.boards || []) {
    const w = b.wifi;
    if (!w) continue;
    if (w.ip) rows.push({ key: b.dev + 'sta', ip: w.ip, label: b.label, net: w.ssid, ok: wifi.connected && wifi.ssid === w.ssid });
    if (w.ap?.ip) rows.push({ key: b.dev + 'ap', ip: w.ap.ip, label: `${b.label} (its hotspot)`, net: w.ap.ssid, ok: wifi.connected && wifi.ssid === w.ap.ssid });
  }
  return (
    <div className="ph-start">
      <h3>Robots on the network</h3>
      {!wifi.connected && <p className="ph-note warn">The phone is not on Wi‑Fi. Join a network in Settings first.</p>}
      {rows.length ? (
        <ul className="ph-list ph-card">
          {rows.map(r => (
            <li key={r.key}>
              <button type="button" className="ph-row" onClick={() => onGo(`http://${r.ip}/`)}>
                <span className="ph-row-t"><b>{r.label}</b><small>http://{r.ip}/ · {r.ok ? `on ${r.net}` : `on "${r.net}" — join it to open this`}</small></span>
                {Ico.chevron}
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="ph-note">No board has an IP address yet. Run a sketch that connects to Wi‑Fi (WiFi.begin) or starts a hotspot (WiFi.softAP) and serves a page.</p>}
      {recent.length > 0 && (
        <>
          <h3>Recent</h3>
          <ul className="ph-list ph-card">
            {recent.map(u => (
              <li key={u}><button type="button" className="ph-row" onClick={() => onGo(u)}><span className="ph-row-t"><b>{u.replace(/^http:\/\//, '')}</b></span>{Ico.chevron}</button></li>
            ))}
          </ul>
        </>
      )}
      <p className="ph-note">Type the address the sketch prints on the Serial Monitor (for example 192.168.4.1), or a name.local if it starts mDNS.</p>
    </div>
  );
}

