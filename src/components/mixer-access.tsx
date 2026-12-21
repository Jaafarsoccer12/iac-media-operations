"use client";
import { useEffect, useState } from "react";
import type { Profile } from "@/lib/types";
import { permissions, strips, type Grant } from "../../mixer/policy.mjs";
import styles from "./audio-mixer.module.css";

const groups = {
  "Viewing and control": {
    status: "See all channel settings",
    meters: "Live meters",
    history: "Activity history",
    remote: "Allow remote control",
  },
  Channels: {
    fader: "Faders",
    mute: "Mute and unmute",
    solo: "Solo",
    pan: "Pan",
    gain: "Gain and trim",
    rename: "Rename",
    color: "Channel colors",
  },
  Processing: {
    eq: "Equalizer",
    filter: "High-pass filter",
    gate: "Noise gate",
    compressor: "Compressor",
    deesser: "De-esser",
    bypass: "Bypass channel processing",
  },
  Effects: {
    reverbSend: "Channel reverb sends",
    delaySend: "Channel delay sends",
    reverb: "Reverb settings and return",
    delay: "Delay settings and return",
  },
  "Outputs and routing": {
    master: "Master fader",
    masterMute: "Master mute",
    phones: "Headphone level and mute",
    phonesMode: "Headphone mix mode",
    phonesSend: "Headphone sends",
    usb: "Headphone USB routing",
    bluetooth: "Bluetooth power",
  },
  Presets: { recall: "Recall permitted changes", presets: "Manage shared presets" },
};
type Grants = Record<string, Grant>;
async function api(input: object): Promise<Grants> {
  const response = await fetch("/api/mixer", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw Error("Could not verify mixer permissions. Reload to check the saved settings.");
  const data = await response.json();
  if (!data.grants) throw Error("Access settings are unavailable.");
  return data.grants;
}
export function MixerAccess({
  people,
  userId,
  channelName,
}: {
  people: Profile[];
  userId: string;
  channelName: (key: string) => string;
}) {
  const users = people.filter(
    (p) =>
      p.id !== userId &&
      p.active !== false &&
      p.role !== "Administrator" &&
      !p.accessRoles?.includes("Administrator"),
  );
  const [saved, setSaved] = useState<Grants | null>(null);
  const [target, setTarget] = useState("");
  const [draft, setDraft] = useState<Grant | null>(null);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const user = users.find((p) => p.id === target);
  useEffect(() => {
    let active = true;
    api({ action: "access" })
      .then((g) => {
        if (active) setSaved(g);
      })
      .catch((e) => {
        if (active) setMessage(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
  const current = draft ??
    saved?.[target] ?? {
      rights: permissions(user?.accessRoles ?? (user ? [user.role] : [])),
      channels: strips,
    };
  const blocked: Grant = { rights: [], channels: [] };
  function toggle(field: keyof Grant, k: string, on: boolean) {
    const next = { ...current, [field]: on ? [...current[field], k] : current[field].filter((r) => r !== k) };
    if (k === "status" && !on) next.rights = [];
    if (on && !next.rights.includes("status")) next.rights = ["status", ...next.rights];
    setDraft(next);
    setMessage("");
  }
  async function save(grant: Grant | null) {
    if (
      !user ||
      !confirm(
        (grant === null
          ? "Restore role defaults for "
          : grant.rights.length
            ? "Apply these mixer permissions to "
            : "Block all mixer access for ") +
          user.fullName +
          "? Their current mixer session will close.",
      )
    )
      return;
    setPending(true);
    try {
      setSaved(await api({ action: "grant", target, grant }));
      setDraft(null);
      setMessage("Mixer permissions saved for " + user.fullName + ".");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  function checks(title: string, field: keyof Grant, choices: Record<string, string>) {
    return (
      <fieldset key={title} disabled={pending}>
        <legend>{title}</legend>
        {Object.entries(choices).map(([key, label]) => (
          <label key={key}>
            <input
              type="checkbox"
              checked={current[field].includes(key)}
              onChange={(e) => toggle(field, key, e.target.checked)}
            />
            {label}
          </label>
        ))}
      </fieldset>
    );
  }
  return (
    <div className={"panel " + styles.access}>
      <strong>Mixer access</strong>
      <p>
        Your Administrator account has full access. Only administrators can assign permissions, test new
        controls, override a lock or change the connection. These permissions apply only to Audio Mixer.
      </p>
      <select
        aria-label="Team member"
        value={target}
        disabled={!saved || pending}
        onChange={(e) => {
          setTarget(e.target.value);
          setDraft(null);
          setMessage("");
        }}
      >
        <option value="">
          {!saved
            ? "Loading permissions…"
            : users.length
              ? "Choose a team member"
              : "No other active accounts"}
        </option>
        {users.map((p) => (
          <option key={p.id} value={p.id}>
            {p.fullName} · {p.username || p.role}
          </option>
        ))}
      </select>
      {user && saved && (
        <>
          <div className={styles.row}>
            <strong>{user.fullName}</strong>
            <span className={styles.chip}>
              {draft
                ? "Unsaved changes"
                : !saved[target]
                  ? "Role defaults"
                  : current.rights.length
                    ? "Custom access"
                    : "Blocked"}
            </span>
            <button
              disabled={pending}
              onClick={() => setDraft({ rights: ["status", "meters"], channels: [] })}
            >
              Monitor only
            </button>
            <button disabled={pending} className={styles.danger} onClick={() => save(blocked)}>
              Block access
            </button>
            <button disabled={pending} onClick={() => save(null)}>
              Restore role defaults
            </button>
          </div>
          <p>
            Checked permissions replace role defaults. Remote control requires a checked action and its
            channel. Only settings confirmed by mixer readback can be delegated. Bluetooth and shared preset
            management apply across the mixer.
          </p>
          {Object.entries(groups).map(([name, g]) => checks(name, "rights", g))}
          <p>
            Choose sources for send levels. Headphone sends also need the destination selected. Select the
            Delay or Reverb return to change its global settings.
          </p>
          <div className={styles.row}>
            <button disabled={pending} onClick={() => setDraft({ ...current, channels: strips })}>
              All channels
            </button>
            <button disabled={pending} onClick={() => setDraft({ ...current, channels: [] })}>
              Clear channels
            </button>
          </div>
          {checks(
            "Channels this person may change",
            "channels",
            Object.fromEntries(strips.map((s, i) => [s, (i < 8 ? i + 1 + " · " : "") + channelName(s)])),
          )}
          <div className={styles.row}>
            <button disabled={pending || !draft} className={styles.apply} onClick={() => save(current)}>
              Save permissions
            </button>
            <button disabled={pending || !draft} onClick={() => setDraft(null)}>
              Cancel
            </button>
          </div>
        </>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}
