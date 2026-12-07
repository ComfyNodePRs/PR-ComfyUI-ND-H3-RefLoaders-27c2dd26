// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// Portions adapted from Fantastic MiniMax H3 Prompt Builder (MIT, Copyright (c) 2026 Adudeguyman),
// neural-dreamer fork commit 1d6378c, web/medialoader.js (node registration).
// ND H3 Media Loader: the on-node panel, its settings window and node.ndApi.
import { app } from "../../scripts/app.js";
import { skipSave } from "./lib/core/widget_values.js";
import {
  LOADER_NAME, NODE_W, PANEL_MIN_H, LoaderPanel, injectCSS, applyStoredScale,
  pasteIntoLoader, openLoaderSettings, TrimModal,
} from "./lib/media/loader_panel.js";
import { installCanvasPassthrough } from "./lib/core/passthrough.js";
import { fillOptions, clampResize } from "./lib/core/node_fill.js";
import { makeNdApi } from "./lib/core/ndapi.js";
import { findBy, removeBy, moveBy, setBy, paintURL } from "./lib/core/ndapi_ops.js";
import { computeTags } from "./lib/media/state.js";
import { viewURL } from "./lib/media/loader_panel.js";

/** The clip editor for one item: opts.item = uid or index (default: the first video, else the first item). */
function openEditor(panel, opts = {}) {
  const items = panel.items || [];
  const item = typeof opts.item === "number" ? items[opts.item]
    : items.find((i) => i.uid === opts.item) || items.find((i) => i.kind === "video") || items[0];
  return item ? new TrimModal(panel, item, { host: opts.host, vars: opts.vars }) : null;
}

function attachNdApi(node) {
  const panel = node._ndmlPanel;
  node.ndApi = makeNdApi({
    kind: "h3rl-media-loader",
    getState: () => ({ items: panel.items, blocks: panel.layout().blocks, layout: panel.layout() }),
    meta: () => {
      const { tags, extra } = computeTags(panel.items, panel.layout().blocks);
      const labels = {}, names = {};
      for (const it of panel.items) {
        names[it.uid] = it.name || it.file;
        labels[it.uid] = [tags.get(it), extra.get(it)].filter(Boolean);
      }
      return { hidden: panel.hiddenItems().length, count: panel.items.length, blocks: panel.layout().blocks,
        limits: { pictures: 9, videos: 3, audios: 3 }, labels, names };
    },
    paint: (id, canvas, w, h) => {
      const it = findBy(panel.items, id);
      if (!it) return false;
      return paintURL(canvas, it.kind === "picture" ? viewURL(it.file) : null, w, h, it.kind === "video" ? "VIDEO" : "AUDIO");
    },
    actions: {
      settings: () => openLoaderSettings(panel),
      openSettings: (opts) => openLoaderSettings(panel, opts),
      openClipEditor: (id, opts = {}) => openEditor(panel, { ...opts, item: id }),
      add: (files) => panel.add(files),
      remove: (id) => { const it = findBy(panel.items, id); if (it) panel.remove(it); return !!it; },
      setEnabled: (id, on) => { const ok = setBy(panel.items, id, { enabled: !!on }); if (ok) { panel.commit(); panel.render(); } return ok; },
      move: (id, to) => { const ok = moveBy(panel.items, id, to); if (ok) { panel.commit(); panel.render(); } return ok; },
      setBlocks: (blocks) => { const ok = panel.setLayout({ blocks }); panel.render(); return ok; },
      unloadAll: () => panel.unloadAll(),
    },
    windows: ["settings", "editor"],
    openWindow: (name, opts) => (name === "settings" ? openLoaderSettings(panel, opts)
      : name === "editor" ? openEditor(panel, opts) : null),
    themeTarget: () => panel.root,
  });
}

app.registerExtension({
  name: "ND.H3RefLoaders.MediaLoader",
  setup() {
    // capture: ahead of ComfyUI's own paste, which would add a Load Image node
    window.addEventListener("paste", pasteIntoLoader, true);
  },
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name !== LOADER_NAME) return;

    const onNodeCreated = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      try {
        const r = onNodeCreated?.apply(this, arguments);
        injectCSS();
        const w = this.widgets?.find((w) => w.name === "media_state");
        if (w) {
          w.hidden = true;
          w.type = "hidden";
          w.computeSize = () => [0, -4];
        }
        // 0.1.2 (D11.4): no "Open loader…" / "+ Native-output splitter" buttons; the panel is the only widget.
        this._ndmlPanel = new LoaderPanel(this);
        this._ndmlPanel.root.classList.add("ndh3rl-root");
        installCanvasPassthrough(this._ndmlPanel.root, { app });
        // The panel fills the node in both directions; it only reports a minimum height.
        this._ndPanelMin = PANEL_MIN_H;
        const widget = skipSave(this.addDOMWidget("ndml_panel", "div", this._ndmlPanel.root, fillOptions(PANEL_MIN_H)));
        this._ndmlWidget = widget;
        attachNdApi(this);
        applyStoredScale(this, { force: true });
        return r;
      } catch (err) {
        console.error("[ND H3 Media Loader] setup failed for this node:", err);
        try { this.addWidget("button", "\u26a0 UI failed \u2014 click", null, () => {
          alert("ND H3 Media Loader could not build its interface.\n\n" + err +
            "\n\nOpen the browser console for the full trace.");
        }); } catch (e2) { /* nothing more we can do */ }
        return undefined;
      }
    };

    const onResize = nodeType.prototype.onResize;
    nodeType.prototype.onResize = function (size) {
      clampResize(this, size, NODE_W);
      const r = onResize?.apply(this, arguments);
      this._ndmlPanel?.onNodeResize?.();
      return r;
    };

    // Executed: the server reports how many items sit in hidden blocks.
    const onExecuted = nodeType.prototype.onExecuted;
    nodeType.prototype.onExecuted = function (out) {
      const r = onExecuted?.apply(this, arguments);
      this.ndApi?.notify("executed");
      return r;
    };

    const onConfigure = nodeType.prototype.onConfigure;
    nodeType.prototype.onConfigure = function () {
      const r = onConfigure?.apply(this, arguments);
      setTimeout(() => {
        if (this._ndmlPanel) {
          this._ndmlPanel.items = this._ndmlPanel.read();
          this._ndmlPanel.render();
        }
        applyStoredScale(this);
      }, 0);
      return r;
    };
  },
});
