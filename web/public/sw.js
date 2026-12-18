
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

  const isCall = data.type === "call";

  event.waitUntil(
    self.registration.showNotification(
      data.title || "WORLDCHAT",
      {
        body: data.body || "You have a new notification.",
        icon: "/favicon.ico",
        badge: "/favicon.ico",
        tag: data.tag || "worldchat-notification",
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
    )
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const notification = event.notification;
  const data = notification.data || {};

  const target = new URL(
    data.url || "/?tab=friends",
    self.location.origin
  );

  if (event.action === "answer" && data.callId) {
    target.searchParams.set("callId", data.callId);
    target.searchParams.set("action", "answer");
  }

  event.waitUntil(
    clients.matchAll({
      type: "window",
      includeUncontrolled: true
    }).then(async (windows) => {
      for (const client of windows) {
        if (client.url.startsWith(self.location.origin)) {
          await client.navigate(target.href);
          return client.focus();
        }
      }

      return clients.openWindow(target.href);
    })
  );
});
