import { getCanvasPoint } from "./utils.js";
import { openTextModal } from "./ui.js";

export function wirePointer(state) {
  state.canvas.addEventListener("pointerdown", (e) => {
    if (!state.joined) return;
    state.canvas.setPointerCapture(e.pointerId);
    state.pendingPoints = [];

    const p0 = getCanvasPoint(state, e);

    if (state.mode === "select") {
      state.selection = { bounds: { x1: p0.x, y1: p0.y, x2: p0.x, y2: p0.y } };
      state.drawing = true;
      state.redrawAll();
      return;
    }

    state.drawing = true;

    const meta = {
      strokeId: "s-" + Math.random().toString(36).slice(2, 9),
      userId: state.userId,
      tool: state.mode,
      color: state.colorEl ? state.colorEl.value : "#1f66ff",
      size: Number(state.sizeEl ? state.sizeEl.value : "40"),
      points: [],
      active: true,
    };
    if (state.mode === "shape") meta.shape = state.shapeType;

    // text
    if (state.mode === "text") {
      openTextModal(state).then((text) => {
        if (text == null) { state.drawing = false; return; }
        meta.text = text;
        meta.points.push(p0);
        state.strokes.set(meta.strokeId, meta);
        state.order.push(meta.strokeId);
        state.activeMap.set(meta.strokeId, true);
        state.emitBegin(meta);
        state.emitSegment(meta.strokeId, meta.points);
        state.drawTextStroke(meta);
        state.emitEnd(meta.strokeId);
        state.drawing = false;
      });
      return;
    }

    // image
    if (state.mode === "image" && state.pendingBitmap) {
      meta.tool = "image";
      meta.imageBitmap = state.pendingBitmap;
      meta.imageScale  = 0.5;
      meta.points.push(p0);

      state.strokes.set(meta.strokeId, meta);
      state.order.push(meta.strokeId);
      state.activeMap.set(meta.strokeId, true);

      state.emitBegin(meta);
      state.emitSegment(meta.strokeId, meta.points);
      state.drawImageStroke(meta);
      state.emitEnd(meta.strokeId);

      state.pendingBitmap = null;
      state.drawing = false;
      return;
    }

    // regular strokes
    state.strokes.set(meta.strokeId, meta);
    state.order.push(meta.strokeId);
    state.activeMap.set(meta.strokeId, true);
    state.emitBegin(meta);

    if (state.mode === "shape") {
      meta.points.push(p0, { ...p0 });
      state.emitSegment(meta.strokeId, meta.points);
      state.redrawAll();
    } else if (state.mode === "fill") {
      meta.points.push(p0);
      state.emitSegment(meta.strokeId, meta.points);
      state.fillAtPointBitmap(p0, meta.color);
      state.redrawAll();
      state.emitEnd(meta.strokeId);
      state.drawing = false;
      return;
    } else {
      meta.points.push(p0);
      state.segTimer = setInterval(() => flushSegment(state), 16);
      state.drawStroke(meta, 1);
    }
  });

  // pointermove
  state.canvas.addEventListener("pointermove", (e) => {
    if (state.mode === "select" && state.selection && state.drawing) {
      const cp = getCanvasPoint(state, e);
      state.selection.bounds.x2 = cp.x; state.selection.bounds.y2 = cp.y;
      state.redrawAll();
      return;
    }
    if (!state.drawing) return;

    const s = currentStroke(state); if (!s) return;

    if (state.mode === "shape") {
      const cp = getCanvasPoint(state, e);
      s.points[s.points.length - 1] = cp;
      state.emitSegment(s.strokeId, [cp]);
      state.redrawAll();
      return;
    }

    if (state.mode === "pencil" || state.mode === "pen" || state.mode === "brush" || state.mode === "eraser") {
      const cp = getCanvasPoint(state, e);
      s.points.push(cp);
      state.pendingPoints.push(cp);
      state.drawStroke(s, 1);
    }
  });

  // pointer up/cancel
  state.canvas.addEventListener("pointerup", () => endStroke(state));
  state.canvas.addEventListener("pointercancel", () => endStroke(state));
}

function currentStroke(state) {
  const id = state.order[state.order.length - 1];
  return state.strokes.get(id);
}
function flushSegment(state) {
  if (!state.drawing || state.pendingPoints.length === 0) return;
  const s = currentStroke(state); if (!s) { state.pendingPoints.length = 0; return; }
  state.emitSegment(s.strokeId, state.pendingPoints.splice(0, state.pendingPoints.length));
}
function endStroke(state) {
  if (!state.drawing) return;
  state.drawing = false;
  clearInterval(state.segTimer); state.segTimer = null;

  const s = currentStroke(state); if (!s) return;

  if (state.mode === "shape") {
    if (s.points.length < 2) s.points.push({ ...s.points[0] });
    state.emitSegment(s.strokeId, s.points.slice(-2));
    state.redrawAll();
  }
  state.emitEnd(s.strokeId);
}
