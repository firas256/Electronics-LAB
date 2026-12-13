// Phone app — Browser: how much room the page on screen asks the lab for (framework-free, tested in Node).
//
// On a phone the lab shows the phone as a bottom sheet. A page taller than the phone's screen (the web car's joystick
// below the fold in a half-open sheet) asks the lab to open the sheet fully: ask('full'). The Browser gives that room
// back, ask('half'), as soon as no page needs it any more: the app was closed or sent to the background, or it now
// shows a page that fits. The lab sends these on as the window event EXPAND_EVENT ({ detail: { snap } }) and keeps a
// height the user picked by hand (ui/store.js requestSheet).
//
//   const room = pageRoom(snap => dispatchEvent(new CustomEvent(EXPAND_EVENT, { detail: { snap } })));
//   room.show(token, kind)       — a page is shown (each page has its own token; 'html' pages report their size)
//   room.size(token, { h, vh })  — the page's height and the height it is shown in (px), whenever they change
//   room.active(on)              — the app came to the front (true) or went to the background (false)
//   room.dispose()               — the app closed
//
// A page that needed room keeps it while it is shown, even once the taller sheet makes it fit. A page opened while the
// sheet is full keeps it full when it is taller than even the full sheet; otherwise the room goes back, and a page that
// still does not fit the smaller sheet asks again (a page can't be measured at a height it is not shown at: its
// document is never shorter than its frame). An HTML page that never reports its size gives the room back after
// `waitMs`; other pages (the start page, an error, text, an image) give it back at once.
import { pageNeedsRoom } from '../bridge.js';

export function pageRoom(ask, { waitMs = 1500, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let held = false;                                             // asked for 'full' and not given back yet
  let token = null, kind = null, need = false, sized = false;   // the page on screen: does it need the room
  let on = true, timer = null, gone = false;
  const stopWait = () => { if (timer != null) { clearTimer(timer); timer = null; } };
  const hold = want => {
    if (gone || want === held) return;
    held = want;
    ask(want ? 'full' : 'half');
  };
  return {
    get held() { return held; },
    show(t, k) {
      if (gone || (t === token && k === kind)) return;
      const same = t === token;
      token = t; kind = k;
      stopWait();
      if (k !== 'html') { need = false; hold(false); return; }
      if (same) return;
      need = false; sized = false;
      // an HTML page says how tall it is once it has loaded: until then the sheet stays as it is
      if (held) timer = setTimer(() => { timer = null; if (token === t && !sized) hold(false); }, waitMs);
    },
    size(t, sz) {
      if (gone || t !== token || kind !== 'html' || !sz) return;
      sized = true;
      stopWait();
      need = need || pageNeedsRoom(sz);
      if (on) hold(need);
    },
    active(a) {
      if (gone) return;
      on = !!a;
      hold(on && need);
    },
    dispose() {
      stopWait();
      hold(false);
      gone = true;
    },
  };
}
