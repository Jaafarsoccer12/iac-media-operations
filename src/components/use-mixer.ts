"use client";

import { useCallback, useEffect, useRef, useState } from "react";
export type Values = Record<string, string | number>;
export type Change = { key: string; from: number; to: number } | { key: string; from: string; to: string };
export type Preset = { id: string; name: string; values: Record<string, number> };
export type Status = {
  ready: boolean;
  name: string;
  epoch: string;
  last: number;
  latency: number | null;
  frames: number;
  attempts: number;
  fault: string;
  values: Values;
  writable: string[];
  lock: null | { name: string; mine: boolean; supervised?: boolean; remaining?: number };
  supervisedKeys?: string[];
  config?: { name: string; ip: string; addresses: string[]; ceiling: number };
  history?: {
    at: string;
    uid: string;
    name: string;
    action: string;
    key?: string;
    from?: number | string;
    to?: number | string;
    confirmed?: number | string;
    ok: boolean | null;
    details?: string;
    error?: string;
  }[];
  presets?: Preset[];
};

async function session(nonce?: string) {
  const response = await fetch("/api/mixer", {
    method: "POST",
    headers: { "content-type": "application/json" },
    cache: "no-store",
    body: JSON.stringify({ nonce }),
    signal: AbortSignal.timeout(7000),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error ?? "Mixer access unavailable");
  return data;
}
export function useMixer() {
  const [status, setStatus] = useState<Status | null>(null);
  const [rights, setRights] = useState<string[]>([]);
  const [notice, setNotice] = useState("Connecting to IAC…");
  const [result, setResult] = useState("");
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState(0);
  const socket = useRef<WebSocket | null>(null);
  const view = useRef<HTMLDivElement>(null);
  const expires = useRef<number>(0);
  const busy = useRef(false);
  const request = useCallback(
    (action: string, props: object = {}) => {
      const ws = socket.current;
      if (!status || ws?.readyState !== 1 || busy.current || ws.bufferedAmount > 0) {
        setResult("Unavailable. Wait for a fresh connection.");
        return;
      }
      busy.current = true;
      setPending(true);
      setResult("Request sent. Waiting for confirmation…");
      ws.send(
        JSON.stringify({
          type: "request",
          request: { ...props, action, epoch: status.epoch, sent: Date.now() },
        }),
      );
      expires.current = window.setTimeout(() => {
        setResult("Result unknown. Check the console before retrying.");
        ws.close();
      }, 5500);
    },
    [status],
  );

  useEffect(() => {
    let disposed = false,
      timer = 0,
      renewal = 0,
      activity = Date.now(),
      epoch = "",
      failures = 0;
    const peaks = new Map<string, { value: number; time: number; clip: number }>();
    function draw(levels: Record<string, number[]>) {
      const now = performance.now();
      view.current?.querySelectorAll<HTMLElement>("[data-vu]").forEach((el) => {
        const id = el.dataset.vu!,
          [key, index] = id.split("/");
        const byte = levels[key]?.[Number(index)];
        if (!Number.isFinite(byte)) return;
        const value = Math.min(100, byte / 2.54);
        const prev = peaks.get(id);
        const held =
          prev && now - prev.time < 900 && prev.value >= value
            ? prev
            : { value, time: now, clip: prev?.clip ?? 0 };
        if (byte >= 254) held.clip = now + 2000;
        peaks.set(id, held);
        el.style.setProperty("--level", value + "%");
        el.style.setProperty("--peak", held.value + "%");
        el.dataset.clip = String(held.clip > now);
        el.setAttribute("aria-valuenow", String(Math.round(value)));
      });
    }
    function clear() {
      window.clearTimeout(renewal);
      window.clearTimeout(expires.current);
      if (busy.current) setResult("Connection lost. Result unknown. Check the hardware.");
      busy.current = false;
      setPending(false);
      setStatus(null);
      epoch = "";
      peaks.clear();
    }
    function retryLater() {
      timer = window.setTimeout(connect, Math.min(15000, 1000 * 2 ** Math.min(4, failures++)));
    }
    async function connect() {
      try {
        const info = await session();
        if (disposed) return;
        const ws = (socket.current = new WebSocket(info.url));
        activity = Date.now();
        async function login(nonce: string) {
          try {
            const { ticket } = await session(nonce);
            if (!disposed && ws.readyState === 1) ws.send(JSON.stringify({ type: "auth", ticket }));
          } catch {
            ws.close();
          }
        }
        ws.onmessage = (event) => {
          if (disposed || socket.current !== ws) return;
          activity = Date.now();
          const msg = JSON.parse(event.data);
          if (msg.type === "challenge") void login(msg.nonce);
          if (msg.type === "ready") {
            failures = 0;
            setRights(msg.rights);
            renewal = window.setTimeout(() => void login(msg.nonce), 40000);
          }
          if (msg.type === "offline") {
            setStatus(null);
            setNotice("Local service offline. Waiting for the IAC computer.");
          }
          if (msg.type === "status") {
            if (epoch && msg.epoch !== epoch) peaks.clear();
            epoch = msg.epoch;
            setStatus(msg);
            setNotice(msg.ready ? "" : msg.fault || "Reconnecting to mixer…");
          }
          if (msg.type === "vu" && msg.epoch === epoch) draw(msg.levels);
          if (msg.type === "result") {
            window.clearTimeout(expires.current);
            busy.current = false;
            setPending(false);
            setResult((msg.ok ? "" : "Stopped · ") + msg.message);
          }
        };
        ws.onclose = () => {
          if (disposed || socket.current !== ws) return;
          socket.current = null;
          clear();
          setNotice("Communication lost. Reconnecting…");
          retryLater();
        };
      } catch (error) {
        if (disposed) return;
        clear();
        setNotice(error instanceof Error ? error.message : "Connection failed");
        retryLater();
      }
    }
    const watchdog = window.setInterval(() => {
      if (socket.current && Date.now() - activity > 8500) {
        setStatus(null);
        setNotice("No recent service data. Reconnecting…");
        socket.current.close();
      }
    }, 1000);
    void connect();
    return () => {
      disposed = true;
      window.clearInterval(watchdog);
      window.clearTimeout(timer);
      window.clearTimeout(renewal);
      window.clearTimeout(expires.current);
      socket.current?.close();
      socket.current = null;
      busy.current = false;
    };
  }, [retry]);
  return {
    view,
    status,
    rights,
    notice,
    result,
    pending,
    request,
    retry: () => {
      setPending(false);
      setStatus(null);
      setRetry((n) => n + 1);
    },
  };
}
