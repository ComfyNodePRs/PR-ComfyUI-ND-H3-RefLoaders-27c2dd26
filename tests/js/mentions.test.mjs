// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { number } from "../../web/lib/index/numbering.js";
import { resolve, checkNativeTags } from "../../web/lib/index/mentions.js";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "mentions");

for (const f of readdirSync(DIR).filter((x) => x.endsWith(".json")).sort()) {
  test(`mentions fixture ${f}`, () => {
    const c = JSON.parse(readFileSync(join(DIR, f), "utf8"));
    const r = resolve(c.text, number(c.description));
    assert.equal(r.resolved, c.expected.resolved);
    assert.deepEqual(r.mentions.map((m) => [m.raw, m.status, m.out]), c.expected.mentions);
    assert.equal(r.warnings.length, c.expected.warnings);
    for (const m of r.mentions) assert.equal(c.text.slice(m.span[0], m.span[1]), m.raw);
  });
}

test("native tag check", () => {
  const c = JSON.parse(readFileSync(join(DIR, "01_plan_example.json"), "utf8"));
  assert.deepEqual(checkNativeTags("<Picture 3> <Picture 99>", number(c.description)),
    ["<Picture 99> in the prompt has no reference"]);
});
