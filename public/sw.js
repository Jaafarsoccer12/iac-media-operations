/* Lifecycle-only worker: intentionally does not intercept or cache requests. */
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let payload = {};
  try { payload = event.data?.json() ?? {}; } catch { payload = { body: event.data?.text() ?? "Open the crew chat to see the update." }; }
  const title = typeof payload.title === "string" ? payload.title : "Crew chat mention";
  const options = {
    body: typeof payload.body === "string" ? payload.body : "You were mentioned in the crew chat.",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: typeof payload.tag === "string" ? payload.tag : "iac-crew-chat-mention",
    data: { url: typeof payload.url === "string" ? payload.url : "/?open=chat" },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  const alarmId = event.notification.data?.alarmId;
  const completeAlarm = event.action === "complete" && typeof alarmId === "string";
  const hasRequestedUrl = typeof event.notification.data?.url === "string";
  let requestedUrl = hasRequestedUrl ? event.notification.data.url : "/";
  try {
    if (new URL(requestedUrl, self.location.origin).origin !== self.location.origin) requestedUrl = "/";
    else requestedUrl = new URL(requestedUrl, self.location.origin).href;
  } catch { requestedUrl = "/"; }
  event.notification.close();
  event.waitUntil((async () => {
    if (completeAlarm) {
      const response = await fetch("/api/operations", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "complete_time_alarm", payload: { alarmId } }),
      }).catch(() => null);
      if (response?.ok) {
        const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        for (const client of windows) client.postMessage({ type: "alarm-completed", alarmId });
      }
    }

    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const appWindow = windows.find((client) => new URL(client.url).origin === self.location.origin);
    if (appWindow) {
      if (hasRequestedUrl) {
        await appWindow.navigate(requestedUrl);
        appWindow.postMessage({ type: "open-crew-chat" });
      }
      await appWindow.focus();
    } else await self.clients.openWindow(requestedUrl);
  })());
});
