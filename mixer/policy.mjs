export const rights = [
  "status",
  "meters",
  "fader",
  "mute",
  "solo",
  "gain",
  "master",
  "bypass",
  "pan",
  "color",
  "eq",
  "filter",
  "compressor",
  "gate",
  "deesser",
  "reverbSend",
  "delaySend",
  "reverb",
  "delay",
  "phones",
  "phonesMode",
  "phonesSend",
  "usb",
  "masterMute",
  "recall",
  "presets",
  "configure",
  "history",
  "remote",
  "override",
  "bluetooth",
  "rename",
];
const grants = {
  Administrator: rights,
  Director: ["status", "meters", "history"],
  "Audio Operator": ["status", "meters"],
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
export const delegable = rights.filter((r) => !["override", "configure"].includes(r));
export function validateGrant(value) {
  const allow = (list, options) => {
    if (
      !Array.isArray(list) ||
      list.length > options.length ||
      list.some((k) => !options.includes(k)) ||
      new Set(list).size !== list.length
    )
      throw Error("Invalid permission");
    return list;
  };
  const access = allow(value?.rights, delegable),
    channels = allow(value?.channels, strips);
  if (access.length && !access.includes("status")) throw Error("Status permission required");
  return { rights: access, channels };
}
export function effective(actor) {
  const base = permissions(actor.roles);
  if (base.includes("override") || actor.grant == null) return { rights: base, channels: strips };
  return validateGrant(actor.grant);
}
function controlRight(strip, field, original) {
  if (strip === "m") return field === "mute" ? "masterMute" : "master";
  if (strip.startsWith("a."))
    return field === "auxMixMode"
      ? "phonesMode"
      : field === "send2usb"
        ? "usb"
        : field === "color"
          ? "color"
          : "phones";
  if (strip.startsWith("f.")) return strip === "f.0" ? "delay" : "reverb";
  if (field.startsWith("fx.")) return field.startsWith("fx.0.") ? "delaySend" : "reverbSend";
  if (field.startsWith("aux.")) return "phonesSend";
  if (field.startsWith("eq.hp.")) return "filter";
  const kind = field.split(".")[0];
  return (
    {
      comp: "compressor",
      eq: "eq",
      ds: "deesser",
      gate: "gate",
      pan: "pan",
      procBypass: "bypass",
      color: "color",
    }[kind] ?? original
  );
}
export function allowedKey(access, key) {
  const rule = spec(key);
  if (!rule || !access.rights.includes("remote") || !access.rights.includes(rule.permission)) return false;
  if (rule.strip === "settings") return true;
  if (!access.channels.includes(rule.strip)) return false;
  const aux = /^aux\.([0-3])\./.exec(rule.field);
  return !aux || access.channels.includes("a." + aux[1]);
}
export function spec(path) {
  if (typeof path !== "string") return;
  if (path === "settings.bt.enabled")
    return {
      strip: "settings",
      field: "bt.enabled",
      permission: "bluetooth",
      min: 0,
      max: 1,
      step: 1,
      critical: true,
    };
  const strip = strips.find((id) => path.startsWith(id + "."));
  if (!strip) return;
  const field = path.slice(strip.length + 1);
  const output = strip === "m" || strip.startsWith("a.");
  const rule = (permission, min, max, step = 0, critical = false) => ({
    strip,
    field,
    permission: controlRight(strip, field, permission),
    dsp: permission === "processing",
    min,
    max,
    step,
    critical: critical || output,
  });
  if (field === "mix") return rule("fader", -96, 10);
  if (field === "name" && /^(i|p)\./.test(strip)) return { ...rule("rename", 0, 0, 0, true), text: true };
  if (field === "color" && /^(i|p|a)\./.test(strip)) return rule("processing", 1, 10, 1, true);
  if (field === "trim" && strip.startsWith("p.")) return rule("gain", -20, 40, 0, true);
  if (field === "procBypass" && /^(i|p)\./.test(strip)) return rule("processing", 0, 1, 1, true);
  if (strip.startsWith("a.") && field === "auxMixMode") return rule("master", 0, 2, 1, true);
  if (strip.startsWith("a.") && field === "send2usb") return rule("master", 0, 1, 1, true);
  if (/^aux\.[0-3]\.value2$/.test(field)) return rule("processing", -20, 20, 0, true);
  if (/^aux\.[0-3]\.mute$/.test(field)) return rule("processing", 0, 1, 1, true);
  if (field === "comp.knee") return rule("processing", 0, 1, 1, true);
  if (field === "eq.hp.slope") return { ...rule("processing", 6, 24, 1, true), choices: [6, 12, 24] };
  if (field === "mute") return rule("mute", 0, 1, 1);
  if (field === "solo" && !output) return rule("solo", 0, 1, 1, true);
  if (field === "pan" && !output) return rule("processing", 0, 1);
  if (field === "gain" && strip.startsWith("i.")) return rule("gain", 0, 80, 1, true);
  const dsp = (min, max) => rule("processing", min, max, 0, true);
  if (field.startsWith("ds.") && !strip.startsWith("i.")) return;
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
  if (!actor?.uid || !effective(actor).rights.includes(right)) throw Error("Permission denied");
}
export function authorize(actor, request) {
  requireRight(actor, "status");
  const action = request?.action;
  if (action === "test") return requireRight(actor, "configure");
  if (["configure", "reconnect"].includes(action)) return requireRight(actor, "configure");
  if (["save", "rename", "duplicate", "delete"].includes(action)) return requireRight(actor, "presets");
  requireRight(actor, "remote");
  if (action === "take" && request.supervised === true) {
    requireRight(actor, "override");
    if (request.confirm !== true) throw Error("Confirm supervised testing first");
  }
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
    if (!allowedKey(effective(actor), key)) throw Error("Permission denied");
    if (from === to) throw Error("Setting unchanged");
    if (rule.text) {
      if (
        action !== "set" ||
        typeof from !== "string" ||
        typeof to !== "string" ||
        !to.trim() ||
        to !== to.trim() ||
        to.length > 24 ||
        /[\p{Cc}\p{Cf}]/u.test(to)
      )
        throw Error("Use a channel name of 1–24 characters");
    } else if (
      !Number.isFinite(from) ||
      !Number.isFinite(to) ||
      to < rule.min ||
      to > rule.max ||
      (rule.step && !Number.isInteger(to)) ||
      (rule.choices && !rule.choices.includes(to))
    )
      throw Error("Invalid target");
    if ((rule.critical || action === "recall") && request.confirm !== true)
      throw Error("Confirmation required");
  }
}
export function eligible(raw, key) {
  const rule = spec(key);
  if (!rule || raw.lock !== "" || !Object.hasOwn(raw, key)) return false;
  if (key === "settings.bt.enabled") return [0, 1].includes(raw[key]);
  if (raw[rule.strip + ".lock"] !== 0) return false;
  if (rule.text) return typeof raw[key] === "string";
  if (!Number.isFinite(raw[key])) return false;
  if (
    rule.field === "send2usb" &&
    (raw["settings.rec.toComputer"] !== 0 ||
      [0, 1, 2, 3].some((n) => key !== "a." + n + ".send2usb" && raw["a." + n + ".send2usb"] === 1))
  )
    return false;
  const aux = /^aux\.([0-3])\.(value2?|mute)$/.exec(rule.field);
  if (aux) {
    const prefix = "a." + aux[1] + ".";
    const mode = raw[prefix + "auxMixMode"];
    if (raw[prefix + "lock"] !== 0 || ![1, 2].includes(mode)) return false;
    if ((mode === 1 && aux[2] === "value2") || (mode === 2 && aux[2] === "value")) return false;
  }
  return true;
}
export function safeChange(change, raw, allowed, ceiling) {
  const { key, from, to } = change;
  const rule = spec(key);
  if (!rule || !allowed.includes(key) || !eligible(raw, key)) throw Error("Control has not been verified");
  if (raw[key] !== from) throw Error("Setting changed on console. Review again.");
  if (rule.field === "mix" || rule.field.endsWith(".value") || rule.field.endsWith(".value2")) {
    const offset = rule.field.endsWith(".value2") ? raw[rule.strip + ".mix"] : 0;
    if (!Number.isFinite(offset) || (to + offset > ceiling && to > from)) throw Error("Above output limit");
    if (to - from > 3 && !(from <= -60 && to <= -60)) throw Error("Raise in steps of 3 dB or less");
  }
  if (/(^|\.)(gain|trim)$/.test(rule.field) && to - from > 2)
    throw Error("Raise gain in steps of 2 dB or less");
  if (rule.field === "feedback" && to > from && (to > 60 || to - from > 3))
    throw Error("Limit feedback increases to 3 points, up to 60%");
  if (
    rule.dsp &&
    !rule.field.endsWith(".value") &&
    !rule.field.endsWith(".value2") &&
    !rule.step &&
    rule.max > 1 &&
    Math.abs(to - from) > (rule.max - rule.min) * 0.25 &&
    from !== -200
  )
    throw Error("Use smaller processing changes");
  const auxMute = /^aux\.([0-3])\.mute$/.exec(rule.field);
  if (auxMute && to === 0) {
    const mode = raw["a." + auxMute[1] + ".auxMixMode"];
    const level =
      mode === 1
        ? raw[key.slice(0, -4) + "value"]
        : raw[rule.strip + ".mix"] + raw[key.slice(0, -4) + "value2"];
    if (!(level <= ceiling)) throw Error("Lower the headphone send before unmuting");
  }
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
