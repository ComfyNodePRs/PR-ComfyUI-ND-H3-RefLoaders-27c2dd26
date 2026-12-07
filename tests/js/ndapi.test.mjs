// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeNdApi, KINDS } from "../../web/lib/core/ndapi.js";

test("contract: state, subscribe, windows, theme and scale", async () => {
  let state = { items: [1] };
  const opened = [];
  const api = makeNdApi({ kind: "h3rl-media-loader", getState: () => state, pollMs: 10,
    actions: { a: () => 1 }, windows: ["settings"], openWindow: (name, opts) => { opened.push([name, opts]); return { name }; } });
  assert.equal(api.version, 1);
  const s = api.getState(); s.items.push(2);
  assert.deepEqual(state.items, [1], "getState is a serializable copy");
  const seen = [];
  const off = api.subscribe((e) => seen.push(e.reason));
  state = { items: [1, 2] };
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(seen, ["state"], "an outside change is noticed once");
  api.notify("state"); assert.equal(seen.length, 2);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(seen.length, 2, "an explicit notify is not repeated by the watch");
  api.setTheme({ accent: "#f00" }); api.setScale(1.5);
  assert.deepEqual(seen.slice(2), ["theme", "scale"]);
  api.openWindow("settings", { host: "H" });
  assert.deepEqual(opened[0], ["settings", { host: "H", vars: { accent: "#f00" }, scale: 1.5 }]);
  api.openWindow("settings", { vars: { bg: "#000" }, scale: 2 });
  assert.deepEqual(opened[1][1], { vars: { bg: "#000" }, scale: 2 });
  assert.deepEqual(api.describe(), { kind: "h3rl-media-loader", version: 1, actions: ["a"], windows: ["settings"] });
  off();
  state = { items: [] };
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(seen.length, 4, "no calls after unsubscribe");
  assert.throws(() => makeNdApi({ kind: "nope", getState: () => 0 }));
  assert.equal(KINDS.length, 5);
});
