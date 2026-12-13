// Phone browser — addresses, URL resolution inside served pages, the `location` rewrite and error pages.
// Pure functions (tested in Node). resolveUrl is also injected verbatim into the page shim (shim.js), so it must stay
// self-contained: no outer variables, only the URL global.
//
// Readings of the contract:
// - Only the simulated network exists: IPv4 addresses and `name.local` (mDNS) names. Anything else is "no internet".
// - Pages run in an iframe whose real location is about:srcdoc, so a sketch's page that builds
//   `ws://${window.location.hostname}/ws` would get an empty host. resolveUrl fills an empty host with the page's
//   host, and rewriteLocation points page code at a stand-in `__phLoc` that answers with the board's address.

/** What the user typed in the address bar → { ok, url, host } | { ok: false, kind, error }. */
export function parseAddress(input) {
  let s = String(input || '').trim();
  if (!s) return { ok: false, kind: 'empty', error: 'Type the robot’s address, like 192.168.4.1 or robot.local.' };
  if (/^https:\/\//i.test(s)) {
    return { ok: false, kind: 'https', error: 'Robot web servers speak plain http. Type http:// instead of https:// (or leave it out).' };
  }
  if (/\s/.test(s)) return { ok: false, kind: 'search', error: 'There is no internet in the lab, so the phone cannot search. Type an IP address or a name ending in .local.' };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'http://' + s;
  let u;
  try { u = new URL(s); } catch { return { ok: false, kind: 'invalid', error: `"${input}" is not an address the phone understands. Try 192.168.4.1 or robot.local.` }; }
  if (u.protocol !== 'http:') return { ok: false, kind: 'scheme', error: `The phone browser opens http:// pages only (not ${u.protocol.replace(':', '')}://).` };
  const host = u.hostname.toLowerCase();
  const ipv4 = /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
  if (!ipv4 && !host.endsWith('.local') && host !== 'localhost') {
    const hint = host.includes('.') ? '' : ` Did you mean ${host}.local?`;
    return { ok: false, kind: 'nointernet', host, error: `There is no internet in the lab, so ${host} cannot be found. Type the robot’s IP address (the sketch prints it on the Serial Monitor) or its name.local.${hint}` };
  }
  if (host === 'localhost') return { ok: false, kind: 'localhost', host, error: 'localhost is the phone itself, and it serves no pages. Type the robot’s IP address instead.' };
  return { ok: true, url: u.href, host };
}

/**
 * Resolve a URL used by a served page against the page's address. kind 'ws' turns http(s) into ws(s) for relative
 * WebSocket URLs. Empty hosts ("ws:///ws", "ws://:81/") take the page's host. Returns null when it cannot be parsed.
 */
export function resolveUrl(raw, base, kind) {
  var s = String(raw == null ? '' : raw).trim();
  var b;
  try { b = new URL(base); } catch (e) { return null; }
  var m = /^([a-z][a-z0-9+.-]*:)\/\/(?=[:/?#]|$)(?::(\d*))?/i.exec(s);
  if (m) s = m[1] + '//' + b.hostname + (m[2] ? ':' + m[2] : '') + s.slice(m[0].length);
  var u;
  try { u = new URL(s, b); } catch (e) { return null; }
  if (kind === 'ws') {
    if (u.protocol === 'http:') u.protocol = 'ws:';
    else if (u.protocol === 'https:') u.protocol = 'wss:';
  }
  return u.href;
}

// --- rewriting `location` in page scripts ----------------------------------------------------------------------

const LOC_RE = /^(?:(?:window|self|document|globalThis|top|parent)\s*\.\s*)?location\b/;
const IDENT = /[\w$]/;
const REGEX_AFTER = '(,=:[!&|?{};+-*%<>~^';

/**
 * Point page code at the phone's stand-in location object: `location.href = '/on'`, `window.location.hostname`,
 * `document.location.reload()` → `__phLoc…`. Strings, comments and regex literals are left alone; template
 * literals are rewritten inside ${…} only. Property accesses like `obj.location` and object keys stay as they are.
 */
export function rewriteLocation(src, name = '__phLoc') {
  const s = String(src);
  let out = '', i = 0, last = '';            // last significant char of code (for the regex heuristic)
  const stack = [];                          // template nesting: brace depth per open ${
  let depth = 0;
  const n = s.length;
  while (i < n) {
    const c = s[i];
    if (c === '"' || c === "'") {
      const j = skipString(s, i, c);
      out += s.slice(i, j); i = j; last = c; continue;
    }
    if (c === '`') { const j = readTemplate(s, i + 1); out += s.slice(i, j.end); i = j.end; if (j.expr) { stack.push(depth); depth = 0; } last = '`'; continue; }
    if (c === '/' && s[i + 1] === '/') { const j = s.indexOf('\n', i); const e = j < 0 ? n : j; out += s.slice(i, e); i = e; continue; }
    if (c === '/' && s[i + 1] === '*') { const j = s.indexOf('*/', i + 2); const e = j < 0 ? n : j + 2; out += s.slice(i, e); i = e; continue; }
    if (c === '/' && (last === '' || REGEX_AFTER.includes(last))) { const j = skipRegex(s, i); out += s.slice(i, j); i = j; last = 'r'; continue; }
    if (c === '{') depth++;
    if (c === '}') {
      if (depth === 0 && stack.length) {           // end of a ${…}: continue the template literal
        depth = stack.pop();
        const j = readTemplate(s, i + 1);
        out += s.slice(i, j.end); i = j.end;
        if (j.expr) { stack.push(depth); depth = 0; }
        last = '`';
        continue;
      }
      depth--;
    }
    if ((c === 'l' || c === 'w' || c === 's' || c === 'd' || c === 'g' || c === 't' || c === 'p') && !IDENT.test(s[i - 1] || '') && prevNonSpace(s, i) !== '.') {
      const m = LOC_RE.exec(s.slice(i, i + 40));
      if (m && !/^\s*:(?!:)/.test(s.slice(i + m[0].length)) || (m && isTernaryBranch(s, i))) {
        out += name; i += m[0].length; last = 'n'; continue;
      }
    }
    out += c;
    if (!/\s/.test(c)) last = IDENT.test(c) ? 'a' : c;
    i++;
  }
  return out;
}

function prevNonSpace(s, i) {
  let k = i - 1;
  while (k >= 0 && /\s/.test(s[k])) k--;
  return s[k] || '';
}
// `cond ? location : x` — a colon after the name, but it is a ternary branch, not an object key
function isTernaryBranch(s, i) { return prevNonSpace(s, i) === '?'; }

function skipString(s, i, q) {
  let j = i + 1;
  while (j < s.length && s[j] !== q && s[j] !== '\n') j += s[j] === '\\' ? 2 : 1;
  return Math.min(s.length, j + 1);
}
function readTemplate(s, i) {        // from just after ` or }: to the closing ` (expr false) or just after ${ (expr true)
  let j = i;
  while (j < s.length) {
    if (s[j] === '\\') { j += 2; continue; }
    if (s[j] === '`') return { end: j + 1, expr: false };
    if (s[j] === '$' && s[j + 1] === '{') return { end: j + 2, expr: true };
    j++;
  }
  return { end: s.length, expr: false };
}
function skipRegex(s, i) {
  let j = i + 1, cls = false;
  while (j < s.length && s[j] !== '\n') {
    const c = s[j];
    if (c === '\\') { j += 2; continue; }
    if (c === '[') cls = true;
    else if (c === ']') cls = false;
    else if (c === '/' && !cls) { j++; while (j < s.length && /[a-z]/i.test(s[j])) j++; return j; }
    j++;
  }
  return j;
}

/**
 * An inline handler attribute (onclick="…") rewritten for the phone: location → __phLoc, and `return false` is
 * remembered on the event so the shim knows the page cancelled the click or submit.
 */
export function wrapHandler(code) {
  return `var __r=(function(event){${rewriteLocation(code)}\n}).call(this,event);if(__r===false&&event)event.__phPrevented=true;return __r;`;
}

/** <meta http-equiv="refresh" content="5; url=/data"> → { seconds, url } | null */
export function parseRefresh(content) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(?:[;,]\s*(?:url\s*=\s*)?['"]?([^'"]*)['"]?)?\s*$/i.exec(String(content || ''));
  if (!m) return null;
  return { seconds: Math.max(0, +m[1]), url: m[2] ? m[2].trim() : null };
}

/** The security policy of every served page: inline code only, no network (the shim routes everything). */
export const PAGE_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; " +
  "font-src data:; media-src data: blob:; form-action 'none'; base-uri about:";

/**
 * A failed request → a friendly error page { kind, title, text, tips }. `res.error` (from sim.net) is shown as is;
 * the kind picks the title and tips.
 */
export function describeFailure(res, { url, wifi } = {}) {
  const host = (() => { try { return new URL(url).host; } catch { return url || 'the robot'; } })();
  const err = String(res?.error || '');
  if (wifi && !wifi.connected) {
    return { kind: 'nowifi', title: 'No Wi‑Fi', text: 'The phone is not connected to a Wi‑Fi network, so it cannot reach the robot.',
      tips: ['Open Settings → Wi‑Fi and join the network the robot uses (LabNet, or the robot’s own access point).'] };
  }
  if (/time|did not answer|no answer|handleClient/i.test(err)) {
    return { kind: 'timeout', title: 'The robot did not answer', text: err || `${host} took longer than 5 seconds to answer.`,
      tips: ['With WebServer.h, call server.handleClient() in every pass of loop(), and avoid long delay() calls.',
        'Check that the handler for this page calls server.send(…) (or request->send(…)).'] };
  }
  if (/refus|no server|not listening|port/i.test(err)) {
    return { kind: 'refused', title: 'Connection refused', text: err || `${host} is on the network, but nothing answers on that port.`,
      tips: ['Make sure the sketch calls server.begin() after the Wi‑Fi connects.', 'Check the port number: web servers usually use 80.'] };
  }
  if (/mdns|\.local|resolve|name/i.test(err)) {
    return { kind: 'unresolved', title: 'Name not found', text: err || `No device answers to ${host}.`,
      tips: ['Call MDNS.begin("name") after the Wi‑Fi connects, and type name.local here.', 'Or use the IP address the sketch prints on the Serial Monitor.'] };
  }
  if (/not running|no program|powered/i.test(err)) {
    return { kind: 'notrunning', title: 'The board is not running', text: err,
      tips: ['Press Run, check the board\u2019s power, and upload the sketch.'] };
  }
  if (/unreach|no device|not found|no route|another network|different|not on/i.test(err) || !err) {
    return { kind: 'unreachable', title: 'Can’t reach this address', text: err || `Nothing on this network has the address ${host}.`,
      tips: ['Check the IP address on the Serial Monitor (WiFi.localIP() or WiFi.softAPIP()).',
        'The phone and the robot must be on the same network: the robot’s own access point uses 192.168.4.x, LabNet 192.168.1.x.',
        'Is the simulation running and the board powered?'] };
  }
  return { kind: 'other', title: 'The page could not load', text: err, tips: [] };
}
