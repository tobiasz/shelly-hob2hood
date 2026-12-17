# Hob²Hood infrared protocol

Notes from capturing an Electrolux induction hob (model EIS82441, automatic mode H5) with the Shelly IR Controller
Gen4 (`raw_receive`). They match the hob2hood decoder in [ESPHome](https://github.com/esphome/esphome/blob/dev/esphome/components/remote_base/hob2hood_protocol.h)
and the raw codes collected in [JameZUK/hob2hood-RAW-IR-Codes](https://github.com/JameZUK/hob2hood-RAW-IR-Codes).

## Frame

- 38 kHz carrier, 25 bit periods of about **725 µs**.
- Bit 0 is a start mark. Then three bytes, most significant bit first, **inverted** (a mark is 0, a space is 1):
  the command, the command + 1 and the command + 2. The last two work as a checksum.
- `raw_receive` reports runs of equal bits as one timing (signed µs, positive = mark), so the decoder divides each
  timing by 725 µs to get the number of bits.

## Commands

| Command | Meaning      |
|---------|--------------|
| `0xD2`  | light on     |
| `0xD5`  | light off    |
| `0xD8`  | fan off      |
| `0x6C`  | fan level 1  |
| `0x6F`  | fan level 2  |
| `0xE1`  | fan level 3  |
| `0x72`  | fan level 4  |

## How the hob sends

- Only on a change, repeated a few times about 1 s apart, then silent. The hob never says what the hood is doing
  and does not send its cooking power.
- In an automatic mode (H1–H6, see the hob's manual) the light comes on with the hob. The fan starts only when the
  hob detects boiling or frying, which can take many minutes; the hob's own hood button (each press one level up,
  after the top level off) sends fan commands at any time.
- After the hob is switched off: fan level 1 for an after-run, light off about 2 minutes later, fan off about
  10 minutes later.

## The tested hood remote ("pulse8")

Globalo Saredo remote: 8 marks of about 1370 µs; a space of about 1660 µs is 0 and about 5730 µs is 1; one bit per
button (power `0x02`, + `0x04`, − `0x08`, light `0x10`, timer `0x40`). The built-in `pulse8` decoder reads this
kind of remote. Any other remote can be followed through learned codes (`remote: "ircode"`).
