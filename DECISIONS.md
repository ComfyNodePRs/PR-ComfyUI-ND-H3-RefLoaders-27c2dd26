# Implementation decisions

Decisions taken while implementing the approved plan where the plan was silent
or a detail turned out differently in the code. Plan decisions themselves
(pan, types, soften, no masks, hidden badge, no chaining, LICENSE, mentions,
names, credits, fork as source, Image Fit defaults) are not repeated here.

## Stage 0

- **D0.1 Minimum ComfyUI.** The box has a shallow ComfyUI checkout (0.46.0, commit 07ba321) whose
  `comfy_extras/nodes_minimax_h3.py` provides all helpers we import. The exact first release with these
  helpers could not be bisected offline, so `requires-comfyui = ">=0.46.0"` (tested) and
  `common/h3_native.py` feature-detects the helpers and reports "update ComfyUI" instead of failing at import.
- **D0.2 Test environment.** Python tests run against a ComfyUI checkout found via `COMFYUI_PATH`
  (default `../comfyui-ref`) on CPU; tests that need it skip when it is absent. Tests that need real H3
  weights are marked `@pytest.mark.h3` and skipped unless `NDH3RL_H3=1`.

## Stage 1

- **D1.1 Subject blur without SAM.** `common/subject.py` keeps only the pure-tensor subject blur (brush
  strokes and existing mask files) that Create/Edit RefMod use; SAM 3.1, Object Mask and the masked edit
  are not ported (plan: no masks). Old states/items carrying mask fields load with those fields dropped.
- **D1.2 media_state format.** `{"version": 1, "items": [...], "blocks": {"pictures", "video", "audio"}}`.
  A bare list (a Fantastic state) is accepted as items with all blocks shown. Block visibility lives in the
  state (not only in `node.properties.rl_layout`) because Python must know it to skip hidden items.
- **D1.3 Hidden blocks and soundtracks.** A *paired* soundtrack follows its video's block; a *standalone*
  soundtrack follows the Audio block. Disabled items are not counted in «hidden: N».
- **D1.4 `video_specs`** keep `"edit": False` for Fantastic compatibility; the bundle never has `edit`.
- **D1.5 refindex is pure.** `ndh3rl/refindex` imports no torch/ComfyUI; it numbers a plain JSON
  description (`model.py` documents it). `adapters.py` builds the description from real link values.
  The same fixtures (`tests/fixtures/numbering`, `tests/fixtures/mentions`) drive the JS port.
- **D1.6 `expand_strengths`** lives in `refindex/weights.py` (pure) and is re-exported by
  `common/soften.py`; it equals the fork's `expand_weight` (tested), except that a non-finite weight gives
  no copies instead of 10.
- **D1.7 RefPack soften is applied at assembly** (Stack). Visual blur is per frame (time kept), so it
  commutes with `reference_window` (tested); the plan's "after the window" holds numerically.
  `refpack/weight.py` has the plan's fallback flag `ALLOW_PARTIAL`.
- **D1.8 RefPack compiler offsets.** Instead of splitting `assemble()` into two functions, it takes
  `offsets` (labels used by media and RefMods) and `known_labels` (accepted in the prompt). With neither it is
  byte-for-byte the original (tested against the upstream clone).
- **D1.9 Mention grammar detail.** A bare name also stops at `, ; : ! ? ( ) { } " ' « »` so `@Mod:Hero,`
  works; names with those characters use brackets `@Mod:[Hero, v2]`. `Mod:`/`Pack:` and channel names are
  case-sensitive for the prefix, case-insensitive for channels. Missing media mentions become `Picture 9`.
  Warnings are in English, like every other node message.
- **D1.10 Pack folders.** RefPacks share `models/refpacks` with BExplains (both ways), registered under our
  own folder keys `nd_h3rl_refpacks` / `nd_h3rl_refpacks_references` so both packs can be installed.
  The cache moved to `input/nd_h3rl/cache` (Fantastic's `input/minimax_h3/cache` is not shared, to avoid
  two packs pruning one folder).
- **D1.11 Luisa `bundle.py` not vendored.** The fork's `refmod/library.py` already reads v5 bundles
  (`bundle_members`); we only read bundles, so a second reader was dropped.
- **D1.12 Edit RefMod `fit_mode`** offers `as saved` (default) plus Crop/Pad/Stretch; `as saved` takes the
  header and, for files without fit in the header, Pad and #FFFFFF (plan: defaults from the header, else Pad).
  `pad_color` empty means "as saved, else #FFFFFF".
- **D1.13 Merged diagnostics.** `common/diagnostics.py` merges ComfyUI-RefPacks' timing wrappers with the
  H3 RefPacks token accounting.

## Stage 2

- **D2.1 No separate test widget node.** The plan's "test DOM widget" check (middle-button pan, wheel
  zoom, list scrolls first, right button untouched) is done on the real panels (Media Loader from Stage 3,
  stacks, prompt). `passthrough.js` is unit-tested for the wheel decision; the event forwarding needs a
  browser and is on the manual checklist.
- **D2.2 Fetcher.** `lib/core/api.js` uses ComfyUI's `api.fetchApi` once `ext_settings.js` sets it (so the
  `/api` prefix and user header apply); in tests a plain fetch is injected.
- **D2.3 Token route** `GET /nd_h3rl/token` lives in `ndh3rl/server/auth.py` (ported from the fork's
  web_api); every POST route uses `auth.guard()` (same-origin + `X-NDH3RL-Token` + JSON).
- **D2.4 `fit_preview.js` mirrors Python rounding** (banker's `round`) and comfy's centre-crop arithmetic,
  so the preview equals the encoded frame geometry.
- **D2.5 Scale** for windows is stored per window key in `localStorage["ndh3rl.scale.window"]`; applied
  with CSS `zoom` (supported by all ComfyUI-capable browsers), falling back to `transform`.

## Stage 3

- **D3.1 Port, not rewrite.** `web/lib/media/loader_panel.js` is the fork's `web/medialoader.js` (1d6378c)
  with the mask section (MaskMode, SubjectLayer, SAM, mask overlays, ~2270 lines) removed. The clip editor's
  mask hooks are inert stubs (`canMask = false`, `refreshMaskLayer`/`setMaskMode` no-ops) so the rest of
  the editor stays byte-close to the fork and future fork fixes are easy to diff in.
- **D3.2 No Clean up.** "Clean up…", the unused-mask reminder and the `edit_files` routes only served
  masks and saved edit latents; they are gone. ⚙ now opens the loader settings window.
- **D3.3 Layout storage.** `node.properties.rl_layout = {blocks, split, split_va}` (fixed from the
  `NDH3RL.Layout.Blocks` setting when the node is created); `blocks` is also written into `media_state`
  so Python sends exactly what the panel shows. Disabling the last visible block is refused.
- **D3.4 Video + Audio only:** side by side when the panel is wide (w/h ≥ 1.6), stacked otherwise; the
  three-block and two-block-with-Pictures layouts are two columns with draggable dividers.
- **D3.5 Pure state module.** `web/lib/media/state.js` (parse/serialize, arrangement, hidden items,
  tag numbering with blocks) has no DOM or ComfyUI imports; `tests/fixtures/media/01_blocks.json` checks it
  against Python `partition()`/`hidden_items()`.
- **D3.6 Bare lists accepted.** A Fantastic `media_state` (a JSON list) loads; mask fields are dropped on
  read in both JS and Python.
- **D3.7 Storage.** Uploads go to `input/nd_h3rl/media`, RefMod Create uploads to
  `input/nd_h3rl/refmod_uploads`, media presets to `<user>/nd_h3rl/media_presets` (not shared with the fork's
  `minimax_h3_presets`, so the two packs never overwrite each other's sets).
- **D3.8 Routes** in `ndh3rl/server/routes_media.py` are generated from the fork's handlers (same bodies),
  re-prefixed and guarded with `auth.guard()`/`auth.readonly()`. The RefMod preset helpers move to Stage 4.
- **D3.9 DOM smoke test.** `tests/smoke/media_loader.smoke.mjs` (needs jsdom, not in `npm test`) builds a
  loader node with stub `app`/`api`, toggles blocks, opens settings, the clip editor and the crop editor.

## Stage 4

- **D4.1 Port of the fork's RefMod Stack.** `web/lib/refmod/stack_panel.js` is the fork's
  `web/refmodstack.js` (1d6378c) with ND H3 names/routes/keys; `web/ext_refmod_stack.js` registers it.
  The plan's shared `StackPanelBase` is not split out yet: the RefMod panel stays close to the fork (easy
  to diff in fork fixes) and Stage 5 builds the RefPack panel from the same code.
- **D4.2 Labels with offsets.** `mediaLoaderFor()` follows the stack's outputs through collectors, the
  Reference Prompt and Prompt Builder to an encoder (`NDH3RefEncode`, `NDH3ReferenceMap` or Fantastic's)
  and then its `media` / `references` / `refs` input back to a Media Loader; the loader's tags honour hidden
  blocks. Upper stacks in a chain are counted as in Fantastic. Offsets from stacks on *other* Collector
  inputs arrive with the Collector in Stage 6.
- **D4.3 Image fit.** Create defaults to Pad + #FFFFFF (fork: Crop); stored settings with another valid
  mode are kept. Edit gets the Image fit / Padding color field; its default is the file's header (library
  scan now exposes `fit_mode` / `pad_color`), else Pad + #FFFFFF; an unchanged choice is sent as
  `as saved`. An invalid HEX in either field rolls back.
- **D4.4 No subject masking in Create/Edit.** The fork's subject masking needs SAM 3.1 and Object Mask
  (and the brush lived in the mask editor), so it is switched off (`subjectable() = false`). Files that
  already carry a subject blur record still load, show it in Details, and Edit keeps it.
- **D4.5 Inspect helper node.** The library's Details and Edit's stored frames run the fork's Inspect node
  in hidden prompts, so it is ported as `NDH3RefModInspect` ("ND H3 Inspect RefMod (helper)").
- **D4.6 Routes.** `routes_refmods.py` carries the fork's RefMod library handlers and RefMod Stack preset
  handlers unchanged in body; presets live in `<user>/nd_h3rl/refmod_presets`.

## Stage 5

- **D5.1 Stack state.** `stack_state = {"version": 1, "rows": [{uid, type: "pack"|"scene", file, role,
  role_id (0 = auto), weight, on}]}`. Rows build the set in order with BExplains `add_pack` (role rules
  and auto ids unchanged), then `weighted_group` lays out copies/soften. A scene row is merged with
  `merge_bundles` (colliding ids move to the next free one, as BExplains does); a scene weight other
  than 1 re-weights each of its groups with `weighted_group`.
- **D5.2 Role filter.** The role list per pack kind (`ROLES_FOR`) is shared by the panel (`rows.js`),
  the library listing and the Python stack, which refuses a mismatch with a readable error before
  `add_pack` would.
- **D5.3 One Create node.** `NDH3RefPackCreate` folds BExplains Encode H3 Images / Video / Audio and Import
  H3 RefMod. Image fit (Keep default) applies to image and video packs and is stored in `ndh3rl_fit`;
  audio packs store no fit. Library sources are decoded at 24 fps, so `fps` only applies to wired frames.
  Importing an image RefMod that stacks several pictures makes one entry per picture (BExplains refuses
  multi-frame image RefMods).
- **D5.4 Edit RefPack** numbers entries from 1 in the file's order: `remove` takes `2,4` or ranges `2-4`;
  `order` lists every kept entry by original number. Added pictures follow the fit (`as saved` → the pack's
  `ndh3rl_fit`, else Keep); a new clip replaces the first video entry, a new voice the first audio entry.
  Saving over the same file needs `overwrite` (the library's Edit tab sets it when "save as" is empty).
- **D5.5 RefPack panel is new code.** The fork has no RefPack UI, so `web/lib/refpack/stack_panel.js`
  is written for this pack with the RefMod Stack's UX (rows, weights, on/off, drag, presets, chain labels,
  library with Create/Edit through hidden prompts) on top of `lib/core`. Pure logic lives in
  `web/lib/refpack/rows.js` and is unit-tested.
- **D5.6 Library routes** read safetensors headers only (no torch) for kind, entry shapes, fit and scenes;
  presets live in `<user>/nd_h3rl/refpack_presets`.

## Stage 6

- **D6.1 Encoder order.** Items and blocks go media → RefMods → RefPacks. The RefPack compiler gets
  `offsets` = items already taken per kind and `known_labels` = those labels, so `<Picture 2>` from the
  media is accepted in a compiled prompt. `pack_items` was split out of `assemble` (byte-identical
  output, `test_compile` still compares with BExplains) so Pass-through mode still attaches pack blocks.
- **D6.2 prompt_mode Auto** compiles only when RefPack groups exist and `is_raw_prompt` is false;
  "Compile RefPacks" forces the compiler (raw prompts then still need `allow_raw_prompt`), "Pass-through"
  never compiles.
- **D6.3 ref_image_size** offers `match` / `native`; `native` maps to Fantastic's `max` (up to a 2048 px
  short edge).
- **D6.4 Conditioning metadata.** `minimax_refs` is appended (as Fantastic) rather than replaced (as
  BExplains `attach_refs`), so an earlier Apply node is kept; `bexplains_refpacks` is written when packs are
  present; `ndh3rl = {version, counts}` is added.
- **D6.5 Reference map text** of the encoder and the Map node comes from the shared index renderer
  (`refindex/render.py`, mirrored by `web/lib/index/render.js`) plus the compiler's ROLES report, not from
  Fantastic's `reference_lines`.
- **D6.6 Map preview.** The node shows a live JS map (no compiled prompt: compiling stays in Python) and,
  after a run, Python's text until the graph changes. Copy and "Copy LLM context" buttons. The live map is
  checked against Python on `tests/fixtures/render/*.json`.
- **D6.7 Map previews output** (`previews` on): media pictures and clips, RefMod pictures (only with
  `vae`, via the encoder view), RefPack cached pixels; RefPack audio only with `audio_vae`.
- **D6.8 Collector offsets.** RefMod/RefPack stack labels find the Media Loader through a Collector even
  before it is wired to an encoder.

## Stage 7

- **D7.1 Widget type.** `text` is declared as `ND_H3_MENTION_TEXT`; the frontend builds it with
  `getCustomWidgets` as ComfyUI's own multiline STRING widget and decorates its textarea. The value is a
  plain string, so it serializes, converts to an input and promotes into subgraphs like any text widget.
- **D7.2 Highlight** is a layer behind a transparent textarea, kept on the textarea's geometry every frame
  (classic DOM widgets). Vue-rendered widgets without `inputEl` get no decoration (manual check).
- **D7.3 Dropdown.** Media entries, RefMod groups (plus `.look` / `.voice` when a mod has both) and RefPack
  groups, filtered by what follows `@`; names with spaces are inserted as `[name]`; duplicates get `#k`.
- **D7.4 Media tracking.** The prompt node keeps `properties.rl_media_ids` = {label: [entry id, name]}. When
  the loader reorders, `@Picture n` pointing at a moved item is renumbered; a mention of a removed item
  becomes the item's plain name (like a missing reference in the output) instead of silently pointing at
  another item.
- **D7.5 Subgraph bridge.** A subgraph host widget whose input feeds an inner prompt's `text` (any depth)
  is decorated with the inner node's references (found through `refs`, crossing subgraph boundaries).
- **D7.6 Output.** `prompt` is the resolved text; `refs` passes on with `prompt` set; `reference_map` lists
  the index, mention warnings and hand-typed tags that point at nothing.

## Stage 8

- **D8.1 Theme for ported panels.** The fork's Media Loader and RefMod panels used a fixed dark palette.
  `tools/theme_tokens.py` mapped their neutral colours (backgrounds, borders, text, the blue accent) to the
  `--rl-*` tokens by CSS property; semantic tints (warnings, channel colours, errors) are kept. Panels and
  overlays carry `.ndh3rl-root`, so ComfyUI themes and `--ndk-*` repaint them.
- **D8.2 openWindow** forwards `{host, vars, scale}` for every window, including the fork-ported RefMod
  library / stack window and the loader's large window and clip editor (`editor`).
- **D8.3 subscribe** adds a 400 ms state watch while a subscriber exists, on top of explicit notifies, so
  "every change" holds even for edits that bypass a panel.
- **D8.4 Actions** follow the plan's list; RefMods have no `setRole` (roles belong to RefPacks).
  `describe()` lists actions and windows for builders. `paint` returns a Promise.

## Stage 9

- **D9.1 Workflows are generated** by `tools/make_workflows.py` from the nodes' own `INPUT_TYPES` (core
  nodes from a small table matching ComfyUI 0.46+), so widget values always line up with the node
  definitions; `tests/py/test_workflows.py` checks links, node types and widget counts.
- **D9.2 Placeholders.** Model files use the names of the official H3 release
  (`minimax_h3_ref2va_pruned_int8_convrot`, `qwen3vl_32b_minimax_h3_nvfp4_awq`, fp16 video/image VAE, fp32 audio VAE; the image workflow reuses the Ref2VA model); RefMod / RefPack names (`Hero`, `Anna`, …) are placeholders the user replaces with
  their own files. Media slots start empty.
- **D9.3 No LLM node is bundled.** Workflow 05 has a note and a PreviewAny on `llm_context`; the user plugs
  in any text-generation node and feeds its output to Reference Encode `prompt`.
- **D9.4 Subgraph workflow (06)** uses the UI 0.4 `definitions.subgraphs` format with the Reference Prompt
  inside and its `text` promoted; loading it in a current ComfyUI frontend is on the manual checklist.
- **D9.5 Origins** are generated (`tools/origins.py`) from the "Portions adapted from" headers into
  `docs/ORIGINS.md`; README Credits carries links and thanks only, as the user asked.
- **D9.6 No Registry publish, no push, no GitHub repo** without the user's explicit "yes"; version stays
  0.1.0 (unreleased).

## 0.1.1 — fixes after the first ComfyUI test

The user's 19 points (Windows, frontend ~1.61). Root cause first, then the fix. The screenshots that
were mentioned were not in the attachments folder; the fixes follow the written descriptions.

- **D10.1 (#5) RefMod library import error.** `routes_refmods.py` still had seven in-function
  `from . import refmods` lines from before the module moved to `ndh3rl/refmod/library.py`; the
  module-level `from ..refmod import library as refmods` was shadowed and the import failed. Removed;
  `tests/py/test_relative_imports.py` resolves every relative import statically.
- **D10.2 (#6) Reference Prompt could not be created.** Frontend 1.61 converts V2 input specs to V1 as
  `[spec.type, spec]` and back with the options spread last, so the custom widget's own `type` overrode
  STRING and `useStringWidget` threw "Invalid input data". `widget_spec.stringSpecFrom` passes only the
  string options; a plain text widget is the fallback. `widget.element` is read (inputEl is deprecated).
  Smoke mocks now throw on a non-STRING type, as 1.61 does; every node was created in the smoke tests.
- **D10.3 (#13) Reference Map minimum height.** Its DOM widget had no `getMinHeight`, so the node could
  collapse the panel; now 170 px minimum, 290 preferred, node sized from `computeSize`.
- **D10.4 (#4) Padding colour sliver.** `.mmr-ilabel input{width:100%}` also hit the colour input and
  squeezed the HEX field; fixed-size swatch and a flexible HEX field (`mmr-padrow`, `ndh3rl-swatch`).
- **D10.5 (#12, #8) Size menus.** The window's pointerdown closed the `Aa` menu for presses inside it;
  now only outside presses close it. Scale popovers reset `--mmh3-fs` / `--mml-fs` to 1, so they did not
  scale; they now inherit it (width `268px × scale`, max 90vw).
- **D10.6 (#7, #11, #17, #18) Media Loader.** A lone block had no flex rule (`.mml-layout.one>*`); size
  sliders get number boxes (15–85 %); the `?` is 17 px and centred and its popup, appended to `<body>`
  without `.ndh3rl-root`, had no `--rl-*` tokens (transparent) — every body-level popup now carries the
  root class; the picture tile's trim button is a blue gear icon.
- **D10.7 (#9) No Node size.** 0.1.0 pinned panels to a pixel height from a "Node size" factor, so only
  the width followed the node. `core/node_fill.js`: the DOM widget reports a minimum only and the panel is
  `height:100%`; fresh nodes start at the base size, saved nodes keep theirs; old fixed heights are
  released on load. Text size stays.
- **D10.8 (#14) Description fields.** 3-row textareas, vertical resize, 600 characters in JS and
  `DESCRIPTION_LIMIT` in Python. Subject name stays a one-word input (it is used as a prompt token).
- **D10.9 (#19) Colours.** Accent `var(--ndk-accent, #2f7de1)` and the ND neutrals as token fallbacks;
  hard-coded tints moved into the blue family by `tools/blue_palette.py` (neutrals, reds and blues kept;
  other hues mapped to 196–232° so kinds stay apart), guarded by `tests/py/test_palette.py`. Warnings and
  errors stay red. Theme variables and ndApi theming are unchanged.
- **D10.10 (#15, #16) RefPack metadata.** Saved as a separate safetensors key `ndh3rl_meta` (BExplains
  ignores unknown keys, so packs stay compatible both ways): `ref_type`, `subject_name`, `appearance`,
  `retained_attributes`, `voice_description`, `description`, validated with the RefMod rules
  (`refpack/meta.py`). Create takes them as optional inputs; Edit keeps them and takes a `metadata` JSON
  override; `POST /refpacks/meta` rewrites them in place for the library's details. A saved type must suit
  the pack's media. The stack's starting role is the saved type (`rows.defaultRole` / `stack_node.add_row`),
  still changeable; an unsuitable saved type falls back to the kind's default. Where RefMod metadata is
  used, RefPack metadata is used the same way: `llm_context` lists it per pack with `llm_style` detailed,
  and `voice_description_at_label` writes an audio pack's voice (led by "It is NAME's voice") after its
  `<Audio N>`. The role compiler's prompt is unchanged (roles already name the pack). The Reference Map's
  `llm_style` default is now **detailed**, so new nodes show the metadata; saved workflows keep theirs.
- **D10.11 (#1, #2) RefPack library.** Rebuilt as a new module (`refpack/library.js`) on the RefMod
  library's CSS and exported helpers (sources, previews, crop/trim editor, size menu, description fields)
  rather than generalising the 2000-line RefMod `openLibrary` (too risky to touch for a port that must
  keep matching the fork). Create: drop/paste/click or Pull sources, per-source crop/turn/trim, reorder,
  kind, name, folder, type and metadata, Image fit **Keep** default (Crop/Pad/Stretch lock the editor to
  the first picture's frame), megapixels, preview on save (default on; audio packs now get a waveform
  picture, they had none). Edit: entries keep/reorder, add pictures or replace clip/voice, metadata, fit
  "as saved", save as. Scenes are listed in the same grid.
- **D10.12 (#3) Resizable sidebar.** `core/side_resize.js`: a grip on the sidebar's left edge sets a CSS
  variable on the grid (`--ndmr-side-lib`, `--ndmr-side-create`), clamped to 220–760 px and to leave 320 px
  in the middle; double-click resets; the width is stored per library and view in localStorage.
- **D10.13 RefMod Pull.** While wiring the RefPack Pull, the RefMod library's `loadersInGraph` was found to
  look for the upstream class `MiniMaxH3MediaLoader`, so Pull never found the ND H3 Media Loader. Fixed.
- **D10.14 (#10) RefPack Stack design.** The RefMod Stack's look (mmr-panel, two-column cards, switch,
  thumb, kind colours, weight slider + number, text size), filling the node via `node_fill`; its own
  features stay (role with the saved type starred, role id, weight 0.05–10 with copies, scenes, presets,
  scene save, chain labels).
- **D10.15 Version** 0.1.1 (unreleased). No push, no repository, no PR, no Registry publish.

## 0.1.2 — fixes after the second ComfyUI test

- **D11.1 (R2-1) Namespacing.** Root cause of the clash with the Fantastic H3 Prompt Builder: our ported
  UI kept its class prefixes (`mml-`, `mmr-`, `mmh3-`, CSS vars `--mml-fs`/`--mmh3-fs`) and even the same
  `<style id="mmr-css">`; whichever pack loaded first injected its stylesheet and the other skipped its own
  (same id), and every rule of each pack also matched the other's DOM. Renamed everything in `web/` and the
  smoke tests: `mml-`→`ndml-`, `mmr-`→`ndmr-`, `mmh3-`→`ndmh3-` (classes, CSS vars, style id `ndmr-css`,
  drag MIME `text/x-ndmr-src`, DOM widget names, node properties `_ndmlPanel`…), and our own short
  prefixes too (`rp2`→`ndrp2`, `rpl-`→`ndrpl-`, `rm-`→`ndrm-`, `rm_panel`/`rp_panel`→`ndrm_panel`/
  `ndrp_panel`). localStorage keys (`ndh3rl.*`), the custom event (`ndh3rl-media-changed`), the global
  (`__ndh3rlLib`), extension names (`ND.H3RefLoaders.*`) and routes (`/nd_h3rl/*`) were already ours. Our
  CSS has no bare element selectors, so it cannot reach Fantastic's DOM. `tests/py/test_namespace.py`
  greps `web/` for upstream prefixes and checks storage keys, events, style ids and extension names. The
  server output key `mmh3_subject` (disabled SAM node) is a data key, not UI, and stays.
- **D11.2 (R2-2) Dark inner blocks, one blue.** Root cause: the 0.1.1 surface tokens fell back to
  ComfyUI's menu variables, and `--comfy-menu-bg` in the default dark palette is `#353535`, the colour of
  the node body itself (`--interface-panel-hover-surface` is lighter still), so frames and inner blocks
  were as light as, or lighter than, the node. Surfaces are now fixed ND dark values, all darker than a
  node body as in Fantastic: `--rl-field-bg #15171b` (slots, fields, thumbs) < `--rl-bg #1b1d22` (frames,
  windows) < `--rl-s1 #202329` (headers, cards) < `--rl-s2 #282b32` (buttons) < `--rl-s3 #2f323a` (hover);
  text and borders are fixed too (a light ComfyUI theme would otherwise give dark text on our dark
  blocks). `--ndk-*` still overrides every token. Colour audit: CSS, inline styles and canvas drawing in
  `web/`; `tools/blue_palette.py` now puts every hard-coded tint on the accent hue 214 (strong tints also
  on its saturation 0.75; lightness and alpha kept), which removes the 0.1.1 leftovers of Fantastic azure
  and cyan (hue 191–205) on frames, buttons, timeline and badges. The mention colours are all the accent
  (they mixed in azure and periwinkle). Neutrals and reds stay. `test_palette.py` guards the hue; a JS
  test checks every surface token is darker than `#353535`.
- **D11.3 (R2-3) RefMod Stack spacing.** The line above "Labels Text Encode will assign" was the footer's
  `border-top`; it is gone, the footer keeps its 5 px padding so the spacing is the same. The preset row
  had a fixed `height:24px` while its controls grow with the stack's Text size, so at larger text they
  overflowed into the panel's 6 px gap and touched the grid; it now has `min-height` (24 px × text scale)
  and the panel gap separates it from the grid like the other rows.
- **D11.4 (R2-4) Media Loader buttons removed.** "Open loader…" and "+ Native-output splitter" are gone
  with their code: `openLoaderModal` (the large loader window, its CSS and the paste routing into it),
  `addSplitter`, `linkNodes`, `safeCanvasFocus`, `scaleOverlay`, the toast, `SPLITTER_NAME`, the ndApi
  actions `open` / `addSplitter` and the `loader` window. The panel is now the node's only widget besides
  the hidden `media_state`; old workflows load unchanged (button widgets had no saved value after
  `media_state`). The **ND H3 Media Splitter node** itself is kept: it is a separate node in the menu that
  saved workflows may use; only the button that spawned it is removed.
- **D11.5 (R2-5) No `labels` outputs.** RefMod Stack returns only `mods`, RefPack Stack only `refpacks`;
  the panels still show the labels. Old workflows that wired `labels` lose that link on load (ComfyUI drops
  links to outputs that no longer exist). `label_lines` stays in `refmod/library.py` only to keep the
  parity test with the fork's stack (its second output). Workflows regenerated.
- **D11.6 (R2-6) RefPack Stack presets.** The RefMod Stack's preset row ("PRESET [load preset… ▾] Save
  Delete", the picker with search and categories, the "save as" row with a category, the delete
  confirmation) was moved into a reusable `core/preset_bar.js` and the RefPack Stack uses it; the toolbar
  select and `prompt()` are gone. The RefPack preset routes gained what the row needs, mirroring the
  RefMod ones: categories and on-counts in the list, `/meta` (file one preset), `/category` (rename or
  clear), a re-save that keeps the category, uids no longer stored, `/delete` answers 404 for a missing
  preset. The RefMod Stack keeps its own (identical) code for now, to leave a tested panel untouched.
- **D11.9 (R2-9) Weight sliders.** RefMod Stack: the slider ends at **4** (`SLIDER_MAX`), the number box
  keeps the node's limit **10** (`MAX_WEIGHT`, checked again in Python): values above 4 are rare but
  valid (many copies), so they stay typeable, and the slider simply pins at its end. RefPack Stack: the
  same control in the same place (the card's kind row: kind badge, label, slider 0.05–4, number 0.05–10);
  the "×2 + 0.50" readout moved into the number's tooltip, as the RefMod Stack shows none.
- **D11.12 (R2-12) RefPack Stack grid.** Twelve fixed slots in two columns, like the RefMod Stack; empty
  ones read "refpack N" and open the library. A full stack refuses another add (library and ndApi). Rows
  reorder by pointer like the RefMod Stack (the old HTML5 drag never drops inside a canvas widget), or
  with the arrow keys on the grip.
- **D11.20 (R2-20) RefPack Stack labels box.** The footer is the RefMod Stack's `ndmr-foot` /
  `ndmr-labels` box with the "Labels Text Encode will assign" heading and one coloured tag per group.
- **D11.10 (R2-10) Reference Encode inputs.** `negative_prompt` is gone. The `negative` output stayed at the time, so
  KSampler wiring is unchanged; it is the conditioning of an empty prompt (what an empty negative box
  gave before). `ref_image_size` reads `match` / `max` (the old `native` was a misleading name: it never
  meant "the picture's own size", only "up to 2048 px short edge"). Compatibility: prompts saved with
  `native` still run, because `VALIDATE_INPUTS` takes `ref_image_size` (ComfyUI then skips its own combo
  check) and maps it to `max`; old UI workflows are repaired on load (see D11.15): the extra
  `negative_prompt` value after `prompt` is dropped and `native` becomes `max`, in both
  `widgets_values` and `widgets_values_named`.
- **D14.1 Reference Encode pins.** H3 image and video do not take a negative prompt, so the `negative` output is gone (it was an empty conditioning kept only so KSampler could be wired). `vae` is an input only: the node encodes references with it and does not modify it, so there is no `vae` output. `model` stays. The input is how the node tells `MiniMaxH3` from `MiniMaxH3Image` (latent, tokenizer path, what media is legal). The output is that model, or a clone: length 2–4 wraps it so each image is a separate forward (`enable_image_batches`), and `log_performance` adds timing wrappers. A sampler that skips this output misses both. Old links used slot indexes, so `latent` and the map outputs shift up by one; reconnect them.
- **D11.15 (R2-15) Reference Map losing its values: root cause and fix.** Reproduced in a real ComfyUI
  (frontend 1.61, litegraph and Vue modes) by loading a saved graph without `widgets_values_named`, or
  with `LiteGraph.namedValuesRestore` off. Cause: the frontend's `migrateWidgetsValues()` (run in every
  node's `configure`) removes one "dummy" value per `forceInput` input, a fix for workflows from before
  frontend 1.16. Reference Map has the forceInput `prompt` input, and its preview DOM widget was saved
  as a value (`options.serialize:false` only keeps a widget out of the *prompt*; `widget.serialize` is
  what keeps it out of `widgets_values`). So the saved list (5 widgets + panel = 6) matched the
  migration's expectation (prompt + 5 = 6) and it dropped the first real value: `prompt_format` got
  `false` (shown empty), the booleans shifted, `llm_style` got the panel's `""`. Our shipped workflows
  had no panel value, which is why they loaded fine until the first re-save. Fix: (1) every panel DOM
  widget is `skipSave()`d (`widget.serialize = false`), so new saves can never line up; (2) a small
  extension (`ext_widget_values.js`) wraps `configure` of all our nodes and, before the frontend's
  migration, cuts trailing values our own widgets left in old saves (panels, the 0.1.1 Media Loader
  buttons) and applies per-node renames (D11.10). Audit: the other nodes had no forceInput input, so they
  were not affected; all 17 are now covered by a save → migrate → restore test that replays the
  frontend's own migration on a layout fixture generated from `INPUT_TYPES`
  (`tools/widget_layouts.py`, `tests/js/widget_values.test.mjs`, kept current by
  `tests/py/test_widget_layouts.py`), including the 0.1.1 layouts and a test that reproduces the bug
  without the guard. Also checked in the browser: fresh save, 0.1.1 save, old Encoder layout, both
  `namedValuesRestore` settings, both node renderers.
- **D11.11 (R2-11) Reference Prompt: one output, prompt_pack.**
  - *Type.* `ND_H3_PROMPT_PACK` is the refs bundle plus `prompt`, `reference_map` and a `prompt_pack`
    marker, so everything that reads a refs bundle reads a pack unchanged. Reference Prompt has one input
    (`refs`) besides its text and one output.
  - *Direct use (the "simple" case).* Reference Encode and Reference Map take `refs` as the union type
    `ND_H3_REFS,ND_H3_PROMPT_PACK` (ComfyUI and the frontend both accept comma unions), so a pack wires
    straight in. The Encoder uses the carried prompt while its own `prompt` is empty; when both are
    filled its own wins and the map says the pack's prompt was not used. The Map already used the
    carried prompt.
  - *Unpack.* New node **ND H3 Prompt Pack Unpack** → `prompt`, `refs`, `reference_map` (the old three
    outputs, same order).
  - *Old workflows.* After a 0.1.1 workflow loads, every Reference Prompt that still has the three old
    outputs gets an Unpack placed beside it and its links moved to the matching Unpack outputs, also
    inside subgraphs and onto a subgraph's own outputs (checked in the browser with the 0.1.1 versions
    of workflows 04 and 06; the queued prompt is wired correctly).
  - *Workflows.* 04 wires the pack into the Map and the Encoder, with an Unpack showing the resolved
    prompt; 06's subgraph outputs the pack.
  - *Highlighting.* Root cause of "no live colours": on frontend 1.61 with Vue nodes, the widget's own
    `element` is never shown (the frontend renders its own textarea), so the decorator sat on a detached
    textarea. It now finds the textarea on screen (`data-widgets-grid-node-id` / `data-widget-name`) and
    re-attaches when Vue re-renders. The mention layer moved **above** the textarea (pointer-events
    off, transparent text, translucent blue/red marks with an underline), and the textarea keeps its own
    background, so focused and unfocused look the same and the colours update on every keystroke.
  - *Popup.* Larger (320–480 px wide, up to 420 px tall, 13 px text, 44 px thumbnails), on the theme
    tokens, selected row marked with the blue bar.
  - *RefMod previews in the popup.* 0.1.1 asked `/refmods/preview` for the RefMod's `.safetensors`
    path, which that route never serves (it takes the preview *stem*), so every RefMod showed a broken
    image. The stem now comes from the stack picks (`preview`, else the file without extension and pair
    suffix), and a thumbnail that still fails falls back to the kind badge.
- **D11.13 (R2-13) Media Loader: tag order box and the '?' button.**
  - *Tag order.* The box had a fixed `height:42px; overflow:hidden`, so larger Text sizes cut it off. It
    now has a minimum height that scales with Text size, grows to about four lines, then scrolls, and
    long tag lists wrap.
  - *The '?' button.* The circle is 15 px instead of 17 px (scaled by Text size). The glyph is an SVG
    path centred on the circle's middle, so font baselines can no longer push it off-centre. Checked
    at 4× zoom at Text size 1 and 1.8.
- **D11.14 (R2-14) Dim tile footer after a crop.** Root cause: the crop mark on a thumbnail draws the
  dimming as a 2000 px `box-shadow`. Its overlay covers the whole slot, so the shadow also darkened
  the tile's footer (label, gear, buttons) sitting under it. Opacity was not the cause. Fix: on
  thumbnails the crop box clips its overflow, so the shadow stays inside the drawn picture. The trim
  and crop editor keeps its own unclipped box. Checked in the browser: a cropped tile and a plain tile
  now have the same footer.
- **D11.7 (R2-7) NSFW in the libraries, the common Neural Dreamer way.** The scheme is the one of the
  ND LoRA gallery, so one switch works in every ND window: `localStorage["nd-nsfw-show"] = "1"` (show),
  `html[data-nd-nsfw=show|hide]` and the window event `nd-nsfw-change` (a toggle in any ND window, or
  another tab via `storage`, updates the rest). These two names are ND-wide on purpose, not `ndh3rl.*`;
  they live only in `web/lib/core/nsfw.js` (`test_namespace.py` allows them there and nowhere else).
  - *Mark.* Kept per file in a sidecar `<stem>.nd.json` `{"nsfw": true}` beside the RefMod, RefPack or
    scene (`ndh3rl/common/marks.py`), not in the safetensors header, so marking never rewrites a model
    file. Other keys in the sidecar are kept; an unmarked file with nothing else in it loses the sidecar.
    Rename moves it, delete removes it. Routes: `POST /nd_h3rl/refmods/nsfw` `{name, nsfw}` and
    `POST /nd_h3rl/refpacks/nsfw` `{file, type, nsfw}`; listings carry `nsfw` per item (read fresh, the
    RefMod scan cache stays valid).
  - *UI.* An eye button in each library's bar ("NSFW hidden / shown"), a "Mark NSFW / Marked NSFW —
    unmark" button in the inspector. Hidden means the preview is blurred (`blur(14px) brightness(.8)`,
    scaled so the edges stay covered), an NSFW tag sits on it and the card's description is hidden.
  - *Scope.* Only the two libraries. Stack slots and the @ popup are not blurred (they show what the
    user already picked); this can be extended later.
- **D11.8 (R2-8) One purple highlight.** A second accent `--rl-accent2` (#a463f2, overridable by
  `--ndk-accent2`) is used for exactly one thing: the selected card in the RefMod and RefPack libraries.
  Everything else stays on the one blue (D11.2).
- **D11.16 (R2-16) RefMod library Text size.** Root cause: the Size control sets `--ndmh3-fs` on the
  modal, but the base `font-size` was declared on the overlay, the modal's parent, which never sees a
  variable set on its child, so the window always used scale 1. The modal now carries
  `font-size: calc(12px * var(--ndmh3-fs, 1))` and its children inherit it.
- **D11.17 (R2-17) Cards show the Description only.** Appearance, retained attributes and voice text are
  prompt material, not a caption; they stay in the inspector. A scene has no description and keeps its
  group list ("character 1: anna, …").
- **D11.18 (R2-18) No Details button.** Clicking a card already opens it in the inspector, so the button
  was a duplicate. Add is the card's only button, full width and pinned to the card's bottom (the body
  is a flex column with the actions at `margin-top:auto`), so buttons line up across a row whatever the
  description length.
- **D11.19 (R2-19) Kind badges.** The Video badge had the same blue as Picture, so the two were hard to
  tell apart; it now uses the Audio badge's lighter blue (both stay on the accent hue, D11.2).

## 0.1.3 — fixes after the third ComfyUI test

- **D12.1 (R3-1) Audio at 32 kHz.**
  - *Audit (0.1.2).* The MiniMax H3 audio VAE works at 32 000 Hz and takes stereo `[B, samples, 2]`
    (`comfy/sd.py`: `audio_sample_rate = 32000`, mono is replicated to two channels). Before this
    change audio was stored and decoded at the source rate everywhere and converted only at encode time:
    - Media Loader uploads were stored byte for byte (44.1/48 kHz MP3, WAV…); `extract_audio` (a
      clip's soundtrack as its own file) wrote a WAV at the video's rate.
    - Plain media refs (Reference Encode): `media_io.load_audio` / `extract_audio` gave the source
      rate; the core `_encode_ref_audio` resampled with `comfy.audio.resample` (Hann window, 6 zero
      crossings) on every run.
    - RefMod Create/Edit: `encode_audio` resampled with `torchaudio.functional.resample` (default
      Hann, 6 zero crossings); `join_audio` (several voice clips) resampled the same way and turned
      mono into stereo. torchaudio is not a ComfyUI requirement, so on an install without it any
      non-32 kHz voice failed with an ImportError.
    - RefPacks: `audio_entry` passed the source audio to the core `_encode_ref_audio` (its resampler);
      the pack stored `source_sample_rate` and `vae_sample_rate` 32000. Stored latents are rate-free.
    - No path resampled twice; but quality was the low default and depended on torchaudio.
  - *Fix.* `ndh3rl/common/audio_rate.py` is the one resampler: band-limited windowed sinc, Kaiser
    window, 64 zero crossings, roll-off 0.9476, beta 14.77 (the usual "best" settings), plain torch, no
    torchaudio; >100 dB SNR on test tones for 8–96 kHz sources, aliasing suppressed; the result
    matches ComfyUI's own kaiser resampler with the same settings to 7e-5. Channels are never mixed.
    A clip already at the target rate is returned as is, which is what prevents double resampling.
    - Upload: audio at any rate other than 32 kHz is decoded, resampled and stored as a 16-bit WAV
      `<name>.wav` instead of the upload; `.h3_32k.json` maps the upload's SHA-1 to it, so dropping the
      same file again reuses it. 32 kHz files are stored as uploaded. The response says
      `resampled_from`.
    - `media_io.load_audio` / `extract_audio` hand out 32 kHz (after the trim, so only the used span is
      converted): covers soundtracks of videos, files picked from `input/`, and uploads from 0.1.2.
      `extract_audio` therefore writes 32 kHz WAVs.
    - RefMod Create/Edit (`encode_audio`, `join_audio`), RefPack Create/Edit (`audio_entry`) and the
      Encoder's media refs call `to_rate()` before the VAE; for Media Loader audio that is a no-op, for
      an `AUDIO` input from another node it is the one conversion. `join_audio` keeps mono unless
      mono and stereo clips are joined. The mono → stereo step inside the VAE call stays (the VAE needs
      two channels; that is not a resample).
  - Video files themselves are not re-encoded (their soundtrack is converted when decoded).
- **D12.2 (R3-2) Media Loader tag-order box = the stacks' labels box.** Root cause of the empty space:
  the 0.1.2 fix (D11.13) gave `.ndml-order` a `min-height` of 42 px × Text size, while one line of tags
  needs about 30 px, so the text sat at the top of a taller box. The box now uses exactly the
  `.ndmr-labels` rules (padding 4/8 px, 9 px uppercase heading, 10 px mono text at line-height 1.5, no
  minimum). It still grows with Text size (D11.13): only the tag list scrolls past about four lines.
- **D12.8 (R3-8) Stack header counters.** Root cause: "4 / 12" and "172 tok" were two bare spans 5 px apart
  in the same mono font, so they read as one string. They are now one `.ndmr-counts` group with a
  margin to the buttons and a thin rule plus a scaled gap between counters (RefMod Stack: slots,
  tokens, chain position; RefPack Stack: slots).
- **D12.5 (R3-5) RefPack card tag.** Root cause: the card's tag joined the role tag and the picture range
  ("<Character 1> <Picture 2–4>"), too long for the tag column, so it was cut to "<Character 1> <…".
  The card now shows only the role tag (`<Character 1>`), or the range for a group without one (a video
  or voice pack: `<Video 1>`). The full text is in the tag's tooltip and in the labels box.
- **D12.4 (R3-4) Both stacks scale the same.** Root cause: the shared card CSS was already the same, but
  the RefPack Stack had its own overrides: a row minimum of 96 px × Text size (RefMod: 72), a wrapping
  toolbar (RefMod: no wrap, so at 200% its Size and ⋯ buttons were pushed off the edge), and an extra
  entry-count chip in the card header that took the name's room. The overrides are gone: one toolbar
  rule (wraps), one grid rule (each row at least the slot minimum and its card's content, sharing the
  rest), and the entry count moved into the card's path line ("cast/anna.safetensors · 1 entry").
  Checked at Text size 100% and 200% side by side. `test_stack_rules.py` keeps the RefPack Stack from
  growing its own grid/toolbar rules again. (The user's screenshot was not on the box; this fixes every
  difference visible in a real render.)
- **D12.3 (R3-3) Card middle part lower.** The rows under the card header (RefPack role row, the
  IMG/VID/AUD weight rows) followed the header at the card's 3 px gap, so they looked glued to it. One
  shared rule adds 4 px × Text size under the header in both stacks.
- **D12.7 (R3-7) No "mask" in the RefMod Create source button.** The button came from the fork, where the
  source editor also masks the subject for the background blur (SAM). This pack has no SAM, and that
  part is switched off (`subjectable()` is always false), but the button still read "Crop and mask…" /
  "Trim, crop and mask…" with a tooltip offering masking. Now "Crop and rotate…" (pictures) and "Trim and
  crop…" (clips), with tooltips listing what the editor does (trim, crop, rotate, mirror). Audit of every
  other UI string with "mask": the fork's mask code in the Media Loader editor (`canMask = false`, the
  "edited clip" badge needs a stored `edit`, which is dropped on load) and in RefMod Create (Batch
  Masking, "Mask…" for stored frames: both behind `subjectable()`) is never shown; the code stays as
  ported and is not reachable.
- **D12.6 (R3-6) RefPack library sidebar like the RefMod one.** The RefPack inspector had grown its
  buttons at the bottom (Add to stack beside Edit entries, the NSFW mark after Rename/Delete) and had no
  preview control at all. Now in the RefMod order: preview, then "Replace preview" / "Add preview" and
  "Add to stack", then the NSFW mark, then name, badges and fields; "Edit entries…" and "Rename… /
  Delete" stay below; no duplicates. Scenes get the same top block.
  - *Replace preview.* New `POST /nd_h3rl/refpacks/set_preview` (multipart `file`, `type`, `image`)
    writes `<stem>.png` beside the pack or scene (RGB, at most 512 px, like a RefMod preview). Scenes'
    previews are now read too (`/refpacks/preview?type=scene`, the scene root) and shown on their cards.
  - *Cache.* The listing carries `preview_v` (the PNG's mtime); the library and the stack use it in the
    preview URL, so a replaced picture shows at once instead of the cached one.
  - Checked in the browser: uploaded a picture through the button, the file was written and the new
    preview shown.
- **D12.11 (R3-11) Crop dimming on the tile footer, really fixed.** Root cause of "still there": the 0.1.2
  CSS change described in D11.14 (`.ndml-cropfit .ndml-cropbox{overflow:hidden}`) was never written to
  `loader_panel.js` (the edit failed and only the note was committed), so the crop mark's 2000 px
  box-shadow (z-index 1) still painted over the footer bar (no z-index). Checked in a real render this
  time: the thumbnail crop box clips the shadow to the picture, and the footer bar has `z-index:3`, so
  it is above the mark either way; `elementFromPoint` on the footer returns the footer, and a cropped
  and a plain tile have the same footer. `test_media_loader_rules.py` fails if either rule goes missing.
- **D12.10 (R3-10) Video row: labels on one line, bigger thumbnail.** Root cause of the offset: the row
  centres its blocks vertically, and the audio block ("Audio 1" + 2 px gap + the off/paired/alone switch,
  33 px) is taller than the video block ("Video 1" + file name, 27 px), so "Video 1" sat 3 px lower. The
  file-name line now takes exactly the switch's room (2 px gap, one line at line-height 1.5 plus 1 px
  padding and border on each side), so both blocks are the same height; measured equal tops at Text
  size 100%, 150% and 200%. The clip thumbnail is 96×54 × Text size (was a fixed 60×34), capped by the
  slot's height and a quarter of the row's width. Known limit: at 200% in a narrow node the row's
  controls are wider than a slot (they were before too); widen the node.
- **D12.9 (R3-9) Audio column ends level with Pictures.** Root cause: after the three audio slots the
  panel appended an empty `.ndml-spacer` (flex 1), a leftover from the fork's single right column. In
  its own Audio block it took a share of the free height plus the block's 5 px gap, so the audio slots
  ended above the pictures grid (by 8 px at the default size, more in taller nodes). The spacer is gone;
  the audio slots fill their block, and the last audio and picture slots now end on the same pixel row at
  Text size 100%, 150% and 200%.
- **D12.12 (R3-12) LLM instruction.** `docs/llm_instruction.md`: a system prompt in English and the same
  text in Russian for an LLM fed with `llm_context` and `reference_map` plus the user's idea. Its rules
  come from the code, not guesses: first-copy tags only (copies are weight, `numbering.py`); RefPack role
  tags `<Character/Item/Outfit/Location/Style/Motion N>` that `h3_core.assemble` compiles (and rejects
  when missing); no H3 section headers or JSON (`is_raw_prompt` rejects them unless Allow raw prompt);
  auto outfit with one outfit and one wearer; H3 Image takes pictures only; "(soundtrack)" audio sits
  before its video; "not sent" references are off. Output language is English (the H3 prompt the
  encoder wraps is English). A worked example's `llm_context` is checked against the code by
  `tests/py/test_llm_instruction.py`, as is that its answer cites only listed first-copy tags. README and
  workflow 05's note link the file.
- **D12.13 Reference Prompt hover card.** The highlight layer stays `pointer-events: none` (it sits above
  the textarea, D11.11), so a `title` on the mark never shows. On mousemove the layer is hit-tested with
  `elementFromPoint` and immediately set back to `pointer-events: none`, so clicks and selection still
  belong to the textarea. A blue mark (`ok` / `ambiguous`) opens one card in the same row as the `@` list
  (`cardForMention`: name, token, tags, preview URL, or the AUD/VID/IMG badge). Red marks and unresolved
  names open nothing. The card is `pointer-events: none` and closes when the `@` list is open, the
  selection is a range, or the pointer leaves the field.

## Version hold

- **D13.1 Package version frozen at 1.0.0** until the user says to release. Do not bump
  `pyproject.toml` or `ndh3rl.__version__` for interim fixes. Delivery archives are numbered
  separately (`ComfyUI-ND-H3-RefLoaders-v1.zip`, then `v2`, …) and that number is not the package
  version. D9.6 still holds: no Registry publish, no push, no GitHub repo without an explicit yes.
  The 0.1.x notes above stay as the work log of what went into 1.0.0.
- **D13.2 Hover card hit test.** The blue marks stay `pointer-events: none` (the field keeps the caret; the cursor is an I-beam until a mark is under the pointer, then it becomes a pointer). The card opens from a document `mousemove` when the pointer is inside a blue mark's box. `.ndm-hover` must not set `display: none` in the stylesheet: clearing the inline style falls back to that rule and the card stays invisible (the `@` list worked because `.ndm-pop` has no such rule). Showing the card sets `display: block`. Red marks open nothing. A click in a tag still opens the `@` list.
- **D13.3 Production-brief prompts.** The two user system prompts live in `docs/prompts/`. Only the reference-reading sections were extended for RefPacks (role tags and how the encoder expands them, metadata fields, first copy vs weight). Camera, shot, dialogue and the brief templates are unchanged.


