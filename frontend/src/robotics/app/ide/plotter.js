// Code workspace — Serial Plotter data, parsed with the same rules as the IDE 2.x plotter:
// - one sample per line (\n or \r\n);
// - fields separated by commas, spaces or tabs (runs of them count once);
// - a field "label:value" names its series; a bare number is "value N", N being the field's position on the line;
// - fields that are not numbers (parseFloat gives NaN) are skipped, so text lines plot nothing;
// - at most 8 series: extra labels are ignored.
// The buffer keeps the last 500 samples of every series (the largest window the plotter offers).

export const MAX_SERIES = 8;
export const MAX_POINTS = 500;
export const WINDOWS = [50, 100, 200, 500];

// "a:1,b:2" → [{ label: 'a', value: 1 }, { label: 'b', value: 2 }];  "1 2" → value 1, value 2
export function parsePlotLine(line) {
  const out = [];
  const fields = String(line).replace(/\r?\n$/, '').split(/[,\s]+/).filter(f => f.length > 0);
  fields.forEach((field, i) => {
    const colon = field.indexOf(':');
    let label, raw;
    if (colon >= 0 && colon < field.length - 1) { label = field.slice(0, colon); raw = field.slice(colon + 1); }
    else if (colon >= 0) { label = `value ${i + 1}`; raw = field.slice(0, colon); }
    else { label = `value ${i + 1}`; raw = field; }
    const value = parseFloat(raw);
    if (!Number.isNaN(value)) out.push({ label, value });
  });
  return out;
}

// Rolling store of samples for the plotter canvas.
export class PlotBuffer {
  constructor() { this.clear(); }

  clear() {
    this.series = [];          // [{ label, data: Float64Array ring, }]
    this.count = 0;            // samples received in total (x of the newest sample = count − 1)
    this.version = 0;
    this.dropped = [];         // labels that did not fit in the 8 series
  }

  // one complete line from the board; returns true when it carried at least one number
  push(line) {
    const vals = parsePlotLine(line);
    if (!vals.length) return false;
    const x = this.count++;
    const slot = x % MAX_POINTS;
    for (const s of this.series) s.data[slot] = NaN;
    for (const { label, value } of vals) {
      let s = this.series.find(q => q.label === label);
      if (!s) {
        if (this.series.length >= MAX_SERIES) { if (!this.dropped.includes(label)) this.dropped.push(label); continue; }
        s = { label, data: new Float64Array(MAX_POINTS).fill(NaN) };
        this.series.push(s);
      }
      s.data[slot] = value;
    }
    this.version++;
    return true;
  }

  // the last `n` samples of one series, oldest first (NaN where a line did not carry it)
  window(label, n) {
    const s = this.series.find(q => q.label === label);
    const len = Math.min(n, this.count, MAX_POINTS);
    const out = new Float64Array(len);
    for (let i = 0; i < len; i++) {
      const x = this.count - len + i;
      out[i] = s ? s.data[x % MAX_POINTS] : NaN;
    }
    return out;
  }

  // auto-scaled Y range over the visible window of the shown series, padded and rounded to nice ticks
  range(n, hidden = new Set()) {
    let lo = Infinity, hi = -Infinity;
    for (const s of this.series) {
      if (hidden.has(s.label)) continue;
      for (const v of this.window(s.label, n)) if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; }
    }
    if (lo === Infinity) return { lo: -1, hi: 1, step: 0.5 };
    if (lo === hi) { const d = Math.abs(lo) * 0.1 || 1; lo -= d; hi += d; }
    const pad = (hi - lo) * 0.08;
    return niceRange(lo - pad, hi + pad);
  }
}

// round a range out to a "nice" tick step (1, 2, 2.5 or 5 × 10^k) with about 5 ticks
export function niceRange(lo, hi, ticks = 5) {
  const raw = (hi - lo) / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) || 10 * mag;
  return { lo: Math.floor(lo / step) * step, hi: Math.ceil(hi / step) * step, step };
}
