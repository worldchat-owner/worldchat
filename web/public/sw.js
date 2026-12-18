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
    self.registration.showNotification(
      data.title || "WORLDCHAT",
      {
        body: data.body || "You have a new notification.",
        icon: "/favicon.ico",
        badge: "/favicon.ico",
        data: { url: data.url || "/?tab=friends" },
        tag: data.tag || "worldchat-notification"
      }
    )
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const targetUrl = new URL(
    event.notification.data?.url || "/?tab=friends",
    self.location.origin
  ).href;

  event.waitUntil(
    clients.matchAll({
      type: "window",
      includeUncontrolled: true
    }).then((windows) => {
      for (const client of windows) {
        if (client.url.startsWith(self.location.origin)) {
          client.navigate(targetUrl);
          return client.focus();
        }
      }

      return clients.openWindow(targetUrl);
    })
  );
});
