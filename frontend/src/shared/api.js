// Storage: the local Python server when it is running, the browser's localStorage otherwise.
// Writes always go to both, so nothing is lost if the server is stopped later.
const PFX = 'elab:';
export const local = {
  get(k, d) { try { const v = localStorage.getItem(PFX + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(PFX + k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
  del(k) { try { localStorage.removeItem(PFX + k); } catch { /* ignore */ } },
};

// parts in a saved design, counted like the server does: electronics boards, mechanisms, robots
const countParts = data => data?.sim?.comps?.length ?? data?.parts?.length ?? data?.devices?.length ?? 0;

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
  _init: null,
  // safe to call from every lab: the health check runs once per page load
  init() { return (this._init ||= this._check()); },
  async _check() {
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
  // kind: 'electronics' | 'mechanics' | 'robotics' — each lab lists only its own designs
  async designs(kind = 'electronics') {
    if (this.online) { try { return (await req('GET', `/designs?kind=${kind}`)).designs; } catch { /* fall through */ } }
    return local.get('designs', []).filter(d => (d.kind || 'electronics') === kind).map(({ data, ...d }) => d);
  },
  async saveDesign(name, data, kind = 'electronics') {
    if (this.online) { try { return await req('POST', '/designs', { name, data, kind }); } catch { /* fall through */ } }
    const list = local.get('designs', []), now = Date.now() / 1000;
    const d = { id: Math.max(0, ...list.map(x => x.id)) + 1, name, kind, data, parts: countParts(data), created: now, updated: now };
    list.unshift(d); local.set('designs', list);
    const { data: _omit, ...meta } = d;
    return meta;
  },
  // rename a saved design and/or replace what it holds: { name?, data? } → its new details (without the data).
  // Throws when the design does not exist (error.status 404) or could not be written.
  async updateDesign(id, { name, data } = {}) {
    const patch = {};
    if (name != null) patch.name = String(name);
    if (data !== undefined) patch.data = data;
    if (this.online) {
      try { return await req('PUT', `/designs/${id}`, patch); } catch (e) { if (e.status === 404 || e.status === 422 || e.status === 413) throw e; }
    }
    const list = local.get('designs', []), d = list.find(x => x.id === id);
    if (!d) { const e = new Error(`design ${id} not found`); e.status = 404; throw e; }
    if (patch.name !== undefined) d.name = patch.name.trim() || d.name;
    if ('data' in patch) { d.data = patch.data; d.parts = countParts(patch.data); }
    d.updated = Date.now() / 1000;
    local.set('designs', list);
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
