// Adafruit Unified Sensor: a library hands out one Adafruit_Sensor per thing it measures (mpu.getAccelerometerSensor(),
// dht.temperature()); getEvent(&event) fills a sensors_event_t with a reading in SI units, getSensor(&sensor) fills
// a sensor_t with its name, range and resolution, printSensorDetails() prints that sensor_t to Serial.
//   DHT_U.h — DHT_Unified wraps the DHT class of DHT.h: begin(), temperature() and humidity(), each with the
//     ranges, resolution and minimum delay of the chip (DHT11: 1 s between readings, DHT21/22: 2 s).
import { Lib, def, deref, millis, boardOf } from './util.js';
import { printFloat } from '../lang/format.js';
import { SENSOR_LIBS } from './sensors.js';

const TYPE_NAMES = {
  1: 'Acceleration (m/s2)', 2: 'Magnetic (uT)', 3: 'Orientation (degrees)', 4: 'Gyroscopic (rad/s)', 5: 'Light (lux)',
  6: 'Pressure (hPa)', 8: 'Distance (cm)', 12: 'Relative Humidity (%)', 13: 'Ambient Temp (C)', 15: 'Voltage (V)', 16: 'Current (mA)',
};
const SENSOR_T = { name: '', version: 0, sensor_id: 0, type: 0, max_value: 0, min_value: 0, resolution: 0, min_delay: 0 };

// src: { *event(e) fills a sensors_event_t, sensor() → the sensor_t fields }
export class Adafruit_Sensor extends Lib {
  constructor(ctx, src = null) {
    super(ctx);
    this._src = src;
  }
  *getEvent(e) {
    const ev = deref(e);
    if (!ev || !this._src) return false;
    return (yield* this._src.event(ev)) !== false;
  }
  getSensor(s) {
    const sd = deref(s);
    if (sd && this._src) Object.assign(sd, SENSOR_T, this._src.sensor());
  }
  enableAutoRange() {}
  printSensorDetails() {
    const port = this._ctx.serial?.[0];
    if (!port || !this._src) return;
    const s = { ...SENSOR_T, ...this._src.sensor() };
    const num = v => printFloat(v, 2, boardOf(this._ctx).doubleBits === 32);
    port.print([
      '------------------------------------',
      `Sensor:       ${s.name}`,
      `Type:         ${TYPE_NAMES[s.type] || ''}`,
      `Driver Ver:   ${s.version}`,
      `Unique ID:    ${s.sensor_id}`,
      `Min Value:    ${num(s.min_value)}`,
      `Max Value:    ${num(s.max_value)}`,
      `Resolution:   ${num(s.resolution)}`,
      '------------------------------------\n',
      '',
    ].join('\r\n'));
  }
}
export const SENSOR_METHODS = { getEvent: 'bool', getSensor: 'void', enableAutoRange: 'void', printSensorDetails: 'void' };

// ---------- DHT_Unified ----------
const DHT = SENSOR_LIBS['DHT.h'].classes.DHT.impl;
const DHT_RANGES = {
  11: { t: [0, 50, 2], h: [20, 80, 5], delay: 1000000 },
  12: { t: [-20, 60, 0.1], h: [20, 95, 0.1], delay: 2000000 },
  21: { t: [-40, 80, 0.1], h: [0, 100, 0.1], delay: 2000000 },
  22: { t: [-40, 125, 0.1], h: [0, 100, 0.1], delay: 2000000 },
};

class DHT_Unified extends Lib {
  constructor(ctx, pin, type, count = 6, tempSensorId = -1, humiditySensorId = -1) {
    super(ctx);
    this._type = type;
    this._dht = new DHT(ctx, pin, type);
    const unit = (key, sensorType, id, read) => new Adafruit_Sensor(ctx, {
      *event(ev) {
        Object.assign(ev, { version: 36, sensor_id: id, type: sensorType, timestamp: millis(ctx) });
        ev[key] = yield* read();
      },
      sensor: () => {
        const r = DHT_RANGES[this._type] || DHT_RANGES[22];
        const [min, max, res] = r[key === 'temperature' ? 't' : 'h'];
        return { name: `DHT${this._type}`, version: 1, sensor_id: id, type: sensorType, min_value: min, max_value: max, resolution: res, min_delay: r.delay };
      },
    });
    this._t = unit('temperature', 13, tempSensorId, () => this._dht.readTemperature());
    this._h = unit('relative_humidity', 12, humiditySensorId, () => this._dht.readHumidity());
  }
  begin() { this._dht.begin(); }
  temperature() { return this._t; }
  humidity() { return this._h; }
}

export const UNIFIED_LIBS = {
  'DHT_U.h': {
    classes: { DHT_Unified: def(DHT_Unified, { begin: 'void', temperature: 'Adafruit_Sensor', humidity: 'Adafruit_Sensor' }) },
    requires: ['DHT.h', 'Adafruit_Sensor.h'],
    doc: 'DHT11 / DHT22 as Adafruit unified sensors: DHT_Unified dht(2, DHT22); dht.begin(); sensors_event_t e; dht.temperature().getEvent(&e); e.temperature (°C); dht.humidity().getEvent(&e); e.relative_humidity (%).',
  },
};
