// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// lib/core pieces that run without a browser.
import test from "node:test";
import assert from "node:assert/strict";
import { scrollableFor, wheelAction } from "../../web/lib/core/passthrough.js";
import { upstream, collectSources, SUBGRAPH_INPUT_ID, SUBGRAPH_OUTPUT_ID } from "../../web/lib/core/graph.js";
import { makeNdApi } from "../../web/lib/core/ndapi.js";
import { fitRect, canvas32, areaSize, checkHex, pyRound } from "../../web/lib/core/fit_preview.js";
import { rootCss, TOKENS } from "../../web/lib/core/theme.js";
import { t } from "../../web/lib/core/i18n.js";
import * as apiMod from "../../web/lib/core/api.js";

// --- passthrough -----------------------------------------------------------
const box = (o) => ({ dataset: {}, style: {}, scrollTop: 0, scrollLeft: 0, scrollHeight: 100, clientHeight: 100,
  scrollWidth: 100, clientWidth: 100, parentElement: null, ...o });

test("wheel scrolls a list first, then zooms", () => {
  globalThis.getComputedStyle = (el) => el.style;
  const root = box({});
  const list = box({ style: { overflowY: "auto" }, scrollHeight: 400, clientHeight: 100, parentElement: root });
  const tile = box({ parentElement: list });
  assert.equal(scrollableFor(tile, root, 0, 50), list);                  // can scroll down
  assert.equal(scrollableFor(tile, root, 0, -50), null);                 // already at top
  list.scrollTop = 300;
  assert.equal(scrollableFor(tile, root, 0, 50), null);                  // at bottom
  assert.equal(wheelAction({}, list, "standard"), "scroll");
  assert.equal(wheelAction({}, null, "legacy"), "zoom");
  assert.equal(wheelAction({ ctrlKey: true }, list, "standard"), "zoom");
  assert.equal(wheelAction({}, null, "standard"), "canvas");
});

// --- graph -----------------------------------------------------------------
function makeGraph(nodes, links) {
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  const g = { _nodes: nodes, links, getNodeById: (id) => byId[id] };
  nodes.forEach((n) => { n.graph = g; });
  return g;
}

test("upstream crosses subgraph input and output", () => {
  // root: Loader(1) -> Sub(2).in0 ; Sub(2).out0 -> Encode(3).media
  // inside Sub: [input -10 slot0] -> Collector(10).media ; Collector(10).out0 -> [output -20 slot0]
  const coll = { id: 10, comfyClass: "NDH3RefCollector", inputs: [{ name: "media", link: 100 }] };
  const inner = makeGraph([coll], { 100: { origin_id: SUBGRAPH_INPUT_ID, origin_slot: 0, target_id: 10, target_slot: 0 },
    101: { origin_id: 10, origin_slot: 0, target_id: SUBGRAPH_OUTPUT_ID, target_slot: 0 } });
  const loader = { id: 1, comfyClass: "NDH3MediaLoader", inputs: [] };
  const sub = { id: 2, subgraph: inner, inputs: [{ name: "media", link: 1 }] };
  const enc = { id: 3, comfyClass: "NDH3RefEncode", inputs: [{ name: "refs", link: 2 }] };
  const root = makeGraph([loader, sub, enc], { 1: { origin_id: 1, origin_slot: 0, target_id: 2, target_slot: 0 },
    2: { origin_id: 2, origin_slot: 0, target_id: 3, target_slot: 0 } });
  const u = upstream(enc, 0, { rootGraph: root });
  assert.equal(u.node, coll);
  const v = upstream(coll, 0, { rootGraph: root });
  assert.equal(v.node, loader);
  const s = collectSources(enc, { rootGraph: root });
  assert.deepEqual(s.media, [loader]);
});

test("collectSources follows stack chains in order", () => {
  const a = { id: 1, comfyClass: "NDH3RefModStack", inputs: [{ name: "mods", link: null }] };
  const b = { id: 2, comfyClass: "NDH3RefModStack", inputs: [{ name: "mods", link: 1 }] };
  const c = { id: 3, comfyClass: "NDH3RefCollector", inputs: [{ name: "media", link: null }, { name: "mods", link: 2 }] };
  const g = makeGraph([a, b, c], { 1: { origin_id: 1, origin_slot: 0 }, 2: { origin_id: 2, origin_slot: 0 } });
  assert.deepEqual(collectSources(c, { rootGraph: g }).refmods, [a, b]);
});

// --- ndApi -----------------------------------------------------------------
test("ndApi subscribe/notify and serialisable state", () => {
  let st = { items: [1] };
  const api = makeNdApi({ kind: "h3rl-media-loader", getState: () => st });
  const seen = [];
  const un = api.subscribe((e) => seen.push(e.reason));
  api.notify();
  api.setTheme({ "--ndk-bg": "#000" });
  un();
  api.notify();
  assert.deepEqual(seen, ["state", "theme"]);
  const s = api.getState();
  s.items.push(2);
  assert.deepEqual(st.items, [1]);           // a copy
  assert.throws(() => makeNdApi({ kind: "nope", getState: () => 0 }));
});

// --- fit geometry (mirrors common/fit.py) -----------------------------------
test("fit geometry", () => {
  assert.equal(pyRound(2.5), 2);
  assert.equal(pyRound(3.5), 4);
  assert.deepEqual(canvas32(320, 480, 256), [256, 384]);
  assert.deepEqual(areaSize(480, 320, 0.3, 2048), [480, 320]);
  assert.deepEqual(areaSize(1920, 1080, 0.3, 2048), [736, 416]);
  const pad = fitRect(300, 600, 320, 192, "Pad");
  assert.deepEqual([pad.dw, pad.dh, pad.dx, pad.dy], [96, 192, 112, 0]);
  const crop = fitRect(600, 300, 320, 320, "Crop");
  assert.deepEqual([crop.sx, crop.sw, crop.sy, crop.sh], [150, 300, 0, 300]);
  assert.equal(checkHex("00ff00"), "#00FF00");
  assert.equal(checkHex("#FFF"), null);
});

// --- theme / i18n / api -----------------------------------------------------
test("theme tokens chain to --ndk-* then fixed ND values darker than a node", () => {
  const lum = (hex) => { const n = parseInt(hex.slice(1), 16); return ((n >> 16) + ((n >> 8) & 255) + (n & 255)) / 3; };
  for (const k of ["--rl-bg", "--rl-s1", "--rl-s2", "--rl-s3", "--rl-field-bg"]) {
    const m = TOKENS[k].match(/^var\(--ndk-[a-z0-9-]+, (#[0-9a-f]{6})\)$/);
    assert.ok(m, k);
    assert.ok(lum(m[1]) < lum("#353535"), `${k} must be darker than the node body`);
  }
  assert.ok(lum(TOKENS["--rl-field-bg"].slice(-8, -1)) < lum(TOKENS["--rl-bg"].slice(-8, -1)));
  assert.match(TOKENS["--rl-accent2"], /--ndk-accent2, #a463f2/);
  assert.match(rootCss(), /--rl-accent: var\(--ndk-accent, #2f7de1\)/);
  assert.equal(t("hidden", { n: 2 }, "en"), "hidden: 2");
  assert.equal(t("hidden", { n: 2 }, "ru"), "скрыто: 2");
});

test("api retries once with a fresh token", async () => {
  const calls = [];
  let tokenN = 0;
  apiMod.setFetcher(async (url, opts) => {
    calls.push([url, opts?.headers?.[apiMod.TOKEN_HEADER]]);
    if (url.endsWith("/token")) return new Response(JSON.stringify({ token: `t${++tokenN}` }));
    if (opts.headers[apiMod.TOKEN_HEADER] === "t1") {
      return new Response(JSON.stringify({ error: "stale", token_required: true }), { status: 403 });
    }
    return new Response(JSON.stringify({ ok: true }));
  });
  const r = await apiMod.postJSON("x", { a: 1 });
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(calls.map((c) => c[1]).filter(Boolean), ["t1", "t2"]);
  apiMod._resetForTests();
});
