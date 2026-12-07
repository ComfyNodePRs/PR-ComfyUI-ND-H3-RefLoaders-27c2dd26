// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// ND H3 0.1.1: the RefPack library window, built like the RefMod library (same chrome, folders,
// cards, inspector, Create tab with drop/paste sources and the crop/trim editor, size menu,
// resizable sidebar). 0.1.0 had a small tabbed dialog of its own. Packs are made and edited through
// hidden prompts with NDH3RefPackCreate / NDH3RefPackEdit; details are saved in place
// (POST /nd_h3rl/refpacks/meta).
import { api } from "../../../../scripts/api.js";
import { postJSON, PREFIX } from "../core/api.js";
import { applyTheme } from "../core/theme.js";
import { eyeButton, markButton, nsfwTag } from "../core/nsfw.js";
import { attachSideResizer } from "../core/side_resize.js";
import { postApi, openCropEditor, keepNameChars, pastedFiles } from "../media/loader_panel.js";
import {
  injectCSS as injectLibraryCSS, el, setChildren, sourcesFromItems, loadersInGraph, sourcePreview, fitPreview, hidePeek,
  sizeMenu, loadScale, saveScale, descArea, runHidden, ndmrToast as toast, fileStem, cleanName, DESC_LIMIT,
} from "../refmod/stack_panel.js";
import { ROLES, ROLES_FOR, DEFAULT_ROLE } from "./rows.js";
import { loadLibrary, previewURL } from "./lib_data.js";

const CREATE_NAME = "NDH3RefPackCreate";
const EDIT_NAME = "NDH3RefPackEdit";
const SETTINGS_KEY = "ndh3rl.refpack.create";
const SCALE_KEY = "ndh3rl.refpack.libraryScale";
const KIND_CLS = { image: "pic", video: "vid", audio: "aud", mixed: "pic", scene: "pair" };
const KIND_SHORT = { image: "IMG", video: "VID", audio: "AUD", mixed: "MIX", scene: "SCENE" };
const SOURCE_KIND = { picture: "image", video: "video", audio: "audio" };
const META_FIELDS = [
  ["appearance", "Appearance", "optional, like auburn hair and a green coat", ["image", "video", "import refmod"]],
  ["retained_attributes", "Retained attributes", "small details to keep, such as a tattoo or a scar", ["image", "video", "import refmod"]],
  ["voice_description", "Voice", "optional, like low, husky voice", ["audio"]],
  ["description", "Description", "optional notes, shown in the library and to the LLM", null],
];
const TYPE_TIP = "Reference type saved in the pack: the RefPack Stack picks this role when the pack is added " +
  "(you can still change it there). auto: the kind's default role.";
const SUBJECT_OK = /^(?:[A-Za-z][\w-]{0,39})?$/;          // refmod/library.clean_subject_name
const SUBJECT_RULE = "A subject name is one word: letters, digits, - and _ (up to 40), starting with a letter.";

const CSS = `
.ndrpl-modal .ndmr-src.ndrpl-entry{grid-template-columns:calc(28px * var(--ndmh3-fs, 1)) auto minmax(0,1fr) auto;align-items:center;padding:5px 8px;}
.ndrpl-modal .ndrpl-move{display:inline-flex;gap:4px;}
.ndrpl-modal .ndmr-crow{display:flex;gap:6px;}
.ndrpl-modal .ndmr-crow .ndmr-btn.primary{flex:1;}
.ndrpl-modal .ndmr-crow .ndmr-btn[hidden]{display:none;}
.ndrpl-modal .ndmr-ilabel .ndmr-seg{align-self:flex-start;text-transform:none;letter-spacing:0;font-weight:400;}
`;
function injectCSS() {
  injectLibraryCSS();
  if (document.getElementById("ndrpl-css")) return;
  document.head.append(el("style", { id: "ndrpl-css", textContent: CSS }));
}

export function loadSettings() {
  const d = { kind: "image", subfolder: "", reference_megapixels: 0.3, frame_policy: "pad final frame",
    fit_mode: "Keep", pad_color: "#FFFFFF", write_preview: true, overwrite: false, videoVae: "", audioVae: "",
    refmod_file: "", ref_type: "auto" };
  try {
    const v = { ...d, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}")) };
    if (!["Keep", "Crop", "Pad", "Stretch"].includes(v.fit_mode)) v.fit_mode = "Keep";
    return v;
  } catch (e) { return d; }
}
function saveSettings(st) { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(st)); } catch (e) { /* private */ } }

/** Roles a pack of `kind` can be saved as (Create's Type). */
export function typesFor(kind) {
  if (kind === "import refmod") return [...new Set([...ROLES_FOR.image, ...ROLES_FOR.video])];
  return ROLES_FOR[kind] || ROLES;
}

/** Does a Create source feed a pack of `kind`? A clip's soundtrack can be a voice. */
export function sourceFits(rec, kind) {
  if (kind === "image") return rec.kind === "picture";
  if (kind === "video") return rec.kind === "video";
  if (kind === "audio") return rec.kind === "audio" || (rec.kind === "video" && !!rec.has_audio);
  return false;
}

/** The metadata block NDH3RefPackCreate / Edit / the meta route take; fields that do not fit the kind are dropped. */
export function metaFor(kind, meta) {
  const out = { ref_type: meta.ref_type && meta.ref_type !== "auto" ? meta.ref_type : "", subject_name: (meta.subject_name || "").trim() };
  for (const [key, , , kinds] of META_FIELDS) out[key] = !kinds || kinds.includes(kind) ? String(meta[key] || "").trim() : "";
  if (out.ref_type && !typesFor(kind).includes(out.ref_type)) out.ref_type = "";
  return out;
}

async function vaeNames() {
  try {
    const d = await (await api.fetchApi("/object_info/VAELoader")).json();
    return d?.VAELoader?.input?.required?.vae_name?.[0] || [];
  } catch (e) { return []; }
}

function armed(btn, label, fn) {
  const orig = btn.textContent; let timer = null;
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!btn.classList.contains("armed")) {
      btn.classList.add("armed"); btn.textContent = label;
      timer = setTimeout(() => { btn.classList.remove("armed"); btn.textContent = orig; }, 3000);
      return;
    }
    clearTimeout(timer); btn.classList.remove("armed"); btn.textContent = orig; fn();
  });
  return btn;
}

const fmtBytes = (n) => n > 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round((n || 0) / 1024))} KB`;

/**
 * The RefPack library. `panel` is the RefPack Stack panel that opened it (Add puts packs there) or
 * null; opts: tab ("library" | "create"), sources + origin (seed Create), select (a file to show),
 * host, vars, scale (ndApi.openWindow).
 */
export function openLibrary(panel, opts = {}) {
  injectCSS();
  let lib = { packs: [], scenes: [], folders: [], byFile: {} };
  const view = { tab: opts.tab === "create" ? "create" : "library", kind: "all", folder: "all", q: "", sort: "name",
    selected: opts.select || null };
  const st = loadSettings();
  const sources = sourcesFromItems(opts.sources || [], opts.origin || "Media Loader");
  const meta = { ref_type: st.ref_type || "auto", subject_name: "", appearance: "", retained_attributes: "", voice_description: "", description: "" };
  let packName = "";
  let editing = null;          // { p, order: [{ i, e, keep }], meta, saveAs, overwrite, fit }
  let vaes = [];
  let job = null;              // { text, cls }
  let gone = false;
  if (sources.length && !opts.tab) view.tab = "create";
  if (sources.length) { const k = SOURCE_KIND[sources[0].rec.kind]; if (k) st.kind = k; }

  /* ---- chrome (as the RefMod library) */
  const tabs = el("div", { class: "ndmr-tabs" });
  const summary = el("small", {}, "Loading\u2026");
  const libraryPane = el("div", { class: "ndmr-pane" });
  const createPane = el("div", { class: "ndmr-pane" });
  const scale = loadScale(SCALE_KEY, "window");
  const scaleMenu = sizeMenu(scale, "window", "Window size", "Remembered for the library",
    () => { saveScale(SCALE_KEY, scale); applyScale(); });
  const scaleBtn = el("button", { class: "ndmr-btn", title: "Window and text size",
    onclick: (e) => { e.stopPropagation(); scaleBtn.classList.toggle("on", scaleMenu.classList.toggle("on")); } }, "\u2921 Size");
  const close = () => {
    window.removeEventListener("keydown", onKey); window.removeEventListener("paste", onPaste, true);
    hidePeek(); overlay.remove(); gone = true;
  };
  const modal = el("div", { class: "ndmr-modal ndrpl-modal", role: "dialog", "aria-label": "RefPack library",
      onmousedown: (e) => { if (!e.target.closest(".ndmr-scalewrap")) { scaleMenu.classList.remove("on"); scaleBtn.classList.remove("on"); } } },
    el("div", { class: "ndmr-head" }, el("strong", {}, "RefPack library"), summary, tabs, el("span", { class: "ndmr-grow" }),
      el("span", { class: "ndmr-scalewrap" }, scaleBtn, scaleMenu),
      el("button", { class: "ndmr-btn", onclick: () => load(true) }, "Refresh"),
      el("button", { class: "ndmr-btn", onclick: close }, "Close")),
    libraryPane, createPane);
  const applyScale = () => {
    modal.style.width = `min(${Math.round(1100 * scale.window)}px, 95vw)`;
    modal.style.height = `min(${Math.round(760 * scale.window)}px, 92vh)`;
    modal.style.setProperty("--ndmh3-fs", String(scale.text));
  };
  if (opts.scale != null) scale.window = Number(opts.scale) || 1;
  applyScale();
  const overlay = el("div", { class: "ndmr-overlay ndh3rl-root", onmousedown: (e) => { if (e.target === overlay) close(); } }, modal);
  if (opts.vars) applyTheme(overlay, opts.vars);
  (opts.host || document.body).append(overlay);
  overlay.addEventListener("scroll", hidePeek, true);

  const onKey = (e) => {
    if (e.key !== "Escape" || document.querySelector(".ndml-tmover")) return;
    e.stopPropagation(); close();
  };
  window.addEventListener("keydown", onKey);
  const onPaste = (e) => {
    e.stopPropagation();
    const files = pastedFiles(e);
    if (!files.length) return;
    e.preventDefault();
    addFiles(files);
  };
  window.addEventListener("paste", onPaste, true);
  // Files dropped anywhere on the dialog go to Create (and never reach the canvas behind it)
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  let dragDepth = 0;
  const setDropping = (on) => modal.classList.toggle("dropping", on);
  overlay.addEventListener("dragenter", (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.stopPropagation(); if (++dragDepth === 1) setDropping(true); });
  overlay.addEventListener("dragover", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "copy";
    if (!dragDepth) { dragDepth = 1; setDropping(true); }
  });
  overlay.addEventListener("dragleave", (e) => { if (!hasFiles(e)) return; e.stopPropagation(); if (--dragDepth <= 0) { dragDepth = 0; setDropping(false); } });
  overlay.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); e.stopPropagation(); dragDepth = 0; setDropping(false);
    const list = [...(e.dataTransfer?.files || [])];
    if (list.length) addFiles(list);
  });

  const tabBtn = (id, label) => el("button", { class: "ndmr-tab" + (view.tab === id ? " on" : ""),
    onclick: () => { view.tab = id; paintTabs(); } }, label);
  function paintTabs() {
    setChildren(tabs, tabBtn("library", "Library"),
      tabBtn("create", editing ? `Editing ${editing.p.name}` : `Create${sources.length ? ` (${sources.length})` : ""}`));
    libraryPane.hidden = view.tab !== "library";
    createPane.hidden = view.tab !== "create";
    if (view.tab === "create") paintCreate(); else drawGrid();
  }

  /* ---- library tab */
  const search = el("input", { class: "ndmr-search", type: "search", placeholder: "Search names, folders, types and descriptions",
    "aria-label": "Search RefPacks", oninput: (e) => { view.q = e.target.value; drawGrid(); } });
  const seg = el("div", { class: "ndmr-seg", role: "group" },
    [["all", "All"], ["image", "Image"], ["video", "Video"], ["audio", "Audio"], ["scene", "Scenes"]].map(([k, t]) =>
      el("button", { class: k === "all" ? "on" : "", onclick: (e) => {
        view.kind = k; seg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === e.target)); drawGrid();
      } }, t)));
  const sort = el("select", { class: "ndmr-sel", onchange: (e) => { view.sort = e.target.value; drawGrid(); } },
    el("option", { value: "name" }, "Name"), el("option", { value: "folder" }, "Folder"), el("option", { value: "new" }, "Newest"),
    el("option", { value: "entries" }, "Entries"));
  const folders = el("nav", { class: "ndmr-folders", "aria-label": "Folders" });
  const grid = el("div", { class: "ndmr-grid" }, el("div", { class: "ndmr-status" }, "Scanning models/refpacks\u2026"));
  const inspector = el("aside", { class: "ndmr-inspector", hidden: true });
  const body = el("div", { class: "ndmr-body" }, folders, grid, inspector);
  const sideGrip = attachSideResizer(body, inspector, { key: "ndh3rl.refpack.sideLibrary", varName: "--ndmr-side-lib", def: 300 });
  setChildren(libraryPane, el("div", { class: "ndmr-bar" }, search, seg, sort, eyeButton()), body);

  const all = () => [...lib.packs, ...lib.scenes.map((s) => ({ ...s, kind: "scene" }))];
  const textOf = (p) => [p.name, p.file, p.folder, p.kind, p.meta?.ref_type, p.meta?.subject_name, p.meta?.appearance,
    p.meta?.description, p.meta?.voice_description, ...(p.groups || []).map((g) => `${g.role} ${g.name}`)].join(" ").toLowerCase();

  function drawFolders() {
    const counts = {};
    all().forEach((p) => { counts[p.folder || ""] = (counts[p.folder || ""] || 0) + 1; });
    const names = Object.keys(counts).sort((a, b) => a.localeCompare(b));
    setChildren(folders, el("div", { class: "ndmr-fh" }, "Folders"),
      [["all", all().length], ...names.map((n) => [n, counts[n]])].map(([n, c]) =>
        el("button", { class: view.folder === n ? "on" : "", onclick: () => { view.folder = n; drawFolders(); drawGrid(); } },
          el("span", {}, n === "all" ? "All RefPacks" : (n || "(root)")), el("span", {}, String(c)))),
      el("div", { class: "ndmr-roots" }, "models/refpacks", el("br"), "models/refpacks/references (scenes)"));
    summary.textContent = `${lib.packs.length} RefPack${lib.packs.length === 1 ? "" : "s"} \u00b7 ${lib.scenes.length} scene${lib.scenes.length === 1 ? "" : "s"}`;
  }

  function drawGrid() {
    const q = view.q.trim().toLowerCase();
    const list = all().filter((p) => (view.folder === "all" || (p.folder || "") === view.folder)
      && (view.kind === "all" || p.kind === view.kind) && (!q || textOf(p).includes(q)));
    list.sort((a, b) => view.sort === "folder" ? ((a.folder || "") + a.name).localeCompare((b.folder || "") + b.name)
      : view.sort === "new" ? (b.mtime || 0) - (a.mtime || 0)
      : view.sort === "entries" ? (b.count || 0) - (a.count || 0) : a.name.localeCompare(b.name));
    if (!list.length) {
      setChildren(grid, el("div", { class: "ndmr-status" }, all().length ? `No RefPacks match \u201c${view.q}\u201d.`
        : "No RefPacks yet. Use the Create tab to make one from pictures, a clip or a voice."));
      return;
    }
    setChildren(grid, list.map(card));
  }

  const inStack = (p) => (panel ? panel.read().rows.filter((r) => r.file === p.file).length : 0);
  function badges(p) {
    const b = [el("span", { class: `ndmr-b ${KIND_CLS[p.kind] || "pic"}` }, p.kind === "scene" ? `scene \u00b7 ${p.count} group${p.count === 1 ? "" : "s"}`
      : `${p.kind} \u00b7 ${p.count} entr${p.count === 1 ? "y" : "ies"}`)];
    if (p.meta?.ref_type) b.push(el("span", { class: "ndmr-b pair", title: "Saved reference type: the stack's starting role" }, `type \u00b7 ${p.meta.ref_type}`));
    if (p.meta?.subject_name) b.push(el("span", { class: "ndmr-b", title: "Subject name" }, `name \u00b7 ${p.meta.subject_name}`));
    if (p.fit?.fit_mode) b.push(el("span", { class: "ndmr-b", title: "Image fit saved with the pack" },
      `fit ${p.fit.fit_mode}${p.fit.fit_mode === "Pad" ? " " + p.fit.pad_color : ""}`));
    if (p.error) b.push(el("span", { class: "ndmr-b warn", title: p.error }, "unreadable"));
    return b;
  }
  function thumbOf(p, cls) {
    if (p.nsfw) cls += " nsfw";
    if (p.kind === "scene" && !p.preview) return el("div", { class: cls }, "\u{1f3ac} SCENE", p.nsfw ? nsfwTag() : null);
    return el("div", { class: cls }, p.nsfw ? nsfwTag() : null, p.preview
      ? el("img", { src: previewURL(p.file, p.preview_v || Math.round(p.mtime || 0), p.type), alt: "", loading: "lazy",
          onerror: (e) => { e.target.replaceWith(`${KIND_SHORT[p.kind] || "PACK"} \u00b7 no preview image`); } })
      : `${KIND_SHORT[p.kind] || "PACK"} \u00b7 no preview image`);
  }
  function card(p) {
    const n = inStack(p);
    // 0.1.2 (D11.18): no Details button (a click on the card selects it); Add sits at the card's bottom.
    const actions = [];
    if (panel) actions.push(el("button", { class: "ndmr-btn primary", title: n ? "Already in the stack \u2014 adds another row" : "Add to the stack",
      onclick: (e) => { e.stopPropagation(); if (panel.addFromLibrary(p)) toast(`Added ${p.name}`); drawGrid(); } }, n ? "\u2713 Add again" : "Add"));
    return el("article", { class: "ndmr-card" + (n ? " instack" : "") + (view.selected === p.file ? " selected" : "") + (p.nsfw ? " nsfw" : ""),
      dataset: { file: p.file }, onclick: () => select(p.file) },
      thumbOf(p, "ndmr-cthumb"),
      el("div", { class: "ndmr-cbody" },
        el("div", { class: "ndmr-cname" }, el("span", { title: p.file }, p.name), el("span", { class: "ndmr-cfolder" }, p.folder || "")),
        el("div", { class: "ndmr-badges" }, badges(p)),
        // 0.1.2 (D11.17): the card shows the Description only (appearance and voice stay in the inspector);
        // a scene, which has no description, lists its groups. Hidden while NSFW is hidden (CSS).
        el("div", { class: "ndmr-cdesc" }, p.kind === "scene" ? (p.groups || []).map((g) => `${g.role} ${g.role_id}: ${g.name}`).join(", ")
          : (p.meta?.description || "")),
        actions.length ? el("div", { class: "ndmr-cactions" }, actions) : null));
  }

  function select(file) {
    view.selected = file == null || view.selected === file ? null : file;
    body.classList.toggle("withinspector", !!view.selected);
    inspector.hidden = !view.selected;
    drawGrid();
    if (view.selected) paintInspector();
  }

  function paintInspector() {
    const p = all().find((x) => x.file === view.selected);
    if (!p) { select(null); return; }
    const status = el("div", { class: "ndmr-istatus" });
    const say = (m, err = false) => { status.textContent = m; status.classList.toggle("err", err); };
    const rename = el("button", { class: "ndmr-btn", onclick: async () => {
      const to = prompt("New name (relative to models/refpacks):", p.file.replace(/(\.references)?\.safetensors$/, ""));
      if (!to) return;
      try { await postJSON("refpacks/rename", { file: p.file, to, type: p.type }); view.selected = null; await load(true); }
      catch (e) { say(e.message, true); }
    } }, "Rename\u2026");
    const del = armed(el("button", { class: "ndmr-btn danger" }, "Delete"), "Delete?", async () => {
      try { await postJSON("refpacks/delete", { file: p.file, type: p.type }); view.selected = null; await load(true); }
      catch (e) { say(e.message, true); }
    });
    // 0.1.3 (D12.6): the RefMod library's order: preview, then Replace/Add preview + Add to stack, then the NSFW
    // mark, then the fields; no second Add to stack or mark further down.
    const pvInput = el("input", { type: "file", accept: "image/*", style: { display: "none" }, onchange: async (e) => {
      const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
      const fd = new FormData(); fd.append("file", p.file); fd.append("type", p.type || "pack"); fd.append("image", f);
      try {
        const r = await postApi(`${PREFIX}/refpacks/set_preview`, { body: fd });
        const d = await r.json(); if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
        await load(true); toast("Preview replaced");
      } catch (err) { say(`Couldn't set the preview: ${err.message}`, true); }
    } });
    const add = panel ? el("button", { class: "ndmr-btn", onclick: () => { if (panel.addFromLibrary(p)) toast(`Added ${p.name}`); drawGrid(); } },
      "Add to stack") : null;
    const mark = markButton(p, "/nd_h3rl/refpacks/nsfw", { file: p.file, type: p.type }, say, () => { drawGrid(); paintInspector(); });
    const top = [thumbOf(p, "ndmr-ithumb"),
      el("div", { class: "ndmr-iactions" },
        el("button", { class: "ndmr-btn", onclick: () => pvInput.click() }, p.preview ? "Replace preview" : "Add preview"), pvInput, add),
      el("div", { class: "ndmr-iactions" }, mark)];
    if (p.kind === "scene") {
      setChildren(inspector, sideGrip, ...top,
        el("b", {}, p.name), el("div", { class: "ndmr-badges" }, badges(p)),
        el("div", { class: "ndmr-idetails" }, (p.groups || []).map((g) =>
          el("div", { class: "ndmr-irow" }, el("span", {}, `${g.role} ${g.role_id}`), el("span", {}, `${g.name} (${g.count})`)))),
        el("div", { class: "ndmr-iactions" }, rename, del), status);
      return;
    }
    const m = { ref_type: p.meta?.ref_type || "auto", subject_name: p.meta?.subject_name || "", appearance: p.meta?.appearance || "",
      retained_attributes: p.meta?.retained_attributes || "", voice_description: p.meta?.voice_description || "",
      description: p.meta?.description || "" };
    const saveBtn = el("button", { class: "ndmr-btn primary", onclick: async () => {
      if (!SUBJECT_OK.test(m.subject_name.trim())) { say(SUBJECT_RULE, true); return; }
      saveBtn.disabled = true; say("Saving\u2026");
      try { await postJSON("refpacks/meta", { file: p.file, meta: metaFor(p.kind, m) }); await load(true); say("Saved."); }
      catch (e) { say(`Couldn't save: ${e.message}`, true); }
      finally { saveBtn.disabled = false; }
    } }, "Save details");
    setChildren(inspector, sideGrip, ...top,
      el("div", { class: "ndmr-cname" }, el("span", { title: p.file }, p.name), el("span", { class: "ndmr-cfolder" }, p.folder || "")),
      el("div", { class: "ndmr-badges" }, badges(p)),
      metaFields(p.kind, m, () => {}),
      el("div", { class: "ndmr-iactions" }, saveBtn),
      el("div", { class: "ndmr-iactions" },
        el("button", { class: "ndmr-btn", title: "Remove, reorder or add entries, replace a clip or voice, on the Create tab",
          onclick: () => startEdit(p) }, "Edit entries\u2026")),
      el("div", { class: "ndmr-iactions" }, rename, del),
      status,
      el("div", { class: "ndmr-idetails" },
        el("div", { class: "ndmr-irow" }, el("span", {}, "Entries"), el("span", {}, (p.entries || []).map((e, i) =>
          `#${i + 1} ${e.kind}${e.vision ? ` ${e.vision[2]}\u00d7${e.vision[1]}` : ""}${e.frames ? ` \u00b7 ${e.frames} fr` : ""}${e.seconds ? ` \u00b7 ${Number(e.seconds).toFixed(1)} s` : ""}`).join("\n"))),
        el("div", { class: "ndmr-irow" }, el("span", {}, "Target"), el("span", {}, p.target || "")),
        el("div", { class: "ndmr-irow" }, el("span", {}, "Size"), el("span", {}, fmtBytes(p.size))),
        el("div", { class: "ndmr-irow" }, el("span", {}, "File"), el("span", { class: "ndmr-cfiles" }, p.file))));
  }

  /** Type, subject name and the description fields for a pack of `kind`, bound to `m`. */
  function metaFields(kind, m, changed) {
    const types = typesFor(kind);
    if (m.ref_type !== "auto" && !types.includes(m.ref_type)) m.ref_type = "auto";
    const dflt = DEFAULT_ROLE[kind] || "reference";
    return el("div", { class: "ndmr-descfields" },
      el("label", { class: "ndmr-ilabel", title: TYPE_TIP }, "Type",
        el("select", { class: "ndmr-sel", onchange: (e) => { m.ref_type = e.target.value; changed("ref_type"); } },
          el("option", { value: "auto", selected: m.ref_type === "auto" }, `auto (${kind === "import refmod" ? "kind's default" : dflt})`),
          types.map((t) => el("option", { value: t, selected: t === m.ref_type }, t)))),
      el("label", { class: "ndmr-ilabel", title: "Optional. The subject's name, given to the LLM with the reference." }, "Subject name",
        el("input", { class: "ndmr-search", value: m.subject_name, placeholder: "optional, one word, e.g. Anna", maxLength: 40,
          oninput: (e) => { keepNameChars(e); m.subject_name = e.target.value; } })),
      META_FIELDS.filter(([, , , kinds]) => !kinds || kinds.includes(kind)).map(([key, label, hint]) =>
        el("label", { class: "ndmr-ilabel" }, label, descArea(label, m[key], hint, (v) => { m[key] = v; }))),
      el("div", { class: "ndmr-dim" }, `Up to ${DESC_LIMIT} characters each. Shown in the library, given to the LLM by the ` +
        "Reference Map (llm_style detailed) and, for a voice, written after its <Audio N> when the encoder's voice_description_at_label is on."));
  }

  /* ---- create tab */
  const dropIn = el("input", { type: "file", multiple: true, accept: "image/*,video/*,audio/*", style: { display: "none" },
    onchange: (e) => { addFiles([...e.target.files]); e.target.value = ""; } });
  const drop = el("div", { class: "ndmr-drop", onclick: () => dropIn.click() },
    "Drop or paste pictures, clips or audio anywhere here, or click to choose", dropIn);
  const entriesEl = el("div", { class: "ndmr-sources" });
  const sourceList = el("div", { class: "ndmr-sources" });
  const form = el("div", { class: "ndmr-form" });
  const jobsEl = el("div", { class: "ndmr-jobs" });
  const createBtn = el("button", { class: "ndmr-btn primary", onclick: () => submit() }, "Create RefPack");
  const cancelBtn = el("button", { class: "ndmr-btn", onclick: () => { editing = null; paintTabs(); } }, "Cancel edit");
  const pullSel = el("select", { class: "ndmr-sel", "aria-label": "Pull from a Media Loader" });
  const createSide = el("div", { class: "ndmr-ccol ndmr-cside" }, form, el("div", { class: "ndmr-crow" }, createBtn, cancelBtn), jobsEl);
  const createBody = el("div", { class: "ndmr-createbody" }, el("div", { class: "ndmr-ccol" }, entriesEl, drop, sourceList), createSide);
  attachSideResizer(createBody, createSide, { key: "ndh3rl.refpack.sideCreate", varName: "--ndmr-side-create", def: 340 });
  setChildren(createPane,
    el("div", { class: "ndmr-cbar" }, el("span", { class: "ndmr-fh" }, "Sources"), el("span", { class: "ndmr-grow" }),
      el("label", { class: "ndmr-inline" }, "From loader", pullSel),
      el("button", { class: "ndmr-btn", onclick: () => pull() }, "Pull")),
    createBody);

  const kindNow = () => (editing ? editing.p.kind : st.kind);
  const usable = (x) => sourceFits(x.rec, kindNow());
  const used = () => sources.filter((x) => x.use && usable(x));

  async function addFiles(list) {
    const wasEmpty = !sources.length;
    for (const f of list) {
      const fd = new FormData(); fd.append("file", f);
      try {
        const r = await postApi(`${PREFIX}/upload`, { body: fd });
        const d = await r.json(); if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
        sources.push(...sourcesFromItems([{ file: d.file, kind: d.kind, name: d.name, has_audio: !!d.has_audio,
          audio_mode: "paired", duration: d.duration, width: d.width, height: d.height }], "upload"));
      } catch (err) { toast(`Couldn't upload ${f.name}: ${err.message}`, 5000); }
    }
    if (wasEmpty && !editing && sources.length) { const k = SOURCE_KIND[sources[0].rec.kind]; if (k && st.kind !== "import refmod") { st.kind = k; saveSettings(st); } }
    if (gone) return;
    view.tab = "create"; paintTabs();
  }
  function pull() {
    const L = loadersInGraph()[+pullSel.value];
    if (!L) { toast("No Media Loader in this workflow"); return; }
    const before = sources.length;
    for (const x of sourcesFromItems(L.items, L.title)) if (!sources.some((y) => y.rec.file === x.rec.file)) sources.push(x);
    toast(`Pulled ${sources.length - before} item${sources.length - before === 1 ? "" : "s"} from ${L.title}`);
    paintTabs();
  }

  /** Width and height after quarter turns and crop (from the record; null when unknown). */
  function effDims(x) {
    const r = x.rec;
    if (!r.width || !r.height) return null;
    const turn = ((parseInt(r.rotate, 10) || 0) % 360 + 360) % 360;
    let [w, hh] = turn === 90 || turn === 270 ? [r.height, r.width] : [r.width, r.height];
    w *= r.crop?.w || 1; hh *= r.crop?.h || 1;
    return [Math.max(1, w), Math.max(1, hh)];
  }
  /** The first used picture's frame, when the fit mode fits the others to it. */
  function fitTarget() {
    const kind = kindNow();
    const mode = editing ? editing.fit.fit_mode : st.fit_mode;
    if (kind !== "image" || mode === "Keep" || mode === "as saved") return null;
    const looks = used();
    const first = looks[0];
    const d = first && effDims(first);
    if (!d || (!editing && looks.length < 2)) return null;
    const lock = editing ? editing.frame : d;
    if (!lock) return null;
    return { aspect: lock[0] / lock[1], first: editing ? null : first, lock, fitMode: mode,
      padColor: (editing ? editing.fit.pad_color : st.pad_color) || "#FFFFFF" };
  }

  let dragSrc = null;
  function moveSource(from, to) {
    if (to < 0 || to >= sources.length || from === to) return;
    const [m] = sources.splice(from, 1); sources.splice(to, 0, m); paintCreate();
  }
  function openEditor(x) {
    const list = sources.filter((s) => usable(s));
    const i = list.indexOf(x);
    const target = fitTarget();
    const setsFrame = target && target.first === x;
    const lock = target && !setsFrame && x.rec.kind === "picture" ? target.lock : null;
    hidePeek();
    openCropEditor(x.rec, {
      aspect: lock ? lock[0] / lock[1] : undefined,
      aspectLabel: lock ? `${editing ? "the pack's frame" : "first picture"} (${Math.round(lock[0])}\u00d7${Math.round(lock[1])})` : undefined,
      fitMode: lock ? target.fitMode : "Crop",
      padColor: lock ? target.padColor : "#FFFFFF",
      say: (m) => toast(m, 4000),
      nav: list.length > 1 ? { label: `${i + 1} of ${list.length}`, step: (d) => openEditor(list[(i + d + list.length) % list.length]) } : undefined,
      onApply: () => paintCreate(),
    });
  }
  function sourceRow(x, i, target) {
    const ok = usable(x);
    const k = SOURCE_KIND[x.rec.kind] || "image";
    const d = effDims(x);
    const bits = [x.origin];
    if (d) bits.push(`${Math.round(d[0])}\u00d7${Math.round(d[1])}`);
    if (x.rec.duration) bits.push(`${Number(x.rec.duration).toFixed(1)} s`);
    if (x.rec.trim && (x.rec.trim.start || x.rec.trim.end)) bits.push(`trim ${Number(x.rec.trim.start || 0).toFixed(1)}\u2013${x.rec.trim.end != null ? Number(x.rec.trim.end).toFixed(1) : "end"} s`);
    if (x.rec.crop) bits.push("cropped");
    const setsFrame = target && target.first === x;
    const fitted = target && ok && x.use && x.rec.kind === "picture" && !setsFrame;
    const kind = kindNow();
    const btn = !ok ? null : x.rec.kind === "picture" ? "Crop\u2026" : x.rec.kind === "video" && kind === "video" ? "Trim and crop\u2026" : "Trim\u2026";
    const row = el("div", { class: "ndmr-src" + (x.use && ok ? "" : " off") + (dragSrc === i ? " dragging" : "") },
      el("button", { class: "ndmr-grip", draggable: true, title: "Drag to reorder (or arrow keys)",
        onkeydown: (e) => { if (e.key === "ArrowUp") { e.preventDefault(); moveSource(i, i - 1); }
          if (e.key === "ArrowDown") { e.preventDefault(); moveSource(i, i + 1); } } }, "\u2807"),
      el("input", { type: "checkbox", checked: x.use && ok, disabled: !ok, "aria-label": "Use this source",
        onchange: (e) => { x.use = e.target.checked; paintCreate(); } }),
      el("div", { class: "ndmr-srcleft" },
        fitted ? fitPreview(x.rec, target, false, `${x.name} \u00b7 fitted (${target.fitMode}) to the first picture`)
          : sourcePreview(x.rec, x.name),
        el("div", { class: "ndmr-srckindrow" },
          el("span", { class: `ndmr-kind ${KIND_CLS[k]}` }, KIND_SHORT[k]),
          el("span", { class: "ndmr-srcpos" }, `${i + 1}/${sources.length}`))),
      el("div", { class: "ndmr-srcmain" },
        el("div", { class: "ndmr-srctitle" }, el("b", {}, x.name),
          setsFrame ? el("span", { class: "ndmr-framechip", title: "The other pictures are fitted to this one's frame (Image fit)." }, "Sets the frame") : null),
        el("div", { class: "ndmr-dim" }, bits.filter(Boolean).join(" \u00b7 ")),
        !ok ? el("div", { class: "ndmr-dim" }, kind === "import refmod" ? "Import RefMod takes no sources."
          : `Not used by ${editing ? "this" : "a"} ${kind} RefPack.`) : null,
        ok && kind === "audio" && x.rec.kind === "video" ? el("div", { class: "ndmr-dim" }, "Its soundtrack is used as the voice.") : null,
        btn ? el("div", { class: "ndmr-srcacts" }, el("button", { class: "ndmr-btn", onclick: () => openEditor(x),
          title: "Crop, turn, mirror or trim this source for the pack (the Media Loader is left as it is)." }, btn)) : null),
      el("button", { class: "ndmr-x", title: "Remove from the list", onclick: () => { sources.splice(i, 1); paintTabs(); } }, "\u00d7"));
    row.addEventListener("dragstart", (e) => {
      if (!e.target.closest?.(".ndmr-grip")) { e.preventDefault(); return; }
      dragSrc = i; row.classList.add("dragging");
      try { e.dataTransfer.setData("text/x-rpl-src", String(i)); e.dataTransfer.effectAllowed = "move"; } catch (_) { /* old browsers */ }
    });
    row.addEventListener("dragover", (e) => { if (dragSrc == null || dragSrc === i) return; e.preventDefault(); row.classList.add("drop-before"); });
    row.addEventListener("dragleave", () => row.classList.remove("drop-before"));
    row.addEventListener("drop", (e) => {
      if (dragSrc == null) return;
      e.preventDefault(); e.stopPropagation();
      const from = dragSrc; dragSrc = null; moveSource(from, i);
    });
    row.addEventListener("dragend", () => { if (dragSrc != null) { dragSrc = null; paintCreate(); } });
    return row;
  }

  function fitControls(f, { asSaved = false, onchange }) {
    const modes = [...(asSaved ? ["as saved"] : []), "Keep", "Crop", "Pad", "Stretch"];
    const showPad = f.fit_mode === "Pad" || (asSaved && f.fit_mode === "as saved" && editing?.p.fit?.fit_mode === "Pad");
    return el("div", { class: "ndmr-grid2" },
      el("label", { class: "ndmr-ilabel", title: "Keep: every picture keeps its own shape (BExplains). Crop / Pad / Stretch: " +
          "the others are fitted to the first picture's frame." }, "Image fit",
        el("select", { class: "ndmr-sel", onchange: (e) => { f.fit_mode = e.target.value; onchange(); } },
          modes.map((m) => el("option", { value: m, selected: m === f.fit_mode },
            m === "as saved" ? `as saved (${editing?.p.fit?.fit_mode || "Keep"})` : m)))),
      showPad ? el("label", { class: "ndmr-ilabel" }, "Padding color (HEX)",
        el("div", { class: "ndmr-padrow" },
          el("input", { type: "color", value: f.pad_color || editing?.p.fit?.pad_color || "#FFFFFF", title: "Choose padding color",
            onchange: (e) => { f.pad_color = e.target.value.toUpperCase(); onchange(); } }),
          el("input", { type: "text", value: f.pad_color, placeholder: asSaved ? (editing?.p.fit?.pad_color || "#FFFFFF") : "#FFFFFF", maxlength: 7,
            title: "Six-digit RGB hex color, e.g. #FFFFFF",
            onchange: (e) => {
              const v = e.target.value.trim().toUpperCase();
              if (asSaved && !v) { f.pad_color = ""; onchange(); return; }
              if (/^#[0-9A-F]{6}$/.test(v)) { f.pad_color = v; onchange(); } else e.target.value = f.pad_color;
            } }))) : null);
  }
  const vaeSel = (key, label, guess) => {
    if (!st[key] && vaes.length) { st[key] = vaes.find((v) => guess.test(v)) || ""; if (st[key]) saveSettings(st); }
    return el("label", { class: "ndmr-ilabel" }, label,
      el("select", { class: "ndmr-sel", onchange: (e) => { st[key] = e.target.value; saveSettings(st); } },
        el("option", { value: "" }, "(choose)"), vaes.map((v) => el("option", { value: v, selected: v === st[key] }, v))));
  };
  const numIn = (key, label, min, max, step, title) => el("label", { class: "ndmr-ilabel", title }, label,
    el("input", { class: "ndmr-search", type: "number", min, max, step, value: st[key],
      onchange: (e) => { const v = Math.min(max, Math.max(min, Number(e.target.value) || st[key])); st[key] = v; e.target.value = v; saveSettings(st); } }));

  function paintEntries() {
    if (!editing) { setChildren(entriesEl); return; }
    const o = editing.order;
    setChildren(entriesEl, el("div", { class: "ndmr-fh" }, `Entries of ${editing.p.name}`),
      o.map((x, k) => el("div", { class: "ndmr-src ndrpl-entry" + (x.keep ? "" : " off") },
        el("span", { class: "ndmr-dim" }, `#${x.i + 1}`),
        el("input", { type: "checkbox", checked: x.keep, title: "Keep this entry", onchange: (e) => { x.keep = e.target.checked; paintEntries(); } }),
        el("div", { class: "ndmr-srcmain" },
          el("b", {}, `${x.e.kind}${x.e.vision ? ` ${x.e.vision[2]}\u00d7${x.e.vision[1]}` : ""}`),
          el("div", { class: "ndmr-dim" }, [x.e.frames ? `${x.e.frames} frames` : "", x.e.seconds ? `${Number(x.e.seconds).toFixed(1)} s` : "",
            x.keep ? "" : "removed on save"].filter(Boolean).join(" \u00b7 "))),
        el("span", { class: "ndrpl-move" },
          el("button", { class: "ndmr-btn ndmr-sm", disabled: k === 0, title: "Move up",
            onclick: () => { [o[k - 1], o[k]] = [o[k], o[k - 1]]; paintEntries(); } }, "\u2191"),
          el("button", { class: "ndmr-btn ndmr-sm", disabled: k === o.length - 1, title: "Move down",
            onclick: () => { [o[k + 1], o[k]] = [o[k], o[k + 1]]; paintEntries(); } }, "\u2193")))),
      el("div", { class: "ndmr-fh", style: { marginTop: "6px" } }, editing.p.kind === "image" ? "Add pictures"
        : editing.p.kind === "video" ? "Replace the clip with" : "Replace the voice with"));
  }

  function paintCreate() {
    const loaders = loadersInGraph();
    setChildren(pullSel, loaders.length ? loaders.map((L, i) => el("option", { value: i }, `${L.title} (${L.items.length})`))
      : el("option", { value: "" }, "no Media Loader in graph"));
    paintEntries();
    const target = fitTarget();
    const kind = kindNow();
    setChildren(sourceList, sources.length ? sources.map((x, i) => sourceRow(x, i, target))
      : el("div", { class: "ndmr-status" }, kind === "import refmod" ? "Importing a RefMod needs no sources." : "Nothing to encode yet."));
    const needAudio = kind === "audio", needVideoVae = kind !== "audio";
    cancelBtn.hidden = !editing;
    createBtn.textContent = editing ? "Save RefPack" : "Create RefPack";
    if (editing) {
      const e = editing;
      setChildren(form, el("div", { class: "ndmr-fh" }, `Editing ${e.p.name}`),
        el("div", { class: "ndmr-dim" }, `${e.p.kind} \u00b7 ${e.p.count} entries \u00b7 ${e.p.file}`),
        metaFields(e.p.kind, e.meta, () => {}),
        e.p.kind === "image" || e.p.kind === "video" ? fitControls(e.fit, { asSaved: true, onchange: () => paintCreate() }) : null,
        e.p.kind !== "audio" ? numIn("reference_megapixels", "Megapixels (added media)", 0.05, 4, 0.05, "Size of added pictures or a new clip.") : null,
        el("label", { class: "ndmr-ilabel" }, "Save as",
          el("input", { class: "ndmr-search", value: e.saveAs, placeholder: "empty: over this file",
            oninput: (ev) => { e.saveAs = ev.target.value; } })),
        el("label", { class: "ndmr-inline" }, el("input", { type: "checkbox", checked: st.write_preview,
          onchange: (ev) => { st.write_preview = ev.target.checked; saveSettings(st); } }), "Save a preview image beside the pack"),
        el("div", { class: "ndmr-fh", style: { marginTop: "8px" } }, "Models"),
        used().length ? (needAudio ? vaeSel("audioVae", "H3 audio VAE", /audio/i) : vaeSel("videoVae", "H3 video VAE", /video|h3/i))
          : el("div", { class: "ndmr-dim" }, "Removing, reordering and details need no model."));
      paintJobs();
      return;
    }
    const kinds = [["image", "Image"], ["video", "Video"], ["audio", "Audio"], ["import refmod", "Import RefMod"]];
    const kindSeg = el("div", { class: "ndmr-seg", role: "group" }, kinds.map(([k, t]) =>
      el("button", { class: st.kind === k ? "on" : "", onclick: () => { st.kind = k; saveSettings(st); paintTabs(); } }, t)));
    const defName = () => fileStem(used()[0]?.name || "") || "refpack";
    setChildren(form, el("div", { class: "ndmr-fh" }, "Settings"),
      el("label", { class: "ndmr-ilabel" }, "Kind", kindSeg),
      el("label", { class: "ndmr-ilabel" }, "Name", el("input", { class: "ndmr-search", value: packName, placeholder: defName(),
        oninput: (e) => { packName = e.target.value; } })),
      el("label", { class: "ndmr-ilabel" }, "Folder", el("input", { class: "ndmr-search", value: st.subfolder, placeholder: "(root)",
        onchange: (e) => { st.subfolder = e.target.value.trim(); saveSettings(st); } })),
      metaFields(kind, meta, (key) => { if (key === "ref_type") { st.ref_type = meta.ref_type; saveSettings(st); } }),
      kind === "image" || kind === "video" ? fitControls(st, { onchange: () => { saveSettings(st); paintCreate(); } }) : null,
      kind !== "audio" ? el("div", { class: "ndmr-grid2" },
        kind !== "import refmod" ? numIn("reference_megapixels", "Megapixels", 0.05, 4, 0.05, "Pictures and clips are sized to about this area.") : null,
        kind === "video" ? el("label", { class: "ndmr-ilabel" }, "Frame policy", el("select", { class: "ndmr-sel",
          onchange: (e) => { st.frame_policy = e.target.value; saveSettings(st); } },
          ["pad final frame", "trim tail"].map((p) => el("option", { value: p, selected: p === st.frame_policy }, p)))) : null) : null,
      kind === "import refmod" ? el("label", { class: "ndmr-ilabel", title: "A full-encode image or video RefMod under models/refmods" },
        "RefMod file", el("input", { class: "ndmr-search", value: st.refmod_file || "", placeholder: "characters/hero_visual.safetensors",
          onchange: (e) => { st.refmod_file = e.target.value.trim(); saveSettings(st); } })) : null,
      el("label", { class: "ndmr-inline" }, el("input", { type: "checkbox", checked: st.write_preview,
        onchange: (e) => { st.write_preview = e.target.checked; saveSettings(st); } }), "Save a preview image beside the pack"),
      el("label", { class: "ndmr-inline" }, el("input", { type: "checkbox", checked: st.overwrite,
        onchange: (e) => { st.overwrite = e.target.checked; saveSettings(st); } }), "Overwrite a pack with the same name"),
      el("div", { class: "ndmr-fh", style: { marginTop: "8px" } }, "Models"),
      needVideoVae ? vaeSel("videoVae", "H3 video VAE", /video|h3/i) : null,
      needAudio ? vaeSel("audioVae", "H3 audio VAE", /audio/i) : null,
      el("div", { class: "ndmr-dim", style: { fontSize: "calc(10.5px * var(--ndmh3-fs, 1))" } },
        "Runs through the queue like any workflow; watch progress here or in the queue panel."));
    paintJobs();
  }
  function paintJobs() {
    setChildren(jobsEl, job ? el("div", { class: `ndmr-job ${job.cls || ""}` }, el("div", { class: "ndmr-dim" }, job.text)) : null);
  }
  const setJob = (text, cls = "") => { job = { text, cls }; paintJobs(); };
  const recOf = (x) => { const r = { ...x.rec }; delete r.resize; if (r.kind === "video") r.audio_mode = kindNow() === "audio" || x.voice ? "paired" : "off"; return r; };

  async function submit() {
    if (editing) return submitEdit();
    const kind = st.kind;
    const use = used();
    if (kind !== "import refmod" && !use.length) { toast("Drop, paste or pull sources first", 4000); return; }
    if (kind === "import refmod" && !st.refmod_file) { toast("Give the RefMod file to import", 4000); return; }
    const vae = kind === "audio" ? st.audioVae : st.videoVae;
    if (!vae) { toast(`Choose the H3 ${kind === "audio" ? "audio" : "video"} VAE first`, 4000); return; }
    if (!SUBJECT_OK.test(meta.subject_name.trim())) { toast(SUBJECT_RULE, 5000); return; }
    const name = cleanName(packName) || cleanName(fileStem(use[0]?.name || "")) || "refpack";
    const m = metaFor(kind, meta);
    const prompt = { 1: { class_type: "VAELoader", inputs: { vae_name: vae } } };
    const inputs = { kind, name, subfolder: st.subfolder || "", overwrite: !!st.overwrite,
      reference_megapixels: st.reference_megapixels, fps: 24, frame_policy: st.frame_policy,
      fit_mode: st.fit_mode, pad_color: /^#[0-9A-F]{6}$/i.test(st.pad_color) ? st.pad_color.toUpperCase() : "#FFFFFF",
      write_preview: !!st.write_preview, source: kind === "import refmod" ? "" : JSON.stringify(use.map(recOf)),
      refmod_file: kind === "import refmod" ? st.refmod_file : "", ...m, ref_type: m.ref_type || "auto" };
    inputs[kind === "audio" ? "audio_vae" : "vae"] = ["1", 0];
    prompt[2] = { class_type: CREATE_NAME, inputs };
    createBtn.disabled = true; setJob(`Creating ${name}\u2026`);
    try {
      await runHidden(prompt);
      setJob(`Saved ${name}.`, "done");
      toast(`RefPack ${name} saved`);
      sources.splice(0, sources.length); packName = "";
      for (const k of Object.keys(meta)) if (k !== "ref_type") meta[k] = "";
      const file = `${st.subfolder ? st.subfolder.replace(/\/+$/, "") + "/" : ""}${name}.safetensors`;
      await load(true);
      if (!gone) { view.tab = "library"; view.selected = null; paintTabs(); if (lib.byFile[file]) select(file); }
    } catch (e) {
      setJob(`Create RefPack: ${e.message}`, "error");
      toast(`Create RefPack: ${e.message}`, 9000);
    } finally { createBtn.disabled = false; }
  }

  function startEdit(p) {
    const first = (p.entries || [])[0];
    editing = { p, order: (p.entries || []).map((e, i) => ({ i, e, keep: true })), saveAs: "",
      meta: { ref_type: p.meta?.ref_type || "auto", subject_name: p.meta?.subject_name || "", appearance: p.meta?.appearance || "",
        retained_attributes: p.meta?.retained_attributes || "", voice_description: p.meta?.voice_description || "",
        description: p.meta?.description || "" },
      fit: { fit_mode: "as saved", pad_color: "" },
      frame: first?.vision ? [first.vision[2], first.vision[1]] : null };
    view.tab = "create"; paintTabs();
  }

  async function submitEdit() {
    const e = editing, p = e.p;
    const kept = e.order.filter((o) => o.keep);
    const adds = used();
    if (!kept.length && !adds.length) { toast("Keep at least one entry", 4000); return; }
    if (!SUBJECT_OK.test(e.meta.subject_name.trim())) { toast(SUBJECT_RULE, 5000); return; }
    const removed = e.order.filter((o) => !o.keep).map((o) => o.i + 1);
    const same = kept.every((o, k) => o.i === k) && kept.length === e.order.length;
    const prompt = {}; let id = 1;
    const vae = adds.length ? String(id++) : null;
    const vaeName = p.kind === "audio" ? st.audioVae : st.videoVae;
    if (vae && !vaeName) { toast(`Choose the H3 ${p.kind === "audio" ? "audio" : "video"} VAE first`, 4000); return; }
    if (vae) prompt[vae] = { class_type: "VAELoader", inputs: { vae_name: vaeName } };
    const inputs = { file: p.file, remove: removed.join(","), order: same ? "" : kept.map((o) => o.i + 1).join(","),
      reference_megapixels: st.reference_megapixels, fps: 24, frame_policy: st.frame_policy,
      fit_mode: e.fit.fit_mode || "as saved", pad_color: e.fit.pad_color || "", save_as: e.saveAs.trim(),
      overwrite: !e.saveAs.trim(), source: JSON.stringify(adds.map(recOf)), write_preview: !!st.write_preview,
      metadata: JSON.stringify(metaFor(p.kind, e.meta)) };
    if (vae) inputs[p.kind === "audio" ? "audio_vae" : "vae"] = [vae, 0];
    prompt[String(id++)] = { class_type: EDIT_NAME, inputs };
    createBtn.disabled = true; setJob(`Saving ${p.name}\u2026`);
    try {
      await runHidden(prompt);
      setJob(`Saved ${p.name}.`, "done"); toast("RefPack saved");
      editing = null; sources.splice(0, sources.length);
      await load(true);
      if (!gone) { view.tab = "library"; paintTabs(); }
    } catch (err) {
      setJob(`Edit RefPack: ${err.message}`, "error");
      toast(`Edit RefPack: ${err.message}`, 9000);
    } finally { createBtn.disabled = false; }
  }

  async function load(force = false) {
    try {
      lib = await loadLibrary(force);
    } catch (e) {
      setChildren(grid, el("div", { class: "ndmr-status err" }, `Couldn't read the RefPack library: ${e.message}`));
      return;
    }
    if (gone) return;
    drawFolders();
    if (view.selected && !all().some((p) => p.file === view.selected)) view.selected = null;
    body.classList.toggle("withinspector", !!view.selected);
    inspector.hidden = !view.selected;
    if (view.tab === "library") drawGrid();
    if (view.selected) paintInspector();
    if (editing && lib.byFile[editing.p.file]) editing.p = lib.byFile[editing.p.file];
  }

  paintTabs();
  load(false);
  vaeNames().then((v) => { vaes = v; if (!gone && view.tab === "create") paintCreate(); });
  return { close, overlay, modal, select, startEdit, addFiles, state: () => ({ view: { ...view }, sources: sources.length, editing: !!editing }) };
}
