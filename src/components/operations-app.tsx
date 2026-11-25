"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ChangeEvent, type CSSProperties, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import NextImage from "next/image";
import {
  Activity, AlarmClock, AlertTriangle, ArrowDownToLine, ArrowRight, Bell, BookOpen, CalendarDays, Check, Paperclip,
  CheckCircle2, ChevronDown, ClipboardCheck, Clock3, FileText, HardDrive, Headphones, LayoutDashboard,
  BellRing, CheckCheck, LogOut, Menu, MessageCircle, MoreHorizontal, Moon, Move, Pencil, Plus, Radio, Reply, Search, Send, Settings2, ShieldCheck, Sparkles, Sun, Trash2, Users, Video, Wrench, X,
} from "lucide-react";
import { can, eventReadiness } from "@/lib/policy.mjs";
import { CHECKLIST_PROGRAM_PHASES, normalizeChecklistProgramPhase, orderChecklistProgramPhases } from "@/lib/checklist-phases.mjs";
import type { AppAccessRoleDefinition, AppData, AppRole, ChatAttachment, ChatMessage, ChecklistTemplateTask, EquipmentTemplateItem, MediaEvent, ProductionRoleDefinition, Profile, SessionContext, SopContentBlock } from "@/lib/types";
import { hasAccessRole, hasManagerAccess } from "@/lib/roles";
import { normalizeBrowserImage } from "@/lib/browser-media";

type PageKey = "dashboard" | "time" | "chat" | "events" | "equipment" | "checklists" | "sops" | "incidents" | "reports" | "notifications" | "settings";
type AppPayload = { context: SessionContext; data: AppData };
type TeamAccount = { id: string; fullName: string; email: string; username: string; jobTitle: string; avatarUrl?: string; role: AppRole; accessRoles?: AppRole[]; customAccessRoles?: string[]; active: boolean; emailConfirmed?: boolean; qualification?: string; createdAt?: string; lastSignInAt: string | null };
type ModalState = { type: string; id?: string; date?: string; member?: TeamAccount; username?: string; secret?: string } | null;

const accessRoles: AppRole[] = ["Administrator", "Director", "Videographer", "Video Switcher Operator", "Camera Operator", "PTZ Camera Operator", "Audio Operator", "Equipment Manager", "Video Operator", "Photography"];

const productionPositions = ["Camera Operator", "PTZ Camera Operator", "Video Operator", "Audio Operator", "Equipment Manager", "Photography", "Video Switcher Operator", "Videography", "Director"];
const categoryDefaults = { events: ["Happy", "Sad", "General"], equipment: ["Camera", "Audio", "Wiring", "Video", "Lighting", "Other"], incidents: ["Equipment damage", "Audio issue", "Video issue", "Stream interruption", "Recording issue", "Network", "Other"], checklists: [...CHECKLIST_PROGRAM_PHASES], sops: ["Production", "Audio", "Video", "Livestream & recording", "Equipment", "Operations", "Safety"] };
const weekdayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function selectedProductionRoles(value?: string) {
  const selected = new Set((value ?? "").split(/\s*[·,;]\s*/).map((role) => role.trim() === "Videographer" ? "Videography" : role.trim()).filter(Boolean));
  return [...selected];
}

const teamInvitePresets: { id: string; fullName: string; username: string; productionRoles: string[]; accessRoles: AppRole[] }[] = [
  { id: "director", fullName: "Director", username: "director", productionRoles: ["Director"], accessRoles: ["Director"] },
  { id: "ptz-operator", fullName: "PTZ Camera Operator", username: "ptz.operator", productionRoles: ["PTZ Camera Operator"], accessRoles: ["PTZ Camera Operator"] },
  { id: "equipment-manager", fullName: "Equipment Manager", username: "equipment.manager", productionRoles: ["Audio Operator"], accessRoles: ["Audio Operator", "Equipment Manager"] },
  { id: "video-operator", fullName: "Video Operator", username: "video.operator", productionRoles: ["Video Operator"], accessRoles: ["Video Operator"] },
  { id: "photographer", fullName: "Photographer", username: "photographer", productionRoles: ["Photography"], accessRoles: ["Photography"] },
];

const navItems: { key: PageKey; label: string; icon: typeof LayoutDashboard; needs?: string }[] = [
  { key: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { key: "time", label: "Time", icon: AlarmClock, needs: "view_notifications" },
  { key: "chat", label: "Crew chat", icon: MessageCircle, needs: "view_notifications" },
  { key: "events", label: "Events & calendar", icon: CalendarDays },
  { key: "equipment", label: "Equipment", icon: HardDrive, needs: "view_equipment" },
  { key: "checklists", label: "Checklists", icon: CheckCircle2, needs: "complete_checklists" },
  { key: "sops", label: "SOP library", icon: BookOpen, needs: "view_sops" },
  { key: "incidents", label: "Incidents", icon: AlertTriangle, needs: "report_incidents" },
  { key: "reports", label: "Reports", icon: Activity, needs: "view_reports" },
  { key: "notifications", label: "Notifications", icon: Bell, needs: "view_notifications" },
  { key: "settings", label: "Settings", icon: Settings2, needs: "manage_system" },
];

const pageTitles: Record<PageKey, string> = {
  dashboard: "Dashboard", events: "Events & calendar", equipment: "Equipment & inventory",
  checklists: "Checklists", sops: "SOP library",
  incidents: "Incidents", reports: "Reports", notifications: "Notifications", settings: "Administration", time: "Time & alarms", chat: "Crew chat",
};

const emptyData: AppData = { profiles: [], events: [], assignments: [], assets: [], loans: [], checklistItems: [], checklistTemplates: [], equipmentTemplates: [], sops: [], incidents: [], notifications: [], timeAlarms: [], content: [], audit: [] };
const sharedTimeZone = "America/New_York";
const themeStorageKey = "iac-media-operations-theme";
const themeChangeEvent = "iac-media-operations-theme-change";

function getStoredDarkMode() {
  if (typeof window === "undefined") return false;
  try { return window.localStorage.getItem(themeStorageKey) === "dark"; }
  catch { return false; }
}
function subscribeToTheme(onChange: () => void) {
  window.addEventListener(themeChangeEvent, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(themeChangeEvent, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function initials(name: string) { return name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase(); }
function displayDate(value: string) { return new Date(`${value}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }); }
function localCalendarDate() { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; }
function displayTime(value: string) { const normalized = /^\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(value) ? value.slice(0, 5) : ""; if (!normalized) return "To be confirmed"; const [hour, minute] = normalized.split(":").map(Number); return new Date(2000, 0, 1, hour, minute).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }); }
function eventAttendanceRoster(data: AppData, eventId: string) {
  return data.profiles.filter((profile) => profile.active !== false).map((profile) => {
    const response = data.eventAttendance?.find((item) => item.eventId === eventId && item.userId === profile.id)?.response ?? "Pending";
    return { id: profile.id, userId: profile.id, roleName: profile.jobTitle || profile.role, response };
  }).sort((a, b) => data.profiles.find((profile) => profile.id === a.userId)!.fullName.localeCompare(data.profiles.find((profile) => profile.id === b.userId)!.fullName));
}
function normalizedProgramTitle(value: string) { return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase().replace(/[^a-z0-9]/g, ""); }
function eventTimeRange(event: MediaEvent) { return event.startTime && event.endTime ? `${displayTime(event.startTime)}–${displayTime(event.endTime)}` : "Time to be confirmed"; }
function normalizeEventTimeInput(value: unknown) {
  if (typeof value !== "string") return value;
  const match = /^(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(value.trim());
  return match ? match[1] : value;
}

function phaseOptions(data: AppData) { return orderChecklistProgramPhases(data.categories?.checklists); }
function ProgramPhaseButtons({ data, event, onSelect }: { data: AppData; event: MediaEvent; onSelect: (phase: string) => void }) {
  const phases = phaseOptions(data);
  const current = normalizeChecklistProgramPhase(event.programPhase) ?? phases[0];
  return <div className="program-phase-picker" role="group" aria-label={`Set current program phase for ${event.title}`}>
    {phases.map((phase) => <button type="button" key={phase} className={current === phase ? "selected" : ""} aria-pressed={current === phase} onClick={() => onSelect(phase)}>{phase}</button>)}
  </div>;
}
function isRequiredPhaseOverdue(item: AppData["checklistItems"][number], event: MediaEvent, phases: string[]) {
  if (!item.required || item.status === "Complete") return false;
  const itemPhase = item.programPhase ?? phases[0];
  const currentPhase = event.programPhase ?? phases[0];
  const itemIndex = phases.indexOf(itemPhase);
  const currentIndex = phases.indexOf(currentPhase);
  return itemIndex >= 0 && currentIndex > itemIndex;
}
function formatStamp(value: string) { return new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); }
function centerTimeParts(epochMs: number) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: sharedTimeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3, hourCycle: "h23" }).formatToParts(new Date(epochMs)).map((part) => [part.type, part.value]));
  return { display: `${parts.hour}:${parts.minute}:${parts.second}.${parts.fractionalSecond}`, date: new Intl.DateTimeFormat("en-US", { timeZone: sharedTimeZone, weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(new Date(epochMs)), inputDate: new Intl.DateTimeFormat("en-CA", { timeZone: sharedTimeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(epochMs)) };
}
function formatAlarmCountdown(fireAt: string, nowMs: number) {
  const totalSeconds = Math.ceil(Math.max(0, Date.parse(fireAt) - nowMs) / 1000);
  if (!totalSeconds) return "Due now";
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours ? `${hours}h ${minutes}m ${seconds}s remaining` : `${minutes}m ${seconds}s remaining`;
}
function alarmCountdownHue(remainingMs: number) {
  if (remainingMs > 5 * 60_000) return 215;
  if (remainingMs <= 60_000) return 4;
  return Math.round(4 + 27 * ((remainingMs - 60_000) / (4 * 60_000)));
}
async function showPhoneAlarmNotification(alarmId: string, description: string) {
  if (typeof window === "undefined" || !("Notification" in window) || window.Notification.permission !== "granted" || !("serviceWorker" in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.ready;
    const options = {
      body: "Your task is due. Complete it in IAC Media Operations to stop reminders.",
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      tag: `iac-time-alarm-${alarmId}`,
      renotify: true,
      requireInteraction: true,
      vibrate: [500, 250, 500, 250, 800],
      actions: [{ action: "complete", title: "Task completed" }],
      data: { alarmId },
    } as NotificationOptions;
    await registration.showNotification(`Alarm: ${description}`, options);
  } catch { /* In-app reminders remain available when system notifications are unavailable. */ }
}
async function dismissPhoneAlarmNotification(alarmId: string) {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.ready;
    const notifications = await registration.getNotifications({ tag: `iac-time-alarm-${alarmId}` });
    notifications.forEach((notification) => notification.close());
  } catch { /* The alarm is still cleared from the app if system notifications are unavailable. */ }
}
function isStaff(role: AppRole) { return ["Administrator", "Director"].includes(role); }
function StatusPill({ children, tone = "neutral" }: { children: ReactNode; tone?: string }) { return <span className={`status-pill tone-${tone.toLowerCase().replaceAll(" ", "-")}`}>{children}</span>; }
function EmptyState({ icon: Icon = FileText, title, detail, action }: { icon?: typeof FileText; title: string; detail: string; action?: ReactNode }) {
  return <div className="empty-state"><span className="empty-icon"><Icon size={19} /></span><strong>{title}</strong><p>{detail}</p>{action}</div>;
}
function ProfileAvatar({ name, src, className }: { name: string; src?: string; className: string }) {
  return <span role="img" aria-label={`${name} profile photo`} className={className} style={src ? { backgroundImage: `url(${JSON.stringify(src)})` } : undefined}>{src ? null : initials(name)}</span>;
}
function BrandMark({ large = false }: { large?: boolean }) {
  return <span className={`brand-mark ${large ? "large" : ""}`} role="img" aria-label="Imam Ali Center logo" style={{ backgroundImage: "url('/iac-media-logo.png')", backgroundPosition: "center", backgroundSize: "contain" }} />;
}
function ProfilePhotoField({ name, personName, initialValue = "" }: { name: string; personName: string; initialValue?: string }) {
  const [photo, setPhoto] = useState(initialValue);
  const [cropSource, setCropSource] = useState<{ url: string; width: number; height: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [panX, setPanX] = useState(50);
  const [panY, setPanY] = useState(50);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => { if (cropSource) URL.revokeObjectURL(cropSource.url); }, [cropSource]);
  const selectPhoto = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    if (file.size > 12 * 1024 * 1024) {
      setError("Choose an image smaller than 12 MB.");
      return;
    }
    let normalizedFile: File;
    try { normalizedFile = await normalizeBrowserImage(file, 1200); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "This photo could not be converted."); return; }
    if (!normalizedFile.type.startsWith("image/")) { setError("Choose a JPG, PNG, or WebP image."); return; }
    const url = URL.createObjectURL(normalizedFile);
    const image = new Image();
    image.onload = () => {
      if (!image.naturalWidth || !image.naturalHeight) {
        URL.revokeObjectURL(url);
        setError("This photo format cannot be opened in this browser. Save it as a JPG, PNG, or WebP image and try again.");
        return;
      }
      setCropSource({ url, width: image.naturalWidth, height: image.naturalHeight });
      setZoom(1);
      setPanX(50);
      setPanY(50);
      setError("");
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      setError("This photo format cannot be opened in this browser. Save it as a JPG, PNG, or WebP image and try again.");
    };
    image.src = url;
  };
  const applyCrop = async () => {
    if (!cropSource) return;
    setProcessing(true);
    setError("");
    try {
      const image = new Image();
      image.src = cropSource.url;
      await new Promise<void>((resolve, reject) => {
        if (image.complete && image.naturalWidth) resolve();
        else { image.onload = () => resolve(); image.onerror = () => reject(new Error("This photo could not be opened.")); }
      });
      const cropSize = Math.min(cropSource.width, cropSource.height) / zoom;
      const cropLeft = (cropSource.width - cropSize) * panX / 100;
      const cropTop = (cropSource.height - cropSize) * panY / 100;
      let blob: Blob | null = null;
      for (const size of [512, 448, 384, 320, 256]) {
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("This photo could not be prepared. Choose another image.");
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, size, size);
        context.drawImage(image, cropLeft, cropTop, cropSize, cropSize, 0, 0, size, size);
        for (const quality of [0.82, 0.72, 0.62]) {
          blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
          if (blob && blob.size <= 260_000) break;
        }
        if (blob && blob.size <= 260_000) break;
      }
      if (!blob || blob.size > 260_000) throw new Error("This photo is too detailed to save. Try a smaller image.");
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("This photo could not be read."));
        reader.onerror = () => reject(new Error("This photo could not be read."));
        reader.readAsDataURL(blob);
      });
      setPhoto(dataUrl);
      setCropSource(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "This photo could not be processed. Choose another image.");
    } finally {
      setProcessing(false);
    }
  };
  const cropSize = cropSource ? Math.min(cropSource.width, cropSource.height) / zoom : 1;
  const cropImageStyle = cropSource ? {
    width: String(cropSource.width / cropSize * 100) + "%",
    height: String(cropSource.height / cropSize * 100) + "%",
    left: String(-(cropSource.width - cropSize) * panX / 100 / cropSize * 100) + "%",
    top: String(-(cropSource.height - cropSize) * panY / 100 / cropSize * 100) + "%",
    backgroundImage: "url(" + JSON.stringify(cropSource.url) + ")",
    backgroundSize: "100% 100%",
    backgroundRepeat: "no-repeat",
  } : undefined;
  return <><div className="profile-photo-editor"><ProfileAvatar name={personName} src={photo || undefined} className="avatar profile-photo-preview" /><div className="profile-photo-tools"><label className="form-field profile-photo-picker"><span>Profile picture</span><input type="file" accept="image/*" onChange={selectPhoto} /><small>Choose a photo from this device’s files or photo library.</small></label>{photo && <button type="button" className="text-button profile-photo-remove" onClick={() => { setPhoto(""); setError(""); }}>Remove photo</button>}{error && <small role="alert" className="profile-photo-error">{error}</small>}</div><input type="hidden" name={name} value={photo} /></div>
    {cropSource && <section className="profile-photo-crop" aria-label="Crop profile picture"><div className="photo-crop-preview-block"><div className="photo-crop-stage"><span className="photo-crop-image" role="img" aria-label="Selected photo crop preview" style={cropImageStyle} /></div><div><strong>Circle preview</strong><small>This is how your profile picture will appear.</small></div></div><div className="photo-crop-controls"><label>Zoom <input type="range" min="1" max="3" step="0.01" value={zoom} onChange={(event) => setZoom(Number(event.currentTarget.value))} /></label><label>Left / right <input type="range" min="0" max="100" value={panX} onChange={(event) => setPanX(Number(event.currentTarget.value))} /></label><label>Up / down <input type="range" min="0" max="100" value={panY} onChange={(event) => setPanY(Number(event.currentTarget.value))} /></label></div><div className="photo-crop-actions"><button type="button" className="button button-quiet" onClick={() => setCropSource(null)} disabled={processing}>Cancel</button><button type="button" className="button button-primary" onClick={() => void applyCrop()} disabled={processing}>{processing ? "Preparing photo…" : "Next"}<ArrowRight size={15} /></button></div></section>}
  </>;
}

export function OperationsApp() {
  const [authSettings, setAuthSettings] = useState<{ demoAvailable: boolean; supabaseConfigured: boolean } | null>(null);
  const [payload, setPayload] = useState<AppPayload | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [alarmDisplayNow, setAlarmDisplayNow] = useState(0);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState<PageKey>("dashboard");
  const [mobileNav, setMobileNav] = useState(false);
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<ModalState>(null);
  const [teamRefresh, setTeamRefresh] = useState(0);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [notificationAlert, setNotificationAlert] = useState<{ id: string; title: string; detail: string; alarmId?: string } | null>(null);
  const [chatUnread, setChatUnread] = useState<{ userId: string | null; count: number }>({ userId: null, count: 0 });
  const [animatedNavItems, setAnimatedNavItems] = useState<PageKey[]>([]);
  const [loginError, setLoginError] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const seenNotificationIds = useRef<Set<string> | null>(null);
  const notificationUserId = useRef<string | null>(null);
  const alarmReminderAt = useRef(new Map<string, number>());
  const notificationAudio = useRef<AudioContext | null>(null);
  const notificationSoundPending = useRef(false);
  const priorNavCounts = useRef<{ userId: string; chat: number; checklists: number; notifications: number } | null>(null);
  const navAnimationTimer = useRef<number | null>(null);
  const darkMode = useSyncExternalStore(subscribeToTheme, getStoredDarkMode, () => false);

  useEffect(() => {
    const openChat = () => setPage("chat");
    const requestedPage = new URLSearchParams(window.location.search).get("open");
    if (requestedPage === "chat") {
      openChat();
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.hash}`);
    }
    navigator.serviceWorker?.addEventListener("message", openChat);
    return () => navigator.serviceWorker?.removeEventListener("message", openChat);
  }, []);

  useEffect(() => {
    const updateClock = () => setAlarmDisplayNow(Date.now());
    updateClock();
    const timer = window.setInterval(updateClock, 1_000);
    return () => window.clearInterval(timer);
  }, []);

  const playNotificationTone = useCallback((audio: AudioContext) => {
    const startAt = audio.currentTime;
    for (const [frequency, offset] of [[880, 0], [1175, 0.14]] as const) {
      const oscillator = audio.createOscillator();
      const volume = audio.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      volume.gain.setValueAtTime(0.0001, startAt + offset);
      volume.gain.exponentialRampToValueAtTime(0.18, startAt + offset + 0.025);
      volume.gain.exponentialRampToValueAtTime(0.0001, startAt + offset + 0.28);
      oscillator.connect(volume);
      volume.connect(audio.destination);
      oscillator.start(startAt + offset);
      oscillator.stop(startAt + offset + 0.29);
    }
  }, []);

  const primeNotificationAudio = useCallback(() => {
    if (typeof window === "undefined" || !window.AudioContext) return;
    const audio = notificationAudio.current ??= new window.AudioContext();
    const resume = audio.state === "suspended" ? audio.resume() : Promise.resolve();
    void resume.then(() => {
      if (audio.state === "running" && notificationSoundPending.current) {
        notificationSoundPending.current = false;
        playNotificationTone(audio);
      }
    }).catch(() => undefined);
  }, [playNotificationTone]);
  const ringNotification = useCallback(() => {
    const audio = notificationAudio.current;
    if (!audio || audio.state !== "running") { notificationSoundPending.current = true; return; }
    playNotificationTone(audio);
  }, [playNotificationTone]);

  useEffect(() => {
    const unlockAudio = () => primeNotificationAudio();
    window.addEventListener("pointerdown", unlockAudio, { once: true });
    window.addEventListener("keydown", unlockAudio, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("keydown", unlockAudio);
      void notificationAudio.current?.close().catch(() => undefined);
      notificationAudio.current = null;
    };
  }, [primeNotificationAudio]);

  const load = useCallback(async (showLoginFailure = false) => {
    try {
      const settings = await fetch("/api/auth", { cache: "no-store" }).then((r) => r.json());
      setAuthSettings(settings);
      await fetch("/api/operations", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "process_due_alarms", payload: {} }) }).catch(() => undefined);
      const response = await fetch("/api/bootstrap", { cache: "no-store" });
      if (!response.ok) {
        const failure = await response.json().catch(() => null) as { error?: string } | null;
        setPayload(null); seenNotificationIds.current = null; notificationUserId.current = null;
        if (showLoginFailure) setLoginError(failure?.error ?? `Your sign-in was accepted, but the dashboard could not load (HTTP ${response.status}). Please try again.`);
        return false;
      }
      const body = await response.json();
      const nextPayload = body as AppPayload;
      setCurrentTime(Date.now());
      const nextUserId = nextPayload.context.user.id;
      const managerView = hasManagerAccess(nextPayload.context.user.accessRoles, nextPayload.context.user.role);
      const notificationCutoff = Date.now() - 24 * 60 * 60 * 1000;
      const nextNotifications = nextPayload.data.notifications.filter((item) => item.userId === nextUserId && (!managerView || Date.parse(item.date) >= notificationCutoff));
      if (notificationUserId.current !== nextUserId || !seenNotificationIds.current) {
        try {
          const saved = JSON.parse(window.localStorage.getItem(`iac-notifications-seen:${nextUserId}`) ?? "[]") as unknown;
          seenNotificationIds.current = new Set(Array.isArray(saved) ? saved.filter((value): value is string => typeof value === "string") : []);
        } catch { seenNotificationIds.current = new Set(); }
      }
      const seen = seenNotificationIds.current ??= new Set();
      const missed = nextNotifications.filter((item) => !item.read && !seen.has(item.id) && !item.href.startsWith("time-alarm:")).sort((a, b) => b.date.localeCompare(a.date));
      const arrival = missed[0];
      if (arrival) {
        setNotificationAlert({ id: arrival.id, title: arrival.title, detail: arrival.detail });
        ringNotification();
      }
      nextNotifications.forEach((item) => seen.add(item.id));
      if (seen.size > 500) seenNotificationIds.current = new Set([...seen].slice(-500));
      try { window.localStorage.setItem(`iac-notifications-seen:${nextUserId}`, JSON.stringify([...(seenNotificationIds.current ?? seen)])); } catch { /* Notifications still work when browser storage is unavailable. */ }
      notificationUserId.current = nextUserId;
      setPayload(nextPayload);
      return true;
    } catch (failure) {
      const detail = failure instanceof Error ? failure.message : "Could not connect to the application server.";
      if (showLoginFailure) setLoginError(`Sign-in could not finish loading the app: ${detail}`);
      else setNotice({ text: "Could not connect to the application server.", error: true });
      return false;
    } finally { setLoading(false); }
  }, [ringNotification]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  useEffect(() => {
    document.documentElement.dataset.theme = darkMode ? "dark" : "light";
  }, [darkMode]);
  const activeUserId = payload?.context.user.id;
  useEffect(() => {
    if (!activeUserId) return;
    const storageKey = `iac-chat-last-seen:${activeUserId}`;
    let lastSeen = 0;
    try {
      const saved = Number(window.localStorage.getItem(storageKey));
      lastSeen = Number.isFinite(saved) && saved > 0 ? saved : Date.now();
      window.localStorage.setItem(storageKey, String(lastSeen));
    } catch { lastSeen = Date.now(); }

    const markChatSeen = () => {
      lastSeen = Date.now();
      try { window.localStorage.setItem(storageKey, String(lastSeen)); } catch { /* Keep the in-memory timestamp for this session. */ }
      setChatUnread({ userId: activeUserId, count: 0 });
    };
    if (page === "chat") markChatSeen();
    let checkingMessages = false;
    const refreshUnreadCount = async () => {
      if (page === "chat" || document.visibilityState !== "visible" || checkingMessages) return;
      checkingMessages = true;
      try {
        const response = await fetch("/api/chat?summary=1", { cache: "no-store" });
        if (!response.ok) return;
        const body = await response.json() as { count?: number };
        setChatUnread({ userId: activeUserId, count: Math.max(0, Number(body.count) || 0) });
      } catch { /* The next poll will retry when the server is available. */ }
      finally { checkingMessages = false; }
    };
    void refreshUnreadCount();
    const timer = window.setInterval(() => {
      if (page === "chat") markChatSeen();
      else void refreshUnreadCount();
    }, 5_000);
    const onVisibility = () => { if (document.visibilityState === "visible") void refreshUnreadCount(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisibility); };
  }, [activeUserId, page]);

  useEffect(() => () => { if (navAnimationTimer.current !== null) window.clearTimeout(navAnimationTimer.current); }, []);

  useEffect(() => {
    if (!activeUserId) return;
    let checkingAlarm = false;
    const checkDueAlarms = async () => {
      if (checkingAlarm) return;
      checkingAlarm = true;
      try {
        const response = await fetch("/api/operations", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "process_due_alarms", payload: {} }) });
        if (!response.ok) return;
        const result = await response.json() as { triggered?: number };
        if ((result.triggered ?? 0) > 0) await load();
      } catch { /* The next visible check will retry if the network is briefly unavailable. */ }
      finally { checkingAlarm = false; }
    };
    const refreshWhenVisible = () => { if (document.visibilityState === "visible") { void load(); void checkDueAlarms(); } };
    const timer = window.setInterval(() => void checkDueAlarms(), 2_000);
    const refreshTimer = window.setInterval(refreshWhenVisible, 15_000);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(refreshTimer);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [activeUserId, load]);

  useEffect(() => {
    if (!activeUserId || !payload) return;
    const remindForPendingAlarms = () => {
      const nowMs = Date.now();
      for (const alarm of payload.data.timeAlarms) {
        if (alarm.userId !== activeUserId || !alarm.triggeredAt || alarm.completedAt || alarm.cancelledAt) continue;
        if (!payload.data.notifications.some((item) => item.userId === activeUserId && item.href === `time-alarm:${alarm.id}`)) continue;
        const storageKey = `iac-alarm-reminder:${activeUserId}:${alarm.id}`;
        let lastReminderAt = alarmReminderAt.current.get(alarm.id) ?? 0;
        if (!lastReminderAt) {
          try { lastReminderAt = Number(window.localStorage.getItem(storageKey) ?? 0) || 0; } catch { /* Session memory is enough when storage is unavailable. */ }
        }
        if (nowMs - lastReminderAt < 60_000) continue;
        alarmReminderAt.current.set(alarm.id, nowMs);
        try { window.localStorage.setItem(storageKey, String(nowMs)); } catch { /* Continue reminding during this session. */ }
        setNotificationAlert({ id: `${alarm.id}-${nowMs}`, title: "Alarm is due", detail: alarm.description, alarmId: alarm.id });
        ringNotification();
        if ("vibrate" in navigator) navigator.vibrate([500, 250, 500, 250, 800]);
        void showPhoneAlarmNotification(alarm.id, alarm.description);
      }
    };
    remindForPendingAlarms();
    const timer = window.setInterval(remindForPendingAlarms, 1_000);
    return () => window.clearInterval(timer);
  }, [activeUserId, payload, ringNotification]);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const onServiceWorkerMessage = (event: MessageEvent<{ type?: string; alarmId?: string }>) => {
      if (event.data?.type === "alarm-completed" && typeof event.data.alarmId === "string") {
        const alarmId = event.data.alarmId;
        setNotificationAlert((current) => current?.alarmId === alarmId ? null : current);
        void dismissPhoneAlarmNotification(alarmId);
        void load();
      }
    };
    navigator.serviceWorker.addEventListener("message", onServiceWorkerMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onServiceWorkerMessage);
  }, [load]);

  const setDarkMode = useCallback((next: boolean | ((current: boolean) => boolean)) => {
    const selected = typeof next === "function" ? next(getStoredDarkMode()) : next;
    const selectedTheme = selected ? "dark" : "light";
    try { window.localStorage.setItem(themeStorageKey, selectedTheme); } catch { /* Keep the current-tab preference even if storage is unavailable. */ }
    document.documentElement.dataset.theme = selectedTheme;
    window.dispatchEvent(new Event(themeChangeEvent));
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 4200);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!notificationAlert || notificationAlert.alarmId) return;
    const timer = window.setTimeout(() => setNotificationAlert(null), 6500);
    return () => window.clearTimeout(timer);
  }, [notificationAlert]);
  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        document.querySelector<HTMLInputElement>(".global-search input")?.focus();
      } else if (event.key === "Escape" && document.activeElement?.matches(".global-search input")) {
        setSearch("");
        (document.activeElement as HTMLElement).blur();
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, []);

  const signInDemoAccount = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setLoginBusy(true); setLoginError("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/auth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "demo_login", username: form.get("username"), password: form.get("password") }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Could not sign in.");
      await load(true);
    } catch (error) { setLoginError(error instanceof Error ? error.message : "Could not sign in."); }
    finally { setLoginBusy(false); }
  };

  const signInSupabase = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setLoginBusy(true); setLoginError("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/auth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "login", identifier: form.get("identifier"), password: form.get("password") }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Could not sign in.");
      await load(true);
    } catch (error) { setLoginError(error instanceof Error ? error.message : "Could not sign in."); }
    finally { setLoginBusy(false); }
  };

  const run = useCallback(async (action: string, payload: Record<string, unknown> = {}) => {
    const endpoint = action.startsWith("team_") ? "/api/admin/team" : action.startsWith("profile_") ? "/api/profile" : "/api/operations";
    const apiAction = action === "profile_update" ? "update_profile" : action === "profile_change_password" ? "change_password" : action;
    const body = endpoint === "/api/profile" ? { action: apiAction, ...payload } : { action: apiAction, payload };
    const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? "Action failed.");
    return result;
  }, []);

  const handleForm = (action: string) => async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const values = Object.fromEntries(formData.entries()) as Record<string, unknown>;
    if (action === "update_member_roles") { values.accessRoles = formData.getAll("accessRoles"); values.customAccessRoles = formData.getAll("customAccessRoles"); }
    if (action === "team_invite" || action === "team_update_member") {
      values.accessRoles = formData.getAll("accessRoles");
      values.customAccessRoles = formData.getAll("customAccessRoles");
      values.jobTitle = formData.getAll("productionRoles").filter((value): value is string => typeof value === "string").join(" · ");
    }
        if (action === "create_event" || action === "update_event") {
      values.assignedUserIds = formData.getAll("assignedUserIds");
      for (const key of ["startTime", "endTime", "setupTime"]) values[key] = normalizeEventTimeInput(values[key]);
    }
    if (action === "create_checklist_template" || action === "update_checklist_template" || action === "quick_assign_checklist") {
      try { values.tasks = JSON.parse(String(formData.get("tasks") ?? "[]")); }
      catch { setNotice({ text: "Check the task list and try again.", error: true }); return; }
    }
    if (["create_equipment_template", "update_equipment_template", "quick_assign_equipment"].includes(action)) {
      try { values.items = JSON.parse(String(formData.get("items") ?? "[]")); }
      catch { setNotice({ text: "Check the equipment list and try again.", error: true }); return; }
    }
    if (["report_incident", "update_incident", "complete_own_incident"].includes(action)) values.photos = formData.getAll("photos").filter((value): value is string => typeof value === "string" && value.startsWith("data:image/"));
    if (["create_sop", "update_sop_content", "update_sop_audience"].includes(action)) values.assignedUserIds = formData.getAll("assignedUserIds");
    if (action === "create_sop" || action === "update_sop_content") {
      try { values.steps = JSON.parse(String(formData.get("steps") ?? "[]")); }
      catch { setNotice({ text: "Check the SOP instructions and try again.", error: true }); return; }
      try { values.contentBlocks = JSON.parse(String(formData.get("contentBlocks") ?? "[]")); }
      catch { setNotice({ text: "Check the SOP instructions and try again.", error: true }); return; }
    }
    if (action === "create_event") values.timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    if (action === "update_event") values.timeZone = data.events.find((item) => item.id === String(values.eventId))?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    if ((action === "create_event" || action === "update_event") && values.leadId === "none") values.leadId = "";
    if (action === "issue_equipment") values.timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    if (action === "quick_assign_equipment") values.timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    for (const key of ["livestream", "recording", "photography", "reviewConfirmed", "active", "availableToAll"]) values[key] = form.querySelector<HTMLInputElement>(`[name="${key}"]`)?.checked ?? false;
    if (action === "create_checklist_item" || action === "update_checklist_item") values.required = form.querySelector<HTMLInputElement>('[name="required"]')?.checked ?? false;
    for (const key of ["eventId", "assetId", "backupUserId"]) if (values[key] === "") delete values[key];
    if (modal?.type === "flag-check") { values.itemId = modal.id; values.status = "Needs attention"; }
    if (modal?.type === "resolve-incident") { values.incidentId = modal.id; }
    if (modal?.type === "edit-incident") { values.incidentId = modal.id; }
    if (modal?.type === "edit-checklist-item" || modal?.type === "delete-checklist-item") values.itemId = modal.id;
    if (modal?.type === "checkout-equipment") values.assetId = modal.id;
    if (modal?.type === "edit-asset") values.assetId = modal.id;
    if (modal?.type === "return-equipment") values.loanId = modal.id;
    if (modal?.type === "publish-sop") { values.sopId = modal.id; values.reviewConfirmed = values.reviewConfirmed === true; }
    if (modal?.type === "edit-sop") values.sopId = modal.id;
    try {
      const result = await run(action, values);
      if (action === "quick_assign_checklist" && typeof values.userId === "string") window.localStorage.setItem(`iac-last-checklist-person-${payload?.context?.user.id ?? "default"}`, values.userId);
      if (action === "quick_assign_equipment" && typeof values.borrowerId === "string" && typeof values.templateId === "string") {
        try { window.localStorage.setItem(`iac-last-equipment-person-${payload?.context?.user.id ?? "default"}-${values.templateId}`, values.borrowerId); } catch { /* Remembered selection is optional if browser storage is unavailable. */ }
      }
      if (!(["add_category", "delete_category", "reorder_categories"].includes(action))) setModal(null);
      if (action.startsWith("team_") || action === "update_member_roles") setTeamRefresh((value) => value + 1);
      if (result.temporaryPassword) setModal({ type: "credential-reveal", username: String(result.username ?? ""), secret: String(result.temporaryPassword) });
      const sheetSyncNotReady = action === "create_asset" && result.sheetSynced === false;
      setNotice({ text: result.temporaryPassword ? "Save these sign-in details and give them to the account owner." : sheetSyncNotReady ? "Equipment was added in the app, but not copied to the Google Sheet. Set up the server-side Sheets connection before adding items you need synced." : actionSuccess(action), error: sheetSyncNotReady });
      await load();
    } catch (error) { setNotice({ text: error instanceof Error ? error.message : "The action could not be completed.", error: true }); }
  };

  const doAction = async (action: string, values: Record<string, unknown> = {}) => {
    try { const result = await run(action, values); if (action === "complete_time_alarm" && typeof values.alarmId === "string") { const alarmId = values.alarmId; setNotificationAlert((current) => current?.alarmId === alarmId ? null : current); void dismissPhoneAlarmNotification(alarmId); } const sheetSyncNotReady = action === "create_asset" && result.sheetSynced === false; setNotice({ text: result.temporaryPassword ? "Save the new password and give it to the account owner." : sheetSyncNotReady ? "Equipment was added in the app, but not copied to the Google Sheet. Set up the server-side Sheets connection before adding items you need synced." : actionSuccess(action), error: sheetSyncNotReady }); if (result.temporaryPassword) setModal({ type: "credential-reveal", username: String(result.username ?? ""), secret: String(result.temporaryPassword) }); if (action.startsWith("team_") || action === "update_member_roles") setTeamRefresh((value) => value + 1); await load(); }
    catch (error) { setNotice({ text: error instanceof Error ? error.message : "The action could not be completed.", error: true }); }
  };

  const deleteEquipment = async (assetId: string) => {
    try {
      await run("delete_asset", { assetId });
      setNotice({ text: actionSuccess("delete_asset") });
      await load();
      return true;
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "The equipment could not be deleted.", error: true });
      return false;
    }
  };

  const signOut = async () => {
    await fetch("/api/auth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "logout" }) });
    seenNotificationIds.current = null; notificationUserId.current = null; setChatUnread({ userId: null, count: 0 }); setNotificationAlert(null); setPage("dashboard"); setPayload(null); await load();
  };

  const context = payload?.context;
  const data = payload?.data ?? emptyData;
  const visibleNotificationAlert = notificationAlert?.alarmId && data.timeAlarms.some((alarm) => alarm.id === notificationAlert.alarmId && (alarm.completedAt || alarm.cancelledAt))
    ? null
    : notificationAlert;
  const allowedNav = useMemo(() => navItems.filter((item) => !item.needs || context?.capabilities.includes(item.needs)), [context]);
  const navCounts = useMemo(() => {
    const user = context?.user;
    if (!user) return { chat: 0, checklists: 0, notifications: 0 };
    const managerView = hasManagerAccess(user.accessRoles, user.role);
    const cutoff = currentTime - 24 * 60 * 60 * 1000;
    return {
      chat: chatUnread.userId === user.id ? chatUnread.count : 0,
      checklists: data.checklistItems.filter((item) => (managerView || item.userId === user.id) && (!managerView || !item.clearedFromChecklist) && item.status !== "Complete").length,
      notifications: data.notifications.filter((item) => item.userId === user.id && !item.read && (!managerView || Date.parse(item.date) >= cutoff)).length,
    };
  }, [context, data, chatUnread, currentTime]);
  useEffect(() => {
    const userId = context?.user.id;
    if (!userId) { priorNavCounts.current = null; return; }
    const previous = priorNavCounts.current;
    priorNavCounts.current = { userId, ...navCounts };
    if (!previous || previous.userId !== userId) return;
    const arrived: PageKey[] = [];
    if (navCounts.chat > previous.chat) arrived.push("chat");
    if (navCounts.checklists > previous.checklists) arrived.push("checklists");
    if (navCounts.notifications > previous.notifications) arrived.push("notifications");
    if (!arrived.length) return;
    const animationFrame = window.requestAnimationFrame(() => {
      setAnimatedNavItems(arrived);
      if (navAnimationTimer.current !== null) window.clearTimeout(navAnimationTimer.current);
      navAnimationTimer.current = window.setTimeout(() => setAnimatedNavItems([]), 1_250);
    });
    return () => window.cancelAnimationFrame(animationFrame);
  }, [context?.user.id, navCounts]);

  if (loading && !authSettings) return <div className="boot-screen"><BrandMark large /><span className="boot-pulse" />Preparing media operations</div>;
  if (!context) return <SignInScreen settings={authSettings} loading={loginBusy} error={loginError} onDemoAccount={signInDemoAccount} onSupabase={signInSupabase} darkMode={darkMode} onToggleTheme={() => setDarkMode((value) => !value)} />;

  const user = context.user;
  const manager = hasManagerAccess(user.accessRoles, user.role);
  const nextPersonalAlarm = data.timeAlarms.filter((alarm) => alarm.userId === user.id && !alarm.cancelledAt && !alarm.completedAt).sort((a, b) => a.fireAt.localeCompare(b.fireAt))[0];
  const personalAlarmOverdue = Boolean(nextPersonalAlarm && (nextPersonalAlarm.triggeredAt || Date.parse(nextPersonalAlarm.fireAt) <= alarmDisplayNow));
  const personalAlarmRemainingMs = nextPersonalAlarm ? Date.parse(nextPersonalAlarm.fireAt) - alarmDisplayNow : Number.POSITIVE_INFINITY;
  const personalAlarmNearDue = Boolean(nextPersonalAlarm && !personalAlarmOverdue && personalAlarmRemainingMs > 0 && personalAlarmRemainingMs <= 5 * 60_000);
  const personalAlarmCritical = personalAlarmNearDue && personalAlarmRemainingMs <= 60_000;
  const notificationCutoff = currentTime - 24 * 60 * 60 * 1000;
  const unreadCount = data.notifications.filter((item) => item.userId === user.id && !item.read && (!manager || Date.parse(item.date) >= notificationCutoff)).length;
  const openIncidentCount = data.incidents.filter((item) => !["Resolved", "Closed"].includes(item.status)).length;
  const filteredSearch = search.trim().toLowerCase();
  const searchMatch = (text: string) => !filteredSearch || text.toLowerCase().includes(filteredSearch);

  const renderPage = () => {
    switch (page) {
      case "dashboard": return <Dashboard data={data} user={user} setPage={setPage} currentTime={currentTime} />;
      case "time": return <TimePage data={data} user={user} run={doAction} />;
      case "chat": return <CrewChatPage user={user} mode={context.mode} />;
      case "events": return <EventsPage data={data} user={user} searchMatch={searchMatch} openModal={setModal} run={doAction} />;
      case "equipment": return <EquipmentPage data={data} user={user} searchMatch={searchMatch} openModal={setModal} run={doAction} />;
      case "checklists": return <ChecklistsPage data={data} user={user} openModal={setModal} run={doAction} />;
      case "sops": return <SopPage data={data} user={user} searchMatch={searchMatch} openModal={setModal} run={doAction} />;
      case "incidents": return <IncidentsPage data={data} user={user} openModal={setModal} run={doAction} />;
      case "reports": return <ReportsPage data={data} user={user} run={doAction} />;
      case "notifications": return <NotificationsPage data={data} user={user} run={doAction} currentTime={currentTime} />;
      case "settings": return <SettingsPage data={data} context={context} openModal={setModal} doAction={doAction} refreshKey={teamRefresh} />;
      default: return null;
    }
  };

  return <div className="app-shell">
    <aside className={`sidebar ${mobileNav ? "is-open" : ""}`}>
      <div className="brand-lockup"><BrandMark /><div><strong>Media Operations</strong><span>IMAM ALI CENTER</span></div><button className="icon-button mobile-close" onClick={() => setMobileNav(false)} aria-label="Close menu"><X size={18} /></button></div>
      <div className="workspace-label">WORKSPACE</div>
      <nav className="primary-nav" aria-label="Main navigation">
        {allowedNav.map(({ key, label, icon: Icon }) => {
          const count = key === "chat" ? navCounts.chat : key === "checklists" ? navCounts.checklists : key === "notifications" ? unreadCount : 0;
          const countLabel = key === "chat" ? "unread messages" : key === "checklists" ? "unfinished checklist items" : "unread notifications";
          const isArriving = animatedNavItems.includes(key);
          return <button key={key} title={count > 0 ? `${label} · ${count} ${countLabel}` : label} aria-label={count > 0 ? `${label}, ${count} ${countLabel}` : label} className={`nav-link ${page === key ? "active" : ""} ${isArriving ? "is-arriving" : ""}`} onClick={() => { setPage(key); setMobileNav(false); }}><Icon size={18} strokeWidth={2} /><span>{label}</span>{count > 0 && <b className={`nav-count ${isArriving ? "is-arriving" : ""}`}>{count > 99 ? "99+" : count}</b>}{key === "incidents" && openIncidentCount > 0 && <b className="nav-count incident-nav-count" aria-label={`${openIncidentCount} open incidents`}>{openIncidentCount}</b>}</button>;
        })}
      </nav>
      <div className="sidebar-bottom"><div className={`connection ${context.mode === "demo" ? "demo-connection" : ""}`}><span className="connection-dot" /><span>{context.mode === "demo" ? "Local accounts" : "Supabase connected"}</span></div><div className="sidebar-user"><ProfileAvatar name={user.fullName} src={user.avatarUrl} className="avatar" /><div className="user-lines"><strong>{user.fullName}</strong><span>{user.role}</span></div><button className="icon-button signout" title="Sign out" onClick={signOut} aria-label="Sign out"><LogOut size={16} /></button></div></div>
    </aside>
    {mobileNav && <button className="nav-scrim" aria-label="Close navigation" onClick={() => setMobileNav(false)} />}
    <div className="main-column">
      <header className="topbar"><div className="topbar-left"><button className="icon-button menu-toggle" aria-label="Open menu" onClick={() => setMobileNav(true)}><Menu size={20} /></button><span className="breadcrumb">IAC <span>/</span> {pageTitles[page]}</span></div><div className="topbar-right"><label className="global-search"><Search size={16} /><input aria-label="Search visible records" placeholder="Search visible records" value={search} onChange={(event) => setSearch(event.target.value)} /><kbd>⌘ K</kbd></label><ThemeToggle darkMode={darkMode} onToggle={() => setDarkMode((value) => !value)} /><button className={`icon-button notification-button ${visibleNotificationAlert ? "is-alerting" : ""}`} onClick={() => setPage("notifications")} title="Notifications" aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ""}`}><Bell size={18} />{unreadCount > 0 && <b className="top-notification-count">{unreadCount > 99 ? "99+" : unreadCount}</b>}</button><button type="button" className="top-profile-button" title="My profile" aria-label="Open my profile" onClick={() => setModal({ type: "profile" })}><ProfileAvatar name={user.fullName} src={user.avatarUrl} className="top-avatar" /></button></div></header>
      <main key={page} className="main-content page-transition"><div className="page-heading"><div><div className="hero-badge page-heading-badge"><Sparkles size={12} /> OPERATIONS HUB — IN SYNC</div><div className="eyebrow">IMAM ALI CENTER · MEDIA TEAM</div><h1>{pageTitles[page]}</h1></div><div className="page-heading-meta"><span className="today-label">{new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</span>{page === "events" && can(user.accessRoles ?? user.role, "manage_events") && <button className="button button-primary" onClick={() => setModal({ type: "create-event" })}><Plus size={16} />Create event</button>}{page === "checklists" && hasManagerAccess(user.accessRoles, user.role) && <button className="button button-primary" onClick={() => setModal({ type: "create-checklist-item" })}><Plus size={16} />Add checklist item</button>}{page === "equipment" && can(user.accessRoles ?? user.role, "manage_equipment") && <button className="button button-primary" onClick={() => setModal({ type: "create-asset" })}><Plus size={16} />Add asset</button>}{page === "incidents" && can(user.accessRoles ?? user.role, "report_incidents") && <button className="button button-primary" onClick={() => setModal({ type: "report-incident" })}><AlertTriangle size={15} />Report issue</button>}{page === "sops" && can(user.accessRoles ?? user.role, "manage_sops") && <button className="button button-primary" onClick={() => setModal({ type: "create-sop" })}><Plus size={16} />New SOP</button>}</div></div>

        {loading && <div className="refresh-line"><span />Refreshing records…</div>}
        {search.trim() ? <GlobalSearchResults data={data} query={search.trim()} setPage={setPage} clear={() => setSearch("")} /> : renderPage()}
      </main>
    </div>
    {nextPersonalAlarm && alarmDisplayNow > 0 && <AlarmCountdownWidget alarm={nextPersonalAlarm} remainingMs={personalAlarmRemainingMs} nowMs={alarmDisplayNow} overdue={personalAlarmOverdue} nearDue={personalAlarmNearDue} critical={personalAlarmCritical} chatMode={page === "chat"} onOpen={() => setPage("time")} />}
    {visibleNotificationAlert?.alarmId ? <div key={visibleNotificationAlert.id} className="notification-arrival alarm-notification-arrival" role="status"><span className="notification-arrival-icon"><AlarmClock size={25} /></span><span><strong>Alarm is due</strong><small>{visibleNotificationAlert.detail} · Complete the task to stop reminders.</small></span><button className="button button-primary alarm-arrival-complete" type="button" onClick={() => { setNotificationAlert(null); void doAction("complete_time_alarm", { alarmId: visibleNotificationAlert.alarmId }); }}>Task completed</button></div> : visibleNotificationAlert && <button type="button" key={visibleNotificationAlert.id} className="notification-arrival" role="status" onClick={() => { setPage("notifications"); setNotificationAlert(null); }}><span className="notification-arrival-icon"><Bell size={24} /></span><span><strong>New notification</strong><small>{visibleNotificationAlert.title} · {visibleNotificationAlert.detail}</small></span><span className="notification-arrival-action">View</span></button>}
    {modal && <Modal state={modal} data={data} user={user} context={context} onClose={() => setModal(null)} openModal={setModal} onSubmit={handleForm} run={doAction} onDeleteAsset={deleteEquipment} />}
    {notice && <div role="status" className={`toast ${notice.error ? "toast-error" : ""}`}><span>{notice.error ? <AlertTriangle size={17} /> : <CheckCircle2 size={17} />}</span>{notice.text}<button className="icon-button" onClick={() => setNotice(null)} aria-label="Dismiss"><X size={15} /></button></div>}
  </div>;
}

function actionSuccess(action: string) {
  const messages: Record<string, string> = {
    create_event: "Event saved as a draft.", update_event: "Event updated.", create_calendar_program: "Mini program added to the calendar.", update_calendar_program: "Mini program updated.", delete_calendar_program: "Mini program removed from the calendar.", publish_event: "Schedule published.", delete_event: "Event deleted.", set_event_response: "Your event response was saved.", set_event_program_phase: "Program phase updated.", complete_checklist_item: "Checklist updated.", create_checklist_item: "Checklist item added for the selected member.", update_checklist_item: "Checklist item updated.", delete_checklist_item: "Checklist item removed.", clear_completed_checklists: "Completed items were cleared from the checklist view. Reports are unchanged.", create_checklist_template: "Checklist template saved.", update_checklist_template: "Checklist template updated.", duplicate_checklist_template: "Checklist template duplicated.", delete_checklist_template: "Checklist template deleted.", quick_assign_checklist: "Checklist assigned to the selected member.", create_equipment_template: "Equipment template saved.", update_equipment_template: "Equipment template updated.", duplicate_equipment_template: "Equipment template duplicated.", delete_equipment_template: "Equipment template deleted.", quick_assign_equipment: "Equipment handoff recorded from the saved template.", profile_update: "Your profile was updated.", profile_change_password: "Your password was changed.", create_asset: "Equipment added to inventory.", update_asset: "Equipment record updated.", set_asset_image: "Equipment photo updated.", delete_asset: "Equipment deleted.", delete_equipment_history: "Equipment handoff history deleted.", issue_equipment: "Equipment handoff recorded.", return_equipment: "Equipment return recorded.", report_incident: "Incident report sent to the administrator.", resolve_incident: "Incident resolution recorded.", complete_own_incident: "Incident job marked complete.", update_incident: "Incident record updated.", delete_incident: "Incident deleted.", add_category: "Category added.", delete_category: "Category removed.", reorder_categories: "Category order updated.", create_sop: "SOP draft saved for review.", update_sop_content: "SOP revised as a new draft version.", set_sop_photos: "SOP reference photos updated.", delete_sop: "SOP deleted.", update_sop_audience: "SOP visibility updated.", publish_sop: "Reviewed procedure published.", mark_notification_read: "Notification marked read.", complete_time_alarm: "Alarm marked complete. Reminders have stopped.", hide_service_history: "That service entry was removed from the report view. Its record is preserved.", reset_member_service_history: "That person's service history was cleared from recognition reports. Original records are preserved.", team_invite: "Invitation sent with a secure password setup link.", team_update_member: "Team account updated.", team_reset_password: "Password setup link sent.", team_set_password: "Password updated. Any pending invitation was activated. Share the new password privately.", team_activate_invitation: "Invitation activated.",
  };
  return messages[action] ?? "Changes saved.";
}

function GlobalSearchResults({ data, query, setPage, clear }: { data: AppData; query: string; setPage: (page: PageKey) => void; clear: () => void }) {
  const needle = query.toLowerCase();
  const results: { page: PageKey; section: string; title: string; detail: string }[] = [
    ...data.events.filter((item) => `${item.title} ${item.category} ${item.venue} ${item.date}`.toLowerCase().includes(needle)).map((item) => ({ page: "events" as const, section: "Event", title: item.title, detail: `${displayDate(item.date)} · ${item.venue} · ${item.category}` })),
    ...data.profiles.filter((item) => `${item.fullName} ${item.role} ${item.jobTitle ?? ""} ${(item.accessRoles ?? []).join(" ")}`.toLowerCase().includes(needle)).map((item) => ({ page: "settings" as const, section: "Team member", title: item.fullName, detail: `${(item.accessRoles ?? [item.role]).join(" · ")} · ${item.jobTitle || "Team account"}` })),
    ...data.assets.filter((item) => `${item.assetCode} ${item.name} ${item.category} ${item.location} ${item.status}`.toLowerCase().includes(needle)).map((item) => ({ page: "equipment" as const, section: "Equipment", title: item.name, detail: `${item.assetCode} · ${item.category} · ${item.quantity ?? 1} total · ${item.status}` })),
    ...data.sops.filter((item) => `${item.title} ${item.category} ${item.summary}`.toLowerCase().includes(needle)).map((item) => ({ page: "sops" as const, section: "Procedure", title: item.title, detail: `${item.category} · ${item.status} · version ${item.version}` })),
    ...data.checklistItems.filter((item) => `${item.label} ${item.status} ${item.note ?? ""}`.toLowerCase().includes(needle)).map((item) => ({ page: "checklists" as const, section: "Checklist", title: item.label, detail: `${data.events.find((event) => event.id === item.eventId)?.title ?? "Event"} · ${item.status}` })),
    ...data.incidents.filter((item) => `${item.category} ${item.severity} ${item.description} ${item.status}`.toLowerCase().includes(needle)).map((item) => ({ page: "incidents" as const, section: "Incident", title: item.category, detail: `${item.severity} · ${item.status} · ${item.description}` })),
    ...data.notifications.filter((item) => `${item.title} ${item.detail}`.toLowerCase().includes(needle)).map((item) => ({ page: "notifications" as const, section: "Notification", title: item.title, detail: item.detail })),
  ].slice(0, 30);
  return <><PageIntro title={`Search results for “${query}”`} detail="Results only include records your current role is allowed to access." /><div className="search-results-summary"><Search size={15} />{results.length} matching record{results.length === 1 ? "" : "s"}<button className="text-button" onClick={clear}>Clear search <X size={13} /></button></div>{results.length ? <div className="global-results-list">{results.map((result, index) => <button className="global-result" key={`${result.page}-${result.title}-${index}`} onClick={() => { setPage(result.page); clear(); }}><span className="global-result-icon">{result.section === "Equipment" ? <HardDrive size={16} /> : result.section === "Procedure" ? <BookOpen size={16} /> : result.section === "Team member" ? <Users size={16} /> : result.section === "Incident" ? <AlertTriangle size={16} /> : result.section === "Checklist" ? <ClipboardCheck size={16} /> : result.section === "Notification" ? <Bell size={16} /> : <CalendarDays size={16} />}</span><span className="global-result-copy"><small>{result.section}</small><strong>{result.title}</strong><span>{result.detail}</span></span><ArrowRight size={15} /></button>)}</div> : <EmptyState icon={Search} title="No matching records" detail="Try another name, event, asset ID, procedure, or status." />}</>;
}

function ThemeToggle({ darkMode, onToggle }: { darkMode: boolean; onToggle: () => void }) {
  const label = darkMode ? "Switch to light mode" : "Switch to dark mode";
  return <button className="icon-button theme-toggle" type="button" onClick={onToggle} aria-label={label} title={label}>{darkMode ? <Sun size={18} /> : <Moon size={18} />}</button>;
}

function SignInScreen({ settings, loading, error, onDemoAccount, onSupabase, darkMode, onToggleTheme }: { settings: { demoAvailable: boolean; supabaseConfigured: boolean } | null; loading: boolean; error: string; onDemoAccount: (event: FormEvent<HTMLFormElement>) => void; onSupabase: (event: FormEvent<HTMLFormElement>) => void; darkMode: boolean; onToggleTheme: () => void }) {
  return <div className="login-screen"><ThemeToggle darkMode={darkMode} onToggle={onToggleTheme} /><div className="login-panel"><div className="login-brand"><BrandMark large /><div className="hero-badge"><Sparkles size={12} /> IAC MEDIA OPS — BUILT TO FLOW</div><div className="eyebrow">IMAM ALI CENTER · MEDIA TEAM</div><h1 className="gradient-heading">Media Operations</h1><p className="login-subtitle">One connected workspace — from prep to final cue.</p></div>
    {settings?.demoAvailable && <><div className="demo-login-note"><Activity size={17} /><span><strong>Team sign in</strong><br />Use the username and password given to you by the administrator.</span></div><form className="login-form" onSubmit={onDemoAccount}><label>Username<input name="username" autoComplete="username" required /></label><label>Password<input name="password" type="password" autoComplete="current-password" required /></label><button className="button button-primary full-button" disabled={loading}>{loading ? "Signing in…" : "Sign in"}</button></form></>}
    {settings?.supabaseConfigured && <form className="login-form" onSubmit={onSupabase}><label>Username or sign-in email<input name="identifier" autoComplete="username" required /></label><label>Password<input name="password" type="password" autoComplete="current-password" required /></label><button className="button button-primary full-button" disabled={loading}>{loading ? "Signing in…" : "Sign in securely"}</button></form>}
    {error && <p className="login-error" role="alert">{error}</p>}
    {!settings?.demoAvailable && !settings?.supabaseConfigured && <EmptyState title="Sign-in is not configured" detail="Set Supabase credentials or start the development server with local demo mode enabled." />}
    <div className="login-footer"><ShieldCheck size={15} /> Role permissions are enforced by server actions and database policies.</div>
  </div><div className="login-side"><div className="login-side-mark"><Radio size={21} /> IAC MEDIA TEAM</div><div className="login-side-content"><div className="hero-badge hero-badge-dark"><Sparkles size={12} /> PRODUCTION, ORCHESTRATED — FOR IAC</div><div className="live-indicator"><span /> OPERATIONS DESK</div><h2>Move every moment — <em>in sync</em>.</h2><p>Leverage one seamless workflow — align the crew, elevate every program, and keep production moving.</p><div className="hero-icon-row"><div className="hero-icon-box"><span><CalendarDays size={17} /></span><strong>Align</strong><small>People + programs</small></div><div className="hero-icon-box"><span><Headphones size={17} /></span><strong>Amplify</strong><small>Audio + visuals</small></div><div className="hero-icon-box"><span><Radio size={17} /></span><strong>Activate</strong><small>Production flow</small></div></div><div className="signal-bars"><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /></div></div><div className="login-side-foot">LOCAL TIMEZONE — {Intl.DateTimeFormat().resolvedOptions().timeZone}</div></div></div>;
}

function PageIntro({ title, detail, children }: { title: string; detail: string; children?: ReactNode }) { return <div className="section-intro"><div><h2>{title}</h2><p>{detail}</p></div>{children}</div>; }

function ExpandableText({ text, lines = 3, className = "" }: { text: string; lines?: number; className?: string }) {
  const [expanded, setExpanded] = useState(false);
  const canExpand = text.length > 180;
  return <div className={`expandable-copy ${className}`}><p style={!expanded && canExpand ? { display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: lines, overflow: "hidden" } : undefined}>{text}</p>{canExpand && <button type="button" className="text-button" onClick={() => setExpanded((value) => !value)}>{expanded ? "Show less" : "Show more"}</button>}</div>;
}

function TimePage({ data, user, run }: { data: AppData; user: Profile; run: (action: string, values?: Record<string, unknown>) => Promise<void> }) {
  const [clockMs, setClockMs] = useState(0);
  const [clockSynced, setClockSynced] = useState(false);
  const [scheduleMode, setScheduleMode] = useState<"countdown" | "clock">("countdown");
  const [phoneAlertPermission, setPhoneAlertPermission] = useState<NotificationPermission | "unsupported">("unsupported");
  const clockOffset = useRef(0);
  const manager = hasManagerAccess(user.accessRoles, user.role);
  const administrator = hasAccessRole(user.accessRoles, user.role, "Administrator");
  const center = clockMs ? centerTimeParts(clockMs) : null;
  const alarms = [...(data.timeAlarms ?? [])].filter((alarm) => !alarm.completedAt).sort((a, b) => Number(Boolean(a.cancelledAt || a.triggeredAt)) - Number(Boolean(b.cancelledAt || b.triggeredAt)) || a.fireAt.localeCompare(b.fireAt));
  const activePeople = data.profiles.filter((profile) => profile.active !== false).sort((a, b) => a.fullName.localeCompare(b.fullName));

  useEffect(() => {
    let mounted = true;
    const synchronize = async () => {
      const requestStarted = Date.now();
      try {
        const response = await fetch("/api/time", { cache: "no-store" });
        if (!response.ok) return;
        const body = await response.json() as { epochMs: number };
        const responseReceived = Date.now();
        if (!mounted || !Number.isFinite(body.epochMs)) return;
        clockOffset.current = body.epochMs - (requestStarted + responseReceived) / 2;
        setClockMs(responseReceived + clockOffset.current);
        setClockSynced(true);
      } catch { /* Keep displaying the device clock if the brief sync request is unavailable. */ }
    };
    void synchronize();
    const timer = window.setInterval(() => void synchronize(), 30_000);
    return () => { mounted = false; window.clearInterval(timer); };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setClockMs(Date.now() + clockOffset.current), 25);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setPhoneAlertPermission("Notification" in window ? window.Notification.permission : "unsupported"), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const enablePhoneAlerts = async () => {
    if (!("Notification" in window)) { setPhoneAlertPermission("unsupported"); return; }
    try { setPhoneAlertPermission(await window.Notification.requestPermission()); }
    catch { setPhoneAlertPermission("denied"); }
  };

  const createAlarm = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form).entries()) as Record<string, unknown>;
    values.scheduleMode = scheduleMode;
    await run("create_time_alarm", values);
    form.reset();
  };

  return <>
    <PageIntro title="Shared timecode" detail="The same center time is shown on every phone and computer, synchronized with the app server.">{administrator && alarms.some((alarm) => !alarm.cancelledAt && !alarm.completedAt) && <button className="button button-small button-quiet danger-text" type="button" onClick={() => { if (window.confirm("Clear every active team alarm and stop its reminders? Completed alarms and their history will remain unchanged.")) void run("admin_clear_active_time_alarms"); }}><Trash2 size={14} />Clear all active alarms</button>}</PageIntro>
    <section className="time-clock-panel" aria-label="Shared center time">
      <div className="time-clock-topline"><span className="time-clock-indicator" /><span>IMAM ALI CENTER · EASTERN TIME</span><span className={`time-sync-state ${clockSynced ? "is-synced" : ""}`}>{clockSynced ? "Synced" : "Syncing"}</span></div>
      <output className="timecode-display" aria-label={`Current time ${center?.display ?? "syncing"}`}>{center?.display ?? "--:--:--.---"}</output>
      <div className="time-clock-bottom"><span>{center?.date ?? "Synchronizing center time…"}</span><span>HH : MM : SS . milliseconds</span></div>
    </section>

    <div className="time-content-grid">
      <section className="panel time-alarm-panel">
        <div className="panel-heading"><div><span className="eyebrow">SCHEDULE</span><h3>Set an alarm</h3></div><AlarmClock size={18} /></div>
        <form className="time-alarm-form" onSubmit={createAlarm}>
          {manager && <label className="form-field"><span>Who should get this alarm?</span><select name="userId" defaultValue="" required><option value="" disabled>Choose a team member</option><option value={user.id}>Me · {user.fullName}</option>{activePeople.filter((profile) => profile.id !== user.id).map((profile) => <option key={profile.id} value={profile.id}>{profile.fullName} · {profile.role}</option>)}</select></label>}
          <div className="time-alarm-mode" role="group" aria-label="Choose when the alarm should go off">
            <button className={scheduleMode === "countdown" ? "is-selected" : ""} type="button" aria-pressed={scheduleMode === "countdown"} onClick={() => setScheduleMode("countdown")}>In minutes</button>
            <button className={scheduleMode === "clock" ? "is-selected" : ""} type="button" aria-pressed={scheduleMode === "clock"} onClick={() => setScheduleMode("clock")}>At a time</button>
          </div>
          {scheduleMode === "countdown" ? <label className="form-field"><span>Minutes from now</span><input name="minutes" type="number" min={1} max={10080} step={1} defaultValue={20} required /></label> : <div className="time-alarm-input-row"><label className="form-field"><span>Date · Eastern time</span><input name="date" type="date" required min={center?.inputDate} defaultValue={center?.inputDate} /></label><label className="form-field"><span>Time · Eastern time</span><input name="time" type="time" required /></label></div>}
          <label className="form-field"><span>Alarm description</span><input name="description" maxLength={180} placeholder="For example, camera check in 10 minutes" required /></label>
          <p className="time-alarm-help">The recipient sees a live countdown. At zero, their phone can vibrate and show an alert. Reminders repeat every minute until they complete the task while the app is open.</p>
          {phoneAlertPermission === "granted" ? <p className="time-alert-permission is-enabled"><CheckCircle2 size={13} />Phone alerts are enabled on this device.</p> : phoneAlertPermission === "unsupported" ? <p className="time-alert-permission">This browser does not support phone notifications.</p> : phoneAlertPermission === "denied" ? <p className="time-alert-permission">Phone alerts are blocked. Enable notifications for this app in your device settings.</p> : <button className="button button-small button-quiet time-alert-enable" type="button" onClick={() => void enablePhoneAlerts()}><Bell size={13} />Enable phone alerts</button>}
          <button className="button button-primary" type="submit"><AlarmClock size={15} />Set alarm</button>
        </form>
      </section>

      <section className="panel time-alarm-panel">
        <div className="panel-heading"><div><span className="eyebrow">ALARM LIST</span><h3>{manager ? "Team alarms" : "My alarms"}</h3></div><div className="time-alarm-panel-actions"><span className="time-alarm-count">{alarms.filter((alarm) => !alarm.cancelledAt && !alarm.triggeredAt).length} active</span>{administrator && alarms.some((alarm) => !alarm.cancelledAt && !alarm.completedAt) && <button type="button" className="button button-small button-quiet" onClick={() => { if (window.confirm("Clear every active team alarm? This cancels reminders for everyone.")) void run("clear_team_alarms"); }}>Clear team alarms</button>}</div></div>
        {alarms.length ? <div className="time-alarm-list">{alarms.map((alarm) => {
          const recipient = data.profiles.find((profile) => profile.id === alarm.userId);
          const status = alarm.completedAt ? "Task completed" : alarm.cancelledAt ? "Cancelled" : alarm.triggeredAt ? "Due · needs completion" : "Scheduled";
          const remainingMs = Date.parse(alarm.fireAt) - clockMs;
          const nearDue = clockMs > 0 && !alarm.triggeredAt && !alarm.cancelledAt && !alarm.completedAt && remainingMs > 0 && remainingMs <= 5 * 60_000;
          const critical = nearDue && remainingMs <= 60_000;
          return <article key={alarm.id} className={`time-alarm-card ${alarm.cancelledAt ? "is-cancelled" : ""} ${alarm.completedAt ? "is-completed" : ""} ${alarm.triggeredAt && !alarm.completedAt && !alarm.cancelledAt ? "is-due" : ""} ${nearDue ? "is-near-due" : ""} ${critical ? "is-critical" : ""}`} style={{ "--alarm-hue": alarmCountdownHue(remainingMs) } as CSSProperties}>
            <span className="time-alarm-card-icon"><AlarmClock size={16} /></span>
            <div className="time-alarm-card-copy"><strong>{alarm.description}</strong><span>{new Intl.DateTimeFormat(undefined, { timeZone: sharedTimeZone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(alarm.fireAt))} · Eastern time</span>{manager && <small>For {recipient?.fullName ?? "Team member"}</small>}{!alarm.cancelledAt && !alarm.triggeredAt && !alarm.completedAt && <span className={`time-alarm-countdown ${nearDue ? "is-near-due" : ""}`} style={{ "--alarm-hue": alarmCountdownHue(remainingMs) } as CSSProperties}>{clockMs ? formatAlarmCountdown(alarm.fireAt, clockMs) : "Syncing countdown…"}</span>}{alarm.triggeredAt && !alarm.completedAt && !alarm.cancelledAt && <strong className="time-alarm-needs-completion">Press “Task completed” when you finish.</strong>}</div>
            <span className={`time-alarm-status ${alarm.triggeredAt && !alarm.completedAt ? "is-triggered" : ""} ${alarm.completedAt ? "is-completed" : ""}`}>{status}</span>
            {alarm.triggeredAt && !alarm.completedAt && !alarm.cancelledAt && alarm.userId === user.id && <button className="button button-small button-primary time-alarm-complete" type="button" onClick={() => void run("complete_time_alarm", { alarmId: alarm.id })}><CheckCircle2 size={14} />Task completed</button>}
            {!alarm.cancelledAt && !alarm.triggeredAt && (manager || alarm.userId === user.id) && <button className="icon-button" type="button" aria-label={`Cancel alarm: ${alarm.description}`} title="Cancel alarm" onClick={() => void run("cancel_time_alarm", { alarmId: alarm.id })}><X size={15} /></button>}
          </article>;
        })}</div> : <EmptyState icon={AlarmClock} title="No alarms scheduled" detail="Set an alarm for yourself or, as an administrator or director, a team member." />}
      </section>
    </div>
  </>;
}

function AlarmCountdownWidget({ alarm, remainingMs, nowMs, overdue, nearDue, critical, chatMode, onOpen }: { alarm: AppData["timeAlarms"][number]; remainingMs: number; nowMs: number; overdue: boolean; nearDue: boolean; critical: boolean; chatMode: boolean; onOpen: () => void }) {
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const drag = useRef<{ pointerId: number; startX: number; startY: number; left: number; top: number } | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const stored = window.localStorage.getItem("iac-alarm-widget-position");
        if (stored) {
          const parsed = JSON.parse(stored) as { left?: unknown; top?: unknown };
          if (typeof parsed.left === "number" && typeof parsed.top === "number") setPosition({ left: parsed.left, top: parsed.top });
        }
      } catch { /* The timer stays at its default corner if device storage is unavailable. */ }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!position) return;
    try { window.localStorage.setItem("iac-alarm-widget-position", JSON.stringify(position)); }
    catch { /* Moving the widget still works for this visit if device storage is unavailable. */ }
  }, [position]);
  const beginDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const shell = event.currentTarget.closest<HTMLElement>(".alarm-countdown-widget");
    if (!shell) return;
    const bounds = shell.getBoundingClientRect();
    drag.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, left: bounds.left, top: bounds.top };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };
  const moveDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const start = drag.current;
    if (!start || start.pointerId !== event.pointerId) return;
    const shell = event.currentTarget.closest<HTMLElement>(".alarm-countdown-widget");
    if (!shell) return;
    const bounds = shell.getBoundingClientRect();
    setPosition({ left: Math.max(8, Math.min(window.innerWidth - bounds.width - 8, start.left + event.clientX - start.startX)), top: Math.max(8, Math.min(window.innerHeight - bounds.height - 8, start.top + event.clientY - start.startY)) });
  };
  const endDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (drag.current?.pointerId === event.pointerId) drag.current = null;
  };
  const defaultPosition: CSSProperties = position ? { left: position.left, top: position.top, right: "auto", bottom: "auto" } : { right: 18, bottom: chatMode ? 108 : 18 };
  return <div className={`alarm-countdown-widget ${overdue ? "is-overdue" : ""} ${nearDue ? "is-near-due" : ""} ${critical ? "is-critical" : ""}`} style={{ ...defaultPosition, "--alarm-hue": alarmCountdownHue(remainingMs) } as CSSProperties}>
    <button type="button" className="alarm-countdown-open" onClick={onOpen} aria-label={`${overdue ? "Overdue alarm" : "Alarm countdown"}: ${alarm.description}`}>
      <span className="alarm-countdown-widget-icon"><AlarmClock size={19} /></span>
      <span className="alarm-countdown-widget-copy"><small>{overdue ? "ALARM OVERDUE" : "TIME REMAINING"}</small><strong>{alarm.description}</strong><em style={{ "--alarm-hue": alarmCountdownHue(remainingMs) } as CSSProperties}>{overdue ? "Task needs completion" : formatAlarmCountdown(alarm.fireAt, nowMs)}</em></span>
      <ArrowRight size={16} />
    </button>
    <button type="button" className="alarm-countdown-drag" aria-label="Move alarm countdown" title="Drag to move alarm" onPointerDown={beginDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}><Move size={14} /></button>
  </div>;
}

type ChatMember = Pick<Profile, "id" | "fullName" | "avatarUrl" | "role" | "jobTitle"> & { unreadCount?: number };
function pushKeyBytes(value: string) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = window.atob(base64);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function isChatImageAttachment(attachment: ChatAttachment) {
  const imageFileName = /\.(?:jpe?g|png|webp|gif)$/i;
  const source = attachment.url ?? attachment.path;
  return attachment.mimeType.toLowerCase().startsWith("image/") || imageFileName.test(attachment.name) || imageFileName.test(source);
}

function CrewChatPage({ user, mode }: { user: Profile; mode: SessionContext["mode"] }) {
  const [conversationType, setConversationType] = useState<"all" | "direct">("all");
  const [recipientId, setRecipientId] = useState("");
  const [members, setMembers] = useState<ChatMember[]>([]);
  const [groupUnread, setGroupUnread] = useState(0);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [imagePreview, setImagePreview] = useState<{ src: string; name: string } | null>(null);
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const [mentionIds, setMentionIds] = useState<string[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const mentionCursor = useRef(0);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const chatFileInput = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const sendingRef = useRef(false);
  const messagesRef = useRef<HTMLDivElement>(null);
  const imagePreviewCloseRef = useRef<HTMLButtonElement>(null);
  const imagePreviewReturnFocusRef = useRef<HTMLElement | null>(null);
  const shouldScrollToBottom = useRef(true);
  const isAtBottom = useRef(true);
  const knownMessageIds = useRef<Set<string> | null>(null);
  const knownReadCounts = useRef(new Map<string, number>());
  const [freshMessageIds, setFreshMessageIds] = useState<Set<string>>(() => new Set());
  const freshMessageTimer = useRef<number | null>(null);
  const [openMessageMenu, setOpenMessageMenu] = useState("");
  const [receiptMessageId, setReceiptMessageId] = useState("");
  const [editingMessageId, setEditingMessageId] = useState("");
  const [editDraft, setEditDraft] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [pushPublicKey, setPushPublicKey] = useState("");
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushHint, setPushHint] = useState("");
  const recipient = members.find((member) => member.id === recipientId);
  const hasConversation = conversationType !== "direct" || Boolean(recipientId);
  const visibleMessages = hasConversation ? messages : [];
  const mentionableMembers = conversationType === "direct" ? members.filter((member) => member.id === recipientId) : members;
  const mentionSuggestions = mentionQuery === null ? [] : mentionableMembers.filter((member) => member.fullName.toLocaleLowerCase().includes(mentionQuery.toLocaleLowerCase())).slice(0, 6);

  const openImagePreview = (src: string, name: string) => {
    imagePreviewReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setImagePreview({ src, name });
  };

  useEffect(() => {
    if (!imagePreview) return;
    const previousOverflow = document.body.style.overflow;
    const returnFocus = imagePreviewReturnFocusRef.current;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setImagePreview(null);
      if (event.key === "Tab") {
        event.preventDefault();
        imagePreviewCloseRef.current?.focus();
      }
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleKeyDown);
    imagePreviewCloseRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
      returnFocus?.focus();
      imagePreviewReturnFocusRef.current = null;
    };
  }, [imagePreview]);

  const chooseConversation = (type: "all" | "direct", nextRecipientId = "") => {
    setFreshMessageIds(new Set());
    setMessages([]);
    setError("");
    setLoading(type === "all" || Boolean(nextRecipientId));
    setOpenMessageMenu("");
    setReceiptMessageId("");
    setEditingMessageId("");
    shouldScrollToBottom.current = true;
    knownMessageIds.current = null;
    knownReadCounts.current.clear();
    setRecipientId(nextRecipientId);
    setConversationType(type);
  };

  useEffect(() => {
    let active = true;
    const loadPushStatus = async () => {
      try {
        let endpoint = "";
        const browserCanPush = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
        if (browserCanPush) {
          const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
          endpoint = (await registration.pushManager.getSubscription())?.endpoint ?? "";
        }
        const statusUrl = new URL("/api/chat?push=1", window.location.origin);
        if (endpoint) statusUrl.searchParams.set("endpoint", endpoint);
        const response = await fetch(statusUrl, { cache: "no-store" });
        const body = await response.json() as { publicKey?: string; enabled?: boolean };
        if (!active) return;
        setPushPublicKey(body.publicKey ?? "");
        if (!browserCanPush || Notification.permission === "denied") { setPushEnabled(false); return; }
        setPushEnabled(Boolean(body.enabled && Notification.permission === "granted"));
      } catch { if (active) setPushHint("Device notification settings could not be checked."); }
    };
    void loadPushStatus();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (conversationType === "direct" && !recipientId) {
      shouldScrollToBottom.current = true;
      return;
    }
    let active = true;
    let firstLoad = true;
    let refreshing = false;
    knownMessageIds.current = null;
    knownReadCounts.current.clear();
    shouldScrollToBottom.current = true;
    const refresh = async () => {
      if (refreshing) return;
      refreshing = true;
      if (firstLoad) setLoading(true);
      const params = new URLSearchParams({ conversationType });
      if (conversationType === "direct") params.set("recipientId", recipientId);
      try {
        const response = await fetch(`/api/chat?${params.toString()}`, { cache: "no-store" });
        const body = await response.json() as { members?: ChatMember[]; messages?: ChatMessage[]; groupUnread?: number; error?: string };
        if (!response.ok) throw new Error(body.error || "Chat could not be loaded.");
        if (!active) return;
        const nextMessages = body.messages ?? [];
        const previousIds = knownMessageIds.current;
        const hasNewMessages = previousIds !== null && nextMessages.some((message) => !previousIds.has(message.id));
        const receiptChanged = nextMessages.some((message) => knownReadCounts.current.has(message.id) && knownReadCounts.current.get(message.id) !== (message.readBy?.length ?? 0));
        const messagesChanged = previousIds === null || nextMessages.length !== previousIds.size || hasNewMessages || receiptChanged;
        if (previousIds) {
          const arrivals = nextMessages.filter((message) => !previousIds.has(message.id)).map((message) => message.id);
          if (arrivals.length) {
            setFreshMessageIds((current) => new Set([...current, ...arrivals]));
            if (freshMessageTimer.current !== null) window.clearTimeout(freshMessageTimer.current);
            freshMessageTimer.current = window.setTimeout(() => setFreshMessageIds(new Set()), 900);
          }
        }
        knownMessageIds.current = new Set(nextMessages.map((message) => message.id));
        knownReadCounts.current = new Map(nextMessages.map((message) => [message.id, message.readBy?.length ?? 0]));
        setMembers(body.members ?? []);
        setGroupUnread(body.groupUnread ?? 0);
        if (messagesChanged) {
          const shouldFollow = previousIds === null || isAtBottom.current;
          if (shouldFollow) shouldScrollToBottom.current = true;
          setMessages(nextMessages);
        }
        setError("");
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Chat could not be loaded.");
      } finally {
        refreshing = false;
        if (firstLoad) { firstLoad = false; if (active) setLoading(false); }
      }
    };
    void refresh();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 3_000);
    return () => { active = false; window.clearInterval(timer); if (freshMessageTimer.current !== null) window.clearTimeout(freshMessageTimer.current); };
  }, [conversationType, recipientId]);

  useEffect(() => {
    if (!shouldScrollToBottom.current) return;
    shouldScrollToBottom.current = false;
    const container = messagesRef.current;
    if (container) requestAnimationFrame(() => container.scrollTo({ top: container.scrollHeight, behavior: "smooth" }));
  }, [messages]);

  const updateScrollPosition = () => {
    const container = messagesRef.current;
    if (!container) return;
    isAtBottom.current = container.scrollHeight - container.clientHeight - container.scrollTop < 72;
  };

  const updateDraft = (value: string, cursor: number) => {
    setDraft(value);
    mentionCursor.current = cursor;
    const before = value.slice(0, cursor);
    const atIndex = before.lastIndexOf("@");
    const tail = atIndex >= 0 ? before.slice(atIndex + 1) : "";
    setMentionQuery(atIndex >= 0 && /^[\p{L}\p{N} .'’-]{0,60}$/u.test(tail) && !tail.endsWith(" ") ? tail.trim() : null);
    setMentionIds((current) => current.filter((id) => {
      const member = members.find((item) => item.id === id);
      return member ? value.includes(`@${member.fullName}`) : false;
    }));
  };

  const insertMention = (member: ChatMember) => {
    const cursor = mentionCursor.current;
    const before = draft.slice(0, cursor);
    const atIndex = before.lastIndexOf("@");
    if (atIndex < 0) return;
    const next = `${before.slice(0, atIndex)}@${member.fullName} ${draft.slice(cursor)}`;
    const nextCursor = atIndex + member.fullName.length + 2;
    setDraft(next);
    setMentionIds((current) => current.includes(member.id) ? current : [...current, member.id]);
    setMentionQuery(null);
    mentionCursor.current = nextCursor;
    requestAnimationFrame(() => { composerRef.current?.focus(); composerRef.current?.setSelectionRange(nextCursor, nextCursor); });
  };

  const sendMessage = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = draft.trim();
    if ((!body && selectedFiles.length === 0) || sendingRef.current || (conversationType === "direct" && !recipientId)) return;
    sendingRef.current = true;
    setSending(true);
    setError("");
    try {
      const attachments: ChatAttachment[] = await Promise.all(selectedFiles.map(async (file) => {
        const normalizedFile = await normalizeBrowserImage(file);
        const upload = new FormData(); upload.append("kind", "chat"); upload.append("file", normalizedFile);
        const response = await fetch("/api/media", { method: "POST", body: upload });
        const result = await response.json() as ChatAttachment & { error?: string };
        if (!response.ok) throw new Error(result.error || `Could not upload ${file.name}.`);
        return result;
      }));
      const response = await fetch("/api/chat", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ conversationType, recipientId: conversationType === "direct" ? recipientId : undefined, body, mentionIds, replyToId: replyingTo?.id, attachments: attachments.map(({ path, name, mimeType, size }) => ({ path, name, mimeType, size })) }) });
      const result = await response.json() as { message?: ChatMessage; error?: string };
      if (!response.ok || !result.message) throw new Error(result.error || "Message could not be sent.");
      knownMessageIds.current?.add(result.message.id);
      setFreshMessageIds((current) => new Set([...current, result.message!.id]));
      if (freshMessageTimer.current !== null) window.clearTimeout(freshMessageTimer.current);
      freshMessageTimer.current = window.setTimeout(() => setFreshMessageIds(new Set()), 900);
      shouldScrollToBottom.current = true;
      isAtBottom.current = true;
      setMessages((current) => current.some((message) => message.id === result.message!.id) ? current : [...current, result.message!]);
      setDraft("");
      setReplyingTo(null);
      setMentionIds([]);
      setMentionQuery(null);
      setSelectedFiles([]);
      if (chatFileInput.current) chatFileInput.current.value = "";
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Message could not be sent."); }
    finally { sendingRef.current = false; setSending(false); }
  };

  const saveEdit = async (message: ChatMessage) => {
    const body = editDraft.trim();
    if (!body || savingEdit) return;
    setSavingEdit(true);
    setError("");
    try {
      const response = await fetch("/api/chat", { method: "PATCH", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messageId: message.id, body, mentionIds: (message.mentions ?? []).filter((id) => { const member = members.find((item) => item.id === id); return member && body.includes(`@${member.fullName}`); }) }) });
      const result = await response.json() as { message?: ChatMessage; error?: string };
      if (!response.ok || !result.message) throw new Error(result.error || "Message could not be updated.");
      setMessages((current) => current.map((item) => item.id === message.id ? { ...item, ...result.message, attachments: item.attachments } : item));
      setEditingMessageId("");
      setOpenMessageMenu("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Message could not be updated."); }
    finally { setSavingEdit(false); }
  };

  const enablePush = async () => {
    if (!pushPublicKey) { setPushHint("Device notifications are not configured yet."); return; }
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) { setPushHint("This browser does not support device notifications. On iPhone or iPad, add the app to your Home Screen first."); return; }
    setPushBusy(true);
    setPushHint("");
    try {
      const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      if (permission !== "granted") throw new Error("Allow notifications in your browser or device settings to receive chat mentions.");
      const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushKeyBytes(pushPublicKey) });
      const data = subscription.toJSON();
      if (!data.endpoint || !data.keys?.p256dh || !data.keys.auth) throw new Error("The browser could not finish setting up device notifications.");
      const response = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "subscribe", endpoint: data.endpoint, p256dh: data.keys.p256dh, auth: data.keys.auth }) });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Device notifications could not be enabled.");
      setPushEnabled(true);
      setPushHint("Notifications are on for this device.");
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : "Device notifications could not be enabled.";
      setPushHint(/subscribe|push manager|userVisibleOnly/i.test(detail) ? "On iPhone or iPad, add this site to your Home Screen, open it there, then enable notifications." : detail);
    } finally { setPushBusy(false); }
  };

  const disablePush = async () => {
    setPushBusy(true);
    setPushHint("");
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "unsubscribe", endpoint: subscription.endpoint }) });
        await subscription.unsubscribe();
      }
      setPushEnabled(false);
      setPushHint("Notifications are off for this device.");
    } catch { setPushHint("Notifications could not be turned off. Try again from this device."); }
    finally { setPushBusy(false); }
  };

  return <>
  <section className="panel crew-chat-panel">
    <div className="crew-chat-toolbar">
      <div className="crew-chat-member-tabs" role="tablist" aria-label="Chat conversations">
        <button type="button" role="tab" aria-selected={conversationType === "all"} className={`crew-chat-room-button ${conversationType === "all" ? "is-active" : ""}`} onClick={() => chooseConversation("all")}><Users size={16} /><span><strong>All chat</strong></span>{groupUnread > 0 && <b className="chat-unread-badge" aria-label={`${groupUnread} unread messages`}>{groupUnread > 99 ? "99+" : groupUnread}</b>}</button>
        {members.map((member) => <button key={member.id} type="button" role="tab" aria-selected={conversationType === "direct" && recipientId === member.id} className={`crew-chat-person-button ${conversationType === "direct" && recipientId === member.id ? "is-active" : ""}`} onClick={() => chooseConversation("direct", member.id)}><ProfileAvatar name={member.fullName} src={member.avatarUrl} className="chat-person-avatar" /><span>{member.fullName}</span>{Boolean(member.unreadCount) && <b className="chat-unread-badge" aria-label={`${member.unreadCount} unread messages`}>{member.unreadCount! > 99 ? "99+" : member.unreadCount}</b>}</button>)}
      </div>
      <button type="button" className={`button ${pushEnabled ? "button-quiet" : "button-primary"} chat-push-button`} onClick={pushEnabled ? disablePush : enablePush} disabled={pushBusy || !pushPublicKey} title={!pushPublicKey ? "Device notifications are not configured" : pushEnabled ? "Turn off notifications on this device" : "Enable notifications on this device"} aria-label={pushEnabled ? "Turn off notifications on this device" : "Enable notifications on this device"}>{pushEnabled ? <Bell size={16} /> : <BellRing size={16} />}{pushBusy ? "Working…" : pushEnabled ? "Notifications on" : "Enable notifications"}</button>
    </div>
    {pushHint && <p className="chat-push-hint" role="status">{pushHint}</p>}
    <div className="crew-chat-heading"><div>{conversationType === "all" ? <><span className="eyebrow">TEAM ROOM</span><h3>All chat</h3></> : <><ProfileAvatar name={recipient?.fullName ?? "Team member"} src={recipient?.avatarUrl} className="chat-heading-avatar" /><span><h3>{recipient?.fullName ?? "Direct chat"}</h3><small>{recipient?.jobTitle || recipient?.role || "Team member"}</small></span></>}</div><span className="chat-live-indicator"><i />Updates automatically</span></div>
    <div ref={messagesRef} onScroll={updateScrollPosition} className="crew-chat-messages" aria-live="polite" aria-label={conversationType === "all" ? "All crew messages" : `Messages with ${recipient?.fullName ?? "team member"}`}>
      {!hasConversation ? <div className="crew-chat-empty"><MessageCircle size={22} /><strong>Choose a team member<small>Select someone to start a direct conversation.</small></strong></div> : loading ? <div className="crew-chat-empty">Loading messages…</div> : visibleMessages.length ? visibleMessages.map((message) => {
        const isOwn = message.senderId === user.id;
        const author = isOwn ? user : members.find((member) => member.id === message.senderId);
        const receiptTargets = message.conversationType === "direct" ? members.filter((member) => member.id === message.recipientId) : members;
        const readIds = new Set((message.readBy ?? []).map((receipt) => receipt.userId));
        return <article key={message.id} className={`chat-message-row ${isOwn ? "is-own" : ""} ${freshMessageIds.has(message.id) ? "is-new-arrival" : ""}`}>
          <ProfileAvatar name={author?.fullName ?? "Team member"} src={author?.avatarUrl} className="chat-avatar" />
          <div className="chat-message-content"><div className="chat-message-meta"><strong>{isOwn ? "You" : author?.fullName ?? "Team member"}</strong><time dateTime={message.createdAt}>{formatStamp(message.createdAt)}</time>{message.editedAt && <small className="chat-edited-label">Edited</small>}</div>
            {message.replyTo && <div className="chat-reply-preview"><strong>{message.replyTo.senderName}</strong><span>{message.replyTo.body || "Photo or attachment"}</span></div>}
            {editingMessageId === message.id ? <div className="chat-edit-box"><textarea aria-label="Edit message" maxLength={2000} value={editDraft} onChange={(event) => setEditDraft(event.currentTarget.value)} /><div><button type="button" className="button button-quiet" onClick={() => setEditingMessageId("")}>Cancel</button><button type="button" className="button button-primary" disabled={savingEdit || !editDraft.trim()} onClick={() => void saveEdit(message)}><Check size={14} />{savingEdit ? "Saving…" : "Save edit"}</button></div></div> : message.body && <p>{message.body}</p>}
            {Boolean(message.attachments?.length) && <div className="chat-attachments">{message.attachments?.map((attachment, index) => { const url = attachment.url ?? (mode === "supabase" ? `/api/chat/media?path=${encodeURIComponent(attachment.path)}` : attachment.path); return <div className="chat-attachment" key={`${message.id}-attachment-${index}`}>{isChatImageAttachment(attachment) ? <button type="button" className="chat-attachment-image-button" aria-label={`View ${attachment.name} larger`} onClick={() => openImagePreview(url, attachment.name)}><NextImage unoptimized src={url} alt={attachment.name} width={240} height={180} className="chat-attachment-image" /></button> : attachment.mimeType.startsWith("video/") ? <video controls preload="metadata" src={url} /> : attachment.mimeType.startsWith("audio/") ? <audio controls preload="metadata" src={url} /> : <a className="chat-file-link" href={url} target="_blank" rel="noreferrer"><FileText size={17} />{attachment.name}</a>}</div>; })}</div>}
            <div className="chat-message-actions"><button type="button" className="chat-reply-button" onClick={() => { setReplyingTo(message); requestAnimationFrame(() => composerRef.current?.focus()); }}><Reply size={13} />Reply</button>{isOwn && <div className="chat-own-message-tools"><button type="button" className="chat-message-menu-trigger" aria-label="Message options" aria-expanded={openMessageMenu === message.id} onClick={() => { setOpenMessageMenu((current) => current === message.id ? "" : message.id); setReceiptMessageId(""); }}><MoreHorizontal size={18} /></button>{openMessageMenu === message.id && <div className="chat-message-menu"><button type="button" onClick={() => { setEditDraft(message.body); setEditingMessageId(message.id); setOpenMessageMenu(""); }}> <Pencil size={14} />Edit message</button><button type="button" onClick={() => { setReceiptMessageId((current) => current === message.id ? "" : message.id); }}><CheckCheck size={14} />Read receipts</button></div>}</div>}</div>
            {isOwn && receiptMessageId === message.id && <div className="chat-read-receipts"><strong>Read by {readIds.size} of {receiptTargets.length}</strong>{receiptTargets.length ? receiptTargets.map((member) => <div key={member.id} className="chat-receipt-person"><ProfileAvatar name={member.fullName} src={member.avatarUrl} className="chat-receipt-avatar" /><span>{member.fullName}</span><small className={readIds.has(member.id) ? "is-read" : ""}>{readIds.has(member.id) ? "Seen" : "Not seen"}</small></div>) : <small>No one else is in this conversation.</small>}</div>}
          </div>
        </article>;
      }) : <div className="crew-chat-empty"><MessageCircle size={22} /><strong>{conversationType === "all" ? "Start the crew conversation" : "No messages yet"}<small>Send a message to get the conversation started.</small></strong></div>}
    </div>
    {error && <p className="crew-chat-error" role="alert">{error}</p>}
    <form className="crew-chat-composer" onSubmit={sendMessage}>{replyingTo && <div className="chat-composer-reply"><span><small>REPLYING TO {replyingTo.senderId === user.id ? "YOUR MESSAGE" : members.find((member) => member.id === replyingTo.senderId)?.fullName ?? "TEAM MEMBER"}</small><strong>{replyingTo.body || "Photo or attachment"}</strong></span><button type="button" className="icon-button" onClick={() => setReplyingTo(null)} aria-label="Cancel reply"><X size={15} /></button></div>}<div className="chat-composer-input chat-composer-with-mentions"><textarea ref={composerRef} aria-label="Write a message" maxLength={2000} placeholder={conversationType === "direct" && !recipientId ? "Choose a team member first" : "Write a message… Type @ to mention someone"} value={draft} onChange={(event) => updateDraft(event.currentTarget.value, event.currentTarget.selectionStart)} onClick={(event) => { mentionCursor.current = event.currentTarget.selectionStart; }} onKeyUp={(event) => { mentionCursor.current = event.currentTarget.selectionStart; }} disabled={conversationType === "direct" && !recipientId} />{mentionSuggestions.length > 0 && <div className="chat-mention-suggestions" role="listbox" aria-label="People to mention">{mentionSuggestions.map((member) => <button key={member.id} type="button" role="option" aria-selected={mentionIds.includes(member.id)} onMouseDown={(event) => event.preventDefault()} onClick={() => insertMention(member)}><ProfileAvatar name={member.fullName} src={member.avatarUrl} className="chat-suggestion-avatar" /><span><strong>{member.fullName}</strong><small>{member.jobTitle || member.role}</small></span></button>)}</div>}{selectedFiles.length > 0 && <div className="chat-file-selection">{selectedFiles.map((file, index) => <span key={`${file.name}-${index}`}>{file.name}<button type="button" onClick={() => setSelectedFiles((current) => current.filter((_, fileIndex) => fileIndex !== index))} aria-label={`Remove ${file.name}`}><X size={12} /></button></span>)}</div>}</div><input ref={chatFileInput} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif,image/avif,video/mp4,video/webm,video/quicktime,audio/mpeg,audio/mp4,application/pdf" multiple onChange={(event) => { const chosen = Array.from(event.currentTarget.files ?? []); setSelectedFiles((current) => [...current, ...chosen].slice(0, 6)); event.currentTarget.value = ""; }} /><button className="button button-quiet chat-attach-button" type="button" aria-label="Attach photos, videos, audio, or files" title="Attach photos, videos, audio, or files" onClick={() => chatFileInput.current?.click()} disabled={sending || (conversationType === "direct" && !recipientId)}><Paperclip size={17} />Attach</button><button className="button button-primary" type="submit" disabled={sending || (!draft.trim() && selectedFiles.length === 0) || (conversationType === "direct" && !recipientId)}><Send size={15} />{sending ? "Sending…" : "Send"}</button></form>
  </section>
    {imagePreview && <div className="chat-image-lightbox" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) setImagePreview(null); }}><section className="chat-image-lightbox-dialog" role="dialog" aria-modal="true" aria-label={`Image preview: ${imagePreview.name}`}><button ref={imagePreviewCloseRef} type="button" className="icon-button chat-image-lightbox-close" aria-label="Close image preview" onClick={() => setImagePreview(null)}><X size={20} /></button><div className="chat-image-lightbox-frame"><NextImage unoptimized fill sizes="92vw" src={imagePreview.src} alt={imagePreview.name} className="chat-image-lightbox-image" /></div><p className="chat-image-lightbox-name">{imagePreview.name}</p></section></div>}
  </>;
}

function Dashboard({ data, user, setPage, currentTime }: { data: AppData; user: Profile; setPage: (page: PageKey) => void; currentTime: number }) {
  const manager = hasManagerAccess(user.accessRoles, user.role);
  const checklistItems = data.checklistItems.filter((item) => manager || item.userId === user.id);
  const openChecks = checklistItems.filter((item) => item.status !== "Complete");
  const requiredChecks = checklistItems.filter((item) => item.required);
  const completedChecks = requiredChecks.filter((item) => item.status === "Complete").length;
  const attentionEvents = data.events.filter((event) => ["Planning", "Published"].includes(event.status)).map((event) => ({ event, readiness: eventReadiness(event, data.checklistItems) })).filter(({ readiness }) => readiness.label === "Needs attention");
  const events = [...data.events].filter((event) => event.status !== "Cancelled" && event.date >= new Date().toISOString().slice(0, 10)).sort((a, b) => a.date.localeCompare(b.date));
  const overdue = data.loans.filter((item) => !item.returnAt && item.dueDate && new Date(`${item.dueDate}T23:59:59`) < new Date()).length;
  const openIncidents = data.incidents.filter((item) => !["Resolved", "Closed"].includes(item.status));
  const notificationCutoff = currentTime - 24 * 60 * 60 * 1000;
  const unread = data.notifications.filter((item) => item.userId === user.id && !item.read && (!manager || Date.parse(item.date) >= notificationCutoff));
  const myTasks = data.checklistItems.filter((item) => item.userId === user.id);
  const myServiceTasks = myTasks.filter((item) => !item.serviceHistoryHidden);
  const myAssignments = data.assignments.filter((item) => item.userId === user.id && !item.serviceHistoryHidden);
  const eventsServed = new Set(myAssignments.flatMap((assignment) => {
    const event = data.events.find((item) => item.id === assignment.eventId);
    return event && (event.status === "Completed" || event.date < localCalendarDate()) ? [event.id] : [];
  })).size;
  const personalTaskRate = myServiceTasks.length ? Math.round(myServiceTasks.filter((item) => item.status === "Complete").length / myServiceTasks.length * 100) : 0;
  const personalIncidentCount = data.incidents.filter((item) => item.reportedBy === user.id).length;
  return <>
    <div className="welcome-line"><div><h2>{manager ? "Good to see you" : `Welcome, ${user.fullName.split(" ")[0]}`}</h2><p>{manager ? "Align the crew and keep every upcoming program in flow — all in one command center." : "Your next steps, surfaced — so the team keeps moving in sync."}</p></div><span className="today-chip"><Clock3 size={14} /> {new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span></div>
    <div className="metric-grid">
      <Metric label="Upcoming events" value={events.length} icon={CalendarDays} trend="Scheduled programs" tone="blue" />
      <Metric label={manager ? "Open checklist items" : "My open checklist items"} value={openChecks.length} icon={CheckCircle2} trend="Assigned directly to each person" tone="green" />
      <Metric label="Checklists completed" value={checklistItems.filter((item) => item.status === "Complete").length} icon={ClipboardCheck} trend="Completed tasks on record" tone="amber" />
      <Metric label="Open incidents" value={openIncidents.length} icon={Activity} trend={overdue ? `${overdue} overdue equipment return${overdue > 1 ? "s" : ""}` : "No overdue returns"} tone="rose" />
    </div>
    <div className="dashboard-grid">
      <section className="panel dashboard-events"><div className="panel-heading"><div><span className="eyebrow">PRODUCTION SCHEDULE</span><h3>Upcoming events</h3></div><button className="text-button" onClick={() => setPage("events")}>View schedule <ArrowRight size={14} /></button></div>
        {events.length ? <div className="compact-event-list">{events.slice(0, 4).map((event) => <EventRow key={event.id} event={event} data={data} onClick={() => setPage("events")} />)}</div> : <EmptyState icon={CalendarDays} title="No upcoming events" detail="Scheduled programs will appear here." />}
      </section>
      <section className="panel attention-panel"><div className="panel-heading"><div><span className="eyebrow">YOUR CHECKLIST</span><h3>{manager ? "Team checklist" : "My checklist"}</h3></div><button className="text-button" onClick={() => setPage("checklists")}>Open checklists <ArrowRight size={14} /></button></div>
        {openChecks.length ? <div className="attention-list">{openChecks.slice(0, 5).map((item) => <button key={item.id} className="attention-item" onClick={() => setPage("checklists")}><span className="attention-icon"><ClipboardCheck size={16} /></span><span><strong>{item.label}</strong><small>{data.events.find((event) => event.id === item.eventId)?.title ?? "Checklist"}{manager ? ` · ${data.profiles.find((person) => person.id === item.userId)?.fullName ?? "Team member"}` : ""}</small></span><ArrowRight size={14} /></button>)}</div> : <EmptyState icon={CheckCircle2} title="All clear" detail="No open checklist items." />}
      </section>
    </div>
    <div className="dashboard-grid lower-grid">
      <section className="panel"><div className="panel-heading"><div><span className="eyebrow">READINESS</span><h3>Checklist completion</h3></div><button className="text-button" onClick={() => setPage("checklists")}>Open checklists <ArrowRight size={14} /></button></div><div className="progress-summary"><div className="progress-number">{completedChecks}<span> / {requiredChecks.length}</span></div><span>required checks complete</span></div><div className="progress-track"><span style={{ width: `${requiredChecks.length ? Math.round(completedChecks / requiredChecks.length * 100) : 0}%` }} /></div><div className="submetric-row"><span>Unread notices</span><strong>{unread.length}</strong></div></section>
      <section className="panel"><div className="panel-heading"><div><span className="eyebrow">MEDIA KIT</span><h3>Equipment status</h3></div><button className="text-button" onClick={() => setPage("equipment")}>Inventory <ArrowRight size={14} /></button></div><div className="equipment-summary"><div><span className="equipment-dot available" />Available<strong>{data.assets.filter((item) => item.status === "Available").length}</strong></div><div><span className="equipment-dot attention" />Attention<strong>{data.assets.filter((item) => ["Under maintenance", "Damaged", "Missing"].includes(item.status)).length}</strong></div><div><span className="equipment-dot checked" />Checked out<strong>{data.assets.filter((item) => item.status === "Checked out").length}</strong></div></div><div className="submetric-row"><span>Overdue returns</span><strong className={overdue ? "danger-text" : ""}>{overdue}</strong></div></section>
    </div>
    {attentionEvents.length > 0 && <section className="panel attention-panel dashboard-attention"><div className="panel-heading"><div><span className="eyebrow">FOLLOW UP</span><h3>Events needing attention</h3></div><StatusPill tone="warning">{attentionEvents.length} open</StatusPill></div><div className="attention-list">{attentionEvents.slice(0, 4).map(({ event, readiness }) => <button key={event.id} className="attention-item" onClick={() => setPage("events")}><span className="attention-icon"><AlertTriangle size={16} /></span><span><strong>{event.title}</strong><small>{displayDate(event.date)} · {readiness.reasons[0] ?? readiness.label}</small></span><ArrowRight size={14} /></button>)}</div></section>}
    <section className="panel personal-report-panel"><div className="panel-heading"><div><span className="eyebrow">YOUR ACTIVITY</span><h3>Your service history</h3></div><span className="today-chip">All time</span></div><div className="personal-report-grid"><div><span>Events served</span><strong>{eventsServed}</strong></div><div><span>Tasks completed</span><strong>{myServiceTasks.filter((item) => item.status === "Complete").length}</strong><small>{myServiceTasks.length} assigned total</small></div><div><span>Checklist completion</span><strong>{personalTaskRate}%</strong></div><div><span>Incident reports</span><strong>{personalIncidentCount}</strong></div></div><p className="personal-report-note">Totals use the event, checklist, and incident records currently saved in the app.</p></section>
  </>;
}

function Metric({ label, value, icon: Icon, trend, tone }: { label: string; value: ReactNode; icon: typeof Activity; trend: string; tone: string }) { return <div className="metric-card"><div className={`metric-icon icon-${tone}`}><Icon size={18} /></div><span className="metric-label">{label}</span><strong className="metric-value">{value}</strong><small>{trend}</small></div>; }

function EventRow({ event, data, onClick }: { event: MediaEvent; data: AppData; onClick: () => void }) {
  const count = data.checklistItems.filter((item) => item.eventId === event.id).length;
  const statusTone = event.status === "Published" ? "success" : event.status === "Completed" ? "neutral" : event.status === "Cancelled" ? "danger" : "warning";
  return <button className="compact-event" onClick={onClick}><span className="event-date"><strong>{new Date(`${event.date}T12:00:00`).toLocaleDateString(undefined, { day: "2-digit" })}</strong><small>{new Date(`${event.date}T12:00:00`).toLocaleDateString(undefined, { month: "short" }).toUpperCase()}</small></span><span className="compact-event-main"><strong>{event.title}</strong><small>{event.category} · {event.venue} · {eventTimeRange(event)} · {event.programPhase ?? phaseOptions(data)[0]}</small></span><span className="compact-event-side"><StatusPill tone={statusTone}>{event.status}</StatusPill><small><ClipboardCheck size={12} />{count} checklist items</small></span><ArrowRight size={15} className="row-arrow" /></button>;
}

function EventsPage({ data, user, searchMatch, openModal, run }: { data: AppData; user: Profile; searchMatch: (value: string) => boolean; openModal: (state: ModalState) => void; run: (action: string, payload?: Record<string, unknown>) => Promise<void> }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<"list" | "calendar">("list");
  const [visibleEventCount, setVisibleEventCount] = useState(6);
  const [month, setMonth] = useState(() => { const date = new Date(); return new Date(date.getFullYear(), date.getMonth(), 1); });
  const allCalendarPrograms = data.calendarPrograms ?? [];
  const calendarPrograms = allCalendarPrograms.filter((program) => searchMatch(`${program.title} ${program.venue} ${program.description}`));
  const miniProgramTitles = new Set(allCalendarPrograms.map((program) => normalizedProgramTitle(program.title)));
  const events = [...data.events].filter((event) => !miniProgramTitles.has(normalizedProgramTitle(event.title)) && searchMatch(`${event.title} ${event.category} ${event.venue} ${event.date}`)).sort((a, b) => a.date.localeCompare(b.date));
  const visibleEvents = events.slice(0, visibleEventCount);
  const manage = can(user.accessRoles ?? user.role, "manage_events");
  const admin = hasManagerAccess(user.accessRoles, user.role);
  const canEditCategories = admin || hasAccessRole(user.accessRoles, user.role, "Equipment Manager");
  return <>
    <PageIntro title="Production schedule" detail="Event times use the local timezone for each venue. Open an event to review the program details and checklist readiness." />
    <div className="filter-row"><div className="segmented-control"><button className={view === "list" ? "selected" : ""} onClick={() => setView("list")}><CalendarDays size={15} />List</button><button className={view === "calendar" ? "selected" : ""} onClick={() => setView("calendar")}><CalendarDays size={15} />Calendar</button></div><div className="filter-note"><span className="equipment-dot available" />{view === "list" ? `${events.length} major program${events.length === 1 ? "" : "s"}` : `${events.length} major · ${calendarPrograms.length} mini schedules`}</div>{canEditCategories && <CategoryManagerButton kind="events" openModal={openModal} />}</div>
    {view === "calendar" ? <section className="panel event-calendar"><div className="calendar-heading"><button className="button button-small button-quiet" onClick={() => setMonth((value) => new Date(value.getFullYear(), value.getMonth() - 1, 1))}>Previous</button><h3>{month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h3><button className="button button-small button-quiet" onClick={() => setMonth((value) => new Date(value.getFullYear(), value.getMonth() + 1, 1))}>Next</button>{manage && <button className="button button-primary button-small" onClick={() => openModal({ type: "create-calendar-program" })}><Plus size={14} />Add mini program</button>}</div><div className="calendar-legend"><span><i className="calendar-legend-major" />Major programs · crew attendance</span><span><i className="calendar-legend-mini" />Mini programs · schedule only</span></div><div className="calendar-grid">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => <span className="calendar-weekday" key={day}>{day}</span>)}{Array.from({ length: 42 }, (_, index) => { const date = new Date(month.getFullYear(), month.getMonth(), 1 - month.getDay() + index); const dateKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; const dayEvents = events.filter((event) => event.date === dateKey); const dayPrograms = calendarPrograms.filter((program) => program.weekday === date.getDay()); return <div className={`calendar-day ${date.getMonth() !== month.getMonth() ? "outside-month" : ""}`} key={dateKey}><span>{date.getDate()}</span>{dayEvents.map((event) => <button className="calendar-entry-major" key={event.id} title={`Major program · ${event.title} · ${event.category}`} onClick={() => openModal({ type: "show-event", id: event.id })}>{event.title}</button>)}{dayPrograms.map((program) => <button className="calendar-entry-mini" key={`${dateKey}-${program.id}`} title={`Mini program · ${program.title}`} onClick={() => openModal({ type: "show-calendar-program", id: program.id, date: dateKey })}>{program.title}</button>)}</div>; })}</div></section> : events.length ? <><div className="event-list-view">{visibleEvents.map((event) => {
      const open = selected === event.id;
      const checklistCount = data.checklistItems.filter((item) => item.eventId === event.id).length;
      const readiness = eventReadiness(event, data.checklistItems);
      const eventLead = data.profiles.find((person) => person.id === event.leadId);
      const eventCrew = eventAttendanceRoster(data, event.id);
      const myAttendance = eventCrew.find((person) => person.userId === user.id);
      return <section className={`event-card ${open ? "event-card-open" : ""}`} key={event.id}>
        <button className="event-card-main" onClick={() => setSelected(open ? null : event.id)} aria-expanded={open}>
          <span className="event-date-large"><strong>{new Date(`${event.date}T12:00:00`).toLocaleDateString(undefined, { day: "2-digit" })}</strong><small>{new Date(`${event.date}T12:00:00`).toLocaleDateString(undefined, { month: "short" }).toUpperCase()}</small></span>
          <span className="event-title-block"><span className="event-title-line"><strong>{event.title}</strong><StatusPill tone={event.status === "Published" ? "success" : event.status === "Completed" ? "neutral" : "warning"}>{event.status}</StatusPill><span className="program-phase-badge"><Clock3 size={12} />{event.programPhase ?? phaseOptions(data)[0]}</span></span><span>{event.category} <i>·</i> {event.venue} <i>·</i> {eventTimeRange(event)} · {event.timeZone}</span></span>
          <span className="event-badges">{event.livestream && <span title="Livestream required"><Radio size={15} /></span>}{event.recording && <span title="Recording required"><Video size={15} /></span>}{event.photography && <span title="Photography required"><CameraIcon /></span>}</span>
          <span className="event-count"><ClipboardCheck size={15} />{checklistCount} checks</span><StatusPill tone={readiness.tone}>{readiness.label}</StatusPill><ChevronDown size={17} className={`expand-chevron ${open ? "rotated" : ""}`} />
        </button>
        {myAttendance && event.status === "Published" && <div className="event-attendance-quick"><div><strong>Your attendance: {myAttendance.response === "Accepted" ? "Attending" : myAttendance.response === "Declined" ? "Not attending" : "No response yet"}</strong><small>{eventCrew.filter((person) => person.response === "Accepted").length} attending · {eventCrew.filter((person) => person.response === "Declined").length} not attending · {eventCrew.filter((person) => person.response === "Pending").length} awaiting</small></div><div className="rsvp-buttons"><button type="button" aria-pressed={myAttendance.response === "Accepted"} className={`button button-small ${myAttendance.response === "Accepted" ? "button-primary" : "button-quiet"}`} onClick={() => void run("set_event_response", { eventId: event.id, response: "Accepted" })}>I can attend</button><button type="button" aria-pressed={myAttendance.response === "Declined"} className={`button button-small ${myAttendance.response === "Declined" ? "button-danger" : "button-quiet"}`} onClick={() => void run("set_event_response", { eventId: event.id, response: "Declined" })}>I can’t attend</button></div></div>}
        {open && (
          <div className="event-expanded">
            <div className="event-description">
              <ExpandableText text={event.description || event.publicInfo || "No description has been added."} lines={4} />
              <div className="event-details-grid">
                <span><small>SETUP · {event.timeZone}</small><strong>{displayTime(event.setupTime)}</strong></span>{event.startedAt && <span><small>PROGRAM STARTED</small><strong>{formatStamp(event.startedAt)}</strong></span>}{event.endedAt && <span><small>PROGRAM ENDED</small><strong>{formatStamp(event.endedAt)}</strong></span>}
                <span><small>EVENT LEAD</small><strong>{eventLead?.fullName ?? "Unassigned"}</strong></span>
                <span><small>PRODUCTION</small><strong>{[event.livestream && "Livestream", event.recording && "Recording", event.photography && "Photography"].filter(Boolean).join(" · ") || "Standard coverage"}</strong></span>
                 <span><small>CURRENT PROGRAM PHASE</small><strong>{event.programPhase ?? phaseOptions(data)[0]}</strong></span>
                 <span><small>PROGRAM STATUS</small><strong>{event.startedAt ? `Started ${formatStamp(event.startedAt)}` : "Not started"}{event.endedAt ? ` · Ended ${formatStamp(event.endedAt)}` : ""}</strong></span>
                {manage && <div className="program-phase-picker-field"><span>Change program phase</span><ProgramPhaseButtons data={data} event={event} onSelect={(phase) => void run("set_event_program_phase", { eventId: event.id, programPhase: phase })} /><small>Required checklist tasks from earlier phases become urgent.</small></div>}
                <div className="event-crew-assignment">
                  <small>CREW ATTENDANCE · {eventCrew.filter((assignment) => assignment.response === "Accepted").length} attending · {eventCrew.filter((assignment) => assignment.response === "Declined").length} not attending · {eventCrew.filter((assignment) => assignment.response === "Pending").length} awaiting</small>
                  {eventCrew.length ? <div className="event-crew-list">{eventCrew.map((assignment) => {
                    const person = data.profiles.find((item) => item.id === assignment.userId);
                    return <div className="event-crew-line" key={assignment.id}>
                      <span>{person?.fullName ?? assignment.roleName}<small>{assignment.roleName}</small></span>
                      {<StatusPill tone={assignment.response === "Accepted" ? "success" : assignment.response === "Declined" ? "danger" : "warning"}>{assignment.response === "Accepted" ? "Attending" : assignment.response === "Declined" ? "Not attending" : "No response"}</StatusPill>}
                    </div>;
                  })}</div> : <span className="subtle-empty">No crew selected</span>}
                </div>
              </div>
              {event.privateNotes && isStaff(user.role) && <div className="private-note"><ShieldCheck size={15} /><span><small>INTERNAL NOTE</small>{event.privateNotes}</span></div>}
              {event.publicInfo && !isStaff(user.role) && <div className="public-note">{event.publicInfo}</div>}
            </div>
            <div className="event-actions">
              <div className="event-management-actions">
                {manage && event.status === "Published" && !event.startedAt && <button className="button button-small button-primary event-action-button" onClick={() => void run("set_event_milestone", { eventId: event.id, milestone: "started" })}><CheckCircle2 size={14} />Event started</button>}
                {manage && event.startedAt && !event.endedAt && <button className="button button-small button-primary event-action-button" onClick={() => { if (window.confirm("End the program now and notify the team?")) void run("set_event_milestone", { eventId: event.id, milestone: "ended" }); }}>End program</button>}
                {manage && event.startedAt && <button className="button button-small button-quiet event-action-button" onClick={() => openModal({ type: "event-report", id: event.id })}><FileText size={14} />Full report</button>}
                {manage && event.status !== "Completed" && <button className="button button-small button-quiet event-action-button" onClick={() => openModal({ type: "edit-event", id: event.id })}>Edit</button>}
                {manage && event.status === "Planning" && <button className="button button-small button-primary event-action-button" onClick={() => void run("publish_event", { eventId: event.id })}>Publish</button>}
                {admin && <button className="button button-small button-danger event-action-button" onClick={() => { if (window.confirm('Delete “' + event.title + '”? Its checklist items will be removed. Incident reports will be kept.')) void run("delete_event", { eventId: event.id }); }}>Delete</button>}
                <button className="button button-small button-quiet event-action-button" onClick={() => setSelected(null)}>Close</button>
              </div>
            </div>
          </div>
        )}
      </section>;
    })}</div>{visibleEvents.length < events.length && <div className="event-show-more"><button className="button button-small button-quiet" onClick={() => setVisibleEventCount((count) => count + 6)}>View more events</button></div>}</> : events.length === 0 ? <EmptyState icon={CalendarDays} title="No matching events" detail="Create a production event or adjust the search." /> : null}
  </>;
}

function CameraIcon() { return <Video size={15} />; }

function TeamPage({ data, user, context, openModal, doAction, refreshKey }: { data: AppData; user: Profile; context: SessionContext; openModal: (state: ModalState) => void; doAction: (action: string, payload?: Record<string, unknown>) => Promise<void>; refreshKey: number }) {
  const [accounts, setAccounts] = useState<TeamAccount[]>([]);
  const [accountsReady, setAccountsReady] = useState(false);
  const [accountError, setAccountError] = useState("");
  const canManageAccounts = hasManagerAccess(user.accessRoles, user.role);
  const administrator = hasAccessRole(user.accessRoles, user.role, "Administrator");
  useEffect(() => {
    if (!canManageAccounts) return;
    let current = true;
    const loadAccounts = async () => {
      setAccountError("");
      try {
        const response = await fetch("/api/admin/team", { cache: "no-store" });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "Accounts could not be loaded.");
        if (!current) return;
        setAccountsReady(Boolean(result.ready));
        setAccounts(Array.isArray(result.members) ? result.members as TeamAccount[] : []);
      } catch (error) {
        if (current) setAccountError(error instanceof Error ? error.message : "Accounts could not be loaded.");
      }
    };
    void loadAccounts();
    return () => { current = false; };
  }, [canManageAccounts, context.mode, refreshKey]);
  const roleCounts = new Map<string, number>();
  data.profiles.forEach((profile) => (profile.accessRoles ?? [profile.role]).forEach((role) => roleCounts.set(role, (roleCounts.get(role) ?? 0) + 1)));
  const memberRows: TeamAccount[] = accountsReady ? accounts : data.profiles.map((profile) => ({ id: profile.id, fullName: profile.fullName, email: profile.email, username: profile.username ?? "", jobTitle: profile.jobTitle ?? "", avatarUrl: profile.avatarUrl, role: profile.role, accessRoles: profile.accessRoles ?? [profile.role], customAccessRoles: profile.customAccessRoles ?? [], active: profile.active ?? true, qualification: profile.qualification, lastSignInAt: null }));
  return <><PageIntro title="Team member accounts" detail="Manage team accounts and access roles. Saved passwords are private; administrators can set a new one, and members can change their own." />
    {canManageAccounts && <div className="team-admin-toolbar"><div><strong>Team accounts</strong><span>{accountsReady ? `${accounts.length} sign-in accounts` : "Account setup"}</span></div><button className="button button-primary" disabled={!accountsReady} title={!accountsReady ? "Connect the account service to invite team members." : undefined} onClick={() => openModal({ type: "invite-member" })}><Plus size={15} />Add member</button></div>}
    {canManageAccounts && !accountsReady && !accountError && <div className="sop-notice team-account-notice"><ShieldCheck size={17} /><span><strong>Account management is not connected.</strong> Add the server-side account key and apply the team account migration to enable username sign-in and account changes.</span></div>}
    {accountError && <div className="sop-notice team-account-notice"><AlertTriangle size={17} /><span>{accountError}</span></div>}
    <div className="team-role-strip">{accessRoles.map((role) => <div className="team-role-chip" key={role}><strong>{accountsReady ? accounts.filter((item) => (item.accessRoles ?? [item.role]).includes(role)).length : roleCounts.get(role) ?? 0}</strong><span>{role}</span></div>)}{data.roleCatalog?.access.filter((role) => role.active).map((role) => <div className="team-role-chip" key={role.id}><strong>{memberRows.filter((item) => item.customAccessRoles?.includes(role.id)).length}</strong><span>{role.name}</span></div>)}</div>
    {memberRows.length ? <div className="table-wrap"><table className="data-table"><thead><tr><th>TEAM MEMBER</th><th>PRODUCTION ROLE</th><th>USERNAME</th><th>APP ACCESS ROLES</th>{accountsReady && <><th>PASSWORD / SIGN-IN</th><th>ACTIONS</th></>}</tr></thead><tbody>{memberRows.map((profile) => { const accountState = !profile.active ? "Disabled" : context.mode === "demo" ? "Password set" : profile.lastSignInAt ? "Account active" : profile.emailConfirmed ? "Email confirmed" : "Invitation pending"; const protectedAdministrator = !administrator && (profile.accessRoles ?? [profile.role]).includes("Administrator"); const protectedTitle = protectedAdministrator ? "Only an administrator can change this account." : undefined; return <tr key={profile.id}><td><div className="table-person"><ProfileAvatar name={profile.fullName} src={profile.avatarUrl} className="avatar table-avatar" /><span><strong>{profile.fullName}</strong>{protectedAdministrator && <small className="table-subline">Administrator account · protected</small>}</span></div></td><td>{profile.jobTitle || "—"}</td><td>{profile.username || "—"}</td><td><span className="role-chip">{(profile.accessRoles ?? [profile.role]).join(" · ")}</span>{profile.customAccessRoles?.map((roleId) => data.roleCatalog?.access.find((role) => role.id === roleId)?.name).filter(Boolean).map((role) => <span className="role-chip custom-role-chip" key={role}>{role}</span>)}{canManageAccounts && <button type="button" className="text-button team-manage-roles" disabled={protectedAdministrator} title={protectedTitle} onClick={() => openModal({ type: "edit-member-roles", id: profile.id, member: profile })}>Manage roles</button>}</td>{accountsReady && <><td><StatusPill tone={!profile.active ? "neutral" : profile.lastSignInAt || profile.emailConfirmed || context.mode === "demo" ? "success" : "warning"}>{accountState}</StatusPill></td><td><div className="team-account-actions"><button className="button button-small button-quiet" disabled={protectedAdministrator} title={protectedTitle} onClick={() => openModal({ type: "edit-member", id: profile.id, member: profile })}>Edit</button>{administrator && <><button className="button button-small button-quiet" disabled={!profile.active} onClick={() => openModal({ type: "set-member-password", member: profile })}>Set password</button>{context.mode === "supabase" && profile.active && !profile.emailConfirmed && <button className="button button-small button-primary" onClick={() => void doAction("team_activate_invitation", { memberId: profile.id })}>Activate invite</button>}</>}</div></td></>}</tr>; })}</tbody></table></div> : <EmptyState icon={Users} title={canManageAccounts && accountsReady ? "No team accounts yet" : "Team details are restricted"} detail="Add a member with a username and one or more app access roles." />}
  </>;
}

function EquipmentPage({ data, user, searchMatch, openModal, run }: { data: AppData; user: Profile; searchMatch: (value: string) => boolean; openModal: (state: ModalState) => void; run: (action: string, payload?: Record<string, unknown>) => Promise<void> }) {
  const [selectedCategory, setSelectedCategory] = useState("All");
  const equipmentCategories = [...new Set([...(data.categories?.equipment ?? []), ...data.assets.map((asset) => asset.category)])]
    .filter((category) => data.assets.some((asset) => asset.category === category));
  const assets = data.assets.filter((asset) => (selectedCategory === "All" || asset.category === selectedCategory) && searchMatch([asset.assetCode, asset.name, asset.category, asset.location, asset.status].join(" ")));
  const manage = can(user.accessRoles ?? user.role, "manage_equipment");
  const admin = hasManagerAccess(user.accessRoles, user.role) || hasAccessRole(user.accessRoles, user.role, "Equipment Manager");
  const isAdministrator = hasAccessRole(user.accessRoles, user.role, "Administrator");
  const activeLoans = data.loans.filter((item) => !item.returnAt);
  const borrowedUnits = activeLoans.reduce((sum, item) => sum + (item.quantity ?? 1), 0);
  const availableUnits = data.assets.reduce((sum, item) => {
    const borrowed = activeLoans.filter((loanItem) => loanItem.assetId === item.id).reduce((count, loanItem) => count + (loanItem.quantity ?? 1), 0);
    return sum + (item.condition === "Good" && ["Available", "Checked out"].includes(item.status) ? Math.max(0, (item.quantity ?? 1) - borrowed) : 0);
  }, 0);
  return <><PageIntro title="Equipment & inventory" detail="The checkout crew records who is borrowing each item before handing it over, then logs its condition when it comes back." />
    {manage && <section className="panel checklist-template-panel equipment-template-panel"><div className="panel-heading"><div><span className="eyebrow">REUSABLE EQUIPMENT BUNDLES</span><h3>Templates & quick assign</h3></div><button className="button button-primary button-small" disabled={!data.assets.length} onClick={() => openModal({ type: "create-equipment-template" })}><Plus size={14} />New template</button></div>
      {data.equipmentTemplates.length ? <div className="checklist-template-list">{data.equipmentTemplates.map((template) => <article className="checklist-template-row" key={template.id}><div className="checklist-template-copy"><strong>{template.name}</strong><small>{template.items.map((item) => { const asset = data.assets.find((row) => row.id === item.assetId); return `${item.quantity} × ${asset?.name ?? "Removed equipment"}`; }).join(" · ")} · updated {formatStamp(template.updatedAt)}</small></div><div className="checklist-template-actions"><button className="button button-small button-primary" onClick={() => openModal({ type: "quick-assign-equipment", id: template.id })}>Quick assign</button><button className="button button-small button-quiet" onClick={() => openModal({ type: "edit-equipment-template", id: template.id })}>Edit</button><button className="button button-small button-quiet" onClick={() => void run("duplicate_equipment_template", { templateId: template.id })}>Duplicate</button><button className="button button-small button-quiet" onClick={() => { if (window.confirm(`Delete the “${template.name}” template? Existing handoff records will stay unchanged.`)) void run("delete_equipment_template", { templateId: template.id }); }}>Delete</button></div></article>)}</div> : <div className="checklist-template-empty"><HardDrive size={17} /><span><strong>No equipment templates yet</strong><small>Save a reusable group of inventory items and quantities for a quick handoff.</small></span></div>}
      {!data.assets.length && <div className="modal-help">Add equipment to the inventory before creating a template.</div>}
    </section>}
    <div className="inventory-summary"><div className="inventory-summary-card"><span className="equipment-dot available" /><span>Available stock units</span><strong>{availableUnits}</strong></div><div className="inventory-summary-card"><span className="equipment-dot checked" /><span>Inventory records</span><strong>{data.assets.length}</strong></div><div className="inventory-summary-card"><span className="equipment-dot checked" /><span>Borrowed units</span><strong>{borrowedUnits}</strong></div><div className="inventory-summary-card"><span className="equipment-dot attention" /><span>Attention</span><strong>{data.assets.filter((item) => ["Under maintenance", "Damaged", "Missing"].includes(item.status)).length}</strong></div></div>
    <div className="filter-row equipment-category-filter"><div className="category-tabs" aria-label="Filter equipment by category"><button type="button" className={selectedCategory === "All" ? "active" : ""} aria-pressed={selectedCategory === "All"} onClick={() => setSelectedCategory("All")}>All ({data.assets.length})</button>{equipmentCategories.map((category) => <button type="button" className={selectedCategory === category ? "active" : ""} aria-pressed={selectedCategory === category} key={category} onClick={() => setSelectedCategory(category)}>{category} ({data.assets.filter((asset) => asset.category === category).length})</button>)}</div></div>
    <div className="section-divider-title"><span>Asset register</span><small>{assets.length} records</small>{manage && <CategoryManagerButton kind="equipment" openModal={openModal} />}</div>
    {assets.length ? <div className="asset-grid">{assets.map((asset) => {
      const assetLoans = data.loans.filter((item) => item.assetId === asset.id);
      const activeAssetLoans = assetLoans.filter((item) => !item.returnAt);
      const activeBorrowers = activeAssetLoans.map((activeLoan) => ({ loan: activeLoan, profile: data.profiles.find((item) => item.id === activeLoan.borrowerId) }));
      const totalQuantity = asset.quantity ?? 1;
      const borrowedQuantity = activeAssetLoans.reduce((sum, item) => sum + (item.quantity ?? 1), 0);
      const availableQuantity = asset.condition === "Good" && ["Available", "Checked out"].includes(asset.status) ? Math.max(0, totalQuantity - borrowedQuantity) : 0;
      const hasActiveAssetLoan = activeAssetLoans.length > 0;
      const displayStatus = asset.status === "Under maintenance" || asset.status === "Damaged" || asset.status === "Missing" || asset.status === "Retired" ? asset.status : availableQuantity === 0 && borrowedQuantity > 0 ? "Borrowed" : borrowedQuantity > 0 ? "Partially borrowed" : asset.status;
      return <section className="asset-card" key={asset.id} onClick={(event) => { if (!(event.target as HTMLElement).closest("button, a, input, select")) openModal({ type: "show-asset", id: asset.id }); }}><div className="asset-card-head"><span className="asset-category-icon">{asset.category.toLowerCase().includes("audio") || asset.category.toLowerCase().includes("microphone") ? <Headphones size={19} /> : asset.category.toLowerCase().includes("cable") ? <Wrench size={19} /> : <Video size={19} />}</span><StatusPill tone={displayStatus === "Available" ? "success" : ["Under maintenance", "Damaged", "Missing"].includes(displayStatus) ? "danger" : borrowedQuantity > 0 ? "warning" : "neutral"}>{displayStatus}</StatusPill></div><button type="button" className="asset-detail-button" onClick={() => openModal({ type: "show-asset", id: asset.id })}>{asset.imageUrl ? <NextImage unoptimized src={asset.imageUrl} alt="" width={72} height={58} /> : <span className="asset-detail-button-icon"><HardDrive size={21} /></span>}<span><span className="asset-code">{asset.assetCode} · {asset.category}</span><strong>{asset.name}</strong><small>Open full details and photo</small></span><ArrowRight size={16} /></button><div className="asset-spec-row"><span><small>LOCATION</small>{asset.location || "Not recorded"}</span><span><small>CONDITION</small>{asset.condition}</span><span><small>STOCK</small>{totalQuantity} total · {borrowedQuantity} borrowed · {availableQuantity} available</span></div>{asset.model && <p className="asset-notes">{asset.model}{asset.notes ? " · " + asset.notes : ""}</p>}{activeBorrowers.length > 0 && <div className="asset-borrowers"><div className="asset-borrowers-heading"><Users size={14} /><strong>Checked out by</strong></div>{activeBorrowers.map(({ loan: activeLoan, profile }) => <div className="asset-borrower" key={activeLoan.id}><span><strong>{profile?.fullName ?? "Team member"}</strong><small>{activeLoan.quantity ?? 1} unit{(activeLoan.quantity ?? 1) === 1 ? "" : "s"} · {formatStamp(activeLoan.issuedAt)}</small>{activeLoan.checkoutNotes && <small>Handoff details: {activeLoan.checkoutNotes}</small>}</span></div>)}</div>}
        {(manage || admin || (isAdministrator && assetLoans.length > 0)) && <div className="asset-actions">{manage && availableQuantity > 0 && <button className="button button-small button-primary" onClick={() => openModal({ type: "checkout-equipment", id: asset.id })}><ArrowDownToLine size={14} />Log handoff</button>}{manage && activeAssetLoans.map((activeLoan) => { const borrowerName = data.profiles.find((person) => person.id === activeLoan.borrowerId)?.fullName ?? "team member"; return <button key={activeLoan.id} className="button button-small button-quiet" title={`Record return for ${borrowerName}`} onClick={() => openModal({ type: "return-equipment", id: activeLoan.id })}>Return · {borrowerName}</button>; })}{admin && <button className="button button-small button-quiet" onClick={() => openModal({ type: "edit-asset", id: asset.id })}>Edit asset</button>}{isAdministrator && assetLoans.length > 0 && <button className="button button-small button-quiet danger-text" disabled={hasActiveAssetLoan} title={hasActiveAssetLoan ? "Return all current loans before deleting history" : "Delete all borrowing history for this item"} onClick={() => { if (window.confirm(`Delete all ${assetLoans.length} borrowing history record${assetLoans.length === 1 ? "" : "s"} for ${asset.name}? This cannot be undone.`)) void run("delete_equipment_history", { assetId: asset.id }); }}>Delete all history</button>}</div>}
      </section>;
    })}</div> : <EmptyState icon={HardDrive} title={selectedCategory === "All" ? "No equipment to show" : `No ${selectedCategory} equipment to show`} detail={manage ? "Add inventory records or adjust your search." : "No equipment loans are linked to your account yet."} />}
    <div className="section-divider-title loan-history-title"><span>Borrowing history</span><small>Person, handoff, and return records</small></div>
    {data.loans.length ? <div className="table-wrap"><table className="data-table"><thead><tr><th>ASSET</th><th>QUANTITY</th><th>BORROWER</th><th>ISSUED BY</th><th>HANDOFF / DUE</th><th>RETURN INSPECTION</th><th>STATE</th>{isAdministrator && <th>ADMIN ACTIONS</th>}</tr></thead><tbody>{[...data.loans].sort((a, b) => b.issuedAt.localeCompare(a.issuedAt)).map((item) => { const asset = data.assets.find((row) => row.id === item.assetId); const borrower = data.profiles.find((row) => row.id === item.borrowerId); const issuer = data.profiles.find((row) => row.id === item.issuedBy); return <tr key={item.id}><td><strong>{asset?.name ?? "Equipment"}</strong><small className="table-subline">{asset?.assetCode}</small></td><td>{item.quantity ?? 1}</td><td>{borrower?.fullName ?? "Team member"}<small className="table-subline">{borrower?.role}</small></td><td>{issuer?.fullName ?? "Checkout crew"}</td><td>{formatStamp(item.issuedAt)}<small className="table-subline">{item.dueDate ? "Due " + displayDate(item.dueDate) : "No due date"}</small><small className="table-subline">{item.checkoutNotes || "No handoff notes"}</small></td><td>{item.returnAt ? formatStamp(item.returnAt) + " · " + item.returnCondition : "Not returned"}<small className="table-subline">{item.returnNotes ?? ""}</small></td><td><StatusPill tone={item.returnAt ? "success" : "warning"}>{item.returnAt ? "Returned" : "Borrowed"}</StatusPill></td>{isAdministrator && <td><button className="button button-small button-quiet danger-text" disabled={!item.returnAt} title={!item.returnAt ? "Record the equipment return before deleting its history" : "Delete this borrowing history record"} aria-label={`Delete history for ${asset?.name ?? "equipment"} borrowed by ${borrower?.fullName ?? "team member"}`} onClick={() => { if (window.confirm(`Delete the borrowing history for ${asset?.name ?? "this equipment"} borrowed by ${borrower?.fullName ?? "this team member"}? This cannot be undone.`)) void run("delete_equipment_history", { assetId: item.assetId, loanId: item.id }); }}>Delete record</button></td>}</tr>; })}</tbody></table></div> : <div className="subtle-empty">No equipment has been handed out yet.</div>}
  </>;
}
function ChecklistsPage({ data, user, openModal, run }: { data: AppData; user: Profile; openModal: (state: ModalState) => void; run: (action: string, payload?: Record<string, unknown>) => Promise<void> }) {
  const isAdmin = hasManagerAccess(user.accessRoles, user.role);
  const canManageTemplates = can(user.accessRoles ?? user.role, "manage_checklists");
  const items = data.checklistItems.filter((item) => (isAdmin || item.userId === user.id) && (!isAdmin || !item.clearedFromChecklist));
  const activeItems = isAdmin ? items : items.filter((item) => item.status !== "Complete");
  const groupKeys = [...new Set(activeItems.map((item) => `${item.eventId}:${item.userId}`))];
  const [templateCategory, setTemplateCategory] = useState(categoryDefaults.checklists[0]);
  const templateCategories = phaseOptions(data);
  const templates = data.checklistTemplates.filter((template) => (template.category ?? categoryDefaults.checklists[0]) === templateCategory);
  return <><PageIntro title="Production checklists" detail="Each person sees their own checklist. Administrators and the director can reuse templates to assign a ready-made set of tasks.">{hasAccessRole(user.accessRoles, user.role, "Equipment Manager") && !canManageTemplates && <CategoryManagerButton kind="checklists" openModal={openModal} />}</PageIntro>
    {canManageTemplates && <section className="panel checklist-template-panel"><div className="panel-heading"><div><span className="eyebrow">REUSABLE CHECKLISTS</span><h3>Templates & quick assign</h3></div><button className="button button-primary button-small" onClick={() => openModal({ type: "create-checklist-template" })}><Plus size={14} />New template</button></div>
      <p className="checklist-phase-help">Choose a program phase to see its saved checklists. Send a checklist to the selected event and team member.</p><div className="filter-row"><div className="category-tabs">{templateCategories.map((category) => <button className={templateCategory === category ? "active" : ""} key={category} onClick={() => setTemplateCategory(category)}>{category}</button>)}</div><CategoryManagerButton kind="checklists" openModal={openModal} /></div>
      {templates.length ? <div className="checklist-template-list">{templates.map((template) => <article className="checklist-template-row" key={template.id}><div className="checklist-template-copy"><strong>{template.name}</strong><small>{template.tasks.length} task{template.tasks.length === 1 ? "" : "s"} · updated {formatStamp(template.updatedAt)}</small></div><div className="checklist-template-actions"><button className="button button-small button-primary" onClick={() => openModal({ type: "quick-assign-checklist", id: template.id })}>Send checklist</button><button className="button button-small button-quiet" onClick={() => openModal({ type: "edit-checklist-template", id: template.id })}>Edit</button><button className="button button-small button-quiet" onClick={() => void run("duplicate_checklist_template", { templateId: template.id })}>Duplicate</button><button className="button button-small button-quiet" onClick={() => { if (window.confirm(`Delete the “${template.name}” template? Existing checklists assigned from it will stay unchanged.`)) void run("delete_checklist_template", { templateId: template.id }); }}>Delete</button></div></article>)}</div> : <div className="checklist-template-empty"><ClipboardCheck size={17} /><span><strong>No {templateCategory.toLowerCase()} templates yet</strong><small>Create a checklist template and choose this category to organize it here.</small></span></div>}
    </section>}
    <div className="checklist-overview"><div><strong>{items.filter((item) => item.status === "Complete").length}<small> / {items.length}</small></strong><span>checks complete</span></div><div className="progress-track"><span style={{ width: `${items.length ? Math.round(items.filter((item) => item.status === "Complete").length / items.length * 100) : 0}%` }} /></div><span className="checklist-overview-right">{items.filter((item) => item.status === "Needs attention").length} need attention</span></div>
    {isAdmin && data.checklistItems.some((item) => item.status === "Complete" && !item.clearedFromChecklist) && <div className="checklist-clear-toolbar"><span>Completed items stay in Reports after they are cleared here.</span><button className="button button-small button-quiet" onClick={() => { if (window.confirm("Clear all completed checklist items from this page? Their report history will stay saved.")) void run("clear_completed_checklists"); }}>Clear completed checklists</button></div>}
    {groupKeys.length ? <div className="checklist-groups">{groupKeys.map((key) => {
      const groupItems = activeItems.filter((item) => `${item.eventId}:${item.userId}` === key);
      const first = groupItems[0]; const event = data.events.find((row) => row.id === first.eventId); const person = data.profiles.find((row) => row.id === first.userId);
      if (!event) return null;
      const complete = groupItems.filter((item) => item.status === "Complete").length;
      const phases = phaseOptions(data);
      const overdueCount = groupItems.filter((item) => isRequiredPhaseOverdue(item, event, phases)).length;
      return <section className="checklist-card" key={key}>
        <div className="checklist-card-head"><ProfileAvatar name={person?.fullName ?? "Team member"} src={person?.avatarUrl} className="checklist-event-avatar" /><div className="checklist-card-title"><h3>{event.title}</h3><span>{person?.fullName ?? "Team member"} · {person?.jobTitle ?? person?.role ?? "Production role"} · {displayDate(event.date)} · Now: {event.programPhase ?? phases[0]}</span></div><StatusPill tone={overdueCount ? "danger" : complete === groupItems.length ? "success" : groupItems.some((item) => item.status === "Needs attention") ? "danger" : "warning"}>{overdueCount ? `${overdueCount} finish now` : `${complete}/${groupItems.length} complete`}</StatusPill></div>
        <div className="checklist-items">{groupItems.map((item) => {
          const phaseOverdue = isRequiredPhaseOverdue(item, event, phases);
          const itemPhase = item.programPhase ?? phases[0];
          return <div className={`checklist-item ${item.status === "Needs attention" ? "item-attention" : ""} ${phaseOverdue ? "item-phase-overdue" : ""}`} key={item.id}>
            <span className={`check-state-icon ${item.status === "Complete" ? "done" : item.status === "Needs attention" ? "failed" : ""}`}>{item.status === "Complete" ? <Check size={14} /> : item.status === "Needs attention" || phaseOverdue ? <AlertTriangle size={14} /> : null}</span>
            <span className="checklist-item-copy"><strong>{item.label}</strong><small>{item.required ? "Required" : "Optional"} · {itemPhase} phase{item.note && ` · ${item.note}`}</small></span>
            {item.status === "Complete" ? <span className="completed-by">{item.completedAt ? formatStamp(item.completedAt) : "Complete"}</span> : <div className="checklist-actions">{phaseOverdue && <StatusPill tone="danger">Must be done immediately</StatusPill>}{item.status === "Needs attention" && <StatusPill tone="danger">Needs attention</StatusPill>}{(item.userId === user.id || isAdmin) && <><button className={`button button-small ${phaseOverdue ? "button-danger" : "button-quiet"}`} onClick={() => void run("complete_checklist_item", { itemId: item.id, status: "Complete" })}><Check size={14} />{item.status === "Needs attention" ? "Resolve & complete" : "Complete"}</button>{item.status === "Outstanding" && <button className="icon-button issue-button" title="Report a failed check" onClick={() => openModal({ type: "flag-check", id: item.id })}><AlertTriangle size={15} /></button>}</>}</div>}
            {isAdmin && <div className="checklist-actions checklist-admin-actions"><button type="button" className="icon-button checklist-admin-button" title="Edit" aria-label="Edit checklist item" onClick={() => openModal({ type: "edit-checklist-item", id: item.id })}><Pencil size={14} /></button><button type="button" className="icon-button checklist-admin-button" title={`Remove ${item.label}`} aria-label={`Remove ${item.label}`} onClick={() => openModal({ type: "delete-checklist-item", id: item.id })}><Trash2 size={14} /></button></div>}
          </div>;
        })}</div>
      </section>;
    })}</div> : <EmptyState icon={ClipboardCheck} title={items.some((item) => item.status === "Complete") ? "All assigned checklists are complete" : "No checklist items yet"} detail={isAdmin ? "Add a checklist item and choose its team member and event." : "Completed tasks remain in Reports. New checklist items assigned to you will appear here."} />}
  </>;
}

function SopPage({ data, user, searchMatch, openModal, run }: { data: AppData; user: Profile; searchMatch: (value: string) => boolean; openModal: (state: ModalState) => void; run: (action: string, payload?: Record<string, unknown>) => Promise<void> }) {
  const [category, setCategory] = useState("All procedures");
  const [showAll, setShowAll] = useState(false);
  const manager = hasManagerAccess(user.accessRoles, user.role);
  const categoryValues = data.categories ? data.categories.sops : [...new Set([...categoryDefaults.sops, ...data.sops.map((sop) => sop.category)])];
  const categories = ["All procedures", ...categoryValues];
  const canEditCategories = manager || hasAccessRole(user.accessRoles, user.role, "Equipment Manager");
  const sops = data.sops.filter((sop) => (manager || showAll || (sop.assignedUserIds?.includes(user.id) ?? false) || sop.availableToAll !== false) && (category === "All procedures" || sop.category === category) && searchMatch(`${sop.title} ${sop.category} ${sop.summary}`)).sort((a, b) => a.title.localeCompare(b.title));
  return <><PageIntro title="Standard operating procedures" detail="Published procedures are available to the team. Draft technical templates require review before use." />
    <div className="sop-notice"><ShieldCheck size={18} /><span><strong>Technical details require local verification.</strong> This library contains development templates only. Do not assume a device configuration, wiring path, address, or credential from an unreviewed draft.</span></div>
    <div className="filter-row"><div className="category-tabs">{categories.map((item) => <button className={category === item ? "active" : ""} key={item} onClick={() => setCategory(item)}>{item}</button>)}</div><div className="filter-note"><BookOpen size={14} />{data.sops.filter((item) => item.status === "Published").length} published</div>{canEditCategories && <CategoryManagerButton kind="sops" openModal={openModal} />}{!manager && <button className={`button button-small ${showAll ? "button-primary" : "button-quiet"}`} onClick={() => setShowAll((value) => !value)}>{showAll ? "Show assigned SOPs" : "See all SOPs"}</button>}</div>
    {sops.length ? <div className="sop-grid">{sops.map((sop) => <article className="sop-card" key={sop.id}><button type="button" className="sop-card-open" onClick={() => openModal({ type: "read-sop", id: sop.id })}><div className="sop-card-top"><span className="sop-card-icon"><BookOpen size={18} /></span><StatusPill tone={sop.status === "Published" ? "success" : "warning"}>{sop.status}</StatusPill></div><span className="asset-code">{sop.category.toUpperCase()} · VERSION {sop.version}</span><h3>{sop.title}</h3><p>{sop.summary}</p><div className="sop-card-foot"><span>{sop.steps.length} steps · {sop.photos?.length ?? 0} photos</span><span>{sop.reviewRequired ? "Review required" : `Updated ${formatStamp(sop.updatedAt)}`}<ArrowRight size={14} /></span></div></button>{manager && <div className="sop-card-admin-actions"><button type="button" className="button button-small button-quiet" onClick={() => openModal({ type: "edit-sop", id: sop.id })}><Pencil size={14} />Edit SOP</button><button type="button" className="button button-small button-quiet" onClick={() => openModal({ type: "edit-sop-audience", id: sop.id })}>Crew visibility</button><button type="button" className="button button-small button-quiet danger-text" onClick={() => { if (window.confirm(`Delete “${sop.title}”? This cannot be undone.`)) void run("delete_sop", { sopId: sop.id }); }}><Trash2 size={14} />Delete</button></div>}</article>)}</div> : <EmptyState icon={BookOpen} title="No procedures match" detail="Try a different category or search phrase." />}
  </>;
}

function IncidentPhotosField({ initialValue = [] }: { initialValue?: string[] }) {
  const [photos, setPhotos] = useState<string[]>(initialValue);
  const [error, setError] = useState("");
  const addPhotos = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (photos.length + files.length > 5) { setError("Add up to five photos per incident."); return; }
    const converted: string[] = [];
    for (const file of files) {
      if (!file.type.startsWith("image/") || file.size > 15 * 1024 * 1024) { setError("Choose image files smaller than 15 MB each."); continue; }
      try {
        const normalizedFile = await normalizeBrowserImage(file, 1200);
        const url = URL.createObjectURL(normalizedFile);
        const data = await new Promise<string>((resolve, reject) => {
          const image = new Image();
          image.onload = () => {
            const scale = Math.min(1, 1200 / Math.max(image.naturalWidth, image.naturalHeight));
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
            canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
            canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
            URL.revokeObjectURL(url);
            resolve(canvas.toDataURL("image/jpeg", 0.65));
          };
          image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("A photo could not be opened.")); };
          image.src = url;
        });
        if (data.length > 480_000) { setError("One photo is too large after compression. Choose a smaller image."); continue; }
        converted.push(data);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "A photo could not be opened. Try a JPG, PNG, or WebP image."); }
    }
    setPhotos((current) => [...current, ...converted].slice(0, 5));
    if (converted.length) setError("");
  };
  return <div className="incident-photo-field"><label className="button button-small button-quiet"><Plus size={14} />Add photos<input type="file" accept="image/*" multiple onChange={(event) => void addPhotos(event)} /></label><span className="form-hint">Up to 5 photos. Photos are resized before saving.</span>{error && <span className="field-error">{error}</span>}<div className="incident-photo-previews">{photos.map((photo, index) => <div className="incident-photo-preview" key={`${index}-${photo.slice(-12)}`}><NextImage unoptimized src={photo} alt={`Incident attachment ${index + 1}`} width={76} height={64} /><button type="button" className="icon-button" aria-label="Remove photo" title="Remove photo" onClick={() => setPhotos((current) => current.filter((_, photoIndex) => photoIndex !== index))}><X size={13} /></button><input type="hidden" name="photos" value={photo} /></div>)}</div></div>;
}

function CategoryManagerButton({ kind, openModal }: { kind: "equipment" | "sops" | "incidents" | "checklists" | "events"; openModal: (state: ModalState) => void }) {
  return <button type="button" className="button button-small button-quiet category-manage-button" onClick={() => openModal({ type: "manage-categories", id: kind })}>{kind === "checklists" ? "Order phases" : "Edit categories"}</button>;
}

function IncidentsPage({ data, user, openModal, run }: { data: AppData; user: Profile; openModal: (state: ModalState) => void; run: (action: string, payload?: Record<string, unknown>) => Promise<void> }) {
  const canReport = can(user.accessRoles ?? user.role, "report_incidents");
  const isAdmin = hasManagerAccess(user.accessRoles, user.role);
  const isAdministrator = hasAccessRole(user.accessRoles, user.role, "Administrator");
  const canEditCategories = isAdmin || hasAccessRole(user.accessRoles, user.role, "Equipment Manager");
  const incidents = [...data.incidents].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return <><PageIntro title="Incident log" detail="Record equipment faults, production interruptions, and follow-up actions. Urgent issues are surfaced to media leads." />
    <div className="incident-summary"><div><span>Open</span><strong>{incidents.filter((item) => ["Open", "Acknowledged", "In progress"].includes(item.status)).length}</strong></div><div><span>High severity</span><strong className="danger-text">{incidents.filter((item) => ["High", "Critical"].includes(item.severity) && !["Resolved", "Closed"].includes(item.status)).length}</strong></div><div><span>Resolved</span><strong>{incidents.filter((item) => item.status === "Resolved").length}</strong></div></div>
    {canReport && <div className="incident-toolbar">{canEditCategories && <CategoryManagerButton kind="incidents" openModal={openModal} />}<button className="button button-primary button-small" onClick={() => openModal({ type: "report-incident" })}><Plus size={14} />Report issue</button></div>}
    {incidents.length ? <div className="incident-list">{incidents.map((incident) => { const reporter = data.profiles.find((item) => item.id === incident.reportedBy); const event = data.events.find((item) => item.id === incident.eventId); const asset = data.assets.find((item) => item.id === incident.assetId); const severityTone = ["Critical", "High"].includes(incident.severity) ? "danger" : incident.severity === "Medium" ? "warning" : "neutral"; const ownIncident = incident.reportedBy === user.id; return <article className="incident-card" key={incident.id}><span className={`incident-icon incident-${severityTone}`}><AlertTriangle size={18} /></span><div className="incident-main"><div className="incident-title-row"><div><span className="eyebrow">{incident.category} · {formatStamp(incident.createdAt)}</span><h3>{incident.description}</h3></div><StatusPill tone={severityTone}>{incident.severity}</StatusPill></div><div className="incident-meta"><span>Reported by <strong>{reporter?.fullName ?? "Team member"}</strong></span>{event && <span><CalendarDays size={13} />{event.title}</span>}{asset && <span><HardDrive size={13} />{asset.assetCode} · {asset.name}</span>}<StatusPill tone={incident.status === "Resolved" || incident.status === "Closed" ? "success" : incident.status === "Open" ? "warning" : "neutral"}>{incident.status}</StatusPill></div><ExpandableText className="incident-full-description" text={incident.description} lines={4} />{incident.immediateAction && <div className="resolution-note"><Wrench size={14} /><strong>Action taken:</strong> {incident.immediateAction}</div>}{incident.photos?.length ? <div className="incident-attachments">{incident.photos.map((photo, index) => <a href={photo} target="_blank" rel="noreferrer" key={`${incident.id}-photo-${index}`}><NextImage unoptimized src={photo} alt={`Incident evidence ${index + 1}`} width={140} height={100} /></a>)}</div> : null}{incident.resolution && <div className="resolution-note"><CheckCircle2 size={14} /><strong>Job completed:</strong> {incident.resolution}</div>}{ownIncident && !["Resolved", "Closed"].includes(incident.status) && <button className="button button-small button-quiet incident-resolve" onClick={() => openModal({ type: "complete-own-incident", id: incident.id })}>Mark job completed</button>}{isAdmin && !["Resolved", "Closed"].includes(incident.status) && <button className="button button-small button-quiet incident-resolve" onClick={() => openModal({ type: "resolve-incident", id: incident.id })}>Record resolution</button>}{isAdmin && <button className="button button-small button-quiet incident-resolve" onClick={() => openModal({ type: "edit-incident", id: incident.id })}>Edit incident</button>}{isAdministrator && <button className="button button-small button-quiet danger-text incident-resolve" title="Permanently delete this incident" onClick={() => { if (window.confirm(`Delete this incident reported by ${reporter?.fullName ?? "a team member"}? This cannot be undone.`)) void run("delete_incident", { incidentId: incident.id }); }}><Trash2 size={13} />Delete incident</button>}</div></article>; })}</div> : <EmptyState icon={CheckCircle2} title="No incidents reported" detail="When a fault or interruption occurs, record it so the team can follow through." action={canReport && <button className="button button-primary" onClick={() => openModal({ type: "report-incident" })}><Plus size={15} />Report issue</button>} />}
  </>;
}

function ReportsPage({ data, user, run }: { data: AppData; user: Profile; run: (action: string, payload?: Record<string, unknown>) => Promise<void> }) {
  const [range, setRange] = useState("All time");
  const [search, setSearch] = useState("");
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [showPreviousEvents, setShowPreviousEvents] = useState(false);
  const [showMoreEvents, setShowMoreEvents] = useState(false);
  const canManageHistory = hasManagerAccess(user.accessRoles, user.role);
  const [today] = useState(() => new Date().toISOString().slice(0, 10));
  const cutoff = range === "30 days" ? new Date(new Date(`${today}T12:00:00`).getTime() - 30 * 86400000).toISOString().slice(0, 10) : range === "90 days" ? new Date(new Date(`${today}T12:00:00`).getTime() - 90 * 86400000).toISOString().slice(0, 10) : "0000-00-00";
  const matchingEvents = data.events.filter((event) => event.date >= cutoff && `${event.title} ${event.category}`.toLowerCase().includes(search.toLowerCase()));
  const upcomingEvents = matchingEvents.filter((event) => event.date >= today).sort((a, b) => a.date.localeCompare(b.date));
  const previousEvents = matchingEvents.filter((event) => event.date < today).sort((a, b) => b.date.localeCompare(a.date));
  const events = [...upcomingEvents, ...(showPreviousEvents ? previousEvents : [])];
  const visibleEvents = showMoreEvents ? events : events.slice(0, 6);
  const eventIds = new Set(events.map((event) => event.id));
  const checklists = data.checklistItems.filter((item) => eventIds.has(item.eventId) && item.required);
  const incidents = data.incidents.filter((item) => !item.eventId || eventIds.has(item.eventId));
  const checklistRate = checklists.length ? Math.round(checklists.filter((item) => item.status === "Complete").length / checklists.length * 100) : 0;
  const teamHistory = [...data.profiles].sort((a, b) => a.fullName.localeCompare(b.fullName)).map((person) => {
    const pastAssignments = data.assignments.flatMap((assignment) => {
      if (assignment.userId !== person.id || assignment.serviceHistoryHidden) return [];
      const event = data.events.find((item) => item.id === assignment.eventId);
      return event && event.status !== "Cancelled" && (event.status === "Completed" || event.date < today) ? [{ assignment, event }] : [];
    }).sort((a, b) => b.event.date.localeCompare(a.event.date));
    const servedEvents = [...new Map(pastAssignments.map((item) => [item.event.id, item])).values()];
    const tasks = data.checklistItems.filter((item) => item.userId === person.id && !item.serviceHistoryHidden);
    const completedTasks = tasks.filter((item) => item.status === "Complete").sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""));
    return { person, assignments: pastAssignments, events: servedEvents, tasks, completedTasks };
  });
  const selectedHistory = teamHistory.find((item) => item.person.id === selectedPersonId) ?? null;
  const download = () => {
    const rows = [["Event", "Date", "Status", "Checklist complete", "Incidents"], ...events.map((event) => { const eventChecks = checklists.filter((item) => item.eventId === event.id); return [event.title, event.date, event.status, `${eventChecks.filter((item) => item.status === "Complete").length}/${eventChecks.length}`, String(incidents.filter((item) => item.eventId === event.id).length)]; })];
    const csv = rows.map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })); const anchor = document.createElement("a"); anchor.href = url; anchor.download = "iac-media-event-report.csv"; anchor.click(); URL.revokeObjectURL(url);
  };
  return <><PageIntro title="Operations reports" detail="Metrics below are calculated from records visible to your account. Choose a period and export the event summary." /><div className="report-toolbar"><label className="report-search"><Search size={15} /><input placeholder="Filter events" value={search} onChange={(event) => setSearch(event.target.value)} /></label><select aria-label="Report date range" value={range} onChange={(event) => setRange(event.target.value)}><option>All time</option><option>30 days</option><option>90 days</option></select><button className="button button-quiet" onClick={download}><ArrowDownToLine size={15} />Export CSV</button></div>
    <div className="metric-grid report-metrics"><Metric label="Events" value={events.length} icon={CalendarDays} trend={`${range} · visible records`} tone="blue" /><Metric label="Checklist completion" value={`${checklistRate}%`} icon={ClipboardCheck} trend={`${checklists.filter((item) => item.status === "Complete").length} complete`} tone="green" /><Metric label="Required checklist items" value={checklists.length} icon={CheckCircle2} trend="Across visible events" tone="amber" /><Metric label="Open incidents" value={incidents.filter((item) => !["Resolved", "Closed"].includes(item.status)).length} icon={Activity} trend={`${incidents.length} total in view`} tone="rose" /></div>
    {events.length ? <><div className="table-wrap"><table className="data-table report-table"><thead><tr><th>EVENT</th><th>DATE</th><th>STATUS</th><th>CHECKLIST</th><th>INCIDENTS</th></tr></thead><tbody>{visibleEvents.map((event) => { const checks = checklists.filter((item) => item.eventId === event.id); return <tr key={event.id}><td><strong>{event.title}</strong><small className="table-subline">{event.category}</small></td><td>{displayDate(event.date)}</td><td><StatusPill tone={event.status === "Published" ? "success" : "warning"}>{event.status}</StatusPill></td><td>{checks.filter((item) => item.status === "Complete").length} / {checks.length}</td><td>{incidents.filter((item) => item.eventId === event.id).length}</td></tr>; })}</tbody></table></div><div className="report-event-controls">{visibleEvents.length < events.length && <button className="button button-small button-quiet" onClick={() => setShowMoreEvents(true)}>View more events</button>}{previousEvents.length > 0 && <button className="button button-small button-quiet" onClick={() => { setShowPreviousEvents((value) => !value); setShowMoreEvents(false); }}>{showPreviousEvents ? "Hide previous events" : `Show previous events (${previousEvents.length})`}</button>}</div></> : <EmptyState icon={Activity} title="No report records for this filter" detail="Try another date range or remove the event search." />}
    <section className="panel team-history-panel"><div className="panel-heading"><div><span className="eyebrow">ALL TIME · CREW RECOGNITION</span><h3>Team service history</h3></div><span className="today-chip">{teamHistory.length} members</span></div><p className="team-history-note">Review each person’s past and completed event assignments and checklist work. Event attendance is not recorded separately, so service totals use assigned events that have passed or are marked completed.</p>
      {teamHistory.length ? <div className="table-wrap"><table className="data-table team-history-table"><thead><tr><th>TEAM MEMBER</th><th>PRODUCTION ROLE</th><th>EVENTS SERVED</th><th>TASKS COMPLETED</th><th>CHECKLIST RATE</th><th></th></tr></thead><tbody>{teamHistory.map(({ person, events: servedEvents, tasks, completedTasks }) => <tr key={person.id} className={selectedPersonId === person.id ? "team-history-selected" : ""}><td><strong>{person.fullName}</strong></td><td>{person.jobTitle || person.role}</td><td>{servedEvents.length}</td><td>{completedTasks.length} / {tasks.length}</td><td>{tasks.length ? `${Math.round(completedTasks.length / tasks.length * 100)}%` : "—"}</td><td><div className="team-history-actions"><button className="button button-small button-quiet" onClick={() => setSelectedPersonId(selectedPersonId === person.id ? null : person.id)}>{selectedPersonId === person.id ? "Close history" : "View history"}</button>{canManageHistory && <button className="button button-small button-quiet" onClick={() => { if (window.confirm(`Reset ${person.fullName}'s service history? Past event assignments and completed checklist work will be cleared from recognition reports. The original event and checklist records will remain saved.`)) void run("reset_member_service_history", { userId: person.id }); }}>Reset history</button>}</div></td></tr>)}</tbody></table></div> : <EmptyState icon={Users} title="No team history yet" detail="Team event and checklist records will appear here as work is assigned and completed." />}
      {selectedHistory && <div className="member-history-detail"><div className="panel-heading"><div><span className="eyebrow">INDIVIDUAL HISTORY</span><h3>{selectedHistory.person.fullName}</h3></div><span className="role-chip">{selectedHistory.person.jobTitle || selectedHistory.person.role}</span></div><div className="member-history-columns"><section><div className="member-history-subhead"><h4>Past event assignments</h4><strong>{selectedHistory.events.length}</strong></div>{selectedHistory.assignments.length ? <div className="member-history-list">{selectedHistory.assignments.map(({ assignment, event }) => <article className="member-history-item" key={assignment.id}><div><strong>{event.title}</strong><small>{displayDate(event.date)} · {event.category} · {assignment.roleName}</small></div><StatusPill tone={event.status === "Completed" ? "success" : "neutral"}>{event.status === "Completed" ? "Completed" : "Past"}</StatusPill>{canManageHistory && <button type="button" className="icon-button history-delete-button" title="Remove this entry from service history" aria-label={`Remove ${selectedHistory.person.fullName}'s ${event.title} service history entry`} onClick={() => { if (window.confirm(`Remove this assignment from ${selectedHistory.person.fullName}'s service history? The saved event record will stay intact.`)) void run("hide_service_history", { assignmentId: assignment.id }); }}><Trash2 size={14} /></button>}</article>)}</div> : <div className="subtle-empty">No past event assignments yet.</div>}</section><section><div className="member-history-subhead"><h4>Completed checklist tasks</h4><strong>{selectedHistory.completedTasks.length} / {selectedHistory.tasks.length}</strong></div>{selectedHistory.completedTasks.length ? <div className="member-history-list">{selectedHistory.completedTasks.map((task) => { const event = data.events.find((item) => item.id === task.eventId); return <article className="member-history-item" key={task.id}><div><strong>{task.label}</strong><small>{event?.title ?? "Checklist"}{task.completedAt ? ` · ${formatStamp(task.completedAt)}` : ""}</small></div><CheckCircle2 size={16} className="member-history-check" /></article>; })}</div> : <div className="subtle-empty">No completed checklist tasks yet.</div>}</section></div></div>}
    </section>
  </>;
}

function NotificationsPage({ data, user, run, currentTime }: { data: AppData; user: Profile; run: (action: string, payload?: Record<string, unknown>) => Promise<void>; currentTime: number }) {
  const manager = hasManagerAccess(user.accessRoles, user.role);
  const [showAll, setShowAll] = useState(false);
  const [managerView, setManagerView] = useState<"received" | "sent">("received");
  const managerCutoff = currentTime - 24 * 60 * 60 * 1000;
  const readCutoff = currentTime - 30 * 60 * 1000;
  const notifications = data.notifications.filter((item) => {
    if (item.href.startsWith("time-alarm:")) {
      const alarmId = item.href.slice("time-alarm:".length);
      if (data.timeAlarms.some((alarm) => alarm.id === alarmId && alarm.completedAt)) return false;
    }
    if (manager && Date.parse(item.date) < managerCutoff) return false;
    if (manager) {
      if (managerView === "sent" ? item.senderId !== user.id || item.userId === user.id : item.userId !== user.id) return false;
    } else if (item.userId !== user.id) return false;
    if (item.read && Date.parse(item.readAt ?? item.date) < readCutoff) return false;
    return manager && managerView === "received" ? showAll || !item.read : true;
  }).sort((a, b) => b.date.localeCompare(a.date));
  const viewTitle = manager ? managerView === "sent" ? "Notifications sent" : "Notifications received" : "Team notifications";
  const viewDetail = manager
    ? managerView === "sent" ? "Updates you sent to team members, with their recent read status." : "Updates sent to you, including new incidents and completed checklist work."
    : "Notifications stay visible for 30 minutes after you read them. Unread updates remain here until you read them.";
  return <>
    <PageIntro title={viewTitle} detail={viewDetail} />
    {manager && <div className="filter-row notification-page-tabs"><div className="segmented-control" role="tablist" aria-label="Notification inbox">
      <button type="button" className={managerView === "received" ? "selected" : ""} role="tab" aria-selected={managerView === "received"} onClick={() => { setManagerView("received"); setShowAll(false); }}>Received</button>
      <button type="button" className={managerView === "sent" ? "selected" : ""} role="tab" aria-selected={managerView === "sent"} onClick={() => { setManagerView("sent"); setShowAll(false); }}>Sent</button>
    </div>{managerView === "received" && <button className={`button button-small ${showAll ? "button-primary" : "button-quiet"}`} onClick={() => setShowAll((value) => !value)}>{showAll ? "Show unread only" : "Read receipts"}</button>}</div>}
    {notifications.length ? <div className="notification-list">{notifications.map((item) => {
      const recipient = data.profiles.find((profile) => profile.id === item.userId);
      const alarmId = item.href.startsWith("time-alarm:") ? item.href.slice("time-alarm:".length) : "";
      const alarm = alarmId ? data.timeAlarms.find((entry) => entry.id === alarmId) : undefined;
      const canCompleteAlarm = Boolean(alarm && alarm.userId === user.id && alarm.triggeredAt && !alarm.completedAt && !alarm.cancelledAt);
      const canMarkRead = item.userId === user.id && !item.read && !alarmId;
      return <article className={`notification-card ${item.read ? "read" : "unread"}`} key={item.id}>
        <span className="notification-symbol"><Bell size={17} /></span>
        <span className="notification-copy"><strong>{item.title}</strong><ExpandableText text={item.detail} lines={2} className="notification-detail-expand" /><em>{formatStamp(item.date)}</em>
          {manager && managerView === "sent" && <small className="notification-read-status">To {recipient?.fullName ?? "Team member"} · {item.read ? `Read${item.readAt ? ` ${formatStamp(item.readAt)}` : ""}` : "Unread"}</small>}
          {manager && managerView === "received" && showAll && <small className="notification-read-status">You · {item.read ? `Read${item.readAt ? ` ${formatStamp(item.readAt)}` : ""}` : "Unread"}</small>}
        </span>
        {canCompleteAlarm ? <button type="button" className="button button-small button-primary" onClick={() => void run("complete_time_alarm", { alarmId })}>Task completed</button> : canMarkRead ? <button type="button" className="button button-small button-quiet" onClick={() => void run("mark_notification_read", { notificationId: item.id })}>Mark read</button> : item.read ? <CheckCircle2 size={15} aria-label="Read" /> : <span className="notification-unread-dot" />}
      </article>;
    })}</div> : <EmptyState icon={Bell} title={manager ? managerView === "sent" ? "No notifications sent" : showAll ? "No notifications received" : "You're all caught up" : "You're all caught up"} detail={manager && managerView === "sent" ? "Notifications created by your team actions will appear here." : manager && showAll ? "New incidents, completed checklist work, and other updates sent to you will appear here." : "New event, checklist, incident, and equipment updates will appear here."} />}
  </>;
}

function SettingsPage({ data, context, openModal, doAction, refreshKey }: { data: AppData; context: SessionContext; openModal: (state: ModalState) => void; doAction: (action: string, payload?: Record<string, unknown>) => Promise<void>; refreshKey: number }) {
  const [pinSecurity, setPinSecurity] = useState<{ pinConfigured: boolean; failedAttempts: { createdAt: string; device: string }[] } | null>(null);
  const [pinUnlocked, setPinUnlocked] = useState(false);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState("");
  const [pinSuccess, setPinSuccess] = useState("");
  const [changingPin, setChangingPin] = useState(false);
  useEffect(() => {
    let active = true;
    void fetch("/api/settings-pin", { cache: "no-store" }).then(async (response) => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not load settings security.");
      if (active) setPinSecurity(body);
    }).catch((error) => { if (active) setPinError(error instanceof Error ? error.message : "Could not load settings security."); });
    return () => { active = false; };
  }, []);
  const submitSettingsPin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setPinBusy(true); setPinError("");
    const form = new FormData(event.currentTarget);
    const pin = String(form.get("pin") ?? "");
    const action = pinSecurity?.pinConfigured ? "verify_pin" : "set_pin";
    const body: Record<string, unknown> = { action, pin, device: "This computer" };
    if (action === "set_pin") body.confirmPin = form.get("confirmPin");
    try {
      const response = await fetch("/api/settings-pin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) {
        if (Array.isArray(result.failedAttempts)) setPinSecurity((current) => current ? { ...current, failedAttempts: result.failedAttempts } : current);
        throw new Error(result.error ?? "The settings PIN was not accepted.");
      }
      setPinSecurity({ pinConfigured: true, failedAttempts: result.failedAttempts ?? pinSecurity?.failedAttempts ?? [] });
      setPinUnlocked(true);
    } catch (error) { setPinError(error instanceof Error ? error.message : "The settings PIN was not accepted."); }
    finally { setPinBusy(false); }
  };
  const updateSettingsPin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setPinBusy(true); setPinError("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/settings-pin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "set_pin", currentPin: form.get("currentPin"), pin: form.get("newPin"), confirmPin: form.get("confirmPin"), device: "This computer" }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "The settings PIN could not be changed.");
      setPinSecurity((current) => current ? { ...current, pinConfigured: true } : current);
      setChangingPin(false); setPinSuccess("Settings PIN changed.");
    } catch (error) { setPinError(error instanceof Error ? error.message : "The settings PIN could not be changed."); }
    finally { setPinBusy(false); }
  };
  const roleDescriptions: Record<AppRole, string> = {
    Administrator: "Full control of the app, team accounts, checklists, equipment records, and incidents.",
    Director: "The administrator's operational access, including reports and team accounts. Administrator accounts stay protected.",
    Videographer: "Assigned checklists, camera coverage, equipment viewing, and content workflow.",
    "Video Switcher Operator": "Assigned checklists, video switching workflow, and equipment viewing.",
    "Camera Operator": "Assigned checklists, camera coverage, and equipment viewing.",
    "PTZ Camera Operator": "Assigned checklists, PTZ camera coverage, and equipment viewing.",
    "Audio Operator": "Assigned checklists, audio coverage, and equipment checkout and return.",
    "Equipment Manager": "Full equipment inventory, checkout, return, and loan history access.",
    "Video Operator": "Assigned checklists, video operation, and equipment viewing.",
    Photography: "Assigned checklists, photo coverage, and equipment viewing.",
  };
  const canManageWorkspace = hasManagerAccess(context.user.accessRoles, context.user.role);
  const isAdministrator = hasAccessRole(context.user.accessRoles, context.user.role, "Administrator");
  if (!pinUnlocked) return <section className="panel settings-pin-gate"><div className="settings-pin-icon"><ShieldCheck size={23} /></div><span className="eyebrow">PRIVATE ADMINISTRATION</span><h2>{pinSecurity?.pinConfigured ? "Enter your settings PIN" : "Create a settings PIN"}</h2><p>{pinSecurity?.pinConfigured ? "Enter your PIN each time you open Administration." : "Choose a 4–12 digit PIN to protect the settings page."}</p>{pinSecurity?.failedAttempts.length ? <div className="settings-pin-alert"><AlertTriangle size={16} /><span><strong>{pinSecurity.failedAttempts.length} unsuccessful settings attempt{pinSecurity.failedAttempts.length === 1 ? "" : "s"} recorded.</strong>{pinSecurity.failedAttempts.slice(-3).reverse().map((attempt, index) => <small key={`${attempt.createdAt}-${index}`}>{attempt.device} · {formatStamp(attempt.createdAt)}</small>)}</span></div> : null}<form className="settings-pin-form" onSubmit={submitSettingsPin}><label className="form-field"><span>{pinSecurity?.pinConfigured ? "Settings PIN" : "New PIN"}</span><input name="pin" type="password" inputMode="numeric" pattern="[0-9]{4,12}" minLength={4} maxLength={12} required autoComplete="off" /></label>{!pinSecurity?.pinConfigured && <label className="form-field"><span>Confirm PIN</span><input name="confirmPin" type="password" inputMode="numeric" pattern="[0-9]{4,12}" minLength={4} maxLength={12} required autoComplete="off" /></label>}{pinError && <p className="field-error" role="alert">{pinError}</p>}<button className="button button-primary full-button" disabled={pinBusy || !pinSecurity}>{pinBusy ? "Checking…" : pinSecurity?.pinConfigured ? "Unlock settings" : "Save PIN and open settings"}</button></form></section>;
  return <><PageIntro title="Workspace settings" detail="Organization controls and current connection status." />
    {pinSecurity?.failedAttempts.length ? <div className="settings-pin-alert settings-pin-alert-inline"><AlertTriangle size={16} /><span><strong>Unsuccessful settings access was recorded.</strong>{pinSecurity.failedAttempts.slice(-3).reverse().map((attempt, index) => <small key={`${attempt.createdAt}-${index}`}>{attempt.device} · {formatStamp(attempt.createdAt)}</small>)}</span></div> : null}
    {pinSuccess && <div className="settings-pin-success" role="status">{pinSuccess}<button type="button" className="icon-button" onClick={() => setPinSuccess("")} aria-label="Dismiss">×</button></div>}
    <div className="settings-pin-toolbar"><span>Settings are protected with your PIN for this visit.</span><button className="button button-small button-quiet" onClick={() => { setChangingPin((value) => !value); setPinError(""); }}>{changingPin ? "Cancel PIN change" : "Change settings PIN"}</button></div>
    {changingPin && <form className="panel settings-pin-change" onSubmit={updateSettingsPin}><Field label="Current PIN" name="currentPin" type="password" required minLength={4} /><div className="form-grid"><Field label="New PIN" name="newPin" type="password" required minLength={4} /><Field label="Confirm new PIN" name="confirmPin" type="password" required minLength={4} /></div>{pinError && <p className="field-error" role="alert">{pinError}</p>}<button className="button button-primary button-small" disabled={pinBusy}>Save PIN</button></form>}
    <div className="settings-grid"><section className="panel settings-panel"><div className="panel-heading"><div><span className="eyebrow">ORGANIZATION</span><h3>Imam Ali Center</h3></div><span className="settings-logo" aria-label="IAC logo"><BrandMark /></span></div><div className="settings-row"><span>Organization name</span><strong>Imam Ali Center (IAC)</strong></div><div className="settings-row"><span>Logo</span><strong className="settings-logo-label">IAC Logo</strong></div><div className="settings-row"><span>Event timezone</span><strong>{Intl.DateTimeFormat().resolvedOptions().timeZone}</strong></div><div className="settings-row"><span>Application mode</span><StatusPill tone={context.mode === "demo" ? "warning" : "success"}>{context.mode === "demo" ? "Local account storage" : "Supabase + RLS"}</StatusPill></div><div className="settings-note">Event dates use the local timezone. In connected mode, checklist access and database reads are restricted by Supabase policies.</div></section>
      <section className="panel settings-panel"><div className="panel-heading"><div><span className="eyebrow">ACCESS MODEL</span><h3>Role permissions</h3></div><ShieldCheck size={18} /></div><div className="permission-list">{Object.entries(roleDescriptions).map(([role, detail]) => <div className="permission-row" key={role}><span className="role-chip">{role}</span><p>{detail}</p></div>)}</div></section></div>
    {isAdministrator && context.mode === "supabase" && data.roleCatalog && <><div className="section-divider-title"><span>ROLE MANAGEMENT</span><small>Update the choices available across the workspace</small></div><RoleCatalogManager data={data} doAction={doAction} /></>}
    {canManageWorkspace && <><div className="section-divider-title"><span>ADMINISTRATION</span><small>Accounts and access</small></div><TeamPage data={data} user={context.user} context={context} openModal={openModal} doAction={doAction} refreshKey={refreshKey} /></>}
    {canManageWorkspace && <><div className="section-divider-title"><span>Recent audit history</span><small>{data.audit.length} records</small></div>{data.audit.length ? <div className="table-wrap"><table className="data-table"><thead><tr><th>TIME</th><th>USER</th><th>ACTION</th><th>RECORD</th></tr></thead><tbody>{data.audit.slice(0, 20).map((entry) => <tr key={entry.id}><td>{formatStamp(entry.createdAt)}</td><td>{data.profiles.find((item) => item.id === entry.actorId)?.fullName ?? "System user"}</td><td>{entry.action}</td><td>{entry.target}</td></tr>)}</tbody></table></div> : <div className="subtle-empty">Activity is recorded here when changes are made.</div>}</>}
    <div className="sop-notice settings-notice"><Settings2 size={17} /><span>{data.events.length} event records · {data.profiles.length} visible team profiles · {data.assets.length} equipment records. Additional configuration areas are introduced in later releases.</span></div>
  </>;
}

function RoleCatalogManager({ data, doAction }: { data: AppData; doAction: (action: string, payload?: Record<string, unknown>) => Promise<void> }) {
  const productionRoles = data.roleCatalog?.production ?? [];
  const appRoles = data.roleCatalog?.access ?? [];
  const save = (action: string, id?: string) => (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const payload: Record<string, unknown> = {
      name: String(fields.get("name") ?? "").trim(),
      description: String(fields.get("description") ?? "").trim(),
      active: fields.get("active") === "on",
    };
    if (id) payload.id = id;
    if (action === "save_app_access_role") payload.templateRole = String(fields.get("templateRole") ?? "Videographer");
    void doAction(action, payload);
    if (!id) event.currentTarget.reset();
  };
  const productionAssignmentCount = (name: string) => data.profiles.filter((profile) => (profile.jobTitle ?? "").split(/\s*[·,;]\s*/).includes(name)).length;
  return <div className="role-catalog-grid">
    <section className="panel settings-panel role-catalog-panel">
      <div className="panel-heading"><div><span className="eyebrow">TEAM JOBS</span><h3>Production roles</h3></div><Users size={18} /></div>
      <p className="role-catalog-intro">These labels appear when you add or edit a team member. Paused roles stay on existing accounts and event history, but are hidden from new selections.</p>
      <div className="role-catalog-list">{productionRoles.map((role) => <form key={role.id} className="role-definition-form" onSubmit={save("save_production_role", role.id)}>
        <input type="hidden" name="id" value={role.id} />
        <label className="form-field"><span>Role name</span><input name="name" defaultValue={role.name} required maxLength={80} /></label>
        <label className="form-field"><span>Description</span><textarea name="description" defaultValue={role.description} maxLength={600} rows={2} /></label>
        <div className="role-definition-actions"><label className="checkbox-field"><input name="active" type="checkbox" defaultChecked={role.active} /><span>{role.active ? "Available" : "Paused"}</span></label><span className="role-assigned-count">{productionAssignmentCount(role.name)} team member{productionAssignmentCount(role.name) === 1 ? "" : "s"}</span><button className="button button-small button-quiet" type="submit">Save role</button>{role.active && <button className="button button-small button-danger-quiet" type="button" onClick={() => void doAction("save_production_role", { id: role.id, name: role.name, description: role.description, active: false })}>Remove from choices</button>}</div>
      </form>)}</div>
      <form className="role-definition-form role-definition-new" onSubmit={save("save_production_role")}>
        <strong>Add a production role</strong><label className="form-field"><span>Role name</span><input name="name" required maxLength={80} placeholder="e.g. Livestream Producer" /></label>
        <label className="form-field"><span>Description</span><textarea name="description" maxLength={600} rows={2} placeholder="What this team role handles" /></label>
        <label className="checkbox-field"><input name="active" type="checkbox" defaultChecked /><span>Available for new team members</span></label><button className="button button-primary button-small" type="submit"><Plus size={14} />Add production role</button>
      </form>
    </section>
    <section className="panel settings-panel role-catalog-panel">
      <div className="panel-heading"><div><span className="eyebrow">APP ACCESS</span><h3>Custom app roles</h3></div><ShieldCheck size={18} /></div>
      <p className="role-catalog-intro">Create a named app role from a built-in permission preset. Administrator and Director access are protected and cannot be copied.</p>
      <div className="role-catalog-list">{appRoles.map((role) => <form key={role.id} className="role-definition-form" onSubmit={save("save_app_access_role", role.id)}>
        <input type="hidden" name="id" value={role.id} />
        <label className="form-field"><span>Role name</span><input name="name" defaultValue={role.name} required maxLength={80} /></label>
        <label className="form-field"><span>Permission preset</span><select name="templateRole" defaultValue={role.templateRole} disabled={data.profiles.some((profile) => profile.customAccessRoles?.includes(role.id))}>{accessRoles.filter((item) => item !== "Administrator" && item !== "Director").map((item) => <option key={item} value={item}>{item}</option>)}</select>{data.profiles.some((profile) => profile.customAccessRoles?.includes(role.id)) && <small>Reassign its members before changing this preset.</small>}</label>
        <label className="form-field"><span>Description</span><textarea name="description" defaultValue={role.description} maxLength={600} rows={2} /></label>
        <div className="role-definition-actions"><label className="checkbox-field"><input name="active" type="checkbox" defaultChecked={role.active} /><span>{role.active ? "Available" : "Paused"}</span></label><span className="role-assigned-count">{data.profiles.filter((profile) => profile.customAccessRoles?.includes(role.id)).length} account{data.profiles.filter((profile) => profile.customAccessRoles?.includes(role.id)).length === 1 ? "" : "s"}</span><button className="button button-small button-quiet" type="submit">Save role</button>{role.active && <button className="button button-small button-danger-quiet" type="button" onClick={() => void doAction("save_app_access_role", { id: role.id, name: role.name, templateRole: role.templateRole, description: role.description, active: false })}>Remove from choices</button>}</div>
      </form>)}</div>
      <form className="role-definition-form role-definition-new" onSubmit={save("save_app_access_role")}>
        <strong>Add a custom app role</strong><label className="form-field"><span>Role name</span><input name="name" required maxLength={80} placeholder="e.g. Livestream Producer" /></label>
        <label className="form-field"><span>Permission preset</span><select name="templateRole" defaultValue="Videographer">{accessRoles.filter((item) => item !== "Administrator" && item !== "Director").map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
        <label className="form-field"><span>Description</span><textarea name="description" maxLength={600} rows={2} placeholder="What this app role can access" /></label>
        <label className="checkbox-field"><input name="active" type="checkbox" defaultChecked /><span>Available for new team members</span></label><button className="button button-primary button-small" type="submit"><Plus size={14} />Add app role</button>
      </form>
    </section>
  </div>;
}

function Modal({ state, data, user, context, onClose, openModal, onSubmit, run, onDeleteAsset }: { state: Exclude<ModalState, null>; data: AppData; user: Profile; context: SessionContext; onClose: () => void; openModal: (state: ModalState) => void; onSubmit: (action: string) => (event: FormEvent<HTMLFormElement>) => void; run: (action: string, payload?: Record<string, unknown>) => Promise<void>; onDeleteAsset: (assetId: string) => Promise<boolean> }) {
  const member = state.member;
  const event = data.events.find((item) => item.id === state.id);
  const eventCrew = event ? eventAttendanceRoster(data, event.id) : [];
  const eventAttendance = eventCrew.find((person) => person.userId === user.id);
  const eventReportChecklist = event ? data.checklistItems.filter((item) => item.eventId === event.id) : [];
  const eventReportIncidents = event ? data.incidents.filter((item) => item.eventId === event.id) : [];
  const eventReportActivity = event ? (data.eventActivity ?? []).filter((item) => item.eventId === event.id && (!event.startedAt || Date.parse(item.createdAt) >= Date.parse(event.startedAt)) && (!event.endedAt || Date.parse(item.createdAt) <= Date.parse(event.endedAt))).sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : [];
  const asset = data.assets.find((item) => item.id === state.id);
  const assetActiveLoans = data.loans.filter((item) => item.assetId === asset?.id && !item.returnAt);
  const assetAvailableQuantity = asset?.condition === "Good" && ["Available", "Checked out"].includes(asset.status) ? Math.max(0, (asset.quantity ?? 1) - assetActiveLoans.reduce((sum, item) => sum + (item.quantity ?? 1), 0)) : 0;
  const incident = data.incidents.find((item) => item.id === state.id);
  const checklistItem = data.checklistItems.find((item) => item.id === state.id);
  const checklistTemplate = data.checklistTemplates.find((item) => item.id === state.id);
  const equipmentTemplate = data.equipmentTemplates.find((item) => item.id === state.id);
  const checklistEvent = data.events.find((item) => item.id === checklistItem?.eventId);
  const checklistPerson = data.profiles.find((item) => item.id === checklistItem?.userId);
  const sop = data.sops.find((item) => item.id === state.id);
  const calendarProgram = data.calendarPrograms?.find((item) => item.id === state.id);
  const loan = data.loans.find((item) => item.id === state.id);
  const loanAsset = loan && data.assets.find((item) => item.id === loan.assetId);
  const loanBorrower = loan && data.profiles.find((item) => item.id === loan.borrowerId);
  const actorIsAdministrator = hasAccessRole(context.user.accessRoles, context.user.role, "Administrator");
  const title: Record<string, string> = {
    "create-event": "Create an event", "edit-event": "Edit event", "create-asset": "Add equipment asset", "edit-asset": "Edit equipment asset", "checkout-equipment": "Log equipment handoff", "report-incident": "Report an issue", "edit-incident": "Edit incident record", "flag-check": "Report a failed check", "resolve-incident": "Record incident resolution", "complete-own-incident": "Complete incident job", "manage-categories": `Manage ${state.id ?? "record"} categories`, "create-sop": "Create an SOP draft", "edit-sop": `Edit ${sop?.title ?? "SOP"}`, "edit-sop-audience": `Choose who can see ${sop?.title ?? "this SOP"}`, "read-sop": sop?.title ?? "Procedure", "publish-sop": "Publish reviewed procedure", "return-equipment": "Inspect and return equipment", "show-event": event?.title ?? "Event details", "show-asset": asset?.name ?? "Equipment details", "show-calendar-program": calendarProgram?.title ?? "Mini program", "create-calendar-program": "Add calendar-only program", "edit-calendar-program": "Edit calendar-only program",
    profile: "My profile", "create-checklist-item": "Add an item to a member’s checklist", "edit-checklist-item": "Edit checklist item", "delete-checklist-item": "Remove checklist item", "create-checklist-template": "Create checklist template", "edit-checklist-template": `Edit ${checklistTemplate?.name ?? "checklist template"}`, "quick-assign-checklist": `Send ${checklistTemplate?.name ?? "checklist template"}`, "create-equipment-template": "Create equipment template", "edit-equipment-template": `Edit ${equipmentTemplate?.name ?? "equipment template"}`, "quick-assign-equipment": `Assign ${equipmentTemplate?.name ?? "equipment template"}`,
    "invite-member": "Add a team account", "edit-member-roles": "Manage team member app roles", "event-report": "Program full report", "edit-member": `Edit ${member?.fullName ?? "team member"}`, "set-member-password": `Set password for ${member?.fullName ?? "team member"}`, "credential-reveal": "Temporary sign-in details",
  };
  const people = data.profiles.filter((item) => item.active !== false);
  const borrowers = people;
  const eventOptions = data.events.filter((item) => !["Completed", "Cancelled"].includes(item.status));
  const rememberedPersonId = typeof window === "undefined" ? "" : window.localStorage.getItem(`iac-last-checklist-person-${user.id}`) ?? "";
  const rememberedEquipmentPersonId = (() => {
    if (typeof window === "undefined" || !equipmentTemplate) return "";
    try { return window.localStorage.getItem(`iac-last-equipment-person-${user.id}-${equipmentTemplate.id}`) ?? ""; } catch { return ""; }
  })();
  const categoryKind = state.id as keyof NonNullable<AppData["categories"]>;
  const categoryOptions = categoryKind === "checklists" ? phaseOptions(data) : data.categories?.[categoryKind] ?? categoryDefaults[categoryKind] ?? [];
  const fixedChecklistPhases = categoryKind === "checklists";
  const fullScreen = state.type === "read-sop" || state.type === "show-asset" || state.type === "event-report";
  return <div className={`modal-backdrop ${fullScreen ? "modal-backdrop-fullscreen" : ""}`} onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}><section className={`modal-dialog ${fullScreen ? "modal-dialog-fullscreen" : ""}`} role="dialog" aria-modal="true" aria-labelledby="modal-title"><div className="modal-head"><div><span className="eyebrow">IAC MEDIA OPERATIONS</span><h2 id="modal-title">{title[state.type] ?? "Details"}</h2></div><button className="icon-button" onClick={onClose} aria-label="Close dialog"><X size={19} /></button></div>
    {state.type === "profile" && <div className="profile-modal-content"><div className="profile-identity"><ProfileAvatar name={user.fullName} src={user.avatarUrl} className="avatar profile-dialog-avatar" /><span><strong>{user.fullName}</strong><small>{user.role} · {user.email || "Local account"}</small></span></div><form onSubmit={onSubmit("profile_update")} className="modal-form profile-modal-form"><Field label="Username" name="username" required defaultValue={user.username ?? ""} /><ProfilePhotoField name="avatarUrl" personName={user.fullName} initialValue={user.avatarUrl} /><div className="modal-help">You can update your username and profile picture here. Your name and team role are managed by the administrator.</div><ModalActions onClose={onClose} primary="Save profile" /></form><div className="profile-password-heading"><strong>Change password</strong><small>Your current password is never shown to the administrator or stored as readable text.</small></div><form onSubmit={onSubmit("profile_change_password")} className="modal-form profile-modal-form"><Field label="Current password" name="currentPassword" type="password" autoComplete="current-password" required /><div className="form-grid"><Field label="New password" name="newPassword" type="password" autoComplete="new-password" required minLength={4} /><Field label="Confirm new password" name="confirmPassword" type="password" autoComplete="new-password" required minLength={4} /></div><div className="modal-help">Use at least 4 characters. If you do not know your current password, ask the administrator to set a replacement first.</div><ModalActions onClose={onClose} primary="Change password" /></form></div>}
    {state.type === "manage-categories" && <div className="modal-form">{!fixedChecklistPhases && <form onSubmit={onSubmit("add_category")}><input type="hidden" name="categoryType" value={state.id ?? ""} /><Field label="Add a category" name="category" required minLength={2} placeholder="Category name" /><ModalActions onClose={onClose} primary="Add category" /></form>}{fixedChecklistPhases && <div className="modal-help">The five program phases are fixed. Use the arrows to choose their order.</div>}<div className="category-admin-list">{categoryOptions.map((category, index) => <div className="category-admin-row" key={category}><span>{category}</span><div className="category-admin-actions"><button className="icon-button" type="button" title="Move up" aria-label={`Move ${category} up`} disabled={index === 0} onClick={() => void run("reorder_categories", { categoryType: state.id, categories: categoryOptions.map((item, itemIndex) => itemIndex === index ? categoryOptions[index - 1] : itemIndex === index - 1 ? category : item) })}><ChevronDown className="category-move-up" size={14} /></button><button className="icon-button" type="button" title="Move down" aria-label={`Move ${category} down`} disabled={index === categoryOptions.length - 1} onClick={() => void run("reorder_categories", { categoryType: state.id, categories: categoryOptions.map((item, itemIndex) => itemIndex === index ? categoryOptions[index + 1] : itemIndex === index + 1 ? category : item) })}><ChevronDown size={14} /></button>{!fixedChecklistPhases && <form onSubmit={onSubmit("delete_category")}><input type="hidden" name="categoryType" value={state.id ?? ""} /><input type="hidden" name="category" value={category} /><button className="button button-small button-quiet" type="submit" title="Remove category" aria-label={`Remove ${category}`}><Trash2 size={14} />Remove</button></form>}</div></div>)}</div>{!fixedChecklistPhases && <div className="modal-help">Use the arrows to set the order. Removing a category keeps existing records unchanged; it only removes the option for new records.</div>}<div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Done</button></div></div>}
    {state.type === "create-checklist-template" && <form onSubmit={onSubmit("create_checklist_template")} className="modal-form"><div className="form-grid"><Field label="Template name" name="name" required minLength={2} placeholder="e.g. Standard camera setup" /><Field label="Checklist stage" name="category" as="select" options={phaseOptions(data).map((item) => ({ value: item, label: item }))} defaultValue={phaseOptions(data)[0]} /></div><ChecklistTaskListEditor name="tasks" initialItems={[]} /><div className="modal-help">Saving a template does not assign it. Each quick assignment creates separate tasks for one person and one event.</div><ModalActions onClose={onClose} primary="Save template" /></form>}
    {state.type === "edit-checklist-template" && checklistTemplate && <form onSubmit={onSubmit("update_checklist_template")} className="modal-form"><input type="hidden" name="templateId" value={checklistTemplate.id} /><div className="form-grid"><Field label="Template name" name="name" required minLength={2} defaultValue={checklistTemplate.name} /><Field label="Checklist stage" name="category" as="select" options={phaseOptions(data).map((item) => ({ value: item, label: item }))} defaultValue={checklistTemplate.category ?? phaseOptions(data)[0]} /></div><ChecklistTaskListEditor key={checklistTemplate.id} name="tasks" initialItems={checklistTemplate.tasks} /><div className="modal-help">Changes apply to the saved template. Checklists already assigned stay as they were.</div><ModalActions onClose={onClose} primary="Save template changes" /></form>}
    {state.type === "quick-assign-checklist" && checklistTemplate && <form onSubmit={onSubmit("quick_assign_checklist")} className="modal-form"><input type="hidden" name="templateId" value={checklistTemplate.id} /><div className="form-grid"><Field label="Event" name="eventId" as="select" required options={eventOptions.map((item) => ({ value: item.id, label: `${item.title} · ${displayDate(item.date)}` }))} defaultValue={eventOptions[0]?.id} /><Field label="Team member" name="userId" as="select" required options={people.map((item) => ({ value: item.id, label: `${item.fullName} · ${item.jobTitle || item.role}` }))} defaultValue={people.some((item) => item.id === rememberedPersonId) ? rememberedPersonId : people[0]?.id} /></div><ChecklistTaskListEditor key={`assign-${checklistTemplate.id}`} name="tasks" initialItems={checklistTemplate.tasks} /><div className="modal-help">The last team member you assigned a checklist to is selected automatically. You can change the copied tasks without changing the template.</div><ModalActions onClose={onClose} primary="Send checklist" /></form>}
    {state.type === "create-equipment-template" && <form onSubmit={onSubmit("create_equipment_template")} className="modal-form"><Field label="Template name" name="name" required minLength={2} placeholder="e.g. Audio setup kit" /><EquipmentTemplateItemsEditor name="items" assets={data.assets} initialItems={[]} /><div className="modal-help">Templates save the inventory items and quantities. Each quick assign creates separate handoff records for the selected person.</div><ModalActions onClose={onClose} primary="Save template" /></form>}
    {state.type === "edit-equipment-template" && equipmentTemplate && <form onSubmit={onSubmit("update_equipment_template")} className="modal-form"><input type="hidden" name="templateId" value={equipmentTemplate.id} /><Field label="Template name" name="name" required minLength={2} defaultValue={equipmentTemplate.name} /><EquipmentTemplateItemsEditor key={equipmentTemplate.id} name="items" assets={data.assets} initialItems={equipmentTemplate.items} /><div className="modal-help">Edits update the saved template only. Equipment already handed out is unchanged.</div><ModalActions onClose={onClose} primary="Save changes" /></form>}
    {state.type === "quick-assign-equipment" && equipmentTemplate && <form onSubmit={onSubmit("quick_assign_equipment")} className="modal-form"><input type="hidden" name="templateId" value={equipmentTemplate.id} /><Field label="Team member borrowing the equipment" name="borrowerId" as="select" required options={borrowers.map((item) => ({ value: item.id, label: `${item.fullName} · ${item.jobTitle || item.role}` }))} defaultValue={borrowers.some((item) => item.id === rememberedEquipmentPersonId) ? rememberedEquipmentPersonId : borrowers[0]?.id} /><div className="form-grid"><HandoffDateFields /></div><EquipmentTemplateItemsEditor key={`assign-equipment-${equipmentTemplate.id}`} name="items" assets={data.assets} initialItems={equipmentTemplate.items} /><Field label="Handoff notes" name="checkoutNotes" as="textarea" placeholder="Accessories or details given with the equipment" /><div className="modal-help">The last person assigned this template is selected automatically. You can adjust this handoff’s items without changing the saved template. It records the same individual loan history as a regular handoff.</div><ModalActions onClose={onClose} primary="Record handoff" /></form>}
    {state.type === "create-checklist-item" && <form onSubmit={onSubmit("create_checklist_item")} className="modal-form"><div className="form-grid"><Field label="Team member" name="userId" as="select" required options={people.map((item) => ({ value: item.id, label: `${item.fullName} · ${item.jobTitle || item.role}` }))} /><Field label="Event" name="eventId" as="select" required options={eventOptions.map((item) => ({ value: item.id, label: `${item.title} · ${displayDate(item.date)}` }))} /></div><Field label="Program phase" name="programPhase" as="select" required options={phaseOptions(data).map((phase) => ({ value: phase, label: phase }))} defaultValue={normalizeChecklistProgramPhase(eventOptions[0]?.programPhase) ?? phaseOptions(data)[0]} /><Field label="Checklist item" name="label" required minLength={2} placeholder="e.g. Confirm camera feed and framing" /><CheckboxField name="required" label="Required before the event" checked /><div className="modal-help">This checklist item appears only to the selected member and the administrator.</div><ModalActions onClose={onClose} primary="Add checklist item" /></form>}
    {state.type === "edit-checklist-item" && checklistItem && <form onSubmit={onSubmit("update_checklist_item")} className="modal-form"><input type="hidden" name="itemId" value={checklistItem.id} /><div className="context-callout"><ClipboardCheck size={17} /><span><strong>{checklistPerson?.fullName ?? "Team member"}</strong><small>{checklistPerson?.jobTitle ?? checklistPerson?.role ?? "Production role"} · {checklistEvent?.title ?? "Event"}</small></span></div><Field label="Checklist item" name="label" required minLength={2} defaultValue={checklistItem.label} /><Field label="Program phase" name="programPhase" as="select" required options={phaseOptions(data).map((phase) => ({ value: phase, label: phase }))} defaultValue={checklistItem.programPhase ?? phaseOptions(data)[0]} /><CheckboxField name="required" label="Required before the event" checked={checklistItem.required} /><div className="modal-help">Editing the wording or requirement keeps the current completion status. Required incomplete tasks turn urgent when the event moves to a later phase.</div><ModalActions onClose={onClose} primary="Save checklist item" /></form>}
    {state.type === "delete-checklist-item" && checklistItem && <form onSubmit={onSubmit("delete_checklist_item")} className="modal-form"><input type="hidden" name="itemId" value={checklistItem.id} /><div className="context-callout danger-callout"><Trash2 size={17} /><span><strong>{checklistItem.label}</strong><small>{checklistPerson?.fullName ?? "Assigned member"} · {checklistEvent?.title ?? "Event"}</small></span></div><p className="review-copy">This removes the item from the assigned member’s checklist.</p><ModalActions onClose={onClose} primary="Remove checklist item" /></form>}
    {state.type === "edit-member-roles" && member && <form onSubmit={onSubmit("update_member_roles")} className="modal-form"><input type="hidden" name="memberId" value={member.id} /><AccessRoleFields selected={member.accessRoles ?? [member.role]} includeAdministrator={actorIsAdministrator} /><CustomAccessRoleFields roles={data.roleCatalog?.access} selected={member.customAccessRoles} /><div className="modal-help">Changes apply immediately to the account app permissions. Password and sign-in settings are unchanged.</div><ModalActions onClose={onClose} primary="Save app roles" /></form>}
    {state.type === "invite-member" && <form onSubmit={onSubmit("team_invite")} className="modal-form"><label className="form-field"><span>Start with one of the team positions you gave me</span><select name="teamPreset" defaultValue="" onChange={(event) => { const preset = teamInvitePresets.find((item) => item.id === event.currentTarget.value); const form = event.currentTarget.form; if (!preset || !form) return; (form.elements.namedItem("fullName") as HTMLInputElement).value = preset.fullName; (form.elements.namedItem("username") as HTMLInputElement).value = preset.username; for (const input of form.querySelectorAll<HTMLInputElement>(`input[name="productionRoles"]`)) input.checked = preset.productionRoles.includes(input.value); for (const input of form.querySelectorAll<HTMLInputElement>(`input[name="accessRoles"]`)) input.checked = preset.accessRoles.includes(input.value as AppRole); }}><option value="">Choose a person or enter details below</option>{teamInvitePresets.filter((preset) => actorIsAdministrator || preset.id !== "jaafar").map((preset) => <option value={preset.id} key={preset.id}>{preset.fullName} · {preset.productionRoles.join(" · ")}</option>)}</select></label><div className="form-grid"><Field label="Full name" name="fullName" required placeholder="Team member name" /><Field label="Username" name="username" required placeholder="first.last" />{context.mode === "supabase" && <Field label="Sign-in email" name="email" type="email" required placeholder="name@example.org" />}</div><div className="form-grid"><ProductionRoleFields selected={["Videography"]} roles={data.roleCatalog?.production} /><AccessRoleFields selected={["Videographer"]} includeAdministrator={actorIsAdministrator} /><CustomAccessRoleFields roles={data.roleCatalog?.access} /></div><ProfilePhotoField name="avatarUrl" personName="New team member" /><div className="modal-help">{context.mode === "demo" ? "A temporary password is generated and shown once after saving. Share it privately; the admin can reset it any time." : "The person receives a secure password setup email. The administrator can reset their password later."}</div><ModalActions onClose={onClose} primary={context.mode === "demo" ? "Create account" : "Send invitation"} /></form>}
    {state.type === "edit-member" && member && <form onSubmit={onSubmit("team_update_member")} className="modal-form"><input type="hidden" name="memberId" value={member.id} /><div className="form-grid"><Field label="Full name" name="fullName" required defaultValue={member.fullName} /><Field label="Username" name="username" required defaultValue={member.username} />{context.mode === "supabase" && <Field label="Sign-in email" name="email" type="email" required defaultValue={member.email} />}</div><div className="form-grid"><ProductionRoleFields selected={selectedProductionRoles(member.jobTitle)} roles={data.roleCatalog?.production} /><AccessRoleFields selected={member.accessRoles ?? [member.role]} includeAdministrator={actorIsAdministrator} /><CustomAccessRoleFields roles={data.roleCatalog?.access} selected={member.customAccessRoles} /></div><ProfilePhotoField name="avatarUrl" personName={member.fullName} initialValue={member.avatarUrl} /><CheckboxField name="active" label="Account is active" checked={member.active} /><div className="modal-help">Select every production role this person handles. App access permissions remain separate.</div><div className="modal-help">Only administrators can change administrator accounts or grant administrator access. Directors can manage the other team accounts.</div><ModalActions onClose={onClose} primary="Save account" /></form>}
    {state.type === "set-member-password" && member && <form onSubmit={onSubmit("team_set_password")} className="modal-form"><input type="hidden" name="memberId" value={member.id} /><PasswordField label="New password" name="password" autoComplete="new-password" minLength={4} /><PasswordField label="Confirm new password" name="confirmPassword" autoComplete="new-password" minLength={4} /><div className="modal-help">Use at least 4 characters. The password is stored as a secure hash and cannot be viewed later. Share the new password privately; setting it also activates any pending invitation.</div><ModalActions onClose={onClose} primary="Set password" /></form>}
    {state.type === "credential-reveal" && <div className="modal-form credential-reveal"><div className="modal-help">This temporary password is shown only now. Save it and give it to the account owner privately. The administrator can set a replacement any time.</div><label className="form-field"><span>Username</span><input readOnly value={state.username ?? ""} /></label><label className="form-field"><span>Temporary password</span><input readOnly value={state.secret ?? ""} /></label><button type="button" className="button button-primary full-button" onClick={(event) => { void navigator.clipboard.writeText(`Username: ${state.username ?? ""}\nTemporary password: ${state.secret ?? ""}`); event.currentTarget.textContent = "Copied login details"; }}>Copy login details</button><div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Done</button></div></div>}
    {(state.type === "create-event" || state.type === "edit-event") && <form onSubmit={onSubmit(state.type === "create-event" ? "create_event" : "update_event")} className="modal-form">{event && <input type="hidden" name="eventId" value={event.id} />}<div className="form-grid"><Field label="Event title" name="title" required placeholder="e.g. Friday Community Program" defaultValue={event?.title} /><Field label="Category" name="category" as="select" required options={data.categories?.events?.length ? data.categories.events : categoryDefaults.events} defaultValue={event?.category ?? "General"} /><Field label="Date" name="date" type="date" required defaultValue={event?.date} /><Field label="Venue" name="venue" required placeholder="Room or hall" defaultValue={event?.venue ?? "To be confirmed"} /><Field label="Start time" name="startTime" type="time" defaultValue={event?.startTime} /><Field label="End time" name="endTime" type="time" defaultValue={event?.endTime} /><Field label="Setup / arrival time" name="setupTime" type="time" defaultValue={event?.setupTime} /><Field label="Event lead" name="leadId" as="select" options={[{ value: "none", label: "Unassigned" }, ...people.map((item) => ({ value: item.id, label: `${item.fullName} · ${item.jobTitle || item.role}` }))]} defaultValue={event ? event.leadId || "none" : user.id} /></div><CrewAssignmentFields profiles={people} selectedIds={event ? data.assignments.filter((item) => item.eventId === event.id).map((item) => item.userId) : people.map((item) => item.id)} /><Field label="Description" name="description" as="textarea" placeholder="Production overview and event purpose" defaultValue={event?.description} /><div className="checkbox-row"><CheckboxField name="livestream" label="Livestream required" checked={event?.livestream ?? false} /><CheckboxField name="recording" label="Recording required" checked={event?.recording ?? false} /><CheckboxField name="photography" label="Photography required" checked={event?.photography ?? false} /></div>{event && <div className="modal-help">Current coverage: {[event.livestream && "Livestream", event.recording && "Recording", event.photography && "Photography"].filter(Boolean).join(" · ") || "Standard"}. Recheck these options if updating the event.</div>}<Field label="Public event information" name="publicInfo" as="textarea" placeholder="Information appropriate for event attendees" defaultValue={event?.publicInfo} /><Field label="Private production notes" name="privateNotes" as="textarea" placeholder="Internal instructions visible to authorized media staff" defaultValue={event?.privateNotes} /><ModalActions onClose={onClose} primary={event ? "Save event changes" : "Save draft event"} /></form>}
    {state.type === "create-asset" && <form onSubmit={onSubmit("create_asset")} className="modal-form"><div className="form-grid"><Field label="Asset ID" name="assetCode" required placeholder="IAC-BAT-001" /><Field label="Equipment name" name="name" required placeholder="Rechargeable batteries" /><Field label="Category" name="category" as="select" required options={data.categories?.equipment?.length ? data.categories.equipment : categoryDefaults.equipment} /><Field label="Quantity" name="quantity" type="number" required min={1} max={10000} defaultValue="1" /><Field label="Storage location" name="location" placeholder="Media Room · Shelf B" /><Field label="Manufacturer / model" name="model" /><Field label="Serial number (if applicable)" name="serial" /><Field label="Initial condition" name="condition" as="select" options={["Good", "Needs service", "Damaged"]} /></div><Field label="Notes" name="notes" as="textarea" placeholder="Record verified details only" /><div className="modal-help">Enter a single inventory record and the number of matching items you have. You can hand out part of the quantity and track how many remain.</div><ModalActions onClose={onClose} primary="Add to inventory" /></form>}{state.type === "edit-asset" && asset && <form onSubmit={onSubmit("update_asset")} className="modal-form"><input type="hidden" name="assetId" value={asset.id} /><div className="form-grid"><Field label="Asset ID" name="assetCode" required defaultValue={asset.assetCode} /><Field label="Equipment name" name="name" required defaultValue={asset.name} /><Field label="Category" name="category" as="select" required options={[...(data.categories?.equipment?.length ? data.categories.equipment : categoryDefaults.equipment), ...(asset.category && !(data.categories?.equipment ?? categoryDefaults.equipment).includes(asset.category) ? [asset.category] : [])]} defaultValue={asset.category} /><Field label="Quantity" name="quantity" type="number" required min={1} max={10000} defaultValue={String(asset.quantity ?? 1)} /><Field label="Storage location" name="location" defaultValue={asset.location} /><Field label="Manufacturer / model" name="model" defaultValue={asset.model} /><Field label="Serial number (if applicable)" name="serial" defaultValue={asset.serial} /><Field label="Condition" name="condition" as="select" required options={["Good", "Needs service", "Damaged"]} defaultValue={asset.condition} /></div><Field label="Notes" name="notes" as="textarea" defaultValue={asset.notes} /><div className="modal-help">Quantity cannot be reduced below the number of units currently borrowed. The administrator, director, or equipment manager can edit inventory.</div><div className="modal-actions asset-edit-actions"><button type="button" className="button button-quiet danger-text" onClick={async () => { if (!window.confirm(`Delete ${asset.name} (${asset.assetCode}) from the inventory? This cannot be undone.`)) return; if (await onDeleteAsset(asset.id)) onClose(); }}>Delete equipment</button><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button><button type="submit" className="button button-primary">Save equipment changes<ArrowRight size={15} /></button></div></form>}
    {state.type === "show-asset" && asset && <div className="asset-detail-page"><div className="asset-detail-hero">{asset.imageUrl ? <NextImage unoptimized src={asset.imageUrl} alt={asset.name} width={720} height={480} /> : <div className="asset-photo-placeholder"><HardDrive size={48} /><span>No equipment photo yet</span></div>}<div className="asset-detail-title"><span className="asset-code">{asset.assetCode} · {asset.category}</span><h3>{asset.name}</h3><StatusPill tone={asset.status === "Available" ? "success" : ["Under maintenance", "Damaged", "Missing"].includes(asset.status) ? "danger" : "warning"}>{asset.status}</StatusPill></div></div><div className="asset-detail-info"><div><small>LOCATION</small><strong>{asset.location || "Not recorded"}</strong></div><div><small>CONDITION</small><strong>{asset.condition}</strong></div><div><small>QUANTITY</small><strong>{asset.quantity ?? 1}</strong></div><div><small>MODEL</small><strong>{asset.model || "Not recorded"}</strong></div><div><small>SERIAL NUMBER</small><strong>{asset.serial || "Not recorded"}</strong></div><div><small>CURRENT CUSTODIAN</small><strong>{data.profiles.find((person) => person.id === asset.currentCustodianId)?.fullName ?? "Not assigned"}</strong></div><div className="asset-detail-notes"><small>NOTES</small><ExpandableText text={asset.notes || "No additional information has been recorded."} lines={5} /></div></div>{assetActiveLoans.length > 0 && <section className="asset-detail-loans"><h3>Current handoffs</h3>{assetActiveLoans.map((loan) => <p key={loan.id}>{data.profiles.find((person) => person.id === loan.borrowerId)?.fullName ?? "Team member"} · {loan.quantity ?? 1} unit(s) · issued {formatStamp(loan.issuedAt)}{loan.dueDate ? ` · due ${displayDate(loan.dueDate)}` : ""}</p>)}</section>}{data.loans.some((loan) => loan.assetId === asset.id) && <section className="asset-detail-loans"><h3>Borrowing history</h3>{[...data.loans].filter((loan) => loan.assetId === asset.id).sort((a, b) => b.issuedAt.localeCompare(a.issuedAt)).map((loan) => <p key={loan.id}>{data.profiles.find((person) => person.id === loan.borrowerId)?.fullName ?? "Team member"} · {loan.quantity ?? 1} unit(s) · issued {formatStamp(loan.issuedAt)}{loan.returnAt ? ` · returned ${formatStamp(loan.returnAt)}${loan.returnCondition ? ` · ${loan.returnCondition}` : ""}` : " · not returned"}</p>)}</section>}{hasAccessRole(user.accessRoles, user.role, "Administrator") && <AssetPhotoControl asset={asset} run={run} />}<div className="modal-actions asset-detail-actions">{can(user.accessRoles ?? user.role, "manage_equipment") && <button className="button button-quiet" onClick={() => openModal({ type: "edit-asset", id: asset.id })}>Edit equipment information</button>}<button type="button" className="button button-primary" onClick={onClose}>Done</button></div></div>}
    {state.type === "checkout-equipment" && <form onSubmit={onSubmit("issue_equipment")} className="modal-form"><div className="context-callout"><ArrowDownToLine size={17} /><span><strong>{asset?.name ?? "Equipment"}</strong><small>{asset?.assetCode} · {assetAvailableQuantity} of {asset?.quantity ?? 1} available · {asset?.location}</small></span></div><fieldset className="crew-assignment-fieldset checkout-person-picker"><legend>Tap the person borrowing this item</legend><p>The selected name will be recorded on the equipment card and handoff history.</p><div className="checkout-person-grid">{borrowers.map((person) => <label className="checkout-person-option" key={person.id}><input type="radio" name="borrowerId" value={person.id} required /><span><strong>{person.fullName}</strong><small>{person.jobTitle || person.role}</small></span></label>)}</div></fieldset><div className="form-grid"><Field label="Quantity to hand out" name="quantity" type="number" required min={1} max={assetAvailableQuantity} defaultValue="1" /><HandoffDateFields /><span className="condition-note">Condition at handoff: <strong>{asset?.condition ?? "Unknown"}</strong></span></div><Field label="Handoff notes" name="checkoutNotes" as="textarea" placeholder="Accessories or details given with the equipment" /><div className="modal-help">Tap a team member’s name, then record the handoff before giving them the equipment in person.</div><ModalActions onClose={onClose} primary="Record handoff" /></form>}
    {state.type === "report-incident" && <form onSubmit={onSubmit("report_incident")} className="modal-form"><div className="form-grid"><Field label="Event (if applicable)" name="eventId" as="select" options={[{ value: "", label: "Not event-specific" }, ...data.events.map((item) => ({ value: item.id, label: `${item.title} · ${displayDate(item.date)}` }))]} /><Field label="Equipment (if applicable)" name="assetId" as="select" options={[{ value: "", label: "No equipment selected" }, ...data.assets.map((item) => ({ value: item.id, label: `${item.assetCode} · ${item.name}` }))]} /><Field label="Issue category" name="category" as="select" required options={data.categories?.incidents?.length ? data.categories.incidents : categoryDefaults.incidents} /><Field label="Severity" name="severity" as="select" required options={["Low", "Medium", "High", "Critical"]} /></div><Field label="What happened?" name="description" as="textarea" required minLength={1} placeholder="Describe the issue and its impact" /><Field label="Immediate action taken" name="immediateAction" as="textarea" placeholder="Steps taken to keep people or equipment safe" /><IncidentPhotosField /><div className="modal-help">Your report and photos are visible to you and the administrator/director. Equipment managers can report equipment damage.</div><ModalActions onClose={onClose} primary="Submit incident" /></form>}
    {state.type === "flag-check" && <form onSubmit={onSubmit("complete_checklist_item")} className="modal-form"><div className="context-callout danger-callout"><AlertTriangle size={17} /><span><strong>{data.checklistItems.find((item) => item.id === state.id)?.label ?? "Required check"}</strong><small>This will keep the event marked as needing attention.</small></span></div><Field label="Describe the failed check" name="note" as="textarea" required minLength={5} placeholder="What failed and who has been notified?" /><ModalActions onClose={onClose} primary="Report issue" /></form>}
    {state.type === "resolve-incident" && <form onSubmit={onSubmit("resolve_incident")} className="modal-form"><div className="context-callout"><CheckCircle2 size={17} /><span><strong>{incident?.category}</strong><small>{incident?.description}</small></span></div><Field label="Action taken to complete the job" name="resolution" as="textarea" required minLength={1} placeholder="What was repaired, replaced, or followed up?" /><ModalActions onClose={onClose} primary="Record resolution" /></form>}{state.type === "complete-own-incident" && incident && <form onSubmit={onSubmit("complete_own_incident")} className="modal-form"><input type="hidden" name="incidentId" value={incident.id} /><div className="context-callout"><CheckCircle2 size={17} /><span><strong>{incident.category}</strong><small>{incident.description}</small></span></div><Field label="What did you do to fix it?" name="resolution" as="textarea" required minLength={1} placeholder="Describe the repair or action that completed this job" /><IncidentPhotosField initialValue={incident.photos ?? []} /><ModalActions onClose={onClose} primary="Mark job completed" /></form>}{state.type === "edit-incident" && incident && <form onSubmit={onSubmit("update_incident")} className="modal-form"><input type="hidden" name="incidentId" value={incident.id} /><div className="form-grid"><Field label="Event (if applicable)" name="eventId" as="select" options={[{ value: "", label: "Not event-specific" }, ...data.events.map((item) => ({ value: item.id, label: `${item.title} · ${displayDate(item.date)}` }))]} defaultValue={incident.eventId ?? ""} /><Field label="Equipment (if applicable)" name="assetId" as="select" options={[{ value: "", label: "No equipment selected" }, ...data.assets.map((item) => ({ value: item.id, label: `${item.assetCode} · ${item.name}` }))]} defaultValue={incident.assetId ?? ""} /><Field label="Issue category" name="category" as="select" required options={[...(data.categories?.incidents?.length ? data.categories.incidents : categoryDefaults.incidents), ...(incident.category && !(data.categories?.incidents ?? categoryDefaults.incidents).includes(incident.category) ? [incident.category] : [])]} defaultValue={incident.category} /><Field label="Severity" name="severity" as="select" required options={["Low", "Medium", "High", "Critical"]} defaultValue={incident.severity} /><Field label="Status" name="status" as="select" required options={["Open", "Acknowledged", "In progress", "Resolved", "Closed"]} defaultValue={incident.status} /></div><Field label="What happened?" name="description" as="textarea" required minLength={1} defaultValue={incident.description} /><Field label="Immediate action taken" name="immediateAction" as="textarea" defaultValue={incident.immediateAction ?? ""} /><IncidentPhotosField initialValue={incident.photos ?? []} /><Field label="Resolution notes" name="resolution" as="textarea" defaultValue={incident.resolution ?? ""} /><div className="modal-help">You can edit this record even after it has been resolved or closed.</div><ModalActions onClose={onClose} primary="Save incident changes" /></form>}
    {state.type === "create-sop" && <form onSubmit={onSubmit("create_sop")} className="modal-form"><Field label="Procedure title" name="title" required placeholder="e.g. Wireless microphone check" /><Field label="Category" name="category" as="select" options={data.categories?.sops?.length ? data.categories.sops : categoryDefaults.sops} /><Field label="Purpose and scope" name="summary" as="textarea" required minLength={10} placeholder="Explain when to use this procedure and which roles it covers" /><SopDocumentEditor name="contentBlocks" initialBlocks={[]} /><label className="checkbox-field"><input type="checkbox" name="availableToAll" defaultChecked /><span>Available to all team members</span></label><fieldset className="crew-assignment-fieldset"><legend>Assign to specific team members</legend><p>When unselected, this SOP appears only to assigned members unless “Available to all” is checked.</p><div className="crew-assignment-grid">{people.map((person) => <label className="checkbox-field crew-assignment-option" key={person.id}><input type="checkbox" name="assignedUserIds" value={person.id} /><span><strong>{person.fullName}</strong><small>{person.jobTitle || person.role}</small></span></label>)}</div></fieldset><div className="modal-help">New SOPs are saved as drafts. A technical lead must verify IAC-specific details before publication.</div><ModalActions onClose={onClose} primary="Save SOP draft" /></form>}
    {state.type === "edit-sop" && sop && <form onSubmit={onSubmit("update_sop_content")} className="modal-form"><input type="hidden" name="sopId" value={sop.id} /><Field label="Procedure title" name="title" required defaultValue={sop.title} /><Field label="Category" name="category" as="select" options={data.categories?.sops?.length ? data.categories.sops : categoryDefaults.sops} defaultValue={sop.category} /><Field label="Purpose and scope" name="summary" as="textarea" required minLength={10} defaultValue={sop.summary} /><SopDocumentEditor name="contentBlocks" initialBlocks={sop.contentBlocks?.length ? sop.contentBlocks : sop.steps.map((text) => ({ type: "body" as const, text }))} /><label className="checkbox-field"><input type="checkbox" name="availableToAll" defaultChecked={sop.availableToAll !== false} /><span>Available to all team members</span></label><fieldset className="crew-assignment-fieldset"><legend>Assign to specific team members</legend><div className="crew-assignment-grid">{people.map((person) => <label className="checkbox-field crew-assignment-option" key={person.id}><input type="checkbox" name="assignedUserIds" value={person.id} defaultChecked={sop.assignedUserIds?.includes(person.id) ?? false} /><span><strong>{person.fullName}</strong><small>{person.jobTitle || person.role}</small></span></label>)}</div></fieldset><div className="modal-help">Saving edits creates a new draft version. A technical lead must review it before it can be published again.</div><ModalActions onClose={onClose} primary="Save SOP changes" /></form>}
    {state.type === "edit-sop-audience" && sop && <form onSubmit={onSubmit("update_sop_audience")} className="modal-form"><input type="hidden" name="sopId" value={sop.id} /><label className="checkbox-field"><input type="checkbox" name="availableToAll" defaultChecked={sop.availableToAll !== false} /><span>Show this SOP to every crew member</span></label><fieldset className="crew-assignment-fieldset"><legend>Show to selected team members</legend><p>When “Show to every crew member” is off, only selected members can see it.</p><div className="crew-assignment-grid">{people.map((person) => <label className="checkbox-field crew-assignment-option" key={person.id}><input type="checkbox" name="assignedUserIds" value={person.id} defaultChecked={sop.assignedUserIds?.includes(person.id) ?? false} /><span><strong>{person.fullName}</strong><small>{person.jobTitle || person.role}</small></span></label>)}</div></fieldset><ModalActions onClose={onClose} primary="Save SOP visibility" /></form>}
    {state.type === "publish-sop" && <form onSubmit={onSubmit("publish_sop")} className="modal-form"><div className="context-callout"><BookOpen size={17} /><span><strong>{sop?.title}</strong><small>Version {sop?.version} · {sop?.category}</small></span></div><p className="review-copy">Confirm that an authorized IAC technical lead reviewed the procedure and that all equipment-specific details are accurate.</p><CheckboxField name="reviewConfirmed" label="Technical lead review is complete and details are verified" required /><ModalActions onClose={onClose} primary="Publish procedure" /></form>}
    {state.type === "return-equipment" && <form onSubmit={onSubmit("return_equipment")} className="modal-form"><div className="context-callout"><ArrowDownToLine size={17} /><span><strong>Inspect before completing return</strong><small>{loanAsset?.name ?? "Equipment"} · {loan?.quantity ?? 1} unit{(loan?.quantity ?? 1) === 1 ? "" : "s"} · borrowed by {loanBorrower?.fullName ?? "team member"}</small></span></div><Field label="Return condition" name="condition" as="select" required options={["Good", "Needs service", "Damaged"]} /><Field label="Inspection notes" name="notes" as="textarea" placeholder="Record visible damage, missing accessories, or maintenance needs" /><div className="modal-help">Recording the return closes this person’s loan and updates the equipment’s availability.</div><ModalActions onClose={onClose} primary="Record return" /></form>}
    {state.type === "read-sop" && sop && <div className="sop-detail"><div className="sop-detail-meta"><StatusPill tone={sop.status === "Published" ? "success" : "warning"}>{sop.status}</StatusPill><span>{sop.category} · version {sop.version}</span>{sop.reviewRequired && <span className="danger-text">Requires IAC technical review</span>}</div><ExpandableText text={sop.summary} lines={4} className="sop-purpose" /><SopDocumentView sop={sop} />{sop.reviewRequired && <div className="sop-review-warning"><AlertTriangle size={16} />This procedure has not been reviewed by an IAC technical lead.</div>}<SopPhotoControl sop={sop} user={user} run={run} /><div className="sop-detail-actions">{can(user.accessRoles ?? user.role, "manage_sops") && <><button className="button button-quiet" onClick={() => openModal({ type: "edit-sop", id: sop.id })}><Pencil size={14} />Edit SOP</button><button className="button button-quiet danger-text" onClick={() => { if (window.confirm(`Delete “${sop.title}”? This cannot be undone.`)) { void run("delete_sop", { sopId: sop.id }); onClose(); } }}><Trash2 size={14} />Delete SOP</button></>}{sop.status === "Draft" && can(user.accessRoles ?? user.role, "manage_sops") && <button className="button button-primary" onClick={() => openModal({ type: "publish-sop", id: sop.id })}>Review & publish</button>}</div></div>}
    {state.type === "create-calendar-program" && <form onSubmit={onSubmit("create_calendar_program")} className="modal-form"><Field label="Program name" name="title" required placeholder="e.g. Du’a Tawassul" /><Field label="Weekly day" name="weekday" as="select" required defaultValue="2" options={weekdayNames.map((name, index) => ({ value: String(index), label: name }))} /><div className="form-grid"><Field label="Start time (optional)" name="startTime" type="time" /><Field label="End time (optional)" name="endTime" type="time" /></div><Field label="Location (optional)" name="venue" placeholder="Room or hall" /><Field label="Notes (optional)" name="description" as="textarea" placeholder="Speaker or other schedule detail" /><input type="hidden" name="timeZone" value="America/New_York" /><div className="modal-help">This repeats on the selected weekday and appears only in Calendar. It does not create an attendance event or appear in List.</div><ModalActions onClose={onClose} primary="Add to calendar" /></form>}
    {state.type === "edit-calendar-program" && calendarProgram && <form onSubmit={onSubmit("update_calendar_program")} className="modal-form"><input type="hidden" name="calendarProgramId" value={calendarProgram.id} /><Field label="Program name" name="title" required defaultValue={calendarProgram.title} /><Field label="Weekly day" name="weekday" as="select" required defaultValue={String(calendarProgram.weekday)} options={weekdayNames.map((name, index) => ({ value: String(index), label: name }))} /><div className="form-grid"><Field label="Start time (optional)" name="startTime" type="time" defaultValue={calendarProgram.startTime} /><Field label="End time (optional)" name="endTime" type="time" defaultValue={calendarProgram.endTime} /></div><Field label="Location (optional)" name="venue" defaultValue={calendarProgram.venue} /><Field label="Notes (optional)" name="description" as="textarea" defaultValue={calendarProgram.description} /><input type="hidden" name="timeZone" value={calendarProgram.timeZone || "America/New_York"} /><ModalActions onClose={onClose} primary="Save schedule" /></form>}
    {state.type === "show-calendar-program" && calendarProgram && <div className="calendar-program-detail"><span className="calendar-kind-label mini-label">MINI PROGRAM · SCHEDULE ONLY</span><h3>{calendarProgram.title}</h3><p>{state.date ? displayDate(state.date) : weekdayNames[calendarProgram.weekday]} · every {weekdayNames[calendarProgram.weekday]}{calendarProgram.startTime ? ` · ${displayTime(calendarProgram.startTime)}${calendarProgram.endTime ? `–${displayTime(calendarProgram.endTime)}` : ""}` : " · time to be confirmed"}</p>{calendarProgram.venue && <p><strong>Location:</strong> {calendarProgram.venue}</p>}{calendarProgram.description && <ExpandableText text={calendarProgram.description} lines={4} />}<div className="modal-help">This calendar entry is informational. It does not ask crew to attend and does not appear in the event list.</div>{can(user.accessRoles ?? user.role, "manage_events") && <div className="modal-actions"><button className="button button-quiet" onClick={() => openModal({ type: "edit-calendar-program", id: calendarProgram.id })}>Edit schedule</button><button className="button button-quiet danger-text" onClick={() => { if (window.confirm(`Remove “${calendarProgram.title}” from the weekly calendar?`)) { void run("delete_calendar_program", { calendarProgramId: calendarProgram.id }); onClose(); } }}>Delete</button><button type="button" className="button button-quiet" onClick={onClose}>Close</button></div>}</div>}
    {state.type === "show-event" && event && <div className="event-modal-content"><div className="event-modal-date"><CalendarDays size={16} />{displayDate(event.date)} · {displayTime(event.startTime)}–{displayTime(event.endTime)}</div><div className="event-phase-modal"><span><small>CURRENT PROGRAM PHASE</small><strong><Clock3 size={14} />{event.programPhase ?? phaseOptions(data)[0]}</strong></span>{can(user.accessRoles ?? user.role, "manage_events") && <div className="program-phase-picker-field modal-program-phase-picker"><span>Change phase</span><ProgramPhaseButtons data={data} event={event} onSelect={(phase) => void run("set_event_program_phase", { eventId: event.id, programPhase: phase })} /><small>Required incomplete tasks from earlier phases are marked urgent.</small></div>}</div><div className="event-details-grid"><span><small>VENUE</small><strong>{event.venue}</strong></span><span><small>SETUP / ARRIVAL</small><strong>{displayTime(event.setupTime)}</strong></span><span><small>CATEGORY</small><strong>{event.category}</strong></span></div><div className="event-modal-crew"><small>CREW ATTENDANCE · {eventCrew.filter((assignment) => assignment.response === "Accepted").length} attending · {eventCrew.filter((assignment) => assignment.response === "Declined").length} not attending · {eventCrew.filter((assignment) => assignment.response === "Pending").length} awaiting</small>{eventCrew.length ? <div className="event-crew-list">{eventCrew.map((assignment) => { const person = data.profiles.find((item) => item.id === assignment.userId); return <div className="event-crew-line" key={assignment.id}><span>{person?.fullName ?? assignment.roleName}<small>{assignment.roleName}</small></span><StatusPill tone={assignment.response === "Accepted" ? "success" : assignment.response === "Declined" ? "danger" : "warning"}>{assignment.response === "Accepted" ? "Attending" : assignment.response === "Declined" ? "Not attending" : "No response"}</StatusPill></div>; })}</div> : <div className="subtle-empty">No crew assigned.</div>}</div><ExpandableText text={event.description || "No description has been added."} lines={5} />{event.publicInfo && <div className="public-note">{event.publicInfo}</div>}{event.privateNotes && isStaff(user.role) && <div className="private-note"><ShieldCheck size={15} /><span><small>INTERNAL NOTE</small>{event.privateNotes}</span></div>}{event.status === "Published" && eventAttendance && <div className="rsvp-actions"><span>{eventAttendance.response === "Accepted" ? "You’re attending" : eventAttendance.response === "Declined" ? "You can’t attend" : "Can you attend?"}</span><button className="button button-small button-primary" onClick={() => void run("set_event_response", { eventId: event.id, response: "Accepted" })}>I can attend</button><button className="button button-small button-quiet" onClick={() => void run("set_event_response", { eventId: event.id, response: "Declined" })}>I can’t attend</button></div>}</div>}
    {state.type === "event-report" && event && hasManagerAccess(user.accessRoles, user.role) && <div className="event-report-content"><div className="event-report-top"><div><div className="event-modal-date"><CalendarDays size={16} />{displayDate(event.date)} · {event.venue}</div><p>{event.startedAt ? `Started ${formatStamp(event.startedAt)}` : "Program has not started"}{event.endedAt ? ` · Ended ${formatStamp(event.endedAt)}` : event.startedAt ? " · In progress" : ""}</p></div><button type="button" className="button button-small button-quiet" onClick={() => window.print()}><FileText size={14} />Print report</button></div><div className="event-report-metrics"><div><strong>{eventCrew.filter((person) => person.response === "Accepted").length}</strong><span>Attending</span></div><div><strong>{eventReportChecklist.filter((item) => item.status === "Complete").length}/{eventReportChecklist.length}</strong><span>Checklist complete</span></div><div><strong>{eventReportIncidents.length}</strong><span>Incident reports</span></div><div><strong>{eventReportActivity.length}</strong><span>Activity records</span></div></div><section className="event-report-section"><h3>Crew attendance</h3>{eventCrew.length ? <div className="event-crew-list">{eventCrew.map((person) => <div className="event-crew-line" key={person.id}><span>{data.profiles.find((profile) => profile.id === person.userId)?.fullName ?? person.roleName}<small>{person.roleName}</small></span><StatusPill tone={person.response === "Accepted" ? "success" : person.response === "Declined" ? "danger" : "warning"}>{person.response === "Accepted" ? "Attending" : person.response === "Declined" ? "Not attending" : "No response"}</StatusPill></div>)}</div> : <p>No attendance responses were recorded.</p>}</section><section className="event-report-section"><h3>Checklist progress</h3>{eventReportChecklist.length ? <div className="event-report-list">{eventReportChecklist.map((item) => <div key={item.id}><span>{item.label}<small>{data.profiles.find((person) => person.id === item.userId)?.fullName ?? "Unassigned"}</small></span><StatusPill tone={item.status === "Complete" ? "success" : item.status === "Needs attention" ? "danger" : "warning"}>{item.status}</StatusPill></div>)}</div> : <p>No checklist tasks are linked to this event.</p>}</section><section className="event-report-section"><h3>Incident reports</h3>{eventReportIncidents.length ? <div className="event-report-list">{eventReportIncidents.map((item) => <div key={item.id}><span>{item.category}: {item.description}<small>{item.severity} · {data.profiles.find((person) => person.id === item.reportedBy)?.fullName ?? "Team member"}</small></span><StatusPill tone={item.status === "Resolved" || item.status === "Closed" ? "success" : item.severity === "Critical" || item.severity === "High" ? "danger" : "warning"}>{item.status}</StatusPill></div>)}</div> : <p>No incident reports were linked to this event.</p>}</section><section className="event-report-section"><h3>Activity from program start{event.endedAt ? " to end" : " to now"}</h3>{eventReportActivity.length ? <ol className="event-report-timeline">{eventReportActivity.map((activity) => { const detail = Object.entries(activity.details).map(([key, value]) => { const personId = ["user_id", "custodian_id"].includes(key) && typeof value === "string" ? value : ""; const person = personId ? data.profiles.find((profile) => profile.id === personId) : undefined; return `${key.replaceAll("_", " ")}: ${person?.fullName ?? String(value)}`; }).join(" · "); return <li key={activity.id}><time>{formatStamp(activity.createdAt)}</time><div><strong>{activity.action}</strong>{detail && <small>{detail}</small>}</div></li>; })}</ol> : <p>No program activity has been captured yet.</p>}</section><div className="modal-actions"><button type="button" className="button button-primary" onClick={onClose}>Done</button></div></div>}
  </section></div>;
}

function CrewAssignmentFields({ profiles, selectedIds }: { profiles: Profile[]; selectedIds: string[] }) {
  return <fieldset className="crew-assignment-fieldset"><legend>Who should be here?</legend><p>Every active crew member starts selected. Adjust the event crew as needed.</p><div className="crew-assignment-grid">{profiles.map((person) => <label className="checkbox-field crew-assignment-option" key={person.id}><input type="checkbox" name="assignedUserIds" value={person.id} defaultChecked={selectedIds.includes(person.id)} /><span><strong>{person.fullName}</strong><small>{person.jobTitle || person.role}</small></span></label>)}</div></fieldset>;
}

function ChecklistTaskListEditor({ name, initialItems }: { name: string; initialItems: ChecklistTemplateTask[] }) {
  const [tasks, setTasks] = useState<ChecklistTemplateTask[]>(() => initialItems.map((task) => ({ ...task })));
  const updateTask = (taskId: string, updates: Partial<ChecklistTemplateTask>) => setTasks((current) => current.map((task) => task.id === taskId ? { ...task, ...updates } : task));
  return <section className="checklist-task-editor"><div className="checklist-task-editor-heading"><strong>Tasks</strong><small>Add the steps in the order the crew should complete them.</small></div>{tasks.length ? <div className="checklist-task-editor-list">{tasks.map((task, index) => <div className="checklist-task-editor-row" key={task.id}><label className="form-field"><span>Task {index + 1}</span><input value={task.label} onChange={(event) => updateTask(task.id, { label: event.currentTarget.value })} placeholder="Describe one checklist task" /></label><label className="checkbox-field"><input type="checkbox" checked={task.required} onChange={(event) => updateTask(task.id, { required: event.currentTarget.checked })} /><span>Required</span></label><button type="button" className="icon-button" aria-label={`Remove task ${index + 1}`} title="Remove task" onClick={() => setTasks((current) => current.filter((item) => item.id !== task.id))}><Trash2 size={14} /></button></div>)}</div> : <div className="subtle-empty">Add at least one task to save this template.</div>}<button type="button" className="button button-small button-quiet checklist-add-task" onClick={() => setTasks((current) => [...current, { id: crypto.randomUUID(), label: "", required: true }])}><Plus size={14} />Add task</button><input type="hidden" name={name} value={JSON.stringify(tasks)} /></section>;
}

function escapeEditorText(value: string) { return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;"); }
function sopBlockSize(block: SopContentBlock) { return block.fontSize ?? (block.type === "title" ? 30 : block.type === "heading" ? 24 : block.type === "subheading" ? 19 : 16); }
function sopEditorHtml(blocks: SopContentBlock[]) {
  return blocks.map((block) => block.type === "image"
    ? `<img data-sop-path="${escapeEditorText(block.path ?? "")}" alt="${escapeEditorText(block.alt ?? "")}" src="${escapeEditorText(block.url ?? block.path ?? "")}">`
    : `<p data-sop-type="${block.type}" style="font-size:${sopBlockSize(block)}px">${escapeEditorText(block.text ?? "")}</p>`).join("");
}
function parseSopEditor(root: HTMLDivElement): SopContentBlock[] {
  const blocks: SopContentBlock[] = [];
  for (const node of Array.from(root.childNodes)) {
    const infoElement = node instanceof HTMLElement ? node : null;
    const tag = infoElement?.tagName.toLowerCase();
    const typeValue = infoElement?.dataset.sopType ?? (tag === "h1" ? "title" : tag === "h2" ? "heading" : tag === "h3" ? "subheading" : "body");
    const type = (["title", "heading", "subheading"].includes(typeValue) ? typeValue : "body") as "title" | "heading" | "subheading" | "body";
    const fontSize = Math.min(48, Math.max(10, Number.parseInt(infoElement?.style.fontSize ?? "", 10) || (type === "title" ? 30 : type === "heading" ? 24 : type === "subheading" ? 19 : 16)));
    let text = "";
    const flushText = () => {
      const content = text.replace(/\u00a0/g, " ").trim();
      if (content) blocks.push({ type, text: content, fontSize });
      text = "";
    };
    const visit = (current: Node) => {
      if (current instanceof HTMLImageElement) {
        flushText();
        const path = current.dataset.sopPath;
        if (path) blocks.push({ type: "image", path, alt: current.alt });
        return;
      }
      if (current.nodeType === Node.TEXT_NODE) { text += current.textContent ?? ""; return; }
      if (current instanceof HTMLBRElement) { text += "\n"; return; }
      current.childNodes.forEach(visit);
    };
    visit(node);
    flushText();
  }
  return blocks.slice(0, 160);
}

function SopDocumentEditor({ name, initialBlocks }: { name: string; initialBlocks: SopContentBlock[] }) {
  const editorRef = useRef<HTMLDivElement>(null);
  const editorInitialized = useRef(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const savedRange = useRef<Range | null>(null);
  const [blocks, setBlocks] = useState(initialBlocks);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const sync = () => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.querySelectorAll("img:not([data-sop-path])").forEach((image) => image.remove());
    setBlocks(parseSopEditor(editor));
  };
  const saveSelection = () => {
    const editor = editorRef.current;
    const selection = window.getSelection();
    if (editor && selection?.rangeCount && editor.contains(selection.anchorNode)) savedRange.current = selection.getRangeAt(0).cloneRange();
  };
  const applyBlockFormat = (type: "title" | "heading" | "subheading" | "body") => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    const selection = window.getSelection();
    if (savedRange.current && editor.contains(savedRange.current.startContainer)) {
      selection?.removeAllRanges();
      selection?.addRange(savedRange.current);
    }
    const anchor = selection?.anchorNode;
    const element = anchor instanceof Element ? anchor : anchor?.parentElement;
    const block = element?.closest("p,div,h1,h2,h3,blockquote") as HTMLElement | null;
    if (!block || !editor.contains(block)) return;
    block.dataset.sopType = type;
    if (!block.style.fontSize) block.style.fontSize = `${type === "title" ? 30 : type === "heading" ? 24 : type === "subheading" ? 19 : 16}px`;
    savedRange.current = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
    sync();
  };
  const applyFontSize = (size: number) => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    const selection = window.getSelection();
    if (savedRange.current && editor.contains(savedRange.current.startContainer)) {
      selection?.removeAllRanges();
      selection?.addRange(savedRange.current);
    }
    const anchor = selection?.anchorNode;
    const element = anchor instanceof Element ? anchor : anchor?.parentElement;
    const block = element?.closest("p,div,h1,h2,h3,blockquote") as HTMLElement | null;
    if (!block || !editor.contains(block)) return;
    block.style.fontSize = `${Math.min(48, Math.max(10, size))}px`;
    savedRange.current = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
    sync();
  };
  const addImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setUploading(true); setError("");
    try {
      const normalizedFile = await normalizeBrowserImage(file);
      if (!normalizedFile.type.startsWith("image/")) throw new Error("Choose an image for this SOP.");
      const form = new FormData(); form.append("kind", "sop"); form.append("file", normalizedFile);
      const response = await fetch("/api/media", { method: "POST", body: form });
      const result = await response.json() as { path?: string; url?: string; name?: string; error?: string };
      if (!response.ok || !result.path) throw new Error(result.error ?? "The image could not be uploaded.");
      const editor = editorRef.current;
      if (!editor) return;
      editor.focus();
      const selection = window.getSelection();
      if (savedRange.current && editor.contains(savedRange.current.startContainer)) {
        selection?.removeAllRanges(); selection?.addRange(savedRange.current);
      }
      const image = document.createElement("img");
      image.dataset.sopPath = result.path;
      image.alt = normalizedFile.name;
      image.src = result.url ?? result.path;
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
      if (range && editor.contains(range.startContainer)) {
        range.deleteContents(); range.insertNode(image);
        const lineBreak = document.createElement("br"); image.after(lineBreak);
        range.setStartAfter(lineBreak); range.collapse(true); selection?.removeAllRanges(); selection?.addRange(range);
        savedRange.current = range.cloneRange();
      } else editor.append(image, document.createElement("br"));
      sync();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "The image could not be added."); }
    finally { setUploading(false); }
  };
  return <section className="sop-document-editor"><div className="checklist-task-editor-heading"><strong>Instructions</strong><small>Write everything in one page. Select a line to style it, or insert a photo between instructions.</small></div><div className="sop-editor-toolbar"><label><span>Text style</span><select defaultValue="body" onMouseDown={saveSelection} onChange={(event) => applyBlockFormat(event.currentTarget.value as "title" | "heading" | "subheading" | "body")}><option value="title">Title</option><option value="heading">Heading</option><option value="subheading">Subheading</option><option value="body">Body</option></select></label><label><span>Text size</span><select defaultValue="16" onMouseDown={saveSelection} onChange={(event) => applyFontSize(Number(event.currentTarget.value))}>{[12, 14, 16, 18, 22, 28, 32, 40, 48].map((size) => <option key={size} value={size}>{size} px</option>)}</select></label><button type="button" className="button button-small button-quiet" disabled={uploading} onMouseDown={saveSelection} onClick={() => imageInputRef.current?.click()}><Plus size={14} />{uploading ? "Adding image…" : "Add image"}</button><input ref={imageInputRef} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif,image/avif" onChange={(event) => void addImage(event)} /></div><div ref={(node) => { editorRef.current = node; if (node && !editorInitialized.current) { node.innerHTML = sopEditorHtml(initialBlocks); editorInitialized.current = true; } }} className="sop-document-editable" contentEditable suppressContentEditableWarning role="textbox" aria-label="SOP instructions" aria-multiline="true" data-placeholder="Write the procedure here…" onInput={sync} onKeyUp={saveSelection} onMouseUp={saveSelection} onBlur={sync} /><input type="hidden" name={name} value={JSON.stringify(blocks)} />{error && <small role="alert" className="field-error">{error}</small>}</section>;
}

function SopDocumentView({ sop }: { sop: AppData["sops"][number] }) {
  const blocks = sop.contentBlocks ?? [];
  if (!blocks.length) return <ol className="sop-legacy-steps">{sop.steps.map((step, index) => <li key={`${sop.id}-${index}`}><span>{String(index + 1).padStart(2, "0")}</span><p>{step}</p></li>)}</ol>;
  return <div className="sop-document-view">{blocks.map((block, index) => block.type === "image"
    ? <figure key={`${sop.id}-image-${index}`}><NextImage unoptimized src={block.url ?? block.path ?? ""} alt={block.alt || `${sop.title} instruction image`} width={1000} height={720} /></figure>
    : <p key={`${sop.id}-text-${index}`} className={`sop-document-${block.type}`} style={{ fontSize: `${sopBlockSize(block)}px` }}>{block.text}</p>)}</div>;
}

function SopPhotoControl({ sop, user, run }: { sop: AppData["sops"][number]; user: Profile; run: (action: string, payload?: Record<string, unknown>) => Promise<void> }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const canManage = can(user.accessRoles ?? user.role, "manage_sops");
  const photos = sop.photos ?? [];
  const addPhotos = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (photos.length + files.length > 8) { setMessage("Add up to eight photos to each SOP."); return; }
    setBusy(true); setMessage("");
    try {
      const uploaded: string[] = [];
      for (const file of files) {
        if (!file.type.startsWith("image/") || file.size > 15 * 1024 * 1024) throw new Error("Choose image files smaller than 15 MB each.");
        const normalizedFile = await normalizeBrowserImage(file);
        if (!normalizedFile.type.startsWith("image/")) throw new Error("Choose a photo. Videos and documents cannot be used as SOP images.");
        const form = new FormData(); form.append("kind", "sop"); form.append("file", normalizedFile);
        const response = await fetch("/api/media", { method: "POST", body: form });
        const result = await response.json() as { path?: string; error?: string };
        if (!response.ok || !result.path) throw new Error(result.error ?? `Could not upload ${file.name}.`);
        uploaded.push(result.path);
      }
      await run("set_sop_photos", { sopId: sop.id, photos: [...photos.map((photo) => photo.path), ...uploaded] });
      setMessage("");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not add SOP photos."); }
    finally { setBusy(false); }
  };
  const removePhoto = (path: string) => {
    setBusy(true);
    void run("set_sop_photos", { sopId: sop.id, photos: photos.filter((photo) => photo.path !== path) })
      .then(() => setMessage(""))
      .finally(() => setBusy(false));
  };
  return <section className="sop-photo-section"><div className="sop-photo-heading"><div><strong>Reference photos</strong><small>{photos.length} of 8 · visible to the crew who can view this SOP</small></div></div>{photos.length > 0 && <div className="sop-photo-gallery">{photos.map((photo, index) => <figure key={`${sop.id}-${photo.path}`}><a href={photo.url} target="_blank" rel="noreferrer"><NextImage unoptimized src={photo.url} alt={`${sop.title} reference ${index + 1}`} width={480} height={320} /></a>{canManage && <button type="button" disabled={busy} className="button button-small button-quiet danger-text" onClick={() => removePhoto(photo.path)}>Remove photo</button>}</figure>)}</div>}{canManage && <div className="sop-photo-controls"><input ref={inputRef} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple onChange={(event) => void addPhotos(event)} /><button type="button" className="button button-small button-quiet" disabled={busy || photos.length >= 8} onClick={() => inputRef.current?.click()}><Plus size={14} />{busy ? "Saving…" : "Add photos"}</button><small>JPEG, PNG, WebP, or GIF · up to 15 MB each</small></div>}{message && <small role="status" className="sop-photo-message">{message}</small>}</section>;
}

function AssetPhotoControl({ asset, run }: { asset: AppData["assets"][number]; run: (action: string, payload?: Record<string, unknown>) => Promise<void> }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const choosePhoto = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setBusy(true); setMessage("");
    try {
      const normalizedFile = await normalizeBrowserImage(file);
      if (!normalizedFile.type.startsWith("image/")) throw new Error("Choose a photo for this equipment item.");
      const form = new FormData(); form.append("kind", "asset"); form.append("file", normalizedFile);
      const response = await fetch("/api/media", { method: "POST", body: form });
      const result = await response.json() as { path?: string; error?: string };
      if (!response.ok || !result.path) throw new Error(result.error || "Photo upload failed.");
      await run("set_asset_image", { assetId: asset.id, imagePath: result.path });
      setMessage("Photo saved.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Photo upload failed."); }
    finally { setBusy(false); }
  };
  return <section className="asset-photo-controls"><div><strong>Equipment photo</strong><small>Only administrators can change this image.</small></div><input ref={inputRef} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => void choosePhoto(event)} /><button type="button" className="button button-small button-quiet" disabled={busy} onClick={() => inputRef.current?.click()}>{busy ? "Saving…" : asset.imageUrl ? "Replace photo" : "Add photo"}</button>{asset.imageUrl && <button type="button" className="button button-small button-quiet danger-text" disabled={busy} onClick={() => { setBusy(true); void run("set_asset_image", { assetId: asset.id, imagePath: null }).then(() => setMessage("Photo removed.")).finally(() => setBusy(false)); }}>Remove photo</button>}{message && <small role="status">{message}</small>}</section>;
}

function HandoffDateFields() {
  const [dates, setDates] = useState(() => {
    const today = localCalendarDate();
    return { handoffDate: today, dueDate: today, dueDateChanged: false };
  });
  return <>
    <label className="form-field"><span>Handoff date<i> *</i></span><input name="handoffDate" type="date" required value={dates.handoffDate} onChange={(event) => { const handoffDate = event.currentTarget.value; setDates((current) => ({ ...current, handoffDate, dueDate: current.dueDateChanged ? current.dueDate : handoffDate })); }} /></label>
    <label className="form-field"><span>Due back</span><input name="dueDate" type="date" value={dates.dueDate} onChange={(event) => { const dueDate = event.currentTarget.value; setDates((current) => ({ ...current, dueDate, dueDateChanged: true })); }} /></label>
  </>;
}

function EquipmentTemplateItemsEditor({ name, assets, initialItems }: { name: string; assets: AppData["assets"]; initialItems: EquipmentTemplateItem[] }) {
  const [items, setItems] = useState<EquipmentTemplateItem[]>(() => initialItems.map((item) => ({ ...item })));
  const updateItem = (itemId: string, updates: Partial<EquipmentTemplateItem>) => setItems((current) => current.map((item) => {
    if (item.id !== itemId) return item;
    const next = { ...item, ...updates };
    const asset = assets.find((row) => row.id === next.assetId);
    if (asset && next.quantity > (asset.quantity ?? 1)) next.quantity = asset.quantity ?? 1;
    return next;
  }));
  const addItem = () => setItems((current) => {
    const nextAsset = assets.find((asset) => !current.some((item) => item.assetId === asset.id));
    if (!nextAsset) return current;
    return [...current, { id: crypto.randomUUID(), assetId: nextAsset.id, quantity: 1 }];
  });
  return <section className="checklist-task-editor equipment-template-items-editor"><div className="checklist-task-editor-heading"><strong>Equipment items</strong><small>Choose each inventory item once and set the quantity for this bundle.</small></div>{items.length ? <div className="checklist-task-editor-list">{items.map((item, index) => {
    const selectedElsewhere = new Set(items.filter((row) => row.id !== item.id).map((row) => row.assetId));
    const availableAssets = assets.filter((asset) => asset.id === item.assetId || !selectedElsewhere.has(asset.id));
    const selectedAsset = assets.find((asset) => asset.id === item.assetId);
    return <div className="checklist-task-editor-row equipment-template-item-row" key={item.id}><label className="form-field"><span>Item {index + 1}</span><select required value={item.assetId} onChange={(event) => updateItem(item.id, { assetId: event.currentTarget.value })}>{availableAssets.map((asset) => <option key={asset.id} value={asset.id}>{asset.assetCode} · {asset.name} ({asset.quantity ?? 1} total)</option>)}</select></label><label className="form-field"><span>Quantity</span><input type="number" min={1} max={selectedAsset?.quantity ?? 1} step={1} required value={item.quantity} onChange={(event) => updateItem(item.id, { quantity: Number(event.currentTarget.value) || 1 })} /></label><button type="button" className="icon-button" aria-label={`Remove equipment item ${index + 1}`} title="Remove item" onClick={() => setItems((current) => current.filter((row) => row.id !== item.id))}><Trash2 size={14} /></button></div>;
  })}</div> : <div className="subtle-empty">Add at least one inventory item to this template.</div>}<button type="button" className="button button-small button-quiet checklist-add-task" disabled={!assets.some((asset) => !items.some((item) => item.assetId === asset.id))} onClick={addItem}><Plus size={14} />Add equipment</button><input type="hidden" name={name} value={JSON.stringify(items)} /></section>;
}

function Field({ label, name, type = "text", required = false, placeholder, defaultValue, minLength, min, max, autoComplete, options, as }: { label: string; name: string; type?: string; required?: boolean; placeholder?: string; defaultValue?: string; minLength?: number; min?: number; max?: number; autoComplete?: string; options?: (string | { value: string; label: string })[]; as?: "textarea" | "select" }) {
  const control = as === "textarea" ? <textarea name={name} required={required} minLength={minLength} placeholder={placeholder} defaultValue={defaultValue} rows={3} /> : as === "select" ? <select name={name} required={required} defaultValue={defaultValue ?? ""}><option value="" disabled>{required ? "Choose one" : "Select if applicable"}</option>{options?.map((option) => { const value = typeof option === "string" ? option : option.value; const labelText = typeof option === "string" ? option : option.label; return <option value={value} key={value}>{labelText}</option>; })}</select> : <input name={name} type={type} required={required} minLength={minLength} min={min} max={max} step={type === "number" ? 1 : undefined} autoComplete={autoComplete} placeholder={placeholder} defaultValue={defaultValue} />;
  return <label className="form-field"><span>{label}{required && <i> *</i>}</span>{control}</label>;
}

function PasswordField({ label, name, autoComplete, minLength }: { label: string; name: string; autoComplete: string; minLength: number }) {
  const [visible, setVisible] = useState(false);
  return <div className="form-field"><span id={`${name}-label`}>{label} *</span><div className="password-input-wrap"><input aria-labelledby={`${name}-label`} name={name} type={visible ? "text" : "password"} autoComplete={autoComplete} minLength={minLength} maxLength={128} required /><button type="button" className="button button-small button-quiet password-visibility" aria-label={visible ? "Hide password" : "Show password"} aria-pressed={visible} onClick={() => setVisible((current) => !current)}>{visible ? "Hide" : "Show"}</button></div></div>;
}

function CheckboxField({ name, label, required = false, checked = false }: { name: string; label: string; required?: boolean; checked?: boolean }) { return <label className="checkbox-field"><input name={name} type="checkbox" required={required} defaultChecked={checked} /><span>{label}</span></label>; }

function ProductionRoleFields({ selected, roles = [] }: { selected: string[]; roles?: ProductionRoleDefinition[] }) {
  const activeNames = roles.length ? roles.filter((role) => role.active).map((role) => role.name) : productionPositions;
  const names = [...new Set([...activeNames, ...selected])];
  return <fieldset className="form-field access-role-field production-role-field"><legend>Production roles</legend><div className="access-role-grid">{names.map((role) => { const inactive = roles.some((item) => item.name === role && !item.active); return <label className="checkbox-field" key={role}><input name="productionRoles" type="checkbox" value={role} defaultChecked={selected.includes(role)} /><span>{role}{inactive ? " · inactive" : ""}</span></label>; })}</div><small>Select all production jobs this person handles. These do not change their app access.</small></fieldset>;
}

function AccessRoleFields({ selected, includeAdministrator = true }: { selected: AppRole[]; includeAdministrator?: boolean }) {
  const selectableRoles = accessRoles.filter((role) => includeAdministrator || role !== "Administrator");
  return <fieldset className="form-field access-role-field"><legend>App access roles</legend><div className="access-role-grid">{selectableRoles.map((role) => <label className="checkbox-field" key={role}><input name="accessRoles" type="checkbox" value={role} defaultChecked={selected.includes(role)} /><span>{role}</span></label>)}</div><small>A person can have more than one role. Their permissions combine. Only an administrator can grant administrator access.</small></fieldset>;
}

function CustomAccessRoleFields({ roles = [], selected = [] }: { roles?: AppAccessRoleDefinition[]; selected?: string[] }) {
  const available = [...roles.filter((role) => role.active || selected.includes(role.id))];
  return <fieldset className="form-field access-role-field"><legend>Custom app roles</legend>{available.length ? <div className="access-role-grid">{available.map((role) => <label className="checkbox-field" key={role.id}><input name="customAccessRoles" type="checkbox" value={role.id} defaultChecked={selected.includes(role.id)} /><span>{role.name}{role.active ? "" : " · inactive"}<small>Uses {role.templateRole} permissions</small></span></label>)}</div> : <p className="role-catalog-empty">No custom app roles yet. An administrator can add one in Settings.</p>}<small>These roles use an existing safe permission preset. Administrator and Director access cannot be copied into a custom role.</small></fieldset>;
}

function ModalActions({ onClose, primary }: { onClose: () => void; primary: string }) { return <div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button><button type="submit" className="button button-primary">{primary}<ArrowRight size={15} /></button></div>; }
