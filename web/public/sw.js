
self.addEventListener("push", (event) => {
  let data = {};

  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {
      title: "WORLDCHAT",
      body: "You have a new notification."
    };
  }

  event.waitUntil(
    (async () => {
      // Check whether WORLDCHAT is already visible.
      const windows = await clients.matchAll({
        type: "window",
        includeUncontrolled: true
      });

      const worldchatVisible = windows.some((client) => {
        return (
          client.url.startsWith(self.location.origin) &&
          client.visibilityState === "visible"
        );
      });

      // Don't show a system notification if the app is visible.
      if (worldchatVisible) return;

      const isCall = data.type === "call";

      await self.registration.showNotification(
        data.title || "WORLDCHAT",
        {
          body: data.body || "You have a new notification.",
          icon: "/favicon.ico",
          badge: "/favicon.ico",
          tag: data.tag || "worldchat-notification",
          renotify: true,
          data: {
            url: data.url || "/?tab=friends",
            callId: data.callId || null,
            type: data.type || "message"
          },
          actions: isCall
            ? [
                { action: "answer", title: "Answer" },
                { action: "open", title: "Open WORLDCHAT" }
              ]
            : [
                { action: "open", title: "Open WORLDCHAT" }
              ]
        }
      );
    })()
  );
});

// Handle notification clicks.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const data = event.notification.data || {};

  const target = new URL(
    data.url || "/?tab=friends",
    self.location.origin
  );

  // Pass the pending call ID to WORLDCHAT.
  if (event.action === "answer" && data.callId) {
    target.searchParams.set("callId", data.callId);
    target.searchParams.set("action", "answer");
  }

  event.waitUntil(
    (async () => {
      const windows = await clients.matchAll({
        type: "window",
        includeUncontrolled: true
      });

      for (const client of windows) {
        if (client.url.startsWith(self.location.origin)) {
          await client.navigate(target.href);
          return client.focus();
        }
      }

      return clients.openWindow(target.href);
    })()
  );
});

// Activate the latest service worker.
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});
