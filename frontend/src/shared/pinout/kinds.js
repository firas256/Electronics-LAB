// Pin kinds and alternate-function badges used by every pinout (colours are tuned for the dark theme).

// Pin kinds, colour-coded on every drawing. 'passive' marks the non-polarised legs of resistors, capacitors…
export const PIN_KINDS = {
  power: { label: 'Power', color: '#ff6b57', ink: '#1c0a07' },
  ground: { label: 'Ground', color: '#9aa4af', ink: '#14171b' },
  input: { label: 'Input', color: '#38c8ec', ink: '#06161c' },
  output: { label: 'Output', color: '#3ddc84', ink: '#06180e' },
  io: { label: 'Digital I/O', color: '#8fa6ff', ink: '#0c1024' },
  analog: { label: 'Analog', color: '#ffb23e', ink: '#1f1405' },
  pwm: { label: 'PWM', color: '#c792ff', ink: '#170a26' },
  i2c: { label: 'I2C', color: '#ff86c0', ink: '#260a17' },
  spi: { label: 'SPI', color: '#ffe066', ink: '#1f1a05' },
  uart: { label: 'Serial (UART)', color: '#6ee7d1', ink: '#061a16' },
  control: { label: 'Control', color: '#b5e655', ink: '#141c05' },
  motor: { label: 'Motor / load', color: '#e0a36b', ink: '#1f1208' },
  nc: { label: 'Not connected', color: '#5a626c', ink: '#e5e8eb' },
  passive: { label: 'Passive', color: '#c4cad1', ink: '#14171b' },
};

// Alternate-function badges on board pins.
export const FN_KINDS = {
  pwm: { label: 'PWM', color: '#c792ff' },
  adc: { label: 'Analog input (ADC)', color: '#ffb23e' },
  adc2: { label: 'ADC2: not usable while Wi-Fi is on', color: '#d08a2a' },
  dac: { label: 'Analog output (DAC)', color: '#ffcf7a' },
  touch: { label: 'Capacitive touch', color: '#38c8ec' },
  int: { label: 'External interrupt', color: '#b5e655' },
  i2c: { label: 'I2C', color: '#ff86c0' },
  spi: { label: 'SPI', color: '#ffe066' },
  uart: { label: 'Serial', color: '#6ee7d1' },
  led: { label: 'On-board LED', color: '#3ddc84' },
  boot: { label: 'Strapping / boot pin: careful at power-up', color: '#ff4a3a', warn: true },
  inonly: { label: 'Input only', color: '#ff8a3d', warn: true },
};

// manifest kind codes → pinout kinds
export const MANIFEST_KIND = { pwr: 'power', gnd: 'ground', io: 'io', an: 'analog', pwm: 'pwm', i2c: 'i2c', spi: 'spi', uart: 'uart', in: 'input', out: 'output', mot: 'motor', ctl: 'control', nc: 'nc' };
