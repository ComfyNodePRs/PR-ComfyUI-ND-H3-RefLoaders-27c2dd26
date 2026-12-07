// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// Portions adapted from Fantastic MiniMax H3 Prompt Builder (MIT, Copyright (c) 2026 Adudeguyman),
// neural-dreamer fork commit 1d6378c, web/refmodstack.js (node registration).
// ND H3 RefMod Stack: on-node panel, the library entry on the Media Loader's menu, node.ndApi.
import { app } from "../../scripts/app.js";
import { skipSave } from "./lib/core/widget_values.js";
import { LOADER_NAME, parseMediaState } from "./lib/media/loader_panel.js";
import {
  STACK_NAME, ENCODE_NAMES, PASS_NAMES, NODE_W, PANEL_MIN_H, StackPanel, openLibrary, openStackModal,
  applyStoredStackScale, refreshStackLabels, readStack, deriveEntries,
} from "./lib/refmod/stack_panel.js";
import { fillOptions, clampResize } from "./lib/core/node_fill.js";
import { installCanvasPassthrough } from "./lib/core/passthrough.js";
import { makeNdApi } from "./lib/core/ndapi.js";
import { findBy, removeBy, moveBy } from "./lib/core/ndapi_ops.js";

function attachNdApi(node) {
  const panel = node._ndmrPanel;
  node.ndApi = makeNdApi({
    kind: "h3rl-refmod-stack",
    getState: () => readStack(node),
    meta: () => {
      const entries = deriveEntries(readStack(node).picks || []);
      return { entries: entries.length, slots: (readStack(node).picks || []).length,
        names: Object.fromEntries((readStack(node).picks || []).map((p) => [p.uid, p.label || p.name])) };
    },
    actions: {
      openLibrary: (opts) => openLibrary(panel, opts),
      openCreate: (opts) => openLibrary(panel, { ...opts, tab: "create" }),
      open: () => openStackModal(node),
      reload: () => panel.reload(),
      addPick: (item) => panel.add(item),
      removePick: (id) => { const ok = removeBy(panel.state.picks, id); if (ok) { panel.write(); panel.render(); } return ok; },
      setEnabled: (id, on) => { const p = findBy(panel.state.picks, id); if (!p) return false; p.on = !!on; panel.write(); panel.render(); return true; },
      setWeight: (id, w, channel = null) => {
        const p = findBy(panel.state.picks, id);
        if (!p) return false;
        for (const key of channel ? [channel] : ["visual", "audio"]) {
          if (p[key]) { p[key].mode = "weight"; p[key].w = Math.max(0, Math.min(10, Number(w) || 0)); }
        }
        panel.write(); panel.render(); return true;
      },
      move: (id, to) => { const ok = moveBy(panel.state.picks, id, to); if (ok) { panel.write(); panel.render(); } return ok; },
      savePreset: (name, category) => panel.savePreset(name, category),
      loadPreset: (name) => panel.loadPreset(name),
    },
    windows: ["library", "stack"],
    openWindow: (name, opts) => (name === "library" ? openLibrary(panel, opts)
      : name === "stack" ? openStackModal(node, opts) : null),
    themeTarget: () => panel.root,
  });
}

app.registerExtension({
  name: "ND.H3RefLoaders.RefModLibraryFromLoader",
  beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name !== LOADER_NAME) return;
    // A menu entry rather than a widget: the loader's panel owns its layout.
    const prev = nodeType.prototype.getExtraMenuOptions;
    nodeType.prototype.getExtraMenuOptions = function (canvas, options) {
      const r = prev?.apply(this, arguments);
      const items = parseMediaState(this.widgets?.find((w) => w.name === "media_state")?.value || "[]")?.items || [];
      options.push({ content: `RefMod library (send ${items.length} media)`,
        callback: () => openLibrary(null, { sources: items, origin: this.title || "Media Loader", tab: items.length ? "create" : "library" }) });
      return r;
    };
  },
});

app.registerExtension({
  name: "ND.H3RefLoaders.RefModStack",
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (ENCODE_NAMES.has(nodeData.name) || PASS_NAMES.has(nodeData.name)) {
      // What feeds an encoder's media decides where RefMod labels start.
      const prev = nodeType.prototype.onConnectionsChange;
      nodeType.prototype.onConnectionsChange = function () {
        const r = prev?.apply(this, arguments);
        setTimeout(refreshStackLabels, 0);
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
        this._ndmrPanel = new StackPanel(this);
        this._ndmrPanel.root.classList.add("ndh3rl-root");
        installCanvasPassthrough(this._ndmrPanel.root, { app });
        this._ndPanelMin = PANEL_MIN_H;
        const widget = skipSave(this.addDOMWidget("ndmr_panel", "div", this._ndmrPanel.root, fillOptions(PANEL_MIN_H)));
        this._ndmrWidget = widget;
        attachNdApi(this);
        applyStoredStackScale(this, { force: true });
      } catch (err) {
        console.error("[ND H3 RefMod Stack] setup failed:", err);
        try { this.addWidget("button", "\u26a0 UI failed \u2014 click", null, () => {
          alert("ND H3 RefMod Stack could not build its interface.\n\n" + err);
        }); } catch (e2) { /* nothing more to do */ }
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
      applyStoredStackScale(this, { force: false });
      setTimeout(() => this._ndmrPanel?.reload(), 0);
      return r;
    };

    const onConnectionsChange = nodeType.prototype.onConnectionsChange;
    nodeType.prototype.onConnectionsChange = function () {
      const r = onConnectionsChange?.apply(this, arguments);
      setTimeout(() => { for (const p of StackPanel.all) if (p.root.isConnected) p.render(); }, 0);
      return r;
    };

    const onRemoved = nodeType.prototype.onRemoved;
    nodeType.prototype.onRemoved = function () {
      this._ndmrPanel?.destroy();
      return onRemoved?.apply(this, arguments);
    };
  },
});
