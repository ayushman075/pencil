import { getScale, stageScrollLeft, stageScrollTop } from "./utils.js";

export function wirePresenceHandlers(state) {

  state.socket.on("room:users", (n) => {
    if (state.onlineCount) state.onlineCount.textContent = String(n);
  });

  state.socket.on("room:userlist", (list) => {
    if (!state.userList) return;
    state.userList.innerHTML = "";
    state.userNames.clear();

    list.forEach((u) => {
      const display = (u.name || u.userId);
      state.userNames.set(u.userId, display);

      const el = document.createElement("div");
      el.className = "userItem";
      el.innerHTML = `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <div style="width:10px;height:10px;border-radius:50%;background:${u.color};box-shadow:0 0 8px ${u.color}"></div>
          <div style="flex:1 1 auto;min-width:120px">${display}${u.userId === state.userId ? " (You)" : ""}</div>
          <div style="margin-left:auto; opacity:.7; font-size:12px">${u.socketCount} conn</div>
        </div>`;
      el.onclick = () => { if (u.lastCursor) focusHighlight(state, u.lastCursor.x, u.lastCursor.y, u.color); };
      state.userList.appendChild(el);
    });
  });

  state.socket.on("presence:cursor", (c) => {
    const { scaleX, scaleY } = getScale(state);
    let m = state.remoteCursors.get(c.userId);
    if (!m) {
      m = document.createElement("div");
      m.className = "rc";
      Object.assign(m.style, {
        position: "absolute", width: "10px", height: "10px", borderRadius: "50%",
        border: "2px solid #fff", boxShadow: "0 0 4px rgba(0,0,0,0.35)",
        transform: "translate(-50%, -50%)", pointerEvents: "auto",
      });
      m.title = state.userNames.get(c.userId) || c.userId;
      document.body.appendChild(m);
      state.remoteCursors.set(c.userId, m);
    } else {
      m.title = state.userNames.get(c.userId) || c.userId;
    }
    m.style.background = c.color || "#000";
    m.style.left = (c.x / scaleX - stageScrollLeft(state)) + "px";
    m.style.top  = (c.y / scaleY - stageScrollTop(state)) + "px";
  });

  let lastCursorSent = 0;
  state.stage.addEventListener("pointermove", (e) => {
    if (!state.joined) return;
    const t = performance.now();
    if (t - lastCursorSent > 16) {
      const cp = getCanvasPoint(state, e);
      state.socket.emit("presence:cursor", { x: cp.x, y: cp.y });
      lastCursorSent = t;
    }
  });
}

function getCanvasPoint(state, evt) {
  const { scaleX, scaleY, rect } = getScale(state);
  const x = (evt.clientX - rect.left + stageScrollLeft(state)) * scaleX;
  const y = (evt.clientY - rect.top  + stageScrollTop(state))  * scaleY;
  return { x, y, t: Date.now() };
}

function focusHighlight(state, x, y, color) {
  const { scaleX, scaleY } = getScale(state);
  const h = document.createElement("div");
  h.style.position = "absolute";
  h.style.left = (x / scaleX - stageScrollLeft(state)) + "px";
  h.style.top  = (y / scaleY - stageScrollTop(state))  + "px";
  h.style.transform = "translate(-50%, -50%)";
  h.style.width = "24px"; h.style.height = "24px";
  h.style.border = `2px solid ${color || "red"}`;
  h.style.borderRadius = "50%"; h.style.pointerEvents = "none";
  document.body.appendChild(h);
  setTimeout(() => h.remove(), 900);
}
