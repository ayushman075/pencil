import { hexToRgb, hexToRgba, computeVelocity, widthForVelocityClamped } from "./utils.js";


const _patternCache = new Map(); 

function getPencilPattern(ctx, color, scale = 1) {
  const key = `${color}|${scale}`;
  if (_patternCache.has(key)) return _patternCache.get(key);

  const s = Math.max(6, Math.floor(8 * scale));
  const off = document.createElement("canvas");
  off.width = s; off.height = s;
  const c = off.getContext("2d");

  c.fillStyle = "rgba(0,0,0,0)";
  c.fillRect(0, 0, s, s);

  c.strokeStyle = colorToRgba(color, 0.15);
  c.lineWidth = Math.max(0.75, 1 * scale);
  c.beginPath();
  c.moveTo(0, s * 0.6); c.lineTo(s * 0.6, 0);
  c.moveTo(s * 0.4, s); c.lineTo(s, s * 0.4);
  c.stroke();

  const pat = ctx.createPattern(off, "repeat");
  _patternCache.set(key, pat);
  return pat;
}

function colorToRgba(hex, a) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!m) return `rgba(0,0,0,${a})`;
  const r = parseInt(m[1], 16);
  const g = parseInt(m[2], 16);
  const b = parseInt(m[3], 16);
  return `rgba(${r},${g},${b},${a})`;
}

function jitter(p, amt = 0.35) {
  return {
    x: p.x + (Math.random() - 0.5) * amt,
    y: p.y + (Math.random() - 0.5) * amt,
    t: p.t
  };
}

export function attachDrawingAPI(state) {
  state.drawStroke = (s, lastN) => drawStroke(state, s, lastN);
  state.drawShapePath = (s) => drawShapePath(state, s);
  state.drawTextStroke = (s) => drawTextStroke(state, s);
  state.drawImageStroke = (s) => drawImageStroke(state, s);
  state.fillAtPointBitmap = (p, color) => fillAtPointBitmap(state, p, color);
  state.redrawAll = () => redrawAll(state);
}

function drawStroke(state, s, lastN) {
  const ctx = state.ctx;

  if (s.tool === "shape")  { drawShapePath(state, s); return; }
  if (s.tool === "text")   { drawTextStroke(state, s); return; }
  if (s.tool === "image")  { drawImageStroke(state, s); return; }
  if (s.tool === "fill")   { return; }

  // Compute segment window for incremental painting
  const n = s.points.length;
  const startIdx = lastN ? Math.max(0, n - lastN - 1) : 0;

  // --- Tool-specific looks ---
  if (s.tool === "pencil") {
    drawPencilStroke(ctx, s, startIdx);
    return;
  }

  if (s.tool === "pen") {
    drawPenStroke(ctx, s, startIdx);
    return;
  }

  if (s.tool === "brush") {
    drawWatercolorStroke(ctx, s, startIdx);
    return;
  }

  // Default fallback (marker)
  ctx.save();
  ctx.globalCompositeOperation = "source-over";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = s.size;
  ctx.strokeStyle = s.color;

  ctx.beginPath();
  for (let i = startIdx; i < n; i++) {
    const p = s.points[i];
    const prev = s.points[i - 1];
    if (!prev) ctx.moveTo(p.x, p.y);
    else {
      const midX = (prev.x + p.x) / 2;
      const midY = (prev.y + p.y) / 2;
      ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
    }
  }
  ctx.stroke();
  ctx.restore();
}


function drawPencilStroke(ctx, s, startIdx) {
  const n = s.points.length;
  if (n === 0) return;

  ctx.save();
  ctx.globalCompositeOperation = "source-over";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(0.8, s.size * 0.55);
  ctx.strokeStyle = colorToRgba(s.color, 0.35);

  ctx.beginPath();
  for (let i = startIdx; i < n; i++) {
    const p = jitter(s.points[i], 0.4);
    const prev = i > 0 ? jitter(s.points[i - 1], 0.4) : null;
    if (!prev) ctx.moveTo(p.x, p.y);
    else {
      const midX = (prev.x + p.x) / 2;
      const midY = (prev.y + p.y) / 2;
      ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
    }
  }
  ctx.stroke();

  const pat = getPencilPattern(ctx, s.color, Math.max(0.9, s.size / 40));
  ctx.strokeStyle = pat;
  ctx.globalAlpha = 0.4; // subtle overlay
  ctx.stroke();

  ctx.globalAlpha = 0.15;
  ctx.lineWidth = Math.max(0.6, s.size * 0.45);
  ctx.stroke();

  ctx.restore();
}

function drawPenStroke(ctx, s, startIdx) {
  const n = s.points.length;
  if (n === 0) return;

  ctx.save();
  ctx.globalCompositeOperation = "source-over";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(1, s.size * 0.8);
  ctx.strokeStyle = s.color;      
  ctx.globalAlpha = 1;            
  ctx.beginPath();
  for (let i = startIdx; i < n; i++) {
    const p = s.points[i];
    const prev = s.points[i - 1];
    if (!prev) ctx.moveTo(p.x, p.y);
    else {
      const midX = (prev.x + p.x) / 2;
      const midY = (prev.y + p.y) / 2;
      ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
    }
  }
  ctx.stroke();

  ctx.lineWidth = Math.max(0.5, (s.size * 0.8) * 0.6);
  ctx.globalAlpha = 0.7;
  ctx.stroke();

  ctx.restore();
}

function drawWatercolorStroke(ctx, s, startIdx) {
  const n = s.points.length;
  if (n === 0) return;

  ctx.save();
  ctx.globalCompositeOperation = "multiply";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = s.color;

  ctx.beginPath();
  for (let i = startIdx; i < n; i++) {
    const p = s.points[i];
    const prev = s.points[i - 1];
    if (!prev) {
      ctx.moveTo(p.x, p.y);
    } else {
      const midX = (prev.x + p.x) / 2;
      const midY = (prev.y + p.y) / 2;

      const dt = Math.max(1, p.t - prev.t);
      const v = Math.hypot(p.x - prev.x, p.y - prev.y) / dt;  
      const width = Math.max(1.2, s.size * (1 / (1 + 3.5 * v)));
      ctx.lineWidth = width;
      ctx.globalAlpha = 0.24; 
      ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
    }
  }
  ctx.stroke();

  ctx.shadowColor = s.color;
  ctx.shadowBlur = Math.min(18, s.size * 0.6);
  ctx.lineWidth = Math.max(2, s.size * 1.05);
  ctx.globalAlpha = 0.12;
  ctx.stroke();

  ctx.globalCompositeOperation = "source-over";
  ctx.shadowBlur = 0;
  ctx.lineWidth = Math.max(1, s.size * 0.8);
  ctx.globalAlpha = 0.18;

  ctx.stroke();
  ctx.restore();
}


function drawShapePath(state, s) {
  const ctx = state.ctx;
  if (!s.points.length) return;
  const a = s.points[0], b = s.points[s.points.length - 1];
  ctx.save();
  ctx.globalCompositeOperation = "source-over";
  ctx.lineWidth = s.size;
  ctx.strokeStyle = s.color;
  ctx.beginPath();
  if (s.shape === "line") {
    ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
  } else if (s.shape === "rect") {
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    const w = Math.abs(a.x - b.x), h = Math.abs(a.y - b.y);
    ctx.strokeRect(x, y, w, h);
  } else if (s.shape === "circle") {
    const r = Math.hypot(b.x - a.x, b.y - a.y);
    ctx.arc(a.x, a.y, r, 0, Math.PI * 2);
  } else if (s.shape === "triangle") {
    const midX = (a.x + b.x) / 2;
    ctx.moveTo(midX, a.y);
    ctx.lineTo(a.x, b.y);
    ctx.lineTo(b.x, b.y);
    ctx.closePath();
  }
  ctx.stroke();
  ctx.restore();
}

function drawTextStroke(state, s) {
  const ctx = state.ctx;
  if (!s.points.length) return;
  const p0 = s.points[0];
  ctx.save();
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = s.color;
  ctx.font = `${Math.max(10, s.size * 5)}px ui-sans-serif`;
  ctx.fillText(s.text || "", p0.x, p0.y);
  ctx.restore();
}

function drawImageStroke(state, s) {
  const ctx = state.ctx;
  if (!s.imageBitmap || !s.points.length) return;
  const p0 = s.points[0];
  const w = s.imageBitmap.width, h = s.imageBitmap.height;
  const sc = Math.max(0.25, s.imageScale || 0.5);
  ctx.drawImage(s.imageBitmap, p0.x, p0.y, w * sc, h * sc);
}

export function redrawAll(state) {
  const ctx = state.ctx;
  ctx.clearRect(0, 0, state.canvas.width, state.canvas.height);

  for (const id of state.order) {
    if (!state.activeMap.get(id)) continue;
    const s = state.strokes.get(id);
    if (!s) continue;

    if (s.tool === "fill") {
      const pt = s.points && s.points.length ? s.points[s.points.length - 1] : null;
      if (pt) fillAtPointBitmap(state, pt, s.color);
      continue;
    }
    if (s.tool === "text")  { drawTextStroke(state, s);  continue; }
    if (s.tool === "image") { drawImageStroke(state, s); continue; }
    if (s.tool === "shape") { drawShapePath(state, s);   continue; }
    drawStroke(state, s);
  }

  if (state.selection) drawSelectionOverlay(state);
}

function drawSelectionOverlay(state) {
  const ctx = state.ctx;
  const { x1, y1, x2, y2 } = state.selection.bounds;
  ctx.save();
  ctx.strokeStyle = "rgba(90,160,255,0.8)";
  ctx.setLineDash([8, 6]);
  ctx.lineWidth = 2;
  ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
  ctx.restore();
}

function fillAtPointBitmap(state, p, fillHex) {
  const ctx = state.ctx;
  const x = Math.round(p.x), y = Math.round(p.y);
  if (x < 0 || y < 0 || x >= state.canvas.width || y >= state.canvas.height) return;

  const img = ctx.getImageData(0, 0, state.canvas.width, state.canvas.height);
  const u8 = img.data;
  const data = new Uint32Array(u8.buffer);

  const rgb = hexToRgb(fillHex);
  if (!rgb) return;
  const fill32 = (255 << 24) | (rgb.b << 16) | (rgb.g << 8) | rgb.r;

  const idx0 = y * state.canvas.width + x;
  const target32 = data[idx0];
  if (target32 === fill32) { ctx.putImageData(img, 0, 0); return; }

  const stack = [idx0];
  let processed = 0;
  const MAX = 1_000_000;

  while (stack.length) {
    const i = stack.pop();
    if (i == null) continue;
    if (data[i] !== target32) continue;

    const rowStart = Math.floor(i / state.canvas.width) * state.canvas.width;
    let L = i, R = i;
    while (L >= rowStart && data[L] === target32) { data[L] = fill32; L--; if (++processed > MAX) break; }
    while (R < rowStart + state.canvas.width && data[R] === target32) { data[R] = fill32; R++; if (++processed > MAX) break; }

    const up = rowStart - state.canvas.width;
    const dn = rowStart + state.canvas.width;
    for (let j = L + 1; j < R; j++) {
      const col = j - rowStart;
      if (up >= 0 && data[up + col] === target32) stack.push(up + col);
      if (dn < state.canvas.width * state.canvas.height && data[dn + col] === target32) stack.push(dn + col);
    }
    if (processed > MAX) break;
  }
  ctx.putImageData(img, 0, 0);
}
