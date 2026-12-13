// Phone browser — turn the HTML a sketch served into the srcdoc of the sandboxed page frame (browser only: uses
// DOMParser, which never runs scripts or loads anything).
//   1. Stylesheets, scripts and images the page links from the robot are fetched over the simulated network and
//      inlined, so the frame itself needs no network at all. Internet resources are dropped with a note.
//   2. Page code is pointed at the phone's location stand-in and inline handlers learn to report `return false`.
//   3. The head gets, in this order: the security policy (no network, inline code only), <base href="about:blank">
//      (a missed navigation cannot resolve to a real address) and the shim (shim.js).
import { PAGE_CSP, parseRefresh, resolveUrl, rewriteLocation, wrapHandler } from './address.js';
import { headerOf } from './bridge.js';
import { bytesToText, toBase64, toBytes } from './codec.js';
import { buildShim } from './shim.js';

const MAX_SUBRESOURCES = 24;
const MAX_IMAGE = 512 * 1024;
const JS_TYPES = /^(|text\/javascript|application\/javascript|module|text\/ecmascript)$/i;

const onLabNetwork = url => {
  try { const h = new URL(url).hostname; return /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.endsWith('.local'); } catch { return false; }
};

/**
 * preparePage(html, { url, load }) → { srcdoc, title, refresh, notes }
 *   load(url) → Promise<{ status, headers, body, type } | { error }>   (httpFollow on the phone)
 */
export async function preparePage(html, { url, load }) {
  const doc = new DOMParser().parseFromString(String(html), 'text/html');
  const notes = [];
  let refresh = null;

  for (const m of doc.querySelectorAll('meta[http-equiv]')) {
    const k = (m.getAttribute('http-equiv') || '').toLowerCase();
    if (k === 'refresh') { refresh = parseRefresh(m.getAttribute('content')); m.remove(); }
    else if (k === 'content-security-policy') m.remove();
  }
  for (const el of doc.querySelectorAll('base, link[rel~="icon"], link[rel="manifest"], link[rel~="preload"], link[rel~="prefetch"], link[rel~="preconnect"], link[rel~="dns-prefetch"], iframe, frame, object, embed')) el.remove();

  // 1. subresources
  let budget = MAX_SUBRESOURCES;
  const jobs = [];
  const external = new Set();
  const fetchFor = (el, attr, apply) => {
    const raw = el.getAttribute(attr);
    if (!raw || /^\s*data:/i.test(raw)) return;
    const abs = resolveUrl(raw, url);
    if (!abs || !onLabNetwork(abs)) { if (abs) external.add(new URL(abs).host); apply(null); return; }
    if (budget-- <= 0) { apply(null); return; }
    jobs.push(load(abs).then(res => apply(res && !res.error && res.status < 400 ? res : null, abs), () => apply(null, abs)));
  };
  for (const l of doc.querySelectorAll('link[rel~="stylesheet"][href]')) {
    fetchFor(l, 'href', res => {
      if (!res) { l.remove(); return; }
      const st = doc.createElement('style');
      st.textContent = bytesToText(toBytes(res.body));
      l.replaceWith(st);
    });
  }
  for (const s of doc.querySelectorAll('script[src]')) {
    fetchFor(s, 'src', (res, abs) => {
      s.removeAttribute('src');
      if (!res) { s.textContent = ''; s.setAttribute('type', 'text/plain'); if (abs) notes.push(`The script ${abs} did not load.`); return; }
      s.textContent = rewriteLocation(bytesToText(toBytes(res.body)));
    });
  }
  for (const img of doc.querySelectorAll('img[src]')) {
    fetchFor(img, 'src', res => {
      if (!res) { img.removeAttribute('src'); return; }
      const bytes = toBytes(res.body);
      const type = res.type || headerOf(res.headers, 'content-type') || 'image/png';
      if (bytes.length > MAX_IMAGE || !/^image\//i.test(type)) { img.removeAttribute('src'); return; }
      img.setAttribute('src', `data:${type.split(';')[0]};base64,${toBase64(bytes)}`);
    });
  }
  for (const el of doc.querySelectorAll('[srcset]')) el.removeAttribute('srcset');
  await Promise.all(jobs);
  if (external.size) notes.push(`This page uses files from the internet (${[...external].slice(0, 3).join(', ')}), which the lab does not have. Serve them from the sketch instead.`);

  // 2. page code
  for (const s of doc.querySelectorAll('script:not([src])')) {
    if (JS_TYPES.test(s.getAttribute('type') || '')) s.textContent = rewriteLocation(s.textContent);
  }
  for (const el of doc.querySelectorAll('*')) {
    for (const at of [...el.attributes]) {
      if (/^on[a-z]+$/i.test(at.name)) el.setAttribute(at.name, wrapHandler(at.value));
      else if ((at.name === 'href' || at.name === 'action' || at.name === 'formaction') && /^\s*javascript:/i.test(at.value)) {
        el.setAttribute(at.name, 'javascript:' + rewriteLocation(at.value.replace(/^\s*javascript:/i, '')));
      }
    }
  }

  // 3. head
  const head = doc.head;
  const csp = doc.createElement('meta');
  csp.setAttribute('http-equiv', 'Content-Security-Policy');
  csp.setAttribute('content', PAGE_CSP);
  const base = doc.createElement('base');
  base.setAttribute('href', 'about:blank');
  const shim = doc.createElement('script');
  shim.textContent = buildShim(url);
  head.prepend(csp, base, shim);
  if (!doc.querySelector('meta[name="viewport"]')) {
    const vp = doc.createElement('meta');
    vp.setAttribute('name', 'viewport');
    vp.setAttribute('content', 'width=device-width, initial-scale=1');
    shim.after(vp);
  }

  return { srcdoc: '<!DOCTYPE html>\n' + doc.documentElement.outerHTML, title: doc.title || '', refresh, notes };
}
