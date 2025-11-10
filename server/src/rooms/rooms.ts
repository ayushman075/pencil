import type { Server, Socket } from "socket.io";
import { createState, type Point, type Stroke } from "../state/state.js";

type JoinMsg = {
  userId: string;
  roomId: string;
  displayName?: string;
};
type BeginMsg = {
  strokeId: string;
  userId: string;
  tool: Stroke["tool"];
  color: string;
  size: number;
  shape?: Stroke["shape"];
  text?: string;
};
type SegmentMsg = { strokeId: string; points: Point[] };
type EndMsg = { strokeId: string };
type CursorMsg = { x: number; y: number };

type RoomMeta = { id: string; name: string; createdAt: string };

type OpBegin = { seq: number; type: "begin"; roomId: string; meta: BeginMsg };
type OpSegment = { seq: number; type: "segment"; roomId: string; seg: SegmentMsg };
type OpEnd = { seq: number; type: "end"; roomId: string; msg: EndMsg };
type OpTombstone = { seq: number; type: "tombstone"; roomId: string; strokeId: string; active: boolean };
type RoomOp = OpBegin | OpSegment | OpEnd | OpTombstone;

const OPLOG_LIMIT = 5000; 

function makeId(prefix = "r") {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

export function createRoomsManager(io: Server) {
  const metas = new Map<string, RoomMeta>();
  const rooms = new Map<string, ReturnType<typeof createState>>();

  const nextOpSeq = new Map<string, number>(); 
  const opLogs = new Map<string, RoomOp[]>(); 

  function initRoomTracking(roomId: string) {
    if (!nextOpSeq.has(roomId)) nextOpSeq.set(roomId, 1);
    if (!opLogs.has(roomId)) opLogs.set(roomId, []);
  }

  function getSeq(roomId: string) {
    initRoomTracking(roomId);
    const cur = nextOpSeq.get(roomId)!;
    nextOpSeq.set(roomId, cur + 1);
    return cur;
  }

  function appendOp(roomId: string, op: RoomOp) {
    initRoomTracking(roomId);
    const log = opLogs.get(roomId)!;
    log.push(op);
    if (log.length > OPLOG_LIMIT) log.splice(0, log.length - OPLOG_LIMIT);
  }


  if (metas.size === 0) {
    const id = makeId();
    metas.set(id, { id, name: "Lobby", createdAt: new Date().toISOString() });
    rooms.set(id, createState(id));
    initRoomTracking(id);
  }

  function ensure(roomId?: string) {
    const id = roomId && roomId.length ? roomId : makeId();
    if (!rooms.has(id)) {
      if (!metas.has(id)) metas.set(id, { id, name: `Canvas ${metas.size + 1}`, createdAt: new Date().toISOString() });
      rooms.set(id, createState(id));
      initRoomTracking(id);
    }
    return rooms.get(id)!;
  }
  function get(roomId: string) {
    return ensure(roomId);
  }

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
    initRoomTracking(id);
    res.status(201).json(meta);
  }
  function deleteRoom(req: any, res: any) {
    const id = String(req.params.id);
    if (!metas.has(id)) return res.status(404).json({ error: "not found" });
    metas.delete(id);
    rooms.delete(id);
    nextOpSeq.delete(id);
    opLogs.delete(id);
    res.json({ ok: true });
  }

  function join(socket: Socket, msg: JoinMsg) {
    const { userId, roomId, displayName } = msg;

    if (!roomId || typeof roomId !== "string") throw new Error("roomId missing/invalid");
    if (!userId || typeof userId !== "string") throw new Error("userId missing/invalid");

    const room = get(roomId);
    initRoomTracking(roomId);

    socket.data.userId = userId;
    socket.data.roomId = roomId;
    if (displayName) room.setUserName(userId, displayName);

    socket.join(roomId);
    room.addSocket(socket.id, userId, displayName);

    io.to(roomId).emit("room:users", room.userCount());
    io.to(roomId).emit("room:userlist", room.getUserList());

    // full snapshot + current seq watermark
    const seq = (nextOpSeq.get(roomId) ?? 1) - 1; 
    socket.emit("state:full", { ...room.snapshot(), seq });

    // send existing cursors to newcomer (with names)
    for (const u of room.getUserList()) {
      if (u.lastCursor) {
        socket.emit("presence:cursor", {
          userId: u.userId,
          x: u.lastCursor.x,
          y: u.lastCursor.y,
          color: u.color,
          name: u.name,
        });
      }
    }

    socket.once("disconnect", () => {
      const r = get(roomId);
      r.removeSocket(socket.id);
      io.to(roomId).emit("room:users", r.userCount());
      io.to(roomId).emit("room:userlist", r.getUserList());
    });

    // full resync on-demand
    socket.on("request:state", () => {
      const seq2 = (nextOpSeq.get(roomId) ?? 1) - 1;
      socket.emit("state:full", { ...room.snapshot(), seq: seq2 });
    });

    // fast anti-entropy: ops since a given seq (rolling log)
    socket.on("sync:since", (payload: { since: number }) => {
      const since = Math.max(0, Number(payload?.since) || 0);
      const log = opLogs.get(roomId) || [];
      const ops = log.filter((o) => o.seq > since);
      socket.emit("state:ops", ops);
    });
  }

  /** streamed drawing */
  function onBegin(socket: Socket, meta: BeginMsg) {
    const roomId = socket.data.roomId as string;
    const room = get(roomId);
    const seq = getSeq(roomId);

    const strokeData = meta.shape === undefined ? { ...meta, shape: "line" as Stroke["shape"] } : { ...meta };
    room.beginStroke(strokeData as Omit<Stroke, "points" | "active">);

    const op: OpBegin = { seq, type: "begin", roomId, meta };
    appendOp(roomId, op);
    socket.to(roomId).emit("draw:begin", { ...meta, seq });
  }

  function onSegment(socket: Socket, seg: SegmentMsg) {
    const roomId = socket.data.roomId as string;
    const room = get(roomId);
    if (!Array.isArray(seg.points) || seg.points.length === 0) return;

    const seq = getSeq(roomId);
    room.addSegment(seg.strokeId, seg.points);

    const op: OpSegment = { seq, type: "segment", roomId, seg };
    appendOp(roomId, op);
    socket.to(roomId).emit("draw:segment", { ...seg, seq });
  }

  function onEnd(socket: Socket, msg: EndMsg) {
    const roomId = socket.data.roomId as string;
    const room = get(roomId);
    const seq = getSeq(roomId);
    room.endStroke(msg.strokeId);

    const op: OpEnd = { seq, type: "end", roomId, msg };
    appendOp(roomId, op);
    socket.to(roomId).emit("draw:end", { ...msg, seq });
  }

  /** presence cursor (+name for tooltip) */
  function onCursor(socket: Socket, c: CursorMsg) {
    const roomId = socket.data.roomId as string | undefined;
    const userId = socket.data.userId as string | undefined;
    if (!roomId || !userId) return; // ignore pre-join noise

    const room = get(roomId);
    room.updateCursor(userId, c.x, c.y);
    const color = room.getUserColor(userId);
    const nameList = room.getUserList();
    const item = nameList.find((u) => u.userId === userId);
    const name = item?.name || userId;

    socket.to(roomId).emit("presence:cursor", { userId, x: c.x, y: c.y, color, name });
  }

  /** personal undo/redo (tombstone ops with seq) */
  function onUndo(socket: Socket) {
    const roomId = socket.data.roomId as string;
    const room = get(roomId);
    const userId = socket.data.userId as string;
    const strokeId = room.undo(userId);
    if (strokeId) {
      const seq = getSeq(roomId);
      const op: OpTombstone = { seq, type: "tombstone", roomId, strokeId, active: false };
      appendOp(roomId, op);
      io.to(roomId).emit("op:tombstone", { strokeId, active: false, seq });
    }
  }
  function onRedo(socket: Socket) {
    const roomId = socket.data.roomId as string;
    const room = get(roomId);
    const userId = socket.data.userId as string;
    const strokeId = room.redo(userId);
    if (strokeId) {
      const seq = getSeq(roomId);
      const op: OpTombstone = { seq, type: "tombstone", roomId, strokeId, active: true };
      appendOp(roomId, op);
      io.to(roomId).emit("op:tombstone", { strokeId, active: true, seq });
    }
  }

  /** global undo/redo (also tombstone ops) */
  function onGlobalUndo(socket: Socket) {
    const roomId = socket.data.roomId as string;
    const room = get(roomId);
    const id = room.globalUndo();
    if (id) {
      const seq = getSeq(roomId);
      const op: OpTombstone = { seq, type: "tombstone", roomId, strokeId: id, active: false };
      appendOp(roomId, op);
      io.to(roomId).emit("op:tombstone", { strokeId: id, active: false, seq });
    }
  }
  function onGlobalRedo(socket: Socket) {
    const roomId = socket.data.roomId as string;
    const room = get(roomId);
    const id = room.globalRedo();
    if (id) {
      const seq = getSeq(roomId);
      const op: OpTombstone = { seq, type: "tombstone", roomId, strokeId: id, active: true };
      appendOp(roomId, op);
      io.to(roomId).emit("op:tombstone", { strokeId: id, active: true, seq });
    }
  }

  /** latency ping (echo back) */
  function onLatencyPing(socket: Socket, msg: { t: number }) {
    socket.emit("latency:pong", { t: msg.t, serverTs: Date.now() });
  }

  return {
    // sockets
    join,
    onBegin,
    onSegment,
    onEnd,
    onCursor,
    onUndo,
    onRedo,
    onGlobalUndo,
    onGlobalRedo,
    onLatencyPing,
    onPingTs: () => {},

    // http
    http: { listRooms, createRoom, deleteRoom },
  };
}
