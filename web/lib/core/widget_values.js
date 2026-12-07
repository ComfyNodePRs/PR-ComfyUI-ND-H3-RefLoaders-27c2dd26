// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// Keeps saved widget values on the right widgets (R2-15, D11.15).
//
// Root cause of the Reference Map losing its values after a reload: the
// frontend's migrateWidgetsValues() (litegraphUtil, run in every node's
// configure) strips one "dummy" value per forceInput input, a fix for
// workflows saved before frontend 1.16. Reference Map has a forceInput
// 'prompt' input, and its preview DOM widget was saved as a value too, so
// the saved list (5 widgets + 1 panel = 6) was exactly as long as the
// migration's (forceInput prompt + 5 widgets = 6) and it dropped the FIRST
// real value: prompt_format got false, the booleans shifted and llm_style got
// the panel's "". Workflows that carried widgets_values_named survived only
// while LiteGraph.namedValuesRestore was on.
//
// Fix: (1) panel DOM widgets are never saved (widget.serialize = false), so
// new saves cannot line up with the migration; (2) before the frontend's own
// configure runs, extra trailing values (old panels, 0.1.1 buttons) are cut
// off and per-node renames are applied, so old saves load correctly too.

/** Mark a DOM widget as not part of widgets_values (and not part of the prompt). */
export function skipSave(widget) {
  if (!widget) return widget;
  widget.serialize = false;
  widget.options = widget.options || {};
  widget.options.serialize = false;
  return widget;
}

/** Names of the widgets the frontend saves, in order. */
export function savedNames(widgets) {
  return (widgets || []).filter((w) => w && w.serialize !== false).map((w) => w.name);
}

/**
 * Repair a node's serialised data before configure.
 * migrate(values, names, data) may return a new values array (old layouts, renamed options).
 * Our own widgets come after the definition's, so extra values are always trailing.
 */
export function repairValues(widgets, data, migrate) {
  if (!data || !Array.isArray(data.widgets_values)) return data;
  const names = savedNames(widgets);
  let values = data.widgets_values.slice();
  if (migrate) values = migrate(values, names, data) || values;
  if (values.length > names.length) values = values.slice(0, names.length);
  data.widgets_values = values;
  return data;
}

/** Wrap nodeType.prototype.configure so repairValues runs before the frontend's migration. */
export function guardConfigure(nodeType, migrate) {
  const proto = nodeType?.prototype;
  if (!proto || proto.__ndh3rlGuard) return;
  const original = proto.configure;
  proto.configure = function (data) {
    try { repairValues(this.widgets, data, migrate); } catch (err) { console.warn("[ND H3] widget values:", err); }
    const base = original || Object.getPrototypeOf(proto)?.configure;
    return base?.apply(this, arguments);
  };
  proto.__ndh3rlGuard = true;
}

// --- per-node migrations --------------------------------------------------

/** Reference Encode 0.1.0-0.1.1: drop negative_prompt (after prompt), 'native' -> 'max'. */
export function migrateEncode(values, names, data) {
  let v = values;
  const iw = names.indexOf("width");
  // Old layout: prompt, negative_prompt, width... -> a string where width (a number) belongs.
  if (iw > 0 && v.length === names.length + 1 && typeof v[iw] === "string" && typeof v[iw + 1] === "number") {
    v = v.slice(0, iw).concat(v.slice(iw + 1));
  }
  const is = names.indexOf("ref_image_size");
  if (is >= 0 && v[is] === "native") { v = v.slice(); v[is] = "max"; }
  const named = data?.widgets_values_named;
  if (named && typeof named === "object") {
    delete named.negative_prompt;
    if (named.ref_image_size === "native") named.ref_image_size = "max";
  }
  return v;
}

export const MIGRATIONS = { NDH3RefEncode: migrateEncode };

/** Every node of this pack (kept in step with NODE_CLASS_MAPPINGS by tests/py/test_widget_layouts.py). */
export const OUR_NODES = [
  "NDH3MediaLoader", "NDH3MediaSplitter", "NDH3RefModStack", "NDH3RefModCreate", "NDH3RefModEdit",
  "NDH3RefModStoreFrames", "NDH3RefModInspect", "NDH3RefPackStack", "NDH3RefPackCreate", "NDH3RefPackEdit",
  "NDH3RefPackSceneSave", "NDH3RefPackSceneLoad", "NDH3RefCollector", "NDH3RefPrompt", "NDH3PromptPackUnpack",
  "NDH3ReferenceMap", "NDH3RefEncode", "NDH3Duration",
];
