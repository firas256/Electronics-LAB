// Robotics Lab UI — the heavy parts load when they are first needed, so the bench paints fast: the code workspace
// (CodeMirror), the phone, the pinout diagrams and the build sheet. Each sits in its own <Suspense> with a quiet
// placeholder of the same size (never the page-wide "Loading the lab…"), and all of them are fetched in the background
// once the page is idle (and a dialog's code as soon as the pointer or the focus reaches its button: preload()).
// A part whose code is already here renders straight away, without the placeholder showing for a frame.
import { lazy, Suspense, useState } from 'react';

const once = load => { let p = null; return () => (p ||= load().catch(err => { p = null; throw err; })); };
const loadIde = once(() => import('../ide/index.js'));
const loadPhone = once(() => import('../phone/index.js'));
const loadPinout = once(() => import('../../../shared/pinout/index.js'));
const loadSheet = once(() => import('./BuildSheet.jsx'));

// a lazily loaded component: rendered directly when its module is already loaded (decided once per mount, so a part
// never swaps from the lazy wrapper to the real thing while it is on screen), else through React.lazy + Suspense
function part(load, name, fallback) {
  let Real = null;
  const get = () => load().then(m => (Real = m[name]));
  const Lazy = lazy(() => get().then(C => ({ default: C })));
  function Part(props) {
    const [C] = useState(() => Real);
    return C ? <C {...props} /> : <Suspense fallback={fallback}><Lazy {...props} /></Suspense>;
  }
  Part.preload = () => get().catch(() => {});
  return Part;
}

const Wait = ({ text, className = '' }) => (
  <div className={`rb-wait ${className}`} role="status"><span className="rb-spin" aria-hidden="true" />{text}</div>
);
// the toolbar and editor of the code workspace, empty, while CodeMirror loads
const CodeWait = () => (
  <div className="rb-wait-code" role="status" aria-label="Loading the code editor">
    <div className="rb-wait-bar"><span /><span /><i /></div>
    <div className="rb-wait-ed"><span className="rb-spin" aria-hidden="true" />Loading the code editor…</div>
  </div>
);
// a dialog that is still loading: the dimmed page with a small card
const DialogWait = ({ text }) => <div className="rb-ov"><Wait text={text} className="rb-wait-card" /></div>;

export const CodeWorkspace = part(loadIde, 'CodeWorkspace', <CodeWait />);
export const Phone = part(loadPhone, 'Phone', <Wait text="Loading the phone…" className="rb-wait-fill" />);
export const Pinout = part(loadPinout, 'Pinout', <Wait text="Loading the pinout…" className="rb-wait-pinout" />);
export const PinoutModal = part(loadPinout, 'PinoutModal', <DialogWait text="Loading the pinout…" />);
export const BuildSheet = part(loadSheet, 'default', <DialogWait text="Opening the build sheet…" />);

// fetch every part in the background after the first paint (a failed fetch is retried when the part is opened)
let warmed = false;
export function warmUp() {
  if (warmed || typeof window === 'undefined') return;
  warmed = true;
  const go = () => { for (const P of [CodeWorkspace, PinoutModal, Pinout, Phone, BuildSheet]) P.preload(); };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(go, { timeout: 2500 });
  else setTimeout(go, 600);
}
// start loading a dialog's code before it is opened (pointer over / focus on its button)
export const preload = what => ({ build: BuildSheet, pinout: PinoutModal, phone: Phone })[what]?.preload();
