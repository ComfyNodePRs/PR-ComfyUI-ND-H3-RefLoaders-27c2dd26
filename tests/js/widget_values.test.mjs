// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// R2-15 / D11.15: save -> configure roundtrip for every node, replaying the
// frontend's own migrateWidgetsValues (ComfyUI_frontend 1.61 litegraphUtil.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { repairValues, skipSave, migrateEncode, MIGRATIONS, OUR_NODES } from "../../web/lib/core/widget_values.js";

const LAYOUTS = JSON.parse(readFileSync(new URL("../fixtures/widget_layouts.json", import.meta.url)));

// Port of ComfyUI_frontend src/utils/litegraphUtil.ts migrateWidgetsValues (1.61.x).
function frontendMigrate(inputDefs, widgets, values) {
  const names = new Set(widgets.map((w) => w.name));
  const orig = inputDefs.filter((i) => names.has(i.name) || i.forceInput);
  const skipped = new Set(widgets.filter((w) => w.serialize === false).map((w) => w.name));
  const hasForce = orig.flatMap((i) => (skipped.has(i.name) ? [] : i.control_after_generate ? [!!i.forceInput, false] : [!!i.forceInput]));
  const serializable = widgets.filter((w) => w.serialize !== false).length;
  if (!hasForce.includes(true) && values.length === serializable) return values;
  const compact = values.filter((_, i) => widgets[i]?.serialize !== false);
  const aligned = compact.length === hasForce.length ? compact : values.length === hasForce.length ? values : undefined;
  if (!aligned) return values;
  return aligned.filter((_, i) => !hasForce[i]);
}

/** Build a node as the frontend does: definition widgets, then our DOM widgets. */
function makeNode(type, { domSaved = false } = {}) {
  const L = LAYOUTS[type];
  const widgets = L.inputs.filter((i) => i.widget).map((i) => ({ name: i.name, value: undefined }));
  for (const d of L.dom) {
    const w = { name: d, value: "", options: { serialize: false } };
    widgets.push(domSaved ? w : skipSave(w));
  }
  return { type, widgets, inputs: L.inputs };
}
const save = (node) => node.widgets.filter((w) => w.serialize !== false).map((w) => w.value);
function configure(node, data, guard = true) {
  if (guard) repairValues(node.widgets, data, MIGRATIONS[node.type]);
  const values = frontendMigrate(node.inputs, node.widgets, data.widgets_values ?? []);
  node.widgets.forEach((w, i) => { if (w.serialize !== false && i < values.length) w.value = values[i]; });
}
const fill = (node) => node.widgets.forEach((w, i) => { if (w.serialize !== false) w.value = `v${i}`; });
const real = (node) => node.widgets.filter((w) => w.serialize !== false).map((w) => [w.name, w.value]);

test("fixture covers exactly the nodes the guard registers", () => {
  assert.deepEqual([...OUR_NODES].sort(), Object.keys(LAYOUTS).sort());
});

for (const type of Object.keys(LAYOUTS)) {
  test(`${type}: values survive save -> configure`, () => {
    const a = makeNode(type); fill(a);
    const b = makeNode(type); configure(b, { widgets_values: save(a) });
    assert.deepEqual(real(b), real(a));
  });
  if (LAYOUTS[type].dom.length) {
    test(`${type}: a 0.1.1 save (panel value included) loads without a shift`, () => {
      const a = makeNode(type, { domSaved: true }); fill(a);
      const old = a.widgets.map((w) => w.value);             // panel saved as "" at the end
      const b = makeNode(type); configure(b, { widgets_values: old });
      assert.deepEqual(real(b), real(a).filter(([n]) => !LAYOUTS[type].dom.includes(n)));
    });
  }
}

test("root cause reproduced: Reference Map without the guard shifts every value by one", () => {
  const a = makeNode("NDH3ReferenceMap", { domSaved: true }); fill(a);
  const b = makeNode("NDH3ReferenceMap", { domSaved: true });
  configure(b, { widgets_values: a.widgets.map((w) => w.value) }, false);
  assert.notDeepEqual(real(b), real(a));
  assert.equal(b.widgets[0].value, a.widgets[1].value);    // prompt_format got auto_outfit's value
});

test("Reference Encode: 0.1.1 layout drops negative_prompt and maps native -> max", () => {
  const node = makeNode("NDH3RefEncode"); fill(node);
  const names = node.widgets.map((w) => w.name);
  const wv = save(node).map((v, i) => (names[i] === "width" ? 768 : names[i] === "height" ? 448 : v));
  const is = names.indexOf("ref_image_size"); wv[is] = "native";
  const iw = names.indexOf("width");
  const old = wv.slice(0, iw).concat(["blurry"], wv.slice(iw));
  const named = { negative_prompt: "blurry", ref_image_size: "native" };
  const b = makeNode("NDH3RefEncode"); configure(b, { widgets_values: old, widgets_values_named: named });
  const got = Object.fromEntries(real(b));
  assert.equal(got.width, 768);
  assert.equal(got.height, 448);
  assert.equal(got.ref_image_size, "max");
  assert.deepEqual(named, { ref_image_size: "max" });
});

test("migrateEncode leaves a current layout alone", () => {
  const names = ["prompt", "width", "height"];
  assert.deepEqual(migrateEncode(["a", 768, 448], names, {}), ["a", 768, 448]);
});
