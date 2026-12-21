export const rights = [
  "status",
  "meters",
  "fader",
  "mute",
  "solo",
  "gain",
  "master",
  "processing",
  "recall",
  "presets",
  "configure",
  "history",
  "remote",
  "override",
];
const grants = {
  Administrator: rights,
  Director: ["status", "meters", "history"],
  "Audio Operator": ["status", "meters", "fader", "mute", "solo", "processing", "recall", "remote"],
};
export function permissions(roles) {
  return [...new Set(roles.flatMap((role) => (Object.hasOwn(grants, role) ? grants[role] : [])))];
}
export const strips = [
  "i.0",
  "i.1",
  "i.2",
  "i.3",
  "p.0",
  "p.1",
  "p.2",
  "s",
  "m",
  "a.0",
  "a.1",
  "a.2",
  "a.3",
  "f.0",
  "f.1",
];
export function spec(path) {
  if (typeof path !== "string") return;
  const strip = strips.find((id) => path.startsWith(id + "."));
  if (!strip) return;
  const field = path.slice(strip.length + 1);
  const output = strip === "m" || strip.startsWith("a.");
  const rule = (permission, min, max, step = 0, critical = false) => ({
    strip,
    field,
    permission: output ? "master" : permission,
    min,
    max,
    step,
    critical: critical || output,
  });
  if (field === "mix") return rule("fader", -96, 10);
  if (field === "mute") return rule("mute", 0, 1, 1);
  if (field === "solo" && !output) return rule("solo", 0, 1, 1, true);
  if (field === "pan" && !output) return rule("processing", 0, 1);
  if (field === "gain" && strip.startsWith("i.")) return rule("gain", 0, 80, 1, true);
  const dsp = (min, max) => rule("processing", min, max, 0, true);
  if (/^(eq|eq\.(hp|b[123])|comp|gate|ds)\.bypass$/.test(field)) return rule("processing", 0, 1, 1, true);
  if (/^(eq\.b[123]|ds)\.freq$/.test(field)) return dsp(20, 20000);
  if (field === "eq.hp.freq") return dsp(20, 700);
  if (/^eq\.b[123]\.gain$/.test(field)) return dsp(-15, 15);
  if (/^(eq\.b[123]|ds)\.q$/.test(field)) return dsp(0.1, 15);
  if (/^(comp|gate)\.thresh$/.test(field)) return dsp(-60, 0);
  if (/^(comp|gate)\.attack$/.test(field)) return dsp(0.5, 500);
  if (/^(comp|gate)\.release$/.test(field)) return dsp(10, 2000);
  if (/^(comp|gate)\.hold$/.test(field)) return dsp(0, 500);
  if (field === "comp.ratio") return dsp(1, 20);
  if (field === "comp.gain") return dsp(0, 24);
  if (field === "gate.depth") return dsp(-80, 0);
  if (field === "ds.thresh") return dsp(-96, 0);
  if (field === "ds.range") return dsp(-15, 0);
  if (path === "f.0.time") return dsp(100, 2000);
  if (path === "f.0.feedback") return dsp(0, 100);
  if (path === "f.0.lpf") return dsp(20, 20000);
  if (path === "f.1.predelay") return dsp(0, 50);
  if (path === "f.1.time") return dsp(200, 8000);
  if (path === "f.1.lpf") return dsp(400, 20000);
  if (/^(aux\.[0-3]|fx\.[01])\.value$/.test(field)) return rule("processing", -96, 10, 0, true);
}
export function requireRight(actor, right) {
  if (!actor?.uid || !permissions(actor.roles).includes(right)) throw Error("Permission denied");
}
export function authorize(actor, request) {
  requireRight(actor, "status");
  const action = request?.action;
  if (action === "test") return requireRight(actor, "configure");
  if (["configure", "reconnect"].includes(action)) return requireRight(actor, "configure");
  if (["save", "rename", "duplicate", "delete"].includes(action)) return requireRight(actor, "presets");
  requireRight(actor, "remote");
  if (action === "override") return requireRight(actor, "override");
  if (["take", "release"].includes(action)) return;
  if (action === "recall") requireRight(actor, "recall");
  else if (action !== "set") throw Error("Unknown operation");
  const changes = request.changes;
  if (!Array.isArray(changes) || !changes.length || changes.length > (action === "set" ? 1 : 48))
    throw Error("Invalid change count");
  const keys = new Set();
  for (const { key, from, to } of changes) {
    const rule = spec(key);
    if (!rule || keys.has(key)) throw Error("Unsupported control");
    keys.add(key);
    requireRight(actor, rule.permission);
    if (
      !Number.isFinite(from) ||
      !Number.isFinite(to) ||
      to < rule.min ||
      to > rule.max ||
      (rule.step && !Number.isInteger(to))
    )
      throw Error("Invalid target");
    if ((rule.critical || action === "recall") && request.confirm !== true)
      throw Error("Confirmation required");
  }
}
export function safeChange(change, raw, allowed, ceiling) {
  const { key, from, to } = change;
  const rule = spec(key);
  if (!rule || !allowed.includes(key) || !Number.isFinite(raw[key]))
    throw Error("Control has not been verified");
  if (raw.lock !== "" || raw[rule.strip + ".lock"] !== 0) throw Error("Console or strip locked");
  if (raw[key] !== from) throw Error("Level changed on console. Review again.");
  if (rule.field === "mix" || rule.field.endsWith(".value")) {
    if (to > ceiling && to > from) throw Error("Above output limit");
    if (to - from > 3) throw Error("Raise in steps of 3 dB or less");
  }
  if (/(^|\.)gain$/.test(rule.field) && to - from > 2) throw Error("Raise gain in steps of 2 dB or less");
  if (rule.field === "feedback" && to > from) throw Error("Raise feedback only at the console");
  if (rule.permission === "processing" && rule.max > 1 && Math.abs(to - from) > (rule.max - rule.min) * 0.25)
    throw Error("Use smaller processing changes");
  if (rule.field === "mute" && to === 0 && !(raw[rule.strip + ".mix"] <= ceiling))
    throw Error("Lower level before unmuting");
  if (rule.field === "pan" && Math.abs(to - from) > 0.25) throw Error("Use smaller pan changes");
}
export function endpoint(value) {
  if (
    typeof value !== "string" ||
    !/^192\.168\.1\.[1-9]\d{0,2}$/.test(value) ||
    Number(value.split(".")[3]) > 254
  )
    throw Error("Use an approved IAC address");
  return value;
}
