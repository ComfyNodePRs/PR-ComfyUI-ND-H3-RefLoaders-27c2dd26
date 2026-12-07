// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// Which Reference Prompt a text widget belongs to: the node itself, or, on a
// subgraph host whose input feeds an inner prompt's `text`, that inner node.
import { SUBGRAPH_INPUT_ID } from "../core/graph.js";

export const PROMPT_NAME = "NDH3RefPrompt";
const typeOf = (n) => n?.comfyClass || n?.type;

function linksOf(graph) {
  const l = graph?.links;
  if (!l) return [];
  if (l instanceof Map) return [...l.values()];
  return Array.isArray(l) ? l.filter(Boolean) : Object.values(l);
}

/** Inner NDH3RefPrompt fed by the subgraph input called `inputName`, any depth. */
export function innerPromptFor(host, inputName, depth = 0) {
  const sg = host?.subgraph;
  if (!sg || depth > 8) return null;
  const slot = (sg.inputs || []).findIndex((i) => i.name === inputName || i.label === inputName);
  const nodes = sg.nodes || sg._nodes || [];
  for (const l of linksOf(sg)) {
    if (l.origin_id !== SUBGRAPH_INPUT_ID || (slot >= 0 && l.origin_slot !== slot)) continue;
    const target = nodes.find((n) => n.id === l.target_id);
    if (!target) continue;
    const tin = target.inputs?.[l.target_slot];
    if (typeOf(target) === PROMPT_NAME && (tin?.name === "text" || tin?.widget?.name === "text")) return target;
    if (target.subgraph) {
      const deeper = innerPromptFor(target, tin?.name, depth + 1);
      if (deeper) return deeper;
    }
  }
  return null;
}

export function promptNodeFor(node, inputName) {
  if (typeOf(node) === PROMPT_NAME) return node;
  return innerPromptFor(node, inputName);
}
