// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// ND H3 RefPack Stack: on-node panel, library window, node.ndApi.
import { app } from "../../scripts/app.js";
import { skipSave } from "./lib/core/widget_values.js";
import { STACK_NAME, NODE_W, PANEL_MIN_H, SLOTS, StackPanel, openLibrary, refreshAllStacks, readStack, loadLibrary, saveScene, before }
  from "./lib/refpack/stack_panel.js";
import { newRow, clampWeight, rowLabels, ROLES_FOR } from "./lib/refpack/rows.js";
import { LOADER_NAME, parseMediaState } from "./lib/media/loader_panel.js";
import { uid } from "./lib/core/dom.js";
import { findBy, removeBy, moveBy, paintURL } from "./lib/core/ndapi_ops.js";
import { previewURL } from "./lib/refpack/stack_panel.js";
import { installCanvasPassthrough } from "./lib/core/passthrough.js";
import { makeNdApi } from "./lib/core/ndapi.js";
import { fillOptions, clampResize, sizeFreshNode, releaseFixedHeight } from "./lib/core/node_fill.js";

const WATCH = new Set(["NDH3RefEncode", "NDH3ReferenceMap", "NDH3RefCollector", "NDH3RefPrompt", "NDH3PromptPackUnpack", "NDH3RefModStack", "NDH3MediaLoader"]);

app.registerExtension({
  name: "ND.H3RefLoaders.RefPackLibraryFromLoader",
  beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name !== LOADER_NAME) return;
    const prev = nodeType.prototype.getExtraMenuOptions;
    nodeType.prototype.getExtraMenuOptions = function (canvas, options) {
      const r = prev?.apply(this, arguments);
      const items = parseMediaState(this.widgets?.find((w) => w.name === "media_state")?.value || "[]")?.items || [];
      options?.push?.({ content: `RefPack library (send ${items.length} media)`,
        callback: () => openLibrary(null, { sources: items, origin: this.title || "Media Loader", tab: items.length ? "create" : "library" }) });
      return r;
    };
  },
});

app.registerExtension({
  name: "ND.H3RefLoaders.RefPackStack",
  setup() {
    window.addEventListener("ndh3rl-media-changed", refreshAllStacks);
  },
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (WATCH.has(nodeData.name)) {
      const prev = nodeType.prototype.onConnectionsChange;
      nodeType.prototype.onConnectionsChange = function () {
        const r = prev?.apply(this, arguments);
        setTimeout(refreshAllStacks, 0);
        return r;
      };
      return;
    }
    if (nodeData.name !== STACK_NAME) return;
    const onNodeCreated = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      const r = onNodeCreated?.apply(this, arguments);
      try {
        const w = this.widgets?.find((x) => x.name === "stack_state");
        if (w) { w.hidden = true; w.type = "hidden"; w.computeSize = () => [0, -4]; }
        this._rpPanel = new StackPanel(this);
        installCanvasPassthrough(this._rpPanel.root, { app });
        this._ndPanelMin = PANEL_MIN_H;
        this._rpWidget = skipSave(this.addDOMWidget("ndrp_panel", "div", this._rpPanel.root, fillOptions(PANEL_MIN_H)));
        const panel = this._rpPanel;
        this.ndApi = makeNdApi({
          kind: "h3rl-refpack-stack",
          getState: () => readStack(this),
          meta: () => {
            const rows = readStack(this).rows;
            let groups = [];
            try { const b = before(this); groups = rowLabels(rows, globalThis.__ndh3rlLib?.byFile || {}, b.counts, b.upstream).groups; } catch (e) { groups = []; }
            return { rows: rows.length, groups: groups.map((g) => ({ name: g.name, role: g.role, role_id: g.role_id, alias: g.alias || null, labels: g.labels })), roles_for: ROLES_FOR };
          },
          paint: (id, canvas, w, h) => {
            const r = findBy(readStack(this).rows, id);
            return r ? paintURL(canvas, r.type === "pack" ? previewURL(r.file) : null, w, h, r.type === "scene" ? "SCENE" : "PACK") : false;
          },
          actions: {
            openLibrary: (opts) => openLibrary(panel, opts),
            openCreate: (opts) => openLibrary(panel, { ...opts, tab: "create" }),
            rescan: () => loadLibrary(true),
            render: () => panel.render(),
            addPick: async (file, role = null) => {
              const lib = await loadLibrary();
              const info = lib.byFile[file];
              if (!info) return false;
              if (readStack(this).rows.length >= SLOTS) return false;
              panel.update((st) => { const row = newRow(info, uid("rp")); if (role) row.role = role; st.rows.push(row); });
              return true;
            },
            removePick: (id) => { let ok = false; panel.update((st) => { ok = removeBy(st.rows, id); }); return ok; },
            setWeight: (id, w) => { let ok = false; panel.update((st) => { const r = findBy(st.rows, id); if (r) { r.weight = clampWeight(w); ok = true; } }); return ok; },
            setRole: (id, role, roleId = 0) => { let ok = false; panel.update((st) => { const r = findBy(st.rows, id); if (r) { r.role = role; r.role_id = Number(roleId) || 0; ok = true; } }); return ok; },
            setEnabled: (id, on) => { let ok = false; panel.update((st) => { const r = findBy(st.rows, id); if (r) { r.on = !!on; ok = true; } }); return ok; },
            move: (id, to) => { let ok = false; panel.update((st) => { ok = moveBy(st.rows, id, to); }); return ok; },
            savePreset: (name, category) => panel.presets.save(name, category),
            loadPreset: async (name) => { await panel.presets.load(name); return true; },
            saveScene: (name) => saveScene(panel, name),
            loadScene: async (file) => {
              const lib = await loadLibrary();
              const info = lib.byFile[file];
              if (!info || info.type !== "scene") return false;
              panel.update((st) => st.rows.push(newRow(info, uid("rp"))));
              return true;
            },
          },
          windows: ["library", "create"],
    openWindow: (name, opts) => (name === "library" ? openLibrary(panel, opts)
            : name === "create" ? openLibrary(panel, { ...opts, tab: "create" }) : null),
          themeTarget: () => panel.root,
        });
        sizeFreshNode(this, NODE_W, 360);        // a loaded node gets its saved size from configure
      } catch (err) {
        console.error("[ND H3 RefPack Stack] setup failed:", err);
      }
      return r;
    };
    const onResize = nodeType.prototype.onResize;
    nodeType.prototype.onResize = function (size) {
      clampResize(this, size, NODE_W);
      return onResize?.apply(this, arguments);
    };
    const onConfigure = nodeType.prototype.onConfigure;
    nodeType.prototype.onConfigure = function () {
      const r = onConfigure?.apply(this, arguments);
      releaseFixedHeight(this, this._rpWidget, this._rpPanel?.root);
      setTimeout(() => this._rpPanel?.render(), 0);
      return r;
    };
    const onConnectionsChange = nodeType.prototype.onConnectionsChange;
    nodeType.prototype.onConnectionsChange = function () {
      const r = onConnectionsChange?.apply(this, arguments);
      setTimeout(refreshAllStacks, 0);
      return r;
    };
    const onRemoved = nodeType.prototype.onRemoved;
    nodeType.prototype.onRemoved = function () {
      this._rpPanel?.destroy();
      return onRemoved?.apply(this, arguments);
    };
  },
});
