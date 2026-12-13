// Mechanics Lab — placement helpers for the editor: what a part would mesh with or bump into if placed here
// (the green / red ghost), and which belt or chain fits two pulleys.
import { analyze, normalizeDesign, wrapLength, stockBelt, stockChain } from './analyze.js';
import { CHAIN_PITCH } from './parts.js';
import { dot, sub, len, perp } from './geom.js';

// part = { id?, type, props, at, rot?, axis? }. Give the id of an existing part to preview moving it.
// → { ok, meshes: [{ with, kind, ratio }], problems: [problems that name this part] }
export function previewPart(design, part) {
  const d = normalizeDesign(design);
  const id = part.id || '__ghost';
  const A = analyze({ ...d, parts: [...d.parts.filter(p => p.id !== id), { ...part, id }] });
  const meshes = A.edges.filter(e => e.pa === id || e.pb === id)
    .map(e => ({ with: e.pa === id ? e.pb : e.pa, kind: e.kind, ratio: e.lin ? (e.pa === id ? e.k : 1 / e.k) : null }));
  const problems = A.problems.filter(p => p.parts.includes(id));
  return { ok: !problems.some(p => p.level === 'error'), meshes, problems };
}

// the stock belt (length in mm) or chain (links) that fits between two pulleys / sprockets, or null if they
// aren't lined up. → { need (mm, or links for chains), length }
export function beltFor(design, aId, bId, crossed = false) {
  const A = analyze(design), a = A.info.get(aId), b = A.info.get(bId);
  if (!a?.axle || !b?.axle || a.p.type !== b.p.type || !['pulley', 'sprocket'].includes(a.p.type)) return null;
  if (a.axisName !== b.axisName || Math.abs(dot(sub(b.c, a.c), a.a)) > 1) return null;
  const need = wrapLength(a.geo.r, b.geo.r, len(perp(sub(b.c, a.c), a.a)), crossed && a.p.type === 'pulley');
  if (!Number.isFinite(need)) return null;
  return a.p.type === 'pulley' ? { need, length: stockBelt(need) } : { need: need / CHAIN_PITCH, length: stockChain(need) };
}
