// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// The stack preset row (0.1.2, D11.6): "PRESET [load preset… ▾] Save Delete", the picker with search,
// categories (filter, rename, clear, file one preset), the "save as" row with a category and the delete
// confirmation. It is the RefMod Stack's preset row made reusable, so the RefPack Stack has exactly the
// same one; it uses the RefMod Stack's ndmr-preset* CSS (inject that stylesheet first).
import { h } from "./dom.js";
import { toast } from "./toast.js";

const NEW = "\u0000new", NONE = "\u0000none";

export class PresetBar {
  static groups = new Map();       // group id -> Set of bars, so a save on one panel shows on every panel

  /**
   * @param {object} o
   * @param {string} o.group              bars that share presets (e.g. "refpack")
   * @param {(path: string, body?: object) => Promise<object>} o.api   "" lists, "/save", "/load", "/delete", "/meta", "/category"
   * @param {() => any[]} o.items         what Save stores
   * @param {(list: any[]) => object} o.body   the save body for those items (e.g. {rows})
   * @param {(res: object) => void} o.apply    put a loaded preset into the stack
   * @param {(list: any[]) => string} o.key    what counts as "the same stack" (for "(edited)")
   * @param {() => void} o.render         re-render the host panel
   * @param {() => boolean} o.connected
   * @param {string} o.what               "RefPack files" / "RefMod files" (delete message)
   */
  constructor(o) {
    Object.assign(this, { presets: [], cats: [], name: "", snapshot: null, prompt: null,
      catFilter: "", catRename: false, catEdit: null }, { o });
    if (!PresetBar.groups.has(o.group)) PresetBar.groups.set(o.group, new Set());
    PresetBar.groups.get(o.group).add(this);
  }

  destroy() { PresetBar.groups.get(this.o.group)?.delete(this); }
  get drifted() { return !!this.name && this.snapshot !== this.o.key(this.o.items()); }

  async refresh({ keepOpen = false } = {}) {
    try {
      const data = await this.o.api("");
      this.presets = (data.presets || []).map((p) => typeof p === "string" ? { name: p, category: "" } : p);
      this.cats = data.categories || [...new Set(this.presets.map((p) => p.category).filter(Boolean))].sort();
      if (!this.o.connected()) return;
      this.o.render();
      if (keepOpen) { this._menu?.classList.add("on"); this._btn?.classList.add("on"); this._menu?.querySelector(".ndmr-presetfilter")?.focus(); }
    } catch (e) { /* routes unavailable; the row stays empty */ }
  }

  async refreshPeers() {
    for (const b of PresetBar.groups.get(this.o.group) || []) if (b !== this && b.o.connected()) await b.refresh();
  }

  async save(name, category) {
    const list = this.o.items();
    if (!list.length) { toast("Nothing in the stack to save."); return; }
    if (!name) { toast("Give the preset a name."); return; }
    try {
      const body = { name, ...this.o.body(list) };
      if (category !== undefined) body.category = category;
      const res = await this.o.api("/save", body);
      this.name = res.name || name; this.snapshot = this.o.key(list); this.prompt = null;
      toast(`Saved "${this.name}"`);
      await this.refresh(); this.refreshPeers();
    } catch (err) { toast(`Save failed: ${err.message}`, { severity: "error" }); }
  }

  async load(name) {
    if (!name) return;
    try {
      const res = await this.o.api("/load", { name });
      this.name = res.name || name;
      this.close();
      this.o.apply(res);
      this.snapshot = this.o.key(this.o.items());
      this.o.render();
      toast(res.missing?.length ? `Loaded "${this.name}": ${res.missing.length} file(s) are no longer on disk` : `Loaded "${this.name}"`);
    } catch (err) { toast(`Load failed: ${err.message}`, { severity: "error" }); }
  }

  async remove() {
    try {
      await this.o.api("/delete", { name: this.name });
      toast(`Deleted "${this.name}"`);
      this.name = ""; this.snapshot = null; this.prompt = null;
      await this.refresh(); this.refreshPeers();
    } catch (err) { toast(`Delete failed: ${err.message}`, { severity: "error" }); }
  }

  close() { this.catEdit = null; this._menu?.classList.remove("on"); this._btn?.classList.remove("on"); }

  catOptions(current) {
    const known = [...this.cats];
    if (current && !known.includes(current)) known.unshift(current);
    return [h("option", { value: "" }, "no category"), ...known.map((c) => h("option", { value: c, selected: c === current }, c)),
      h("option", { value: NEW }, "(new category\u2026)")];
  }

  row() {
    const back = () => { this.prompt = null; this.o.render(); };
    if (this.prompt === "save") {
      const input = h("input", { type: "text", class: "ndmr-presetname", placeholder: "Preset name",
        value: this.name || `stack ${new Date().toISOString().slice(0, 10)}` });
      const current = (this.presets.find((p) => p.name === this.name) || {}).category || "";
      const catNew = h("input", { type: "text", class: "ndmr-presetcatnew", placeholder: "new category", style: { display: "none" } });
      const cat = h("select", { class: "ndmr-sel", onchange: () => { const isNew = cat.value === NEW; catNew.style.display = isNew ? "" : "none"; if (isNew) catNew.focus(); } },
        this.catOptions(current));
      cat.value = current;
      const go = () => this.save(input.value.trim(), cat.value === NEW ? catNew.value.trim() : cat.value);
      const keys = (e) => { e.stopPropagation(); if (e.key === "Enter") go(); if (e.key === "Escape") back(); };
      input.addEventListener("keydown", keys); catNew.addEventListener("keydown", keys);
      setTimeout(() => { input.focus(); input.select(); }, 0);
      return h("div", { class: "ndmr-presetrow" }, h("span", { class: "ndmr-presetlbl" }, "save as"), input, cat, catNew,
        h("button", { class: "ndmr-btn ndmr-sm", onclick: go }, "Save"),
        h("button", { class: "ndmr-btn ndmr-sm", onclick: back }, "Cancel"));
    }
    if (this.prompt === "delete") {
      return h("div", { class: "ndmr-presetrow" },
        h("span", { class: "ndmr-presetwarn" }, `Delete "${this.name}"? Your ${this.o.what} are not removed.`),
        h("button", { class: "ndmr-btn ndmr-sm danger", onclick: () => this.remove() }, "Delete"),
        h("button", { class: "ndmr-btn ndmr-sm", onclick: back }, "Cancel"));
    }
    return h("div", { class: "ndmr-presetrow" },
      h("span", { class: "ndmr-presetlbl" }, "preset"),
      this.picker(),
      h("button", { class: "ndmr-btn ndmr-sm", title: "Save this stack, with its weights, under a name",
        onclick: () => { this.prompt = "save"; this.o.render(); } }, "Save"),
      h("button", { class: "ndmr-btn ndmr-sm", title: "Delete the selected preset",
        onclick: () => { if (!this.name) toast("Pick a preset first."); else { this.prompt = "delete"; this.o.render(); } } }, "Delete"));
  }

  picker() {
    const stop = (e) => e.stopPropagation();
    const list = h("div", { class: "ndmr-presetlist" });
    const filter = h("input", { type: "text", class: "ndmr-presetfilter", placeholder: "Search presets", onmousedown: stop, onclick: stop,
      onkeydown: (e) => { if (e.key === "Escape") this.close(); e.stopPropagation(); }, oninput: () => paint() });
    const catSel = h("select", { class: "ndmr-sel", title: "Show one category", onmousedown: stop, onclick: stop,
      onchange: () => { this.catFilter = catSel.value; this.catRename = false; paint(); } });
    const catBtn = h("button", { class: "ndmr-btn ndmr-sm", title: "Rename or clear the selected category", onmousedown: stop,
      onclick: (e) => { e.stopPropagation(); if (!this.catFilter || this.catFilter === NONE) { toast("Pick a category to manage first."); return; }
        this.catRename = !this.catRename; paint(); } }, "\u270e");
    const renameRow = h("div", { class: "ndmr-presetrenamerow" });
    const paintRename = () => {
      if (!this.catRename || !this.catFilter || this.catFilter === NONE) { renameRow.replaceChildren(); return; }
      const input = h("input", { type: "text", class: "ndmr-presetcatnew", value: this.catFilter, onmousedown: stop, onclick: stop,
        onkeydown: (e) => { e.stopPropagation(); if (e.key === "Enter") go(""); if (e.key === "Escape") { this.catRename = false; paint(); } } });
      const go = async (to) => {
        const from = this.catFilter, target = to === "" ? input.value.trim() : to;
        if (to === "" && !target) return;
        try {
          await this.o.api("/category", { from, to: target || "" });
          this.catFilter = to === null ? "" : target; this.catRename = false;
          await this.refresh({ keepOpen: true }); this.refreshPeers();
        } catch (err) { toast(`Couldn't update: ${err.message}`, { severity: "error" }); }
      };
      renameRow.replaceChildren(input,
        h("button", { class: "ndmr-btn ndmr-sm", onmousedown: stop, onclick: (e) => { e.stopPropagation(); go(""); } }, "Rename"),
        h("button", { class: "ndmr-btn ndmr-sm danger", title: "Remove this category from its presets; the presets stay",
          onmousedown: stop, onclick: (e) => { e.stopPropagation(); this.catFilter = ""; go(null); } }, "Clear"));
    };
    const paint = () => {
      catSel.replaceChildren(h("option", { value: "" }, "All categories"), ...this.cats.map((c) => h("option", { value: c }, c)),
        h("option", { value: NONE }, "Uncategorised"));
      catSel.value = this.catFilter || "";
      catBtn.classList.toggle("on", !!this.catRename);
      paintRename();
      const q = filter.value.trim().toLowerCase(), cf = this.catFilter || "";
      const hits = this.presets.filter((p) => {
        const cat = p.category || "";
        if (cf === NONE && cat) return false;
        if (cf && cf !== NONE && cat !== cf) return false;
        return !q || p.name.toLowerCase().includes(q) || cat.toLowerCase().includes(q);
      });
      if (!hits.length) {
        list.replaceChildren(h("div", { class: "ndmr-presetempty" }, this.presets.length ? "Nothing matches that." : "No presets saved \u2014 use Save."));
        return;
      }
      const groups = new Map();
      for (const p of hits) { const k = p.category || ""; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
      const keys = [...groups.keys()].filter(Boolean).sort((a, b) => a.localeCompare(b));
      if (groups.has("")) keys.push("");
      const out = [];
      for (const k of keys) {
        out.push(h("div", { class: "ndmr-presethead" }, k || "Uncategorised"));
        for (const p of groups.get(k)) {
          if (this.catEdit === p.name) { out.push(this.catEditor(p, paint)); continue; }
          out.push(h("div", { class: "ndmr-presetitem" + (p.name === this.name ? " on" : ""), onmousedown: stop,
            onclick: (e) => { e.stopPropagation(); this.load(p.name); } },
            h("span", { class: "ndmr-presetitemname" }, p.name),
            h("span", { class: "ndmr-presetitemn" }, String(p.on ?? p.count ?? "")),
            h("button", { class: "ndmr-presetcatbtn", title: "Change this preset's category", onmousedown: stop,
              onclick: (e) => { e.stopPropagation(); this.catEdit = p.name; paint(); } }, "\u270e")));
        }
      }
      list.replaceChildren(...out);
    };
    paint();
    const menu = h("div", { class: "ndmr-presetmenu" }, h("div", { class: "ndmr-presetbar" }, filter, catSel, catBtn), renameRow, list);
    const btn = h("button", { class: "ndmr-presetbtn", title: "Load a saved stack",
      onkeydown: (e) => { if (e.key === "Escape" && menu.classList.contains("on")) { this.close(); e.stopPropagation(); } },
      onclick: (e) => { e.stopPropagation(); const open = menu.classList.toggle("on"); btn.classList.toggle("on", open);
        if (open) { setTimeout(() => filter.focus(), 0); this.refresh({ keepOpen: true }); } } },
      this.name ? this.name + (this.drifted ? " (edited)" : "") : (this.presets.length ? "load preset\u2026" : "no presets saved"));
    this._menu = menu; this._btn = btn;
    return h("div", { class: "ndmr-presetwrap" }, btn, menu);
  }

  catEditor(p, paint) {
    const stop = (e) => e.stopPropagation();
    const fresh = h("input", { type: "text", class: "ndmr-presetcatnew", placeholder: "new category", style: { display: "none" },
      onmousedown: stop, onclick: stop, onkeydown: (e) => { e.stopPropagation(); if (e.key === "Enter") apply(); if (e.key === "Escape") { this.catEdit = null; paint(); } } });
    const sel = h("select", { class: "ndmr-sel", onmousedown: stop, onclick: stop,
      onchange: () => { const isNew = sel.value === NEW; fresh.style.display = isNew ? "" : "none"; if (isNew) fresh.focus(); } },
      this.catOptions(p.category || ""));
    sel.value = p.category || "";
    const apply = async () => {
      const category = sel.value === NEW ? fresh.value.trim() : sel.value;
      try {
        await this.o.api("/meta", { name: p.name, category });
        this.catEdit = null;
        await this.refresh({ keepOpen: true }); this.refreshPeers();
      } catch (err) { toast(`Couldn't file it: ${err.message}`, { severity: "error" }); }
    };
    return h("div", { class: "ndmr-presetitem editing", onmousedown: stop, onclick: stop },
      h("span", { class: "ndmr-presetitemname" }, p.name), sel, fresh,
      h("button", { class: "ndmr-btn ndmr-sm", onclick: (e) => { e.stopPropagation(); apply(); } }, "Set"),
      h("button", { class: "ndmr-btn ndmr-sm", onclick: (e) => { e.stopPropagation(); this.catEdit = null; paint(); } }, "Cancel"));
  }
}
