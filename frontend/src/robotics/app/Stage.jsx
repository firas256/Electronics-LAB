// Robotics Lab — <Stage />: the 3D workbench (scene/RoboScene.js) plus what floats over it: what the pointer will
// do right now, the camera buttons and a note when the simulation runs slower than real time. Pass `robo` to drive
// another controller (the dev playground does).
import { useEffect, useRef, useState } from 'react';
import { robo as sharedRobo, useRoboOf } from './hooks.js';
import { WIRE_HEX, shortName, pinRef } from './controller.js';
import { isMovingKit } from './scene/layout.js';
import './scene/stage.css';

const I = {
  fit: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>,
  top: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M12 8v8M8 12h8" /></svg>,
  follow: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M12 2v4M12 18v4M2 12h4M18 12h4" /></svg>,
  back: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg>,
};

function pinName(robo, end) {
  const info = robo.pinInfo(end.dev, end.pin);
  return info ? pinRef(info.devLabel, info.label) : end.pin;
}

function Banner({ robo }) {
  useRoboOf(robo, 'tool', 'ui');
  const t = robo.tool;
  if (!t) return null;
  if (t.kind === 'place') {
    return (
      <div className="rbs-banner" role="status">
        <span>Click on the bench to place the <b>{shortName(t.type)}</b></span>
        <span className="rbs-keys"><kbd>R</kbd> turns it · <kbd>Shift</kbd>+click places more</span>
        <button className="rbs-chip" onClick={() => robo.cancel()} title="Put it back (Esc)">Cancel</button>
      </div>
    );
  }
  return (
    <div className="rbs-banner" role="status">
      <span><i className="rbs-sw" style={{ background: WIRE_HEX[t.color] || WIRE_HEX.red }} />Wire from <b>{pinName(robo, t.from)}</b>: click the pin it goes to</span>
      <button className="rbs-chip" onClick={() => robo.cancelWire()} title="Stop wiring (Esc)">Cancel</button>
    </div>
  );
}

function Cams({ robo }) {
  useRoboOf(robo, 'view', 'project', 'run');
  const kit = robo.project.devices.find(d => isMovingKit(d.type));
  const following = !!robo.view.follow;
  // in the arena 'fit' frames the robot and the floor around it (and moves with it); from above shows the whole arena
  const fit = kit && robo.view.mode === 'arena' ? `Show the ${kit.label} and the floor around it` : 'Show everything';
  return (
    <div className="rbs-cams" role="group" aria-label="View">
      <button className="rbs-ib" onClick={() => robo.camera('fit')} title={`${fit} (F)`} aria-label={fit}>{I.fit}</button>
      <button className="rbs-ib" onClick={() => robo.camera('top')} title={kit && robo.view.mode === 'arena' ? 'View the whole arena from above (T)' : 'View from above (T)'} aria-label="View from above">{I.top}</button>
      {kit && (
        <>
          <button className={`rbs-ib ${following ? 'on' : ''}`} aria-pressed={following} onClick={() => robo.follow(following ? null : kit.id)} title={following ? 'Stop following the robot' : `Follow the ${kit.label}`} aria-label="Follow the robot">{I.follow}</button>
          <button className="rbs-ib" onClick={() => robo.resetWorld()} title="Put the robot and objects back where they started" aria-label="Put the robot back at the start">{I.back}</button>
        </>
      )}
    </div>
  );
}

// the computer cannot keep up: simulated time runs at robo.pace.factor × real time (a motor takes longer to spin up)
function Pace({ robo }) {
  useRoboOf(robo, 'run');
  const p = robo.pace;
  if (!robo.running || !p.slow) return null;
  return (
    <div className="rbs-pace" role="status" title="This computer cannot simulate the design as fast as real time, so everything moves in slow motion. Closing other tabs or apps helps; the results are the same, only slower.">
      <i aria-hidden="true" />Simulation {p.note}
    </div>
  );
}

export default function Stage({ robo = sharedRobo }) {
  const ref = useRef(null);
  const [state, setState] = useState('loading');   // 'loading' | 'ready' | 'failed'
  useEffect(() => {
    let scene = null, dead = false;
    setState('loading');
    // three.js post-processing and the scene are their own chunk: the panels show while it loads
    import('./scene/RoboScene.js').then(({ RoboScene }) => {
      if (dead) return;
      scene = new RoboScene(ref.current, robo);
      if (import.meta.env.DEV) window.__roboScene = scene;
      // the bench shows once its shaders are compiled and its first frame is drawn (scene.ready)
      Promise.resolve(scene.ready).then(() => { if (!dead) setState('ready'); });
    }).catch(() => { if (!dead) setState('failed'); });
    return () => {
      dead = true;
      scene?.dispose();
      if (import.meta.env.DEV && window.__roboScene === scene) delete window.__roboScene;
    };
  }, [robo]);
  return (
    <section className="rbs-stage" aria-label="Workbench">
      <div className="rbs-gl" ref={ref} tabIndex={0} aria-label="3D workbench: use F to show everything, T for the top view, R to turn, Delete to remove, Esc to cancel" />
      {state === 'loading' && <div className="rbs-loading">Setting up the bench…</div>}
      {state === 'failed' && (
        <div className="rbs-loading rbs-failed" role="alert">
          <p><b>The 3D workbench could not start.</b> This browser did not allow 3D graphics (WebGL). Turn on hardware acceleration in the browser settings, or try another browser, then reload the page. Your design is safe: the panels and the code editor still work.</p>
        </div>
      )}
      <Banner robo={robo} />
      <Pace robo={robo} />
      <Cams robo={robo} />
    </section>
  );
}
