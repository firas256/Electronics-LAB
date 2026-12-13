// Robotics Lab — helpers to drive a simulation headless while the test phone (sim.net.phone) waits for answers.
// The phone's promises resolve in simulated time, so a test steps the simulation until the promise settles.

const flush = async () => { for (let i = 0; i < 8; i++) await null; };

// step the running simulation for `seconds` of simulated time (frames of `frame` s), letting promises run in between
export async function runSim(sim, seconds, frame = 0.02) {
  const end = sim.time + seconds;
  while (sim.time < end - 1e-9) {
    sim.step(Math.min(frame, end - sim.time) / sim.speed);
    await flush();
  }
}

// step the simulation until `promise` settles (or `maxS` simulated seconds pass); returns its value, rethrows its error
export async function settle(sim, promise, { maxS = 30, frame = 0.02 } = {}) {
  if (!sim.running) throw new Error('Start the simulation first: the phone only gets answers while it runs.');
  let done = false, value, error, failed = false;
  promise.then(v => { done = true; value = v; }, e => { done = true; failed = true; error = e; });
  await flush();
  const end = sim.time + maxS;
  while (!done && sim.time < end) {
    sim.step(frame / sim.speed);
    await flush();
  }
  if (!done) throw new Error(`No answer within ${maxS} s of simulated time.`);
  if (failed) throw error;
  return value;
}
