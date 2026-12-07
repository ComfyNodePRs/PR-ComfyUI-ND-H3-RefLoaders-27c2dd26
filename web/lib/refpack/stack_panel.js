// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// ND H3 RefPack Stack panel and "Save as scene". 0.1.1: the RefMod Stack's design (ndmr-panel,
// cards in a two-column grid, switch, thumb, kind colours, weight slider + number, text size),
// filling the node; its own features stay: role, role id, weight 0.05-10 (copies above 1),
// scenes, chain labels. 0.1.2: the RefMod Stack's preset row (core/preset_bar.js), a fixed grid of
// twelve numbered slots, its weight row and its labels box. The library window lives in ./library.js.
import { h, empty, uid } from "../core/dom.js";
import { PresetBar } from "../core/preset_bar.js";
import { getJSON, postJSON } from "../core/api.js";
import { toast } from "../core/toast.js";
import { parseMediaState, computeTags, outputTargets, originNode } from "../media/loader_panel.js";
import { runHidden, mediaLoaderFor, STACK_NAME as REFMOD_STACK, readStack as readModStack, deriveEntries,
  injectCSS as injectMmrCSS, sizeMenu, loadScale, saveScale } from "../refmod/stack_panel.js";
import {
  STACK_NAME, ROLES, ROLES_FOR, parseStack, serializeStack, rowError, weightText, rowLabels, newRow,
  clampWeight, describeRows, WEIGHT_MIN, WEIGHT_MAX,
} from "./rows.js";
import { loadLibrary as loadLib, cachedLibrary, onLibrary, previewURL } from "./lib_data.js";
import { openLibrary } from "./library.js";

export { STACK_NAME, openLibrary, previewURL };
export const NODE_W = 560;
export const PANEL_MIN_H = 240;
export const SLOTS = 12;            // 0.1.2: a fixed grid like the RefMod Stack's twelve slots
export const SLIDER_MAX = 4;        // 0.1.2 (D11.9): the slider reaches 4; the number goes to WEIGHT_MAX (10)
const SCENE_SAVE = "NDH3RefPackSceneSave";
const SCALE_KEY = "ndh3rl.refpack.stackScale";
const KIND_CLS = { image: "pic", video: "vid", audio: "aud", mixed: "pic", scene: "pair" };
const KIND_SHORT = { image: "IMG", video: "VID", audio: "AUD", mixed: "MIX", scene: "SCN" };

const CSS = `
.ndrp2.ndmr-panel{min-height:${240}px;}
.ndrp2 .ndmr-slot.pair{border-color:#3d526e;}
.ndrp2 .ndmr-slot.bad{border-color:var(--rl-danger,#e5484d);}
.ndrp2 .ndmr-slot.dropinto{box-shadow:inset 0 0 0 2px var(--rl-accent);}
.ndrp2 .ndrp2-ctl{display:flex;align-items:center;gap:calc(4px * var(--ndmh3-fs, 1));min-width:0;}
.ndrp2 .ndrp2-ctl .ndmr-sel{padding:1px 4px;height:calc(18px * var(--ndmh3-fs, 1));font-size:calc(10px * var(--ndmh3-fs, 1));min-width:0;}
.ndrp2 .ndrp2-ctl .ndrp2-role{flex:1 1 auto;}
.ndrp2 .ndrp2-ctl .ndrp2-id{flex:0 0 auto;}
.ndrp2 .ndrp2-err{font-size:calc(10px * var(--ndmh3-fs, 1));color:var(--rl-danger,#e5484d);white-space:normal;}
`;
function injectCSS() { injectMmrCSS(); if (!document.getElementById("ndrp2-css")) document.head.append(Object.assign(document.createElement("style"), { id: "ndrp2-css", textContent: CSS })); }

/* ------------------------------------------------------------ library data */

export const loadLibrary = loadLib;
onLibrary(() => refreshAllStacks());
const libNow = () => cachedLibrary();
/* ------------------------------------------------------------ graph context */

function stackAbove(node) {
  const i = (node.inputs || []).findIndex((x) => x.name === "refpacks");
  if (i < 0 || node.inputs[i].link == null) return null;
  return originNode(node, i);
}

/** Labels taken before this stack: media of the loader feeding the same encoder,
 *  RefMods of the stacks on that encoder, groups of earlier RefPack stacks. */
export function before(node) {
  const counts = { image: 0, video: 0, audio: 0 };
  const loader = mediaLoaderFor(node);
  if (loader) {
    const parsed = parseMediaState(loader.widgets?.find((w) => w.name === "media_state")?.value || "[]");
    if (parsed) {
      const { tags, extra } = computeTags(parsed.items, parsed.blocks);
      for (const t of [...tags.values(), ...extra.values()]) {
        const [, lab, n] = t.match(/<(\w+) (\d+)>/);
        const k = lab === "Picture" ? "image" : lab.toLowerCase();
        counts[k] = Math.max(counts[k], +n);
      }
    }
  }
  // RefMod stacks wired into the same consumer(s) as this stack
  const consumers = new Set();
  const out = (node.outputs || []).findIndex((o) => o.name === "refpacks");
  let last = node;
  for (let guard = 0; guard < 32; guard++) {
    const next = outputTargets(last, (last.outputs || []).findIndex((o) => o.name === "refpacks")).find((t) => t?.type === STACK_NAME);
    if (!next) break;
    last = next;
  }
  void out;
  for (const t of outputTargets(last, (last.outputs || []).findIndex((o) => o.name === "refpacks"))) if (t) consumers.add(t);
  for (const c of consumers) {
    const mi = (c.inputs || []).findIndex((x) => x.name === "mods");
    let mod = mi >= 0 && c.inputs[mi].link != null ? originNode(c, mi) : null;
    for (let guard = 0; mod && guard < 32; guard++) {
      if (mod.type !== REFMOD_STACK) break;
      for (const e of deriveEntries(readModStack(mod).picks || [])) { const k = counts[e.kind] == null ? "image" : e.kind; counts[k] += e.strengths.length; }
      const up = (mod.inputs || []).findIndex((x) => x.name === "mods");
      mod = up >= 0 && mod.inputs[up].link != null ? originNode(mod, up) : null;
    }
  }
  // earlier RefPack stacks in this chain
  const upstream = [];
  const chain = [];
  for (let n = stackAbove(node), guard = 0; n && guard < 32; n = stackAbove(n), guard++) {
    if (n.type !== STACK_NAME) break;
    chain.unshift(n);
  }
  for (const n of chain) {
    const st = parseStack(n.widgets?.find((w) => w.name === "stack_state")?.value);
    upstream.splice(0, upstream.length, ...describeRows(st.rows, libNow()?.byFile || {}, upstream));
  }
  return { counts, upstream };
}

export function refreshAllStacks() { for (const p of StackPanel.all) if (p.root.isConnected) p.render(); }

/* ------------------------------------------------------------ the panel */

export class StackPanel {
  static all = new Set();

  constructor(node) {
    injectCSS();
    this.node = node;
    this.root = h("div", { class: "ndh3rl-root ndmr-panel ndrp2" });
    this.scale = loadScale(SCALE_KEY, "node");
    this.root.style.setProperty("--ndmh3-fs", String(this.scale.text));
    StackPanel.all.add(this);
    this.root.addEventListener("mousedown", (e) => {
      if (e.target.closest?.(".ndmr-scalewrap")) return;
      this.root.querySelectorAll(".ndmr-scalemenu.on, .ndmr-scalewrap .ndmr-btn.on").forEach((x) => x.classList.remove("on"));
      if (!e.target.closest?.(".ndmr-presetwrap")) this.presets.close();
    });
    // 0.1.2 (D11.6): the RefMod Stack's preset row
    this.presets = new PresetBar({
      group: "refpack", what: "RefPack files",
      api: (path, body) => (body ? postJSON(`refpack_presets${path}`, body) : getJSON("refpack_presets")),
      items: () => this.read().rows,
      body: (rows) => ({ rows: rows.map(({ uid: _u, ...r }) => r) }),
      apply: (res) => this.write({ version: 1, rows: (res.rows || []).map((r) => ({ ...r, uid: uid("rp") })) }, false),
      key: presetKey,
      render: () => this.render(),
      connected: () => this.root.isConnected,
    });
    loadLibrary().catch((e) => console.warn("[ND H3 RefPack Stack] library:", e));
    this.render();
    this.presets.refresh();
  }

  destroy() { StackPanel.all.delete(this); this.presets.destroy(); }
  widget() { return this.node.widgets?.find((w) => w.name === "stack_state"); }
  read() { return parseStack(this.widget()?.value || "{}"); }

  write(state, refresh = true) {
    const w = this.widget();
    if (w) w.value = serializeStack(state);
    this.node.ndApi?.notify?.("state");
    try { this.node.setDirtyCanvas?.(true, true); } catch (e) { /* Vue */ }
    if (refresh) refreshAllStacks();
  }

  update(fn) { const st = this.read(); fn(st); this.write(st); }

  addFromLibrary(info) {
    if (this.read().rows.length >= SLOTS) { toast(`All ${SLOTS} slots are in use: remove a RefPack first.`); return false; }
    this.update((st) => st.rows.push(newRow(info, uid("rp"))));
    return true;
  }

  render() {
    const st = this.read();
    const lib = libNow()?.byFile || {};
    const ctx = before(this.node);
    const lab = rowLabels(st.rows, lib, ctx.counts, ctx.upstream);
    const byUid = new Map();
    let gi = 0;
    for (const r of st.rows) {
      if (!r.on || !(r.weight > 0) || rowError(r, lib[r.file])) continue;
      const n = r.type === "scene" ? (lib[r.file]?.groups || []).length : 1;
      byUid.set(r.uid, lab.groups.slice(gi, gi + n));
      gi += n;
    }
    const grid0 = this.root.querySelector(".ndmr-slots");
    const scrolled = grid0 ? grid0.scrollTop : 0;
    // 0.1.2 (D11.12): a fixed two-column grid of numbered slots, like the RefMod Stack
    const cards = st.rows.map((r, i) => this.rowEl(r, i, lib[r.file], byUid.get(r.uid) || [], st.rows.length));
    for (let i = st.rows.length; i < SLOTS; i++) cards.push(this.emptySlot(i));
    const slots = h("div", { class: "ndmr-slots", dataset: { rlScroll: "" } }, cards);
    empty(this.root).append(this.toolbar(st), this.presets.row(), slots, this.foot(lab));
    if (scrolled) slots.scrollTop = scrolled;
  }

  emptySlot(i) {
    return h("div", { class: "ndmr-slot empty", role: "button", tabindex: 0, title: "Add a RefPack from the library",
      onclick: () => openLibrary(this),
      onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openLibrary(this); } } },
      `refpack ${i + 1}`);
  }

  /** 0.1.2 (D11.20): the RefMod Stack's "Labels Text Encode will assign" box. */
  foot(lab) {
    const items = lab.groups.map((g) => h("span", { class: "ndmr-lab" },
      h("span", { class: `ndmr-tag ${KIND_CLS[g.kind] || "pic"}` }, rangeOf(g.labels)),
      ` ${g.alias || g.subject ? `${g.alias || g.subject} = ` : ""}${g.name}`,
      g.alias ? null : h("span", { class: "ndmr-dim" }, ` (${g.role}${g.role_id ? ` #${g.role_id}` : ""})`)));
    return h("div", { class: "ndmr-foot" },
      h("div", { class: "ndmr-labels" },
        h("div", { class: "lh" }, "Labels Text Encode will assign"),
        lab.error ? h("div", { class: "ndrp2-err" }, `\u26a0 ${lab.error}`)
          : items.length ? h("div", { class: "ndmr-lablist" }, items)
            : h("div", { class: "ndmr-dim" }, "Nothing is being sent.")));
  }

  toolbar(st) {
    const menu = sizeMenu(this.scale, null, "", "The panel fills the node: drag the node's corner to resize it.", () => {
      saveScale(SCALE_KEY, this.scale);
      for (const p of StackPanel.all) { p.scale.text = this.scale.text; p.root.style.setProperty("--ndmh3-fs", String(this.scale.text)); }
    });
    const sizeBtn = h("button", { class: "ndmr-btn ndmr-sm", title: "Text size",
      onclick: (e) => { e.stopPropagation(); sizeBtn.classList.toggle("on", menu.classList.toggle("on")); } }, "\u2921 Size");
    return h("div", { class: "ndmr-toolbar" },
      h("button", { class: "ndmr-btn primary", onclick: () => openLibrary(this) }, "Browse library\u2026"),
      h("button", { class: "ndmr-btn", title: "Make a RefPack from pictures, a clip or a voice",
        onclick: () => openLibrary(this, { tab: "create" }) }, "Create\u2026"),
      h("button", { class: "ndmr-btn", title: "Re-read models/refpacks", onclick: () => loadLibrary(true) }, "Refresh"),
      h("span", { class: "ndmr-grow" }),
      h("span", { class: "ndmr-counts" },
        h("span", { class: "ndmr-count", title: "RefPacks in this node's slots" }, `${st.rows.length} / ${SLOTS}`)),
      h("button", { class: "ndmr-btn ndmr-sm", title: "Save the stack's whole set as a scene (.references.safetensors)",
        onclick: () => saveScene(this) }, "Scene\u2026"),
      h("span", { class: "ndmr-scalewrap" }, sizeBtn, menu));
  }

  rowEl(r, i, info, groups, total) {
    const err = rowError(r, info);
    const kind = info?.kind || (r.type === "scene" ? "scene" : "?");
    const roles = r.type === "scene" ? [] : (ROLES_FOR[kind] || ROLES);
    const set = (patch) => this.update((st) => Object.assign(st.rows[i], patch));
    const cls = KIND_CLS[kind] || "pic";
    const roleSel = r.type === "scene" ? null : h("select", { class: "ndmr-sel ndrp2-role", title: "Role (only the roles this pack's kind can take)",
      onchange: (e) => set({ role: e.target.value }) }, roles.map((x) => h("option", { value: x, selected: x === r.role },
        x + (info?.meta?.ref_type === x ? " \u2605" : ""))));
    const idSel = r.type === "scene" ? null : h("select", { class: "ndmr-sel ndrp2-id", title: "Role id: auto takes the first free one",
      onchange: (e) => set({ role_id: Number(e.target.value) }) },
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => h("option", { value: n, selected: n === (r.role_id || 0) }, n ? `#${n}` : "auto")));
    // 0.1.2 (D11.9): the RefMod Stack's weight control — slider (to 4) + number (to the node's limit, 10)
    const tip = "Weight: up to 1 is strength, above 1 adds copies; a fraction softens the last copy.";
    const num = h("input", { class: "ndmr-num", type: "number", min: WEIGHT_MIN, max: WEIGHT_MAX, step: 0.05,
      value: Number(r.weight).toFixed(2), title: `${tip} (${weightText(r.weight)})` });
    const range = h("input", { type: "range", min: WEIGHT_MIN, max: SLIDER_MAX, step: 0.05, value: Math.min(r.weight, SLIDER_MAX), title: tip });
    range.addEventListener("input", (e) => { num.value = clampWeight(e.target.value).toFixed(2); });
    range.addEventListener("change", (e) => set({ weight: clampWeight(e.target.value) }));
    num.addEventListener("change", (e) => set({ weight: clampWeight(e.target.value) }));
    num.addEventListener("keydown", (e) => e.stopPropagation());
    // 0.1.3 (D12.5): the card's tag is the role tag alone (<Character 1>); "<Character 1> <Picture 2-4>" did not
    // fit and showed as "<Character 1> <…". A group without a role tag shows its picture/video/audio range.
    // The full text stays in the tooltip and in the labels box below.
    const labels = groups.map((g) => g.alias || g.subject || rangeOf(g.labels)).join(" \u00b7 ");
    const fullLabels = groups.map((g) => `${g.alias ? g.alias + " " : g.subject ? g.subject + " " : ""}${rangeOf(g.labels)}`).join(" \u00b7 ");
    const thumb = r.type === "scene" ? h("span", { class: "ndmr-sthumb" }, "SCN")
      : h("img", { class: "ndmr-sthumb", src: previewURL(r.file, info?.preview_v || Math.round(info?.mtime || 0)), alt: "", draggable: false,
          onerror: (e) => { e.target.replaceWith(h("span", { class: "ndmr-sthumb" }, KIND_SHORT[kind] || "PACK")); } });
    const name = info?.name || r.name || r.file;
    const nameBlock = h("div", { class: "ndmr-slotname" },
      h("span", { class: "ndmr-name", title: r.file }, name),
      // 0.1.3 (D12.4): the entry count moved from a chip in the header into this line, so the header holds the
      // same controls as a RefMod card and the name gets the same room at every Text size.
      h("span", { class: "ndmr-path" }, [r.file, info?.count ? `${info.count} ${info.count === 1 ? "entry" : "entries"}` : "",
        info?.meta?.subject_name ? `name ${info.meta.subject_name}` : ""].filter(Boolean).join(" \u00b7 ")));
    const slot = h("div", { class: `ndmr-slot ${cls}${r.on ? "" : " off"}${err ? " bad" : ""}`, dataset: { i, uid: r.uid } },
      h("div", { class: "ndmr-slothead" },
        h("button", { class: "ndmr-grip", title: "Drag to reorder (or arrow keys)", onkeydown: (e) => this.keyMove(e, i) }, "\u2807"),
        thumb, nameBlock,
        h("label", { class: "ndmr-sw", title: r.on ? "On" : "Off: sends nothing" },
          h("input", { type: "checkbox", checked: r.on, onchange: (e) => set({ on: e.target.checked }) }), h("span")),
        h("span", { class: "ndmr-pos", title: `RefPack ${i + 1} of ${total} in this stack` }, `${i + 1}/${total}`),
        h("button", { class: "ndmr-x", title: "Remove", onclick: () => this.update((st) => st.rows.splice(i, 1)) }, "\u00d7")),
      r.type === "scene" ? h("div", { class: "ndrp2-ctl" }, h("span", { class: "ndmr-dim" },
        `${(info?.groups || []).length} group(s): ${(info?.groups || []).map((g) => g.role).join(", ")}`)) : h("div", { class: "ndrp2-ctl" }, roleSel, idSel),
      h("div", { class: `ndmr-chrow ${cls}` },
        h("span", { class: `ndmr-kind ${cls}` }, KIND_SHORT[kind] || "?"),
        h("span", { class: `ndmr-chtag ndmr-tag ${cls}`, title: fullLabels }, labels || (r.on ? "\u2014" : "off")),
        h("span", { class: "ndmr-ctl" }, range, num)),
      err ? h("div", { class: "ndrp2-err" }, `\u26a0 ${err}`) : null);
    this.reorderable(slot, i);
    return slot;
  }

  keyMove(e, i) {
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    const j = i + (e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 1);
    const st = this.read();
    if (j < 0 || j >= st.rows.length) return;
    const id = st.rows[i].uid;
    [st.rows[i], st.rows[j]] = [st.rows[j], st.rows[i]];
    this.write(st);
    this.root.querySelector(`.ndmr-slot[data-uid="${id}"] .ndmr-grip`)?.focus();
  }

  /** Pointer reorder, as on the RefMod Stack (an HTML5 drag starts in a canvas widget but its drop never
   *  arrives). Grab the handle, thumbnail or name; drop on a card to take its place, on an empty slot to go last. */
  reorderable(card, from) {
    card.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !e.target.closest(".ndmr-grip, .ndmr-sthumb, .ndmr-slotname")) return;
      const x0 = e.clientX, y0 = e.clientY, grid = card.parentElement;
      let live = false, over = null;
      const clear = () => grid?.querySelectorAll(".ndmr-slot.dropinto").forEach((c) => c.classList.remove("dropinto"));
      const move = (ev) => {
        if (!live) {
          if (Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) < 5) return;
          live = true; card.classList.add("dragging"); this.root.classList.add("ndmr-dragging");
          card.setPointerCapture?.(e.pointerId);
        }
        ev.preventDefault();
        if (grid) {
          const r = grid.getBoundingClientRect();
          if (ev.clientY < r.top + 24) grid.scrollTop -= 14; else if (ev.clientY > r.bottom - 24) grid.scrollTop += 14;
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
        card.classList.remove("dragging"); this.root.classList.remove("ndmr-dragging"); clear();
        if (!drop || !over) { this.render(); return; }
        this.update((st) => {
          const to = over.classList.contains("empty") ? st.rows.length - 1 : st.rows.findIndex((x) => String(x.uid) === over.dataset.uid);
          if (to < 0 || to === from) return;
          st.rows.splice(to, 0, st.rows.splice(from, 1)[0]);
        });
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
}

/** What makes two stacks "the same preset": files, roles, ids, weights and switches, not uids. */
export function presetKey(rows) {
  return JSON.stringify((rows || []).map((r) => [r.type, r.file, r.role, r.role_id || 0, clampWeight(r.weight ?? 1), r.on !== false]));
}

export function rangeOf(labels) {
  if (!labels?.length) return "";
  if (labels.length === 1) return labels[0];
  const m0 = labels[0].match(/<(\w+) (\d+)>/), m1 = labels[labels.length - 1].match(/<(\w+) (\d+)>/);
  const same = labels.every((l) => l.startsWith(`<${m0[1]} `));
  return same ? `<${m0[1]} ${m0[2]}\u2013${m1[2]}>` : labels.join(", ");
}

/* ------------------------------------------------------------ scenes */

export async function saveScene(panel, given = null) {
  const name = given || prompt("Scene file name (saved to models/refpacks/references):", "scene");
  if (!name) return;
  const prompt_ = {
    1: { class_type: STACK_NAME, inputs: { stack_state: serializeStack(panel.read()) } },
    2: { class_type: SCENE_SAVE, inputs: { refpacks: ["1", 0], filename: name, overwrite: false } },
  };
  toast("Saving scene\u2026");
  try {
    await runHidden(prompt_);
    toast(`Scene ${name} saved`);
    loadLibrary(true);
  } catch (e) { toast(`Save scene: ${e.message}`, { severity: "error", life: 8000 }); }
}

export function readStack(node) { return parseStack(node?.widgets?.find((w) => w.name === "stack_state")?.value || "{}"); }
