// Robotics Lab UI — the page's own view state (which dialog, sheet, dock tab and size, toasts, confirmations). The
// design itself lives in the controller (`robo`, app/controller.js); this store only decides what is on screen.
// Framework-free: React components read it through useUi() (ui/hooks.js).
import { local } from '../../../shared/api.js';
import { clampDock, dockShare } from './logic.js';

const KEY = 'robo-ui';
const DOCK_TABS = ['code', 'checks', 'power', 'remote', 'events'];

function restore() {
  const s = local.get(KEY, {});
  return {
    dockOpen: s.dockOpen !== false,
    dockTab: DOCK_TABS.includes(s.dockTab) ? s.dockTab : 'code',
    dockF: dockShare(s.dockF),     // the dock's share of the centre column's height, null = the default (logic.js DOCK)
    phone: !!s.phone,
  };
}
const SAVED = ['dockOpen', 'dockTab', 'dockF', 'phone'];

let seq = 0;
export const ui = {
  version: 0,
  listeners: new Set(),
  modal: null,         // 'examples' | 'missions' | 'build' | 'designs' | 'help' | 'welcome' | null
  designsTab: 'open',  // Save/Open dialog tab: 'save' | 'open'
  pinout: null,        // { module, props, highlight } → the full pinout dialog
  confirm: null,       // { title, text, ok, danger, alt, resolve }
  sheet: null,         // narrow screens: 'cat' | 'side' | 'dock' | 'phone' | null
  sheetSizes: { dock: 'half', phone: 'half' },   // phones: height of each bottom sheet, 'peek' | 'half' | 'full' (logic.SHEET_SNAPS)
  sheetAsk: {},        // phones: { [kind]: 'full' } while what the sheet shows asked for more room (requestSheet)
  sheetKept: {},       // phones: { [kind]: true } once the user snapped the sheet by hand during such a request
  dockMax: false,      // the dock fills the centre column (the code at full height); not kept between visits
  menu: false,         // the header's overflow menu (narrow screens)
  focus: null,         // { dev, pin } a pin the Checks tab asked the inspector to point at
  toasts: [],          // [{ id, tone: 'bad' | 'warn' | 'ok' | 'info', title, text, fix, dev, pin }]
  ...restore(),

  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); },
  emit() { this.version++; for (const fn of [...this.listeners]) fn(); },
  set(patch) {
    // a request for more room ends with the sheet that made it
    if ('sheet' in patch && patch.sheet !== this.sheet) patch = { sheetAsk: {}, sheetKept: {}, ...patch };
    Object.assign(this, patch);
    if (SAVED.some(k => k in patch)) local.set(KEY, Object.fromEntries(SAVED.map(k => [k, this[k]])));
    this.emit();
  },

  // phones: the height of a bottom sheet ('dock' | 'phone'): a height its content asked for, else the user's own
  sheetSize(kind = this.sheet) { return this.sheetAsk[kind] || this.sheetSizes[kind] || 'half'; },
  // the user snapped the sheet (the grip): that height is theirs and stays, also over a request for more room that is
  // still open (more requests are then ignored until it ends)
  setSheetSize(kind, size) {
    if (!(kind in this.sheetSizes)) return;
    const asked = !!this.sheetAsk[kind];
    if (this.sheetSizes[kind] === size && !asked) return;
    this.set({
      sheetSizes: { ...this.sheetSizes, [kind]: size },
      ...(asked ? { sheetAsk: { ...this.sheetAsk, [kind]: null }, sheetKept: { ...this.sheetKept, [kind]: true } } : {}),
    });
  },
  // What the open sheet shows asks for room: the phone's Browser opened a page taller than the sheet ('full'), or no
  // longer needs it ('half'; the request ends and the sheet goes back to the height the user chose). The phone sends
  // it as the window event 'robotics-phone-expand' ({ detail: { snap } }; RoboticsApp listens). Ignored when that
  // sheet is not open, when the user already has it full, and after the user snapped it by hand during the request.
  // → true when the height changed
  requestSheet(kind, snap) {
    if (this.sheet !== kind || !(kind in this.sheetSizes) || (snap !== 'full' && snap !== 'half')) return false;
    const before = this.sheetSize(kind);
    if (snap === 'half') {
      if (!this.sheetAsk[kind] && !this.sheetKept[kind]) return false;
      this.set({ sheetAsk: { ...this.sheetAsk, [kind]: null }, sheetKept: { ...this.sheetKept, [kind]: false } });
    } else {
      if (this.sheetKept[kind] || this.sheetAsk[kind] === 'full' || this.sheetSizes[kind] === 'full') return false;
      this.set({ sheetAsk: { ...this.sheetAsk, [kind]: 'full' } });
    }
    return this.sheetSize(kind) !== before;
  },

  open(modal, extra = {}) { this.set({ modal, menu: false, ...extra }); },
  close() { this.set({ modal: null }); },
  showPinout(module, props, highlight) { this.set({ pinout: { module, props, highlight }, menu: false }); },

  // the dock: open on a tab (on phones it is a full-screen sheet)
  showTab(tab, narrow = false) {
    if (!DOCK_TABS.includes(tab)) return;
    this.set(narrow ? { dockTab: tab, dockOpen: true, sheet: 'dock', menu: false } : { dockTab: tab, dockOpen: true, menu: false });
  },
  // drag or arrow keys: h px of a column `total` px tall (kept as a share of the column)
  resizeDock(h, total) { if (total > 0) this.set({ dockF: clampDock(h, total) / total, dockOpen: true, dockMax: false }); },
  // the quick buttons: fold the dock to its tab row / open it again, and full height / back to the bench
  toggleDock(open = !this.dockOpen) { this.set({ dockOpen: open, ...(open ? {} : { dockMax: false }) }); },
  toggleDockMax(on = !this.dockMax) { this.set({ dockMax: on, dockOpen: true }); },

  // a question in the page's own dialog: resolves true (confirmed), false (cancelled) or 'alt' (the optional third
  // button, e.g. "Save it first")
  ask({ title, text = '', ok = 'OK', danger = false, alt = null }) {
    if (this.confirm) this.confirm.resolve(false);
    return new Promise(resolve => this.set({ confirm: { title, text, ok, danger, alt, resolve } }));
  },
  answer(a) {
    const c = this.confirm;
    if (!c) return;
    this.set({ confirm: null });
    c.resolve(a === 'alt' ? 'alt' : !!a);
  },

  // toasts stay a few seconds (errors longer); the same message is not stacked twice
  toast(t) {
    if (this.toasts.some(x => x.title === t.title && x.text === t.text)) return null;
    const id = ++seq;
    this.set({ toasts: [...this.toasts.slice(-3), { ...t, id }] });
    if (typeof setTimeout === 'function') setTimeout(() => this.dismiss(id), t.tone === 'bad' ? 9000 : 6000);
    return id;
  },
  dismiss(id) {
    if (!this.toasts.some(t => t.id === id)) return;
    this.set({ toasts: this.toasts.filter(t => t.id !== id) });
  },
};
