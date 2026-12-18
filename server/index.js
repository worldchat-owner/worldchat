
import "dotenv/config";
import express from "express";
import cors from "cors";
import { createServer } from "http";
import { Server } from "socket.io";

const SUPABASE_URL = process.env.SUPABASE_URL?.replace(/\/$/, "");
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;
const WEB_ORIGINS = process.env.WEB_ORIGIN?.split(",") || [
  "http://localhost:5173"
];

const app = express();

app.use(cors({ origin: WEB_ORIGINS }));

app.get("/health", (_req, res) =>
  res.json({ ok: true, service: "WORLDCHAT signaling" })
);

const httpServer = createServer(app);

const io = new Server(httpServer, {
  cors: {
    origin: WEB_ORIGINS,
    methods: ["GET", "POST"]
  },
  maxHttpBufferSize: 1e6
});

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
    emitToUser(otherId, "friend-call-ended", {
      userId
    });
  }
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
    const errorText = await response.text();
    console.error("Friendship check failed:", errorText);
    return false;
  }

  const rows = await response.json();
  return Array.isArray(rows) && rows.length > 0;
}

io.on("connection", socket => {

  // Verify and register logged-in WORLDCHAT users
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

    } catch (error) {
      console.error("Registration error:", error.message);
      socket.emit("registration-error", "Could not verify login.");
    }
  });

  // Random chat matching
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

  // Random-chat WebRTC signaling
  for (const event of [
    "webrtc-offer",
    "webrtc-answer",
    "webrtc-ice"
  ]) {
    socket.on(event, payload => {
      const partnerId = partners.get(socket.id);

      if (!partnerId || !payload || typeof payload !== "object") {
        return;
      }

      io.to(partnerId).emit(event, payload);
    });
  }

  // Start a private friend call
  socket.on("friend-call-request", async ({ toUserId, callType } = {}) => {
    const userId = socket.data.worldchatUserId;
    const accessToken = socket.data.accessToken;

    if (!userId || !accessToken) {
      socket.emit("friend-call-error", "Please sign in again.");
      return;
    }

    if (
      typeof toUserId !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(toUserId) ||
      toUserId === userId
    ) {
      socket.emit("friend-call-error", "Invalid friend.");
      return;
    }

    if (!["audio", "video"].includes(callType)) {
      socket.emit("friend-call-error", "Invalid call type.");
      return;
    }

    if (!onlineUsers.has(toUserId)) {
      socket.emit("friend-call-error", "Your friend is offline.");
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
        socket.emit(
          "friend-call-error",
          "You can only call accepted friends."
        );
        return;
      }

      if (!onlineUsers.has(toUserId)) {
        socket.emit("friend-call-error", "Your friend is offline.");
        return;
      }

      if (activeCalls.has(userId) || activeCalls.has(toUserId)) {
        socket.emit(
          "friend-call-error",
          "One of you is already in a call."
        );
        return;
      }

      activeCalls.set(userId, toUserId);
      activeCalls.set(toUserId, userId);

      emitToUser(toUserId, "incoming-friend-call", {
        fromUserId: userId,
        callType
      });

      socket.emit("friend-call-ringing", {
        toUserId,
        callType
      });

    } catch (error) {
      console.error("Friend call error:", error.message);
      socket.emit("friend-call-error", "Could not start the call.");
    }
  });

  // Accept a friend call
  socket.on("friend-call-accept", ({ fromUserId } = {}) => {
    const userId = socket.data.worldchatUserId;

    if (
      !userId ||
      typeof fromUserId !== "string" ||
      !areUsersInCall(userId, fromUserId)
    ) return;

    emitToUser(fromUserId, "friend-call-accepted", {
      userId
    });
  });

  // Decline a friend call
  socket.on("friend-call-decline", ({ fromUserId } = {}) => {
    const userId = socket.data.worldchatUserId;

    if (
      !userId ||
      typeof fromUserId !== "string" ||
      !areUsersInCall(userId, fromUserId)
    ) return;

    finishFriendCall(userId, false);

    emitToUser(fromUserId, "friend-call-declined", {
      userId
    });
  });

  // Private friend WebRTC signaling
  for (const event of [
    "friend-webrtc-offer",
    "friend-webrtc-answer",
    "friend-webrtc-ice"
  ]) {
    socket.on(event, payload => {
      const userId = socket.data.worldchatUserId;

      if (!userId || !payload || typeof payload !== "object") {
        return;
      }

      const otherId = activeCalls.get(userId);

      if (!otherId || !areUsersInCall(userId, otherId)) {
        return;
      }

      emitToUser(otherId, event, {
        ...payload,
        fromUserId: userId
      });
    });
  }

  // End a private friend call
  socket.on("friend-call-end", () => {
    const userId = socket.data.worldchatUserId;
    if (!userId) return;

    finishFriendCall(userId);
  });

  // Leave random chat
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

      // End the call only when the user's last socket disconnects
      if (!onlineUsers.has(userId)) {
        finishFriendCall(userId);
      }
    }
  });
});

const port = Number(process.env.PORT || 4000);

httpServer.listen(port, () => {
  console.log(`WORLDCHAT signaling server listening on ${port}`);
});
