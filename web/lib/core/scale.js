// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// Per-window scale (window 0.75-2.0, text 0.8-2.0) kept in localStorage
// "ndh3rl.scale.window"; panels on nodes scale 1.0-3.0 like Fantastic.
import { clamp } from "./dom.js";

export const WINDOW_KEYS = ["library", "settings", "clip", "create", "scenes", "dropdown", "edit"];
export const LIMITS = { window: [0.75, 2.0], text: [0.8, 2.0], panel: [1.0, 3.0] };
export const STEPS = [0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const STORE = "ndh3rl.scale.window";

function store() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

export function readAll() {
  try { return JSON.parse(store()?.getItem(STORE) || "{}") || {}; } catch { return {}; }
}

export function getScale(key) {
  const v = readAll()[key] || {};
  return { window: clamp(Number(v.window) || 1, ...LIMITS.window), text: clamp(Number(v.text) || 1, ...LIMITS.text) };
}

export function setScale(key, { window, text } = {}) {
  const all = readAll();
  const cur = getScale(key);
  all[key] = { window: clamp(Number(window ?? cur.window), ...LIMITS.window),
    text: clamp(Number(text ?? cur.text), ...LIMITS.text) };
  try { store()?.setItem(STORE, JSON.stringify(all)); } catch { /* private mode */ }
  return all[key];
}

export const clampPanel = (v) => clamp(Number(v) || 1, ...LIMITS.panel);

/** Apply a scale to a window element: CSS vars + zoom (falls back to transform). */
export function applyScale(el, { window = 1, text = 1 } = {}) {
  if (!el) return;
  el.style.setProperty("--rl-scale-window", String(window));
  el.style.setProperty("--rl-scale-text", String(text));
  if ("zoom" in el.style) el.style.zoom = String(window);
  else { el.style.transformOrigin = "top left"; el.style.transform = `scale(${window})`; }
}
