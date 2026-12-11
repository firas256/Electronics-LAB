// Storage: the local Python server when it is running, the browser's localStorage otherwise.
// Writes always go to both, so nothing is lost if the server is stopped later.
const PFX = 'elab:';
export const local = {
  get(k, d) { try { const v = localStorage.getItem(PFX + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(PFX + k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
  del(k) { try { localStorage.removeItem(PFX + k); } catch { /* ignore */ } },
};

async function req(method, path, body) {
  const r = await fetch('/api' + path, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) { const e = new Error(`${method} ${path} → ${r.status}`); e.status = r.status; throw e; }
  return r.json();
}

export const api = {
  online: false,
  async init() {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 1500);
      const r = await fetch('/api/health', { signal: ctl.signal });
      clearTimeout(t);
      this.online = r.ok && (await r.json()).ok === true;
    } catch { this.online = false; }
    return this.online;
  },
  async progress() {
    const loc = local.get('progress', {});
    if (!this.online) return loc;
    try {
      const srv = (await req('GET', '/progress')).levels;
      const out = { ...loc };
      for (const [k, v] of Object.entries(srv)) out[k] = Math.max(out[k] || 0, v);
      return out;
    } catch { return loc; }
  },
  async setStars(id, stars) {
    const p = local.get('progress', {}); p[id] = Math.max(p[id] || 0, stars); local.set('progress', p);
    if (this.online) req('PUT', `/progress/${id}`, { stars }).catch(() => {});
  },
  async resetProgress() {
    local.set('progress', {});
    if (this.online) await req('DELETE', '/progress').catch(() => {});
  },
  async board(id) {
    if (this.online) {
      try { return (await req('GET', `/boards/${id}`)).data; } catch (e) { if (e.status !== 404) console.warn(e); }
    }
    return local.get('board:' + id, null);
  },
  saveBoard(id, data) {
    local.set('board:' + id, data);
    if (this.online) req('PUT', `/boards/${id}`, { data }).catch(() => {});
  },
  deleteBoard(id) {
    local.del('board:' + id);
    if (this.online) req('DELETE', `/boards/${id}`).catch(() => {});
  },
  async settings() {
    const loc = local.get('settings', {});
    if (!this.online) return loc;
    try { return { ...loc, ...(await req('GET', '/settings')).settings }; } catch { return loc; }
  },
  setSetting(key, value) {
    const s = local.get('settings', {}); s[key] = value; local.set('settings', s);
    if (this.online) req('PUT', `/settings/${key}`, { value }).catch(() => {});
  },
  // sandbox designs
  async designs() {
    if (this.online) { try { return (await req('GET', '/designs')).designs; } catch { /* fall through */ } }
    return local.get('designs', []).map(({ data, ...d }) => d);
  },
  async saveDesign(name, data) {
    if (this.online) { try { return await req('POST', '/designs', { name, data }); } catch { /* fall through */ } }
    const list = local.get('designs', []), now = Date.now() / 1000;
    const d = { id: Math.max(0, ...list.map(x => x.id)) + 1, name, data, parts: data?.sim?.comps?.length || 0, created: now, updated: now };
    list.unshift(d); local.set('designs', list);
    const { data: _omit, ...meta } = d;
    return meta;
  },
  async design(id) {
    if (this.online) { try { return await req('GET', `/designs/${id}`); } catch { /* fall through */ } }
    return local.get('designs', []).find(d => d.id === id) || null;
  },
  async deleteDesign(id) {
    if (this.online) { try { await req('DELETE', `/designs/${id}`); return; } catch { /* fall through */ } }
    local.set('designs', local.get('designs', []).filter(d => d.id !== id));
  },
};
