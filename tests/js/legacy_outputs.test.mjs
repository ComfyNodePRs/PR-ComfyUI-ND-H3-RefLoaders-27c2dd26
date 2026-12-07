// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// D11.11: a 0.1.1 Reference Prompt (prompt, refs, reference_map) gets an Unpack node.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isLegacy, upgradePrompt } from "../../web/lib/prompt/legacy_outputs.js";

function fakeGraph() {
  const g = { nodes: [], links: new Map(), next: 100, outputNode: { slots: [] } };
  g.getNodeById = (id) => g.nodes.find((n) => String(n.id) === String(id)) || null;
  g.add = (n) => { n.id = g.next++; n.graph = g; g.nodes.push(n); };
  g.removeLink = (id) => g.links.delete(id);
  return g;
}
function node(g, type, outs, ins = 1) {
  const n = { type, pos: [0, 0], size: [300, 100], outputs: outs.map((name) => ({ name, links: [] })),
    inputs: Array.from({ length: ins }, () => ({ link: null })) };
  n.disconnectOutput = (s) => { for (const [id, l] of g.links) if (l.origin_id === n.id && l.origin_slot === s) g.links.delete(id); };
  n.removeOutput = (s) => n.outputs.splice(s, 1);
  n.connect = (s, t, ts) => { const id = g.next++; const l = { id, origin_id: n.id, origin_slot: s, target_id: t.id, target_slot: ts };
    g.links.set(id, l); return l; };
  g.add(n);
  return n;
}

test("links move to the Unpack's outputs of the same name; a subgraph output too", () => {
  const g = fakeGraph();
  const rp = node(g, "NDH3RefPrompt", ["prompt", "refs", "reference_map"]);
  const enc = node(g, "NDH3RefEncode", [], 3);
  const map = node(g, "NDH3ReferenceMap", [], 2);
  let outConnected = null;
  g.outputNode.slots[0] = { connect: (slot, n) => { outConnected = [n.type, n.outputs.indexOf(slot)]; return {}; } };
  g.links.set(1, { id: 1, origin_id: String(rp.id), origin_slot: 0, target_id: enc.id, target_slot: 2 });
  g.links.set(2, { id: 2, origin_id: rp.id, origin_slot: 1, target_id: enc.id, target_slot: 0 });
  g.links.set(3, { id: 3, origin_id: rp.id, origin_slot: 1, target_id: map.id, target_slot: 1 });
  g.links.set(4, { id: 4, origin_id: rp.id, origin_slot: 2, target_id: "-20", target_slot: 0 });
  assert.equal(isLegacy(rp), true);
  const r = upgradePrompt(rp, (type) => ({ type, pos: [0, 0], size: [300, 100], outputs: [{}, {}, {}], inputs: [{}],
    connect(s, t, ts) { const id = g.next++; g.links.set(id, { id, origin_id: this.id, origin_slot: s, target_id: t.id, target_slot: ts }); return g.links.get(id); } }));
  assert.equal(isLegacy(rp), false);
  assert.deepEqual(rp.outputs.map((o) => [o.name, o.type]), [["prompt_pack", "ND_H3_PROMPT_PACK"]]);
  assert.equal(r.moved, 4); assert.equal(r.skipped, 0);
  const un = r.unpack;
  const links = [...g.links.values()].map((l) => [l.origin_id === un.id ? "U" : l.origin_id === rp.id ? "P" : "?", l.origin_slot,
    l.target_id === enc.id ? "E" : l.target_id === map.id ? "M" : l.target_id === un.id ? "U" : "?", l.target_slot]);
  assert.deepEqual(links.sort(), [["P", 0, "U", 0], ["U", 0, "E", 2], ["U", 1, "E", 0], ["U", 1, "M", 1]].sort());
  assert.deepEqual(outConnected, ["NDH3PromptPackUnpack", 2]);
});

test("an unwired old Reference Prompt only loses its extra outputs", () => {
  const g = fakeGraph();
  const rp = node(g, "NDH3RefPrompt", ["prompt", "refs", "reference_map"]);
  const r = upgradePrompt(rp, () => { throw new Error("no Unpack needed"); });
  assert.equal(r.unpack, null);
  assert.equal(rp.outputs.length, 1);
});
