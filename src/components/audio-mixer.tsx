"use client";

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { Expand, LockKeyhole, Minimize2, Radio, RefreshCw, SlidersVertical } from "lucide-react";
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
  if (/\.(mix|gain|value|thresh|depth|range|trim)$/.test(key)) return db(v);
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
  const drag = useRef<{ id: number; y: number; start: number; target: number; height: number } | null>(null);
  const [draft, setDraft] = useState<number | null>(null);
  const { min, max } = spec(path)!;
  const step = path.endsWith(".pan")
    ? 0.01
    : /\.(q|ratio)$/.test(path)
      ? 0.1
      : /^(i\.\d\.gain)$/.test(path) || max > 500
        ? 1
        : 0.5;
  const bound = (n: number) => Math.min(max, Math.max(min, Number((Math.round(n / step) * step).toFixed(2))));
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
      tabIndex={disabled ? -1 : 0}
      style={{ "--pos": position + "%", "--angle": position * 2.7 - 135 + "deg" } as CSSProperties}
      onPointerDown={(e) => {
        if (disabled || drag.current || e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = {
          id: e.pointerId,
          start: value,
          target: value,
          y: e.clientY,
          height: dial ? 200 : e.currentTarget.getBoundingClientRect().height,
        };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (disabled || !d || d.id !== e.pointerId) return;
        const delta = d.y - e.clientY;
        if (Math.abs(delta) < 3) return;
        d.target = bound(Math.max(min, d.start) + (delta * (max - min)) / d.height);
        setDraft(d.target);
      }}
      onLostPointerCapture={cancel}
      onPointerCancel={cancel}
      onPointerUp={end}
      onKeyDown={(e) => {
        if (disabled || e.repeat || !["ArrowDown", "ArrowUp"].includes(e.key)) return;
        e.preventDefault();
        commit({ key: path, from: value, to: bound(value + (e.key === "ArrowUp" ? step : -step)) });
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
function Details({
  data,
  id,
  can,
  commit,
}: {
  data: Status;
  id: string;
  can: (key: string) => boolean;
  commit: (c: Change) => void;
}) {
  const v = data.values;
  const groups = [
    ["Equalizer", "eq."],
    ["High-pass", "eq.hp."],
    ["Compressor", "comp."],
    ["Noise gate", "gate."],
    ["De-esser", "ds."],
    ["Aux sends", "aux."],
    ["Effects", "fx."],
    [id.startsWith("f.") ? "Effect settings" : "Routing", ""],
  ];
  return (
    <div className={"panel " + styles.details}>
      <div className={styles.row}>
        <SlidersVertical size={16} />
        <strong>{title(data, id)}</strong>
        {["gain", "pan"].map((field) => {
          const key = id + "." + field;
          if (typeof v[key] !== "number" || !spec(key)) return null;
          return (
            <div className={styles.row} key={key}>
              <Adjuster path={key} value={Number(v[key])} disabled={!can(key)} commit={commit} dial />
              <span>
                {field === "gain" ? "Gain" : "Pan"}
                <b>{show(key, Number(v[key]))}</b>
              </span>
            </div>
          );
        })}
        {v[id + ".lock"] === 1 && <small>Hardware lock</small>}
      </div>
      <div className={styles.groups}>
        {groups.map(([label, field]) => {
          const prefix = id + "." + field;
          const keys = Object.keys(v).filter(
            (k) =>
              k.startsWith(prefix) &&
              (field
                ? !(field === "eq." && k.includes(".hp."))
                : /^(src|trim|mixminus|send2usb|send2ndi|auxMixMode|includeFx|phantom|amix|procBypass|fxtype|bypass|time|feedback|lpf|predelay)$/.test(
                    k.slice(prefix.length),
                  )),
          );
          if (!keys.length) return null;
          return (
            <details key={label}>
              <summary>{label}</summary>
              {keys.map((key) => {
                const short = key
                  .slice(prefix.length)
                  .replace(/^(\d)\./, (_, i) => String(+i + 1) + " · ")
                  .replaceAll(".", " · ");
                const editable = can(key);
                return (
                  <div key={key} className={styles.parameter}>
                    <span>{short}</span>
                    {editable && key.endsWith(".bypass") ? (
                      <button onClick={() => commit({ key, from: Number(v[key]), to: v[key] ? 0 : 1 })}>
                        {v[key] ? "Bypassed" : "Active"}
                      </button>
                    ) : editable ? (
                      <Adjuster dial path={key} value={Number(v[key])} disabled={false} commit={commit} />
                    ) : null}
                    <b>
                      {typeof v[key] === "number" && (spec(key) || key.endsWith(".trim"))
                        ? show(key, Number(v[key]))
                        : number(v[key])}
                    </b>
                  </div>
                );
              })}
            </details>
          );
        })}
      </div>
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
              {c.key} · {show(c.key, c.from)} → {show(c.key, c.to)}
            </p>
          ))}
          <button
            disabled={!changes.length || !rights.includes("recall") || !changes.every((c) => can(c.key))}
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

export default function AudioMixer() {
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
  const can = (key: string) =>
    !!d?.ready &&
    !!d.lock?.mine &&
    !pending &&
    d.writable.includes(key) &&
    rights.includes(spec(key)?.permission ?? "");
  function commit(change: Change) {
    if (!can(change.key)) return;
    const rule = spec(change.key)!;
    if (
      (rule.critical || rule.field === "mute") &&
      !confirm(
        title(d!, rule.strip) +
          " · " +
          rule.field +
          "\n" +
          show(change.key, change.from) +
          " → " +
          show(change.key, change.to) +
          "\nApply to live hardware?",
      )
    )
      return;
    request("set", { changes: [change], confirm: true });
  }
  const tabs = [
    "Inputs",
    "Outputs",
    ...(rights.includes("presets") || rights.includes("recall") ? ["Presets"] : []),
    ...(rights.includes("history") ? ["History"] : []),
    "Connection",
  ];
  const bank = tab === "Inputs" ? strips.slice(0, 9) : [...strips.slice(9), "m"];
  return (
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
          {d?.writable.length && rights.includes("remote") ? (
            <>
              <button
                disabled={pending || (!!d.lock && !d.lock.mine)}
                onClick={() => request(d.lock?.mine ? "release" : "take")}
              >
                {d.lock?.mine ? "Lock controls" : d.lock ? "In use · " + d.lock.name : "Take control"}
              </button>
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
                  if (t === "Outputs") select("a.0");
                  if (t === "Inputs") select("i.0");
                }}
              >
                {t}
              </button>
            ))}
          </div>
          {tab === "Connection" ? (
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
              <Details data={d} id={selected} can={can} commit={commit} />
            </>
          ) : (
            <p>Controls unavailable until a fresh snapshot arrives.</p>
          )}
        </>
      )}
    </div>
  );
}
