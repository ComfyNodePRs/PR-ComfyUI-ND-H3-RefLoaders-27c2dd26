// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// Panel nodes (Media Loader, RefMod Stack, RefPack Stack) fill their node in
// width AND height. 0.1.0 pinned the panel to a pixel height chosen by a
// "Node size" factor (inline height + widget.computeSize), so dragging the
// node taller left the panel where it was; only the width followed.
// Now the DOM widget only reports a minimum height and grows into whatever
// the node gives it; the panel's CSS is height:100%.

/** Options for addDOMWidget: a minimum, no fixed height (so the widget grows). */
export function fillOptions(minHeight, extra = {}) {
  return { serialize: false, hideInPanel: true, getMinHeight: () => minHeight, ...extra };
}

/** Drop fixed heights left by 0.1.0 on the widget and panel. */
export function releaseFixedHeight(node, widget, root) {
  try {
    if (widget) {
      delete widget.computedHeight;
      if (widget.computeSize && widget.computeSize.__ndFixed) delete widget.computeSize;
      const elx = widget.element || widget.inputEl;
      if (elx?.style) { elx.style.minHeight = ""; if (/px$/.test(elx.style.height)) elx.style.height = ""; }
    }
    if (root?.style) { root.style.height = ""; root.style.minHeight = ""; }
  } catch (e) { /* Vue owns layout */ }
}

/** Starting size of a fresh node: base width, and enough height for the panel's base height. */
export function sizeFreshNode(node, baseW, basePanelH) {
  try {
    const min = node.computeSize?.() || [baseW, basePanelH];
    // computeSize already counts the panel's minimum; add the rest of the base height.
    const target = [Math.max(baseW, min[0]), Math.max(min[1], basePanelH + (min[1] - (node._ndPanelMin || 0)))];
    if (typeof node.setSize === "function") node.setSize(target);
    else { node.size[0] = target[0]; node.size[1] = target[1]; }
    node.setDirtyCanvas?.(true, true);
  } catch (e) { /* Vue owns layout */ }
}

/** Keep a resized node at least as large as its minimum. */
export function clampResize(node, size, minW) {
  try {
    const min = node.computeSize();
    size[0] = Math.max(minW, size[0]);
    size[1] = Math.max(min[1], size[1]);
  } catch (e) { /* leave it */ }
}
