// Code workspace (area D, APP.md "Code workspace (D)"): the Arduino-IDE-style editor, Serial Monitor and Plotter.
//   <CodeWorkspace />            the whole workspace (the dock's Code tab)
//   <SerialMonitor devId? />     one board's Serial Monitor on its own (opens that board's port while mounted)
//   <SerialPlotter devId? />     one board's Serial Plotter on its own
//   ide                          the workspace's store: ide.verify(devId), ide.upload(devId), ide.openMonitor(devId)…
// Pure helpers (also used by tests/robotics-ide.test.mjs) live in garble.js, plotter.js, format.js, tabs.js,
// upload.js, terminal.js, examples.js, analyze.js and docs.js.
export { CodeWorkspace } from './Workspace.jsx';
export { SerialMonitor, SerialPlotter } from './Serial.jsx';
export { ide } from './session.js';
export { mergeTabs, sketchSource, sketchName } from './tabs.js';
export { IDE_EXAMPLES, exampleCode } from './examples.js';
