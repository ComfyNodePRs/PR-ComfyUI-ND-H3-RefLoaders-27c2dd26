// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// 0.1.0-0.1.1 Reference Prompts had three outputs (prompt, refs, reference_map);
// 0.1.2 has one, prompt_pack (D11.11). A workflow saved before keeps working:
// after it loads, an ND H3 Prompt Pack Unpack is placed beside each old
// Reference Prompt and its links move to the Unpack's matching outputs (same
// names, same order).

export const UNPACK_NAME = "NDH3PromptPackUnpack";
export const PACK_TYPE = "ND_H3_PROMPT_PACK";

const SUBGRAPH_OUTPUT_ID = -20;
/** Every link of the graph (a Map since frontend 1.2x, an object before). */
const allLinks = (graph) => {
  const l = graph?.links;
  if (!l) return [];
  return (l instanceof Map ? [...l.values()] : Object.values(l)).filter(Boolean);
};

/** A Reference Prompt configured from a 0.1.1 save still has more than one output. */
export const isLegacy = (node) => (node?.outputs?.length || 0) > 1;

/**
 * Move the links of a legacy Reference Prompt onto a new Unpack node.
 * createNode(type) -> node. Returns {unpack, moved, skipped}.
 */
export function upgradePrompt(node, createNode) {
  const graph = node.graph;
  // Read the links from the graph, not from the outputs: configure merged the new prompt_pack output
  // over the old 'prompt' one and its link list can be empty or not an array. Ids can be strings.
  const wanted = allLinks(graph).filter((l) => String(l.origin_id) === String(node.id))
    .map((l) => ({ slot: Number(l.origin_slot), out: Number(l.target_id) === SUBGRAPH_OUTPUT_ID,
      target: graph.getNodeById?.(l.target_id) || null, tslot: Number(l.target_slot), id: l.id }));
  for (let s = node.outputs.length - 1; s >= 0; s--) { try { node.disconnectOutput(s); } catch (e) { /* gone */ } }
  for (const l of wanted) { try { graph.removeLink?.(l.id); } catch (e) { /* gone */ } }
  while (node.outputs.length > 1) node.removeOutput(node.outputs.length - 1);
  Object.assign(node.outputs[0], { name: "prompt_pack", type: PACK_TYPE, label: undefined, localized_name: "prompt_pack" });
  if (!wanted.length) return { unpack: null, moved: 0, skipped: 0 };
  const unpack = createNode(UNPACK_NAME);
  if (!unpack) return { unpack: null, moved: 0, skipped: wanted.length };
  unpack.pos = [node.pos[0] + (node.size?.[0] || 300) + 40, node.pos[1]];
  graph.add(unpack);
  node.connect(0, unpack, 0);
  let moved = 0, skipped = 0;
  for (const l of wanted) {
    let ok = null;
    try {
      ok = l.out ? graph.outputNode?.slots?.[l.tslot]?.connect(unpack.outputs[l.slot], unpack)   // a subgraph's output
        : l.target && unpack.connect(l.slot, l.target, l.tslot);
    } catch (e) { ok = null; }
    if (ok) moved++; else skipped++;
  }
  return { unpack, moved, skipped };
}
