"use client";

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { Expand, LockKeyhole, Minimize2, Radio, RefreshCw, SlidersVertical } from "lucide-react";
import { MixerAccess } from "./mixer-access";
import { ProcessorGraph } from "./processor-graph";
import type { Profile } from "@/lib/types";
import { spec, strips } from "../../mixer/policy.mjs";
import { useMixer, type Status, type Change, type Preset } from "./use-mixer";
import styles from "./audio-mixer.module.css";

type Request = (action: string, props?: object) => void;
const names = [
  "Input 1",
  "Input 2",
  "Input 3",
  "Input 4",
  "Player 1",
  "Player 2",
  "Player 3",
  "Samples",
  "Master",
  "Phones 1",
  "Phones 2",
  "Phones 3",
  "Phones 4",
  "Delay",
  "Reverb",
];
const colors = [
  "#8092ac",
  "#ea1a5b",
  "#ee3524",
  "#f0582a",
  "#f9a42b",
  "#ffc909",
  "#9ccc56",
  "#85cca9",
  "#21baac",
  "#1ba9d5",
  "#a276b3",
];
const records = ["Ready", "Recording", "Paused", "Saving", "Saved", "Storage full"];
const number = (v: string | number) => (typeof v === "number" ? Number(v.toFixed(2)) : v);
const db = (v: number) => (v <= -96 ? "−∞" : Number(v.toFixed(1)) + " dB");
const title = (d: Status, s: string) => String(d.values[s + ".name"] || names[strips.indexOf(s)]);
function pct(v: number, min: number, max: number) {
  return 100 * Math.min(1, Math.max(0, (v - min) / (max - min)));
}
function show(key: string, v: number) {
  if (/\.(mix|gain|value2?|thresh|depth|range|trim)$/.test(key)) return db(v);
  if (/\.(freq|lpf)$/.test(key)) return number(v) + " Hz";
  if (/\.(attack|hold|release|time|predelay)$/.test(key)) return number(v) + " ms";
  if (key.endsWith(".feedback")) return number(v) + "%";
  if (key.endsWith(".ratio")) return number(v) + " ∶ 1";
  if (key.endsWith(".q")) return String(number(v));
  if (key.endsWith(".pan"))
    return v === 0.5 ? "C" : Math.round(Math.abs(v - 0.5) * 200) + (v < 0.5 ? " L" : " R");
  return v ? "On" : "Off";
}

type Adjust = { path: string; value: number; disabled: boolean; commit: (c: Change) => void; dial?: boolean };
function Adjuster({ path, value, disabled, commit, dial }: Adjust) {
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    start: number;
    target: number;
    height: number;
    cx: number;
    cy: number;
    lastAngle: number;
    angle: number;
    mode?: "turn" | "horizontal" | "vertical";
  } | null>(null);
  const [draft, setDraft] = useState<number | null>(null);
  const rule = spec(path)!;
  const { min, max } = rule;
  const step = path.endsWith(".pan")
    ? 0.01
    : /\.(q|ratio)$/.test(path)
      ? 0.1
      : /^(i\.\d\.gain)$/.test(path) || max > 500
        ? 1
        : 0.5;
  const bound = (n: number) => Math.min(max, Math.max(min, Number((Math.round(n / step) * step).toFixed(2))));
  function safeDraft(target: number, from: number) {
    if (!dial) return bound(target);
    let low = min,
      high = max;
    if (/\.(gain|trim)$/.test(path)) high = Math.min(high, from + 2);
    if (/\.(mix|value2?)$/.test(path)) high = Math.min(high, from < min ? -60 : from + 3);
    if (path.endsWith(".feedback")) high = Math.min(high, from + 3, Math.max(from, 60));
    if (rule.dsp && !rule.step && max > 1 && !/\.value2?$/.test(path) && from !== -200) {
      low = Math.max(low, from - (max - min) * 0.25);
      high = Math.min(high, from + (max - min) * 0.25);
    }
    if (path.endsWith(".pan")) {
      low = Math.max(low, from - 0.25);
      high = Math.min(high, from + 0.25);
    }
    if (low > high) return from;
    let rounded = bound(Math.max(low, Math.min(high, target)));
    if (rounded > high) rounded = Math.floor((high + 1e-8) / step) * step;
    if (rounded < low) rounded = Math.ceil((low - 1e-8) / step) * step;
    return Number(rounded.toFixed(2));
  }
  const display = disabled ? value : (draft ?? value);
  const position = pct(display, min, max);
  function cancel() {
    drag.current = null;
    setDraft(null);
  }
  function end(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    cancel();
    if (!disabled && d.target !== d.start) commit({ key: path, from: d.start, to: d.target });
  }
  return (
    <div
      className={dial ? styles.dial : styles.rail}
      role="slider"
      aria-label={path}
      aria-orientation="vertical"
      aria-disabled={disabled}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.max(min, display)}
      aria-valuetext={show(path, display)}
      title={dial ? "Drag up, down, left, right, or turn around the knob. Release to apply." : undefined}
      tabIndex={disabled ? -1 : 0}
      style={{ "--pos": position + "%", "--angle": position * 2.7 - 135 + "deg" } as CSSProperties}
      onPointerDown={(e) => {
        if (disabled || drag.current || e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        const rect = e.currentTarget.getBoundingClientRect();
        const cx = rect.left + rect.width / 2,
          cy = rect.top + rect.height / 2;
        drag.current = {
          id: e.pointerId,
          start: value,
          target: value,
          x: e.clientX,
          y: e.clientY,
          height: dial ? 240 : rect.height,
          cx,
          cy,
          lastAngle: Math.atan2(e.clientY - cy, e.clientX - cx),
          angle: 0,
        };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (disabled || !d || d.id !== e.pointerId) return;
        const dx = e.clientX - d.x,
          dy = e.clientY - d.y;
        if (!d.mode && Math.hypot(dx, dy) < 4) return;
        if (!d.mode) {
          const rx = d.x - d.cx,
            ry = d.y - d.cy,
            radius = Math.hypot(rx, ry);
          const tangent = radius ? (-ry * dx + rx * dy) / radius : 0;
          const radial = radius ? (rx * dx + ry * dy) / radius : 0;
          d.mode =
            dial && radius >= 18 && Math.abs(tangent) > Math.abs(radial) * 1.4
              ? "turn"
              : dial && Math.abs(dx) > Math.abs(dy)
                ? "horizontal"
                : "vertical";
        }
        let delta = d.mode === "horizontal" ? dx : -dy;
        if (d.mode === "turn") {
          const now = Math.atan2(e.clientY - d.cy, e.clientX - d.cx);
          let turn = now - d.lastAngle;
          if (turn > Math.PI) turn -= 2 * Math.PI;
          if (turn < -Math.PI) turn += 2 * Math.PI;
          d.angle += turn;
          d.lastAngle = now;
          delta = (d.angle * d.height) / (Math.PI * 1.5);
        }
        d.target = safeDraft(Math.max(min, d.start) + (delta * (max - min)) / d.height, d.start);
        setDraft(d.target);
      }}
      onLostPointerCapture={cancel}
      onPointerCancel={cancel}
      onPointerUp={end}
      onKeyDown={(e) => {
        if (disabled || e.repeat || !["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(e.key))
          return;
        e.preventDefault();
        commit({
          key: path,
          from: value,
          to: safeDraft(value + (["ArrowUp", "ArrowRight"].includes(e.key) ? step : -step), value),
        });
      }}
    >
      <i />
      {draft !== null && !disabled && <small>{show(path, draft)}</small>}
    </div>
  );
}
function Strip({
  id,
  data,
  selected,
  select,
  can,
  commit,
  meters,
}: {
  id: string;
  data: Status;
  selected: boolean;
  select: () => void;
  can: (key: string) => boolean;
  commit: (c: Change) => void;
  meters: boolean;
}) {
  const n = strips.indexOf(id),
    v = data.values,
    key = id + ".mix";
  const accent = colors[Number(v[id + ".color"])] || "#8092ac";
  if (typeof v[key] !== "number") return null;
  return (
    <section
      className={styles.strip}
      data-selected={selected}
      data-main={id === "m"}
      style={{ "--accent": accent } as CSSProperties}
    >
      <button className={styles.name} onClick={select} aria-pressed={selected}>
        <small>{n < 4 ? "CH 0" + (n + 1) : names[n].toUpperCase()}</small>
        <strong>{title(data, id)}</strong>
      </button>
      <output>{db(Number(v[key]))}</output>
      <div className={styles.travel}>
        <div className={styles.scale}>
          {[10, 0, -12, -24, -36, -48, -60, -80, -96].map((x) => (
            <span key={x} style={{ bottom: pct(x, -96, 10) + "%" }}>
              {x > 0 ? "+" : ""}
              {x === -96 ? "−∞" : x}
            </span>
          ))}
        </div>
        <Adjuster path={key} value={Number(v[key])} disabled={!can(key)} commit={commit} />
        <div className={styles.meters}>
          {meters &&
            n <= 8 &&
            Array.from({ length: n < 4 ? 1 : 2 }, (_, i) => (
              <div
                key={i}
                role="meter"
                aria-label={title(data, id) + " signal " + (i + 1)}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={0}
                data-vu={id + "/" + i}
              >
                <i />
              </div>
            ))}
        </div>
      </div>
      <div className={styles.switches}>
        {["mute", "solo"].map((field) => {
          const path = id + "." + field;
          if (typeof v[path] !== "number" || !spec(path)) return null;
          return (
            <button
              key={field}
              data-action={field}
              aria-label={field + " " + title(data, id)}
              aria-pressed={!!v[path]}
              disabled={!can(path)}
              onClick={() => commit({ key: path, from: Number(v[path]), to: v[path] ? 0 : 1 })}
            >
              {field === "solo" ? "S" : "M"}
            </button>
          );
        })}
      </div>
    </section>
  );
}
type EditorProps = { data: Status; can: (key: string) => boolean; commit: (change: Change) => void };
const modeNames = ["Standard", "Custom", "Fast Mix"];
const colorNames = [
  "Default",
  "Pink",
  "Red",
  "Coral",
  "Orange",
  "Gold",
  "Green",
  "Mint",
  "Teal",
  "Blue",
  "Purple",
];
const processors = [
  [
    "Equalizer",
    "eq",
    [
      "b1.freq",
      "b1.gain",
      "b1.q",
      "b1.bypass",
      "b2.freq",
      "b2.gain",
      "b2.q",
      "b2.bypass",
      "b3.freq",
      "b3.gain",
      "b3.q",
      "b3.bypass",
    ],
  ],
  ["High-pass filter", "eq.hp", ["freq", "slope"]],
  ["Noise gate", "gate", ["thresh", "depth", "attack", "hold", "release"]],
  ["Compressor", "comp", ["thresh", "ratio", "gain", "attack", "hold", "release", "knee"]],
  ["De-esser", "ds", ["freq", "thresh", "range", "q"]],
] as const;
const labels: Record<string, string> = {
  freq: "Frequency",
  gain: "Gain",
  trim: "Trim",
  q: "Q",
  slope: "Slope",
  thresh: "Threshold",
  range: "Range",
  depth: "Depth",
  attack: "Attack",
  hold: "Hold",
  release: "Release",
  ratio: "Ratio",
  knee: "Knee",
  bypass: "Processing",
  time: "Time",
  predelay: "Pre-delay",
  lpf: "Low-pass",
  feedback: "Feedback",
  mix: "Level",
  mute: "Mute",
  pan: "Pan",
  name: "Channel name",
  color: "Channel color",
  auxMixMode: "Mix mode",
  send2usb: "USB 3–4",
  procBypass: "Channel processing",
};
function displaySetting(key: string, v: number | string) {
  if (typeof v === "string") return v || "Default";
  if (key.endsWith(".auxMixMode")) return modeNames[v] ?? String(v);
  if (key.endsWith(".color")) return colorNames[v] ?? String(v);
  if (key.endsWith(".knee")) return v === 0 ? "Hard" : "Soft";
  if (key.endsWith(".slope")) return v + " dB/oct";
  if (key.endsWith(".bypass") || key.endsWith(".procBypass")) return v ? "Bypassed" : "Active";
  if (key.endsWith(".value2")) return (v > 0 ? "+" : "") + db(v);
  if (key.endsWith(".mute")) return v ? "Muted" : "Open";
  return show(key, v);
}
function identity(key: string) {
  if (key === "settings.bt.enabled") return "Bluetooth";
  const field = key.split(".").at(-1)!;
  const band = key.match(/\.b([123])\./);
  return (band ? "Band " + band[1] + " · " : "") + (labels[field] ?? field);
}
function Parameter({ data, can, commit, path, label }: { path: string; label?: string } & EditorProps) {
  const rule = spec(path),
    value = data.values[path],
    editable = can(path);
  const name = label ?? identity(path);
  const dialog = useRef<HTMLDialogElement>(null);
  const [original, setOriginal] = useState<string | number>(value);
  const [draft, setDraft] = useState("");
  if (!rule || value === undefined) return null;
  const toggle = rule.step === 1 && rule.min === 0 && rule.max === 1;
  const list =
    rule.choices ??
    (path.endsWith(".auxMixMode")
      ? [0, 1, 2]
      : path.endsWith(".color")
        ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
        : toggle
          ? [0, 1]
          : null);
  const invalid = rule.text
    ? !draft.trim() || draft.length > 24
    : !draft || !Number.isFinite(Number(draft)) || Number(draft) < rule.min || Number(draft) > rule.max;
  const stale = original !== value;
  const target = rule.text ? draft.trim() : Number(draft);
  const current = displaySetting(path, value);
  const unit = typeof value === "number" ? displaySetting(path, 1).replace(/^\+?1\s*/, "") : "";
  return (
    <div className={styles.control}>
      {!list && !rule.text && typeof value === "number" && (
        <Adjuster dial path={path} value={value} disabled={!editable} commit={commit} />
      )}
      <button
        type="button"
        aria-label={name + " · " + current}
        onClick={() => {
          setOriginal(value);
          setDraft(typeof value === "number" ? String(Math.max(rule.min, Number(value.toFixed(3)))) : value);
          dialog.current?.showModal();
        }}
      >
        <span>{name}</span>
        <strong>
          {path.endsWith(".color") && <i style={{ background: colors[Number(value)] }} />}
          {current}
        </strong>
      </button>
      <dialog ref={dialog} className={styles.dialog} aria-label={name}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!editable || invalid || stale || target === original) return;
            dialog.current?.close();
            if (typeof original === "string" && typeof target === "string")
              commit({ key: path, from: original, to: target });
            if (typeof original === "number" && typeof target === "number")
              commit({ key: path, from: original, to: target });
          }}
        >
          <small>
            {rule.strip === "settings" ? "DLZ Creator" : title(data, rule.strip)} · Current setting
          </small>
          <h3>
            {name} · {current}
          </h3>
          {rule.text ? (
            <label>
              New channel name
              <input maxLength={24} value={draft} onChange={(e) => setDraft(e.target.value)} />
            </label>
          ) : list ? (
            <div className={styles.options}>
              {list.map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={Number(draft) === v}
                  onClick={() => setDraft(String(v))}
                >
                  {path.endsWith(".color") && <i style={{ background: colors[v] }} />}
                  {displaySetting(path, v)}
                </button>
              ))}
            </div>
          ) : (
            <label>
              Proposed setting {unit ? "(" + unit + ")" : ""}
              <input
                type="number"
                inputMode="decimal"
                min={rule.min}
                max={rule.max}
                step={rule.step || "any"}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
              <input
                type="range"
                aria-label={"Adjust " + name}
                min={rule.min}
                max={rule.max}
                step={rule.step || (rule.max >= 500 ? 1 : 0.01)}
                value={Number(draft) || 0}
                onChange={(e) => setDraft(e.target.value)}
              />
            </label>
          )}
          {stale ? (
            <p role="alert">This setting changed at the console. Close and review it again.</p>
          ) : !editable ? (
            <p>Preview only. This control is locked. No change will be sent.</p>
          ) : (
            <p>Apply the setting to the physical mixer.</p>
          )}
          <div className={styles.row}>
            <button type="button" onClick={() => dialog.current?.close()}>
              Close
            </button>
            {editable && (
              <button
                className={styles.apply}
                disabled={invalid || stale || target === original}
                type="submit"
              >
                Apply
              </button>
            )}
          </div>
        </form>
      </dialog>
    </div>
  );
}
function Details(props: EditorProps & { id: string }) {
  const { data, id } = props,
    v = data.values;
  const prefix = id + ".";
  const groups = processors.filter(([, p]) => typeof v[prefix + p + ".bypass"] === "number");
  const basic = ["name", "color", "gain", "trim", "pan", "procBypass"].filter(
    (f) => v[prefix + f] !== undefined && spec(prefix + f),
  );
  const sends = ["fx.0.value", "fx.1.value"].filter((f) => v[prefix + f] !== undefined);
  return (
    <div className={"panel " + styles.details}>
      <div className={styles.row}>
        <SlidersVertical size={16} />
        <strong>{title(data, id)}</strong>
        {v[id + ".lock"] === 1 && <small>Hardware lock</small>}
        {typeof v[prefix + "phantom"] === "number" && (
          <span className={styles.chip}>48 V · {v[prefix + "phantom"] ? "On" : "Off"}</span>
        )}
        {typeof v[prefix + "amix"] === "number" && (
          <span className={styles.chip}>AutoMix · {v[prefix + "amix"] ? "On" : "Off"}</span>
        )}
        {typeof v[prefix + "src"] === "number" && (
          <span className={styles.chip}>Source ID · {v[prefix + "src"]}</span>
        )}
      </div>
      {basic.length > 0 && (
        <div className={styles.controls}>
          {basic.map((f) => (
            <Parameter key={f} {...props} path={prefix + f} />
          ))}
        </div>
      )}
      {sends.length > 0 && (
        <>
          <strong>Effects sends</strong>
          <div className={styles.controls}>
            {sends.map((f) => (
              <Parameter
                key={f}
                {...props}
                path={prefix + f}
                label={f === "fx.0.value" ? "Delay send" : "Reverb send"}
              />
            ))}
          </div>
        </>
      )}
      {groups.map(([label, p, fields]) => {
        const key = prefix + p + ".";
        return (
          <details key={p} className={styles.group} open={p === "eq"}>
            <summary>
              {label}
              <span>{v[key + "bypass"] ? "Bypassed" : "Active"}</span>
            </summary>
            <ProcessorGraph {...props} kind={p} />
            <div className={styles.controls}>
              <Parameter {...props} path={key + "bypass"} label={label} />
              {fields.map((f) => (
                <Parameter key={f} {...props} path={key + f} />
              ))}
            </div>
          </details>
        );
      })}
      {id.startsWith("a.") && <HeadphoneMix {...props} id={id} />}
      {id.startsWith("f.") && <Effect {...props} id={id} />}
    </div>
  );
}
function Effect(props: EditorProps & { id: string }) {
  const { id } = props;
  const keys =
    id === "f.0" ? ["time", "feedback", "lpf", "mix", "mute"] : ["predelay", "time", "lpf", "mix", "mute"];
  return (
    <div className={styles.controls}>
      {keys.map((f) => (
        <Parameter
          key={f}
          {...props}
          path={id + "." + f}
          label={f === "time" ? (id === "f.0" ? "Delay time" : "Reverb time") : undefined}
        />
      ))}
    </div>
  );
}
function Effects(props: EditorProps) {
  return (
    <>
      {["f.1", "f.0"].map((id) => (
        <div className={"panel " + styles.details} key={id}>
          <strong>{id === "f.0" ? "Delay" : "Reverb"}</strong>
          <Effect {...props} id={id} />
          <small>Send levels from each input</small>
          <div className={styles.controls}>
            {strips.slice(0, 8).map((s) => (
              <Parameter
                key={s}
                {...props}
                path={s + ".fx." + id.slice(-1) + ".value"}
                label={title(props.data, s)}
              />
            ))}
          </div>
        </div>
      ))}
    </>
  );
}
function HeadphoneMix(props: EditorProps & { id: string }) {
  const { data, id } = props,
    n = id.slice(-1),
    v = data.values,
    mode = Number(v[id + ".auxMixMode"]);
  return (
    <>
      <div className={styles.controls}>
        {["mix", "mute", "auxMixMode", "send2usb"].map((k) => (
          <Parameter key={k} {...props} path={id + "." + k} />
        ))}
      </div>
      <p>
        {
          [
            "Standard follows the main mix.",
            "Custom uses independent levels for these headphones.",
            "Fast Mix adjusts each channel relative to its main level.",
          ][mode]
        }
      </p>
      {v["settings.rec.toComputer"] === 1 && <p>Computer recording has priority over the USB 3–4 send.</p>}
      {mode > 0 && (
        <div className={styles.sendGrid}>
          {strips.slice(0, 8).map((s) => {
            const base = s + ".aux." + n + ".";
            if (v[base + "mute"] === undefined) return null;
            return (
              <div key={s}>
                <strong>{title(data, s)}</strong>
                <Parameter
                  {...props}
                  path={base + (mode === 1 ? "value" : "value2")}
                  label={mode === 1 ? "Send" : "Offset"}
                />
                <Parameter {...props} path={base + "mute"} />
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
function BluetoothPanel(props: EditorProps) {
  const v = props.data.values;
  return (
    <div className={"panel " + styles.details}>
      <div className={styles.row}>
        <strong>Bluetooth</strong>
        <span className={styles.chip}>
          {["Disabled", "Unpaired", "Paired", "Connected"][Number(v.btStatus)] ?? "Status unavailable"}
        </span>
      </div>
      {typeof v["settings.bt.enabled"] === "number" ? (
        <div className={styles.controls}>
          <Parameter {...props} path="settings.bt.enabled" label="Bluetooth power" />
        </div>
      ) : (
        <p>Waiting for Bluetooth status from the mixer.</p>
      )}
      <p>
        Switching Bluetooth off can disconnect the current audio source. Pair or disconnect a device on the
        mixer.
      </p>
    </div>
  );
}

function Connection({ data, request, pending }: { data: Status; request: Request; pending: boolean }) {
  const c = data.config;
  return (
    <div className={"panel " + styles.settings}>
      <h3>Connection settings</h3>
      <dl>
        {Object.entries({
          "Local service": "Online",
          Mixer: data.ready ? "Connected" : "Disconnected",
          Protocol: "Socket.IO · WebSocket · TCP 80",
          "Reported firmware": data.values.version || "Unavailable",
          "Latest communication": data.last ? new Date(data.last).toLocaleString() : "Waiting",
          "Snapshot latency": data.latency === null ? "—" : data.latency + " ms",
          "Meter frames": data.frames,
          "Reconnect attempts": data.attempts,
          Diagnostics: data.fault || "Receiving device data",
        }).map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {c && (
        <>
          <form
            className={styles.row}
            key={JSON.stringify(c)}
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              request("configure", { ip: f.get("ip"), name: f.get("name"), ceiling: Number(f.get("limit")) });
            }}
          >
            <label>
              Mixer name
              <input name="name" required maxLength={60} defaultValue={c.name} />
            </label>
            <label>
              Approved IP
              <select name="ip" defaultValue={c.ip}>
                {c.addresses.map((ip) => (
                  <option key={ip}>{ip}</option>
                ))}
              </select>
            </label>
            <label>
              Output ceiling (dB)
              <input
                name="limit"
                type="number"
                step=".5"
                min="-60"
                max="0"
                required
                defaultValue={c.ceiling}
              />
            </label>
            <button className="button button-primary" disabled={pending}>
              Save settings
            </button>
          </form>
          <div className={styles.row}>
            <button disabled={pending} onClick={() => request("test")}>
              Test Connection
            </button>
            <button disabled={pending} onClick={() => request("reconnect")}>
              Reconnect
            </button>
            <a href={"http://" + c.ip + "/"} target="_blank" rel="noopener noreferrer">
              Open Manufacturer Interface ↗
            </a>
          </div>
          <p>
            The manufacturer page opens separately on the IAC network. Its controls operate outside this app’s
            safety limits.
          </p>
        </>
      )}
    </div>
  );
}

function Presets({
  data,
  rights,
  request,
  can,
  pending,
}: {
  data: Status;
  rights: string[];
  request: Request;
  can: (k: string) => boolean;
  pending: boolean;
}) {
  const [selected, setSelected] = useState("");
  const list = data.presets ?? [];
  const preview = list.find((p) => p.id === selected);
  const changes = preview
    ? Object.entries(preview.values)
        .map(([key, to]) => ({ key, from: Number(data.values[key]), to }))
        .filter((c) => c.from !== c.to)
    : [];
  const manage = rights.includes("presets");
  function edit(action: string, p?: Preset) {
    const name = window.prompt("Preset name", p?.name ?? "");
    if (name?.trim()) request(action, { name, id: p?.id });
  }
  return (
    <div className={"panel " + styles.details}>
      <div className={styles.row}>
        <strong>Audio presets</strong>
        {manage && (
          <button disabled={pending || !data.writable.length} onClick={() => edit("save")}>
            Save current settings
          </button>
        )}
      </div>
      {!data.writable.length && (
        <p>Saving and recall require verified hardware controls. No changes are available.</p>
      )}
      {list.map((p) => (
        <div className={styles.row} key={p.id}>
          <strong>{p.name}</strong>
          <button onClick={() => setSelected(p.id)}>Review</button>
          {manage && (
            <>
              <button onClick={() => edit("rename", p)}>Rename</button>
              <button
                disabled={!data.writable.length}
                onClick={() => {
                  if (confirm("Replace saved settings with current readings?")) edit("save", p);
                }}
              >
                Update
              </button>
              <button onClick={() => edit("duplicate", p)}>Duplicate</button>
              <button
                onClick={() => {
                  if (confirm("Delete " + p.name + "?")) request("delete", { id: p.id });
                }}
              >
                Delete
              </button>
            </>
          )}
        </div>
      ))}
      {preview && (
        <>
          <h4>
            {preview.name} · {changes.length} changes
          </h4>
          {changes.map((c) => (
            <p key={c.key}>
              {c.key} · {displaySetting(c.key, c.from)} → {displaySetting(c.key, c.to)}
            </p>
          ))}
          <button
            disabled={
              !!data.lock?.supervised ||
              !changes.length ||
              !rights.includes("recall") ||
              !changes.every((c) => can(c.key))
            }
            onClick={() => {
              if (
                confirm(
                  "Apply the displayed changes sequentially? A failure stops recall without undoing prior steps.",
                )
              )
                request("recall", { id: preview.id, changes, confirm: true });
            }}
          >
            Confirm recall
          </button>
        </>
      )}
    </div>
  );
}

export default function AudioMixer({ people, userId }: { people: Profile[]; userId: string }) {
  const { status: d, rights, notice, result, pending, request, view, retry } = useMixer();
  const [tab, setTab] = useState("Inputs");
  const [selected, select] = useState("i.0");
  const [full, setFull] = useState(false);
  useEffect(() => {
    const exit = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFull(false);
    };
    window.addEventListener("keydown", exit);
    return () => window.removeEventListener("keydown", exit);
  }, []);
  useEffect(() => {
    if (!full) return;
    const old = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = old;
    };
  }, [full]);
  const supervised = !!d?.supervisedKeys?.length && rights.includes("override");
  const can = (key: string) =>
    !!d?.ready &&
    (!!d.lock?.mine || (!d.lock && supervised)) &&
    !pending &&
    (!d.lock || d.lock.supervised ? (d.supervisedKeys ?? []) : d.writable).includes(key) &&
    rights.includes(spec(key)?.permission ?? "");
  function commit(change: Change) {
    if (!can(change.key)) return;
    // The direct gesture or Apply action is the operator's authorization for one change.
    request("set", { changes: [change], confirm: true });
  }
  const tabs = [
    "Inputs",
    "Processing",
    "Effects",
    "Headphones",
    "Bluetooth",
    "Outputs",
    ...(rights.includes("presets") || rights.includes("recall") ? ["Presets"] : []),
    ...(rights.includes("history") ? ["History"] : []),
    "Connection",
    ...(rights.includes("override") ? ["Access"] : []),
  ];
  const bank = tab === "Inputs" ? strips.slice(0, 9) : [...strips.slice(9), "m"];
  const content = (
    <div ref={view} className={styles.console + " " + (full ? styles.full : "")}>
      <div className={"panel " + styles.header}>
        <div className={styles.row}>
          <Radio size={20} />
          <div>
            <strong>{d?.name || "Mackie DLZ Creator"}</strong>
            <small>{d?.ready ? "Live hardware · " + d.latency + " ms" : "No live readings"}</small>
          </div>
          {d?.ready && (
            <span className={styles.chip}>REC · {records[Number(d.values.recState)] ?? "Unknown"}</span>
          )}
        </div>
        <div className={styles.row}>
          {d && (d.writable.length || supervised) && rights.includes("remote") ? (
            <>
              {supervised && !d.lock ? (
                <span className={styles.chip}>Controls ready</span>
              ) : (
                <button
                  className={styles.activate}
                  disabled={pending || (!!d.lock && !d.lock.mine)}
                  onClick={() => {
                    if (d.lock?.mine) request("release");
                    else if (supervised) {
                      if (
                        confirm(
                          "Authorize supervised testing on the physical DLZ for one minute? Each change needs a second confirmation. Matching readbacks enable that setting for permitted operators. Do not test during a program.",
                        )
                      )
                        request("take", { supervised: true, confirm: true });
                    } else request("take");
                  }}
                >
                  {d.lock?.mine
                    ? "Release control · " + (d.lock.remaining ?? 0) + "s"
                    : d.lock
                      ? "In use · " + d.lock.name
                      : supervised
                        ? "Start hardware test"
                        : "Take control"}
                </button>
              )}
              {supervised && !!d.writable.length && !d.lock && (
                <button disabled={pending} onClick={() => request("take")}>
                  Take control for presets
                </button>
              )}
              {d.lock && !d.lock.mine && rights.includes("override") && (
                <button
                  onClick={() => {
                    if (confirm("Release operator control?")) request("override", { confirm: true });
                  }}
                >
                  Override
                </button>
              )}
            </>
          ) : (
            <span className={styles.chip}>
              <LockKeyhole size={13} />
              Read only
            </span>
          )}
          <button onClick={() => setFull(!full)} aria-label={full ? "Exit full screen" : "Full screen"}>
            {full ? <Minimize2 size={17} /> : <Expand size={17} />}
          </button>
        </div>
      </div>
      {d?.ready && <p className={styles.knobHint}>Drag or turn a knob. Release to apply.</p>}
      {d?.lock?.mine && d.lock.supervised && (
        <div className={styles.notice} role="status">
          Controls are ready. Adjustments affect live audio.
        </div>
      )}
      {notice && (
        <div role="alert" className={styles.notice}>
          {notice}{" "}
          {!d && (
            <button onClick={retry}>
              <RefreshCw size={14} />
              Retry
            </button>
          )}
        </div>
      )}
      {result && (
        <div className={styles.result} role="status">
          {result}
        </div>
      )}
      {d && (
        <>
          <div className={styles.tabs}>
            {tabs.map((t) => (
              <button
                aria-pressed={tab === t}
                key={t}
                onClick={() => {
                  setTab(t);
                  if (t === "Outputs" || t === "Headphones") select("a.0");
                  if (t === "Processing" && !strips.slice(0, 9).includes(selected)) select("i.0");
                  if (t === "Inputs") select("i.0");
                }}
              >
                {t}
              </button>
            ))}
          </div>
          {tab === "Access" && rights.includes("override") ? (
            <MixerAccess people={people} userId={userId} channelName={(s) => title(d, s)} />
          ) : tab === "Connection" ? (
            <Connection data={d} request={request} pending={pending} />
          ) : tab === "History" ? (
            <div className={"panel " + styles.history}>
              <h3>Activity history</h3>
              {!d.history?.length && <p>No recorded actions.</p>}
              {d.history?.map((h, i) => (
                <div key={i}>
                  <span>
                    {new Date(h.at).toLocaleString()} · {h.name} · {h.uid}
                  </span>
                  <strong>
                    {h.action} {h.key} · {h.ok === null ? "Requested" : h.ok ? "Confirmed" : "Failed"}
                  </strong>
                  {h.key && (
                    <span>
                      Previous {h.from} · Requested {h.to} · Confirmed {h.confirmed ?? "—"}
                    </span>
                  )}
                  <span>{h.details || h.error}</span>
                </div>
              ))}
            </div>
          ) : tab === "Presets" ? (
            <Presets data={d} request={request} rights={rights} can={can} pending={pending} />
          ) : d.ready && tab === "Bluetooth" ? (
            <BluetoothPanel data={d} can={can} commit={commit} />
          ) : d.ready && tab === "Effects" ? (
            <Effects data={d} can={can} commit={commit} />
          ) : d.ready && (tab === "Headphones" || tab === "Processing") ? (
            <>
              <div className={styles.choices}>
                {(tab === "Headphones" ? strips.slice(9, 13) : strips.slice(0, 9)).map((id) => (
                  <button key={id} aria-pressed={selected === id} onClick={() => select(id)}>
                    {title(d, id)}
                  </button>
                ))}
              </div>
              <Details key={selected + d.epoch} data={d} id={selected} can={can} commit={commit} />
            </>
          ) : d.ready ? (
            <>
              <div key={tab + d.epoch} className={styles.bank}>
                {bank.map((id) => (
                  <Strip
                    key={id}
                    id={id}
                    data={d}
                    selected={selected === id}
                    select={() => select(id)}
                    can={can}
                    commit={commit}
                    meters={rights.includes("meters")}
                  />
                ))}
              </div>
              <Details key={selected + d.epoch} data={d} id={selected} can={can} commit={commit} />
            </>
          ) : (
            <p>Controls unavailable until a fresh snapshot arrives.</p>
          )}
        </>
      )}
    </div>
  );
  return full ? createPortal(content, document.body) : content;
}
