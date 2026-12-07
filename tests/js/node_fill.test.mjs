// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
import { test } from "node:test";
import assert from "node:assert/strict";
import { fillOptions, releaseFixedHeight, sizeFreshNode, clampResize } from "../../web/lib/core/node_fill.js";

const fakeNode = (other = 80, panelMin = 300) => ({
  size: [100, 100], _ndPanelMin: panelMin,
  computeSize() { return [400, other + panelMin]; },
  setSize(s) { this.size = [...s]; },
});

test("panel widget reports only a minimum height, so it grows with the node", () => {
  const o = fillOptions(300);
  assert.equal(o.getMinHeight(), 300);
  assert.equal(o.getHeight, undefined);
  assert.equal(o.serialize, false);
});

test("fresh node: base width, base panel height plus the other rows", () => {
  const n = fakeNode(80, 300);
  sizeFreshNode(n, 660, 476);
  assert.deepEqual(n.size, [660, 556]);
});

test("resize keeps the minimum and otherwise follows the drag in both directions", () => {
  const n = fakeNode(80, 300);
  const s = [500, 200]; clampResize(n, s, 660); assert.deepEqual(s, [660, 380]);
  const t = [900, 1200]; clampResize(n, t, 660); assert.deepEqual(t, [900, 1200]);
});

test("0.1.0 fixed heights are released", () => {
  const style = { height: "952px", minHeight: "952px" };
  const w = { computedHeight: 952, element: { style: { height: "952px", minHeight: "952px" } } };
  releaseFixedHeight({}, w, { style });
  assert.equal(w.computedHeight, undefined);
  assert.equal(style.height, ""); assert.equal(w.element.style.minHeight, "");
});

test("0.1.1 #3: sidebar width is clamped to the window and leaves the middle", async () => {
  const { clampSide, SIDE_MIN, SIDE_MAX } = await import("../../web/lib/core/side_resize.js");
  assert.equal(clampSide(100), SIDE_MIN);
  assert.equal(clampSide(5000), SIDE_MAX);
  assert.equal(clampSide(900, 1000), 680);        // 1000 - 320 for the middle
  assert.equal(clampSide("x"), null);
});
