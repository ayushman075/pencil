import { beginHeader } from "./utils.js";

export function setupSocket(state) {
  state.socket = io({ transports: ["websocket"] });

  state.socket.on("connect", () => {
    const payload = { userId: state.userId, roomId: state.roomId, displayName: state.displayName };
    state.socket.emit("hello", payload, (ack) => {
      if (ack && ack.ok) state.joined = true;
      else console.error("[client] join failed:", ack && ack.error);
    });
  });
  state.socket.on("connect_error", (err) => console.error("[client] connect_error:", err));

  state.socket.on("state:full", (snap) => {
    state.strokes.clear(); state.order.length = 0; state.activeMap.clear();
    const list = snap.strokes || [];
    for (const s of list) {
      const ss = { ...s, __applied: false };
      state.strokes.set(ss.strokeId, ss);
      state.order.push(ss.strokeId);
      state.activeMap.set(ss.strokeId, ss.active !== false);
    }
    state.lastSeq = Number(snap.seq || 0);
    state.redrawAll();
    state.joined = true;
  });

  state.socket.on("state:ops", (ops) => {
    if (!Array.isArray(ops) || ops.length === 0) return;
    for (const op of ops) {
      applyOp(state, op);
      state.lastSeq = Math.max(state.lastSeq, Number(op.seq || 0));
    }
    state.syncing = false;
    state.redrawAll();
  });

  state.socket.on("draw:begin", (meta) => {
    const seq = Number(meta.seq || 0);
    if (!ensureInOrder(state, seq)) return;
    const s = { ...meta, points: [], active: true, __applied: false };
    state.strokes.set(meta.strokeId, s);
    state.order.push(meta.strokeId);
    state.activeMap.set(meta.strokeId, true);
    state.lastSeq = Math.max(state.lastSeq, seq);
  });

  state.socket.on("draw:segment", (seg) => {
    const seq = Number(seg.seq || 0);
    if (!ensureInOrder(state, seq)) return;

    const s = state.strokes.get(seg.strokeId);
    if (!s) { state.lastSeq = Math.max(state.lastSeq, seq); return; }

    if (s.tool === "fill" || s.tool === "text" || s.tool === "image") {
      s.points = seg.points.slice(-1);
    } else if (s.tool === "shape") {
      if (s.points.length === 0) s.points.push(...seg.points);
      else s.points[s.points.length - 1] = seg.points[seg.points.length - 1];
      state.redrawAll();
    } else {
      s.points.push(...seg.points);
      state.drawStroke(s, seg.points.length);
    }
    state.lastSeq = Math.max(state.lastSeq, seq);
  });

  state.socket.on("draw:end", (msg) => {
    const seq = Number(msg.seq || 0);
    if (!ensureInOrder(state, seq)) return;

    const s = state.strokes.get(msg.strokeId);
    if (!s) { state.lastSeq = Math.max(state.lastSeq, seq); return; }
    if (s.tool === "shape") {
      if (s.points.length < 2) s.points.push({ ...s.points[0] });
      else if (s.points.length > 2) s.points = [s.points[0], s.points[s.points.length - 1]];
      state.redrawAll();
    } else if (s.tool === "fill" || s.tool === "text" || s.tool === "image") {
      state.redrawAll();
    }
    state.lastSeq = Math.max(state.lastSeq, seq);
  });

  state.socket.on("op:tombstone", ({ strokeId, active, seq }) => {
    const s = Number(seq || 0);
    if (!ensureInOrder(state, s)) return;
    state.activeMap.set(strokeId, !!active);
    state.lastSeq = Math.max(state.lastSeq, s);
    state.redrawAll();
  });

  state.undoBtn  && (state.undoBtn.onclick  = () => state.socket.emit("op:undo"));
  state.redoBtn  && (state.redoBtn.onclick  = () => state.socket.emit("op:redo"));
  state.gUndoBtn && (state.gUndoBtn.onclick = () => state.socket.emit("op:globalUndo"));
  state.gRedoBtn && (state.gRedoBtn.onclick = () => state.socket.emit("op:globalRedo"));

  if (state.imageInput) {
    state.imageInput.onchange = async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      state.pendingBitmap = await createImageBitmap(file);
      document.querySelectorAll("#toolbar .tool, #toolbarMini .tool").forEach((b) => b.classList.remove("active"));
      const imgBtn = document.querySelector('#toolbar .tool[data-tool="image"], #toolbarMini .tool[data-tool="image"]');
      if (imgBtn) imgBtn.classList.add("active");
      state.mode = "image";
    };
  }

  state.emitBegin = (meta) => state.socket.emit("draw:begin", beginHeader(meta));
  state.emitSegment = (strokeId, points) => state.socket.emit("draw:segment", { strokeId, points });
  state.emitEnd = (strokeId) => state.socket.emit("draw:end", { strokeId });
}

function ensureInOrder(state, seq) {
  if (!seq) return true;
  if (seq === state.lastSeq + 1) return true;
  if (seq <= state.lastSeq) return true;
  if (!state.syncing) {
    state.syncing = true;
    state.socket.emit("sync:since", { since: state.lastSeq });
  }
  return false;
}
function applyOp(state, op) {
  switch (op.type) {
    case "begin": {
      const meta = op.meta;
      const s = { ...meta, points: [], active: true, __applied: false };
      state.strokes.set(meta.strokeId, s);
      state.order.push(meta.strokeId);
      state.activeMap.set(meta.strokeId, true);
      break;
    }
    case "segment": {
      const seg = op.seg;
      const s = state.strokes.get(seg.strokeId);
      if (!s) break;
      if (s.tool === "fill" || s.tool === "text" || s.tool === "image") {
        s.points = seg.points.slice(-1);
      } else if (s.tool === "shape") {
        if (s.points.length === 0) s.points.push(...seg.points);
        else s.points[s.points.length - 1] = seg.points[seg.points.length - 1];
      } else {
        s.points.push(...seg.points);
      }
      break;
    }
    case "end": {
      const msg = op.msg;
      const s = state.strokes.get(msg.strokeId);
      if (!s) break;
      if (s.tool === "shape") {
        if (s.points.length < 2) s.points.push({ ...s.points[0] });
        else if (s.points.length > 2) s.points = [s.points[0], s.points[s.points.length - 1]];
      }
      break;
    }
    case "tombstone": {
      state.activeMap.set(op.strokeId, !!op.active);
      break;
    }
  }
}
