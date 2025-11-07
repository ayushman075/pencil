export type Point = { x: number; y: number; t: number };

export type Stroke = {
  strokeId: string;
  userId: string;
  tool: "brush" | "eraser" | "pencil" | "pen" | "fill" | "shape" | "image" | "text";
  color: string;
  size: number;
  points: Point[];
  active: boolean;
  // NEW optional meta
  shape?: "line" | "rect" | "circle" | "triangle";
  text?: string;
  imageScale?: number; // (we don't send bitmap via server; clients draw theirs)
};


export type RoomSnapshot = {
  strokes: Stroke[];
  tombstones: string[];
};

type Cursor = { x: number; y: number; color: string };

function hashColor(userId: string) {
  let h = 0;
  for (let i = 0; i < userId.length; i++) h = (h * 31 + userId.charCodeAt(i)) | 0;
  const hue = Math.abs(h) % 360;
  return `hsl(${hue}, 75%, 60%)`;
}

export function createState(roomId: string) {
  const strokes: Stroke[] = [];
  const strokesById = new Map<string, Stroke>();

  const sockets = new Map<string, { userId: string }>(); // socketId -> userId
  const userColors = new Map<string, string>(); // userId -> color
  const userNames = new Map<string, string>(); // userId -> displayName
  const cursors = new Map<string, Cursor>(); // userId -> cursor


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
      lastCursor: cursors.get(userId),
    }));
  }
  function updateCursor(userId: string, x: number, y: number) {
    const color = userColors.get(userId) || hashColor(userId);
    cursors.set(userId, { x, y, color });
  }

  // stroke streaming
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

  // per-user undo/redo
  function undo(userId: string) {
    for (let i = strokes.length - 1; i >= 0; i--) {
      const s = strokes[i];
      if (s && s.userId === userId && s.active) {
        s.active = false;
        return s.strokeId;
      }
    }
    return null;
  }
  function redo(userId: string) {
    for (let i = strokes.length - 1; i >= 0; i--) {
      const s = strokes[i];
      if (s && s.userId === userId && !s.active) {
        s.active = true;
        return s.strokeId;
      }
    }
    return null;
  }

  function snapshot(): RoomSnapshot {
    return {
      strokes,
      tombstones: strokes.filter((s) => !s.active).map((s) => s.strokeId),
    };
  }

  function getUserColor(userId: string) {
    return userColors.get(userId) || hashColor(userId);
  }
  function setUserName(userId: string, name: string) {
    userNames.set(userId, name);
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
    undo,
    redo,
    snapshot,
  };
}
