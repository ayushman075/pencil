import dotenv from "dotenv";
dotenv.config();

import express from "express";
import http from "http";
import cors from "cors";
import { Server } from "socket.io";
import path from "path";
import { fileURLToPath } from "url";
import { createRoomsManager } from "./rooms/rooms.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ✅ Config
const PORT = Number(process.env.SERVER_PORT || 3001);
const CLIENT_ORIGIN =
  process.env.CLIENT_ORIGIN || `http://localhost:${PORT}`;

const app = express();

// Serve static vanilla JS client (optional)
const clientDir = path.resolve(__dirname, "../../client");
app.use(express.static(clientDir));
app.get("/", (_req, res) =>
  res.sendFile(path.join(clientDir, "index.html"))
);

// CORS
app.use(cors({ origin: CLIENT_ORIGIN }));

app.get("/health", (_req, res) => res.json({ ok: true }));

const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: { origin: CLIENT_ORIGIN },
});

const rooms = createRoomsManager(io);

//api Endpoints
app.use(express.json());
app.get('/api/rooms', rooms.http.listRooms);
app.post('/api/rooms', rooms.http.createRoom);
app.delete('/api/rooms/:id', rooms.http.deleteRoom);

// Socket.io Events
// ...
io.on("connection", (socket) => {
  socket.on("hello", (msg: { userId: string; roomId: string; displayName?: string }) =>
    rooms.join(socket, msg)
  );

  // NEW streaming events:
  socket.on("draw:begin", (meta) => rooms.onBegin(socket, meta));
  socket.on("draw:segment", (seg) => rooms.onSegment(socket, seg));
  socket.on("draw:end", (end) => rooms.onEnd(socket, end));

  // presence
  socket.on("presence:cursor", (c) => rooms.onCursor(socket, c));

  // per-user undo/redo
  socket.on("op:undo", () => rooms.onUndo(socket));
  socket.on("op:redo", () => rooms.onRedo(socket));
});


httpServer.listen(PORT, () => {
  console.log(`✅ Server running on http://localhost:${PORT}`);
});
