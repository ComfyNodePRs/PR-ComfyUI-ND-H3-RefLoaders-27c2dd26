// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// Link walking that crosses subgraph boundaries (plan, "Кандидаты для списка"):
// a link from a subgraph input climbs to the host node's input in the parent
// graph; a link from a SubgraphNode output descends to its SubgraphOutput.
export const SUBGRAPH_INPUT_ID = -10;
export const SUBGRAPH_OUTPUT_ID = -20;

const linkOf = (graph, id) => {
  if (id == null || !graph) return null;
  const links = graph.links || graph._links;
  if (!links) return null;
  return typeof links.get === "function" ? links.get(id) : links[id];
};

const nodeOf = (graph, id) => graph?.getNodeById?.(id) ?? (graph?._nodes_by_id ? graph._nodes_by_id[id] : null);

/** The graph that hosts `graph` and the SubgraphNode standing for it, if any. */
export function hostOf(graph, rootGraph) {
  const seen = new Set();
  const search = (g) => {
    if (!g || seen.has(g)) return null;
    seen.add(g);
    for (const n of g._nodes || g.nodes || []) {
      if (n.subgraph === graph) return { graph: g, node: n };
      if (n.subgraph) { const r = search(n.subgraph); if (r) return r; }
    }
    return null;
  };
  return search(rootGraph);
}

/**
 * Follow input `slot` of `node` upstream to the real producing node:
 * returns {node, slot, graph} or null. Crosses subgraph inputs and outputs.
 */
export function upstream(node, slot, { graph = node?.graph, rootGraph = globalThis.app?.graph, depth = 0 } = {}) {
  if (!node || depth > 64) return null;
  const input = node.inputs?.[slot];
  const link = linkOf(graph, input?.link);
  if (!link) return null;
  if (link.origin_id === SUBGRAPH_INPUT_ID) {
    const host = hostOf(graph, rootGraph);
    if (!host) return null;
    return upstream(host.node, link.origin_slot, { graph: host.graph, rootGraph, depth: depth + 1 });
  }
  const origin = nodeOf(graph, link.origin_id);
  if (!origin) return null;
  if (origin.subgraph) {
    const inner = origin.subgraph;
    for (const l of linksArray(inner)) {
      if (l.target_id === SUBGRAPH_OUTPUT_ID && l.target_slot === link.origin_slot) {
        if (l.origin_id === SUBGRAPH_INPUT_ID) {
          return upstream(origin, l.origin_slot, { graph, rootGraph, depth: depth + 1 });
        }
        const n = nodeOf(inner, l.origin_id);
        if (n?.subgraph) return upstreamFromOutput(n, l.origin_slot, inner, rootGraph, depth + 1);
        return n ? { node: n, slot: l.origin_slot, graph: inner } : null;
      }
    }
    return null;
  }
  return { node: origin, slot: link.origin_slot, graph };
}

function upstreamFromOutput(subNode, outSlot, graph, rootGraph, depth) {
  const fake = { inputs: [{ link: "__x" }], graph };
  const links = { __x: { origin_id: subNode.id, origin_slot: outSlot } };
  const g = { ...graph, links, getNodeById: (id) => (id === subNode.id ? subNode : nodeOf(graph, id)) };
  return upstream(fake, 0, { graph: g, rootGraph, depth });
}

export function linksArray(graph) {
  const links = graph?.links || graph?._links;
  if (!links) return [];
  if (typeof links.values === "function" && !Array.isArray(links)) return [...links.values()].filter(Boolean);
  return Object.values(links).filter(Boolean);
}

export const inputIndex = (node, name) => (node?.inputs || []).findIndex((i) => i.name === name);

/** Upstream producer of the input called `name`. */
export function upstreamByName(node, name, opts) {
  const i = inputIndex(node, name);
  return i < 0 ? null : upstream(node, i, opts);
}

/**
 * Every loader feeding `node` (directly, through a Collector or a Reference
 * Prompt, and through chained stacks), in encoder order: media, refmods, refpacks.
 */
export function collectSources(node, opts = {}) {
  const out = { media: [], refmods: [], refpacks: [] };
  const seen = new Set();
  const visit = (n, depth = 0) => {
    if (!n || seen.has(n) || depth > 32) return;
    seen.add(n);
    const t = n.comfyClass || n.type;
    const via = (name) => { const u = upstreamByName(n, name, opts); if (u) visit(u.node, depth + 1); };
    if (t === "NDH3MediaLoader") out.media.push(n);
    else if (t === "NDH3RefModStack") { via("mods"); out.refmods.push(n); }
    else if (t === "NDH3RefPackStack") { via("refpacks"); out.refpacks.push(n); }
    else if (t === "NDH3RefPackSceneLoad") out.refpacks.push(n);
    else if (t === "NDH3RefCollector" || t === "NDH3RefPrompt" || t === "NDH3ReferenceMap" || t === "NDH3RefEncode") {
      via("refs"); via("media"); via("mods"); via("refpacks");
    } else if (t === "NDH3PromptPackUnpack") via("prompt_pack");
  };
  visit(node);
  return out;
}
