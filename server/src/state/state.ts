export type Point = { x: number; y: number; t: number };

export type Stroke = {
  strokeId: string;
  userId: string;
  tool: "brush" | "eraser" | "pencil" | "pen" | "fill" | "shape" | "image" | "text";
  color: string;
  size: number;
  points: Point[];
  active: boolean;       // tombstone flag: true = visible, false = hidden
  // optional metadata for special tools:
  shape?: "line" | "rect" | "circle" | "triangle";
  text?: string;
};

export type RoomSnapshot = {
  strokes: Stroke[];
  tombstones: string[]; // compatibility (ids where active=false)
};

type Cursor = { x: number; y: number; color: string; name: string };

function hashColor(userId: string) {
  let h = 0;
  for (let i = 0; i < userId.length; i++) h = (h * 31 + userId.charCodeAt(i)) | 0;
  const hue = Math.abs(h) % 360;
  return `hsl(${hue}, 75%, 60%)`;
}

/** Single room state */
export function createState(roomId: string) {
  const strokes: Stroke[] = [];
  const strokesById = new Map<string, Stroke>();

  // presence and user metadata
  const sockets = new Map<string, { userId: string }>();          // socketId -> userId
  const userColors = new Map<string, string>();                    // userId -> color
  const userNames = new Map<string, string>();                     // userId -> displayName
  const cursors = new Map<string, Cursor>();                       // userId -> cursor

  // global undo/redo stack (order of globally tombstoned strokes)
   const globalUndone: string[] = []; // push strokeId on global undo, pop on global redo

  /** Presence */
  function addSocket(socketId: string, userId: string, displayName?: string) {
    sockets.set(socketId, { userId });
    if (!userColors.has(userId)) userColors.set(userId, hashColor(userId));
    if (displayName) userNames.set(userId, displayName);
  }
  function removeSocket(socketId: string) {
    sockets.delete(socketId);
  }
  function userCount() {
    return new Set(Array.from(sockets.values()).map((s) => s.userId)).size;
  }
  function getUserList() {
    const counts = new Map<string, number>();
    for (const { userId } of sockets.values()) {
      counts.set(userId, (counts.get(userId) || 0) + 1);
    }
    return Array.from(counts.entries()).map(([userId, socketCount]) => ({
      userId,
      name: userNames.get(userId) || userId,
      color: userColors.get(userId) || hashColor(userId),
      socketCount,
      lastCursor: cursors.get(userId) ? { x: cursors.get(userId)!.x, y: cursors.get(userId)!.y } : undefined,
    }));
  }
  function updateCursor(userId: string, x: number, y: number) {
    const color = userColors.get(userId) || hashColor(userId);
    const name = userNames.get(userId) || userId;
    cursors.set(userId, { x, y, color, name });
  }
  function getUserColor(userId: string) {
    return userColors.get(userId) || hashColor(userId);
  }
  function setUserName(userId: string, name: string) {
    userNames.set(userId, name);
  }

  /** Stroke streaming */
  function beginStroke(meta: Omit<Stroke, "points" | "active">) {
    const s: Stroke = { ...meta, points: [], active: true };
    strokes.push(s);
    strokesById.set(s.strokeId, s);
    return s;
  }
  function addSegment(strokeId: string, pts: Point[]) {
    const s = strokesById.get(strokeId);
    if (!s) return false;
    s.points.push(...pts);
    return true;
  }
  function endStroke(strokeId: string) {
    return strokesById.has(strokeId);
  }

function undo(userId: string) {
    for (let i = strokes.length - 1; i >= 0; i--) {
      const s = strokes[i];
      if (!s) continue;
      if (s.userId === userId && s.active) {
        s.active = false;
        // also record for global redo if you want global redo to restore it
        globalUndone.push(s.strokeId);
        return s.strokeId;
      }
    }
    return null;
  }


  function redo(userId: string) {
    for (let i = strokes.length - 1; i >= 0; i--) {
      const s = strokes[i];
      if (!s) continue;
      if (s.userId === userId && !s.active) {
        s.active = true;
        // remove from globalUndone if present (optional)
        const idx = globalUndone.lastIndexOf(s.strokeId);
        if (idx !== -1) globalUndone.splice(idx, 1);
        return s.strokeId;
      }
    }
    return null;
  }


  /** Global undo/redo (across all users) using a simple stack */
 function globalUndo() {
    for (let i = strokes.length - 1; i >= 0; i--) {
      const s = strokes[i];
      if (!s) continue;
      if (s.active) {
        s.active = false;
        globalUndone.push(s.strokeId);
        return s.strokeId;
      }
    }
    return null;
  }
 function globalRedo() {
    while (globalUndone.length) {
      const id = globalUndone.pop()!;
      const s = strokesById.get(id);
      if (s && !s.active) {
        s.active = true;
        return s.strokeId;
      }
    }
    return null;
  }


  /** Snapshot */
  function snapshot(): RoomSnapshot {
    return {
      strokes,
      tombstones: strokes.filter((s) => !s.active).map((s) => s.strokeId),
    };
  }

  return {
    roomId,
    // presence
    addSocket,
    removeSocket,
    userCount,
    getUserList,
    updateCursor,
    getUserColor,
    setUserName,
    // strokes
    beginStroke,
    addSegment,
    endStroke,
    // undo/redo
     undo, redo,
    globalUndo, globalRedo,
    // snapshot
    snapshot,
  };
}
