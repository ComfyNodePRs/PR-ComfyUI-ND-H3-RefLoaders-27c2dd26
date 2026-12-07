// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// The base window: title bar (drag), size menu (window/text scale per window
// key), Esc closes, works inside a foreign popupHost (ND UI Builder) or body.
import { h, injectStyle, clamp } from "./dom.js";
import { rootCss, applyTheme } from "./theme.js";
import { getScale, setScale, applyScale, STEPS } from "./scale.js";
import { t } from "./i18n.js";
import { installCanvasPassthrough } from "./passthrough.js";

const CSS = `${rootCss(".ndh3rl-root")}
.ndh3rl-modal-back{position:fixed;inset:0;z-index:9000;background:rgba(0,0,0,.35)}
.ndh3rl-modal{position:fixed;z-index:9001;display:flex;flex-direction:column;min-width:320px;max-width:96vw;max-height:92vh;
 background:var(--rl-bg);border:1px solid var(--rl-border-strong);border-radius:var(--rl-rl);box-shadow:0 12px 40px rgba(0,0,0,.45);overflow:hidden}
.ndh3rl-modal-head{display:flex;align-items:center;gap:8px;padding:6px 8px 6px 12px;background:var(--rl-s1);
 border-bottom:1px solid var(--rl-border);cursor:move;user-select:none}
.ndh3rl-modal-title{flex:1;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ndh3rl-btn{height:var(--rl-ctl);padding:0 10px;border-radius:var(--rl-rs);border:1px solid var(--rl-border);
 background:var(--rl-s2);color:var(--rl-text);cursor:pointer;font:inherit}
.ndh3rl-btn:hover{background:var(--rl-s3)}
.ndh3rl-btn.primary{background:var(--rl-accent);color:var(--rl-on-accent);border-color:transparent}
.ndh3rl-btn.icon{width:var(--rl-ctl);padding:0}
.ndh3rl-modal-body{flex:1;overflow:auto;padding:10px 12px}
.ndh3rl-menu{position:absolute;z-index:9002;background:var(--rl-s1);border:1px solid var(--rl-border-strong);
 border-radius:var(--rl-rm);padding:6px;display:grid;grid-template-columns:auto auto;gap:4px 8px;align-items:center}
.ndh3rl-fit{display:flex;flex-direction:column;gap:6px}
.ndh3rl-fit label{display:flex;align-items:center;gap:6px}
.ndh3rl-fit .ndh3rl-field{flex:1 1 auto;min-width:64px}
.ndh3rl-swatch{flex:0 0 30px;width:30px;height:24px;padding:0;border:1px solid var(--rl-field-border);border-radius:var(--rl-rs);background:none;cursor:pointer}
.ndh3rl-menu select{background:var(--rl-field-bg);color:var(--rl-text);border:1px solid var(--rl-field-border);border-radius:var(--rl-rs)}
`;

export function ensureBaseStyle() { injectStyle("ndh3rl-base", CSS); }

let zTop = 9001;

/**
 * openModal({title, key, content, host, vars, scale, width, onClose, buttons})
 * -> {el, body, close, setTitle}
 */
export function openModal({ title = "", key = "settings", content = null, host = null, vars = null, scale = null,
  width = 560, onClose = null, backdrop = true } = {}) {
  ensureBaseStyle();
  const parent = host || document.body;
  const back = backdrop ? h("div", { class: "ndh3rl-modal-back" }) : null;
  const body = h("div", { class: "ndh3rl-modal-body", dataset: { rlScroll: "" } });
  const titleEl = h("div", { class: "ndh3rl-modal-title" }, title);
  const sizeBtn = h("button", { class: "ndh3rl-btn icon", title: t("size") }, "Aa");
  const closeBtn = h("button", { class: "ndh3rl-btn icon", title: t("close") }, "✕");
  const head = h("div", { class: "ndh3rl-modal-head" }, titleEl, sizeBtn, closeBtn);
  const el = h("div", { class: "ndh3rl-root ndh3rl-modal", role: "dialog", style: { width: `${width}px` } }, head, body);
  el.style.zIndex = String(++zTop);
  applyTheme(el, vars);
  const sc = scale != null ? { window: Number(scale), text: 1 } : getScale(key);
  applyScale(el, sc);
  if (content) body.append(content);
  if (back) parent.append(back);
  parent.append(el);
  // centre
  const r = el.getBoundingClientRect?.() || { width, height: 300 };
  el.style.left = `${Math.max(8, (innerWidth - r.width * sc.window) / 2 / sc.window)}px`;
  el.style.top = `${Math.max(8, (innerHeight - r.height * sc.window) / 3 / sc.window)}px`;

  let menu = null;
  const closeMenu = () => { menu?.remove(); menu = null; };
  sizeBtn.onclick = (e) => {
    e.stopPropagation();
    if (menu) return closeMenu();
    const cur = getScale(key);
    const mk = (which) => {
      const s = h("select", {}, STEPS.filter((v) => (which === "text" ? v >= 0.8 : true))
        .map((v) => h("option", { value: v, selected: Math.abs(v - cur[which]) < 1e-6 }, `${Math.round(v * 100)}%`)));
      s.onchange = () => { const next = setScale(key, { [which]: Number(s.value) }); applyScale(el, next); };
      return s;
    };
    menu = h("div", { class: "ndh3rl-menu", onpointerdown: (ev) => ev.stopPropagation(), onclick: (ev) => ev.stopPropagation() }, t("window"), mk("window"), t("text"), mk("text"),
      h("button", { class: "ndh3rl-btn", onclick: () => { applyScale(el, setScale(key, { window: 1, text: 1 })); closeMenu(); } }, t("reset")));
    menu.style.right = "8px";
    menu.style.top = "36px";
    el.append(menu);
  };

  // drag by the title bar
  head.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button")) return;
    const z = Number(el.style.zoom || 1) || 1;
    const sx = e.clientX, sy = e.clientY;
    const ox = parseFloat(el.style.left) || 0, oy = parseFloat(el.style.top) || 0;
    head.setPointerCapture?.(e.pointerId);
    const mv = (ev) => {
      el.style.left = `${clamp(ox + (ev.clientX - sx) / z, -200, innerWidth / z - 60)}px`;
      el.style.top = `${clamp(oy + (ev.clientY - sy) / z, 0, innerHeight / z - 30)}px`;
    };
    const upf = () => { head.removeEventListener("pointermove", mv); head.removeEventListener("pointerup", upf); };
    head.addEventListener("pointermove", mv);
    head.addEventListener("pointerup", upf);
  });
  // Bring to front; close the size menu only on a press outside it (a press on its
  // selects or buttons used to bubble here and close it before anything changed).
  el.addEventListener("pointerdown", (e) => {
    el.style.zIndex = String(++zTop);
    if (menu && !menu.contains(e.target) && !sizeBtn.contains(e.target)) closeMenu();
  });

  let closed = false;
  const onKey = (e) => { if (e.key === "Escape" && Number(el.style.zIndex) === zTop) { e.stopPropagation(); close(); } };
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKey, true);
    el.remove();
    back?.remove();
    onClose?.();
  };
  document.addEventListener("keydown", onKey, true);
  closeBtn.onclick = close;
  if (back) back.onclick = close;
  return { el, body, close, setTitle: (s) => { titleEl.textContent = s; }, head };
}

export { installCanvasPassthrough };
