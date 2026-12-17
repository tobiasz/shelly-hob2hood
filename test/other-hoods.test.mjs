// Settings for hoods other than the tested one: direct remotes, separate light buttons, other stepped behaviour.
import { test } from "node:test";
import assert from "node:assert/strict";
import { boot, HOB, MIN } from "./harness.mjs";

const DIRECT = {
  mode: "direct",
  codes: { power: -1, plus: -1, minus: -1, timer: -1, light: 210, off: 211, levels: [212, 213, 214] },
  levels: 3,
  map: [0, 1, 2, 3, 3],
  turboMs: 0,
};
const DIRECT_SYMBOLS = { 210: "L", 211: "0", 212: "1", 213: "2", 214: "3" };

test("direct: one button per command, no anchor needed from unknown", () => {
  const h = boot({ config: DIRECT, symbols: DIRECT_SYMBOLS });
  h.hobFrame(HOB.fan2); h.go(2000);
  h.hobFrame(HOB.fan4); h.go(2000);
  h.hobFrame(HOB.fanOff); h.go(2000);
  assert.equal(h.presses(), "230");
  assert.equal(h.hood().level, 0);
});

test("direct: the remote's level buttons update the estimate", () => {
  const h = boot({ kvs: '{"b":0,"o":1}', config: DIRECT, symbols: DIRECT_SYMBOLS });
  h.received(213);
  assert.equal(h.hood().level, 2);
  assert.deepEqual(h.events.at(-1), ["remote", { button: "level_2" }]);
  h.received(211);
  assert.equal(h.hood().level, 0);
});

test("direct: a fan left on is switched off with the off button", () => {
  const h = boot({ kvs: '{"b":0,"o":1}', config: DIRECT, symbols: DIRECT_SYMBOLS });
  h.received(214);
  h.go(11 * MIN);
  assert.equal(h.presses(), "0");
  assert.equal(h.hood().level, 0);
});

test("separate light on / off buttons", () => {
  const h = boot({
    kvs: '{"b":0,"o":1}',
    config: { codes: { light: -1, lightOn: 220, lightOff: 221 } },
    symbols: { 220: "on", 221: "off" },
  });
  h.hobFrame(HOB.lightOn); h.go(2000);
  h.hobFrame(HOB.lightOff); h.go(2000);
  assert.equal(h.presses(), "onoff");
  assert.equal(h.hood().light, false);
});

test("light following can be switched off", () => {
  const h = boot({ kvs: '{"b":0,"o":1}', config: { light: false } });
  h.hobFrame(HOB.lightOn); h.go(2000);
  assert.equal(h.presses(), "");
});

test("stepped hood where + from off starts at level 1: anchor needs 4 presses", () => {
  const h = boot({ config: { plusFromOff: 1, minusFromOff: 0, turboMs: 0 } });
  h.hobFrame(HOB.fan1); h.go(10000);
  assert.equal(h.presses(), "++++−−");
  assert.equal(h.hood().level, 2);
});

test("stepped hood where + does nothing when off: anchor goes down to off with −", () => {
  const h = boot({ config: { plusFromOff: 0, minusFromOff: 0, powerOn: 1, turboMs: 0 } });
  h.hobFrame(HOB.fan2); h.go(10000);
  assert.equal(h.presses(), "−−−−⏻+++");
  assert.equal(h.hood().level, 4);
});

test("stepped hood where − stays at level 1: off with power", () => {
  const h = boot({ kvs: '{"b":0,"o":1}', config: { minusAtLowest: 1, plusFromOff: 1, minusFromOff: 0, turboMs: 0 } });
  h.hobFrame(HOB.fan2); h.go(5000);
  assert.equal(h.hood().level, 4);
  h.hobFrame(HOB.fanOff); h.go(5000);
  assert.equal(h.presses(), "++++⏻");
  assert.equal(h.hood().level, 0);
});

test("no turbo: the top level stays", () => {
  const h = boot({ kvs: '{"b":0,"o":1}', config: { turboMs: 0 } });
  h.hobFrame(HOB.fan2); h.go(30 * MIN);
  assert.equal(h.hood().level, 4);
});

test("the hood's own timer button: off after timerMs", () => {
  const h = boot({ kvs: '{"b":0,"o":1}' });
  h.hobFrame(HOB.lightOn); h.go(1000);
  h.hobFrame(HOB.fan1); h.go(5000);
  h.received(204);
  h.go(14 * MIN);
  assert.equal(h.hood().level, 2);
  h.go(2 * MIN);
  assert.equal(h.hood().level, 0);
});

test("remote following off: real remote presses are ignored", () => {
  const h = boot({ kvs: '{"b":0,"o":1}', config: { remote: "" } });
  h.received(201);
  h.pulse8(0x04);
  assert.equal(h.hood().level, 0);
});
