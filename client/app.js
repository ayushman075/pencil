(function () {
  // ====== Params / Identity ======
  const params = new URLSearchParams(location.search);
  const roomId = params.get("room") || "lobby";
  const displayName = localStorage.getItem("displayName") || "Anon-" + Math.random().toString(36).slice(2, 6);
  const userId = "u-" + Math.random().toString(36).slice(2, 8);

  // ====== State ======
  const strokes = new Map();   // strokeId -> stroke
  const order = [];            // draw order
  const activeMap = new Map(); // strokeId -> boolean
  const remoteCursors = new Map(); // userId -> DOM marker

  let drawing = false;
  let pendingPoints = [];
  let segTimer = null;

  // selection & dragging
  let selection = null; // {bounds:{x1,y1,x2,y2}, strokeIds:Set}
  let draggingSel = false;
  let lastDrag = null;

  let mode = "pencil";  // default tool name is "pencil"
  let shapeType = "line";
  let pendingBitmap = null; // for image insert

  // ====== UI ======
  const stage = document.getElementById("stage");
  const canvas = document.getElementById("canvas");
  const ctx = canvas.getContext("2d");

  const colorEl = document.getElementById("color");
  const sizeEl = document.getElementById("size");
  const shapeTypeEl = document.getElementById("shapeType");
  const onlineCount = document.getElementById("onlineCount");
  const userList = document.getElementById("userList");
  const undoBtn = document.getElementById("undo");
  const redoBtn = document.getElementById("redo");
  const imageInput = document.getElementById("imageInput");
  const roomIdEl = document.getElementById("roomId");
  const copyBtn = document.getElementById("copyId");

  if (roomIdEl) roomIdEl.textContent = roomId;
  if (copyBtn) {
    copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(roomId);
        copyBtn.textContent = "Copied!";
        setTimeout(() => (copyBtn.textContent = "Copy ID"), 800);
      } catch {}
    };
  }

  // ====== Toolbar wiring ======
  if (shapeTypeEl) shapeTypeEl.onchange = () => (shapeType = shapeTypeEl.value);

  document.querySelectorAll('#toolbar .tool').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('#toolbar .tool').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const t = btn.dataset.tool;
      if (!t) return;
      mode = t;
      if (mode === "select") { /* keep old selection, allow dragging */ }
      if (mode === "image") imageInput && imageInput.click();
    };
    if (btn.dataset.tool === mode) btn.classList.add('active');
  });

  // Lighter defaults
  if (sizeEl) {
    sizeEl.min = "1";
    sizeEl.max = "30";
    sizeEl.value = "2";
  }

  // ====== Geometry helpers (CSS→bitmap scale; scroll-aware) ======
  function getScale() {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return { scaleX, scaleY, rect };
  }

  function getCanvasPoint(evt) {
    const { scaleX, scaleY, rect } = getScale();
    const x = (evt.clientX - rect.left + stage.scrollLeft) * scaleX;
    const y = (evt.clientY - rect.top  + stage.scrollTop)  * scaleY;
    return { x, y, t: Date.now() };
  }

  function pointInBounds(p, b) {
    const l = Math.min(b.x1, b.x2), r = Math.max(b.x1, b.x2);
    const t = Math.min(b.y1, b.y2), btm = Math.max(b.y1, b.y2);
    return p.x >= l && p.x <= r && p.y >= t && p.y <= btm;
  }

  // Keep a big bitmap; only adjust CSS size so pixels aren't cleared on resize
  function fitCanvasCss() {
    const cssW = stage.clientWidth;
    const cssH = stage.clientHeight;
    canvas.style.width  = Math.max(800, cssW) + "px";
    canvas.style.height = Math.max(600, cssH) + "px";
  }
  window.addEventListener("resize", () => {
    fitCanvasCss();
    redrawAll(); // re-render from model
  });
  fitCanvasCss();

  // ====== Socket ======
  const socket = io({ transports: ["websocket"] });

  socket.on("connect", () => {
    const payload = { userId, roomId, displayName };
    socket.emit("hello", payload);
  });

  socket.on("connect_error", (err) => console.error("[client] connect_error:", err));

  // snapshot from server
  socket.on("state:full", (snap) => {
    strokes.clear(); order.length = 0; activeMap.clear();
    for (const s of snap.strokes) {
      const ss = { ...s, __applied: false };
      strokes.set(ss.strokeId, ss);
      order.push(ss.strokeId);
      activeMap.set(ss.strokeId, ss.active !== false);
    }
    redrawAll();
  });

  // presence list & colors
  socket.on("room:users", (n) => (onlineCount.textContent = String(n)));
  socket.on("room:userlist", (list) => {
    userList.innerHTML = "";
    list.forEach((u) => {
      const el = document.createElement("div");
      el.className = "userItem";
      el.style.background = "rgba(255,255,255,0.05)";
      el.style.border = "1px solid rgba(255,255,255,0.08)";
      el.style.color = "#cfe1ff";
      el.innerHTML = `<div style="display:flex;align-items:center;gap:8px">
          <div style="width:10px;height:10px;border-radius:50%;background:${u.color};box-shadow:0 0 8px ${u.color}"></div>
          <div>${(u.name || u.userId) + (u.userId === userId ? " (You)" : "")}</div>
          <div style="margin-left:auto; opacity:.7; font-size:12px">${u.socketCount} conn</div>
        </div>`;
      el.onclick = () => { if (u.lastCursor) focusHighlight(u.lastCursor.x, u.lastCursor.y, u.color); };
      userList.appendChild(el);
    });
  });

  // presence cursor (rendered in page coords using scale & scroll)
  socket.on("presence:cursor", (c) => {
    const { scaleX, scaleY } = getScale();
    let m = remoteCursors.get(c.userId);
    if (!m) {
      m = document.createElement("div");
      m.className = "rc"; // styled in canvas.html
      document.body.appendChild(m);
      remoteCursors.set(c.userId, m);
    }
    m.style.background = c.color || "#000";
    m.style.left = (c.x/scaleX - stage.scrollLeft) + "px";
    m.style.top  = (c.y/scaleY - stage.scrollTop)  + "px";
  });

  // streamed drawing from others
  socket.on("draw:begin", (meta) => {
    const s = { ...meta, points: meta.points || [], active: true, __applied: false };
    strokes.set(meta.strokeId, s);
    order.push(meta.strokeId);
    activeMap.set(meta.strokeId, true);
  });

  socket.on("draw:segment", (seg) => {
    const s = strokes.get(seg.strokeId);
    if (!s) return;

    // SPECIAL HANDLING
    if (s.tool === "shape") {
      // remote rubber-banding: update tail, don't append duplicates
      if (s.points.length === 0) {
        s.points.push(...seg.points);
      } else if (seg.points.length === 1) {
        s.points[s.points.length - 1] = seg.points[0];
      } else if (seg.points.length >= 2) {
        s.points = [s.points[0], seg.points[seg.points.length - 1]];
      }
      redrawAll();
      return;
    }

    if (s.tool === "fill") {
      // keep only latest seed
      s.points = seg.points.slice(-1);
      return;
    }

    if (s.tool === "text") {
      if (s.points.length === 0) s.points.push(...seg.points);
      else s.points[0] = seg.points[0];
      redrawAll();
      return;
    }

    // Default: freehand tools append
    s.points.push(...seg.points);
    drawStroke(s, seg.points.length);
  });

  socket.on("draw:end", (msg) => {
    const s = strokes.get(msg.strokeId);
    if (!s) return;

    if (s.tool === "shape") {
      // normalize to exactly two points
      if (s.points.length < 2 && s.points.length > 0) {
        s.points.push({ ...s.points[0] });
      } else if (s.points.length > 2) {
        s.points = [s.points[0], s.points[s.points.length - 1]];
      }
      redrawAll();
      return;
    }

    if (s.tool === "fill") {
      if (!s.__applied && s.points.length) {
        floodFillAtPoint(s.points[s.points.length - 1], s.color);
        s.__applied = true;
      }
      return;
    }

    if (s.tool === "text") {
      redrawAll();
      return;
    }
  });

  socket.on("op:tombstone", ({ strokeId, active }) => { activeMap.set(strokeId, !!active); redrawAll(); });

  // ====== Draw routines ======
  function drawStroke(s, lastN) {
    // One-shot tools skip generic polyline
    if (s.tool === "shape") { drawShapePath(s); return; }
    if (s.tool === "text")  { drawTextStroke(s); return; }
    if (s.tool === "image") { drawImageStroke(s); return; }
    if (s.tool === "fill")  { return; }

    const n = s.points.length;
    const startIdx = lastN ? Math.max(0, n - lastN - 1) : 0;

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (s.tool === "eraser") {
      ctx.globalCompositeOperation = "destination-out";
      ctx.lineWidth = s.size;
      ctx.strokeStyle = "rgba(0,0,0,1)";
    } else if (s.tool === "brush") {
      // watercolor-like
      ctx.globalCompositeOperation = "multiply";
      ctx.lineWidth = s.size * 1.1;
      ctx.strokeStyle = hexToRgba(s.color, 0.16);
    } else if (s.tool === "pen") {
      ctx.globalCompositeOperation = "source-over";
      ctx.lineWidth = Math.max(1, s.size * 0.7);
      ctx.strokeStyle = s.color;
    } else if (s.tool === "pencil") {
      ctx.globalCompositeOperation = "source-over";
      ctx.lineWidth = s.size * 0.6;
      ctx.strokeStyle = hexToRgba(s.color, 0.6);
    } else {
      ctx.globalCompositeOperation = "source-over";
      ctx.lineWidth = s.size;
      ctx.strokeStyle = s.color;
    }

    ctx.beginPath();
    for (let i = startIdx; i < n; i++) {
      const p = s.points[i];
      const prev = s.points[i - 1];
      if (!prev) ctx.moveTo(p.x, p.y);
      else {
        const jx = (s.tool === "brush") ? (Math.random() - 0.5) * s.size * 0.2 : 0;
        const jy = (s.tool === "brush") ? (Math.random() - 0.5) * s.size * 0.2 : 0;
        const midX = (prev.x + p.x) / 2 + jx;
        const midY = (prev.y + p.y) / 2 + jy;
        ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawShapePath(s) {
    if (s.points.length === 0) return;
    const a = s.points[0], b = s.points[Math.max(0, s.points.length-1)];
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    ctx.lineWidth = s.size;
    ctx.strokeStyle = s.color;
    ctx.beginPath();
    if (s.shape === "line") {
      ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
    } else if (s.shape === "rect") {
      const x = Math.min(a.x,b.x), y = Math.min(a.y,b.y), w = Math.abs(a.x-b.x), h = Math.abs(a.y-b.y);
      ctx.strokeRect(x,y,w,h);
    } else if (s.shape === "circle") {
      const r = Math.hypot(b.x-a.x, b.y-a.y);
      ctx.arc(a.x, a.y, r, 0, Math.PI*2);
    } else if (s.shape === "triangle") {
      const midX = (a.x+b.x)/2;
      ctx.moveTo(midX, a.y);
      ctx.lineTo(a.x, b.y);
      ctx.lineTo(b.x, b.y);
      ctx.closePath();
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawTextStroke(s) {
    if (!s.points.length) return;
    const p0 = s.points[0];
    ctx.save();
    ctx.fillStyle = s.color;
    ctx.font = `${Math.max(10, s.size*5)}px ui-sans-serif`;
    ctx.fillText(s.text || "", p0.x, p0.y);
    ctx.restore();
  }

  function drawImageStroke(s) {
    if (!s.imageBitmap || !s.points.length) return;
    const p0 = s.points[0];
    const w = s.imageBitmap.width, h = s.imageBitmap.height;
    const scale = Math.max(0.25, s.imageScale || 0.5);
    ctx.drawImage(s.imageBitmap, p0.x, p0.y, w*scale, h*scale);
  }

  function redrawAll() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Re-apply any fill strokes that haven't yet been applied on this client
    for (const id of order) {
      const s = strokes.get(id);
      if (!s) continue;
      if (s.tool === "fill" && !s.__applied && s.points && s.points.length) {
        floodFillAtPoint(s.points[s.points.length - 1], s.color);
        s.__applied = true;
      }
    }

    for (const id of order) {
      if (activeMap.get(id)) {
        const s = strokes.get(id);
        if (s) drawStroke(s);
      }
    }

    if (selection) drawSelectionOverlay();
  }

  function drawSelectionOverlay(){
    const { x1,y1,x2,y2 } = selection.bounds;
    ctx.save();
    ctx.strokeStyle = "rgba(90,160,255,0.8)";
    ctx.setLineDash([8,6]);
    ctx.lineWidth = 2;
    ctx.strokeRect(x1,y1,(x2-x1),(y2-y1));
    ctx.restore();
  }

  // ====== Pointer handling ======
  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    pendingPoints = [];

    const p0 = getCanvasPoint(e);

    // SELECT tool: start drag if inside, else start box
    if (mode === "select") {
      if (selection && selection.strokeIds && selection.strokeIds.size && pointInBounds(p0, selection.bounds)) {
        draggingSel = true;
        lastDrag = p0;
        e.preventDefault();
        return;
      }
      selection = { bounds: { x1: p0.x, y1: p0.y, x2: p0.x, y2: p0.y }, strokeIds: new Set() };
      drawing = true; // resizing box
      redrawAll();
      return;
    }

    drawing = true;

    const meta = {
      strokeId: "s-" + Math.random().toString(36).slice(2, 9),
      userId,
      tool: mode,
      color: colorEl.value,
      size: Number(sizeEl.value),
      points: [],
      active: true,
    };

    if (mode === "shape") meta.shape = shapeType;
    if (mode === "text") meta.text = prompt("Enter text") || "";

    // Special case: placing an image
    if (mode === "image" && pendingBitmap) {
      meta.tool = "image";
      meta.imageBitmap = pendingBitmap;
      meta.imageScale = 0.5;
      meta.points.push(p0);
      strokes.set(meta.strokeId, meta);
      order.push(meta.strokeId);
      activeMap.set(meta.strokeId, true);
      socket.emit("draw:begin", { strokeId: meta.strokeId, userId, tool: meta.tool, color: meta.color, size: meta.size, text: meta.text, shape: meta.shape });
      socket.emit("draw:segment", { strokeId: meta.strokeId, points: meta.points });
      drawStroke(meta);
      socket.emit("draw:end", { strokeId: meta.strokeId });
      pendingBitmap = null;
      drawing = false;
      return;
    }

    // Regular strokes
    strokes.set(meta.strokeId, meta);
    order.push(meta.strokeId);
    activeMap.set(meta.strokeId, true);

    socket.emit("draw:begin", { strokeId: meta.strokeId, userId, tool: meta.tool, color: meta.color, size: meta.size, shape: meta.shape, text: meta.text });

    if (mode === "shape") {
      meta.points.push(p0, { ...p0 }); // rubber-band needs two points
      socket.emit("draw:segment", { strokeId: meta.strokeId, points: meta.points });
      redrawAll();
    } else if (mode === "fill") {
      meta.points.push(p0); // send seed now
      socket.emit("draw:segment", { strokeId: meta.strokeId, points: meta.points });
    } else if (mode === "text") {
      meta.points.push(p0);
      socket.emit("draw:segment", { strokeId: meta.strokeId, points: meta.points });
      drawTextStroke(meta);
      socket.emit("draw:end", { strokeId: meta.strokeId });
      drawing = false;
      return;
    } else {
      meta.points.push(p0);
      segTimer = setInterval(flushSegment, 16); // ~60fps batching
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    const cp = getCanvasPoint(e);
    socket.emit("presence:cursor", { x: cp.x, y: cp.y });

    // SELECT: dragging selected strokes
    if (mode === "select" && selection) {
      if (draggingSel && selection.strokeIds.size) {
        const dx = cp.x - lastDrag.x;
        const dy = cp.y - lastDrag.y;
        lastDrag = cp;

        for (const id of selection.strokeIds) {
          const s = strokes.get(id);
          if (!s) continue;
          s.points.forEach(pt => { pt.x += dx; pt.y += dy; });
        }
        selection.bounds.x1 += dx; selection.bounds.x2 += dx;
        selection.bounds.y1 += dy; selection.bounds.y2 += dy;

        redrawAll();
        return;
      }
      // resizing the selection box
      if (drawing) {
        selection.bounds.x2 = cp.x; selection.bounds.y2 = cp.y;
        redrawAll();
        return;
      }
    }

    if (!drawing) return;

    const s = currentStroke(); if (!s) return;

    if (mode === "shape") {
      s.points[s.points.length - 1] = cp; // update end point
      socket.emit("draw:segment", { strokeId: s.strokeId, points: [cp] }); // live rubber-band
      redrawAll(); return;
    }

    // Only freehand modes stream
    if (mode === "pencil" || mode === "pen" || mode === "brush" || mode === "eraser") {
      s.points.push(cp);
      pendingPoints.push(cp);
      drawStroke(s, 1);
    }
  });

  canvas.addEventListener("pointerup", () => endStroke());
  canvas.addEventListener("pointercancel", () => endStroke());

  function currentStroke(){
    const id = order[order.length-1];
    return strokes.get(id);
  }

  function flushSegment() {
    if (!drawing || pendingPoints.length === 0) return;
    const s = currentStroke();
    if (!s) return;
    socket.emit("draw:segment", { strokeId: s.strokeId, points: pendingPoints.splice(0, pendingPoints.length) });
  }

  function endStroke() {
    // SELECT: finish drag or box
    if (mode === "select") {
      if (draggingSel) { draggingSel = false; lastDrag = null; return; }
      if (drawing) { drawing = false; return; }
      return;
    }

    if (!drawing) return;
    drawing = false;
    clearInterval(segTimer); segTimer = null;

    const s = currentStroke();
    if (!s) return;

    if (mode === "shape") {
      if (s.points.length < 2) s.points.push({ ...s.points[0] });
      socket.emit("draw:segment", { strokeId: s.strokeId, points: s.points.slice(-2) });
      redrawAll();
    } else if (mode === "fill") {
      const p = s.points[s.points.length-1];
      floodFillAtPoint(p, s.color);  // local apply
      s.__applied = true;
    }

    socket.emit("draw:end", { strokeId: s.strokeId });
  }

  // ====== Undo/Redo ======
  undoBtn.onclick = () => socket.emit("op:undo");
  redoBtn.onclick = () => socket.emit("op:redo");

  // ====== Image insert (choose first, then click to place) ======
  if (imageInput) {
    imageInput.onchange = async (e)=>{
      const file = e.target.files?.[0];
      if(!file) return;
      pendingBitmap = await createImageBitmap(file);
      // switch toolbar highlight to image
      document.querySelectorAll('#toolbar .tool').forEach(b=>b.classList.remove('active'));
      const imgBtn = document.querySelector('#toolbar .tool[data-tool="image"]');
      if (imgBtn) imgBtn.classList.add('active');
      mode = "image";
    };
  }

  // ====== Fast, safe Fill (scanline, 32-bit, capped) ======
  function floodFillAtPoint(p, fillHex) {
    const x = Math.round(p.x), y = Math.round(p.y);
    if (x<0 || y<0 || x>=canvas.width || y>=canvas.height) return;

    const img = ctx.getImageData(0,0,canvas.width, canvas.height);
    const u8 = img.data;
    const data = new Uint32Array(u8.buffer);

    const rgb = hexToRgb(fillHex); if (!rgb) return;
    const fill32 = (255<<24) | (rgb.b<<16) | (rgb.g<<8) | rgb.r;

    const idx0 = y*canvas.width + x;
    const target32 = data[idx0];
    if (target32 === fill32) { ctx.putImageData(img,0,0); return; }

    const stack = [idx0];
    let processed = 0;
    const MAX = 800000; // cap to avoid freezing

    function sameColor(i){ return data[i] === target32; }

    while (stack.length) {
      const i = stack.pop();
      if (!sameColor(i)) continue;

      // expand left & right on this scanline
      const rowStart = Math.floor(i / canvas.width) * canvas.width;
      let L = i, R = i;
      while (L >= rowStart && sameColor(L)) { data[L] = fill32; L--; processed++; if (processed>MAX) break; }
      while (R < rowStart + canvas.width && sameColor(R)) { data[R] = fill32; R++; processed++; if (processed>MAX) break; }

      const up = rowStart - canvas.width;
      const dn = rowStart + canvas.width;
      for (let j=L+1; j<R; j++){
        if (up >= 0 && sameColor(up + (j-rowStart))) stack.push(up + (j-rowStart));
        if (dn < canvas.width*canvas.height && sameColor(dn + (j-rowStart))) stack.push(dn + (j-rowStart));
      }
      if (processed>MAX) break;
    }
    ctx.putImageData(img,0,0);
  }

  // ====== Selection: double-click to capture strokes inside current box ======
  stage.addEventListener("dblclick", ()=>{
    if (!selection) return;
    const {x1,y1,x2,y2} = selection.bounds;
    const l=Math.min(x1,x2), r=Math.max(x1,x2), t=Math.min(y1,y2), b=Math.max(y1,y2);
    selection.strokeIds.clear();
    for (const id of order){
      const s = strokes.get(id);
      if (!s) continue;
      if (s.points.some(p=> p.x>=l && p.x<=r && p.y>=t && p.y<=b)){
        selection.strokeIds.add(id);
      }
    }
    redrawAll();
  });

  // ====== Utils ======
  function hexToRgb(hex){
    const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return m ? { r: parseInt(m[1],16), g: parseInt(m[2],16), b: parseInt(m[3],16) } : null;
  }
  function hexToRgba(hex, a){
    const rgb = hexToRgb(hex); if (!rgb) return "rgba(0,0,0,"+a+")";
    return `rgba(${rgb.r},${rgb.g},${rgb.b},${a})`;
  }

  function focusHighlight(x, y, color) {
    const { scaleX, scaleY } = getScale();
    const h = document.createElement("div");
    h.style.position = "absolute";
    h.style.left = (x/scaleX - stage.scrollLeft) + "px";
    h.style.top  = (y/scaleY - stage.scrollTop)  + "px";
    h.style.transform = "translate(-50%,-50%)";
    h.style.width = "24px"; h.style.height="24px";
    h.style.border = `2px solid ${color || "red"}`;
    h.style.borderRadius = "50%"; h.style.pointerEvents ="none";
    document.body.appendChild(h);
    setTimeout(() => h.remove(), 900);
  }

  // also broadcast cursor often (lightweight)
  let lastCursorSent = 0;
  stage.addEventListener("pointermove", (e)=>{
    const now = performance.now();
    if (now - lastCursorSent > 16) { // ~60fps
      const cp = getCanvasPoint(e);
      socket.emit("presence:cursor", { x: cp.x, y: cp.y });
      lastCursorSent = now;
    }
  });

  // Initial render
  redrawAll();
})();
