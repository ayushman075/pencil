import { isDesktop, isMobile, hexToRgba } from "./utils.js";

export function wireDom(state) {
  state.roomId = state.params.get("room") || "lobby";
  state.displayName = localStorage.getItem("displayName") || "Anon-" + Math.random().toString(36).slice(2, 6);
  state.userId = "u-" + Math.random().toString(36).slice(2, 8);

  state.stage = document.getElementById("stage") || document.body;
  state.canvas = document.getElementById("canvas");
  state.ctx = state.canvas.getContext("2d");

  state.colorEl = document.getElementById("color");
  state.sizeEl  = document.getElementById("size");
  state.shapeTypeEl = document.getElementById("shapeType");
  state.onlineCount = document.getElementById("onlineCount");
  state.userList = document.getElementById("userList");
  state.undoBtn = document.getElementById("undo");
  state.redoBtn = document.getElementById("redo");
  state.gUndoBtn = document.getElementById("gUndo");
  state.gRedoBtn = document.getElementById("gRedo");
  state.imageInput = document.getElementById("imageInput");
  state.roomIdEl = document.getElementById("roomId");
  state.copyBtn = document.getElementById("copyId");
  state.fpsEl = document.getElementById("fps");
  state.latEl = document.getElementById("lat");
  state.panelToggle = document.getElementById("panelToggle");
  state.toolbar = document.getElementById("toolbar");
  state.tbExpand = document.getElementById("tbExpand");
  state.tbCollapse = document.getElementById("tbCollapse");
  state.textModal = document.getElementById("textModal");
  state.textInput = document.getElementById("textInput");
  state.textOk    = document.getElementById("textOk");
  state.textCancel= document.getElementById("textCancel");

  if (isDesktop()) {
    document.body.classList.remove('panel-open');
    document.body.classList.remove('panel-collapsed');
  } else {
    document.body.classList.add('panel-collapsed');
    document.body.classList.remove('panel-open');
  }
  if (isMobile()) {
    document.body.classList.add('tb-collapsed');
    document.body.classList.remove('tb-open');
  } else {
    document.body.classList.add('tb-open');
    document.body.classList.remove('tb-collapsed');
  }


  if (state.panelToggle) {
    state.panelToggle.onclick = () => {
      if (isMobile()) {
        const nowOpen = document.body.classList.toggle('panel-open');
        state.panelToggle.setAttribute('aria-expanded', nowOpen ? 'true' : 'false');
      } else {
        const collapsed = document.body.classList.toggle('panel-collapsed');
        state.panelToggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      }
    };
  }

  window.addEventListener('resize', () => {
    if (isMobile()) document.body.classList.remove('panel-collapsed');
    else document.body.classList.remove('panel-open');
  });


  if (state.shapeTypeEl) state.shapeTypeEl.onchange = () => (state.shapeType = state.shapeTypeEl.value);
  if (state.sizeEl) { state.sizeEl.min = "34"; state.sizeEl.max = "100"; state.sizeEl.value = "40"; }


  document.querySelectorAll("#toolbar .tool, #toolbarMini .tool").forEach((btn) => {
    if (btn.id === "tbExpand" || btn.id === "tbCollapse") return;
    btn.onclick = () => {
      document.querySelectorAll("#toolbar .tool, #toolbarMini .tool").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const t = btn.dataset.tool;
      if (!t) return;
      state.mode = t;
      if (state.mode === "image" && state.imageInput) state.imageInput.click();
      updateLocalCursorStyle(state);
    };
    if (btn.dataset.tool === state.mode) btn.classList.add("active");
  });

  if (state.roomIdEl) state.roomIdEl.textContent = state.roomId;
  if (state.copyBtn) {
    state.copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(state.roomId);
        state.copyBtn.textContent = "Copied!";
        setTimeout(() => (state.copyBtn.textContent = "Copy ID"), 800);
      } catch {}
    };
  }


  state.localCursor = document.createElement("div");
  Object.assign(state.localCursor.style, {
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
  document.body.appendChild(state.localCursor);

  updateLocalCursorStyle(state);
  state.colorEl && (state.colorEl.oninput = () => updateLocalCursorStyle(state));
  state.sizeEl  && (state.sizeEl.oninput  = () => updateLocalCursorStyle(state));

  document.addEventListener("pointermove", (e) => {
    state.localCursor.style.left = e.clientX + "px";
    state.localCursor.style.top  = e.clientY + "px";
  });


  function fitCanvasCss() {
    const cssW = state.stage.clientWidth || window.innerWidth;
    const cssH = state.stage.clientHeight || window.innerHeight;
    state.canvas.style.width  = Math.max(0, cssW) + "px";
    state.canvas.style.height = Math.max(0, cssH) + "px";
  }
  window.addEventListener("resize", () => { fitCanvasCss(); state.redrawAll && state.redrawAll(); });
  fitCanvasCss();

  let lastFrameTime = performance.now();
  let frames = 0;
  function fpsLoop() {
    const now = performance.now();
    frames++;
    if (now - lastFrameTime >= 1000) {
      state.fpsEl && (state.fpsEl.textContent = `FPS: ${frames}`);
      frames = 0;
      lastFrameTime = now;
    }
    requestAnimationFrame(fpsLoop);
  }
  requestAnimationFrame(fpsLoop);
}

export function updateLocalCursorStyle(state) {
  const px = Number(state.sizeEl?.value || "40");
  state.localCursor.style.width = px + "px";
  state.localCursor.style.height = px + "px";
  const c = state.colorEl?.value || "#1f66ff";
  if (state.mode === "eraser") {
    state.localCursor.style.background = "rgba(230,230,230,0.8)";
  } else if (state.mode === "brush") {
    state.localCursor.style.background = hexToRgba(c, 0.35);
  } else if (state.mode === "pen") {
    state.localCursor.style.background = hexToRgba(c, 0.6);
  } else if (state.mode === "pencil") {
    state.localCursor.style.background = hexToRgba(c, 0.25);
  } else {
    state.localCursor.style.background = "rgba(255,255,255,0.15)";
  }
  state.localCursor.style.border = "2px solid #fff";
}

export function showLatencyFromSocketIO(state) {
  let lastPingAt = 0;
  if (state.socket && state.socket.io) {
    state.socket.io.on("ping", () => { lastPingAt = performance.now(); });
    state.socket.io.on("pong", () => {
      const rtt = Math.max(0, Math.round(performance.now() - lastPingAt));
      state.latEl && (state.latEl.textContent = `RTT: ${rtt} ms`);
    });
  }
}


export function openTextModal(state){
  if (!state.textModal) return Promise.resolve("");
  state.textInput.value = "";
  state.textModal.style.display = "flex";
  state.textInput.focus();
  return new Promise((resolve) => {
    state.pendingTextResolve = (val) => {
      state.textModal.style.display = "none";
      resolve(val);
    };
  });
}
export function wireTextModalButtons(state) {
  state.textOk    && (state.textOk.onclick     = () => state.pendingTextResolve && state.pendingTextResolve(state.textInput.value || ""));
  state.textCancel&& (state.textCancel.onclick  = () => state.pendingTextResolve && state.pendingTextResolve(null));
}
