// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// The live index of everything feeding a node (Collector, Prompt, Map, Encode),
// numbered exactly as the encoder numbers it.
import { collectSources } from "../core/graph.js";
import { number } from "./numbering.js";
import { describeMediaState, describeModPicks } from "./describe.js";
import { readStack as readModStack, deriveEntries } from "../refmod/stack_panel.js";
import { readStack as readPackStack, loadLibrary } from "../refpack/stack_panel.js";
import { describeRows } from "../refpack/rows.js";

const widget = (n, name) => n?.widgets?.find((w) => w.name === name)?.value;

export function describeGraph(node, { task = "h3_video", library = null } = {}) {
  const src = collectSources(node);
  const warnings = [];
  if (src.media.length > 1) warnings.push("More than one Media Loader feeds this node; the first one is shown.");
  const media = src.media.length ? describeMediaState(widget(src.media[0], "media_state") || "{}")
    : { pictures: [], videos: [], audios: [], hidden: 0 };
  const refmods = [];
  for (const s of src.refmods) describeModPicks(deriveEntries(readModStack(s).picks || []), refmods);
  let refpacks = [];
  const byFile = library?.byFile || {};
  for (const s of src.refpacks) {
    const t = s.comfyClass || s.type;
    if (t === "NDH3RefPackSceneLoad") {
      const file = widget(s, "filename");
      refpacks = describeRows([{ type: "scene", file, weight: 1, on: true }], byFile, refpacks);
    } else refpacks = describeRows(readPackStack(s).rows || [], byFile, refpacks);
  }
  return { desc: { task, media, refmods, refpacks }, warnings };
}

export function graphIndex(node, opts = {}) {
  const { desc, warnings } = describeGraph(node, opts);
  return { index: number(desc), warnings, desc };
}

export { loadLibrary };
