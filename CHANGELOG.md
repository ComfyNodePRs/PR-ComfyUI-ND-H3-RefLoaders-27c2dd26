# Changelog

## 1.0.1

- Restored reference highlighting, `@` completion and hover previews when ComfyUI recreates the Reference Prompt input or when returning from ND UI to the graph.
- Suspended the mention editor on graph fields covered by ND UI. The prompt widget in ND UI and native prompts embedded in the panel keep their mention support.

## 1.0.0

First public release. The 0.1.x notes below were never published; they are part of 1.0.0.

One pack for MiniMax H3 Ref2VA and H3 Image: Media Loader, RefMod stacks, RefPack stacks, one `<Picture n>` /
`<Video n>` / `<Audio n>` counter across all three, Reference Encode, Reference Map (including `llm_context`
for an external language model) and a prompt box with @-mentions. Fantastic Prompt Builder, RefMods and
RefPacks do not have to be installed. Their files still load.

### This release, against the last private build

- **Reference Prompt.** The `@` list sits below or above the line you are typing and scrolls instead of
  covering the tag. Hovering a blue tag shows the same card as the list (picture, or AUD / VID).
- **Reference Encode.** No `negative` output: H3 does not use a negative prompt. No `vae` output: the VAE is
  only used to encode references, so connect the VAE loader to VAE Decode yourself. `model` stays an input
  (image model or video model) and an output (image batches of 2–4, and `log_performance`, wrap it).
  Outputs are `model`, `positive`, `latent`, `reference_map`, `reference_json`.

### If you already have a graph from a private build

`latent` and the two map outputs moved up one slot when `negative` was removed. Rewire them. The VAE for
decode comes from the VAE loader, not from this node. A sampler that still has a negative pin needs an
empty conditioning from somewhere else.

## 0.1.3 (development, included in 1.0.0)

Fixes from the third test in ComfyUI. Details and root causes: DECISIONS.md, "0.1.3 — fixes after the
third ComfyUI test" (D12.1–D12.12).

- **Audio at 32 kHz everywhere.** MiniMax H3's audio VAE works at 32 kHz. Every audio reference (Media
  Loader audio and video soundtracks, RefMod voices and soundtracks, RefPack audio) is resampled once to
  32 kHz with a band-limited resampler in plain torch (no torchaudio needed); the channel count is kept.
  Uploads at another rate are stored as a 32 kHz WAV (repeat uploads reuse it); the upload reply and the
  probe report the rate.
- **Media Loader:** the tag-order box looks like the stacks' labels box; no empty space under the Audio
  slots (the Audio and Pictures columns end on one line); the Video 1 / Audio 1 names line up and the
  video thumbnail is larger; a crop no longer dims the tile footer (the 0.1.2 fix had not landed); the
  crop button reads "Crop and rotate…" / "Trim and crop…" (no masks are made).
- **RefMod Stack / RefPack Stack:** both scale the same way with Text size (shared toolbar and slot-row
  rules); the card body sits a little lower under the slot head; the N/12 counter is separated from the
  token count; a RefPack card shows only its role tag (all labels in the tooltip).
- **RefPack library:** the inspector matches the RefMod library's (preview on top, Replace / Add preview,
  Add to stack, Mark NSFW); Replace preview works for packs and scenes.
- **Reference Prompt:** hovering a resolved (blue) @-mention shows the same card as the `@` list:
  name, resolved tags, and the preview. Audio or video with no picture shows AUD or VID.
- **Docs:** `docs/llm_instruction.md`, a system prompt (English and Russian) for an LLM writing the prompt
  from `llm_context` and `reference_map`.

## 0.1.2 (development, included in 1.0.0)

Fixes and changes from the second test in ComfyUI (frontend 1.61). Details and root causes: DECISIONS.md,
"0.1.2 — fixes after the second ComfyUI test" (D11.1–D11.20).

- **Reference Map / all nodes keep their values after a reload.** The frontend's widget migration dropped a
  value on nodes with a forced input (Reference Map: `prompt_format` empty, booleans shifted, `llm_style`
  wrong). Panels are no longer saved as values, and a load guard repairs older saves. Every node has a
  save → load test.
- **Reference Prompt has one output, `prompt_pack`.** It wires straight into Reference Encode or Reference
  Map (`refs` takes refs or a pack). New node **ND H3 Prompt Pack Unpack** → `prompt`, `refs`,
  `reference_map`. Old workflows get an Unpack automatically, also inside subgraphs. The @-mention colours
  update live in both node renderers. The popup is larger, and RefMod previews in it work.
- **Reference Encode:** `negative_prompt` removed. `ref_image_size` is `match` / `max` (`native` → `max`, old workflows and prompts still load). The empty `negative` output from this stage is not in 1.0.0.
- **RefMod Stack / RefPack Stack:** no `labels` outputs (labels stay on the panel). The RefPack Stack gets
  the RefMod Stack's preset row, weight row (slider to 4, number to 10), 12-slot grid and labels box. The
  RefMod Stack spacing is fixed.
- **Libraries:**
  - NSFW marks (a sidecar `<name>.nd.json`) and the common Neural Dreamer eye switch: blurred previews,
    shared with other ND windows.
  - The selected card is purple.
  - Cards show the description only and have no Details button; Add sits at the bottom.
  - The RefMod library's Text size works.
  - The Video badge is distinct from Picture.
- **Media Loader:** "Open loader…" and "+ Native-output splitter" buttons removed (the Media Splitter node
  stays). The tag-order box grows with text size. The '?' is smaller and centred. A crop no longer darkens
  the tile footer.
- **Looks:** every class, CSS variable and style id is namespaced (`ndml-`, `ndmr-`, `ndmh3-`…), so the
  pack no longer clashes with the Fantastic H3 Prompt Builder. Inner blocks are darker than the node. One
  blue throughout.

## 0.1.1 (development, included in 1.0.0)

Fixes and changes from the first test in ComfyUI (Windows, frontend 1.61).

- RefPack library rebuilt like the RefMod library: folders, search, cards with previews, a details
  inspector (type and metadata saved in place, Add, Edit entries, Rename, Delete), Create with drop/paste
  sources, Pull from a Media Loader and the crop/trim editor, Image fit Keep by default, a preview image on
  save (audio packs get a waveform). The Media Loader menu can send its media to the RefPack library.
- Both libraries: the right sidebar (Library details and Create settings) has a draggable left edge; the
  width is remembered.
- RefPack metadata: Create / Edit save a reference type (the role the RefPack Stack picks, still
  changeable), subject name, appearance, retained attributes, voice and description (`ndh3rl_meta`; up to
  600 characters each). They reach `llm_context` (Reference Map `llm_style` detailed, now the default) and,
  for voice packs, the text written after `<Audio N>` when `voice_description_at_label` is on.
  New route `POST /nd_h3rl/refpacks/meta`.
- RefPack Stack in the RefMod Stack design (cards, switch, kind colours, weight slider and number, text
  size), filling the node.
- RefMod library: import error fixed (stale relative import); Pull now finds the Media Loader.
- Reference Prompt could not be added to a graph on frontend 1.61 (custom widget spec); fixed and all
  nodes checked.
- Media Loader: a lone Pictures block fills the space; typed percentages beside the size sliders; larger,
  centred `?` with an opaque popup; a blue gear on picture tiles.
- No "Node size" setting on RefMod Stack and Media Loader: panels fill the node in width and height.
- Size popovers scale with their window; the `Aa` menu no longer closes on clicks inside it.
- Reference Map has a minimum height; the padding colour row no longer shows a stray sliver.
- RefMod description fields: taller, vertically resizable, 600 characters (JS and Python).
- Colours unified to the ComfyUI-NeuralDreamer-Nodes blue (accent #2f7de1); warnings and errors stay red;
  theme variables and ndApi theming unchanged.

## 0.1.0 (development, included in 1.0.0)

- Stage 0: repository skeleton, licensing (MIT, Neural Dreamer; third-party notices), test runners.
- Stage 1: Python core — vendored and adapted Fantastic-fork / RefPacks code (media I/O, RefMod runtime,
  RefPack format and role compiler, Image Fit, soften, latent cache), one global numbering (media → RefMods →
  RefPacks) and @-mention resolver on shared fixtures.
- Stage 2: frontend core — DOM helpers, API with session token, theme tokens (`--rl-*` → `--ndk-*` →
  ComfyUI), scale, modal, canvas passthrough, graph helpers, i18n, Image Fit field; JS port of numbering and
  mentions.
- Stage 3: ND H3 Media Loader UI (fork panel and clip editor, no masks), hideable Pictures / Video / Audio
  blocks with «hidden: N», split layouts and settings window, media presets.
- Stage 4: RefMod Stack, library, Create and Edit (default Pad + #FFFFFF), labels offset by the Media
  Loader, Inspect helper, presets.
- Stage 5: RefPack Stack, Create (default Keep), Edit and scenes — role filter, role ids, weights 0.05–10,
  presets, library window.
- Stage 6: Reference Collector, Reference Encode (Ref2VA and Image, Auto / Compile / Pass-through),
  Duration, Reference Map with live preview and `llm_context`.
- Stage 7: Reference Prompt with @-mentions, dropdown with previews, highlighting, media tracking, subgraph
  bridge.
- Stage 8: `node.ndApi` for every panel node (state, subscribe, actions, paint, windows in a host, theme);
  ported panels re-themed.
- Stage 9: seven example workflows, README (EN/RU) with credits, origins table, mention syntax docs.
