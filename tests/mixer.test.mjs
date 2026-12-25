import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { Control } from "../mixer/control.mjs";
import { Device, meters, project, version } from "../mixer/device.mjs";
import { authorize, endpoint, safeChange, permissions } from "../mixer/policy.mjs";
import { sign, verify } from "../mixer/ticket.mjs";
import relay from "../mixer/relay.mjs";

const admin = { name: "Test", roles: ["Administrator"], uid: "test", client: "a", exp: Date.now() + 60000 };
const operator = {
  ...admin,
  roles: ["Audio Operator"],
  uid: "audio",
  grant: { rights: ["status", "remote", "fader", "mute"], channels: ["i.0"] },
};
const change = { key: "i.0.mix", from: -12, to: -11 };
const set = { action: "set", changes: [change] };
const secret = randomBytes(48).toString("hex");
function fixture(t, verified = true) {
  const dir = mkdtempSync(join(tmpdir(), "iac-mixer-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ip = "192.168.1.141";
  const device = {
    ip,
    ready: true,
    epoch: "epoch",
    lastVU: Date.now(),
    raw: { version, lock: "", "i.0.lock": 0, "i.0.mix": -12, "i.0.mute": 1, "m.mix": -6, "m.lock": 0 },
    writes: 0,
    async snapshot() {
      return this.raw;
    },
    async setAndRead(key, value) {
      this.writes++;
      this.raw[key] = value;
      return value;
    },
  };
  const c = new Control(device, dir, {
    key: secret,
    addresses: [ip],
    verified: verified ? { [ip]: ["i.0.mix", "i.0.mute", "m.mix"] } : {},
  });
  c.bind("generation");
  const pack = (r, actor = admin) =>
    sign(
      {
        id: crypto.randomUUID(),
        actor,
        scope: "command",
        nonce: "generation",
        exp: Date.now() + 2300,
        request: { epoch: "epoch", ...r },
      },
      secret,
    );
  const run = async (r, actor) => c.accept(await pack(r, actor));
  return { c, device, run, pack };
}
test("no mixer rights for unrelated roles, no master or configuration for audio operators", () => {
  assert.deepEqual(permissions(["Photography", "Videographer", "toString"]), []);
  assert.throws(() => authorize(operator, { action: "configure" }));
  assert.throws(() => authorize({ ...admin, roles: ["Director"] }, set));
  assert.throws(() =>
    authorize(operator, { action: "set", changes: [{ ...change, key: "m.mix" }], confirm: true }),
  );
  assert.doesNotThrow(() => authorize(operator, set));
  assert.throws(() => authorize(admin, { action: "set", changes: [{ ...change, key: "m.mute", to: 1 }] }));
  assert.throws(() =>
    authorize(admin, { action: "set", changes: [{ ...change, key: "i.0.phantom", to: 1 }] }),
  );
  assert.throws(() => authorize(admin, { action: "set", changes: [{ ...change, to: NaN }] }));
});
test("reject invalid origins, arbitrary addresses and URLs", async () => {
  const r = await relay.fetch(
    new Request("https://example.org/monitor", {
      headers: { Upgrade: "websocket", Origin: "https://bad.example.org" },
    }),
    { MIXER_ORIGIN: "https://media.imamalicenter.org" },
  );
  assert.equal(r.status, 403);
  for (const value of ["127.0.0.1", "192.168.1.1@x", "192.168.1.999", "http://example.com", "192.168.1.1:80"])
    assert.throws(() => endpoint(value));
});
test("meter groups match mono and stereo widths, no private snapshot content escapes", () => {
  const levels = meters({
    "in.post": "AQIDBA==",
    "pl.post": "AQIDBAUG",
    "smp.post": "AP4=",
    "m.post": "/v8=",
  });
  assert.deepEqual(levels["i.2"], [3]);
  assert.deepEqual(levels["p.2"], [5, 6]);
  assert.deepEqual(levels.m, [254, 255]);
  assert.throws(() => meters({}));
  assert.deepEqual(
    project({
      lock: "secret",
      "m.mix": 0,
      "settings.ndi.ip": "private",
      "i.0.gain": 3,
      ip: "local",
      recFile: "hidden",
    }),
    { "m.mix": 0, "i.0.gain": 3 },
  );
});
test("received hardware deltas update state without transmitting a command", () => {
  const d = new Device();
  d.ready = true;
  d.raw = { "i.0.mute": 0, "i.0.mix": -5 };
  let updates = 0;
  d.on("state", () => updates++);
  d.receive('42["message",{"i.0.mute":1,"i.0.mix":-4}]');
  assert.equal(updates, 1);
  assert.equal(d.raw["i.0.mix"], -4);
});
test("matching hardware readback completes a control change without the fallback delay", async () => {
  const d = new Device();
  d.ready = true; d.lastVU = Date.now();
  d.raw = { version, "i.0.mix": -12 };
  let snapshots = 0;
  d.send = () => { d.raw["i.0.mix"] = -9; d.emit("state"); };
  d.snapshot = async () => { snapshots++; return d.raw; };
  assert.equal(await d.setAndRead("i.0.mix", -9), -9);
  assert.equal(snapshots, 0);
});
test("a change without an immediate readback still uses a full snapshot", async () => {
  const d = new Device();
  d.ready = true; d.lastVU = Date.now();
  d.raw = { version, "i.0.mix": -12 };
  let snapshots = 0;
  d.send = () => {};
  d.snapshot = async () => { snapshots++; return { ...d.raw, "i.0.mix": -9 }; };
  assert.equal(await d.setAndRead("i.0.mix", -9), -9);
  assert.equal(snapshots, 1);
});
test("authenticated messages reject tampering, expiry and reuse after reconnect", async (t) => {
  const { pack, c } = fixture(t);
  const token = await pack({ action: "take" });
  await assert.rejects(verify({ ...token, body: token.body + " " }, secret, "command", "generation"));
  await assert.rejects(
    verify(
      await sign({ scope: "command", nonce: "generation", exp: Date.now() - 1 }, secret),
      secret,
      "command",
      "generation",
    ),
  );
  await c.accept(token);
  await assert.rejects(c.accept(token));
  c.bind("another");
  await assert.rejects(c.accept(token));
  assert.equal(c.lock, null);
});
test("read-only by default and on firmware change or stale meters", async (t) => {
  const disabled = fixture(t, false);
  assert.equal((await disabled.run({ action: "take" })).ok, false);
  const { c, device } = fixture(t);
  device.raw.version = "other";
  assert.deepEqual(c.writable(), []);
  device.raw.version = version;
  device.lastVU = 0;
  assert.deepEqual(c.writable(), []);
});
test("locks, stale values and master confirmations remain enforced", async (t) => {
  const { run, device } = fixture(t);
  assert.equal((await run(set)).ok, false);
  await run({ action: "take" });
  for (const bad of [{ from: -20 }, { key: "m.mix", to: -5, from: -6 }])
    assert.equal((await run({ ...set, changes: [{ ...change, ...bad }] })).ok, false);
  assert.equal((await run({ ...set, epoch: "old" })).ok, false);
  assert.doesNotThrow(() => safeChange(change, device.raw, ["i.0.mix"], -12));
  device.raw.lock = "locked";
  assert.equal((await run(set)).ok, false);
  assert.equal(device.writes, 0);
});
test("a large fader move and a two-axis graph change are accepted", async (t) => {
  const { run, device, c } = fixture(t);
  await run({ action: "take" });
  assert.equal((await run({ ...set, changes: [{ ...change, to: -1 }] })).ok, true);
  device.raw["i.0.eq.b1.freq"] = 500;
  device.raw["i.0.eq.b1.gain"] = 0;
  c.settings.verified[device.ip].push("i.0.eq.b1.freq", "i.0.eq.b1.gain");
  const changes = [
    { key: "i.0.eq.b1.freq", from: 500, to: 600 },
    { key: "i.0.eq.b1.gain", from: 0, to: 2 },
  ];
  assert.equal((await run({ action: "set", changes, confirm: true })).ok, true);
  assert.equal(device.raw["i.0.eq.b1.freq"], 600);
  assert.equal(device.raw["i.0.eq.b1.gain"], 2);
});
test("matching readback required and failures retained in activity", async (t) => {
  const { c, device, run } = fixture(t);
  await run({ action: "take" });
  assert.equal((await run(set)).ok, true);
  device.setAndRead = async () => -11;
  assert.equal((await run({ ...set, changes: [{ ...change, from: -11, to: -10 }] })).ok, false);
  assert.equal(c.history[1].confirmed, -11);
  assert.equal(c.history[1].ok, false);
});
test("operator isolation, administrator override, no remote escalation", async (t) => {
  const { run, device } = fixture(t);
  await run({ action: "take" }, operator);
  assert.equal((await run(set, { ...operator, client: "another" })).ok, false);
  assert.equal((await run({ action: "override", confirm: true }, operator)).ok, false);
  assert.equal((await run({ action: "override", confirm: true })).ok, true);
  assert.equal((await run(set, operator)).ok, false);
  assert.equal(device.writes, 0);
});
test("presets use verified values and exact preview, no silent additional changes", async (t) => {
  const { c, run, device } = fixture(t);
  await run({ action: "save", name: "Friday Prayer" });
  const { id, values } = c.data.presets[0];
  assert.equal(values["i.0.lock"], undefined);
  await run({ action: "take" });
  device.raw["i.0.mix"] = -11;
  const request = { action: "recall", id, confirm: true, changes: [{ key: "i.0.mix", from: -11, to: -12 }] };
  assert.equal((await run({ ...request, confirm: false })).ok, false);
  assert.equal((await run(request)).ok, true);
  assert.equal(device.writes, 1);
  await run({ action: "duplicate", id, name: "Copy" });
  assert.equal(c.data.presets.length, 2);
  await run({ action: "rename", id, name: "Lecture" });
  assert.equal(c.data.presets[0].name, "Lecture");
  await run({ action: "delete", id });
  assert.equal(c.data.presets.length, 1);
});
test("repeated authorized test requests are not blocked by an operator rate limit", async (t) => {
  const { run } = fixture(t);
  for (let i = 0; i < 10; i++) assert.equal((await run({ action: "test" })).ok, true);
});
test("supervised tests require local enablement, administrator identity and confirmation", async (t) => {
  const { c, run, device } = fixture(t, false);
  const take = { action: "take", supervised: true, confirm: true };
  assert.equal((await run(take)).ok, false);
  c.settings.supervised = true;
  assert.equal((await run(take, operator)).ok, false);
  assert.equal((await run({ ...take, confirm: false })).ok, false);
  assert.equal((await run(take)).ok, true);
  assert.equal((await run(set)).ok, false);
  assert.equal((await run({ ...set, confirm: true }, operator)).ok, false);
  assert.equal(device.writes, 0);
  c.lock.until = Date.now() - 1;
  assert.equal((await run({ ...set, confirm: true }, operator)).ok, false);
  assert.equal((await run({ ...set, confirm: true })).ok, true);
  assert.equal(device.writes, 1);
});
test("string readback, Bluetooth, dynamics, effect and headphone tests use real field types on a fixture", async (t) => {
  const { c, run, device } = fixture(t, false);
  c.settings.supervised = true;
  const changes = [
    ["settings.bt.enabled", 0, 1],
    ["i.0.name", "Input", "Lectern"],
    ["i.0.eq.b1.gain", -1, 0],
    ["i.0.gate.thresh", -40, -41],
    ["i.0.comp.ratio", 2, 3],
    ["i.0.ds.thresh", -20, -19],
    ["f.0.time", 300, 320],
    ["f.1.predelay", 5, 6],
    ["a.0.auxMixMode", 0, 1],
    ["i.0.aux.0.value", -12, -11],
  ];
  Object.assign(device.raw, { "f.0.lock": 0, "f.1.lock": 0, "a.0.lock": 0 });
  for (const [key, from] of changes) device.raw[key] = from;
  assert.ok(!c.writable(true).includes("i.0.aux.0.value"));
  assert.equal((await run({ action: "take", supervised: true, confirm: true })).ok, true);
  for (const [key, from, to] of changes) {
    c.times = [];
    const result = await run({ action: "set", confirm: true, changes: [{ key, from, to }] });
    assert.equal(result.ok, true, key + " " + result.message);
    assert.equal(device.raw[key], to);
  }
  assert.equal(c.writable().length, 10);
  assert.equal(device.writes, 10);
});
test("unqualified text, Bluetooth and mode values are rejected", () => {
  for (const [key, from, to] of [
    ["i.0.name", "A", ""],
    ["i.0.name", "A", "bad\nname"],
    ["i.0.name", "A", "x".repeat(25)],
    ["settings.bt.enabled", 1, 2],
    ["a.0.auxMixMode", 0, 3],
    ["i.0.eq.hp.slope", 12, 13],
    ["i.0.phantom", 0, 1],
  ]) {
    assert.throws(() => authorize(admin, { action: "set", confirm: true, changes: [{ key, from, to }] }));
  }
});
