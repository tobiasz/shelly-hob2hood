# Changelog

## 0.1.1 (unreleased)

- Hood buttons pressed from Home Assistant or the Shelly app less than 1.5 s apart all count now. Before, the
  window that ignores the echo of one press also swallowed the next press, and the level estimate went wrong.
- When the hood switches itself off after `hoodAutoOffMs` (2 h without a button) while the hob still wants the fan,
  the bridge switches it back on. The logs showed it twice in long cooking on fan 1: the hood was off by the
  estimate for about half an hour, until the hob sent a new command. Only once until the hob is heard again, so a hob switched off unheard does not
  keep the fan running.

## 0.1.0 (2026-12-17)

First version, from the bridge running on the author's hood since 16 December 2026.

- Hob²Hood decoding: light on / off, fan off, fan 1–4, reported to Home Assistant once per change.
- Stepped (+ / − / power) and direct (a button per level) hoods, with a mapping from hob to hood levels.
- Estimate of a stepped hood's level: own presses, presses from HA, the real remote (learned code match or the
  built-in `pulse8` decoder), turbo, the hood's auto-off and timer, an anchor from an unknown level, KVS over
  restarts.
- A fan left running while the hob is off is switched off after 10 minutes.
- `tools/upload.mjs` to upload the script from a computer.
