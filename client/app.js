(function () {
  // ====== Params / Identity ======
  const params = new URLSearchParams(location.search);
  const roomId = params.get("room") || "lobby";
  const displayName =
    localStorage.getItem("displayName") ||
    "Anon-" + Math.random().toString(36).slice(2, 6);
  const userId = "u-" + Math.random().toString(36).slice(2, 8);


  
  // ====== State ======
  const strokes = new Map();
  const order = [];
  const activeMap = new Map();
  const remoteCursors = new Map();
  const userNames = new Map();

  // op-seq tracking
  let lastSeq = 0;
  let syncing = false;

  let drawing = false;
  let pendingPoints = [];
  let segTimer = null;
  let joined = false;

  // selection rectangle
  let selection = null;

  // current tool & options
  let mode = "pencil";
  let shapeType = "line";
  let pendingBitmap = null;

  // ====== UI ======
  const stage = document.getElementById("stage") || document.body;
  const canvas = document.getElementById("canvas");
  const ctx = canvas.getContext("2d");

  const colorEl = document.getElementById("color");
  const sizeEl  = document.getElementById("size");
  const shapeTypeEl = document.getElementById("shapeType");
  const onlineCount = document.getElementById("onlineCount");
  const userList = document.getElementById("userList");
  const undoBtn = document.getElementById("undo");
  const redoBtn = document.getElementById("redo");
  const gUndoBtn = document.getElementById("gUndo");
  const gRedoBtn = document.getElementById("gRedo");
  const imageInput = document.getElementById("imageInput");
  const roomIdEl = document.getElementById("roomId");
  const copyBtn = document.getElementById("copyId");
  const fpsEl = document.getElementById("fps");
  const latEl = document.getElementById("lat");

  // Panel + toolbar toggles
  const panel = document.getElementById("rightPanel");
  const panelToggle = document.getElementById("panelToggle");
  const tbExpand = document.getElementById("tbExpand");
  const tbCollapse = document.getElementById("tbCollapse");

  // Default states: desktop expanded, mobile closed
  const isDesktop = () => window.matchMedia('(min-width:1024px)').matches;
  const isMobile  = () => window.matchMedia('(max-width: 900px)').matches;

  if (isDesktop()) {
    document.body.classList.remove('panel-open');      // mobile-only class
    document.body.classList.remove('panel-collapsed'); // start expanded
  } else {
    document.body.classList.add('panel-collapsed');    // harmless on mobile due to CSS scoping
    document.body.classList.remove('panel-open');
  }

  if (isMobile()) {
    document.body.classList.add('tb-collapsed');
    document.body.classList.remove('tb-open');
  } else {
    document.body.classList.add('tb-open');
    document.body.classList.remove('tb-collapsed');
  }

  // Panel toggle button
  if (panelToggle && panel) {
    panelToggle.onclick = () => {
      if (isMobile()) {
        const nowOpen = document.body.classList.toggle('panel-open');
        panelToggle.setAttribute('aria-expanded', nowOpen ? 'true' : 'false');
      } else {
        const collapsed = document.body.classList.toggle('panel-collapsed');
        panelToggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      }
    };
  }

  // Keep correct classes on resize/orientation change
  window.addEventListener('resize', () => {
    if (isMobile()) {
      document.body.classList.remove('panel-collapsed'); // desktop-only class
    } else {
      document.body.classList.remove('panel-open');      // mobile-only class
    }
  });

  // Toolbar expand/collapse (mobile)
  if (tbExpand) {
    tbExpand.onclick = () => {
      document.body.classList.remove('tb-collapsed');
      document.body.classList.add('tb-open');
    };
  }
  if (tbCollapse) {
    tbCollapse.onclick = () => {
      document.body.classList.remove('tb-open');
      document.body.classList.add('tb-collapsed');
    };
  }

  // Room ID copy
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

  // ====== Toolbar wiring (full + mini) ======
  if (shapeTypeEl) shapeTypeEl.onchange = () => (shapeType = shapeTypeEl.value);

  if (sizeEl) {
    sizeEl.min = "34";
    sizeEl.max = "100";
    sizeEl.value = "40";
  }

  // Bind all tool buttons except expand/collapse
  document.querySelectorAll("#toolbar .tool, #toolbarMini .tool").forEach((btn) => {
    if (btn.id === "tbExpand" || btn.id === "tbCollapse") return;
    btn.onclick = () => {
      document.querySelectorAll("#toolbar .tool, #toolbarMini .tool")
        .forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const t = btn.dataset.tool;
      if (!t) return;
      mode = t;
      if (mode === "image" && imageInput) imageInput.click();
      updateLocalCursorStyle();
    };
    if (btn.dataset.tool === mode) btn.classList.add("active");
  });

  // ====== Geometry helpers (CSS→bitmap) ======
  function getScale() {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return { scaleX, scaleY, rect };
  }
  function stageScrollLeft() { return (stage && "scrollLeft" in stage) ? stage.scrollLeft : 0; }
  function stageScrollTop()  { return (stage && "scrollTop"  in stage) ? stage.scrollTop  : 0; }

  function getCanvasPoint(evt) {
    const { scaleX, scaleY, rect } = getScale();
    const x = (evt.clientX - rect.left + stageScrollLeft()) * scaleX;
    const y = (evt.clientY - rect.top  + stageScrollTop())  * scaleY;
    return { x, y, t: Date.now() };
  }

  // Keep a big bitmap; only change CSS size so pixels persist
  function fitCanvasCss() {
    const cssW = stage.clientWidth || window.innerWidth;
    const cssH = stage.clientHeight || window.innerHeight;
    canvas.style.width  = Math.max(0, cssW) + "px";
    canvas.style.height = Math.max(0, cssH) + "px";
  }
  window.addEventListener("resize", () => { fitCanvasCss(); redrawAll(); });
  fitCanvasCss();

  // ====== Local pointer ring ======
  const localCursor = document.createElement("div");
  Object.assign(localCursor.style, {
    position: "absolute",
    zIndex: 50,
    width: "40px",
    height: "40px",
    borderRadius: "50%",
    border: "2px solid #fff",
    boxShadow: "0 0 4px rgba(0,0,0,0.35)",
    pointerEvents: "none",
    transform: "translate(-50%, -50%)",
  });
  document.body.appendChild(localCursor);

  function updateLocalCursorStyle() {
    const px = Number(sizeEl?.value || "40");
    localCursor.style.width = px + "px";
    localCursor.style.height = px + "px";
    const c = colorEl?.value || "#1f66ff";
    if (mode === "eraser") {
      localCursor.style.background = "rgba(230,230,230,0.8)";
    } else if (mode === "brush") {
      localCursor.style.background = hexToRgba(c, 0.35);
    } else if (mode === "pen") {
      localCursor.style.background = hexToRgba(c, 0.6);
    } else if (mode === "pencil") {
      localCursor.style.background = hexToRgba(c, 0.25);
    } else {
      localCursor.style.background = "rgba(255,255,255,0.15)";
    }
    localCursor.style.border = "2px solid #fff";
  }
  updateLocalCursorStyle();
  colorEl && (colorEl.oninput = updateLocalCursorStyle);
  sizeEl  && (sizeEl.oninput  = updateLocalCursorStyle);

  document.addEventListener("pointermove", (e) => {
    localCursor.style.left = e.clientX + "px";
    localCursor.style.top  = e.clientY + "px";
  });

  // ====== Socket ======
  const socket = io({ transports: ["websocket"] });

  socket.on("connect", () => {
    const payload = { userId, roomId, displayName };
    socket.emit("hello", payload, (ack) => {
      if (ack && ack.ok) {
        joined = true;
      } else {
        console.error("[client] join failed:", ack && ack.error);
      }
    });
  });
  socket.on("connect_error", (err) => console.error("[client] connect_error:", err));

  // Full snapshot boot
  socket.on("state:full", (snap) => {
    strokes.clear(); order.length = 0; activeMap.clear();
    const list = snap.strokes || [];
    for (const s of list) {
      const ss = { ...s, __applied: false };
      strokes.set(ss.strokeId, ss);
      order.push(ss.strokeId);
      activeMap.set(ss.strokeId, ss.active !== false);
    }
    lastSeq = Number(snap.seq || 0);
    redrawAll();
    joined = true;
  });

  // Fast anti-entropy response
  socket.on("state:ops", (ops) => {
    if (!Array.isArray(ops) || ops.length === 0) return;
    for (const op of ops) {
      applyOp(op);
      lastSeq = Math.max(lastSeq, Number(op.seq || 0), lastSeq);
    }
    syncing = false;
    redrawAll();
  });

  // Presence list & colors
  socket.on("room:users", (n) => {
    if (onlineCount) onlineCount.textContent = String(n);
  });

  socket.on("room:userlist", (list) => {
    if (!userList) return;
    userList.innerHTML = "";
    userNames.clear();

    list.forEach((u) => {
      const display = (u.name || u.userId);
      userNames.set(u.userId, display);

      const el = document.createElement("div");
      el.className = "userItem";
      el.innerHTML = `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <div style="width:10px;height:10px;border-radius:50%;background:${u.color};box-shadow:0 0 8px ${u.color}"></div>
          <div style="flex:1 1 auto;min-width:120px">${display}${u.userId === userId ? " (You)" : ""}</div>
          <div style="margin-left:auto; opacity:.7; font-size:12px">${u.socketCount} conn</div>
        </div>`;
      el.onclick = () => { if (u.lastCursor) focusHighlight(u.lastCursor.x, u.lastCursor.y, u.color); };
      userList.appendChild(el);
    });
  });

  // Remote cursor dots
  socket.on("presence:cursor", (c) => {
    const { scaleX, scaleY } = getScale();
    let m = remoteCursors.get(c.userId);
    if (!m) {
      m = document.createElement("div");
      m.className = "rc";
      m.style.position = "absolute";
      m.style.width = "10px";
      m.style.height = "10px";
      m.style.borderRadius = "50%";
      m.style.border = "2px solid #fff";
      m.style.boxShadow = "0 0 4px rgba(0,0,0,0.35)";
      m.style.transform = "translate(-50%, -50%)";
      m.style.pointerEvents = "auto";
      m.title = userNames.get(c.userId) || c.userId;
      document.body.appendChild(m);
      remoteCursors.set(c.userId, m);
    } else {
      m.title = userNames.get(c.userId) || c.userId;
    }
    m.style.background = c.color || "#000";
    m.style.left = (c.x / scaleX - stageScrollLeft()) + "px";
    m.style.top  = (c.y / scaleY - stageScrollTop()) + "px";
  });

  // ====== Gap-detect wrappers ======
  function ensureInOrder(seq) {
    if (!seq) return true;
    if (seq === lastSeq + 1) return true;
    if (seq <= lastSeq) return true;
    if (!syncing) {
      syncing = true;
      socket.emit("sync:since", { since: lastSeq });
    }
    return false;
  }

  function applyOp(op) {
    switch (op.type) {
      case "begin": {
        const meta = op.meta;
        const s = { ...meta, points: [], active: true, __applied: false };
        strokes.set(meta.strokeId, s);
        order.push(meta.strokeId);
        activeMap.set(meta.strokeId, true);
        break;
      }
      case "segment": {
        const seg = op.seg;
        const s = strokes.get(seg.strokeId);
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
        const s = strokes.get(msg.strokeId);
        if (!s) break;
        if (s.tool === "shape") {
          if (s.points.length < 2) s.points.push({ ...s.points[0] });
          else if (s.points.length > 2) s.points = [s.points[0], s.points[s.points.length - 1]];
        }
        break;
      }
      case "tombstone": {
        activeMap.set(op.strokeId, !!op.active);
        break;
      }
    }
  }

  // streamed drawing from others
  socket.on("draw:begin", (meta) => {
    const seq = Number(meta.seq || 0);
    if (!ensureInOrder(seq)) return;
    const s = { ...meta, points: [], active: true, __applied: false };
    strokes.set(meta.strokeId, s);
    order.push(meta.strokeId);
    activeMap.set(meta.strokeId, true);
    lastSeq = Math.max(lastSeq, seq);
  });

  socket.on("draw:segment", (seg) => {
    const seq = Number(seg.seq || 0);
    if (!ensureInOrder(seq)) return;

    const s = strokes.get(seg.strokeId);
    if (!s) { lastSeq = Math.max(lastSeq, seq); return; }

    if (s.tool === "fill" || s.tool === "text" || s.tool === "image") {
      s.points = seg.points.slice(-1);
    } else if (s.tool === "shape") {
      if (s.points.length === 0) s.points.push(...seg.points);
      else s.points[s.points.length - 1] = seg.points[seg.points.length - 1];
      redrawAll();
    } else {
      s.points.push(...seg.points);
      drawStroke(s, seg.points.length);
    }
    lastSeq = Math.max(lastSeq, seq);
  });

  socket.on("draw:end", (msg) => {
    const seq = Number(msg.seq || 0);
    if (!ensureInOrder(seq)) return;

    const s = strokes.get(msg.strokeId);
    if (!s) { lastSeq = Math.max(lastSeq, seq); return; }
    if (s.tool === "shape") {
      if (s.points.length < 2) s.points.push({ ...s.points[0] });
      else if (s.points.length > 2) s.points = [s.points[0], s.points[s.points.length - 1]];
      redrawAll();
    } else if (s.tool === "fill" || s.tool === "text" || s.tool === "image") {
      redrawAll();
    }
    lastSeq = Math.max(lastSeq, seq);
  });

  socket.on("op:tombstone", ({ strokeId, active, seq }) => {
    const s = Number(seq || 0);
    if (!ensureInOrder(s)) return;
    activeMap.set(strokeId, !!active);
    lastSeq = Math.max(lastSeq, s);
    redrawAll();
  });

  // ====== Draw routines ======
  function drawStroke(s, lastN) {
    if (s.tool === "shape")  { drawShapePath(s); return; }
    if (s.tool === "text")   { drawTextStroke(s); return; }
    if (s.tool === "image")  { drawImageStroke(s); return; }
    if (s.tool === "fill")   { return; }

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
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = s.color;
    } else if (s.tool === "pen") {
      ctx.globalCompositeOperation = "source-over";
      ctx.lineWidth = Math.max(1, s.size * 0.8);
      ctx.strokeStyle = s.color;
    } else if (s.tool === "pencil") {
      ctx.globalCompositeOperation = "source-over";
      ctx.lineWidth = s.size * 0.65;
      ctx.strokeStyle = hexToRgba(s.color, 0.65);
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
        const midX = (prev.x + p.x) / 2;
        const midY = (prev.y + p.y) / 2;

        if (s.tool === "brush" && i > 0) {
          const v = computeVelocity(prev, p);
          ctx.lineWidth = widthForVelocityClamped(s.size, v);
        }

        ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawShapePath(s) {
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

  function drawTextStroke(s) {
    if (!s.points.length) return;
    const p0 = s.points[0];
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = s.color;
    ctx.font = `${Math.max(10, s.size * 5)}px ui-sans-serif`;
    ctx.fillText(s.text || "", p0.x, p0.y);
    ctx.restore();
  }

  function drawImageStroke(s) {
    if (!s.imageBitmap || !s.points.length) return;
    const p0 = s.points[0];
    const w = s.imageBitmap.width, h = s.imageBitmap.height;
    const sc = Math.max(0.25, s.imageScale || 0.5);
    ctx.drawImage(s.imageBitmap, p0.x, p0.y, w * sc, h * sc);
  }

  function redrawAll() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    for (const id of order) {
      if (!activeMap.get(id)) continue;
      const s = strokes.get(id);
      if (!s) continue;

      if (s.tool === "fill") {
        const pt = s.points && s.points.length ? s.points[s.points.length - 1] : null;
        if (pt) fillAtPointBitmap(pt, s.color);
        continue;
      }
      if (s.tool === "text")  { drawTextStroke(s);  continue; }
      if (s.tool === "image") { drawImageStroke(s); continue; }
      if (s.tool === "shape") { drawShapePath(s);   continue; }
      drawStroke(s);
    }

    if (selection) drawSelectionOverlay();
  }

  function drawSelectionOverlay() {
    if (!selection) return;
    const { x1, y1, x2, y2 } = selection.bounds;
    ctx.save();
    ctx.strokeStyle = "rgba(90,160,255,0.8)";
    ctx.setLineDash([8, 6]);
    ctx.lineWidth = 2;
    ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
    ctx.restore();
  }

  // ====== Pointer handling ======
  canvas.addEventListener("pointerdown", (e) => {
    if (!joined) return;
    canvas.setPointerCapture(e.pointerId);
    pendingPoints = [];

    const p0 = getCanvasPoint(e);

    if (mode === "select") {
      selection = { bounds: { x1: p0.x, y1: p0.y, x2: p0.x, y2: p0.y } };
      drawing = true;
      redrawAll();
      return;
    }

    drawing = true;

    const meta = {
      strokeId: "s-" + Math.random().toString(36).slice(2, 9),
      userId,
      tool: mode,
      color: colorEl ? colorEl.value : "#1f66ff",
      size: Number(sizeEl ? sizeEl.value : "40"),
      points: [],
      active: true,
    };
    if (mode === "shape") meta.shape = shapeType;
    if (mode === "text")  meta.text  = prompt("Enter text") || "";

    // image placement
    if (mode === "image" && pendingBitmap) {
      meta.tool = "image";
      meta.imageBitmap = pendingBitmap;
      meta.imageScale  = 0.5;
      meta.points.push(p0);

      strokes.set(meta.strokeId, meta);
      order.push(meta.strokeId);
      activeMap.set(meta.strokeId, true);

      socket.emit("draw:begin", beginHeader(meta));
      socket.emit("draw:segment", { strokeId: meta.strokeId, points: meta.points });
      drawImageStroke(meta);
      socket.emit("draw:end", { strokeId: meta.strokeId });

      pendingBitmap = null;
      drawing = false;
      return;
    }

    // regular strokes
    strokes.set(meta.strokeId, meta);
    order.push(meta.strokeId);
    activeMap.set(meta.strokeId, true);

    socket.emit("draw:begin", beginHeader(meta));

    if (mode === "shape") {
      meta.points.push(p0, { ...p0 });
      socket.emit("draw:segment", { strokeId: meta.strokeId, points: meta.points });
      redrawAll();
    } else if (mode === "fill") {
      meta.points.push(p0);
      socket.emit("draw:segment", { strokeId: meta.strokeId, points: meta.points });
      fillAtPointBitmap(p0, meta.color);
      redrawAll();
      socket.emit("draw:end", { strokeId: meta.strokeId });
      drawing = false;
      return;
    } else if (mode === "text") {
      meta.points.push(p0);
      socket.emit("draw:segment", { strokeId: meta.strokeId, points: meta.points });
      drawTextStroke(meta);
      socket.emit("draw:end", { strokeId: meta.strokeId });
      drawing = false;
      return;
    } else {
      meta.points.push(p0);
      segTimer = setInterval(flushSegment, 16); // ~60fps
      drawStroke(meta, 1);
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    if (mode === "select" && selection && drawing) {
      const cp = getCanvasPoint(e);
      selection.bounds.x2 = cp.x; selection.bounds.y2 = cp.y;
      redrawAll();
      return;
    }
    if (!drawing) return;

    const s = currentStroke(); if (!s) return;

    if (mode === "shape") {
      const cp = getCanvasPoint(e);
      s.points[s.points.length - 1] = cp;
      socket.emit("draw:segment", { strokeId: s.strokeId, points: [cp] });
      redrawAll();
      return;
    }

    if (mode === "pencil" || mode === "pen" || mode === "brush" || mode === "eraser") {
      const cp = getCanvasPoint(e);
      s.points.push(cp);
      pendingPoints.push(cp);
      drawStroke(s, 1);
    }
  });

  canvas.addEventListener("pointerup", () => endStroke());
  canvas.addEventListener("pointercancel", () => endStroke());

  function currentStroke() {
    const id = order[order.length - 1];
    return strokes.get(id);
  }

  function flushSegment() {
    if (!drawing || pendingPoints.length === 0) return;
    const s = currentStroke(); if (!s) { pendingPoints.length = 0; return; }
    socket.emit("draw:segment", {
      strokeId: s.strokeId,
      points: pendingPoints.splice(0, pendingPoints.length),
    });
  }

  function endStroke() {
    if (!drawing) return;
    drawing = false;
    clearInterval(segTimer); segTimer = null;

    const s = currentStroke(); if (!s) return;

    if (mode === "shape") {
      if (s.points.length < 2) s.points.push({ ...s.points[0] });
      socket.emit("draw:segment", { strokeId: s.strokeId, points: s.points.slice(-2) });
      redrawAll();
    }
    socket.emit("draw:end", { strokeId: s.strokeId });
  }

  // ====== Undo/Redo ======
  undoBtn && (undoBtn.onclick = () => socket.emit("op:undo"));
  redoBtn && (redoBtn.onclick = () => socket.emit("op:redo"));
  gUndoBtn && (gUndoBtn.onclick = () => socket.emit("op:globalUndo"));
  gRedoBtn && (gRedoBtn.onclick = () => socket.emit("op:globalRedo"));

  // ====== Image insert ======
  if (imageInput) {
    imageInput.onchange = async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      pendingBitmap = await createImageBitmap(file);
      document
        .querySelectorAll("#toolbar .tool, #toolbarMini .tool")
        .forEach((b) => b.classList.remove("active"));
      const imgBtn = document.querySelector('#toolbar .tool[data-tool="image"], #toolbarMini .tool[data-tool="image"]');
      if (imgBtn) imgBtn.classList.add("active");
      mode = "image";
      updateLocalCursorStyle();
    };
  }

  // ====== Fill implementation (replayed)
  function fillAtPointBitmap(p, fillHex) {
    const x = Math.round(p.x), y = Math.round(p.y);
    if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return;

    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const u8 = img.data;
    const data = new Uint32Array(u8.buffer);

    const rgb = hexToRgb(fillHex);
    if (!rgb) return;
    const fill32 = (255 << 24) | (rgb.b << 16) | (rgb.g << 8) | rgb.r;

    const idx0 = y * canvas.width + x;
    const target32 = data[idx0];
    if (target32 === fill32) { ctx.putImageData(img, 0, 0); return; }

    const stack = [idx0];
    let processed = 0;
    const MAX = 1000000;

    while (stack.length) {
      const i = stack.pop();
      if (i == null) continue;
      if (data[i] !== target32) continue;

      const rowStart = Math.floor(i / canvas.width) * canvas.width;
      let L = i, R = i;
      while (L >= rowStart && data[L] === target32) { data[L] = fill32; L--; if (++processed > MAX) break; }
      while (R < rowStart + canvas.width && data[R] === target32) { data[R] = fill32; R++; if (++processed > MAX) break; }

      const up = rowStart - canvas.width;
      const dn = rowStart + canvas.width;
      for (let j = L + 1; j < R; j++) {
        const col = j - rowStart;
        if (up >= 0 && data[up + col] === target32) stack.push(up + col);
        if (dn < canvas.width * canvas.height && data[dn + col] === target32) stack.push(dn + col);
      }
      if (processed > MAX) break;
    }
    ctx.putImageData(img, 0, 0);
  }

  // ====== Utils ======
  function hexToRgb(hex) {
    const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return m ? { r: parseInt(m[1],16), g: parseInt(m[2],16), b: parseInt(m[3],16) } : null;
  }
  function hexToRgba(hex, a) {
    const rgb = hexToRgb(hex); if (!rgb) return `rgba(0,0,0,${a})`;
    return `rgba(${rgb.r},${rgb.g},${rgb.b},${a})`;
  }
  function beginHeader(meta){
    return {
      strokeId: meta.strokeId,
      userId: meta.userId,
      tool: meta.tool,
      color: meta.color,
      size: meta.size,
      shape: meta.shape,
      text: meta.text
    };
  }

  function focusHighlight(x, y, color) {
    const { scaleX, scaleY } = getScale();
    const h = document.createElement("div");
    h.style.position = "absolute";
    h.style.left = (x / scaleX - stageScrollLeft()) + "px";
    h.style.top  = (y / scaleY - stageScrollTop())  + "px";
    h.style.transform = "translate(-50%, -50%)";
    h.style.width = "24px"; h.style.height = "24px";
    h.style.border = `2px solid ${color || "red"}`;
    h.style.borderRadius = "50%"; h.style.pointerEvents = "none";
    document.body.appendChild(h);
    setTimeout(() => h.remove(), 900);
  }

  // cursor presence send (throttled)
  let lastCursorSent = 0;
  stage.addEventListener("pointermove", (e) => {
    if (!joined) return;
    const t = performance.now();
    if (t - lastCursorSent > 16) {
      const cp = getCanvasPoint(e);
      socket.emit("presence:cursor", { x: cp.x, y: cp.y });
      lastCursorSent = t;
    }
  });

  // ====== Velocity helpers (brush)
  function computeVelocity(prev, p) {
    const dt = Math.max(1, p.t - prev.t);
    const dx = p.x - prev.x, dy = p.y - prev.y;
    return Math.hypot(dx, dy) / dt; // px/ms
  }
  function widthForVelocityClamped(base, v) {
    const min = base * 0.7;
    const adjust = base * (1 / (1 + 4 * v));
    return Math.max(min, Math.min(base, adjust));
  }

  // ====== HUD: FPS & Latency ======
  let lastFrameTime = performance.now();
  let frames = 0;
  function fpsLoop() {
    const now = performance.now();
    frames++;
    if (now - lastFrameTime >= 1000) {
      fpsEl && (fpsEl.textContent = `FPS: ${frames}`);
      frames = 0;
      lastFrameTime = now;
    }
    requestAnimationFrame(fpsLoop);
  }
  requestAnimationFrame(fpsLoop);

  // socket.io RTT
  let lastPingAt = 0;
  if (socket && socket.io) {
    socket.io.on("ping", () => { lastPingAt = performance.now(); });
    socket.io.on("pong", () => {
      const rtt = Math.max(0, Math.round(performance.now() - lastPingAt));
      latEl && (latEl.textContent = `RTT: ${rtt} ms`);
    });
  }

  // ====== Kickoff ======
  redrawAll();
})();
