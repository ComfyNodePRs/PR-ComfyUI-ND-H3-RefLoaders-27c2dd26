// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// Canvas passthrough for our DOM widgets (plan, "Перемещение по канвасу"):
// middle button pans, the wheel scrolls a scrollable list first and zooms
// otherwise; the right button is never intercepted; the left button stays
// with the UI unless the canvas is read-only (space held). Written from the
// public LiteGraph canvas methods; no frontend code copied.

/** Nearest ancestor between target and root that can scroll in the wheel's direction. */
export function scrollableFor(target, root, dx, dy) {
  for (let el = target; el && el !== root?.parentElement; el = el.parentElement) {
    const marked = el.dataset?.rlScroll !== undefined;
    const st = typeof getComputedStyle === "function" ? getComputedStyle(el) : el.style || {};
    const oy = st.overflowY || st.overflow;
    const ox = st.overflowX || st.overflow;
    const canY = (marked || oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight;
    const canX = (marked || ox === "auto" || ox === "scroll") && el.scrollWidth > el.clientWidth;
    if (canY && dy) {
      if ((dy < 0 && el.scrollTop > 0) || (dy > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1)) return el;
    }
    if (canX && dx) {
      if ((dx < 0 && el.scrollLeft > 0) || (dx > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1)) return el;
    }
    if (el === root) break;
  }
  return null;
}

/** What a wheel event should do: "scroll" (leave it to the list), "zoom" or "canvas". */
export function wheelAction(e, scrollEl, navigationMode = "legacy") {
  if (scrollEl && !(e.ctrlKey || e.metaKey)) return "scroll";
  if (navigationMode === "legacy" || e.ctrlKey || e.metaKey) return "zoom";
  return "canvas";
}

function canvasOf(app) { return app?.canvas || null; }

function forward(app, method, e) {
  const c = canvasOf(app);
  if (c && typeof c[method] === "function") { c[method](e); return true; }
  const el = c?.canvas;
  if (el) { el.dispatchEvent(new e.constructor(e.type, e)); return true; }
  return false;
}

export function installCanvasPassthrough(root, { app = globalThis.app, navigationMode } = {}) {
  if (!root || root.__ndh3rlPass) return () => {};
  root.__ndh3rlPass = true;
  let panning = false;
  const mode = () => navigationMode
    || app?.extensionManager?.setting?.get?.("Comfy.Canvas.NavigationMode")
    || app?.ui?.settings?.getSettingValue?.("Comfy.Canvas.NavigationMode") || "legacy";

  const down = (e) => {
    const readOnly = !!canvasOf(app)?.read_only;
    if (e.button === 1 || (e.button === 0 && readOnly)) {
      e.preventDefault();
      e.stopPropagation();
      panning = true;
      try { root.setPointerCapture?.(e.pointerId); } catch { /* not capturable */ }
      forward(app, "processMouseDown", e);
    }
    // button 2: untouched (our own context menus handle it on tiles)
  };
  const move = (e) => { if (panning) { e.preventDefault(); forward(app, "processMouseMove", e); } };
  const up = (e) => {
    if (!panning) return;
    panning = false;
    try { root.releasePointerCapture?.(e.pointerId); } catch { /* released */ }
    forward(app, "processMouseUp", e);
  };
  const wheel = (e) => {
    const sc = scrollableFor(e.target, root, e.deltaX, e.deltaY);
    const act = wheelAction(e, sc, mode());
    if (act === "scroll") { e.stopPropagation(); return; }
    e.preventDefault();
    e.stopPropagation();
    const c = canvasOf(app);
    if (act === "zoom" && c?.processMouseWheel) c.processMouseWheel(e);
    else forward(app, "processMouseWheel", e) || c?.canvas?.dispatchEvent(new WheelEvent("wheel", e));
  };
  const aux = (e) => { if (e.button === 1) e.preventDefault(); };   // no browser autoscroll

  root.addEventListener("pointerdown", down, true);
  root.addEventListener("pointermove", move, true);
  root.addEventListener("pointerup", up, true);
  root.addEventListener("pointercancel", up, true);
  root.addEventListener("wheel", wheel, { capture: true, passive: false });
  root.addEventListener("auxclick", aux, true);
  root.addEventListener("mousedown", aux, true);
  return () => {
    root.__ndh3rlPass = false;
    root.removeEventListener("pointerdown", down, true);
    root.removeEventListener("pointermove", move, true);
    root.removeEventListener("pointerup", up, true);
    root.removeEventListener("pointercancel", up, true);
    root.removeEventListener("wheel", wheel, { capture: true });
    root.removeEventListener("auxclick", aux, true);
    root.removeEventListener("mousedown", aux, true);
  };
}
