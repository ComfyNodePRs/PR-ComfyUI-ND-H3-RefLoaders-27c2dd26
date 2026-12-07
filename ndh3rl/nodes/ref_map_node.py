# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
# Portions adapted from ComfyUI-MiniMax-H3-RefPacks (MIT, Copyright (c) 2026 Bjørn Furuknap), nodes.py:
# BExplainsInspectRefPacks (compiled prompt preview, media outputs). Changes: covers media and RefMods
# too, one numbering for all three, JSON and LLM context outputs.
"""ND H3 Reference Map: what every tag refers to, without loading a model."""
from .. import CATEGORY
from ..refindex.llm import llm_context
from ..refindex.render import reference_json, reference_map
from ..refmod.runtime import check_bundle
from ..refpack.h3_core import assemble, is_raw_prompt
from .refs import MEDIA_TYPE, MODS_TYPE, PACKS_TYPE, REFS_OR_PACK, REFS_TYPE, index_of, make_refs, sources
from ..refindex.numbering import offsets_before


def compile_preview(index, refpacks, prompt, task, auto_outfit=True, allow_raw_prompt=False):
    """(compiled, error): the prompt the encoder would tokenize, as far as text goes."""
    if not prompt.strip():
        return "", ""
    if not refpacks or is_raw_prompt(prompt) and not allow_raw_prompt:
        return prompt, ""
    offsets = offsets_before(index, "refpacks")
    known = [e["label"] for e in index["entries"] if e["source"] != "refpack"]
    try:
        return assemble(refpacks, prompt, task, auto_outfit, allow_raw_prompt=allow_raw_prompt, offsets=offsets,
                        known_labels=known)[0], ""
    except ValueError as error:
        return "", str(error)


def collect_previews(media, mods, refpacks, vae=None, audio_vae=None):
    """Images and audio of every reference (list outputs, shapes kept)."""
    images, audio = [], []
    if isinstance(media, dict):
        images += [p for p in media.get("pictures") or [] if p is not None]
        images += [v for v in media.get("videos") or [] if v is not None]
        audio += [a for a in media.get("video_audios") or [] if a is not None]
        audio += [a for a in media.get("audios") or [] if a is not None]
    if mods is not None and vae is not None:
        from ..refmod.encode_items import encoder_view
        seen = set()
        for mod, strength in check_bundle(mods, "ND H3 Reference Map"):
            if strength <= 0 or id(mod) in seen or getattr(mod, "kind", None) == "audio":
                continue
            seen.add(id(mod))
            images.append(encoder_view(mod, vae, 24.0)[0])
    if refpacks:
        from ..refpack.media import extract_media
        imgs, auds, _notes = extract_media(refpacks, audio_vae, None)
        images += imgs
        audio += auds
    return images, audio


class NDH3ReferenceMap:
    CATEGORY = CATEGORY
    OUTPUT_NODE = True
    DESCRIPTION = ("Show which <Picture n> / <Video n> / <Audio n> each reference gets, with RefPack roles and the "
                   "compiled prompt preview. Loads no model: queue only this node to inspect. 'llm_context' "
                   "describes the references for a language model writing the prompt.")
    RETURN_TYPES = ("STRING", "STRING", "STRING", "STRING", "IMAGE", "AUDIO", REFS_TYPE)
    RETURN_NAMES = ("reference_map", "reference_json", "llm_context", "compiled_prompt", "images", "audio", "refs")
    OUTPUT_IS_LIST = (False, False, False, False, True, True, False)
    FUNCTION = "inspect"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {}, "optional": {
            "refs": (REFS_OR_PACK, {"tooltip": "From Reference Collector or a Reference Prompt's prompt_pack."}),
            "media": (MEDIA_TYPE,),
            "mods": (MODS_TYPE,),
            "refpacks": (PACKS_TYPE,),
            "prompt": ("STRING", {"forceInput": True, "tooltip": "Optional prompt for the compiled preview."}),
            "prompt_format": (["H3 Video", "H3 Image"], {"default": "H3 Video"}),
            "auto_outfit": ("BOOLEAN", {"default": True}),
            "allow_raw_prompt": ("BOOLEAN", {"default": False}),
            "previews": ("BOOLEAN", {"default": False,
                "tooltip": "Fill the images and audio outputs (RefMod pictures need the VAE, RefPack audio the audio VAE)."}),
            "vae": ("VAE",),
            "audio_vae": ("VAE",),
            "llm_style": (["compact", "detailed"], {"default": "detailed",
                "tooltip": "detailed: also each RefMod's and RefPack's saved metadata (subject name, appearance, voice...)."}),
        }}

    def inspect(self, refs=None, media=None, mods=None, refpacks=None, prompt=None, prompt_format="H3 Video",
                auto_outfit=True, allow_raw_prompt=False, previews=False, vae=None, audio_vae=None,
                llm_style="compact"):
        task = "h3_image" if prompt_format == "H3 Image" else "h3_video"
        if prompt is None and refs is not None:
            prompt = refs.get("prompt") or ""
        prompt = prompt or ""
        media, mods, refpacks, warnings = sources(refs, media, mods, refpacks)
        index = index_of(media, mods, refpacks, task)
        compiled, error = compile_preview(index, refpacks, prompt, task, auto_outfit, allow_raw_prompt)
        extra = ["", f"PROMPT PREVIEW ERROR: {error}"] if error else []
        text = reference_map(index, warnings, prompt=compiled or None, extra=extra)
        data = reference_json(index, warnings=warnings, prompt=compiled or None)
        context = llm_context(index, llm_style)
        images, audio = collect_previews(media, mods, refpacks, vae, audio_vae) if previews else ([], [])
        bundle = make_refs(media, mods, refpacks, task, prompt or None)
        return {"ui": {"text": [text]},
                "result": (text, data, context, compiled, images, audio, bundle)}


NODE_CLASS_MAPPINGS = {"NDH3ReferenceMap": NDH3ReferenceMap}
NODE_DISPLAY_NAME_MAPPINGS = {"NDH3ReferenceMap": "ND H3 Reference Map"}
