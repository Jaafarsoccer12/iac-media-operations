"use client";

import { useRef, useState, type PointerEvent, type KeyboardEvent } from "react";
import type { Change, Status } from "./use-mixer";
import { spec } from "../../mixer/policy.mjs";
import styles from "./audio-mixer.module.css";

type GraphProps = {
  data: Status;
  id: string;
  kind: string;
  can: (key: string) => boolean;
  commit: (change: Change) => void;
  commitMany: (changes: Change[]) => void;
};
type Point = {
  name: string;
  color: string;
  x: number;
  y: number;
  xKey?: string;
  yKey?: string;
  xMode?: "freq" | "db";
  yMode?: "gain" | "threshold" | "depth" | "ratio";
};
type Drag = {
  id: number;
  x: number;
  y: number;
  point: Point;
  fromX?: number;
  fromY?: number;
  targets?: { key: string; value: number }[];
};
const left = 40,
  right = 700,
  top = 18,
  bottom = 210;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const freqX = (f: number) => left + (Math.log(clamp(f, 20, 20000) / 20) / Math.log(1000)) * (right - left);
const frequency = (x: number) => 20 * Math.pow(1000, clamp((x - left) / (right - left), 0, 1));
const dbX = (v: number) => left + clamp((v + 60) / 60, 0, 1) * (right - left);
const gainY = (v: number) => top + ((15 - clamp(v, -15, 15)) / 30) * (bottom - top);
const levelY = (v: number) => top - (clamp(v, -96, 0) / 96) * (bottom - top);
const dynY = (v: number) => top - (clamp(v, -60, 0) / 60) * (bottom - top);
const display = (v: number) => (Math.abs(v) >= 100 ? String(Math.round(v)) : String(Number(v.toFixed(1))));
function pathFrom(fn: (x: number) => number) {
  return Array.from({ length: 121 }, (_, i) => {
    const x = left + ((right - left) * i) / 120;
    return (i ? "L" : "M") + x.toFixed(1) + " " + clamp(fn(x), top, bottom).toFixed(1);
  }).join(" ");
}
export function ProcessorGraph({ data, id, kind, can, commit, commitMany }: GraphProps) {
  const svg = useRef<SVGSVGElement>(null),
    drag = useRef<Drag | null>(null);
  const [draft, setDraft] = useState<{ key: string; value: number }[] | null>(null);
  const original = (field: string) => {
    const v = data.values[id + "." + field];
    return typeof v === "number" && Number.isFinite(v) ? v : undefined;
  };
  const value = (field: string, fallback: number) =>
    draft?.find((entry) => entry.key === id + "." + field)?.value ?? original(field) ?? fallback;
  const key = (field: string) => id + "." + field;
  const points: Point[] = [];
  const isFreq = kind === "eq" || kind === "eq.hp" || kind === "ds";
  if (kind === "eq") {
    if (original("eq.hp.freq") !== undefined)
      points.push({
        name: "HP",
        color: "#f32d67",
        x: freqX(value("eq.hp.freq", 80)),
        y: gainY(0),
        xKey: key("eq.hp.freq"),
        xMode: "freq",
      });
    for (let i = 1; i <= 3; i++)
      if (original("eq.b" + i + ".freq") !== undefined && original("eq.b" + i + ".gain") !== undefined)
        points.push({
          name: String(i),
          color: ["", "#49c6db", "#438ee2", "#bd88cb"][i],
          x: freqX(value("eq.b" + i + ".freq", 1000)),
          y: gainY(value("eq.b" + i + ".gain", 0)),
          xKey: key("eq.b" + i + ".freq"),
          yKey: key("eq.b" + i + ".gain"),
          xMode: "freq",
          yMode: "gain",
        });
  } else if (kind === "eq.hp" && original("eq.hp.freq") !== undefined) {
    points.push({
      name: "HP",
      color: "#f32d67",
      x: freqX(value("eq.hp.freq", 80)),
      y: gainY(-3),
      xKey: key("eq.hp.freq"),
      xMode: "freq",
    });
  } else if (kind === "ds" && original("ds.freq") !== undefined && original("ds.thresh") !== undefined) {
    points.push({
      name: "DS",
      color: "#ff6635",
      x: freqX(value("ds.freq", 6000)),
      y: levelY(value("ds.thresh", -24)),
      xKey: key("ds.freq"),
      yKey: key("ds.thresh"),
      xMode: "freq",
      yMode: "threshold",
    });
  } else if (kind === "gate" && original("gate.thresh") !== undefined) {
    const t = value("gate.thresh", -40),
      depth = value("gate.depth", -40);
    points.push({
      name: "T",
      color: "#6acfe2",
      x: dbX(t),
      y: dynY(t),
      xKey: key("gate.thresh"),
      xMode: "db",
    });
    if (original("gate.depth") !== undefined)
      points.push({
        name: "R",
        color: "#6acfe2",
        x: dbX(t),
        y: dynY(t + depth),
        yKey: key("gate.depth"),
        yMode: "depth",
      });
  } else if (kind === "comp" && original("comp.thresh") !== undefined) {
    const t = value("comp.thresh", -20),
      ratio = value("comp.ratio", 2),
      gain = value("comp.gain", 0);
    points.push({
      name: "T",
      color: "#b587c7",
      x: dbX(t),
      y: dynY(t + gain),
      xKey: key("comp.thresh"),
      xMode: "db",
    });
    if (original("comp.ratio") !== undefined)
      points.push({
        name: "R",
        color: "#b587c7",
        x: right - 14,
        y: dynY(t + (0 - t) / ratio + gain),
        yKey: key("comp.ratio"),
        yMode: "ratio",
      });
  }
  if (!points.length) return null;
  const freqCurve = (x: number) => {
    const f = frequency(x);
    if (kind === "ds") {
      const center = value("ds.freq", 6000),
        q = value("ds.q", 1),
        range = value("ds.range", -8),
        t = value("ds.thresh", -24);
      return levelY(t + range * Math.exp(-Math.pow(Math.log2(f / center) * Math.max(0.4, q), 2) / 2));
    }
    let db = 0;
    if (value("eq.hp.bypass", 1) === 0) {
      const cutoff = value("eq.hp.freq", 80),
        order = value("eq.hp.slope", 12) / 6;
      db += -10 * Math.log10(1 + Math.pow(cutoff / f, 2 * order));
    }
    if (kind === "eq" && value("eq.bypass", 1) === 0)
      for (let i = 1; i <= 3; i++) {
        if (value("eq.b" + i + ".bypass", 0) !== 0) continue;
        const center = value("eq.b" + i + ".freq", 1000),
          g = value("eq.b" + i + ".gain", 0),
          q = value("eq.b" + i + ".q", 1);
        db += g * Math.exp(-Math.pow(Math.log2(f / center) * Math.max(0.25, q), 2) / 2);
      }
    return gainY(db);
  };
  const dynamics = (x: number) => {
    const input = -60 + ((x - left) / (right - left)) * 60;
    if (kind === "gate") {
      const t = value("gate.thresh", -40),
        depth = value("gate.depth", -40);
      return dynY(input + (input < t ? depth : 0));
    }
    const t = value("comp.thresh", -20),
      ratio = value("comp.ratio", 2),
      gain = value("comp.gain", 0);
    return dynY((input > t ? t + (input - t) / ratio : input) + gain);
  };
  function nextValue(d: Drag, axis: "x" | "y", dx: number, dy: number) {
    const p = d.point,
      path = axis === "x" ? p.xKey : p.yKey,
      from = axis === "x" ? d.fromX : d.fromY;
    const rule = path && spec(path);
    if (!path || !rule || from === undefined) return;
    let target = from;
    if (axis === "x")
      target = p.xMode === "freq" ? frequency(freqX(from) + dx) : from + (dx / (right - left)) * 60;
    else if (p.yMode === "gain") target = from - (dy / (bottom - top)) * 30;
    else if (p.yMode === "threshold") target = from - (dy / (bottom - top)) * 96;
    else if (p.yMode === "depth") target = from - (dy / (bottom - top)) * 80;
    else if (p.yMode === "ratio") {
      const t = value("comp.thresh", -20),
        gain = value("comp.gain", 0);
      const output = clamp(-((p.y + dy - top) / (bottom - top)) * 60, -60, 0);
      target = (0 - t) / Math.max(0.5, output - t - gain);
    }
    target = clamp(target, rule.min, rule.max);
    return {
      key: path,
      value: Number(p.xMode === "freq" && axis === "x" ? Math.round(target) : target.toFixed(1)),
    };
  }
  function move(e: PointerEvent<SVGGElement>) {
    const d = drag.current,
      rect = svg.current?.getBoundingClientRect();
    if (!d || d.id !== e.pointerId || !rect) return;
    const dx = ((e.clientX - d.x) * 720) / rect.width,
      dy = ((e.clientY - d.y) * 240) / rect.height;
    if (!d.targets && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
    const targets: { key: string; value: number }[] = [];
    for (const axis of ["x", "y"] as const) {
      const path = axis === "x" ? d.point.xKey : d.point.yKey;
      if (!path || !can(path)) continue;
      const v = nextValue(d, axis, dx, dy);
      if (v) targets.push(v);
    }
    d.targets = targets;
    setDraft(targets);
  }
  function finish(e: PointerEvent<SVGGElement>) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    setDraft(null);
    const changes: Change[] = [];
    for (const target of d.targets ?? []) {
      const from = target.key === d.point.xKey ? d.fromX : d.fromY;
      if (from !== undefined && target.value !== from && can(target.key))
        changes.push({ key: target.key, from, to: target.value });
    }
    if (changes.length) commitMany(changes);
  }
  function keyboard(e: KeyboardEvent<SVGGElement>, p: Point) {
    const axis = ["ArrowLeft", "ArrowRight"].includes(e.key)
      ? "x"
      : ["ArrowUp", "ArrowDown"].includes(e.key)
        ? "y"
        : null;
    if (!axis) return;
    const path = axis === "x" ? p.xKey : p.yKey,
      from = path && data.values[path];
    if (!path || !can(path) || typeof from !== "number") return;
    e.preventDefault();
    const d: Drag = {
      id: 0,
      x: 0,
      y: 0,
      point: p,
      fromX: typeof data.values[p.xKey ?? ""] === "number" ? Number(data.values[p.xKey!]) : undefined,
      fromY: typeof data.values[p.yKey ?? ""] === "number" ? Number(data.values[p.yKey!]) : undefined,
    };
    const direction = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
    const v = nextValue(d, axis, axis === "x" ? direction * 8 : 0, axis === "y" ? direction * 8 : 0);
    if (v && v.value !== from) commit({ key: path, from, to: v.value });
  }
  const line = pathFrom(isFreq ? freqCurve : dynamics);
  const axes = isFreq
    ? [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]
    : [-60, -50, -40, -30, -20, -10, 0];
  return (
    <div className={styles.graphWrap}>
      <div className={styles.graphHeading}>
        <strong>
          {kind === "eq"
            ? "Equalizer"
            : kind === "eq.hp"
              ? "High-pass filter"
              : kind === "gate"
                ? "Noise gate"
                : kind === "comp"
                  ? "Compressor"
                  : "De-esser"}
        </strong>
        <span>Illustrative curve · drag a handle to adjust</span>
      </div>
      <svg
        ref={svg}
        className={styles.graph}
        viewBox="0 0 720 240"
        preserveAspectRatio="none"
        role="group"
        aria-label={kind + " processing graph"}
      >
        <rect x={left} y={top} width={right - left} height={bottom - top} fill="#050506" />
        {axes.map((a) => {
          const x = isFreq ? freqX(a) : dbX(a);
          return (
            <g key={a}>
              <line x1={x} x2={x} y1={top} y2={bottom} stroke="#363638" />
              <text x={x} y="230" textAnchor="middle" className={styles.graphAxis}>
                {isFreq ? (a >= 1000 ? a / 1000 + "k" : a) : a}
              </text>
            </g>
          );
        })}
        {[0, 1, 2, 3, 4, 5, 6].map((i) => {
          const y = top + (i * (bottom - top)) / 6;
          return (
            <g key={i}>
              <line
                x1={left}
                x2={right}
                y1={y}
                y2={y}
                stroke={i === 3 && kind !== "ds" && isFreq ? "#777" : "#363638"}
              />
              <text x={left - 5} y={y + 4} textAnchor="end" className={styles.graphAxis}>
                {kind === "ds" ? -16 * i : isFreq ? 15 - 5 * i : -10 * i}
              </text>
            </g>
          );
        })}
        <path
          d={line}
          fill="none"
          stroke={
            kind === "gate" ? "#80d6e6" : kind === "comp" ? "#caa2db" : kind === "ds" ? "#ff8e69" : "#fff"
          }
          strokeWidth="2.5"
          vectorEffect="non-scaling-stroke"
        />
        {points.map((p) => {
          const xEnabled = !!p.xKey && can(p.xKey),
            yEnabled = !!p.yKey && can(p.yKey),
            active = xEnabled || yEnabled;
          const parts = [
            p.xKey && "horizontal " + p.xKey.split(".").slice(2).join(" "),
            p.yKey && "vertical " + p.yKey.split(".").slice(2).join(" "),
          ]
            .filter(Boolean)
            .join(", ");
          return (
            <g
              key={p.name}
              role="button"
              tabIndex={active ? 0 : -1}
              aria-disabled={!active}
              aria-label={p.name + " handle, " + parts}
              className={styles.graphHandle}
              onPointerDown={(e) => {
                if (!active || e.button !== 0 || drag.current) return;
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.current = {
                  id: e.pointerId,
                  x: e.clientX,
                  y: e.clientY,
                  point: p,
                  fromX:
                    typeof data.values[p.xKey ?? ""] === "number" ? Number(data.values[p.xKey!]) : undefined,
                  fromY:
                    typeof data.values[p.yKey ?? ""] === "number" ? Number(data.values[p.yKey!]) : undefined,
                };
              }}
              onPointerMove={move}
              onPointerUp={finish}
              onPointerCancel={() => {
                drag.current = null;
                setDraft(null);
              }}
              onLostPointerCapture={() => {
                drag.current = null;
                setDraft(null);
              }}
              onKeyDown={(e) => keyboard(e, p)}
            >
              <circle cx={p.x} cy={p.y} r="25" fill="transparent" />
              <circle
                cx={p.x}
                cy={p.y}
                r="15"
                fill={active ? p.color : "#333"}
                stroke={p.color}
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
              />
              <text
                x={p.x}
                y={p.y + 5}
                textAnchor="middle"
                fill={active ? "#050506" : "#ddd"}
                fontSize="13"
                fontWeight="700"
              >
                {p.name}
              </text>
            </g>
          );
        })}
      </svg>
      <small>
        {draft
          ? "Preview · " + draft.map((entry) => entry.key.split(".").slice(2).join(" ") + " " + display(entry.value)).join(" · ")
          : "Drag horizontally and vertically together to adjust both settings. Use the fields below for precise values."}
      </small>
    </div>
  );
}
