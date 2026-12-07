// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// Theme tokens: ND UI Builder's --ndk-* first, then fixed ND values. The accent is the
// Neural Dreamer blue (#2f7de1) rather than ComfyUI's primary colour (0.1.1). All
// colours are var() chains, so a ComfyUI theme switch repaints without reload.
export const TOKENS = {
  // Surfaces (0.1.2, D11.2): fixed ND dark values, all DARKER than a ComfyUI node body (#353535), as in
  // the Fantastic fork. They used to fall back to ComfyUI's menu variables (--comfy-menu-bg is #353535,
  // the node's own colour), so frames and inner blocks came out light grey. --ndk-* still overrides.
  "--rl-bg": "var(--ndk-bg, #1b1d22)",                    // frames, windows, panels inside a node
  "--rl-s1": "var(--ndk-s1, #202329)",                    // headers, cards, menus
  "--rl-s2": "var(--ndk-s2, #282b32)",                    // buttons, active tabs
  "--rl-s3": "var(--ndk-s3, #2f323a)",                    // hover
  "--rl-border": "var(--ndk-border, #3a3e48)",
  "--rl-border-strong": "var(--ndk-border-strong, #4a4f5b)",
  "--rl-text": "var(--ndk-text, #dddddd)",
  "--rl-muted": "var(--ndk-muted, #9aa0a8)",
  "--rl-faint": "var(--ndk-faint, #6d6f78)",
  "--rl-accent": "var(--ndk-accent, #2f7de1)",            // ND blue (ComfyUI-NeuralDreamer-Nodes)
  // The second accent (0.1.2, D11.8): purple, ONLY for the single most important highlight (the selected
  // item of a library). Everything else uses the blue.
  "--rl-accent2": "var(--ndk-accent2, #a463f2)",
  "--rl-accent2-soft": "color-mix(in srgb, var(--rl-accent2) 24%, transparent)",
  "--rl-accent-soft": "color-mix(in srgb, var(--rl-accent) 22%, transparent)",
  "--rl-on-accent": "var(--ndk-on-accent, #ffffff)",
  "--rl-accent-glow": "color-mix(in srgb, var(--rl-accent) 55%, transparent)",
  "--rl-danger": "var(--ndk-danger, #e5484d)",
  "--rl-warning": "var(--ndk-warning, #f07070)",          // warnings stay red (user decision 0.1.1)
  "--rl-success": "var(--ndk-success, #4c9be8)",
  "--rl-field-bg": "var(--ndk-field-bg, #15171b)",        // slots, fields, thumbs: the darkest
  "--rl-field-border": "var(--ndk-field-border, var(--rl-border))",
  "--rl-rs": "4px", "--rl-rm": "6px", "--rl-rl": "10px",
  "--rl-ctl": "26px", "--rl-fs": "12px",
  "--rl-mention-media": "var(--rl-accent)",
  "--rl-mention-mod": "var(--rl-accent)",
  "--rl-mention-pack": "var(--rl-accent)",
  "--rl-mention-missing": "var(--rl-danger)",
  "--rl-scale-window": "1", "--rl-scale-text": "1",
};

export const NDK_NAMES = ["bg", "s1", "s2", "s3", "text", "muted", "faint", "accent", "accent2", "on-accent",
  "border", "border-strong", "danger", "warning", "success", "field-bg", "field-border"];

export function rootCss(selector = ".ndh3rl-root") {
  const body = Object.entries(TOKENS).map(([k, v]) => `  ${k}: ${v};`).join("\n");
  return `${selector} {\n${body}\n  color: var(--rl-text); font-size: calc(var(--rl-fs) * var(--rl-scale-text));\n}`;
}

/** Set (object of "--ndk-*" -> value) or clear (null) a custom theme on one element. */
export function applyTheme(el, vars) {
  if (!el) return;
  const prev = el.__ndh3rlTheme || [];
  for (const k of prev) el.style.removeProperty(k);
  el.__ndh3rlTheme = [];
  if (!vars) return;
  for (const [k, v] of Object.entries(vars)) {
    if (!k.startsWith("--ndk-") || v == null) continue;
    el.style.setProperty(k, String(v));
    el.__ndh3rlTheme.push(k);
  }
}

/** The current --ndk-* values seen on an element (for handing a theme on). */
export function varsFor(el) {
  const out = {};
  if (!el || typeof getComputedStyle !== "function") return out;
  const cs = getComputedStyle(el);
  for (const n of NDK_NAMES) {
    const v = cs.getPropertyValue(`--ndk-${n}`).trim();
    if (v) out[`--ndk-${n}`] = v;
  }
  return out;
}
