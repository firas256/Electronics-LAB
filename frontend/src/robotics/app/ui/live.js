// Robotics Lab UI — cached reads of the design checks and the build report. Several panels show them at once and
// they re-render on every sim event; the checks are recomputed only when the design or a compile result changes,
// the report (whose power figures are live) at most once a second, and the power analysis with the report.
import { robo } from '../hooks.js';
import { analyzePower } from '../../sim/report.js';
import { issueList } from './logic.js';

let ck = { project: null, compiled: null, list: [] };
export function checks() {
  if (ck.project !== robo.project || ck.compiled !== robo.compiled) ck = { project: robo.project, compiled: robo.compiled, list: robo.checks() || [] };
  return ck.list;
}

let iss = { checks: null, n: -1, last: null, list: [] };
// design checks + runtime warnings/errors, worst first
export function issues() {
  const c = checks(), ev = robo.events, last = ev[ev.length - 1];
  if (iss.checks !== c || iss.n !== ev.length || iss.last !== last || (last && iss.count !== last.count)) {
    iss = { checks: c, n: ev.length, last, count: last?.count, list: issueList(c, ev) };
  }
  return iss.list;
}

let rp = { project: null, sim: null, compiled: null, at: 0, time: -1, report: null };
// the build report: made again when the design or a compile result changes, or (while time moves on) at most once a
// second
export function report(force = false) {
  const now = Date.now();
  if (force || rp.project !== robo.project || rp.sim !== robo.sim || rp.compiled !== robo.compiled || (robo.sim.time !== rp.time && now - rp.at > 1000) || !rp.report) {
    rp = { project: robo.project, sim: robo.sim, compiled: robo.compiled, at: now, time: robo.sim.time, report: robo.report() };
  }
  return rp.report;
}

let pw = { report: undefined, pa: null };
// the power analysis behind the report (which supply feeds which net, each rail's peak and capacitance)
export function power() {
  const r = report();
  if (pw.report !== r) {
    let pa = null;
    try { pa = analyzePower(robo.sim); } catch { pa = null; }
    pw = { report: r, pa };
  }
  return pw.pa;
}
