// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// Media Loader state and layout, pure (no DOM, no ComfyUI imports) so tests can load it.
// Mirrors ndh3rl/media/state.py.

export const BLOCKS = ["pictures", "video", "audio"];

export const MASK_FIELDS = ["edit", "mask", "mask_box", "mask_info", "mask_layers", "mask_range", "keep_audio", "subject"];

/** "Pictures + Video + Audio" (the NDH3RL.Layout.Blocks setting) -> {pictures, video, audio}. */
export function blocksFromSetting(pref) {
  const s = String(pref || "").toLowerCase();
  const b = { pictures: s.includes("picture"), video: s.includes("video"), audio: s.includes("audio") };
  if (!b.pictures && !b.video && !b.audio) return { pictures: true, video: true, audio: true };
  return b;
}

export function clampRatio(v, d) {
  if (v === null || v === undefined || v === "") return d;
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(0.85, Math.max(0.15, n)) : d;
}

/** A Fantastic item minus the masked-edit fields this pack has no use for. */
export function dropMaskKeys(item) {
  if (!item || typeof item !== "object") return item;
  const out = {};
  for (const [k, v] of Object.entries(item)) if (!MASK_FIELDS.includes(k) && !k.startsWith("mask_")) out[k] = v;
  return out;
}

/** media_state: {"version":1,"items":[...],"blocks":{...}}; a bare list is a Fantastic state. */
export function parseMediaState(raw) {
  let v;
  try { v = typeof raw === "string" ? JSON.parse(raw) : raw; } catch (e) { return null; }
  if (Array.isArray(v)) return { items: v.map(dropMaskKeys), blocks: null };
  if (v && typeof v === "object" && Array.isArray(v.items)) {
    const b = v.blocks && typeof v.blocks === "object" ? v.blocks : null;
    return { items: v.items.map(dropMaskKeys), blocks: b };
  }
  return null;
}

export function serializeMediaState(items, blocks) {
  const b = blocks || {};
  return JSON.stringify({ version: 1, items,
    blocks: { pictures: b.pictures !== false, video: b.video !== false, audio: b.audio !== false } });
}

/** Which of the layouts the visible blocks take (plan, "Media Loader: раскладка"):
 *  pictures | video | audio — one block, full width;
 *  pictures+video, pictures+audio, pictures+video+audio — two columns at `split`,
 *    video over audio in the right column at `split_va`;
 *  video+audio — side by side on a wide node (w/h >= 1.6), else stacked. */
export function arrangement(blocks, width = 0, height = 0) {
  const vis = BLOCKS.filter((k) => blocks?.[k]);
  const name = vis.join("+") || "pictures";
  if (blocks?.pictures && (blocks.video || blocks.audio)) return { name, columns: true, stack: true };
  if (vis.length === 1) return { name, columns: false, stack: true };
  const wide = height > 0 && width / height >= 1.6;
  return { name, columns: false, stack: !wide };
}

/** Items that are on but sit in a hidden block (the «hidden: N» badge). */
export function hiddenItems(items, blocks) {
  const of = { picture: "pictures", video: "video", audio: "audio" };
  return (items || []).filter((i) => i && i.enabled !== false && of[i.kind] && !blocks?.[of[i.kind]]);
}

/** Tag numbering, mirroring comfy_extras/nodes_minimax_h3.py ordering and
 *  ndh3rl/media/state.py partition(): pictures; per video its paired <Audio N>
 *  then <Video N>; then audios and standalone soundtracks. Items of a hidden
 *  block take no tag; a paired soundtrack follows its video's block, a
 *  standalone one the Audio block (DECISIONS D1.3). Limits are not applied. */
export function computeTags(all, blocks = null) {
  const show = { pictures: blocks?.pictures !== false, video: blocks?.video !== false, audio: blocks?.audio !== false };
  const items = (all || []).filter((i) => i && i.enabled !== false);
  const tags = new Map();      // item -> "<Picture 1>"
  const extra = new Map();     // item -> tag for a split-off soundtrack
  let p = 0, v = 0, a = 0;
  if (show.pictures) items.forEach((it) => { if (it.kind === "picture") tags.set(it, `<Picture ${++p}>`); });
  if (show.video) items.forEach((it) => {
    if (it.kind !== "video") return;
    if (it.has_audio && (it.audio_mode || "paired") === "paired") extra.set(it, `<Audio ${++a}>`);
    tags.set(it, `<Video ${++v}>`);
  });
  if (show.audio) items.forEach((it) => {
    if (it.kind === "audio") tags.set(it, `<Audio ${++a}>`);
    else if (it.kind === "video" && it.has_audio && it.audio_mode === "standalone") extra.set(it, `<Audio ${++a}>`);
  });
  return { tags, extra };
}
