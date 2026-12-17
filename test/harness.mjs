// Runs the Shelly script in Node with a fake Shelly: virtual clock, timers, RPC calls, KVS and IR events.
import { readFileSync } from "node:fs";

export const SCRIPT_PATH = new URL("../hob2hood-ir-bridge.shelly.js", import.meta.url);
export const SCRIPT = readFileSync(SCRIPT_PATH, "utf8");
const MARKER = "// ---- end of settings ----";
export const MIN = 60000;

// Globalo Saredo remote as learned in the README example: ircode ids 200-204.
export const GLOBALO = { 200: "⏻", 201: "+", 202: "−", 203: "L", 204: "T" };

/**
 * Starts the script. Options: kvs (stored state string or null), enabled (bridge switch), config (CONFIG
 * overrides; `codes` is merged key by key), symbols (ircode id → character for presses()).
 */
export function boot({ kvs = null, enabled = true, config = {}, symbols = GLOBALO } = {}) {
  if (!SCRIPT.includes(MARKER)) throw new Error("settings marker missing");
  let clock = 1000;
  let on = enabled;
  let handler = null;
  const timers = [];
  const calls = [];
  const events = [];
  const Shelly = {
    getUptimeMs: () => clock,
    call(method, params, cb) {
      calls.push([method, params]);
      if (method === "KVS.Get" && cb) cb(kvs ? { value: kvs } : null);
    },
    emitEvent(name, data) { events.push([name, data]); },
    getComponentStatus: () => ({ value: on }),
    addEventHandler(h) { handler = h; },
  };
  const Timer = { set(ms, repeat, fn) { timers.push({ at: clock + ms, ms, repeat, fn }); return timers.length; } };
  const override =
    "if (__cfg) { for (var __k in __cfg) if (__k !== 'codes') CONFIG[__k] = __cfg[__k];" +
    " if (__cfg.codes) for (var __c in __cfg.codes) CONFIG.codes[__c] = __cfg.codes[__c]; }";
  const src = SCRIPT.replace(MARKER, MARKER + "\n" + override) +
    "\nreturn { hood: function () { return hood; }, hob: function () { return hob; }," +
    " queue: function () { return queue; }, config: CONFIG };";
  const state = new Function("Shelly", "Timer", "__cfg", src)(Shelly, Timer, config);

  const go = (ms) => {
    const end = clock + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const t = timers[0];
      if (!t || t.at > end) break;
      clock = t.at;
      if (t.repeat) t.at += t.ms;
      else timers.shift();
      t.fn();
    }
    clock = end;
  };

  // A Hob²Hood frame as the IR receiver reports it: signed µs, mark = positive.
  const hobFrame = (cmd) => {
    const bytes = [cmd, (cmd + 1) & 255, (cmd + 2) & 255];
    let bits = "1";
    for (const x of bytes) for (let k = 7; k >= 0; k--) bits += (x >> k) & 1 ? "0" : "1";
    const tm = [];
    for (let i = 0; i < bits.length;) {
      let j = i;
      while (j < bits.length && bits[j] === bits[i]) j++;
      tm.push((bits[i] === "1" ? 1 : -1) * 725 * (j - i));
      i = j;
    }
    handler({ info: { event: "raw_receive", timings: tm } });
  };
  // A Globalo-style "pulse8" remote frame.
  const pulse8 = (value) => {
    const tm = [];
    for (let k = 7; k >= 0; k--) { tm.push(1370); tm.push(-((value >> k) & 1 ? 5730 : 1660)); }
    handler({ info: { event: "raw_receive", timings: tm } });
  };
  // The real remote matched to a learned code, and a code pressed from HA.
  const received = (id) => handler({ component: "ircode:" + id, id, info: { component: "ircode:" + id, id, event: "receive" } });
  const emittedByHA = (id) => handler({ component: "ircode:" + id, id, info: { component: "ircode:" + id, id, event: "emit" } });

  const emitted = () => calls.filter((c) => c[0] === "IRCode.Emit").map((c) => c[1].id);
  const presses = () => emitted().map((id) => symbols[id] ?? `[${id}]`).join("");
  const eventNames = () => events.map((e) => e[0]);

  return {
    go, hobFrame, pulse8, received, emittedByHA, presses, emitted, events, eventNames, calls,
    hood: state.hood, hob: state.hob, queue: state.queue, config: state.config,
    setEnabled: (v) => { on = v; },
    now: () => clock,
  };
}

export const HOB = { lightOn: 0xD2, lightOff: 0xD5, fanOff: 0xD8, fan1: 0x6C, fan2: 0x6F, fan3: 0xE1, fan4: 0x72 };
