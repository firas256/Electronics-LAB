import { lazy, Suspense, useEffect, useState } from 'react';
import Home from './home/Home.jsx';

// Hash routes: #/ home, #/electronics, #/mechanics, #/robotics. Each lab is its own code chunk.
const ElectronicsApp = lazy(() => import('./apps/ElectronicsApp.jsx'));
const MechApp = lazy(() => import('./mech/MechApp.jsx'));
const RoboticsApp = lazy(() => import('./robotics/app/RoboticsApp.jsx'));
// development only: every robotics 3D model side by side (npm run dev → #/gallery)
const Gallery = import.meta.env.DEV ? lazy(() => import('./robotics/models/Gallery.jsx')) : null;
const RoboStage = import.meta.env.DEV ? lazy(() => import('./robotics/app/scene/Playground.jsx')) : null;

const route = () => (location.hash.replace(/^#\/?/, '').split(/[/?]/)[0] || '');

export default function App() {
  const [r, setR] = useState(route);
  useEffect(() => {
    const on = () => setR(route());
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  useEffect(() => {
    document.title = { electronics: 'Electronics Lab', mechanics: 'Mechanics Lab', robotics: 'Robotics Lab' }[r] || 'Electronics, Mechanics & Robotics Lab';
  }, [r]);
  const Lab = { electronics: ElectronicsApp, mechanics: MechApp, robotics: RoboticsApp, ...(Gallery && { gallery: Gallery, robostage: RoboStage }) }[r];
  if (!Lab) return <Home />;
  return (
    <Suspense fallback={<div className="boot">Loading the lab…</div>}>
      <Lab key={r} />
    </Suspense>
  );
}
