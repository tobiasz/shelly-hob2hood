// Checks on the script text itself: limits of Home Assistant and of the Shelly script engine.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SCRIPT } from "./harness.mjs";

const EVENT = /Shelly\s*\.\s*emitEvent\s*\(\s*["'`](\w*)/g; // the pattern Home Assistant's Shelly integration uses
const HA_SCAN_BYTES = 5120;                                   // MAX_SCRIPT_SIZE in homeassistant/components/shelly

const bytes = Buffer.from(SCRIPT, "utf8");
const names = (text) => [...text.matchAll(EVENT)].map((m) => m[1]);

test("Home Assistant sees every event type (all emitEvent calls in the first 5120 bytes)", () => {
  const head = bytes.subarray(0, HA_SCAN_BYTES).toString("utf8");
  const all = names(SCRIPT);
  assert.deepEqual(names(head), all);
  assert.deepEqual([...new Set(all)].sort(), [
    "auto_off", "hob_fan_1", "hob_fan_2", "hob_fan_3", "hob_fan_4", "hob_fan_off", "hob_light_off", "hob_light_on",
    "remote",
  ]);
});

test("the script fits comfortably on the device", () => {
  assert.ok(bytes.length < 20000, `script is ${bytes.length} bytes`);
});

test("only syntax the Shelly script engine is known to run", () => {
  const code = SCRIPT.replace(/\/\/.*$/gm, "").replace(/"(?:[^"\\]|\\.)*"/g, '""');
  for (const [what, re] of [
    ["arrow function", /=>/],
    ["template literal", /`/],
    ["const", /\bconst\b/],
    ["class", /\bclass\b/],
    ["for...of", /\bfor\s*\([^)]*\bof\b/],
    ["spread", /\.\.\./],
    ["async", /\basync\b|\bawait\b/],
  ]) assert.doesNotMatch(code, re, what);
});
