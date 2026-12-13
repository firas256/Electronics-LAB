// Robotics Lab UI — "don't lose my work": before an example, a saved design or a new design replaces what is on the
// bench, ask when the current design has real work in it that is not in a saved design (the autosave would be
// overwritten by the replacement). The controller knows whether the bench differs from what was last opened or saved
// (robo.dirty); a fresh starter design or an untouched example has nothing to lose.
import { robo } from '../hooks.js';
import { BLANK_SKETCH } from '../controller.js';
import { hasUnsavedWork, cleanName } from './logic.js';
import { ui } from './store.js';

// → true when it is fine to replace the design (nothing to lose, saved first, or the user said so)
export async function okToReplace(what) {
  if (!hasUnsavedWork(robo.project, robo.dirty, BLANK_SKETCH)) return true;
  const saved = robo.designId != null;
  const a = await ui.ask({
    title: 'Replace your design?',
    text: saved
      ? `${what} replaces “${robo.project.name}” on the bench. It has changes you have not saved, and they would be lost.`
      : `${what} replaces “${robo.project.name}” on the bench. It has never been saved as a design, so your work would be lost.`,
    ok: 'Replace it', danger: true, alt: saved ? 'Save the changes first' : 'Save it first',
  });
  if (a === 'alt') return !!(await (saved ? robo.saveOver() : robo.save(robo.project.name)));
  return a === true;
}

// Rename a saved design (Save / Open dialog) → true when it was renamed. The controller does it: it says "Renamed to
// “X”.", renames the design on the bench with it (which stays saved), explains a failure and refreshes the list.
export async function renameSaved(d, name) {
  const n = cleanName(name);
  if (!d || !n || n === d.name) return false;
  let ok = false;
  try { ok = await robo.renameDesign(d.id, n); } catch { ok = false; }
  if (!ok) await robo.designs();
  return !!ok;
}
