// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// node.ndApi: the contract for ND UI Builder widgets (plan, "ndApi").
import { applyTheme } from "./theme.js";
import { applyScale } from "./scale.js";

export const KINDS = ["h3rl-media-loader", "h3rl-refmod-stack", "h3rl-refpack-stack", "h3rl-ref-prompt", "h3rl-ref-map"];

const sigOf = (getState) => { try { return JSON.stringify(getState() ?? null); } catch (e) { return ""; } };

export function makeNdApi({ kind, getState, meta = () => ({}), actions = {}, paint = () => false,
  openWindow = () => null, themeTarget = () => null, pollMs = 400, windows = [] }) {
  if (!KINDS.includes(kind)) throw new Error(`unknown ndApi kind ${kind}`);
  const subs = new Set();
  // Every change reaches subscribers: explicit notify() from the panels, plus a
  // cheap state watch while anyone listens (covers edits made outside a panel).
  let timer = null, last = null;
  const watch = () => {
    if (subs.size && !timer) {
      last = sigOf(getState);
      timer = setInterval(() => { const s = sigOf(getState); if (s !== last) { last = s; api.notify("state"); } }, pollMs);
    } else if (!subs.size && timer) { clearInterval(timer); timer = null; }
  };
  let theme = null;
  let scale = null;
  const api = {
    kind,
    version: 1,
    getState: () => JSON.parse(JSON.stringify(getState() ?? null)),
    meta,
    subscribe(fn) {
      subs.add(fn); watch();
      return () => { subs.delete(fn); watch(); };
    },
    paint,
    actions,
    /** Names of the windows openWindow() accepts and the actions, for builders. */
    describe: () => ({ kind, version: 1, actions: Object.keys(actions), windows: windows.slice() }),
    openWindow(name, opts = {}) {
      return openWindow(name, { ...opts, vars: opts.vars ?? theme, scale: opts.scale ?? scale });
    },
    setTheme(vars) { theme = vars || null; applyTheme(themeTarget(), theme); api.notify("theme"); },
    setScale(factor) {
      scale = factor == null ? null : Number(factor);
      const el = themeTarget();
      if (el) applyScale(el, { window: scale ?? 1, text: 1 });
      api.notify("scale");
    },
    get theme() { return theme; },
    get scale() { return scale; },
    notify(reason = "state") {
      if (reason === "state" && timer) last = sigOf(getState);
      for (const fn of [...subs]) {
        try { fn({ kind, reason }); } catch (err) { console.warn("[ND H3] ndApi subscriber failed", err); }
      }
    },
  };
  return api;
}
