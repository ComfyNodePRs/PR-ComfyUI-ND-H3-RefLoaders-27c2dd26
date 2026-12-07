// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// A refindex description (ndh3rl/refindex/adapters.py) read from the graph
// instead of the link values: the Media Loader's media_state, the RefMod
// stacks' stack_state and the RefPack stacks' rows with the library listing.
// Pure apart from the node objects handed in.
import { parseMediaState, hiddenItems } from "../media/state.js";
import { expandStrengths } from "./weights.js";

export const LIMITS = { pictures: 9, videos: 3, video_audios: 3, audios: 3 };
const PAIR = /_(visual|video|audio)$/i;

/** ndh3rl.media.state.partition + adapters.describe_media. */
export function describeMediaState(raw) {
  const st = parseMediaState(raw) || { items: [], blocks: null };
  const blocks = st.blocks || {};
  const show = { pictures: blocks.pictures !== false, video: blocks.video !== false, audio: blocks.audio !== false };
  const pictures = [], videos = [], audios = [];
  for (const it of st.items) {
    if (!it || typeof it !== "object" || it.enabled === false) continue;
    const name = it.name || it.file || "";
    if (it.kind === "picture" && show.pictures) pictures.push({ uid: it.uid, name });
    else if (it.kind === "video") {
      const mode = it.audio_mode || "paired";
      if (show.video) videos.push({ uid: it.uid, name, paired_audio: !!it.has_audio && mode === "paired" });
      if (it.has_audio && mode === "standalone" && show.audio) audios.push({ uid: `${it.uid}:audio`, name });
    } else if (it.kind === "audio" && show.audio) audios.push({ uid: it.uid, name });
  }
  const hidden = st.blocks && st.items.length ? hiddenItems(st.items, st.blocks).length : 0;
  return { pictures: pictures.slice(0, LIMITS.pictures), videos: videos.slice(0, LIMITS.videos),
    audios: audios.slice(0, LIMITS.audios), hidden };
}

/** adapters.mod_name: the file's base name without the pair suffix. */
export function modName(file, fallback = "?") {
  if (!file) return fallback;
  const base = String(file).split(/[\\/]/).pop().replace(/\.safetensors$/i, "");
  return base.replace(PAIR, "");
}

/** RefMod picks (stack_state) -> describe_mods groups: look copies, then voice copies. */
export function describeModPicks(entries, out = []) {
  for (const e of entries) {
    const name = modName(e.file, e.name);
    const rows = e.strengths.map((s) => ({ channel: e.key === "audio" ? "voice" : "look", kind: e.kind, strength: s }));
    if (!rows.length) continue;
    const last = out[out.length - 1];
    if (last && last.name === name) { last.rows.push(...rows); continue; }
    out.push({ name, file: e.file, enabled: true, rows, meta: { ...(e.meta || {}) } });
  }
  return out;
}

export { expandStrengths };
