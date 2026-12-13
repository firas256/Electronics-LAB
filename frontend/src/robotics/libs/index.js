// Arduino libraries of the Robotics Lab (CONTRACTS §5): `#include <Name.h>` → LIBS['Name.h'].
// Each entry: { classes: { Cls: { create(ctx, args), methods, blocking, fields?, statics? } }, globals?,
// constants?, functions?, types?, requires?, boards?, boardHint?, doc }.
import { CORE_LIBS } from './core.js';
import { SERVO_LIBS } from './servo.js';
import { GFX_LIBS } from './gfx.js';
import { SSD1306_LIBS } from './ssd1306.js';
import { LCD_LIBS } from './lcd.js';
import { MPU_LIBS } from './mpu6050.js';
import { LED_LIBS } from './leds.js';
import { SEGMENT_LIBS } from './segments.js';
import { STEPPER_LIBS } from './steppers.js';
import { SENSOR_LIBS } from './sensors.js';
import { VL_LIBS } from './vl53l0x.js';
import { COMMS_LIBS } from './comms.js';
import { INPUT_LIBS } from './input.js';
import { ONEWIRE_LIBS } from './onewire.js';
import { WIFI_LIBS } from './wifi.js';
import { WEB_LIBS } from './web.js';
import { BLUETOOTH_LIBS } from './bluetooth.js';
import { BLE_LIBS } from './ble.js';
import { ESPNOW_LIBS } from './espnow.js';
import { JSON_LIBS } from './json.js';
import { UNIFIED_LIBS } from './unified.js';

export const LIBS = {
  ...CORE_LIBS,
  ...SERVO_LIBS,
  ...GFX_LIBS,
  ...SSD1306_LIBS,
  ...LCD_LIBS,
  ...MPU_LIBS,
  ...LED_LIBS,
  ...SEGMENT_LIBS,
  ...STEPPER_LIBS,
  ...SENSOR_LIBS,
  ...VL_LIBS,
  ...COMMS_LIBS,
  ...INPUT_LIBS,
  ...ONEWIRE_LIBS,
  ...WIFI_LIBS,
  ...WEB_LIBS,
  ...BLUETOOTH_LIBS,
  ...BLE_LIBS,
  ...ESPNOW_LIBS,
  ...JSON_LIBS,
  ...UNIFIED_LIBS,
};
