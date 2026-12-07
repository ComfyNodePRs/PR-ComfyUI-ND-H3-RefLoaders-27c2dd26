// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// Portions adapted from Fantastic MiniMax H3 Prompt Builder (MIT, Copyright (c) 2026 Adudeguyman),
// neural-dreamer fork commit 1d6378c, web/medialoader.js: the Media Loader panel, tiles, presets and the
// clip editor (trim, crop, rotate, mirror, size, sound, frame capture, bake). Changes: no masked edit,
// SAM or subject brush; block visibility with «hidden: N»; split layouts and a settings window;
// state as {version, items, blocks}; ND H3 node names, routes and storage keys; ndApi; canvas passthrough.
/* MiniMax H3 Media Loader — frontend
 * On-node panel: drag-and-drop plus a file picker, previews with playback,
 * drag-to-reorder, and per-video audio split routing.
 *
 * Tag numbers shown here follow the native node's presentation order:
 * images, then videos (a paired soundtrack's <Audio N> emitted just before
 * its <Video N>), then standalone audio. Ordinals are 1-based per type.
 */
import { app } from "../../../../scripts/app.js";
import { api } from "../../../../scripts/api.js";
import { openModal, ensureBaseStyle } from "../core/modal.js";
import { releaseFixedHeight, sizeFreshNode } from "../core/node_fill.js";
import { applyTheme } from "../core/theme.js";
import { t as tr } from "../core/i18n.js";
import {
  BLOCKS, blocksFromSetting, clampRatio, parseMediaState, serializeMediaState, dropMaskKeys, arrangement, computeTags,
} from "./state.js";
export { BLOCKS, clampRatio, parseMediaState, serializeMediaState, dropMaskKeys, arrangement, computeTags };

export const LOADER_NAME = "NDH3MediaLoader";
export const MAX = { picture: 9, video: 3, audio: 3, total: 12 };
// H3 policy: 2-15s per reference clip, 15s total per media type.
export const TRIM_FPS = 24;   // H3's timeline; used for frame-stepping
export const CLIP = { min: 2, max: 15, totalPerType: 15 };

/** Audio clips in play, counting split soundtracks — they spend the same
 *  budget as standalone clips even though they use a different slot group. */
export function audioCount(all) {
  return (all || []).filter(isOn).reduce((n, it) => {
    if (it.kind === "audio") return n + 1;
    // nodes.py defaults a missing audio_mode to "paired" — count the same
    if (it.kind === "video" && it.has_audio &&
        (it.audio_mode || "paired") !== "off") return n + 1;
    return n;
  }, 0);
}

/** Duration actually sent: the trimmed span when a trim is set. */
export function effDuration(it) {
  const full = it.duration || 0;
  const t = it.trim;
  if (!t || (!t.start && !t.end)) return full;
  const a = Math.max(0, t.start || 0);
  const b = t.end ? Math.min(t.end, full || t.end) : full;
  return Math.max(0, b - a);
}

/** Total seconds per media type, for the 15s-per-type ceiling. */
export function durations(all) {
  const on = (all || []).filter(isOn);
  const sum = (list) => list.reduce((t, i) => t + effDuration(i), 0);
  return {
    video: sum(on.filter((i) => i.kind === "video")),
    audio: sum(on.filter((i) => i.kind === "audio" ||
      (i.kind === "video" && i.has_audio && (i.audio_mode || "paired") !== "off"))),
  };
}

/* ---------------------------------------------------------------- utils */

/** The '?' of the help button: a path centred on (8, 8) in a 16-unit box (D11.13). */
export const HELP_GLYPH = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.6 5.5a2.4 2.4 0 1 1 3.55 2.1'
  + 'c-.75.45-1.15.9-1.15 1.9" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>'
  + '<circle cx="8" cy="11.9" r="1" fill="currentColor"/></svg>';
function helpGlyph() {
  const t = document.createElement("template");
  t.innerHTML = HELP_GLYPH;
  return t.content.firstChild;
}

function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "style" && typeof v === "object") Object.assign(e.style, v);
    else if (k === "class") e.className = v;
    else if (k === "dataset") Object.assign(e.dataset, v);
    else if (k.startsWith("on") && typeof v === "function")
      e.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in e) {
      // Some DOM properties are read-only (input.list, input.form, ...);
      // assigning throws in strict mode, so fall back to the attribute.
      try { e[k] = v; } catch (err) { e.setAttribute(k, v); }
    }
    else e.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null) continue;
    e.append(c.nodeType ? c : document.createTextNode(c));
  }
  return e;
}

export function viewURL(annotated) {
  let name = String(annotated || ""), type = "input";
  const m = name.match(/^(.*)\s\[(input|output|temp)\]$/);
  if (m) { name = m[1]; type = m[2]; }
  let sub = "";
  const slash = name.lastIndexOf("/");
  if (slash >= 0) { sub = name.slice(0, slash); name = name.slice(slash + 1); }
  return api.apiURL(`/view?filename=${encodeURIComponent(name)}` +
    `&subfolder=${encodeURIComponent(sub)}&type=${type}`);
}

export function fmtSpan(item) {
  const t = item.trim || {};
  const a = t.start || 0;
  const b = t.end || item.duration || 0;
  return `${a.toFixed(1)}\u2013${b.toFixed(1)}s`;
}

function fmtDur(s) {
  if (s == null) return "";
  return s >= 60
    ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`
    : `${(Math.round(s * 10) / 10).toFixed(1)}s`;
}

/** Tag numbering, mirroring comfy_extras/nodes_minimax_h3.py ordering. */
/** An item counts unless it has been switched off. */
/** Subject names are one word (letters, digits, - and _, up to 40). Call
 *  first thing in a name field's input handler: anything else — a space
 *  typed, or text pasted — is dropped as it arrives, keeping the caret. */
export function keepNameChars(e) {
  const inp = e?.target;
  if (!inp) return;
  const v = inp.value, bad = /[^A-Za-z0-9_-]/g;
  const clean = v.replace(bad, "").slice(0, 40);
  if (clean === v) return;
  const caret = inp.selectionStart ?? v.length;
  const pos = Math.min(clean.length, v.slice(0, caret).replace(bad, "").length);
  inp.value = clean;
  try { inp.setSelectionRange(pos, pos); } catch (err) { /* not focusable */ }
}

/** Sent to the model as a reference. The clip being edited is one too. */
export function isOn(item) {
  return item && item.enabled !== false;
}

export function fileCount(all) {
  let n = 0;
  (all || []).filter(isOn).forEach((it) => {
    n += 1;
    if (it.kind === "video" && it.has_audio && (it.audio_mode || "paired") !== "off")
      n += 1;
  });
  return n;
}

/* --------------------------------------------------- renderer detection */

/** True when the Vue renderer (Nodes 2.0) appears to be active.
 *  Detection is best-effort and never throws: when unsure we assume Vue,
 *  because the Vue-safe paths also work under LiteGraph. */
export function isVueNodes() {
  try {
    const s = app.ui?.settings;
    const flag = s?.getSettingValue?.("Comfy.VueNodes.Enabled")
      ?? s?.getSettingValue?.("Comfy.Node.VueNodes")
      ?? s?.getSettingValue?.("LiteGraph.VueNodes.Enabled");
    if (typeof flag === "boolean") return flag;
    if (document.querySelector(".vue-nodes, [data-vue-node], .lg-node-vue"))
      return true;
    return false;
  } catch (e) {
    return false;
  }
}

/** Apply a canvas-only layout hook if this renderer still honours it. */
export function applyCanvasSizing(node, widget, width, height) {
  try {
    if (widget) {
      // Honoured by LiteGraph; harmless if Vue owns layout instead.
      widget.computedHeight = height;
      widget.computeSize = () => [width, height];
    }
    const min = node.computeSize?.();
    node.size[0] = Math.max(width, node.size[0] || 0);
    node.size[1] = Math.max(min?.[1] || 0, height, node.size[1] || 0);
  } catch (e) {
    /* Vue may own layout entirely; the CSS height keeps the panel intact. */
  }
}
/** KJNodes' Set/Get pairs carry a link by name instead of a wire. The Get
 *  nodes for a Set node, matched the way KJNodes matches them: in the Set
 *  node's graph and every subgraph inside it. */
function gettersOf(setNode) {
  const name = setNode?.widgets?.[0]?.value;
  if (!name) return [];
  const graphs = [setNode.graph];
  for (const g of graphs) for (const n of g._nodes) if (n.subgraph && !graphs.includes(n.subgraph)) graphs.push(n.subgraph);
  return graphs.flatMap((g) => g._nodes).filter((n) => n.type === "GetNode" && n.widgets?.[0]?.value === name);
}
/** The Set node a Get node reads from, or null: in the Get node's graph,
 *  else the nearest graph holding it. */
function setterOf(getNode) {
  const name = getNode?.widgets?.[0]?.value;
  if (!name) return null;
  for (let g = getNode.graph; g; g = allNodes().find((n) => n.subgraph === g)?.graph) {
    const set = g._nodes.find((n) => n.type === "SetNode" && n.widgets?.[0]?.value === name);
    if (set) return set;
  }
  return null;
}

/** Every node in the workflow, the ones inside subgraphs too. */
export function allNodes() {
  return [app.graph, ...app.graph.subgraphs.values()].flatMap((g) => g._nodes);
}

/** The node behind an input, looked through reroutes, KJNodes' Get/Set pairs
 *  (a Get node stands in for whatever feeds its Set node) and subgraph edges:
 *  a subgraph's input stands in for what feeds the subgraph node (the first
 *  one, when the subgraph is used more than once), and a subgraph node's
 *  output for what feeds it inside. */
export function originNode(node, slot) {
  // Not getInputLink: on a subgraph node that returns the inner link behind an output.
  const feed = (x, i) => x?.graph?.getLink(x.inputs?.[i]?.link);
  const path = [];   // subgraph nodes stepped into, so a pass-through leaves by the same one
  let g = node.graph, link = feed(node, slot), n = null;
  for (let guard = 0; link && guard < 32; guard++) {
    if (link.origin_id === g.inputNode?.id) {
      const holder = path.pop() || allNodes().find((x) => x.subgraph === g);
      g = holder?.graph;
      link = feed(holder, link.origin_slot);
      continue;
    }
    n = g.getNodeById(link.origin_id);
    if (n?.subgraph) {
      path.push(n);
      g = n.subgraph;
      link = g.getLink(g.outputs[link.origin_slot]?.linkIds[0]);
    } else if (/reroute/i.test(n?.type || "")) link = feed(n, 0);
    else if (n?.type === "GetNode") {
      const set = setterOf(n);
      // a Set node in a graph holding this one: forget the subgraph nodes stepped into below it
      if (set && set.graph !== g) path.splice(path.findIndex((h) => h.subgraph === set.graph) + 1);
      g = set?.graph;
      link = feed(set, 0);
    } else break;
  }
  return n;
}

/** Nodes fed by one output, looked through reroutes, Set/Get pairs and
 *  subgraph edges. */
export function outputTargets(node, slot) {
  return linkTargets(node.graph, node.outputs?.[slot]?.links, []);
}

/** The nodes at the far end of graph `g`'s links `ids`, through reroutes and
 *  Set/Get pairs: into a subgraph node, what its input feeds inside; out of a
 *  subgraph, what the subgraph node feeds (every one using it, unless `path`
 *  holds the one stepped in by). */
function linkTargets(g, ids, path, depth = 0) {
  const out = [];
  if (depth > 32) return out;
  for (const id of ids || []) {
    const link = g?.getLink(id);
    if (!link) continue;
    if (link.target_id === g.outputNode?.id) {
      for (const holder of path.length ? path.slice(-1) : allNodes().filter((x) => x.subgraph === g))
        out.push(...linkTargets(holder.graph, holder.outputs[link.target_slot]?.links, path.slice(0, -1), depth + 1));
      continue;
    }
    const t = g.getNodeById(link.target_id);
    if (t?.subgraph) out.push(...linkTargets(t.subgraph, t.subgraph.inputs[link.target_slot]?.linkIds, [...path, t], depth + 1));
    else if (/reroute/i.test(t?.type || "")) out.push(...linkTargets(g, t.outputs[0]?.links, path, depth + 1));
    else if (t?.type === "SetNode") {
      // a Get node down in a subgraph wasn't reached through a subgraph node
      for (const get of gettersOf(t)) out.push(...linkTargets(get.graph, get.outputs[0]?.links, get.graph === g ? path : [], depth + 1));
    } else if (t) out.push(t);
  }
  return out;
}

/* ------------------------------------------------------------------ css */

export const PANEL_H = 476;
/** The panel never gets shorter than this; above it, it fills the node. */
export const PANEL_MIN_H = 300;
export const NODE_W = 660;

// Node size presets. L is the natural size; the others scale both axes so
// the media grid gets proportionally roomier rather than just wider.
/* Node and text scale, 100%-300%. Stored per user rather than per workflow,
   so a node dropped into a new graph starts at the size you actually work at.
   The node's own size still serialises with the workflow — this is only the
   starting point and what the slider shows. */
const LOADER_PREF_KEY = "ndh3rl.media.loaderScale";
export const SCALE_MIN = 1.0;
export const SCALE_MAX = 3.0;          // node
export const TEXT_SCALE_MAX = 2.0;     // type gets unwieldy past this

export function loadScalePrefs() {
  const d = { node: 1.0, text: 1.0 };
  try {
    const v = JSON.parse(localStorage.getItem(LOADER_PREF_KEY) || "{}");
    return {
      node: clampScale(v.node ?? d.node),
      text: clampScale(v.text ?? d.text, TEXT_SCALE_MAX),
    };
  } catch (e) {
    return d;
  }
}

export function saveScalePrefs(prefs) {
  try { localStorage.setItem(LOADER_PREF_KEY, JSON.stringify(prefs)); }
  catch (e) { /* private mode: this session still honours it */ }
}

export function clampScale(v, max = SCALE_MAX) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 1.0;
  return Math.min(max, Math.max(SCALE_MIN, Math.round(n * 100) / 100));
}

/** Size a fresh node to its base size (the panel then follows the node; there is no
 *  "Node size" factor any more — see core/node_fill.js). `factor` is ignored. */
export function applyNodeSize(node, factor) {
  void factor;
  releaseFixedHeight(node, node._ndmlWidget, node._ndmlPanel?.root);
  sizeFreshNode(node, NODE_W, PANEL_H);
}

/** Text size only — a multiplier on every font-size, not a zoom.
 *
 *  zoom scaled the layout too, so slots grew and fewer fitted; what people
 *  want here is bigger type in the same boxes. Set on the document so the
 *  trim editor and other overlays (which live on <body>) inherit it. */
/** Size an overlay in step with the node scale, so the editors grow too. */
const EDITOR_SIZE_KEY = "ndh3rl.media.editorSize";
const EDITOR_SIZE_DEFAULT = { window: 1.3, text: 1.1 };

function loadEditorSize() {
  try {
    const v = JSON.parse(localStorage.getItem(EDITOR_SIZE_KEY) || "null");
    if (v && v.window > 0 && v.text > 0) return { window: +v.window, text: +v.text };
  } catch (e) { /* defaults */ }
  return { ...EDITOR_SIZE_DEFAULT };
}

function saveEditorSize(v) {
  try { localStorage.setItem(EDITOR_SIZE_KEY, JSON.stringify(v)); } catch (e) { /* this session only */ }
}

/** Size the trim/mask editor: its width and picture height follow `window`,
 *  and its own text size overrides the loader's inside it. `wide` makes room
 *  for mask mode's layers column beside the picture. */
function applyEditorSize(modal, wide = false) {
  if (!modal?.style) return;
  const { window: w, text } = loadEditorSize();
  modal.style.width = wide ? `min(${Math.round(640 * w + 440 * text)}px, 98vw)` : `min(${Math.round(640 * w)}px, 96vw)`;
  modal.style.setProperty("--ndml-tmw", String(w));
  modal.style.setProperty("--ndml-fs", String(text));
}

export function applyTextScale(panel, factor) {
  const f = clampScale(factor, TEXT_SCALE_MAX);
  try {
    document.documentElement.style.setProperty("--ndml-fs", String(f));
  } catch (e) { /* nothing to do */ }
}

/** Re-apply the stored text scale, and let the panel fill the node (0.1.0 pinned
 *  it to a "Node size" height). `force` gives a fresh node its base size; on
 *  workflow load the saved node size is kept as it is. */
export function applyStoredScale(node, { force = false } = {}) {
  let sp;
  try { sp = loadScalePrefs(); } catch (e) { sp = { text: 1 }; }
  applyTextScale(node._ndmlPanel, sp.text);
  releaseFixedHeight(node, node._ndmlWidget || node.widgets?.find((x) => x.name === "ndml_panel"), node._ndmlPanel?.root);
  if (force) sizeFreshNode(node, NODE_W, PANEL_H);
  node.setDirtyCanvas?.(true, true);
}

const CSS = `
.ndml-panel{font-family:system-ui,sans-serif;color:var(--rl-text);font-size:calc(12px * var(--ndml-fs, 1));
  background:var(--rl-bg);border:1px solid var(--rl-border);border-radius:8px;padding:8px;
  display:flex;flex-direction:column;gap:6px;box-sizing:border-box;
  width:100%;height:100%;min-height:${PANEL_MIN_H}px;overflow:hidden;}
.ndml-cols{flex:1;min-height:0;display:grid;grid-template-columns:1fr 1fr;gap:9px;}
.ndml-col{display:flex;flex-direction:column;gap:5px;min-width:0;}
.ndml-panel.drop{border-color:var(--rl-accent);background:#1d2530;}
.ndml-top{display:flex;align-items:center;gap:8px;flex:0 0 auto;min-width:0;}
.ndml-top .ndml-btn,.ndml-top .ndml-count{flex:0 0 auto;white-space:nowrap;}
.ndml-btn{background:var(--rl-s2);border:1px solid var(--rl-border-strong);color:var(--rl-text);border-radius:6px;
  padding:4px 10px;font-size:calc(11px * var(--ndml-fs, 1));cursor:pointer;}
.ndml-btn:hover{background:var(--rl-s3);}
.ndml-presetrow{flex:0 0 auto;display:flex;align-items:center;gap:5px;
  min-width:0;flex-wrap:nowrap;}
.ndml-presetrow .ndml-btn{flex:0 0 auto;white-space:nowrap;}
.ndml-presetlbl{flex:0 0 auto;white-space:nowrap;
  font-size:calc(10px * var(--ndml-fs, 1));text-transform:uppercase;letter-spacing:.07em;
  color:var(--rl-faint);}
.ndml-btn.ndml-sm{padding:3px 9px;font-size:calc(10px * var(--ndml-fs, 1));}
.ndml-btn.ndml-danger{border-color:#7a3a3a;color:#f0a0a0;}
.ndml-btn.ndml-danger:hover{background:#3a2020;}
.ndml-presetname{flex:1;min-width:0;background:var(--rl-field-bg);color:var(--rl-text);
  border:1px solid var(--rl-border-strong);border-radius:6px;padding:3px 7px;font-size:calc(11px * var(--ndml-fs, 1));
  font-family:system-ui,sans-serif;}
.ndml-presetname:focus{outline:none;border-color:var(--rl-accent);}
.ndml-presetwarn{flex:1;min-width:0;font-size:calc(10px * var(--ndml-fs, 1));color:#478be5;overflow:hidden;
  text-overflow:ellipsis;white-space:nowrap;}
.ndml-topspace{flex:1;}
.ndml-scalewrap,.ndml-prefwrap{position:relative;display:inline-block;}
.ndml-scalelabel.ndml-preflabel{width:auto;}
/* ND H3 0.1.1: the size popover scales with the window it belongs to (user request);
   max-width keeps it on screen at large sizes. */
.ndml-scalemenu{position:absolute;right:0;top:100%;margin-top:6px;
  z-index:30;display:none;width:calc(268px * var(--ndml-fs, 1));max-width:90vw;background:var(--rl-s1);border:1px solid var(--rl-border-strong);
  border-radius:9px;padding:8px;box-shadow:0 16px 40px rgba(0,0,0,.55);}
.ndml-scalemenu.on{display:block;}
.ndml-scalerow{display:flex;align-items:center;gap:8px;padding:5px 4px;}
.ndml-scalelabel{font-size:calc(10px * var(--ndml-fs, 1));color:var(--rl-muted);
  width:calc(62px * var(--ndml-fs, 1));flex:0 0 auto;white-space:nowrap;}
.ndml-scalerange{flex:1;min-width:0;}
.ndml-scaleval{font-size:calc(10px * var(--ndml-fs, 1));color:var(--rl-text);
  font-family:ui-monospace,monospace;width:58px;text-align:right;flex:0 0 auto;
  background:var(--rl-field-bg);border:1px solid var(--rl-border);border-radius:5px;padding:2px 4px;}
.ndml-scaleval:focus{outline:none;border-color:var(--rl-border-strong);}
.ndml-scalepct{font-size:calc(10px * var(--ndml-fs, 1));color:var(--rl-faint);
  flex:0 0 auto;margin-left:-2px;}
.ndml-scalefoot{display:flex;align-items:center;gap:6px;
  border-top:1px solid var(--rl-border);margin-top:6px;padding-top:7px;
  font-size:calc(9px * var(--ndml-fs, 1));color:var(--rl-faint);}
.ndml-scalefoot span{flex:1;min-width:0;line-height:1.25;}
.ndml-count{font-size:calc(10px * var(--ndml-fs, 1));color:var(--rl-muted);font-family:ui-monospace,monospace;}
.ndml-count.over{color:#f07070;}
.ndml-msg{flex:0 0 auto;font-size:calc(10px * var(--ndml-fs, 1));min-height:12px;color:#478be5;overflow:hidden;
  text-overflow:ellipsis;white-space:nowrap;}
.ndml-msg.err{color:#f07070;}
.ndml-sec{flex:0 0 auto;display:flex;align-items:center;font-size:calc(10px * var(--ndml-fs, 1));
  text-transform:uppercase;letter-spacing:.07em;color:var(--rl-faint);}
.ndml-sec span{margin-left:auto;text-transform:none;letter-spacing:0;color:var(--rl-faint);
  font-family:ui-monospace,monospace;}

.ndml-pics{flex:1;min-height:0;display:grid;
  grid-template-columns:repeat(3,minmax(0,1fr));
  grid-template-rows:repeat(3,minmax(0,1fr));gap:5px;}
/* flex-grow in the old fixed heights' ratio (46:38) so these sections take
   their share of a taller node instead of the pictures grid eating all of it.
   min-height keeps them at their original size at 100%. */
.ndml-vids{flex:46 1 auto;min-height:148px;display:grid;
  grid-template-rows:repeat(3,1fr);gap:5px;
  grid-template-columns:minmax(0,1fr);}
.ndml-auds{flex:38 1 auto;min-height:124px;display:grid;
  grid-template-rows:repeat(3,1fr);gap:5px;
  grid-template-columns:minmax(0,1fr);}

.ndml-slot{border:1px dashed var(--rl-border);border-radius:6px;background:var(--rl-bg);
  display:flex;align-items:center;justify-content:center;gap:5px;color:#4d5563;
  font-size:calc(10px * var(--ndml-fs, 1));cursor:pointer;overflow:hidden;min-width:0;min-height:0;}
.ndml-slot:hover{border-color:var(--rl-border-strong);color:var(--rl-muted);}
.ndml-slot.hot{border-color:var(--rl-accent);background:#1b2430;color:#8bb6ee;}
.ndml-slot.filled{border-style:solid;border-color:var(--rl-border);background:var(--rl-field-bg);cursor:default;
  display:block;position:relative;min-width:0;min-height:0;overflow:hidden;}
.ndml-slot.filled.pic{border-color:#124382;}
.ndml-slot.filled.vid{border-color:#12417e;}
.ndml-slot.filled.aud{border-color:#3d526e;}
.ndml-slot.dragging{opacity:.35;}
.ndml-slot.over{outline:1px solid var(--rl-accent);outline-offset:1px;}

/* Crop rects are relative to the DRAWN image, which object-fit:contain
   letterboxes inside its element — so the overlay needs a box of exactly
   those bounds. CSS can't contain-fit an empty div (aspect-ratio only fills
   in a dimension that isn't already set), so an invisible image of the right
   intrinsic size does the sizing, exactly as the real one does. */
.ndml-cropfit{position:absolute;inset:0;pointer-events:none;}
/* rotate() doesn't change an element's layout box, so a quarter-turned
   thumbnail would spill past the tile. Give it a square box the size of the
   tile's shorter side: the turned image then fits whichever way it lands. */
.ndml-pic.turned{width:auto;height:auto;max-width:none;max-height:none;
  inset:0;margin:auto;}
.ndml-cropbox{position:absolute;line-height:0;}
/* 0.1.3 (D12.11): the crop mark dims outside the crop with a 2000px box-shadow. On a tile thumbnail that
   shadow must stay inside the drawn picture: the box clips it, and the footer bar sits above it anyway. (The
   0.1.2 note D11.14 described this rule, but it never reached the file.) The trim/crop editor's own box is
   not inside .ndml-cropfit and keeps its unclipped shadow. */
.ndml-cropfit .ndml-cropbox{overflow:hidden;}
.ndml-cropmark{position:absolute;border:1px solid rgba(71,139,229,.9);
  box-shadow:0 0 0 2000px rgba(6,8,12,.55);pointer-events:none;z-index:1;}
.ndml-dims.cut{color:#a2c5f2;}
.ndml-dims{position:absolute;right:3px;top:3px;padding:1px 4px;border-radius:4px;
  background:rgba(8,10,14,.85);color:#dfe4ec;font-size:calc(8px * var(--ndml-fs, 1));line-height:1.2;
  font-family:ui-monospace,monospace;pointer-events:none;letter-spacing:0;
  text-shadow:0 1px 2px rgba(0,0,0,.9);z-index:2;}
.ndml-dims:empty{display:none;}
.ndml-dims.vid{top:auto;bottom:2px;right:2px;padding:0 3px;}
.ndml-lightdims{font-size:calc(10px * var(--ndml-fs, 1));color:var(--rl-muted);font-family:ui-monospace,monospace;}
.ndml-pic{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;
  display:block;cursor:zoom-in;background:var(--rl-field-bg);}
.ndml-picbar{position:absolute;left:0;right:0;bottom:0;z-index:3;display:flex;align-items:center;
  gap:3px;padding:1px 4px;background:rgba(10,12,16,.82);min-width:0;overflow:hidden;}
/* The label gives way first: controls must never be pushed out of the bar. */
.ndml-picbar .ndml-tag{flex:1 1 auto;min-width:0;overflow:hidden;
  text-overflow:ellipsis;}
.ndml-picbar .ndml-power,
.ndml-picbar .ndml-trimbtn,
.ndml-picbar .ndml-drag,
.ndml-picbar .ndml-x{flex:0 0 auto;}
.ndml-picbar .ndml-trimbtn{font-size:calc(12px * var(--ndml-fs, 1));}
.ndml-tag{font-family:ui-monospace,monospace;font-size:calc(9px * var(--ndml-fs, 1));white-space:nowrap;}
.ndml-tag.pic{color:#478be5;} .ndml-tag.vid{color:#478be5;} .ndml-tag.aud{color:#86b3ee;}
.ndml-tag.vid.edit{color:#e86a8a;}
.ndml-editbadge{cursor:pointer;color:#e86a8a;font-size:calc(14px * var(--ndml-fs, 1));line-height:1;flex-shrink:0;
  user-select:none;text-shadow:0 0 6px rgba(232,106,138,.5);}
.ndml-ctxmenu{position:fixed;z-index:10060;min-width:180px;background:#1b2027;border:1px solid var(--rl-border);
  border-radius:7px;box-shadow:0 12px 32px rgba(0,0,0,.5);padding:4px;font-family:system-ui,sans-serif;}
.ndml-ctxitem{padding:6px 10px;border-radius:5px;cursor:pointer;color:var(--rl-text);font-size:calc(12px * var(--ndml-fs, 1));}
.ndml-ctxitem:hover{background:#262d37;}
.ndml-ctxsep{height:1px;margin:4px 6px;background:#2e3640;}
.ndml-ctxitem.ndml-ctxdanger{color:#e0848a;}
.ndml-ctxitem.armed,.ndml-btn.armed{background:#5a2328 !important;color:#ffd5d8 !important;}
.ndml-msgact{margin-left:8px;background:none;border:1px solid var(--rl-border-strong);border-radius:4px;color:#9fc1f2;
  cursor:pointer;padding:0 6px;font-size:calc(10px * var(--ndml-fs, 1));}
.ndml-maskmissing{position:absolute;right:1px;top:1px;color:#6fa4ea;font-size:calc(11px * var(--ndml-fs, 1));
  line-height:1;text-shadow:0 0 3px #000;cursor:help;}
.ndml-mkdim.err{color:#e0848a;}
.ndml-tmmodal [hidden]{display:none !important;}
.ndml-mkui .ndml-tmfoot{flex-wrap:wrap;row-gap:6px;}
.ndml-mkgo{background:#17519e;border-color:#1c66c7;color:#fff;font-weight:600;padding:5px 14px;
  font-size:calc(12px * var(--ndml-fs, 1));}
.ndml-mkgo:hover{background:#1a5fb9;}
.ndml-mkgo:disabled{opacity:.55;cursor:default;}
.ndml-mkdots{position:absolute;inset:0;cursor:crosshair;pointer-events:auto;}
.ndml-mktab.on{border-color:#e86a8a;color:#f3b3c4;}
.ndml-mkmark{display:inline-flex;align-items:center;gap:1px;padding:1px 5px;border:1px solid var(--rl-border);border-radius:9px;
  cursor:pointer;color:var(--rl-text);font-family:ui-monospace,monospace;font-size:calc(10px * var(--ndml-fs, 1));}
.ndml-mkmark.here{border-color:#478be5;}
.ndml-mkmark.bad{border-color:#7a3a3a;}
.ndml-mkmark b{font-weight:400;} .ndml-mkmark b.pos{color:#2274e0;} .ndml-mkmark b.neg{color:#e0484f;}
.ndml-mkmarkx{margin-left:4px;color:var(--rl-faint);} .ndml-mkmarkx:hover{color:#e0848a;}
.ndml-mkmode{display:inline-flex;gap:4px;}
.ndml-mkhint{font-size:calc(11px * var(--ndml-fs, 1));color:var(--rl-muted);font-family:system-ui,sans-serif;}
.ndml-mkmode .ndml-btn{font-size:calc(11px * var(--ndml-fs, 1));padding:3px 10px;}
.ndml-mkmode .ndml-btn.on{border-color:#e86a8a;color:#fff;background:#4a2331;}
.ndml-mkmode .ndml-btn:disabled{opacity:.4;cursor:default;}
.ndml-seg button:disabled{opacity:.4;cursor:default;}
.ndml-mkoverlay{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;}
.ndml-mknote{position:absolute;left:8px;bottom:8px;line-height:1.3;padding:2px 7px;border-radius:4px;
  background:rgba(8,10,14,.72);color:#9fc1f2;font-size:calc(10px * var(--ndml-fs, 1));pointer-events:auto;
  cursor:help;font-family:system-ui,sans-serif;}
.ndml-vthumbwrap{position:relative;display:inline-block;width:60px;height:34px;min-width:60px;flex-shrink:0;
  line-height:0;border-radius:4px;overflow:hidden;}
.ndml-mkdim{font-size:calc(11px * var(--ndml-fs, 1));color:var(--rl-muted);font-family:ui-monospace,monospace;}
.ndml-mkhelp{padding:6px 12px 0;font-size:calc(11px * var(--ndml-fs, 1));color:var(--rl-muted);line-height:1.4;}
.ndml-mktext{flex:1 1 auto;min-width:0;background:var(--rl-field-bg);color:var(--rl-text);border:1px solid var(--rl-border);border-radius:6px;
  padding:4px 7px;font-size:calc(12px * var(--ndml-fs, 1));}
.ndml-mkckpt{flex:0 1 200px;min-width:0;background:var(--rl-field-bg);color:var(--rl-text);border:1px solid var(--rl-border);border-radius:6px;
  padding:3px 5px;font-size:calc(11px * var(--ndml-fs, 1));}
.ndml-mkstatus{padding:6px 12px 0;min-height:1.4em;font-size:calc(11px * var(--ndml-fs, 1));color:#9fb1c8;line-height:1.4;}
.ndml-mkstatus.err{color:#e0848a;}
.ndml-mkstatus a{color:#478be5;}
.ndml-mklbl{display:flex;align-items:center;gap:5px;font-size:calc(11px * var(--ndml-fs, 1));color:var(--rl-text);}
.ndml-mklbl input[type=range]{width:90px;}
.ndml-mkui > .ndml-mkhelp:last-child{padding-bottom:12px;}
.ndml-mkunsaved{font-size:calc(11px * var(--ndml-fs, 1));color:#639de9;}
.ndml-tmbody{display:flex;align-items:flex-start;gap:12px;}
.ndml-tmleft{flex:1 1 0;min-width:0;}
.ndml-tmside{flex:0 0 calc(420px * var(--ndml-fs, 1));max-width:48%;min-width:0;box-sizing:border-box;padding:10px 12px 0 0;}
.ndml-lyrside{display:flex;flex-direction:column;gap:10px;}
.ndml-lyrcard{position:relative;border:1px solid var(--rl-border);border-radius:8px;background:#1b2027;padding:8px;}
.ndml-lyrhead{display:flex;align-items:center;gap:6px;margin-bottom:6px;}
.ndml-lyrcap{font-size:calc(10px * var(--ndml-fs, 1));color:var(--rl-muted);text-transform:uppercase;letter-spacing:.06em;font-weight:600;}
.ndml-lyrlist{display:flex;flex-direction:column;gap:4px;}
.ndml-lyrrow{display:flex;align-items:center;gap:6px;padding:4px 6px;border:1px solid var(--rl-border);border-radius:6px;background:var(--rl-bg);}
.ndml-lyrrow.hov{border-color:#5a6272;}
.ndml-lyrrow.sel{border-color:#639de9;background:#161c24;}
.ndml-lyrrow.off .ndml-lyrname,.ndml-lyrrow.off .ndml-lyrbadge{opacity:.45;}
.ndml-lyrrow.drop{box-shadow:0 -2px 0 #639de9;}
.ndml-lyrrow.dropafter{box-shadow:0 2px 0 #639de9;}
.ndml-lyreye,.ndml-lyrmore{background:none;border:0;color:var(--rl-muted);cursor:pointer;padding:0 2px;line-height:1;
  font-size:calc(12px * var(--ndml-fs, 1));}
.ndml-lyreye:hover,.ndml-lyrmore:hover{color:var(--rl-text);}
.ndml-lyrbadge{flex:0 0 auto;min-width:calc(28px * var(--ndml-fs, 1));text-align:center;font-weight:700;padding:1px 3px;
  border:1px solid currentColor;border-radius:4px;font-size:calc(10px * var(--ndml-fs, 1));}
.ndml-lyrname{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;align-items:flex-start;background:none;border:0;
  padding:0;cursor:pointer;text-align:left;}
.ndml-lyrname b,.ndml-lyrname i{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.ndml-lyrname b{font-weight:500;color:var(--rl-text);font-size:calc(12px * var(--ndml-fs, 1));}
.ndml-lyrname i{font-style:normal;color:var(--rl-muted);font-size:calc(10px * var(--ndml-fs, 1));}
.ndml-addcut button.add.on,.ndml-shownseg button.shown.on{background:#1d2b3a;color:#8fb9ef;}
.ndml-addcut button.cut.on{background:#4a2331;color:#f3b3c4;}
.ndml-shownseg button.hidden.on{background:#0c2c55;color:#8bb6ee;}
.ndml-lyrgrip{cursor:grab;color:var(--rl-faint);line-height:1;touch-action:none;user-select:none;font-size:calc(13px * var(--ndml-fs, 1));}
.ndml-lyrmenu{position:absolute;right:8px;top:calc(34px * var(--ndml-fs, 1));z-index:3;min-width:220px;max-width:calc(100% - 16px);
  background:#20262d;border:1px solid var(--rl-border-strong);border-radius:7px;box-shadow:0 12px 32px rgba(0,0,0,.5);padding:4px;}
.ndml-lyrmenuitem{display:flex;flex-direction:column;align-items:flex-start;gap:1px;width:100%;background:none;border:0;
  border-radius:5px;padding:5px 8px;cursor:pointer;text-align:left;color:var(--rl-text);font-size:calc(12px * var(--ndml-fs, 1));}
.ndml-lyrmenuitem:hover{background:var(--rl-s2);}
.ndml-lyrmenuitem i{font-style:normal;color:var(--rl-muted);line-height:1.3;font-size:calc(10px * var(--ndml-fs, 1));}
.ndml-lyrhelp{margin-top:6px;color:var(--rl-muted);line-height:1.4;font-size:calc(10px * var(--ndml-fs, 1));}
.ndml-lyrpanel{display:flex;flex-direction:column;gap:7px;}
.ndml-lyrpanel .ndml-lyrhead{margin-bottom:0;}
.ndml-lyrhead .ndml-mkdim{white-space:nowrap;}
.ndml-lyrpanel .ndml-lyrhelp{margin-top:0;}
.ndml-lyrpanel .ndml-seg button{padding:3px 9px;font-size:calc(11px * var(--ndml-fs, 1));}
.ndml-lyrrowctl{display:flex;flex-wrap:wrap;align-items:center;gap:5px;}
.ndml-lyrrowctl > input[type=range]{flex:1 1 90px;min-width:60px;}
.ndml-lyrnamein{flex:1 1 auto;}
.ndml-lyrstale{color:#8bb6ee;line-height:1.4;font-size:calc(10px * var(--ndml-fs, 1));}
.ndml-kchip{display:inline-flex;align-items:center;gap:2px;padding:1px 6px;border:1px solid var(--rl-border);border-radius:9px;
  cursor:pointer;color:var(--rl-text);font-family:ui-monospace,monospace;font-size:calc(10px * var(--ndml-fs, 1));}
.ndml-kchip .ndml-kglyph,.ndml-lyrmark{color:#a2c5f2;}
.ndml-kchip.off .ndml-kglyph,.ndml-lyrmark.off{color:#5594e7;}
.ndml-kchip.here{border-color:#639de9;}
.ndml-lyrlane{position:relative;height:calc(14px * var(--ndml-fs, 1));margin-top:2px;}
.ndml-lyrmark{position:absolute;top:0;transform:translateX(-50%);cursor:pointer;line-height:1;
  font-size:calc(11px * var(--ndml-fs, 1));}
.ndml-lyrmark.dot{color:#2274e0;}
.ndml-lyrmark.stroke{color:#86b3ee;}
.ndml-lyrmark.here{text-shadow:0 0 5px #fff;}
.ndml-x{cursor:pointer;color:#7a8393;font-size:calc(11px * var(--ndml-fs, 1));line-height:1;}
.ndml-x:hover{color:#e05a5a;}

.ndml-row{display:flex;align-items:center;gap:6px;padding:0 6px;height:100%;
  box-sizing:border-box;min-width:0;overflow:hidden;}
.ndml-vthumb{width:60px;height:34px;min-width:60px;max-width:60px;border-radius:4px;
  object-fit:contain;background:var(--rl-field-bg);flex-shrink:0;cursor:zoom-in;}
.ndml-meta{min-width:0;flex:1;}
.ndml-name{font-size:calc(9px * var(--ndml-fs, 1));color:var(--rl-faint);overflow:hidden;text-overflow:ellipsis;
  white-space:nowrap;}
.ndml-play{width:20px;height:20px;border-radius:50%;border:1px solid var(--rl-border-strong);background:#20262d;
  color:var(--rl-text);font-size:calc(9px * var(--ndml-fs, 1));line-height:1;cursor:pointer;flex-shrink:0;
  display:flex;align-items:center;justify-content:center;padding:0;}
.ndml-play:hover{border-color:var(--rl-border-strong);}
.ndml-bar{flex:1;height:3px;background:var(--rl-s2);border-radius:2px;min-width:16px;
  cursor:pointer;position:relative;}
.ndml-bar i{position:absolute;left:0;top:0;bottom:0;background:#6388b8;border-radius:2px;
  display:block;width:0;}
.ndml-time{font-size:calc(9px * var(--ndml-fs, 1));color:var(--rl-faint);font-family:ui-monospace,monospace;flex-shrink:0;}
.ndml-seg{display:inline-flex;border:1px solid var(--rl-border);border-radius:4px;overflow:hidden;
  flex-shrink:0;}
.ndml-seg button{background:none;border:0;color:var(--rl-faint);font-size:calc(9px * var(--ndml-fs, 1));padding:1px 5px;
  cursor:pointer;}
.ndml-seg button.on{background:#2f4056;color:#d5e5f9;}
.ndml-power{cursor:pointer;color:#4d5563;font-size:calc(11px * var(--ndml-fs, 1));line-height:1;flex-shrink:0;
  user-select:none;}
.ndml-power.on{color:#5e9ae8;}
.ndml-power:hover{color:#9dc1f1;}
.ndml-slot.filled.off{opacity:.42;border-style:dashed;}
.ndml-slot.filled.off .ndml-power{opacity:1;color:var(--rl-faint);}
.ndml-slot.filled.off:hover{opacity:.7;}
.ndml-segstack{display:flex;flex-direction:column;align-items:center;gap:2px;
  flex-shrink:0;}
.ndml-segtag{font-size:calc(9px * var(--ndml-fs, 1));}
/* 0.1.3 (D12.10): "Video 1" and "Audio 1" on one line. The two blocks were centred separately, and the
   audio block (tag + 2px gap + the off/paired/alone switch) is taller than the video block (tag + file name),
   so the video tag sat ~3px lower. The file name line now takes exactly the switch's room (one 9px line at
   line-height 1.5, 1px padding and 1px border above and below, after the same 2px gap), so both blocks have
   the same height and their first lines meet at the same y at every Text size. */
.ndml-row > .ndml-meta .ndml-tag, .ndml-segtag{line-height:1.5;}
.ndml-row > .ndml-meta .ndml-name{margin-top:2px;min-height:calc(13.5px * var(--ndml-fs, 1) + 4px);line-height:1.5;
  box-sizing:border-box;padding-top:1px;}
.ndml-seg button{line-height:1.5;}
/* ...and a bigger clip thumbnail: 96 x 54 (16:9) x Text size, was a fixed 60 x 34; never taller than the
   slot leaves room for. */
.ndml-vthumbwrap{height:min(calc(54px * var(--ndml-fs, 1)), calc(100% - 8px));width:auto;aspect-ratio:16 / 9;
  min-width:0;max-width:26%;}
.ndml-row > .ndml-meta{min-width:calc(44px * var(--ndml-fs, 1));}
.ndml-vthumb{width:100%;height:100%;min-width:0;max-width:none;}
.ndml-trimok{border-color:#3e5240;color:#5e9ae8;}
.ndml-trimbtn{cursor:pointer;color:var(--rl-accent);opacity:.75;font-size:calc(15px * var(--ndml-fs, 1));line-height:1;
  flex-shrink:0;user-select:none;}
.ndml-trimbtn:hover{opacity:1;}
.ndml-trimbtn.on{opacity:1;text-shadow:0 0 6px var(--rl-accent-glow, rgba(98,157,233,.55));}
.ndml-trimbtn.on .ndml-gear svg{filter:drop-shadow(0 0 3px var(--rl-accent-glow, rgba(98,157,233,.55)));}
.ndml-gear{display:inline-flex;vertical-align:middle;line-height:0;}
.ndml-trimlen{margin-left:2px;vertical-align:middle;font-family:ui-monospace,monospace;text-shadow:none;
  font-size:calc(9px * var(--ndml-fs, 1));}
.ndml-tmover{position:fixed;inset:0;background:rgba(8,10,14,.72);z-index:10050;
  display:flex;align-items:center;justify-content:center;}
.ndml-tmmodal{width:min(640px,92vw);background:var(--rl-bg);border:1px solid var(--rl-border);
  border-radius:10px;box-shadow:0 24px 64px rgba(0,0,0,.55);display:flex;
  flex-direction:column;overflow:hidden;font-family:system-ui,sans-serif;}
.ndml-tmhead{display:flex;flex-wrap:wrap;row-gap:6px;align-items:center;gap:8px;padding:8px 12px;
  border-bottom:1px solid var(--rl-border);background:#1b2027;}
.ndml-tmtitle{flex:1;min-width:0;font-size:calc(12px * var(--ndml-fs, 1));color:var(--rl-text);overflow:hidden;
  text-overflow:ellipsis;white-space:nowrap;}
.ndml-tmnav{display:inline-flex;align-items:center;gap:4px;font-size:calc(11px * var(--ndml-fs, 1));color:var(--rl-text);
  white-space:nowrap;}
.ndml-subjbar{display:flex;flex-direction:column;gap:6px;padding:6px 12px;border-bottom:1px solid var(--rl-border);
  font-size:calc(11px * var(--ndml-fs, 1));color:var(--rl-text);}
.ndml-subjbar [hidden]{display:none;}
.ndml-subjrow{display:flex;flex-wrap:wrap;align-items:center;gap:8px;}
.ndml-subjrow:empty{display:none;}
.ndml-subjword{flex:0 1 calc(200px * var(--ndml-fs, 1));padding:3px 7px;}
.ndml-subjtools{display:inline-flex;align-items:center;gap:8px;}
.ndml-subjtools input[type=range]{width:calc(80px * var(--ndml-fs, 1));accent-color:var(--rl-accent);}
.ndml-subjown{color:#5493e6;}
.ndml-subjstatus{min-width:0;color:#9fb1c8;line-height:1.35;}
/* overflow:hidden is the safety net for the rotate bug: a CSS transform does
   not change an element's layout box, so a quarter-turned preview painted
   outside the stage and across the toolbar above it — covering the very
   buttons you needed to turn it back. sizeMedia() computes a box that fits,
   and this clip guarantees a mis-measure can never reach the header again. */
.ndml-tmstage{position:relative;background:#000;line-height:0;overflow:hidden;
  display:flex;align-items:center;justify-content:center;}
.ndml-tmvideo{width:100%;max-height:min(calc(340px * var(--ndml-tmw, 1)), 60vh);object-fit:contain;display:block;}
.ndml-tmover .ndml-tmmodal{max-height:96vh;overflow-y:auto;position:relative;}

/* Turned: sizeMedia() sets an explicit width, so the percentage rules that
   assume an upright box must stand down. */
.ndml-tmvideo.turned{width:auto;max-height:none;}
.ndml-tmcropwrap{position:absolute;inset:0;}

.ndml-tmcrop{position:absolute;border:1.5px dashed #478be5;cursor:move;
  background:
    linear-gradient(rgba(71,139,229,.25),rgba(71,139,229,.25)) 33.33% 0/1px 100% no-repeat,
    linear-gradient(rgba(71,139,229,.25),rgba(71,139,229,.25)) 66.66% 0/1px 100% no-repeat,
    linear-gradient(rgba(71,139,229,.25),rgba(71,139,229,.25)) 0 33.33%/100% 1px no-repeat,
    linear-gradient(rgba(71,139,229,.25),rgba(71,139,229,.25)) 0 66.66%/100% 1px no-repeat;
  box-shadow:0 0 0 4000px rgba(0,0,0,.45);}
.ndml-tmcrop.locked{cursor:default;border-style:solid;
  border-color:rgba(71,139,229,.85);background:none;}
.ndml-tmcrop.locked .ndml-tmcorner{display:none;}
.ndml-tmcorner{position:absolute;width:11px;height:11px;background:#478be5;
  border-radius:2px;}
.ndml-tmcorner.nw{left:-6px;top:-6px;cursor:nwse-resize;}
.ndml-tmcorner.ne{right:-6px;top:-6px;cursor:nesw-resize;}
.ndml-tmcorner.sw{left:-6px;bottom:-6px;cursor:nesw-resize;}
.ndml-tmcorner.se{right:-6px;bottom:-6px;cursor:nwse-resize;}
.ndml-tmcropbar{display:flex;align-items:center;gap:6px;}
.ndml-tmcropinfo{font-size:calc(10px * var(--ndml-fs, 1));color:var(--rl-muted);font-family:ui-monospace,monospace;
  white-space:nowrap;}
.ndml-tmcropinfo.changed{color:#478be5;}
.ndml-tmlock{font-size:calc(11px * var(--ndml-fs, 1));color:#b4d0f4;border:1px solid var(--rl-accent);border-radius:6px;
  padding:3px 8px;white-space:nowrap;}
.ndml-tmaspect{background:var(--rl-field-bg);color:var(--rl-text);border:1px solid var(--rl-border);
  border-radius:6px;padding:2px 5px;font-size:calc(11px * var(--ndml-fs, 1));}
.ndml-btn.on{background:#0b284e;border-color:#478be5;color:#a2c5f2;}
.ndml-tmtimeline{position:relative;padding:8px 14px 4px;}
.ndml-tmwave{display:block;width:100%;height:46px;margin-bottom:2px;}
.ndml-tmruler{position:relative;height:16px;}
.ndml-tmzoomrow{display:flex;align-items:center;gap:5px;margin-bottom:6px;}
.ndml-tmzoom{width:90px;}
.ndml-tmmini{flex:1;position:relative;height:8px;margin-right:4px;background:var(--rl-field-bg);border-radius:3px;cursor:pointer;}
.ndml-tmminisel{position:absolute;top:0;bottom:0;min-width:2px;background:#17519e;}
.ndml-tmminiview{position:absolute;top:-2px;bottom:-2px;min-width:4px;box-sizing:border-box;border:1px solid #dde2ea;
  border-radius:3px;transform:translateX(-1px);}
.ndml-tmminihead{position:absolute;top:-2px;bottom:-2px;width:2px;background:#639de9;transform:translateX(-50%);}
.ndml-tmtick{position:absolute;transform:translateX(-50%);font-size:calc(9px * var(--ndml-fs, 1));
  color:var(--rl-faint);}
.ndml-tmtick::before{content:"";position:absolute;left:50%;top:-3px;width:1px;
  height:3px;background:#3a4452;}
.ndml-tmbar{position:relative;height:20px;background:var(--rl-field-bg);border-radius:5px;
  margin:2px 0 6px;cursor:pointer;}
.ndml-tmsel{position:absolute;top:0;bottom:0;background:#17519e;border-radius:5px;}
.ndml-tmhandle{position:absolute;top:-3px;bottom:-3px;width:9px;background:#478be5;
  border-radius:3px;transform:translateX(-50%);cursor:ew-resize;z-index:2;}
.ndml-tmhandle:hover{background:#80afed;box-shadow:0 0 6px rgba(71,139,229,.7);}
.ndml-tmplayhead{position:absolute;top:-5px;bottom:-5px;width:2px;
  background:#639de9;transform:translateX(-50%);pointer-events:none;z-index:4;
  box-shadow:0 0 0 1px rgba(0,0,0,.65), 0 0 7px rgba(99,157,233,.85);}
.ndml-tmplayhead::before{content:"";position:absolute;left:50%;top:-4px;
  width:0;height:0;transform:translateX(-50%);
  border-left:4px solid transparent;border-right:4px solid transparent;
  border-top:5px solid #639de9;}
.ndml-tmnow{display:flex;gap:5px;align-items:center;height:14px;
  font-size:calc(9px * var(--ndml-fs, 1));color:#1855a5;text-transform:uppercase;letter-spacing:.06em;}
.ndml-tmplaytime{color:#639de9;font-family:ui-monospace,monospace;
  text-transform:none;letter-spacing:0;font-size:calc(10px * var(--ndml-fs, 1));}
.ndml-tmfoot{display:flex;align-items:center;gap:5px;padding:8px 12px 0;
  flex-wrap:wrap;}
.ndml-tmfoot.act{padding:8px 12px 4px;border-top:1px solid var(--rl-border);margin-top:8px;}
.ndml-tmgap{width:8px;}
.ndml-tmspace{flex:1;}
.ndml-tmnum{width:52px;background:var(--rl-field-bg);color:var(--rl-text);border:1px solid var(--rl-border);
  border-radius:6px;padding:3px 6px;font-size:calc(11px * var(--ndml-fs, 1));text-align:right;
  font-family:ui-monospace,monospace;}
.ndml-tmnum:focus{outline:none;border-color:#478be5;}
.ndml-tmdash{color:var(--rl-faint);font-size:calc(11px * var(--ndml-fs, 1));}
.ndml-tmoutside{font-size:calc(10px * var(--ndml-fs, 1));color:#f07070;white-space:nowrap;overflow:hidden;
  text-overflow:ellipsis;text-transform:none;letter-spacing:0;}
.ndml-tmplayhead.out{background:#f07070;
  box-shadow:0 0 0 1px rgba(0,0,0,.65), 0 0 7px rgba(240,112,112,.85);}
.ndml-tmplayhead.out::before{border-top-color:#f07070;}
.ndml-tmnote{padding:2px 12px 6px;font-size:calc(10px * var(--ndml-fs, 1));color:var(--rl-muted);line-height:1.4;}
.ndml-tmnote.bad{color:#f07070;}
.ndml-askover{position:absolute;inset:0;z-index:5;display:flex;align-items:center;justify-content:center;
  background:rgba(6,8,12,.55);}
.ndml-ask{width:min(calc(420px * var(--ndml-fs, 1)), 92vw);box-sizing:border-box;padding:16px 18px;background:#1b2027;
  border:1px solid var(--rl-border-strong);border-radius:8px;box-shadow:0 12px 40px rgba(0,0,0,.6);
  font-size:calc(13px * var(--ndml-fs, 1));line-height:1.5;color:var(--rl-text);}
.ndml-askbtns{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-top:14px;}
.ndml-tmnote:empty{display:none;}
.ndml-tmkeys{padding:0 12px 10px;font-size:calc(10px * var(--ndml-fs, 1));color:var(--rl-faint);}
.ndml-tmreadout{font-size:calc(11px * var(--ndml-fs, 1));color:var(--rl-muted);font-family:ui-monospace,monospace;}
.ndml-tmreadout.bad{color:#f07070;}
.ndml-btn.primary{background:#134688;border-color:#2071dc;color:#dfebfa;}
.ndml-trimrow{display:flex;align-items:center;flex-wrap:nowrap;gap:3px;
  padding:0 5px;height:100%;overflow:hidden;}
.ndml-trimlbl{font-size:calc(9px * var(--ndml-fs, 1));text-transform:uppercase;letter-spacing:.07em;
  color:var(--rl-faint);}
.ndml-triminput{width:38px;background:var(--rl-field-bg);color:var(--rl-text);
  border:1px solid var(--rl-border);border-radius:5px;padding:2px 6px;font-size:calc(11px * var(--ndml-fs, 1));}
.ndml-triminput:focus{outline:none;border-color:var(--rl-border-strong);}
.ndml-trimdash{color:var(--rl-faint);}
.ndml-trimof{font-size:calc(10px * var(--ndml-fs, 1));color:var(--rl-faint);}
.ndml-trimerr{flex-basis:100%;font-size:calc(10px * var(--ndml-fs, 1));color:#f07070;}
.ndml-trimerr:empty{display:none;}
.ndml-drag{cursor:grab;color:#4d5563;font-size:calc(10px * var(--ndml-fs, 1));user-select:none;flex-shrink:0;}

/* 0.1.3 (D12.2): the same box as the stacks' "Labels Text Encode will assign" (.ndmr-labels): same padding,
   heading, 10px mono text at line-height 1.5, and no min-height (the 0.1.2 min-height left empty space under
   one line of tags). It still grows with Text size (D11.13): the list scrolls past ~4 lines. */
.ndml-order{flex:0 0 auto;background:#1a2430;border:1px solid #2b3a52;border-radius:6px;padding:4px 8px;
  box-sizing:border-box;font-family:ui-monospace,monospace;font-size:calc(10px * var(--ndml-fs, 1));
  line-height:1.5;color:#8bb6ee;}
.ndml-order b{display:block;font-family:system-ui,sans-serif;font-weight:500;font-size:calc(9px * var(--ndml-fs, 1));
  letter-spacing:.07em;text-transform:uppercase;color:var(--rl-accent);margin-bottom:1px;}
.ndml-order div{max-height:calc(60px * var(--ndml-fs, 1));overflow:auto;overflow-wrap:anywhere;}

.ndml-light{position:fixed;inset:0;z-index:10050;background:rgba(8,10,14,.75);
  display:flex;align-items:center;justify-content:center;}
.ndml-lightbox{max-width:80vw;max-height:80vh;background:var(--rl-s1);border:1px solid var(--rl-border-strong);
  border-radius:10px;overflow:hidden;padding:8px;}
.ndml-lightbox img,.ndml-lightbox video{max-width:76vw;max-height:68vh;display:block;}
.ndml-lightcap{display:flex;align-items:center;gap:8px;padding-top:6px;font-size:calc(11px * var(--ndml-fs, 1));
  color:var(--rl-muted);}
/* 0.1.2 (D11.13): a 15px circle (was 17) with the glyph drawn as an SVG centred on the circle's middle,
   so no font's baseline can push it off-centre. */
.ndml-helpbtn svg{width:calc(13px * var(--ndml-fs, 1));height:calc(13px * var(--ndml-fs, 1));display:block;}
.ndml-helpbtn{margin-left:6px;width:calc(15px * var(--ndml-fs, 1));height:calc(15px * var(--ndml-fs, 1));padding:0;
  display:inline-flex;align-items:center;justify-content:center;line-height:1;box-sizing:border-box;flex:0 0 auto;
  border-radius:50%;border:1px solid var(--rl-border-strong);background:var(--rl-s2);color:var(--rl-muted);
  font-size:calc(11px * var(--ndml-fs, 1));font-weight:700;cursor:pointer;font-family:system-ui,sans-serif;vertical-align:middle;}
.ndml-helpbtn:hover{border-color:var(--rl-accent);color:var(--rl-text);}
.ndml-help{position:fixed;z-index:10055;width:370px;max-height:min(560px,88vh);
  background:var(--rl-bg, #1b1d22);border:1px solid var(--rl-border-strong);border-radius:9px;overflow:hidden;
  display:flex;flex-direction:column;box-shadow:0 14px 36px rgba(0,0,0,.55);
  font-family:system-ui,sans-serif;}
.ndml-helphead{display:flex;align-items:center;padding:7px 10px;background:#232a33;
  border-bottom:1px solid var(--rl-border);font-size:calc(11px * var(--ndml-fs, 1));text-transform:uppercase;
  letter-spacing:.07em;color:var(--rl-muted);}
.ndml-helphead button{margin-left:auto;background:none;border:0;color:var(--rl-faint);
  font-size:calc(13px * var(--ndml-fs, 1));cursor:pointer;line-height:1;}
.ndml-helphead button:hover{color:#fff;}
.ndml-helpbody{overflow:auto;padding:9px 10px;}
.ndml-helpbody p{margin:0;font-size:calc(11px * var(--ndml-fs, 1));line-height:1.55;color:#aab2c0;}
.ndml-helprow{display:flex;gap:8px;margin-bottom:9px;}
.ndml-helpmode{flex:0 0 auto;font-family:ui-monospace,monospace;font-size:calc(10px * var(--ndml-fs, 1));
  border-radius:9px;padding:1px 7px;height:16px;line-height:14px;
  border:1px solid #363f4a;background:#20262d;color:var(--rl-muted);}
.ndml-helpmode.paired{border-color:#6388b8;background:#2f4056;color:#d5e5f9;}
.ndml-helpmode.alone{border-color:#164e97;background:#0c2c55;color:#a3c5f2;}
.ndml-helpsub{font-size:calc(10px * var(--ndml-fs, 1));text-transform:uppercase;letter-spacing:.07em;
  color:var(--rl-faint);margin:12px 0 6px;padding-top:8px;border-top:1px solid var(--rl-border);}
.ndml-wirerow{display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-bottom:6px;}
.ndml-wirerow code{font-family:ui-monospace,monospace;font-size:calc(10px * var(--ndml-fs, 1));color:#8bb6ee;
  background:#181d24;border-radius:4px;padding:1px 5px;}
.ndml-arrow{color:var(--rl-faint);font-size:calc(10px * var(--ndml-fs, 1));}
.ndml-tags{font-family:ui-monospace,monospace;font-size:calc(9px * var(--ndml-fs, 1));color:var(--rl-faint);
  flex-basis:100%;padding-left:2px;}
.ndml-helpnote{margin-top:10px !important;padding-top:9px;
  border-top:1px solid var(--rl-border);color:var(--rl-muted) !important;}
/* Owned preset popover — replaces the native <select>, which the frontend's
   per-draw widget management kept collapsing. Last in the sheet on purpose:
   later rules of equal specificity win (see the chip-CSS incident). */
.ndml-presetwrap{position:relative;flex:1 1 0;min-width:0;display:flex;}
.ndml-presetbtn{flex:1 1 0;min-width:0;text-align:left;background:var(--rl-field-bg);color:var(--rl-text);
  border:1px solid var(--rl-border);border-radius:6px;padding:3px 22px 3px 7px;
  font-size:calc(11px * var(--ndml-fs, 1));font-family:system-ui,sans-serif;cursor:pointer;
  position:relative;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.ndml-presetbtn:after{content:"\\25be";position:absolute;right:7px;top:50%;
  transform:translateY(-50%);color:var(--rl-faint);}
.ndml-presetbtn:hover,.ndml-presetbtn.on{border-color:var(--rl-border-strong);}
.ndml-presetbtn:focus{outline:none;border-color:var(--rl-border-strong);}
.ndml-presetmenu{display:none;position:absolute;left:0;right:0;top:100%;margin-top:4px;
  background:var(--rl-bg);border:1px solid var(--rl-border);border-radius:6px;z-index:40;
  overflow:hidden;box-shadow:0 12px 32px rgba(0,0,0,.5);}
.ndml-presetmenu.on{display:block;}
.ndml-presetitem{padding:4px 8px;font-size:calc(11px * var(--ndml-fs, 1));color:var(--rl-text);
  font-family:system-ui,sans-serif;cursor:pointer;overflow:hidden;
  text-overflow:ellipsis;white-space:nowrap;}
.ndml-presetitem{display:flex;align-items:baseline;gap:6px;}
.ndml-presetitemname{flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;}
.ndml-presetitemn{flex:0 0 auto;color:var(--rl-faint);
  font-size:calc(9px * var(--ndml-fs, 1));}
.ndml-presetitem:hover{background:var(--rl-s2);}
.ndml-presetcatbtn{flex:0 0 auto;background:none;border:0;color:var(--rl-faint);
  cursor:pointer;padding:0 2px;font-size:calc(10px * var(--ndml-fs, 1));}
.ndml-presetitem:hover .ndml-presetcatbtn{color:var(--rl-muted);}
.ndml-presetcatbtn:hover{color:var(--rl-text);}
.ndml-presetitem.editing{background:#1d2530;gap:5px;flex-wrap:nowrap;
  align-items:center;}
/* The name is flex:1 in a normal row; in edit mode it must yield so the
   controls stay on the line instead of wrapping out of the clipped menu. */
.ndml-presetitem.editing .ndml-presetitemname{flex:0 1 auto;max-width:38%;}
.ndml-presetitem.editing .ndml-presetcat{flex:0 1 150px;min-width:0;}
.ndml-presetitem.editing .ndml-presetcatnew{flex:1 1 90px;min-width:0;}
.ndml-presetitem.editing .ndml-btn{flex:0 0 auto;}
.ndml-presethead{padding:5px 8px 2px;color:var(--rl-faint);letter-spacing:.05em;
  text-transform:uppercase;font-size:calc(9px * var(--ndml-fs, 1));
  font-family:system-ui,sans-serif;position:sticky;top:0;background:var(--rl-bg);}
.ndml-presetlist{max-height:220px;overflow:auto;}
/* The picker's bar mirrors the prompt library's: search, category select,
   rename. Same job, same shape. */
.ndml-presetbar{display:flex;gap:5px;align-items:center;padding:6px 7px;
  border-bottom:1px solid var(--rl-border);background:var(--rl-field-bg);}
.ndml-presetfilter{flex:1 1 auto;min-width:0;box-sizing:border-box;
  background:var(--rl-bg);color:var(--rl-text);border:1px solid var(--rl-border);border-radius:6px;
  padding:4px 7px;font-size:calc(11px * var(--ndml-fs, 1));
  font-family:system-ui,sans-serif;}
.ndml-presetfilter:focus{outline:none;border-color:var(--rl-border-strong);}
.ndml-presetcatfilter{flex:0 1 130px;min-width:0;background:var(--rl-bg);
  color:var(--rl-text);border:1px solid var(--rl-border);border-radius:6px;padding:4px 5px;
  font-size:calc(11px * var(--ndml-fs, 1));font-family:system-ui,sans-serif;}
.ndml-presetcatfilter:focus{outline:none;border-color:var(--rl-border-strong);}
.ndml-presetcatedit{flex:0 0 auto;}
.ndml-presetcatedit.on{border-color:var(--rl-border-strong);color:var(--rl-text);}
.ndml-presetrenamerow{display:flex;gap:5px;align-items:center;}
.ndml-presetrenamerow:not(:empty){padding:6px 7px;
  border-bottom:1px solid var(--rl-border);background:#151a20;}
.ndml-presetrenamerow .ndml-presetcatnew{flex:1 1 auto;min-width:0;display:block;}
.ndml-presetcat,.ndml-presetcatnew{background:var(--rl-field-bg);color:var(--rl-text);
  border:1px solid var(--rl-border);border-radius:6px;padding:3px 6px;flex:0 0 auto;
  max-width:150px;font-size:calc(11px * var(--ndml-fs, 1));
  font-family:system-ui,sans-serif;}
.ndml-presetcat:focus,.ndml-presetcatnew:focus{outline:none;border-color:var(--rl-border-strong);}
.ndml-presetitem.on{color:var(--rl-text);background:#1d2530;}
.ndml-presetempty{padding:4px 8px;font-size:calc(10px * var(--ndml-fs, 1));color:var(--rl-faint);
  font-family:system-ui,sans-serif;}
`;

let cssDone = false;
export function injectCSS() {
  ensureBaseStyle();           // --rl-* tokens
  if (!document.getElementById("ndh3rl-media-layout")) {
    const st = document.createElement("style"); st.id = "ndh3rl-media-layout"; st.textContent = LAYOUT_CSS; document.head.append(st);
  }
  if (cssDone) return;
  document.head.append(el("style", { textContent: CSS }));
  cssDone = true;
}

/* ------------------------------------------------------------------ */
/* Trim / crop modal                                                   */
/* ------------------------------------------------------------------ */

const fmt = (t, d = 1) => `${Math.floor(t / 60)}:${(t % 60).toFixed(d).padStart(d ? d + 3 : 2, "0")}`;

/** Popout editor for a clip's trim range and (for video) a crop rect.
 *  Writes item.trim {start,end} and item.crop {x,y,w,h} on Apply only. */
const SIZE_CAPS = [2048, 1920, 1600, 1280, 1024, 832];     // the size menu's long-edge presets

export class TrimModal {
  /** @param opts.aspect - lock the crop to this width/height ratio and open
   *  straight into crop editing (used by the RefMod library to fit a photo
   *  to the first one in a stack). @param opts.aspectLabel - its name in the
   *  ratio menu. @param opts.noAdd - hide the buttons that add new items to
   *  a loader (capture frame, use audio), for callers that have no loader. */
  constructor(panel, item, opts = {}) {
    this.panel = panel;
    this.item = item;
    this.opts = opts;
    this.dur = item.duration || 0;
    this.start = item.trim?.start || 0;
    this.end = item.trim?.end ?? this.dur;
    this.view = [0, this.dur];          // the part of the clip the timeline shows
    this.canvasCrop = opts.aspect > 0 && ["Pad", "Stretch"].includes(opts.fitMode);
    this.crop = this.canvasCrop ? (item.fit_crop ? { ...item.fit_crop } : { x: 0.1, y: 0.1, w: 0.8, h: 0.8 })
      : item.crop ? { ...item.crop } : null;
    this.mirror = !!item.mirror;
    this.rotate = ((parseInt(item.rotate, 10) || 0) % 360 + 360) % 360;
    // RefMods ignore the loader's size cap (Create's resolution decides size).
    this.resize = opts.refmod ? 0 : (parseInt(item.resize, 10) || 0);
    this.customSize = !!this.resize && !SIZE_CAPS.includes(this.resize);
    this.cropMode = false;
    this.aspect = "free";
    this.fitMode = ["Crop", "Pad", "Stretch"].includes(opts.fitMode) ? opts.fitMode : "Crop";
    this.padColor = /^#[0-9a-fA-F]{6}$/.test(opts.padColor || "") ? opts.padColor : "#FFFFFF";
    if (opts.aspect > 0) {
      this.aspect = String(opts.aspect);
      if (!this.crop && this.fitMode === "Crop") this.crop = coverRect(item.width, item.height, opts.aspect);
    }
    this.drag = null;
    this.canMask = false;          // ND H3: no masked edit
    injectCSS();
    this.build();
    this.overlay.classList.add("ndh3rl-root");
    if (opts?.vars) applyTheme(this.overlay, opts.vars);
    (opts?.host || document.body).append(this.overlay);
    // Overlays live on <body>, so they don't inherit the node's size; scale
    // them to match, or a 200% node still opens a 640px editor.
    this.modal = this.overlay.querySelector(".ndml-tmmodal");
    applyEditorSize(this.modal, this.maskOn);
    this.modal.addEventListener("mousedown", (e) => {
      if (!e.target.closest(".ndml-scalewrap")) { this.sizeMenuEl?.classList.remove("on"); this.sizeBtnEl?.classList.remove("on"); }
    });
    // Capture phase: the editor sees keys before ComfyUI's shortcuts do. The
    // graph's undo tracker listens ahead of it; the modal's aria-modal is what
    // keeps Ctrl+Z here from also undoing the graph.
    window.addEventListener("keydown", this.onKey = (e) => this.key(e), true);
    if (!this.isStill && this.end - this.start < this.dur / 10) this.zoomToTrim();
    this.saved = this.editState();
  }

  /** The edits Apply writes, to tell whether any are unsaved. */
  editState() {
    return JSON.stringify([+this.start.toFixed(2), +this.end.toFixed(2), this.crop, this.mirror, this.rotate, this.resize]);
  }

  /** The editor's own window and text size — the loader's Size control, for
   *  this editor: sliders and typeable numbers set pending values, and
   *  nothing moves until Apply (resizing while dragging pulls the slider out
   *  from under the cursor). Kept for every clip, apart from the node's scale. */
  sizeControl() {
    const prefs = loadEditorSize();
    const pending = { ...prefs };
    const limits = { window: [60, 260], text: [70, 220] };
    const inputs = {}, outs = {};
    const dirty = () => applyBtn.classList.toggle("primary",
      pending.window !== prefs.window || pending.text !== prefs.text);
    const clamp = (key, v) => Math.min(limits[key][1], Math.max(limits[key][0], Math.round(v / 5) * 5)) / 100;
    const slider = (key, label) => {
      const out = el("input", { type: "number", class: "ndml-scaleval", min: String(limits[key][0]),
        max: String(limits[key][1]), step: "5", value: String(Math.round(pending[key] * 100)),
        onchange: (e) => { pending[key] = clamp(key, Number(e.target.value));
          e.target.value = input.value = String(Math.round(pending[key] * 100)); dirty(); },
        onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); } });
      const input = el("input", { type: "range", class: "ndml-scalerange", min: String(limits[key][0]),
        max: String(limits[key][1]), step: "5", value: String(Math.round(pending[key] * 100)),
        oninput: (e) => { pending[key] = clamp(key, Number(e.target.value));
          out.value = String(Math.round(pending[key] * 100)); dirty(); } });
      inputs[key] = input; outs[key] = out;
      return el("label", { class: "ndml-scalerow" }, el("span", { class: "ndml-scalelabel" }, label), input, out,
        el("span", { class: "ndml-scalepct" }, "%"));
    };
    const commit = (v) => {
      Object.assign(prefs, v); Object.assign(pending, v);
      for (const key of ["window", "text"]) {
        inputs[key].value = outs[key].value = String(Math.round(v[key] * 100));
      }
      saveEditorSize(prefs);
      applyEditorSize(this.modal, this.maskOn);
      applyBtn.classList.remove("primary");
    };
    const applyBtn = el("button", { class: "ndml-btn ndml-sm",
      onclick: (e) => { e.stopPropagation(); commit({ ...pending }); } }, "Apply");
    const menu = el("div", { class: "ndml-scalemenu", onmousedown: (e) => e.stopPropagation() },
      slider("window", "Window size"),
      slider("text", "Text size"),
      el("div", { class: "ndml-scalefoot" },
        el("span", {}, "Remembered for this editor"),
        el("button", { class: "ndml-btn ndml-sm",
          onclick: (e) => { e.stopPropagation(); commit({ ...EDITOR_SIZE_DEFAULT }); } }, "Reset"),
        applyBtn));
    const btn = el("button", { class: "ndml-btn ndml-sm", title: "Editor window and text size",
      onclick: (e) => { e.stopPropagation(); btn.classList.toggle("on", menu.classList.toggle("on")); } },
      "\u2921 Size");
    this.sizeMenuEl = menu; this.sizeBtnEl = btn;
    return el("span", { class: "ndml-scalewrap" }, btn, menu);
  }

  /** Keyboard control. Typing in a field always wins; every other key stays
   *  in the editor, so the graph behind it never moves or edits. A focused
   *  checkbox, slider or button isn't typing: arrows still step frames. */
  key(e) {
    if (this.asking) { this.asking(e); return; }
    const typing = !!e.target?.closest?.("textarea, select, input:not([type=checkbox]):not([type=range]):not([type=button])");
    if (!typing) e.stopPropagation();
    if (!typing && this.opts.nav && [",", ".", "PageUp", "PageDown"].includes(e.key)) {
      e.preventDefault();
      this.step(e.key === "," || e.key === "PageUp" ? -1 : 1);
      return;
    }
    if (!typing && (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z" && this.subjectLayer?.undo()) {
      e.preventDefault();
      return;
    }
    if (this.isStill) {
      if (e.key === "Escape" && !typing) this.tryClose();
      return;
    }
    if (!typing && this.maskOn && this.masker.key(e)) { e.preventDefault(); return; }
    if (e.key === "Escape") {
      if (!typing) this.tryClose();
      return;
    }
    if (typing) return;

    const frame = 1 / (this.item.fps || TRIM_FPS);
    const jump = e.shiftKey ? frame * 10 : frame;
    const at = this.media?.currentTime || 0;

    switch (e.key) {
      case "ArrowLeft":
        e.preventDefault(); this.seek(at - jump); break;
      case "ArrowRight":
        e.preventDefault(); this.seek(at + jump); break;
      case "Home":
        e.preventDefault(); this.seek(this.start); break;
      case "End":
        e.preventDefault(); this.seek(Math.max(this.start, this.end - frame));
        break;
      case " ":
        e.preventDefault(); this.playBtn.click(); break;
      case "[":
        e.preventDefault();
        this.start = Math.min(at, this.end - 0.1); this.layoutTimeline(); break;
      case "]":
        e.preventDefault();
        this.end = Math.max(at, this.start + 0.1); this.layoutTimeline(); break;
      case "a": case "A":
        if (!this.opts.noAdd && (this.item.kind === "audio" || this.item.has_audio)) {
          e.preventDefault(); this.useAudio();
        }
        break;
      case "=": case "+":
        e.preventDefault(); this.zoomStep(0.5); break;
      case "-":
        e.preventDefault(); this.zoomStep(2); break;
      case "m": case "M":
        e.preventDefault(); this.toggleMute(); break;
      case "c": case "C":
        if (!this.opts.noAdd && this.item.kind === "video") { e.preventDefault(); this.captureFrame(); }
        break;
      default: break;
    }
  }

  /** Close, unless that would lose unsaved edits: then ask first. */
  tryClose() {
    const what = [this.masker?.needsSave() || this.subjectLayer?.dirty() ? "mask" : "",
      this.editState() !== this.saved ? "trim or crop" : ""].filter(Boolean);
    if (!what.length) { this.close(); return; }
    if (!this.asking) this.askClose(what);
  }

  /** The unsaved-changes dialog: Apply and close, close without applying,
   *  or keep editing. The loader's mask is applied with Use this mask,
   *  which writes the trim and crop too. */
  askClose(what) {
    const done = () => { box.remove(); this.asking = null; };
    const apply = async () => {
      done();
      if (!this.masker?.needsSave()) { this.apply(); return; }
      await this.masker.use();
      if (!this.masker.needsSave()) this.tryClose();
    };
    const applyBtn = el("button", { class: "ndml-btn primary", onclick: apply }, "Apply");
    const card = el("div", { class: "ndml-ask", role: "alertdialog", "aria-modal": "true" },
      el("div", {}, what.length > 1 ? "The mask and the trim or crop have been changed but not applied."
        : `The ${what[0]} has been changed but not applied.`, el("br"), "Apply before closing?"),
      el("div", { class: "ndml-askbtns" }, applyBtn,
        el("button", { class: "ndml-btn", onclick: () => { done(); this.close(); } }, "Close without applying"),
        el("button", { class: "ndml-btn", onclick: done }, "Keep editing")));
    card.style.setProperty("--ndml-fs", getComputedStyle(this.modal).getPropertyValue("--ndml-fs"));    // the editor's text size
    const box = el("div", { class: "ndml-askover", onmousedown: (e) => { if (e.target === box) done(); } }, card);
    // keys stay in the dialog; Esc is Keep editing, Enter the focused button
    this.asking = (e) => { e.stopPropagation(); if (e.key === "Escape") { e.preventDefault(); done(); } };
    this.overlay.append(box);
    applyBtn.focus();
  }

  close() {
    if (this.masker) this.masker.closed = true;
    this.maskLayer?.detach();
    this.subjectLayer?.detach();
    if (this.stopFit) this.stopFit();
    if (this.raf) cancelAnimationFrame(this.raf);
    window.removeEventListener("keydown", this.onKey, true);
    try { this.media?.pause?.(); } catch (e) {}
    this.overlay.remove();
  }

  /** Write the edits to the item. `keepOpen` stays in the editor (mask
   *  mode's Use this mask), following the item through the commit. */
  apply(keepOpen = false) {
    // Resolve to whichever object the panel currently holds: a sync can have
    // replaced it since the modal opened, and writing to the old one would
    // drop the edit on the floor without any error.
    const it = this.panel.live?.(this.item) || this.item;
    this.item = it;
    const eps = 0.05;
    if (this.isStill) {
      delete it.trim;
    } else if (this.start <= eps && this.end >= this.dur - eps) {
      delete it.trim;
    } else {
      it.trim = { start: +this.start.toFixed(2),
        end: this.end >= this.dur - eps ? null : +this.end.toFixed(2) };
    }
    const visual = it.kind === "video" || it.kind === "picture";
    if (this.canvasCrop && visual) {
      // The selection belongs to the padded/stretched output canvas, not to
      // the original picture. Keep the two coordinate systems separate.
      it.fit_crop = { ...this.crop };
    } else {
      if (this.crop && visual) it.crop = { ...this.crop };
      else delete it.crop;
      delete it.fit_crop;
    }
    if (this.mirror && visual) it.mirror = true;
    else delete it.mirror;
    if (this.rotate && visual) it.rotate = this.rotate;
    else delete it.rotate;
    if (this.resize && visual) it.resize = this.resize;
    else delete it.resize;
    // The mask was made for one span: say so if the trim now reaches past it.
    const range = it.mask_range;
    const past = range && ((it.trim?.start || 0) < range.start - 0.05 ||
      (it.trim?.end ?? this.dur) > range.end + 0.05);
    if (past) this.panel.say(`${it.name}'s mask covers ${range.start.toFixed(1)}\u2013${range.end.toFixed(1)} s; ` +
      "the trim now goes past that, and frames outside it won't change. Mask it again to cover them.", true);
    this.saved = this.editState();
    if (!keepOpen) this.tryClose();          // unsaved mask layers still hold it open
    this.panel.commit();
    this.item = this.panel.live?.(it) || it;
  }

  /* ---- media preview ---------------------------------------------- */

  get isStill() { return this.item.kind === "picture"; }

  buildMedia() {
    const url = viewURL(this.item.file);
    if (this.isStill) {
      this.media = el("img", { class: "ndml-tmvideo", src: url,
        onload: () => this.sizeMedia() });   // naturalWidth is 0 until decoded
      this.media.addEventListener("load", () => {
        if (!this.item.width) {
          this.item.width = this.media.naturalWidth;
          this.item.height = this.media.naturalHeight;
        }
        this.syncCrop();
      });
      return;
    }
    if (this.item.kind === "video") {
      this.media = el("video", { class: "ndml-tmvideo", src: url,
        muted: false, volume: 0.9,
        playsInline: true, loop: false, preload: "auto" });
    } else {
      this.media = el("audio", { src: url, preload: "auto" });
    }
    // keep playback inside the selected range
    this.media.addEventListener("loadedmetadata", () => {
      this.updatePlayhead();
      this.sizeMedia();               // videoWidth is 0 until metadata lands
    });
    this.media.addEventListener("seeked", () => this.updatePlayhead());
    this.media.addEventListener("timeupdate", () => {
      if (this.media.currentTime >= this.end - 0.02) {
        this.media.currentTime = this.start;
      }
      this.updatePlayhead();
    });
    this.muteBtn = el("button", { class: "ndml-btn ndml-sm",
      title: "Mute the preview (M)",
      onclick: () => this.toggleMute() }, "\u{1F50A}");
    this.playBtn = el("button", { class: "ndml-btn ndml-sm",
      onclick: () => {
        if (this.media.paused) {
          if (this.media.currentTime < this.start ||
              this.media.currentTime >= this.end - 0.02)
            this.media.currentTime = this.start;
          this.media.play();
          this.playBtn.textContent = "\u23f8";
          this.startTicking();
        } else { this.media.pause(); this.playBtn.textContent = "\u25b6"; }
      } }, "\u25b6");
  }

  toggleMute() {
    if (!this.media) return;
    this.media.muted = !this.media.muted;
    this.muteBtn.textContent = this.media.muted ? "\u{1F507}" : "\u{1F50A}";
    this.muteBtn.classList.toggle("on", this.media.muted);
  }

  seek(t, pause = true) {
    if (this.isStill || !this.media) return;
    if (pause && !this.media.paused) {
      this.media.pause(); this.playBtn.textContent = "\u25b6";
    }
    try { this.media.currentTime = Math.min(Math.max(t, 0), this.dur); }
    catch (e) {}
    this.follow(Math.min(Math.max(t, 0), this.dur));
    this.updatePlayhead();
  }

  /* ---- audio waveform --------------------------------------------- */

  /** Decode once to peaks, 100 a second, so the waveform can be drawn for
   *  whatever part of the clip the timeline shows. */
  async drawWave() {
    try {
      const resp = await fetch(viewURL(this.item.file));
      const buf = await resp.arrayBuffer();
      const ctx2 = new (window.AudioContext || window.webkitAudioContext)();
      const audio = await ctx2.decodeAudioData(buf);
      const data = audio.getChannelData(0), per = Math.max(1, Math.round(audio.sampleRate / 100));
      const peaks = new Float32Array(Math.ceil(data.length / per));
      for (let i = 0; i < peaks.length; i++) {
        for (let j = i * per; j < Math.min(data.length, (i + 1) * per); j += 16)
          peaks[i] = Math.max(peaks[i], Math.abs(data[j]));
      }
      ctx2.close();
      this.peaks = peaks;
      this.paintWave();
    } catch (e) { /* waveform is decoration; the ruler still works */ }
  }

  paintWave() {
    if (!this.peaks) return;
    const g = this.wave.getContext("2d"), [t0, t1] = this.view;
    const W = this.wave.width, H = this.wave.height, N = 240;
    g.clearRect(0, 0, W, H);
    g.fillStyle = "#6388b8";
    for (let i = 0; i < N; i++) {
      const a = Math.floor((t0 + (t1 - t0) * i / N) * 100), b = Math.floor((t0 + (t1 - t0) * (i + 1) / N) * 100);
      let peak = 0;
      for (let j = a; j < Math.max(a + 1, b) && j < this.peaks.length; j++) peak = Math.max(peak, this.peaks[j]);
      const h = Math.max(1, peak * H * 0.92);
      g.fillRect(i * (W / N), (H - h) / 2, W / N - 1, h);
    }
  }

  /* ---- timeline ---------------------------------------------------- */

  buildTimeline() {
    this.ruler = el("div", { class: "ndml-tmruler" });
    // While zoomed: the whole clip, the kept range and the part shown
    this.mini = el("div", { class: "ndml-tmmini",
      title: "The whole clip. Drag to move the zoomed timeline along it.",
      onmousedown: (e) => this.miniDown(e) },
      this.miniSel = el("div", { class: "ndml-tmminisel" }),
      this.miniView = el("div", { class: "ndml-tmminiview" }),
      this.miniHead = el("div", { class: "ndml-tmminihead" }));
    this.zoomOut = el("button", { class: "ndml-btn ndml-sm", title: "Zoom out  ( - )",
      onclick: () => this.zoomStep(2) }, "\u2212");
    this.zoomRange = el("input", { type: "range", class: "ndml-tmzoom", min: 0, max: 100, step: 1, value: 0,
      title: "Timeline zoom: the whole clip at the left, about a second across at the right. Scroll on the " +
             "timeline to zoom there; Shift+scroll moves along it.",
      oninput: (e) => this.zoomStep(this.dur * Math.min(1, 1 / this.dur) ** (e.target.value / 100) /
        (this.view[1] - this.view[0])) });
    this.zoomIn = el("button", { class: "ndml-btn ndml-sm", title: "Zoom in  ( = )",
      onclick: () => this.zoomStep(0.5) }, "+");
    this.selEl = el("div", { class: "ndml-tmsel" });
    this.hStart = el("div", { class: "ndml-tmhandle s",
      title: "Drag to move the start of the kept range",
      onmousedown: (e) => this.handleDown(e, "s") });
    this.hEnd = el("div", { class: "ndml-tmhandle e",
      title: "Drag to move the end of the kept range",
      onmousedown: (e) => this.handleDown(e, "e") });
    this.playhead = el("div", { class: "ndml-tmplayhead" });
    this.playTime = el("span", { class: "ndml-tmplaytime" });
    this.fromStart = el("span", { class: "ndml-tmplaytime",
      title: "How far the playhead is past the first kept frame, in seconds" });
    this.outside = el("span", { class: "ndml-tmoutside" });
    this.note = el("div", { class: "ndml-tmnote" });
    this.bar = el("div", { class: "ndml-tmbar",
      onmousedown: (e) => this.barDown(e) },
      this.selEl, this.hStart, this.hEnd, this.playhead);
    if (this.item.kind === "audio") {
      this.wave = el("canvas", { class: "ndml-tmwave", width: 560, height: 46 });
      this.drawWave();
    }
    const num = (label, get, set) => {
      const input = el("input", { class: "ndml-tmnum", type: "text",
        inputmode: "decimal", title: `${label} time in seconds` });
      input.addEventListener("focus", () => { this.typing = input; input.select(); });
      input.addEventListener("blur", () => {
        if (this.typing === input) this.typing = null;
        this.layoutTimeline();               // snap display back to the value
      });
      const commit = () => {
        const v = parseFloat(input.value.replace(",", "."));
        if (Number.isNaN(v)) { this.layoutTimeline(); return; }
        set(Math.min(Math.max(v, 0), this.dur));
        this.seek(get());
        this.layoutTimeline();
      };
      input.addEventListener("change", commit);
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { commit(); input.blur(); }
        if (e.key === "Escape") { this.layoutTimeline(); input.blur();
          e.stopPropagation(); }           // don't close the modal on field-escape
      });
      return input;
    };
    this.numStart = num("Start", () => this.start,
      (v) => { this.start = Math.min(v, this.end - 0.1); });
    this.numEnd = num("End", () => this.end,
      (v) => { this.end = Math.max(v, this.start + 0.1); });
    this.readout = el("span", { class: "ndml-tmreadout" });
    this.setView(0, this.dur);          // ruler, layout and zoom controls
    return el("div", { class: "ndml-tmtimeline", onwheel: (e) => this.wheel(e) },
      el("div", { class: "ndml-tmzoomrow" }, this.mini, this.zoomOut, this.zoomRange, this.zoomIn,
        el("button", { class: "ndml-btn ndml-sm", title: "Zoom to the kept range", onclick: () => this.zoomToTrim() },
          "\u2922 Kept range")),
      this.wave || null, this.ruler, this.bar,
      el("div", { class: "ndml-tmnow" },
        this.outside,
        el("span", { class: "ndml-tmspace" }),
        el("span", {}, "playhead"), this.playTime,
        el("span", { class: "ndml-tmgap" }),
        el("span", {}, "from start"), this.fromStart));
  }

  /** Time under the pointer, clamped to the part of the clip shown. */
  timeAt(e) {
    const r = this.bar.getBoundingClientRect(), [t0, t1] = this.view;
    return t0 + Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1) * (t1 - t0);
  }

  /** Where time t sits on the timeline, in % of the part shown. */
  pct(t) {
    const [t0, t1] = this.view;
    return t1 > t0 ? (t - t0) / (t1 - t0) * 100 : 0;
  }

  zoomed() { return this.view[1] - this.view[0] < this.dur - 1e-6; }

  /** Show t0..t1 of the clip: at least a second, at most all of it. */
  setView(t0, t1) {
    const w = Math.min(this.dur, Math.max(1, t1 - t0)), a = Math.min(Math.max(0, t0), this.dur - w);
    this.view = [a, a + w];
    const minW = Math.min(1, this.dur);
    this.zoomRange.value = String(this.dur > minW ? Math.round(100 * Math.log(w / this.dur) / Math.log(minW / this.dur)) : 0);
    this.zoomOut.disabled = !this.zoomed();
    this.zoomIn.disabled = w <= minW + 1e-6;
    this.drawRuler();
    this.paintWave();
    this.layoutTimeline();
    this.updatePlayhead();
    this.masker?.renderLane();
  }

  /** Zoom by `k` around the playhead, or the middle when it's out of view. */
  zoomStep(k) {
    const [t0, t1] = this.view, t = this.media?.currentTime || 0;
    this.zoomAt(t >= t0 && t <= t1 ? t : (t0 + t1) / 2, k);
  }

  /** Zoom by `k` (under 1 zooms in), keeping time t where it is. */
  zoomAt(t, k) {
    const [t0, t1] = this.view, f = (t - t0) / (t1 - t0), w = (t1 - t0) * k;
    this.setView(t - f * w, t - f * w + w);
  }

  /** The kept range, with a margin either side. */
  zoomToTrim() {
    const pad = Math.max(0.5, (this.end - this.start) * 0.15);
    this.setView(this.start - pad, this.end + pad);
  }

  /** Bring t back into view when a jump or playback leaves the part shown. */
  follow(t) {
    const [t0, t1] = this.view, w = t1 - t0;
    if (t < t0 || t > t1) this.setView(t - w / 2, t + w / 2);
  }

  /** Scroll zooms around the pointer; Shift+scroll or a sideways scroll pans. */
  wheel(e) {
    if (!this.dur) return;
    e.preventDefault();
    const [t0, t1] = this.view;
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const dt = (e.deltaX + (e.shiftKey ? e.deltaY : 0)) / this.bar.getBoundingClientRect().width * (t1 - t0);
      this.setView(t0 + dt, t1 + dt);
    } else this.zoomAt(this.timeAt(e), Math.exp(e.deltaY * 0.002));
  }

  /** Dragging on the whole-clip strip centres the zoomed view there. */
  miniDown(e) {
    e.preventDefault();
    const go = (ev) => {
      const r = this.mini.getBoundingClientRect(), w = this.view[1] - this.view[0];
      const t = Math.min(Math.max((ev.clientX - r.left) / r.width, 0), 1) * this.dur;
      this.setView(t - w / 2, t + w / 2);
    };
    const up = () => { window.removeEventListener("mousemove", go); window.removeEventListener("mouseup", up); };
    go(e);
    window.addEventListener("mousemove", go);
    window.addEventListener("mouseup", up);
  }

  /** Ruler ticks at a round step for the part of the clip shown. */
  drawRuler() {
    const [t0, t1] = this.view;
    const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600]
      .find((st) => (t1 - t0) / st <= 8) || 7200;
    const digits = step >= 1 ? 0 : step === 0.25 ? 2 : 1;
    const ticks = [];
    for (let i = Math.ceil(t0 / step - 1e-9); i * step <= t1 + 1e-9; i++) {
      ticks.push(el("span", { class: "ndml-tmtick", style: { left: `${this.pct(i * step)}%` } }, fmt(i * step, digits)));
    }
    this.ruler.replaceChildren(...ticks);
  }

  /** The whole-clip strip, shown while zoomed. */
  syncMini() {
    this.mini.style.visibility = this.zoomed() ? "" : "hidden";
    if (!this.zoomed()) return;
    const p = (t) => `${t / this.dur * 100}%`;
    Object.assign(this.miniSel.style, { left: p(this.start), width: p(this.end - this.start) });
    Object.assign(this.miniView.style, { left: p(this.view[0]), width: p(this.view[1] - this.view[0]) });
    this.miniHead.style.left = p(this.media?.currentTime || 0);
  }

  /** Clicking the bar scrubs the playhead only — the range is left alone.
   *  Handles have their own listener, so the two can't be confused. */
  barDown(e) {
    e.preventDefault();
    this.drag = "playhead";
    this.seek(this.timeAt(e));
    this.dragListen();
  }

  handleDown(e, which) {
    e.preventDefault();
    e.stopPropagation();               // don't also scrub
    this.drag = which;
    this.dragListen();
  }

  dragListen() {
    const move = (ev) => this.barMove(ev);
    const up = () => {
      this.drag = null;
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }

  barMove(e) {
    if (!this.drag) return;
    const t = this.timeAt(e);
    if (this.drag === "playhead") { this.seek(t); return; }
    if (this.drag === "s") this.start = Math.min(t, this.end - 0.1);
    else this.end = Math.max(t, this.start + 0.1);
    this.seek(t);                      // preview follows the handle being moved
    this.layoutTimeline();
  }

  layoutTimeline() {
    if (this.isStill) return;
    const a = Math.min(Math.max(this.pct(this.start), 0), 100), b = Math.min(Math.max(this.pct(this.end), 0), 100);
    this.selEl.style.left = `${a}%`;
    this.selEl.style.width = `${b - a}%`;
    for (const [handle, t] of [[this.hStart, this.start], [this.hEnd, this.end]]) {
      handle.style.left = `${this.pct(t)}%`;
      handle.hidden = this.pct(t) < 0 || this.pct(t) > 100;     // zoomed away from it
    }
    this.syncMini();
    const span = this.end - this.start;
    if (this.numStart && this.typing !== this.numStart)
      this.numStart.value = this.start.toFixed(2);
    if (this.numEnd && this.typing !== this.numEnd)
      this.numEnd.value = this.end.toFixed(2);
    this.readout.textContent = `${span.toFixed(1)}s kept`;
    this.checkOutside();
    const bad = span < CLIP.min;
    this.readout.classList.toggle("bad", bad);
    this.readout.title = bad
      ? `Kept span is under ${CLIP.min}s. MiniMax H3 was trained on ` +
        `${CLIP.min}\u2013${CLIP.max}s reference clips; shorter ones tend to be ` +
        "weakly followed or ignored. Widen the range, or pad short files " +
        "(like sound effects) with silence before loading." : "";
  }

  updatePlayhead() {
    if (this.isStill || !this.playhead || !this.dur) return;
    const t = this.media?.currentTime || 0, x = this.pct(t);
    // Clamp a little inside the bar: at exactly 0% or 100% the centred
    // marker is half outside and reads as missing.
    this.playhead.style.left = `${Math.min(Math.max(x, 0.4), 99.6)}%`;
    this.playhead.hidden = x < 0 || x > 100;
    this.playTime.textContent = fmt(t);
    this.checkOutside(t);
    this.syncMini();
  }

  /** The previewed frame against the kept range: how far past its start,
   *  and a warning when it falls outside what will be sent. */
  checkOutside(t) {
    if (this.isStill || !this.outside) return;
    const at = t === undefined ? (this.media?.currentTime || 0) : t;
    const d = at - this.start;
    this.fromStart.textContent = `${(Math.abs(d) < 0.005 ? 0 : d).toFixed(2)} s`;
    const out = at < this.start - 0.001 || at > this.end + 0.001;
    this.outside.textContent = out
      ? `\u26a0 Frame at ${fmt(at)} is outside the kept range`
      : "";
    this.playhead.classList.toggle("out", out);
  }

  /** Keep the marker moving during playback; timeupdate alone is too coarse. */
  tick() {
    if (this.media && !this.media.paused) this.follow(this.media.currentTime);
    this.updatePlayhead();
    if (this.media && !this.media.paused && !this.media.ended) {
      this.raf = requestAnimationFrame(() => this.tick());
    } else this.raf = null;
  }

  startTicking() {
    if (!this.raf) this.tick();
  }

  /* ---- crop -------------------------------------------------------- */

  buildCrop() {
    if (this.item.kind !== "video" && !this.isStill) return null;
    this.cropRect = el("div", { class: "ndml-tmcrop",
      onmousedown: (e) => this.cropDown(e, "move") },
      ...["nw", "ne", "sw", "se"].map((c) =>
        el("div", { class: `ndml-tmcorner ${c}`,
          onmousedown: (e) => { e.stopPropagation(); this.cropDown(e, c); } })));
    this.cropBox = el("div", { class: "ndml-cropbox" }, this.cropRect);
    this.cropWrap = el("div", { class: "ndml-tmcropwrap" }, this.cropBox);
    requestAnimationFrame(() => {
      if (this.canvasCrop) this.fitCropToCanvas();
      else this.stopFit = fitToMedia(this.media, this.cropBox,
                                    this.item.width, this.item.height,
                                    this.stageEl);
    });
    this.cropInfo = el("span", { class: "ndml-tmcropinfo" });
    this.rotBtn = el("button", { class: "ndml-btn ndml-sm",
      title: "Rotate 90\u00b0 clockwise (shift-click for anticlockwise)",
      onclick: (e) => {
        this.rotate = (this.rotate + (e.shiftKey ? 270 : 90)) % 360;
        // A quarter turn swaps the frame, so a crop rect drawn on the old
        // orientation would point at the wrong region — turn it with the
        // picture rather than leaving it stale.
        if (this.crop) {
          const c = this.crop;
          this.crop = e.shiftKey
            ? { x: c.y, y: 1 - c.x - c.w, w: c.h, h: c.w }
            : { x: 1 - c.y - c.h, y: c.x, w: c.h, h: c.w };
        }
        const t = this.item.width; this.item.width = this.item.height;
        this.item.height = t;
        // In Crop mode a locked shape is enforced by the crop box itself.
        if (this.opts.aspect > 0 && this.fitMode === "Crop")
          this.crop = coverRect(this.item.width, this.item.height, this.opts.aspect);
        this.syncRotate();
        this.syncCrop();
      } }, "\u21bb");
    this.mirrorBtn = el("button", { class: "ndml-btn ndml-sm",
      title: "Flip the clip left-to-right before it's sent",
      onclick: () => {
        this.mirror = !this.mirror;
        this.syncMirror();
      } }, "\u21c4 Mirror");
    this.cropBtn = el("button", { class: "ndml-btn ndml-sm",
      title: "Crop the frame",
      onclick: () => {
        this.cropMode = !this.cropMode;
        if (this.cropMode && !this.crop)
          this.crop = { x: 0.125, y: 0.125, w: 0.75, h: 0.75 };
        if (!this.cropMode && this.crop &&
            this.crop.w > 0.995 && this.crop.h > 0.995) this.crop = null;
        if (!this.cropMode) this.seek(this.media?.currentTime || 0, false);
        this.syncCrop();
      } }, "\u25a3 Crop");
    this.aspectEl = el("select", { class: "ndml-tmaspect",
      onchange: (e) => { this.aspect = e.target.value; this.forceAspect(); } },
      [...(this.opts?.aspect > 0 ? [[String(this.opts.aspect), this.opts.aspectLabel || "locked"]] : []),
       ["free", "freeform"], ["1", "1:1"],
       [String(16 / 9), "16:9"], [String(9 / 16), "9:16"],
       [String(4 / 3), "4:3"], [String(3 / 4), "3:4"],
       [String(3 / 2), "3:2"], [String(2 / 3), "2:3"],
       [String(21 / 9), "21:9"], [String(9 / 21), "9:21"],
      ].map(([v, l]) => el("option", { value: v }, l)));
    this.aspectEl.value = this.aspect;
    // Pictures get a size cap: a 4K reference is decoded and rescaled on
    // every run, and the model downsizes it to the generation area anyway.
    // Not for RefMods: Create's resolution setting decides their size.
    this.sizeEl = (!this.opts.refmod && (this.isStill || this.item.kind === "video"))
      ? el("select", { class: "ndml-tmaspect",
          title: "Cap the long edge of what's sent. The model rescales " +
                 "references anyway, so this mostly saves decode time and RAM " +
                 "\u2014 and on video it saves both per frame. Keep a keyframe " +
                 "or a continuation source at least as large as your generation. " +
                 "custom\u2026 takes any long edge you type.",
          onchange: (e) => {
            this.customSize = e.target.value === "custom";
            if (!this.customSize) this.resize = parseInt(e.target.value, 10) || 0;
            else if (!this.resize) {          // start the box at what's sent now
              const f = sentFrame(this.item, this.crop, 0);
              this.resize = Math.round(Math.max(f.W, f.H)) || 1024;
            }
            this.syncSize(); this.syncCrop();
          } },
          [[0, "size: full"], ...SIZE_CAPS.map((v) => [v, `max ${v}px`]), ["custom", "custom\u2026"]]
            .map(([v, label]) => el("option", { value: String(v) }, label)))
      : null;
    this.sizeNum = this.sizeEl ? el("input", { type: "text", inputmode: "numeric", class: "ndml-tmnum",
      style: { width: "calc(4ch + 18px)" },          // four digits at any text size
      title: "The long edge in pixels. The shape is kept, and nothing is enlarged.",
      onchange: (e) => {
        const v = Math.round(+e.target.value);
        if (v >= 64) this.resize = Math.min(8192, v);      // a cleared or tiny box keeps the last size
        this.syncSize(); this.syncCrop();
      },
      onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); } }) : null;
    this.sizeCustom = this.sizeNum ? el("label", { class: "ndml-mklbl" }, this.sizeNum, "px") : null;
    this.syncSize();
    // Only for stills: writing a resized copy of a video would mean
    // re-encoding it, which is a different job entirely.
    this.bakeBtn = (this.isStill && !this.opts.refmod)
      ? el("button", { class: "ndml-btn ndml-sm",
          title: "Write a resized copy into ComfyUI's input folder and use " +
                 "that instead. Your original file is left alone.",
          onclick: () => this.bake() }, "\u2b07 Write copy")
      : null;
    const locked = this.opts.aspect > 0;
    this.lockEl = locked
      ? el("span", { class: "ndml-tmlock",
          title: "Every photo in the RefMod takes this shape, so the box can " +
                 "be moved and resized but not reshaped." },
          `\u{1F512} Shape locked to the ${this.opts.aspectLabel || "first photo"}`)
      : null;
    return el("span", { class: "ndml-tmcropbar" },
      this.rotBtn, this.mirrorBtn,
      locked ? this.lockEl : this.cropBtn, locked ? null : this.aspectEl,
      this.sizeEl, this.sizeCustom, this.bakeBtn, this.cropInfo);
  }

  /** The size menu on a preset, or on custom… with its long edge beside it. */
  syncSize() {
    if (!this.sizeEl) return;
    this.sizeEl.value = this.customSize ? "custom" : String(this.resize);
    this.sizeCustom.style.display = this.customSize ? "" : "none";
    this.sizeNum.value = this.resize;
  }

  /** Mirror only the picture: the crop overlay stays in screen space, so a
   *  rect drawn here means the same region the backend will cut. */
  /** Write the current size/crop/rotation out as a new file and point the
   *  item at it. The edits then live in the pixels, so they're cleared. */
  async bake() {
    // A copy is worth writing whenever it would differ from the source —
    // a crop, rotation or mirror counts, not just a size cap.
    const changes = !!(this.resize || this.crop || this.mirror || this.rotate);
    if (!changes) {
      this.modalSay("Nothing to write yet \u2014 set a size, crop, rotation " +
        "or mirror first, then this saves a copy with those baked in.", true);
      return;
    }
    this.modalSay("Writing a resized copy\u2026");
    try {
      const resp = await postApi("/nd_h3rl/bake", {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          file: this.item.file, resize: this.resize, crop: this.crop,
          rotate: this.rotate, mirror: this.mirror,
        }),
      });
      const info = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(info.error || `failed (${resp.status})`);

      const it = this.item;
      it.file = info.file;
      it.name = info.name;
      it.width = info.width;
      it.height = info.height;
      delete it.crop; delete it.mirror; delete it.rotate; delete it.resize;
      this.crop = null; this.mirror = false; this.rotate = 0; this.resize = 0;

      this.panel.say(`Wrote ${info.width}\u00d7${info.height} copy of ` +
        `${info.was?.[0]}\u00d7${info.was?.[1]} \u2014 this reference now uses ` +
        "the smaller file. The original is untouched.");
      this.close();
      this.panel.commit();
    } catch (e) {
      this.modalSay(`Couldn't write the copy: ${e.message}`, true);
    }
  }

  /** Source size, and what will actually be sent when they differ. */
  showSize() {
    if (!this.cropInfo) return;
    this.maskLayer?.setLook(this.maskLook());      // grow and cells are in pixels of the frame sent
    const sw = this.item.width, sh = this.item.height;
    if (!sw || !sh) { this.cropInfo.textContent = ""; return; }
    const [ow, oh] = outSize({ ...this.item, crop: this.crop, rotate: 0,
                               resize: this.resize });
    this.cropInfo.textContent = (ow === sw && oh === sh)
      ? dimsLabel(sw, sh)
      : `${dimsLabel(sw, sh)} \u2192 ${dimsLabel(ow, oh)}`;
    this.cropInfo.classList.toggle("changed", ow !== sw || oh !== sh);
  }

  /** Say something inside the modal. Panel messages sit behind the overlay,
   *  so a refusal printed there is invisible until the modal closes. */
  modalSay(text, bad = false) {
    if (!this.note) return;
    this.note.textContent = text || "";
    this.note.classList.toggle("bad", !!bad);
  }

  fitCropToCanvas() {
    if (!this.cropBox || !this.stageEl) return;
    if (this.stopFit) { this.stopFit(); this.stopFit = null; }
    // In Pad/Stretch, the crop rectangle lives on the whole output canvas,
    // including padding, rather than on the smaller image element.
    Object.assign(this.cropBox.style, { left: "0px", top: "0px",
      width: "100%", height: "100%" });
  }

  fitCanvasPreview() {
    return this.opts.aspect > 0 && ["Pad", "Stretch"].includes(this.fitMode);
  }

  fitCanvasBox(stage) {
    const cap = 340;
    const availW = (stage && stage.clientWidth) || 600;
    const aspect = parseFloat(this.opts.aspect) || 1;
    let w = Math.min(availW, cap * aspect);
    let h = w / aspect;
    if (h > cap) { h = cap; w = h * aspect; }
    return { w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) };
  }

  /** Size the preview so its PAINTED box fits the stage.
   *
   *  rotate() leaves the layout box alone: a 736x414 element still occupies
   *  736x414 while painting 414x736, spilling ~161px above and below its
   *  centre. Above the stage is the toolbar, so the image covered the
   *  filename, Mirror, Crop, size and Write-copy buttons and the turn could
   *  not be undone. The thumbnail path already knew this (see .ndml-pic.turned)
   *  — the editor never got the same treatment.
   *
   *  For a quarter turn the painted width is the element's HEIGHT and the
   *  painted height is its WIDTH, so the fit is solved with the axes swapped
   *  and the stage is given the resulting painted height explicitly. */
  sizeMedia() {
    const m = this.media;
    if (!m || this.item.kind === "audio") return;
    const stage = m.closest(".ndml-tmstage");
    const turned = !!(this.rotate % 180);
    m.classList.toggle("turned", turned);
    if (stage) stage.style.background = this.fitCanvasPreview() && this.fitMode === "Pad" ? this.padColor : "";
    if (this.fitCanvasPreview()) {
      const { w: boxW, h: boxH } = this.fitCanvasBox(stage);
      if (stage) { stage.style.width = `${boxW}px`; stage.style.height = `${boxH}px`; stage.style.margin = "0 auto"; }
      const srcW = this.item.width || m.naturalWidth || m.videoWidth || 1;
      const srcH = this.item.height || m.naturalHeight || m.videoHeight || 1;
      let drawW = boxW, drawH = boxH;
      if (this.fitMode === "Pad") {
        const scale = Math.min(boxW / srcW, boxH / srcH);
        drawW = Math.max(1, Math.round(srcW * scale));
        drawH = Math.max(1, Math.round(srcH * scale));
      }
      m.style.maxHeight = "none";
      m.style.objectFit = this.fitMode === "Stretch" ? "fill" : "contain";
      m.style.width = `${turned ? drawH : drawW}px`;
      m.style.height = `${turned ? drawW : drawH}px`;
      return;
    }
    if (stage) { stage.style.width = ""; stage.style.margin = ""; }
    m.style.height = "";
    m.style.objectFit = "";
    if (!turned) {
      m.style.width = "";
      m.style.maxHeight = "";
      if (stage) stage.style.height = "";
      return;
    }
    const cap = 340;                                   // matches the CSS cap
    const availW = (stage && stage.clientWidth) || 600;
    // NOT item.width/height: the rotate handler swaps those before calling
    // us, so they already describe the turned orientation and would apply
    // the swap twice. The element's natural size is always upright.
    let nw = m.naturalWidth || m.videoWidth || 0;
    let nh = m.naturalHeight || m.videoHeight || 0;
    if (!nw || !nh) {                 // not decoded yet: undo the swap by hand
      nw = (turned ? this.item.height : this.item.width) || 1;
      nh = (turned ? this.item.width : this.item.height) || 1;
    }
    // painted height = elW <= cap, painted width = elH = elW*nh/nw <= availW
    const elW = Math.max(1, Math.min(cap, availW * nw / nh));
    m.style.width = `${Math.round(elW)}px`;
    m.style.maxHeight = "none";
    if (stage) stage.style.height = `${Math.round(elW)}px`;
  }

  /** Turn the preview and re-fit the crop overlay to the new bounds. */
  syncRotate() {
    if (this.media) {
      this.media.style.transform =
        `${this.mirror ? "scaleX(-1) " : ""}rotate(${this.rotate}deg)`;
      this.sizeMedia();
      // A quarter turn changes where the pixels land without changing the
      // layout box; re-measure against the painted rect.
      if (this.cropBox) {
        requestAnimationFrame(() => {
          const w = this.item.width, h = this.item.height;
          if (this.stopFit) this.stopFit();
          if (this.canvasCrop) this.fitCropToCanvas();
          else this.stopFit = fitToMedia(this.media, this.cropBox, w, h,
                                        this.stageEl);
        });
      }
    }
    if (this.rotBtn) this.rotBtn.classList.toggle("on", !!this.rotate);
    this.subjectLayer?.draw();
    this.showSize();
  }

  syncMirror() {
    if (this.media) {
      this.media.style.transform =
        `${this.mirror ? "scaleX(-1) " : ""}rotate(${this.rotate || 0}deg)`;
    }
    this.maskLayer?.mirror(this.mirror);
    this.subjectLayer?.draw();
    if (this.mirrorBtn) this.mirrorBtn.classList.toggle("on", this.mirror);
  }

  forceAspect() {
    if (this.aspect === "free" || !this.crop) return;
    const target = parseFloat(this.aspect);
    if (!target) return;
    const vw = this.item.width || 16, vh = this.item.height || 9;
    const px = this.canvasCrop ? target : vw / vh; // canvas-space selections use the target aspect
    const c = this.crop;

    // Height that gives the requested pixel aspect for the current width.
    let h = (c.w * px) / target;
    if (h > 1 - c.y) {
      // Too tall to fit: keep the ratio by narrowing instead of squashing —
      // otherwise a portrait crop on a landscape source silently comes out
      // the wrong shape.
      h = 1 - c.y;
      c.w = Math.min(1 - c.x, (h * target) / px);
      h = (c.w * px) / target;
    }
    c.h = Math.max(0.02, Math.min(h, 1 - c.y));
    this.syncCrop();
  }

  cropDown(e, mode) {
    if (!this.cropMode) return;
    e.preventDefault();
    const wrap = (this.cropBox || this.cropWrap).getBoundingClientRect();
    const c0 = { ...this.crop, mx: e.clientX, my: e.clientY };
    const move = (ev) => {
      const dx = (ev.clientX - c0.mx) / wrap.width;
      const dy = (ev.clientY - c0.my) / wrap.height;
      const c = this.crop;
      if (mode === "move") {
        c.x = Math.min(Math.max(c0.x + dx, 0), 1 - c.w);
        c.y = Math.min(Math.max(c0.y + dy, 0), 1 - c.h);
      } else {
        if (mode.includes("w")) { c.x = Math.min(Math.max(c0.x + dx, 0), c0.x + c0.w - 0.05);
          c.w = c0.w + (c0.x - c.x); }
        if (mode.includes("e")) c.w = Math.min(Math.max(c0.w + dx, 0.05), 1 - c.x);
        if (mode.includes("n")) { c.y = Math.min(Math.max(c0.y + dy, 0), c0.y + c0.h - 0.05);
          c.h = c0.h + (c0.y - c.y); }
        if (mode.includes("s")) c.h = Math.min(Math.max(c0.h + dy, 0.05), 1 - c.y);
        if (this.aspect !== "free") this.forceAspect();
      }
      this.syncCrop();
    };
    const up = () => { window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }

  syncCrop() {
    if (!this.cropWrap) return;
    // The rect stays on screen whenever a crop exists — only editing is
    // toggled — so you can always see what the frame will be cut to.
    const show = this.cropMode || !!this.crop || !!this.maskOn || !!(this.maskLayer && this.maskShown) || !!this.opts.subject;
    if (this.cropMode && this.subjectLayer?.tool) this.subjectLayer.setTool(null);
    this.cropWrap.style.display = show ? "" : "none";
    this.cropWrap.style.pointerEvents = this.cropMode ? "" : "none";
    this.cropRect.classList.toggle("locked", !this.cropMode);
    this.cropRect.style.visibility = this.crop || this.cropMode ? "" : "hidden";
    this.cropBtn.classList.toggle("on", !!this.crop);
    this.aspectEl.style.display = this.cropMode && !(this.opts.aspect > 0) ? "" : "none";
    if (this.crop && this.cropRect) {
      const c = this.crop;
      Object.assign(this.cropRect.style, {
        left: `${c.x * 100}%`, top: `${c.y * 100}%`,
        width: `${c.w * 100}%`, height: `${c.h * 100}%`,
      });
    }
    this.showSize();
  }

  /* ---- capture the displayed frame as a picture reference ---------- */

  async captureFrame() {
    const panel = this.panel;
    // Same limits a dropped file would hit, checked before doing any work.
    // Refusals stay in the modal — closing it hides the reason and loses the
    // trim you just set.
    if (panel.count("picture") >= MAX.picture) {
      this.modalSay(`All ${MAX.picture} picture slots are in use \u2014 remove ` +
        "a picture before capturing a frame.", true);
      return;
    }
    // Over the reference budget isn't a reason to lose the frame: there's a
    // slot for it, so capture it and leave it switched off. Off items don't
    // count toward the budget, so nothing is over-sent.
    const overBudget = fileCount(panel.items) >= MAX.total;

    const v = this.media;
    const W = v.videoWidth, H = v.videoHeight;
    if (!W || !H) {
      this.modalSay("The preview hasn't loaded a frame yet \u2014 give it a " +
        "moment, then try again.", true);
      return;
    }

    // Honour an active crop so the still matches what the video would send.
    const c = this.crop;
    const sx = c ? Math.round(c.x * W) : 0;
    const sy = c ? Math.round(c.y * H) : 0;
    const sw = c ? Math.max(16, Math.round(c.w * W)) : W;
    const sh = c ? Math.max(16, Math.round(c.h * H)) : H;

    const canvas = document.createElement("canvas");
    canvas.width = sw; canvas.height = sh;
    const g = canvas.getContext("2d");
    if (this.mirror) { g.translate(sw, 0); g.scale(-1, 1); }
    // With the crop drawn on the mirrored view, take the mirrored source x.
    const rx = this.mirror ? (v.videoWidth - sx - sw) : sx;
    g.drawImage(v, rx, sy, sw, sh, 0, 0, sw, sh);

    const at = this.media.currentTime;
    const blob = await new Promise((res) => canvas.toBlob(res, "image/png"));
    if (!blob) {
      this.modalSay("Couldn't read that frame from the preview.", true);
      return;
    }

    const base = (this.item.name || "video").replace(/\.[^.]+$/, "");
    const stamp = at.toFixed(2).replace(".", "-");
    const file = new File([blob], `${base}_frame_${stamp}s.png`,
      { type: "image/png" });

    this.close();
    panel.busy += 1;
    panel.say(`Capturing frame at ${at.toFixed(2)}s\u2026`);
    panel.render();
    try {
      const info = await uploadFile(file);
      panel.items.push({
        kind: "picture",
        file: info.file,
        name: info.original || info.name,
        duration: null,
        width: sw,
        height: sh,
        has_audio: false,
        audio_mode: "off",
        ...(overBudget ? { enabled: false } : {}),
      });
      const how = (c ? " (cropped)" : "") + (this.mirror ? " (mirrored)" : "");
      panel.say(overBudget
        ? `Added ${sw}\u00d7${sh} frame from ${at.toFixed(2)}s${how} \u2014 ` +
          `switched off, because all ${MAX.total} references were already in ` +
          "use. Free a slot (a video's soundtrack counts as one) and switch " +
          "it on with \u25c9."
        : `Added ${sw}\u00d7${sh} frame from ${at.toFixed(2)}s${how} as a ` +
          "picture reference.", overBudget);
      panel.commit();
    } catch (err) {
      panel.say(`Capture failed: ${err.message}`, true);
      panel.render();
    } finally {
      panel.busy = Math.max(0, panel.busy - 1);
      panel.render();          // otherwise "uploading 1…" sticks forever
    }
  }

  /* ---- pull the trimmed span out as a standalone audio reference ---- */

  async useAudio() {
    const panel = this.panel;
    if (audioCount(panel.items) >= MAX.audio) {
      this.modalSay(`All ${MAX.audio} audio clips are in use \u2014 switch one ` +
        "off or remove it before extracting another.", true);
      return;
    }
    const overBudget = fileCount(panel.items) >= MAX.total;
    const span = this.end - this.start;
    if (span < CLIP.min) {
      this.modalSay(`That range is ${span.toFixed(1)}s. H3 was trained on ` +
        `${CLIP.min}\u2013${CLIP.max}s reference clips \u2014 widen it first.`, true);
      return;
    }

    this.close();
    panel.busy += 1;
    panel.say(`Extracting ${span.toFixed(1)}s of audio\u2026`);
    panel.render();
    try {
      const resp = await postApi("/nd_h3rl/extract_audio", {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file: this.item.file,
          start: +this.start.toFixed(3), end: +this.end.toFixed(3) }),
      });
      const info = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(info.error || `failed (${resp.status})`);
      panel.items.push({
        kind: "audio", file: info.file, name: info.name,
        duration: info.duration ?? span, has_audio: true, audio_mode: "off",
        ...(overBudget ? { enabled: false } : {}),
      });
      const secs = (info.duration ?? span).toFixed(1);
      panel.say(overBudget
        ? `Added ${secs}s of audio from ${this.item.name} \u2014 switched off, ` +
          `because all ${MAX.total} references were already in use. Free a ` +
          "slot and switch it on with \u25c9."
        : `Added ${secs}s of audio from ${this.item.name} as a standalone ` +
          "reference.", overBudget);
      panel.commit();
    } catch (err) {
      panel.say(`Couldn't extract that audio: ${err.message}`, true);
      panel.render();
    } finally {
      panel.busy = Math.max(0, panel.busy - 1);
      panel.render();
    }
  }

  /* ---- assembly ---------------------------------------------------- */

  build() {
    this.buildMedia();
    const isVid = this.item.kind === "video";
    const isStill = this.isStill;
    // Pictures need the stage too — it holds the image and the crop overlay.
    const stage = (isVid || isStill)
      ? el("div", { class: "ndml-tmstage" }, this.media,
          (this.cropUI = this.buildCrop(), this.cropWrap))
      : null;
    // The crop overlay is a child of the stage, so that is the frame its
    // coordinates are in. buildCrop() defers its first fit to a rAF, which
    // runs after this assignment.
    this.stageEl = stage;

    const chips = [2, 3].map((secs) =>
      this.dur > secs ? el("button", { class: "ndml-btn ndml-sm",
        title: `Use only the final ${secs} seconds`,
        onclick: () => { this.start = this.dur - secs; this.end = this.dur;
          this.seek(this.start); this.layoutTimeline(); } },
        `last ${secs}s`) : null);

    const still = this.isStill;
    if (still) this.note = el("div", { class: "ndml-tmnote" });     // a clip's is made with its timeline
    this.overlay = el("div", { class: "ndml-tmover",
      onmousedown: (e) => { if (e.target === this.overlay) this.tryClose(); } },
      el("div", { class: "ndml-tmmodal" + (isVid || still ? "" : " audio"), role: "dialog", "aria-modal": "true" },
        el("div", { class: "ndml-tmhead" },
          this.opts.nav ? el("span", { class: "ndml-tmnav" },
            el("button", { class: "ndml-btn ndml-sm", title: "Previous source, keeping what's set here  ( , or PgUp )",
              onclick: () => this.step(-1) }, "\u2039"),
            el("span", {}, this.opts.nav.label),
            el("button", { class: "ndml-btn ndml-sm", title: "Next source, keeping what's set here  ( . or PgDn )",
              onclick: () => this.step(1) }, "\u203a")) : null,
          this.titleEl = el("span", { class: "ndml-tmtitle" },
            `${still ? "\u25a3" : "\u2702"} ${this.item.name}`),
          (isVid || still) && !this.opts.noCrop ? this.cropUI : null,
          this.sizeControl(),
          this.canMask ? (this.maskViewBtn = el("button", { class: "ndml-btn ndml-sm ndml-mktab on",
            title: "Show the clip's saved mask over the picture",
            onclick: () => { this.maskShown = !this.maskShown; setOverlay(this.maskShown); this.refreshMaskLayer(); } },
            "\u25d0 show mask")) : null,
          this.canMask ? (this.maskRegenBtn = el("button", { class: "ndml-btn ndml-sm ndml-mktab",
            title: "Show the area H3 actually regenerates: the mask grown and rounded out to the latent's 16-pixel " +
                   "cells at the sampling size (read from the Text Encode's width \u00d7 height)",
            onclick: () => { this.showRegen = !this.showRegen; this.refreshMaskLayer(); } }, "\u25a6 regenerated")) : null,
          this.canMask ? (this.maskTab = el("button", { class: "ndml-btn ndml-sm ndml-mktab",
            title: "Mask part of this clip for editing, on the trim and crop set here",
            onclick: () => this.setMaskMode(!this.maskOn) }, "\u25d0 Mask")) : null,
          el("button", { class: "ndml-x", onclick: () => this.tryClose() }, "\u2715")),
        this.opts.subject ? (this.subjSlot = el("div", {})) : null,
        el("div", { class: "ndml-tmbody" },
          el("div", { class: "ndml-tmleft" },
            stage,
            still ? null : this.buildTimeline(),
            still ? null : el("div", { class: "ndml-tmfoot" },
              el("button", { class: "ndml-btn ndml-sm", title: "Jump the playhead to the trim start (Home)",
                onclick: () => this.seek(this.start) }, "\u25c2 to start"),
              el("button", { class: "ndml-btn ndml-sm", title: "Previous frame (\u2190)",
                onclick: () => this.seek((this.media?.currentTime || 0) -
                  1 / (this.item.fps || TRIM_FPS)) }, "\u25c0|"),
              this.playBtn,
              this.muteBtn,
              el("button", { class: "ndml-btn ndml-sm", title: "Next frame (\u2192)",
                onclick: () => this.seek((this.media?.currentTime || 0) +
                  1 / (this.item.fps || TRIM_FPS)) }, "|\u25b6"),
              el("button", { class: "ndml-btn ndml-sm", title: "Jump the playhead to the last kept frame (End)",
                onclick: () => this.seek(Math.max(this.start, this.end - 1 / (this.item.fps || TRIM_FPS))) }, "to end \u25b8"),
              el("span", { class: "ndml-tmgap" }),
              el("button", { class: "ndml-btn ndml-sm",
                title: "Set start to the playhead  ( [ )",
                onclick: () => { this.start =
                  Math.min(this.media?.currentTime || 0, this.end - 0.1);
                  this.layoutTimeline(); } }, "\u21e4 start"),
              this.numStart, el("span", { class: "ndml-tmdash" }, "\u2013"),
              this.numEnd,
              el("button", { class: "ndml-btn ndml-sm",
                title: "Set end to the playhead  ( ] )",
                onclick: () => { this.end =
                  Math.max(this.media?.currentTime || 0, this.start + 0.1);
                  this.layoutTimeline(); } }, "end \u21e5"),
              this.readout,
              el("span", { class: "ndml-tmspace" }),
              el("button", { class: "ndml-btn ndml-sm",
                title: "Jump the playhead to the clip's first frame",
                onclick: () => this.seek(0) }, "\u23ee First"),
              el("button", { class: "ndml-btn ndml-sm",
                title: "Jump the playhead to the clip's last frame \u2014 " +
                       "then \u{1F4F7} to capture it",
                onclick: () => this.seek(Math.max(0,
                  this.dur - 1 / (this.item.fps || TRIM_FPS))) },
                "Last \u23ed"))),
          this.canMask ? (this.maskSide = el("div", { class: "ndml-tmside", hidden: true })) : null),
        this.actRow = el("div", { class: "ndml-tmfoot act" },
          ...(still ? [] : chips),
          (isVid && !still && !this.opts.noAdd) ? el("button", { class: "ndml-btn ndml-sm",
            title: "Add the frame shown above as a picture reference  ( C )",
            onclick: () => this.captureFrame() }, "\u{1F4F7} Use frame") : null,
          (!still && !this.opts.noAdd && (this.item.kind === "audio" || this.item.has_audio))
            ? el("button", { class: "ndml-btn ndml-sm",
                title: "Save the kept range as its own audio reference  ( A )",
                onclick: () => this.useAudio() }, "\u{1F3B5} Use audio")
            : null,
          el("span", { class: "ndml-tmspace" }),
          (this.item.trim || this.item.crop || this.opts.aspect > 0)
            ? el("button", { class: "ndml-btn ndml-sm",
                title: this.opts.aspect > 0 ? "Back to the automatic centred fit" : "Whole clip, no crop",
                onclick: () => { this.start = 0; this.end = this.dur;
                  if (this.rotate % 180) {          // undo the turn's size swap too
                    const t = this.item.width; this.item.width = this.item.height; this.item.height = t;
                  }
                  this.crop = null; this.cropMode = false; this.mirror = false;
                  this.rotate = 0; this.resize = 0;
                  if (this.opts.aspect > 0) {
                    if (this.fitMode === "Crop") {
                      this.crop = coverRect(this.item.width, this.item.height, this.opts.aspect);
                      this.cropMode = true;
                    } else {
                      this.crop = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
                      this.cropMode = true;
                    }
                  }
                  this.customSize = false; this.syncSize();
                  this.syncCrop(); this.syncMirror(); this.syncRotate();
                  this.layoutTimeline(); } },
                "\u21ba Reset")
            : null,
          el("button", { class: "ndml-btn ndml-sm primary",
            onclick: () => this.apply() }, "Apply"),
          el("button", { class: "ndml-btn ndml-sm",
            onclick: () => this.tryClose() }, "Cancel")),
        this.maskSlot = el("div", {}),
        this.note,
        still ? el("div", { class: "ndml-tmkeys" }, this.opts.aspect > 0
          ? "Drag the box over the part to keep \u00b7 drag a corner to resize \u00b7 esc closes"
          : "Drag a box to crop \u00b7 \u25a3 toggles editing \u00b7 esc closes")
        : el("div", { class: "ndml-tmkeys" },
          "\u2190 \u2192 step a frame (shift = 10) \u00b7 space play \u00b7 " +
          "[ ] set start/end here \u00b7 home/end jump \u00b7 M mute \u00b7 A use audio" +
          (isVid ? " \u00b7 C capture frame" : "") + " \u00b7 - / = zoom (or scroll the timeline)")));
    // Opening straight into crop editing made sense when cropping was the
    // only reason to be here; rotate and size mean it no longer is. Start in
    // whatever state the picture is already in.
    if (still && this.crop) this.cropMode = false;
    if (this.opts.aspect > 0) this.cropMode = true;
    this.showSize();
    this.syncCrop();
    this.syncMirror();
    this.syncRotate();
    if (!still) this.seek(this.start, false);
    this.maskShown = overlayOn();
    this.refreshMaskLayer();
    if (this.opts.mask && this.canMask) this.setMaskMode(true);
    // ND H3: the Create tab's subject brush (SubjectLayer) is not ported.
  }

  /** Keep what's set here, as Apply does, and open the Create tab's
   *  next or previous source. */
  step(delta) {
    this.apply();
    this.opts.nav.step(delta);
  }

  /** The mask drawn over the picture, synced to the playhead: in mask mode
   *  the layers as they are being edited, otherwise the saved mask. */
  refreshMaskLayer() { /* ND H3: no masks */ }

  maskLook() { return {}; }

  setMaskMode() { /* ND H3: no masks */ }
}

/* Masks are not part of ND H3 RefLoaders (plan: no SAM, Object Mask, Edit
 * Composite or masked edit). The editor's mask hooks stay inert. */
const REF_TOKEN_WARN = 30000;
const overlayOn = () => false;
const setOverlay = () => {};

/** A clip's frame as the loader sends it, in pixels (its crop and size cap). */
function sentFrame(item, crop = item.crop, resize = item.resize) {
  let w = (item.width || 0) * (crop?.w ?? 1), h = (item.height || 0) * (crop?.h ?? 1);
  if (resize && Math.max(w, h) > resize) { const k = resize / Math.max(w, h); w *= k; h *= k; }
  return { W: w, H: h };
}

/** Reference tokens a loader clip costs when cited (Fantastic's estimate,
 *  without the masked edit's crop box). */
export function refTokenEstimate(item, over = {}) {
  const crop = "crop" in over ? over.crop : item.crop;
  const resize = "resize" in over ? over.resize : item.resize;
  let w = (item.width || 0) * (crop?.w ?? 1), h = (item.height || 0) * (crop?.h ?? 1);
  if (!w || !h) return 0;
  if (resize && Math.max(w, h) > resize) { const k = resize / Math.max(w, h); w *= k; h *= k; }
  const r = w / h;
  let nw = r >= 1 ? 768 * r : 768, nh = r >= 1 ? 768 : 768 / r;
  if (nw * nh > 768 * 1344) { const k = Math.sqrt(768 * 1344 / (nw * nh)); nw *= k; nh *= k; }
  let cw = Math.max(32, Math.round(nw / 32) * 32), ch = Math.max(32, Math.round(nh / 32) * 32);
  if (w * h < cw * ch) { cw = Math.max(32, Math.round(w / 32) * 32); ch = Math.max(32, Math.round(h / 32) * 32); }
  const start = "start" in over ? over.start : (item.trim?.start || 0);
  const end = "end" in over ? over.end : (item.trim?.end ?? item.duration ?? 0);
  const frames = Math.floor(Math.max(0, end - start) * TRIM_FPS);
  if (frames < 5) return 0;
  const k = Math.floor((frames - 5) / 17) * 17 + 5;
  return ((k - 5) / 17 * 5 + 2) * (ch / 32) * (cw / 32);
}

/** A button that acts on its second click within a few seconds. */
function armTwice(btn, armedLabel, fn) {
  const label = btn.textContent;
  let timer = null;
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!btn.classList.contains("armed")) {
      btn.classList.add("armed"); btn.textContent = armedLabel;
      timer = setTimeout(() => { btn.classList.remove("armed"); btn.textContent = label; }, 3500);
      return;
    }
    clearTimeout(timer); btn.classList.remove("armed"); btn.textContent = label;
    fn();
  });
  return btn;
}

/** Right-click menu on a loader video. */
export function videoMenu(panel, item, e) {
  e.preventDefault(); e.stopPropagation();
  document.querySelectorAll(".ndml-ctxmenu").forEach((m) => m.remove());
  const entry = (label, title, fn) => el("div", { class: "ndml-ctxitem", title,
    onclick: () => { menu.remove(); fn(); } }, label);
  const menu = el("div", { class: "ndh3rl-root ndml-ctxmenu", style: { left: `${e.clientX}px`, top: `${e.clientY}px` } },
    entry("✂ Trim & crop…", "Open the editor", () => new TrimModal(panel, item)));
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  if (r.right > innerWidth) menu.style.left = `${innerWidth - r.width - 6}px`;
  if (r.bottom > innerHeight) menu.style.top = `${innerHeight - r.height - 6}px`;
  const off = (ev) => { if (!menu.contains(ev.target)) { menu.remove(); window.removeEventListener("pointerdown", off, true); } };
  setTimeout(() => window.addEventListener("pointerdown", off, true), 0);
}

/** The largest centred rect of `aspect` (w/h) inside a w x h frame, in the
 *  normalised x/y/w/h the crop uses — the same region an automatic
 *  centre-crop keeps. */
function coverRect(w, h, aspect) {
  const px = (w || 1) / (h || 1);
  if (px > aspect) { const cw = aspect / px; return { x: (1 - cw) / 2, y: 0, w: cw, h: 1 }; }
  const ch = px / aspect;
  return { x: 0, y: (1 - ch) / 2, w: 1, h: ch };
}

/** The trim/crop editor for an item that doesn't live in a Media Loader.
 *  Edits are written to `item` on Apply, then `onApply(item)` runs. */
export function openCropEditor(item, { onApply, aspect, aspectLabel, fitMode, padColor, say, nav, subject, noCrop } = {}) {
  const panel = {
    node: null,
    live: () => item,
    commit: () => onApply?.(item),
    say: (msg) => say?.(msg),
  };
  // Rotating swaps item.width/height straight away; on Cancel put them back,
  // or the item would describe a turn it never got.
  const size = [item.width, item.height];
  let applied = false;
  const modal = new TrimModal(panel, item, { aspect, aspectLabel, fitMode, padColor, noAdd: true, refmod: true, nav, subject, noCrop });
  const apply = modal.apply, close = modal.close;
  modal.apply = () => { applied = true; modal.subjectLayer?.commit(); apply.call(modal); };
  modal.close = () => { close.call(modal); if (!applied) [item.width, item.height] = size; };
  modal.overlay.style.zIndex = "10060";          // above the RefMod library
  return modal;
}

/** A picture as its tile shows it, as [img, crop marquee, size badge].
 *  They go in a .ndml-slot as SIBLINGS: .ndml-pic is absolutely positioned
 *  against the slot, so wrapping it breaks its sizing. `onload(img, badge)`
 *  runs when the picture arrives. */
export function picturePreview(it, { onload, onclick } = {}) {
  // Declaration order matters here: everything the crop overlay needs
  // (turn, quarter, img) must exist BEFORE the overlay is built. They
  // used to be declared after it, which threw a temporal-dead-zone
  // ReferenceError for any cropped picture and aborted the whole
  // render — leaving stale tiles whose buttons no longer worked.
  const [ow, oh] = outSize(it);
  const turn = ((parseInt(it.rotate, 10) || 0) % 360 + 360) % 360;
  const quarter = turn === 90 || turn === 270;
  const flip = (it.mirror || turn)
    ? { transform: `${it.mirror ? "scaleX(-1) " : ""}rotate(${turn}deg)` }
    : {};

  const badge = el("span", { class: "ndml-dims" + (it.crop ? " cut" : "") },
    dimsLabel(ow, oh));

  const img = el("img", { class: "ndml-pic" + (quarter ? " turned" : ""),
    src: viewURL(it.file),
    style: flip,
    title: dimsTitle(it.name, it.width, it.height)
      + (turn ? `\nrotated ${turn}°` : "")
      + (it.crop ? `\ncropped to ${ow}×${oh}` : "")
      + (it.mirror ? "\nmirrored" : ""),
    onload: () => onload?.(img, badge),
    onclick });

  // The file is untouched, so the thumbnail shows the whole picture
  // with everything outside the crop dimmed — you can see what was
  // dropped, not just what's left.
  let marquee = null;
  if (it.crop) {
    const box = el("div", { class: "ndml-cropbox" },
      el("div", { class: "ndml-cropmark", style: {
        left: `${(it.crop.x ?? 0) * 100}%`,
        top: `${(it.crop.y ?? 0) * 100}%`,
        width: `${(it.crop.w ?? 1) * 100}%`,
        height: `${(it.crop.h ?? 1) * 100}%`,
      } }));
    marquee = el("div", { class: "ndml-cropfit", style: flip }, box);
    // Fit against the post-rotation shape: a quarter turn swaps the
    // sides the drawn image occupies.
    requestAnimationFrame(() => fitToMedia(
      img, box,
      quarter ? it.height : it.width,
      quarter ? it.width : it.height));
  }
  if (quarter) requestAnimationFrame(() => fitTurned(img));

  return [img, marquee, badge];
}

/** A clip as its row shows it: on its first kept frame, playing on hover,
 *  its sent shape in the corner and, while it's being edited, its mask
 *  drawn over it. `onmeta(video)` runs once the clip's metadata arrives.
 *  The caller detaches the overlay when it redraws. */
export function clipPreview(it, { onmeta, onclick } = {}) {
  const video = el("video", { class: "ndml-vthumb",
    style: it.mirror ? { transform: "scaleX(-1)" } : {},
    onloadedmetadata: (e) => {
      const t = it.trim;
      if (t && t.start) try { e.target.currentTime = t.start; } catch (_) {}
      onmeta?.(e.target);
    }, src: viewURL(it.file), muted: true,
    preload: "metadata",
    onmouseenter: (e) => e.target.play().catch(() => {}),
    onmouseleave: (e) => e.target.pause(),
    onclick });
  const sprite = null;            // ND H3: no mask overlays
  // What is sent: the crop and size cap applied, like a picture's badge.
  const [ow, oh] = outSize(it);
  video.title = dimsTitle(it.name, it.width, it.height) + (it.crop || it.resize ? `\nsent as ${ow}×${oh}` : "") +
    (it.mirror ? "\nmirrored" : "");
  const wrap = el("span", { class: "ndml-vthumbwrap" }, video,
    el("span", { class: "ndml-dims vid" + (it.crop ? " cut" : "") }, ratioLabel(ow, oh)));
  let overlay = null;
  return { wrap, video, overlay };
}

export function lightbox(item, tag) {
  const url = viewURL(item.file);
  const media = item.kind === "video"
    ? el("video", { src: url, controls: true, autoplay: true, loop: true })
    : el("img", { src: url });
  if (!item.width) {
    media.addEventListener(item.kind === "video" ? "loadedmetadata" : "load",
      () => {
        const w = media.naturalWidth || media.videoWidth;
        const h = media.naturalHeight || media.videoHeight;
        if (!w) return;
        item.width = w; item.height = h;
        const cap = overlay.querySelector(".ndml-lightdims");
        if (cap) cap.textContent = dimsLabel(w, h);
      });
  }
  const overlay = el("div", { class: "ndml-light",
    onclick: (e) => { if (e.target === overlay) overlay.remove(); } },
    el("div", { class: "ndml-lightbox" }, media,
      el("div", { class: "ndml-lightcap" },
        el("span", { class: `ndml-tag ${tag.startsWith("<Video") ? "vid" : "pic"}` }, tag),
        el("span", {}, item.name),
        el("span", { class: "ndml-lightdims" },
          dimsLabel(item.width, item.height)),
        el("button", { class: "ndml-btn", style: { marginLeft: "auto" },
          onclick: () => overlay.remove() }, "Close"))));
  const esc = (e) => {
    if (e.key === "Escape") { overlay.remove(); window.removeEventListener("keydown", esc); }
  };
  window.addEventListener("keydown", esc);
  overlay.classList.add("ndh3rl-root");
  document.body.append(overlay);
}

// The ratios ComfyUI's resolution selector offers, so the badge speaks the
// same vocabulary as the preset you'd pick to match a reference.
const ASPECTS = [
  [1, 1, "Square"], [2, 3, "Portrait Photo"], [3, 2, "Photo"],
  [3, 4, "Portrait Standard"], [4, 3, "Standard"],
  [9, 16, "Portrait Widescreen"], [16, 9, "Widescreen"],
  [9, 21, "Portrait Ultrawide"], [21, 9, "Ultrawide"],
];

/** Where object-fit:contain actually draws inside an element, in element
 *  coordinates. CSS can't express this (percentage max-heights need a
 *  definite parent, and aspect-ratio won't override a set dimension), so the
 *  overlay boxes are measured and positioned in script. */
function drawnBox(mediaEl, natW, natH) {
  const bw = mediaEl.clientWidth, bh = mediaEl.clientHeight;
  const nw = natW || mediaEl.naturalWidth || mediaEl.videoWidth;
  const nh = natH || mediaEl.naturalHeight || mediaEl.videoHeight;
  if (!bw || !bh || !nw || !nh) return null;
  const nat = nw / nh, box = bw / bh;
  const w = nat > box ? bw : bh * nat;
  const h = nat > box ? bw / nat : bh;
  return { x: (bw - w) / 2, y: (bh - h) / 2, w, h };
}

/** A quarter-turned image keeps its pre-rotation layout box, so constrain it
 *  to the tile's shorter side — after the turn it then fits either way. */
function fitTurned(img) {
  const place = () => {
    const p = img.parentElement;
    if (!p) return;
    const side = Math.min(p.clientWidth, p.clientHeight);
    if (!side) return;
    img.style.maxWidth = `${side}px`;
    img.style.maxHeight = `${side}px`;
  };
  place();
  img.addEventListener("load", place);
  if (typeof ResizeObserver === "function") {
    if (img._ndmlTurnRO) img._ndmlTurnRO.disconnect();
    const ro = new ResizeObserver(place);
    img._ndmlTurnRO = ro;
    ro.observe(img.parentElement || img);
  }
}

/** Keep an overlay box glued to the drawn media, now and on every resize. */
/** Where the picture is actually PAINTED, in hostEl's coordinate space.
 *
 *  drawnBox() above reads the LAYOUT box, which a CSS transform does not
 *  touch. That is right for the thumbnail path, where `.ndml-cropfit` carries
 *  the same transform as the image and the two share one frame. The editor
 *  rotates only the image, so its overlay has to be placed where the pixels
 *  land: getBoundingClientRect() does account for transforms.
 *
 *  It also positions against hostEl rather than the media element. drawnBox
 *  returns offsets measured inside the media box but the overlay is a child
 *  of the stage; those two agreed only while the media filled the stage.
 *  sizeMedia() gives a turned preview an explicit width and centres it, so
 *  they no longer do — the marquee landed in the letterbox beside the image.
 *
 *  natW/natH describe the DISPLAYED orientation. The rotate handler swaps
 *  item.width/height on every quarter turn, so passing those is already
 *  correct; naturalWidth/naturalHeight are upright and only stand in before
 *  the media has decoded. */
function paintedBox(mediaEl, natW, natH, hostEl) {
  const host = hostEl && hostEl.getBoundingClientRect();
  if (!host || !host.width) return null;
  const r = mediaEl.getBoundingClientRect();
  const bw = r.width, bh = r.height;
  const nw = natW || mediaEl.naturalWidth || mediaEl.videoWidth;
  const nh = natH || mediaEl.naturalHeight || mediaEl.videoHeight;
  if (!bw || !bh || !nw || !nh) return null;
  // object-fit:contain letterboxes inside the element when the element's
  // aspect and the media's disagree — the cap on the long edge can do that.
  const nat = nw / nh, box = bw / bh;
  const w = nat > box ? bw : bh * nat;
  const h = nat > box ? bw / nat : bh;
  return { x: r.left - host.left + (bw - w) / 2,
           y: r.top - host.top + (bh - h) / 2, w, h };
}

function fitToMedia(mediaEl, boxEl, natW, natH, hostEl) {
  const place = () => {
    const d = hostEl ? paintedBox(mediaEl, natW, natH, hostEl)
                     : drawnBox(mediaEl, natW, natH);
    if (!d) return;
    Object.assign(boxEl.style, {
      left: `${d.x}px`, top: `${d.y}px`,
      width: `${d.w}px`, height: `${d.h}px`,
    });
  };
  place();
  mediaEl.addEventListener("load", place);
  mediaEl.addEventListener("loadedmetadata", place);
  if (typeof ResizeObserver === "function") {
    // One observer per element, ever: render() runs often and an observer
    // left behind on each pass piles up until the browser stalls.
    if (mediaEl._ndmlFitRO) mediaEl._ndmlFitRO.disconnect();
    const ro = new ResizeObserver(place);
    mediaEl._ndmlFitRO = ro;
    ro.observe(mediaEl);
    return () => { ro.disconnect(); if (mediaEl._ndmlFitRO === ro) mediaEl._ndmlFitRO = null; };
  }
  return () => {};
}

/** Size actually sent after a crop, for badges and tooltips. */
function outSize(item) {
  let w = item.width, h = item.height;
  if (!w || !h) return [w, h];
  const turn = ((parseInt(item.rotate, 10) || 0) % 360 + 360) % 360;
  if (turn === 90 || turn === 270) { const t = w; w = h; h = t; }
  const c = item.crop;
  if (c) {
    w = Math.max(16, Math.round(w * (c.w ?? 1)));
    h = Math.max(16, Math.round(h * (c.h ?? 1)));
  }
  const cap = parseInt(item.resize, 10) || 0;
  if (cap > 0 && Math.max(w, h) > cap) {
    const k = cap / Math.max(w, h);
    w = Math.max(16, Math.round(w * k));
    h = Math.max(16, Math.round(h * k));
  }
  return [w, h];
}

/** Nearest standard ratio to w:h, with how far off it is. */
function nearestAspect(w, h) {
  const target = w / h;
  let best = ASPECTS[0], bestErr = Infinity;
  for (const a of ASPECTS) {
    const err = Math.abs(a[0] / a[1] - target) / target;
    if (err < bestErr) { bestErr = err; best = a; }
  }
  return { a: best[0], b: best[1], name: best[2], err: bestErr };
}

/** Ratio as a decimal, normalised to 1 on the short side: "2.35:1", "1:1.85". */
function decimalRatio(w, h) {
  return w >= h ? `${(w / h).toFixed(2)}:1` : `1:${(h / w).toFixed(2)}`;
}

/** "16:9", "\u224816:9" when close, or a plain decimal when no standard
 *  ratio is near enough to name honestly. */
function ratioLabel(w, h) {
  if (!w || !h) return "";
  const n = nearestAspect(w, h);
  if (n.err > 0.10) return decimalRatio(w, h);
  return `${n.err <= 0.005 ? "" : "\u2248"}${n.a}:${n.b}`;
}

/** "1290\u00d7720 \u00b7 16:9". */
function dimsLabel(w, h) {
  return w && h ? `${w}\u00d7${h} \u00b7 ${ratioLabel(w, h)}` : "";
}

/** Longer form for tooltips: names the preset and the exact ratio. */
function dimsTitle(name, w, h) {
  if (!w || !h) return name;
  const n = nearestAspect(w, h);
  if (n.err <= 0.005)
    return `${name}\n${w}\u00d7${h} \u2014 ${n.a}:${n.b} (${n.name})`;
  return `${name}\n${w}\u00d7${h} \u2014 ${decimalRatio(w, h)}, ` +
    `closest preset ${n.a}:${n.b} (${n.name}, ${(n.err * 100).toFixed(1)}% off)`;
}

/* --------------------------------------------------------- audio player */

export function miniPlayer(url) {
  const fill = el("i");
  const bar = el("div", { class: "ndml-bar" }, fill);
  const time = el("span", { class: "ndml-time" }, "0:00");
  const btn = el("button", { class: "ndml-play", title: "Play" }, "\u25b6");
  let audio = null;

  const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
  const ensure = () => {
    if (audio) return audio;
    audio = new Audio(url);
    audio.addEventListener("timeupdate", () => {
      if (audio.duration) {
        fill.style.width = `${(audio.currentTime / audio.duration) * 100}%`;
        time.textContent = fmt(audio.currentTime);
      }
    });
    audio.addEventListener("ended", () => { btn.textContent = "\u25b6"; });
    return audio;
  };
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const a = ensure();
    if (a.paused) { a.play().catch(() => {}); btn.textContent = "\u23f8"; }
    else { a.pause(); btn.textContent = "\u25b6"; }
  });
  bar.addEventListener("click", (e) => {
    e.stopPropagation();
    const a = ensure();
    const r = bar.getBoundingClientRect();
    if (a.duration) a.currentTime = ((e.clientX - r.left) / r.width) * a.duration;
  });
  return { btn, bar, time, stop: () => { if (audio) { audio.pause(); } } };
}

/* ------------------------------------------------------------- uploading */

let capsPromise = null;
function capabilities() {
  if (!capsPromise) {
    capsPromise = api.fetchApi("/nd_h3rl/capabilities")
      .then((r) => r.json())
      .catch(() => ({ video: true, av: false }));
  }
  return capsPromise;
}

/* Every state-changing route wants the session token the server minted at
   startup, sent as a header. Fetch it once from the same origin and reuse
   it; a page on another origin cannot read that GET, which is the whole
   defence. If the server restarts while this page stays open the token
   goes stale and the first POST comes back 403 — refetch and retry once. */
const TOKEN_HEADER = "X-NDH3RL-Token";
let tokenPromise = null;
function sessionToken(fresh = false) {
  if (fresh || !tokenPromise) {
    tokenPromise = api.fetchApi("/nd_h3rl/token")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`token ${r.status}`))))
      .then((j) => j.token || Promise.reject(new Error("no token in response")))
      .catch((err) => { tokenPromise = null; throw err; });
  }
  return tokenPromise;
}

/** POST to one of this pack's routes with the session token attached.
 *  `init` is the usual fetch init minus `method`. */
export async function postApi(path, init = {}) {
  const send = async (token) => api.fetchApi(path, {
    ...init, method: "POST",
    headers: { ...(init.headers || {}), [TOKEN_HEADER]: token },
  });
  let resp = await send(await sessionToken());
  if (resp.status === 403) {
    const data = await resp.clone().json().catch(() => ({}));
    if (data.token_required) resp = await send(await sessionToken(true));
  }
  if (resp.status === 403) {
    // Refused again with a token fetched a moment ago: the header isn't getting
    // through, or the request reached another server. Say what to look at
    // instead of "missing or stale session token", which reads like a step
    // the user skipped. The ComfyUI console has a line saying which it was.
    const data = await resp.clone().json().catch(() => ({}));
    if (data.token_required) {
      console.warn(`[ND H3] ${path} refused the session token twice; see the ComfyUI console ` +
        `for whether the ${TOKEN_HEADER} header arrived.`);
      return new Response(JSON.stringify({ ...data, error: TOKEN_REFUSED }),
        { status: 403, headers: { "Content-Type": "application/json" } });
    }
  }
  return resp;
}
const TOKEN_REFUSED = "ComfyUI refused this pack's session token even after fetching a fresh one. " +
  "If you are using ComfyUI inside another front-end (SwarmUI's Comfy tab, for one), behind a proxy, " +
  `tunnel or login page, or another custom node changes requests, the ${TOKEN_HEADER} header may be ` +
  "removed on the way — open ComfyUI's own page directly and try again. The ComfyUI console says which.";

async function presetApi(path, body) {
  const resp = body
    ? await postApi("/nd_h3rl/presets" + path, {
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json" } })
    : await api.fetchApi("/nd_h3rl/presets" + path);
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || `request failed (${resp.status})`);
  return data;
}

/** Files pasted from the clipboard, for a loader or the RefMod library to
 *  take as a drop: none while you type in a field or the trim and crop
 *  editor is open. A screenshot arrives as "image.png"; it's named for the
 *  time instead, so several don't all read the same. */
export function pastedFiles(e) {
  if (e.target?.isContentEditable || e.target?.closest?.("input, textarea, select")) return [];
  if (document.querySelector(".ndml-tmover")) return [];
  const files = [...(e.clipboardData?.files || [])];
  const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, "-");
  return files.map((f, i) => (/^image\.\w+$/i.test(f.name)
    ? new File([f], `pasted ${stamp}${files.length > 1 ? `-${i + 1}` : ""}.${f.name.split(".").pop()}`, { type: f.type })
    : f));
}

async function uploadFile(file) {
  const body = new FormData();
  body.append("file", file, file.name);
  const resp = await postApi("/nd_h3rl/upload", { body });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || `upload failed (${resp.status})`);
  return data;
}

/** Give an item a stable id.
 *
 *  Items are re-parsed from JSON whenever a panel syncs, which creates fresh
 *  objects. Anything that identified an item by object identity — a tile's
 *  click handler, say — then silently stopped matching, so Remove appeared to
 *  do nothing or hit the wrong tile. An id survives the round trip. */
let uidSeq = 0;
function withUid(item) {
  if (item && !item.uid) item.uid = `m${Date.now().toString(36)}${uidSeq++}`;
  return item;
}


/* ------------------------------------------------ ND H3: state & layout */

export function defaultBlocks() {
  let pref = "Pictures + Video + Audio";
  try { pref = app?.extensionManager?.setting?.get?.("NDH3RL.Layout.Blocks") || pref; } catch (e) { /* default */ }
  return blocksFromSetting(pref);
}

function kindOfFile(f) {
  const t = String(f?.type || "");
  if (t.startsWith("image/")) return "picture";
  if (t.startsWith("video/")) return "video";
  if (t.startsWith("audio/")) return "audio";
  return null;
}

/** Arrange the visible blocks (plan, "Media Loader: раскладка"). */
export function layoutBlocks(panel, boxes) {
  const L = panel.layout();
  const b = L.blocks;
  const vis = BLOCKS.filter((k) => b[k]);
  const wrap = el("div", { class: "ndml-cols ndml-layout", dataset: { blocks: vis.join("+") } });
  const divider = (onDrag, vertical = true) => {
    const d = el("div", { class: "ndml-divider " + (vertical ? "v" : "h"), title: "Drag to resize" });
    d.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      const host = d.parentElement.getBoundingClientRect();
      d.setPointerCapture?.(e.pointerId);
      const mv = (ev) => {
        const r = vertical ? (ev.clientX - host.left) / host.width : (ev.clientY - host.top) / host.height;
        onDrag(clampRatio(r, 0.5), false);
        d.parentElement.style.setProperty(vertical ? "--ndml-split" : "--ndml-split-va", String(clampRatio(r, 0.5)));
      };
      const up = (ev) => { d.removeEventListener("pointermove", mv); d.removeEventListener("pointerup", up);
        const r = vertical ? (ev.clientX - host.left) / host.width : (ev.clientY - host.top) / host.height;
        onDrag(clampRatio(r, 0.5), true); };
      d.addEventListener("pointermove", mv);
      d.addEventListener("pointerup", up);
    });
    return d;
  };
  const right = (stackVertical) => {
    const kids = [];
    if (b.video) kids.push(boxes.video);
    if (b.video && b.audio) kids.push(divider((r, c) => panel.setLayout({ split_va: r }, c), !stackVertical));
    if (b.audio) kids.push(boxes.audio);
    const g = el("div", { class: "ndml-right " + (stackVertical ? "stack" : "row") }, kids);
    g.style.setProperty("--ndml-split-va", String(L.split_va));
    return g;
  };
  const r = panel.root?.getBoundingClientRect?.() || { width: 0, height: 0 };
  const how = arrangement(b, r.width, r.height);
  wrap.dataset.arrangement = how.name;
  if (how.columns) {
    wrap.classList.add("two");
    wrap.style.setProperty("--ndml-split", String(L.split));
    wrap.append(boxes.pictures, divider((x, c) => panel.setLayout({ split: x }, c), true), right(true));
  } else if (how.name === "pictures") {
    wrap.classList.add("one");
    wrap.append(boxes.pictures);
  } else {
    wrap.classList.add("one");
    wrap.append(right(how.stack));
  }
  return wrap;
}

/** The loader's settings window: which blocks show, their split ratios. */
export function openLoaderSettings(panel, opts = {}) {
  const L = panel.layout();
  const body = el("div", { class: "ndml-settings" });
  /** A size as a slider plus a typed percentage (15-85 %), kept in step. */
  const sizeRow = (label, key, value) => {
    const pct = (v) => String(Math.round(v * 100));
    const num = el("input", { type: "number", class: "ndml-setnum", min: "15", max: "85", step: "1", value: pct(value),
      "aria-label": `${label} (%)`,
      onchange: (e) => {
        const v = clampRatio(Number(e.target.value) / 100, value);
        e.target.value = pct(v); range.value = String(v); panel.setLayout({ [key]: v });
      },
      onkeydown: (e) => { e.stopPropagation(); if (e.key === "Enter") e.target.blur(); } });
    const range = el("input", { type: "range", min: "0.15", max: "0.85", step: "0.01", value: String(value),
      oninput: (e) => { num.value = pct(+e.target.value); panel.setLayout({ [key]: +e.target.value }); } });
    return el("label", { class: "ndml-setrow" }, el("span", { class: "ndml-setlbl" }, label), range, num, el("span", {}, "%"));
  };
  const draw = () => {
    const cur = panel.layout();
    const count = BLOCKS.filter((k) => cur.blocks[k]).length;
    body.replaceChildren(
      el("div", { class: "ndml-sec" }, "visible blocks"),
      ...BLOCKS.map((k) => {
        const last = cur.blocks[k] && count === 1;
        const hidden = panel.items.filter((i) => isOn(i) && panel.blockOf(i) === k).length;
        return el("label", { class: "ndml-setrow", title: last ? "At least one block stays visible" : "" },
          el("input", { type: "checkbox", checked: !!cur.blocks[k], disabled: last,
            onchange: (e) => { panel.setLayout({ blocks: { [k]: e.target.checked } }); draw(); } }),
          ` ${tr(k)}`, !cur.blocks[k] && hidden ? el("span", { class: "ndml-hidden" }, tr("hidden", { n: hidden })) : null);
      }),
      el("div", { class: "ndml-sec" }, "sizes"),
      sizeRow("Pictures width", "split", cur.split),
      sizeRow("Video height", "split_va", cur.split_va),
      el("div", { class: "ndml-setnote" }, "Items in a hidden block stay in the loader but are not sent; the header shows \u00abhidden: N\u00bb."));
  };
  draw();
  void L;
  return openModal({ title: "Media Loader \u2014 " + tr("settings"), key: "settings", content: body,
    host: opts.host, vars: opts.vars, scale: opts.scale, width: 380 });
}

export const LAYOUT_CSS = `
.ndml-layout.two{display:grid;grid-template-columns:calc(var(--ndml-split,.5) * 100%) 6px 1fr;gap:0}
.ndml-layout.one{display:flex}
/* One block left (or one column of them): it takes all the free space instead of shrinking to its content. */
.ndml-layout.one>*{flex:1 1 0;min-width:0;min-height:0}
.ndml-right.row>*:not(.ndml-divider){flex:1 1 0;min-width:0}
.ndml-right.stack>.ndml-block:only-child,.ndml-right.stack>.ndml-block:last-child{flex:1 1 0}
.ndml-layout>.ndml-block,.ndml-layout>.ndml-right{min-width:0}
.ndml-right{display:flex;min-width:0;min-height:0;flex:1}
.ndml-right.stack{flex-direction:column}
.ndml-right.stack>.ndml-block:first-child{flex:0 0 calc(var(--ndml-split-va,.6) * 100%)}
.ndml-right.row>.ndml-block{flex:1}
.ndml-right>.ndml-block{min-height:0;overflow:auto}
.ndml-divider{background:transparent;flex:0 0 6px}
.ndml-divider.v{cursor:col-resize}
.ndml-divider.h{cursor:row-resize;height:6px}
.ndml-divider:hover{background:rgba(127,127,127,.25)}
.ndml-hidden{display:inline-block;margin-left:6px;padding:0 6px;border-radius:8px;font-size:10px;cursor:pointer;
 background:rgba(65,136,228,.18);color:#4188e4;border:1px solid rgba(65,136,228,.45)}
.ndml-settings .ndml-setrow{display:flex;align-items:center;gap:6px;margin:4px 0}
.ndml-settings .ndml-setlbl{flex:0 0 7.5em}
.ndml-settings input[type=range]{flex:1 1 auto;min-width:60px}
.ndml-settings .ndml-setnum{width:4.2em;background:var(--rl-field-bg);color:var(--rl-text);border:1px solid var(--rl-field-border);border-radius:var(--rl-rs);padding:1px 4px}
.ndml-setnote{margin-top:8px;opacity:.75;font-size:11px}
`;

/** The picture tile's settings button: a gear drawn in currentColor (a font gear
 *  can turn into a colour emoji on Windows). */
const GEAR_SVG = '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true" fill="currentColor">' +
  '<path d="M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6a.5.5 0 0 0 .1-.6l-2-3.5a.5.5 0 0 0-.6-.2l-2.5 1a7.4 7.4 0 0 0-1.7-1l-.4-2.6a.5.5 0 0 0-.5-.4h-4a.5.5 0 0 0-.5.4l-.4 2.6a7.4 7.4 0 0 0-1.7 1l-2.5-1a.5.5 0 0 0-.6.2l-2 3.5a.5.5 0 0 0 .1.6L4.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6a.5.5 0 0 0-.1.6l2 3.5c.1.2.4.3.6.2l2.5-1c.5.4 1.1.7 1.7 1l.4 2.6c0 .2.3.4.5.4h4c.2 0 .5-.2.5-.4l.4-2.6c.6-.3 1.2-.6 1.7-1l2.5 1c.2.1.5 0 .6-.2l2-3.5a.5.5 0 0 0-.1-.6L19.4 13zM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z"/></svg>';
export function gearIcon() {
  const s = document.createElement("span");
  s.className = "ndml-gear";
  s.innerHTML = GEAR_SVG;
  return s;
}

/* --------------------------------------------------------------- panel */

export class LoaderPanel {
  /** @param opts.store - { read(), write(items) }. Given one, the panel
   *  reads and writes THAT instead of the node's media_state widget, and
   *  stays out of the node's panel registry so Live commits never reach it
   *  and its own commits never reach Live. The panel itself stays
   *  single-buffered — only its target moves. */
  constructor(node, opts = {}) {
    this.node = node;
    this.store = opts.store || null;
    this.storeLabel = opts.storeLabel || "";
    if (!this.store) (node._ndmlPanels = node._ndmlPanels || []).push(this);
    this.items = this.read();
    this.busy = 0;
    this.presets = [];
    this.presetName = "";
    this.presetPrompt = null;   // "save" | "delete" while confirming inline
    this.unloadPrompt = false;  // confirming "unload all media"
    this.trimOpen = null;       // item whose trim editor is expanded
    this.msg = "";
    this.msgErr = false;
    this.players = [];
    injectCSS();

    this.root = el("div", { class: "ndml-panel ndh3rl-root" });
    this.root.addEventListener("mousedown", (e) => {
      if (!e.target.closest(".ndml-scalewrap")) this.closeScaleMenu();
      if (!e.target.closest(".ndml-prefwrap")) this.closePrefMenu();
      if (!e.target.closest(".ndml-presetwrap")) this.closePresetMenu();
    });
    // Dragging a slider must not be treated as a click elsewhere.
    this.root.addEventListener("click", (e) => {
      if (e.target.closest(".ndml-scalemenu")) e.stopPropagation();
    });
    this.picker = el("input", {
      type: "file", multiple: true, style: { display: "none" },
      accept: "image/*,video/*,audio/*",
      onchange: (e) => { this.add([...e.target.files]); e.target.value = ""; },
    });
    this.root.append(this.picker);

    this.root.addEventListener("dragover", (e) => {
      if (!e.dataTransfer?.types?.includes("Files")) return;
      e.preventDefault(); e.stopPropagation();
      this.root.classList.add("drop");
    });
    this.root.addEventListener("dragleave", (e) => {
      if (e.target === this.root) this.root.classList.remove("drop");
    });
    this.root.addEventListener("drop", (e) => {
      if (!e.dataTransfer?.files?.length) return;
      e.preventDefault(); e.stopPropagation();
      this.root.classList.remove("drop");
      this.add([...e.dataTransfer.files]);
    });

    this.render();
    this.refreshPresets();
  }

  /** presetName survives every edit short of Unload, so it will happily
   *  claim "beach set" for media that stopped matching it an hour ago.
   *  Ask the server what the media actually is and mark it if it drifted. */
  async checkPresetMatch() {
    if (this.store) return;              // draft sets aren't named presets
    try {
      const res = await presetApi("/match", { items: this.items });
      const drifted = !!this.presetName && res.name !== this.presetName;
      if (drifted !== this.presetDrifted) {
        this.presetDrifted = drifted;
        this.render();
      }
    } catch (e) { /* labelling is cosmetic; never break the panel for it */ }
  }

  async refreshPresets() {
    try {
      const data = await presetApi("");
      // The route used to return bare strings; it now returns objects with
      // a category. Normalise both so a stale cached client can't blank the
      // picker.
      this.presets = (data.presets || []).map((p) =>
        typeof p === "string" ? { name: p, category: "" } : p);
      this.presetCats = data.categories || [];
      this.render();
    } catch (e) { /* routes unavailable; the row stays empty */ }
  }

  presetNames() { return this.presets.map((p) => p.name); }

  async savePreset(name, category) {
    if (!this.items.length) {
      this.say("Nothing loaded to save.", true); this.render(); return;
    }
    if (!name) { this.say("Give the preset a name.", true); this.render(); return; }
    try {
      const body = { name, items: this.items };
      // Undefined means "leave whatever it had"; "" means uncategorised.
      if (category !== undefined) body.category = category;
      const res = await presetApi("/save", body);
      this.presetName = res.name;
      this.presetDrifted = false;
      this.presetPrompt = null;
      this.say(`Saved "${res.name}" (${res.count} item${res.count === 1 ? "" : "s"}).`);
      await this.refreshPresets();
    } catch (err) {
      this.say(`Save failed: ${err.message}`, true);
      this.render();
    }
  }

  async loadPreset(name) {
    if (!name) return;
    try {
      const res = await presetApi("/load", { name });
      this.items = res.items || [];
      this.presetName = res.name;
      this.presetDrifted = false;
      if (res.missing?.length) {
        this.say(`Loaded "${res.name}" — ${res.missing.length} file(s) no longer ` +
          `on disk and were skipped: ${res.missing.join(", ")}`, true);
      } else {
        this.say(`Loaded "${res.name}".`);
      }
      this.commit();
    } catch (err) {
      this.say(`Load failed: ${err.message}`, true);
      this.render();
    }
  }

  async deletePreset() {
    try {
      const res = await presetApi("/delete", { name: this.presetName });
      this.say(`Deleted "${res.deleted}".`);
      this.presetName = "";
      this.presetPrompt = null;
      await this.refreshPresets();
    } catch (err) {
      this.say(`Delete failed: ${err.message}`, true);
      this.render();
    }
  }

  widget() { return this.node.widgets?.find((w) => w.name === "media_state"); }

  /** node.properties.rl_layout = {blocks: {pictures, video, audio}, split, split_va} */
  layout() {
    const p = (this.node.properties ||= {});
    if (!p.rl_layout) p.rl_layout = { blocks: defaultBlocks(), split: 0.5, split_va: 0.6 };   // fixed at creation
    const cur = p.rl_layout;
    const b = { ...defaultBlocks(), ...(cur.blocks || {}) };
    if (!b.pictures && !b.video && !b.audio) b.pictures = true;
    return { blocks: b, split: clampRatio(cur.split, 0.5), split_va: clampRatio(cur.split_va, 0.6) };
  }

  setLayout(patch, commit = true) {
    const cur = this.layout();
    const next = { ...cur, ...patch, blocks: { ...cur.blocks, ...(patch.blocks || {}) } };
    if (!next.blocks.pictures && !next.blocks.video && !next.blocks.audio) return false;   // never none
    (this.node.properties ||= {}).rl_layout = next;
    if (commit) this.commit();
    return true;
  }

  blockOf(item) { return { picture: "pictures", video: "video", audio: "audio" }[item?.kind]; }

  /** Is this item's block shown? (A standalone soundtrack also needs Audio.) */
  shown(item) {
    const b = this.layout().blocks;
    return !!b[this.blockOf(item)];
  }

  hiddenItems() {
    const b = this.layout().blocks;
    return this.items.filter((i) => isOn(i) && this.blockOf(i) && !b[this.blockOf(i)]);
  }

  hiddenBadge() {
    const hid = this.hiddenItems();
    if (!hid.length) return null;
    return el("span", { class: "ndml-hidden", title: tr("hiddenTip", { n: hid.length }) + "\n" +
      hid.map((i) => `\u2022 ${i.name}`).join("\n"), onclick: (e) => { e.stopPropagation(); openLoaderSettings(this); } },
      tr("hidden", { n: hid.length }));
  }

  read() {
    return this.readOrNull() || [];
  }

  /** Parse the widget, or null when it can't be trusted.
   *
   *  The difference matters: an absent widget (workflow still loading, node
   *  detached while switching tabs) is NOT an empty library. Treating it as
   *  one wiped whatever was loaded and left the panel dead until the node was
   *  recreated. */
  readOrNull() {
    if (this.store) {
      const v = this.store.read();
      return Array.isArray(v) ? v.map(withUid) : null;
    }
    const w = this.widget();
    if (!w || typeof w.value !== "string") return null;
    // An empty value is "not deserialised yet", not "no media": the widget
    // exists before the workflow's saved value lands on it.
    const raw = w.value.trim();
    if (!raw) return null;
    const parsed = parseMediaState(raw);
    if (!parsed) return null;
    if (parsed.blocks) this.setLayout({ blocks: parsed.blocks }, false);
    return parsed.items.map(withUid);
  }

  commit() {
    // Re-entrancy guard: render() builds tiles whose handlers can call back
    // into commit() (an <img> learning its size, say). Without this the pair
    // can bounce indefinitely and lock the browser up.
    if (this._committing) { this._commitAgain = true; return; }
    this._committing = true;
    try {
      this.items.forEach(withUid);
      if (this.store) {
        // No fanout: this panel isn't in the node's registry, and the node's
        // own media must not move because a draft was edited.
        this.store.write(this.items);
        this.render();
        return;
      }
      clearTimeout(this._matchTimer);
      this._matchTimer = setTimeout(() => this.checkPresetMatch(), 400);
      const w = this.widget();
      if (!w) {
        // Nothing to write through yet. Keep what's in memory and just draw.
        this.render();
        return;
      }
      w.value = serializeMediaState(this.items, this.layout().blocks);
      window.dispatchEvent(new Event("ndh3rl-media-changed"));
      this.node.ndApi?.notify?.("state");     // RefMod stacks number after these media
      try { this.node.setDirtyCanvas?.(true, true); }
      catch (e) { /* Vue redraws itself */ }

      // Re-read into every panel so they all hold the same generation of
      // objects — but only when the read actually succeeded.
      const panels = (this.node._ndmlPanels || []).includes(this)
        ? this.node._ndmlPanels
        : [...(this.node._ndmlPanels || []), this];
      panels.forEach((p) => {
        const fresh = p.readOrNull();
        if (fresh) p.items = fresh;
        p.render();
      });
    } finally {
      this._committing = false;
    }
    // One deferred pass only. If a handler keeps asking, stop rather than
    // trading commits with it forever.
    if (this._commitAgain) {
      this._commitAgain = false;
      if (!this._commitDeferred) {
        this._commitDeferred = true;
        try { this.commit(); } finally { this._commitDeferred = false; }
      }
    }
  }

  count(kind) { return this.items.filter((i) => i.kind === kind).length; }

  /** Text scale (the node size is the node's own: drag its corner). Set, then Apply. */
  scaleControl() {
    const prefs = this.scalePrefs || (this.scalePrefs = loadScalePrefs());
    const pending = { node: prefs.node, text: prefs.text };
    const pct = (v) => `${Math.round(v * 100)}%`;
    const inputs = {};
    const outs = {};

    const dirty = () => applyBtn.classList.toggle("primary", pending.text !== prefs.text);

    const maxFor = (key) => key === "text" ? TEXT_SCALE_MAX : SCALE_MAX;

    const slider = (key, label) => {
      // The number is typeable: a slider alone can't hit an exact value.
      const out = el("input", { type: "number", class: "ndml-scaleval",
        min: String(Math.round(SCALE_MIN * 100)),
        max: String(Math.round(maxFor(key) * 100)), step: "5",
        value: String(Math.round(pending[key] * 100)),
        onchange: (e) => {
          pending[key] = clampScale(Number(e.target.value) / 100, maxFor(key));
          const shown = Math.round(pending[key] * 100);
          e.target.value = String(shown);      // snap back if out of range
          input.value = String(shown);
          dirty();
        },
        onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); } });
      const input = el("input", { type: "range", class: "ndml-scalerange",
        min: String(Math.round(SCALE_MIN * 100)),
        max: String(Math.round(maxFor(key) * 100)), step: "5",
        value: String(Math.round(pending[key] * 100)),
        oninput: (e) => {
          pending[key] = clampScale(Number(e.target.value) / 100, maxFor(key));
          out.value = String(Math.round(pending[key] * 100));
          dirty();
        } });
      inputs[key] = input;
      outs[key] = out;
      return el("label", { class: "ndml-scalerow" },
        el("span", { class: "ndml-scalelabel" }, label), input, out,
        el("span", { class: "ndml-scalepct" }, "%"));
    };

    const commit = (n, t) => {
      void n;
      prefs.text = t; pending.text = t;
      inputs.text.value = String(Math.round(t * 100));
      outs.text.value = String(Math.round(t * 100));
      saveScalePrefs(prefs);
      applyTextScale(this, t);
      applyBtn.classList.remove("primary");
    };

    const applyBtn = el("button", { class: "ndml-btn ndml-sm",
      onclick: (e) => { e.stopPropagation(); commit(pending.node, pending.text); } },
      "Apply");

    const menu = el("div", { class: "ndml-scalemenu" },
      slider("text", "Text size"),
      el("div", { class: "ndml-scalefoot" },
        el("span", {}, "The panel fills the node: drag the node's corner to resize it"),
        el("button", { class: "ndml-btn ndml-sm",
          onclick: (e) => { e.stopPropagation(); commit(1, 1); } }, "Reset"),
        applyBtn));

    const btn = el("button", { class: "ndml-btn ndml-sm",
      title: "Text size",
      onclick: (e) => {
        e.stopPropagation();
        const open = menu.classList.toggle("on");
        btn.classList.toggle("on", open);
      } }, "\u2921 Size");
    this._scaleMenu = menu;
    this._scaleBtn = btn;
    return el("span", { class: "ndml-scalewrap" }, btn, menu);
  }

  /** ⚙ opens the loader's settings: block visibility, split ratios. */
  prefsControl() {
    return el("button", { class: "ndml-btn ndml-sm", title: "Media Loader settings: visible blocks and their sizes",
      onclick: (e) => { e.stopPropagation(); openLoaderSettings(this); } }, "\u2699");
  }

  closePrefMenu() {
    this._prefMenu?.classList.remove("on");
    this._prefBtn?.classList.remove("on");
  }

  closeScaleMenu() {
    this._scaleMenu?.classList.remove("on");
    this._scaleBtn?.classList.remove("on");
  }

  /** Preset picker the pack owns. This was a native <select>, and it was the
   *  only one in the pack living inside the canvas DOM widget — the frontend
   *  repositions that element on every canvas draw, and any touch collapses
   *  an open native picker, which read as "the dropdown flashes and closes".
   *  A popover we own can only be closed by us. */
  presetPicker() {
    const list = el("div", { class: "ndml-presetlist" });
    // Same bar the prompt library uses: a text search, a category select,
    // and a pencil to rename or clear the selected category. Mirroring it
    // rather than inventing a second idiom for the same job.
    const filter = el("input", { type: "text", class: "ndml-presetfilter",
      placeholder: "Search presets",
      onmousedown: (e) => e.stopPropagation(),
      onclick: (e) => e.stopPropagation(),
      onkeydown: (e) => {
        if (e.key === "Escape") { this.closePresetMenu(); e.stopPropagation(); }
        e.stopPropagation();      // typing must not reach the modal's keys
      },
      oninput: () => paint() });

    const catSel = el("select", { class: "ndml-presetcatfilter",
      title: "Show one category",
      onmousedown: (e) => e.stopPropagation(),
      onclick: (e) => e.stopPropagation(),
      onchange: () => { this._catFilter = catSel.value; this._catRename = false;
        paint(); } });

    const catBtn = el("button", { class: "ndml-btn ndml-sm ndml-presetcatedit",
      title: "Rename or clear the selected category",
      onmousedown: (e) => e.stopPropagation(),
      onclick: (e) => {
        e.stopPropagation();
        if (!this._catFilter) { this.say("Pick a category to manage first.", true); return; }
        this._catRename = !this._catRename;
        paint();
      } }, "\u270e");

    const bar = el("div", { class: "ndml-presetbar" }, filter, catSel, catBtn);
    const renameRow = el("div", { class: "ndml-presetrenamerow" });

    const paintCats = () => {
      const cats = this.presetCats || [];
      catSel.replaceChildren(
        el("option", { value: "" }, "All categories"),
        ...cats.map((c) => el("option", { value: c }, c)),
        el("option", { value: "\u0000none" }, "Uncategorised"));
      catSel.value = this._catFilter || "";
      catBtn.classList.toggle("on", !!this._catRename);
    };

    const paintRename = () => {
      if (!this._catRename || !this._catFilter
          || this._catFilter === "\u0000none") {
        renameRow.replaceChildren();
        return;
      }
      const input = el("input", { type: "text", class: "ndml-presetcatnew",
        value: this._catFilter,
        onmousedown: (e) => e.stopPropagation(),
        onclick: (e) => e.stopPropagation(),
        onkeydown: (e) => {
          e.stopPropagation();
          if (e.key === "Enter") go("");
          if (e.key === "Escape") { this._catRename = false; paint(); }
        } });
      const go = async (to) => {
        const from = this._catFilter;
        const target = to === "" ? input.value.trim() : to;
        if (to === "" && !target) return;
        try {
          await presetApi("/category", { from, to: target });
          this._catFilter = to === null ? "" : target;
          this._catRename = false;
          await this.refreshPresets();
          this._presetMenu?.classList.add("on");
          this._presetBtn?.classList.add("on");
        } catch (err) { this.say(`Couldn't update: ${err.message}`, true); }
      };
      renameRow.replaceChildren(input,
        el("button", { class: "ndml-btn ndml-sm",
          onmousedown: (e) => e.stopPropagation(),
          onclick: (e) => { e.stopPropagation(); go(""); } }, "Rename"),
        el("button", { class: "ndml-btn ndml-sm ndml-danger",
          title: "Remove this category from its presets; the presets stay",
          onmousedown: (e) => e.stopPropagation(),
          onclick: (e) => { e.stopPropagation();
            this._catFilter = ""; go(null); } }, "Clear"));
    };

    const paint = () => {
      // Normalise here too, not just in refreshPresets: anything that sets
      // this.presets directly would otherwise render nameless rows.
      this.presets = (this.presets || []).map((p) =>
        typeof p === "string" ? { name: p, category: "" } : p);
      paintCats();
      paintRename();
      const q = filter.value.trim().toLowerCase();
      const cf = this._catFilter || "";
      const hits = this.presets.filter((p) => {
        const cat = p.category || "";
        if (cf === "\u0000none" && cat) return false;
        if (cf && cf !== "\u0000none" && cat !== cf) return false;
        return !q || p.name.toLowerCase().includes(q)
                  || cat.toLowerCase().includes(q);
      });
      if (!hits.length) {
        list.replaceChildren(el("div", { class: "ndml-presetempty" },
          this.presets.length ? "Nothing matches that."
                              : "No presets saved \u2014 use Save."));
        return;
      }
      const groups = new Map();
      for (const p of hits) {
        const k = p.category || "";
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(p);
      }
      // Named categories first, alphabetically; uncategorised last, since
      // it's a leftover rather than a heading anyone chose.
      const keys = [...groups.keys()].filter(Boolean)
        .sort((a, b) => a.localeCompare(b));
      if (groups.has("")) keys.push("");
      const out = [];
      for (const k of keys) {
        // Headed even when it's the only group: hiding it meant the
        // grouping stayed invisible until after you'd filed something.
        out.push(el("div", { class: "ndml-presethead" }, k || "Uncategorised"));
        for (const p of groups.get(k)) {
          if (this._catEdit === p.name) { out.push(this.catEditor(p, paint)); continue; }
          out.push(el("div", {
            class: "ndml-presetitem" + (p.name === this.presetName ? " on" : ""),
            onmousedown: (e) => e.stopPropagation(),
            onclick: (e) => { e.stopPropagation(); this.loadPreset(p.name); } },
            el("span", { class: "ndml-presetitemname" }, p.name),
            p.counts ? el("span", { class: "ndml-presetitemn" },
              String((p.counts.picture || 0) + (p.counts.video || 0) +
                     (p.counts.audio || 0))) : null,
            // File an existing preset without loading and re-saving it.
            el("button", { class: "ndml-presetcatbtn",
              title: "Change this preset's category",
              onmousedown: (e) => e.stopPropagation(),
              onclick: (e) => {
                e.stopPropagation();
                this._catEdit = p.name;
                paint();
              } }, "\u270e")));
        }
      }
      list.replaceChildren(...out);
    };
    paint();

    const menu = el("div", { class: "ndml-presetmenu" }, bar, renameRow, list);
    const btn = el("button", { class: "ndml-presetbtn",
      title: "Load a saved reference set",
      onkeydown: (e) => {
        if (e.key === "Escape" && menu.classList.contains("on")) {
          this.closePresetMenu();
          e.stopPropagation();     // closing the menu must not close the modal
        }
      },
      onclick: (e) => {
        e.stopPropagation();
        const open = menu.classList.toggle("on");
        btn.classList.toggle("on", open);
      } },
      this.presetName
        ? this.presetName + (this.presetDrifted ? " (edited)" : "")
        : (this.presets.length ? "load preset\u2026" : "no presets saved"));
    this._presetMenu = menu;
    this._presetBtn = btn;
    return el("div", { class: "ndml-presetwrap" }, btn, menu);
  }

  /** Inline category editor for one preset row. Inline rather than a
   *  dialog, same as everywhere else in this pack. */
  catEditor(p, paint) {
    const known = [...(this.presetCats || [])];
    if (p.category && !known.includes(p.category)) known.unshift(p.category);
    const fresh = el("input", { type: "text", class: "ndml-presetcatnew",
      placeholder: "new category", style: { display: "none" },
      onmousedown: (e) => e.stopPropagation(),
      onclick: (e) => e.stopPropagation(),
      onkeydown: (e) => {
        e.stopPropagation();
        if (e.key === "Enter") commit();
        if (e.key === "Escape") { this._catEdit = null; paint(); }
      } });
    const sel = el("select", { class: "ndml-presetcat",
      onmousedown: (e) => e.stopPropagation(),
      onclick: (e) => e.stopPropagation(),
      onchange: () => {
        const isNew = sel.value === "\u0000new";
        fresh.style.display = isNew ? "" : "none";
        if (isNew) fresh.focus();
      } },
      el("option", { value: "" }, "no category"),
      known.map((c) => el("option", { value: c,
        selected: c === (p.category || "") }, c)),
      el("option", { value: "\u0000new" }, "(new category\u2026)"));
    sel.value = p.category || "";
    const commit = async () => {
      const value = sel.value === "\u0000new" ? fresh.value.trim() : sel.value;
      try {
        await presetApi("/meta", { name: p.name, category: value });
        this._catEdit = null;
        await this.refreshPresets();
        // refreshPresets re-renders the whole panel, which rebuilds the
        // picker closed — reopen it so filing several in a row is one flow.
        this._presetMenu?.classList.add("on");
        this._presetBtn?.classList.add("on");
      } catch (err) {
        this.say(`Couldn't set category: ${err.message}`, true);
        this._catEdit = null;
        paint();
      }
    };
    return el("div", { class: "ndml-presetitem editing",
      onmousedown: (e) => e.stopPropagation(),
      onclick: (e) => e.stopPropagation() },
      el("span", { class: "ndml-presetitemname" }, p.name),
      sel, fresh,
      el("button", { class: "ndml-btn ndml-sm", onclick: commit }, "Set"),
      el("button", { class: "ndml-btn ndml-sm",
        onclick: () => { this._catEdit = null; paint(); } }, "\u2715"));
  }

  closePresetMenu() {
    this._catEdit = null;
    this._presetMenu?.classList.remove("on");
    this._presetBtn?.classList.remove("on");
  }


  say(text, isError, action = null) {
    this.msg = text || "";
    this.msgErr = !!isError;
    this.msgAction = action;
  }

  async add(files) {
    const b = this.layout().blocks;
    const kinds = [...files].map((f) => kindOfFile(f));
    const blocked = kinds.filter((k) => k && !b[{ picture: "pictures", video: "video", audio: "audio" }[k]]);
    if (blocked.length) this.say(`${blocked.length} file(s) go to a hidden block and won't be sent until it is shown (\u2699).`, true);
    if (!files.length) return;
    this.say("");
    const caps = await capabilities();
    for (const file of files) {
      const ext = (file.name.split(".").pop() || "").toLowerCase();
      const guess = /^(png|jpe?g|webp|bmp|gif|tiff?)$/.test(ext) ? "picture"
        : /^(mp4|mov|mkv|webm|avi|m4v|mpe?g)$/.test(ext) ? "video"
        : /^(wav|mp3|flac|ogg|m4a|aac|opus)$/.test(ext) ? "audio" : null;
      if (!guess) { this.say(`${file.name}: unsupported file type.`, true); continue; }
      if (this.count(guess) >= MAX[guess]) {
        this.say(`All ${MAX[guess]} ${guess} slots are full — ${file.name} skipped.`, true);
        continue;
      }
      if (guess === "audio" && audioCount(this.items) >= MAX.audio) {
        this.say(`H3 takes ${MAX.audio} audio clips in total, and split video ` +
          `soundtracks count too — ${file.name} skipped.`, true);
        continue;
      }
      if (guess === "video" && !caps.video) {
        this.say("Videos need PyAV on the server.", true);
        continue;
      }
      this.busy += 1; this.render();
      try {
        const info = await uploadFile(file);
        // Don't spend an audio clip the budget can't cover — the soundtrack
        // stays available, just switched off until room is made.
        const budgetFull = audioCount(this.items) >= MAX.audio;
        const pairable = info.kind === "video" && info.has_audio;
        this.items.push({
          kind: info.kind,
          file: info.file,
          name: info.original || info.name,
          duration: info.duration ?? null,
          width: info.width ?? null,
          height: info.height ?? null,
          has_audio: !!info.has_audio,
          audio_mode: pairable && !budgetFull ? "paired" : "off",
        });
        if (pairable && budgetFull)
          this.say(`${info.original || info.name} loaded with its audio off — ` +
            `already using ${MAX.audio} audio clips.`, true);
      } catch (err) {
        this.say(`${file.name}: ${err.message}`, true);
      } finally {
        this.busy -= 1;
      }
    }
    this.commit();
  }

  trimBtn(item) {
    const still = item.kind === "picture";
    if (!still && !item.duration) return null;
    const trimmed = !!(item.trim && (item.trim.start || item.trim.end));
    const active = trimmed || item.crop || item.mirror || item.rotate;
    const what = [];
    if (item.crop) what.push("cropped");
    if (item.rotate) what.push(`${item.rotate}\u00b0`);
    if (item.resize) what.push(`max ${item.resize}px`);
    if (item.mirror) what.push("mirrored");
    if (trimmed) what.push(`${fmtSpan(item)} (${fmtDur(effDuration(item))} kept)`);
    return el("span", {
      class: "ndml-trimbtn" + (active ? " on" : ""),
      title: active ? `${what.join(", ")} \u2014 click to edit`
        : (still ? "Crop or mirror this picture"
                 : "Use only part of this clip"),
      onclick: (e) => {
        e.stopPropagation();
        new TrimModal(this, item);
      },
    }, still ? gearIcon() : "\u2702",
    // how long the clip is as it's sent: the kept span, or all of it
    still ? null : el("span", { class: "ndml-trimlen" }, fmtDur(effDuration(item))));
  }


  unloadAll() {
    const n = this.items.length;
    this.items = [];
    this.unloadPrompt = false;
    this.presetName = "";          // no longer showing a saved set
    this.say(`Unloaded ${n} item(s). Files remain in ComfyUI's input folder.`);
    this.commit();
  }

  toggle(item) {
    const it = this.live(item);
    it.enabled = it.enabled === false;
    this.commit();
  }

  powerBtn(item) {
    const on = isOn(item);
    return el("span", {
      class: "ndml-power" + (on ? " on" : ""),
      title: on ? "Switch off — kept here but not sent to the model"
        : "Switch on",
      onclick: (e) => { e.stopPropagation(); this.toggle(item); },
    }, on ? "\u25c9" : "\u25cb");
  }

  remove(item) {
    const uid = item?.uid;
    this.items = uid
      ? this.items.filter((i) => i.uid !== uid)
      : this.items.filter((i) => i !== item);
    this.commit();
  }

  /** Current object for an item, whichever generation the caller holds. */
  live(item) {
    if (!item) return null;
    return (item.uid && this.items.find((i) => i.uid === item.uid)) || item;
  }

  move(from, to) {
    if (to < 0 || to >= this.items.length || from === to) return;
    const [it] = this.items.splice(from, 1);
    this.items.splice(to, 0, it);
    this.commit();
  }

  reorderable(node, item) {
    node.draggable = true;
    node.addEventListener("dragstart", (e) => {
      e.stopPropagation();
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", String(this.items.indexOf(item)));
      node.classList.add("dragging");
    });
    node.addEventListener("dragend", () => node.classList.remove("dragging"));
    node.addEventListener("dragover", (e) => {
      if (e.dataTransfer.types.includes("Files")) return;
      e.preventDefault(); e.stopPropagation();
      node.classList.add("over");
    });
    node.addEventListener("dragleave", () => node.classList.remove("over"));
    node.addEventListener("drop", (e) => {
      if (e.dataTransfer.types.includes("Files")) return;
      e.preventDefault(); e.stopPropagation();
      node.classList.remove("over");
      const from = parseInt(e.dataTransfer.getData("text/plain"), 10);
      if (!isNaN(from)) this.move(from, this.items.indexOf(item));
    });
    return node;
  }

  /** An always-present empty slot: click to browse, drop to fill. */
  emptySlot(kind, index) {
    const slot = el("div", { class: "ndml-slot",
      title: `Empty ${kind} slot ${index} \u2014 click to browse or drop a file`,
      onclick: () => this.picker.click() },
      el("span", {}, `${kind} ${index}`));
    slot.addEventListener("dragover", (e) => {
      if (!e.dataTransfer?.types?.includes("Files")) return;
      e.preventDefault(); e.stopPropagation();
      slot.classList.add("hot");
    });
    slot.addEventListener("dragleave", () => slot.classList.remove("hot"));
    slot.addEventListener("drop", (e) => {
      if (!e.dataTransfer?.files?.length) return;
      e.preventDefault(); e.stopPropagation();
      slot.classList.remove("hot");
      this.root.classList.remove("drop");
      this.add([...e.dataTransfer.files]);
    });
    return slot;
  }

  /** The node was resized: the panel follows by CSS; re-render only when the
   *  block arrangement (side by side or stacked) has to change. */
  onNodeResize() {
    clearTimeout(this._resizeT);
    this._resizeT = setTimeout(() => {
      const wrap = this.root?.querySelector?.(".ndml-layout");
      if (!wrap) return;
      const r = this.root.getBoundingClientRect?.() || { width: 0, height: 0 };
      if (arrangement(this.layout().blocks, r.width, r.height).name !== wrap.dataset.arrangement) this.render();
    }, 120);
  }

  render() {
    try {
      this.drawPanel();
    } catch (err) {
      // A partial redraw looks like "the buttons stopped working", because
      // the old tiles stay on screen holding stale handlers.
      console.error("[ND H3 Media Loader] render failed:", err);
    }
  }

  drawPanel() {
    this.closeScaleMenu?.();
    this.closePresetMenu?.();
    this.players.forEach((p) => p.stop());
    this.players = [];
    (this.overlays || []).forEach((o) => o.detach());
    this.overlays = [];

    // ND H3: hidden blocks keep their items but send none, so they take no tags.
    const { tags, extra } = computeTags(this.items, this.layout().blocks);
    const total = fileCount(this.items);
    const pics = this.items.filter((i) => i.kind === "picture");
    const vids = this.items.filter((i) => i.kind === "video");
    const auds = this.items.filter((i) => i.kind === "audio");
    const kids = [this.picker];

    kids.push(el("div", { class: "ndml-top" },
      el("button", { class: "ndml-btn", onclick: () => this.picker.click() },
        "Load files\u2026"),
      el("span", { style: { fontSize: "10px", color: "#6b7484" },
        title: "Ctrl+V pastes pictures, clips and audio from the clipboard while this loader is selected or open" },
        this.busy ? `uploading ${this.busy}\u2026` : "or drop or paste files"),
      el("span", { class: "ndml-topspace" }),
      this.scaleControl(),

      this.items.length
        ? el("button", { class: "ndml-btn ndml-sm",
            title: "Remove every loaded reference from this node",
            onclick: () => { this.unloadPrompt = true; this.render(); } },
            "Unload media")
        : null,
      this.prefsControl(),
      this.hiddenBadge(),
      el("span", { class: "ndml-count" + (total > MAX.total ? " over" : "") },
        `${total} / ${MAX.total}`),
      el("span", { class: "ndml-count" + (audioCount(this.items) > MAX.audio ? " over" : ""),
        style: { marginLeft: "6px" },
        title: "Audio clips in play, including split video soundtracks" },
        `\u266a ${audioCount(this.items)}/${MAX.audio}`)));

    const select = this.presetPicker();
    if (this.unloadPrompt) {
      kids.push(el("div", { class: "ndml-presetrow" },
        el("span", { class: "ndml-presetwarn" },
          `Remove all ${this.items.length} item(s) from this node? ` +
          "The files stay in your ComfyUI input folder."),
        el("button", { class: "ndml-btn ndml-sm ndml-danger",
          onclick: () => this.unloadAll() }, "Unload"),
        el("button", { class: "ndml-btn ndml-sm",
          onclick: () => { this.unloadPrompt = false; this.render(); } },
          "Cancel")));
    }

    if (this.presetPrompt === "save") {
      const input = el("input", { type: "text", class: "ndml-presetname",
        placeholder: "Preset name",
        value: this.presetName ||
          `refs ${new Date().toISOString().slice(0, 10)}` });
      // Category: existing ones as a pick, so filing into one is a choice
      // rather than retyping it exactly; the same shape the prompt library
      // uses. A blank value leaves the preset uncategorised.
      const known = [...(this.presetCats || [])];
      const current = (this.presets.find((p) => p.name === this.presetName)
        || {}).category || "";
      if (current && !known.includes(current)) known.unshift(current);
      const catNew = el("input", { type: "text", class: "ndml-presetcatnew",
        placeholder: "new category", style: { display: "none" } });
      const cat = el("select", { class: "ndml-presetcat",
        onchange: () => {
          const isNew = cat.value === "\u0000new";
          catNew.style.display = isNew ? "" : "none";
          if (isNew) catNew.focus();
        } },
        el("option", { value: "" }, "no category"),
        known.map((c) => el("option", { value: c, selected: c === current }, c)),
        el("option", { value: "\u0000new" }, "(new category\u2026)"));
      cat.value = current;
      const categoryValue = () =>
        cat.value === "\u0000new" ? catNew.value.trim() : cat.value;
      const go = () => this.savePreset(input.value.trim(), categoryValue());
      const keys = (e) => {
        if (e.key === "Enter") go();
        if (e.key === "Escape") { this.presetPrompt = null; this.render(); }
      };
      input.addEventListener("keydown", keys);
      catNew.addEventListener("keydown", keys);
      setTimeout(() => { input.focus(); input.select(); }, 0);
      kids.push(el("div", { class: "ndml-presetrow" },
        el("span", { class: "ndml-presetlbl" }, "save as"), input, cat, catNew,
        el("button", { class: "ndml-btn ndml-sm", onclick: go }, "Save"),
        el("button", { class: "ndml-btn ndml-sm",
          onclick: () => { this.presetPrompt = null; this.render(); } }, "Cancel")));
    } else if (this.presetPrompt === "delete") {
      kids.push(el("div", { class: "ndml-presetrow" },
        el("span", { class: "ndml-presetwarn" },
          `Delete "${this.presetName}"? Your media files are not removed.`),
        el("button", { class: "ndml-btn ndml-sm ndml-danger",
          onclick: () => this.deletePreset() }, "Delete"),
        el("button", { class: "ndml-btn ndml-sm",
          onclick: () => { this.presetPrompt = null; this.render(); } }, "Cancel")));
    } else {
      kids.push(el("div", { class: "ndml-presetrow" },
        el("span", { class: "ndml-presetlbl" }, "preset"),
        select,
        el("button", { class: "ndml-btn ndml-sm", title: "Save the current set",
          onclick: () => { this.presetPrompt = "save"; this.render(); } }, "Save"),
        el("button", { class: "ndml-btn ndml-sm", title: "Delete the selected preset",
          onclick: () => {
            if (!this.presetName) { this.say("Pick a preset first.", true); }
            else this.presetPrompt = "delete";
            this.render();
          } }, "Delete")));
    }

    const audio = audioCount(this.items);
    const dur = durations(this.items);
    const problems = [];
    if (total > MAX.total)
      problems.push(`Over the ${MAX.total}-file limit — remove ${total - MAX.total}.`);
    if (audio > MAX.audio)
      problems.push(`${audio} audio clips in play (limit ${MAX.audio}); split ` +
        "soundtracks count. Switch one to off.");
    if (dur.video > CLIP.totalPerType)
      problems.push(`Reference video totals ${dur.video.toFixed(1)}s ` +
        `(limit ${CLIP.totalPerType}s).`);
    if (dur.audio > CLIP.totalPerType)
      problems.push(`Reference audio totals ${dur.audio.toFixed(1)}s ` +
        `(limit ${CLIP.totalPerType}s).`);
    const short = this.items.filter((i) => isOn(i) && i.kind !== "picture" &&
      i.duration && effDuration(i) < CLIP.min);
    if (short.length)
      problems.push(`${short.map((i) => i.name).join(", ")}: shorter than ` +
        `${CLIP.min}s. The model was trained on ${CLIP.min}\u2013${CLIP.max}s ` +
        "reference clips, so very short ones may be weakly followed or " +
        "ignored \u2014 pad with silence or use a longer take.");

    const act = !problems.length && this.msg && this.msgAction;
    kids.push(el("div", { class: "ndml-msg" + (this.msgErr || problems.length ? " err" : "") },
      problems.length ? problems[0] : this.msg,
      act ? el("button", { class: "ndml-msgact", onclick: (e) => { e.stopPropagation(); act.fn(); } }, act.label) : null));

    const blocks = this.layout().blocks;
    const picBox = el("div", { class: "ndml-col ndml-block", dataset: { block: "pictures" } });
    const vidBox = el("div", { class: "ndml-col ndml-block", dataset: { block: "video" } });
    const audBox = el("div", { class: "ndml-col ndml-block", dataset: { block: "audio" } });
    const left = picBox;
    kids.push(layoutBlocks(this, { pictures: picBox, video: vidBox, audio: audBox }));

    left.append(el("div", { class: "ndml-sec" }, "pictures",
      el("span", {}, `${pics.length}/${MAX.picture}`)));
    const picCells = [];
    pics.forEach((it) => {
      const tag = (tags.get(it) || "").slice(1, -1);
      picCells.push(this.reorderable(el("div",
        { class: "ndml-slot filled pic" + (isOn(it) ? "" : " off") },
        picturePreview(it, {
          onload: (img, badge) => {
            // Items from before dimensions were stored learn them here.
            if (!it.width && img.naturalWidth) {
              // Write to the item's LIVE incarnation: commits re-parse the
              // state, so `it` may be a dead object from a replaced render.
              const target = this.live(it);
              if (!target.width) {
                target.width = img.naturalWidth;
                target.height = img.naturalHeight;
              }
              const [nw, nh] = outSize(target);
              badge.textContent = dimsLabel(nw, nh);
              img.title = dimsTitle(target.name, target.width, target.height);
              // One commit per batch of loads, not one per image: a preset
              // full of dimension-less pictures used to fire a commit →
              // re-render → fresh onloads → commit… burst that collapsed
              // any open popover and churned the panel.
              if (this.items.includes(target)) {
                clearTimeout(this._dimsCommit);
                this._dimsCommit = setTimeout(() => this.commit(), 120);
              }
            }
          },
          onclick: () => lightbox(it, tags.get(it) || "") }),
        el("div", { class: "ndml-picbar" },
          this.powerBtn(it),
          el("span", { class: "ndml-tag pic" }, isOn(it) ? tag : "off"),
          this.trimBtn(it),
          el("span", { class: "ndml-drag", title: "Drag to reorder" }, "\u2630"),
          el("span", { class: "ndml-x", title: "Remove",
            onclick: () => this.remove(it) }, "\u2715"))), it));
    });
    for (let i = pics.length; i < MAX.picture; i++)
      picCells.push(this.emptySlot("picture", i + 1));
    left.append(el("div", { class: "ndml-pics" }, picCells));

    let right = vidBox;
    right.append(el("div", { class: "ndml-sec" }, "videos",
      el("button", { class: "ndml-helpbtn",
        title: "What do off / paired / alone do?",
        "aria-label": "Help: off / paired / alone",
        onclick: (e) => { e.stopPropagation(); splitHelp(e.currentTarget); } }, helpGlyph()),
      el("span", {}, `${vids.length}/${MAX.video}`)));
    const vidCells = [];
    vids.forEach((it) => {
      const mode = it.audio_mode || "off";
      const splitTag = extra.get(it);
      const editing = false;        // ND H3: no masked edit
      const { wrap, video, overlay } = clipPreview(it, {
        onmeta: (v) => {
          // Same healing as pictures: old presets stored videos without
          // dimensions or duration. Learn them from the element, once,
          // against the live item, with one debounced commit per batch.
          const target = this.live(it);
          if ((!target.width && v.videoWidth) ||
              (!target.duration && v.duration)) {
            if (!target.width && v.videoWidth) {
              target.width = v.videoWidth;
              target.height = v.videoHeight;
            }
            if (!target.duration && Number.isFinite(v.duration))
              target.duration = Math.round(v.duration * 100) / 100;
            if (this.items.includes(target)) {
              clearTimeout(this._dimsCommit);
              this._dimsCommit = setTimeout(() => this.commit(), 120);
            }
          }
        },
        onclick: () => lightbox(it, tags.get(it) || "") });
      if (overlay) {
        video.title += " Right-click the clip to hide it.";
        this.overlays.push(overlay);
      }
      const row = el("div", { class: "ndml-row" },
        editing
          ? el("span", { class: "ndml-editbadge", title: "This clip is being edited \u2014 click to change the mask",
              onclick: (e) => { e.stopPropagation(); new TrimModal(this, it, { mask: true }); } }, "\u25d0")
          : this.powerBtn(it),
        wrap,
        el("div", { class: "ndml-meta" },
          el("div", { class: "ndml-tag vid" + (editing ? " edit" : "") },
            isOn(it) ? (tags.get(it) || "").slice(1, -1) + (editing ? " \u00b7 editing" : "") : "off"),
          el("div", { class: "ndml-name", title: it.name }, it.name)));
      if (it.has_audio && isOn(it)) {
        row.append(el("div", { class: "ndml-segstack" },
          el("span", { class: "ndml-tag aud ndml-segtag" },
            mode === "off" ? "\u2014" : (splitTag || "").slice(1, -1)),
          el("span", { class: "ndml-seg" },
            ["off", "paired", "alone"].map((label) => {
              const m = label === "alone" ? "standalone" : label;
              const turningOn = m !== "off" && mode === "off";
              return el("button", { class: m === mode ? "on" : "",
                title: m === "paired"
                  ? "Soundtrack pairs with this video, labelled just before it"
                  : m === "standalone"
                    ? "Soundtrack becomes a separate reference, numbered after the videos"
                    : "Ignore this video's audio",
                onclick: () => {
                  if (turningOn && audioCount(this.items) >= MAX.audio) {
                    this.say(`Already using ${MAX.audio} audio clips \u2014 ` +
                      "switch another off first.", true);
                    this.render();
                    return;
                  }
                  it.audio_mode = m;
                  this.commit();
                } }, label);
            }))));
      }
      row.append(
        this.trimBtn(it),
        el("span", { class: "ndml-drag", title: "Drag to reorder" }, "\u2630"),
        el("span", { class: "ndml-x", title: "Remove",
          onclick: () => this.remove(it) }, "\u2715"));
      const vcell = el("div", { class: "ndml-slot filled vid" + (isOn(it) || editing ? "" : " off"),
        title: "Right-click for the clip editor",
        oncontextmenu: (e) => videoMenu(this, it, e) },
        row);
      vidCells.push(this.reorderable(vcell, it));
    });
    for (let i = vids.length; i < MAX.video; i++)
      vidCells.push(this.emptySlot("video", i + 1));
    right.append(el("div", { class: "ndml-vids" }, vidCells));
    right = audBox;

    right.append(el("div", { class: "ndml-sec" }, "standalone audio",
      el("span", {}, `${auds.length}/${MAX.audio}`)));
    const audCells = [];
    auds.forEach((it) => {
      const player = miniPlayer(viewURL(it.file));
      this.players.push(player);
      const arow = el("div", { class: "ndml-row" },
          this.powerBtn(it),
          player.btn,
          el("div", { class: "ndml-meta", style: { flex: "0 0 auto", maxWidth: "38%" } },
            el("div", { class: "ndml-tag aud" },
              isOn(it) ? (tags.get(it) || "").slice(1, -1) : "off"),
            el("div", { class: "ndml-name", title: it.name }, it.name)),
          player.bar, player.time,
          this.trimBtn(it),
          el("span", { class: "ndml-drag", title: "Drag to reorder" }, "\u2630"),
          el("span", { class: "ndml-x", title: "Remove",
            onclick: () => this.remove(it) }, "\u2715"));
      const acell = el("div",
        { class: "ndml-slot filled aud" + (isOn(it) ? "" : " off") },
        arow);
      audCells.push(this.reorderable(acell, it));
    });
    for (let i = auds.length; i < MAX.audio; i++)
      audCells.push(this.emptySlot("audio", i + 1));
    // 0.1.3 (D12.9): no spacer after the audio slots. It took a share of the block's height plus a 5px gap,
    // so the Audio column ended above the Pictures column.
    right.append(el("div", { class: "ndml-auds" }, audCells));

    const order = [];
    const sent = (i) => isOn(i) && this.shown(i);
    if (blocks.pictures) pics.filter(isOn).forEach((i) => order.push((tags.get(i) || "").slice(1, -1)));
    if (blocks.video) vids.filter(isOn).forEach((i) => {
      if (extra.has(i) && i.audio_mode === "paired")
        order.push(`[${(extra.get(i) || "").slice(1, -1)}]`);
      order.push((tags.get(i) || "").slice(1, -1));
    });
    this.items.filter(isOn).forEach((i) => {
      if (!blocks.audio) return;
      if (i.kind === "audio") order.push((tags.get(i) || "").slice(1, -1));
      else if (i.kind === "video" && i.audio_mode === "standalone" && extra.has(i))
        order.push(`[${(extra.get(i) || "").slice(1, -1)}]`);
    });
    kids.push(el("div", { class: "ndml-order" },
      el("b", {}, "tag order sent to the model"),
      el("div", {}, order.length ? order.join(" \u00b7 ") : "nothing loaded yet")));
    void sent;

    this.root.replaceChildren(...kids.filter(Boolean));
  }
}

/* --------------------------------------------------------- help popover */

const SPLIT_HELP = [
  ["off", "The video's audio is ignored — nothing is extracted and no tag is " +
    "created. Worth doing when the sound is irrelevant, since it also frees " +
    "one of your twelve reference slots."],
  ["paired", "Use paired when the sound genuinely belongs to that footage: " +
    "on-screen dialogue where lip sync matters, diegetic action sounds that " +
    "need to land on the same frames, or video-editing tasks where you're " +
    "keeping the original soundtrack. The temporal binding is the whole point."],
  ["alone", "Use alone when you want the audio as a reference rather than as " +
    "that clip's soundtrack \u2014 borrowing a speaker's voice timbre for a " +
    "different character, referencing a music style, or lifting ambience. Also " +
    "the right choice when you're not reusing the video's visuals in sync, " +
    "since a binding you don't want can pull the generation toward reproducing " +
    "that clip's timing."],
];

const SPLIT_WIRING = [
  ["paired", "video_audio_N", "ref_video_audio_0", "<Audio 1> then <Video 1>"],
  ["alone", "audio_N", "ref_audio_0", "<Video 1> first, audio numbered after all videos"],
];

function splitHelp(anchor) {
  const rows = SPLIT_HELP.map(([mode, body]) =>
    el("div", { class: "ndml-helprow" },
      el("span", { class: `ndml-helpmode ${mode}` }, mode),
      el("p", {}, body)));

  const wiring = SPLIT_WIRING.map(([mode, out, native, tags]) =>
    el("div", { class: "ndml-wirerow" },
      el("span", { class: `ndml-helpmode ${mode}` }, mode),
      el("code", {}, out), el("span", { class: "ndml-arrow" }, "\u2192"),
      el("code", {}, native),
      el("span", { class: "ndml-tags" }, tags)));

  // ndh3rl-root: the popup lives on <body>, outside the panel that defines the --rl-* colours;
  // without it its background resolved to nothing and the text sat on the node behind.
  const box = el("div", { class: "ndh3rl-root ndml-help" },
    el("div", { class: "ndml-helphead" }, "split audio",
      el("button", { title: "Close", onclick: () => close() }, "\u2715")),
    el("div", { class: "ndml-helpbody" },
      rows,
      el("div", { class: "ndml-helpsub" }, "where the track comes out"),
      wiring,
      el("p", { class: "ndml-helpnote" },
        "The extracted track always gets its own AUDIO output \u2014 ComfyUI has " +
        "no combined video-with-sound type, so the split is a wiring " +
        "requirement. The mode decides which group it joins, which sets the " +
        "native slot, the tag number, and whether the model binds it to that " +
        "video's frames. Either way it occupies a reference slot, so a video " +
        "with audio counts as two of your twelve.")));

  const r = anchor.getBoundingClientRect();
  box.style.left = `${Math.max(8, Math.min(r.left - 40, window.innerWidth - 380))}px`;
  box.style.top = `${Math.min(r.bottom + 6, window.innerHeight - 380)}px`;

  const away = (e) => { if (!box.contains(e.target) && e.target !== anchor) close(); };
  const esc = (e) => { if (e.key === "Escape") close(); };
  function close() {
    box.remove();
    document.removeEventListener("mousedown", away, true);
    window.removeEventListener("keydown", esc);
  }
  document.addEventListener("mousedown", away, true);
  window.addEventListener("keydown", esc);
  document.body.append(box);
}

/** Ctrl+V: pictures, clips and audio from the clipboard go into the one
 *  selected Media Loader, as if dropped. Anything else is ComfyUI's paste, and the RefMod library
 *  takes its own. */
export function pasteIntoLoader(e) {
  // the trim and crop editor is modal: nothing pasted over it may land on the canvas behind
  if (document.querySelector(".ndml-tmover")) { e.stopPropagation(); return; }
  if (document.querySelector(".ndmr-overlay")) return;
  const selected = Object.values(app.canvas?.selected_nodes || {}).filter((n) => n._ndmlPanel);
  const panel = selected.length === 1 ? selected[0]._ndmlPanel : null;
  if (!panel) return;
  const files = pastedFiles(e);
  if (!files.length) return;
  e.preventDefault(); e.stopPropagation();
  panel.add(files);
}

/* ------------------------------------------------------------ extension */

