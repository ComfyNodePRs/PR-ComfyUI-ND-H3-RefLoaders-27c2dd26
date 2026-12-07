// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// Portions adapted from Fantastic MiniMax H3 Prompt Builder (MIT, Copyright (c) 2026 Adudeguyman),
// neural-dreamer fork commit 1d6378c, web/refmodstack.js: the RefMod Stack panel (rows, per-channel
// weights, on/off, drag, presets, chains), the RefMod library (folders, search, previews, rename,
// delete, details) and its Create / Edit tabs run through hidden prompts.
// Changes: ND H3 node names, routes and keys; Image fit defaults to Pad + #FFFFFF; Edit gets an Image
// fit field (as saved, else Pad + #FFFFFF); labels count Media Loader media through collectors and
// hidden blocks; no SAM subject masking; ndApi.
/* MiniMax H3 RefMod Stack — frontend
 * On-node panel listing the picked RefMods with a weight per channel, a
 * thumbnail library to pick from, and a readout of the labels
 * H3 RefMod Text Encode will assign. The pure helpers (weights, labels)
 * are exported so the Prompt Builder shows the same numbers.
 */
import { app } from "../../../../scripts/app.js";
import { ensureBaseStyle } from "../core/modal.js";
import { NSFW_CSS, eyeButton, markButton, nsfwTag, wireNsfw } from "../core/nsfw.js";
import { releaseFixedHeight, sizeFreshNode } from "../core/node_fill.js";
import { applyTheme } from "../core/theme.js";
import { attachSideResizer } from "../core/side_resize.js";
import { api } from "../../../../scripts/api.js";
import { postApi, LOADER_NAME, computeTags, viewURL, openCropEditor, keepNameChars, outputTargets, originNode, allNodes,
         clampScale, SCALE_MIN, SCALE_MAX, TEXT_SCALE_MAX, parseMediaState,
         pastedFiles } from "../media/loader_panel.js";

// ND H3: no SAM / Object Mask (plan: no masks). The Create tab's subject
// masking needs them, so it is switched off; these keep the code inert.
const MASK_NODE = "", SAM_KEY = "ndh3rl.sam", SAM_LINK = "";
async function samCheckpoints() { return []; }


export const STACK_NAME = "NDH3RefModStack";
const BUILDER_NAME = "MiniMaxH3PromptBuilder";
// Either pack's Text Encode labels a bundle the same way.
export const ENCODE_NAMES = new Set(["NDH3RefEncode", "NDH3ReferenceMap",
  "MiniMaxH3FantasticRefModTextEncode", "MiniMaxH3RefModTextEncode"]);
// Collectors / prompt nodes the refs pass through on the way to an encoder.
export const PASS_NAMES = new Set(["NDH3RefCollector", "NDH3RefPrompt", "NDH3PromptPackUnpack"]);
export const MAX_WEIGHT = 10;
// 0.1.2 (D11.9): the slider reaches 4 (finer control over the useful range); the number box keeps
// the node's limit of 10, and a typed value above 4 pins the slider at its end.
export const SLIDER_MAX = 4;
export const MAX_COPIES = 10;
export const KIND = {
  image: { label: "Picture", cls: "pic", short: "IMG" },
  video: { label: "Video", cls: "vid", short: "VID" },
  audio: { label: "Audio", cls: "aud", short: "AUD" },
};
/* The node holds twelve fixed slots and one fixed size. Adding or removing
   RefMods never resizes it: only the Size control or the resize handle do. */
const SLOTS = 12;
export const NODE_W = 600;
const PANEL_H = 620;
/** The panel never gets shorter than this; above it, it fills the node. */
export const PANEL_MIN_H = 260;

/* Node, library window and text scale, remembered per user like the Media Loader's. */
const STACK_SCALE_KEY = "ndh3rl.refmod.stackScale";
const LIBRARY_SCALE_KEY = "ndh3rl.refmod.libraryScale";

/** The stored scale under `key`: { [size]: factor, text: factor }, where
 *  `size` is "node" for the stack and "window" for the library. */
export function loadScale(key, size) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || "{}");
    return { [size]: clampScale(v[size] ?? 1), text: clampScale(v.text ?? 1, TEXT_SCALE_MAX) };
  } catch (e) { return { [size]: 1, text: 1 }; }
}

export function saveScale(key, prefs) {
  try { localStorage.setItem(key, JSON.stringify(prefs)); } catch (e) { /* private mode */ }
}

/** The popover under a ⤡ Size button: a size slider and a text-size slider.
 *  Sliders and typed numbers set pending values, and nothing moves until
 *  Apply or Reset. `prefs` holds the applied values under `size` and
 *  `text`; `commit(s, t)` saves and applies them. */
export function sizeMenu(prefs, size, sizeLabel, note, commit) {
  const pending = { [size]: prefs[size], text: prefs.text };
  const inputs = {}, outs = {};
  const dirty = () => applyBtn.classList.toggle("primary", (size && pending[size] !== prefs[size]) || pending.text !== prefs.text);
  const maxFor = (key) => key === "text" ? TEXT_SCALE_MAX : SCALE_MAX;
  const slider = (key, label) => {
    const out = el("input", { type: "number", class: "ndmr-scaleval",
      min: String(Math.round(SCALE_MIN * 100)), max: String(Math.round(maxFor(key) * 100)), step: "5",
      value: String(Math.round(pending[key] * 100)),
      onchange: (e) => {
        pending[key] = clampScale(Number(e.target.value) / 100, maxFor(key));
        const shown = Math.round(pending[key] * 100);
        e.target.value = String(shown); input.value = String(shown); dirty();
      },
      onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); } });
    const input = el("input", { type: "range", class: "ndmr-scalerange",
      min: String(Math.round(SCALE_MIN * 100)), max: String(Math.round(maxFor(key) * 100)), step: "5",
      value: String(Math.round(pending[key] * 100)),
      oninput: (e) => {
        pending[key] = clampScale(Number(e.target.value) / 100, maxFor(key));
        out.value = String(Math.round(pending[key] * 100)); dirty();
      } });
    inputs[key] = input; outs[key] = out;
    return el("label", { class: "ndmr-scalerow" }, el("span", { class: "ndmr-scalelabel" }, label), input, out,
      el("span", { class: "ndmr-scalepct" }, "%"));
  };
  const set = (s, t) => {
    if (size) { prefs[size] = s; pending[size] = s; inputs[size].value = outs[size].value = String(Math.round(s * 100)); }
    prefs.text = t; pending.text = t;
    inputs.text.value = outs.text.value = String(Math.round(t * 100));
    commit(s, t);
    applyBtn.classList.remove("primary");
  };
  const applyBtn = el("button", { class: "ndmr-btn ndmr-sm", onclick: (e) => { e.stopPropagation(); set(pending[size], pending.text); } }, "Apply");
  return el("div", { class: "ndmr-scalemenu", onmousedown: (e) => e.stopPropagation() },
    size ? slider(size, sizeLabel) : null, slider("text", "Text size"),
    el("div", { class: "ndmr-scalefoot" },
      el("span", {}, note),
      el("button", { class: "ndmr-btn ndmr-sm", onclick: (e) => { e.stopPropagation(); set(1, 1); } }, "Reset"),
      applyBtn));
}

/** ND H3 0.1.1: no "Node size" factor. The panel fills the node (core/node_fill.js);
 *  a fresh node starts at the base size, a loaded one keeps its saved size. */
function applyStackSize(node, factor, { growOnly = false } = {}) {
  void factor;
  releaseFixedHeight(node, node._ndmrWidget, node._ndmrPanel?.root);
  if (!growOnly) sizeFreshNode(node, NODE_W, PANEL_H);
  node.setDirtyCanvas?.(true, true);
}

/** Text size on this panel only: the Prompt Builder sets the same variable
 *  on the document, and the panel's own value wins inside it. */
function applyStackText(panel, factor) {
  try { panel?.root?.style.setProperty("--ndmh3-fs", String(clampScale(factor, TEXT_SCALE_MAX))); } catch (e) { /* nothing */ }
}

export function applyStoredStackScale(node, { force = false } = {}) {
  const sp = loadScale(STACK_SCALE_KEY, "node");
  applyStackText(node._ndmrPanel, sp.text);
  applyStackSize(node, sp.node, { growOnly: !force });
}

/* The chain: stacks wired in series through their mods input and output. */

function stackAbove(node) {
  const i = (node.inputs || []).findIndex((x) => x.name === "mods");
  if (i < 0 || node.inputs[i].link == null) return null;
  return originNode(node, i);
}

/** { up: stacks before this one (farthest first), down: stacks after it,
 *  partial: something that isn't a stack heads the chain }. */
function chainOf(node) {
  const up = [];
  let n = stackAbove(node), guard = 0, partial = false;
  while (n && guard++ < 32) {
    if (n.type !== STACK_NAME) { partial = true; break; }
    up.unshift(n);
    n = stackAbove(n);
  }
  const down = [];
  let cur = node;
  guard = 0;
  while (cur && guard++ < 32) {
    const slot = (cur.outputs || []).findIndex((o) => o.name === "mods");
    const next = slot < 0 ? null : outputTargets(cur, slot).find((t) => t?.type === STACK_NAME);
    if (!next || down.includes(next)) break;
    down.push(next);
    cur = next;
  }
  return { up, down, partial };
}

/** How many labels of each kind Text Encode gives Media Loader media, which
 *  it numbers before any RefMod: the loader on the references input of the
 *  Text Encode this chain feeds, directly or through a Prompt Builder. */
function mediaBefore(node, chain) {
  const counts = { image: 0, video: 0, audio: 0 };
  const last = chain.down.length ? chain.down[chain.down.length - 1] : node;
  const src = mediaLoaderFor(last);
  if (!src) return counts;
  const parsed = parseMediaState(src.widgets?.find((w) => w.name === "media_state")?.value || "[]");
  if (!parsed) return counts;
  const { tags, extra } = computeTags(parsed.items, parsed.blocks);
  for (const t of [...tags.values(), ...extra.values()]) {
    const [, label, n] = t.match(/<(\w+) (\d+)>/);
    const kind = label === "Picture" ? "image" : label.toLowerCase();
    counts[kind] = Math.max(counts[kind], +n);
  }
  return counts;
}

/** The Media Loader numbered before this stack's RefMods: follow the mods
 *  output (through a Prompt Builder, Collector or Reference Prompt) to an
 *  encoder or Reference Map, then its media source (media / references /
 *  refs, again through a Collector). ND H3 change: Fantastic looked at its
 *  Text Encode only. */
export function mediaLoaderFor(node) {
  const outsOf = (n) => (n.outputs || []).map((o, i) => i);
  const seen = new Set();
  let frontier = [node], hops = 0, sinks = [], passes = [];
  while (frontier.length && hops++ < 8) {
    const next = [];
    for (const n of frontier) {
      for (const slot of outsOf(n)) for (const t of outputTargets(n, slot)) {
        if (!t || seen.has(t)) continue;
        seen.add(t);
        if (ENCODE_NAMES.has(t.type)) sinks.push(t);
        else if (PASS_NAMES.has(t.type) || t.type === BUILDER_NAME || t.type === STACK_NAME) {
          next.push(t);
          if (PASS_NAMES.has(t.type)) passes.push(t);   // a Collector not wired to an encoder yet
        }
      }
    }
    frontier = next;
  }
  const findLoader = (n, depth = 0) => {
    if (!n || depth > 6) return null;
    if (n.type === LOADER_NAME) return n;
    for (const name of ["media", "references", "refs", "prompt_pack"]) {
      const i = (n.inputs || []).findIndex((x) => x.name === name);
      if (i >= 0 && n.inputs[i].link != null) {
        const hit = findLoader(originNode(n, i), depth + 1);
        if (hit) return hit;
      }
    }
    return null;
  };
  for (const s of [...sinks, ...passes]) { const hit = findLoader(s); if (hit) return hit; }
  return null;
}

/** Redraw the stacks whose labels moved because loader media or wiring changed. */
export function refreshStackLabels() {
  for (const p of StackPanel.all) {
    if (p.root.isConnected && JSON.stringify(mediaBefore(p.node, p.chain())) !== p._mediaKey) p.render();
  }
}

/* Presets: a saved stack. */

async function refmodPresetApi(path, body) {
  const resp = body
    ? await postApi("/nd_h3rl/refmod_presets" + path, { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } })
    : await api.fetchApi("/nd_h3rl/refmod_presets" + path, { cache: "no-store" });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || `request failed (${resp.status})`);
  return data;
}

/** What the model receives from a set of picks, for telling a loaded
 *  preset from one that has since been edited. */
function picksKey(picks) {
  return JSON.stringify((picks || []).filter((p) => p && p.on !== false).map((p) =>
    [p.name, ...["visual", "audio"].map((k) => p[k] ? [p[k].file, channelStrengths(p[k])] : null)]));
}

/* ---------------------------------------------------------------- utils */

export function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k === "style" && typeof v === "object") Object.assign(e.style, v);
    else if (k === "class") e.className = v;
    else if (k === "dataset") Object.assign(e.dataset, v);
    else if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2), v);
    else if (k in e && k !== "list") { try { e[k] = v; } catch (_) { e.setAttribute(k, v); } }
    else e.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    e.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return e;
}

/** replaceChildren that flattens arrays and drops null/false, like el(). */
export function setChildren(parent, ...kids) {
  parent.replaceChildren(...kids.flat(Infinity).filter((c) => c != null && c !== false)
    .map((c) => c.nodeType ? c : document.createTextNode(String(c))));
}

export function previewURL(name) {
  return api.apiURL(`/nd_h3rl/refmods/preview?name=${encodeURIComponent(name)}`);
}

function toast(msg, ms = 2200) {
  const t = el("div", { class: "ndh3rl-root ndmr-toast" }, msg);
  document.body.append(t);
  requestAnimationFrame(() => t.classList.add("show"));
  setTimeout(() => { t.classList.remove("show"); setTimeout(() => t.remove(), 250); }, ms);
}

const fmt = (n) => Number(n || 0).toLocaleString("en-US");
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/* ----------------------------------------------------- pure helpers */

/** 2.7 -> [1, 1, 0.7]: whole units are full copies, the rest a softer one. */
export function expandWeight(w) {
  w = clamp(Number(w) || 0, 0, MAX_WEIGHT);
  if (w <= 0) return [];
  const whole = Math.floor(w + 1e-9);
  const rem = +(w - whole).toFixed(4);
  const out = Array(whole).fill(1);
  if (rem > 1e-6) out.push(rem);
  return out;
}

export function channelStrengths(ch) {
  if (!ch || typeof ch !== "object") return [];
  if (ch.mode === "sc") {
    const s = clamp(Number(ch.s) || 0, 0, 1);
    const c = clamp(Math.round(Number(ch.c) || 1), 1, MAX_COPIES);
    return s > 0 ? Array(c).fill(s) : [];
  }
  return expandWeight(ch.w ?? 1);
}

export function readStack(node) {
  const w = node?.widgets?.find((x) => x.name === "stack_state");
  let state = null;
  try { state = JSON.parse(w?.value || "{}"); } catch (e) { state = null; }
  if (Array.isArray(state)) state = { picks: state };
  if (!state || typeof state !== "object") state = {};
  return { picks: Array.isArray(state.picks) ? state.picks : [],
           budget: Math.max(0, parseInt(state.budget, 10) || 0) };
}

/** Bundle entries in send order: for each pick that is on, its look then
 *  its voice, each channel expanded to its strengths. */
export function deriveEntries(picks) {
  const out = [];
  for (const p of picks || []) {
    if (!p || p.on === false) continue;
    for (const key of ["visual", "audio"]) {
      const ch = p[key];
      if (!ch || !ch.file) continue;
      const strengths = channelStrengths(ch);
      out.push({ uid: p.uid, key, name: p.label || p.name, file: ch.file,
        kind: ch.kind || (key === "audio" ? "audio" : "image"),
        tokens: ch.tokens || 0, preview: p.preview || null,
        strengths, on: strengths.length > 0 });
    }
  }
  return out;
}

/** Number the entries the way Text Encode does: one counter per kind, in
 *  bundle order, every copy numbered. */
export function labelGroups(entries) {
  const count = { image: 0, video: 0, audio: 0 };
  return entries.map((e) => {
    const k = count[e.kind] == null ? "image" : e.kind;
    const nums = e.strengths.map(() => ++count[k]);
    return { ...e, kind: k, nums };
  });
}

export const tagOf = (kind, n) => `<${KIND[kind].label} ${n}>`;

export function rangeText(g) {
  if (!g.nums.length) return "";
  const a = g.nums[0], b = g.nums[g.nums.length - 1];
  return a === b ? tagOf(g.kind, a) : `<${KIND[g.kind].label} ${a}–${b}>`;
}

function readout(g, ch) {
  if (!g.strengths.length) return "0 · skipped";
  const n = g.strengths.length;
  const ent = `${n} ${n === 1 ? "entry" : "entries"}`;
  const tok = `${fmt(n * g.tokens)} tok`;
  if (ch.mode === "sc") return `${Number(ch.s).toFixed(2)} × ${n} · ${ent} · ${tok}`;
  if (n === 1) return `${g.strengths[0].toFixed(2)} · ${ent} · ${tok}`;
  const whole = g.strengths.filter((x) => x === 1).length;
  const rem = g.strengths.find((x) => x < 1);
  return `×${whole}${rem ? ` + ${rem.toFixed(2)}` : ""} · ${ent} · ${tok}`;
}

/* ------------------------------------------------------------- CSS */

const CSS = `
.ndmr-panel{font-family:system-ui,sans-serif;color:var(--rl-text);font-size:calc(12px * var(--ndmh3-fs, 1));
  background:var(--rl-bg);border:1px solid var(--rl-border);border-radius:8px;
  display:flex;flex-direction:column;gap:6px;height:100%;min-height:260px;box-sizing:border-box;padding:8px;
  position:relative;overflow:hidden;}
.ndmr-panel *{box-sizing:border-box;}
.ndmr-btn{background:var(--rl-s2);border:1px solid var(--rl-border-strong);color:var(--rl-text);border-radius:6px;
  padding:4px 10px;font-size:calc(11px * var(--ndmh3-fs, 1));cursor:pointer;white-space:nowrap;font-family:inherit;}
.ndmr-btn:hover{background:var(--rl-s3);}
.ndmr-btn.primary{background:#134688;border-color:#2071dc;color:#dfebfa;}
.ndmr-btn.primary:hover{background:#1753a1;}
.ndmr-btn.on{border-color:var(--rl-accent);}
.ndmr-btn.danger{border-color:#7a3a3a;color:#f0a0a0;} .ndmr-btn.danger:hover{background:#3a2020;}
.ndmr-btn:disabled{opacity:.45;cursor:default;}
.ndmr-btn.ndmr-sm{padding:3px 8px;font-size:calc(10px * var(--ndmh3-fs, 1));}
.ndmr-toolbar{display:flex;align-items:center;gap:5px;flex:0 0 auto;flex-wrap:nowrap;min-width:0;}
.ndmr-count{font-size:calc(10px * var(--ndmh3-fs, 1));color:var(--rl-muted);font-variant-numeric:tabular-nums;white-space:nowrap;
  font-family:ui-monospace,monospace;}
.ndmr-count.over{color:#488ce5;}
.ndmr-counts{display:inline-flex;align-items:center;flex:0 0 auto;margin:0 calc(4px * var(--ndmh3-fs, 1));}
.ndmr-counts .ndmr-count + .ndmr-count{margin-left:calc(7px * var(--ndmh3-fs, 1));padding-left:calc(7px * var(--ndmh3-fs, 1));
  border-left:1px solid var(--rl-border-strong);}
.ndmr-chainpos{color:#8bb6ee;}
.ndmr-dim{color:var(--rl-faint);}
.ndmr-warn{color:#488ce5;font-size:calc(10px * var(--ndmh3-fs, 1));}
/* the grid: twelve slots of one height, scrolling inside the fixed panel */
.ndmr-slots{flex:1 1 auto;min-height:0;overflow:auto;display:grid;grid-template-columns:1fr 1fr;
  grid-auto-rows:minmax(calc(72px * var(--ndmh3-fs, 1)), 1fr);gap:6px;align-content:stretch;padding-right:2px;}
.ndmr-slot{height:auto;min-height:calc(72px * var(--ndmh3-fs, 1));display:flex;flex-direction:column;gap:calc(3px * var(--ndmh3-fs, 1));background:var(--rl-field-bg);border:1px solid var(--rl-border);border-radius:6px;
  padding:5px 7px 5px 4px;min-width:0;overflow:hidden;}
.ndmr-slot.empty{align-items:center;justify-content:center;border:1px dashed var(--rl-border);background:var(--rl-bg);color:var(--rl-faint);
  font-size:calc(11px * var(--ndmh3-fs, 1));cursor:pointer;}
.ndmr-slot.empty:hover,.ndmr-slot.empty:focus-visible{border-color:var(--rl-border-strong);color:var(--rl-muted);outline:none;}
.ndmr-slot.pic{border-color:#124382;} .ndmr-slot.vid{border-color:#12417e;} .ndmr-slot.aud{border-color:#3d526e;}
.ndmr-slot.off{opacity:.45;}
.ndmr-slot.dragging{outline:1px dashed var(--rl-accent);background:#1b2430;}
.ndmr-slot.dropinto{box-shadow:inset 0 0 0 2px var(--rl-accent);}
.ndmr-panel.ndmr-dragging, .ndmr-panel.ndmr-dragging *{cursor:grabbing !important;user-select:none;}
.ndmr-slot.missing{border-color:#7a4a3a;}
.ndmr-slothead{display:flex;align-items:center;gap:5px;min-width:0;}
.ndmr-grip{border:0;background:none;color:var(--rl-faint);cursor:grab;padding:0;font-size:calc(13px * var(--ndmh3-fs, 1));
  line-height:1;font-family:inherit;flex:0 0 auto;}
.ndmr-sthumb{width:calc(28px * var(--ndmh3-fs, 1));height:calc(28px * var(--ndmh3-fs, 1));border-radius:4px;background:var(--rl-field-bg);object-fit:cover;display:flex;flex:0 0 auto;
  align-items:center;justify-content:center;font-family:ui-monospace,monospace;font-size:calc(8px * var(--ndmh3-fs, 1));
  font-weight:600;color:var(--rl-faint);overflow:hidden;}
.ndmr-slotname{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;line-height:1.2;}
.ndmr-slot .ndmr-open{cursor:pointer;}
.ndmr-slot .ndmr-open:hover .ndmr-name{text-decoration:underline;}
.ndmr-sthumb.ndmr-open:hover{outline:1px solid var(--rl-border-strong);}
.ndmr-slot .ndmr-open:focus-visible{outline:1px solid var(--rl-accent);outline-offset:1px;}
.ndmr-name{font-weight:600;font-size:calc(11.5px * var(--ndmh3-fs, 1));white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.ndmr-path{font-family:ui-monospace,monospace;font-size:calc(8.5px * var(--ndmh3-fs, 1));color:var(--rl-faint);
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;}
.ndmr-sw{position:relative;width:calc(26px * var(--ndmh3-fs, 1));height:calc(15px * var(--ndmh3-fs, 1));display:inline-block;cursor:pointer;flex:0 0 auto;}
.ndmr-sw input{position:absolute;opacity:0;inset:0;margin:0;cursor:pointer;}
.ndmr-sw span{position:absolute;inset:0;background:var(--rl-s2);border:1px solid var(--rl-border-strong);border-radius:9px;}
.ndmr-sw span::after{content:"";position:absolute;top:calc(2px * var(--ndmh3-fs, 1));left:calc(2px * var(--ndmh3-fs, 1));width:calc(9px * var(--ndmh3-fs, 1));height:calc(9px * var(--ndmh3-fs, 1));border-radius:50%;background:#8a93a3;
  transition:transform .15s;}
.ndmr-sw input:checked+span{background:#2a384a;border-color:#5a769a;}
.ndmr-sw input:checked+span::after{transform:translateX(calc(11px * var(--ndmh3-fs, 1)));background:#5e9ae8;}
.ndmr-more,.ndmr-x{border:0;background:none;color:var(--rl-faint);cursor:pointer;line-height:1;padding:0 2px;font-family:inherit;flex:0 0 auto;}
.ndmr-more{display:inline-flex;flex-direction:column;align-items:center;justify-content:center;
  font-size:calc(13px * var(--ndmh3-fs, 1));} .ndmr-more:hover{color:var(--rl-text);}
.ndmr-pos{font-family:ui-monospace,monospace;font-weight:600;font-size:calc(8.5px * var(--ndmh3-fs, 1));
  color:#639de9;line-height:1;font-variant-numeric:tabular-nums;}
.ndmr-dots{line-height:.7;}
.ndmr-x{font-size:calc(15px * var(--ndmh3-fs, 1));} .ndmr-x:hover{color:#e07a6a;}
.ndmr-chrow{display:grid;grid-template-columns:calc(28px * var(--ndmh3-fs, 1)) minmax(0, calc(88px * var(--ndmh3-fs, 1))) minmax(calc(64px * var(--ndmh3-fs, 1)), 1fr);
  gap:4px;align-items:center;height:calc(16px * var(--ndmh3-fs, 1));}
.ndmr-kind{font-family:ui-monospace,monospace;font-weight:600;font-size:calc(8.5px * var(--ndmh3-fs, 1));letter-spacing:.05em;
  text-align:center;border-radius:4px;padding:1px 0;border:1px solid;line-height:1.2;}
.ndmr-kind.pic{color:#478be5;border-color:#17529f;} .ndmr-kind.vid{color:#478be5;border-color:#164e97;}
.ndmr-kind.aud{color:#86b3ee;border-color:#4a6486;}
.ndmr-chtag{font-family:ui-monospace,monospace;font-size:calc(10px * var(--ndmh3-fs, 1));white-space:nowrap;overflow:hidden;
  text-overflow:ellipsis;min-width:0;}
.ndmr-tag{font-family:ui-monospace,monospace;}
.ndmr-tag.pic{color:#478be5;} .ndmr-tag.vid{color:#478be5;} .ndmr-tag.aud{color:#86b3ee;}
.ndmr-ctl{display:flex;align-items:center;gap:4px;min-width:0;overflow:hidden;}
/* The frontend styles bare inputs; the card's controls set every size
   themselves so the knob and the number box stay inside the card. */
.ndmr-chrow{--ndmr-knob:#8a93a3;}
.ndmr-chrow.pic{--ndmr-knob:#478be5;} .ndmr-chrow.vid{--ndmr-knob:#478be5;} .ndmr-chrow.aud{--ndmr-knob:#86b3ee;}
.ndmr-panel .ndmr-ctl input[type=range]{-webkit-appearance:none;appearance:none;flex:1 1 auto;min-width:calc(18px * var(--ndmh3-fs, 1));
  height:calc(12px * var(--ndmh3-fs, 1));margin:0;padding:0;background:transparent;border:0;box-shadow:none;cursor:pointer;}
.ndmr-panel .ndmr-ctl input[type=range]:focus{outline:none;}
.ndmr-panel .ndmr-ctl input[type=range]::-webkit-slider-runnable-track{height:3px;background:var(--rl-s2);border-radius:2px;border:0;}
.ndmr-panel .ndmr-ctl input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:calc(10px * var(--ndmh3-fs, 1));height:calc(10px * var(--ndmh3-fs, 1));
  margin-top:calc(1.5px - 5px * var(--ndmh3-fs, 1));border-radius:50%;background:var(--ndmr-knob);border:0;box-shadow:none;}
.ndmr-panel .ndmr-ctl input[type=range]::-moz-range-track{height:3px;background:var(--rl-s2);border-radius:2px;border:0;}
.ndmr-panel .ndmr-ctl input[type=range]::-moz-range-thumb{width:calc(10px * var(--ndmh3-fs, 1));height:calc(10px * var(--ndmh3-fs, 1));border-radius:50%;background:var(--ndmr-knob);
  border:0;box-shadow:none;}
.ndmr-panel .ndmr-ctl input[type=range]:focus-visible::-webkit-slider-thumb{box-shadow:0 0 0 2px rgba(111,143,184,.6);}
.ndmr-panel .ndmr-num{-moz-appearance:textfield;appearance:textfield;width:calc(42px * var(--ndmh3-fs, 1));height:calc(16px * var(--ndmh3-fs, 1));min-height:0;box-sizing:border-box;
  background:var(--rl-field-bg);border:1px solid var(--rl-border);border-radius:4px;padding:0 4px;margin:0;line-height:calc(14px * var(--ndmh3-fs, 1));
  font-size:calc(10px * var(--ndmh3-fs, 1));font-variant-numeric:tabular-nums;color:var(--rl-text);font-family:inherit;text-align:right;}
.ndmr-panel .ndmr-num::-webkit-inner-spin-button,.ndmr-panel .ndmr-num::-webkit-outer-spin-button{-webkit-appearance:none;margin:0;}
.ndmr-panel .ndmr-num:focus{outline:none;border-color:var(--rl-border-strong);}
.ndmr-panel .ndmr-num.sm{width:calc(38px * var(--ndmh3-fs, 1));}
.ndmr-popmenu .ndmr-num{width:calc(72px * var(--ndmh3-fs, 1));}
/* popovers: card options, the token limit */
.ndmr-popmenu{position:absolute;z-index:32;min-width:230px;max-width:calc(100% - 8px);background:var(--rl-s1);border:1px solid var(--rl-border-strong);
  border-radius:8px;padding:6px;box-shadow:0 16px 40px rgba(0,0,0,.55);display:flex;flex-direction:column;gap:5px;}
.ndmr-pophead{font-weight:600;font-size:calc(11px * var(--ndmh3-fs, 1));padding:0 2px 2px;border-bottom:1px solid var(--rl-border);}
.ndmr-poprow{display:flex;align-items:center;gap:6px;font-size:calc(10.5px * var(--ndmh3-fs, 1));}
.ndmr-popread{flex:1 1 auto;min-width:0;color:var(--rl-muted);font-variant-numeric:tabular-nums;font-size:calc(10px * var(--ndmh3-fs, 1));}
.ndmr-popnote{font-size:calc(10px * var(--ndmh3-fs, 1));line-height:1.35;}
.ndmr-mode{display:inline-flex;border:1px solid var(--rl-border);border-radius:4px;overflow:hidden;flex:0 0 auto;}
.ndmr-mode button{border:0;background:var(--rl-field-bg);color:var(--rl-muted);font-size:calc(10px * var(--ndmh3-fs, 1));padding:2px 6px;
  cursor:pointer;font-family:inherit;}
.ndmr-mode button.on{background:#2f4056;color:#d5e5f9;}
/* footer: every label, upstream first */
.ndmr-foot{flex:0 0 auto;display:flex;flex-direction:column;gap:4px;padding-top:5px;}
.ndmr-over{color:#488ce5;font-size:calc(10.5px * var(--ndmh3-fs, 1));}
.ndmr-labels{background:#1a2430;border:1px solid #2b3a52;border-radius:6px;padding:4px 8px;
  font-family:ui-monospace,monospace;font-size:calc(10px * var(--ndmh3-fs, 1));line-height:1.5;color:#8bb6ee;}
.ndmr-labels .lh{font-family:system-ui,sans-serif;font-weight:500;font-size:calc(9px * var(--ndmh3-fs, 1));
  letter-spacing:.07em;text-transform:uppercase;color:var(--rl-accent);margin-bottom:1px;}
.ndmr-lablist{display:flex;flex-wrap:wrap;gap:1px 12px;max-height:48px;overflow:auto;}
.ndmr-lab{white-space:nowrap;} .ndmr-lab.up{color:var(--rl-faint);} .ndmr-lab.up .ndmr-tag{opacity:.7;}
/* size popover: scales with the window it belongs to (ND H3 0.1.1, user request) */
.ndmr-scalewrap{position:relative;display:inline-block;flex:0 0 auto;}
.ndmr-scalemenu{position:absolute;right:0;top:100%;margin-top:6px;z-index:30;display:none;width:calc(268px * var(--ndmh3-fs, 1));max-width:90vw;
  background:var(--rl-s1);border:1px solid var(--rl-border-strong);border-radius:9px;padding:8px;box-shadow:0 16px 40px rgba(0,0,0,.55);}
.ndmr-scalemenu.on{display:block;}
.ndmr-scalerow{display:flex;align-items:center;gap:8px;padding:5px 4px;}
.ndmr-scalelabel{font-size:calc(10px * var(--ndmh3-fs, 1));color:var(--rl-muted);width:calc(62px * var(--ndmh3-fs, 1));flex:0 0 auto;white-space:nowrap;}
.ndmr-scalerange{flex:1;min-width:0;}
.ndmr-scaleval{font-size:calc(10px * var(--ndmh3-fs, 1));color:var(--rl-text);font-family:ui-monospace,monospace;width:calc(58px * var(--ndmh3-fs, 1));text-align:right;flex:0 0 auto;
  background:var(--rl-field-bg);border:1px solid var(--rl-border);border-radius:5px;padding:2px 4px;}
.ndmr-scalepct{font-size:calc(10px * var(--ndmh3-fs, 1));color:var(--rl-faint);flex:0 0 auto;margin-left:-2px;}
.ndmr-scalefoot{display:flex;align-items:center;gap:6px;border-top:1px solid var(--rl-border);margin-top:6px;padding-top:7px;
  font-size:calc(9px * var(--ndmh3-fs, 1));color:var(--rl-faint);}
.ndmr-scalefoot span{flex:1;min-width:0;line-height:1.25;}
/* presets */
/* 0.1.2: no fixed 24px height (larger text made the row overflow into the panel gap, so it touched the grid) */
.ndmr-presetrow{flex:0 0 auto;display:flex;align-items:center;gap:5px;min-width:0;flex-wrap:nowrap;min-height:calc(24px * var(--ndmh3-fs, 1));}
.ndmr-presetlbl{flex:0 0 auto;white-space:nowrap;font-size:calc(9px * var(--ndmh3-fs, 1));text-transform:uppercase;
  letter-spacing:.07em;color:var(--rl-faint);}
.ndmr-presetname,.ndmr-presetcatnew{flex:1;min-width:0;background:var(--rl-field-bg);color:var(--rl-text);border:1px solid var(--rl-border-strong);border-radius:6px;
  padding:3px 7px;font-size:calc(11px * var(--ndmh3-fs, 1));font-family:inherit;}
.ndmr-presetname:focus,.ndmr-presetcatnew:focus{outline:none;border-color:var(--rl-accent);}
.ndmr-presetwarn{flex:1;min-width:0;font-size:calc(10px * var(--ndmh3-fs, 1));color:#478be5;overflow:hidden;
  text-overflow:ellipsis;white-space:nowrap;}
.ndmr-presetwrap{position:relative;flex:1 1 0;min-width:0;display:flex;}
.ndmr-presetbtn{flex:1 1 0;min-width:0;text-align:left;background:var(--rl-field-bg);color:var(--rl-text);border:1px solid var(--rl-border);border-radius:6px;
  padding:3px 22px 3px 7px;font-size:calc(11px * var(--ndmh3-fs, 1));font-family:inherit;cursor:pointer;position:relative;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.ndmr-presetbtn:after{content:"\\25be";position:absolute;right:7px;top:50%;transform:translateY(-50%);color:var(--rl-faint);}
.ndmr-presetbtn:hover,.ndmr-presetbtn.on,.ndmr-presetbtn:focus{border-color:var(--rl-border-strong);outline:none;}
.ndmr-presetmenu{display:none;position:absolute;left:0;right:0;top:100%;margin-top:4px;background:var(--rl-bg);border:1px solid var(--rl-border);
  border-radius:6px;z-index:40;overflow:hidden;box-shadow:0 12px 32px rgba(0,0,0,.5);}
.ndmr-presetmenu.on{display:block;}
.ndmr-presetbar{display:flex;gap:5px;align-items:center;padding:6px 7px;border-bottom:1px solid var(--rl-border);background:var(--rl-field-bg);}
.ndmr-presetfilter{flex:1 1 auto;min-width:0;background:var(--rl-bg);color:var(--rl-text);border:1px solid var(--rl-border);border-radius:6px;
  padding:4px 7px;font-size:calc(11px * var(--ndmh3-fs, 1));font-family:inherit;}
.ndmr-presetrenamerow{display:flex;gap:5px;align-items:center;padding:0 7px;}
.ndmr-presetrenamerow:not(:empty){padding:6px 7px;border-bottom:1px solid var(--rl-border);}
.ndmr-presetlist{max-height:200px;overflow:auto;}
.ndmr-presethead{padding:5px 8px 2px;color:var(--rl-faint);letter-spacing:.05em;text-transform:uppercase;font-size:calc(9px * var(--ndmh3-fs, 1));
  position:sticky;top:0;background:var(--rl-bg);}
.ndmr-presetitem{display:flex;align-items:baseline;gap:6px;padding:4px 8px;font-size:calc(11px * var(--ndmh3-fs, 1));color:var(--rl-text);
  cursor:pointer;overflow:hidden;white-space:nowrap;}
.ndmr-presetitem:hover{background:var(--rl-s2);} .ndmr-presetitem.on{color:#fff;}
.ndmr-presetitemname{flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;}
.ndmr-presetitemn{flex:0 0 auto;color:var(--rl-faint);font-size:calc(9px * var(--ndmh3-fs, 1));}
.ndmr-presetcatbtn{flex:0 0 auto;background:none;border:0;color:var(--rl-faint);cursor:pointer;padding:0 2px;font-size:calc(10px * var(--ndmh3-fs, 1));}
.ndmr-presetitem:hover .ndmr-presetcatbtn{color:var(--rl-muted);} .ndmr-presetcatbtn:hover{color:var(--rl-text);}
.ndmr-presetitem.editing{background:#1d2530;gap:5px;align-items:center;}
.ndmr-presetitem.editing .ndmr-presetitemname{flex:0 1 auto;max-width:38%;}
.ndmr-presetitem.editing .ndmr-sel{flex:0 1 150px;min-width:0;}
.ndmr-presetitem.editing .ndmr-presetcatnew{flex:1 1 90px;min-width:0;}
.ndmr-presetempty{padding:8px;color:var(--rl-faint);font-size:calc(11px * var(--ndmh3-fs, 1));}
.ndmr-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%) translateY(12px);opacity:0;pointer-events:none;
  background:var(--rl-s2);border:1px solid var(--rl-border-strong);color:#fff;font:calc(12px * var(--ndmh3-fs, 1)) system-ui,sans-serif;
  padding:7px 14px;border-radius:7px;transition:opacity .2s,transform .2s;z-index:10200;}
.ndmr-toast.show{opacity:1;transform:translateX(-50%) translateY(0);}

/* library */
.ndmr-overlay{position:fixed;inset:0;z-index:10050;background:rgba(8,10,14,.62);display:flex;align-items:center;
  justify-content:center;font-family:system-ui,sans-serif;color:var(--rl-text);font-size:calc(12px * var(--ndmh3-fs, 1));}
.ndmr-overlay *{box-sizing:border-box;}
/* 0.1.2 (D11.16): --ndmh3-fs is set on the modal, so the overlay's font-size above never saw it and every
   rule without its own size (drop hint, empty states, plain text) stayed at 12px. Size the modal itself,
   and let form controls inherit (zero specificity: any class rule still wins). */
.ndmr-modal{font-size:calc(12px * var(--ndmh3-fs, 1));}
:where(.ndmr-modal) :where(button,input,select,textarea,option){font-size:inherit;font-family:inherit;}
.ndmr-modal{width:min(1100px,95vw);height:min(760px,92vh);display:flex;flex-direction:column;background:var(--rl-bg);
  border:1px solid var(--rl-border);border-radius:10px;box-shadow:0 24px 64px rgba(0,0,0,.55);overflow:hidden;}
.ndmr-head{display:flex;align-items:center;gap:10px;padding:9px 13px;background:var(--rl-s1);border-bottom:1px solid var(--rl-border);}
.ndmr-head strong{font-size:calc(13.5px * var(--ndmh3-fs, 1));font-weight:600;}
.ndmr-head small{color:var(--rl-muted);font-size:calc(11px * var(--ndmh3-fs, 1));}
.ndmr-grow{flex:1;}
.ndmr-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 13px;border-bottom:1px solid var(--rl-border);background:var(--rl-bg);}
.ndmr-search{flex:1 1 200px;background:var(--rl-field-bg);border:1px solid var(--rl-border-strong);border-radius:6px;padding:4px 9px;
  font-size:calc(12px * var(--ndmh3-fs, 1));color:var(--rl-text);font-family:inherit;}
.ndmr-seg{display:inline-flex;border:1px solid var(--rl-border-strong);border-radius:6px;overflow:hidden;}
.ndmr-seg button{border:0;border-right:1px solid var(--rl-border-strong);background:var(--rl-field-bg);color:var(--rl-muted);padding:3px 9px;
  font-size:calc(11px * var(--ndmh3-fs, 1));cursor:pointer;font-family:inherit;}
.ndmr-seg button:last-child{border-right:0;}
.ndmr-seg button.on{background:var(--rl-s2);color:var(--rl-text);}
.ndmr-sel{background:var(--rl-field-bg);border:1px solid var(--rl-border-strong);border-radius:6px;padding:3px 6px;
  font-size:calc(11px * var(--ndmh3-fs, 1));color:var(--rl-text);font-family:inherit;}
.ndmr-body{display:grid;grid-template-columns:180px minmax(0,1fr);flex:1;min-height:0;}
.ndmr-folders{border-right:1px solid var(--rl-border);padding:8px 6px;display:flex;flex-direction:column;gap:1px;background:var(--rl-bg);
  overflow:auto;}
.ndmr-fh{font-weight:600;font-size:calc(9px * var(--ndmh3-fs, 1));letter-spacing:.07em;text-transform:uppercase;color:var(--rl-faint);padding:4px 8px 6px;}
.ndmr-folders button{display:flex;justify-content:space-between;gap:6px;border:0;background:none;color:var(--rl-muted);text-align:left;
  padding:4px 8px;border-radius:5px;font-size:calc(11.5px * var(--ndmh3-fs, 1));cursor:pointer;font-family:inherit;}
.ndmr-folders button:hover{background:var(--rl-s1);}
.ndmr-folders button.on{background:var(--rl-s2);color:var(--rl-text);}
.ndmr-folders button span:last-child{font-variant-numeric:tabular-nums;color:var(--rl-faint);}
.ndmr-roots{font-family:ui-monospace,monospace;font-size:calc(9.5px * var(--ndmh3-fs, 1));color:var(--rl-faint);padding:10px 8px 0;
  border-top:1px solid var(--rl-border);margin-top:8px;overflow-wrap:anywhere;}
.ndmr-grid{padding:10px;display:grid;grid-template-columns:repeat(auto-fill,minmax(168px,1fr));grid-auto-rows:max-content;gap:9px;align-content:start;overflow:auto;}
.ndmr-card{display:flex;flex-direction:column;background:var(--rl-s1);border:1px solid var(--rl-border);border-radius:8px;overflow:hidden;}
.ndmr-card.instack{border-color:var(--rl-accent);}
.ndmr-cthumb{width:100%;height:120px;flex:0 0 auto;display:flex;align-items:center;justify-content:center;background:var(--rl-field-bg);
  color:var(--rl-faint);font-family:ui-monospace,monospace;font-size:calc(11px * var(--ndmh3-fs, 1));font-weight:600;overflow:hidden;}
.ndmr-cthumb img{width:100%;height:100%;object-fit:cover;display:block;}
.ndmr-cbody{padding:7px 8px 8px;display:flex;flex-direction:column;gap:5px;flex:1 1 auto;}
.ndmr-cname{font-weight:600;font-size:calc(12px * var(--ndmh3-fs, 1));display:flex;gap:6px;align-items:baseline;min-width:0;}
.ndmr-cname span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.ndmr-cfolder{font-family:ui-monospace,monospace;font-size:calc(9.5px * var(--ndmh3-fs, 1));color:var(--rl-faint);margin-left:auto;flex:0 0 auto;}
.ndmr-badges{display:flex;flex-wrap:wrap;gap:4px;}
.ndmr-b{font-family:ui-monospace,monospace;font-size:calc(9.5px * var(--ndmh3-fs, 1));border:1px solid var(--rl-border-strong);border-radius:4px;
  padding:0 5px;color:var(--rl-muted);font-variant-numeric:tabular-nums;}
.ndmr-b.pic{color:#478be5;border-color:#17529f;} .ndmr-b.vid,.ndmr-b.aud{color:#86b3ee;border-color:#4a6486;}
.ndmr-b.pair{color:var(--rl-text);} .ndmr-b.warn{color:#488ce5;border-color:#154b91;}
.ndmr-cdesc{font-size:calc(11px * var(--ndmh3-fs, 1));color:var(--rl-muted);line-height:1.4;flex:1;}
.ndmr-cfiles{font-family:ui-monospace,monospace;font-size:calc(9.5px * var(--ndmh3-fs, 1));color:var(--rl-faint);overflow-wrap:anywhere;}
.ndmr-status{grid-column:1/-1;color:var(--rl-muted);padding:24px;text-align:center;}
.ndmr-status.err{color:#e07a6a;}
/* library: tabs, inspector, create */
.ndmr-tabs{display:inline-flex;border:1px solid var(--rl-border-strong);border-radius:6px;overflow:hidden;margin-left:8px;}
.ndmr-tab{border:0;border-right:1px solid var(--rl-border-strong);background:var(--rl-field-bg);color:var(--rl-muted);padding:3px 11px;
  font-size:calc(11px * var(--ndmh3-fs, 1));cursor:pointer;font-family:inherit;}
.ndmr-tab:last-child{border-right:0;} .ndmr-tab.on{background:var(--rl-s2);color:var(--rl-text);}
.ndmr-pane{display:flex;flex-direction:column;flex:1;min-height:0;}
.ndmr-pane[hidden]{display:none;}
.ndmr-body.withinspector{grid-template-columns:180px minmax(0,1fr) var(--ndmr-side-lib,300px);}
.ndmr-card.new{border-color:#1e6cd3;}
/* 0.1.2 (D11.8): the selected card is the one highlight in purple (--rl-accent2). */
.ndmr-card.selected{border-color:var(--rl-accent2);box-shadow:0 0 0 1px var(--rl-accent2) inset;}
.ndmr-card{cursor:pointer;}
.ndmr-cactions{display:flex;gap:5px;margin-top:auto;padding-top:2px;}
.ndmr-cactions .ndmr-btn{flex:1 1 0;min-width:0;text-align:center;padding:4px 6px;overflow:hidden;text-overflow:ellipsis;}
.ndmr-inspector{position:relative;border-left:1px solid var(--rl-border);background:var(--rl-bg);padding:10px;display:flex;flex-direction:column;gap:8px;overflow:auto;}
/* An explicit display beats the hidden attribute, so hide it by hand — or a
   deselected panel wraps into the grid's next row under the folder list. */
.ndmr-inspector[hidden]{display:none;}
.ndmr-inspector>*{flex:0 0 auto;}
.ndmr-ithumb{width:100%;height:150px;flex:0 0 auto;background:var(--rl-field-bg);border-radius:6px;display:flex;align-items:center;justify-content:center;
  color:var(--rl-faint);font-family:ui-monospace,monospace;font-size:calc(11px * var(--ndmh3-fs, 1));overflow:hidden;}
.ndmr-ithumb img{width:100%;height:100%;object-fit:contain;display:block;}
.ndmr-iactions{display:flex;gap:6px;flex-wrap:wrap;} .ndmr-iactions .ndmr-btn{flex:1;}
.ndmr-btn.danger{border-color:#7a4a3a;color:#e0a090;} .ndmr-btn.danger:hover{background:#3a2622;}
.ndmr-ilabel{display:flex;flex-direction:column;gap:3px;font-size:calc(10px * var(--ndmh3-fs, 1));letter-spacing:.05em;
  text-transform:uppercase;color:var(--rl-faint);font-weight:600;}
.ndmr-ilabel input,.ndmr-ilabel select,.ndmr-ilabel textarea{text-transform:none;letter-spacing:0;font-weight:400;width:100%;flex:0 0 auto;}
.ndmr-srcmain .ndmr-search,.ndmr-inspector .ndmr-search{flex:0 0 auto;}
.ndmr-desc{display:block;width:100%;box-sizing:border-box;min-height:calc(4.2em * var(--ndmh3-fs, 1));line-height:1.35;resize:vertical;}
.ndmr-ta{background:var(--rl-field-bg);border:1px solid var(--rl-border-strong);border-radius:6px;padding:4px 8px;color:var(--rl-text);font-family:inherit;
  font-size:calc(12px * var(--ndmh3-fs, 1));resize:vertical;}
.ndmr-idetails{display:flex;flex-direction:column;gap:4px;font-size:calc(10.5px * var(--ndmh3-fs, 1));color:var(--rl-muted);
  border-top:1px solid var(--rl-border);padding-top:8px;}
.ndmr-irow{display:grid;grid-template-columns:44px minmax(0,1fr);gap:8px;} .ndmr-irow>span:first-child{color:var(--rl-faint);}
.ndmr-irow .ndmr-cfiles{white-space:pre-wrap;}
.ndmr-isection{display:flex;flex-direction:column;gap:6px;border-top:1px solid var(--rl-border);padding-top:8px;}
.ndmr-isection .ndmr-seg{align-self:flex-start;}
.ndmr-isection .ndmr-btn{align-self:flex-start;}
.ndmr-isection input[type=range]{flex:1;accent-color:var(--rl-accent);margin:0;}
.ndmr-isection .ndmr-inline{width:100%;}
.ndmr-isub{font-size:calc(10.5px * var(--ndmh3-fs, 1));}
.ndmr-istored{display:flex;flex-direction:column;gap:6px;}
.ndmr-iframes{display:grid;grid-template-columns:repeat(auto-fill,minmax(72px,1fr));gap:5px;}
.ndmr-iframe{position:relative;aspect-ratio:1;background:var(--rl-field-bg);border-radius:5px;overflow:hidden;cursor:zoom-in;}
.ndmr-iframe img{width:100%;height:100%;object-fit:contain;display:block;}
.ndmr-iframe span{position:absolute;left:3px;bottom:2px;font-size:calc(9px * var(--ndmh3-fs, 1));color:var(--rl-text);
  background:rgba(8,10,14,.7);border-radius:3px;padding:0 4px;}
.ndmr-iframe.new{outline:1px dashed #5a97e7;}
.ndmr-iframe .ndmr-ftools{position:absolute;right:2px;top:2px;display:none;gap:2px;}
.ndmr-iframe:hover .ndmr-ftools,.ndmr-iframe:focus-within .ndmr-ftools{display:flex;}
.ndmr-ftools button{background:rgba(8,10,14,.8);color:var(--rl-text);border:1px solid var(--rl-border-strong);border-radius:3px;
  width:18px;height:18px;line-height:16px;padding:0;font-size:calc(11px * var(--ndmh3-fs, 1));cursor:pointer;}
.ndmr-ftools button:hover{background:var(--rl-s3);} .ndmr-ftools button.x:hover{background:#5a2a24;color:#fff;}
.ndmr-iframe.drag{opacity:.4;} .ndmr-iframe.over{outline:2px solid #5a97e7;}
.ndmr-iclip{width:100%;border-radius:6px;background:var(--rl-field-bg);display:block;}
.ndmr-iaudio{width:100%;height:30px;}
.ndmr-err{color:#e07a6a;font-size:calc(11px * var(--ndmh3-fs, 1));}
.ndmr-istatus{font-size:calc(11px * var(--ndmh3-fs, 1));color:#73a7eb;min-height:16px;} .ndmr-istatus.err{color:#e07a6a;}
.ndmr-inline{display:inline-flex;align-items:center;gap:6px;font-size:calc(11px * var(--ndmh3-fs, 1));color:var(--rl-muted);}
.ndmr-cbar{display:flex;align-items:center;gap:10px;padding:8px 13px;border-bottom:1px solid var(--rl-border);background:var(--rl-bg);}
.ndmr-createbody{display:grid;grid-template-columns:minmax(0,1fr) var(--ndmr-side-create,340px);gap:12px;padding:10px 13px;flex:1;min-height:0;overflow:auto;}
.ndmr-ccol{display:flex;flex-direction:column;gap:8px;min-width:0;}
.ndmr-cside{position:relative;}
.ndmr-cside>.nd-sidegrip{left:-11px;}
.ndmr-drop{border:1px dashed var(--rl-border-strong);border-radius:8px;padding:18px;text-align:center;color:var(--rl-muted);cursor:pointer;}
.ndmr-drop.over{border-color:var(--rl-accent);background:#1b2430;color:var(--rl-text);}
.ndmr-modal{position:relative;}
.ndmr-stackmodal{width:min(720px,94vw);height:min(640px,90vh);display:flex;flex-direction:column;background:var(--rl-bg);
  border:1px solid var(--rl-border);border-radius:10px;box-shadow:0 24px 64px rgba(0,0,0,.55);overflow:hidden;}
.ndmr-stackbody{flex:1;min-height:0;display:flex;flex-direction:column;}
.ndmr-stackbody .ndmr-panel{flex:1;height:auto;min-height:0;padding:10px 12px 12px;border:0;border-radius:0;}
.ndmr-modal.dropping::after{content:"Drop to add to Create";position:absolute;inset:6px;z-index:5;pointer-events:none;
  display:flex;align-items:center;justify-content:center;border:2px dashed var(--rl-accent);border-radius:8px;
  background:rgba(27,36,48,.82);color:var(--rl-text);font-size:calc(15px * var(--ndmh3-fs, 1));font-weight:600;}
.ndmr-sources{display:flex;flex-direction:column;gap:6px;}
.ndmr-src{display:grid;grid-template-columns:14px auto 160px minmax(0,1fr) auto;gap:10px;align-items:start;background:var(--rl-bg);
  border:1px solid var(--rl-border);border-radius:7px;padding:7px 8px;}
.ndmr-src.off{opacity:.5;} .ndmr-src>input{margin-top:5px;}
.ndmr-srcleft{display:flex;flex-direction:column;gap:5px;align-items:stretch;}
.ndmr-srcleft .ndmr-kind{align-self:flex-start;padding:2px 8px;}
.ndmr-srckindrow{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}
.ndmr-srcpos{font-family:ui-monospace,monospace;font-weight:600;font-size:calc(9.5px * var(--ndmh3-fs, 1));color:#639de9;white-space:nowrap;}
.ndmr-sprev{position:relative;width:160px;height:100px;background:var(--rl-field-bg);border-radius:6px;overflow:hidden;display:flex;
  flex-direction:column;align-items:center;justify-content:center;gap:4px;}
.ndmr-sprev img,.ndmr-sprev video{width:100%;height:100%;object-fit:contain;display:block;}
.ndmr-sprev canvas{width:100%;height:56px;display:block;}
.ndmr-sprev canvas[width="320"]{height:100%;}
.ndmr-sprev audio{width:100%;height:26px;}
.ndmr-sprevtag{position:absolute;right:5px;bottom:4px;font-size:calc(9px * var(--ndmh3-fs, 1));color:var(--rl-text);
  background:rgba(8,10,14,.7);border-radius:4px;padding:1px 5px;pointer-events:none;}
.ndmr-srcmain{display:flex;flex-direction:column;gap:4px;min-width:0;}
.ndmr-subjrows{display:flex;flex-direction:column;gap:4px;}
.ndmr-subjrow{display:flex;align-items:center;gap:6px;min-width:0;}
.ndmr-subjrow span{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-transform:none;letter-spacing:normal;font-weight:400;font-size:calc(12px * var(--ndmh3-fs, 1));}
.ndmr-subjrow .ndmr-search{flex:0 0 120px;width:120px;}
.ndmr-descfields{display:flex;flex-direction:column;gap:8px;}
.ndmr-subjitem{display:flex;flex-direction:column;gap:4px;padding:0 0 6px;border-bottom:1px solid var(--rl-border);}
.ndmr-subjitem:last-child{border-bottom:0;padding-bottom:0;}
.ndmr-subjitem > .ndmr-search{width:100%;box-sizing:border-box;}
.ndmr-form{display:flex;flex-direction:column;gap:8px;background:var(--rl-bg);border:1px solid var(--rl-border);border-radius:8px;padding:10px;}
.ndmr-grid2{display:grid;grid-template-columns:1fr 1fr;gap:8px;}
/* Padding colour: a fixed swatch and the HEX field. ".ndmr-ilabel input{width:100%}" made the colour input
   full width and squeezed the HEX field into a sliver beside it. */
.ndmr-padrow{display:flex;gap:6px;align-items:center;min-width:0;}
.ndmr-ilabel .ndmr-padrow input[type=color]{flex:0 0 calc(30px * var(--ndmh3-fs, 1));width:calc(30px * var(--ndmh3-fs, 1));height:calc(24px * var(--ndmh3-fs, 1));padding:0;border:1px solid var(--rl-field-border);border-radius:var(--rl-rs);background:none;cursor:pointer;}
.ndmr-ilabel .ndmr-padrow input[type=text]{flex:1 1 auto;width:auto;min-width:calc(64px * var(--ndmh3-fs, 1));box-sizing:border-box;}
.ndmr-note{display:flex;flex-direction:column;gap:6px;background:var(--rl-field-bg);border:1px solid var(--rl-border);border-radius:6px;
  padding:7px 9px;font-size:calc(11px * var(--ndmh3-fs, 1));line-height:1.45;color:var(--rl-muted);}
.ndmr-noterow{opacity:.55;} .ndmr-noterow.on{opacity:1;color:var(--rl-text);}
.ndmr-notehead{display:flex;justify-content:space-between;gap:8px;margin-bottom:1px;}
.ndmr-notehead b{font-weight:600;color:var(--rl-text);} .ndmr-notehead i{font-style:normal;color:var(--rl-muted);} .ndmr-notehead span{font-variant-numeric:tabular-nums;color:#71a6eb;}
.ndmr-notefoot{border-top:1px solid var(--rl-border);padding-top:6px;font-size:calc(10.5px * var(--ndmh3-fs, 1));color:var(--rl-faint);}
.ndmr-grid2 .ndmr-num{width:100%;}
.ndmr-crow{display:flex;gap:6px;} .ndmr-crow .ndmr-btn{flex:1;padding:7px 10px;font-size:calc(12px * var(--ndmh3-fs, 1));}
.ndmr-srcbar{display:flex;flex-direction:column;gap:7px;}
.ndmr-srcbar .ndmr-seg{align-self:flex-start;}
.ndmr-srchint{font-size:calc(11px * var(--ndmh3-fs, 1));color:var(--rl-muted);line-height:1.45;}
.ndmr-numhint{display:block;font-size:calc(10px * var(--ndmh3-fs, 1));margin-top:2px;}
.ndmr-srchint.warn,.ndmr-fitcap.warn{color:#488ce5;}
.ndmr-fitcap{font-size:calc(10.5px * var(--ndmh3-fs, 1));color:var(--rl-muted);}
.ndmr-srcacts{display:flex;gap:6px;margin-top:2px;}
.ndmr-subjline{display:flex;flex-direction:column;gap:2px;}
.ndmr-subjline .ndmr-dim{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:calc(10.5px * var(--ndmh3-fs, 1));}
.ndmr-subjsec{display:flex;flex-direction:column;gap:6px;}
.ndmr-subjsec .ndmr-search{flex:0 0 auto;} .ndmr-subjsec .ndmr-maskall{align-self:flex-start;}
.ndmr-subjctls{display:flex;flex-direction:column;gap:4px;}
.ndmr-subjctl{display:flex;align-items:center;gap:6px;font-size:calc(11px * var(--ndmh3-fs, 1));color:var(--rl-muted);}
.ndmr-subjctl input[type=range]{flex:1;min-width:60px;accent-color:var(--rl-accent);margin:0;}
.ndmr-subjctl .ndmr-subjnum{width:calc(48px * var(--ndmh3-fs, 1));flex:0 0 auto;background:var(--rl-field-bg);border:1px solid var(--rl-border-strong);
  border-radius:4px;color:var(--rl-text);padding:1px 4px;font:inherit;}
.ndml-subjbar .ndmr-subjctl{flex:0 1 220px;color:var(--rl-text);}
.ndml-subjbar .ndmr-inline{color:var(--rl-text);}
.ndmr-subjctl.ndmr-own > span:first-child,.ndml-subjbar .ndmr-inline.ndmr-own{color:#5493e6;}
.ndmr-srcacts .ndmr-btn{padding:2px 9px;}
.ndmr-src .ndmr-grip{align-self:center;}
.ndmr-src.dragging{outline:1px dashed var(--rl-accent);}
.ndmr-src.drop-before{box-shadow:0 -2px 0 var(--rl-accent);}
.ndmr-srctitle{display:flex;align-items:center;gap:8px;min-width:0;}
.ndmr-srctitle b{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.ndmr-framechip{font-size:calc(9.5px * var(--ndmh3-fs, 1));border:1px solid var(--rl-accent);color:#b4d0f4;border-radius:10px;padding:0 7px;flex:0 1 auto;line-height:1.5;}
.ndmr-srctitle{flex-wrap:wrap;}
.ndmr-sprev{cursor:zoom-in;}
.ndmr-peekbig{position:fixed;z-index:10070;background:var(--rl-s1);border:1px solid var(--rl-border-strong);border-radius:10px;padding:6px;
  box-shadow:0 18px 48px rgba(0,0,0,.6);pointer-events:none;display:flex;flex-direction:column;gap:5px;
  font-family:system-ui,sans-serif;}
.ndmr-peekstage{width:440px;height:330px;max-width:60vw;max-height:60vh;background:var(--rl-field-bg);border-radius:6px;overflow:hidden;
  display:flex;align-items:center;justify-content:center;}
.ndmr-peekcanvas,.ndmr-peekvideo{width:100%;height:100%;object-fit:contain;display:block;}
.ndmr-peekcap{font-size:calc(11px * var(--ndmh3-fs, 1));color:var(--rl-text);padding:0 2px;max-width:440px;}
.ndmr-budgetline{font-size:calc(11px * var(--ndmh3-fs, 1));color:var(--rl-muted);line-height:1.45;font-variant-numeric:tabular-nums;}
.ndmr-budgetline.over{color:#488ce5;}
.ndmr-jobs{display:flex;flex-direction:column;gap:6px;}
.ndmr-job{background:var(--rl-bg);border:1px solid var(--rl-border);border-radius:7px;padding:6px 9px;font-size:calc(11px * var(--ndmh3-fs, 1));}
.ndmr-job.done{border-color:#2e496b;} .ndmr-job.error{border-color:#7a4a3a;} .ndmr-job.error .ndmr-dim{color:#e07a6a;}
.ndmr-jobhead{display:flex;justify-content:space-between;gap:8px;}
.ndmr-bar2{height:4px;background:var(--rl-field-bg);border-radius:2px;margin-top:5px;overflow:hidden;}
.ndmr-bar2>div{height:100%;background:var(--rl-accent);transition:width .2s;}
/* 0.1.3 (D12.4): one set of stack rules for the RefMod and the RefPack Stack. In 0.1.2 the RefPack Stack had its
   own row minimum (96 px × Text size against 72) and a wrapping toolbar, while the RefMod Stack's toolbar did
   not wrap, so at Text size 200% its Size and ⋯ buttons ran off the edge and the two grids grew differently.
   Now: the same toolbar (wraps), the same rows (at least the slot minimum and the card's content, sharing the
   rest of the height), and the same card. */
.ndmr-toolbar{flex-wrap:wrap;row-gap:calc(4px * var(--ndmh3-fs, 1));}
.ndmr-toolbar .ndmr-grow{flex:1 1 auto;}
.ndmr-slots{grid-auto-rows:minmax(max-content, 1fr);}
/* 0.1.3 (D12.3): the card's middle part (RefPack role row, the IMG/VID/AUD weight rows) sits a little lower,
   clear of the header: 4 px more (× Text size) under the header, in both stacks. */
.ndmr-slot:not(.empty) > .ndmr-slothead + *{margin-top:calc(4px * var(--ndmh3-fs, 1));}
`;

export function injectCSS() {
  ensureBaseStyle();             // the --rl-* tokens the colours below resolve to
  if (document.getElementById("ndmr-css")) return;
  document.head.append(el("style", { id: "ndmr-css", textContent: CSS + NSFW_CSS }));
  wireNsfw();
}

/* ------------------------------------------------------ the panel */

/** Give every pick a uid no other pick on the page has. Saved picks keep
 *  theirs; one that has none, or repeats another's (a workflow edited by
 *  hand, a pick pasted in), gets the next number. */
function fixUids(picks) {
  StackPanel.seq = Math.max(StackPanel.seq, ...picks.map((p) => +p.uid || 0));
  const seen = new Set();
  let changed = false;
  for (const p of picks) {
    if (!p || typeof p !== "object") continue;
    if (p.uid == null || seen.has(p.uid)) { p.uid = ++StackPanel.seq; changed = true; }
    seen.add(p.uid);
  }
  return changed;
}

export class StackPanel {
  constructor(node) {
    this.node = node;
    this.state = readStack(node);
    const renumbered = fixUids(this.state.picks);
    injectCSS();
    this.root = el("div", { class: "ndmr-panel" });
    this.dragUid = null;
    this.presets = [];
    this.presetCats = [];
    this.presetName = "";
    this.presetSnapshot = null;
    this.presetPrompt = null;      // "save" | "delete" while confirming inline
    this._catFilter = "";
    this._catRename = false;
    this._catEdit = null;
    // Menus the panel owns close on a click anywhere else in it.
    this.root.addEventListener("mousedown", (e) => {
      if (!e.target.closest(".ndmr-scalewrap")) this.closeScaleMenu();
      if (!e.target.closest(".ndmr-presetwrap")) this.closePresetMenu();
      if (!e.target.closest(".ndmr-popmenu, .ndmr-popanchor")) this.closePop();
    });
    // A press anywhere outside the panel — the canvas included, which
    // never bubbles to the panel — closes every menu it owns.
    this._outside = (e) => {
      if (this.root.contains(e.target)) return;
      this.closePop(); this.closeScaleMenu(); this.closePresetMenu();
    };
    window.addEventListener("pointerdown", this._outside, true);
    applyStackText(this, loadScale(STACK_SCALE_KEY, "node").text);
    StackPanel.all.add(this);
    if (renumbered) this.write();
    this.render();
    this.refreshPresets();
  }

  /** Drop the panel's global listeners and registry entry. */
  destroy() {
    this.closePop();
    window.removeEventListener("pointerdown", this._outside, true);
    StackPanel.all.delete(this);
  }

  widget() { return this.node.widgets?.find((w) => w.name === "stack_state"); }

  write() {
    const w = this.widget();
    if (w) w.value = JSON.stringify(this.state);
    this.node.ndApi?.notify?.("state");
    try { this.node.setDirtyCanvas?.(true, true); app.graph?.setDirtyCanvas?.(true, true); } catch (e) { /* Vue */ }
    // A stack further down the chain numbers its labels after ours, and a
    // second panel on this node (the modal) shows the same picks.
    for (const p of StackPanel.all) {
      if (p === this || !p.root.isConnected) continue;
      if (p.node === this.node) p.reload(); else p.render();
    }
  }

  reload() {
    this.state = readStack(this.node);
    fixUids(this.state.picks);
    this.render();
  }

  /** Add a library item. Both channels start at weight 1. */
  add(item) {
    if (this.state.picks.length >= SLOTS) {
      toast(`All ${SLOTS} slots are full — remove a RefMod first`, 4000);
      return;
    }
    const chan = (c) => c ? { file: c.file, kind: c.kind, tokens: c.tokens || 0,
      seconds: c.seconds, mode: "weight", w: 1, s: 1, c: 1,
      embedded_audio_ignored: !!c.embedded_audio_ignored } : undefined;
    const p = { uid: ++StackPanel.seq, name: item.name, label: item.label || item.name,
      on: true, preview: item.preview || null };
    if (item.visual) p.visual = chan(item.visual);
    if (item.audio) p.audio = chan(item.audio);
    this.state.picks.push(p);
    this.write(); this.render();
    toast(`Added ${p.label} to the stack`);
  }

  /** Re-sync cached kinds, costs and previews with a fresh library scan. */
  refreshFrom(items) {
    const byFile = new Map();
    for (const it of items) for (const k of ["visual", "audio"]) if (it[k]) byFile.set(it[k].file, { it, ch: it[k] });
    for (const p of this.state.picks) {
      p.missing = [];
      for (const k of ["visual", "audio"]) {
        const ch = p[k]; if (!ch) continue;
        const hit = byFile.get(ch.file);
        if (!hit) { p.missing.push(ch.file); continue; }
        ch.kind = hit.ch.kind; ch.tokens = hit.ch.tokens || 0; ch.seconds = hit.ch.seconds;
        ch.embedded_audio_ignored = !!hit.ch.embedded_audio_ignored;
        p.preview = hit.it.preview || null;
      }
      if (!p.missing.length) delete p.missing;
    }
    this.write(); this.render();
  }

  /* ---- the chain: stacks wired before and after this one */

  chain() { return chainOf(this.node); }

  /** Every entry Text Encode will see, numbered in send order after the
   *  loader media it labels first: upstream stacks (from = their position in
   *  the chain), then this node's own picks (from = 0). */
  allGroups(chain = this.chain(), start = mediaBefore(this.node, chain)) {
    const entries = [];
    chain.up.forEach((st, i) => {
      for (const e of deriveEntries(readStack(st).picks)) entries.push({ ...e, from: i + 1 });
    });
    for (const e of deriveEntries(this.state.picks)) entries.push({ ...e, from: 0 });
    return labelGroups(entries).map((g) => ({ ...g, nums: g.nums.map((n) => n + start[g.kind]) }));
  }

  groups() { return this.allGroups().filter((g) => g.from === 0); }

  /* ---- render */

  render() {
    const { picks, budget } = this.state;
    const chain = this.chain();
    const start = mediaBefore(this.node, chain);
    this._mediaKey = JSON.stringify(start);
    const all = this.allGroups(chain, start);
    const own = all.filter((g) => g.from === 0);
    const tokens = own.reduce((n, g) => n + g.strengths.length * g.tokens, 0);
    this.closePop();

    // A re-render swaps the whole grid, which would throw a scrolled grid
    // back to the top and drop focus from the control being used — so put
    // both back where they were.
    const grid0 = this.root.querySelector(".ndmr-slots");
    const scrolled = grid0 ? grid0.scrollTop : 0;
    const focused = document.activeElement, focusSlot = focused && focused.closest ? focused.closest(".ndmr-slot") : null;
    const focusKey = focusSlot && this.root.contains(focusSlot) ? {
      uid: focusSlot.dataset.uid, ch: focused.closest(".ndmr-chrow")?.dataset.ch || "",
      sel: `${focused.tagName.toLowerCase()}${focused.className ? "." + String(focused.className).trim().split(/\s+/).join(".") : ""}` +
        (focused.type ? `[type="${focused.type}"]` : ""),
      title: focused.title || "" } : null;

    const cards = [];
    for (let i = 0; i < SLOTS; i++) cards.push(i < picks.length ? this.card(picks[i], i, own) : this.emptySlot(i));

    setChildren(this.root,
      this.toolbar(picks, tokens, budget, chain),
      this.presetRow(),
      el("div", { class: "ndmr-slots" }, cards),
      this.foot(all, chain, tokens, budget));

    const grid = this.root.querySelector(".ndmr-slots");
    if (grid && scrolled) grid.scrollTop = scrolled;
    if (focusKey) {
      const slot = this.root.querySelector(`.ndmr-slot[data-uid="${focusKey.uid}"]`);
      const scope = focusKey.ch ? slot?.querySelector(`.ndmr-chrow[data-ch="${focusKey.ch}"]`) : slot;
      let again = null;
      try {
        const cands = scope ? [...scope.querySelectorAll(focusKey.sel)] : [];
        again = cands.find((c) => (c.title || "") === focusKey.title) || cands[0] || null;
      } catch (e) { again = null; }
      if (again) again.focus({ preventScroll: true });
    }
  }

  toolbar(picks, tokens, budget, chain) {
    const pos = chain.up.length + 1, total = chain.up.length + 1 + chain.down.length;
    const over = budget > 0 && tokens > budget;
    return el("div", { class: "ndmr-toolbar" },
      el("button", { class: "ndmr-btn primary", onclick: () => openLibrary(this) }, "Browse library…"),
      el("button", { class: "ndmr-btn", title: "Make a RefMod from a picture, clip or voice",
        onclick: () => openLibrary(this, { tab: "create" }) }, "Create…"),
      el("button", { class: "ndmr-btn", title: "Re-read the RefMod folder", onclick: () => this.refresh() }, "Refresh"),
      el("span", { class: "ndmr-grow" }),
      // 0.1.3 (D12.8): the counters are one group, each separated by a rule, so "4 / 12" and "172 tok"
      // no longer read as one string.
      el("span", { class: "ndmr-counts" },
        el("span", { class: "ndmr-count", title: "RefMods in this node's slots" }, `${picks.length} / ${SLOTS}`),
        el("span", { class: "ndmr-count" + (over ? " over" : ""),
          title: over ? `Over the ${fmt(budget)}-token limit` : "Reference tokens this node adds, copies included" },
          `${fmt(tokens)} tok`),
        total > 1 ? el("span", { class: "ndmr-count ndmr-chainpos",
          title: `${chain.up.length} stack${chain.up.length === 1 ? "" : "s"} wired before this one, ` +
            `${chain.down.length} after. Labels number through the whole chain.` }, `stack ${pos} / ${total}`) : null),
      this.scaleControl(),
      el("button", { class: "ndmr-btn ndmr-sm ndmr-popanchor", title: "Token limit", "aria-label": "More settings",
        onclick: (e) => { e.stopPropagation(); this.settingsMenu(e.currentTarget); } }, "⋯"));
  }

  emptySlot(i) {
    return el("div", { class: "ndmr-slot empty", role: "button", tabindex: 0,
      title: "Add a RefMod from the library",
      onclick: () => openLibrary(this),
      onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openLibrary(this); } } },
      `refmod ${i + 1}`);
  }

  card(p, i, groups) {
    const chans = [];
    for (const key of ["visual", "audio"]) {
      if (!p[key]) continue;
      chans.push(this.channelRow(p, key, groups.find((x) => x.uid === p.uid && x.key === key)));
    }
    const files = [p.visual?.file, p.audio?.file].filter(Boolean).map((f) => f.split("/").pop()).join(" + ");
    const folder = (p.name || "").includes("/") ? p.name.slice(0, p.name.lastIndexOf("/")) + "/" : "";
    const thumb = p.preview
      ? el("img", { class: "ndmr-sthumb", src: previewURL(p.preview), alt: "", draggable: false })
      : el("div", { class: "ndmr-sthumb" }, KIND[p.visual?.kind || "audio"]?.short || "REF");
    const kindCls = p.visual ? (KIND[p.visual.kind] || KIND.image).cls : "aud";
    // Thumbnail and name are a way into the library: the same RefMod, open
    // on its details pane.
    const details = (e) => {
      e.stopPropagation();
      if (Date.now() - (this.dragEnded || 0) < 300) return;      // that click ended a drag
      openLibrary(this, { select: p.name });
    };
    const opens = (node, title) => {
      node.classList.add("ndmr-open");
      node.setAttribute("title", title);
      node.setAttribute("role", "button");
      node.tabIndex = 0;
      node.addEventListener("click", details);
      node.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); details(e); } });
      return node;
    };
    const nameBlock = el("div", { class: "ndmr-slotname" },
      el("span", { class: "ndmr-name" }, p.label || p.name),
      el("span", { class: "ndmr-path", title: `${folder}${files}` }, `${folder}${files}`));
    const openTip = p.missing ? `Not found on disk: ${p.missing.join(", ")} — look for it in the library`
      : `Open ${p.label || p.name} in the library`;
    opens(thumb, openTip); opens(nameBlock, openTip);
    const card = el("div", { class: `ndmr-slot ${kindCls}` + (p.on === false ? " off" : "") + (p.missing ? " missing" : ""),
      dataset: { uid: String(p.uid) }, title: p.missing ? `Not found on disk: ${p.missing.join(", ")}` : null },
      el("div", { class: "ndmr-slothead" },
        el("button", { class: "ndmr-grip", title: "Drag to reorder (or arrow keys)",
          onkeydown: (e) => this.keyMove(e, p) }, "⠇"),
        thumb,
        nameBlock,
        el("label", { class: "ndmr-sw", title: p.on === false ? "Off: sends nothing" : "On" },
          el("input", { type: "checkbox", checked: p.on !== false,
            onchange: (e) => { p.on = e.target.checked; this.write(); this.render(); } }),
          el("span")),
        el("button", { class: "ndmr-more ndmr-popanchor",
          title: `RefMod ${i + 1} of ${this.state.picks.length} in this stack · strength and copies, details`,
          "aria-label": `Options for ${p.label || p.name}, RefMod ${i + 1} of ${this.state.picks.length}`,
          onclick: (e) => { e.stopPropagation(); this.cardMenu(e.currentTarget, p); } },
          el("span", { class: "ndmr-pos" }, `${i + 1}/${this.state.picks.length}`),
          el("span", { class: "ndmr-dots" }, "⋯")),
        el("button", { class: "ndmr-x", title: "Remove", onclick: () => {
          this.state.picks = this.state.picks.filter((x) => x !== p); this.write(); this.render();
        } }, "×")),
      chans);
    this.reorderable(card, p);
    return card;
  }

  /** Reorder by pointer rather than by HTML5 drag: the panel lives in a
   *  canvas widget, where a native drag starts but its drop never arrives,
   *  and this works with a pen or a finger too. The handle, the thumbnail
   *  and the name all grab the card; the drag only begins once the pointer
   *  has moved a few pixels, so a plain click still opens the library.
   *  Drop it on another card to take that place, or on an empty slot to go
   *  last; Escape puts it back. */
  reorderable(card, p) {
    const grabbable = ".ndmr-grip, .ndmr-sthumb, .ndmr-slotname";
    card.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !e.target.closest(grabbable)) return;
      const x0 = e.clientX, y0 = e.clientY;
      const grid = card.parentElement;
      let live = false, over = null;
      const clear = () => grid?.querySelectorAll(".ndmr-slot.dropinto").forEach((c) => c.classList.remove("dropinto"));
      const move = (ev) => {
        if (!live) {
          if (Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) < 5) return;
          live = true;
          card.classList.add("dragging");
          this.root.classList.add("ndmr-dragging");
          card.setPointerCapture?.(e.pointerId);
        }
        ev.preventDefault();
        // Walking off either end of a scrolling grid pulls it along.
        if (grid) {
          const r = grid.getBoundingClientRect();
          if (ev.clientY < r.top + 24) grid.scrollTop -= 14;
          else if (ev.clientY > r.bottom - 24) grid.scrollTop += 14;
        }
        clear();
        const under = document.elementFromPoint(ev.clientX, ev.clientY)?.closest(".ndmr-slot");
        over = under && under !== card && grid?.contains(under) ? under : null;
        if (over) over.classList.add("dropinto");
      };
      const finish = (drop) => {
        window.removeEventListener("pointermove", move, true);
        window.removeEventListener("pointerup", up, true);
        window.removeEventListener("pointercancel", cancel, true);
        window.removeEventListener("keydown", key, true);
        if (!live) return;
        card.classList.remove("dragging");
        this.root.classList.remove("ndmr-dragging");
        clear();
        this.dragEnded = Date.now();          // the click that follows isn't a click
        const from = this.state.picks.indexOf(p);
        let to = -1;
        if (drop && over) to = over.classList.contains("empty")
          ? this.state.picks.length - 1
          : this.state.picks.findIndex((x) => String(x.uid) === over.dataset.uid);
        if (drop && from >= 0 && to >= 0 && to !== from) {
          this.state.picks.splice(to, 0, this.state.picks.splice(from, 1)[0]);
          this.write();
        }
        this.render();
      };
      const up = () => finish(true);
      const cancel = () => finish(false);
      const key = (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); finish(false); } };
      window.addEventListener("pointermove", move, true);
      window.addEventListener("pointerup", up, true);
      window.addEventListener("pointercancel", cancel, true);
      window.addEventListener("keydown", key, true);
    });
  }

  keyMove(e, p) {
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    const i = this.state.picks.indexOf(p);
    const j = i + (e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 1);
    if (j < 0 || j >= this.state.picks.length) return;
    [this.state.picks[i], this.state.picks[j]] = [this.state.picks[j], this.state.picks[i]];
    this.write(); this.render();
    this.root.querySelector(`.ndmr-slot[data-uid="${p.uid}"] .ndmr-grip`)?.focus();
  }

  /** One channel of a card: kind, the label it gets, and its weight. */
  channelRow(p, key, g) {
    const ch = p[key];
    const k = KIND[ch.kind] || KIND.image;
    const upd = () => { this.write(); this.render(); };
    const tag = el("span", { class: "ndmr-chtag", dataset: { uid: String(p.uid), ch: key } });
    this.fillTag(tag, p, key, g);
    let ctl;
    if (ch.mode === "sc") {
      ctl = el("span", { class: "ndmr-ctl" },
        el("input", { class: "ndmr-num sm", type: "number", min: 0, max: 1, step: 0.05,
          value: Number(ch.s ?? 1).toFixed(2), title: "Strength",
          onchange: (e) => { ch.s = clamp(parseFloat(e.target.value) || 0, 0, 1); upd(); } }),
        el("span", { class: "ndmr-dim" }, "×"),
        el("input", { class: "ndmr-num sm", type: "number", min: 1, max: MAX_COPIES, step: 1,
          value: ch.c ?? 1, title: "Copies",
          onchange: (e) => { ch.c = clamp(Math.round(parseFloat(e.target.value) || 1), 1, MAX_COPIES); upd(); } }));
    } else {
      const num = el("input", { class: "ndmr-num", type: "number", min: 0, max: MAX_WEIGHT, step: 0.05,
        value: Number(ch.w ?? 1).toFixed(2), title: "Weight: up to 1 is strength, above 1 adds copies" });
      const range = el("input", { type: "range", min: 0, max: SLIDER_MAX, step: 0.05, value: Math.min(ch.w ?? 1, SLIDER_MAX),
        title: "Weight: up to 1 is strength, above 1 adds copies" });
      const set = (v, commit) => {
        ch.w = clamp(parseFloat(v) || 0, 0, MAX_WEIGHT);
        num.value = ch.w.toFixed(2); range.value = Math.min(ch.w, SLIDER_MAX);
        this.write();
        if (commit) this.render(); else this.paintTags();
      };
      range.addEventListener("input", (e) => set(e.target.value, false));
      range.addEventListener("change", (e) => set(e.target.value, true));
      num.addEventListener("change", (e) => set(e.target.value, true));
      ctl = el("span", { class: "ndmr-ctl" }, range, num);
    }
    return el("div", { class: `ndmr-chrow ${key === "audio" ? "aud" : k.cls}`, dataset: { ch: key } },
      el("span", { class: `ndmr-kind ${k.cls}` }, key === "audio" ? "AUD" : k.short),
      tag, ctl);
  }

  fillTag(tag, p, key, g) {
    const ch = p[key];
    const on = p.on !== false && g && g.nums.length;
    tag.className = "ndmr-chtag" + (on ? ` ndmr-tag ${KIND[g.kind].cls}` : " ndmr-dim");
    tag.textContent = on ? rangeText(g) : (p.on === false ? "off" : "skipped");
    tag.title = (p.on === false ? "Row off: sends nothing" : readout(g, ch)) +
      (ch.embedded_audio_ignored ? " · embedded audio ignored" : "");
  }

  /** Live slider drag: refresh the labels without a full re-render (which
   *  would drop the slider mid-drag). */
  paintTags() {
    const groups = this.groups();
    this.root.querySelectorAll(".ndmr-chtag").forEach((t) => {
      const p = this.state.picks.find((x) => String(x.uid) === t.dataset.uid);
      if (!p) return;
      this.fillTag(t, p, t.dataset.ch, groups.find((x) => x.uid === p.uid && x.key === t.dataset.ch));
    });
  }

  foot(all, chain, tokens, budget) {
    const live = all.filter((g) => g.nums.length);
    const own = new Set(this.state.picks.map((p) => p.uid));
    const item = (g) => {
      const pick = g.from === 0 ? this.state.picks.find((p) => p.uid === g.uid) : null;
      return el("span", { class: "ndmr-lab" + (g.from ? " up" : ""),
        title: g.from ? `From stack ${g.from} in the chain` : "" },
        el("span", { class: `ndmr-tag ${KIND[g.kind].cls}` }, rangeText(g)), ` ${g.name}`,
        g.key === "audio" && (pick ? pick.visual : true) && g.kind === "audio" && pick?.visual ? " (voice)" : "",
        g.nums.length > 1 ? el("span", { class: "ndmr-dim" }, ` ·${g.nums.length - 1} ${g.nums.length === 2 ? "copy" : "copies"}`) : null,
        g.from ? el("span", { class: "ndmr-dim" }, ` (stack ${g.from})`) : null);
    };
    return el("div", { class: "ndmr-foot" },
      el("div", { class: "ndmr-labels" },
        el("div", { class: "lh" }, "Labels Text Encode will assign" + (chain.up.length ? " · upstream first" : "")),
        live.length ? el("div", { class: "ndmr-lablist" }, live.map(item))
          : el("div", { class: "ndmr-dim" }, chain.partial ? "Entries from another pack come first; only this node's are shown."
                                                       : "Nothing is being sent.")),
      budget > 0 && tokens > budget
        ? el("div", { class: "ndmr-over" }, `⚠ ${fmt(tokens)} tokens is over the ${fmt(budget)} limit — the queue will refuse this bundle.`)
        : null);
  }

  /* ---- popovers: card options and the token limit */

  closePop() {
    this._pop?.remove(); this._pop = null; this._popAnchor = null;
    if (this._popDoc) { document.removeEventListener("mousedown", this._popDoc, true); this._popDoc = null; }
  }

  /** A popover anchored under (or above, near the bottom) an element in the
   *  panel. Clicking the same anchor again closes it. */
  openPop(anchor, body) {
    if (this._pop && this._popAnchor === anchor) { this.closePop(); return null; }
    this.closePop();
    this._popAnchor = anchor;
    const pop = el("div", { class: "ndmr-popmenu", onmousedown: (e) => e.stopPropagation() }, ...[].concat(body).flat(Infinity));
    this.root.append(pop);
    const rr = this.root.getBoundingClientRect(), ar = anchor.getBoundingClientRect();
    const scale = rr.width / (this.root.offsetWidth || rr.width) || 1;
    const left = Math.max(4, Math.min((ar.left - rr.left) / scale, this.root.offsetWidth - pop.offsetWidth - 4));
    let top = (ar.bottom - rr.top) / scale + 4;
    if (top + pop.offsetHeight > this.root.offsetHeight - 4) top = Math.max(4, (ar.top - rr.top) / scale - pop.offsetHeight - 4);
    pop.style.left = `${left}px`; pop.style.top = `${top}px`;
    this._popDoc = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) this.closePop(); };
    document.addEventListener("mousedown", this._popDoc, true);
    this._pop = pop;
    return pop;
  }

  cardMenu(anchor, p) {
    const groups = this.groups();
    const rows = [];
    for (const key of ["visual", "audio"]) {
      const ch = p[key]; if (!ch) continue;
      const g = groups.find((x) => x.uid === p.uid && x.key === key);
      const mode = (sc) => {
        if (sc && ch.mode !== "sc") {
          const e2 = expandWeight(ch.w ?? 1); ch.s = e2.length ? Math.min(1, e2[0]) : 1; ch.c = Math.max(1, e2.length); ch.mode = "sc";
        } else if (!sc && ch.mode === "sc") { ch.w = +((ch.s ?? 1) * (ch.c ?? 1)).toFixed(2); ch.mode = "weight"; }
        this.write(); this.render();
      };
      rows.push(el("div", { class: "ndmr-poprow" },
        el("span", { class: `ndmr-kind ${(KIND[ch.kind] || KIND.image).cls}` }, key === "audio" ? "AUD" : (KIND[ch.kind] || KIND.image).short),
        el("span", { class: "ndmr-popread" }, p.on === false ? "off · sends nothing" : readout(g, ch)),
        el("span", { class: "ndmr-mode" },
          el("button", { class: ch.mode !== "sc" ? "on" : "", title: "One weight: up to 1 is strength, above 1 adds copies",
            onclick: () => mode(false) }, "Weight"),
          el("button", { class: ch.mode === "sc" ? "on" : "", title: "Strength × copies", onclick: () => mode(true) }, "S × C"))));
      if (ch.embedded_audio_ignored) rows.push(el("div", { class: "ndmr-warn" },
        "This file carries audio inside the visual file (fork format); only the visual latent is read."));
    }
    if (p.missing) rows.push(el("div", { class: "ndmr-warn" }, `⚠ Not found on disk: ${p.missing.join(", ")}`));
    this.openPop(anchor, [el("div", { class: "ndmr-pophead" }, p.label || p.name), rows]);
  }

  settingsMenu(anchor) {
    const budget = this.state.budget;
    const input = el("input", { class: "ndmr-num", type: "number", min: 0, step: 256, value: budget,
      onchange: (e) => { this.state.budget = Math.max(0, parseInt(e.target.value, 10) || 0); this.write(); this.render(); } });
    this.openPop(anchor, [
      el("div", { class: "ndmr-pophead" }, "Token limit"),
      el("label", { class: "ndmr-poprow" }, el("span", {}, "max_total_tokens"), input, el("span", { class: "ndmr-dim" }, "0 = no limit")),
      el("div", { class: "ndmr-dim ndmr-popnote" }, "The queue refuses a bundle over this many reference tokens, copies included.")]);
  }

  /* ---- node and text size, remembered per user like the Media Loader's */

  scaleControl() {
    const prefs = this.scalePrefs || (this.scalePrefs = loadScale(STACK_SCALE_KEY, "node"));
    // Text size only: the panel fills the node, so the node's own size is the size.
    const menu = sizeMenu(prefs, null, "", "The panel fills the node: drag the node's corner to resize it.",
      (n, t) => { saveScale(STACK_SCALE_KEY, prefs); applyStackText(this, t); });
    const btn = el("button", { class: "ndmr-btn ndmr-sm", title: "Text size",
      onclick: (e) => { e.stopPropagation(); const open = menu.classList.toggle("on"); btn.classList.toggle("on", open); } },
      "⤡ Size");
    this._scaleMenu = menu; this._scaleBtn = btn;
    return el("span", { class: "ndmr-scalewrap" }, btn, menu);
  }

  closeScaleMenu() { this._scaleMenu?.classList.remove("on"); this._scaleBtn?.classList.remove("on"); }

  /* ---- presets: a saved stack, picks with their weights and switches */

  get presetDrifted() { return !!this.presetName && this.presetSnapshot !== picksKey(this.state.picks); }

  async refreshPresets({ keepOpen = false } = {}) {
    try {
      const data = await refmodPresetApi("");
      this.presets = (data.presets || []).map((p) => typeof p === "string" ? { name: p, category: "" } : p);
      this.presetCats = data.categories || [];
      if (!this.root.isConnected) return;
      this.render();
      if (keepOpen) {
        this._presetMenu?.classList.add("on"); this._presetBtn?.classList.add("on");
        this._presetMenu?.querySelector(".ndmr-presetfilter")?.focus();
      }
    } catch (e) { /* routes unavailable; the row stays empty */ }
  }

  /** A preset saved, deleted or filed on one panel shows on every panel. */
  static async refreshAllPresets(except) {
    for (const p of StackPanel.all) if (p !== except && p.root.isConnected) await p.refreshPresets();
  }

  async savePreset(name, category) {
    if (!this.state.picks.length) { toast("Nothing in the stack to save.", 3000); return; }
    if (!name) { toast("Give the preset a name.", 3000); return; }
    try {
      const body = { name, picks: this.state.picks };
      if (category !== undefined) body.category = category;
      const res = await refmodPresetApi("/save", body);
      this.presetName = res.name;
      this.presetSnapshot = picksKey(this.state.picks);
      this.presetPrompt = null;
      toast(`Saved "${res.name}" (${res.count} RefMod${res.count === 1 ? "" : "s"})`);
      await this.refreshPresets();
      StackPanel.refreshAllPresets(this);
    } catch (err) { toast(`Save failed: ${err.message}`, 5000); }
  }

  async loadPreset(name) {
    if (!name) return;
    try {
      const res = await refmodPresetApi("/load", { name });
      const picks = (res.picks || []).slice(0, SLOTS).map((p) => ({ ...p, uid: ++StackPanel.seq, on: p.on !== false }));
      this.state.picks = picks;
      this.presetName = res.name;
      this.presetSnapshot = picksKey(picks);
      this.closePresetMenu();
      this.write(); this.render();
      if (res.missing?.length) toast(`Loaded "${res.name}" — ${res.missing.length} file(s) are no longer on disk: ${res.missing.join(", ")}`, 6000);
      else toast(`Loaded "${res.name}"`);
    } catch (err) { toast(`Load failed: ${err.message}`, 5000); }
  }

  async deletePreset() {
    try {
      const res = await refmodPresetApi("/delete", { name: this.presetName });
      toast(`Deleted "${res.deleted}"`);
      this.presetName = ""; this.presetSnapshot = null; this.presetPrompt = null;
      await this.refreshPresets();
      StackPanel.refreshAllPresets(this);
    } catch (err) { toast(`Delete failed: ${err.message}`, 5000); }
  }

  closePresetMenu() {
    this._catEdit = null;
    this._presetMenu?.classList.remove("on");
    this._presetBtn?.classList.remove("on");
  }

  presetRow() {
    if (this.presetPrompt === "save") {
      const input = el("input", { type: "text", class: "ndmr-presetname", placeholder: "Preset name",
        value: this.presetName || `stack ${new Date().toISOString().slice(0, 10)}` });
      const known = [...(this.presetCats || [])];
      const current = (this.presets.find((p) => p.name === this.presetName) || {}).category || "";
      if (current && !known.includes(current)) known.unshift(current);
      const catNew = el("input", { type: "text", class: "ndmr-presetcatnew", placeholder: "new category", style: { display: "none" } });
      const cat = el("select", { class: "ndmr-sel", onchange: () => {
        const isNew = cat.value === "\u0000new"; catNew.style.display = isNew ? "" : "none"; if (isNew) catNew.focus(); } },
        el("option", { value: "" }, "no category"),
        known.map((c) => el("option", { value: c, selected: c === current }, c)),
        el("option", { value: "\u0000new" }, "(new category…)"));
      cat.value = current;
      const categoryValue = () => cat.value === "\u0000new" ? catNew.value.trim() : cat.value;
      const go = () => this.savePreset(input.value.trim(), categoryValue());
      const keys = (e) => { if (e.key === "Enter") go(); if (e.key === "Escape") { this.presetPrompt = null; this.render(); } };
      input.addEventListener("keydown", keys); catNew.addEventListener("keydown", keys);
      setTimeout(() => { input.focus(); input.select(); }, 0);
      return el("div", { class: "ndmr-presetrow" }, el("span", { class: "ndmr-presetlbl" }, "save as"), input, cat, catNew,
        el("button", { class: "ndmr-btn ndmr-sm", onclick: go }, "Save"),
        el("button", { class: "ndmr-btn ndmr-sm", onclick: () => { this.presetPrompt = null; this.render(); } }, "Cancel"));
    }
    if (this.presetPrompt === "delete") {
      return el("div", { class: "ndmr-presetrow" },
        el("span", { class: "ndmr-presetwarn" }, `Delete "${this.presetName}"? Your RefMod files are not removed.`),
        el("button", { class: "ndmr-btn ndmr-sm danger", onclick: () => this.deletePreset() }, "Delete"),
        el("button", { class: "ndmr-btn ndmr-sm", onclick: () => { this.presetPrompt = null; this.render(); } }, "Cancel"));
    }
    return el("div", { class: "ndmr-presetrow" },
      el("span", { class: "ndmr-presetlbl" }, "preset"),
      this.presetPicker(),
      el("button", { class: "ndmr-btn ndmr-sm", title: "Save this stack, with its weights, under a name",
        onclick: () => { this.presetPrompt = "save"; this.render(); } }, "Save"),
      el("button", { class: "ndmr-btn ndmr-sm", title: "Delete the selected preset",
        onclick: () => { if (!this.presetName) toast("Pick a preset first.", 3000); else { this.presetPrompt = "delete"; this.render(); } } }, "Delete"));
  }

  /** The pack's own picker, like the Media Loader's: search, categories,
   *  rename or clear a category, file a preset from its row. */
  presetPicker() {
    const list = el("div", { class: "ndmr-presetlist" });
    const stop = (e) => e.stopPropagation();
    const filter = el("input", { type: "text", class: "ndmr-presetfilter", placeholder: "Search presets",
      onmousedown: stop, onclick: stop,
      onkeydown: (e) => { if (e.key === "Escape") this.closePresetMenu(); e.stopPropagation(); },
      oninput: () => paint() });
    const catSel = el("select", { class: "ndmr-sel", title: "Show one category", onmousedown: stop, onclick: stop,
      onchange: () => { this._catFilter = catSel.value; this._catRename = false; paint(); } });
    const catBtn = el("button", { class: "ndmr-btn ndmr-sm", title: "Rename or clear the selected category", onmousedown: stop,
      onclick: (e) => { e.stopPropagation(); if (!this._catFilter || this._catFilter === "\u0000none") { toast("Pick a category to manage first.", 3000); return; }
        this._catRename = !this._catRename; paint(); } }, "✎");
    const renameRow = el("div", { class: "ndmr-presetrenamerow" });
    const paintCats = () => {
      catSel.replaceChildren(el("option", { value: "" }, "All categories"),
        ...(this.presetCats || []).map((c) => el("option", { value: c }, c)),
        el("option", { value: "\u0000none" }, "Uncategorised"));
      catSel.value = this._catFilter || "";
      catBtn.classList.toggle("on", !!this._catRename);
    };
    const paintRename = () => {
      if (!this._catRename || !this._catFilter || this._catFilter === "\u0000none") { renameRow.replaceChildren(); return; }
      const input = el("input", { type: "text", class: "ndmr-presetcatnew", value: this._catFilter, onmousedown: stop, onclick: stop,
        onkeydown: (e) => { e.stopPropagation(); if (e.key === "Enter") go(""); if (e.key === "Escape") { this._catRename = false; paint(); } } });
      const go = async (to) => {
        const from = this._catFilter, target = to === "" ? input.value.trim() : to;
        if (to === "" && !target) return;
        try {
          await refmodPresetApi("/category", { from, to: target });
          this._catFilter = to === null ? "" : target; this._catRename = false;
          await this.refreshPresets({ keepOpen: true });
          StackPanel.refreshAllPresets(this);
        } catch (err) { toast(`Couldn't update: ${err.message}`, 5000); }
      };
      renameRow.replaceChildren(input,
        el("button", { class: "ndmr-btn ndmr-sm", onmousedown: stop, onclick: (e) => { e.stopPropagation(); go(""); } }, "Rename"),
        el("button", { class: "ndmr-btn ndmr-sm danger", title: "Remove this category from its presets; the presets stay",
          onmousedown: stop, onclick: (e) => { e.stopPropagation(); this._catFilter = ""; go(null); } }, "Clear"));
    };
    const paint = () => {
      paintCats(); paintRename();
      const q = filter.value.trim().toLowerCase(), cf = this._catFilter || "";
      const hits = this.presets.filter((p) => {
        const cat = p.category || "";
        if (cf === "\u0000none" && cat) return false;
        if (cf && cf !== "\u0000none" && cat !== cf) return false;
        return !q || p.name.toLowerCase().includes(q) || cat.toLowerCase().includes(q);
      });
      if (!hits.length) {
        list.replaceChildren(el("div", { class: "ndmr-presetempty" }, this.presets.length ? "Nothing matches that." : "No presets saved — use Save."));
        return;
      }
      const groups = new Map();
      for (const p of hits) { const k = p.category || ""; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
      const keys = [...groups.keys()].filter(Boolean).sort((a, b) => a.localeCompare(b));
      if (groups.has("")) keys.push("");
      const out = [];
      for (const k of keys) {
        out.push(el("div", { class: "ndmr-presethead" }, k || "Uncategorised"));
        for (const p of groups.get(k)) {
          if (this._catEdit === p.name) { out.push(this.catEditor(p, paint)); continue; }
          out.push(el("div", { class: "ndmr-presetitem" + (p.name === this.presetName ? " on" : ""), onmousedown: stop,
            onclick: (e) => { e.stopPropagation(); this.loadPreset(p.name); } },
            el("span", { class: "ndmr-presetitemname" }, p.name),
            el("span", { class: "ndmr-presetitemn" }, String(p.on ?? p.count ?? "")),
            el("button", { class: "ndmr-presetcatbtn", title: "Change this preset's category", onmousedown: stop,
              onclick: (e) => { e.stopPropagation(); this._catEdit = p.name; paint(); } }, "✎")));
        }
      }
      list.replaceChildren(...out);
    };
    paint();
    const menu = el("div", { class: "ndmr-presetmenu" }, el("div", { class: "ndmr-presetbar" }, filter, catSel, catBtn), renameRow, list);
    const btn = el("button", { class: "ndmr-presetbtn", title: "Load a saved stack",
      onkeydown: (e) => { if (e.key === "Escape" && menu.classList.contains("on")) { this.closePresetMenu(); e.stopPropagation(); } },
      onclick: (e) => { e.stopPropagation(); const open = menu.classList.toggle("on"); btn.classList.toggle("on", open);
        if (open) { setTimeout(() => filter.focus(), 0); this.refreshPresets({ keepOpen: true }); } } },
      this.presetName ? this.presetName + (this.presetDrifted ? " (edited)" : "")
        : (this.presets.length ? "load preset…" : "no presets saved"));
    this._presetMenu = menu; this._presetBtn = btn;
    return el("div", { class: "ndmr-presetwrap" }, btn, menu);
  }

  catEditor(p, paint) {
    const stop = (e) => e.stopPropagation();
    const known = [...(this.presetCats || [])];
    if (p.category && !known.includes(p.category)) known.unshift(p.category);
    const fresh = el("input", { type: "text", class: "ndmr-presetcatnew", placeholder: "new category", style: { display: "none" },
      onmousedown: stop, onclick: stop, onkeydown: (e) => { e.stopPropagation(); if (e.key === "Enter") apply(); if (e.key === "Escape") { this._catEdit = null; paint(); } } });
    const sel = el("select", { class: "ndmr-sel", onmousedown: stop, onclick: stop,
      onchange: () => { const isNew = sel.value === "\u0000new"; fresh.style.display = isNew ? "" : "none"; if (isNew) fresh.focus(); } },
      el("option", { value: "" }, "no category"),
      known.map((c) => el("option", { value: c, selected: c === (p.category || "") }, c)),
      el("option", { value: "\u0000new" }, "(new category…)"));
    sel.value = p.category || "";
    const apply = async () => {
      const category = sel.value === "\u0000new" ? fresh.value.trim() : sel.value;
      try {
        await refmodPresetApi("/meta", { name: p.name, category });
        this._catEdit = null;
        await this.refreshPresets({ keepOpen: true });
        StackPanel.refreshAllPresets(this);
      } catch (err) { toast(`Couldn't file it: ${err.message}`, 5000); }
    };
    return el("div", { class: "ndmr-presetitem editing", onmousedown: stop, onclick: stop },
      el("span", { class: "ndmr-presetitemname" }, p.name), sel, fresh,
      el("button", { class: "ndmr-btn ndmr-sm", onclick: (e) => { e.stopPropagation(); apply(); } }, "Set"),
      el("button", { class: "ndmr-btn ndmr-sm", onclick: (e) => { e.stopPropagation(); this._catEdit = null; paint(); } }, "Cancel"));
  }

  async refresh() {
    try {
      const resp = await api.fetchApi("/nd_h3rl/refmods", { cache: "no-store" });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      this.refreshFrom(data.items || []);
      toast(`Rescanned · ${(data.items || []).length} RefMods on disk`);
    } catch (e) {
      toast(`Couldn't rescan RefMods: ${e.message}`, 5000);
    }
  }
}
StackPanel.seq = 0;
StackPanel.all = new Set();
window.addEventListener("ndh3rl-media-changed", refreshStackLabels);

/* ---------------------------------------------------------- library */

const CREATE_NAME = "NDH3RefModCreate";
const CONCEPTS = ["generic", "identity", "pose_motion", "clothing", "background",
  "voice", "singing", "music_style", "sound_fx", "ambience", "style"];
const SETTINGS_KEY = "ndh3rl.refmod.create";
const NAME_BAD = /[^A-Za-z0-9._ +()\-]+/g;
const cleanName = (t) => String(t || "").replace(NAME_BAD, "_").replace(/^[ ._]+|[ ._]+$/g, "").slice(0, 120);
// Appearance and voice descriptions are drafted into definition lines: one
// line (a break reads as a shot cut), no trailing full stop.
const oneLine = (s) => String(s || "").replace(/\s+/g, " ").trim().replace(/[\s.]+$/, "");
export const DESC_LIMIT = 600;          // ND H3 0.1.1: was 300 (user request); Python agrees (library.DESCRIPTION_LIMIT)
const DESC_RULE = `Keep appearance, voice and retained attributes under ${DESC_LIMIT} characters each.`;
const APPEARANCE_TIP = "Optional. How the subject looks: Draft from RefMods writes it into their definition line. Saved inside the file.";
const VOICE_TIP = "Optional. How the voice sounds: Draft from RefMods adds it to the voice line, and the speaker buttons use it. " +
  "Saved inside the file.";
const RETAINED_TIP = "Optional. Specific small details the model should keep, like a tattoo or a scar: Draft from RefMods " +
  "adds them to the end of the subject's retention note. Saved inside the file.";
const RETAINED_HINT = "Specific small details that should be kept, such as tattoo descriptions, etc.";
const VOICE_SECONDS_TIP = "Seconds kept from the start of a voice you haven't trimmed. A trimmed voice keeps its whole trim. " +
  "A voice costs about 80 tokens a second.";
/** A description field (appearance, retained attributes, voice): a few lines tall,
 *  resizable from its bottom-right corner, up to DESC_LIMIT characters. Saved as one line. */
export function descArea(label, value, hint, onset, title) {
  return el("textarea", { class: "ndmr-ta ndmr-desc", rows: 3, value: value || "", placeholder: hint || "",
    maxLength: DESC_LIMIT, "aria-label": label, title: title || null, spellcheck: true,
    oninput: onset ? (e) => onset(e.target.value) : null });
}
const stem = (f) => cleanName(String(f || "").split("/").pop().replace(/\.[^.]+$/, ""));

const SETTING_RANGES = { ref_resolution: [256, 2048], grid: [2, 64], latent_frames: [1, 1024],
  refinement_steps: [0, 5000], max_tokens: [0, 1048576], audio_max_seconds: [0.5, 600],
  subject_margin: [1.25, 3], subject_blur: [1, 256], subject_background: [0, 100] };
/** A numeric setting kept inside its range; anything unusable becomes the default. */
function clampSetting(key, value, fallback) {
  const r = SETTING_RANGES[key];
  const v = Number(value);
  if (!r || !Number.isFinite(v)) return fallback;
  return Math.min(r[1], Math.max(r[0], v));
}
function loadSettings() {
  const d = { mode: "Full Reference", ref_resolution: 768, grid: 16, latent_frames: 22,
    refinement_steps: 500, max_tokens: 5120, audio_max_seconds: 30, concept_type: "generic",
    fit_mode: "Pad", pad_color: "#FFFFFF",          // ND H3: Pad + white by default (fork: Crop)
    subfolder: "", write_preview: true, videoVae: "", audioVae: "", combine: true,
    // Batch Masking; grow and edge stay null to follow the resolution
    subject_crop: true, subject_margin: 1.75, subject_blur_on: true, subject_blur: 24,
    subject_grow: null, subject_edge: null, subject_keep_all: false, subject_background: 0 };
  let st = d;
  try { st = { ...d, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}")) }; } catch (e) { st = d; }
  // Settings saved by 1.7.0 carry its Clip frames default of 16, which on
  // H3's real frame grid is cut to 5 and stores only 2 frames. Move that one
  // value to the new default once; a number the user chose is left alone.
  if (!(st.v >= 2)) { if (st.latent_frames === 16) st.latent_frames = 22; st.v = 2; }
  // Compressed was the default before and was saved along with every other
  // setting, picked or not. Move everyone to Full once; picking Compressed
  // again is remembered.
  if (!(st.v >= 3)) { st.mode = "Full Reference"; st.v = 3; }
  for (const k of Object.keys(SETTING_RANGES)) st[k] = clampSetting(k, st[k], d[k]);
  if (!["Crop", "Pad", "Stretch"].includes(st.fit_mode)) st.fit_mode = "Pad";
  if (!/^#[0-9a-fA-F]{6}$/.test(st.pad_color)) st.pad_color = "#FFFFFF";
  return st;
}
function saveSettings(st) { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(st)); } catch (e) { /* private mode */ } }

/** Queue a hidden prompt and resolve with each node's output once it has
 *  run. The live connection carries them; /history is asked every few
 *  seconds too, for a message missed in a reconnect. */
export function runHidden(prompt) {
  return new Promise((resolve, reject) => {
    let pid = null, done = false;
    const outputs = {};
    const finish = (err) => {
      if (done) return;
      done = true;
      clearInterval(timer);
      for (const [k, f] of Object.entries(on)) api.removeEventListener(k, f);
      if (err) reject(err); else resolve(outputs);
    };
    const on = {
      executed: (e) => { if (e.detail?.prompt_id === pid) outputs[e.detail.node] = e.detail.output || {}; },
      execution_success: (e) => { if (e.detail?.prompt_id === pid) finish(); },
      execution_error: (e) => {
        if (e.detail?.prompt_id === pid) finish(new Error(e.detail.exception_message || "the job failed; the ComfyUI console has the details"));
      },
      execution_interrupted: (e) => { if (e.detail?.prompt_id === pid) finish(new Error("the job was cancelled")); },
    };
    for (const [k, f] of Object.entries(on)) api.addEventListener(k, f);
    const timer = setInterval(async () => {
      if (!pid) return;
      try {
        const entry = (await (await api.fetchApi(`/history/${pid}`)).json())?.[pid];
        if (!entry?.status || entry.status.completed === undefined) return;
        Object.assign(outputs, entry.outputs || {});
        const err = (entry.status.messages || []).map((m) => m[0] === "execution_error" ? m[1]?.exception_message : "").find(Boolean);
        finish(entry.status.status_str === "success" ? null : new Error(err || "the job failed"));
      } catch (e) { /* server away: ask again */ }
    }, 4000);
    api.fetchApi("/prompt", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, client_id: api.clientId }) })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok || d.error) {
          const errs = Object.values(d.node_errors || {}).flatMap((n) => (n.errors || []).map((x) => x.details || x.message || ""));
          throw new Error((d.error?.message || d.error || `HTTP ${r.status}`) + (errs.length ? `: ${errs.join("; ")}` : ""));
        }
        pid = d.prompt_id;
      })
      .catch(finish);
  });
}

/** What the Create tab did around a RefMod's subject, from the record in
 *  its header, for the library badge and Details. */
function subjectText(r) {
  return [r.word ? `subject “${r.word}”` : "",
    r.crop ? `cropped to it, margin ${r.margin}×` : "",
    r.blur > 0 ? `background blurred ${r.blur} px (grow ${r.grow}, edge ${r.edge})` : "",
    r.background != null ? `stored frames blurred, ${Math.round(r.background * 100)}% of the background kept` : ""]
    .filter(Boolean).join("; ");
}

/** A normalised rect on a picture after it's turned `turn` degrees
 *  clockwise and then mirrored, as the editor shows it. */
function turnRect(r, turn, mirror) {
  for (let k = (((turn || 0) % 360) + 360) % 360 / 90; k > 0; k--) r = { x: 1 - r.y - r.h, y: r.x, w: r.h, h: r.w };
  return mirror ? { ...r, x: 1 - r.x - r.w } : r;
}

/** Media Loader items -> Create sources. Anything the loader can hold. */
export function sourcesFromItems(items, origin) {
  return (Array.isArray(items) ? items : []).filter((it) => it && it.file && it.kind).map((it) => ({
    rec: { ...it }, origin, name: stem(it.name || it.file), use: it.enabled !== false,
    voice: it.kind === "audio" || (it.kind === "video" && !!it.has_audio && (it.audio_mode || "paired") !== "off"),
  }));
}

/** Every Media Loader in the workflow, for the "pull from" control. */
export function loadersInGraph() {
  try {
    return allNodes().filter((n) => n.type === LOADER_NAME).map((n) => {   // was the upstream class name: Pull found nothing
      let items = [];
      items = parseMediaState(n.widgets?.find((w) => w.name === "media_state")?.value || "[]")?.items || [];
      return { node: n, title: n.title || "Media Loader", items: Array.isArray(items) ? items : [] };
    });
  } catch (e) { return []; }
}

const waveCache = new Map();
/** Peaks of an audio file drawn as bars; cached per URL, like the editor's. */
function drawWave(canvas, url) {
  const paint = (peaks) => {
    const w = canvas.width, h = canvas.height, ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, w, h); ctx.fillStyle = "#86b3ee";
    for (let x = 0; x < w; x++) {
      const v = peaks[Math.floor((x / w) * peaks.length)] || 0;
      const bar = Math.max(1, v * (h - 2));
      ctx.fillRect(x, (h - bar) / 2, 1, bar);
    }
  };
  const cached = waveCache.get(url);
  if (cached) { if (cached.then) cached.then(paint).catch(() => {}); else paint(cached); return; }
  const job = fetch(url).then((r) => r.arrayBuffer())
    .then((buf) => new (window.AudioContext || window.webkitAudioContext)().decodeAudioData(buf))
    .then((audio) => {
      const data = audio.getChannelData(0), buckets = 160, step = Math.floor(data.length / buckets) || 1, peaks = [];
      for (let i = 0; i < buckets; i++) {
        let peak = 0;
        for (let j = 0; j < step; j += 8) { const v = Math.abs(data[i * step + j] || 0); if (v > peak) peak = v; }
        peaks.push(peak);
      }
      waveCache.set(url, peaks); return peaks;
    });
  waveCache.set(url, job);
  job.then(paint).catch(() => waveCache.delete(url));
}

/* Per-frame token cost of a still under each mode, from the same rules the
 * encoder applies: scale the short edge down to `res` (never up), round to
 * /32, lift to a 320 px floor, then the VAE's 16x downsample and the DiT's
 * 2x2 patch. So Full = (H/32)*(W/32); Compressed is the pooled grid. */
/** Python's round(): halves go to the even neighbour. */
const pyRound = (x) => { const f = Math.floor(x), d = x - f; return d > 0.5 || (d === 0.5 && f % 2) ? f + 1 : f; };
function stillSize(w, h, res) {
  let s = Math.min(1, res / Math.min(w, h));
  let tw = Math.max(32, pyRound(w * s / 32) * 32), th = Math.max(32, pyRound(h * s / 32) * 32);
  if (Math.min(tw, th) < 320) {
    s = 320 / Math.min(tw, th);
    tw = Math.max(320, pyRound(tw * s / 32) * 32); th = Math.max(320, pyRound(th * s / 32) * 32);
  }
  return [tw, th];
}
function fullTokens(w, h, res) {
  const [tw, th] = stillSize(w, h, res);
  return (th / 32) * (tw / 32);
}
function compressedTokens(w, h, res, grid) {
  const aspect = h / w, even = (v) => Math.max(2, pyRound(v / 2) * 2);
  const [gh, gw] = aspect >= 1 ? [grid, grid / aspect] : [grid * aspect, grid];
  return (even(gh) / 2) * (even(gw) / 2);
}

/* ---- stack fit preview --------------------------------------------------
 * In a stack every frame takes the first source's shape. Full cover-crops
 * the others to it (edges cut off); Compressed pools them to the same grid
 * (edges trimmed to the first photo's shape). These draw exactly that, from the picture the
 * encoder will get: the loader's turn, mirror and crop applied first. */

const frameCache = new Map();
/** A drawable for a picture, or for a clip's frame at its trim start. */
function loadDrawable(rec) {
  const key = `${rec.file}|${rec.kind === "video" ? (Number(rec.trim?.start) || 0) : ""}`;
  if (frameCache.has(key)) return frameCache.get(key);
  const job = new Promise((resolve, reject) => {
    if (rec.kind === "picture") {
      const im = new Image();
      im.onload = () => resolve(im); im.onerror = reject; im.src = viewURL(rec.file);
    } else {
      const v = document.createElement("video");
      v.muted = true; v.preload = "auto"; v.playsInline = true;
      v.onloadeddata = () => { try { v.currentTime = (Number(rec.trim?.start) || 0) + 0.01; } catch (_) { resolve(v); } };
      v.onseeked = () => resolve(v); v.onerror = reject; v.src = viewURL(rec.file);
    }
  });
  frameCache.set(key, job);
  job.catch(() => frameCache.delete(key));
  return job;
}

/** The encoder's view of a source, as a canvas: turned, mirrored, cropped. */
function effectiveCanvas(src, rec, cap = 480) {
  const sw = src.naturalWidth || src.videoWidth, sh = src.naturalHeight || src.videoHeight;
  const turn = ((parseInt(rec.rotate, 10) || 0) % 360 + 360) % 360;
  const k = Math.min(1, cap / Math.max(sw, sh));
  const w = sw * k, h = sh * k;
  const rw = turn % 180 ? h : w, rh = turn % 180 ? w : h;
  const turned = document.createElement("canvas");
  turned.width = Math.max(1, Math.round(rw)); turned.height = Math.max(1, Math.round(rh));
  const g = turned.getContext("2d");
  g.translate(turned.width / 2, turned.height / 2);
  if (rec.mirror) g.scale(-1, 1);
  g.rotate((turn * Math.PI) / 180);
  g.drawImage(src, -w / 2, -h / 2, w, h);
  const c = rec.crop;
  if (!c) return turned;
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(turned.width * (c.w || 1)));
  out.height = Math.max(1, Math.round(turned.height * (c.h || 1)));
  out.getContext("2d").drawImage(turned, (c.x || 0) * turned.width, (c.y || 0) * turned.height,
    out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

/** How a source fits the stack's frame: what share is cut (Full) or how
 *  along which axis. Both modes trim. */
function fitOf(aspect, target) {
  if (!target) return null;
  const A = target.aspect;
  if (target.fitMode === "Stretch") return { kind: "stretch", keep: 1, axis: "none" };
  if (target.fitMode === "Pad") return { kind: "pad", keep: 1, axis: "none" };
  // Both modes trim: the photo is scaled to cover the first one's frame and
  // the overhang is cut off. Nothing is squeezed any more.
  return aspect > A ? { kind: "trim", axis: "width", keep: A / aspect }
                    : { kind: "trim", axis: "height", keep: aspect / A };
}
function fitCaption(fit) {
  if (!fit) return "Fits the frame";
  if (fit.kind === "pad") return "Padded to the first source's aspect ratio";
  if (fit.kind === "stretch") return "Stretched to the first source's aspect ratio";
  if (fit.keep > 0.97) return "Fits the frame";
  return `Edges trimmed: ${Math.round((1 - fit.keep) * 100)}% of the ${fit.axis}`;
}

/** Draw a source onto a canvas of any size. With a stack target the
 *  picture is shown as the stack will use it (trimmed parts shaded);
 *  without one, or for the first photo, it is shown
 *  whole. Always the encoder's view: turn, mirror and crop applied. */
function drawFit(cv, rec, target, isFirst) {
  return loadDrawable(rec).then((src) => {
    const img = effectiveCanvas(src, rec, Math.max(cv.width, cv.height));
    const g = cv.getContext("2d"), W = cv.width, H = cv.height, lw = Math.max(2, W / 160);
    g.fillStyle = "#101317"; g.fillRect(0, 0, W, H);
    const aspect = img.width / img.height;
    const fitBox = (a) => { const s = Math.min(W / a, H); const bw = s * a, bh = s; return [(W - bw) / 2, (H - bh) / 2, bw, bh]; };
    const outline = (x, y, w, h) => {
      g.save(); g.strokeStyle = "#71a6eb"; g.lineWidth = lw; g.setLineDash([lw * 3, lw * 2]);
      g.strokeRect(x + lw / 2, y + lw / 2, w - lw, h - lw); g.restore();
    };
    if (isFirst || !target) {
      const [x, y, w, h] = fitBox(aspect);
      g.drawImage(img, x, y, w, h);
      if (isFirst && target) outline(x, y, w, h);
      return;
    }
    const fit = fitOf(aspect, target);
    if (fit.kind === "pad" || fit.kind === "stretch") {
      const [x, y, w, h] = fitBox(target.aspect);
      g.fillStyle = target.padColor || "#FFFFFF";
      g.fillRect(x, y, w, h);
      if (fit.kind === "stretch") g.drawImage(img, x, y, w, h);
      else {
        const scale = Math.min(w / img.width, h / img.height);
        const iw = img.width * scale, ih = img.height * scale;
        g.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
      }
      outline(x, y, w, h);
      return;
    }
    const [x, y, w, h] = fitBox(aspect);
    g.drawImage(img, x, y, w, h);
    const kw = fit.axis === "width" ? w * fit.keep : w, kh = fit.axis === "height" ? h * fit.keep : h;
    const kx = x + (w - kw) / 2, ky = y + (h - kh) / 2;
    g.fillStyle = "rgba(8,10,14,.72)";
    if (fit.axis === "width") { g.fillRect(x, y, kx - x, h); g.fillRect(kx + kw, y, x + w - (kx + kw), h); }
    else { g.fillRect(x, y, w, ky - y); g.fillRect(x, ky + kh, w, y + h - (ky + kh)); }
    outline(kx, ky, kw, kh);
  }).catch(() => {
    const g = cv.getContext("2d"); g.fillStyle = "#6b7484"; g.font = `${Math.round(cv.width / 14)}px ui-monospace,monospace`;
    g.textAlign = "center"; g.fillText("no preview", cv.width / 2, cv.height / 2);
  });
}

/* ---- hover pop-up: a larger look at a tile ------------------------------ */
let peekEl = null, peekTimer = null;
export function hidePeek() {
  clearTimeout(peekTimer); peekTimer = null;
  if (peekEl) { peekEl.querySelectorAll("video").forEach((v) => v.pause()); peekEl.remove(); peekEl = null; }
}
/** Show `fill(box)` in a pop-up beside `tile` after a short hover. */
function attachPeek(tile, fill, caption) {
  tile.addEventListener("mouseenter", () => {
    clearTimeout(peekTimer);
    peekTimer = setTimeout(() => {
      hidePeek();
      const box = el("div", { class: "ndh3rl-root ndmr-peekbig" });
      const stage = el("div", { class: "ndmr-peekstage" });
      box.append(stage);
      const cap = typeof caption === "function" ? caption() : caption;
      if (cap) box.append(el("div", { class: "ndmr-peekcap" }, cap));
      fill(stage);
      document.body.append(box);
      const r = tile.getBoundingClientRect(), b = box.getBoundingClientRect();
      const gap = 12;
      let left = r.right + gap;
      if (left + b.width > window.innerWidth - 8) left = r.left - gap - b.width;
      left = Math.max(8, left);
      const top = Math.max(8, Math.min(r.top + r.height / 2 - b.height / 2, window.innerHeight - b.height - 8));
      box.style.left = `${left}px`; box.style.top = `${top}px`;
      peekEl = box;
    }, 220);
  });
  tile.addEventListener("mouseleave", hidePeek);
  tile.addEventListener("mousedown", hidePeek);
}
const PEEK_W = 880, PEEK_H = 660;          // canvas backing; shown at half size

/** Tile for a stacked source, with a larger pop-up on hover. */
export function fitPreview(rec, target, isFirst, caption) {
  const box = el("div", { class: "ndmr-sprev" });
  const cv = el("canvas", { width: 320, height: 200 });
  box.append(cv);
  drawFit(cv, rec, target, isFirst);
  attachPeek(box, (stage) => {
    const big = el("canvas", { width: PEEK_W, height: PEEK_H, class: "ndmr-peekcanvas" });
    stage.append(big); drawFit(big, rec, target, isFirst);
  }, caption);
  return box;
}

/** What a Create source looks like: the whole picture, a clip's frame at
 *  its trim start, or the waveform. Pictures and clips open a larger
 *  pop-up on hover (a clip plays there, from its trim). */
export function sourcePreview(rec, caption) {
  const url = viewURL(rec.file);
  const box = el("div", { class: "ndmr-sprev" });
  if (rec.kind === "picture") {
    const cv = el("canvas", { width: 320, height: 200 });
    box.append(cv); drawFit(cv, rec, null, false);
    attachPeek(box, (stage) => {
      const big = el("canvas", { width: PEEK_W, height: PEEK_H, class: "ndmr-peekcanvas" });
      stage.append(big); drawFit(big, rec, null, false);
    }, caption);
  } else if (rec.kind === "video") {
    const start = Number(rec.trim?.start) || 0, end = rec.trim?.end != null ? Number(rec.trim.end) : null;
    const v = el("video", { src: url, muted: true, preload: "metadata", playsInline: true,
      onloadedmetadata: (e) => { try { e.target.currentTime = start + 0.01; } catch (_) {} } });
    box.append(v, el("span", { class: "ndmr-sprevtag" }, "▶ hover"));
    attachPeek(box, (stage) => {
      const big = el("video", { src: url, muted: true, autoplay: true, loop: end == null, playsInline: true, class: "ndmr-peekvideo",
        onloadedmetadata: (e) => { try { e.target.currentTime = start; } catch (_) {} },
        ontimeupdate: (e) => { if (end != null && e.target.currentTime >= end) { e.target.currentTime = start; e.target.play().catch(() => {}); } } });
      stage.append(big);
    }, caption);
  } else {
    const cv = el("canvas", { width: 220, height: 56 });
    box.append(cv, el("audio", { src: url, controls: true, preload: "none" }));
    setTimeout(() => drawWave(cv, url), 0);
  }
  return box;
}

/** Unfinished Create-tab work, held while the library is closed so that
 *  opening it again — Browse library…, Create…, an empty slot, a loader's
 *  menu — lands back where you left off. In memory for the session only:
 *  a page reload starts clean. */
let libDraft = null;

/**
 * The RefMod library: curate what is on disk, create new ones.
 * `panel` is the stack panel that opened it (null when opened from a loader
 * or the canvas); `opts.sources` seeds the Create tab, `opts.tab` picks the
 * tab to open on, `opts.select` opens the library on one RefMod's details.
 */
export function openLibrary(panel, opts = {}) {
  injectCSS();
  let items = [], roots = [], packInstalled = true;
  const resume = libDraft;       // work in progress from a library that was closed
  libDraft = null;
  // Asking for a RefMod's details opens the library; otherwise the caller's
  // own tab wins (Create…, a loader sending media), and an unfinished draft
  // brings you back to the tab you were on.
  const view = { folder: "all", kind: "all", q: "", sort: "name",
    tab: opts.select ? "library" : (opts.tab || resume?.tab || "library"), selected: null };
  const st = loadSettings();
  const sources = sourcesFromItems(opts.sources || [], opts.origin || "Media Loader");
  const highlight = new Set();
  let vaes = [];
  const jobs = [];               // { prompt_id, names, status, msg, progress }

  /* ---- chrome */
  const tabBtn = (id, label) => el("button", { class: "ndmr-tab" + (view.tab === id ? " on" : ""),
    onclick: () => { view.tab = id; paintTabs(); } }, label);
  const tabs = el("div", { class: "ndmr-tabs" });
  const summary = el("small", {}, "Loading…");
  const close = () => {
    window.removeEventListener("keydown", onKey); window.removeEventListener("paste", onPaste, true);
    unhook(); hidePeek(); overlay.remove(); keepDraft(); gone = true;
  };
  const onKey = (e) => {
    if (e.key !== "Escape" || document.querySelector(".ndml-tmover")) return;   // the crop editor handles its own
    e.stopPropagation(); close();
  };
  window.addEventListener("keydown", onKey);
  // Ctrl+V adds pictures, clips and audio to Create, as a drop does; the
  // library is modal, so nothing pasted over it lands on the canvas behind
  const onPaste = (e) => {
    e.stopPropagation();
    const files = pastedFiles(e);
    if (!files.length) return;
    e.preventDefault();
    if (view.tab !== "create") { view.tab = "create"; paintTabs(); }
    addFiles(files);
  };
  window.addEventListener("paste", onPaste, true);
  const libraryPane = el("div", { class: "ndmr-pane" });
  const createPane = el("div", { class: "ndmr-pane" });
  // The library's own window and text size; its text size wins over the Prompt Builder's inside it.
  const scale = loadScale(LIBRARY_SCALE_KEY, "window");
  const scaleMenu = sizeMenu(scale, "window", "Window size", "Remembered for the library",
    () => { saveScale(LIBRARY_SCALE_KEY, scale); applyScale(); });
  const scaleBtn = el("button", { class: "ndmr-btn", title: "Window and text size",
    onclick: (e) => { e.stopPropagation(); scaleBtn.classList.toggle("on", scaleMenu.classList.toggle("on")); } }, "⤡ Size");
  const modal = el("div", { class: "ndmr-modal", role: "dialog", "aria-label": "RefMod library",
      onmousedown: (e) => { if (!e.target.closest(".ndmr-scalewrap")) { scaleMenu.classList.remove("on"); scaleBtn.classList.remove("on"); } } },
    el("div", { class: "ndmr-head" }, el("strong", {}, "RefMod library"), summary, tabs, el("span", { class: "ndmr-grow" }),
      el("span", { class: "ndmr-scalewrap" }, scaleBtn, scaleMenu),
      el("button", { class: "ndmr-btn", onclick: () => load(true) }, "Refresh"),
      el("button", { class: "ndmr-btn", onclick: close }, "Close")),
    libraryPane, createPane);
  const applyScale = () => {
    modal.style.width = `min(${Math.round(1100 * scale.window)}px, 95vw)`;
    modal.style.height = `min(${Math.round(760 * scale.window)}px, 92vh)`;
    modal.style.setProperty("--ndmh3-fs", String(scale.text));
  };
  if (opts.scale != null) scale.window = Number(opts.scale) || 1;   // ndApi.openWindow (not saved unless changed)
  applyScale();
  const overlay = el("div", { class: "ndmr-overlay ndh3rl-root", onmousedown: (e) => { if (e.target === overlay) close(); } }, modal);
  if (opts.vars) applyTheme(overlay, opts.vars);
  (opts.host || document.body).append(overlay);
  overlay.addEventListener("scroll", hidePeek, true);

  // Files dropped anywhere on the dialog, or on the dimmed page around it,
  // go to the Create tab. Taking the event here also stops the browser from
  // opening the file and ComfyUI from reading a PNG as a workflow.
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  let dragDepth = 0;
  const setDropping = (on) => modal.classList.toggle("dropping", on);
  overlay.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); e.stopPropagation();
    if (++dragDepth === 1) setDropping(true);
  });
  overlay.addEventListener("dragover", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
    // A drag from a file manager can enter before it says it holds files,
    // so the enter above didn't count it: light up on the next move instead.
    if (!dragDepth) { dragDepth = 1; setDropping(true); }
  });
  overlay.addEventListener("dragleave", (e) => {
    if (!hasFiles(e)) return;
    e.stopPropagation();
    if (--dragDepth <= 0) { dragDepth = 0; setDropping(false); }
  });
  overlay.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); e.stopPropagation();
    dragDepth = 0; setDropping(false);
    const list = [...(e.dataTransfer?.files || [])];
    if (!list.length) return;
    if (view.tab !== "create") { view.tab = "create"; paintTabs(); }
    addFiles(list);
  });
  function paintTabs() {
    setChildren(tabs, tabBtn("library", "Library"),
      tabBtn("create", editing ? `Editing ${editing.it.label}` : `Create${sources.length ? ` (${sources.length})` : ""}`));
    libraryPane.hidden = view.tab !== "library";
    createPane.hidden = view.tab !== "create";
    if (view.tab === "create") paintCreate();
  }

  /* ---- library tab */
  const search = el("input", { class: "ndmr-search", type: "search",
    placeholder: "Search names, folders and descriptions", "aria-label": "Search RefMods",
    oninput: (e) => { view.q = e.target.value; drawGrid(); } });
  const seg = el("div", { class: "ndmr-seg", role: "group" },
    [["all", "All"], ["image", "Image"], ["video", "Video"], ["audio", "Audio"]].map(([k, t]) =>
      el("button", { class: k === "all" ? "on" : "", onclick: (e) => {
        view.kind = k; seg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === e.target)); drawGrid();
      } }, t)));
  const sort = el("select", { class: "ndmr-sel", onchange: (e) => { view.sort = e.target.value; drawGrid(); } },
    el("option", { value: "name" }, "Name"), el("option", { value: "tokens" }, "Token cost"),
    el("option", { value: "folder" }, "Folder"), el("option", { value: "new" }, "Newest"));
  const folders = el("nav", { class: "ndmr-folders", "aria-label": "Folders" });
  const grid = el("div", { class: "ndmr-grid" }, el("div", { class: "ndmr-status" }, "Scanning RefMod folders…"));
  const inspector = el("aside", { class: "ndmr-inspector", hidden: true });
  const body = el("div", { class: "ndmr-body" }, folders, grid, inspector);
  // ND H3 0.1.1: the sidebar's left edge resizes it; the width is remembered (Library and Create apart)
  const sideGrip = attachSideResizer(body, inspector, { key: "ndh3rl.refmod.sideLibrary", varName: "--ndmr-side-lib", def: 300 });
  const framesBtn = el("button", { class: "ndmr-btn", hidden: true, onclick: async () => {
    framesBtn.disabled = true; await storeFrames(items.filter(needsFrames)); paintFramesBtn();
  } });
  setChildren(libraryPane, el("div", { class: "ndmr-bar" }, search, seg, sort, framesBtn, eyeButton()), body);

  const kindsOf = (it) => [it.visual?.kind, it.audio && "audio"].filter(Boolean);
  const tokensOf = (it) => (it.visual?.tokens || 0) + (it.audio?.tokens || 0);
  const files = (it) => [it.visual?.file, it.audio?.file].filter(Boolean);
  const filesShort = (it) => files(it).map((f) => f.split("/").pop()).join(" + ");
  const byName = (name) => items.find((i) => i.name === name);
  /** A RefMod already goes by this folder and name, ignoring case. */
  const nameTaken = (name) => items.some((i) => i.name.toLowerCase() === name.toLowerCase());

  function drawFolders() {
    const counts = {};
    items.forEach((it) => { counts[it.folder] = (counts[it.folder] || 0) + 1; });
    const names = Object.keys(counts).sort((a, b) => a.localeCompare(b));
    setChildren(folders,
      el("div", { class: "ndmr-fh" }, "Folders"),
      [["all", items.length], ...names.map((n) => [n, counts[n]])].map(([n, c]) =>
        el("button", { class: view.folder === n ? "on" : "", onclick: () => { view.folder = n; drawFolders(); drawGrid(); } },
          el("span", {}, n === "all" ? "All RefMods" : (n || "(root)")), el("span", {}, String(c)))),
      el("div", { class: "ndmr-roots" }, roots.length ? roots.map((r) => el("div", {}, r)) : "no RefMod folders registered"));
    const pairs = items.filter((it) => it.paired).length;
    summary.textContent = `${items.length} RefMods · ${pairs} pair${pairs === 1 ? "" : "s"}`;
  }

  function drawGrid() {
    const q = view.q.trim().toLowerCase();
    let list = items.filter((it) => (view.folder === "all" || it.folder === view.folder)
      && (view.kind === "all" || kindsOf(it).includes(view.kind))
      && (!q || [it.label, it.name, it.folder, it.desc, it.subject_name, it.appearance, it.voice_description, it.retained_attributes, filesShort(it)].join(" ").toLowerCase().includes(q)));
    list.sort((a, b) => view.sort === "tokens" ? tokensOf(a) - tokensOf(b)
      : view.sort === "folder" ? (a.folder + a.label).localeCompare(b.folder + b.label)
      : view.sort === "new" ? (b.mtime || 0) - (a.mtime || 0) : a.label.localeCompare(b.label));
    if (!list.length) {
      setChildren(grid, el("div", { class: "ndmr-status" }, items.length
        ? `No RefMods match “${view.q}”${view.folder === "all" ? "" : ` in ${view.folder}`}.`
        : "No RefMods yet. Use the Create tab to make one from a picture, clip or voice."));
      return;
    }
    setChildren(grid, list.map((it) => card(it)));
  }

  function card(it) {
    const inStack = panel ? panel.state.picks.filter((p) => p.name === it.name).length : 0;
    const b = [];
    if (it.visual) b.push(el("span", { class: `ndmr-b ${KIND[it.visual.kind]?.cls || "pic"}` }, `${it.visual.kind} · ${fmt(it.visual.tokens)} tok`));
    if (it.audio) b.push(el("span", { class: "ndmr-b aud" }, `audio ${Number(it.audio.seconds || 0).toFixed(1)} s · ${fmt(it.audio.tokens)} tok`));
    if (it.audio && Number(it.audio.seconds || 0) < 0.5) b.push(el("span", { class: "ndmr-b warn",
      title: "This voice is shorter than half a second — effectively silent. Recreate it and check the audio's trim." }, "voice empty"));
    if (it.paired) b.push(el("span", { class: "ndmr-b pair" }, "pair"));
    if (it.subject_name) b.push(el("span", { class: "ndmr-b", title: "Subject name used in prompts" }, `name \u00b7 ${it.subject_name}`));
    if (it.bundle) b.push(el("span", { class: "ndmr-b pair", title: "A single-file bundle made by ComfyUI-MiniMaxH3Mod. " +
      "Its first look and first voice are used here. Editing it saves a copy; the bundle itself isn't changed." },
      `bundle · ${it.bundle} member${it.bundle === 1 ? "" : "s"}`));
    if (it.visual) b.push(el("span", { class: "ndmr-b",
      title: it.visual.mode === "encode"
        ? "Full: keeps the most detail. Heavier to use."
        : "Compressed: keeps the overall look, not the fine detail. Lighter to use." },
      `${it.visual.mode === "encode" ? "full" : "compressed"} ${it.visual.t > 1 ? `${it.visual.t} fr · ` : ""}${it.visual.h}×${it.visual.w}`));
    const sb = it.visual?.subject_blur;
    if (sb && (sb.blur > 0 || sb.background != null || sb.crop)) b.push(el("span", { class: "ndmr-b", title: subjectText(sb) },
      sb.blur > 0 || sb.background != null ? "bg blurred" : "subject crop"));
    if (it.visual?.embedded_audio_ignored) b.push(el("span", { class: "ndmr-b warn",
      title: "Audio stored inside the visual file (fork format) is ignored." }, "embedded audio ignored"));
    const thumb = it.preview
      ? el("img", { src: previewURL(it.preview) + `&v=${it.mtime || 0}`, alt: "", loading: "lazy" })
      : `${KIND[it.visual?.kind || "audio"]?.short || "REF"} · no preview image`;
    // 0.1.2 (D11.18): no Details button (a click on the card selects it); Add sits at the card's bottom.
    const actions = [];
    if (panel) actions.push(el("button", { class: "ndmr-btn primary", onclick: (e) => { e.stopPropagation(); panel.add(it); drawGrid(); },
      title: inStack ? "Already in the stack — adds another copy" : "Add to the stack" },
      inStack ? "✓ Add again" : "Add"));
    return el("article", { class: "ndmr-card" + (inStack ? " instack" : "") + (view.selected === it.name ? " selected" : "")
        + (highlight.has(it.name) ? " new" : "") + (it.nsfw ? " nsfw" : ""),
      dataset: { name: it.name }, onclick: () => select(it.name) },
      el("div", { class: "ndmr-cthumb" }, thumb, it.nsfw ? nsfwTag() : null),
      el("div", { class: "ndmr-cbody" },
        el("div", { class: "ndmr-cname" }, el("span", { title: it.name }, it.label), el("span", { class: "ndmr-cfolder" }, it.folder)),
        el("div", { class: "ndmr-badges" }, b),
        el("div", { class: "ndmr-cdesc" }, it.desc || ""),
        el("div", { class: "ndmr-cfiles" }, filesShort(it)),
        actions.length ? el("div", { class: "ndmr-cactions" }, actions) : null));
  }

  function select(name) {
    view.selected = name == null || view.selected === name ? null : name;
    body.classList.toggle("withinspector", !!view.selected);
    inspector.hidden = !view.selected;
    drawGrid();
    if (view.selected) paintInspector();
  }

  /** Show one RefMod's details and scroll its card into view — a click on a
   *  stack card's thumbnail or name. Folder and search are cleared so the
   *  card is on the grid whatever the library was last filtered to. */
  function reveal(name) {
    if (!byName(name)) { toast(`${name.split("/").pop()} isn't in the library any more.`, 5000); return; }
    if (view.folder !== "all") { view.folder = "all"; drawFolders(); }
    if (view.q) { view.q = ""; search.value = ""; }
    if (view.kind !== "all") { view.kind = "all"; seg.querySelectorAll("button").forEach((b, i) => b.classList.toggle("on", i === 0)); }
    if (view.selected !== name) select(name); else drawGrid();
    const card = [...grid.children].find((c) => c.dataset?.name === name);
    card?.scrollIntoView({ block: "center" });
  }

  /* ---- inspector: rename / move / describe / preview / delete */
  function paintInspector() {
    const it = byName(view.selected);
    if (!it) { inspector.hidden = true; body.classList.remove("withinspector"); return; }
    const nameIn = el("input", { class: "ndmr-search", value: it.label, "aria-label": "RefMod name" });
    const subjIn = el("input", { class: "ndmr-search", value: it.subject_name || "", placeholder: "e.g. Bob",
      "aria-label": "Subject name", oninput: keepNameChars, title: "One word used in prompts. Draft from RefMods names the subject this, " +
        "and !Name stands for it. The RefMod's own name and description stay yours and never go into a prompt." });
    const appIn = descArea("Appearance", it.appearance, "auburn hair, a freckled face and a green coat", null, APPEARANCE_TIP);
    const keepIn = it.visual ? descArea("Retained attributes", it.retained_attributes, RETAINED_HINT, null, RETAINED_TIP) : null;
    const voiceIn = it.audio ? descArea("Voice", it.voice_description, "low, husky voice with a slow, warm pace", null, VOICE_TIP) : null;
    const folderIn = el("input", { class: "ndmr-search", value: it.folder, placeholder: "(root)", "aria-label": "Folder" });
    const descIn = el("textarea", { class: "ndmr-ta", rows: 3, "aria-label": "Description" }, it.desc || "");
    const conceptIn = el("select", { class: "ndmr-sel" }, CONCEPTS.map((c) => el("option", { value: c, selected: c === it.concept }, c)));
    const status = el("div", { class: "ndmr-istatus" });
    const say = (m, err) => { status.textContent = m; status.classList.toggle("err", !!err); };
    const chanRow = (label, c) => c ? el("div", { class: "ndmr-irow" }, el("span", {}, label),
      el("span", {}, [c.kind, c.kind === "audio" ? `${Number(c.seconds || 0).toFixed(1)} s` : `${c.t > 1 ? `${c.t} fr · ` : ""}${c.h}×${c.w}`,
        `${fmt(c.tokens)} tok`, c.mode === "encode" ? "full" : c.mode ? "compressed" : "", c.pool ? `pool ${c.pool}` : "",
        c.steps ? `${c.steps} steps` : "", c.source_shape ? `from ${c.source_shape}` : ""].filter(Boolean).join(" · "))) : null;
    const pvInput = el("input", { type: "file", accept: "image/*", style: { display: "none" }, onchange: async (e) => {
      const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
      const fd = new FormData(); fd.append("stem", it.preview || it.name); fd.append("file", f);
      try {
        const r = await postApi("/nd_h3rl/refmods/set_preview", { body: fd });
        const d = await r.json(); if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
        say("Preview replaced."); await load(true);
      } catch (err) { say(`Couldn't set the preview: ${err.message}`, true); }
    } });
    let confirmDel = false;
    const delBtn = el("button", { class: "ndmr-btn danger", onclick: async () => {
      if (!confirmDel) { confirmDel = true; delBtn.textContent = `Really delete ${files(it).length} file${files(it).length === 1 ? "" : "s"}?`; return; }
      try {
        const r = await postApi("/nd_h3rl/refmods/delete", { headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ files: files(it), preview: it.preview, name: it.name }) });
        const d = await r.json(); if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
        toast(`Deleted ${it.label}`);
        // Close the details panel along with the selection: clearing the
        // selection alone left the panel up, still asking to confirm.
        select(null);
        await load(true);
        if (panel) panel.refresh();
      } catch (err) { say(`Couldn't delete: ${err.message}`, true); confirmDel = false; delBtn.textContent = "Delete"; }
    } }, "Delete");
    const saveBtn = el("button", { class: "ndmr-btn primary", onclick: async () => {
      const newName = cleanName(nameIn.value), newFolder = folderIn.value.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
      if (!newName) { say("Give it a name.", true); return; }
      const target = newFolder ? `${newFolder}/${newName}` : newName;
      try {
        let renamed = false;
        const subj = subjIn.value.trim();
        if (subj && !/^[A-Za-z][\w-]{0,39}$/.test(subj)) { say("A subject name is one word: letters, digits, - and _, starting with a letter.", true); return; }
        const app = oneLine(appIn.value), voi = voiceIn ? oneLine(voiceIn.value) : (it.voice_description || "");
        const kept = keepIn ? oneLine(keepIn.value) : (it.retained_attributes || "");
        if (app.length > DESC_LIMIT || voi.length > DESC_LIMIT || kept.length > DESC_LIMIT) { say(DESC_RULE, true); return; }
        if ((descIn.value || "") !== (it.desc || "") || conceptIn.value !== it.concept || subj !== (it.subject_name || "")
            || app !== (it.appearance || "") || voi !== (it.voice_description || "") || kept !== (it.retained_attributes || "")) {
          const r = await postApi("/nd_h3rl/refmods/meta", { headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ files: files(it), description: descIn.value, concept_type: conceptIn.value, subject_name: subj,
              appearance: app, voice_description: voi, retained_attributes: kept }) });
          const d = await r.json(); if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
        }
        if (target !== it.name) {
          const r = await postApi("/nd_h3rl/refmods/rename", { headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ files: files(it), preview: it.preview, new_name: target, name: it.name }) });
          const d = await r.json(); if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
          renamed = true;
          if (panel) panel.state.picks.forEach((p) => {
            if (p.name !== it.name) return;
            p.name = target; p.label = newName;
            for (const k of ["visual", "audio"]) {
              if (!p[k]) continue;
              // a bundle member is "<file>#<index>": the file part moved
              const [base, idx] = String(p[k].file).split("#");
              if (d.moved[base]) p[k].file = d.moved[base] + (idx != null ? `#${idx}` : "");
            }
          });
        }
        say("Saved."); toast(`Saved ${newName}`);
        view.selected = renamed ? target : it.name;
        await load(true);
        if (panel) { panel.write(); panel.refresh(); }
      } catch (err) { say(`Couldn't save: ${err.message}`, true); }
    } }, "Save changes");
    setChildren(inspector, sideGrip,
      el("div", { class: "ndmr-ithumb" + (it.nsfw ? " nsfw" : "") }, it.preview
        ? el("img", { src: previewURL(it.preview) + `&v=${it.mtime || 0}`, alt: "" })
        : el("span", {}, `${KIND[it.visual?.kind || "audio"]?.short || "REF"} · no preview`), it.nsfw ? nsfwTag() : null),
      el("div", { class: "ndmr-iactions" },
        el("button", { class: "ndmr-btn", onclick: () => pvInput.click() }, it.preview ? "Replace preview" : "Add preview"), pvInput,
        panel ? el("button", { class: "ndmr-btn", onclick: () => { panel.add(it); drawGrid(); } }, "Add to stack") : null),
      el("div", { class: "ndmr-iactions" }, markButton(it, "/nd_h3rl/refmods/nsfw", { name: it.name }, say,
        () => { drawGrid(); paintInspector(); })),
      el("label", { class: "ndmr-ilabel" }, "RefMod name", nameIn),
      el("label", { class: "ndmr-ilabel" }, "Folder", folderIn),
      el("label", { class: "ndmr-ilabel" }, "Description", descIn),
      el("label", { class: "ndmr-ilabel" }, "Concept", conceptIn),
      el("label", { class: "ndmr-ilabel" }, "Subject name", subjIn,
        el("span", { class: "ndmr-dim ndmr-numhint" }, "Used in prompts \u2014 optional, one word")),
      el("label", { class: "ndmr-ilabel", title: APPEARANCE_TIP }, "Appearance", appIn,
        el("span", { class: "ndmr-dim ndmr-numhint" }, "Drafted into the subject's line \u2014 optional")),
      keepIn ? el("label", { class: "ndmr-ilabel", title: RETAINED_TIP }, "Retained attributes", keepIn,
        el("span", { class: "ndmr-dim ndmr-numhint" }, "Drafted into retention_analysis \u2014 optional")) : null,
      voiceIn ? el("label", { class: "ndmr-ilabel", title: VOICE_TIP }, "Voice", voiceIn,
        el("span", { class: "ndmr-dim ndmr-numhint" }, "Drafted onto the voice line \u2014 optional")) : null,
      el("div", { class: "ndmr-idetails" }, chanRow("Look", it.visual), chanRow("Voice", it.audio),
        it.visual?.subject_blur && subjectText(it.visual.subject_blur)
          ? el("div", { class: "ndmr-irow" }, el("span", {}, "Subject"), el("span", {}, subjectText(it.visual.subject_blur))) : null,
        el("div", { class: "ndmr-irow" }, el("span", {}, "Files"), el("span", { class: "ndmr-cfiles" }, files(it).join("\n")))),
      storedSection(it),
      el("div", { class: "ndmr-iactions" }, saveBtn, delBtn),
      status);
  }

  /* ---- inspect: decode what's stored, through the queue */
  const INSPECT_NAME = "NDH3RefModInspect";
  const inspectJobs = new Map();          // prompt_id -> { name, images, audio, done }
  const inspectResults = new Map();       // item name -> last finished job
  const inspectView = new Map();          // item name -> "frames" | "video"
  const EDIT_NAME = "NDH3RefModEdit";
  const SUBJECT_OK = /^[A-Za-z][\w-]{0,39}$/;
  const SUBJECT_RULE = "A subject name is one word: letters, digits, - and _, starting with a letter.";
  const SUBJECT_TIP = "Optional one word used in prompts: Draft from RefMods names the subject this, " +
    "and !Name stands for it. Saved inside the file.";
  let inspectStrength = 1;
  const tempURL = (f) => api.apiURL(`/view?filename=${encodeURIComponent(f.filename)}` +
    `&subfolder=${encodeURIComponent(f.subfolder || "")}&type=${f.type || "temp"}`);
  const tempRef = (f) => `${f.subfolder ? f.subfolder + "/" : ""}${f.filename} [${f.type || "temp"}]`;
  const guessVae = (key, re) => st[key] || vaes.find((v) => re.test(v)) || "";

  function storedSection(it) {
    const box = el("div", { class: "ndmr-istored" });
    box.dataset.item = it.name;
    const clip = it.visual && it.visual.t > 1;
    if (!inspectView.has(it.name)) inspectView.set(it.name, it.visual?.source === "video" ? "video" : "frames");
    const seg = clip ? el("div", { class: "ndmr-seg", role: "group", "aria-label": "How to show the frames" },
      [["frames", "Each frame"], ["video", "As a clip"]].map(([v, t]) => el("button", {
        class: inspectView.get(it.name) === v ? "on" : "",
        title: v === "frames" ? "Every stored frame on its own — right for a stack of photos"
                              : "The frames played together — right for a clip",
        onclick: (e) => { inspectView.set(it.name, v); seg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === e.currentTarget)); } }, t))) : null;
    const sval = el("span", { class: "ndmr-dim" }, inspectStrength.toFixed(2));
    const slider = el("input", { type: "range", min: 0, max: 1, step: 0.05, value: inspectStrength,
      oninput: (e) => { inspectStrength = +e.target.value; sval.textContent = inspectStrength.toFixed(2); } });
    const btn = el("button", { class: "ndmr-btn", onclick: () => queueInspect(it, { box, btn }) }, "Show what's stored");
    const last = inspectResults.get(it.name);
    if (last) paintStored(box, last);
    return el("div", { class: "ndmr-isection" },
      el("div", { class: "ndmr-fh" }, "What's stored"),
      el("div", { class: "ndmr-dim ndmr-isub" }, "Decodes the RefMod so you can see what the model is given."),
      seg,
      el("label", { class: "ndmr-inline", title: "Preview at a lower weight: the same softening a weight below 1 applies" },
        "Strength", slider, sval),
      btn, box,
      it.bundle
        ? el("div", { class: "ndmr-dim ndmr-isub" }, "A single-file bundle from ComfyUI-MiniMaxH3Mod. Editing it saves a copy " +
            "as standalone files; the bundle itself isn't changed.")
        : null,
      el("div", { class: "ndmr-iactions" },
        el("button", { class: "ndmr-btn primary", title: "Drop, reorder or add frames and change the voice on the Create tab",
          onclick: () => startEdit(it) }, "Edit frames & voice…"),
        needsFrames(it) ? el("button", { class: "ndmr-btn", disabled: framesPending(it.name), title: FRAMES_TIP,
          onclick: async (e) => {
            const b = e.currentTarget; b.disabled = true;
            if (await storeFrames([it])) b.textContent = "Storing encoder frames…"; else b.disabled = false;
          } },
          framesPending(it.name) ? "Storing encoder frames…" : "Store encoder frames") : null));
  }

  /* ---- encoder frames: RefMods saved before they carried the frames the
   *      text encoder is shown get them added, one decode each */
  const FRAMES_NAME = "NDH3RefModStoreFrames";
  const FRAMES_TIP = "Saved without the frames H3's text encoder is shown, so the RefMod Text Encode decodes it " +
    "(once, then keeps them in the cache). Storing them in the file decodes it once, through the queue with the H3 video VAE.";
  const needsFrames = (it) => !it.bundle && !!it.visual && !it.visual.frames;
  const framesJob = () => jobs.find((j) => j.frames && j.status !== "done" && j.status !== "error");
  const framesPending = (name) => jobs.some((j) => j.frames?.includes(name) && j.status !== "done" && j.status !== "error");
  function paintFramesBtn() {
    const j = framesJob(), n = items.filter(needsFrames).length;
    framesBtn.hidden = !j && !n;
    framesBtn.disabled = !!j;
    framesBtn.textContent = !j ? `Store encoder frames (${n})`
      : j.status === "running" ? `Storing encoder frames… ${Math.round(j.progress * 100)}%` : "Storing encoder frames (queued)";
    framesBtn.title = `${n} RefMod${n === 1 ? " was" : "s were"} saved without the frames H3's text encoder is shown, so the ` +
      "RefMod Text Encode decodes them. This stores them in each file: one decode each, through the queue with the H3 video VAE.";
  }
  async function storeFrames(list) {
    const vae = guessVae("videoVae", /minimax.*video|h3.*video/i);
    if (!vae) { toast("Choose the H3 video VAE on the Create tab first", 4000); return false; }
    const prompt = { 1: { class_type: "VAELoader", inputs: { vae_name: vae } },
      2: { class_type: FRAMES_NAME, inputs: { files: list.map((it) => it.visual.file).join("\n"), vae: ["1", 0] } } };
    try {
      const r = await api.fetchApi("/prompt", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, client_id: api.clientId }) });
      const d = await r.json();
      if (!r.ok || d.error) {
        const errs = Object.values(d.node_errors || {}).flatMap((n) => (n.errors || []).map((e) => e.message || e.details || ""));
        throw new Error((d.error && (d.error.message || d.error)) + (errs.length ? ": " + errs.join("; ") : ""));
      }
      const what = list.length === 1 ? list[0].label : `${list.length} RefMods`;
      jobs.unshift({ prompt_id: d.prompt_id, names: [`Encoder frames for ${what}`], status: "queued", msg: `#${d.number} in the queue`,
        progress: 0, saved: [], frames: list.map((it) => it.name) });
      hook(); watchJob(d.prompt_id); paintJobs();
      toast(`Queued encoder frames for ${what}`);
      return true;
    } catch (err) {
      toast(`Couldn't queue: ${err.message}`, 6000);
      return false;
    }
  }

  /** Decode a RefMod through the queue. `opts.forEdit` asks for full-strength
   *  frames to seed the Create tab's edit mode; otherwise the Details panel's
   *  view and strength are used and the result lands in its box. */
  async function queueInspect(it, opts = {}) {
    const { box, btn, forEdit } = opts;
    const videoVae = it.visual ? guessVae("videoVae", /minimax.*video|h3.*video/i) : "";
    const audioVae = it.audio ? guessVae("audioVae", /minimax.*audio|h3.*audio/i) : "";
    const fail = (msg) => { if (box) setChildren(box, el("div", { class: "ndmr-dim" }, msg)); else toast(msg, 5000); };
    if ((it.visual && !videoVae) || (it.audio && !audioVae)) { fail("Choose the H3 VAEs on the Create tab first."); return false; }
    const prompt = {}; let id = 1;
    const vid = videoVae ? String(id++) : null, aid = audioVae ? String(id++) : null;
    if (vid) prompt[vid] = { class_type: "VAELoader", inputs: { vae_name: videoVae } };
    if (aid) prompt[aid] = { class_type: "VAELoader", inputs: { vae_name: audioVae } };
    const base = forEdit ? { view: "frames", strength: 1, audio_seconds: 600 }
      : { view: inspectView.get(it.name) || "frames", strength: inspectStrength, audio_seconds: 30 };
    if (it.visual) prompt[String(id++)] = { class_type: INSPECT_NAME, inputs: { ...base, file: it.visual.file, vae: [vid, 0] } };
    if (it.audio) prompt[String(id++)] = { class_type: INSPECT_NAME, inputs: { ...base, file: it.audio.file, audio_vae: [aid, 0] } };
    if (btn) btn.disabled = true;
    if (box) setChildren(box, el("div", { class: "ndmr-dim" }, "Decoding… (in the queue)"));
    try {
      const r = await api.fetchApi("/prompt", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, client_id: api.clientId }) });
      const d = await r.json();
      if (!r.ok || d.error) {
        const errs = Object.values(d.node_errors || {}).flatMap((n) => (n.errors || []).map((e) => e.message || e.details || ""));
        throw new Error((d.error && (d.error.message || d.error)) + (errs.length ? ": " + errs.join("; ") : ""));
      }
      inspectJobs.set(d.prompt_id, { name: it.name, images: [], audio: [], strength: base.strength, view: base.view, forEdit: !!forEdit });
      hook(); watchJob(d.prompt_id);
      return true;
    } catch (err) {
      fail(`Couldn't queue: ${err.message}`);
      return false;
    } finally { if (btn) btn.disabled = false; }
  }

  function paintStored(box, job) {
    const kids = [];
    const imgs = job.images || [];
    if (imgs.length === 1 && /\.webp$/i.test(imgs[0].filename)) {
      kids.push(el("img", { class: "ndmr-iclip", src: tempURL(imgs[0]), alt: "" }));
    } else if (imgs.length) {
      kids.push(el("div", { class: "ndmr-iframes" }, imgs.map((f, i) => {
        const tile = el("div", { class: "ndmr-iframe" }, el("img", { src: tempURL(f), alt: "" }), el("span", {}, String(i + 1)));
        attachPeek(tile, (stage) => stage.append(el("img", { class: "ndmr-peekcanvas", src: tempURL(f), alt: "" })),
          `Frame ${i + 1} of ${imgs.length}` + (job.strength < 1 ? ` · at strength ${job.strength.toFixed(2)}` : ""));
        return tile;
      })));
    }
    (job.audio || []).forEach((f) => kids.push(el("audio", { class: "ndmr-iaudio", controls: true, src: tempURL(f) })));
    if (job.strength < 1) kids.push(el("div", { class: "ndmr-dim" }, `Shown at strength ${job.strength.toFixed(2)}.`));
    if (!kids.length) kids.push(el("div", { class: "ndmr-dim" }, "Nothing came back."));
    setChildren(box, kids);
  }
  function inspectEvent(kind, e) {
    const job = inspectJobs.get(e.detail?.prompt_id);
    if (!job) return false;
    if (kind === "executed") {
      const out = e.detail?.output || {};
      job.images.push(...(out.images || [])); job.audio.push(...(out.audio || []));
    } else if (kind === "success" || kind === "error") {
      finishJob(e.detail.prompt_id, kind === "success", e.detail?.exception_message);
    }
    return true;
  }
  /** The live connection can drop a job's events (a reconnect mid-run); the history
   *  route has the same answer, so poll it until the job is accounted for.
   *  Covers decode jobs and the Create tab's create/edit jobs alike. */
  function watchJob(pid) {
    const started = Date.now();
    // A closed dialog stops polling: whatever it was watching goes into the
    // draft, and the library that picks the draft up watches it instead.
    const pending = () => !gone && (inspectJobs.has(pid)
      || jobs.some((j) => j.prompt_id === pid && j.status !== "done" && j.status !== "error"));
    const tick = async () => {
      if (!pending() || Date.now() - started > 30 * 60 * 1000) return;
      try {
        const h = await (await api.fetchApi(`/history/${pid}`)).json();
        const entry = h && h[pid];
        if (entry && entry.status && entry.status.completed !== undefined) {
          const ok = entry.status.status_str === "success";
          const errMsg = (entry.status.messages || []).map((m) => m[0] === "execution_error" ? m[1]?.exception_message : "").find(Boolean);
          if (inspectJobs.has(pid)) finishJob(pid, ok, errMsg, entry.outputs);
          else {
            const j = jobs.find((x) => x.prompt_id === pid);
            if (j && !j.saved.length) for (const o of Object.values(entry.outputs || {})) j.saved.push(...(o.refmod_saved || []));
            onEvt[ok ? "execution_success" : "execution_error"]({ detail: { prompt_id: pid, exception_message: errMsg } });
          }
          return;
        }
      } catch (e) { /* server away: try again */ }
      setTimeout(tick, 4000);
    };
    setTimeout(tick, 4000);
  }
  function finishJob(pid, ok, errMsg, outputs) {
    const job = inspectJobs.get(pid);
    if (!job) return;
    inspectJobs.delete(pid);
    if (outputs && !job.images.length && !job.audio.length) {
      for (const o of Object.values(outputs)) { job.images.push(...(o.images || [])); job.audio.push(...(o.audio || [])); }
    }
    const box = [...document.querySelectorAll(".ndmr-istored")].find((b) => b.dataset.item === job.name);
    if (!ok) {
      if (box) setChildren(box, el("div", { class: "ndmr-err" }, errMsg || "Decoding failed."));
      if (job.forEdit && editing && editing.name === job.name) { editing.decodeError = errMsg || "Decoding failed."; if (view.tab === "create") paintCreate(); }
      return;
    }
    if (job.forEdit) {
      if (editing && editing.name === job.name) { seedStored(job); if (view.tab === "create") paintCreate(); }
      if (box && !inspectResults.has(job.name)) { inspectResults.set(job.name, job); paintStored(box, job); }
      return;
    }
    inspectResults.set(job.name, job);
    if (box) paintStored(box, job);
  }

  /* ---- edit mode: a saved RefMod's frames pulled into the Create tab.
   *      Stored frames are sources like any other (reorder, untick, drop),
   *      new pictures encode to the file's own shape, and Save runs the
   *      Edit node — kept frames are copied, never re-encoded. */
  let editing = null;      // { name, it, visual, audio, decoded, decodeError, copy, copyName }
  const isStored = (x) => x.stored != null || x.storedVoice;

  /** Stored frame indices that were encoded together from one clip, as runs.
   *  A saved file lists one "frames x height x width" entry per source in
   *  order; an entry with more than one frame was a clip. When the entries
   *  don't add up to the file's frames (an older or edited file), a file
   *  whose source was a video is treated as one clip. */
  function clipRuns(visual) {
    if (!visual || !(visual.t > 1)) return [];
    const counts = String(visual.source_shape || "").split("+")
      .map((e) => parseInt(e.trim().split("x")[0], 10)).filter((n) => n > 0);
    if (counts.length && counts.reduce((a, b) => a + b, 0) === visual.t) {
      const runs = []; let at = 0;
      for (const n of counts) {
        if (n > 1) runs.push(Array.from({ length: n }, (_, k) => at + k));
        at += n;
      }
      return runs;
    }
    return visual.source === "video" ? [Array.from({ length: visual.t }, (_, k) => k)] : [];
  }

  /** True when the frames of a clip no longer sit together, whole and in
   *  their original order, in what Save would write. */
  function clipBroken() {
    if (!editing?.clipRuns?.length) return false;
    const order = editPlan().order;
    return editing.clipRuns.some((run) => {
      const at = order.indexOf(run[0]);
      return at < 0 || run.some((idx, k) => order[at + k] !== idx);
    });
  }

  function startEdit(it) {
    if (!it.visual && !it.audio) return;
    if (editing) cancelEdit(false);
    editing = { name: it.name, it, visual: it.visual, audio: it.audio, decoded: false, decodeError: "", subject: it.subject_name || "",
      appearance: it.appearance || "", voiceDesc: it.voice_description || "", retained: it.retained_attributes || "",
      copy: !!it.bundle, copyName: `${it.label} copy` };      // a bundle is only ever saved as a copy
    // The file's own shape, in pixels: what new pictures are fitted to.
    let w = (it.visual?.w || 0) * 16, h = (it.visual?.h || 0) * 16;
    const first = String(it.visual?.source_shape || "").split("+")[0].trim().split("x");
    if (it.visual && it.visual.mode !== "encode" && first.length === 3) { h = (+first[1] || 0) * 16; w = (+first[2] || 0) * 16; }
    editing.px = [Math.max(16, w), Math.max(16, h)];
    editing.clipRuns = clipRuns(it.visual);
    // Batch Masking starts from what was done to this RefMod before
    const rec = it.visual?.subject_blur || {};
    editing.subjCfg = Object.fromEntries(Object.entries(st).filter(([k]) => k.startsWith("subject_")));
    for (const k of ["crop", "margin", "grow", "edge"]) if (rec[k] != null) editing.subjCfg[`subject_${k}`] = rec[k];
    if (rec.blur != null) Object.assign(editing.subjCfg, { subject_blur_on: rec.blur > 0, subject_blur: rec.blur || st.subject_blur });
    if (rec.background != null) editing.subjCfg.subject_background = Math.round(rec.background * 100);
    subjectWord = rec.word || null;
    const inClip = new Set(editing.clipRuns.flat());
    const stored = [];
    for (let i = 0; i < (it.visual?.t || 0); i++) {
      stored.push({ stored: i, name: `Frame ${i + 1}`, origin: "stored", use: true, clip: inClip.has(i),
        rec: { kind: "picture", file: "", name: `Frame ${i + 1}` }, dim: { w: editing.px[0], h: editing.px[1], turned: true } });
    }
    if (it.audio) stored.push({ storedVoice: true, name: "Voice", origin: "stored", use: true, voice: true,
      rec: { kind: "audio", file: "" }, dim: { w: 0, h: 0, dur: it.audio.seconds || 0, turned: true } });
    sources.unshift(...stored);
    // Thumbnails come from a decode; reuse one that shows every frame plain.
    const last = inspectResults.get(it.name);
    if (last && last.strength >= 1 && last.view === "frames" && (last.images || []).length === (it.visual?.t || 0)
        && (!it.audio || (last.audio || []).length)) seedStored(last);
    else queueInspect(it, { forEdit: true });
    resumed = false;               // a fresh edit, not something carried over
    view.tab = "create"; paintTabs();
  }
  function seedStored(job) {
    const imgs = job.images || [], aud = job.audio || [];
    for (const x of sources) {
      if (x.stored != null && imgs[x.stored] && !(imgs.length === 1 && /\.webp$/i.test(imgs[0].filename))) x.rec.file = tempRef(imgs[x.stored]);
      if (x.storedVoice && aud[0]) x.rec.file = tempRef(aud[0]);
    }
    editing.decoded = true;
  }
  function cancelEdit(repaint = true) {
    editing = null;
    subjectWord = null;
    for (let i = sources.length - 1; i >= 0; i--) if (isStored(sources[i])) sources.splice(i, 1);
    if (repaint) paintTabs();
  }
  /** Library name the copy will get (same folder as the original). */
  function copyTarget() {
    const nm = cleanName(editing?.copyName || "");
    if (!nm) return "";
    return editing.it.folder ? `${editing.it.folder}/${nm}` : nm;
  }
  /** What Save would send, or null when nothing changed. */
  function editPlan() {
    if (!editing) return null;
    const u = used();
    const looks = u.filter(isLook);
    const adds = looks.filter((x) => !isStored(x));
    const order = looks.map((x) => (isStored(x) ? x.stored : `a${adds.indexOf(x)}`));
    const same = !adds.length && order.length === (editing.visual?.t || 0) && order.every((v, i) => v === i);
    const newVoice = u.find((x) => x.voice && !isStored(x)) || null;
    const storedVoiceKept = u.some((x) => x.storedVoice);
    let voice = "";
    if (newVoice) voice = "new";
    else if (editing.audio && !storedVoiceKept) voice = "remove";
    const subject = (editing.subject || "").trim();
    const nameChanged = subject !== (editing.it.subject_name || "");
    const nameBad = !!subject && !SUBJECT_OK.test(subject);
    const appearance = oneLine(editing.appearance), voiceDesc = oneLine(editing.voiceDesc);
    const appearanceChanged = appearance !== (editing.it.appearance || "");
    const voiceDescChanged = voiceDesc !== (editing.it.voice_description || "");
    const retained = oneLine(editing.retained);
    const retainedChanged = retained !== (editing.it.retained_attributes || "");
    const descBad = appearance.length > DESC_LIMIT || voiceDesc.length > DESC_LIMIT || retained.length > DESC_LIMIT;
    const blur = storedBlurPlan(), blurred = blur ? Object.keys(blur.masks).length : 0;
    return { order, adds, same, voice, newVoice, looks: looks.length, blur, blurred,
      changed: !same || !!voice || nameChanged || appearanceChanged || voiceDescChanged || retainedChanged || !!blurred,
      subject, nameChanged, nameBad, appearance, appearanceChanged, voiceDesc, voiceDescChanged,
      retained, retainedChanged, descBad };
  }

  /* ---- create tab */
  const dropIn = el("input", { type: "file", multiple: true, accept: "image/*,video/*,audio/*", style: { display: "none" },
    onchange: (e) => { addFiles([...e.target.files]); e.target.value = ""; } });
  const srcBar = el("div", { class: "ndmr-srcbar" });
  const sourceList = el("div", { class: "ndmr-sources" });
  const jobsEl = el("div", { class: "ndmr-jobs" });
  const form = el("div", { class: "ndmr-form" });
  const budgetEl = el("div", { class: "ndmr-budgetline" });
  const createBtn = el("button", { class: "ndmr-btn primary", onclick: () => submit() }, "Create");
  const pullSel = el("select", { class: "ndmr-sel", "aria-label": "Pull from a Media Loader" });
  // Click target only: drops are taken by the whole dialog (see below).
  const drop = el("div", { class: "ndmr-drop", onclick: () => dropIn.click() },
    "Drop or paste pictures, clips or audio anywhere here, or click to choose", dropIn);
  const createSide = el("div", { class: "ndmr-ccol ndmr-cside" }, form, el("div", { class: "ndmr-crow" }, createBtn), budgetEl, jobsEl);
  const createBody = el("div", { class: "ndmr-createbody" },
    el("div", { class: "ndmr-ccol" }, drop, srcBar, sourceList), createSide);
  attachSideResizer(createBody, createSide, { key: "ndh3rl.refmod.sideCreate", varName: "--ndmr-side-create", def: 340 });
  setChildren(createPane,
    el("div", { class: "ndmr-cbar" },
      el("span", { class: "ndmr-fh" }, "Sources"),
      el("span", { class: "ndmr-grow" }),
      el("label", { class: "ndmr-inline" }, "From loader", pullSel),
      el("button", { class: "ndmr-btn", onclick: () => pull() }, "Pull")),
    createBody);

  // One RefMod from everything (a stack) is the default; one per source is
  // for turning a batch of unrelated items into separate references.
  let combine = st.combine !== false;
  let stackName = "";
  let subjectName = "", appearanceText = "", voiceText = "", retainedText = "";
  let resumed = false;           // this tab was picked back up from a draft

  /* ---- unfinished work survives the dialog being closed: the Close button,
   *      Escape, or a click on the dimmed page around it. Everything lives in
   *      this closure, so the draft holds the live objects and reopening the
   *      library hands them to the new one. */
  function keepDraft() {
    const busy = jobs.some((j) => j.status !== "done" && j.status !== "error");
    if (!editing && !sources.length && !stackName && !subjectName && !appearanceText && !voiceText && !retainedText && !busy) return;
    libDraft = { sources: [...sources], editing, combine, stackName, subjectName, subjectWord,
      appearance: appearanceText, voice: voiceText, retained: retainedText, jobs: [...jobs], decodes: [...inspectJobs], tab: view.tab };
  }
  /** Take a draft back up. Sources the caller sent again (a loader's "send
   *  media" for files already on the list) keep their place in the draft. */
  function resumeDraft(d) {
    const had = new Set(d.sources.map((x) => x.rec.file).filter(Boolean));
    for (let i = sources.length - 1; i >= 0; i--) if (had.has(sources[i].rec.file)) sources.splice(i, 1);
    sources.unshift(...d.sources);
    editing = d.editing; combine = d.combine; stackName = d.stackName; subjectWord = d.subjectWord ?? null;
    subjectName = d.subjectName; appearanceText = d.appearance; voiceText = d.voice; retainedText = d.retained || "";
    // Clean up may have swept the subject masks while the library was shut
    for (const x of d.sources) {
      if (!x.subj?.found) continue;
      fetch(viewURL(x.subj.sprite.file), { method: "HEAD" })
        .then((r) => { if (r.status === 404) { x.subjGone = true; schedulePaint(); } }).catch(() => {});
    }
    jobs.push(...d.jobs);
    for (const [pid, job] of d.decodes) inspectJobs.set(pid, job);
    // Queue runs carry on while the library is shut; listen again and let the
    // history poll fill in anything that finished in the meantime.
    const live = [...d.jobs.filter((j) => j.status !== "done" && j.status !== "error").map((j) => j.prompt_id),
      ...d.decodes.map(([pid]) => pid)];
    if (live.length) { hook(); live.forEach(watchJob); }
    resumed = !!editing || sources.length > 0 || !!stackName || !!subjectName || !!appearanceText || !!voiceText || !!retainedText;
  }
  /** Empty the Create tab: the "Start fresh" button on a resumed draft. */
  function clearDraft() {
    sources.splice(0, sources.length);
    stackName = subjectName = appearanceText = voiceText = retainedText = "";
    resumed = false;
    paintCreate();
  }
  const isLook = (s) => s.rec.kind === "picture" || s.rec.kind === "video";
  const used = () => sources.filter((x) => x.use);
  const defaultStackName = () => {
    const fromLoader = sources.find((x) => x.origin && x.origin !== "upload");
    return cleanName(fromLoader ? fromLoader.origin : (used()[0]?.name || "")) || "refmod";
  };

  async function addFiles(list) {
    for (const f of list) {
      const fd = new FormData(); fd.append("file", f);
      try {
        const r = await postApi("/nd_h3rl/upload?for=refmod", { body: fd });
        const d = await r.json(); if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
        const rec = { file: d.file, kind: d.kind, name: d.name, has_audio: !!d.has_audio, audio_mode: "paired",
          duration: d.duration, width: d.width, height: d.height };
        sources.push(...sourcesFromItems([rec], "upload"));
      } catch (err) { toast(`Couldn't upload ${f.name}: ${err.message}`, 5000); }
    }
    paintTabs();
  }
  /** Delete the Create tab's uploads (input/minimax_h3/refmod_uploads) nothing
   *  needs now: those a finished job used, or with none given, any left over
   *  from a day or more ago. What's still listed here stays. */
  function sweepUploads(files = null, prompt_id = null) {
    postApi("/nd_h3rl/refmod_uploads/sweep", { headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ files, prompt_id, keep: sources.map((x) => x.rec.file) }) }).catch(() => {});
  }
  function pull() {
    const L = loadersInGraph()[+pullSel.value];
    if (!L) { toast("No Media Loader in this workflow"); return; }
    const before = sources.length;
    for (const x of sourcesFromItems(L.items, L.title)) if (!sources.some((y) => y.rec.file === x.rec.file)) sources.push(x);
    toast(`Pulled ${sources.length - before} item${sources.length - before === 1 ? "" : "s"} from ${L.title}`);
    paintTabs();
  }

  /* ---- sizes: from the record when the loader knows them, else read off
   *      the file in the browser. Needed for the token estimate. */
  function probe(x) {
    if (x.dim || x.probing) return;
    const r = x.rec, done = (d) => { x.dim = d; x.probing = false; schedulePaint(); };
    if (r.width && r.height && (r.kind !== "video" || r.duration)) {
      // A Media Loader record's size already describes the turned picture.
      x.dim = { w: +r.width, h: +r.height, dur: +r.duration || 0, turned: true }; return;
    }
    x.probing = true;
    if (r.kind === "picture") {
      const im = new Image(); im.onload = () => done({ w: im.naturalWidth, h: im.naturalHeight });
      im.onerror = () => { x.probing = false; }; im.src = viewURL(r.file);
    } else if (r.kind === "video") {
      const v = document.createElement("video"); v.preload = "metadata"; v.muted = true;
      // The loader's own duration wins: the browser's includes the audio
      // track, which can run a little longer than the picture.
      v.onloadedmetadata = () => done({ w: v.videoWidth, h: v.videoHeight, dur: +r.duration || v.duration || 0 });
      v.onerror = () => { x.probing = false; }; v.src = viewURL(r.file);
    } else { x.probing = false; }
  }
  /** Repaint the Create tab once a size arrives: the trim captions, stack
   *  previews and shape note all depend on it, not just the token line.
   *  Several probes finishing together make one repaint, and a repaint
   *  waits while you're typing in one of the tab's fields so it never
   *  steals the caret (re-checked on a timer: a focus-loss event isn't
   *  always delivered, e.g. when the window itself isn't focused). */
  let paintQueued = false;
  function schedulePaint() {
    paintBudget();
    if (paintQueued) return;
    paintQueued = true;
    const run = () => {
      if (!paintQueued) return;                 // a full repaint already ran
      const a = document.activeElement;
      if (a && a.isConnected && createPane.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== "checkbox") {
        setTimeout(run, 250);                   // look again once you've moved on
        return;
      }
      paintQueued = false;
      if (view.tab === "create") paintCreate();
    };
    // A timer rather than requestAnimationFrame: browsers pause the latter
    // in background tabs, and a size can land while you're elsewhere.
    setTimeout(run, 30);
  }
  /** Size of the picture after its quarter turns, before any crop. */
  function turnedDims(x) {
    const turn = ((parseInt(x.rec.rotate, 10) || 0) % 360 + 360) % 360;
    return !x.dim.turned && (turn === 90 || turn === 270) ? [x.dim.h, x.dim.w] : [x.dim.w, x.dim.h];
  }
  /** Width and height the encoder will see: crop and quarter turns applied. */
  function effDims(x) {
    if (!x.dim) return null;
    let [w, h] = turnedDims(x);
    w *= x.rec.crop?.w || 1; h *= x.rec.crop?.h || 1;
    return [Math.max(1, w), Math.max(1, h)];
  }
  /** H3's video VAE works in chunks of 17 frames: it stores 2 latent frames
   *  for the first chunk and 5 more per chunk after that, so a clip is cut to
   *  5, 22, 39, 56… source frames (fewer than 5 are taken as they are). */
  const h3Take = (n) => (n <= 1 ? 1 : n < 5 ? n : n - ((n - 5) % 17));
  const h3Stored = (n) => (n <= 1 ? 1 : 5 * Math.ceil(n / 17) - 3);
  /** Source frames a clip has after its trim, or null while unknown. */
  function clipFrames(x) {
    if (!x.dim?.dur) return null;
    const t0 = Number(x.rec.trim?.start) || 0;
    const t1 = x.rec.trim?.end != null ? Number(x.rec.trim.end) : x.dim.dur;
    return Math.max(1, Math.round(Math.max(0, t1 - t0) * 24) + (x.rec.trim ? 1 : 0));
  }
  /** A trimmed voice keeps its whole trim; Voice seconds only cuts the others. */
  const voiceTrimmed = (x) => Number(x.rec.trim?.start) > 0 || Number(x.rec.trim?.end) > 0;
  /** Seconds of a voice Create keeps, or null while its length is unknown. */
  function voiceSeconds(x) {
    const dur = x.dim?.dur || +x.rec.duration || 0;
    if (!voiceTrimmed(x)) return dur ? Math.min(dur, st.audio_max_seconds) : null;
    const t1 = Number(x.rec.trim.end) > 0 ? Number(x.rec.trim.end) : dur;
    return t1 ? Math.max(0, t1 - (Number(x.rec.trim.start) || 0)) : null;
  }
  /** "12.0 s voice (about 960 tokens)" for the voices kept, at about 80 tokens a second. */
  function voicesText(list) {
    const secs = list.map(voiceSeconds);
    if (secs.some((v) => v == null)) return "voice";
    const total = secs.reduce((a, b) => a + b, 0);
    return `${total.toFixed(1)} s voice (about ${fmt(Math.round(total * 80))} tokens)`;
  }
  /** Latent frames one source contributes, or null while its length is unknown. */
  function framesOf(x) {
    if (x.rec.kind === "picture") return 1;
    const n = clipFrames(x);
    return n == null ? null : h3Stored(h3Take(Math.min(st.latent_frames, n)));
  }
  /** "22 frames from the start → 7 stored" for the Clip frames setting. */
  const clipFramesHint = () => {
    const take = h3Take(st.latent_frames), stored = h3Stored(take);
    return `${take} frame${take === 1 ? "" : "s"} from the clip's start \u2192 ${stored} stored` +
      (take !== st.latent_frames ? ` (H3 encodes whole chunks: ${st.latent_frames} is cut to ${take})` : "");
  };
  /** Full or Compressed: the setting, or the file's own mode while editing. */
  const fullMode = () => (editing ? editing.visual?.mode === "encode" : st.mode === "Full Reference");
  /** Token estimate for a set of look sources saved as one RefMod. */
  function estimate(list) {
    const looks = list.filter(isLook);
    if (!looks.length) return { tokens: 0, frames: 0, known: true };
    if (editing) {
      // Every frame costs what the file's frames cost; new ones take its shape.
      const per = editing.visual && editing.visual.t ? editing.visual.tokens / editing.visual.t : 0;
      let frames = 0, known = true;
      for (const x of looks) { const f = isStored(x) ? 1 : framesOf(x); if (f == null) known = false; else frames += f; }
      return { tokens: Math.round(per * frames), frames, known };
    }
    const first = effDims(looks[0]);
    let tokens = 0, frames = 0, known = !!first;
    const full = st.mode === "Full Reference";
    for (const x of looks) {
      const f = framesOf(x), d = effDims(x);
      if (f == null || !d || !first) { known = false; continue; }
      // In a stack every frame takes the first source's shape.
      const [w, h] = looks.length > 1 ? first : d;
      tokens += f * (full ? fullTokens(w, h, st.ref_resolution) : compressedTokens(w, h, st.ref_resolution, st.grid));
      frames += f;
    }
    return { tokens, frames, known };
  }
  const limitText = () => (st.max_tokens > 0 ? `limit ${fmt(st.max_tokens)}` : "no limit");

  /** The shape every frame of the stack takes, or null when nothing is
   *  being stacked (one per source, or a single picture or clip). Full:
   *  the first source's canvas at the chosen resolution. Compressed: the
   *  pooled grid anchored on its proportions. */
  function stackTarget() {
    if (editing) {
      if (!editing.visual || !used().some((x) => isLook(x) && !isStored(x))) return null;
      const [w, h] = editing.px;
      const f = editFit();
      return { mode: fullMode() ? "full" : "compressed", aspect: w / h, first: null, lock: editing.px, fitMode: f.mode, padColor: f.color };
    }
    if (!combine) return null;
    const looks = used().filter(isLook);
    if (looks.length < 2) return null;
    const d = effDims(looks[0]);
    if (!d) return null;
    const [w0, h0] = d;
    if (st.mode === "Full Reference") {
      const sc = Math.min(1, st.ref_resolution / Math.min(w0, h0));
      const tw = Math.max(32, pyRound(w0 * sc / 32) * 32), th = Math.max(32, pyRound(h0 * sc / 32) * 32);
      return { mode: "full", aspect: tw / th, first: looks[0], fitMode: st.fit_mode, padColor: st.pad_color };
    }
    // Compressed pools every frame to one grid shaped like the first photo,
    // so the others are measured against that photo's own proportions.
    return { mode: "compressed", aspect: w0 / h0, first: looks[0], fitMode: st.fit_mode, padColor: st.pad_color };
  }

  /** The line under Create: what will be made and what it costs. Blocks the
   *  button when something is over the limit — nothing is ever trimmed. */
  let blocked = false;
  function paintBudget() {
    const u = used();
    blocked = false;
    let line, cls = "";
    if (editing) {
      const plan = editPlan(), e = estimate(u), t = editing.visual?.t || 0;
      const voiceNote = (plan.voice === "new" ? ` · new ${voicesText([plan.newVoice])}` : plan.voice === "remove" ? " · voice removed" : "") +
        (plan.blurred ? ` · background blurred on ${plan.blurred} stored` : "") +
        (plan.nameChanged ? (plan.subject ? ` · named ${plan.subject}` : " · subject name cleared") : "") +
        (plan.appearanceChanged || plan.voiceDescChanged || plan.retainedChanged ? " · descriptions updated" : "");
      const copyTo = editing.copy ? copyTarget() : null;
      if (editing.decodeError) { cls = "over"; line = `Couldn't decode the stored frames: ${editing.decodeError}`; }
      else if (plan.nameBad) { blocked = true; cls = "over"; line = SUBJECT_RULE; }
      else if (plan.descBad) { blocked = true; cls = "over"; line = DESC_RULE; }
      else if (editing.copy && !copyTo) { blocked = true; cls = "over"; line = "Give the copy a name."; }
      else if (editing.copy && nameTaken(copyTo)) { blocked = true; cls = "over"; line = `"${copyTo}" already exists — pick another name.`; }
      else if (!plan.changed && !editing.copy) line = `${t} frame${t === 1 ? "" : "s"} · ${fmt(editing.visual?.tokens || 0)} tokens · nothing changed yet`;
      else if (editing.visual && !plan.looks) { blocked = true; cls = "over"; line = "That would leave no frames — delete the RefMod instead."; }
      else if (!e.known) line = `${t} → ${e.frames}+ frames${voiceNote} · working out the size…`;
      // Only growth is held to the limit: dropping frames from a big file must still save.
      else if (st.max_tokens > 0 && e.tokens > st.max_tokens && e.tokens > (editing.visual?.tokens || 0)) {
        blocked = true; cls = "over";
        line = `About ${fmt(e.tokens)} tokens — over the ${fmt(st.max_tokens)} limit. Raise the limit or untick some frames.`;
      } else line = `${t} → ${e.frames} frame${e.frames === 1 ? "" : "s"}${voiceNote} · about ${fmt(e.tokens)} tokens (${limitText()})` +
        (editing.copy ? ` · saved as "${copyTo}"` : "");
      budgetEl.className = "ndmr-budgetline " + cls;
      budgetEl.textContent = (cls ? "⚠ " : "") + line;
      createBtn.disabled = blocked || (!plan.changed && !editing.copy) || !!editing.decodeError;
      createBtn.textContent = blocked ? "Can't save" : editing.copy ? "Save as a copy" : plan.changed ? "Save changes" : "No changes";
      return;
    }
    // where Create saves each one: the Folder setting plus its name
    const target = (name) => [...String(st.subfolder || "").split("/").map(cleanName), cleanName(name)].filter(Boolean).join("/");
    const taken = !u.length ? [] : (combine ? [stackName || defaultStackName()] : u.map((x) => x.name))
      .filter((name) => nameTaken(target(name)));
    if (!u.length) { line = ""; }
    else if (taken.length) {
      blocked = true; cls = "over";
      line = `${taken.map((name) => `"${name}"`).join(", ")} ${taken.length === 1 ? "is" : "are"} already in the library — pick another name.`;
    } else if (combine) {
      const e = estimate(u), looks = u.filter(isLook).length;
      const voices = u.filter((x) => x.voice), voice = voices.length ? ` + ${voicesText(voices)}` : "";
      if (!looks) line = `One voice RefMod · ${voicesText(voices)}`;
      else if (!e.known) line = `One RefMod · ${looks} source${looks === 1 ? "" : "s"}${voice} · working out the size…`;
      else if (st.max_tokens > 0 && e.tokens > st.max_tokens) {
        blocked = true; cls = "over";
        line = `About ${fmt(e.tokens)} tokens — over the ${fmt(st.max_tokens)} limit. Raise the limit, lower the ` +
          "resolution or clip frames, use Compressed, or untick some sources.";
      } else line = `One RefMod · ${e.frames} frame${e.frames === 1 ? "" : "s"} · about ${fmt(e.tokens)} tokens (${limitText()})${voice}`;
    } else {
      const each = u.map((x) => ({ x, e: estimate([x]) }));
      const over = each.filter(({ e }) => e.known && st.max_tokens > 0 && e.tokens > st.max_tokens);
      const biggest = Math.max(0, ...each.filter(({ e }) => e.known).map(({ e }) => e.tokens));
      if (over.length) {
        blocked = true; cls = "over";
        line = `${over.length === 1 ? "One source is" : `${over.length} sources are`} over the ${fmt(st.max_tokens)} limit: ` +
          over.map(({ x }) => x.name).join(", ") + ". Raise the limit, lower the resolution or clip frames, or untick them.";
      } else line = `${u.length} RefMod${u.length === 1 ? "" : "s"} · largest about ${fmt(biggest)} tokens (${limitText()})`;
    }
    budgetEl.className = "ndmr-budgetline " + cls;
    budgetEl.textContent = (cls ? "⚠ " : "") + line;
    const n = u.length;
    createBtn.disabled = !n || blocked;
    createBtn.textContent = blocked ? (taken.length ? "Name taken" : "Over the token limit")
      : !n ? "Create" : combine ? "Create 1 RefMod" : `Create ${n} RefMod${n === 1 ? "" : "s"}`;
  }

  let noteEl = null;
  /** Full vs Compressed in plain words, with each one's token cost at the
   *  current settings: for the first picture or clip in the list, else a
   *  1024 px square. The basis is in the figure's hover text, not on screen. */
  function modeNote() {
    const full = st.mode === "Full Reference";
    const first = used().find((x) => isLook(x) && effDims(x));
    let [w, h] = first ? effDims(first) : [1024, 1024];
    const what = first ? `${first.name} (${Math.round(w)}×${Math.round(h)})` : "a 1024 px square picture";
    const ft = fullTokens(w, h, st.ref_resolution), ct = compressedTokens(w, h, st.ref_resolution, st.grid);
    const basis = `For ${what} at the current settings`;
    const row = (on, title, tag, cost, body) => el("div", { class: "ndmr-noterow" + (on ? " on" : "") },
      el("div", { class: "ndmr-notehead" },
        el("span", {}, el("b", {}, title), el("i", {}, ` · ${tag}`)),
        el("span", { title: basis }, `${fmt(cost)} tokens / frame`)),
      el("div", {}, body));
    noteEl = el("div", { class: "ndmr-note" },
      row(full, "Full", "more detail, slower", ft,
        "Keeps as much of the picture as possible. Use it when the details matter: a face, a particular " +
        "character, a product, or text that needs to stay readable."),
      row(!full, "Compressed", "lighter, faster", ct,
        "Keeps the overall look (colours, layout, shapes and style) but not the fine details. Good for a " +
        "setting, a style or a mood, or when you want to use lots of references at once."),
      el("div", { class: "ndmr-notefoot" }, "Not sure? Make one of each and try them with the same prompt."));
    return noteEl;
  }

  function paintSrcBar() {
    if (editing) {
      const v = editing.visual, [pw, ph] = editing.px;
      const shape = v ? `${v.mode === "encode" ? "Full" : "Compressed"} · ${pw}×${ph}` : "voice only";
      setChildren(srcBar,
        el("div", { class: "ndmr-cbar" },
          el("span", { class: "ndmr-fh" }, `Editing ${editing.it.label}`),
          el("span", { class: "ndmr-dim" }, shape),
          el("span", { class: "ndmr-grow" }),
          el("button", { class: "ndmr-btn", onclick: () => cancelEdit() }, "Cancel")),
        el("div", { class: "ndmr-cbar" },
          el("label", { class: "ndmr-inline", title: editing.it.bundle
              ? "A bundle from ComfyUI-MiniMaxH3Mod is always saved as a copy: new standalone files, with the bundle left as it is"
              : "Leave the original as it is and write the result as a new RefMod" },
            el("input", { type: "checkbox", checked: editing.copy, disabled: !!editing.it.bundle,
              onchange: (e) => { editing.copy = e.target.checked; paintCreate(); } }), "Save as a copy"),
          editing.copy ? el("input", { class: "ndmr-search", value: editing.copyName, "aria-label": "Name for the copy",
            placeholder: "name for the copy", style: { flex: "1 1 160px" },
            onchange: (e) => { editing.copyName = cleanName(e.target.value); e.target.value = editing.copyName; paintBudget(); } }) : null,
          editing.copy && editing.it.folder ? el("span", { class: "ndmr-dim" }, `in ${editing.it.folder}/`) : null),
        el("div", { class: "ndmr-srchint" },
          "The stored frames are listed first. Untick or remove the ones you don't want, drag to reorder, and drop new " +
          "pictures or clips in to add them — they're encoded to this file's size and shape (" +
          "edges trimmed to fit). Frames you keep are copied as they are, never re-encoded." +
          (editing.audio ? " Adding an audio file, or ticking a clip's soundtrack, replaces the voice; untick the stored voice to remove it."
                         : " Add an audio file, or tick a clip's soundtrack, to give it a voice.")),
        resumed ? el("div", { class: "ndmr-srchint" }, "Picked up where you left off when the library was closed.") : null,
        editing.clipRuns.length
          ? el("div", { class: "ndmr-srchint" + (clipBroken() ? " warn" : "") },
              clipBroken()
                ? "Some frames from a video clip have been removed, reordered or split up. The frames " +
                  "you keep are still copied exactly, but they no longer play as the motion they were " +
                  "made from, which can make results drift. To change a clip, re-trim it and create " +
                  "the RefMod again."
                : "Frames marked \u201cpart of a clip\u201d were encoded together from a video. Keep them " +
                  "together and in order; removing or reordering them can break up the motion.")
          : null,
        !editing.decoded && !editing.decodeError ? el("div", { class: "ndmr-srchint" }, "Decoding the stored frames for their thumbnails…") : null);
      return;
    }
    const looks = used().filter(isLook).length;
    const seg = el("div", { class: "ndmr-seg", role: "group", "aria-label": "How many RefMods" },
      el("button", { class: combine ? "on" : "", onclick: () => { combine = true; st.combine = true; saveSettings(st); paintCreate(); } },
        "One RefMod from all"),
      el("button", { class: combine ? "" : "on", onclick: () => { combine = false; st.combine = false; saveSettings(st); paintCreate(); } },
        "One per source"));
    const kids = [seg];
    if (resumed) kids.push(el("div", { class: "ndmr-srchint" },
      "Picked up where you left off when the library was closed. ",
      el("button", { class: "ndmr-btn ndmr-sm", onclick: () => clearDraft() }, "Start fresh")));
    if (combine) {
      kids.push(el("label", { class: "ndmr-ilabel" }, "Name",
        el("input", { class: "ndmr-search", value: stackName || defaultStackName(), "aria-label": "RefMod name",
          onchange: (e) => { stackName = cleanName(e.target.value); e.target.value = stackName || defaultStackName(); paintBudget(); } })));
      if (looks > 1) {
        const full = st.mode === "Full Reference";
        kids.push(el("div", { class: "ndmr-srchint" },
          `The ${looks} pictures and clips become one reference, one frame each. They all take the first one's ` +
          `shape. Fit mode: ${st.fit_mode}. ` +
          "Put your best-framed photo first. Drag to reorder. In prompts it's cited as one video, like <Video 1>."));
        const t = stackTarget();
        if (t) {
          const bad = used().filter((x) => isLook(x) && x !== t.first && effDims(x))
            .filter((x) => { const [w, h] = effDims(x); return fitOf(w / h, t).keep < 0.8; }).length;
          if (bad && st.fit_mode === "Crop") kids.push(el("div", { class: "ndmr-srchint warn" },
            `${bad === 1 ? "1 photo is" : `${bad} photos are`} a very different shape from the first and will be ` +
            `trimmed noticeably — see the previews.`));
        }
      }
    }
    setChildren(srcBar, kids);
  }

  function paintCreate() {
    paintQueued = false;                        // this repaint covers any pending one
    const loaders = loadersInGraph();
    setChildren(pullSel, loaders.length ? loaders.map((L, i) => el("option", { value: i }, `${L.title} (${L.items.length})`))
      : el("option", { value: "" }, "no Media Loader in graph"));
    sources.forEach(probe);
    subjectKept = applyAutoCrops();
    paintSrcBar();
    const firstLook = editing ? null : used().find(isLook);
    const target = stackTarget();
    setChildren(sourceList, sources.length ? sources.map((x, i) => sourceRow(x, i, x === firstLook, target))
      : el("div", { class: "ndmr-status" }, "Nothing to encode yet."));
    const num = (key, label, min, max, step, title, hint) => {
      const sub = hint ? el("span", { class: "ndmr-dim ndmr-numhint" }, hint()) : null;
      return el("label", { class: "ndmr-ilabel", title }, label,
        el("input", { class: "ndmr-num", type: "number", min, max, step, value: st[key],
          onchange: (e) => { st[key] = clampSetting(key, e.target.value, st[key]); e.target.value = st[key]; saveSettings(st);
            if (key === "ref_resolution" || key === "grid") noteEl?.replaceWith(modeNote());
            if (sub) sub.textContent = hint();
            if (key === "latent_frames") paintCreate(); else paintBudget(); } }),
        sub);
    };
    const vaeSel = (key, label, guess) => {
      if (!st[key] && vaes.length) st[key] = vaes.find((v) => guess.test(v)) || "";
      return el("label", { class: "ndmr-ilabel" }, label,
        el("select", { class: "ndmr-sel", onchange: (e) => { st[key] = e.target.value; saveSettings(st); } },
          el("option", { value: "" }, "(choose)"), vaes.map((v) => el("option", { value: v, selected: v === st[key] }, v))));
    };
    /** Subject name, appearance, retained attributes and voice in the settings
     *  pane, away from the RefMod file names. Appearance and retained attributes
     *  only with a look, voice only with a voice. */
    const subjectField = () => {
      const descInput = (label, value, hint, onset) => descArea(label, value, hint, onset);
      if (editing || combine) {
        const u = used();
        const hasLook = editing ? !!editing.visual || u.some((x) => isLook(x) && !isStored(x)) : u.some(isLook);
        const hasVoice = editing ? !!editing.audio || u.some((x) => x.voice && !isStored(x)) : u.some((x) => x.voice);
        const set = (key, v) => {
          if (editing) { editing[key] = v; paintBudget(); return; }
          if (key === "subject") subjectName = v; else if (key === "appearance") appearanceText = v;
          else if (key === "retained") retainedText = v; else voiceText = v;
        };
        return el("div", { class: "ndmr-descfields" },
          el("label", { class: "ndmr-ilabel", title: SUBJECT_TIP }, "Subject name",
            el("input", { class: "ndmr-search", value: editing ? editing.subject : subjectName, placeholder: "optional, e.g. Bob",
              "aria-label": "Subject name", oninput: (e) => { keepNameChars(e); set("subject", e.target.value.trim()); } })),
          hasLook ? el("label", { class: "ndmr-ilabel", title: APPEARANCE_TIP }, "Appearance",
            descInput("Appearance", editing ? editing.appearance : appearanceText, "optional, like auburn hair and a green coat",
              (v) => set("appearance", v))) : null,
          hasLook ? el("label", { class: "ndmr-ilabel", title: RETAINED_TIP }, "Retained attributes",
            descInput("Retained attributes", editing ? editing.retained : retainedText, RETAINED_HINT,
              (v) => set("retained", v))) : null,
          hasVoice ? el("label", { class: "ndmr-ilabel", title: VOICE_TIP }, "Voice",
            descInput("Voice", editing ? editing.voiceDesc : voiceText, "optional, like low, husky voice",
              (v) => set("voiceDesc", v))) : null);
      }
      const rows = used();
      if (!rows.length) return null;
      return el("div", { class: "ndmr-ilabel", title: SUBJECT_TIP }, "Subject names and descriptions",
        el("div", { class: "ndmr-subjrows" }, rows.map((x) => {
          x._subjLabel = el("span", { title: x.name }, x.name);
          return el("div", { class: "ndmr-subjitem" },
            el("label", { class: "ndmr-subjrow" }, x._subjLabel,
              el("input", { class: "ndmr-search", value: x.subject || "", placeholder: "subject name", "aria-label": `Subject name for ${x.name}`,
                oninput: (e) => { keepNameChars(e); x.subject = e.target.value.trim(); } })),
            isLook(x) ? descInput(`Appearance for ${x.name}`, x.appearance, "appearance, optional", (v) => { x.appearance = v; }) : null,
            isLook(x) ? descInput(`Retained attributes for ${x.name}`, x.retained, "retained attributes, optional \u2014 tattoos, scars\u2026",
              (v) => { x.retained = v; }) : null,
            x.voice ? descInput(`Voice for ${x.name}`, x.voiceDesc, "voice, optional", (v) => { x.voiceDesc = v; }) : null);
        })));
    };
    const needVoice = used().some((x) => x.voice && !isStored(x)), needLook = used().some((x) => isLook(x) && !isStored(x));
    if (editing) {
      setChildren(form,
        el("div", { class: "ndmr-fh" }, "Settings"),
        subjectField(),
        editing.visual ? editFitField() : null,
        el("div", { class: "ndmr-grid2" },
          num("max_tokens", "Max tokens", 0, 1048576, 256, "Refuses to save anything bigger than this, unless it's no " +
            "bigger than the file already is. 0 = no limit."),
          num("latent_frames", "Clip frames", 1, 1024, 1, "Frames taken from the start of each added clip, after its trim.", clipFramesHint),
          num("audio_max_seconds", "Voice seconds", 0.5, 600, 0.5, VOICE_SECONDS_TIP)),
        subjectSection(),
        el("div", { class: "ndmr-fh", style: { marginTop: "8px" } }, "Models"),
        needLook ? vaeSel("videoVae", "H3 video VAE", /minimax.*video|h3.*video/i) : null,
        needVoice ? vaeSel("audioVae", "H3 audio VAE", /minimax.*audio|h3.*audio/i) : null,
        !needLook && !needVoice ? el("div", { class: "ndmr-dim" }, "Keeping and reordering needs no model.") : null,
        el("div", { class: "ndmr-dim", style: { fontSize: "calc(10.5px * var(--ndmh3-fs, 1))" } },
          "Runs through the queue like any workflow; watch progress here or in the queue panel."));
      paintBudget(); paintJobs();
      return;
    }
    setChildren(form,
      el("div", { class: "ndmr-fh" }, "Settings"),
      el("label", { class: "ndmr-ilabel" }, "Folder", el("input", { class: "ndmr-search", value: st.subfolder, placeholder: "(root)",
        onchange: (e) => { st.subfolder = e.target.value.trim(); saveSettings(st); paintBudget(); } })),
      subjectField(),
      el("label", { class: "ndmr-ilabel" }, "Mode", el("select", { class: "ndmr-sel", onchange: (e) => { st.mode = e.target.value; saveSettings(st); paintCreate(); } },
        ["Full Reference", "Compressed Reference"].map((m) => el("option", { value: m, selected: st.mode === m }, m)))),
      modeNote(),
      !editing ? el("div", { class: "ndmr-grid2" },
        el("label", { class: "ndmr-ilabel" }, "Image fit", el("select", { class: "ndmr-sel",
          onchange: (e) => { st.fit_mode = e.target.value; saveSettings(st); paintCreate(); } },
          ["Crop", "Pad", "Stretch"].map((m) => el("option", { value: m, selected: st.fit_mode === m }, m)))),
        st.fit_mode === "Pad" ? el("label", { class: "ndmr-ilabel" }, "Padding color (HEX)",
          el("div", { class: "ndmr-padrow" },
            el("input", { type: "color", value: st.pad_color,
              title: "Choose padding color",
              onchange: (e) => { st.pad_color = e.target.value.toUpperCase(); saveSettings(st); paintCreate(); } }),
            el("input", { type: "text", value: st.pad_color, placeholder: "#FFFFFF", maxlength: 7,
              
              title: "Six-digit RGB hex color, e.g. #FFFFFF",
              onchange: (e) => {
                const value = e.target.value.trim().toUpperCase();
                if (/^#[0-9A-F]{6}$/.test(value)) {
                  st.pad_color = value;
                  saveSettings(st);
                  paintCreate();
                } else {
                  e.target.value = st.pad_color;
                }
              } }))) : null) : null,
      el("div", { class: "ndmr-grid2" },
        num("ref_resolution", "Resolution (short edge)", 256, 2048, 32, "Pictures are scaled down to this before encoding, never up."),
        num("max_tokens", "Max tokens", 0, 1048576, 256, "Refuses to create anything bigger than this. 0 = no limit."),
        st.mode === "Compressed Reference" ? num("grid", "Grid (long edge)", 2, 64, 2, "How small Compressed goes. 16 is up to 64 tokens per frame.") : null,
        st.mode === "Compressed Reference" ? num("refinement_steps", "Refinement steps", 0, 5000, 50, "How long Compressed is tuned toward the full picture.") : null,
        num("latent_frames", "Clip frames", 1, 1024, 1, "Frames taken from the start of each clip, after its trim. Trim the clip to the moment you want first.", clipFramesHint),
        num("audio_max_seconds", "Voice seconds", 0.5, 600, 0.5, VOICE_SECONDS_TIP)),
      el("label", { class: "ndmr-ilabel" }, "Concept", el("select", { class: "ndmr-sel",
          onchange: (e) => { st.concept_type = e.target.value; saveSettings(st); paintCreate(); } },   // the masking word follows it
        CONCEPTS.map((c) => el("option", { value: c, selected: c === st.concept_type }, c)))),
      el("label", { class: "ndmr-inline" }, el("input", { type: "checkbox", checked: st.write_preview,
        onchange: (e) => { st.write_preview = e.target.checked; saveSettings(st); } }), "Save a preview image beside each file"),
      subjectSection(),
      el("div", { class: "ndmr-fh", style: { marginTop: "8px" } }, "Models"),
      needLook || !needVoice ? vaeSel("videoVae", "H3 video VAE", /minimax.*video|h3.*video/i) : null,
      needVoice ? vaeSel("audioVae", "H3 audio VAE", /minimax.*audio|h3.*audio/i) : null,
      el("div", { class: "ndmr-dim", style: { fontSize: "calc(10.5px * var(--ndmh3-fs, 1))" } },
        "Runs through the queue like any workflow; watch progress here or in the queue panel."));
    paintBudget();
    paintJobs();
  }

  /** Crop, turn or trim a source here without touching its Media
   *  Loader. In a stack, the other photos open locked to the first one's
   *  shape, so you choose which part is kept instead of taking the centre. */
  function cropButton(x, setsFrame, target) {
    const lock = target && !setsFrame && x.use ? (target.lock || (target.first && effDims(target.first))) : null;
    return el("button", { class: "ndmr-btn", title: lock
        ? "Choose which part of this photo is kept. The crop box is locked to the first photo's shape."
        : x.rec.kind === "video" ? "Trim, crop, rotate or mirror this clip for the RefMod (the Media Loader is left as it is)."
        : "Crop, rotate or mirror this picture for the RefMod (the Media Loader is left as it is).",
      onclick: () => openSourceEditor(x) }, x.rec.kind === "video" ? "Trim and crop…" : "Crop and rotate…");   // 0.1.3 (D12.7): wording without the fork's subject tools
  }

  /** Every source the editor can step through, in list order: pictures and
   *  clips, voices to trim, and a Full RefMod's stored frames for the subject. */
  const editable = (x) => ((isLook(x) || x.rec.kind === "audio") && !isStored(x)) || (x.stored != null && subjectable(x));
  const sameRect = (a, b) => !!a && !!b && ["x", "y", "w", "h"].every((k) => Math.abs(a[k] - b[k]) < 1e-3);

  /** The crop, trim and mask editor for one source, with its masking when
   *  Batch Masking applies to it, and ‹ › to the next. Settings changed in
   *  it become the source's own, and like the brush they reach the source
   *  on Apply or ‹ ›; Auto mask keeps the word it ran with straight away. */
  function openSourceEditor(x) {
    const list = sources.filter(editable), i = list.indexOf(x);
    const target = stackTarget(), setsFrame = !editing && x === used().find(isLook);
    const lock = target && !setsFrame && x.use && isLook(x) && !isStored(x)
      ? (target.lock || (target.first && effDims(target.first))) : null;
    // The editor sizes its crop box from the record, and expects the turned size there.
    if (x.dim) { const [w, h] = turnedDims(x); x.rec.width = Math.round(w); x.rec.height = Math.round(h); }
    if (x.dim?.dur && !x.rec.duration) x.rec.duration = x.dim.dur;
    hidePeek();
    const before = JSON.stringify([x.rec.rotate || 0, !!x.rec.mirror]);
    let modal = null;
    // this window's settings, the brush's box, and where the crop was last put while it follows the subject
    const pend = { own: { ...(x.own || {}) }, box: undefined, autoRect: x.autoCrop === "auto" ? x.autoRect : null };
    const unturned = () => (modal.rotate || 0) === (x.rec.rotate || 0) && !!modal.mirror === !!x.rec.mirror;
    /** While the crop follows the subject, move it with this window's settings and brush. */
    const refit = () => {
      if (!modal || x.autoCrop !== "auto" || !sameRect(modal.crop, pend.autoRect) || !unturned()) return;
      const t = stackTarget(), aspect = editing ? editing.px[0] / editing.px[1] : (t && x !== t.first ? t.aspect : 0);
      const r = valIn(pend.own, "subject_crop")
        ? autoCropRect(x, aspect, pend.own, pend.box !== undefined ? pend.box : maskBox(x)) : null;
      if (!r) return;
      modal.crop = { ...r.rect };
      pend.autoRect = r.rect;
      modal.syncCrop();
    };
    const subject = subjectable(x) ? {
      subject: () => x.subj || null,
      marks: x.marks || [],
      word: x.word || "",
      batchWord: wordNow,
      find: async (marks, word) => {
        // the dots are on the picture as the editor shows it now, applied or not
        const own = { ...(x.own || {}) };
        if ("subject_keep_all" in pend.own) own.subject_keep_all = pend.own.subject_keep_all;
        else delete own.subject_keep_all;
        Object.assign(x, { marks, markTurn: [modal.rotate || 0, !!modal.mirror], word: word || undefined, own });
        if (!(await findSubjects([x]))) return false;
        Object.assign(x, { brush: [], brushBox: undefined });       // a fresh mask drops the brush
        pend.box = undefined;
        if (x.autoCrop === "auto" && unturned()) {
          modal.crop = { ...x.rec.crop };
          pend.autoRect = x.autoRect;
          refit();
          modal.syncCrop();
        }
        return true;
      },
      strokes: x.brush || [],
      look: () => ({ blur: valIn(pend.own, "subject_blur_on") ? valIn(pend.own, "subject_blur") : 0,
        grow: growIn(pend.own), edge: edgeIn(pend.own) }),
      encScale: () => encScaleOf(x),
      flags: () => subjectFlags(x, setsFrame, target),
      controls: () => subjControls(x.stored != null ? "stored" : "editor",
        (done) => { modal?.subjectLayer?.changed(done); refit(); }, pend.own),
      own: () => Object.keys(pend.own).length,
      reset: () => { for (const k of Object.keys(pend.own)) delete pend.own[k]; refit(); },
      dirty: () => !sameOwn(pend.own, x.own || {}),
      brushed: (box) => { pend.box = box; refit(); },
      commit: ({ strokes, word, box, size }) => {
        Object.assign(x, { own: { ...pend.own }, word: word || undefined });
        if (box !== undefined) Object.assign(x, { brush: strokes, brushBox: box, brushSize: size });
      },
      decode: x.stored != null ? (strokes) => decodeStored(x, pend.own, strokes) : undefined,
    } : undefined;
    modal = openCropEditor(x.rec, {
      aspect: lock ? lock[0] / lock[1] : undefined,
      aspectLabel: lock ? `first photo (${Math.round(lock[0])}×${Math.round(lock[1])})` : undefined,
      fitMode: lock ? (target?.fitMode || st.fit_mode || "Crop") : "Crop",
      padColor: lock ? (target?.padColor || st.pad_color || "#FFFFFF") : "#FFFFFF",
      say: (m) => toast(m, 4000),
      noCrop: x.stored != null,
      subject,
      nav: list.length > 1 ? { label: `${i + 1} of ${list.length}`,
        step: (d) => openSourceEditor(list[(i + d + list.length) % list.length]) } : undefined,
      onApply: () => {
        // after a turn or mirror an auto crop is worked out again; moved by hand, it's yours
        const turned = JSON.stringify([x.rec.rotate || 0, !!x.rec.mirror]) !== before;
        if (x.autoCrop === "auto" && !turned && !sameRect(x.rec.crop, pend.autoRect ?? x.autoRect)) x.autoCrop = "adjusted";
        x.dim = null; x.probing = false; paintCreate();
      },
    });
  }

  /* ---- subject: SAM finds what each picture or clip is of. Its mask sets
   *      the crop (Crop to subject) and keeps the subject sharp while the
   *      rest is blurred (Blur background); a Full RefMod's stored frames in
   *      edit mode get the blur on their latent instead. The masks are only
   *      kept until the RefMod is saved: the Create and Edit nodes delete
   *      them then. */
  const subjectCfg = () => (editing ? editing.subjCfg : st);
  const subjRes = () => (editing?.visual ? Math.min(...editing.px) : st.ref_resolution);
  /** A setting from `own` (a source's own settings) where it's there, Batch Masking's otherwise. */
  const valIn = (own, key) => (own && key in own ? own[key] : subjectCfg()[key]);
  const cfgOf = (x, key) => valIn(x.own, key);
  const growIn = (own) => Math.min(64, Math.max(0, valIn(own, "subject_grow") ?? Math.round(16 * subjRes() / 768)));
  const edgeIn = (own) => Math.min(64, Math.max(0, valIn(own, "subject_edge") ?? Math.round(12 * subjRes() / 768)));
  const subjGrow = () => growIn(null), subjEdge = () => edgeIn(null);
  const sameOwn = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k]);
  let subjectWord = null;              // Batch Masking's word box; null follows the concept
  const wordNow = () => subjectWord
    ?? (["identity", "pose_motion"].includes(editing ? editing.it.concept : st.concept_type) ? "person" : "");
  /** What a source is masked for: its own word, or Batch Masking's. */
  const wordOf = (x) => (x.word || wordNow()).trim();
  /** How many settings a source has of its own: its word and those changed in its window. */
  const ownCount = (x) => Object.keys(x.own || {}).length + (x.word ? 1 : 0);
  const fullEdit = () => !!editing && editing.visual?.mode === "encode";
  /** New pictures and clips, and the decoded stored frames of a Full RefMod being edited. */
  const subjectable = (x) => false && x.use && ((isLook(x) && !isStored(x)) || (x.stored != null && fullEdit() && !!x.rec.file));   // ND H3: needs SAM
  /** A clip's mask covers the frames Create took when it was found. */
  const clipKey = (x) => JSON.stringify([x.rec.trim || null, st.latent_frames]);
  const subjStale = (x) => !!x.subj && x.rec.kind === "video" && x.subjAt !== clipKey(x);
  /** The box around what's masked, the file's way round: SAM's, or with the
   *  brush, the box Apply worked out. Null when nothing is masked, or SAM's
   *  mask no longer covers the clip's frames. */
  const maskBox = (x) => (x.subj?.found && subjStale(x) ? null
    : x.brush?.length ? x.brushBox || null : x.subj?.found ? x.subj.bbox : null);
  let samList = null, subjectKept = 0;

  async function samChoice() {
    if (!samList) samList = await samCheckpoints();
    let saved = "";
    try { saved = localStorage.getItem(SAM_KEY) || ""; } catch (e) { /* private mode */ }
    return samList.includes(saved) ? saved : (samList.find((c) => /sam3/i.test(c)) || "");
  }

  /** The turn and mirror a source's dots were placed on. Stored frames are never turned. */
  const turnOf = (x) => (isStored(x) ? [0, false] : x.markTurn || [x.rec.rotate || 0, !!x.rec.mirror]);

  /** SAM on these sources in one queue job: pictures that share a word and
   *  Keep every match together, each clip over the frames Create takes from
   *  it. Dots from the editor pick the subject; the word finds it, the
   *  largest match unless Keep every match. True once it has run. */
  async function findSubjects(list) {
    const ckpt = await samChoice();
    if (!ckpt || !/sam3/i.test(ckpt)) { toast("Masking needs the SAM 3.1 checkpoint in models/checkpoints — see Batch Masking", 6000); return false; }
    // with no word, only sources with dots can be found
    list = list.filter((x) => wordOf(x) || (x.marks || []).some((m) => m.positive.length));
    if (!list.length) { toast("Type what to mask first, like person", 4000); return false; }
    const stills = list.filter((x) => x.rec.kind === "picture" && x.rec.file), clips = list.filter((x) => x.rec.kind === "video");
    const base = { model: ["1", 0], clip: ["1", 1], threshold: 0.5, subject: true };
    const most = (x) => (cfgOf(x, "subject_keep_all") ? 4 : 1);
    const prompt = { 1: { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: ckpt } } }, targets = {};
    let id = 2;
    const groups = new Map();
    for (const x of stills) {
      const key = JSON.stringify([wordOf(x), most(x)]);
      groups.set(key, [...(groups.get(key) || []), x]);
    }
    for (const [key, xs] of groups) {
      const [text, max_objects] = JSON.parse(key);
      prompt[id] = { class_type: MASK_NODE, inputs: { ...base, text, max_objects, video: "", points: "", start: 0, end: 0,
        pictures: JSON.stringify(xs.map((x) => { const [rotate, mirror] = turnOf(x);
          return { file: x.rec.file, rotate, mirror, positive: x.marks?.[0]?.positive || [], negative: x.marks?.[0]?.negative || [] }; })) } };
      targets[id++] = xs;
    }
    for (const x of clips) {
      // clips are masked on the file's own frame: dots on a mirrored view are flipped back
      const back = (p) => ({ x: turnOf(x)[1] ? 1 - p.x : p.x, y: p.y });
      const marks = (x.marks || []).filter((m) => m.positive.length);
      prompt[id] = { class_type: MASK_NODE, inputs: { ...base, text: wordOf(x), max_objects: most(x), video: x.rec.file,
        start: Number(x.rec.trim?.start) || 0, end: x.rec.trim?.end != null ? Number(x.rec.trim.end) : 0,
        max_frames: h3Take(Math.min(st.latent_frames, clipFrames(x) || st.latent_frames)),
        points: marks.length ? JSON.stringify({ frames: marks.map((m) => ({ time: m.time,
          positive: m.positive.map(back), negative: m.negative.map(back) })) }) : "" } };
      targets[id++] = [x];
    }
    list.forEach((x) => { x.finding = true; });
    paintCreate();
    try {
      const out = await runHidden(prompt);
      for (const [node, xs] of Object.entries(targets)) {
        const found = out[node]?.mmh3_subject || [];
        xs.forEach((x, k) => {
          x.subj = found[k] || { found: false };
          x.subjAt = clipKey(x);
          x.subjGone = false;
        });
      }
      subjectKept = applyAutoCrops();
      return true;
    } catch (err) {
      toast(`Masking failed: ${err.message}`, 6000);
      throw err;
    } finally {
      list.forEach((x) => { x.finding = false; });
      paintCreate();
    }
  }

  /** The crop around a source's subject: its box enlarged by the margin,
   *  grown (never shrunk) to `aspect` when the stack locks one, slid to stay
   *  inside the picture. `cut` when the locked shape can't hold the subject. */
  function autoCropRect(x, aspect, own = x.own, b = maskBox(x)) {
    if (!b || !x.dim) return null;
    const video = x.rec.kind === "video";             // clips aren't turned when they're sent
    const side = x.dim.turned && ((parseInt(x.rec.rotate, 10) || 0) % 180 + 180) % 180 === 90;
    const [W, H] = !video ? turnedDims(x) : side ? [x.dim.h, x.dim.w] : [x.dim.w, x.dim.h];
    const r = turnRect(b, video ? 0 : x.rec.rotate, !!x.rec.mirror);
    const m = valIn(own, "subject_margin"), sw = r.w * W, sh = r.h * H;
    const cx = (r.x + r.w / 2) * W, cy = (r.y + r.h / 2) * H;
    let bw = sw * m, bh = sh * m, cut = false;
    if (aspect) {
      if (bw / bh < aspect) bw = bh * aspect; else bh = bw / aspect;
      if (bw > W || bh > H) {
        const k = Math.min(W / bw, H / bh);
        bw *= k; bh *= k;
        cut = bw < sw - 0.5 || bh < sh - 0.5;
      }
    } else { bw = Math.min(bw, W); bh = Math.min(bh, H); }
    const x0 = Math.min(W - bw, Math.max(0, cx - bw / 2)), y0 = Math.min(H - bh, Math.max(0, cy - bh / 2));
    return { rect: { x: x0 / W, y: y0 / H, w: bw / W, h: bh / H }, cut };
  }

  /** Crops that follow the subject, worked out again from what's set now:
   *  the first picture's own box sets the stack's shape for the rest. A crop
   *  you adjusted (or set before masking) is left alone. Returns how many were. */
  function applyAutoCrops() {
    let kept = 0;
    for (const x of used().filter((y) => isLook(y) && !isStored(y))) {
      if (x.autoCrop === "adjusted" || (x.autoCrop !== "auto" && x.rec.crop)) { if (maskBox(x)) kept++; continue; }
      const t = stackTarget();
      const aspect = editing ? editing.px[0] / editing.px[1] : (t && x !== t.first ? t.aspect : 0);
      const r = cfgOf(x, "subject_crop") ? autoCropRect(x, aspect) : null;
      if (r) Object.assign(x, { autoCrop: "auto", autoRect: r.rect, subjCut: r.cut }), x.rec.crop = r.rect;
      else if (x.autoCrop === "auto") { x.rec.crop = null; Object.assign(x, { autoCrop: null, autoRect: null, subjCut: false }); }
    }
    return kept;
  }

  /** Encoded pixels per pixel of the file, after its crop: what Create's
   *  resolution, the stack's frame or the edited file's size does to it. */
  function encScaleOf(x) {
    const d = effDims(x);
    if (!d) return 1;
    if (editing) return Math.max(editing.px[0] / d[0], editing.px[1] / d[1]);
    const t = stackTarget();
    if (t && x !== t.first) {
      const f = effDims(t.first);
      if (!f) return 1;
      const sc = Math.min(1, st.ref_resolution / Math.min(...f));
      return Math.max(Math.max(32, pyRound(f[0] * sc / 32) * 32) / d[0], Math.max(32, pyRound(f[1] * sc / 32) * 32) / d[1]);
    }
    return Math.min(1, st.ref_resolution / Math.min(...d));
  }

  /** What to know about a source's subject and crop, for its row and the editor. */
  function subjectFlags(x, setsFrame, target) {
    const out = [];
    if (x.subj?.found && x.subjGone) out.push("Auto mask again: the subject mask was cleaned up");
    else if (x.subj?.found && subjStale(x)) out.push("Auto mask again: the trim or Clip frames changed since it was masked");
    else if (x.subj && !x.subj.found && !x.brush?.length) out.push("No subject found: kept whole, not blurred");
    else if (x.brush?.length && !x.brushBox) out.push("Nothing left masked after the brush: kept whole, not blurred");
    if (x.subjCut && x.autoCrop === "auto") out.push("Subject cut off: the locked shape can't fit around it with this margin");
    const d = isLook(x) && !isStored(x) && x.rec.crop ? effDims(x) : null;
    if (d) {
      const short = Math.min(...d);
      const stacked = editing || (target && !setsFrame);
      const f = target?.first ? effDims(target.first) : null;
      const frame = editing ? Math.min(...editing.px) : stacked && f ? Math.min(st.ref_resolution, ...f) : st.ref_resolution;
      if (short < 0.6 * frame) out.push(stacked
        ? `Small crop: ${Math.round(short)} px, enlarged ${(frame / short).toFixed(1)}× to fit`
        : `Small crop: the RefMod will be ${Math.round(d[0])}×${Math.round(d[1])} (set to ${st.ref_resolution})`);
    }
    return out;
  }

  /** The masking settings as controls: `where` is Batch Masking ("section"),
   *  or the source editor for a picture or clip ("editor") or a stored
   *  frame ("stored"). The window's are `own`, the source's: each follows
   *  Batch Masking until it's changed there, and is marked once it is.
   *  `changed(done)` follows every move, `done` once a value is set. */
  function subjControls(where, changed, own = null) {
    const c = subjectCfg(), save = () => { if (!editing && !own) saveSettings(st); };
    const get = (key) => valIn(own, key);
    const put = (key, v) => { (own || c)[key] = v; };
    const mine = (key) => (own && key in own ? " ndmr-own" : "");
    const tip = (key, title) => (own && key in own ? `${title} Changed for this picture only.` : title);
    const slider = (key, label, title, min, max, step, typedMax, read, write, unit) => {
      const num = el("input", { class: "ndmr-num ndmr-subjnum", type: "number", min, max: typedMax, step, value: read(),
        onchange: (e) => { if (e.target.value !== "" && Number.isFinite(+e.target.value)) write(+e.target.value);
          e.target.value = read(); range.value = Math.min(max, read()); save(); changed(true); } });
      const range = el("input", { type: "range", min, max, step, value: Math.min(max, read()),
        oninput: (e) => { write(+e.target.value); num.value = read(); changed(false); },
        onchange: () => { save(); changed(true); } });
      return el("label", { class: "ndmr-subjctl" + mine(key), title: tip(key, title) },
        el("span", {}, label), range, num, el("span", { class: "ndmr-dim" }, unit));
    };
    const check = (key, label, title) => el("label", { class: "ndmr-inline" + mine(key), title: tip(key, title) },
      el("input", { type: "checkbox", checked: !!get(key), onchange: (e) => { put(key, e.target.checked); save(); changed(true); } }),
      label);
    const clampTo = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(v)));
    const blur = slider("subject_blur", "Blur", "How much the background is blurred: the Gaussian radius, in pixels of the " +
      "picture as it's encoded. The subject itself stays sharp.", 1, 64, 1, 256, () => get("subject_blur"),
      (v) => put("subject_blur", clampTo(v, 1, 256)), "px");
    const grow = slider("subject_grow", "Grow", "Widens the subject before the blur so hair and edges stay sharp, in pixels " +
      "of the picture as it's encoded. Starts at a size that suits the RefMod's resolution.", 0, 64, 1, 64, () => growIn(own),
      (v) => put("subject_grow", clampTo(v, 0, 64)), "px");
    const edge = slider("subject_edge", "Edge", "Softens the edge of the subject over this many pixels, so the blur fades in " +
      "instead of starting at a line. Starts at a size that suits the RefMod's resolution.", 0, 64, 1, 64, () => edgeIn(own),
      (v) => put("subject_edge", clampTo(v, 0, 64)), "px");
    const background = slider("subject_background", "Background kept", "Stored frames: how much of the background outside " +
      "the subject stays as it was. 0% blurs it fully. It's blended on the stored frame itself, so its edge follows the " +
      "latent's 16-pixel cells.", 0, 100, 5, 100, () => get("subject_background"),
      (v) => put("subject_background", clampTo(v, 0, 100)), "%");
    const keepAll = check("subject_keep_all", "Keep every match", "Off: the largest match in each picture is the subject. " +
      "On: every match is, for a RefMod of more than one person.");
    if (where === "stored") return [background, grow, keepAll];
    const margin = slider("subject_margin", "Margin", "How much room the crop keeps around the subject: its box enlarged " +
      "this many times, then fitted to the stack's shape and kept inside the picture.", 1.25, 3, 0.25, 3,
      () => get("subject_margin"), (v) => put("subject_margin", Math.min(3, Math.max(1.25, Math.round(v * 4) / 4))), "×");
    const crop = check("subject_crop", "Crop to subject", "Crop each picture and clip to its subject, with room around it. " +
      "A crop you adjust by hand is kept; Back to auto hands it back.");
    const blurOn = check("subject_blur_on", "Blur background", "Blur everything but the subject before it's encoded, so " +
      "props and the background don't bleed into the RefMod. It doesn't change the token count.");
    if (where === "editor") {
      return [crop, get("subject_crop") ? margin : null, blurOn, ...(get("subject_blur_on") ? [blur, grow, edge] : []), keepAll];
    }
    return { margin, blur, grow, edge, background, crop, blurOn, keepAll };
  }

  /** Batch Masking in the settings pane, while there's something it applies to. */
  function subjectSection() {
    if (!MASK_NODE) return null;     // ND H3: no SAM
    const list = used().filter(subjectable);
    if (!list.length) return null;
    const c = subjectCfg();
    const finding = list.some((x) => x.finding);
    const ctl = subjControls("section", (done) => { if (done) { applyAutoCrops(); paintCreate(); } });
    const sel = el("select", { class: "ndmr-sel", onchange: (e) => { try { localStorage.setItem(SAM_KEY, e.target.value); } catch (err) { /* private mode */ } } });
    const samNote = el("div", { class: "ndmr-dim" });
    samChoice().then((pick) => {
      setChildren(sel, samList.map((m) => el("option", { value: m, selected: m === pick }, m)));
      if (!samList.some((m) => /sam3/i.test(m))) setChildren(samNote, "No SAM 3.1 checkpoint found. Put ",
        el("a", { href: SAM_LINK, target: "_blank", rel: "noopener" }, "sam3.1_multiplex_fp16.safetensors"),
        " in models/checkpoints; nothing is downloaded for you.");
    });
    const tried = list.filter((x) => x.subj), found = tried.filter((x) => x.subj.found).length;
    const fresh = list.filter((x) => !x.brush?.length), brushed = list.length - fresh.length;
    const own = list.filter((x) => ownCount(x)).length;
    const storedTo = editing && list.some((x) => x.stored != null);
    return el("div", { class: "ndmr-subjsec" },
      el("div", { class: "ndmr-fh", style: { marginTop: "8px" } }, "Batch Masking"),
      el("input", { class: "ndmr-search", value: wordNow(), placeholder: "what to mask, like person",
        "aria-label": "What to mask", oninput: (e) => { subjectWord = e.target.value; } }),
      el("button", { class: "ndmr-btn primary ndmr-maskall", disabled: finding,
        title: "Find this in every picture and clip with SAM 3.1 and mask it, all in one queue job. A picture with its " +
          "own word uses that; pictures you brushed are left alone.",
        onclick: () => {
          if (!fresh.length) { toast("Every picture here is brushed: Auto mask in its editor redoes one", 5000); return; }
          findSubjects(fresh).catch(() => {});
        } }, finding ? "Masking…" : "Find and Mask All"),
      ctl.keepAll,
      el("label", { class: "ndmr-ilabel", title: "The SAM 3.1 checkpoint masking runs with (from models/checkpoints)" }, "SAM model", sel),
      samNote,
      ctl.crop,
      c.subject_crop ? ctl.margin : null,
      ctl.blurOn,
      c.subject_blur_on ? el("div", { class: "ndmr-subjctls" }, ctl.blur, ctl.grow, ctl.edge,
        storedTo ? ctl.background: null) : null,
      editing && !fullEdit() && sources.some((x) => x.stored != null) ? el("div", { class: "ndmr-dim" },
        "Stored frames of a Compressed RefMod can't have their background blurred: they hold too little detail " +
        "to mask. Pictures you add still can.") : null,
      el("div", { class: "ndmr-dim" }, finding ? "Masking… (in the queue)"
        : [tried.length ? `Found in ${found} of ${tried.length}`
            : "Find and Mask All looks for this in every picture and clip, then crops and blurs around it.",
          subjectKept ? `kept ${subjectKept} crop${subjectKept === 1 ? "" : "s"} you adjusted` : "",
          brushed ? `${brushed} brushed, left alone` : "",
          own ? `${own} with settings of ${own === 1 ? "its" : "their"} own` : ""].filter(Boolean).join(" · ")));
  }

  /** The Create tab's record of a source's subject, for the Create and Edit
   *  nodes: its mask, its brush and what to do with them. A source with
   *  settings of its own sends Batch Masking's too, for the RefMod's details. */
  function subjectSpec(x) {
    if (isStored(x) || !maskBox(x) || (x.subj?.found && x.subjGone)) return null;
    const c = subjectCfg(), own = x.own;
    const crop = !!valIn(own, "subject_crop") && x.autoCrop === "auto";
    const blur = valIn(own, "subject_blur_on") ? valIn(own, "subject_blur") : 0;
    if (!crop && !blur) return null;
    const spec = { mask: x.subj?.found ? x.subj.file : null, word: wordOf(x), margin: valIn(own, "subject_margin"),
      crop, blur, grow: growIn(own), edge: edgeIn(own) };
    if (x.brush?.length) Object.assign(spec, { strokes: x.brush, size: x.brushSize });
    if (ownCount(x)) spec.batch = { word: wordNow().trim(), margin: c.subject_margin, crop: !!c.subject_crop,
      blur: c.subject_blur_on ? c.subject_blur : 0, grow: subjGrow(), edge: subjEdge() };
    return spec;
  }

  /** A stored frame's mask, brush and settings, as the Edit and Inspect nodes take them. */
  const storedEntry = (x, own, strokes) => ({ mask: x.subj?.found ? x.subj.file : null,
    ...(strokes.length ? { strokes } : {}), background: valIn(own, "subject_background") / 100, grow: growIn(own) });

  /** The stored frames to blur in edit mode, for the Edit node's stored_blur.
   *  The top-level values are Batch Masking's, for the RefMod's details. */
  function storedBlurPlan() {
    const c = subjectCfg();
    if (!fullEdit() || !c.subject_blur_on) return null;
    const masks = {};
    for (const x of used()) {
      if (x.stored != null && maskBox(x) && !(x.subj?.found && x.subjGone)) masks[x.stored] = storedEntry(x, x.own, x.brush || []);
    }
    return Object.keys(masks).length
      ? { background: c.subject_background / 100, grow: subjGrow(), word: wordNow().trim(), masks } : null;
  }

  /** A stored frame decoded with its background blurred, for the editor's
   *  Result: with the window's settings and brush, applied or not. */
  async function decodeStored(x, own, strokes) {
    const vae = guessVae("videoVae", /minimax.*video|h3.*video/i);
    if (!vae) throw new Error("choose the H3 video VAE on the Create tab first");
    const out = await runHidden({
      1: { class_type: "VAELoader", inputs: { vae_name: vae } },
      2: { class_type: INSPECT_NAME, inputs: { file: editing.visual.file, view: "frames", strength: 1, audio_seconds: 30,
        vae: ["1", 0], stored_blur: JSON.stringify({ masks: { [x.stored]: storedEntry(x, own, strokes) } }) } },
    });
    const img = out["2"]?.images?.[0];
    if (!img) throw new Error("nothing came back");
    return tempURL(img);
  }

  /** What a voice keeps, for its row. */
  function voiceRow(x) {
    const s = voiceSeconds(x), dur = x.dim?.dur || +x.rec.duration || 0;
    const what = voiceTrimmed(x) ? (s == null ? "its trim kept" : `${s.toFixed(1)} s kept (its trim)`)
      : s == null ? `up to ${st.audio_max_seconds} s kept (Voice seconds)`
      : dur > st.audio_max_seconds ? `first ${s.toFixed(1)} s kept (Voice seconds)` : `all ${s.toFixed(1)} s kept`;
    return `voice: ${what}` + (s != null ? ` · about ${fmt(Math.round(s * 80))} tokens` : "");
  }
  /** A source's subject on its row: found or not, who set its crop, and
   *  anything to look at. */
  function subjectLine(x, setsFrame, target) {
    const flags = subjectFlags(x, setsFrame, target);
    const live = !!maskBox(x) && !(x.subj?.found && x.subjGone);
    const back = live && cfgOf(x, "subject_crop") && x.stored == null && x.autoCrop !== "auto" && (x.autoCrop === "adjusted" || !!x.rec.crop);
    const state = x.finding ? "masking… (in the queue)"
      : [live ? (x.subj?.found ? "subject found" : "masked by hand") : "", live && x.subj?.found && x.brush?.length ? "brushed" : "",
        live && x.autoCrop === "auto" ? "the crop follows it" : back ? "crop set by hand" : "",
        ownCount(x) ? "own mask settings" : ""].filter(Boolean).join(" · ");
    if (!state && !flags.length) return null;
    return el("div", { class: "ndmr-subjline" },
      state ? el("div", { class: "ndmr-dim" }, state,
        back ? el("button", { class: "ndmr-btn ndmr-sm", title: "Crop around the subject again, as masking does",
          onclick: () => { x.autoCrop = null; x.rec.crop = null; paintCreate(); } }, "Back to auto") : null) : null,
      flags.map((f) => el("div", { class: "ndmr-fitcap warn" }, f)));
  }

  let dragSrc = null;
  function moveSource(from, to) {
    if (from === to || from < 0 || to < 0 || from >= sources.length || to >= sources.length) return;
    const [m] = sources.splice(from, 1); sources.splice(to, 0, m); paintCreate();
  }
  const SOURCE_WORD = { picture: "Image", video: "Video", audio: "Audio" };
  function sourceRow(x, i, setsFrame, target) {
    const k = x.rec.kind === "picture" ? "image" : x.rec.kind;
    const bits = [];
    const d = isStored(x) ? null : effDims(x);
    if (d) bits.push(`${Math.round(d[0])}×${Math.round(d[1])}`);
    if (x.stored != null) bits.push(x.clip ? "kept as stored \u00b7 part of a clip" : "kept as stored");
    if (x.dim?.dur || x.rec.duration) bits.push(`${Number(x.dim?.dur || x.rec.duration).toFixed(1)} s`);
    if (x.rec.trim && (x.rec.trim.start || x.rec.trim.end)) bits.push(`trim ${Number(x.rec.trim.start || 0).toFixed(1)}–${x.rec.trim.end != null ? Number(x.rec.trim.end).toFixed(1) : "end"} s`);
    if (x.rec.crop) bits.push("cropped");
    const f = isLook(x) && x.use ? framesOf(x) : null;
    const row = el("div", { class: "ndmr-src" + (x.use ? "" : " off") + (dragSrc === i ? " dragging" : "") },
      el("button", { class: "ndmr-grip", draggable: true, title: "Drag to reorder (or arrow keys)",
        onkeydown: (e) => { if (e.key === "ArrowUp") { e.preventDefault(); moveSource(i, i - 1); }
          if (e.key === "ArrowDown") { e.preventDefault(); moveSource(i, i + 1); } } }, "⠇"),
      el("input", { type: "checkbox", checked: x.use, "aria-label": "Use this source", onchange: (e) => { x.use = e.target.checked; paintCreate(); } }),
      el("div", { class: "ndmr-srcleft" },
        isStored(x) && !x.rec.file
          ? el("div", { class: "ndmr-sprev" }, el("span", { class: "ndmr-dim" }, editing?.decodeError ? "no preview" : "decoding…"))
          : target && x.use && isLook(x) && !isStored(x)
          ? fitPreview(x.rec, target, setsFrame, () => `${x.name} · ` + (setsFrame ? "sets dataset size and aspect ratio"
              : effDims(x) ? fitCaption(fitOf(effDims(x)[0] / effDims(x)[1], target)).toLowerCase() : ""))
          : sourcePreview(x.rec, x.name),
        el("div", { class: "ndmr-srckindrow" },
          el("span", { class: `ndmr-kind ${KIND[k]?.cls || "pic"}` }, isStored(x) ? "STORED" : (KIND[k]?.short || "REF")),
          el("span", { class: "ndmr-srcpos", title: "Place in the list — the order frames are stored in. Drag to reorder." },
            `${x.stored != null ? "Frame" : x.storedVoice ? "Voice" : SOURCE_WORD[x.rec.kind] || "Source"} ${i + 1}/${sources.length}`))),
      el("div", { class: "ndmr-srcmain" },
        combine || editing
          ? el("div", { class: "ndmr-srctitle" }, el("b", {}, x.name),
              combine && setsFrame && used().filter(isLook).length > 1 ? el("span", { class: "ndmr-framechip",
                title: "Every photo in this RefMod is made this size and shape (portrait, landscape or square). " +
                  "The other sources are fitted with the selected Image fit mode." },
                "Sets dataset size and aspect ratio") : null)
          : el("input", { class: "ndmr-search", value: x.name, "aria-label": "RefMod name", onchange: (e) => {
              x.name = cleanName(e.target.value); e.target.value = x.name; if (x._subjLabel) x._subjLabel.textContent = x.name;
              paintBudget(); } }),
        el("div", { class: "ndmr-dim" }, [x.origin, ...bits].filter(Boolean).join(" · ")),
        f != null ? el("div", { class: "ndmr-dim" }, x.rec.kind === "video"
          ? (() => { const n = clipFrames(x), take = h3Take(Math.min(st.latent_frames, n));
              return `first ${take} of ${n} frames \u2192 ${f} stored frame${f === 1 ? "" : "s"}`; })()
          : `${f} frame${f === 1 ? "" : "s"}`) : null,
        target && x.use && isLook(x) && !isStored(x) && !setsFrame && effDims(x) ? (() => {
          const [w, h] = effDims(x), fit = fitOf(w / h, target);
          return el("div", { class: "ndmr-fitcap" + (fit.keep < 0.8 ? " warn" : "") }, fitCaption(fit));
        })() : null,
        (x.rec.kind === "video" && x.rec.has_audio) ? el("label", { class: "ndmr-inline" },
          el("input", { type: "checkbox", checked: x.voice, onchange: (e) => { x.voice = e.target.checked; paintCreate(); } }), "include its soundtrack as a voice") : null,
        x.voice && x.use && !isStored(x) ? el("div", { class: "ndmr-dim" }, voiceRow(x)) : null,
        subjectable(x) ? subjectLine(x, setsFrame, target) : null,
        isLook(x) && !isStored(x) ? el("div", { class: "ndmr-srcacts" }, cropButton(x, setsFrame, target))
        : x.stored != null && subjectable(x) ? el("div", { class: "ndmr-srcacts" }, el("button", { class: "ndmr-btn",
            title: "Mask this stored frame and see its background blurred", onclick: () => openSourceEditor(x) }, "Mask…"))
        : x.rec.kind === "audio" && !isStored(x) ? el("div", { class: "ndmr-srcacts" }, el("button", { class: "ndmr-btn",
            title: "Trim this voice for the RefMod (the Media Loader is left as it is). A trimmed voice keeps its whole trim.",
            onclick: () => openSourceEditor(x) }, "Trim…"))
        : null),
      el("button", { class: "ndmr-x", title: isStored(x) ? "Drop this from the RefMod" : "Remove from the list",
        onclick: () => { sources.splice(i, 1); paintTabs(); } }, "×"));
    row.addEventListener("dragstart", (e) => {
      if (!e.target.closest?.(".ndmr-grip")) { e.preventDefault(); return; }
      dragSrc = i; row.classList.add("dragging");
      try { e.dataTransfer.setData("text/x-ndmr-src", String(i)); e.dataTransfer.effectAllowed = "move"; } catch (_) {}
    });
    row.addEventListener("dragover", (e) => {
      if (dragSrc == null || dragSrc === i) return;
      e.preventDefault(); row.classList.add("drop-before");
    });
    row.addEventListener("dragleave", () => row.classList.remove("drop-before"));
    row.addEventListener("drop", (e) => {
      if (dragSrc == null) return;
      e.preventDefault(); e.stopPropagation();
      const from = dragSrc; dragSrc = null; moveSource(from, i);
    });
    row.addEventListener("dragend", () => { if (dragSrc != null) { dragSrc = null; paintCreate(); } });
    return row;
  }

  /* ---- submit through the queue */
  async function submit() {
    if (editing) return submitEditPlan();
    const use = used();
    if (!use.length) return;
    paintBudget();
    if (blocked) { toast(budgetEl.textContent.replace(/^⚠ /, ""), 5000); return; }
    const needLook = use.some(isLook), needVoice = use.some((x) => x.voice);
    if (needLook && !st.videoVae) { toast("Choose the H3 video VAE first", 4000); return; }
    if (needVoice && !st.audioVae) { toast("Choose the H3 audio VAE first", 4000); return; }
    if (use.some((x) => x.finding)) { toast("Wait for masking to finish", 4000); return; }
    // Create's resolution decides size, so a loader's size cap doesn't ride along.
    const recOf = (x) => { const r = { ...x.rec }; delete r.resize; if (r.kind === "video") r.audio_mode = x.voice ? "paired" : "off";
      const subject = subjectSpec(x); if (subject) r.subject = subject; return r; };
    const groups = combine
      ? [{ name: stackName || defaultStackName(), members: use, subject: subjectName, appearance: appearanceText, voiceDesc: voiceText,
           retained: retainedText }]
      : use.map((x) => ({ name: x.name, members: [x], subject: x.subject || "", appearance: x.appearance || "", voiceDesc: x.voiceDesc || "",
           retained: x.retained || "" }));
    const names = groups.map((g) => g.name);
    if (names.some((n) => !n)) { toast("Every RefMod needs a name", 4000); return; }
    if (groups.some((g) => g.subject && !SUBJECT_OK.test(g.subject))) { toast(SUBJECT_RULE, 5000); return; }
    if (groups.some((g) => [g.appearance, g.voiceDesc, g.retained].some((t) => oneLine(t).length > DESC_LIMIT))) {
      toast(DESC_RULE, 5000); return; }
    if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) { toast("Two sources have the same name", 4000); return; }
    const prompt = {}; let id = 1;
    const vid = needLook ? String(id++) : null;
    if (vid) prompt[vid] = { class_type: "VAELoader", inputs: { vae_name: st.videoVae } };
    const aid = needVoice ? String(id++) : null;
    if (aid) prompt[aid] = { class_type: "VAELoader", inputs: { vae_name: st.audioVae } };
    for (const g of groups) {
      const inputs = { name: g.name, subfolder: st.subfolder || "", mode: st.mode, ref_resolution: st.ref_resolution,
        grid: st.grid, latent_frames: st.latent_frames, refinement_steps: st.refinement_steps, max_tokens: st.max_tokens,
        audio_max_seconds: st.audio_max_seconds, concept_type: st.concept_type, description: "",
        fit_mode: st.fit_mode, pad_color: st.pad_color,
        subject_name: g.subject || "",
        appearance: g.members.some(isLook) ? oneLine(g.appearance) : "",
        voice_description: g.members.some((x) => x.voice) ? oneLine(g.voiceDesc) : "",
        retained_attributes: g.members.some(isLook) ? oneLine(g.retained) : "",
        write_preview: !!st.write_preview, source: JSON.stringify(g.members.map(recOf)) };
      if (vid && g.members.some(isLook)) inputs.vae = [vid, 0];
      if (aid && g.members.some((x) => x.voice)) inputs.audio_vae = [aid, 0];
      prompt[String(id++)] = { class_type: CREATE_NAME, inputs };
    }
    createBtn.disabled = true;
    try {
      // Core's own queue route: no pack token involved, and ComfyUI manages
      // the VAEs' memory as for any workflow.
      const r = await api.fetchApi("/prompt", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, client_id: api.clientId }) });
      const d = await r.json();
      if (!r.ok || d.error) {
        const errs = Object.values(d.node_errors || {}).flatMap((n) => (n.errors || []).map((e) => e.message || e.details || ""));
        throw new Error((d.error && (d.error.message || d.error)) + (errs.length ? ": " + errs.join("; ") : ""));
      }
      jobs.unshift({ prompt_id: d.prompt_id, names, status: "queued", msg: `#${d.number} in the queue`, progress: 0, saved: [],
        files: use.map((x) => x.rec.file) });
      hook(); watchJob(d.prompt_id); paintJobs();
      subjectName = appearanceText = voiceText = retainedText = "";   // these belong to the RefMod just made
      toast(`Queued ${names.length === 1 ? names[0] : `${names.length} RefMods`}`);
    } catch (err) {
      toast(`Couldn't queue: ${err.message}`, 6000);
    } finally { paintBudget(); }
  }

  /** ND H3: Edit RefMod's Image fit. Defaults to the file's header, else Pad and #FFFFFF. */
  function savedFit() {
    const v = editing?.visual || {};
    const mode = ["Crop", "Pad", "Stretch"].includes(v.fit_mode) ? v.fit_mode : "Pad";
    const color = /^#[0-9a-fA-F]{6}$/.test(v.pad_color || "") ? v.pad_color.toUpperCase() : "#FFFFFF";
    return { mode, color };
  }
  function editFit() {
    const saved = savedFit();
    return { mode: editing?.fitMode || saved.mode, color: editing?.padColor || saved.color };
  }
  function editFitField() {
    const cur = editFit(), saved = savedFit();
    return el("div", { class: "ndmr-grid2" },
      el("label", { class: "ndmr-ilabel", title: `Saved in the file: ${saved.mode}${saved.mode === "Pad" ? " " + saved.color: ""}` },
        "Image fit", el("select", { class: "ndmr-sel",
          onchange: (e) => { editing.fitMode = e.target.value; paintCreate(); } },
          ["Crop", "Pad", "Stretch"].map((m) => el("option", { value: m, selected: cur.mode === m },
            m + (m === saved.mode ? " (as saved)" : ""))))),
      cur.mode === "Pad" ? el("label", { class: "ndmr-ilabel" }, "Padding color (HEX)",
        el("div", { class: "ndmr-padrow" },
          el("input", { type: "color", value: cur.color, title: "Choose padding color",
            onchange: (e) => { editing.padColor = e.target.value.toUpperCase(); paintCreate(); } }),
          el("input", { type: "text", value: cur.color, placeholder: "#FFFFFF", maxlength: 7,
            title: "Six-digit RGB hex color, e.g. #FFFFFF",
            onchange: (e) => {
              const value = e.target.value.trim().toUpperCase();
              if (/^#[0-9A-F]{6}$/.test(value)) { editing.padColor = value; paintCreate(); }
              else e.target.value = editFit().color;          // invalid HEX rolls back
            } }))) : null);
  }

  /** Save an edit: one Edit node run with the frame order, the additions
   *  and the voice change; the library rescans and reselects the file. */
  async function submitEditPlan() {
    const plan = editPlan();
    paintBudget();
    if (!plan || (!plan.changed && !editing.copy) || blocked) return;
    const saveAs = editing.copy ? copyTarget() : "";
    // blurred stored frames get their encoder frames remade, which needs the VAE too
    const needLook = plan.adds.length > 0 || plan.blurred > 0, needVoice = plan.voice === "new";
    if (needLook && !st.videoVae) { toast("Choose the H3 video VAE first", 4000); return; }
    if (needVoice && !st.audioVae) { toast("Choose the H3 audio VAE first", 4000); return; }
    if (used().some((x) => x.finding)) { toast("Wait for masking to finish", 4000); return; }
    const recOf = (x) => { const r = { ...x.rec }; delete r.resize; if (r.kind === "video") r.audio_mode = x.voice ? "paired" : "off";
      const subject = subjectSpec(x); if (subject) r.subject = subject; return r; };
    const prompt = {}; let id = 1;
    const vid = needLook ? String(id++) : null;
    if (vid) prompt[vid] = { class_type: "VAELoader", inputs: { vae_name: st.videoVae } };
    const aid = needVoice ? String(id++) : null;
    if (aid) prompt[aid] = { class_type: "VAELoader", inputs: { vae_name: st.audioVae } };
    const file = (editing.visual || editing.audio).file;
    const inputs = { file, frames: editing.visual && !plan.same ? JSON.stringify(plan.order) : "",
      add: JSON.stringify(plan.adds.map(recOf)), latent_frames: st.latent_frames, audio_max_seconds: st.audio_max_seconds,
      voice: plan.voice === "new" ? JSON.stringify(recOf(plan.newVoice)) : plan.voice, save_as: saveAs,
      subject_name: plan.nameChanged ? (plan.subject || "-") : "",
      appearance: plan.appearanceChanged ? (plan.appearance || "-") : "",
      voice_description: plan.voiceDescChanged ? (plan.voiceDesc || "-") : "",
      retained_attributes: plan.retainedChanged ? (plan.retained || "-") : "",
      stored_blur: plan.blur ? JSON.stringify(plan.blur) : "" };
    if (editing.visual) {
      const f = editFit(), saved = savedFit();
      const asSaved = f.mode === saved.mode && f.color === saved.color;
      inputs.fit_mode = asSaved ? "as saved" : f.mode;
      inputs.pad_color = asSaved ? "" : f.color;
    }
    if (vid) inputs.vae = [vid, 0];
    if (aid) inputs.audio_vae = [aid, 0];
    prompt[String(id++)] = { class_type: EDIT_NAME, inputs };
    if (needVoice) {
      const dur = plan.newVoice.dim?.dur || plan.newVoice.rec.duration || 0, cap = st.audio_max_seconds;
      if (!voiceTrimmed(plan.newVoice) && dur > cap + 0.05) toast(`Keeping the first ${cap} s of the ${dur.toFixed(1)} s voice — "Voice seconds" sets the limit`, 6000);
    }
    createBtn.disabled = true;
    try {
      const r = await api.fetchApi("/prompt", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, client_id: api.clientId }) });
      const d = await r.json();
      if (!r.ok || d.error) {
        const errs = Object.values(d.node_errors || {}).flatMap((n) => (n.errors || []).map((e) => e.message || e.details || ""));
        throw new Error((d.error && (d.error.message || d.error)) + (errs.length ? ": " + errs.join("; ") : ""));
      }
      const usedNew = used().filter((x) => !isStored(x));
      jobs.unshift({ prompt_id: d.prompt_id, names: [saveAs || editing.it.label], status: "queued", msg: `#${d.number} in the queue`,
        progress: 0, saved: [], edit: editing.name, show: saveAs || editing.name, consumed: usedNew });
      hook(); watchJob(d.prompt_id); paintJobs();
      toast(saveAs ? `Queued a copy as ${saveAs}` : `Queued the changes to ${editing.it.label}`);
    } catch (err) {
      toast(`Couldn't queue: ${err.message}`, 6000);
    } finally { paintBudget(); }
  }

  let hooked = false, gone = false;      // gone: this dialog is closed; its pollers stop
  const onEvt = {
    executing: (e) => { const j = jobs.find((x) => x.prompt_id === e.detail?.prompt_id); if (j && e.detail?.node) { j.status = "running"; j.msg = j.frames ? "decoding…" : "encoding…"; paintJobs(); } },
    progress: (e) => { const j = jobs.find((x) => x.prompt_id === e.detail?.prompt_id); if (j && e.detail?.max) { j.progress = e.detail.value / e.detail.max; paintJobs(); } },
    executed: (e) => { if (inspectEvent("executed", e)) return; const j = jobs.find((x) => x.prompt_id === e.detail?.prompt_id); const saved = e.detail?.output?.refmod_saved; if (j && saved) { j.saved.push(...saved); paintJobs(); } },
    execution_error: (e) => {
      if (inspectEvent("error", e)) return;
      const j = jobs.find((x) => x.prompt_id === e.detail?.prompt_id); if (!j) return;
      j.status = "error"; j.msg = e.detail?.exception_message || "failed"; paintJobs();
      // files finished before the failure keep their frames
      if (j.frames) { toast(`Couldn't store encoder frames: ${j.msg}`, 6000); load(true); }
    },
    execution_success: async (e) => {
      if (inspectEvent("success", e)) return;
      const j = jobs.find((x) => x.prompt_id === e.detail?.prompt_id); if (!j) return;
      j.status = "done"; j.msg = `saved ${j.saved.length} file${j.saved.length === 1 ? "" : "s"}`; j.progress = 1; paintJobs();
      if (j.frames) {
        await load(true);
        toast(j.saved.length ? `Stored encoder frames in ${j.saved.length} RefMod${j.saved.length === 1 ? "" : "s"}`
          : "Those RefMods already had their encoder frames");
        return;
      }
      if (j.edit) {
        // The file changed: forget its old decode, leave edit mode, show it.
        inspectResults.delete(j.edit);
        if (editing && editing.name === j.edit) cancelEdit(false);
        for (const x of j.consumed || []) { const k = sources.indexOf(x); if (k >= 0) sources.splice(k, 1); }
        sweepUploads((j.consumed || []).map((x) => x.rec.file), j.prompt_id);
        await load(true);
        if (panel) panel.refresh();
        toast(`Saved ${j.names.join(", ")}`);
        highlight.add(j.show);
        view.tab = "library"; paintTabs(); drawGrid();
        if (view.selected !== j.show) select(j.show);
        return;
      }
      j.saved.forEach((f) => highlight.add(f.replace(/\.(safetensors|png)$/, "").replace(/_(visual|audio)$/, "")));
      await load(true);
      toast(`Created ${j.names.join(", ")}`);
      sources.splice(0, sources.length, ...sources.filter((s) => !s.use));
      sweepUploads(j.files, j.prompt_id);
      view.tab = "library"; view.sort = "new"; sort.value = "new"; paintTabs(); drawGrid();
    },
  };
  function hook() { if (hooked) return; hooked = true; for (const [k, f] of Object.entries(onEvt)) api.addEventListener(k, f); }
  function unhook() { if (!hooked) return; hooked = false; for (const [k, f] of Object.entries(onEvt)) api.removeEventListener(k, f); }
  function paintJobs() {
    setChildren(jobsEl, jobs.slice(0, 6).map((j) => el("div", { class: `ndmr-job ${j.status}` },
      el("div", { class: "ndmr-jobhead" }, el("span", {}, j.names.join(", ")), el("span", { class: "ndmr-dim" }, j.msg)),
      j.status === "running" ? el("div", { class: "ndmr-bar2" }, el("div", { style: { width: `${Math.round(j.progress * 100)}%` } })) : null)));
    paintFramesBtn();
  }

  /* ---- data */
  async function load(rescan) {
    try {
      const [resp, vr] = await Promise.all([
        api.fetchApi("/nd_h3rl/refmods", { cache: "no-store" }),
        vaes.length ? null : api.fetchApi("/models/vae").catch(() => null)]);
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      items = data.items || []; roots = data.roots || []; packInstalled = data.pack_installed !== false;
      if (vr && vr.ok) { try { const v = await vr.json(); vaes = Array.isArray(v) ? v : []; } catch (e) { vaes = []; } }
      drawFolders(); drawGrid(); paintFramesBtn(); paintBudget();
      if (view.selected) { if (byName(view.selected)) paintInspector(); else select(null); }
      if (rescan && panel) panel.refreshFrom(items);
    } catch (e) {
      setChildren(grid, el("div", { class: "ndmr-status err" }, `Couldn't read the RefMod library: ${e.message}`));
      summary.textContent = "";
    }
  }
  if (resume) resumeDraft(resume);
  sweepUploads();
  paintTabs();
  load(false).then(() => {
    if (editing && !byName(editing.name)) {          // edited away or deleted while the library was shut
      toast(`${editing.it.label} is no longer in the library — the edit was dropped.`, 5000);
      cancelEdit(false); resumed = false; paintTabs();
    }
    if (opts.select) reveal(opts.select);
    if (view.tab === "create") paintCreate();
  });
  if (view.tab === "library") search.focus();
}

/* ------------------------------------------------- stack in a window */

/** Open a RefMod Stack's panel in a window over the canvas — the Prompt
 *  Builder's RefMods button. Edits go straight to the node; its on-canvas
 *  panel catches up when the window closes. */
export function openStackModal(node, { onClose, host = null, vars = null } = {}) {
  injectCSS();
  const panel = new StackPanel(node);
  const close = () => {
    window.removeEventListener("keydown", esc);
    overlay.remove();
    panel.destroy();
    node._ndmrPanel?.reload();
    try { onClose?.(); } catch (e) { console.error("[ND H3 RefMod Stack] close callback failed:", e); }
  };
  const esc = (e) => {
    if (e.key !== "Escape") return;
    // The library or the crop editor, opened from here, closes first.
    if (document.querySelector(".ndml-tmover") || document.querySelector(".ndmr-overlay:not(.ndmr-stackover)")) return;
    close();
  };
  const overlay = el("div", { class: "ndmr-overlay ndmr-stackover ndh3rl-root",
    onmousedown: (e) => { if (e.target === overlay) close(); } },
    el("div", { class: "ndmr-stackmodal", role: "dialog", "aria-label": "RefMod Stack" },
      el("div", { class: "ndmr-head" },
        el("strong", {}, "RefMod Stack"),
        el("small", {}, node.title && node.title !== "ND H3 RefMod Stack" ? node.title : ""),
        el("span", { class: "ndmr-grow" }),
        el("button", { class: "ndmr-btn", onclick: close }, "Close")),
      el("div", { class: "ndmr-stackbody" }, panel.root)));
  window.addEventListener("keydown", esc);
  if (vars) applyTheme(overlay, vars);
  (host || document.body).append(overlay);
  return panel;
}

/* -------------------------------------------------------- register */

export { toast as ndmrToast, stem as fileStem, cleanName };
