// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
import test from "node:test";
import assert from "node:assert/strict";
import {
  arrangement, blocksFromSetting, clampRatio, hiddenItems, parseMediaState, serializeMediaState,
} from "../../web/lib/media/state.js";

const ALL = { pictures: true, video: true, audio: true };

test("arrangement covers every block combination", () => {
  const combos = {
    "pictures": [false, true], "video": [false, true], "audio": [false, true],
    "pictures+video": [true, true], "pictures+audio": [true, true], "pictures+video+audio": [true, true],
  };
  for (const [name, [columns]] of Object.entries(combos)) {
    const b = { pictures: name.includes("pictures"), video: name.includes("video"), audio: name.includes("audio") };
    const a = arrangement(b, 600, 400);
    assert.equal(a.name, name);
    assert.equal(a.columns, columns, name);
  }
  assert.equal(arrangement({ video: true, audio: true }, 800, 400).stack, false);   // wide: side by side
  assert.equal(arrangement({ video: true, audio: true }, 500, 400).stack, true);    // narrow: stacked
});

test("media_state round trip, bare Fantastic lists, mask fields dropped", () => {
  const items = [{ kind: "picture", name: "a.png", uid: "u1" }];
  const raw = serializeMediaState(items, { pictures: true, video: false, audio: true });
  const back = parseMediaState(raw);
  assert.deepEqual(back.items, items);
  assert.deepEqual(back.blocks, { pictures: true, video: false, audio: true });
  assert.equal(JSON.parse(raw).version, 1);
  const legacy = parseMediaState(JSON.stringify([{ kind: "video", name: "v", edit: true, mask: "m.png", mask_grow: 8 }]));
  assert.deepEqual(legacy, { items: [{ kind: "video", name: "v" }], blocks: null });
  assert.equal(parseMediaState("{nope"), null);
  assert.equal(parseMediaState('{"x":1}'), null);
});

test("hidden items and the blocks setting", () => {
  const items = [{ kind: "picture" }, { kind: "video" }, { kind: "audio", enabled: false }, { kind: "audio" }];
  assert.equal(hiddenItems(items, ALL).length, 0);
  assert.equal(hiddenItems(items, { pictures: true, video: false, audio: false }).length, 2);
  assert.deepEqual(blocksFromSetting("Pictures + Video"), { pictures: true, video: true, audio: false });
  assert.deepEqual(blocksFromSetting(""), ALL);
  assert.equal(clampRatio(0.99, 0.5), 0.85);
  assert.equal(clampRatio(undefined, 0.6), 0.6);
  assert.equal(clampRatio("0.4", 0.5), 0.4);
});

import { readFileSync } from "node:fs";
import { computeTags } from "../../web/lib/media/state.js";

test("tags follow blocks (shared fixture with Python partition)", () => {
  const fx = JSON.parse(readFileSync(new URL("../fixtures/media/01_blocks.json", import.meta.url)));
  for (const c of fx.cases) {
    const { tags, extra } = computeTags(fx.items, c.blocks);
    const got = [];
    for (const [it, tag] of [...extra, ...tags]) got.push([tag.slice(1, -1), it.name]);
    const order = got.sort((x, y) => {
      const rank = (t) => (t.startsWith("Picture") ? 0 : t.startsWith("Video") ? 1 : 2);
      const nx = +x[0].split(" ")[1], ny = +y[0].split(" ")[1];
      return rank(x[0]) - rank(y[0]) || nx - ny;
    }).map(([t, n]) => `${t}:${n}`);
    const want = [...c.order].sort((x, y) => {
      const rank = (t) => (t.startsWith("Picture") ? 0 : t.startsWith("Video") ? 1 : 2);
      return rank(x) - rank(y) || +x.split(" ")[1].split(":")[0] - +y.split(" ")[1].split(":")[0];
    });
    assert.deepEqual(order, want, JSON.stringify(c.blocks));
    assert.equal(hiddenItems(fx.items, c.blocks).length, c.hidden);
  }
});
