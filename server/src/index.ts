import dotenv from "dotenv";
dotenv.config();

import express from "express";
import http from "http";
import cors from "cors";
import path from "path";
import { fileURLToPath } from "url";
import { Server } from "socket.io";
import { createRoomsManager } from "./rooms/rooms.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.SERVER_PORT || 3001);
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || `http://localhost:${PORT}`;

const app = express();
const clientDir = path.resolve(__dirname, "../../client");

app.use(express.static(clientDir));
app.get("/", (_req, res) => res.sendFile(path.join(clientDir, "index.html")));
app.use(express.json());
app.use(cors({ origin: CLIENT_ORIGIN }));

const httpServer = http.createServer(app);
const io = new Server(httpServer, { cors: { origin: CLIENT_ORIGIN } });

const rooms = createRoomsManager(io);

// REST
app.get("/api/rooms", rooms.http.listRooms);
app.post("/api/rooms", rooms.http.createRoom);
app.delete("/api/rooms/:id", rooms.http.deleteRoom);

// SOCKET
io.on("connection", (socket) => {
  console.log(`[socket] connected: ${socket.id}`);

  // acknowledged join (optional; client may send ack callback)
  socket.on(
    "hello",
    (
      msg: { userId?: string; roomId?: string; displayName?: string },
      ack?: (res: { ok: boolean; error?: string; roomId?: string }) => void
    ) => {
      try {
        if (!msg?.roomId || !msg?.userId) {
          const error = `invalid payload: ${JSON.stringify(msg)}`;
          console.warn("[hello] " + error);
          ack?.({ ok: false, error });
          return;
        }
        rooms.join(socket, {
          userId: msg.userId,
          roomId: msg.roomId,
          displayName: msg.displayName ?? "",
        });
        ack?.({ ok: true, roomId: msg.roomId });
      } catch (e: any) {
        console.error("[hello] join failed:", e?.message || e);
        ack?.({ ok: false, error: e?.message || "join failed" });
      }
    }
  );

  // draw streaming
  socket.on("draw:begin", (m) => rooms.onBegin(socket, m));
  socket.on("draw:segment", (m) => rooms.onSegment(socket, m));
  socket.on("draw:end", (m) => rooms.onEnd(socket, m));

  // presence
  socket.on("presence:cursor", (c) => rooms.onCursor(socket, c));

  // personal undo/redo
  socket.on("op:undo", () => rooms.onUndo(socket));
  socket.on("op:redo", () => rooms.onRedo(socket));

  // global undo/redo (NEW)
 socket.on("op:globalUndo", () => rooms.onGlobalUndo(socket));
socket.on("op:globalRedo", () => rooms.onGlobalRedo(socket));

socket.on("latency:ping", (m) => rooms.onLatencyPing(socket, m));

  // latency ping (echo back)
  socket.on("ping:ts", (payload: { t0: number; clientId?: string }) => {
    socket.emit("pong:ts", { ...payload, t1: Date.now() }); // client computes RTT/offset
  });

  socket.on("disconnect", () => {
    console.log(`[socket] disconnected: ${socket.id}`);
  });
});

httpServer.listen(PORT, () => {
  console.log(`✅ Server running on http://localhost:${PORT}`);
});
