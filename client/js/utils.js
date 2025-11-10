// utils.js
export const isDesktop = () => window.matchMedia('(min-width:1024px)').matches;
export const isMobile  = () => window.matchMedia('(max-width:900px)').matches;

export function hexToRgb(hex) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return m ? { r: parseInt(m[1],16), g: parseInt(m[2],16), b: parseInt(m[3],16) } : null;
}
export function hexToRgba(hex, a) {
  const rgb = hexToRgb(hex); if (!rgb) return `rgba(0,0,0,${a})`;
  return `rgba(${rgb.r},${rgb.g},${rgb.b},${a})`;
}

export function computeVelocity(prev, p) {
  const dt = Math.max(1, p.t - prev.t);
  const dx = p.x - prev.x, dy = p.y - prev.y;
  return Math.hypot(dx, dy) / dt;
}
export function widthForVelocityClamped(base, v) {
  const min = base * 0.7;
  const adjust = base * (1 / (1 + 4 * v));
  return Math.max(min, Math.min(base, adjust));
}

export function getScale(state) {
  const rect = state.canvas.getBoundingClientRect();
  const scaleX = state.canvas.width / rect.width;
  const scaleY = state.canvas.height / rect.height;
  return { scaleX, scaleY, rect };
}
export const stageScrollLeft = (state) =>
  (state.stage && "scrollLeft" in state.stage) ? state.stage.scrollLeft : 0;
export const stageScrollTop = (state) =>
  (state.stage && "scrollTop" in state.stage) ? state.stage.scrollTop : 0;

export function getCanvasPoint(state, evt) {
  const { scaleX, scaleY, rect } = getScale(state);
  const x = (evt.clientX - rect.left + stageScrollLeft(state)) * scaleX;
  const y = (evt.clientY - rect.top  + stageScrollTop(state))  * scaleY;
  return { x, y, t: Date.now() };
}

export function beginHeader(meta) {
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
