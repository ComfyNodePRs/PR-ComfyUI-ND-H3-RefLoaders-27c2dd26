// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";

test("web entry points exist only as ext_*.js at the top level", () => {
  const top = readdirSync(new URL("../../web/", import.meta.url)).filter((f) => f.endsWith(".js"));
  for (const f of top) assert.match(f, /^ext_.*\.js$/);
});
