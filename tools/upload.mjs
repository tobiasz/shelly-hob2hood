#!/usr/bin/env node
// Uploads the bridge script to a Shelly over the local network and starts it.
//
//   node tools/upload.mjs <shelly-address> [--id <script id>] [--name <script name>] [--file <path>]
//
// Without --id it looks for a script with the given name (default "hob2hood") and creates it if needed. The script
// is set to start on boot. Devices with authentication enabled are not supported: use the web UI instead.
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const host = args[0];
if (!host || host.startsWith("--")) {
  console.error("usage: node tools/upload.mjs <shelly-address> [--id <script id>] [--name <name>] [--file <path>]");
  process.exit(2);
}
const file = opt("--file", new URL("../hob2hood-ir-bridge.shelly.js", import.meta.url));
const name = opt("--name", "hob2hood");
const code = readFileSync(file, "utf8");
const url = `http://${host}/rpc`;

async function rpc(method, params = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        body: JSON.stringify({ id: 1, method, params }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 401) throw Object.assign(new Error("the device asks for a password"), { fatal: true });
      const body = await res.json();
      if (body.error) throw Object.assign(new Error(`${method}: ${body.error.message}`), { rpc: body.error });
      return body.result;
    } catch (err) {
      if (err.fatal || err.rpc || attempt >= 4) throw err;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

async function download(id) {
  let offset = 0;
  let buf = Buffer.alloc(0);
  for (;;) {
    const r = await rpc("Script.GetCode", { id, offset, len: 2048 });
    const chunk = Buffer.from(r.data, "utf8");
    buf = Buffer.concat([buf, chunk]);
    offset += chunk.length;
    if (!r.left) return buf.toString("utf8");
  }
}

let id = opt("--id") !== undefined ? Number(opt("--id")) : undefined;
if (id === undefined) {
  const { scripts } = await rpc("Script.List");
  const found = scripts.find((s) => s.name === name);
  id = found ? found.id : (await rpc("Script.Create", { name })).id;
  console.log(found ? `updating script ${id} "${name}"` : `created script ${id} "${name}"`);
}

await rpc("Script.Stop", { id }).catch(() => {});
for (let i = 0; i < code.length; i += 800) {
  await rpc("Script.PutCode", { id, code: code.slice(i, i + 800), append: i > 0 });
}
await rpc("Script.SetConfig", { id, config: { enable: true } });
await rpc("Script.Start", { id });
await new Promise((r) => setTimeout(r, 2000));

const status = await rpc("Script.GetStatus", { id });
const same = (await download(id)) === code;
console.log(`uploaded ${Buffer.byteLength(code)} bytes, verified: ${same}, running: ${status.running}`);
if (status.errors?.length) console.log("errors:", status.errors.join(", "));
process.exit(same && status.running ? 0 : 1);
