// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { number, offsetsBefore } from "../../web/lib/index/numbering.js";
import { expandStrengths } from "../../web/lib/index/weights.js";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "numbering");
const KEYS = ["source", "name", "labels", "first_copy", "alias", "subject", "enabled"];

for (const f of readdirSync(DIR).filter((x) => x.endsWith(".json")).sort()) {
  test(`numbering fixture ${f}`, () => {
    const c = JSON.parse(readFileSync(join(DIR, f), "utf8"));
    const ix = number(c.description);
    assert.deepEqual(ix.entries.map((e) => [e.id, e.label]), c.expected.labels);
    assert.deepEqual(ix.counts, c.expected.counts);
    const got = ix.groups.map((g) => Object.fromEntries(KEYS.filter((k) => k in g).map((k) => [k, g[k]])));
    assert.deepEqual(got, c.expected.groups);
  });
}

test("offsets", () => {
  const c = JSON.parse(readFileSync(join(DIR, "01_plan_example.json"), "utf8"));
  const ix = number(c.description);
  assert.deepEqual(offsetsBefore(ix, "refmods"), { image: 2, video: 1, audio: 2 });
  assert.deepEqual(offsetsBefore(ix, "refpacks"), { image: 4, video: 2, audio: 3 });
});

test("expandStrengths matches Python", () => {
  assert.deepEqual(expandStrengths(2.7), [1, 1, 0.7]);
  assert.deepEqual(expandStrengths(0), []);
  assert.deepEqual(expandStrengths(12), Array(10).fill(1));
  assert.deepEqual(expandStrengths(3.33), [1, 1, 1, 0.33]);
  assert.deepEqual(expandStrengths("x"), []);
});
