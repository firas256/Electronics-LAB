// Robotics Lab — how a pin is named for people, the same everywhere (inspector, alerts, build sheet, IDE):
// "LED · Anode (+, long)", "Resistor · pin 1", "Potentiometer 2 · pin 3 (end)", "Arduino Uno R3 · 5V".

// A pin label that is a bare pin number, maybe with a note in brackets ('1', '3 (end)'), gets "pin" in front, so
// "Potentiometer 2 · pin 3 (end)" never reads like a third potentiometer; any other label stays as it is.
export const pinName = label => (/^\d+(\s*\(.*\))?$/.test(String(label)) ? 'pin ' + label : String(label));

// "<device label> · <pin name>"
export function pinRef(devLabel, label) { return `${devLabel} · ${pinName(label)}`; }
