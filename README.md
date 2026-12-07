# ND H3 RefLoaders

Standalone MiniMax H3 reference loaders for ComfyUI: a Media Loader, RefMod and RefPack stacks, one numbering
for every reference, a single encoder, a Reference Map for language models and a prompt box with @-mentions.
Works on its own: Fantastic Prompt Builder, RefMods or RefPacks do not need to be installed (their files and
link types are compatible both ways).

**Version 1.0.0** · MIT · ComfyUI 0.46 or newer

*Русская версия: [README_RU.md](README_RU.md).*

## Nodes (category `ND/H3 RefLoaders`)

| Node | What it does |
|---|---|
| **ND H3 Media Loader** | Pictures, clips and audio by drag-and-drop, paste or file picker; clip editor (trim, crop, rotate, mirror, resize, sound, frame grab). Blocks Pictures / Video / Audio can be hidden (header shows «hidden: N»); split ratios adjustable in Settings. |
| **ND H3 Media Splitter** | The loader's media as separate IMAGE / AUDIO outputs. |
| **ND H3 RefMod Stack** | RefMods with per-channel weight (2.7 = two full copies + one at 0.7), on/off, drag, presets, chaining; library with Create / Edit (Image fit Pad + #FFFFFF by default). |
| **ND H3 RefPack Stack** | RefPacks and scenes with role (filtered by pack kind), role id (auto or fixed), weight 0.05–10, on/off, presets, chaining, "Save as scene"; library with Create / Edit (drop or paste media, crop/trim, Image fit Keep by default, a preview image on save) and pack metadata: a reference type the stack picks as the role, subject name, appearance, retained attributes, voice, description. |
| **ND H3 Reference Collector** | Media + RefMods + RefPacks in one `refs` link, numbered once. |
| **ND H3 Reference Prompt** | Prompt with @-mentions: type `@` for a list with previews; missing references turn red and are sent as plain names. Works inside subgraphs. One output, `prompt_pack` (the refs plus the resolved prompt), which wires straight into Reference Encode or Reference Map. |
| **ND H3 Prompt Pack Unpack** | Splits a `prompt_pack` into `prompt`, `refs` and `reference_map`. Old workflows with the three-output Reference Prompt get one automatically. |
| **ND H3 Reference Map** | Every tag and what it refers to, the compiled prompt and `llm_context` (with `llm_style` detailed: the RefMods' and RefPacks' saved metadata), without loading a model; live preview with Copy. |
| **ND H3 Reference Encode** | One encoder for H3 Ref2VA and H3 Image: media, then RefMods, then RefPacks; RefPack roles compiled (`<Character 1>` → `<Subject 1>`). |
| **ND H3 Duration** | Seconds → H3 frame count (17n+5 at 24 fps). |
| Create / Edit RefMod, Create / Edit RefPack, Save / Load RefPack Scene, Inspect RefMod | Helpers used by the library windows; usable directly too. |

## Inputs and outputs

Main nodes (helpers omitted). `ND_H3_REFS,ND_H3_PROMPT_PACK` is a union: either a Collector's `refs` or a
Reference Prompt's `prompt_pack` fits.

| Node | Inputs | Outputs |
|---|---|---|
| Media Loader | panel only | `media` (H3_REFS) |
| Media Splitter | `media` | `picture_1…9`, `video_1…3` (IMAGE), `video_audio_1…3`, `audio_1…3` (AUDIO) |
| RefMod Stack | panel; optional `mods` (chain) | `mods` |
| RefPack Stack | panel; optional `refpacks` (chain) | `refpacks` |
| Reference Collector | optional `media`, `mods`, `refpacks` | `refs` (ND_H3_REFS) |
| Reference Prompt | text with @-mentions; optional `refs` | `prompt_pack` (ND_H3_PROMPT_PACK) |
| Prompt Pack Unpack | `prompt_pack` | `prompt`, `refs`, `reference_map` |
| Reference Map | optional `refs` (refs or prompt pack), `media`, `mods`, `refpacks`, `prompt` (input), `vae`, `audio_vae`; widgets `prompt_format`, `auto_outfit`, `allow_raw_prompt`, `previews`, `llm_style` | `reference_map`, `reference_json`, `llm_context`, `compiled_prompt`, `images`, `audio`, `refs` |
| Reference Encode | `model`, `clip`, `vae`; widgets `prompt`, `width`, `height`, `length`, `generation_mode`, `auto_outfit`, `allow_raw_prompt`, `compress_motion`; optional `refs` (refs or prompt pack), `media`, `mods`, `refpacks`, `audio_vae`, `prompt_mode`, `ref_image_size` (match / max), `reference_fps`, `stack_pictures`, `stack_pictures_n`, `voice_description_at_label`, `max_total_tokens`, `log_performance` | `model`, `positive`, `latent`, `reference_map`, `reference_json` |
| Duration | `seconds` | `length` (INT) |

Reference Encode has no negative prompt and no negative conditioning: H3 image and video models do not use one.
`model` is an input because the node must tell an image model from a video model, and an output because a batch
of 2–4 images (and `log_performance`) wraps that model — the sampler has to use this output. `vae` is only an
input: it encodes the references and is not changed, so wire the same VAE loader to VAE Decode. With a `prompt_pack` on `refs` and its own `prompt` empty, it uses the pack's prompt; if both
are filled, its own prompt wins and the reference map says so. `ref_image_size` `max` is the former `native`
(old values still run). The stacks show their labels on the panel; they have no `labels` output.

## Numbering

One counter per kind (`<Picture n>`, `<Video n>`, `<Audio n>`) runs across, in order: the Media Loader
(pictures; per video its paired soundtrack then the video; standalone audio), RefMod stacks (bundle order,
every copy), RefPack stacks (by kind, then group, copy, entry). The labels on every stack row already include
these offsets, through a Collector too.

## @-mentions

`@Picture 2`, `@Video 1`, `@Audio 1` — media; `@Mod:Hero` — every slot of the RefMod's first copy joined by a
space (`<Picture 3> <Audio 3>`); `@Mod:Hero.voice`, `@Mod:Hero.look`; `@Pack:Anna` — the pack's role alias
(`<Character 1>`); `@Pack:Anna.picture`; names with spaces as `@Pack:[My pack]`; `#2` picks the second of two
with one name; `@@` is a literal `@`. Hovering a blue mention shows the same preview card as the `@` list (AUD / VID when
there is no picture). Details: [docs/mention_syntax.md](docs/mention_syntax.md).

## Examples

`workflows/`: 01 media only · 02 media + two chained RefMod stacks · 03 RefPack roles (character, outfit,
location, motion; Auto outfit; weights 0.7 and 2.0) · 04 everything with Reference Prompt and Map · 05 a
prompt written by an LLM from `llm_context` (short system prompt: [docs/llm_instruction.md](docs/llm_instruction.md)). Full production briefs, updated for media, RefMods and RefPacks: [docs/prompts/](docs/prompts/) (`MiniMax H3 by Naxdy + RefMods.txt`, `MiniMax H3 Script Director + RefMod.txt`) · 06 Reference Prompt inside a subgraph · 07 H3 Image.

## Install

**1.0.0.** ComfyUI 0.46 or newer (native MiniMax H3) and Python 3.10+.

```bash
cd ComfyUI/custom_nodes
git clone https://github.com/neural-dreamer/ComfyUI-ND-H3-RefLoaders.git
```

Install the two Python packages into the same environment ComfyUI uses (`av` is only needed for video and audio):

```bash
pip install -r ComfyUI-ND-H3-RefLoaders/requirements.txt
```

Restart ComfyUI. The nodes are under **ND/H3 RefLoaders**.

If the GitHub account is not `neural-dreamer`, use that account's clone URL. The two links in `pyproject.toml`
should match it.

Media, RefMods and RefPacks are stored in `models/refmods`, `models/refpacks` and `input/nd_h3rl/`.

## For front-end authors

Each panel node exposes `node.ndApi` (state, subscribe, actions, windows in your popup host, theme via
`--ndk-*`): [docs/ndapi.md](docs/ndapi.md).

## Credits / Благодарности

ND H3 RefLoaders stands on the work of these projects. Huge thanks to their authors.

- **RefMods** — [ComfyUI-MiniMaxH3Mod](https://github.com/Luisacaotica/ComfyUI-MiniMaxH3Mod) by
  **Luisa (Luisacaotica)**, MIT.
  We use: the RefMod runtime and file format (including v5 bundles).
  Thank you for inventing RefMods and making reference-driven H3 so much more usable.
- **Fantastic MiniMax H3 Prompt Builder** —
  [ComfyUI-Fantastic-MiniMaxH3-PromptBuilder](https://github.com/Adudeguyman/ComfyUI-Fantastic-MiniMaxH3-PromptBuilder)
  by **Adudeguyman**, MIT.
  We use: the Media Loader, the clip editor (trim, crop, …), RefMod Stack / Library / Create / Edit and the
  Media + RefMods encoder. Our code base is the
  [neural-dreamer fork](https://github.com/neural-dreamer/ComfyUI-Fantastic-MiniMaxH3-PromptBuilder), which adds
  Image Fit and Padding Color.
  Thank you for the loaders and the editor this pack grew out of.
- **RefPacks** — [ComfyUI-RefPacks](https://github.com/BExplains/ComfyUI-RefPacks) and
  [ComfyUI-MiniMax-H3-RefPacks](https://github.com/BExplains/ComfyUI-MiniMax-H3-RefPacks) by
  **Bjørn Furuknap (BExplains)**, MIT.
  We use: the RefPack and scene format, roles and the H3 role compiler.
  Thank you for the original RefPacks design and the clean, well-documented code.

Full license texts: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); file-by-file origins:
[docs/ORIGINS.md](docs/ORIGINS.md).

## License

MIT, Copyright (c) 2026 Neural Dreamer. See [LICENSE](LICENSE).
