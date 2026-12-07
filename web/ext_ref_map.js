// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// ND H3 Reference Map: live map preview with Copy, node.ndApi kind h3rl-ref-map.
import { app } from "../../scripts/app.js";
import { skipSave } from "./lib/core/widget_values.js";
import { MAP_NAME, MAP_MIN_PANEL, MAP_MIN_WIDTH, MapPanel, refreshAllMaps } from "./lib/map/map_panel.js";
import { loadLibrary } from "./lib/index/graph_index.js";
import { installCanvasPassthrough } from "./lib/core/passthrough.js";
import { makeNdApi } from "./lib/core/ndapi.js";

// The library listing (pack kinds and entry counts) is shared with the RefPack panel.
loadLibrary().then((lib) => { globalThis.__ndh3rlLib = lib; refreshAllMaps(); }).catch(() => {});

app.registerExtension({
  name: "ND.H3RefLoaders.ReferenceMap",
  setup() { window.addEventListener("ndh3rl-media-changed", refreshAllMaps); },
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name !== MAP_NAME) return;
    const onNodeCreated = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      const r = onNodeCreated?.apply(this, arguments);
      try {
        const panel = this._rmPanel = new MapPanel(this);
        installCanvasPassthrough(panel.root, { app });
        // The preview needs a real minimum height: without it litegraph sized the node
        // from sockets + widgets only and the panel spilled below the node's bottom edge.
        // Never saved (D11.15): a saved panel value lined up with the frontend's forceInput
        // migration and shifted every widget value by one after a reload.
        skipSave(this.addDOMWidget("ndrm_panel", "div", panel.root, { serialize: false, hideInPanel: true,
          getMinHeight: () => MAP_MIN_PANEL, getHeight: () => MAP_MIN_PANEL + 120 }));
        this.ndApi = makeNdApi({
          kind: "h3rl-ref-map",
          getState: () => ({ text: panel.text || "", index: panel.live?.index || null }),
          meta: () => ({ tags: panel.live?.index?.entries?.length || 0 }),
          actions: { refresh: () => panel.refresh(true), copy: () => panel.copy("map"), copyLlm: () => panel.copy("llm") },
          themeTarget: () => panel.root,
        });
        const need = typeof this.computeSize === "function" ? this.computeSize() : [420, 420];
        this.setSize?.([Math.max(MAP_MIN_WIDTH, need[0], this.size?.[0] || 0), Math.max(need[1], this.size?.[1] || 0)]);
      } catch (err) {
        console.error("[ND H3 Reference Map] setup failed:", err);
      }
      return r;
    };
    const onExecuted = nodeType.prototype.onExecuted;
    nodeType.prototype.onExecuted = function (message) {
      const r = onExecuted?.apply(this, arguments);
      this._rmPanel?.executed(message?.text?.[0]);
      return r;
    };
    const onConnectionsChange = nodeType.prototype.onConnectionsChange;
    nodeType.prototype.onConnectionsChange = function () {
      const r = onConnectionsChange?.apply(this, arguments);
      setTimeout(() => this._rmPanel?.refresh(true), 0);
      return r;
    };
    const onRemoved = nodeType.prototype.onRemoved;
    nodeType.prototype.onRemoved = function () {
      this._rmPanel?.destroy();
      return onRemoved?.apply(this, arguments);
    };
  },
});
