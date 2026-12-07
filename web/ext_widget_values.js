// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// Saved widget values stay on their widgets across reloads (R2-15, D11.15):
// see lib/core/widget_values.js for the root cause.
import { app } from "../../scripts/app.js";
import { guardConfigure, MIGRATIONS, OUR_NODES } from "./lib/core/widget_values.js";

const OURS = new Set(OUR_NODES);

app.registerExtension({
  name: "ND.H3RefLoaders.WidgetValues",
  beforeRegisterNodeDef(nodeType, nodeData) {
    if (!OURS.has(nodeData?.name)) return;
    guardConfigure(nodeType, MIGRATIONS[nodeData.name]);
  },
});
