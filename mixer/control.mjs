import { readFileSync, writeFileSync, renameSync, existsSync, appendFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  authorize,
  endpoint,
  safeChange,
  spec,
  eligible,
  requireRight,
  effective,
  allowedKey,
} from "./policy.mjs";
import { project, version } from "./device.mjs";
import { verify } from "./ticket.mjs";

function label(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 60)
    throw Error("Enter a name up to 60 characters");
  return value.trim();
}
function read(file, fallback) {
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : fallback;
}
function write(file, data) {
  writeFileSync(file + ".tmp", JSON.stringify(data, null, 2), { mode: 0o600 });
  renameSync(file + ".tmp", file);
}
export function append(file, data) {
  if (existsSync(file) && statSync(file).size > 4_000_000) renameSync(file, file + ".1");
  appendFileSync(file, JSON.stringify(data) + "\n", { mode: 0o600 });
}

export class Control {
  seen = new Map();
  lock = null;
  busy = false;
  generation = "";
  constructor(device, folder, settings) {
    this.device = device;
    this.settings = settings;
    this.db = join(folder, "mixer.json");
    this.log = join(folder, "activity.jsonl");
    this.data = read(this.db, {
      config: { name: "Mackie DLZ Creator", ip: device.ip, ceiling: 0 },
      presets: [],
    });
    device.ip = endpoint(this.data.config.ip);
    if (!settings.addresses.includes(device.ip)) throw Error("Unapproved address");
    this.history = existsSync(this.log)
      ? readFileSync(this.log, "utf8")
          .trim()
          .split("\n")
          .slice(-30)
          .map((s) => JSON.parse(s))
          .reverse()
      : [];
  }
  writable(supervised = false) {
    const d = this.device;
    if (!d.ready || d.raw.version !== version || d.raw.lock !== "" || Date.now() - d.lastVU > 1500) return [];
    const keys =
      supervised && this.settings.supervised === true
        ? Object.keys(project(d.raw))
        : [
            ...new Set([
              ...(this.settings.verified[d.ip] ?? []),
              ...(this.data.confirmed?.[d.ip + "@" + version] ?? []),
            ]),
          ];
    return keys.filter((k) => eligible(d.raw, k));
  }
  currentLock() {
    if (this.lock && (this.lock.until < Date.now() || this.lock.epoch !== this.device.epoch))
      this.lock = null;
    return this.lock;
  }
  status() {
    const d = this.device;
    return {
      type: "status",
      epoch: d.epoch,
      ready: d.ready,
      last: d.last,
      latency: d.latency,
      frames: d.frames,
      fault: d.fault,
      attempts: d.attempts,
      lock: this.currentLock(),
      name: this.data.config.name,
      config: { ...this.data.config, addresses: this.settings.addresses },
      values: project(d.raw),
      writable: this.writable(),
      supervisedKeys: this.settings.supervised === true ? this.writable(true) : [],
      history: this.history,
      presets: this.data.presets
        .filter((p) => p.ip === d.ip)
        .map(({ id, name, values }) => ({ id, name, values })),
    };
  }
  audit(entry) {
    const event = { at: new Date().toISOString(), ...entry };
    append(this.log, event);
    this.history.unshift(event);
    this.history.length = Math.min(30, this.history.length);
  }
  bind(generation) {
    this.generation = generation;
    this.lock = null;
    this.seen.clear();
  }
  async accept(ticket) {
    const generation = this.generation;
    const message = await verify(ticket, this.settings.key, "command", generation);
    const { id, actor, request: r, exp } = message;
    const now = Date.now();
    if (
      !generation ||
      generation !== this.generation ||
      !id ||
      this.seen.has(id) ||
      exp > now + 3500 ||
      actor.exp < exp
    )
      throw Error("Rejected command");
    for (const [key, expires] of this.seen) if (expires < now) this.seen.delete(key);
    this.seen.set(id, exp);
    const event = { uid: actor.uid, name: actor.name, action: r.action, id };
    const result = { type: "result", client: actor.client, ok: false };
    let acquired = false;
    try {
      authorize(actor, r);
      if (this.busy) throw Error("Another operation is pending");
      this.busy = acquired = true;
      const guard = () => {
        if (exp <= Date.now() || generation !== this.generation || r.epoch !== this.device.epoch)
          throw Error("Request expired or device reconnected");
      };
      guard();
      const details = await this.run(actor, r, guard, event);
      this.audit({ ...event, ok: true, details });
      return { ...result, ok: true, message: details };
    } catch (e) {
      this.audit({ ...event, ok: false, error: e.message });
      return { ...result, message: e.message };
    } finally {
      if (acquired) this.busy = false;
    }
  }
  async run(actor, r, guard, event) {
    const device = this.device;
    const { action } = r;
    let lock = this.currentLock();
    let mine = lock?.client === actor.client && lock?.uid === actor.uid;
    if (action === "test") {
      if (!device.ready) throw Error("Mixer is offline");
      await device.snapshot();
      return "Snapshot received in " + device.latency + " ms";
    }
    if (action === "override") {
      if (!r.confirm) throw Error("Confirmation required");
      this.lock = null;
      return "Control lock cleared";
    }
    if (action === "release") {
      if (!mine) throw Error("No control lock");
      this.lock = null;
      return "Controls locked";
    }
    if (lock && !mine) throw Error("In use by another operator");
    if (action === "take") {
      const supervised = r.supervised === true;
      if (supervised) {
        requireRight(actor, "override");
        if (this.settings.supervised !== true || r.confirm !== true) throw Error("Hardware test disabled");
      }
      if (!this.writable(supervised).some((k) => allowedKey(effective(actor), k)))
        throw Error("Read-only console");
      this.lock = {
        name: actor.name,
        uid: actor.uid,
        client: actor.client,
        epoch: device.epoch,
        supervised,
        until: Date.now() + 60000,
      };
      return "Control granted for one minute";
    }
    if (action === "configure" || action === "reconnect") {
      if (action === "configure") {
        const ip = endpoint(r.ip);
        if (
          !this.settings.addresses.includes(ip) ||
          !Number.isFinite(r.ceiling) ||
          r.ceiling > 0 ||
          r.ceiling < -60
        )
          throw Error("Check address and output ceiling");
        const config = { ip, name: label(r.name), ceiling: r.ceiling };
        write(this.db, { ...this.data, config });
        this.data.config = config;
        if (ip === device.ip) return "Connection preferences saved";
        device.ip = ip;
      }
      this.lock = null;
      device.start();
      return "Reconnecting. Waiting for hardware.";
    }
    const presets = this.data.presets;
    const index = presets.findIndex((p) => p.id === r.id && p.ip === device.ip);
    const prior = presets[index];
    if (["delete", "rename", "duplicate", "save"].includes(action)) {
      if ((action !== "save" || r.id) && !prior) throw Error("Preset not found");
      const next = presets.slice();
      if (action === "delete") next.splice(index, 1);
      else {
        const name = label(r.name);
        if (action === "rename") next[index] = { ...prior, name };
        else {
          if (action === "save") {
            if (!device.ready) throw Error("Mixer offline");
            await device.snapshot();
            guard();
          }
          const values =
            action === "duplicate"
              ? prior.values
              : Object.fromEntries(
                  this.writable()
                    .filter((k) => allowedKey(effective(actor), k))
                    .map((k) => [k, device.raw[k]])
                    .filter(
                      ([k, v]) =>
                        Number.isFinite(v) &&
                        spec(k).field !== "bt.enabled" &&
                        v >= spec(k).min &&
                        v <= spec(k).max,
                    ),
                );
          if (Object.keys(values).length > 48)
            throw Error("More than 48 settings. Select a smaller group to save.");
          if (!Object.keys(values).length) throw Error("No verified settings available");
          const preset = { id: crypto.randomUUID(), name, ip: device.ip, values };
          if (action === "save" && prior) next[index] = preset;
          else next.push(preset);
        }
      }
      if (next.length > 24) throw Error("Preset limit reached");
      write(this.db, { ...this.data, presets: next });
      this.data.presets = next;
      return "Preset " + (action === "delete" ? "deleted" : "saved");
    }
    if (
      !lock &&
      action === "set" &&
      r.confirm === true &&
      this.settings.supervised === true &&
      effective(actor).rights.includes("override") &&
      device.ready
    ) {
      lock = this.lock = {
        name: actor.name,
        uid: actor.uid,
        client: actor.client,
        epoch: device.epoch,
        supervised: true,
        until: Date.now() + 60000,
      };
      mine = true;
    }
    if (!mine || !device.ready) throw Error("Take control first");
    if (lock.supervised) {
      requireRight(actor, "override");
      if (this.settings.supervised !== true || action !== "set" || r.confirm !== true)
        throw Error("Only confirmed individual tests are allowed");
    }
    await device.snapshot();
    guard();
    if (action === "recall") {
      if (!prior) throw Error("Preset not found");
      const proposed = Object.entries(prior.values).filter(([k, v]) => device.raw[k] !== v);
      if (
        proposed.length !== r.changes.length ||
        r.changes.some(({ key, to }) => prior.values[key] !== to || device.raw[key] === to)
      )
        throw Error("Preview changed. Review again.");
    }
    for (const change of r.changes)
      safeChange(change, device.raw, this.writable(lock.supervised), this.data.config.ceiling);
    for (const change of r.changes) {
      guard();
      if (this.currentLock() !== lock) throw Error("Control expired");
      safeChange(change, device.raw, this.writable(lock.supervised), this.data.config.ceiling);
      const item = {
        ...event,
        key: change.key,
        from: change.from,
        to: change.to,
        confirmed: null,
        ok: false,
      };
      this.audit({ ...item, ok: null, details: "Requested" });
      try {
        const confirmed = await device.setAndRead(change.key, change.to);
        item.confirmed = confirmed;
        if (
          typeof change.to === "string"
            ? confirmed !== change.to
            : !Number.isFinite(confirmed) || Math.abs(confirmed - change.to) > 0.0001
        )
          throw Error("Readback differs. Inspect console.");
        item.ok = true;
        if (
          lock.supervised &&
          change.from !== confirmed &&
          device.ready &&
          device.epoch === lock.epoch &&
          device.raw.version === version
        ) {
          const id = device.ip + "@" + version;
          const known = this.data.confirmed?.[id] ?? [];
          if (!known.includes(change.key)) {
            const confirmedKeys = { ...this.data.confirmed, [id]: [...known, change.key] };
            write(this.db, { ...this.data, confirmed: confirmedKeys });
            this.data.confirmed = confirmedKeys;
          }
        }
      } catch (error) {
        item.error = error.message;
        throw error;
      } finally {
        this.audit(item);
      }
    }
    return "Confirmed by mixer readback";
  }
}
