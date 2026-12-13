// R-lang — Arduino C++ compiler and runtime (CONTRACTS.md §4).
//
//   compile(source, { board, libs }) → { ok, errors, warnings, includes, usage, program, js, calls }
//   createRuntime(program, hal, { libs, startUs }) → rt  (runUntil, now, state, error, line, advance, sleep, interrupt, reset, stats)
//
// Pipeline: preprocess (macros, #include → LIBS, board macros) → parse (AST) → one typed pass that checks the
// program like GCC and generates JavaScript (codegen.js) → `new Function` once per compile. The generated code keeps
// the board's exact integer widths (int is 16 bits on AVR), formats print() from the static type, and is made of
// generator functions wherever something can block, so the runtime can pause it at any loop or delay.
// Messages use the Arduino IDE / GCC wording with the line and column of the problem. Each error and warning is
// { line, col, msg, notes? }. Like GCC, a problem in text that came from a macro is placed where that text was written
// (inside the #define, or at a macro argument in the sketch), and `notes` lists GCC's "note:" lines with their own
// places, innermost macro first: [{ line, col, msg: "in expansion of macro 'LED'" }] (or "in definition of macro 'X'").
// A syntax error's message still names one macro in brackets, "(in expansion of macro 'X')" (lexer.js diagSite).
//
// How sketch code meets library code (agreed with R-wireless; libs/netcore.js is the library side):
//  - Callbacks. A function, function pointer, lambda or std::function passed to a library arrives as a plain JS
//    function (made by H.cb). Calling it runs the sketch code to the end and returns its result; delay() inside lets
//    simulated time pass. It carries `.params` (the C parameter types, e.g. ['const uint8_t*', 'const uint8_t*', 'int']),
//    `.ret` and `.$target`. A library can read `.params` to pick between API versions, for example the ESP32 core 2.x
//    (const uint8_t *mac, …) and 3.x (const esp_now_recv_info_t *info, …) ESP-NOW receive callbacks. Arguments are
//    converted to the C parameter types: a Uint8Array or string becomes a byte pointer, numbers are cut to the width,
//    library objects pass unchanged. Asynchronous events use rt.callback(fn, ...args): it runs between two statements
//    with interrupts on, like a task of the real core. rt.interrupt(fn) is only for hardware interrupts: it runs with
//    interrupts off, and delay() there warns.
//  - Library callback classes. A sketch class may derive from a library class (`class CB : public BLEServerCallbacks`).
//    Its JS class extends the library's `impl` class (built with the library's ctx). Every virtual method that overrides
//    one of the library class's `methods` is also a JS method under its C++ name, so the library calls
//    obj.onWrite(pChar, param). Extra arguments are dropped for overrides that take fewer, and the call goes through the
//    virtual table, so a further-derived class's override runs. `new CB()` passes that object itself; `delete` runs
//    its destructor.
//  - Structs. A struct value is an instance of a generated class with $bytes() (the bytes in this board's layout:
//    AVR packs, 32-bit targets align), $load(bytes), static $size and $L (the field layout). EEPROM.put/get and byte
//    pointers ((uint8_t *)&s, memcpy) use these, so a struct sent with ESP-NOW arrives byte for byte.
//  - Template arguments. Declarations (StaticJsonDocument<200> doc) pass them to create() as args.tmpl. Method calls
//    (doc["x"].as<int>()) get them as an extra first argument, an array of C type names or numbers (['int']).
//  - C++ operators on library objects, by method name (libs/json.js uses them): methods['operator[]'] (obj[key],
//    returns the element's class; when that class has `set`, `obj[key] = v` calls element.set(v)), methods['operator|']
//    (`v | fallback`: the value, or the fallback when missing; the result has the fallback's type), return type 'T'
//    (the method returns its template argument's type: as<int>(), to<JsonArray>()), `as` (also used for implicit
//    conversions: `int n = doc["n"]` calls as(['int']), `doc["cmd"] == "on"` calls as(['String'])), and a JS method
//    'operator bool' for `if (obj)` (without it, `if (obj)` reads the object's `valid`). A class whose `impl` is
//    iterable can be used in a range-based for loop; `items` names its element class, so `auto` works
//    (for (auto kv : obj)). A library function lists reference parameters in `refs` (indexes): the sketch variable
//    arrives as a ref with get()/set() and `.type` (its C type).
//  - Library `typedefs` ({ WStype_t: 'int', esp_now_recv_cb_t: 'void (*)(const esp_now_recv_info_t *, const uint8_t *, int)' })
//    are C typedefs; a field or return value typed uint8_t* / char* holding a Uint8Array is a live byte pointer into it.

import { CompileError } from './lexer.js';
import { preprocess, closest } from './preprocess.js';
import { parse, TYPEDEF_NAMES, PRIM_TYPES } from './parser.js';
import { makeTypes } from './types.js';
import { Gen } from './codegen.js';
import { MOCK_BOARDS } from './mockhal.js';

export { createRuntime } from './runtime.js';

const STACK_BYTES = { esp32: 8192, esp32c3: 8192, esp8266: 4096, rp2040: 4096 };
const NO_USAGE = { flashBytes: 0, ramBytes: 0, text: '' };

export function compile(source, { board = MOCK_BOARDS.uno, libs = {} } = {}) {
  const errors = [], warnings = [];
  const result = extra => ({
    ok: false, errors: errors.sort((a, b) => a.line - b.line || a.col - b.col), warnings, includes: [], usage: NO_USAGE, program: null, js: '', calls: [], ...extra,
  });
  const caught = e => {
    if (!(e instanceof CompileError)) throw e;
    errors.push({ line: e.line, col: e.col, msg: e.message, ...(e.notes && { notes: e.notes }) });
  };

  let pre;
  try { pre = preprocess(String(source ?? ''), { board, libs }); } catch (e) { caught(e); return result(); }
  warnings.push(...pre.warnings);
  const includes = pre.includes;

  // type names the parser must know: library classes and types of the included headers
  const typeNames = [];
  for (const h of includes) for (const k of ['classes', 'types', 'typedefs']) typeNames.push(...Object.keys(libs[h]?.[k] || {}));
  const hintType = name => {
    for (const [h, L] of Object.entries(libs)) {
      if ((L.classes?.[name] || L.types?.[name] || L.typedefs?.[name]) && !includes.includes(h)) return ` (it comes from ${h}: add #include <${h}> at the top)`;
    }
    const near = closest(name, [...TYPEDEF_NAMES, ...PRIM_TYPES, ...typeNames]);
    return near ? `; did you mean '${near}'?` : '';
  };
  let ast;
  try { ast = parse(pre.tokens, { typeNames, hintType }); } catch (e) { caught(e); return result({ includes }); }

  const T = makeTypes(board);
  const g = new Gen({ board, T, libs, includes, errors, warnings });
  try { g.program(ast); } catch (e) { caught(e); }
  if (errors.length) return result({ includes });

  const { js, usage } = g.finish();
  if (errors.length) return result({ includes, usage });
  let factory;
  try {
    factory = new Function('S', 'H', 'C', js);
  } catch (e) {
    errors.push({ line: 1, col: 1, msg: `internal compiler error: ${e.message}` });
    return result({ includes, js });
  }
  const ramMax = board.ramBytes || (board.ramKB || 2) * 1024;
  const program = {
    factory, board, js,
    libRefs: g.libRefs, arrNames: g.arrNames,
    intBits: T.intBits,
    abi: { intBytes: T.intBits / 8, ptrBytes: T.ptrBytes, floatOk: !T.avr },
    ramBytes: usage.ramBytes, ramMax,
    spMax: T.avr ? Math.max(64, ramMax - usage.ramBytes - 32) : STACK_BYTES[board.core] || 4096,
  };
  warnings.sort((a, b) => a.line - b.line || a.col - b.col);
  return { ok: true, errors, warnings, includes, usage, program, js, calls: g.calls };
}
