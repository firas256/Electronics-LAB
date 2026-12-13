// R-lang — what the compiler and runtime know about how Arduino libraries are started.
// Used for the "x.begin() is never called" compile warning and the "used before begin()" runtime warning.

// methods that start a library object (Servo.attach, lcd.init, imu.initialize, the old IRremote enableIRIn …)
export const BEGIN_METHODS = ['begin', 'init', 'initialize', 'attach', 'enableIRIn'];

// classes whose real constructor already sets everything up, so calling begin() is optional
export const SELF_STARTING = new Set(['Keypad', 'Encoder', 'NewPing', 'AccelStepper', 'Stepper', 'TM1637Display', 'LedControl',
  'OneWire', 'LiquidCrystal', 'IPAddress', 'WiFiClient', 'SPISettings', 'CRGB', 'CHSV', 'ESP32PWM']);

// method names that are fine before begin() (configuration, getters, printing into a buffer, registering web
// handlers and callbacks: server.addHandler(&ws), SerialBT.register_callback(cb) …)
export const NO_BEGIN_NEEDED = /^(set|get|is|config|enable|disable|attached|available|Color|gamma|num|on|print|write$|read$|add|register|serve|rewrite|collect)/;

// C types of the fields of library structs whose LIBS entry gives none (Adafruit Unified Sensor …), so a float
// field prints as 25.00 and maths on it follows float rules
const VEC = { x: 'float', y: 'float', z: 'float', roll: 'float', pitch: 'float', heading: 'float', status: 'int8_t' };
export const KNOWN_FIELDS = {
  sensors_event_t: {
    version: 'int32_t', sensor_id: 'int32_t', type: 'int32_t', timestamp: 'int32_t',
    acceleration: VEC, gyro: VEC, magnetic: VEC, orientation: VEC,
    temperature: 'float', distance: 'float', light: 'float', pressure: 'float', relative_humidity: 'float', current: 'float', voltage: 'float',
  },
  sensor_t: { name: 'const char*', version: 'int32_t', sensor_id: 'int32_t', type: 'int32_t', max_value: 'float', min_value: 'float', resolution: 'float', min_delay: 'int32_t' },
};

// Stream-style methods that fill a buffer the sketch passes (Arduino's Stream / Client / UDP API), with the argument
// index of the buffer: a writable char array there reaches the library as its bytes (a typed array) instead of as
// text, so `bt.readBytes(cmd, 8)` fills `char cmd[9]`. A library entry can name other indexes with `bufs`.
export const BUFFER_ARGS = { readBytes: [0], readBytesUntil: [1], read: [0], peekBytes: [0], serializeJson: [1], serializeJsonPretty: [1], serializeMsgPack: [1] };

// library classes whose objects can be indexed like an array, with the element's C type (IPAddress ip; ip[0])
export const INDEXED = { IPAddress: 'uint8_t' };

// library methods a sketch may use that the simulated library does not have yet, with what to write instead
export const MISSING_METHODS = {};
