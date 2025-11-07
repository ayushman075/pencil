import type { Server, Socket } from "socket.io";
import { createState, type Point, type Stroke } from "../state/state.js";

/** ----- Types ----- */
type JoinMsg = {
  userId: string;
  roomId: string;
  displayName?: string;
};
type BeginMsg = {
  strokeId: string;
  userId: string;
  tool: Stroke["tool"];
  color: string; // client-sent; server will canonicalize color if needed
  size: number;
};
type SegmentMsg = { strokeId: string; points: Point[] };
type CursorMsg = { x: number; y: number; color?: string };

/** ----- Simple in-memory room store with metadata ----- */
type RoomMeta = { id: string; name: string; createdAt: string };
function makeId(prefix = "r") {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

export function createRoomsManager(io: Server) {
  // Keep metadata and room states together
  const metas = new Map<string, RoomMeta>();
  const rooms = new Map<string, ReturnType<typeof createState>>();

  // ensure there is at least one room
  if (metas.size === 0) {
    const id = makeId();
    metas.set(id, { id, name: "Lobby", createdAt: new Date().toISOString() });
    rooms.set(id, createState(id));
  }

  function ensure(roomId?: string) {
  let id = roomId || makeId();
  if (!rooms.has(id)) {
    if (!metas.has(id)) {
      metas.set(id, { id, name: `Canvas ${metas.size + 1}`, createdAt: new Date().toISOString() });
    }
    rooms.set(id, createState(id));
  }
  return rooms.get(id)!;
}


  /** ---------- HTTP controllers ---------- */
  function listRooms(_req: any, res: any) {
    const list = Array.from(metas.values()).map((m) => ({
      ...m,
      users: rooms.get(m.id)?.userCount() ?? 0,
    }));
    res.json(list);
  }

  function createRoom(req: any, res: any) {
    const name = (req.body?.name as string | undefined)?.trim();
    const id = makeId();
    const meta: RoomMeta = {
      id,
      name: name && name.length ? name : `Canvas ${metas.size + 1}`,
      createdAt: new Date().toISOString(),
    };
    metas.set(id, meta);
    rooms.set(id, createState(id));
    res.status(201).json(meta);
  }

  function deleteRoom(req: any, res: any) {
    const id = String(req.params.id);
    if (!metas.has(id)) return res.status(404).json({ error: "not found" });
    metas.delete(id);
    rooms.delete(id);
    res.json({ ok: true });
  }

  function get(roomId?: string) {
  return ensure(roomId);
}


  /** ---------- Socket handlers ---------- */
  function join(socket: Socket, msg: JoinMsg) {
    const { userId, roomId, displayName } = msg;
    const room = get(roomId);

    socket.data.userId = userId;
    socket.data.roomId = roomId;
    if (displayName) room.setUserName(userId, displayName);

    socket.join(roomId);
    room.addSocket(socket.id, userId, displayName);

    // broadcast presence
    io.to(roomId).emit("room:users", room.userCount());
    io.to(roomId).emit("room:userlist", room.getUserList());

    // full snapshot to newcomer
    socket.emit("state:full", room.snapshot());

    // send current cursors to newcomer so no refresh is needed
    for (const u of room.getUserList()) {
      if (u.lastCursor) {
        socket.emit("presence:cursor", {
          userId: u.userId,
          x: u.lastCursor.x,
          y: u.lastCursor.y,
          color: u.color,
        });
      }
    }

    socket.on("disconnect", () => {
      const r = get(roomId);
      r.removeSocket(socket.id);
      io.to(roomId).emit("room:users", r.userCount());
      io.to(roomId).emit("room:userlist", r.getUserList());
    });

    // allow client to manually request a fresh snapshot
    socket.on("request:state", () => {
      socket.emit("state:full", room.snapshot());
    });
  }

  // streamed drawing (begin / segment / end)
 function onBegin(socket: Socket, meta: BeginMsg) {
  const roomId = socket.data.roomId as string | undefined;
  if (!roomId) return;
  const room = get(roomId);
  room.beginStroke({ ...meta });
  socket.to(roomId).emit("draw:begin", { ...meta });
}

function onSegment(socket: Socket, seg: SegmentMsg) {
  const roomId = socket.data.roomId as string | undefined;
  if (!roomId || !Array.isArray(seg.points) || seg.points.length === 0) return;
  const room = get(roomId);
  room.addSegment(seg.strokeId, seg.points);
  socket.to(roomId).emit("draw:segment", seg);
}

function onEnd(socket: Socket, msg: { strokeId: string }) {
  const roomId = socket.data.roomId as string | undefined;
  if (!roomId) return;
  const room = get(roomId);
  room.endStroke(msg.strokeId);
  socket.to(roomId).emit("draw:end", msg);
}

function onUndo(socket: Socket) {
  const roomId = socket.data.roomId as string | undefined;
  const userId = socket.data.userId as string | undefined;
  if (!roomId || !userId) return;
  const room = get(roomId);
  const strokeId = room.undo(userId);
  if (strokeId) io.to(roomId).emit("op:tombstone", { strokeId, active: false });
}

function onRedo(socket: Socket) {
  const roomId = socket.data.roomId as string | undefined;
  const userId = socket.data.userId as string | undefined;
  if (!roomId || !userId) return;
  const room = get(roomId);
  const strokeId = room.redo(userId);
  if (strokeId) io.to(roomId).emit("op:tombstone", { strokeId, active: true });
}



 function onCursor(socket: Socket, c: CursorMsg) {
  const roomId = socket.data.roomId as string | undefined;
  const userId = socket.data.userId as string | undefined;
  if (!roomId || !userId) return; // not joined yet

  const room = get(roomId);
  room.updateCursor(userId, c.x, c.y);
  const color = room.getUserColor(userId);
  socket.to(roomId).emit("presence:cursor", { userId, x: c.x, y: c.y, color });
}



  return {
    // socket handlers
    join,
    onBegin,
    onSegment,
    onEnd,
    onCursor,
    onUndo,
    onRedo,
    // http controllers
    http: {
      listRooms,
      createRoom,
      deleteRoom,
    },
  };
}
