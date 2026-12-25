import { test } from "node:test";
import assert from "node:assert/strict";
import { authorize, safeChange } from "../mixer/policy.mjs";

test("faders can use their full range while stale and unverified values remain rejected", () => {
  const raw = { lock: "", "i.0.lock": 0, "i.0.mix": -20, "i.0.mute": 1 };
  const change = { key: "i.0.mix", from: -20, to: -10 };
  assert.doesNotThrow(() => safeChange(change, raw, [change.key], 0));
  assert.doesNotThrow(() => safeChange(change, raw, [change.key], -12));
  assert.throws(() => safeChange({ ...change, from: -21 }, raw, [change.key], 0), /changed on console/);
  assert.throws(() => safeChange(change, raw, [], 0), /not been verified/);
});

test("two graph settings can be sent together while permission checks still apply", () => {
  const admin = { uid: "fixture", roles: ["Administrator"] };
  const changes = [
    { key: "i.0.eq.b1.freq", from: 500, to: 600 },
    { key: "i.0.eq.b1.gain", from: 0, to: 2 },
  ];
  assert.doesNotThrow(() => authorize(admin, { action: "set", changes, confirm: true }));
  assert.throws(() => authorize(admin, { action: "set", changes: [...changes, { ...changes[0] }] }), /count/);
  assert.throws(() => authorize({ uid: "fixture", roles: ["Photography"] }, { action: "set", changes }), /Permission/);
});
