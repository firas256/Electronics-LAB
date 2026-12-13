// Robotics Lab — simulation core entry point: the RoboticsSim wired to the real device models, compiler,
// libraries and physics (CONTRACTS.md §4–§8). Tests and tools can build a RoboticsSim with their own fakes instead.
import { RoboticsSim } from './RoboticsSim.js';
import { DEVICES } from './devices/index.js';
import { compile, createRuntime } from '../lang/index.js';
import { LIBS } from '../libs/index.js';
import { createPhysics } from '../phys/index.js';

export function createRoboticsSim(opts = {}) {
  return new RoboticsSim({ devices: DEVICES, lang: { compile, createRuntime }, libs: LIBS, createPhysics, ...opts });
}

export { RoboticsSim };
export { BOARDS, pinLabel } from './boards.js';
export { createBench } from './circuit.js';
export { runChecks, sketchFacts } from './checks.js';
export { buildReport, analyzePower } from './report.js';
