// Stepped hood with the default settings (Globalo Saredo). These scenarios reproduce what the bridge did on the
// author's hood, so a change in any of them is a change in real behaviour.
import { test } from "node:test";
import assert from "node:assert/strict";
import { boot, HOB, MIN } from "./harness.mjs";

const PULSE8 = { remote: "pulse8" };

test("off from KVS, hob fan 2 → one + to level 4", () => {
  const h = boot({ kvs: '{"b":0,"o":2}' });
  assert.equal(h.hood().level, 0);
  h.hobFrame(HOB.fan2);
  h.go(5000);
  assert.equal(h.presses(), "+");
  assert.equal(h.hood().level, 4);
});

test("a saved running level is not trusted: anchor +++ then down to the target", () => {
  const h = boot({ kvs: '{"b":3,"o":3}' });
  assert.equal(h.hood().level, -1);
  h.hobFrame(HOB.fan1);
  h.go(10000);
  assert.equal(h.presses(), "+++−−");
  assert.equal(h.hood().level, 2);
});

test("no KVS: unknown level, saved after 30 s", () => {
  const h = boot();
  assert.equal(h.hood().level, -1);
  h.go(31000);
  const sets = h.calls.filter((c) => c[0] === "KVS.Set").map((c) => [c[1].key, c[1].value]);
  assert.deepEqual(sets, [["hob2hood", '{"b":-1,"o":1}']]);
});

for (const [name, opts, pressPower] of [
  ["pulse8 decoder", PULSE8, (h) => h.pulse8(0x02)],
  ["learned code match", {}, (h) => h.received(200)],
]) {
  test(`fan left on from the remote (${name}) goes off after 10 min with the hob off`, () => {
    const h = boot({ kvs: '{"b":0,"o":2}', config: opts });
    pressPower(h);
    h.go(9 * MIN);
    assert.equal(h.hood().level, 2);
    assert.equal(h.presses(), "");
    h.go(2 * MIN);
    assert.equal(h.hood().level, 0);
    assert.equal(h.presses(), "−−");
    assert.deepEqual(h.eventNames(), ["remote", "auto_off"]);
    assert.deepEqual(h.events[0][1], { button: "power" });
    assert.deepEqual(h.events[1][1], { level: 2 });
  });
}

test("hob light on: a fan started from the remote keeps running; turbo 4 → 3", () => {
  const h = boot({ kvs: '{"b":0,"o":2}', config: PULSE8 });
  h.hobFrame(HOB.lightOn);
  h.go(3000);
  h.pulse8(0x04);
  h.go(20 * MIN);
  assert.equal(h.hood().level, 3);
  assert.equal(h.presses(), "L");
});

test("bridge switched off: listens only", () => {
  const h = boot({ kvs: '{"b":0,"o":2}', enabled: false, config: PULSE8 });
  h.pulse8(0x02);
  h.hobFrame(HOB.fan2);
  h.go(15 * MIN);
  assert.equal(h.hood().level, 2);
  assert.equal(h.presses(), "");
});

test("cooking: light, fan 1, fan 2, fan off, light off", () => {
  const h = boot({ kvs: '{"b":0,"o":2}' });
  h.hobFrame(HOB.lightOn); h.go(2000);
  h.hobFrame(HOB.fan1); h.go(5000);
  h.hobFrame(HOB.fan2); h.go(5000);
  h.hobFrame(HOB.fanOff); h.go(5000);
  h.hobFrame(HOB.lightOff); h.go(15 * MIN);
  assert.equal(h.presses(), "L−+++−−−−L");
  assert.equal(h.hood().level, 0);
  assert.equal(h.hood().light, false);
  assert.deepEqual(h.eventNames(), ["hob_light_on", "hob_fan_1", "hob_fan_2", "hob_fan_off", "hob_light_off"]);
});

test("commands queue up: unknown, fan 1 and right away fan 2", () => {
  const h = boot();
  h.hobFrame(HOB.fan1); h.go(1000);
  h.hobFrame(HOB.fan2); h.go(10000);
  assert.equal(h.presses(), "+++−−++");
  assert.equal(h.hood().level, 4);
});

test("unknown, + + + on the remote gives a known 4", () => {
  const h = boot({ config: PULSE8 });
  for (let i = 0; i < 3; i++) { h.pulse8(0x04); h.go(700); }
  assert.equal(h.hood().level, 4);
  h.hobFrame(HOB.fanOff); h.go(5000);
  assert.equal(h.presses(), "−−−−");
  assert.equal(h.hood().level, 0);
});

test("turbo is applied before counting presses, not only by the 30 s timer", () => {
  const h = boot({ kvs: '{"b":0,"o":2}' });
  h.go(15000);
  h.hobFrame(HOB.fan2);
  h.go(304000);
  h.hobFrame(HOB.fanOff);
  h.go(5000);
  assert.equal(h.presses(), "+−−−");
  assert.equal(h.hood().level, 0);
});

test("hood's own 2 h auto-off while the hob still wants the fan: switched back on, once per hob silence", () => {
  const h = boot({ kvs: '{"b":0,"o":2}' });
  h.hobFrame(HOB.fan1);
  h.go(119 * MIN);
  assert.equal(h.presses(), "−+");
  h.go(2 * MIN);
  assert.equal(h.presses(), "−+−+");
  assert.equal(h.hood().level, 2);
  // No hob frame since then: the next auto-off is believed, the hob may have been switched off unheard.
  h.go(121 * MIN);
  assert.equal(h.presses(), "−+−+");
  assert.equal(h.hood().level, 0);
  assert.deepEqual(h.eventNames(), ["hob_fan_1"]);
});

test("a hob repeat after the restart allows the next one", () => {
  const h = boot({ kvs: '{"b":0,"o":2}' });
  h.hobFrame(HOB.fan1);
  h.go(121 * MIN);
  h.hobFrame(HOB.fan1);
  h.go(121 * MIN);
  assert.equal(h.presses(), "−+−+−+");
  assert.equal(h.hood().level, 2);
});

test("hood's auto-off with the bridge switched off: not switched back on", () => {
  const h = boot({ kvs: '{"b":0,"o":2}' });
  h.hobFrame(HOB.fan1);
  h.go(MIN);
  h.setEnabled(false);
  h.go(121 * MIN);
  assert.equal(h.presses(), "−+");
  assert.equal(h.hood().level, 0);
});

test("hob repeats are reported to HA once", () => {
  const h = boot({ kvs: '{"b":0,"o":1}' });
  for (let i = 0; i < 4; i++) { h.hobFrame(HOB.fan1); h.go(1000); }
  assert.deepEqual(h.eventNames(), ["hob_fan_1"]);
  assert.equal(h.presses(), "−+");
});

test("a button pressed from HA counts once, its echo is ignored", () => {
  const h = boot({ kvs: '{"b":0,"o":1}' });
  h.emittedByHA(201);
  h.received(201);
  h.go(2000);
  assert.equal(h.hood().level, 4);
  h.received(202);
  assert.equal(h.hood().level, 3);
});

test("buttons pressed from HA 1 s apart all count, their echoes are ignored", () => {
  const h = boot({ kvs: '{"b":0,"o":1}' });
  h.emittedByHA(201); h.go(100); h.received(201); h.go(900);
  assert.equal(h.hood().level, 4);
  h.emittedByHA(202); h.go(100); h.received(202); h.go(900);
  assert.equal(h.hood().level, 3);
  h.emittedByHA(202); h.go(100); h.received(202); h.go(900);
  assert.equal(h.hood().level, 2);
  assert.equal(h.presses(), "");
});

test("the emit events of our own presses are not counted again", () => {
  const h = boot({ kvs: '{"b":0,"o":2}' });
  h.hobFrame(HOB.fan1);
  h.emittedByHA(202); h.go(700);
  h.emittedByHA(201); h.go(5000);
  assert.equal(h.presses(), "−+");
  assert.equal(h.hood().level, 2);
});

test("held remote button (repeats within 400 ms) counts once", () => {
  const h = boot({ kvs: '{"b":0,"o":1}' });
  h.received(201); h.go(100); h.received(201); h.go(100); h.received(201);
  assert.equal(h.hood().level, 4);
});

test("our own transmissions are not taken for the remote", () => {
  const h = boot({ kvs: '{"b":0,"o":1}' });
  h.hobFrame(HOB.fan2);
  h.received(201);
  h.go(5000);
  assert.equal(h.hood().level, 4);
  assert.equal(h.presses(), "+");
});

test("restart: off and the last level come back from KVS", () => {
  const h = boot({ kvs: '{"b":0,"o":3}', config: { kvsKey: "my_hood" } });
  assert.equal(h.hood().level, 0);
  assert.equal(h.hood().last, 3);
  assert.equal(h.calls.find((c) => c[0] === "KVS.Get")[1].key, "my_hood");
});

test("the estimate is published to the virtual components", () => {
  const h = boot({ kvs: '{"b":0,"o":1}' });
  h.hobFrame(HOB.fan2); h.go(2000);
  const last = h.calls.filter((c) => c[0] === "Number.Set").at(-1)[1];
  assert.deepEqual(last, { id: 200, value: 4 });
});
