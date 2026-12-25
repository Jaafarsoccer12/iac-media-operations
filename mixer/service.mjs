import { join, resolve } from "node:path";
import { mkdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { Device } from "./device.mjs";
import { Control, append } from "./control.mjs";
async function proof(folder, nonce) {
  const identity = JSON.parse(readFileSync(join(folder, "identity.json"), "utf8"));
  const key = await crypto.subtle.importKey("jwk", identity, { name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
  ]);
  const body = JSON.stringify({ scope: "bridge", nonce, exp: Date.now() + 7000 });
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    new TextEncoder().encode(body),
  );
  return { body, signature: Buffer.from(signature).toString("base64") };
}

export function start(folder, settings) {
  mkdirSync(folder, { recursive: true });
  const device = new Device();
  const control = new Control(device, folder, settings);
  const log = (message) =>
    append(join(folder, "diagnostics.jsonl"), { at: new Date().toISOString(), message });
  let socket,
    retry,
    statusTimer,
    watching = false,
    stopped = false,
    since = 0,
    lastState = "",
    attempts = 0;
  function send(data) {
    if (socket?.readyState === 1 && socket.bufferedAmount < 250000) socket.send(JSON.stringify(data));
  }
  function status() {
    clearTimeout(statusTimer);
    statusTimer = null;
    if (watching) send(control.status());
  }
  device.on("state", () => {
    const state = device.ready ? "DLZ connected · " + device.raw.version : device.fault;
    if (state !== lastState) {
      log(state);
      lastState = state;
    }
    if (!statusTimer) statusTimer = setTimeout(status, 16);
  });
  device.on("vu", (levels) => {
    if (watching) send({ type: "vu", epoch: device.epoch, levels });
  });
  function connect() {
    if (stopped || !settings.url) return;
    if (
      settings.url !== "wss://media.imamalicenter.org/api/mixer/bridge" &&
      !/^ws:\/\/127\.0\.0\.1:\d+\/api\/mixer\/bridge$/.test(settings.url)
    )
      throw Error("WSS required");
    const ws = (socket = new WebSocket(settings.url));
    since = Date.now();
    ws.onmessage = async ({ data }) => {
      if (ws !== socket) return;
      since = Date.now();
      try {
        const msg = JSON.parse(data);
        if (msg.type === "challenge") {
          const ticket = await proof(folder, msg.nonce);
          if (ws === socket) send({ type: "auth", ticket });
        } else if (msg.type === "ready") {
          log("Relay authenticated");
          attempts = 0;
          settings.key = msg.commandKey;
          control.bind(msg.generation);
          watching = msg.watching;
          status();
        } else if (msg.type === "watch") {
          watching = true;
          status();
        } else if (msg.type === "idle") watching = false;
        else if (msg.type === "command") {
          const result = await control.accept(msg.command);
          if (ws === socket) {
            send(result);
            status();
          }
        }
      } catch {
        log("Relay request rejected");
      }
    };
    function disconnected() {
      if (ws !== socket) return;
      socket = null;
      watching = false;
      control.bind("");
      log("Relay disconnected");
      if (!stopped)
        retry = setTimeout(
          connect,
          Math.min(30000, 1000 * 2 ** Math.min(5, attempts++)) + Math.random() * 500,
        );
    }
    ws.onclose = ws.onerror = disconnected;
  }
  let lastCheck = Date.now(),
    lastHealth = 0;
  const pulse = setInterval(() => {
    if (socket && Date.now() - since > 12000) {
      socket.close();
      socket.onclose();
    }
    if (control.generation) {
      send({ type: "ping" });
      status();
    }
    if (watching && device.ready && !control.busy && !device.pending.size && Date.now() - lastCheck > 30000) {
      lastCheck = Date.now();
      const epoch = device.epoch;
      device.snapshot().catch(() => {
        if (device.epoch === epoch) device.retry("State refresh failed");
      });
    }
    if (Date.now() - lastHealth < 15000) return;
    lastHealth = Date.now();
    const brief = {
      at: new Date().toISOString(),
      ready: device.ready,
      frames: device.frames,
      last: device.last,
      latency: device.latency,
      relay: !!control.generation,
      writable: control.writable().length,
      supervised: settings.supervised === true,
      testable: settings.supervised === true ? control.writable(true).length : 0,
      watching,
    };
    writeFileSync(join(folder, "health.json"), JSON.stringify(brief));
  }, 3000);
  log("Service starting");
  device.start();
  connect();
  return {
    device,
    control,
    stop() {
      stopped = true;
      clearTimeout(retry);
      clearTimeout(statusTimer);
      clearInterval(pulse);
      socket?.close();
      device.stop();
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.dirname, "service.mjs")) {
  const folder = resolve(process.argv[2] || ".local/dlz");
  const path = join(folder, "connection.json");
  const settings = existsSync(path)
    ? JSON.parse(readFileSync(path, "utf8"))
    : { url: "", addresses: ["192.168.1.141"], verified: {} };
  const service = start(folder, settings);
  process.once("SIGINT", () => service.stop());
  process.once("SIGTERM", () => service.stop());
}
