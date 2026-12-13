// Code workspace — one-line help for the Arduino core API and the methods of the supported libraries, used by
// autocomplete and hover help. Written for this lab; signatures follow the real APIs. Pure data + lookups, no DOM.
// Library methods without an entry here still complete, with their return type from LIBS.

const AVR = ['avr'], ESP = ['esp32', 'esp32c3'], ESP32 = ['esp32'], NOT_AVR = ['esp32', 'esp32c3', 'esp8266', 'rp2040'];

// [name, signature, doc, cores?]
const FN = [
  ['pinMode', 'void pinMode(pin, mode)', 'Make a pin an INPUT, OUTPUT or INPUT_PULLUP (built-in pull-up resistor).'],
  ['digitalWrite', 'void digitalWrite(pin, value)', 'Drive an OUTPUT pin HIGH or LOW. On an INPUT pin, HIGH turns the pull-up on.'],
  ['digitalRead', 'int digitalRead(pin)', 'Read a pin as HIGH (1) or LOW (0). A pin connected to nothing reads at random.'],
  ['analogRead', 'int analogRead(pin)', 'Read the voltage on an analog pin: 0–1023 on 10-bit boards (Uno), 0–4095 on the ESP32.'],
  ['analogWrite', 'void analogWrite(pin, value)', 'PWM output: 0 = always off, 255 = always on. On the Uno only pins 3, 5, 6, 9, 10, 11.'],
  ['analogReadResolution', 'void analogReadResolution(bits)', 'Set how many bits analogRead() returns (e.g. 12 → 0–4095).', NOT_AVR],
  ['analogWriteResolution', 'void analogWriteResolution(bits)', 'Set the range of analogWrite() (e.g. 10 → 0–1023).', NOT_AVR],
  ['analogReadMilliVolts', 'uint32_t analogReadMilliVolts(pin)', 'Read an analog pin in millivolts, using the chip\'s calibration.', ESP],
  ['analogReference', 'void analogReference(type)', 'Choose the analogRead() full-scale voltage: DEFAULT (5 V), INTERNAL (1.1 V) or EXTERNAL (AREF pin).', AVR],
  ['dacWrite', 'void dacWrite(pin, value)', 'Real analog output (0–255 → 0–3.3 V) on GPIO 25 or 26.', ESP32],
  ['touchRead', 'uint16_t touchRead(pin)', 'Capacitive touch reading of a touch pin: the value drops when a finger touches it.', ESP32],
  ['millis', 'unsigned long millis()', 'Milliseconds since the board started. Rolls over after about 49 days.'],
  ['micros', 'unsigned long micros()', 'Microseconds since the board started (4 µs steps on a 16 MHz Uno).'],
  ['delay', 'void delay(ms)', 'Wait this many milliseconds. Nothing else runs in loop() meanwhile — use millis() for multitasking.'],
  ['delayMicroseconds', 'void delayMicroseconds(us)', 'Wait this many microseconds (accurate above about 3 µs).'],
  ['pulseIn', 'unsigned long pulseIn(pin, value, timeout = 1000000)', 'Length of the next HIGH or LOW pulse in µs, 0 on timeout. Used for the HC-SR04 echo.'],
  ['pulseInLong', 'unsigned long pulseInLong(pin, value, timeout = 1000000)', 'Like pulseIn(), for long pulses, works with interrupts on.'],
  ['tone', 'void tone(pin, frequency, duration = 0)', 'Square wave of this frequency on a pin (buzzer). duration in ms; 0 = until noTone().'],
  ['noTone', 'void noTone(pin)', 'Stop the tone() on this pin.'],
  ['shiftOut', 'void shiftOut(dataPin, clockPin, bitOrder, value)', 'Send one byte bit by bit (74HC595 shift registers). bitOrder MSBFIRST or LSBFIRST.'],
  ['shiftIn', 'byte shiftIn(dataPin, clockPin, bitOrder)', 'Read one byte bit by bit (74HC165 shift registers).'],
  ['attachInterrupt', 'void attachInterrupt(digitalPinToInterrupt(pin), function, mode)', 'Run a function as soon as a pin changes (RISING, FALLING or CHANGE). Uno: pins 2 and 3 only.'],
  ['detachInterrupt', 'void detachInterrupt(digitalPinToInterrupt(pin))', 'Stop the interrupt set with attachInterrupt().'],
  ['digitalPinToInterrupt', 'int digitalPinToInterrupt(pin)', 'The interrupt number of a pin, for attachInterrupt(). −1 if the pin has none.'],
  ['interrupts', 'void interrupts()', 'Allow interrupts again after noInterrupts().'],
  ['noInterrupts', 'void noInterrupts()', 'Pause interrupts, e.g. while copying a variable an interrupt changes. Keep it short.'],
  ['yield', 'void yield()', 'Let background tasks run (Wi-Fi on the ESP boards) during a long loop.'],
  ['map', 'long map(value, fromLow, fromHigh, toLow, toHigh)', 'Re-scale a number from one range to another, e.g. map(analogRead(A0), 0, 1023, 0, 180). Integer maths.'],
  ['constrain', 'constrain(x, low, high)', 'Keep x between low and high.'],
  ['min', 'min(a, b)', 'The smaller of two numbers.'],
  ['max', 'max(a, b)', 'The larger of two numbers.'],
  ['abs', 'abs(x)', 'The value without its sign.'],
  ['sq', 'sq(x)', 'x times x.'],
  ['sqrt', 'double sqrt(x)', 'Square root.'],
  ['pow', 'double pow(base, exponent)', 'base raised to the power exponent.'],
  ['sin', 'double sin(rad)', 'Sine of an angle in radians (multiply degrees by DEG_TO_RAD).'],
  ['cos', 'double cos(rad)', 'Cosine of an angle in radians.'],
  ['tan', 'double tan(rad)', 'Tangent of an angle in radians.'],
  ['asin', 'double asin(x)', 'Arc sine, in radians.'],
  ['acos', 'double acos(x)', 'Arc cosine, in radians.'],
  ['atan', 'double atan(x)', 'Arc tangent, in radians.'],
  ['atan2', 'double atan2(y, x)', 'Angle of the point (x, y) in radians, −π…π. Tilt from accelerometer axes.'],
  ['exp', 'double exp(x)', 'e to the power x.'],
  ['log', 'double log(x)', 'Natural logarithm.'],
  ['log10', 'double log10(x)', 'Base-10 logarithm.'],
  ['floor', 'double floor(x)', 'Round down.'],
  ['ceil', 'double ceil(x)', 'Round up.'],
  ['round', 'round(x)', 'Round to the nearest whole number.'],
  ['fabs', 'double fabs(x)', 'Absolute value of a floating-point number.'],
  ['fmod', 'double fmod(x, y)', 'Remainder of x / y for floating-point numbers.'],
  ['fmin', 'double fmin(a, b)', 'The smaller of two floating-point numbers.'],
  ['fmax', 'double fmax(a, b)', 'The larger of two floating-point numbers.'],
  ['isnan', 'bool isnan(x)', 'True when x is "not a number" (e.g. a DHT read that failed).'],
  ['isinf', 'bool isinf(x)', 'True when x is infinite (e.g. a division by 0.0).'],
  ['random', 'long random(max) / random(min, max)', 'A pseudo-random number from min (default 0) up to max − 1.'],
  ['randomSeed', 'void randomSeed(seed)', 'Start random() from a different point, e.g. randomSeed(analogRead(A5)).'],
  ['bit', 'bit(n)', 'The value of bit n: 1, 2, 4, 8…'],
  ['bitRead', 'bitRead(x, n)', 'Bit n of x (0 or 1).'],
  ['bitWrite', 'bitWrite(x, n, b)', 'Set bit n of x to b.'],
  ['bitSet', 'bitSet(x, n)', 'Set bit n of x to 1.'],
  ['bitClear', 'bitClear(x, n)', 'Set bit n of x to 0.'],
  ['lowByte', 'byte lowByte(x)', 'The low 8 bits of x.'],
  ['highByte', 'byte highByte(x)', 'Bits 8–15 of x.'],
  ['word', 'word word(high, low)', 'A 16-bit number from two bytes.'],
  ['F', 'F("text")', 'Keep a fixed text in flash instead of RAM — saves memory on the Uno.'],
  ['pgm_read_byte', 'byte pgm_read_byte(address)', 'Read a byte from a PROGMEM table.'],
  ['pgm_read_word', 'word pgm_read_word(address)', 'Read a 16-bit value from a PROGMEM table.'],
  ['pgm_read_float', 'float pgm_read_float(address)', 'Read a float from a PROGMEM table.'],
  ['sizeof', 'sizeof(x)', 'Size of a variable or type in bytes. Number of elements: sizeof(a) / sizeof(a[0]).'],
  ['strlen', 'size_t strlen(str)', 'Length of a C string (without the final 0).'],
  ['strcmp', 'int strcmp(a, b)', 'Compare two C strings: 0 when they are equal.'],
  ['strncmp', 'int strncmp(a, b, n)', 'Compare the first n characters of two C strings.'],
  ['strcpy', 'char* strcpy(dest, src)', 'Copy a C string. dest must be big enough.'],
  ['strncpy', 'char* strncpy(dest, src, n)', 'Copy at most n characters of a C string.'],
  ['strcat', 'char* strcat(dest, src)', 'Append a C string to another.'],
  ['strstr', 'char* strstr(text, find)', 'Find a C string inside another (NULL if absent).'],
  ['strchr', 'char* strchr(text, c)', 'Find a character in a C string (NULL if absent).'],
  ['memset', 'void* memset(dest, value, n)', 'Fill n bytes with a value.'],
  ['memcpy', 'void* memcpy(dest, src, n)', 'Copy n bytes.'],
  ['atoi', 'int atoi(str)', 'Text to int ("42" → 42).'],
  ['atol', 'long atol(str)', 'Text to long.'],
  ['atof', 'double atof(str)', 'Text to floating point ("3.5" → 3.5).'],
  ['itoa', 'char* itoa(value, buffer, base)', 'Number to text in a buffer.'],
  ['dtostrf', 'char* dtostrf(value, width, decimals, buffer)', 'Float to text — the way to format floats on AVR, where sprintf("%f") prints "?".'],
  ['sprintf', 'int sprintf(buffer, format, ...)', 'Format text into a char buffer (%d %u %ld %x %s %c). No %f on AVR boards.'],
  ['snprintf', 'int snprintf(buffer, size, format, ...)', 'Like sprintf() but never writes more than size bytes.'],
  ['ledcSetup', 'double ledcSetup(channel, freq, bits)', 'ESP32 core 2.x: configure a PWM channel. Then ledcAttachPin() and ledcWrite(channel, duty).', ESP],
  ['ledcAttachPin', 'void ledcAttachPin(pin, channel)', 'ESP32 core 2.x: connect a pin to a PWM channel.', ESP],
  ['ledcAttach', 'bool ledcAttach(pin, freq, bits)', 'ESP32 core 3.x: PWM on a pin. Then ledcWrite(pin, duty).', ESP],
  ['ledcWrite', 'bool ledcWrite(pinOrChannel, duty)', 'ESP32 PWM duty, 0 … 2^bits − 1 (channel on core 2.x, pin on core 3.x).', ESP],
  ['ledcWriteTone', 'double ledcWriteTone(pinOrChannel, freq)', 'ESP32: a 50 % square wave of this frequency.', ESP],
  ['esp_random', 'uint32_t esp_random()', 'A true random number from the ESP32\'s radio noise.', ESP],
  ['temperatureRead', 'float temperatureRead()', 'The ESP32 chip\'s own temperature in °C (rough).', ESP],
];

const CONST = [
  ['HIGH', '1 — pin at the supply voltage'], ['LOW', '0 — pin at 0 V'],
  ['INPUT', 'pin mode: read a voltage (floating when nothing drives it)'], ['OUTPUT', 'pin mode: drive the pin HIGH or LOW'],
  ['INPUT_PULLUP', 'pin mode: input with the built-in pull-up — a button to GND reads LOW when pressed'],
  ['INPUT_PULLDOWN', 'pin mode: input with a built-in pull-down (ESP32, Pico)', NOT_AVR],
  ['CHANGE', 'interrupt on every edge'], ['RISING', 'interrupt when the pin goes LOW → HIGH'], ['FALLING', 'interrupt when the pin goes HIGH → LOW'],
  ['LSBFIRST', 'bit order: least significant bit first'], ['MSBFIRST', 'bit order: most significant bit first'],
  ['DEC', 'print in decimal'], ['HEX', 'print in hexadecimal'], ['OCT', 'print in octal'], ['BIN', 'print in binary'],
  ['PI', '3.14159…'], ['HALF_PI', 'π / 2'], ['TWO_PI', '2π'], ['DEG_TO_RAD', 'multiply degrees by this to get radians'], ['RAD_TO_DEG', 'multiply radians by this to get degrees'],
  ['true', 'boolean 1'], ['false', 'boolean 0'], ['NULL', 'a pointer to nothing'], ['nullptr', 'a pointer to nothing'],
  ['DEFAULT', 'analogReference(): the supply voltage', AVR], ['INTERNAL', 'analogReference(): the 1.1 V internal reference', AVR], ['EXTERNAL', 'analogReference(): the AREF pin', AVR],
];

const TYPES = [
  ['void', 'no value'], ['bool', 'true or false'], ['boolean', 'true or false (Arduino name)'], ['char', 'a character or −128…127'],
  ['byte', '0…255'], ['int', '−32 768…32 767 on AVR, 32-bit on ESP32 / Pico'], ['unsigned', 'whole numbers ≥ 0'],
  ['long', '32-bit whole number'], ['short', '16-bit whole number'], ['float', 'number with decimals (about 7 digits)'],
  ['double', 'same as float on AVR; 64-bit on ESP32 / Pico'], ['word', '0…65 535'], ['String', 'text object (+, length(), indexOf()…). Avoid in long-running loops on AVR'],
  ['size_t', 'unsigned size of things'], ['int8_t', '8-bit signed'], ['uint8_t', '8-bit unsigned (0…255)'], ['int16_t', '16-bit signed'],
  ['uint16_t', '16-bit unsigned'], ['int32_t', '32-bit signed'], ['uint32_t', '32-bit unsigned'], ['int64_t', '64-bit signed'], ['uint64_t', '64-bit unsigned'],
];
const KEYWORDS = ['if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default', 'break', 'continue', 'return', 'const', 'static', 'volatile',
  'unsigned', 'signed', 'struct', 'enum', 'class', 'typedef', 'public', 'private', 'new', 'delete', 'auto', 'PROGMEM'];

// methods of objects that are always there (Serial, String, ESP)
const SERIAL = {
  begin: ['void begin(baud)', 'Open the serial port at this speed. The Serial Monitor must use the same baud rate.'],
  end: ['void end()', 'Close the serial port (its pins become normal pins).'],
  available: ['int available()', 'How many received bytes are waiting to be read.'],
  read: ['int read()', 'The next received byte, or −1 when nothing is waiting.'],
  peek: ['int peek()', 'The next received byte without taking it, or −1.'],
  write: ['size_t write(byte)', 'Send one raw byte (or a buffer).'],
  print: ['size_t print(value, format = DEC)', 'Send a number or text. print(x, 2) = 2 decimals; print(n, HEX) = hexadecimal.'],
  println: ['size_t println(value, format = DEC)', 'Like print(), then a new line (\\r\\n).'],
  printf: ['size_t printf(format, ...)', 'Formatted print (ESP32 / ESP8266 / Pico only).'],
  flush: ['void flush()', 'Wait until everything printed has been sent.'],
  parseInt: ['long parseInt()', 'Read the next whole number from the received text (waits up to the timeout).'],
  parseFloat: ['float parseFloat()', 'Read the next decimal number from the received text.'],
  readString: ['String readString()', 'Read everything received until nothing arrives for the timeout (1 s).'],
  readStringUntil: ['String readStringUntil(terminator)', 'Read text up to a character, e.g. readStringUntil(\'\\n\').'],
  readBytes: ['size_t readBytes(buffer, length)', 'Read up to length bytes into a buffer.'],
  readBytesUntil: ['size_t readBytesUntil(terminator, buffer, length)', 'Read bytes into a buffer until the terminator.'],
  setTimeout: ['void setTimeout(ms)', 'How long parseInt() / readString() wait for more data (default 1000 ms).'],
  find: ['bool find(target)', 'Read until a text is found; true if it was.'],
};
const STRING = {
  length: ['unsigned int length()', 'Number of characters.'],
  charAt: ['char charAt(n)', 'The character at position n.'],
  substring: ['String substring(from, to)', 'Part of the text from position from up to (not including) to.'],
  indexOf: ['int indexOf(text, from = 0)', 'Position of a character or text, −1 when absent.'],
  lastIndexOf: ['int lastIndexOf(text)', 'Position of the last match, −1 when absent.'],
  toInt: ['long toInt()', 'The text as a whole number ("42" → 42, 0 if not a number).'],
  toFloat: ['float toFloat()', 'The text as a decimal number.'],
  trim: ['void trim()', 'Remove spaces and line endings at both ends (changes the String).'],
  toUpperCase: ['void toUpperCase()', 'Make the text upper case (changes the String).'],
  toLowerCase: ['void toLowerCase()', 'Make the text lower case (changes the String).'],
  startsWith: ['bool startsWith(text)', 'True if the text begins with this.'],
  endsWith: ['bool endsWith(text)', 'True if the text ends with this.'],
  equals: ['bool equals(text)', 'Same as ==.'],
  equalsIgnoreCase: ['bool equalsIgnoreCase(text)', 'Equal, ignoring upper / lower case.'],
  replace: ['void replace(find, with)', 'Replace every match (changes the String).'],
  remove: ['void remove(index, count)', 'Delete characters (changes the String).'],
  concat: ['bool concat(value)', 'Append, like +=.'],
  c_str: ['const char* c_str()', 'The text as a C string, for functions that need char*.'],
  reserve: ['bool reserve(size)', 'Reserve memory up front so the String does not move around while it grows.'],
  setCharAt: ['void setCharAt(n, c)', 'Replace the character at position n.'],
};
const ESPOBJ = {
  restart: ['void restart()', 'Restart the chip (like pressing EN / RST).'],
  getFreeHeap: ['uint32_t getFreeHeap()', 'Free heap memory in bytes.'],
  getChipModel: ['const char* getChipModel()', 'Chip name, e.g. "ESP32-D0WDQ6".'],
  getCpuFreqMHz: ['uint32_t getCpuFreqMHz()', 'CPU clock in MHz.'],
};

// Library methods: { Class: { method: [signature, doc] } }
export const LIB_DOCS = {
  Servo: {
    attach: ['uint8_t attach(pin, minUs = 544, maxUs = 2400)', 'Start sending servo pulses on this pin. On the ESP32 call setPeriodHertz(50) first.'],
    write: ['void write(angle)', 'Move to an angle, 0–180°. Values ≥ 544 are taken as microseconds.'],
    writeMicroseconds: ['void writeMicroseconds(us)', 'Set the pulse width directly (about 500–2500 µs).'],
    read: ['int read()', 'The last angle written (the servo does not report its real position).'],
    attached: ['bool attached()', 'True while the servo has a pin.'],
    detach: ['void detach()', 'Stop the pulses — the servo goes limp.'],
    setPeriodHertz: ['void setPeriodHertz(hz)', 'ESP32Servo: pulse rate, 50 Hz for standard servos.'],
  },
  TwoWire: {
    begin: ['void begin(sda?, scl?)', 'Start the I2C bus. ESP32 can take other pins: Wire.begin(SDA, SCL).'],
    setClock: ['void setClock(hz)', 'I2C speed: 100000 (standard) or 400000 (fast).'],
    beginTransmission: ['void beginTransmission(address)', 'Start a write to the device at this 7-bit address.'],
    write: ['size_t write(byte)', 'Queue a byte for the current transmission.'],
    endTransmission: ['uint8_t endTransmission(stop = true)', 'Send it: 0 = OK, 2 = no device at that address, 3 = data refused, 4 = bus problem.'],
    requestFrom: ['uint8_t requestFrom(address, count)', 'Read bytes from a device; returns how many arrived.'],
    available: ['int available()', 'Bytes left to read() after requestFrom().'],
    read: ['int read()', 'The next byte received with requestFrom().'],
  },
  Adafruit_SSD1306: {
    begin: ['bool begin(SSD1306_SWITCHCAPVCC, address = 0x3C)', 'Start the OLED; false when it does not answer (address, wiring, power). Use SSD1306_SWITCHCAPVCC.'],
    display: ['void display()', 'Send the drawing to the screen. Nothing shows until you call it.'],
    clearDisplay: ['void clearDisplay()', 'Clear the drawing buffer (call display() to show it).'],
    setTextSize: ['void setTextSize(n)', 'Text scale: 1 = 6×8 pixels per character, 2 = 12×16…'],
    setTextColor: ['void setTextColor(color, background?)', 'SSD1306_WHITE or SSD1306_BLACK; with a background colour the old text is erased.'],
    setCursor: ['void setCursor(x, y)', 'Where the next print() starts, in pixels from the top-left.'],
    print: ['size_t print(value)', 'Draw text at the cursor.'],
    println: ['size_t println(value)', 'Draw text and move to the next line.'],
    drawPixel: ['void drawPixel(x, y, color)', 'One pixel.'],
    drawLine: ['void drawLine(x0, y0, x1, y1, color)', 'A line.'],
    drawRect: ['void drawRect(x, y, w, h, color)', 'A rectangle outline.'],
    fillRect: ['void fillRect(x, y, w, h, color)', 'A filled rectangle.'],
    drawCircle: ['void drawCircle(x, y, r, color)', 'A circle outline.'],
    fillCircle: ['void fillCircle(x, y, r, color)', 'A filled circle.'],
    drawRoundRect: ['void drawRoundRect(x, y, w, h, r, color)', 'A rectangle with rounded corners.'],
    drawTriangle: ['void drawTriangle(x0, y0, x1, y1, x2, y2, color)', 'A triangle outline.'],
    drawBitmap: ['void drawBitmap(x, y, bitmap, w, h, color)', 'A 1-bit image from a byte array.'],
    invertDisplay: ['void invertDisplay(on)', 'Swap black and white on the whole screen.'],
    setRotation: ['void setRotation(r)', 'Rotate the drawing: 0–3 (90° steps).'],
    width: ['int width()', 'Screen width in pixels.'],
    height: ['int height()', 'Screen height in pixels.'],
    dim: ['void dim(on)', 'Lower the brightness.'],
  },
  LiquidCrystal_I2C: {
    init: ['void init()', 'Start the LCD (older library versions). Then backlight().'],
    begin: ['void begin()', 'Start the LCD (newer library versions).'],
    backlight: ['void backlight()', 'Turn the backlight on — without it the text is very hard to see.'],
    noBacklight: ['void noBacklight()', 'Turn the backlight off.'],
    clear: ['void clear()', 'Clear the screen and go to 0, 0 (takes 2 ms).'],
    home: ['void home()', 'Cursor to the top-left.'],
    setCursor: ['void setCursor(col, row)', 'Where the next print() goes: column first, then row (both from 0).'],
    print: ['size_t print(value)', 'Write text or a number at the cursor.'],
    createChar: ['void createChar(n, bitmap)', 'Define custom character n (0–7) from 8 rows of 5 bits; show it with write(n).'],
    write: ['size_t write(char)', 'Write one character code (custom characters 0–7).'],
    cursor: ['void cursor()', 'Show an underline cursor.'],
    blink: ['void blink()', 'Blink a block cursor.'],
    scrollDisplayLeft: ['void scrollDisplayLeft()', 'Shift everything one column left.'],
  },
  LiquidCrystal: {
    begin: ['void begin(cols, rows)', 'Start the LCD with its size, e.g. begin(16, 2).'],
    clear: ['void clear()', 'Clear the screen (takes 2 ms).'],
    setCursor: ['void setCursor(col, row)', 'Where the next print() goes (column, row from 0).'],
    print: ['size_t print(value)', 'Write text or a number at the cursor.'],
    createChar: ['void createChar(n, bitmap)', 'Define custom character n (0–7).'],
  },
  Adafruit_PWMServoDriver: {
    begin: ['bool begin()', 'Start the PCA9685 (default address 0x40).'],
    setPWMFreq: ['void setPWMFreq(hz)', 'Output frequency: 50 Hz for servos (up to 1600 Hz for LEDs).'],
    setOscillatorFrequency: ['void setOscillatorFrequency(hz)', 'Calibrate the chip\'s clock (about 25–27 MHz) so pulse widths come out right.'],
    setPWM: ['void setPWM(channel, on, off)', 'Channel 0–15: output goes high at count on and low at count off (0–4095 per period).'],
    writeMicroseconds: ['void writeMicroseconds(channel, us)', 'Servo pulse width in µs on a channel (after setPWMFreq(50)).'],
    setPin: ['void setPin(channel, value, invert = false)', 'Duty 0–4095 on a channel (4095 = fully on).'],
    sleep: ['void sleep()', 'Stop all outputs (low power).'],
    wakeup: ['void wakeup()', 'Wake up after sleep().'],
  },
  Adafruit_MPU6050: {
    begin: ['bool begin(address = 0x68)', 'Start the sensor; false when nothing answers (wiring, address, power).'],
    getEvent: ['bool getEvent(&accel, &gyro, &temp)', 'Read everything: accel in m/s², gyro in rad/s, temperature in °C.'],
    setAccelerometerRange: ['void setAccelerometerRange(range)', 'MPU6050_RANGE_2_G … MPU6050_RANGE_16_G.'],
    setGyroRange: ['void setGyroRange(range)', 'MPU6050_RANGE_250_DEG … MPU6050_RANGE_2000_DEG.'],
    setFilterBandwidth: ['void setFilterBandwidth(bw)', 'Low-pass filter, MPU6050_BAND_260_HZ … MPU6050_BAND_5_HZ (smoother but slower).'],
  },
  MPU6050: {
    initialize: ['void initialize()', 'Wake the sensor up (i2cdevlib). Call Wire.begin() first.'],
    testConnection: ['bool testConnection()', 'True when the chip answers with the right ID.'],
    getMotion6: ['void getMotion6(&ax, &ay, &az, &gx, &gy, &gz)', 'Raw readings: 16384 counts per g, 131 counts per °/s at the default ranges.'],
    getAcceleration: ['void getAcceleration(&ax, &ay, &az)', 'Raw accelerometer counts.'],
    getRotation: ['void getRotation(&gx, &gy, &gz)', 'Raw gyro counts.'],
    begin: ['byte begin()', 'MPU6050_light: start the sensor; 0 = OK.'],
    calcOffsets: ['void calcOffsets()', 'MPU6050_light: measure the offsets — keep the sensor still and flat for a second.'],
    update: ['void update()', 'MPU6050_light: read the sensor and update the angles. Call it often.'],
    getAngleX: ['float getAngleX()', 'MPU6050_light: tilt around X in degrees.'],
    getAngleY: ['float getAngleY()', 'MPU6050_light: tilt around Y in degrees.'],
    getAngleZ: ['float getAngleZ()', 'MPU6050_light: rotation around Z in degrees (drifts — no magnetometer).'],
    getTemp: ['float getTemp()', 'MPU6050_light: chip temperature in °C.'],
  },
  Adafruit_NeoPixel: {
    begin: ['void begin()', 'Prepare the data pin.'],
    show: ['void show()', 'Send the colours to the LEDs. Nothing changes until you call it.'],
    setPixelColor: ['void setPixelColor(n, color) / (n, r, g, b)', 'Colour of LED n (from 0), in the buffer.'],
    Color: ['uint32_t Color(r, g, b)', 'Pack red, green, blue (0–255) into one colour value.'],
    ColorHSV: ['uint32_t ColorHSV(hue, sat = 255, val = 255)', 'Colour from a hue 0–65535 (rainbow position).'],
    gamma32: ['uint32_t gamma32(color)', 'Correct a colour for how eyes see brightness.'],
    fill: ['void fill(color, first = 0, count = 0)', 'Set many LEDs at once.'],
    clear: ['void clear()', 'All LEDs off (in the buffer).'],
    setBrightness: ['void setBrightness(0–255)', 'Overall brightness. Lower it to save power: each LED draws up to 60 mA at full white.'],
    numPixels: ['uint16_t numPixels()', 'Number of LEDs.'],
  },
  CFastLED: {
    addLeds: ['addLeds<CHIPSET, PIN, ORDER>(leds, count)', 'Connect a CRGB array to the strip on PIN, e.g. addLeds<WS2812B, 6, GRB>(leds, 8).'],
    show: ['void show()', 'Send the colours to the LEDs.'],
    setBrightness: ['void setBrightness(0–255)', 'Overall brightness.'],
    clear: ['void clear(writeNow = false)', 'All LEDs off.'],
  },
  TM1637Display: {
    setBrightness: ['void setBrightness(0–7, on = true)', 'Brightness of the digits. Call before showing anything.'],
    showNumberDec: ['void showNumberDec(num, leadingZeros = false, length = 4, pos = 0)', 'Show a whole number.'],
    showNumberDecEx: ['void showNumberDecEx(num, dots, leadingZeros, length, pos)', 'Show a number with the colon / dots (dots 0b01000000 = colon).'],
    setSegments: ['void setSegments(segments, length = 4, pos = 0)', 'Light segments directly (SEG_A … SEG_G).'],
    encodeDigit: ['uint8_t encodeDigit(digit)', 'Segments for a digit 0–15.'],
    clear: ['void clear()', 'Blank the display.'],
  },
  LedControl: {
    shutdown: ['void shutdown(device, off)', 'MAX7219 starts asleep: call shutdown(0, false) to wake it.'],
    setIntensity: ['void setIntensity(device, 0–15)', 'Brightness.'],
    clearDisplay: ['void clearDisplay(device)', 'All LEDs off.'],
    setLed: ['void setLed(device, row, col, on)', 'One LED of the matrix.'],
    setRow: ['void setRow(device, row, bits)', 'A whole row from a byte (B10100000…).'],
    setDigit: ['void setDigit(device, digit, value, dp)', '7-segment mode: a digit 0–15.'],
  },
  Stepper: {
    setSpeed: ['void setSpeed(rpm)', 'Speed in turns per minute for step().'],
    step: ['void step(steps)', 'Turn this many steps (negative = backwards). Blocks until done.'],
  },
  AccelStepper: {
    setMaxSpeed: ['void setMaxSpeed(stepsPerSecond)', 'Top speed. Call before moving.'],
    setAcceleration: ['void setAcceleration(stepsPerSecond2)', 'How fast it speeds up and slows down.'],
    moveTo: ['void moveTo(position)', 'Go to an absolute position (steps). Then call run() over and over.'],
    move: ['void move(steps)', 'Go this many steps from where it is. Then call run().'],
    run: ['bool run()', 'Do at most one step if one is due. Call it as often as possible in loop() — never with delay().'],
    runSpeed: ['bool runSpeed()', 'Step at the setSpeed() speed, no acceleration.'],
    setSpeed: ['void setSpeed(stepsPerSecond)', 'Constant speed for runSpeed() (negative = backwards).'],
    distanceToGo: ['long distanceToGo()', 'Steps left to the target (0 = arrived).'],
    currentPosition: ['long currentPosition()', 'Where the motor is, in steps.'],
    setCurrentPosition: ['void setCurrentPosition(position)', 'Call this position "here" (e.g. 0 after homing). Also stops the motor.'],
    runToPosition: ['void runToPosition()', 'Move to the target and wait until it arrives (blocks).'],
    stop: ['void stop()', 'Slow down and stop as soon as possible.'],
    isRunning: ['bool isRunning()', 'True while it is still moving.'],
    enableOutputs: ['void enableOutputs()', 'Power the driver outputs.'],
    disableOutputs: ['void disableOutputs()', 'Turn the coils off (the motor can be turned by hand).'],
  },
  DHT: {
    begin: ['void begin()', 'Start the sensor. Wait 2 s before the first reading.'],
    readTemperature: ['float readTemperature(fahrenheit = false)', 'Temperature in °C (NAN when the sensor does not answer). At most one reading every 2 s (DHT22).'],
    readHumidity: ['float readHumidity()', 'Relative humidity in % (NAN when the sensor does not answer).'],
    computeHeatIndex: ['float computeHeatIndex(t, h, fahrenheit = true)', '"Feels like" temperature.'],
  },
  HX711: {
    begin: ['void begin(dout, sck, gain = 128)', 'Connect the HX711 data and clock pins.'],
    is_ready: ['bool is_ready()', 'True when a new reading is waiting (10 per second).'],
    read: ['long read()', 'One raw 24-bit reading.'],
    read_average: ['long read_average(times = 10)', 'Average of several raw readings.'],
    get_value: ['double get_value(times = 1)', 'Raw reading minus the tare offset.'],
    get_units: ['float get_units(times = 1)', 'Weight in your units: (reading − offset) / scale.'],
    tare: ['void tare(times = 10)', 'Zero the scale with nothing on it.'],
    set_scale: ['void set_scale(factor)', 'Calibration factor: raw counts per gram (find it with a known weight).'],
    power_down: ['void power_down()', 'Put the HX711 to sleep.'],
    power_up: ['void power_up()', 'Wake it up.'],
  },
  NewPing: {
    ping: ['unsigned long ping()', 'Echo time in µs, 0 when nothing is in range.'],
    ping_cm: ['unsigned long ping_cm()', 'Distance in whole cm, 0 when nothing is in range. Wait ≥ 29 ms between pings.'],
    ping_in: ['unsigned long ping_in()', 'Distance in whole inches.'],
    ping_median: ['unsigned long ping_median(iterations = 5)', 'Median echo time of several pings (filters out bad readings).'],
  },
  Adafruit_BMP280: {
    begin: ['bool begin(address = 0x77)', 'Start the sensor. Most blue modules are at 0x76: begin(0x76).'],
    readTemperature: ['float readTemperature()', 'Temperature in °C.'],
    readPressure: ['float readPressure()', 'Air pressure in pascals (divide by 100 for hPa).'],
    readAltitude: ['float readAltitude(seaLevelhPa = 1013.25)', 'Altitude in metres from the pressure.'],
    setSampling: ['void setSampling(mode, tempSampling, pressSampling, filter, standby)', 'Oversampling and filtering (Adafruit_BMP280::MODE_NORMAL, SAMPLING_X2…).'],
  },
  Adafruit_INA219: {
    begin: ['bool begin()', 'Start the current sensor (0x40).'],
    getBusVoltage_V: ['float getBusVoltage_V()', 'Voltage on the load side (V−) in volts.'],
    getShuntVoltage_mV: ['float getShuntVoltage_mV()', 'Voltage across the 0.1 Ω shunt in mV.'],
    getCurrent_mA: ['float getCurrent_mA()', 'Current through the shunt in mA.'],
    getPower_mW: ['float getPower_mW()', 'Power in mW.'],
  },
  VL53L0X: {
    init: ['bool init()', 'Start the sensor; false when it does not answer. Call Wire.begin() first.'],
    setTimeout: ['void setTimeout(ms)', 'Give up on a reading after this long (0 = wait forever).'],
    readRangeSingleMillimeters: ['uint16_t readRangeSingleMillimeters()', 'One distance reading in mm (8190 or more = nothing in range).'],
    startContinuous: ['void startContinuous(periodMs = 0)', 'Measure continuously; read with readRangeContinuousMillimeters().'],
    readRangeContinuousMillimeters: ['uint16_t readRangeContinuousMillimeters()', 'The latest continuous reading in mm.'],
    timeoutOccurred: ['bool timeoutOccurred()', 'True when the last reading timed out.'],
  },
  Adafruit_VL53L0X: {
    begin: ['bool begin(address = 0x29)', 'Start the sensor; false when it does not answer.'],
    rangingTest: ['void rangingTest(&measure, debug = false)', 'One reading into a VL53L0X_RangingMeasurementData_t; RangeStatus 4 = out of range.'],
    readRange: ['uint16_t readRange()', 'One distance reading in mm.'],
  },
  SoftwareSerial: {
    begin: ['void begin(baud)', 'Open the software serial port (HC-05 modules default to 9600).'],
    available: ['int available()', 'Received bytes waiting.'],
    read: ['int read()', 'The next received byte, −1 when none.'],
    write: ['size_t write(byte)', 'Send one byte.'],
    print: ['size_t print(value)', 'Send text or a number.'],
    println: ['size_t println(value)', 'Send text and a new line.'],
    listen: ['bool listen()', 'Only one SoftwareSerial port can receive at a time: make this the one.'],
  },
  BluetoothSerial: {
    begin: ['bool begin(name)', 'Start Bluetooth with this device name; the phone pairs with it.'],
    available: ['int available()', 'Bytes received from the phone.'],
    read: ['int read()', 'The next byte from the phone, −1 when none.'],
    write: ['size_t write(byte)', 'Send one byte to the phone.'],
    print: ['size_t print(value)', 'Send text to the phone.'],
    println: ['size_t println(value)', 'Send text and a new line to the phone.'],
    hasClient: ['bool hasClient()', 'True while a phone is connected.'],
  },
  WiFiClass: {
    begin: ['wl_status_t begin(ssid, password)', 'Join a Wi-Fi network. Then wait until status() == WL_CONNECTED.'],
    status: ['wl_status_t status()', 'WL_CONNECTED, WL_NO_SSID_AVAIL (name not found), WL_CONNECT_FAILED (wrong password)…'],
    localIP: ['IPAddress localIP()', 'The board\'s address on the network.'],
    disconnect: ['bool disconnect(wifiOff = false)', 'Leave the network.'],
    mode: ['bool mode(m)', 'WIFI_STA (join a network), WIFI_AP (be a network) or WIFI_AP_STA.'],
    softAP: ['bool softAP(ssid, password = NULL)', 'Make the board its own Wi-Fi network (192.168.4.1).'],
    RSSI: ['int8_t RSSI()', 'Signal strength in dBm (−50 is strong, −80 is weak).'],
    macAddress: ['String macAddress()', 'The board\'s MAC address.'],
    scanNetworks: ['int16_t scanNetworks()', 'Look for networks; returns how many were found.'],
  },
  Keypad: {
    getKey: ['char getKey()', 'The key just pressed, or NO_KEY (0). Call it often.'],
    waitForKey: ['char waitForKey()', 'Wait for a key press (blocks).'],
    getState: ['KeyState getState()', 'IDLE, PRESSED, HOLD or RELEASED.'],
  },
  Encoder: {
    read: ['long read()', 'The position count (4 per click on most knobs).'],
    write: ['void write(position)', 'Set the count, e.g. write(0).'],
    readAndReset: ['long readAndReset()', 'Read the count and set it to 0.'],
  },
  IRrecv: {
    begin: ['void begin(pin, feedbackLed = false)', 'Start receiving on this pin (IrReceiver.begin(IR_PIN)).'],
    enableIRIn: ['void enableIRIn()', 'Classic API: start receiving.'],
    decode: ['bool decode()', 'True when a key code arrived: read IrReceiver.decodedIRData.command, then call resume().'],
    resume: ['void resume()', 'Ready for the next code. Without it nothing new arrives.'],
  },
  DallasTemperature: {
    begin: ['void begin()', 'Find the DS18B20 sensors on the bus.'],
    requestTemperatures: ['void requestTemperatures()', 'Start a measurement on every sensor (up to 750 ms at 12 bits).'],
    getTempCByIndex: ['float getTempCByIndex(index)', 'Temperature in °C of sensor index; −127 when it is not found.'],
    getDeviceCount: ['uint8_t getDeviceCount()', 'How many sensors were found.'],
    setResolution: ['void setResolution(bits)', '9–12 bits: more bits are finer but slower.'],
  },
  EEPROMClass: {
    begin: ['bool begin(size)', 'ESP32 / ESP8266 / Pico: reserve this many bytes first.'],
    read: ['uint8_t read(address)', 'One byte.'],
    write: ['void write(address, value)', 'One byte. Each cell survives about 100 000 writes.'],
    update: ['void update(address, value)', 'Write only if the byte is different (saves wear).'],
    get: ['T& get(address, variable)', 'Read any variable or struct from this address.'],
    put: ['const T& put(address, variable)', 'Store any variable or struct at this address.'],
    commit: ['bool commit()', 'ESP32 / ESP8266 / Pico: save the changes to flash.'],
    length: ['uint16_t length()', 'Size of the EEPROM in bytes.'],
  },
};

const has = (cores, board) => !cores || !board || cores.includes(board.core);

// core functions, constants, types and keywords for a board: [{ label, type, detail, info }]
export function coreCompletions(board) {
  const out = [];
  for (const [name, sig, doc, cores] of FN) if (has(cores, board)) out.push({ label: name, type: 'function', detail: sig, info: doc });
  for (const [name, doc, cores] of CONST) if (has(cores, board)) out.push({ label: name, type: 'constant', info: doc });
  for (const [name, doc] of TYPES) out.push({ label: name, type: 'type', info: doc });
  for (const k of KEYWORDS) out.push({ label: k, type: 'keyword' });
  for (const s of ['setup', 'loop']) out.push({ label: s, type: 'function', detail: `void ${s}()`, info: s === 'setup' ? 'Runs once at power-up or reset.' : 'Runs over and over after setup().' });
  if (board) {
    for (const [k, v] of Object.entries(board.constants || {})) {
      if (out.some(o => o.label === k)) continue;
      out.push({ label: k, type: 'constant', detail: `= ${v}`, info: `${k} is pin ${v} on the ${board.name}.` });
    }
    for (const s of board.serial || []) out.push({ label: s.name, type: 'variable', detail: 'HardwareSerial', info: s.usb ? 'The USB serial port: what the Serial Monitor shows.' : `Hardware serial port (RX ${s.rx}, TX ${s.tx}).` });
    if (board.core !== 'avr') out.push({ label: 'ESP', type: 'variable', detail: 'EspClass', info: 'Chip functions: ESP.restart(), ESP.getFreeHeap().' });
  }
  return out;
}

// methods after "obj." for built-in objects: kind 'serial' | 'string' | 'esp'
export function builtinMethods(kind) {
  const table = kind === 'serial' ? SERIAL : kind === 'string' ? STRING : kind === 'esp' ? ESPOBJ : null;
  return table ? Object.entries(table).map(([label, [detail, info]]) => ({ label, type: 'method', detail, info })) : [];
}

// one-line help for a word in the editor, or null
export function coreDoc(name, board) {
  const f = FN.find(x => x[0] === name);
  if (f) return { title: f[1], text: f[2] + (f[3] && board && !f[3].includes(board.core) ? ` Not available on the ${board.name}.` : '') };
  const c = CONST.find(x => x[0] === name);
  if (c) return { title: name, text: c[1] };
  const t = TYPES.find(x => x[0] === name);
  if (t) return { title: name, text: t[1] };
  const v = board?.constants?.[name];
  if (v !== undefined) return { title: `${name} = ${v}`, text: `On the ${board.name}, ${name} is pin ${v}.` };
  if (board?.serial?.some(s => s.name === name)) {
    const s = board.serial.find(x => x.name === name);
    return { title: `${name} (HardwareSerial)`, text: s.usb ? 'The USB serial port: what Serial.print() sends shows in the Serial Monitor.' : `Hardware serial port on RX ${s.rx} / TX ${s.tx}.` };
  }
  return null;
}

export function methodDoc(kind, cls, name) {
  if (kind === 'serial') return SERIAL[name] || null;
  if (kind === 'string') return STRING[name] || null;
  if (kind === 'esp') return ESPOBJ[name] || null;
  return LIB_DOCS[cls]?.[name] || null;
}
