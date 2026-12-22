import{c as e}from"./index-40JsjYJS.js";import{n as t}from"./manifest-0y1qel4U.js";import{a as n,i as r,n as i,r as a,t as o}from"./build-BOPvHuQH.js";import{t as s}from"./examples-BWPYoG5M.js";var c={"robo-01":{learn:`Which leg of an LED is which, and Ohm's law for the series resistor: (5 V − 2 V) ÷ 15 mA ≈ 200 Ω → 220 Ω.`,connect:[[`Resistor, then LED anode`,`D13`]],hints:{2:`Current flows only one way through an LED. If it stays dark, turn it round: long leg towards D13, short leg towards GND.`}},"robo-02":{connect:[[`Button`,`D2`],[`LED (already wired)`,`D8`]],hints:{1:`No resistor is needed at the button: the sketch switches on the pull-up inside the Uno, so D2 reads HIGH until the button joins it to GND.`}},"robo-03":{learn:`Servo power, and why the servo's supply and the Uno must share a ground.`,connect:[[`Servo signal (orange)`,`D9`]],hints:{2:`The signal is measured against ground: without a wire between the adapter's − and the Uno's GND the servo cannot read it.`,3:null}},"robo-04":{brief:`The servo is already powered from its own supply. Wire the potentiometer so the servo follows the knob.`,learn:`A potentiometer as a voltage divider, and why the knob may share the Uno's 5 V while the servo may not.`,connect:[[`Knob wiper (middle leg)`,`A0`],[`Servo signal (already wired)`,`D9`]],hints:{1:`If the servo turns the wrong way, swap the knob's two outer legs.`}},"robo-05":{connect:[[`Driver ENA (jumper off)`,`D5`],[`Driver IN1`,`D7`],[`Driver IN2`,`D8`]],hints:{2:`If the motor turns the wrong way first, swap its two leads on OUT1 and OUT2.`,3:null}},"robo-06":{},"robo-07":{connect:[[`OLED SDA`,`GPIO8`],[`OLED SCL`,`GPIO9`]],hints:{1:`SDA → GPIO8 and SCL → GPIO9. If the screen stays dark, check that these two are not swapped.`,2:null,3:null}},"robo-08":{brief:`Add the MPU6050 to make a tilt meter: at rest it measures gravity, and the direction of gravity tells how far it leans.`,learn:`Several I2C devices sharing one bus, and what an accelerometer measures at rest.`,connect:[[`MPU6050 SDA`,`GPIO6`],[`MPU6050 SCL`,`GPIO7`],[`OLED SDA, SCL (already wired)`,`GPIO6, GPIO7`]],hints:{1:`I2C is a shared bus: the sensor and the OLED sit on the same two wires, each with its own address.`,2:null,3:`Select the MPU6050 and tilt it in the Inspector: Acceleration X 0.5 g first, then a second angle, for example X −0.5 g.`,4:`For three stars keep the OLED connected: it shows the angle too.`}},"robo-09":{connect:[[`Joint signals: base, shoulder, elbow, gripper (already wired)`,`D3, D5, D6, D9`],[`Knobs 1–4 (already wired)`,`A0–A3`]]},"robo-10":{connect:[[`Base, shoulder, elbow`,`PCA9685 channels 0, 1, 2`],[`Wrist, roll, gripper`,`PCA9685 channels 3, 4, 5`]]},"robo-11":{needs:[],brief:`The car drives, but it is blind and runs straight into the wall. Wire the ultrasonic sensor on its front so it can turn away in time.`,learn:`How an HC-SR04 measures distance: a 10 µs trigger pulse goes out, and the length of the ECHO pulse is the time the sound took to come back.`,connect:[[`Sensor TRIG`,`D12`],[`Sensor ECHO`,`D11`],[`Motor driver (already wired)`,`D4–D9`]],hints:{1:`If the car never turns away, TRIG and ECHO may be swapped, or the sensor has no 5 V.`,2:null,3:`The car weaves on purpose: the sensor sees only a narrow cone, and weaving sweeps it over the whole width of the car.`}},"robo-12":{needs:[],brief:`The car sits on a black line. Wire the three line sensors under its front so it can steer round the whole track.`,connect:[[`Left sensor`,`GPIO34`],[`Centre sensor`,`GPIO35`],[`Right sensor`,`GPIO4`],[`Motor driver (already wired)`,`GPIO13, 14, 25–27, 32, 33`]],hints:{0:`Line sensors: VCC → 3V3, GND → GND, L → GPIO34, C → GPIO35, R → GPIO4. Over the black line they read HIGH.`,1:`If the car turns away from the line instead of towards it, the left and right sensors are swapped.`,2:`Power the sensors from 3V3, not 5 V: their outputs go straight into the ESP32, which takes 3.3 V at most.`,3:null}},"robo-13":{brief:`The two-wheeled robot has its power wired. Connect its motors, motor driver, tilt sensor and wheel encoders so it can keep itself upright.`,learn:`What a balancing robot needs: a tilt sensor, two motors that both push the right way, and encoders that tell how far it rolled.`,connect:[[`Driver IN1, IN2 (left motor)`,`GPIO25, GPIO26`],[`Driver IN3, IN4 (right motor)`,`GPIO27, GPIO14`],[`Left motor +, −`,`driver OUT1, OUT2`],[`Right motor +, −`,`driver OUT3, OUT4`],[`Tilt sensor SDA, SCL`,`GPIO21, GPIO22`],[`Left encoder A, B`,`GPIO32, GPIO33`],[`Right encoder A, B`,`GPIO18, GPIO19`]],hints:[`The tilt sensor (IMU) and the encoders run from 3V3 and GND, so their signals are safe for the ESP32.`,`Each motor's + goes to the first output of its pair: ML+ → OUT1, ML− → OUT2, MR+ → OUT3, MR− → OUT4. Swapped leads make that wheel drive away from the lean.`,`If the robot pushes back but runs off, an encoder's A and B may be swapped, or it has no 3V3.`,`After a fall, fix the wiring, stand the robot up with the button above the 3D view, then press Reset.`],unwire:e=>[`bot`].includes(e.a.dev)||[`bot`].includes(e.b.dev)||/^drv\.IN\d$/.test(`${e.b.dev}.${e.b.pin}`)||/^drv\.IN\d$/.test(`${e.a.dev}.${e.a.pin}`)},"wl-01":{learn:`Pairing a Bluetooth serial module with a PIN, and why a 5 V Uno needs a voltage divider into a 3.3 V module's RXD.`,connect:[[`Module TXD`,`D10`],[`Module RXD, through the 1 kΩ / 2 kΩ divider`,`D11`],[`Motor driver (already wired)`,`D4–D9`]],hints:{1:`Wire the module's VCC to 5V and GND to GND. Its TXD goes straight to D10.`,2:`D11 gives 5 V, but the module's RXD is a 3.3 V input: D11 → 1 kΩ → RXD, and RXD → 2 kΩ → GND.`,3:null,4:null}},"wl-02":{brief:`Wire the HC‑SR04 to the ESP32. The board joins the lab Wi‑Fi and serves a page that shows the distance live on the phone.`,learn:`Running a 5 V sensor from a 3.3 V board, with a voltage divider that brings its output down to a safe level.`,connect:[[`Sensor TRIG`,`GPIO19`],[`Sensor ECHO, through the 1 kΩ / 2 kΩ divider`,`GPIO18`]],hints:[`The HC‑SR04 needs 5 V: VCC → VIN, GND → GND. TRIG goes straight to GPIO19.`,`Its ECHO is 5 V, too much for the ESP32: ECHO → 1 kΩ → GPIO18, and GPIO18 → 2 kΩ → GND.`,`On the phone: Settings → Wi‑Fi → join LabNet (password robotics123), then open http://sonar.local in the Browser.`,`Move the obstacle with the sensor's slider and watch the page follow.`]},"wl-03":{brief:`Wire the 4‑axis arm, its servo driver and its supply so the arm follows the phone's Sliders over Bluetooth Low Energy.`,learn:`A PCA9685 servo driver: two I2C wires for control, a low-power logic supply, and a separate strong supply for the servos.`,connect:[[`PCA9685 SDA, SCL`,`GPIO21, GPIO22`],[`Base, shoulder`,`PCA9685 channels 0, 1`],[`Elbow, gripper`,`PCA9685 channels 2, 3`]],hints:[`The PCA9685's VCC powers only its chip: 3V3 → VCC and GND → GND.`,`The servos' power is separate: 5 V supply + → V+ (or TV+), − → GND. Never feed them from the ESP32.`,`Each joint's three wires go to one channel: signal → PWMn, red → V+n, brown → GNDn.`,`On the phone: Sliders → "Arm 4 axes" preset, then connect to "RoboArm".`],unwire:()=>!0},"wl-04":{brief:`Two ESP32s, no wires and no router between them: pressing the button on one lights the LED on the other. Wire the button and the LED.`,learn:`ESP‑NOW lets two ESP32s talk directly, without a router. Each board needs only its own part wired to it.`,connect:[[`Button`,`GPIO4 of the sender`],[`220 Ω resistor, then LED anode`,`GPIO16 of the receiver`]],hints:[`Button: one side → GPIO4 of the sender, the other side → GND of the same board. The sketch uses the pull-up inside the ESP32.`,`LED: GPIO16 of the receiver → 220 Ω → long leg (anode); short leg (cathode) → the receiver's GND.`,`Run, then press and hold the button in the 3D view, or tick "Pressed" in the Inspector.`],unwire:()=>!0}},l=`The finished sketch is already on the board: you only connect the hardware.`;function u(e){let{hints:t={},unwire:n=null,connect:r=[],...i}=c[e.id]||{},a=structuredClone(e.starter),o=a.code;a.code=structuredClone(e.solution.code),e.solution.tabs&&(a.tabs=structuredClone(e.solution.tabs)),n&&(a.wires=a.wires.filter(e=>!n(e)).map((e,t)=>({...e,id:`w`+(t+1)})));let s=Array.isArray(t)?t:e.hints.map((e,n)=>n in t?t[n]:e).filter(Boolean);return{...e,...i,hints:s,starter:a,connect:r,replacedCode:o,ready:l}}var d=e({MISSIONS:()=>$,sampleEveryStep:()=>k}),f=e=>structuredClone(s.find(t=>t.id===e).project),p=(e,...t)=>(e?.devices||[]).filter(e=>t.includes(e.type)),m=e=>(e?.devices||[]).filter(e=>t[e.type]?.mcu),h=[`servo_sg90`,`servo_mg90s`,`servo_mg996r`,`servo_ds3218`],g=[`motor_tt`,`motor_n20`,`motor_n20_enc`,`motor_130`],_=[`l298n`,`tb6612fng`,`drv8833`,`l9110s`],v=[`esp32`,`esp32c3`,`esp8266`],y=e=>`${Math.round(e*1e3)} mA`,b=e=>e*180/Math.PI,x=`void setup() {
  // put your setup code here, to run once:

}

void loop() {
  // put your main code here, to run repeatedly:

}
`;function S(e,t){let n=new Set(t);e.devices=e.devices.filter(e=>n.has(e.id)),e.wires=e.wires.filter(e=>n.has(e.a.dev)&&n.has(e.b.dev)).map((e,t)=>({...e,id:`w`+(t+1)}));for(let t of Object.keys(e.code))n.has(t)||delete e.code[t];for(let t of Object.keys(e.env))n.has(t)||delete e.env[t];return e}function C(e,t){let n=new Set(t);return e.wires=e.wires.filter(e=>!n.has(`${e.a.dev}.${e.a.pin}`)&&!n.has(`${e.b.dev}.${e.b.pin}`)).map((e,t)=>({...e,id:`w`+(t+1)})),e}var w=new WeakMap;function T(e,t,n){let r=w.get(e);r||(w.set(e,r={attempt:0,damage:new Set}),e.on?.(`reset`,()=>{r.attempt++,r.resetAt=e.time}),e.on?.(`damage`,e=>r.damage.add(E(e.dev,e.msg))));let i=e.time||0,a=r[t];return(!a||i<a.lastT||a.attempt!==r.attempt)&&(a=r[t]={...n(),lastT:i,since:i,from:Math.min(i,r.resetAt??0),attempt:r.attempt,prj:a?.prj??null}),a.lastT=i,a}var E=(e,t)=>`${e}|${String(t).replace(/\d+(\.\d+)?/g,`#`)}`;function D(e,t,n){let r={prj:e.prj,lastT:e.lastT,attempt:e.attempt,checkT:e.checkT,sig:e.sig};for(let t of Object.keys(e))delete e[t];Object.assign(e,t(),r,{since:n,from:n})}var O=new WeakMap,ee=3;function k(e,t){if(typeof e.on!=`function`)return;let n=O.get(e);n||O.set(e,n={fn:null,off:null,checkT:0}),n.fn=t,n.checkT=e.time||0,t&&!n.off&&(n.off=e.on(`step`,({t})=>{if(t<n.checkT&&(n.checkT=t),!n.fn||t-n.checkT>ee)n.off(),n.off=null;else try{n.fn(e)}catch{n.fn=null}}))}var A=(e,t,n,r=2)=>({pass:e,progress:e?1:Math.max(0,Math.min(.95,t)),notes:n,stars:e?Math.max(1,Math.min(3,r)):0});function j({fresh:e=()=>({}),sample:t=null,evaluate:n,...r}){return{...r,check(i,a){if(!i||!a)return A(!1,0,[`Start the mission to load its parts.`]);let o=T(i,r.id,e),s=re(a);o.sig!==void 0&&o.sig!==s&&D(o,e,i.time||0),o.sig=s,o.prj=a,o.dt=o.checkT===void 0?0:Math.max(0,i.time-o.checkT),o.checkT=i.time,k(i,t?n=>{let i=T(n,r.id,e);i.prj&&t(n,i,()=>D(i,e,n.time))}:null),t&&t(i,o,()=>D(o,e,i.time));let c=te(i,a);if(!c.length&&(i.time||0)<.25)return A(!1,0,[]);if(c.length)return A(!1,.1,c);let l=n(i,a,o),u=ne(i,o);return u.length?A(!1,Math.min(l.progress,.3),[...new Set([...u,...l.pass?[]:l.notes])].slice(0,4)):l}}}function te(e,t){let n=[];for(let r of m(t)){let t=e.devices.get(r.id)?.mcu?.compiled;t&&!t.ok&&n.push(`The sketch for ${r.label} does not compile: ${t.errors?.[0]?.msg||`see the Output panel`}.`)}return n}function ne(e,t){let n=w.get(e)?.damage||new Set,r=e=>!!e?.status?.damaged||!!e?.state?.deadPins?.length,i=(e.events||[]).filter(i=>i.level===`error`&&i.t>=t.since&&!(n.has(E(i.dev,i.msg))&&!r(e.devices.get(i.dev)))).map(e=>`${e.msg}${e.fix?` `+e.fix:``}`),a=[...e.devices.values()].filter(e=>e.status?.damaged);for(let e of a)i.some(t=>t.startsWith(e.status.damaged))||i.push(`${e.label} is damaged: ${e.status.damaged}`);return a.length&&i.push(`Fix the cause, then replace the damaged part (select it → "Replace with a new one") and run again.`),[...new Set(i)]}var re=e=>JSON.stringify([(e.devices||[]).map(e=>[e.id,e.type,e.props,e.mount?.pins??null]),(e.wires||[]).map(e=>[e.a.dev,e.a.pin,e.b.dev,e.b.pin])]),M=(e,t,n,r=null)=>(e.events||[]).filter(e=>e.level===`warn`&&e.t>=t.since&&n.test(e.msg)&&(!r||r.includes(e.dev)));function N(e,n,r,i){let a=e.netOf(r,i);if(!a)return null;for(let e of a.pins){let r=n.devices.find(t=>t.id===e.dev);if(r&&t[r.type]?.mcu&&t[r.type].pinMap[e.pin]?.kind===`pwr`)return{board:r,pin:e.pin}}return null}var P=(e,t)=>`${e} take${/s$/.test(e)?``:`s`} power from the ${t.board.label}'s ${t.pin} pin. A servo pulls 0.5–2.5 A when it starts or strains: the board's supply dips and it resets (brownout), and the USB port or the board's regulator can be damaged. Give the servos their own 5–6 V supply (a 5 V adapter, a UBEC or a 4×AA pack) and connect its − to the board's GND.`;function F(e,n=null){let r=[],i=(e,t)=>n?.devices?.get(e)?.label||t;for(let n of e.devices){h.includes(n.type)&&r.push({id:n.id,label:i(n.id,n.label),sig:[n.id,`SIG`],vcc:[n.id,`VCC`],gnd:[n.id,`GND`],joint:null});let e=t[n.type]?.kit&&typeof t[n.type].subs==`function`?t[n.type].subs({...t[n.type].props,...n.props}):[];for(let t of e){if(!h.includes(t.type)||!t.map?.SIG)continue;let e=`${n.id}/${t.key}`;r.push({id:e,label:i(e,`${n.label} ${t.key.toLowerCase()}`),sig:[n.id,t.map.SIG],vcc:[n.id,t.map.VCC],gnd:[n.id,t.map.GND],joint:t.key})}}return r}var I=e=>String(e||``).replace(/\/\*[\s\S]*?\*\//g,``).replace(/\/\/.*$/gm,``),L=e=>t[e].pins.find(e=>e.kind===`gnd`)?.id,R=(e,t,n)=>{let r=L(e.devices.get(t)?.type||``),i=L(e.devices.get(n)?.type||``);return!!r&&!!i&&e.connected({dev:t,pin:r},{dev:n,pin:i})},ie=f(`blink`),ae=j({id:`robo-01`,title:`Blink an LED with the right resistor`,level:`starter`,brief:`Make an LED blink: one second on, one second off. An LED has almost no resistance of its own, so it needs a resistor in series or it burns out.`,learn:`Which leg of an LED is which, Ohm's law for the series resistor ((5 V − 2 V) ÷ 15 mA ≈ 200 Ω → 220 Ω), pinMode, digitalWrite and delay.`,needs:[{type:`led`,n:1,note:`any colour`},{type:`resistor`,n:1,note:`220 Ω (anything from 220 Ω to 1 kΩ works)`}],goal:`The LED blinks and its current stays below 20 mA.`,hints:[`Plug the resistor and the LED into the breadboard so they are in series: pin → resistor → LED long leg (anode); LED short leg (cathode) → GND.`,`Use a wire from D13 to the resistor's free end and another from the LED's cathode row to a GND pin.`,`In setup(): pinMode(13, OUTPUT); in loop(): digitalWrite(13, HIGH); delay(1000); digitalWrite(13, LOW); delay(1000);`,`For three stars choose a resistor that gives 5–15 mA (220–560 Ω from a 5 V pin).`],starter:(()=>{let e=S(f(`blink`),[`uno`,`bb`]);return e.name=`Blink (start)`,e.code={uno:x},e})(),solution:ie,fresh:()=>({leds:{}}),sample(e,t){for(let n of p(t.prj,`led`)){let r=e.devices.get(n.id);if(!r)continue;let i=t.leds[n.id]||={last:null,flips:0,seenOn:!1,seenOff:!1,maxI:0,onI:0},a=!!r.state.on;i.last!==null&&a!==i.last&&i.flips++,i.last=a,a?(i.seenOn=!0,i.maxI=Math.max(i.maxI,r.state.i||0),i.onI=r.state.i||0):i.seenOff=!0}},evaluate(e,t,n){let r=p(t,`led`);if(!m(t).length)return A(!1,0,[`Add a board (an Arduino Uno) to the bench.`]);if(!r.length)return A(!1,.05,[`Add an LED and a 220 Ω resistor from the parts list and plug them into the breadboard.`]);let i=r.map(e=>({d:e,r:n.leds[e.id]})).filter(e=>e.r).sort((e,t)=>t.r.flips-e.r.flips)[0]?.r;if(!i||!i.seenOn)return A(!1,.25,[`The LED has not lit yet. The long leg (anode) goes towards the pin through the resistor, the short leg (cathode) to GND, and the sketch needs pinMode(pin, OUTPUT).`]);if(i.maxI>.022)return A(!1,.4,[`The LED carries ${y(i.maxI)}: more than the 20 mA it is made for, so it will burn out early. Use a bigger resistor: (5 V − 2 V) ÷ 0.015 A ≈ 200 Ω, so 220 Ω.`]);if(!i.seenOff)return A(!1,.5,[`The LED is on all the time. In loop(), switch it on, wait, switch it off and wait again: digitalWrite(pin, HIGH); delay(1000); digitalWrite(pin, LOW); delay(1000);`]);if(i.flips<3)return A(!1,.6+i.flips*.1,[`The LED switches: let it blink a few more times…`]);let a=i.maxI>=.005&&i.maxI<=.016;return A(!0,1,[a?`It blinks at ${y(i.maxI)}: bright and safe for years.`:`It blinks at ${y(i.maxI)}. For the third star pick a resistor that gives 5–15 mA (220–560 Ω from a 5 V pin).`],a?3:2)}}),oe=`/*
  Button with INPUT_PULLUP
  ------------------------
  The button joins D2 to GND while it is pressed. INPUT_PULLUP switches
  on a resistor inside the Uno (about 35 kOhm) that pulls D2 up to 5 V
  while the button is released, so the pin never "floats":
     released -> HIGH        pressed -> LOW   (the logic is reversed!)
  The LED on D8 lights while the button is held.
*/
const int BUTTON_PIN = 2;
const int LED_PIN = 8;

bool wasPressed = false;

void setup() {
  Serial.begin(9600);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  pinMode(LED_PIN, OUTPUT);
}

void loop() {
  bool pressed = digitalRead(BUTTON_PIN) == LOW;
  digitalWrite(LED_PIN, pressed ? HIGH : LOW);
  if (pressed != wasPressed) {             // report changes only
    Serial.println(pressed ? "pressed" : "released");
    wasPressed = pressed;
  }
  delay(10);                               // also rides over contact bounce
}
`;function z(e,{solution:t}){let s=o(`bb`,`breadboard_half`,70,70,{label:`Breadboard`});return a({name:t?`Button with INPUT_PULLUP`:`Button (start)`,parts:[o(`uno`,`uno`,-50,70,{label:`Arduino Uno`}),s,i(s,`r1`,`resistor`,{1:`c6`,2:`c10`},{props:{R:220},label:`220 Ω resistor`}),i(s,`led`,`led`,{A:`e10`,K:`e11`},{props:{color:`green`},label:`Green LED`}),i(s,`btn`,`pushbutton`,{A:`e20`,B:`e22`},{label:`Push button`})],wires:[n(`uno.D8`,`bb.a6`,`green`),n(`bb.a11`,`bb.${r(`TN`,11)}`,`black`),n(`uno.GND3`,`bb.TN1`,`black`),...t?[n(`uno.D2`,`bb.a20`,`yellow`),n(`bb.a22`,`bb.${r(`TN`,22)}`,`black`)]:[]],code:{uno:e}})}var se=j({id:`robo-02`,title:`Read a button with INPUT_PULLUP`,level:`starter`,brief:`The LED is wired to D8. Add the push button so the LED lights while you hold it — without an extra resistor, using the pull-up inside the Uno.`,learn:`Why an unconnected input "floats", how INPUT_PULLUP fixes it, and the reversed logic that comes with it (pressed = LOW).`,needs:[{type:`pushbutton`,n:1,note:`already on the breadboard`}],goal:`The LED is on while the button is held and off when it is released.`,hints:[`Wire one side of the button to D2 and the other side to GND (the black rail).`,`pinMode(2, INPUT_PULLUP); then digitalRead(2) is LOW while the button is pressed.`,`Press and hold the button: click and hold it in the 3D view, or tick "Pressed" in the Inspector.`],starter:z(x,{solution:!1}),solution:z(oe,{solution:!0}),fresh:()=>({last:null,changedAt:0,presses:0,okOn:0,okOff:0,wrongOn:0,wrongOff:0,t:null}),sample(e,t){let n=p(t.prj,`pushbutton`)[0],r=p(t.prj,`led`);if(!n||!r.length)return;let i=e.time,a=t.t===null?0:Math.max(0,i-t.t);t.t=i;let o=!!e.devices.get(n.id)?.env?.pressed,s=r.some(t=>e.devices.get(t.id)?.state?.on);o!==t.last&&(t.last!==null&&(t.changedAt=i),o&&t.presses++,t.last=o),i-t.changedAt<.08||(o?s?t.okOn+=a:t.wrongOn+=a:s?t.wrongOff+=a:t.okOff+=a)},evaluate(e,n,r){let i=p(n,`pushbutton`)[0];if(!i)return A(!1,0,[`Put a push button on the breadboard (the starter has one).`]);if(!p(n,`led`).length)return A(!1,0,[`The mission needs the LED on D8: restart the mission to get it back.`]);let a=(e.checks?.()||[]).find(e=>e.dev===i.id&&/nothing pulls the pin/.test(e.msg));if(a)return A(!1,.3,[`${a.msg} ${a.fix}`]);let o=[`A`,`B`].flatMap(t=>e.netOf(i.id,t)?.pins||[]),s=m(n).find(e=>o.some(n=>n.dev===e.id&&![`gnd`,`pwr`].includes(t[e.type].pinMap[n.pin]?.kind)));if(!s)return A(!1,.15,[`Wire one side of the button to a digital pin (D2) and the other side to GND.`]);let c=[];r.wrongOn>.3&&c.push(`While the button is pressed the LED stays off. With INPUT_PULLUP a pressed button reads LOW: light the LED when digitalRead(2) == LOW.`),r.wrongOff>.5&&c.push(`The LED is on while the button is released. Released reads HIGH with INPUT_PULLUP: switch the LED off then.`),r.presses||c.push(`Press and hold the button (click and hold it in the 3D view, or tick "Pressed" in the Inspector).`);let l=r.okOn+r.okOff+r.wrongOn+r.wrongOff;if(!(r.okOn>=.2&&r.okOff>=.5&&r.wrongOn+r.wrongOff<=.15*l))return r.presses&&!c.length&&c.push(`Hold the button a moment, then let go and watch the LED.`),A(!1,.35+(r.presses?.2:0)+Math.min(.3,r.okOn),c);let u=o.some(e=>n.devices.find(t=>t.id===e.dev)?.type===`resistor`),d=/INPUT_PULLUP/.test(n.code?.[s.id]||``)&&!u;return A(!0,1,[d?`The LED follows the button, with the pull-up inside the chip and no extra resistor.`:`It works with an external resistor. For the third star use pinMode(pin, INPUT_PULLUP) and wire the button to GND: one part less.`],d?3:2)}}),ce=`/*
  Servo to 90 degrees
  -------------------
  The SG90 runs from its own 5 V adapter: a servo can pull 0.7 A when it
  starts, more than the Uno's 5 V pin should give. The adapter's GND is
  joined to the Uno's GND so the signal pulses have a common reference.
*/
#include <Servo.h>

Servo servo;

void setup() {
  // The SG90's pulse range is 500-2400 us. Telling attach() makes
  // write(90) land on the real middle (the default 544-2400 is 2 degrees off).
  servo.attach(9, 500, 2400);
  servo.write(90);
}

void loop() {
}
`,le=(()=>{let e=f(`servo-sweep`);return e.name=`Servo to 90°`,e.code={uno:ce},e})(),ue=(()=>{let e=S(f(`servo-sweep`),[`servo`,`psu`,`rail`,`uno`]);return e.wires=[],e.name=`Servo to 90° (start)`,e.code={uno:x},e})();function B(e,t,n,r,i){let a=N(e,t,...r.vcc);if(a)return[P(`The servo`,a)];if((e.devices.get(r.id)?.state?.vcc??0)<3.5)return[`The servo has no power: connect its red wire (V+) to the + of a 5–6 V supply and its brown wire to the supply's −.`];if(i&&!R(e,r.id,i.id))return[`Join the grounds: connect the servo supply's − to a GND pin of the board, or the servo cannot read the signal pulses.`];let o=M(e,n,/sagged|brownout/i);return o.length?[`${o[0].msg} ${o[0].fix||``}`.trim()]:[]}var de=j({id:`robo-03`,title:`Move a servo to 90°, powered properly`,level:`starter`,brief:`Make the servo hold exactly 90°. The catch: a servo must not run from the Uno's 5 V pin.`,learn:`Servo power and the common ground, the Servo library, and the servo's pulse range (500–2400 µs for an SG90).`,needs:[{type:`servo_sg90`,n:1,note:`SG90 micro servo`},{type:`psu_5v`,n:1,note:`5 V adapter (or a 4×AA pack / UBEC)`},{type:`power_rail`,n:1,note:`optional: a small rail to share 5 V and GND`}],goal:`The servo holds 90° (±4°) from its own 5–6 V supply, its ground joined to the Uno's.`,hints:[`Adapter + → servo red wire (V+), adapter − → servo brown wire (GND) and also → a GND pin of the Uno.`,`Servo signal (orange) → D9.`,`#include <Servo.h>, then in setup(): servo.attach(9); servo.write(90);`,`For three stars use the SG90's real pulse range: servo.attach(9, 500, 2400).`],starter:ue,solution:le,fresh:()=>({held:0}),evaluate(e,t,n){let r=F(t,e).find(e=>!e.joint);if(!r)return A(!1,0,[`Add an SG90 servo.`]);let i=B(e,t,n,r,m(t)[0]);if(i.length)return A(!1,.3,i);let a=e.devices.get(r.id)?.phys||{},o=a.angle??0,s=Math.abs(o-90);return s<=4&&Math.abs(a.omega||0)<5?n.held+=n.dt:n.held=0,n.held<1?A(!1,.5+(s<=4?.3:0),[s<=4?`The servo is at 90°: hold it there…`:`The servo is at ${Math.round(o)}°. Signal wire to a PWM pin (D9), then servo.attach(9); servo.write(90);`]):A(!0,1,[s<=1.2?`Spot on: ${o.toFixed(1)}°, on a proper servo supply.`:`The servo holds ${o.toFixed(1)}°. For the third star tell the library the SG90's real pulse range: servo.attach(9, 500, 2400).`],s<=1.2?3:2)}}),V=f(`knob-servo`),H=j({id:`robo-04`,title:`Steer a servo with a knob`,level:`starter`,brief:`The servo is already powered from its own supply. Wire the potentiometer and make the servo follow the knob.`,learn:`A potentiometer as a voltage divider, analogRead (0–1023), map() and why the knob may share the Uno's 5 V while the servo may not.`,needs:[{type:`pot`,n:1,note:`10 kΩ knob (already on the breadboard)`}],goal:`Across at least three knob positions the servo angle follows the knob.`,hints:[`The pot's outer legs go to 5V and GND of the Uno, the middle leg (wiper) to A0.`,`int v = analogRead(A0); int angle = map(v, 0, 1023, 0, 180); servo.write(angle);`,`Turn the knob: drag it in the 3D view or use the slider in the Inspector. Try three positions far apart.`,`For three stars use the whole 0–180° range.`],starter:(()=>{let e=f(`knob-servo`);return C(e,[`bb.j12`,`bb.j16`,`bb.h14`,`uno.5V`,`uno.GND2`]),e.name=`Knob → servo (start)`,e.code={uno:x},e})(),solution:V,fresh:()=>({points:{}}),sample(e,t){let n=p(t.prj,`pot`)[0],r=F(t.prj,e).find(e=>!e.joint);if(!n||!r)return;let i=e.devices.get(r.id)?.phys,a=e.devices.get(n.id)?.env?.pos;!i||!Number.isFinite(a)||Math.abs(i.omega||0)>3||(t.points[Math.round(a*50)]={pos:a,angle:i.angle})},evaluate(e,n,r){let i=p(n,`pot`)[0],a=F(n,e).find(e=>!e.joint);if(!i||!a)return A(!1,0,[`The mission needs the servo and the knob: restart the mission to get them back.`]);let o=B(e,n,r,a,m(n)[0]);if(o.length)return A(!1,.2,o);let s=m(n)[0],c=(e.netOf(i.id,`W`)?.pins||[]).find(e=>e.dev===s?.id&&t[s.type].pinMap[e.pin]?.kind===`an`)?.pin;if(!c)return A(!1,.25,[`Wire the knob: its middle leg (wiper) to A0, the outer legs to 5V and GND.`]);let l=fe(n.code?.[s.id]);if(l.length&&!l.includes(c))return A(!1,.3,[`The knob's wiper is on ${c}, but the sketch reads ${l.join(` and `)}. Move the wire or change analogRead(${c}).`]);let u=Object.values(r.points),d=u.length?Math.max(...u.map(e=>e.pos))-Math.min(...u.map(e=>e.pos)):0;if(u.length<3||d<.5)return A(!1,.3+Math.min(.3,u.length*.1),[`Turn the knob to at least three positions far apart (drag it in the 3D view or use the slider in the Inspector).`]);let f=u.length,h=u.reduce((e,t)=>e+t.pos,0)/f,g=u.reduce((e,t)=>e+t.angle,0)/f,_=u.reduce((e,t)=>e+(t.pos-h)**2,0),v=u.reduce((e,t)=>e+(t.pos-h)*(t.angle-g),0),y=u.reduce((e,t)=>e+(t.angle-g)**2,0),b=v/_,x=y>0?v/Math.sqrt(_*y):0,S=Math.sqrt(u.reduce((e,t)=>e+(t.angle-(g+b*(t.pos-h)))**2,0)/f);if(Math.abs(x)<.9||Math.abs(b)<20)return A(!1,.5,[`The servo does not follow the knob. Check the wiper (middle leg) → A0 and the outer legs → 5V and GND, then servo.write(map(analogRead(A0), 0, 1023, 0, 180)).`]);if(Math.abs(b)<100||S>10)return A(!1,.65,[`The servo follows the knob, but only over a small range. Map the whole reading: map(analogRead(A0), 0, 1023, 0, 180).`]);let C=Math.abs(b)>=160&&S<=5;return A(!0,1,[C?`The servo follows the knob over its whole range.`:`The servo follows the knob. For the third star let the knob cover the full 0–180°.`],C?3:2)}});function fe(e){let t=I(e),n=e=>/^A\d+$/.test(e)?e:/^\d+$/.test(e)?`A`+e:null,r=e=>n(RegExp(`\\b${e}\\s*=\\s*(A?\\d+)\\b`).exec(t)?.[1]??``);return[...new Set([...t.matchAll(/analogRead\s*\(\s*(\w+)\s*\)/g)].map(e=>n(e[1])||r(e[1])).filter(Boolean))]}var pe=`/*
  DC motor through an L298N, both ways
  ------------------------------------
  A TT gear motor needs about 0.2 A running and over 1 A when it starts;
  an Uno pin gives 20 mA. The L298N switches the battery's current for
  the motor, and its built-in diodes catch the motor's voltage spikes.
    IN1 HIGH, IN2 LOW  -> forward     IN1 LOW, IN2 HIGH -> reverse
    IN1 = IN2          -> stop        ENA (PWM)         -> speed
  Pausing before every reversal halves the current spike and spares the
  gears.
*/
const int ENA = 5;     // PWM: speed
const int IN1 = 7;
const int IN2 = 8;

void motor(int speed) {                  // -255 ... 255
  digitalWrite(IN1, speed > 0 ? HIGH : LOW);
  digitalWrite(IN2, speed < 0 ? HIGH : LOW);
  analogWrite(ENA, abs(speed));
}

void setup() {
  Serial.begin(9600);
  pinMode(ENA, OUTPUT);
  pinMode(IN1, OUTPUT);
  pinMode(IN2, OUTPUT);
}

void loop() {
  Serial.println("forward");
  motor(200);
  delay(2000);
  motor(0);                              // let it stop first
  delay(500);
  Serial.println("reverse");
  motor(-200);
  delay(2000);
  motor(0);
  delay(500);
}
`;function U(e,{solution:t}){return a({name:t?`DC motor both ways`:`DC motor (start)`,parts:[o(`motor`,`motor_tt`,50,-90,{label:`TT gear motor`}),o(`bat`,`pack_18650_2s`,-140,-70,{label:`2S 18650 pack`}),o(`sw`,`power_switch`,-140,-10,{label:`Power switch`}),o(`uno`,`uno`,-60,110,{label:`Arduino Uno`}),...t?[o(`drv`,`l298n`,50,10,{props:{enaJumper:!1,enbJumper:!1},label:`L298N motor driver`})]:[]],wires:t?[n(`bat.+`,`sw.A`,`red`),n(`sw.B`,`drv.12V`,`red`),n(`bat.-`,`drv.GND`,`black`),n(`drv.GND`,`uno.GND1`,`black`),n(`drv.OUT1`,`motor.M+`,`red`),n(`drv.OUT2`,`motor.M-`,`black`),n(`uno.D5`,`drv.ENA`,`white`),n(`uno.D7`,`drv.IN1`,`green`),n(`uno.D8`,`drv.IN2`,`blue`)]:[n(`bat.+`,`sw.A`,`red`)],code:{uno:e}})}var me=j({id:`robo-05`,title:`Drive a DC motor through a driver, both ways`,level:`intermediate`,brief:`Spin the gear motor forward, then backward. A motor never hangs on a pin: put a motor driver between the board and the motor.`,learn:`Why a pin cannot drive a motor, an H-bridge (IN1/IN2 set the direction, ENA the speed with PWM), flyback diodes and a separate motor supply.`,needs:[{type:`l298n`,n:1,note:`L298N motor driver (a TB6612FNG or DRV8833 works too)`}],goal:`The motor turns forward and backward, at least half a second each, with nothing damaged.`,hints:[`Battery + → switch → the driver's +12V terminal; battery − → the driver's GND, and that GND also → the Uno's GND.`,`Motor leads → OUT1 and OUT2. ENA → D5 (PWM), IN1 → D7, IN2 → D8. Take the ENA jumper off so the Uno sets the speed.`,`Forward: IN1 HIGH, IN2 LOW, analogWrite(ENA, 200). Reverse: swap IN1 and IN2.`,`For three stars stop the motor for a moment before it reverses.`],starter:U(x,{solution:!1}),solution:U(pe,{solution:!0}),fresh:()=>({fwd:0,rev:0,lastDir:0,stopT:0,pausedFlips:0,t:null}),sample(e,t){let n=p(t.prj,...g)[0],r=n&&e.devices.get(n.id)?.phys;if(!r)return;let i=e.time,a=t.t===null?0:Math.max(0,i-t.t);t.t=i;let o=r.rpm||0,s=o>15?1:o<-15?-1:0;s>0?t.fwd+=a:s<0?t.rev+=a:t.stopT+=a,s&&(t.lastDir&&s!==t.lastDir&&t.stopT>=.2&&t.pausedFlips++,t.lastDir=s,t.stopT=0)},evaluate(e,n,r){let i=p(n,...g)[0];if(!i)return A(!1,0,[`The mission needs the gear motor: restart the mission to get it back.`]);let a=[`M+`,`M-`].flatMap(t=>e.netOf(i.id,t)?.pins||[]).find(e=>{let r=n.devices.find(t=>t.id===e.dev);return r&&t[r.type]?.mcu&&![`gnd`,`pwr`].includes(t[r.type].pinMap[e.pin]?.kind)});if(a)return A(!1,.1,[`The motor hangs straight on the board's ${a.pin} pin. A pin gives 20 mA, the motor wants 200 mA running and over 1 A to start: the pin is overloaded and the board can be damaged. Put a motor driver (L298N, TB6612FNG or DRV8833) in between.`]);if(!p(n,..._).length)return A(!1,.1,[`Add a motor driver (an L298N) between the Uno and the motor.`]);let o=[],s=M(e,r,/brownout/i);if(s.length)return A(!1,.3,[`${s[0].msg} ${s[0].fix||``}`.trim()]);if(r.fwd<.5?o.push(r.rev>=.5?`It turns one way. Now the other: swap the levels of IN1 and IN2.`:`The motor is not turning yet. Driver powered from the battery? IN1/IN2 set to different levels and ENA given a PWM value (or its jumper on)?`):r.rev<.5&&o.push(`It turns one way. Now the other: swap the levels of IN1 and IN2.`),o.length)return A(!1,.3+Math.min(.3,r.fwd/2)+Math.min(.3,r.rev/2),o);let c=r.pausedFlips>0;return A(!0,1,[c?`Forward, pause, reverse: exactly how real robots do it.`:`Both ways! For the third star stop the motor for a moment (motor(0); delay(500);) before reversing: it halves the current spike.`],c?3:2)}}),W=`/*
  ESP32-C3 on a Li-ion cell
  -------------------------
  The 18650 cell (3.0-4.2 V) goes into the TP4056 module's B+/B-: the
  module charges it from USB and its protection chip cuts the load off
  before the cell is over-discharged or shorted. The load hangs on OUT+/
  OUT-, through a power switch, into the SuperMini's 5V pin: the board's
  low-dropout regulator makes 3.3 V from it. A cell straight into the
  3V3 pin would kill the ESP32 (more than 3.6 V).
*/
const int LED_PIN = 8;          // the SuperMini's blue LED: on when LOW

void setup() {
  Serial.begin(115200);
  pinMode(LED_PIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_PIN, LOW);   // short flash: alive
  delay(100);
  digitalWrite(LED_PIN, HIGH);
  delay(900);
  Serial.print("Running on the battery for ");
  Serial.print(millis() / 1000);
  Serial.println(" s");
}
`;function G(e,{solution:t}){return a({name:t?`ESP32-C3 on a Li-ion cell`:`Battery power (start)`,parts:[o(`cell`,`cell_18650`,-170,40,{rot:180,label:`18650 cell`}),o(`c3`,`esp32c3`,90,40,{props:{usb:!1},label:`ESP32-C3 SuperMini`}),...t?[o(`chg`,`tp4056`,-60,40,{props:{usb:!1},label:`TP4056 charger`}),o(`sw`,`power_switch`,10,40,{label:`Power switch`})]:[]],wires:t?[n(`cell.+`,`chg.B+`,`red`),n(`cell.-`,`chg.B-`,`black`),n(`chg.OUT+`,`sw.A`,`red`),n(`sw.B`,`c3.5V`,`red`),n(`chg.OUT-`,`c3.GND`,`black`)]:[],code:{c3:e}})}var he=j({id:`robo-06`,title:`Power an ESP32 from a Li-ion cell, safely`,level:`intermediate`,brief:`Make the ESP32-C3 run from the 18650 cell with its USB cable unplugged. Lithium cells are unforgiving: protect the cell, and give the board a voltage it can take.`,learn:`Li-ion voltages (3.0–4.2 V), a TP4056 charger with protection (B+/B− for the cell, OUT+/OUT− for the load), and why the cell goes to the 5V pin (through the regulator), never to 3V3.`,needs:[{type:`tp4056`,n:1,note:`TP4056 charger with protection`},{type:`power_switch`,n:1,note:`optional, for the third star`}],goal:`The board runs for 5 s from the cell through a TP4056, its USB unplugged, with nothing damaged.`,hints:[`Cell + → TP4056 B+, cell − → B−. Only OUT+/OUT− are protected: the load goes there.`,`TP4056 OUT+ → the SuperMini's 5V pin, OUT− → its GND. The board's regulator turns 3.0–4.2 V into 3.3 V.`,`Never connect the cell to the 3V3 pin: 4.2 V is above the ESP32's 3.6 V maximum.`,`Keep the board's USB cable unplugged (Inspector → USB cable). For three stars put a power switch in the OUT+ line.`],starter:G(W,{solution:!1}),solution:G(W,{solution:!0}),fresh:()=>({runFor:0}),evaluate(e,n,r){let i=m(n).find(e=>v.includes(e.type)),a=p(n,`cell_18650`)[0];if(!i||!a)return A(!1,0,[`The mission needs the ESP32-C3 and the 18650 cell: restart the mission to get them back.`]);let o=p(n,`tp4056`)[0];if(!o)return A(!1,.1,[`Add a TP4056 charger module: the cell goes on B+/B−, the board on OUT+/OUT−. It charges the cell safely and cuts off before the cell is over-discharged.`]);if(!e.connected({dev:a.id,pin:`+`},{dev:o.id,pin:`B+`})||!e.connected({dev:a.id,pin:`-`},{dev:o.id,pin:`B-`}))return A(!1,.2,[`Connect the cell to the TP4056: + to B+, − to B−.`]);let s=t[i.type].pins.filter(e=>e.kind===`pwr`).map(e=>e.id).find(t=>e.connected({dev:i.id,pin:t},{dev:o.id,pin:`B+`})||e.connected({dev:i.id,pin:t},{dev:a.id,pin:`+`}));if(s)return A(!1,.3,[`The board's ${s} pin hangs straight on the cell, so the protection cannot cut it off. Take the board's supply from the TP4056's OUT+ and OUT−.`]);if(i.props?.usb!==!1)return A(!1,.3,[`Unplug the ${i.label}'s USB cable (select it → USB cable off) so it really runs from the cell.`]);let c=M(e,r,/./,n.devices.filter(e=>t[e.type]?.group===`Power`).map(e=>e.id));if(c.length)return A(!1,.4,[`${c[0].msg} ${c[0].fix||``}`.trim()]);let l=e.devices.get(i.id)?.mcu?.state===`running`;if(r.runFor=l?r.runFor+r.dt:0,r.runFor<5)return A(!1,.5+r.runFor/12,[l?`The board runs from the cell…`:`The board is not running: does OUT+ reach its 5V pin and OUT− its GND?`]);let u=p(n,`power_switch`).find(t=>[`A`,`B`].some(n=>e.connected({dev:t.id,pin:n},{dev:o.id,pin:`OUT+`})));return A(!0,1,[u?`Running safely from the cell, with a switch to turn it off.`:`Running safely from the cell. For the third star put a power switch between OUT+ and the board.`],u?3:2)}}),ge=`/*
  OLED on the ESP32-C3 SuperMini
  ------------------------------
  The SuperMini's I2C pins are GPIO8 (SDA) and GPIO9 (SCL). Both are
  also boot "strapping" pins that must be HIGH at power-up - the OLED
  module's pull-up resistors keep them HIGH, so they are fine for I2C.
  (GPIO8 also drives the blue on-board LED: it glows faintly with I2C.)
*/
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

Adafruit_SSD1306 display(128, 64, &Wire, -1);

void setup() {
  Serial.begin(115200);
  Wire.begin(8, 9);                       // SDA = GPIO8, SCL = GPIO9
  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    Serial.println("OLED not found: check SDA, SCL, VCC and GND");
    while (true) delay(100);
  }
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(2);
  display.setCursor(0, 0);
  display.println("Hello!");
  display.display();
}

void loop() {
  display.fillRect(0, 32, 128, 32, SSD1306_BLACK);   // clear the lower half
  display.setCursor(0, 32);
  display.print(millis() / 1000);                     // seconds since start
  display.print(" s");
  display.display();
  delay(500);
}
`,_e=`// The OLED sketch is ready: wire the display to the right pins and run it.
// Wire.begin() with no pins uses the board's default I2C pins.
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

Adafruit_SSD1306 display(128, 64, &Wire, -1);

void setup() {
  Serial.begin(115200);
  Wire.begin();
  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    Serial.println("OLED not found: check SDA, SCL, VCC and GND");
    while (true) delay(100);
  }
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(2);
  display.setCursor(0, 0);
  display.println("Hello!");
  display.display();
}

void loop() {
}
`;function K(e,{solution:t}){return a({name:t?`OLED on the ESP32-C3`:`OLED on the ESP32-C3 (start)`,parts:[o(`c3`,`esp32c3`,-40,60,{label:`ESP32-C3 SuperMini`}),o(`oled`,`oled_ssd1306`,50,50,{label:`OLED 128×64`})],wires:t?[n(`c3.3V3`,`oled.VCC`,`red`),n(`c3.GND`,`oled.GND`,`black`),n(`c3.GPIO8`,`oled.SDA`,`blue`),n(`c3.GPIO9`,`oled.SCL`,`yellow`)]:[],code:{c3:e}})}function q(e){let t=e?.display;if(!t||t.kind!==`mono`||!t.on||!t.data)return 0;let n=0;for(let e=0;e<t.data.length;e++)n+=+!!t.data[e];return n}var J=e=>{let t=e?.display?.data;if(!t)return 0;let n=0;for(let e=0;e<t.length;e++)t[e]&&(n=n*31+e>>>0);return n};function ve(e,t){let n=/Wire\s*\.\s*begin\s*\(\s*(\d+)\s*,\s*(\d+)/.exec(I(e));return n?{sda:+n[1],scl:+n[2]}:t===`esp32c3`?{sda:8,scl:9}:null}var ye=j({id:`robo-07`,title:`An I2C OLED on the ESP32-C3 SuperMini`,level:`intermediate`,brief:`The sketch is ready; the display stays dark until it is wired to the right pins. The SuperMini is tiny and its pins are not where an ESP32 DevKit has them.`,learn:`I2C (SDA data, SCL clock, a 7-bit address — 0x3C for these OLEDs), the ESP32-C3's default I2C pins (GPIO8/GPIO9), strapping pins, and Wire.begin(sda, scl) for other pins.`,needs:[{type:`oled_ssd1306`,n:1,note:`SSD1306 OLED, 128×64, I2C`}],goal:`The OLED shows the text, wired to the pins the sketch uses.`,hints:[`OLED VCC → 3V3, GND → GND.`,`Wire.begin() on the ESP32-C3 uses SDA = GPIO8 and SCL = GPIO9.`,`Any other free pins work too if you name them: Wire.begin(SDA_PIN, SCL_PIN).`,`For three stars show something that changes, for example the seconds since start.`],starter:K(_e,{solution:!1}),solution:K(ge,{solution:!0}),fresh:()=>({frames:new Set,litFor:0}),sample(e,t){let n=p(t.prj,`oled_ssd1306`)[0],r=n&&e.devices.get(n.id);r&&q(r)>=20&&t.frames.size<8&&t.frames.add(J(r))},evaluate(e,t,n){let r=p(t,`oled_ssd1306`)[0],i=m(t)[0];if(!r||!i)return A(!1,0,[`The mission needs the ESP32-C3 and the OLED: restart the mission to get them back.`]);if(i.type!==`esp32c3`)return A(!1,.05,[`This mission is about the ESP32-C3 SuperMini: use that board.`]);let a=e.devices.get(r.id);if(!a?.status?.powered)return A(!1,.15,[`The OLED has no power: VCC → 3V3 and GND → GND.`]);if(q(a)<20){let n=ve(t.code?.[i.id],i.type),a=t=>(e.netOf(r.id,t)?.pins||[]).find(e=>e.dev===i.id)?.pin,o=a(`SDA`),s=a(`SCL`),c=[];return!o||!s?c.push(`Wire the OLED's SDA and SCL to the board: the sketch uses SDA = GPIO${n?.sda??8} and SCL = GPIO${n?.scl??9}.`):n&&(o!==`GPIO${n.sda}`||s!==`GPIO${n.scl}`)?c.push(`SDA is on ${o} and SCL on ${s}, but the sketch talks I2C on GPIO${n.sda} (SDA) and GPIO${n.scl} (SCL). Move the wires, or name your pins: Wire.begin(${o.replace(`GPIO`,``)}, ${s.replace(`GPIO`,``)}).`):c.push(`The display stays dark. Is the sketch running, and does it call display.display() after drawing?`),A(!1,.4,c)}if(n.litFor+=n.dt,n.litFor<1)return A(!1,.8,[`The display is on…`]);let o=n.frames.size>=2;return A(!0,1,[o?`The OLED shows live values over I2C.`:`The OLED works. For the third star show something that changes, like the seconds since start.`],o?3:2)}}),be=f(`tilt-meter`),xe=`// The OLED works (mission 7). Wire the MPU6050 to the same I2C pins and
// print the tilt in degrees, for example: Serial.println(pitch);
// pitch = atan2(-ax, sqrt(ay*ay + az*az)), roll = atan2(ay, az) (radians: * 180 / PI)
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

Adafruit_SSD1306 oled(128, 64, &Wire, -1);

void setup() {
  Serial.begin(115200);
  Wire.begin(6, 7);                      // SDA = GPIO 6, SCL = GPIO 7
  oled.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  oled.clearDisplay();
  oled.setTextColor(SSD1306_WHITE);
  oled.setCursor(0, 0);
  oled.println("TILT METER");
  oled.display();
}

void loop() {
}
`,Se=j({id:`robo-08`,title:`Read an MPU6050 and show the tilt`,level:`intermediate`,brief:`Turn the accelerometer into a tilt meter: at rest it measures gravity, and the direction of gravity tells how far it leans.`,learn:`Several I2C devices on one bus, reading an accelerometer, atan2 for angles, and smoothing noisy readings.`,needs:[{type:`mpu6050`,n:1,note:`MPU6050 (GY-521), already on the bench`}],goal:`The Serial Monitor shows the tilt in degrees (±3°) at two different tilts.`,hints:[`MPU6050 VCC → 3V3, GND → GND, SDA → GPIO6, SCL → GPIO7 (the same bus as the OLED).`,`#include <Adafruit_MPU6050.h>, then mpu.begin() and mpu.getEvent(&a, &g, &t): a.acceleration.x/y/z are in m/s².`,`pitch = atan2(-ax, sqrt(ay*ay + az*az)) * 180 / PI; roll = atan2(ay, az) * 180 / PI; then Serial.println(pitch);`,`Tilt the sensor: in the Inspector set Acceleration X to 0.5 g (about −27° pitch) or Y to 0.5 g.`,`For three stars show the angle on the OLED too.`],starter:(()=>{let e=f(`tilt-meter`);return C(e,[`imu.VCC`,`imu.GND`,`imu.SDA`,`imu.SCL`]),e.wires.push(...[n(`c3.3V3`,`oled.VCC`,`red`),n(`c3.GND`,`oled.GND`,`black`),n(`c3.GPIO6`,`oled.SDA`,`blue`),n(`c3.GPIO7`,`oled.SCL`,`yellow`)].map((t,n)=>({id:`w`+(e.wires.length+n+1),...t}))),e.env={imu:{ax:0,ay:0,az:1}},e.name=`Tilt meter (start)`,e.code={c3:xe},e})(),solution:be,fresh:()=>({matched:[],oledFrames:new Set}),evaluate(e,t,n){let r=p(t,`mpu6050`)[0],i=m(t)[0];if(!r||!i)return A(!1,0,[`The mission needs the board and the MPU6050: restart the mission to get them back.`]);let a=e.devices.get(r.id);if(!a?.status?.powered)return A(!1,.1,[`The MPU6050 has no power: VCC → 3V3 and GND → GND.`]);let o=a.env||{},s=o.ax??0,c=o.ay??0,l=o.az??1,u=b(Math.atan2(-s,Math.hypot(c,l))),d=b(Math.atan2(c,l)),f=b(Math.acos(Math.max(-1,Math.min(1,l/(Math.hypot(s,c,l)||1))))),h=((e.serial(i.id)?.text||``).split(`
`).slice(-4,-1).join(` `).match(/-?\d+(?:\.\d+)?/g)||[]).map(Number),g=h.some(e=>[u,d,f].some(t=>Math.abs(t)>=5&&Math.abs(e-t)<=3)),_=p(t,`oled_ssd1306`)[0];g&&!n.matched.some(e=>Math.abs(e.pitch-u)<10&&Math.abs(e.roll-d)<10)&&(n.matched.push({pitch:u,roll:d}),_&&n.oledFrames.add(J(e.devices.get(_.id))));let v=n.matched.some(e=>Math.max(Math.abs(e.pitch),Math.abs(e.roll))>=15);if(n.matched.length<2||!v)return h.length?Math.max(Math.abs(u),Math.abs(d))<5?A(!1,.3+n.matched.length*.2,[`Tilt the sensor: in the Inspector set Acceleration X or Y to about 0.5 g (and Z to about 0.87 g).`]):g?A(!1,.6,[v?`Right angle! Now tilt the sensor to a second, clearly different angle (for example Acceleration X −0.5 g, or Y 0.5 g).`:`Right angle! Now tilt the sensor a lot (Inspector → Acceleration X or Y about 0.5 g) and watch the reading follow.`]):A(!1,.35,[`The sensor leans ${u.toFixed(0)}° (pitch) / ${d.toFixed(0)}° (roll), but the Serial Monitor shows something else. Angles in degrees: atan2(…) * 180 / PI.`]):A(!1,.25,[`Print the tilt angle on the Serial Monitor, for example Serial.println(pitch);`]);let y=_&&n.oledFrames.size>=2&&q(e.devices.get(_.id))>20;return A(!0,1,[y?`A real tilt meter: the angle follows the sensor on the Serial Monitor and the OLED.`:`The angle follows the sensor. For the third star show it on the OLED as well.`],y?3:2)}}),Ce=`/*
  4-axis robotic arm steered by four knobs
  ----------------------------------------
  Turn a knob and its joint follows: base (A0), shoulder (A1), elbow (A2)
  and gripper (A3). Open the gripper, lower the arm over the cube, close
  the gripper (about 78: the jaws touch the 25 mm cube at 75) and lift.

  Every knob reading is smoothed, and each joint chases its knob with a
  limited speed and acceleration, so the arm glides instead of jerking.
  Big servos draw amps whenever they lurch: moving gently keeps the whole
  arm within what its supply can give.

  The servos need their own 5-6 V supply (not the Uno's 5 V pin), with
  its GND joined to the Uno's GND.
*/
#include <Servo.h>

const int JOINTS = 4;
const char* const NAME[JOINTS] = {"base", "shoulder", "elbow", "grip"};
const byte SERVO_PIN[JOINTS] = {3, 5, 6, 9};
const byte KNOB_PIN[JOINTS] = {A0, A1, A2, A3};

// Safe travel of each joint in degrees. Gripper: 30 = wide open, 120 = closed.
const int MIN_DEG[JOINTS] = {0, 15, 30, 30};
const int MAX_DEG[JOINTS] = {180, 165, 170, 120};
// Pulse range: MG996R 500-2500 us, SG90 (gripper) 500-2400 us.
const int PULSE_MIN[JOINTS] = {500, 500, 500, 500};
const int PULSE_MAX[JOINTS] = {2500, 2500, 2500, 2400};
// Top speed (degrees/s) and acceleration (degrees/s per s) of each joint.
const float SPEED[JOINTS] = {60, 60, 60, 150};
const float ACCEL[JOINTS] = {150, 150, 150, 600};

Servo joint[JOINTS];
float knob[JOINTS];              // smoothed knob readings, 0..1023
float angle[JOINTS];             // the angle each servo is told
float vel[JOINTS];               // how fast each joint moves now
unsigned long lastLoop = 0, lastReport = 0;

float knobAngle(int j) {
  return MIN_DEG[j] + (MAX_DEG[j] - MIN_DEG[j]) * knob[j] / 1023.0;
}

void setup() {
  Serial.begin(9600);
  for (int j = 0; j < JOINTS; j++) {
    knob[j] = analogRead(KNOB_PIN[j]);
    angle[j] = knobAngle(j);
    joint[j].attach(SERVO_PIN[j], PULSE_MIN[j], PULSE_MAX[j]);
    joint[j].write(round(angle[j]));    // straight away: no jump to 90 first
    delay(250);                         // wake the servos one at a time: smaller current peak
  }
  Serial.println("Arm ready: turn the knobs.");
  lastLoop = millis();
}

void loop() {
  float dt = (millis() - lastLoop) / 1000.0;
  lastLoop = millis();
  for (int j = 0; j < JOINTS; j++) {
    knob[j] += (analogRead(KNOB_PIN[j]) - knob[j]) * 0.25;            // moving average
    float want = constrain((knobAngle(j) - angle[j]) * 4, -SPEED[j], SPEED[j]);
    vel[j] += constrain(want - vel[j], -ACCEL[j] * dt, ACCEL[j] * dt);
    angle[j] += vel[j] * dt;
    joint[j].write(round(angle[j]));
  }
  if (millis() - lastReport >= 250) {   // four reports a second, for the Serial Plotter
    lastReport = millis();
    for (int j = 0; j < JOINTS; j++) {
      Serial.print(NAME[j]);
      Serial.print(':');
      Serial.print(round(angle[j]));
      Serial.print(j < JOINTS - 1 ? ',' : '\\n');
    }
  }
  delay(20);
}
`,Y=(()=>{let e=S(f(`arm-4dof-knobs`),s.find(e=>e.id===`arm-4dof-knobs`).project.devices.map(e=>e.id).filter(e=>e!==`oled`));return e.name=`4-axis arm lifts the cube`,e.code={uno:Ce},e})(),we=j({id:`robo-09`,title:`A 4-axis arm lifts the cube without stalling`,level:`advanced`,brief:`The knobs and the sketch are ready, but the arm's four servos have no power yet. Choose a supply that can feed three big MG996R servos and a gripper, then use the knobs to pick up the cube and lift it.`,learn:`Sizing a servo supply (an MG996R can draw 2.5 A when it strains), a bulk capacitor for current peaks, a common ground, and moving joints gently.`,needs:[{type:`lipo_2s`,n:1,note:`2S LiPo (or a 5 V adapter of at least 5 A)`},{type:`ubec`,n:1,note:`UBEC 5 V 3 A, with the LiPo`},{type:`power_rail`,n:1,note:`to share the servo supply`},{type:`capacitor`,n:1,note:`1000 µF across the servo supply`}],goal:`Lift the cube at least 4 cm off the table and hold it for a second, with no shoulder, elbow or base servo stalling and no brownout.`,hints:[`LiPo + → switch → UBEC IN+, LiPo − → UBEC IN−. UBEC OUT → the rail; every servo's red and brown wire on the rail.`,`Join the rail's GND to a GND pin of the Uno, and put a 1000 µF capacitor across the rail (+ to +).`,`Run, then turn the knobs: open the gripper, lower the shoulder and elbow over the cube, close the gripper, lift.`,`For three stars add the 1000 µF capacitor and close the gripper just enough to hold the cube (a gripper squeezing too hard stalls).`],starter:(()=>{let e=S(structuredClone(Y),Y.devices.map(e=>e.id).filter(e=>![`bat`,`sw`,`ubec`,`rail`,`cap`].includes(e)));return e.name=`4-axis arm (start)`,e})(),solution:Y,fresh:()=>({liftFor:0,stalled:new Set,maxLift:0}),sample(e,t){for(let n of F(t.prj,e))e.devices.get(n.id)?.phys?.stalled&&t.stalled.add(n.joint||n.id)},evaluate(e,t,n){let r=p(t,`arm_4dof`)[0],i=(t.world?.objects||[]).find(e=>e.kind===`cube`);if(!r||!i)return A(!1,0,[`The mission needs the arm and the cube: restart the mission to get them back.`]);let a=F(t,e),o=a.map(n=>N(e,t,...n.vcc)).find(Boolean);if(o)return A(!1,.1,[P(`The arm's servos`,o)]);let s=a.filter(t=>(e.devices.get(t.id)?.state?.vcc??0)<4);if(s.length)return A(!1,.15,[`${s.map(e=>e.label).join(`, `)} ${s.length>1?`have`:`has`} no power: every servo's red wire to the + of a 5–6 V supply, the brown wire to its −.`]);let c=m(t)[0];if(c&&a.some(t=>!R(e,t.id,c.id)))return A(!1,.2,[`Join the grounds: connect the servo supply's − to a GND pin of the Uno, or the servos cannot read their signal pulses.`]);let l=M(e,n,/brownout|sagged/i);if(l.length)return A(!1,.25,[`${l[0].msg} ${l[0].fix||``}`.trim()]);let u=[...n.stalled].filter(e=>e!==`GRIP`);if(u.length)return A(!1,.3,[`${u.map(e=>a.find(t=>(t.joint||t.id)===e)?.label||String(e).toLowerCase()).join(` and `)} stalled: ${u.length>1?`they`:`it`} strained against a load or a hard stop and drew stall current. Keep the arm inside its safe angles and move gently.`]);let d=e.devices.get(r.id)?.phys||{},f=(e.phys?.world?.objects||[]).find(e=>e.id===i.id),h=f?f.pos[1]-i.size[2]/2:0;if(n.maxLift=Math.max(n.maxLift,d.holding===i.id?h:0),n.liftFor=d.holding===i.id&&h>=40?n.liftFor+n.dt:0,n.liftFor<1){let e=d.holding===i.id?`Holding the cube, ${Math.round(Math.max(0,h)/10)} cm up: lift it to 4 cm with the shoulder knob.`:`Turn the knobs: open the gripper, bring it down around the cube, close it and lift.`;return A(!1,.4+(d.holding===i.id?.3:0)+Math.min(.2,n.maxLift/200),[e])}let g=p(t,`capacitor`).some(t=>(t.props?.C??0)>=47e-5&&a.some(n=>e.connected({dev:t.id,pin:`+`},{dev:n.vcc[0],pin:n.vcc[1]}))),_=!n.stalled.size,v=[`The arm lifts the cube on a proper supply.`];return g||v.push(`For the third star put a 470–1000 µF capacitor across the servo supply.`),_||v.push(`For the third star close the gripper just enough to hold the cube: squeezing harder stalls its servo.`),A(!0,1,v,g&&_?3:2)}}),Te=f(`arm-6dof-pca9685`),Ee=j({id:`robo-10`,title:`Six servos on a PCA9685 with the right supply`,level:`advanced`,brief:`The ESP32 talks to the PCA9685 servo board over I2C and the pick-and-place sketch is ready. Plug the six servos of the arm into channels 0–5 and give them a supply that can carry them all.`,learn:`A PCA9685: 16 servo channels from two I2C wires, its separate logic (VCC) and servo (V+) supplies, and adding up servo currents to size the supply.`,needs:[{type:`psu_5v`,n:1,note:`5 V power supply, 10 A`}],goal:`All six servos hold or move under the sketch's control, the arm moves, the servo supply never sags below 4.6 V and nothing browns out.`,hints:[`Each joint's three wires go to one channel column: signal → PWMn, red → V+n, brown → GNDn (base = 0, shoulder = 1 … gripper = 5).`,`The servos are powered through the green screw terminal: 5 V supply + → TV+, − → TGND. VCC (3.3 V from the ESP32) only powers the chip.`,`Five MG996R can draw over 2 A each when they strain: pick a 5 V supply of 10 A.`],starter:(()=>{let e=S(f(`arm-6dof-pca9685`),[`arm`,`pca`,`esp`,`oled`]);return e.wires=e.wires.filter(e=>e.a.dev!==`arm`&&e.b.dev!==`arm`).map((e,t)=>({...e,id:`w`+(t+1)})),e.name=`6-axis arm (start)`,e})(),solution:Te,fresh:()=>({range:{},driven:new Set,minV:1/0}),sample(e,t){for(let n of F(t.prj,e)){let r=e.devices.get(n.id);if(!r?.phys)continue;r.phys.limp===!1&&t.driven.add(n.id);let i=t.range[n.id]||={lo:1/0,hi:-1/0};i.lo=Math.min(i.lo,r.phys.angle),i.hi=Math.max(i.hi,r.phys.angle),e.time>.5&&r.status?.powered&&(t.minV=Math.min(t.minV,r.state.vcc??1/0))}},evaluate(e,t,n){let r=p(t,`pca9685`)[0];if(!r)return A(!1,0,[`The mission needs the PCA9685: restart the mission to get it back.`]);let i=F(t,e).filter(t=>(e.netOf(...t.sig)?.pins||[]).some(e=>e.dev===r.id&&/^PWM\d+$/.test(e.pin)));if(i.length<6)return A(!1,.1+i.length*.05,[`${i.length} of 6 servos are on the PCA9685. Connect each joint's signal wire to a PWM channel (base → PWM0 … gripper → PWM5).`]);let a=i.map(n=>N(e,t,...n.vcc)).find(Boolean);if(a)return A(!1,.3,[P(`The servos`,a)]);let o=i.filter(t=>(e.devices.get(t.id)?.state?.vcc??0)<4);if(o.length)return A(!1,.35,[`${o.length===i.length?`The servos have`:`${o.length} servos have`} no power. The PCA9685's VCC only feeds its chip: connect a 5 V supply to the screw terminal (TV+ and TGND) and each servo's red/brown wires to V+n/GNDn.`]);let s=M(e,n,/brownout|sagged|overloaded/i);if(s.length)return A(!1,.4,[`${s[0].msg} ${s[0].fix||``}`.trim()]);if(n.minV<4.6)return A(!1,.45,[`The servo supply dropped to ${n.minV.toFixed(2)} V while the arm moved. Use a 5 V supply that can deliver about 2 A per big servo (10 A for this arm) and short, thick wires.`]);let c=i.filter(e=>n.driven.has(e.id));if(c.length<6)return A(!1,.5+c.length*.04,[`${c.length} of 6 servos get control pulses. Is the PCA9685 on I2C (SDA, SCL, VCC 3.3 V, GND) and does the sketch call begin() and setPWMFreq(50) on its PCA9685 object?`]);let l=i.filter(e=>{let t=n.range[e.id];return t&&t.hi-t.lo>=10});if(l.length<3)return A(!1,.75,[`${l.length===1?`One joint has`:`${l.length} joints have`} moved so far: let the demo run (or type commands like "B120 S100" in the Serial Monitor).`]);let u=n.minV>=4.8;return A(!0,1,[u?`All six servos are under control and the supply holds ${n.minV.toFixed(2)} V or more.`:`All six servos are under control. The supply dips to ${n.minV.toFixed(2)} V: for the third star keep it above 4.8 V (thicker wires, a stronger supply).`],u?3:2)}}),De=f(`obstacle-car`),Oe=`// The car is wired: L298N on D5/D7/D8 (left motor) and D6/D9/D4 (right).
// 1. Wire the car's ultrasonic sensor: VCC to 5V, GND to GND, TRIG to D12, ECHO to D11.
// 2. Make the car turn away before it touches a wall.
const int ENA = 5;
const int IN1 = 7;
const int IN2 = 8;
const int ENB = 6;
const int IN3 = 9;
const int IN4 = 4;

void motor(int en, int a, int b, int speed) {   // speed: -255 ... 255
  digitalWrite(a, speed > 0 ? HIGH : LOW);
  digitalWrite(b, speed < 0 ? HIGH : LOW);
  analogWrite(en, abs(speed));
}

void drive(int left, int right) {
  motor(ENA, IN1, IN2, left);
  motor(ENB, IN3, IN4, right);
}

void setup() {
  pinMode(ENA, OUTPUT); pinMode(IN1, OUTPUT); pinMode(IN2, OUTPUT);
  pinMode(ENB, OUTPUT); pinMode(IN3, OUTPUT); pinMode(IN4, OUTPUT);
}

void loop() {
  drive(170, 170);          // straight on - for now, right into the wall
}
`,ke=(()=>{let e=f(`obstacle-car`);return C(e,[`car.US_VCC`,`car.US_GND`,`car.US_TRIG`,`car.US_ECHO`]),e.name=`Wall-avoiding car (start)`,e.code={uno:Oe},e})();function X(e,t,n,r){let i=e.devices.get(n.id)?.phys;if(!i?.pose)return null;let a=e.time;if(t.prev&&Math.hypot(i.pose.x-t.prev.x,i.pose.z-t.prev.z)>100&&r(),t.prev){let e=Math.hypot(i.pose.x-t.prev.x,i.pose.z-t.prev.z),n=a-t.prev.t;t.path+=e;let r=i.pose.heading-t.prev.heading;r=(r+540)%360-180,t.turned+=Math.abs(r),n>0&&e/n>20&&t.movingSince===null&&(t.movingSince=a)}return t.prev={...i.pose,t:a},i}var Z=j({id:`robo-11`,title:`Make the car avoid the walls`,level:`advanced`,brief:`The car drives, but it is blind and runs straight into the wall. Wire its ultrasonic sensor and teach it to turn away in time.`,learn:`An HC-SR04: a 10 µs trigger pulse, pulseIn on ECHO, distance = time × 0.0343 / 2 (cm), and a simple reactive behaviour.`,needs:[{type:`hcsr04`,n:1,note:`the ultrasonic sensor on the car's front`}],goal:`Drive for 15 s and at least 1.5 m, turning away from walls without ever touching one.`,hints:[`Sensor: VCC → 5V, GND → GND, TRIG → D12, ECHO → D11.`,`digitalWrite(TRIG, HIGH); delayMicroseconds(10); digitalWrite(TRIG, LOW); long us = pulseIn(ECHO, HIGH, 30000); float cm = us * 0.0343 / 2;`,`If cm is between 1 and 25: stop, back up a little and turn; otherwise drive on. (pulseIn returns 0 when there is no echo: treat that as "far".)`,`The sensor sees only a narrow cone straight ahead, and a wall met at a slant reflects the sound away: weave gently left and right while cruising (e.g. drive(170 + 80, 170 - 80), swapping sides every 0.4 s) so the cone sweeps the whole width of the car.`],starter:ke,solution:De,fresh:()=>({prev:null,path:0,turned:0,bumps:0,bumped:null,movingSince:null,bumpAt:null}),sample(e,t,n){let r=p(t.prj,`car_2wd`,`car_4wd`)[0],i=r&&X(e,t,r,n);i&&(i.bumped&&t.bumped===!1&&(t.bumps++,t.bumpAt??=e.time),t.bumped=!!i.bumped)},evaluate(e,t,n){let r=p(t,`car_2wd`,`car_4wd`)[0];if(!r)return A(!1,0,[`The mission needs the car: restart the mission to get it back.`]);if(n.bumps)return A(!1,.3,[`The car hit a wall after ${(n.bumpAt-n.since).toFixed(1)} s. Is the ultrasonic sensor wired (VCC → 5V, GND, TRIG → D12, ECHO → D11)? The sketch turns away when something is closer than 25 cm. Then put the car back (the button above the 3D view) and run again.`]);let i=(e.netOf(r.id,`US_ECHO`)?.pins||[]).some(e=>m(t).some(t=>t.id===e.dev)),a=[];i||a.push(`Wire the ultrasonic sensor: VCC → 5V, GND → GND, TRIG → D12, ECHO → D11.`);let o=n.movingSince===null?0:e.time-n.movingSince;if(n.movingSince===null&&e.time>3&&a.push(`The car is not moving: is the battery switch on, and does loop() drive the motors?`),!(o>=15&&n.path>=1500&&n.turned>=90))return a.length||a.push(`No bumps so far: ${(n.path/1e3).toFixed(1)} m in ${o.toFixed(0)} s…`),A(!1,.35+Math.min(.3,o/50)+Math.min(.25,n.path/6e3),a);let s=o>=30&&n.path>=3e3;return A(!0,1,[s?`A careful driver: 30 s and more than 3 m without touching a wall.`:`No bumps! For the third star keep it going for 30 s and 3 m.`],s?3:2)}}),Ae=f(`line-follower`),je=`// The car is wired to the TB6612FNG: motor A = left, motor B = right.
// 1. Wire the three line sensors: VCC to 3V3, GND to GND, L/C/R outputs to GPIO34, GPIO35, GPIO4.
//    Each output reads LOW over the black line and HIGH over the white floor.
// 2. Steer so the centre sensor stays on the line.
const int PWMA = 25;
const int AIN1 = 26;
const int AIN2 = 27;
const int PWMB = 14;
const int BIN1 = 33;
const int BIN2 = 32;
const int STBY = 13;

void motor(int pwm, int in1, int in2, int speed) {   // speed: -255 ... 255
  digitalWrite(in1, speed > 0 ? HIGH : LOW);
  digitalWrite(in2, speed < 0 ? HIGH : LOW);
  analogWrite(pwm, abs(speed));
}

void drive(int left, int right) {
  motor(PWMA, AIN1, AIN2, left);
  motor(PWMB, BIN1, BIN2, right);
}

void setup() {
  pinMode(AIN1, OUTPUT); pinMode(AIN2, OUTPUT);
  pinMode(BIN1, OUTPUT); pinMode(BIN2, OUTPUT);
  pinMode(STBY, OUTPUT);
  digitalWrite(STBY, HIGH);          // wake the driver
}

void loop() {
  drive(120, 120);                   // straight on - it will leave the line at the first curve
}
`,Me=(()=>{let e=f(`line-follower`);return C(e,[`car.LS_VCC`,`car.LS_GND`,`car.LS_L`,`car.LS_C`,`car.LS_R`]),e.name=`Line follower (start)`,e.code={esp:je},e})();function Q(e,t,n){let r=e.points,i=r.length,a=e.closed?i:i-1,o={dist:1/0,s:0},s=0;for(let e=0;e<a;e++){let[a,c]=r[e],[l,u]=r[(e+1)%i],d=l-a,f=u-c,p=Math.hypot(d,f)||1e-9,m=Math.max(0,Math.min(1,((t-a)*d+(n-c)*f)/(p*p))),h=Math.hypot(a+m*d-t,c+m*f-n);h<o.dist&&(o={dist:h,s:s+m*p}),s+=p}return{...o,len:s}}var Ne=70,Pe=j({id:`robo-12`,title:`Follow the line`,level:`advanced`,brief:`The car sits on a black line. Wire its three reflectance sensors and steer it round the whole track.`,learn:`Infrared reflectance sensors (black absorbs, white reflects), steering from three sensors, and keeping speed low enough to make the curves.`,needs:[{type:`ir_line`,n:3,note:`the car's line sensors (left, centre, right)`}],goal:`One full lap without the car leaving the line.`,hints:[`Line sensors: VCC → 3V3, GND → GND, L → GPIO34, C → GPIO35, R → GPIO4. Over the line they read LOW.`,`Centre on the line: drive straight. Left sensor on the line: the line is to the left, slow the left wheel. Right sensor: slow the right wheel.`,`If no sensor sees the line, keep turning the way you last turned to find it again.`,`Not too fast: about 120–170 of 255 makes the curves. For three stars finish the lap within 15 s.`],starter:Me,solution:Ae,fresh:()=>({prev:null,path:0,turned:0,movingSince:null,prevS:null,progress:0,maxOff:0,offAt:null,lapAt:null}),sample(e,t,n){let r=p(t.prj,`car_2wd`,`car_4wd`)[0],i=t.prj.world?.track,a=r&&i?.points?.length>=3&&X(e,t,r,n);if(!a||t.offAt!==null)return;let o=Q(i,a.pose.x,a.pose.z);if(t.prevS!==null){let e=o.s-t.prevS;i.closed&&(e=(e+1.5*o.len)%o.len-o.len/2),t.progress+=e}t.prevS=o.s,t.maxOff=Math.max(t.maxOff,o.dist),o.dist>Ne&&(t.offAt=e.time),t.lapAt===null&&Math.abs(t.progress)>=o.len&&(t.lapAt=e.time)},evaluate(e,t,n){let r=p(t,`car_2wd`,`car_4wd`)[0],i=t.world?.track;if(!r||!(i?.points?.length>=3))return A(!1,0,[`The mission needs the car and the track: restart the mission to get them back.`]);let a=Q(i,0,0).len;if(n.offAt!==null)return A(!1,.3+Math.min(.4,Math.abs(n.progress)/a),[`The car left the line after ${(n.offAt-n.since).toFixed(1)} s (${Math.round(Math.abs(n.progress)/10)} cm along the track). Are all three line sensors wired (3V3, GND, L → GPIO34, C → GPIO35, R → GPIO4), with left and right not swapped? Then put the car back (the button above the 3D view) and run again.`]);if([`LS_L`,`LS_C`,`LS_R`].filter(n=>(e.netOf(r.id,n)?.pins||[]).some(e=>m(t).some(t=>t.id===e.dev))).length<3)return A(!1,.15,[`Wire the three line sensors: VCC → 3V3, GND → GND, L → GPIO34, C → GPIO35, R → GPIO4.`]);if(n.lapAt===null)return A(!1,.3+Math.min(.6,Math.abs(n.progress)/a*.6),[n.movingSince===null&&e.time>3?`The car is not moving: battery switch on, STBY HIGH, PWM on PWMA/PWMB?`:`On the line: ${Math.round(Math.abs(n.progress)/a*100)} % of a lap…`]);let o=n.lapAt-(n.movingSince??0),s=o<=15;return A(!0,1,[s?`A clean lap in ${o.toFixed(1)} s.`:`A clean lap in ${o.toFixed(1)} s. For the third star make it within 15 s.`],s?3:2)}}),Fe=f(`balance-bot`),Ie=`// The balancing robot is wired: MPU6050 on I2C (GPIO21/22), DRV8833 on GPIO25/26 (left) and 27/14 (right).
// Read the tilt, and drive the wheels under the robot to keep it upright (a PID controller).
#include <Wire.h>

const int L_IN1 = 25;
const int L_IN2 = 26;
const int R_IN1 = 27;
const int R_IN2 = 14;

// speed -255 ... 255 for both wheels (positive drives towards the way the robot leans forward)
void wheels(int speed) {
  int s = constrain(abs(speed), 0, 255);
  analogWrite(L_IN1, speed > 0 ? s : 0);
  analogWrite(L_IN2, speed < 0 ? s : 0);
  analogWrite(R_IN1, speed > 0 ? s : 0);
  analogWrite(R_IN2, speed < 0 ? s : 0);
}

void setup() {
  Serial.begin(115200);
  Wire.begin(21, 22);
  Wire.beginTransmission(0x68);      // wake the MPU6050 up
  Wire.write(0x6B);
  Wire.write(0);
  Wire.endTransmission();
}

void loop() {
  // 1. read the accelerometer and gyro (registers 0x3B...)
  // 2. angle = 0.99 * (angle + rate * dt) + 0.01 * accelAngle
  // 3. estimate the wheel speed from the last command: speed += (pwm * 4.0 - speed) * dt / 0.035;  (mm/s)
  // 4. wheels(Kp * angle + Kd * rate + Kv * speed);
}
`,$=[ae,se,de,H,me,he,ye,Se,we,Ee,Z,Pe,j({id:`robo-13`,title:`Balance the robot for 10 seconds`,level:`advanced`,brief:`The two-wheeled robot is built and wired. Write the controller that keeps it upright: when it leans, drive the wheels under it.`,learn:`Fusing an accelerometer and a gyro with a complementary filter, and a controller that reacts to the lean (P), to how fast it falls (D) and to how fast the wheels roll, and tuning it.`,needs:[],goal:`The robot stays upright for 10 s after the sketch starts.`,hints:[`Read raw registers for a quick start: accel X/Y/Z at 0x3B, gyro X at 0x43 (±500 °/s → 65.5 per °/s after writing 0x08 to register 0x1B).`,`accelAngle = atan2(-ay, az) * 180 / PI; angle = 0.99 * (angle + rate * dt) + 0.01 * accelAngle;`,`pwm = Kp × angle + Kd × rate + Kv × speed, starting with Kp ≈ 55, Kd ≈ 5 and Kv ≈ 0.85. The wheel encoders are not wired in this build, so estimate the speed (mm/s) from the command: speed += (pwm × 4 − speed) × dt / 0.035. Without the speed term the robot runs off and falls; if it runs away from the lean instead of under it, flip the sign.`,`Loop fast (every 5 ms), cap the PWM at 190 (6 V for the 6 V motors) and give up (motors off) beyond 40°. For three stars keep the lean under 5° and stay within 30 cm: add Kx × distance (distance += speed × dt) with Kx ≈ 0.5.`],starter:(()=>{let e=f(`balance-bot`);return e.name=`Balancing robot (start)`,e.code={esp:Ie},e})(),solution:Fe,fresh:()=>({startT:null,fellAt:null,maxTilt:0,start:null,drift:0,down:null,lying:!1}),sample(e,t,n){let r=p(t.prj,`balance_bot`)[0],i=m(t.prj)[0],a=r&&e.devices.get(r.id)?.phys;if(a&&i){if(t.down&&!a.fallen&&n(),t.down===null&&a.fallen){let n=(e.events||[]).filter(n=>n.dev===r.id&&/fell/i.test(n.msg||``)&&n.t>=t.from&&n.t<=e.time).pop(),a=e.devices.get(i.id)?.mcu?.bootAt/1e6;n?(t.fellAt=n.t,t.startT=Number.isFinite(a)&&a<=n.t?a:n.t):t.lying=!0}t.down=!!a.fallen,t.lying||(t.startT===null&&e.devices.get(i.id)?.mcu?.state===`running`&&(t.startT=e.time,t.start=a.pose?{...a.pose}:null),a.fallen&&t.fellAt===null&&(t.fellAt=e.time),t.startT!==null&&t.fellAt===null&&e.time-t.startT>2&&(t.maxTilt=Math.max(t.maxTilt,Math.abs(a.tilt||0))),t.start&&a.pose&&(t.drift=Math.max(t.drift,Math.hypot(a.pose.x-t.start.x,a.pose.z-t.start.z))))}},evaluate(e,t,n){if(!p(t,`balance_bot`)[0])return A(!1,0,[`The mission needs the balancing robot: restart the mission to get it back.`]);if(n.lying)return A(!1,.1,[`The robot is lying on the floor: stand it back up with the button above the 3D view, then press Reset so the sketch starts fresh.`]);if(n.fellAt!==null){let e=n.startT===null?0:n.fellAt-n.startT;return A(!1,.2+Math.min(.6,e/15),[`The robot fell over after ${Math.max(0,e).toFixed(1)} s. Check the wiring against the pin list: motors on the right driver outputs (+ and − not swapped), the tilt sensor on SDA and SCL with 3V3 and GND, and both encoders. If you changed the sketch, check the sign of the motor command. Then stand it back up (the button above the 3D view) and press Reset so the sketch starts fresh.`])}if(n.startT===null)return A(!1,.1,[`Run the simulation: the robot balances as soon as the sketch starts.`]);let r=e.time-n.startT;if(r<10)return A(!1,.2+r/15,[`Upright for ${r.toFixed(1)} s…`]);let i=n.maxTilt<=5&&n.drift<=300;return A(!0,1,[i?`Balanced for 10 s, leaning at most ${n.maxTilt.toFixed(1)}° and staying within ${Math.round(n.drift/10)} cm.`:`Balanced for 10 s! For the third star keep the lean under 5° (now ${n.maxTilt.toFixed(1)}°) and stay within 30 cm (now ${Math.round(n.drift/10)} cm).`],i?3:2)}})].map(u);export{$ as MISSIONS,u as n,k as sampleEveryStep,d as t};