// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
import { test } from "node:test";
import assert from "node:assert/strict";
import { stringSpecFrom } from "../../web/lib/prompt/widget_spec.js";

// The frontend (1.61) conversions, copied from @comfyorg/object-info-parser/migration.
const v2ToV1 = (spec) => [spec.type, spec];
const v1ToV2 = (spec, name) => ({ type: spec[0], name, isOptional: false, ...(spec[1] || {}) });

test("mention widget spec survives the frontend's V2 -> V1 -> V2 round trip as STRING", () => {
  const nodeDefInput = v1ToV2(["ND_H3_MENTION_TEXT", { multiline: true, default: "" }], "text");
  const inputData = v2ToV1(nodeDefInput);                 // what getCustomWidgets constructors receive
  const v2 = v1ToV2(stringSpecFrom(inputData), "text");   // what ComfyWidgets.STRING builds
  assert.equal(v2.type, "STRING");
  assert.equal(v2.multiline, true);
  assert.equal(v2.default, "");
});

test("old-style V1 options still work", () => {
  assert.deepEqual(stringSpecFrom(["ND_H3_MENTION_TEXT", { default: "hi", placeholder: "p" }]),
    ["STRING", { multiline: true, default: "hi", placeholder: "p" }]);
  assert.deepEqual(stringSpecFrom(undefined), ["STRING", { multiline: true, default: "" }]);
});
