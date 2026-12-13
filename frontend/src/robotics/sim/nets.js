// Robotics Lab — nets: which pins are the same piece of copper. Built by union-find over wires, each module's
// `internal` groups (all GND pins of a board, A4 = SDA…), kit sub-device pin maps and breadboard mounts.
// Also answers the ground question of the logic rule (CONTRACTS.md §6): a signal is only meaningful to a receiver
// whose ground is joined to the sender's ground by wires.

// parts whose two ends are interchangeable: [the end marked GND first, the other end]
const EITHER_END = { pot: ['2', '1'], slide_pot: ['GND', 'VCC'] };

export function buildNets(devices, wires = []) {
  const byId = new Map();
  for (const d of devices) byId.set(d.id, d);
  const idx = new Map(), par = [], who = [];
  const SEP = '\u0001';
  const node = (dev, pin) => {
    const k = dev + SEP + pin;
    let i = idx.get(k);
    if (i === undefined) { i = par.length; idx.set(k, i); par.push(i); who.push({ dev, pin }); }
    return i;
  };
  const find = i => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  const union = (a, b) => { const x = find(a), y = find(b); if (x !== y) par[x] = y; };
  const hasPin = (dev, pin) => !!byId.get(dev)?.def?.pinMap?.[pin];
  const problems = [], wiredAt = [];

  for (const d of devices) {
    for (const g of d.def.internal || []) for (let i = 1; i < g.length; i++) union(node(d.id, g[0]), node(d.id, g[i]));
    if (d.kitOf && d.subMap) {
      for (const [sp, kp] of Object.entries(d.subMap)) if (hasPin(d.id, sp) && hasPin(d.kitOf, kp)) union(node(d.id, sp), node(d.kitOf, kp));
    }
    if (d.mount && d.mount.dev && d.mount.pins) {
      for (const [pin, hole] of Object.entries(d.mount.pins)) {
        if (hasPin(d.id, pin) && hasPin(d.mount.dev, hole)) union(node(d.id, pin), node(d.mount.dev, hole));
        else problems.push({ dev: d.id, msg: `${d.label} is plugged into a breadboard hole that does not exist (${pin} → ${hole}).` });
      }
    }
  }
  for (const w of wires) {
    if (!w || !w.a || !w.b) continue;
    const okA = hasPin(w.a.dev, w.a.pin), okB = hasPin(w.b.dev, w.b.pin);
    if (!okA || !okB) {
      const bad = okA ? w.b : w.a;
      problems.push({ wire: w.id, dev: bad.dev, msg: `A wire goes to "${bad.pin}" on ${byId.get(bad.dev)?.label || bad.dev}, which is not there. Delete it and wire again.` });
      continue;
    }
    const ia = node(w.a.dev, w.a.pin);
    union(ia, node(w.b.dev, w.b.pin));
    wiredAt.push(ia);
  }

  // Groups of two or more pins get a key ('n1'…) the circuit uses. A group is a *net* (listed in sim.nets, "wired")
  // when a wire ends on it or it joins pins of two different parts; a board's own GND pins, or a kit and its
  // servo, alone are not. Breadboards and power rails don't count as parts here.
  const groups = new Map(), wiredRoot = new Set();
  for (let i = 0; i < par.length; i++) { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(i); }
  for (const i of wiredAt) wiredRoot.add(find(i));
  const owner = dev => { const d = byId.get(dev); return d.def.wiring ? null : d.kitOf || d.id; };
  const nets = [], keyOfIdx = new Map(), byKey = new Map(), netById = new Map();
  let gid = 0;
  for (const [root, members] of groups) {
    if (members.length < 2) continue;
    const g = { id: 'n' + ++gid, pins: members.map(i => who[i]), v: 0, logic: null, name: '' };
    byKey.set(g.id, g);
    for (const i of members) keyOfIdx.set(i, g.id);
    const owners = new Set(g.pins.map(p => owner(p.dev)).filter(Boolean));
    if (owners.size >= 2 || wiredRoot.has(root)) { nets.push(g); netById.set(g.id, g); }
  }
  // display name and reference preference (a board's GND is the best 0 V)
  const score = new Map();
  for (const net of byKey.values()) {
    let s = 0, name = null, nameRank = 9;
    for (const { dev, pin } of net.pins) {
      const d = byId.get(dev), p = d.def.pinMap[pin];
      if (p.kind === 'gnd' && !EITHER_END[d.type]) s = Math.max(s, d.def.mcu ? 3 : 2);
      const rank = d.def.mcu ? 0 : d.def.wiring ? 5 : d.kitOf ? 4 : 1;
      if (rank < nameRank) { nameRank = rank; name = `${d.label} ${p.label}`; }
    }
    net.name = name;
    score.set(net.id, s + Math.min(net.pins.length, 50) / 100);
  }

  // the graph never changes once built: each (device, pin) key is worked out once (the simulation asks for them
  // every substep, and building the string each time made garbage)
  const kcache = new Map();
  const keyOf = (dev, pin) => {
    let m = kcache.get(dev);
    if (m === undefined) kcache.set(dev, (m = new Map()));
    let k = m.get(pin);
    if (k === undefined) {
      if (!hasPin(dev, pin)) k = null;
      else { const i = idx.get(dev + SEP + pin); k = (i !== undefined && keyOfIdx.get(i)) || `${dev}:${pin}`; }
      m.set(pin, k);
    }
    return k;
  };
  const netOf = (dev, pin) => netById.get(keyOf(dev, pin)) || null;
  const groupOf = (dev, pin) => byKey.get(keyOf(dev, pin)) || null;
  const gcache = new Map(), gpair = new Map();
  // A potentiometer works either way round: whichever end is wired to a ground net is its ground (the end on a GND
  // net first, then the one marked GND), so a pot with end 1 on GND and end 3 on + is not "without a common ground".
  const groundKeys = dev => {
    const id = typeof dev === 'string' ? dev : dev.id;
    let g = gcache.get(id);
    if (!g) {
      const d = byId.get(id);
      if (!d) g = [];
      else if (EITHER_END[d.type]) {
        const ks = EITHER_END[d.type].filter(p => d.def.pinMap[p]).map(p => keyOf(id, p));
        g = ks.sort((a, b) => (score.get(b) || 0) - (score.get(a) || 0));
      } else g = d.def.pins.filter(p => p.kind === 'gnd').map(p => keyOf(id, p.id));
      gcache.set(id, g);
    }
    return g;
  };
  return {
    nets, problems,
    keyOf, netOf,
    isNet: k => byKey.has(k),                    // the key joins two or more pins (circuit)
    net: k => netById.get(k) || null,            // the key is a real net (wired)
    refScore: k => score.get(k) ?? (/:(GND\w*|-|V-)$/.test(k) ? 1 : 0),
    wired: (dev, pin) => !!netOf(dev, pin),
    connected: (a, b) => { const ka = keyOf(a.dev, a.pin); return ka != null && ka === keyOf(b.dev, b.pin); },
    peers: (dev, pin) => (groupOf(dev, pin)?.pins || []).filter(p => p.dev !== dev || p.pin !== pin),
    group: k => byKey.get(k) || null,
    groundKeys,
    // true when both devices share a ground net (devices without any GND pin, like a button, always pass)
    commonGround(a, b) {
      const ia = typeof a === 'string' ? a : a.id, ib = typeof b === 'string' ? b : b.id;
      let m = gpair.get(ia);
      if (m === undefined) gpair.set(ia, (m = new Map()));
      let r = m.get(ib);
      if (r === undefined) {
        const ga = groundKeys(ia), gb = groundKeys(ib);
        r = !ga.length || !gb.length || ga.some(k => gb.includes(k));
        m.set(ib, r);
      }
      return r;
    },
    // is any GND pin of this device wired to anything?
    groundWired: dev => groundKeys(dev).some(k => netById.has(k)),
    devOf: id => byId.get(id) || null,
  };
}
