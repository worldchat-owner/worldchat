
import "dotenv/config";
import express from "express";
import cors from "cors";
import { createServer } from "http";
import { Server } from "socket.io";
import webpush from "web-push";

const SUPABASE_URL = process.env.SUPABASE_URL?.replace(/\/$/, "");
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY;
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;
const VAPID_SUBJECT = process.env.VAPID_SUBJECT;

const WEB_ORIGINS = (process.env.WEB_ORIGIN || "http://localhost:5173")
  .split(",")
  .map(origin => origin.trim())
  .filter(Boolean);

const app = express();

app.use(cors({
  origin: WEB_ORIGINS,
  methods: ["GET", "POST", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"]
}));

app.use(express.json({ limit: "64kb" }));

const httpServer = createServer(app);

const io = new Server(httpServer, {
  cors: {
    origin: WEB_ORIGINS,
    methods: ["GET", "POST"]
  },
  maxHttpBufferSize: 1e6
});

const pushReady = Boolean(
  VAPID_PUBLIC_KEY &&
  VAPID_PRIVATE_KEY &&
  VAPID_SUBJECT
);

if (pushReady) {
  webpush.setVapidDetails(
    VAPID_SUBJECT,
    VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY
  );
} else {
  console.warn("Web Push is not configured. Check VAPID environment variables.");
}

// Random chat
const waiting = [];
const partners = new Map();

// Friend calling
const onlineUsers = new Map();
const activeCalls = new Map();

function removeFromQueue(id) {
  const index = waiting.findIndex(x => x.id === id);
  if (index >= 0) waiting.splice(index, 1);
}

function endMatch(id, notify = true) {
  const partnerId = partners.get(id);
  partners.delete(id);

  if (partnerId) {
    partners.delete(partnerId);
    if (notify) io.to(partnerId).emit("peer-left");
  }
}

function compatible(a, b) {
  const countryMatch =
    a.country === "Worldwide" ||
    b.country === "Worldwide" ||
    a.country === b.country;

  const genderMatch =
    a.gender === "Everyone" ||
    b.gender === "Everyone" ||
    a.gender === b.gender;

  return countryMatch && genderMatch && a.mode === b.mode;
}

function removeUserSocket(userId, socketId) {
  const sockets = onlineUsers.get(userId);
  if (!sockets) return;

  sockets.delete(socketId);

  if (sockets.size === 0) {
    onlineUsers.delete(userId);
  }
}

function emitToUser(userId, event, data) {
  const sockets = onlineUsers.get(userId);
  if (!sockets) return false;

  for (const socketId of sockets) {
    io.to(socketId).emit(event, data);
  }

  return true;
}

function areUsersInCall(userA, userB) {
  return (
    activeCalls.get(userA) === userB &&
    activeCalls.get(userB) === userA
  );
}

function finishFriendCall(userId, notify = true) {
  const otherId = activeCalls.get(userId);
  if (!otherId) return;

  activeCalls.delete(userId);
  activeCalls.delete(otherId);

  if (notify) {
    emitToUser(otherId, "friend-call-ended", { userId });
  }
}

function getBearerToken(req) {
  const header = req.headers.authorization || "";
  return header.startsWith("Bearer ") ? header.slice(7) : null;
}

async function verifySupabaseUser(accessToken) {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error("Server Supabase configuration is missing.");
  }

  const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${accessToken}`
    }
  });

  if (!response.ok) return null;
  return response.json();
}

async function verifyRequestUser(req) {
  const token = getBearerToken(req);
  if (!token || token.length < 20 || token.length > 10000) return null;
  return verifySupabaseUser(token);
}

function adminHeaders(extra = {}) {
  if (!SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is missing.");
  }

  return {
    apikey: SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    "Content-Type": "application/json",
    ...extra
  };
}

async function adminRequest(path, options = {}) {
  if (!SUPABASE_URL) {
    throw new Error("SUPABASE_URL is missing.");
  }

  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...options,
    headers: {
      ...adminHeaders(),
      ...(options.headers || {})
    }
  });
}

async function areAcceptedFriends(userId, friendId, accessToken) {
  const relationship =
    `(and(requester.eq.${userId},addressee.eq.${friendId}),` +
    `and(requester.eq.${friendId},addressee.eq.${userId}))`;

  const params = new URLSearchParams({
    select: "id",
    status: "eq.accepted",
    or: relationship,
    limit: "1"
  });

  const response = await fetch(
    `${SUPABASE_URL}/rest/v1/friendships?${params}`,
    {
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${accessToken}`
      }
    }
  );

  if (!response.ok) {
    console.error("Friendship check failed:", await response.text());
    return false;
  }

  const rows = await response.json();
  return Array.isArray(rows) && rows.length > 0;
}

async function savePushSubscription(userId, subscription) {
  if (!subscription?.endpoint || !subscription?.keys) {
    throw new Error("Invalid push subscription.");
  }

  const params = new URLSearchParams({
    on_conflict: "endpoint"
  });

  const response = await adminRequest(
    `push_subscriptions?${params}`,
    {
      method: "POST",
      headers: {
        Prefer: "resolution=merge-duplicates,return=minimal"
      },
      body: JSON.stringify({
        user_id: userId,
        endpoint: subscription.endpoint,
        subscription
      })
    }
  );

  if (!response.ok) {
    throw new Error(`Could not save subscription: ${await response.text()}`);
  }
}

async function removePushSubscription(endpoint) {
  const params = new URLSearchParams({
    endpoint: `eq.${endpoint}`
  });

  const response = await adminRequest(
    `push_subscriptions?${params}`,
    { method: "DELETE" }
  );

  if (!response.ok) {
    console.error("Could not remove expired subscription:", await response.text());
  }
}

// Improved push diagnostics
async function sendPushToUser(userId, payload) {
  if (!pushReady || !SUPABASE_SERVICE_ROLE_KEY) {
    console.error("PUSH FAILED: Push configuration or Supabase service role is missing.");
    return;
  }

  console.log("PUSH START: Sending notification to user:", userId);

  const params = new URLSearchParams({
    select: "subscription,endpoint",
    user_id: `eq.${userId}`
  });

  const response = await adminRequest(`push_subscriptions?${params}`);

  if (!response.ok) {
    console.error("PUSH DATABASE ERROR:", await response.text());
    return;
  }

  const subscriptions = await response.json();

  console.log("PUSH SUBSCRIPTIONS FOUND:", subscriptions.length);

  if (subscriptions.length === 0) {
    console.error("PUSH FAILED: Receiver has no saved subscription.");
    return;
  }

  for (const row of subscriptions) {
    try {
      const result = await webpush.sendNotification(
        row.subscription,
        JSON.stringify(payload)
      );

      console.log("PUSH ACCEPTED BY PUSH SERVICE:", result.statusCode);
    } catch (error) {
      console.error(
        "PUSH DELIVERY FAILED:",
        error.statusCode || "no-status",
        error.message
      );

      if (error.statusCode === 404 || error.statusCode === 410) {
        await removePushSubscription(row.endpoint);
      }
    }
  }
}

async function createPendingCall(callerId, recipientId, callType) {
  const response = await adminRequest("pending_friend_calls", {
    method: "POST",
    headers: {
      Prefer: "return=representation"
    },
    body: JSON.stringify({
      caller_id: callerId,
      recipient_id: recipientId,
      call_type: callType,
      status: "pending",
      expires_at: new Date(Date.now() + 2 * 60 * 1000).toISOString()
    })
  });

  if (!response.ok) {
    throw new Error(`Could not save call: ${await response.text()}`);
  }

  const rows = await response.json();
  return rows[0];
}

async function updatePendingCall(callerId, recipientId, status) {
  const params = new URLSearchParams({
    caller_id: `eq.${callerId}`,
    recipient_id: `eq.${recipientId}`,
    status: "eq.pending"
  });

  const response = await adminRequest(`pending_friend_calls?${params}`, {
    method: "PATCH",
    headers: {
      Prefer: "return=minimal"
    },
    body: JSON.stringify({ status })
  });

  if (!response.ok) {
    console.error("Could not update pending call:", await response.text());
  }
}

async function getPendingCalls(userId) {
  const params = new URLSearchParams({
    select: "id,caller_id,recipient_id,call_type,created_at,expires_at",
    recipient_id: `eq.${userId}`,
    status: "eq.pending",
    expires_at: `gt.${new Date().toISOString()}`,
    order: "created_at.desc"
  });

  const response = await adminRequest(`pending_friend_calls?${params}`);

  if (!response.ok) {
    console.error("Could not load pending calls:", await response.text());
    return [];
  }

  return response.json();
}

// Health check
app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "WORLDCHAT signaling",
    push: pushReady,
    supabase: Boolean(
      SUPABASE_URL &&
      SUPABASE_ANON_KEY &&
      SUPABASE_SERVICE_ROLE_KEY
    )
  });
});

// Save push subscription
app.post("/push/subscribe", async (req, res) => {
  try {
    const user = await verifyRequestUser(req);

    if (!user?.id) {
      return res.status(401).json({ error: "Please sign in again." });
    }

    await savePushSubscription(user.id, req.body?.subscription);
    res.json({ ok: true });
  } catch (error) {
    console.error("Push subscription error:", error.message);
    res.status(500).json({ error: "Could not enable notifications." });
  }
});

// Remove push subscription
app.delete("/push/subscribe", async (req, res) => {
  try {
    const user = await verifyRequestUser(req);

    if (!user?.id) {
      return res.status(401).json({ error: "Please sign in again." });
    }

    const endpoint = req.body?.endpoint;

    if (typeof endpoint !== "string" || endpoint.length > 4000) {
      return res.status(400).json({ error: "Invalid subscription endpoint." });
    }

    const params = new URLSearchParams({
      endpoint: `eq.${endpoint}`,
      user_id: `eq.${user.id}`
    });

    const response = await adminRequest(`push_subscriptions?${params}`, {
      method: "DELETE"
    });

    if (!response.ok) {
      throw new Error(await response.text());
    }

    res.json({ ok: true });
  } catch (error) {
    console.error("Push unsubscribe error:", error.message);
    res.status(500).json({ error: "Could not disable notifications." });
  }
});

// Private message push
app.post("/push/message", async (req, res) => {
  try {
    const user = await verifyRequestUser(req);

    if (!user?.id) {
      return res.status(401).json({ error: "Please sign in again." });
    }

    const recipientId = req.body?.recipientId;

    const uuidPattern =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    if (
      typeof recipientId !== "string" ||
      !uuidPattern.test(recipientId) ||
      recipientId === user.id
    ) {
      return res.status(400).json({ error: "Invalid recipient." });
    }

    const accepted = await areAcceptedFriends(
      user.id,
      recipientId,
      getBearerToken(req)
    );

    if (!accepted) {
      return res.status(403).json({
        error: "You can only message accepted friends."
      });
    }

    await sendPushToUser(recipientId, {
      title: "WORLDCHAT",
      body: "You received a new private message.",
      type: "message",
      url: "/?tab=friends",
      tag: `message-${user.id}`
    });

    res.json({ ok: true });
  } catch (error) {
    console.error("Message push error:", error.message);
    res.status(500).json({ error: "Could not send notification." });
  }
});

// Socket connections
io.on("connection", socket => {

  // Register logged-in users
  socket.on("register-user", async ({ accessToken } = {}) => {
    if (
      typeof accessToken !== "string" ||
      accessToken.length < 20 ||
      accessToken.length > 10000
    ) {
      socket.emit("registration-error", "Invalid login token.");
      return;
    }

    try {
      const user = await verifySupabaseUser(accessToken);

      if (!user?.id) {
        socket.emit("registration-error", "Login verification failed.");
        return;
      }

      if (socket.data.worldchatUserId) {
        removeUserSocket(socket.data.worldchatUserId, socket.id);
      }

      socket.data.worldchatUserId = user.id;
      socket.data.accessToken = accessToken;

      if (!onlineUsers.has(user.id)) {
        onlineUsers.set(user.id, new Set());
      }

      onlineUsers.get(user.id).add(socket.id);
      socket.emit("user-registered");

      const pendingCalls = await getPendingCalls(user.id);

      for (const call of pendingCalls) {
        if (!onlineUsers.has(call.caller_id)) continue;

        const existingForUser = activeCalls.get(user.id);
        const existingForCaller = activeCalls.get(call.caller_id);

        const sameCall =
          existingForUser === call.caller_id &&
          existingForCaller === user.id;

        if (
          (existingForUser && !sameCall) ||
          (existingForCaller && !sameCall)
        ) {
          continue;
        }

        activeCalls.set(user.id, call.caller_id);
        activeCalls.set(call.caller_id, user.id);

        emitToUser(user.id, "incoming-friend-call", {
          fromUserId: call.caller_id,
          callType: call.call_type,
          pendingCallId: call.id
        });
      }

    } catch (error) {
      console.error("Registration error:", error.message);
      socket.emit("registration-error", "Could not verify login.");
    }
  });

  // Random matching
  socket.on("join-queue", (prefs = {}) => {
    removeFromQueue(socket.id);
    endMatch(socket.id);

    const entry = {
      id: socket.id,
      gender: ["Women", "Men", "Everyone"].includes(prefs.gender)
        ? prefs.gender
        : "Everyone",
      country: typeof prefs.country === "string"
        ? prefs.country.slice(0, 60)
        : "Worldwide",
      mode: prefs.mode === "text" ? "text" : "video",
      created: Date.now()
    };

    const index = waiting.findIndex(
      candidate =>
        candidate.id !== socket.id &&
        compatible(entry, candidate)
    );

    if (index === -1) {
      waiting.push(entry);
      socket.emit("queue-status", { status: "waiting" });
      return;
    }

    const [other] = waiting.splice(index, 1);
    partners.set(socket.id, other.id);
    partners.set(other.id, socket.id);

    const initiator = Math.random() < 0.5;

    io.to(socket.id).emit("match-found", {
      initiator,
      mode: entry.mode,
      country: entry.country,
      userId: other.id
    });

    io.to(other.id).emit("match-found", {
      initiator: !initiator,
      mode: other.mode,
      country: other.country,
      userId: socket.id
    });
  });

  // Random chat messages
  socket.on("chat-message", ({ text } = {}) => {
    const partnerId = partners.get(socket.id);
    if (!partnerId || typeof text !== "string") return;

    const clean = text.trim().slice(0, 2000);
    if (!clean) return;

    socket.emit("chat-message", {
      text: clean,
      self: true,
      sentAt: Date.now()
    });

    io.to(partnerId).emit("chat-message", {
      text: clean,
      self: false,
      sentAt: Date.now()
    });
  });

  // Random WebRTC signaling
  for (const event of [
    "webrtc-offer",
    "webrtc-answer",
    "webrtc-ice"
  ]) {
    socket.on(event, payload => {
      const partnerId = partners.get(socket.id);

      if (!partnerId || !payload || typeof payload !== "object") return;

      io.to(partnerId).emit(event, payload);
    });
  }

  // Friend call request
  socket.on("friend-call-request", async ({ toUserId, callType } = {}) => {
    const userId = socket.data.worldchatUserId;
    const accessToken = socket.data.accessToken;

    if (!userId || !accessToken) {
      socket.emit("friend-call-error", "Please sign in again.");
      return;
    }

    const uuidPattern =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    if (
      typeof toUserId !== "string" ||
      !uuidPattern.test(toUserId) ||
      toUserId === userId
    ) {
      socket.emit("friend-call-error", "Invalid friend.");
      return;
    }

    if (activeCalls.has(userId) || activeCalls.has(toUserId)) {
      socket.emit("friend-call-error", "One of you is already in a call.");
      return;
    }

    try {
      const accepted = await areAcceptedFriends(
        userId,
        toUserId,
        accessToken
      );

      if (!accepted) {
        socket.emit("friend-call-error", "You can only call accepted friends.");
        return;
      }

      if (activeCalls.has(userId) || activeCalls.has(toUserId)) {
        socket.emit("friend-call-error", "One of you is already in a call.");
        return;
      }

      const pending = await createPendingCall(userId, toUserId, callType);

      activeCalls.set(userId, toUserId);
      activeCalls.set(toUserId, userId);

      if (onlineUsers.has(toUserId)) {
        emitToUser(toUserId, "incoming-friend-call", {
          fromUserId: userId,
          callType,
          pendingCallId: pending.id
        });
      }

      await sendPushToUser(toUserId, {
        title: callType === "video"
          ? "Incoming video call"
          : "Incoming voice call",
        body: "A WORLDCHAT friend is calling you. Tap to open WORLDCHAT.",
        type: "call",
        callId: pending.id,
        url: "/?tab=friends",
        tag: `call-${pending.id}`
      });

      socket.emit("friend-call-ringing", {
        toUserId,
        callType,
        offline: !onlineUsers.has(toUserId)
      });

    } catch (error) {
      console.error("Friend call error:", error.message);
      socket.emit("friend-call-error", "Could not start the call.");
    }
  });

  // Accept call
  socket.on("friend-call-accept", async ({ fromUserId } = {}) => {
    const userId = socket.data.worldchatUserId;

    if (
      !userId ||
      typeof fromUserId !== "string" ||
      !areUsersInCall(userId, fromUserId)
    ) return;

    await updatePendingCall(fromUserId, userId, "accepted");
    emitToUser(fromUserId, "friend-call-accepted", { userId });
  });

  // Decline call
  socket.on("friend-call-decline", async ({ fromUserId } = {}) => {
    const userId = socket.data.worldchatUserId;

    if (
      !userId ||
      typeof fromUserId !== "string" ||
      !areUsersInCall(userId, fromUserId)
    ) return;

    await updatePendingCall(fromUserId, userId, "declined");
    finishFriendCall(userId, false);
    emitToUser(fromUserId, "friend-call-declined", { userId });
  });

  // Friend WebRTC signaling
  for (const event of [
    "friend-webrtc-offer",
    "friend-webrtc-answer",
    "friend-webrtc-ice"
  ]) {
    socket.on(event, payload => {
      const userId = socket.data.worldchatUserId;

      if (!userId || !payload || typeof payload !== "object") return;

      const otherId = activeCalls.get(userId);

      if (!otherId || !areUsersInCall(userId, otherId)) return;

      emitToUser(otherId, event, {
        ...payload,
        fromUserId: userId
      });
    });
  }

  // End call
  socket.on("friend-call-end", async () => {
    const userId = socket.data.worldchatUserId;
    if (!userId) return;

    const otherId = activeCalls.get(userId);

    if (otherId) {
      await updatePendingCall(userId, otherId, "ended");
      await updatePendingCall(otherId, userId, "ended");
    }

    finishFriendCall(userId);
  });

  socket.on("leave-queue", () => {
    removeFromQueue(socket.id);
  });

  socket.on("leave-match", () => {
    removeFromQueue(socket.id);
    endMatch(socket.id);
  });

  // Disconnect cleanup
  socket.on("disconnect", () => {
    removeFromQueue(socket.id);
    endMatch(socket.id);

    const userId = socket.data.worldchatUserId;

    if (userId) {
      removeUserSocket(userId, socket.id);

      if (!onlineUsers.has(userId)) {
        const otherId = activeCalls.get(userId);

        if (otherId && !onlineUsers.has(otherId)) {
          finishFriendCall(userId, false);
        }
      }
    }
  });
});

const port = Number(process.env.PORT || 4000);

httpServer.listen(port, () => {
  console.log(`WORLDCHAT signaling server listening on ${port}`);
});
