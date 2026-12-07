// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// ND H3 Reference Map: live preview of the map (numbered in the browser exactly
// as Python numbers it) with Copy; after a run, the node's own output.
import { h, injectStyle } from "../core/dom.js";
import { ensureBaseStyle } from "../core/modal.js";
import { referenceMap, llmContext } from "../index/render.js";
import { graphIndex, loadLibrary } from "../index/graph_index.js";

export const MAP_NAME = "NDH3ReferenceMap";
/** Minimum height of the preview panel (bar + a few lines of text) and node width. */
export const MAP_MIN_PANEL = 170;
export const MAP_MIN_WIDTH = 420;
const CSS = `
.ndrm-root{display:flex;flex-direction:column;gap:4px;height:100%;min-height:0;overflow:hidden;box-sizing:border-box;padding:4px;font-size:11px;color:var(--rl-text)}
.ndrm-bar{display:flex;gap:6px;align-items:center}
.ndrm-bar .ndrm-state{flex:1;color:var(--rl-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ndrm-pre{flex:1;min-height:60px;margin:0;overflow:auto;white-space:pre-wrap;word-break:break-word;background:var(--rl-s1);
  border:1px solid var(--rl-border);border-radius:var(--rl-rs);padding:6px;font:11px/1.4 ui-monospace,Menlo,Consolas,monospace}
`;

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* fall back */ }
  const ta = h("textarea", { value: text, style: "position:fixed;left:-9999px" });
  document.body.append(ta); ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
  ta.remove();
  return ok;
}

export class MapPanel {
  static all = new Set();

  constructor(node) {
    ensureBaseStyle(); injectStyle("ndh3rl-refmap", CSS);
    this.node = node;
    this.sig = "";
    this.ran = null;      // {text, sig} of the last run
    this.state = h("span", { class: "ndrm-state" });
    this.pre = h("pre", { class: "ndrm-pre" });
    const btn = (label, title, fn) => h("button", { class: "ndh3rl-btn", title, onclick: fn }, label);
    this.copyBtn = btn("Copy", "Copy the map shown", () => this.copy("map"));
    this.root = h("div", { class: "ndh3rl-root ndrm-root" },
      h("div", { class: "ndrm-bar" }, this.state, this.copyBtn,
        btn("Copy LLM context", "Copy the references described for a language model", () => this.copy("llm"))),
      this.pre);
    MapPanel.all.add(this);
    loadLibrary().then(() => this.refresh(true)).catch(() => {});
    this.timer = setInterval(() => { if (this.root.isConnected) this.refresh(); }, 1000);
    this.refresh(true);
  }

  task() {
    const v = this.node.widgets?.find((w) => w.name === "prompt_format")?.value;
    return v === "H3 Image" ? "h3_image" : "h3_video";
  }

  style() { return this.node.widgets?.find((w) => w.name === "llm_style")?.value || "detailed"; }

  compute() {
    let lib = null;
    try { lib = globalThis.__ndh3rlLib || null; } catch (e) { lib = null; }
    return graphIndex(this.node, { task: this.task(), library: lib });
  }

  /** Live text; the last run's text while the graph still matches it. */
  refresh(force = false) {
    let live;
    try { live = this.compute(); } catch (e) { this.state.textContent = `preview unavailable: ${e.message}`; return; }
    const sig = JSON.stringify(live.desc);
    if (!force && sig === this.sig) return;
    const changed = sig !== this.sig;
    this.sig = sig;
    this.live = live;
    if (this.ran && this.ran.sig === sig && !changed) return;
    if (this.ran && this.ran.sig === sig) { this.show(this.ran.text, "last run"); return; }
    const n = live.index.entries.length;
    this.show(referenceMap(live.index, live.warnings), `live preview · ${n} tag${n === 1 ? "" : "s"}`);
  }

  show(text, state) { this.pre.textContent = text; this.state.textContent = state; this.text = text; }

  executed(text) {
    if (typeof text !== "string") return;
    this.ran = { text, sig: this.sig };
    this.show(text, "last run");
  }

  async copy(what) {
    const text = what === "llm" ? llmContext(this.live?.index || { groups: [], entries: [] }, this.style()) : this.text || "";
    const ok = await copyText(text);
    const old = this.copyBtn.textContent;
    if (what === "map") { this.copyBtn.textContent = ok ? "Copied" : "Copy failed"; setTimeout(() => { this.copyBtn.textContent = old; }, 1200); }
    return ok;
  }

  destroy() { clearInterval(this.timer); MapPanel.all.delete(this); }
}

export function refreshAllMaps() { for (const p of MapPanel.all) if (p.root.isConnected) p.refresh(true); }
