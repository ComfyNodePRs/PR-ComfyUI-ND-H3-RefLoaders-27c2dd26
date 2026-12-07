// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// Entry point: ComfyUI settings for ND H3 RefLoaders, base theme CSS and the API fetcher.
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { setFetcher } from "./lib/core/api.js";
import { ensureBaseStyle } from "./lib/core/modal.js";

app.registerExtension({
  name: "ND.H3RefLoaders.Settings",
  settings: [
    { id: "NDH3RL.Layout.Blocks", category: ["ND H3 RefLoaders", "Media Loader", "Blocks"],
      name: "Default visible blocks for new Media Loaders", type: "combo",
      options: ["Pictures + Video + Audio", "Pictures + Video", "Pictures + Audio", "Video + Audio", "Pictures", "Video", "Audio"],
      defaultValue: "Pictures + Video + Audio" },
    { id: "NDH3RL.Panel.Scale", category: ["ND H3 RefLoaders", "Panels", "Scale"],
      name: "Default panel scale for new nodes (%)", type: "slider", attrs: { min: 100, max: 300, step: 10 },
      defaultValue: 100 },
  ],
  async setup() {
    if (api?.fetchApi) setFetcher((path, opts) => api.fetchApi(path, opts));
    ensureBaseStyle();
  },
});
