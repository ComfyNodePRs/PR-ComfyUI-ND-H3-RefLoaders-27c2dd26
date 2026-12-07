// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
export function toast(message, { severity = "info", life = 4000, app = globalThis.app } = {}) {
  const t = app?.extensionManager?.toast;
  if (t?.add) { t.add({ severity, summary: "ND H3", detail: message, life }); return; }
  if (typeof document === "undefined") { console.log(`[ND H3] ${message}`); return; }
  const el = document.createElement("div");
  el.className = "ndh3rl-root ndh3rl-toast";
  el.textContent = message;
  Object.assign(el.style, { position: "fixed", right: "16px", bottom: "16px", zIndex: 10000, padding: "8px 12px",
    background: "var(--rl-s1)", color: severity === "error" ? "var(--rl-danger)" : "var(--rl-text)",
    border: "1px solid var(--rl-border)", borderRadius: "var(--rl-rm)" });
  document.body.append(el);
  setTimeout(() => el.remove(), life);
}
