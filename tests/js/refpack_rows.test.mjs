// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
import test from "node:test";
import assert from "node:assert/strict";
import { parseStack, rowError, weightText, describeRows, rowLabels, clampWeight, newRow } from "../../web/lib/refpack/rows.js";

const LIB = {
  "anna.safetensors": { file: "anna.safetensors", name: "anna", kind: "image", entries: [{ kind: "image" }, { kind: "image" }] },
  "clip.safetensors": { file: "clip.safetensors", name: "clip", kind: "video", entries: [{ kind: "video" }] },
  "song.safetensors": { file: "song.safetensors", name: "song", kind: "audio", entries: [{ kind: "audio" }] },
};

test("weights and their readout", () => {
  assert.equal(weightText(1), "×1");
  assert.equal(weightText(3), "×3");
  assert.equal(weightText(2.5), "×2 + 0.50");
  assert.equal(weightText(0.4), "0.40");
  assert.equal(clampWeight(20), 10);
  assert.equal(clampWeight(0), 0.05);
});

test("role rules match the Python stack", () => {
  assert.match(rowError({ file: "clip.safetensors", role: "character" }, LIB["clip.safetensors"]), /cannot take/);
  assert.match(rowError({ file: "song.safetensors", role: "motion" }, LIB["song.safetensors"]), /cannot take/);
  assert.equal(rowError({ file: "anna.safetensors", role: "item" }, LIB["anna.safetensors"]), "");
  assert.equal(newRow(LIB["clip.safetensors"], "u").role, "video");
});

test("labels follow media offsets and copies", () => {
  const st = parseStack(JSON.stringify({ rows: [
    { uid: "a", file: "anna.safetensors", role: "character", weight: 2.5 },
    { uid: "c", file: "clip.safetensors", role: "motion", weight: 1 },
    { uid: "x", file: "anna.safetensors", role: "character", weight: 1, on: false } ] }));
  assert.equal(st.rows.length, 3);
  const desc = describeRows(st.rows, LIB);
  assert.equal(desc.length, 2);
  assert.deepEqual(desc[0].strengths, [1, 1, 0.5]);
  const { groups } = rowLabels(st.rows, LIB, { image: 1, video: 0, audio: 0 });
  assert.equal(groups[0].labels[0], "<Picture 2>");
  assert.equal(groups[0].labels.length, 6);
  assert.equal(groups[1].labels[0], "<Video 1>");
  assert.equal(groups[0].alias, "<Character 1>");
});

test("0.1.1: a pack's saved type is the starting role; metadata reaches llm_context", async () => {
  const { defaultRole } = await import("../../web/lib/refpack/rows.js");
  const { llmContext } = await import("../../web/lib/index/render.js");
  const coat = { file: "coat.safetensors", name: "coat", kind: "image", entries: [{ kind: "image" }],
    meta: { ref_type: "outfit", subject_name: "Coat", appearance: "long\nred coat" } };
  assert.equal(defaultRole(coat), "outfit");
  assert.equal(newRow(coat, "u1").role, "outfit");
  assert.equal(defaultRole({ kind: "video", meta: { ref_type: "outfit" } }), "video");   // unsuitable: kind default
  const lib = { "coat.safetensors": coat };
  const auto = describeRows([{ ...newRow(coat, "u1"), role: "" }], lib);
  assert.equal(auto[0].role, "outfit");
  const { index } = rowLabels([newRow(coat, "u1")], lib);
  const text = llmContext(index, "detailed");
  assert.match(text, /    Subject name: Coat/);
  assert.match(text, /    Appearance: long red coat/);
  assert.doesNotMatch(llmContext(index, "compact"), /Appearance/);
});
