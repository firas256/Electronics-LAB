// Stepper motors: Stepper.h (Arduino) and AccelStepper.h (1.64), driving the coil/driver pins with
// digitalWrite exactly like the real libraries, so the motor model sees the real sequence.
//
// Stepper.h: step() blocks until all steps are done, one step every 60e6 / (stepsPerRev · rpm) µs.
//   4 wires: 1010, 0110, 0101, 1001 (pins in constructor order) — so a 28BYJ-48 on a ULN2003 must be
//   declared Stepper(2048, IN1, IN3, IN2, IN4), the classic gotcha. 2 wires: 01, 11, 10, 00.
// AccelStepper.h: non-blocking run()/runSpeed() called from loop(); the speed profile follows the
//   library's equations (David Austin): c0 = 0.676·√(2/a)·1e6 µs, cn = cn−1 − 2·cn−1 / (4n + 1),
//   never below 1e6 / maxSpeed. Each step costs real CPU time (~170 µs on a 16 MHz AVR, which is why
//   AccelStepper tops out at a few thousand steps per second there).
import { Lib, def, micros, sleep, advance, cpu, callUser, f32, OUTPUT, LOW, HIGH } from './util.js';

const SEQ = {
  2: [[0, 1], [1, 1], [1, 0], [0, 0]],
  4: [[1, 0, 1, 0], [0, 1, 1, 0], [0, 1, 0, 1], [1, 0, 0, 1]],
  5: ['01101', '01001', '01011', '01010', '11010', '10010', '10110', '10100', '10101', '00101'].map(s => [...s].map(Number)),
};

class Stepper extends Lib {
  constructor(ctx, steps, ...pins) {
    super(ctx);
    this._steps = steps;
    this._pins = pins.filter(p => p !== undefined);
    this._stepNumber = 0;
    this._direction = 0;
    this._lastStepTime = 0;
    this._stepDelay = 0;
    for (const p of this._pins) ctx.hal.pinMode(p, OUTPUT);
  }
  setSpeed(rpm) {
    if (!rpm) {
      this._hint('stepper.setSpeed(0) makes every step() wait forever. Use a speed of at least 1 rpm.');
      this._stepDelay = 0xffffffff; // unsigned division by zero on the AVR
      return;
    }
    this._stepDelay = Math.trunc(Math.trunc(60000000 / this._steps) / rpm) >>> 0;
  }
  *step(stepsToMove) {
    let left = Math.abs(stepsToMove | 0);
    if (stepsToMove > 0) this._direction = 1;
    if (stepsToMove < 0) this._direction = 0;
    while (left > 0) {
      const now = micros(this._ctx);
      const since = (now - this._lastStepTime) >>> 0;
      if (since < this._stepDelay) { yield* sleep(this._ctx, this._stepDelay - since); continue; }
      this._lastStepTime = now;
      if (this._direction === 1) {
        this._stepNumber++;
        if (this._stepNumber === this._steps) this._stepNumber = 0;
      } else {
        if (this._stepNumber === 0) this._stepNumber = this._steps;
        this._stepNumber--;
      }
      left--;
      this._stepMotor(this._stepNumber % (this._pins.length === 5 ? 10 : 4));
    }
  }
  _stepMotor(n) {
    const pattern = SEQ[this._pins.length][n];
    this._pins.forEach((p, i) => this._hal.digitalWrite(p, pattern[i] ? HIGH : LOW));
    cpu(this._ctx, 4 * this._pins.length);
  }
  version() { return 5; }
}

// ---------- AccelStepper ----------
const IFACE = { FUNCTION: 0, DRIVER: 1, FULL2WIRE: 2, FULL3WIRE: 3, FULL4WIRE: 4, HALF3WIRE: 6, HALF4WIRE: 8 };
const CCW = 0, CW = 1;
// output masks per step (bit 0 = first pin)
const MASKS = {
  [IFACE.FULL2WIRE]: [0b10, 0b11, 0b01, 0b00],
  [IFACE.FULL3WIRE]: [0b100, 0b001, 0b010],
  [IFACE.FULL4WIRE]: [0b0101, 0b0110, 0b1010, 0b1001],
  [IFACE.HALF3WIRE]: [0b100, 0b101, 0b001, 0b011, 0b010, 0b110],
  [IFACE.HALF4WIRE]: [0b0001, 0b0101, 0b0100, 0b0110, 0b0010, 0b1010, 0b1000, 0b1001],
};

class AccelStepper extends Lib {
  constructor(ctx, iface = IFACE.FULL4WIRE, pin1 = 2, pin2 = 3, pin3 = 4, pin4 = 5, enable = true) {
    super(ctx);
    if (typeof iface === 'function') {
      // AccelStepper(forward, backward): user functions do the stepping
      this._forward = iface; this._backward = pin1;
      iface = IFACE.FUNCTION;
      enable = false;
    }
    this._interface = iface;
    this._pin = [pin1, pin2, pin3, pin4];
    this._pinInverted = [0, 0, 0, 0];
    this._enablePin = 0xff;
    this._enableInverted = false;
    this._currentPos = 0; this._targetPos = 0;
    this._speed = 0; this._maxSpeed = 0; this._acceleration = 0;
    this._stepInterval = 0; this._minPulseWidth = 1; this._lastStepTime = 0;
    this._n = 0; this._c0 = 0; this._cn = 0; this._cmin = 1; this._direction = CCW;
    if (enable) this.enableOutputs();
    this.setAcceleration(1);
    this.setMaxSpeed(1);
  }
  _numPins() {
    const i = this._interface;
    return i === IFACE.FULL4WIRE || i === IFACE.HALF4WIRE ? 4 : i === IFACE.FULL3WIRE || i === IFACE.HALF3WIRE ? 3 : 2;
  }
  _setOutputPins(mask) {
    for (let i = 0; i < this._numPins(); i++) this._hal.digitalWrite(this._pin[i], ((mask >> i) & 1) ^ this._pinInverted[i]);
  }
  _step() {
    const i = this._interface;
    if (i === IFACE.FUNCTION) { callUser(this._speed > 0 ? this._forward : this._backward); return; }
    if (i === IFACE.DRIVER) {
      const d = this._direction ? 0b10 : 0b00;
      this._setOutputPins(d);      // direction first, else rogue pulses
      this._setOutputPins(d | 1);  // STEP high
      advance(this._ctx, this._minPulseWidth);
      this._setOutputPins(d);      // STEP low
      return;
    }
    const masks = MASKS[i];
    if (!masks) return;
    // the library uses `pos & 3` / `pos & 7`, but `pos % 3` / `pos % 6` for 3-wire motors, which gives a
    // negative index (no output at all) at negative positions — kept as is
    const n = masks.length, pos = this._currentPos;
    const idx = n === 3 || n === 6 ? pos % n : pos & (n - 1);
    if (idx >= 0) this._setOutputPins(masks[idx]);
  }
  moveTo(absolute) {
    if (this._targetPos !== absolute) { this._targetPos = absolute | 0; this._computeNewSpeed(); }
  }
  move(relative) { this.moveTo(this._currentPos + (relative | 0)); }
  runSpeed() {
    if (!this._stepInterval) return false;
    const time = micros(this._ctx);
    if (((time - this._lastStepTime) >>> 0) < this._stepInterval) return false;
    this._currentPos += this._direction === CW ? 1 : -1;
    this._step();
    cpu(this._ctx, 30);
    this._lastStepTime = time;
    return true;
  }
  _computeNewSpeed() {
    cpu(this._ctx, 140); // float maths on an 8-bit AVR
    const distanceTo = this.distanceToGo();
    const stepsToStop = Math.trunc((this._speed * this._speed) / (2.0 * this._acceleration));
    if (distanceTo === 0 && stepsToStop <= 1) {
      this._stepInterval = 0; this._speed = 0; this._n = 0;
      return 0;
    }
    if (distanceTo > 0) {
      if (this._n > 0) { if (stepsToStop >= distanceTo || this._direction === CCW) this._n = -stepsToStop; }
      else if (this._n < 0) { if (stepsToStop < distanceTo && this._direction === CW) this._n = -this._n; }
    } else if (distanceTo < 0) {
      if (this._n > 0) { if (stepsToStop >= -distanceTo || this._direction === CW) this._n = -stepsToStop; }
      else if (this._n < 0) { if (stepsToStop < -distanceTo && this._direction === CCW) this._n = -this._n; }
    }
    if (this._n === 0) {
      this._cn = this._c0; // first step from standstill
      this._direction = distanceTo > 0 ? CW : CCW;
    } else {
      this._cn = f32(Math.max(f32(this._cn - (2.0 * this._cn) / (4.0 * this._n + 1)), this._cmin));
    }
    this._n++;
    this._stepInterval = Math.trunc(this._cn) >>> 0;
    this._speed = f32(1000000.0 / this._cn);
    if (this._direction === CCW) this._speed = -this._speed;
    return this._stepInterval;
  }
  run() {
    if (this.runSpeed()) this._computeNewSpeed();
    return this._speed !== 0 || this.distanceToGo() !== 0;
  }
  setMaxSpeed(speed) {
    speed = Math.abs(speed);
    if (this._maxSpeed === f32(speed)) return;
    this._maxSpeed = f32(speed);
    this._cmin = f32(1000000.0 / speed);
    if (this._n > 0) {
      this._n = Math.trunc((this._speed * this._speed) / (2.0 * this._acceleration));
      this._computeNewSpeed();
    }
  }
  maxSpeed() { return this._maxSpeed; }
  setAcceleration(acceleration) {
    if (acceleration === 0) return;
    acceleration = Math.abs(acceleration);
    if (this._acceleration === f32(acceleration)) return;
    this._n = Math.trunc(this._n * (this._acceleration / acceleration));
    this._c0 = f32(0.676 * Math.sqrt(2.0 / acceleration) * 1000000.0);
    this._acceleration = f32(acceleration);
    this._computeNewSpeed();
  }
  acceleration() { return this._acceleration; }
  setSpeed(speed) {
    speed = f32(speed);
    if (speed === this._speed) return;
    speed = Math.min(Math.max(speed, -this._maxSpeed), this._maxSpeed);
    if (speed === 0) this._stepInterval = 0;
    else {
      this._stepInterval = Math.trunc(Math.abs(1000000.0 / speed)) >>> 0;
      this._direction = speed > 0 ? CW : CCW;
    }
    this._speed = speed;
  }
  speed() { return this._speed; }
  distanceToGo() { return this._targetPos - this._currentPos; }
  targetPosition() { return this._targetPos; }
  currentPosition() { return this._currentPos; }
  setCurrentPosition(position) {
    this._targetPos = this._currentPos = position | 0;
    this._n = 0; this._stepInterval = 0; this._speed = 0;
  }
  /** Blocks until the target is reached: sleeps until each step is due instead of spinning. */
  *runToPosition() {
    for (;;) {
      const before = this._currentPos;
      if (!this.run()) return;
      const wait = this._stepInterval ? this._lastStepTime + this._stepInterval - micros(this._ctx) : 0;
      if (wait > 0) yield* sleep(this._ctx, wait);
      else if (this._currentPos === before) yield* sleep(this._ctx, 1000);
    }
  }
  runSpeedToPosition() {
    if (this._targetPos === this._currentPos) return false;
    this._direction = this._targetPos > this._currentPos ? CW : CCW;
    return this.runSpeed();
  }
  *runToNewPosition(position) { this.moveTo(position); yield* this.runToPosition(); }
  stop() {
    if (this._speed === 0) return;
    const stepsToStop = Math.trunc((this._speed * this._speed) / (2.0 * this._acceleration)) + 1;
    this.move(this._speed > 0 ? stepsToStop : -stepsToStop);
  }
  disableOutputs() {
    if (!this._interface) return;
    this._setOutputPins(0);
    if (this._enablePin !== 0xff) {
      this._hal.pinMode(this._enablePin, OUTPUT);
      this._hal.digitalWrite(this._enablePin, LOW ^ this._enableInverted);
    }
  }
  enableOutputs() {
    if (!this._interface) return;
    for (let i = 0; i < this._numPins(); i++) this._hal.pinMode(this._pin[i], OUTPUT);
    if (this._enablePin !== 0xff) {
      this._hal.pinMode(this._enablePin, OUTPUT);
      this._hal.digitalWrite(this._enablePin, HIGH ^ this._enableInverted);
    }
  }
  setMinPulseWidth(w) { this._minPulseWidth = w; }
  setEnablePin(pin = 0xff) {
    this._enablePin = pin;
    if (pin !== 0xff) {
      this._hal.pinMode(pin, OUTPUT);
      this._hal.digitalWrite(pin, HIGH ^ this._enableInverted);
    }
  }
  setPinsInverted(...a) {
    if (a.length >= 5) { this._pinInverted = a.slice(0, 4).map(v => (v ? 1 : 0)); this._enableInverted = !!a[4]; return; }
    const [dirInv = false, stepInv = false, enInv = false] = a;
    this._pinInverted[0] = stepInv ? 1 : 0;
    this._pinInverted[1] = dirInv ? 1 : 0;
    this._enableInverted = !!enInv;
  }
  isRunning() { return !(this._speed === 0 && this._targetPos === this._currentPos); }
}

export const STEPPER_LIBS = {
  'Stepper.h': {
    classes: { Stepper: def(Stepper, { setSpeed: 'void', step: 'void', version: 'int' }) },
    doc: 'Step motors through a driver board: Stepper motor(2048, 8, 10, 9, 11); motor.setSpeed(10); motor.step(512); (blocks until done).',
  },
  'AccelStepper.h': {
    classes: {
      AccelStepper: def(AccelStepper, {
        moveTo: 'void', move: 'void', run: 'bool', runSpeed: 'bool', setMaxSpeed: 'void', maxSpeed: 'float', setAcceleration: 'void',
        acceleration: 'float', setSpeed: 'void', speed: 'float', distanceToGo: 'long', targetPosition: 'long', currentPosition: 'long',
        setCurrentPosition: 'void', runToPosition: 'void', runSpeedToPosition: 'bool', runToNewPosition: 'void', stop: 'void',
        disableOutputs: 'void', enableOutputs: 'void', setMinPulseWidth: 'void', setEnablePin: 'void', setPinsInverted: 'void',
        isRunning: 'bool',
      }, { statics: { ...IFACE, DIRECTION_CCW: CCW, DIRECTION_CW: CW } }),
    },
    doc: 'Steppers with acceleration, without blocking: AccelStepper s(AccelStepper::DRIVER, STEP, DIR); s.setMaxSpeed(800); s.moveTo(400); call s.run() in loop().',
  },
};
