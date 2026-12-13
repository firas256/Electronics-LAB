# Robotics Lab — Wi‑Fi, Bluetooth and the phone app (phase 2 contract)

The user asked for Wi‑Fi and Bluetooth on the microcontrollers "so that you can control them from a phone app".
This extends `CONTRACTS.md` and `app/APP.md`. Everything stays simulated locally (no real radios, no internet), but
behaves like the real stacks: the same Arduino code that works here works on the real board with a real phone.

## Who has which radio (real silicon limits — enforce them)
| board / module | Wi‑Fi | Bluetooth Classic (SPP) | BLE | ESP‑NOW |
|---|---|---|---|---|
| esp32 (DevKit V1) | yes (2.4 GHz, STA + AP) | yes (`BluetoothSerial.h`) | yes (`BLEDevice.h`…) | yes |
| esp32c3 (SuperMini) | yes | **no** — `BluetoothSerial.h` fails to compile like the real core ("Serial Bluetooth not available or not enabled. It is only available for the ESP32 chip.") | yes | yes |
| esp8266 (NodeMCU) | yes | no | no | yes (`espnow.h` API) |
| picow (Raspberry Pi Pico W, added in phase 2) | yes (`WiFi.h` of the arduino-pico core) | no (kept simple) | no | no |
| uno / nano / mega / pico | no radio: add a module | — | — | — |
| hc05 (HC-05) / hc06 module | — | yes, UART bridge (9600 8N1 default, PIN 1234; AT mode at 38400 when EN/KEY is high at power-up) | — | — |
| hm10 module (added in phase 2) | — | — | yes, BLE UART bridge (service FFE0, characteristic FFE1, 9600 baud, AT commands when not connected) | — |

## Simulated radio world — `sim/net/` (R-wireless)
`sim.net` is created by RoboticsSim (R-wireless adds the hook to `sim/RoboticsSim.js` minimally) and exposes:
- **Wi‑Fi**: the lab router `project.network = { ssid: 'LabNet', password: 'robotics123', subnet: '192.168.1' }` (editable in the
  app) plus every board's soft AP (`WiFi.softAP`, default IP 192.168.4.1, clients from .2). DHCP addresses, deterministic MAC
  addresses per device id (vendor prefixes like real chips), connection takes 1.5–3 s of simulated time, wrong password →
  `WL_CONNECT_FAILED`, unknown SSID → `WL_NO_SSID_AVAIL` (real `wl_status_t` codes), RSSI around −50…−65 dBm with noise,
  `WiFi.scanNetworks()` lists LabNet and soft APs. Radio use raises the board's current draw (ESP32 TX bursts ≈ 240 mA, average
  ≈ 120 mA) through `dev.state.radio`, so weak supplies brown out with the real ESP32 message on the serial monitor
  ("Brownout detector was triggered"). ADC2 pins stop reading while Wi‑Fi is on (ESP32).
- **HTTP**: requests from the phone (or another board's `HTTPClient`) reach a board's server. Synchronous servers
  (`WebServer.h`, `ESP8266WebServer.h`) only answer when the sketch calls `server.handleClient()`; async servers
  (`ESPAsyncWebServer.h`) answer from callbacks that the runtime runs between statements. No answer within 5 s → the phone
  browser shows a timeout page explaining "your sketch never called server.handleClient()" when that is the cause.
- **WebSocket**: `WebSocketsServer.h` (port 81, `loop()` required) and `AsyncWebSocket` (on the async server); text and binary.
- **TCP**: `WiFiServer`/`WiFiClient` (phone TCP terminal), **UDP**: `WiFiUDP` (phone UDP sender/listener), **mDNS**:
  `ESPmDNS.h`/`ESP8266mDNS.h` (`http://robot.local`).
- **Bluetooth Classic SPP**: devices advertise a name; the phone pairs (PIN when the device has one) and opens a serial link;
  bytes both ways with ~15 ms latency; connect/disconnect events reach `SerialBT.hasClient()` / `register_callback`.
- **BLE**: GATT servers built by the ESP32 BLE Arduino API (services, characteristics with READ/WRITE/WRITE_NR/NOTIFY/INDICATE,
  BLE2902, server and characteristic callbacks, advertising with names/UUIDs, MTU 23 → 20-byte writes unless the phone
  negotiates more), plus the HM-10's FFE0/FFE1 and the Nordic UART Service UUIDs recognised as "UART" by the phone.
- **ESP‑NOW**: frames of ≤ 250 bytes between ESP boards by MAC address; send callback reports success only when the peer exists,
  is powered and is on the same channel; receive callback with the real signatures of core 2.x and 3.x.
- Everything is deterministic and timed in simulated time; the inspector shows each board's radio state (IP, SSID, RSSI,
  connected phone, BLE connections) and the sim events log connects/disconnects.

## Libraries (R-wireless owns these files in `libs/`, replacing phase-1 stubs)
`WiFi.h` (ESP32/C3 and Pico W flavours), `ESP8266WiFi.h`, `WiFiClient.h`, `WiFiServer.h`, `WiFiUdp.h`, `WebServer.h`,
`ESP8266WebServer.h`, `ESPAsyncWebServer.h` (+ `AsyncTCP.h`/`ESPAsyncTCP.h` as no-op includes), `WebSocketsServer.h`,
`ESPmDNS.h`, `ESP8266mDNS.h`, `HTTPClient.h` (to other simulated boards only; the internet is not simulated — say so),
`BluetoothSerial.h`, `BLEDevice.h`, `BLEServer.h`, `BLEUtils.h`, `BLE2902.h`, `esp_now.h`, `espnow.h` (ESP8266), `ArduinoJson.h`
(v6/v7 subset: JsonDocument/StaticJsonDocument/DynamicJsonDocument, deserializeJson, serializeJson, doc["key"] access and
assignment, `.as<T>()`, `| default`) because nearly every phone-control sketch uses it.

## Language additions (R-lang-ext)
Needed by real wireless sketches: lambdas (`[](AsyncWebServerRequest *request) { … }`, captures `[&]`/`[=]`/`[x]`), raw string
literals (`R"rawliteral(…)rawliteral"`) for HTML pages, classes deriving from library callback classes with `virtual`/`override`
methods (`class MyCallbacks : public BLECharacteristicCallbacks { void onWrite(BLECharacteristic *c) override { … } };`),
`new`/`delete`, `->` on object pointers, `std::string` (BLE `getValue()`), function pointers as callbacks
(`esp_now_register_recv_cb(OnDataRecv)`), `(uint8_t *)&myStruct` + `sizeof(myStruct)` + `memcpy(&myStruct, data, len)` with
real struct layout and alignment for the target (so ESP‑NOW structs round-trip exactly), `const char*` ↔ `String` conversions,
templates in `doc["x"].as<int>()`.

## Phone ↔ radio API (R-wireless implements in `sim/net/`, R-phone consumes) — `sim.net`
Everything below runs in simulated time: promises resolve while the simulation is running (when it is paused they wait,
and the phone shows "Simulation paused — press Run"). Names and shapes are fixed; R-wireless may add fields.
```js
sim.net.on('change', fn) → off                 // anything the phone lists changed (networks, devices, connections)
sim.net.phone.wifi.scan() → [{ ssid, rssi, secure, kind: 'router' | 'softap', dev? }]
sim.net.phone.wifi.join(ssid, password) → Promise<{ ok, ip?, error? }>   // error in plain words ("Wrong password")
sim.net.phone.wifi.leave(); sim.net.phone.wifi.status → { ssid, ip, connected }
sim.net.phone.bt.scan() → [{ id, name, kind: 'classic' | 'ble', rssi, services?: [uuid], needsPin, paired, connected }]
sim.net.phone.bt.pair(id, pin?) → Promise<{ ok, error? }>; sim.net.phone.bt.unpair(id)
sim.net.phone.bt.connect(id) → Promise<link>                 // Classic SPP, or BLE UART (HM-10 FFE1, Nordic UART) as a byte link
sim.net.phone.ble.connect(id) → Promise<gatt>                // gatt: { services: [{ uuid, name, characteristics: [{ uuid, name,
                                                             //   props: ['read','write','writeNoResponse','notify','indicate'],
                                                             //   read() → Promise<Uint8Array>, write(bytes, withResponse = true) → Promise,
                                                             //   subscribe(fn(bytes)) → off }] }], mtu, close(), onClose(fn) }
sim.net.phone.http(req: { method, url, headers?, body? }) → Promise<{ status, headers, body: string | Uint8Array, type, error? }>
sim.net.phone.ws(url) → Promise<socket>                      // socket: { send(textOrBytes), onMessage(fn), onClose(fn), close() }
sim.net.phone.tcp(host, port) → Promise<link>; sim.net.phone.udp.send(host, port, data); sim.net.phone.udp.listen(port, fn) → off
// link: { id, kind: 'spp' | 'ble-uart' | 'tcp', name, send(textOrBytes), onData(fn(bytes)) → off, onClose(fn) → off, close() }
sim.net.boards → [{ dev, mac, wifi: { mode, ssid, ip, rssi, status }, bt: { name, connected }, ble: { name, advertising, connections } }]   // inspector
```
The old `sim.phone` text hub (phase 1) becomes a thin adapter over the phone's active Classic/BLE-UART link so existing code
keeps working. A headless test phone uses exactly this API in `tests/robotics-wireless.test.mjs`.

### Additions since phase 2 (fields and calls the phone UI relies on)
```js
// server-sent events (a page's EventSource, AsyncEventSource on the board)
sim.net.phone.sse(url, { lastEventId = '' }) → Promise<stream>
//   stream: { url, open, onEvent(fn({ event, data, id, retry })) → off, onClose(fn(why)) → off, close() }
//   The text is parsed with the real event-stream rules (retry:, id:, event:, data:, comments, CRLF): `event` is
//   'message' when the board named none, `data` joins the data lines with '\n', `id` is the last id seen (or null),
//   `retry` the last retry: value (or null). A message with only a retry: line gives { event: null, data: null, id: null, retry }.
//   A reconnecting page passes the id of the last event it got (its Last-Event-ID header). Rejects with an Error whose
//   `fatal` is true when the board answers but serves no event stream at that path (a browser gives up); otherwise
//   (network error, board restarting) a browser waits `retry` ms and tries again.
// links: what the board sent while the link was opening is held (up to 256 chunks) and replayed, in order, to the
// first onData listener
link.tapData(fn(bytes)) → off            // SPP and BLE-UART links: see data as it arrives without taking it from the
                                          // link (the phase-1 sim.phone adapter uses it)
link.dev, link.label                      // the part on the bench behind the link (device id, its label), on SPP, BLE-UART
socket.dev, socket.label, gatt.dev,       //   and TCP links, on WebSockets and on GATT connections: drop messages name the
gatt.label                                //   board, not its address
sim.net.phone.bt.scan()                   // each entry also has dev, label and inRange; a paired Classic device that is off or
                                          // out of range is still listed: { paired: true, inRange: false, rssi: null }
sim.net.phone.wifi.scan()                 // each entry also has `channel`
link.onClose(fn(why)), socket.onClose(fn(why)), gatt.onClose(fn(why)), stream.onClose(fn(why))
//   why (the main reasons):
//     'reset'                  the board restarted: Reset, a new upload, a brownout
//     'restart'                the sketch started its Bluetooth or BLE device again (begin() / init() called again)
//     'power'                  an HC-05 / HC-06 / HM-10 module lost its supply (or was set up again)
//     'load'                   another design was opened, or the whole simulation started again
//     'removed'                the board left the bench
//     'the board disconnected' Bluetooth / BLE: its sketch dropped the link (SerialBT.disconnect(), pServer->disconnect())
//     'closed by the board'    TCP, WebSocket or event stream: its sketch closed it (client.stop(), client->close(),
//                              webSocket.disconnect(), events.close())
//     'you disconnected' / 'closed by the phone'   the phone closed it
//   A link ended by 'load' or 'removed' tells the phone at once, even with the simulation stopped; the others arrive
//   after the network's delay. A listener added after the link closed still hears why, right after that call.
sim.net.phone.wifi.status → { ssid, ip, connected, connecting, joining, network, dev, rssi }
//   joining: the network it is joining now ('' otherwise); network: 'router' | 'softap' | null; dev: the board whose
//   hotspot it is on (or null); rssi: dBm while connected (or null)
```
- **ESP‑NOW** (`sim/net/espnow.js`, used by `libs/espnow.js`): `net.espnow.init(port, { onRecv(srcMac, bytes, info), onSent(dstMac, ok, why) })`.
  For a unicast frame that was not acknowledged, `why` is the reason at the moment the frame went out: `'nomac'` (no
  board has that MAC), `'self'` (the board's own MAC), `'off'` (the receiver is not running), `'radio'` (its Wi‑Fi is off)
  or `'channel'` (different Wi‑Fi channels). It is null when the frame was acknowledged (and for broadcasts, which always
  report success). The library explains a wrong address (`'nomac'`, `'self'`) in the event log at once. For the other
  reasons it waits 1 s: if a later frame to that MAC got through meanwhile, it logs an info note (the receiver was only
  starting up); otherwise it explains the receiver's state at that time. Each receiver and kind of problem is explained once.
- **Libraries added**:
  - `DNSServer.h` (`DNSServer`, `DNSReplyCode`; ESP32, ESP32-C3, ESP8266 and Pico W) for captive portals.
    `dnsServer.start(53, "*", WiFi.softAPIP())` makes every name a device on the board's own hotspot looks up lead to the
    board; `start(53, "robot.lan", ip)` answers only that name and the names under it. Devices on LabNet ask the router,
    which knows no names. A port other than 53, no IP, or no hotspot yet gets a hint in the events list. `stop()` ends it.
    `processNextRequest()`, `setErrorReplyCode()` and `setTTL()` are accepted and have nothing to do: answers come by
    themselves, like the ESP32 core 3.x DNSServer.
  - `AsyncEventSource` / `AsyncEventSourceClient` on `ESPAsyncWebServer.h` are real classes:
    `AsyncEventSource events("/events"); server.addHandler(&events);`, `events.onConnect(fn(client))`,
    `events.send(message, event, id, reconnect)` (written in the real event-stream format), `events.count()`,
    `events.close()`; `client->send(...)`, `client->lastId()` (the Last-Event-ID of a reconnecting page),
    `client->connected()`, `client->close()` (the phone's stream ends with 'closed by the board').
  - `BLECharacteristic::getValue()` returns a `BLEValue`: it converts to both a `String` (ESP32 core 3.x) and a
    `std::string` (core 2.x, most tutorials), so `String v = c->getValue();` and `std::string v = c->getValue();` both
    work. It prints as text and has the methods both share: `c_str()`, `length()`, `size()`, `empty()`, `isEmpty()`,
    `[i]`, `toInt()`, `toFloat()`, `indexOf()`, `substring()`, `equals()`. Turning it into a number directly gives a hint
    to keep it in a String first.
- **Char and byte arrays**: library calls listed in `lang/libinfo.js` BUFFER_ARGS (`udp.read(buf, len)`,
  `client.read(buf, len)`, `readBytes`, `readBytesUntil`, `serializeJson(doc, buf)`, …) write straight into the sketch's
  `char[]` / `uint8_t[]` and return the count, like the real libraries.

### What the phone remembers, and joining Wi‑Fi by itself (`sim/net/phone.js`, `app/phone/wifi.js`)
Like a real phone, the simulated phone remembers the Wi‑Fi networks it joined (with their passwords), the network it
was on last, and the Bluetooth devices it paired with. This belongs to the phone, not to a design: it stays when
another design is opened.
```js
sim.net.phone.memory() → { known: { ssid: password }, lastWifi, paired: { address: { name, pin, dev, label } } }
//   plain objects: what the lab saves in project.phone.settings
sim.net.phone.restore(saved) → true when something was added
//   saved: savedMemory(project) (Maps, see below). Adds only what the phone does not know yet: a known network or a
//   paired device it already has keeps its own entry, and lastWifi is taken only when the phone has none.
sim.net.phone.wifi.forget(ssid)          // drop the password and the auto-join to it; leaves it if the phone is on it
sim.net.phone.wifi.known                 // { ssid: password } (a copy)
sim.net.phone.wifi.lastWifi              // the network it was on last, or null
sim.net.on('phone-wifi', fn({ ssid, ip, auto }))   // after every successful join; auto: the phone joined by itself
savedMemory(project) → { known: Map, lastWifi, paired: Map }    // export of sim/net/phone.js
//   Reads project.phone.settings and keeps only what is well formed: at most 20 networks (SSID up to 32 characters,
//   password up to 64) and 20 devices (addresses like 'AA:BB:CC:DD:EE:FF', a name up to 64 characters); lastWifi only
//   when it is one of the known networks. A hand-edited project never breaks the phone.
```
- **Auto-join rules.** The phone tries every 0.25 s of simulated time, and only while the simulation runs
  (`phone._tick(t)` is called from `net.step(t)`). When it is on no network: the last network comes first, as soon as
  it is in range. Another known network in range (the strongest) is joined only after the phone has been off the last
  one for 5 s (at once when there is no last network, or it refused the phone), so a board's hotspot that restarts, or
  is still starting up, gets the phone back. Disconnecting by hand
  (`phone.wifi.leave()`) stops auto-join until the next join by hand. A network that refused the phone (wrong password,
  full) is not tried again until it is joined by hand. A successful join moves the network to the newest place in the
  list (the oldest is dropped past 20).
- **Saving.** `net.reset()` (a design is opened) keeps the phone's memory and calls
  `restore(savedMemory(project))`, so a saved design (or the page after a reload) gives the phone back what it saved.
  `app/phone/wifi.js`: `rememberPhone(net, robo)` writes `memory()` into the project through `robo.setPhoneConfig`
  when it differs; `watchPhoneMemory(robo)` keeps it saved for the life of the page (`app/phone/Phone.jsx` starts it
  when that module loads, whether the phone is shown or not); `joinWifi(net, robo, ssid, password)`, `leaveWifi(net)`,
  `forgetWifi(net, robo, ssid)` and `wifiSummary(status)` ("LabNet", "Joining LabNet…", "Wi‑Fi not connected") are
  what Settings uses. `app/controller.js` `carryPhoneMemory(from, to)` keeps the memory when another design is
  loaded (the phone's entries win; the design adds what the phone does not know). `project.phone` does not count as a
  change to the design. The saved passwords are those typed for the simulated networks.

### The phone's link hub (`app/phone/hub.js`, framework-free)
`hubFor(net, clock)` → the one `PhoneHub` of a radio world (Terminal, Controller, Sliders and Tilt share its link):
`connectBt(dev)`, `connectTcp(host, port)`, `connectWs(url)`, `useUdp(host, port, listenPort)`, `useGatt(gatt, { name, write, notify })`,
`send(data)`, `disconnect()`, `reconnect()`, `link`, `busy`, `error`, `label`, `log` (a TermLog). On TCP, WebSocket, SPP
and BLE-UART links `link.dev` is the part's device id and `link.board` its label on the bench (when that differs from
the link's name). After the robot drops a link:
- `error` says why in plain words. `dropReason(name, why)` turns the radio world's reason into text: 'reset' /
  'restart' ("RC-Car restarted (Reset, a new upload or a power dip). Tap Reconnect once its sketch is running again."),
  'power' ("… lost its power. Check its supply wires, then tap Reconnect."), 'load' ("The simulation started again. …"),
  'removed' ("RC-Car was removed from the bench."); any other reason gives its third argument (default
  "RC-Car closed the connection."). `name` is the board's label when the link knows it, so a TCP link or WebSocket
  names the board, not its address.
- `reconnect()` opens the dropped link again (same device or address); `reconnectTo` names that link, or is null:
  nothing was dropped, the user disconnected, or the board behind it is no longer on the bench. Then `gone` is true
  and `problem` says so with `goneText(name)`: "RC-Car isn’t on the bench any more. Tap Connect to pick another
  device." The link bar shows `problem` (the gone text, or else `error`) and offers Connect instead of a Reconnect that
  cannot work. The same device id on another kind of board counts as gone.
- `startMode(modes, last, devices, wifi)` picks the link type a Connect sheet opens on: the last one used, unless it has
  nothing in range and another type the app supports has (`devices` is `phone.bt.scan()`, `wifi` whether the phone is
  on Wi‑Fi).
- `slidersHint({ linked, fresh })` (`app/phone/controls.js`) is the line under the sliders: a slider app cannot read
  where the robot is, so right after connecting it asks the user to tap Send all.

### The phone's Browser and pages that outlive their board
A page keeps running after its board is gone (another design was opened, the board was removed), like on a real phone,
and its script may keep reconnecting. The page bridge (`app/phone/bridge.js`):
```js
createFrameBridge({ phone, url, post, navigate, log, title, alert, size, gone, onGone }) → { handle(msg), dispose(), stopped }
GONE_TRIES = 3                // failed requests of a page whose board is gone before the phone stops the page
GONE_ERROR = 'This page’s board isn’t on the bench any more.'
EXPAND_EVENT = 'robotics-phone-expand'
pageNeedsRoom({ h, vh })      // true when a page h px tall needs more than the vh px it is shown in (8 px of slack)
```
- The bridge counts requests that fail while `gone()` says the page's board is not on the bench; anything that works
  starts the count again, and a board that is only restarting does not count. After `GONE_TRIES` it stops: `onGone()`
  runs once, open sockets close, `stopped` turns true, and every later request of the page fails at once with
  `GONE_ERROR` without touching the network (an EventSource is told not to retry). The Browser then shows "This
  page’s board isn’t on the bench any more" with the way back (the start page lists the boards on the network now).
- **Room for tall pages.** The page script (`shim.js`) posts `{ t: 'size', h, vh }` when it loads and whenever its height
  or the frame's height changes; the bridge passes it to `size({ h, vh })`. On a phone the lab shows the phone in a
  bottom sheet. A page taller than the screen (the web car's joystick below the fold in a half-open sheet) asks the lab
  to open the sheet fully, and the Browser gives the room back when the app closes or goes to the background, or shows
  a page that fits (`app/phone/apps/room.js` `pageRoom(ask)`). The request is the window event
  `new CustomEvent('robotics-phone-expand', { detail: { snap: 'full' | 'half' } })`. `RoboticsApp` listens and calls
  `ui.requestSheet('phone', snap)`, which ignores it when the phone sheet is not open, when the user already has it
  full, and after the user moved the sheet by hand during the request ('half' then ends the request without moving it).

The phone keeps open apps in the page in the home screen's order (`stackOrder(opened)` in `app/phone/config.js`), not
most recent last: moving an app's element would reload the Browser's page each time you came back to it.

On a phone the lab shows the phone in a bottom sheet (peek, half, full). `phone.css` names the screen a size container
(`phone`) and slims it from 600 px of height down: the pad or tilt level moves beside its buttons and sliders, bars get
thinner, and the "Sent …" read-out goes below 340 px, so every control stays on screen down to about 300 px.

## Phase-2 ownership
- R-wireless: `sim/net/*`, the minimal hooks in `sim/RoboticsSim.js`, `sim/hal.js`, `sim/boards.js` (radio state, Pico W board,
  radio current draw), device models for `hc05`, `hc06`, `hm10` in `sim/devices/`, the wireless libraries in `libs/` (it replaces
  the phase-1 WiFi/BluetoothSerial code in `libs/comms.js`), `app/examples/wireless.js` (WIRELESS_EXAMPLES) and
  `app/missions-wireless.js` (WIRELESS_MISSIONS), `tests/robotics-wireless.test.mjs`.
- R-phone: `app/phone/*` (export `Phone` from `app/phone/index.js`).
- R-lang-ext: `lang/*` (the language additions above).
- R-models-ext: 3D views and pinout drawings for `picow`, `hc06`, `hm10`.

## The phone (R-phone) — `app/phone/`
A virtual smartphone docked beside the bench (or full screen on small screens). Original look — our own OS styling, no real
brand. Status bar shows Wi‑Fi network, Bluetooth, battery. Apps:
1. **Settings** — Wi‑Fi: list networks (LabNet and soft APs, lock icons, signal bars), join with password, shows IP;
   Bluetooth: scan, pair (PIN prompt), connect/disconnect, paired list.
2. **Terminal** — Bluetooth Classic, BLE UART (HM-10 / Nordic UART / any writable+notify characteristic) or TCP/UDP: send text
   with line-ending choice, macro buttons (editable), received text with timestamps, hex view.
3. **Controller** — a gamepad: D-pad, analog joystick, 6 buttons, configurable messages. Presets: "RC car" (F/B/L/R/G/I/H/J/S
   chars on press, S on release — the convention most Bluetooth RC-car tutorials use), "Joystick" (`X:<-100..100>,Y:<…>\n` at
   20 Hz), custom. Sends over the active Bluetooth/BLE/TCP/WebSocket link.
4. **Sliders** — up to 6 labelled sliders for arms and pan-tilts, sending `<label><value>\n` (e.g. `B90`, `S45`) or JSON
   `{"b":90}` on change, ranges editable, presets for arm_4dof and arm_6dof.
5. **Browser** — address bar (IP or `name.local`), back/reload; renders pages served by the sketch inside a sandboxed iframe
   (`sandbox="allow-scripts allow-forms"`, no same-origin) with a shim that routes links, forms, `fetch`, `XMLHttpRequest`,
   `EventSource` and `WebSocket` to the simulated board via postMessage. Untrusted page content never touches the app.
6. **BLE Explorer** — scan list with names, RSSI and services; connect; browse services/characteristics; read, write (text/hex/
   uint8), subscribe to notifications with a live log.
7. **Tilt** — steer by tilting the phone (drag the phone frame or use sliders for pitch/roll), sending values like Controller.
Phone apps and their settings are saved in the project (`project.phone`).

## Examples and missions to add (with the app's examples engineer's format)
Wi‑Fi web-controlled car (ESP32 + TB6612 + car_2wd, async server + WebSocket joystick page), Bluetooth RC car (Uno + HC-05 +
L298N, Controller "RC car" preset), BLE robotic arm (ESP32 + PCA9685 + arm_4dof, Sliders over BLE), ESP32-C3 BLE servo
(Nordic UART), ESP‑NOW remote (ESP32 + joystick → ESP32 car), ESP8266 web relay switch, Pico W Wi‑Fi LED dashboard.
Missions: "Drive the car from your phone", "Make a web dashboard showing the distance sensor", "Control the arm over BLE",
"Pair two ESP32s with ESP‑NOW". Each example and mission solution is tested headless, including the phone side (a test phone
client in `sim/net/` drives HTTP/WS/BT/BLE exactly like the phone UI).
