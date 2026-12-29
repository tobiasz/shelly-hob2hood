# shelly-hob2hood

Let a hob with **Hob²Hood** control a cooker hood that only has an **infrared remote**, with one off-the-shelf
[Shelly IR Controller Gen4](https://www.shelly.com/products/shelly-ir-controller-gen4) and a script. No soldering,
no ESP board.

Hobs from Electrolux, AEG, Zanussi and others send infrared commands to the hood when you cook: light on, fan level
1–4, fan off. Hoods of other brands do not understand them. The Shelly sits in the kitchen, hears the hob, and
presses the right buttons of your hood remote by infrared.

- **Hob fan level → hood fan level**, with your own mapping.
- **Light follows the hob** (on with the hob, off after cooking).
- **Hoods with + / − remotes** (no feedback): the script keeps an estimate of the fan level and counts presses.
  It follows the real remote, the hood's own turbo and timers, and finds a known level again after a restart.
- **Hoods with one button per level**: one press per command.
- **A fan left running** while the hob is off is switched off after 10 minutes (configurable).
- **Home Assistant**: the fan level, the light, an on/off switch for the bridge and every hob command as events,
  through the Shelly integration. Home Assistant is optional; the bridge runs on the Shelly alone.

Tested on an Electrolux EIS82441 hob with a Globalo Saredo hood (attic turbine, + / − remote); following the real
remote works both through learned code matching (`remote: "ircode"`) and the built-in decoder. Other hoods so far
only in the simulation tests: reports are welcome.

Not affiliated with Electrolux. Hob²Hood is a trademark of AB Electrolux.

## Will it work with my hood?

| Your hood | Works? |
|---|---|
| Infrared remote with **+ / − / power** | Yes. Describe how the buttons behave in `CONFIG` (defaults = Globalo Saredo). |
| Infrared remote with **a button per level** (1, 2, 3, off) | Yes, `mode: "direct"`. |
| Radio remote (433 MHz, e.g. Novy) | No: the Shelly sends infrared only. |
| No remote, only a panel | No: that needs a relay, not infrared. |
| Hob²Hood built in (Electrolux, AEG) | You do not need this. |

## What you need

- A **Shelly IR Controller Gen4**, tested on firmware 2.2.2. The IR API is marked as a preview by Shelly and may
  change.
- A hob with Hob²Hood switched to an automatic mode (H1–H6, see the hob's manual).
- The hood's infrared remote, to teach its buttons to the Shelly.

## Setup

### 1. Place the Shelly

The Shelly must see the hob's infrared (the hob sends upwards, towards the hood) and the hood must see the Shelly.
Reflections work well: a Shelly lying on the side of the cooking area receives clean frames. Keep it out of the
steam and heat column right above the pots. Mount it so that it cannot fall and strain-relieve the cable.

### 2. Learn the hood remote

In the Shelly app or the device's web UI, learn each button of the hood remote as an IR code. Shelly stores learned
codes as components `ircode:200`, `ircode:201`, … Write down which id is which button (the web UI shows them, or
`http://<shelly>/rpc/Shelly.GetComponents`). Then press each learned code once from the app and check that the
hood reacts.

### 3. Create the virtual components

The script uses three virtual components (web UI → Components → add a virtual component). You may skip the
number and the light boolean (set their ids to `-1`), but the enable switch is recommended.

| Default id | Type | Purpose | Suggested view |
|---|---|---|---|
| `boolean:200` | boolean | bridge on/off: when off, the script only listens | toggle (a switch in HA) |
| `number:200` | number, −1 to number of levels | estimated hood fan level (−1 = unknown) | label (a sensor in HA) |
| `boolean:201` | boolean | estimated hood light | label (a binary sensor in HA) |

Or by RPC, for example:

```sh
curl -s -X POST http://<shelly>/rpc -d '{"id":1,"method":"Virtual.Add","params":{"type":"boolean","id":200,"config":{"name":"Hood from hob"}}}'
curl -s -X POST http://<shelly>/rpc -d '{"id":1,"method":"Boolean.Set","params":{"id":200,"value":true}}'
```

### 4. Turn on raw receive

```sh
curl -s -X POST http://<shelly>/rpc -d '{"id":1,"method":"IR.SetConfig","params":{"config":{"raw_receive":true}}}'
```

### 5. Configure and upload the script

Edit `CONFIG` at the top of [`hob2hood-ir-bridge.shelly.js`](hob2hood-ir-bridge.shelly.js): at least `codes`
(your learned ids) and, for a + / − hood, how its buttons behave. Then either paste the script in the web UI
(Scripts → create, paste, save, enable "run on startup", start), or upload it from a computer with Node.js 22+:

```sh
node tools/upload.mjs <shelly-address>
```

### 6. Test

Switch the hob on: the hood light should come on. Press the hob's hood button: the fan should follow. Switch the
hob off: about 10 minutes later the hob sends "fan off" and the hood stops.

## Configuration

| Setting | Default | Meaning |
|---|---|---|
| `enableId`, `levelId`, `lightId` | `200`, `200`, `201` | virtual components (step 3), `-1` = not used |
| `mode` | `"stepped"` | `"stepped"` (+ / − / power) or `"direct"` (a button per level) |
| `codes` | `200`–`204` | learned ids: `power`, `plus`, `minus`, `light`, `timer`; for direct remotes `off` and `levels: [id for level 1, …]`; `lightOn` / `lightOff` if the remote has separate light buttons; `-1` = no such button |
| `levels` | `4` | fan levels of the hood |
| `map` | `[0, 2, 4, 4, 4]` | hood level for hob fan off, 1, 2, 3, 4. Use `[0, 1, 2, 3, 4]` for one to one |
| `light` | `true` | follow the hob's light commands |
| `plusFromOff` | `4` | level after "+" when the hood is off (`0` = "+" does nothing then) |
| `minusFromOff` | `1` | level after "−" when off (`0` = nothing) |
| `minusAtLowest` | `0` | level after "−" at level 1 (`0` = the fan turns off) |
| `powerOn` | `0` | level after power when off (`0` = the last level) |
| `turboMs` | 5 min | the top level drops by one after this (`0` = no turbo) |
| `hoodAutoOffMs` | 2 h | the hood switches itself off after this without any button (`0` = never); if the hob still wants the fan, the bridge switches it back on, once until the hob is heard again |
| `timerMs` | 15 min | the remote's timer button switches off after this |
| `leftOnMs` | 10 min | switch off a fan left running while the hob is off (`0` = never) |
| `pressGapMs` | 700 ms | time between presses; raise it if the hood misses some |
| `remote` | `"ircode"` | how the real remote is followed: `"ircode"` (it matches a learned code), `"pulse8"` (built-in decoder for one-bit-per-button remotes like Globalo), `""` (not at all) |
| `kvsKey` | `"hob2hood"` | where the estimate is kept over a restart |

## How the + / − estimate works

A + / − remote does not tell the Shelly what the hood is doing, so the script keeps an estimate from everything it
knows: its own presses, presses from Home Assistant or the Shelly app, the real remote, the hood's turbo, auto-off
and timer. To reach a target level it counts the presses from the estimate. Several commands in a row are planned
on top of the presses still waiting in the queue.

When the level is unknown (first start, or after a restart while the fan was running) the script first presses one
button enough times to reach a level that is certain (the "anchor"; on the Globalo: three times "+" gives level 4),
then goes to the target. After a restart only "off" is trusted, because it is also true after a power cut.

The hood's touch panel is invisible to the Shelly. If someone uses the panel, the estimate can be wrong until the
next anchor or until the fan is switched off by the bridge.

## Home Assistant

With the [Shelly integration](https://www.home-assistant.io/integrations/shelly/) the virtual components appear as
entities, and the script gets an event entity with these types:

| Event | When |
|---|---|
| `hob_light_on`, `hob_light_off` | the hob sent a light command |
| `hob_fan_off`, `hob_fan_1` … `hob_fan_4` | the hob sent a fan command (once per change; the hob repeats them) |
| `remote` | the real remote was pressed, data `button` (`power`, `plus`, `minus`, `light`, `timer`, `level_N`, …) |
| `auto_off` | a fan left running was switched off, data `level` |

The integration finds event types by reading only the **first 5120 bytes** of a script
([documented here](https://www.home-assistant.io/integrations/shelly/#event-entities-generation-2)). Keep every
`Shelly.emitEvent` call in the functions at the top, or the event entity becomes unavailable after the next reload;
`npm test` checks this.

## Development

```sh
npm test
```

The tests run the script in Node with a simulated Shelly (clock, timers, KVS, IR events). The stepped scenarios
reproduce the behaviour on the tested hood. The script uses only syntax known to run on the Shelly script engine
(no arrow functions, template literals, `const` or classes); a test checks that too. The protocol is described in
[docs/protocol.md](docs/protocol.md).

## Credits

The Hob²Hood frame format matches the decoder in [ESPHome](https://github.com/esphome/esphome) and the work of
[JameZUK/hob2hood-RAW-IR-Codes](https://github.com/JameZUK/hob2hood-RAW-IR-Codes) and
[tuxedo0801/Arduino-Hob2Hood](https://github.com/tuxedo0801/Arduino-Hob2Hood). No code was copied.

## License

[MIT](LICENSE)
