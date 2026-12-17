import "dotenv/config";
import express from "express";
import cors from "cors";
import { createServer } from "http";
import { Server } from "socket.io";

const app = express();
app.use(cors({ origin: process.env.WEB_ORIGIN?.split(",") || "http://localhost:5173" }));
app.get("/health", (_req, res) => res.json({ ok: true, service: "WORLDCHAT signaling" }));
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: process.env.WEB_ORIGIN?.split(",") || "http://localhost:5173", methods: ["GET", "POST"] },
  maxHttpBufferSize: 1e6
});

const waiting = [];
const partners = new Map();
const queues = new Map();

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
  const countryMatch = a.country === "Worldwide" || b.country === "Worldwide" || a.country === b.country;
  const genderMatch = a.gender === "Everyone" || b.gender === "Everyone" || a.gender === b.gender;
  return countryMatch && genderMatch && a.mode === b.mode;
}

io.on("connection", socket => {
  socket.on("join-queue", (prefs = {}) => {
    removeFromQueue(socket.id);
    endMatch(socket.id);
    const entry = {
      id: socket.id,
      gender: ["Women", "Men", "Everyone"].includes(prefs.gender) ? prefs.gender : "Everyone",
      country: typeof prefs.country === "string" ? prefs.country.slice(0, 60) : "Worldwide",
      mode: prefs.mode === "text" ? "text" : "video",
      created: Date.now()
    };
    const index = waiting.findIndex(candidate => candidate.id !== socket.id && compatible(entry, candidate));
    if (index === -1) {
      waiting.push(entry);
      socket.emit("queue-status", { status: "waiting" });
      return;
    }
    const [other] = waiting.splice(index, 1);
    partners.set(socket.id, other.id);
    partners.set(other.id, socket.id);
    const initiator = Math.random() < 0.5;
    io.to(socket.id).emit("match-found", { initiator, mode: entry.mode, country: entry.country, userId: other.id });
    io.to(other.id).emit("match-found", { initiator: !initiator, mode: other.mode, country: other.country, userId: socket.id });
  });

  socket.on("chat-message", ({ text } = {}) => {
    const partnerId = partners.get(socket.id);
    if (!partnerId || typeof text !== "string") return;
    const clean = text.trim().slice(0, 2000);
    if (!clean) return;
    socket.emit("chat-message", { text: clean, self: true, sentAt: Date.now() });
    io.to(partnerId).emit("chat-message", { text: clean, self: false, sentAt: Date.now() });
  });

  for (const event of ["webrtc-offer", "webrtc-answer", "webrtc-ice"]) {
    socket.on(event, payload => {
      const partnerId = partners.get(socket.id);
      if (!partnerId || !payload || typeof payload !== "object") return;
      io.to(partnerId).emit(event, payload);
    });
  }
  socket.on("leave-queue", () => removeFromQueue(socket.id));
  socket.on("leave-match", () => { removeFromQueue(socket.id); endMatch(socket.id); });
  socket.on("disconnect", () => { removeFromQueue(socket.id); endMatch(socket.id); });
});

const port = Number(process.env.PORT || 4000);
httpServer.listen(port, () => console.log(`WORLDCHAT signaling server listening on ${port}`));
