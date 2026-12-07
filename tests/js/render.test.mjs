// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { number } from "../../web/lib/index/numbering.js";
import { referenceMap, llmContext } from "../../web/lib/index/render.js";

const dir = new URL("../fixtures/render/", import.meta.url);
for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
  test(`render ${f} matches Python`, () => {
    const c = JSON.parse(readFileSync(new URL(f, dir), "utf8"));
    const ix = number(c.description);
    assert.equal(referenceMap(ix, ["one warning"]), c.map);
    assert.equal(llmContext(ix), c.llm_compact);
    assert.equal(llmContext(ix, "detailed"), c.llm_detailed);
  });
}
