// Electronics Lab — sound: tones from piezos, speakers and buzzers at their simulated frequency, motor hum, relay clicks, pops.
export class Sound {
  constructor() { this.ctx = null; this.on = true; this.voices = new Map(); this.master = null; }
  // must be called from a user gesture
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain(); this.master.gain.value = this.on ? 0.5 : 0;
    const comp = this.ctx.createDynamicsCompressor();
    this.master.connect(comp); comp.connect(this.ctx.destination);
    const n = this.ctx.sampleRate * 0.5, b = this.ctx.createBuffer(1, n, this.ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    this.noise = b;
  }
  setOn(on) {
    this.on = on;
    if (this.master) this.master.gain.setTargetAtTime(on ? 0.5 : 0, this.ctx.currentTime, 0.02);
  }
  voice(id, type) {
    let v = this.voices.get(id);
    if (!v) {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain(), f = this.ctx.createBiquadFilter();
      o.type = type; f.type = 'lowpass'; f.frequency.value = 6000; g.gain.value = 0;
      o.connect(f); f.connect(g); g.connect(this.master); o.start();
      v = { o, g, f, seen: 0 }; this.voices.set(id, v);
    }
    return v;
  }
  // sources: [{id, f, a (0..1), type}]
  update(sources, running) {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime, live = new Set();
    for (const s of running ? sources : []) {
      if (!(s.f > 15) || s.a <= 0.002) continue;
      const v = this.voice(s.id, s.type || 'square');
      v.o.frequency.setTargetAtTime(Math.min(s.f, 12000), t, 0.015);
      v.f.frequency.setTargetAtTime(s.type === 'sawtooth' ? 900 : 5000, t, 0.05);
      v.g.gain.setTargetAtTime(Math.min(0.35, s.a), t, 0.02);
      live.add(s.id);
    }
    for (const [id, v] of this.voices) {
      if (live.has(id)) continue;
      v.g.gain.setTargetAtTime(0, t, 0.03);
      if (++v.seen > 90) { v.o.stop(t + 0.2); this.voices.delete(id); }
    }
    for (const id of live) this.voices.get(id).seen = 0;
  }
  burst(dur, freq, q, gain, decay = dur / 3) {
    if (!this.ctx || !this.on) return;
    const t = this.ctx.currentTime, s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    s.buffer = this.noise; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    g.gain.setValueAtTime(gain, t); g.gain.setTargetAtTime(0, t + 0.002, decay);
    s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random() * 0.3, dur);
  }
  click() { this.burst(0.03, 3200, 1.2, 0.9, 0.004); setTimeout(() => this.burst(0.02, 1800, 1, 0.4, 0.003), 9); }
  pop(big = 1) {
    this.burst(0.25 * big, 700, 0.7, 1.2 * big, 0.05);
    for (let k = 1; k < 7; k++) setTimeout(() => this.burst(0.02, 2000 + Math.random() * 3000, 2, 0.35, 0.006), 40 + k * (40 + Math.random() * 90));
  }
  tick() { this.burst(0.015, 4200, 3, 0.25, 0.003); }
  chime(ok) {
    if (!this.ctx || !this.on) return;
    const t = this.ctx.currentTime, notes = ok ? [523.25, 659.25, 783.99, 1046.5] : [311.13, 261.63];
    notes.forEach((f, i) => {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = ok ? 'triangle' : 'sawtooth'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t + i * 0.11); g.gain.linearRampToValueAtTime(ok ? 0.25 : 0.12, t + i * 0.11 + 0.015);
      g.gain.setTargetAtTime(0, t + i * 0.11 + 0.05, ok ? 0.18 : 0.08);
      o.connect(g); g.connect(this.master); o.start(t + i * 0.11); o.stop(t + i * 0.11 + 1.2);
    });
  }
}
