// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// Tiny DOM helpers. Modules under lib/ only export; they never touch the page on import.

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** h("div", {class: "x", style: {gap: "4px"}, onclick: fn}, child, "text") */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class" || k === "className") el.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const injected = new Set();
/** Insert a <style id=…> once per page. */
export function injectStyle(id, text) {
  if (injected.has(id) || document.getElementById(id)) { injected.add(id); return; }
  const s = document.createElement("style");
  s.id = id;
  s.textContent = text;
  document.head.append(s);
  injected.add(id);
}

export function empty(el) { while (el.firstChild) el.firstChild.remove(); return el; }

export function on(el, type, fn, opts) {
  el.addEventListener(type, fn, opts);
  return () => el.removeEventListener(type, fn, opts);
}

export function debounce(fn, ms = 120) {
  let t = null;
  const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  d.cancel = () => clearTimeout(t);
  return d;
}

export function uid(prefix = "u") {
  const r = (globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`);
  return `${prefix}${r.replace(/-/g, "").slice(0, 10)}`;
}
