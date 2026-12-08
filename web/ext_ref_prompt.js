// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// ND H3 Reference Prompt: the ND_H3_MENTION_TEXT widget (a multiline text with
// @-mentions), its subgraph bridge, media tracking and node.ndApi (h3rl-ref-prompt).
import { app } from "../../scripts/app.js";
import { ComfyWidgets } from "../../scripts/widgets.js";
import { MentionDecorator } from "./lib/prompt/mention_widget.js";
import { mediaIds, rewriteMedia, candidates, filterCandidates } from "./lib/prompt/mention_core.js";
import { PROMPT_NAME, promptNodeFor } from "./lib/prompt/bridge.js";
import { graphIndex, loadLibrary } from "./lib/index/graph_index.js";
import { collectSources } from "./lib/core/graph.js";
import { parseMediaState } from "./lib/media/state.js";
import { viewURL } from "./lib/media/loader_panel.js";
import { previewURL as packPreview } from "./lib/refpack/stack_panel.js";
import { readStack, previewURL as modPreview } from "./lib/refmod/stack_panel.js";
import { modPreviews } from "./lib/prompt/mention_core.js";
import { resolve } from "./lib/index/mentions.js";
import { makeNdApi } from "./lib/core/ndapi.js";
import { stringSpecFrom } from "./lib/prompt/widget_spec.js";
import { isLegacy, upgradePrompt } from "./lib/prompt/legacy_outputs.js";

export const MENTION_TYPE = "ND_H3_MENTION_TEXT";
/**
 * The textarea on screen for a multiline widget. Litegraph rendering shows the widget's own
 * element (`element` since frontend 1.4x, `inputEl` before). With Vue nodes the frontend renders
 * its own textarea and `widget.element` stays detached, so 0.1.1 decorated an element nobody saw
 * and the mentions were never coloured there (D11.11).
 */
function taOf(w, node = w?.node || w?._node) {
  const own = (w?.element?.tagName === "TEXTAREA" ? w.element : w?.inputEl) || null;

  const shown = app.canvas?.graph;
  if (node?.id != null && w?.name && (!shown || !node.graph || node.graph === shown)) {
    const esc = (s) => (globalThis.CSS?.escape ? CSS.escape(s) : String(s).replace(/"/g, '\\"'));
    const vue = document.querySelector(`[data-widgets-grid-node-id="${esc(String(node.id))}"] `
      + `[data-widget-name="${esc(w.name)}"] textarea`);
    if (vue) return vue;
  }
  return own;
}
const fields = new WeakMap();        // widget -> last mounted textarea
const decorated = new WeakMap();      // textarea -> MentionDecorator
loadLibrary().then((lib) => { globalThis.__ndh3rlLib = lib; }).catch(() => {});

function indexFor(promptNode) {
  return graphIndex(promptNode, { library: globalThis.__ndh3rlLib || null }).index;
}

function previewsFor(promptNode) {
  return (index) => {
    const out = {};
    const src = collectSources(promptNode);
    const loader = src.media[0];
    if (loader) {
      const st = parseMediaState(loader.widgets?.find((w) => w.name === "media_state")?.value || "{}");
      for (const it of st?.items || []) if (it.kind === "picture" && it.uid) out[`m:pic:${it.uid}`] = viewURL(it.file);
    }
    // RefMod previews are served by their preview stem (the stack row's `preview`), not by the
    // .safetensors path the index carries: 0.1.1 asked for the file and always got a 404 (D11.11).
    const mods = modPreviews(src.refmods.map((n) => readStack(n).picks));
    for (const g of index.groups || []) {
      if (!g.file) continue;
      if (g.source === "refpack") out[`refpack:${g.name}`] = packPreview(g.file);
      else if (g.source === "refmod") { const stem = mods[g.name]; out[`refmod:${g.name}`] = stem ? modPreview(stem) : null; }
    }
    return out;
  };
}

function decorate(widget, promptNode, host = promptNode) {
  const ta = taOf(widget, host);
  const old = fields.get(widget);
  if (old && old !== ta) {
    decorated.get(old)?.destroy();
    decorated.delete(old);
    fields.delete(widget);
  }
  if (!ta?.isConnected || !promptNode) return null;
  fields.set(widget, ta);
  const previous = decorated.get(ta);
  // An embedded node is actually on the panel. Other graph fields are covered.
  if (document.documentElement.classList.contains("ndk-um-open") && !ta.closest(".ndk-uimode")) {
    if (previous && !previous.dead) previous.destroy();
    decorated.delete(ta);
    return null;
  }
  if (previous && !previous.dead) return previous;
  const d = new MentionDecorator(ta, {
    getIndex: () => indexFor(promptNode),
    previews: previewsFor(promptNode),
    onPick: (text) => { widget.value = text; widget.callback?.(text); },
  });
  decorated.set(ta, d);
  return d;
}

/** Follow loader reorders: @Picture n that pointed at a moved item is renumbered. */
function trackMedia(promptNode, widget) {
  let index;
  try { index = indexFor(promptNode); } catch (e) { return; }
  const props = (promptNode.properties ||= {});
  const old = props.rl_media_ids;
  if (old && typeof widget.value === "string" && widget.value.includes("@")) {
    const r = rewriteMedia(widget.value, old, index);
    if (r.changed) {
      widget.value = r.text;
      { const ta = taOf(widget); if (ta) { ta.value = r.text; ta.dispatchEvent(new Event("input")); } }
      promptNode.setDirtyCanvas?.(true, true);
    }
  }
  props.rl_media_ids = mediaIds(index);
}

function textWidgets(graph) {
  const out = [];
  for (const n of graph?._nodes || graph?.nodes || []) {
    const isPrompt = (n.comfyClass || n.type) === PROMPT_NAME;
    if (!isPrompt && !n.subgraph) continue;
    for (const w of n.widgets || []) {
      if (isPrompt) { if (w.name === "text") out.push([n, w, n]); continue; }
      const inner = promptNodeFor(n, w.name);
      if (inner) out.push([n, w, inner]);
    }
  }
  return out;
}

/** Decorates prompt widgets (and subgraph hosts showing one) and tracks media, once a second. */
function tick() {
  const graphs = new Set([app.graph, app.canvas?.graph].filter(Boolean));
  for (const g of graphs) {
    for (const [n, w, promptNode] of textWidgets(g)) {
      decorate(w, promptNode, n);
      if (n === promptNode) trackMedia(promptNode, w);
    }
  }
}

app.registerExtension({
  name: "ND.H3RefLoaders.ReferencePrompt",
  setup() {
    const refresh = () => { try { tick(); } catch { /* graph mid-change */ } };
    window.addEventListener("nd-uimode", refresh);
    setInterval(refresh, 1000);
  },
  /** 0.1.1 workflows: give old three-output Reference Prompts an Unpack node (D11.11). */
  afterConfigureGraph() {
    const graphs = [app.graph, ...(app.graph?.subgraphs?.values?.() || [])];
    for (const g of graphs) {
      for (const n of [...(g?._nodes || g?.nodes || [])]) {
        if ((n.comfyClass || n.type) !== PROMPT_NAME || !isLegacy(n)) continue;
        try {
          const r = upgradePrompt(n, (t) => window.LiteGraph?.createNode(t));
          if (r.skipped) console.warn(`[ND H3] Reference Prompt #${n.id}: ${r.skipped} old link(s) could not be moved to the Unpack node.`);
        } catch (err) { console.warn("[ND H3] Reference Prompt upgrade failed:", err); }
      }
      g?.setDirtyCanvas?.(true, true);
    }
  },
  getCustomWidgets() {
    return {
      [MENTION_TYPE](node, inputName, inputData, appRef) {
        const spec = stringSpecFrom(inputData);
        let res;
        try {
          res = ComfyWidgets.STRING(node, inputName, spec, appRef || app);
        } catch (err) {
          // Never block node creation: fall back to a plain text widget.
          console.warn("[ND H3] mention widget fell back to a text widget", err);
          res = { widget: node.addWidget("text", inputName, spec[1].default, () => {}, {}) };
        }
        setTimeout(() => { try { decorate(res.widget, promptNodeFor(node, inputName) || node, node); } catch (e) { /* later tick */ } }, 0);
        return res;
      },
    };
  },
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name !== PROMPT_NAME) return;
    const onNodeCreated = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      const r = onNodeCreated?.apply(this, arguments);
      const node = this;
      const textW = () => node.widgets?.find((w) => w.name === "text");
      this.ndApi = makeNdApi({
        kind: "h3rl-ref-prompt",
        getState: () => ({ text: textW()?.value || "" }),
        meta: () => {
          const res = resolve(textW()?.value || "", indexFor(node));
          return { mentions: res.mentions.length, warnings: res.warnings.length, resolved: res.resolved };
        },
        actions: {
          getText: () => textW()?.value || "",
          setText: (t) => {
            const w = textW(); if (!w) return false;
            w.value = String(t);
            { const ta = taOf(w); if (ta) { ta.value = w.value; ta.dispatchEvent(new Event("input")); } }
            node.ndApi.notify("state"); return true;
          },
          listCandidates: (query = "") => {
            const index = indexFor(node);
            return filterCandidates(candidates(index, previewsFor(node)(index)), query);
          },
          /** Insert a mention token (e.g. "@Mod:Hero") at the caret, or at the end. */
          insertMention: (token) => {
            const w = textW(); if (!w) return false;
            const ta = taOf(w);
            const text = String(w.value || "");
            const pos = ta && document.activeElement === ta ? ta.selectionStart : text.length;
            const left = pos > 0 && !/\s/.test(text[pos - 1]) ? " " : "";
            const value = text.slice(0, pos) + left + token + " " + text.slice(pos);
            w.value = value;
            if (ta) { ta.value = value; ta.dispatchEvent(new Event("input")); }
            node.ndApi.notify("state"); return true;
          },
          resolve: () => resolve(textW()?.value || "", indexFor(node)),
        },
        themeTarget: () => taOf(textW()),
      });
      return r;
    };
    const onRemoved = nodeType.prototype.onRemoved;
    nodeType.prototype.onRemoved = function () {
      const ta = taOf(this.widgets?.find((w) => w.name === "text"));
      if (ta && decorated.has(ta)) { decorated.get(ta).destroy(); decorated.delete(ta); }
      return onRemoved?.apply(this, arguments);
    };
  },
});
