import { endpoint, strips } from "./policy.mjs";
import { randomInt } from "node:crypto";
import { EventEmitter } from "node:events";
export const version = "16.09.2023 (1.1.x build 81)";
const readFields =
  /^(name|color|mix|mute|solo|pan|lock|gain|trim|src|procBypass|mixminus|send2usb|send2ndi|auxMixMode|includeFx|delay|phantom|autogain|amix|fxtype|bypass|time|feedback|lpf|predelay|(?:eq(?:\.(?:b[123]|hp))?|comp|ds|gate)\.(?:bypass|type|freq|gain|q|slope|thresh|range|depth|attack|hold|release|ratio|knee)|aux\.[0-3]\.(?:value2?|mute)|fx\.[01]\.value)$/;
export function project(raw) {
  const result = {};
  for (const [k, v] of Object.entries(raw)) {
    if (
      k === "version" ||
      k === "recState" ||
      k === "recTime" ||
      k === "settings.bt.enabled" ||
      k === "btStatus" ||
      k === "settings.rec.toComputer" ||
      strips.some((s) => k.startsWith(s + ".") && readFields.test(k.slice(s.length + 1)))
    ) {
      if (Number.isFinite(v)) result[k] = v;
      if (typeof v === "string") result[k] = v.slice(0, 72);
    }
  }
  return result;
}
export function meters(data) {
  const levels = {};
  for (const [key, prefix, count, width] of [
    ["in", "i", 4, 1],
    ["pl", "p", 3, 2],
    ["smp", "s", 1, 2],
    ["m", "m", 1, 2],
  ]) {
    const bytes = Buffer.from(data[key + ".post"] ?? "", "base64");
    if (bytes.length !== count * width) throw Error("Meter layout mismatch");
    for (let i = 0; i < count; i++)
      levels[count === 1 ? prefix : prefix + "." + i] = Array.from(
        bytes.subarray(i * width, (i + 1) * width),
      );
  }
  return levels;
}
export class Device extends EventEmitter {
  raw = {};
  ready = false;
  last = 0;
  latency = null;
  attempts = 0;
  frames = 0;
  fault = "Waiting for mixer";
  epoch = crypto.randomUUID();
  pending = new Map();
  constructor(ip = "192.168.1.141") {
    super();
    this.ip = endpoint(ip);
  }
  start() {
    this.stop();
    const ws = (this.socket = new WebSocket("ws://" + this.ip + "/socket.io/?EIO=4&transport=websocket"));
    const since = Date.now();
    this.watch = setInterval(() => {
      if (Date.now() - (this.ready ? this.lastVU : since) > 5000) this.retry("Mixer stream timed out");
    }, 1000);
    ws.onerror = () => {
      if (this.socket === ws) this.retry("Mixer connection failed");
    };
    ws.onclose = () => {
      if (this.socket === ws) this.retry("Mixer disconnected");
    };
    ws.onmessage = ({ data }) => {
      if (this.socket !== ws) return;
      try {
        this.receive(data);
      } catch {
        this.retry("Unrecognized mixer response");
      }
    };
  }
  retry(reason) {
    this.stop();
    this.fault = reason;
    this.emit("state");
    this.timer = setTimeout(
      () => this.start(),
      Math.min(15000, 500 * 2 ** Math.min(5, this.attempts++)) + Math.random() * 200,
    );
  }
  stop() {
    clearTimeout(this.timer);
    clearInterval(this.watch);
    const ws = this.socket;
    this.socket = null;
    ws?.close();
    this.ready = false;
    this.raw = {};
    this.latency = null;
    this.epoch = crypto.randomUUID();
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(Error("Connection lost"));
    }
    this.pending.clear();
  }
  send(data) {
    if (this.socket?.readyState !== 1) throw Error("Socket offline");
    this.socket.send("42" + JSON.stringify(["message", data]));
  }
  snapshot() {
    const id = randomInt(1, 2147483647);
    return new Promise((resolve, reject) => {
      if (this.pending.size) return reject(Error("Snapshot busy"));
      this.send({ cmd: "INIT", id, args: {} });
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(Error("No readback from mixer"));
      }, 1800);
      this.pending.set(id, { resolve, reject, timer, start: Date.now() });
    });
  }
  receive(s) {
    if (typeof s !== "string" || s.length > 1000000) throw Error();
    if (s[0] === "0") return this.socket.send("40");
    if (s === "2") return this.socket.send("3");
    if (s.startsWith("40")) {
      const ws = this.socket;
      this.snapshot().catch(() => {
        if (this.socket === ws) this.retry("No initial mixer state");
      });
      return;
    }
    if (s.startsWith("41") || s.startsWith("44")) return this.retry("Socket.IO unavailable");
    if (!s.startsWith("42")) return;
    const [event, payload] = JSON.parse(s.slice(2));
    if (event !== "message") return;
    for (const msg of Array.isArray(payload) ? payload : [payload]) {
      if (msg.cmd === "INIT") {
        const pending = this.pending.get(msg.id);
        if (!pending) continue;
        const raw = msg.data;
        if (
          !Number.isFinite(raw?.["m.mix"]) ||
          !Number.isFinite(raw["i.3.mix"]) ||
          typeof raw.version !== "string"
        )
          throw Error();
        this.pending.delete(msg.id);
        clearTimeout(pending.timer);
        this.raw = raw;
        this.last = Date.now();
        this.latency = this.last - pending.start;
        if (!this.ready) this.lastVU = this.last;
        this.ready = true;
        this.attempts = 0;
        this.fault = "";
        pending.resolve(raw);
        this.emit("state");
      } else if (this.ready && msg.cmd === "VU") {
        const levels = meters(msg.data);
        this.last = this.lastVU = Date.now();
        this.frames++;
        this.emit("vu", levels);
      } else if (this.ready && msg.id === undefined && !msg.cmd) {
        let changed = false;
        for (const [key, value] of Object.entries(msg)) {
          if (Object.hasOwn(this.raw, key) && this.raw[key] !== value) {
            this.raw[key] = value;
            if (key === "lock" || Object.keys(project({ [key]: value })).length) changed = true;
          }
        }
        if (changed) {
          this.last = Date.now();
          this.emit("state");
        }
      }
    }
  }
  async setAndRead(key, value) {
    if (!this.ready || this.raw.version !== version || Date.now() - this.lastVU > 1500)
      throw Error("No recent compatible hardware state");
    const epoch = this.epoch;
    const changed = await new Promise((resolve, reject) => {
      const cleanup = () => { clearTimeout(timer); this.off("state", onState); };
      const onState = () => {
        if (epoch !== this.epoch || !this.ready) { cleanup(); reject(Error("Connection changed. Result unknown.")); }
        else if (this.raw[key] === value) { cleanup(); resolve(true); }
      };
      const timer = setTimeout(() => { cleanup(); resolve(false); }, 100);
      this.on("state", onState);
      try { this.send({ [key]: value }); } catch (error) { cleanup(); reject(error); }
    });
    if (epoch !== this.epoch) throw Error("Connection changed. Result unknown.");
    if (changed) return this.raw[key];
    const fresh = await this.snapshot();
    return fresh[key];
  }
}
