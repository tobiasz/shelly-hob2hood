// Hob2Hood IR bridge for the Shelly IR Controller Gen4 · v0.1.0 · MIT · https://github.com/tobiasz/shelly-hob2hood
//
// Listens to the infrared commands of a hob with Hob²Hood (Electrolux, AEG, Zanussi, ...) and presses the buttons
// of a cooker hood that only has an infrared remote. Edit CONFIG below; setup steps are in README.md.
// Not affiliated with Electrolux. Hob²Hood is a trademark of AB Electrolux.

// Events for Home Assistant. The Shelly integration reads the event types from the quoted names in
// Shelly.emitEvent(...) calls, but only in the first 5120 bytes of a script, so all of them live here, at the top.
// Elsewhere call these functions instead of Shelly.emitEvent.
function emitHob(cmd) {
  if (cmd === 0xD2) Shelly.emitEvent("hob_light_on", { cmd: cmd });
  else if (cmd === 0xD5) Shelly.emitEvent("hob_light_off", { cmd: cmd });
  else if (cmd === 0xD8) Shelly.emitEvent("hob_fan_off", { cmd: cmd });
  else if (cmd === 0x6C) Shelly.emitEvent("hob_fan_1", { cmd: cmd });
  else if (cmd === 0x6F) Shelly.emitEvent("hob_fan_2", { cmd: cmd });
  else if (cmd === 0xE1) Shelly.emitEvent("hob_fan_3", { cmd: cmd });
  else if (cmd === 0x72) Shelly.emitEvent("hob_fan_4", { cmd: cmd });
}
function emitRemote(button) { Shelly.emitEvent("remote", { button: button }); }
function emitAutoOff(level) { Shelly.emitEvent("auto_off", { level: level }); }

let CONFIG = {
  // Virtual components (create them first, see README). -1 = not used.
  enableId: 200,    // boolean: bridge on/off; when off the script only listens and keeps the estimate
  levelId: 200,     // number: estimated hood fan level, -1 = unknown
  lightId: 201,     // boolean: estimated hood light

  // Hood remote: ids of the codes learned in the Shelly app (IRCode 200-299), -1 = the remote has no such button.
  // "stepped" remotes change the fan with power / + / −; "direct" remotes have one button per level and off.
  mode: "stepped",
  codes: {
    power: 200, plus: 201, minus: 202, light: 203, timer: 204,
    off: -1,                    // direct mode: the off button
    levels: [],                 // direct mode: [button for level 1, level 2, ...]
    lightOn: -1, lightOff: -1   // separate light buttons, if the remote has them instead of one toggle
  },
  levels: 4,        // number of fan levels of the hood

  // What the hood does for each hob fan command: index = hob fan level (0 = off, 1-4), value = hood level.
  map: [0, 2, 4, 4, 4],
  light: true,      // follow the hob's light on / off commands

  // How a stepped hood reacts to its buttons (defaults: Globalo Saredo, tested).
  plusFromOff: 4,   // level after "+" when the hood is off (0 = "+" does nothing when off)
  minusFromOff: 1,  // level after "−" when off (0 = nothing)
  minusAtLowest: 0, // level after "−" at level 1 (0 = turns the fan off)
  powerOn: 0,       // level after power when off (0 = the last used level)

  // The hood's own timers (0 = none), so the estimate follows what the hood does by itself.
  turboMs: 5 * 60000,        // the top level drops by one after this time
  hoodAutoOffMs: 2 * 3600000, // the hood switches itself off after this time without any button
  timerMs: 15 * 60000,       // the remote's timer button switches the hood off after this time

  leftOnMs: 10 * 60000, // switch off a fan left running while the hob is off and nobody touched it (0 = never)
  pressGapMs: 700,      // time between two button presses

  // How presses of the hood's own remote are noticed, so the estimate follows them:
  // "ircode" = the remote's signal matches a learned code (any remote), "pulse8" = built-in decoder for
  // remotes that send one bit per button (Globalo), "" = not followed.
  remote: "ircode",
  pulse8: { "2": "power", "4": "plus", "8": "minus", "16": "light", "64": "timer" },

  kvsKey: "hob2hood"    // KVS key that keeps the estimate over a Shelly restart
};
// ---- end of settings ----

let B_POWER = 1, B_PLUS = 2, B_MINUS = 3, B_LIGHT = 4, B_TIMER = 5, B_OFF = 6, B_LIGHT_ON = 7, B_LIGHT_OFF = 8;
let B_LEVEL = 10;                          // B_LEVEL + n = the direct button for level n
let FAN = [0xD8, 0x6C, 0x6F, 0xE1, 0x72];  // hob fan commands for levels 0-4
let BIT_US = 725;                          // Hob2Hood bit period in µs
let REPEAT_MS = 20000;                     // the same hob command goes to HA again only after this much silence
let HOB_RESET_MS = 30 * 60000;             // after this much hob silence the next command counts even if unchanged

let hood = { level: -1, last: 1, light: false, topSince: 0, touched: 0, timer: 0, anchor: 0 };
let hob = { fan: -1, light: -1, t: 0 };
let revivedAt = 0;                         // when the fan was last switched back on after the hood's auto-off
let queue = [];
let sending = false;
let ownUntil = 0;                          // IR (emit or echo) before this time is the script's own transmission
let echoUntil = 0;                         // IR received before this time is the echo of a press from HA
let lastRemote = { b: 0, t: 0 };
let lastSent = { light: { cmd: -1, t: 0 }, fan: { cmd: -1, t: 0 } };
let saved = "";

function now() { return Shelly.getUptimeMs(); }

function codeOf(b) {
  let c = CONFIG.codes;
  if (b > B_LEVEL) return b - B_LEVEL <= c.levels.length ? c.levels[b - B_LEVEL - 1] : -1;
  if (b === B_POWER) return c.power;
  if (b === B_PLUS) return c.plus;
  if (b === B_MINUS) return c.minus;
  if (b === B_LIGHT) return c.light;
  if (b === B_TIMER) return c.timer;
  if (b === B_OFF) return c.off;
  if (b === B_LIGHT_ON) return c.lightOn;
  if (b === B_LIGHT_OFF) return c.lightOff;
  return -1;
}

function buttonOf(id) {
  if (id === undefined || id < 0) return 0;
  for (let b = B_POWER; b <= B_LIGHT_OFF; b++) if (codeOf(b) === id) return b;
  for (let n = 1; n <= CONFIG.codes.levels.length; n++) if (CONFIG.codes.levels[n - 1] === id) return B_LEVEL + n;
  return 0;
}

let NAMES = ["", "power", "plus", "minus", "light", "timer", "off", "light_on", "light_off"];
function nameOf(b) { return b > B_LEVEL ? "level_" + (b - B_LEVEL) : NAMES[b]; }
function buttonNamed(n) {
  for (let b = B_POWER; b <= B_LIGHT_OFF; b++) if (NAMES[b] === n) return b;
  return 0;
}

function publish() {
  if (CONFIG.levelId >= 0) Shelly.call("Number.Set", { id: CONFIG.levelId, value: hood.level });
  if (CONFIG.lightId >= 0) Shelly.call("Boolean.Set", { id: CONFIG.lightId, value: hood.light });
}

function save() {
  let v = JSON.stringify({ b: hood.level, o: hood.last });
  if (v === saved) return;
  saved = v;
  Shelly.call("KVS.Set", { key: CONFIG.kvsKey, value: v });
}

function enabled() {
  if (CONFIG.enableId < 0) return true;
  let s = Shelly.getComponentStatus("boolean:" + CONFIG.enableId);
  return s && s.value === true;
}

function setLevel(l) {
  if (l === CONFIG.levels && hood.level !== l) hood.topSince = now();
  if (l > 0) hood.last = l;
  if (l === 0) hood.timer = 0;
  hood.level = l;
  publish();
}

// Stepped hoods from an unknown level: pressing one button enough times gives a known level ("anchor").
function anchorButton() {
  if (CONFIG.plusFromOff > 0) return B_PLUS;
  if (CONFIG.minusFromOff === 0 && CONFIG.minusAtLowest === 0) return B_MINUS;
  return 0;
}
function anchorPresses() {
  let n = CONFIG.levels;
  if (anchorButton() === B_PLUS) return Math.max(n - 1, 1 + n - CONFIG.plusFromOff);
  return n;
}
function anchorLevel() { return anchorButton() === B_PLUS ? CONFIG.levels : 0; }

// The level after one button press, without side effects. s = { l: level (−1 = unknown), o: last, k: anchor count }.
function step(s, b) {
  let n = CONFIG.levels;
  if (b === B_OFF) { s.l = 0; s.k = 0; return; }
  if (b > B_LEVEL) { s.l = b - B_LEVEL; s.o = s.l; s.k = 0; return; }
  if (b !== B_POWER && b !== B_PLUS && b !== B_MINUS) return;
  if (s.l < 0) {
    if (b === anchorButton()) s.k++;
    else s.k = 0;
    if (anchorButton() && s.k >= anchorPresses()) { s.l = anchorLevel(); s.k = 0; if (s.l > 0) s.o = s.l; }
    return;
  }
  if (b === B_POWER) s.l = s.l > 0 ? 0 : (CONFIG.powerOn > 0 ? CONFIG.powerOn : s.o);
  else if (b === B_PLUS) s.l = s.l === 0 ? CONFIG.plusFromOff : (s.l < n ? s.l + 1 : n);
  else s.l = s.l === 0 ? CONFIG.minusFromOff : (s.l === 1 ? CONFIG.minusAtLowest : s.l - 1);
  if (s.l > 0) s.o = s.l;
}

// Turbo: the top level drops by one after turboMs. Checked before every calculation, not only by the 30 s timer.
function turbo() {
  let n = CONFIG.levels;
  if (CONFIG.turboMs > 0 && n > 1 && hood.level === n && now() - hood.topSince >= CONFIG.turboMs) setLevel(n - 1);
}

// The effect of one button press (ours, from HA or from the remote) on the estimate.
function apply(b) {
  turbo();
  hood.touched = now();
  if (b === B_LIGHT) { hood.light = !hood.light; publish(); return; }
  if (b === B_LIGHT_ON || b === B_LIGHT_OFF) { hood.light = b === B_LIGHT_ON; publish(); return; }
  if (b === B_TIMER) { if (hood.level > 0) hood.timer = now(); return; }
  let s = { l: hood.level, o: hood.last, k: hood.anchor };
  step(s, b);
  hood.anchor = s.k;
  if (s.l !== hood.level) setLevel(s.l);
}

function sendNext() {
  if (queue.length === 0) { sending = false; return; }
  sending = true;
  let b = queue.splice(0, 1)[0];
  ownUntil = now() + CONFIG.pressGapMs + 1500;
  Shelly.call("IRCode.Emit", { id: codeOf(b) });
  apply(b);
  Timer.set(CONFIG.pressGapMs, false, sendNext);
}

function press(list) {
  for (let i = 0; i < list.length; i++) if (codeOf(list[i]) >= 0) queue.push(list[i]);
  if (!sending) sendNext();
}

// The estimate after every press still waiting in the queue, so several commands in a row add up correctly.
function planned() {
  let s = { l: hood.level, o: hood.last, k: hood.anchor };
  for (let i = 0; i < queue.length; i++) step(s, queue[i]);
  return s;
}

function plannedLight() {
  let v = hood.light;
  for (let i = 0; i < queue.length; i++) {
    if (queue[i] === B_LIGHT) v = !v;
    else if (queue[i] === B_LIGHT_ON) v = true;
    else if (queue[i] === B_LIGHT_OFF) v = false;
  }
  return v;
}

function pushN(l, b, n) { for (let k = 0; k < n; k++) l.push(b); }

// Presses that take the hood to the target level.
function pressesFor(target) {
  let s = planned();
  let l = [];
  if (CONFIG.mode === "direct") {
    if (target === s.l) return l;
    if (target === 0) {
      if (CONFIG.codes.off >= 0) l.push(B_OFF);
      else if (s.l > 0) l.push(B_POWER);
    } else if (target <= CONFIG.codes.levels.length) l.push(B_LEVEL + target);
    return l;
  }
  let b = s.l;
  if (b < 0) {
    if (!anchorButton()) return l;
    pushN(l, anchorButton(), anchorPresses());
    b = anchorLevel();
  }
  if (target === b) return l;
  if (target === 0) {
    if (CONFIG.minusAtLowest === 0) pushN(l, B_MINUS, b);
    else l.push(B_POWER);
  } else if (b === 0) {
    // Into the fan from off: through "+", "−" or power, whichever needs the fewest presses in total. Power that
    // resumes the last level is only a fallback, because the remembered level is itself an estimate.
    let viaPlus = CONFIG.plusFromOff > 0 ? 1 + Math.abs(target - CONFIG.plusFromOff) : 99;
    let viaMinus = CONFIG.minusFromOff > 0 ? 1 + Math.abs(target - CONFIG.minusFromOff) : 99;
    let viaPower = CONFIG.powerOn > 0 ? 1 + Math.abs(target - CONFIG.powerOn) : 98;
    let first = B_POWER, start = CONFIG.powerOn > 0 ? CONFIG.powerOn : s.o;
    if (viaPlus <= viaMinus && viaPlus <= viaPower) { first = B_PLUS; start = CONFIG.plusFromOff; }
    else if (viaMinus <= viaPower) { first = B_MINUS; start = CONFIG.minusFromOff; }
    l.push(first);
    if (target > start) pushN(l, B_PLUS, target - start);
    else pushN(l, B_MINUS, start - target);
  } else if (target > b) pushN(l, B_PLUS, target - b);
  else pushN(l, B_MINUS, b - target);
  return l;
}

function setFan(target) {
  turbo();
  let l = pressesFor(target);
  if (l.length > 0) press(l);
}

function setLight(on) {
  let c = CONFIG.codes;
  if (on && c.lightOn >= 0) { if (plannedLight() !== true) press([B_LIGHT_ON]); return; }
  if (!on && c.lightOff >= 0) { if (plannedLight() !== false) press([B_LIGHT_OFF]); return; }
  if (c.light < 0 || plannedLight() === on) return;
  press([B_LIGHT]);
}

// Hob²Hood frame: a start mark, then 3 inverted bytes (cmd, cmd + 1, cmd + 2), 25 periods of about 725 µs.
function decodeHob(tm) {
  if (!tm || tm.length < 5 || tm[0] <= 0) return -1;
  let s = "";
  for (let i = 0; i < tm.length; i++) {
    let n = Math.round(Math.abs(tm[i]) / BIT_US);
    if (n < 1) n = 1;
    for (let k = 0; k < n && s.length < 25; k++) s += tm[i] > 0 ? "1" : "0";
  }
  while (s.length < 25) s += "0";
  let v = [0, 0, 0];
  for (let j = 0; j < 3; j++) {
    for (let k = 0; k < 8; k++) v[j] = v[j] * 2 + (s[1 + 8 * j + k] === "0" ? 1 : 0);
  }
  if (v[1] !== ((v[0] + 1) & 255) || v[2] !== ((v[0] + 2) & 255)) return -1;
  return v[0];
}

// "pulse8" remotes: 8 marks of about 1.4 ms; a long space (> 4 ms) after a mark is 1, a short one is 0.
function decodePulse8(tm) {
  if (!tm || tm.length < 16 || tm[0] < 1000 || tm[0] > 1900) return -1;
  let v = 0;
  for (let i = 1; i < 16; i += 2) {
    let gap = -tm[i];
    if (gap < 1000) return -1;
    v = v * 2 + (gap > 4000 ? 1 : 0);
  }
  return v;
}

// Hob commands go to HA once per change (the hob repeats each command a few times).
function reportHob(cmd) {
  let group = (cmd === 0xD2 || cmd === 0xD5) ? "light" : "fan";
  if (group === "fan" && FAN.indexOf(cmd) < 0) return;
  let t = now();
  let o = lastSent[group];
  let isNew = o.cmd !== cmd || t - o.t > REPEAT_MS;
  o.cmd = cmd;
  o.t = t;
  if (isNew) emitHob(cmd);
}

function fromHob(cmd) {
  let t = now();
  if (t - hob.t > HOB_RESET_MS) { hob.fan = -1; hob.light = -1; }
  hob.t = t;
  let on = enabled();
  if (cmd === 0xD2 || cmd === 0xD5) {
    let v = cmd === 0xD2 ? 1 : 0;
    if (v === hob.light) return;
    hob.light = v;
    if (on && CONFIG.light) setLight(v === 1);
    return;
  }
  let p = FAN.indexOf(cmd);
  if (p < 0 || p === hob.fan) return;
  hob.fan = p;
  if (on && p < CONFIG.map.length) setFan(CONFIG.map[p]);
}

function fromRemote(b) {
  let t = now();
  if (!b || t < ownUntil || t < echoUntil) return;
  if (b === lastRemote.b && t - lastRemote.t < 400) { lastRemote.t = t; return; }
  lastRemote.b = b;
  lastRemote.t = t;
  apply(b);
  emitRemote(nameOf(b));
}

Shelly.addEventHandler(function (ev) {
  if (!ev || !ev.info) return;
  let e = ev.info;
  if (e.event === "raw_receive") {
    let cmd = decodeHob(e.timings);
    if (cmd >= 0) { reportHob(cmd); fromHob(cmd); return; }
    if (CONFIG.remote === "pulse8") {
      let v = decodePulse8(e.timings);
      if (v > 0) fromRemote(buttonNamed(CONFIG.pulse8["" + v]));
    }
    return;
  }
  let comp = ev.component || e.component || "";
  if (comp.indexOf("ircode:") !== 0) return;
  let b = buttonOf(e.id !== undefined ? e.id : ev.id);
  if (!b) return;
  if (e.event === "emit" && now() >= ownUntil) {
    // A hood button pressed from HA or the Shelly app: count it, and ignore its echo for a moment.
    echoUntil = now() + 1500;
    apply(b);
  } else if (e.event === "receive" && CONFIG.remote === "ircode") fromRemote(b);
});

Timer.set(30000, true, function () {
  let t = now();
  turbo();
  if (CONFIG.hoodAutoOffMs > 0 && hood.level > 0 && t - hood.touched > CONFIG.hoodAutoOffMs) {
    setLevel(0);
    // The hob still wants the fan: switch it back on. Only once until the hob is heard again, in case the hob was
    // switched off without us hearing it.
    if (hob.fan > 0 && hob.fan < CONFIG.map.length && hob.t > revivedAt && enabled()) {
      revivedAt = t;
      setFan(CONFIG.map[hob.fan]);
    }
  }
  if (CONFIG.timerMs > 0 && hood.timer > 0 && t - hood.timer > CONFIG.timerMs) setLevel(0);
  if (CONFIG.leftOnMs > 0 && hood.level > 0 && queue.length === 0 && hob.fan <= 0 && hob.light !== 1 &&
      t - hood.touched > CONFIG.leftOnMs && t - hob.t > CONFIG.leftOnMs && enabled()) {
    let was = hood.level;
    setFan(0);
    emitAutoOff(was);
  }
  save();
});

// After a restart only "off" is trusted (also true after a power cut); a saved running level becomes unknown.
Shelly.call("KVS.Get", { key: CONFIG.kvsKey }, function (r) {
  if (r && r.value) {
    try {
      let z = JSON.parse(r.value);
      saved = r.value;
      if (z.o > 0 && z.o <= CONFIG.levels) hood.last = z.o;
      if (z.b === 0) hood.level = 0;
    } catch (err) { }
  }
  hood.touched = now();
  publish();
});
