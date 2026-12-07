// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// ND H3 0.1.1: the libraries' right sidebar (Library inspector, Create settings) gets a draggable
// left edge. The width lives in a CSS variable on the grid that lays the sidebar out, and is
// remembered per library and view in localStorage.
import { injectStyle } from "./dom.js";

const CSS = `
.nd-sidegrip{position:absolute;top:0;bottom:0;left:-6px;width:10px;cursor:col-resize;z-index:4;touch-action:none;}
.nd-sidegrip::after{content:"";position:absolute;top:0;bottom:0;left:4px;width:2px;background:transparent;transition:background .12s;}
.nd-sidegrip:hover::after,.nd-sidegrip.on::after{background:var(--rl-accent,#2f7de1);}
.nd-sidehost.nd-resizing{cursor:col-resize;user-select:none;}
`;

export const SIDE_MIN = 220;
export const SIDE_MAX = 760;

export function clampSide(w, hostWidth = Infinity, min = SIDE_MIN, max = SIDE_MAX) {
  const room = Number.isFinite(hostWidth) ? Math.max(min, hostWidth - 320) : max;   // leave the middle 320px
  const n = Number(w);
  if (!Number.isFinite(n)) return null;
  return Math.round(Math.max(min, Math.min(max, room, n)));
}

export function loadSide(key, def) {
  try {
    const v = Number(localStorage.getItem(key));
    return Number.isFinite(v) && v > 0 ? clampSide(v) : def;
  } catch (e) { return def; }
}

export function saveSide(key, w) {
  try { localStorage.setItem(key, String(Math.round(w))); } catch (e) { /* private mode */ }
}

/**
 * Give `side` (positioned relative) a grip on its left edge that sets `varName` on `host`.
 * Returns the grip. Double-click puts the default width back.
 */
export function attachSideResizer(host, side, { key, varName, def = 300, min = SIDE_MIN, max = SIDE_MAX } = {}) {
  injectStyle("ndh3rl-side-resize", CSS);
  host.classList.add("nd-sidehost");
  if (!side.style.position) side.style.position = "relative";
  const apply = (w) => host.style.setProperty(varName, `${w}px`);
  apply(loadSide(key, def));
  const grip = document.createElement("div");
  grip.className = "nd-sidegrip";
  grip.title = "Drag to resize the sidebar (double-click: default width)";
  let start = null;
  const move = (e) => {
    if (!start) return;
    const w = clampSide(start.w + (start.x - e.clientX), host.getBoundingClientRect().width, min, max);
    if (w != null) { apply(w); start.now = w; }
  };
  const up = () => {
    if (!start) return;
    if (start.now != null) saveSide(key, start.now);
    start = null;
    grip.classList.remove("on"); host.classList.remove("nd-resizing");
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", up, true);
  };
  grip.addEventListener("pointerdown", (e) => {
    e.preventDefault(); e.stopPropagation();
    start = { x: e.clientX, w: side.getBoundingClientRect().width || loadSide(key, def), now: null };
    grip.classList.add("on"); host.classList.add("nd-resizing");
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
  });
  grip.addEventListener("dblclick", (e) => { e.stopPropagation(); apply(def); saveSide(key, def); });
  side.prepend(grip);
  return grip;
}
