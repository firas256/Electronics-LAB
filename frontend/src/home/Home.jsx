import { useEffect, useState } from 'react';
import { LABS, starsByLab } from '../shared/labs.js';
import { LabIcon } from '../shared/LabSwitch.jsx';
import { api } from '../shared/api.js';

// Landing page: pick a lab. Shows mission stars per lab (labs.js maps mission ids to labs by their prefix).
export default function Home() {
  const [progress, setProgress] = useState({});
  useEffect(() => { api.init().then(() => api.progress()).then(setProgress); }, []);
  const total = starsByLab(progress), stars = id => total[id] || 0;
  return (
    <main className="home">
      <div className="home-in">
        <h1>Build it here first.</h1>
        <p className="lead">Three connected labs for trying out electronics, mechanisms and robots in 3D, with real physics, before you build them for real.</p>
        <div className="labs">
          {LABS.map(l => (
            <a key={l.id} className="labcard" href={l.route} style={{ '--lab': l.color }}>
              <LabIcon id={l.id} size={44} />
              <h2>{l.name}</h2>
              <p>{l.blurb}</p>
              <span className="meta">{stars(l.id) ? `★ ${stars(l.id)} star${stars(l.id) === 1 ? '' : 's'} earned` : 'Not started yet'}</span>
              <span className="go">Open the lab →</span>
            </a>
          ))}
        </div>
        <p className="home-foot">Everything runs on your computer. Progress and saved designs are stored by the local Python server, or in this browser when the server is off.</p>
      </div>
    </main>
  );
}
