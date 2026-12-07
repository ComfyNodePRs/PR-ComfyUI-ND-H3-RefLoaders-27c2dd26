# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
# Portions adapted from Fantastic MiniMax H3 Prompt Builder (MIT, Copyright (c) 2026 Adudeguyman),
# neural-dreamer fork commit 1d6378c, refmod_nodes.py: MiniMaxH3FantasticRefModTextEncode.encode
# (media and RefMod items, voice captions, tokenization), and from ComfyUI-MiniMax-H3-RefPacks
# (MIT, Copyright (c) 2026 Bjørn Furuknap), nodes.py: BExplainsH3RefPackConditioning.compile
# (task and intent, latent, reference window, role compiler, image batches, diagnostics).
# Changes: one node for all three sources with shared numbering (media, RefMods, RefPacks);
# no masked-edit clip.
"""ND H3 Reference Encode: media, RefMods and RefPacks into H3 conditioning."""
import inspect
import time

import torch

from .. import CATEGORY
from ..common.diagnostics import log, profile_model, reference_stats
from ..refindex.render import reference_map, reference_json
from ..refmod.encode_items import STACK_PICTURES, _budget, media_refs, refmod_items
from ..refmod.runtime import check_bundle
from ..refpack.h3_core import (VERSION as PACKS_VERSION, assemble, is_raw_prompt, model_target, pack_items,
                               reference_window)
from .refs import (MEDIA_TYPE, MODS_TYPE, PACKS_TYPE, REFS_OR_PACK, counts_of, index_of, is_prompt_pack, is_refs,
                   labels_of, sources)

PROMPT_MODES = ("Auto", "Compile RefPacks", "Pass-through")
IMAGE_SIZES = ("match", "max")
#: Saved by 0.1.0-0.1.1 workflows; read as "max".
LEGACY_IMAGE_SIZES = {"native": "max"}


def decide_compile(prompt_mode, refpacks, prompt):
    """Auto compiles with the role compiler when there are RefPack groups and the
    prompt is not a raw H3 prompt; otherwise the prompt goes through as written."""
    if prompt_mode == "Pass-through" or not refpacks:
        return False
    if prompt_mode == "Compile RefPacks":
        return True
    return not is_raw_prompt(prompt)


def pack_captions(refpacks, p_items, offsets=None):
    """voice_description_at_label for RefPacks (0.1.1): an audio pack's saved Voice (and subject
    name) written after each of its <Audio N> labels, as RefMod voices get theirs."""
    from ..refpack.h3_core import reference_layout
    from ..refpack.meta import voice_caption
    out = {}
    for item, (gi, _ei, e, label) in zip(p_items, reference_layout(refpacks, offsets)):
        if e["kind"] != "audio":
            continue
        meta = ((refpacks["groups"][gi].get("ndh3rl") or {}).get("meta")) or {}
        caption = voice_caption(meta) if meta.get("voice_description") or meta.get("subject_name") else ""
        if caption:
            item["caption"] = caption
            out[("refpack", gi, label)] = caption
    return out


def gather(task, prompt, media=None, active=(), refpacks=None, *, vae=None, audio_vae=None, ref_image_size="match",
           width=768, height=448, length=124, reference_fps=24.0, stack_pictures="every 4th", stack_pictures_n=8,
           voice_description_at_label=False, native=True, prompt_mode="Auto", auto_outfit=True,
           allow_raw_prompt=False, media_fn=media_refs, mods_fn=refmod_items):
    """Items and blocks in encoder order (media, RefMods, RefPacks) and the prompt to tokenize.
    Returns dict(items, blocks, captions, compiled, report, compiled_packs)."""
    items, blocks, captions = [], [], {}
    if media is not None:
        size = "max" if LEGACY_IMAGE_SIZES.get(ref_image_size, ref_image_size) == "max" else "match"
        m_items, m_blocks = media_fn(media, vae, audio_vae, size, width, height, length)
        items += m_items
        blocks += m_blocks
    if active:
        r_items, r_blocks, captions = mods_fn(active, vae, reference_fps, stack_pictures, stack_pictures_n,
                                              voice_description_at_label, native)
        items += r_items
        blocks += r_blocks
    compiled, report, compiled_packs = prompt, "", False
    if refpacks:
        offsets = counts_of(items)
        if decide_compile(prompt_mode, refpacks, prompt):
            compiled, p_blocks, p_items, report = assemble(refpacks, prompt, task, auto_outfit,
                                                           allow_raw_prompt=allow_raw_prompt, offsets=offsets,
                                                           known_labels=labels_of(offsets))
            compiled_packs = not is_raw_prompt(prompt)
        else:
            _labels, p_blocks, p_items, _c = pack_items(refpacks, task, offsets)
        if voice_description_at_label and native:
            captions = dict(captions)
            captions.update(pack_captions(refpacks, p_items, offsets))
        items += p_items
        blocks += p_blocks
    if not compiled.strip():
        raise ValueError("Enter a prompt.")
    return {"items": items, "blocks": blocks, "captions": captions, "compiled": compiled, "report": report,
            "compiled_packs": compiled_packs}


def pick_prompt(prompt, refs, warnings):
    """The Encoder's own prompt, or, while that is empty, the prompt 'refs' carries (D11.11)."""
    own = prompt or ""
    carried = (refs or {}).get("prompt") if is_refs(refs) else None
    if not own.strip():
        return carried or own
    if carried and is_prompt_pack(refs) and carried.strip() != own.strip():
        warnings.append("Reference Encode has its own prompt: the prompt inside the prompt_pack is not used.")
    return own


def check_image_task(media, active, refpacks):
    if isinstance(media, dict) and any(v is not None for v in (media.get("videos") or []) + (media.get("audios") or [])
                                      + (media.get("video_audios") or [])):
        raise ValueError("H3 Image accepts pictures only: hide or remove the Media Loader's videos and audio.")
    if any(getattr(m, "kind", None) != "image" for m, _s in active):
        raise ValueError("H3 Image accepts picture RefMods only: turn off clip and voice RefMods.")


class NDH3RefEncode:
    CATEGORY = CATEGORY
    DESCRIPTION = (
        "Encode the prompt with every reference shown to H3's native encoder: Media Loader media first, then "
        "RefMods, then RefPacks, one <Picture n> / <Video n> / <Audio n> counter per kind across all three. "
        "With RefPacks the prompt is compiled by the role compiler (<Character 1> -> <Subject 1>, outfits, "
        "locations) unless prompt_mode says otherwise. Its conditioning already carries the references; "
        "'latent' is the empty latent for the sampler. The model output is the same model, or a clone that "
        "splits image batches (length 2-4) and, when asked, records sampler timing. Auto: length 1-4 = images, "
        "5+ = video. H3 does not use a negative prompt.")
    RETURN_TYPES = ("MODEL", "CONDITIONING", "LATENT", "STRING", "STRING")
    RETURN_NAMES = ("model", "positive", "latent", "reference_map", "reference_json")
    FUNCTION = "encode"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "model": ("MODEL",),
            "clip": ("CLIP",),
            "vae": ("VAE", {"tooltip": "H3 video (or image) VAE. Encodes media pictures and clips and shows "
                                       "RefMods to the encoder. Not passed through: connect this same VAE to VAE Decode."}),
            "prompt": ("STRING", {"multiline": True, "default": "", "dynamicPrompts": True,
                "tooltip": "Empty: the prompt carried by 'refs' (a Reference Prompt's prompt_pack)."}),
            "width": ("INT", {"default": 768, "min": 64, "max": 8192, "step": 16}),
            "height": ("INT", {"default": 448, "min": 64, "max": 8192, "step": 16}),
            "length": ("INT", {"default": 124, "min": 1, "max": 4096,
                "tooltip": "Auto: 1-4 independent images; 5+ video frames at 24 fps, rounded up to 17n+5."}),
            "generation_mode": (["Auto", "Image", "Video"], {"default": "Auto"}),
            "auto_outfit": ("BOOLEAN", {"default": True,
                "tooltip": "RefPacks: with one outfit and one wearer, add 'wearing the outfit in ...' when the prompt "
                           "does not mention it."}),
            "allow_raw_prompt": ("BOOLEAN", {"default": False,
                "tooltip": "Let a structured H3 prompt (section headers or JSON) through unchanged when compiling."}),
            "compress_motion": ("BOOLEAN", {"default": False,
                "tooltip": "Off: RefPack clips use the leading window, capped at the output length. On: the whole clip."}),
        }, "optional": {
            "refs": (REFS_OR_PACK, {"tooltip": "From Reference Collector, or a Reference Prompt's prompt_pack (its "
                                               "prompt is used while 'prompt' here is empty)."}),
            "media": (MEDIA_TYPE, {"tooltip": "Media Loader; overrides the media inside 'refs'."}),
            "mods": (MODS_TYPE, {"tooltip": "RefMod Stack; overrides the RefMods inside 'refs'."}),
            "refpacks": (PACKS_TYPE, {"tooltip": "RefPack Stack or scene; overrides the RefPacks inside 'refs'."}),
            "audio_vae": ("VAE", {"tooltip": "H3 audio VAE for media voices and soundtracks."}),
            "prompt_mode": (list(PROMPT_MODES), {"default": "Auto",
                "tooltip": "Auto: compile with the RefPack role compiler when there are RefPacks and the prompt is "
                           "not a raw H3 prompt. Pass-through: send the prompt as written."}),
            "ref_image_size": (list(IMAGE_SIZES), {"default": "match",
                "tooltip": "Media pictures: match = scaled down to the generation's area; max = up to a 2048 px "
                           "short edge. RefMods and RefPacks keep their saved size."}),
            "reference_fps": ("FLOAT", {"default": 24.0, "min": 1.0, "max": 120.0}),
            "stack_pictures": (list(STACK_PICTURES), {"default": "every 4th"}),
            "stack_pictures_n": ("INT", {"default": 8, "min": 1, "max": 1024}),
            "voice_description_at_label": ("BOOLEAN", {"default": False}),
            "max_total_tokens": ("INT", {"default": 0, "min": 0, "max": 2147483647,
                "tooltip": "Refuse RefMods over this many reference tokens. 0 = no limit."}),
            "log_performance": ("BOOLEAN", {"default": False}),
        }}

    @classmethod
    def VALIDATE_INPUTS(cls, ref_image_size="match"):
        # Taking ref_image_size here makes ComfyUI skip its own combo check, so prompts saved with the old
        # 'native' value still run (D11.10).
        if LEGACY_IMAGE_SIZES.get(ref_image_size, ref_image_size) not in IMAGE_SIZES:
            return f"ref_image_size must be one of {', '.join(IMAGE_SIZES)}."
        return True

    def encode(self, model, clip, vae, prompt, width, height, length, generation_mode="Auto",
               auto_outfit=True, allow_raw_prompt=False, compress_motion=False, refs=None, media=None, mods=None,
               refpacks=None, audio_vae=None, prompt_mode="Auto", ref_image_size="match", reference_fps=24.0,
               stack_pictures="every 4th", stack_pictures_n=8, voice_description_at_label=False,
               max_total_tokens=0, log_performance=False):
        started = time.perf_counter()
        from ..refpack.batching import enable_image_batches
        from ..refpack.encode import vae_target
        task = model_target(model)
        media, mods, refpacks, warnings = sources(refs, media, mods, refpacks)
        prompt = pick_prompt(prompt, refs, warnings)
        if width % 16 or height % 16:
            raise ValueError("H3 output width and height must be multiples of 16 (at least 64).")
        if generation_mode not in ("Auto", "Image", "Video"):
            raise ValueError("Generation mode must be Auto, Image or Video.")
        intent = "h3_image" if generation_mode == "Image" or (generation_mode == "Auto" and length <= 4) else "h3_video"
        if intent == "h3_video" and vae_target(vae) == "h3_image":
            raise ValueError("Video output requires an H3 Video VAE. Connect a video decoder or select Image mode.")
        for group in (refpacks or {}).get("groups", []):
            family = group.get("target", group.get("source_target", "h3"))
            if family not in ("h3", "h3_image", "h3_video"):
                raise ValueError(f"Pack '{group['name']}' is for {family}. Re-encode it using an H3 VAE.")
        active = [(m, s) for m, s in check_bundle(mods, "ND H3 Reference Encode") if s > 0] if mods is not None else []
        _budget(active, max_total_tokens)
        if task == "h3_image":
            check_image_task(media, active, refpacks)

        fallback = ""
        if intent == "h3_video":
            if task == "h3_image":
                raise ValueError("The H3 Image model cannot generate video. Select Image mode (or Auto with length "
                                 "1-4), or connect an H3 video model.")
            from comfy_extras.nodes_minimax_h3 import _empty_av_latent
            latent, actual_length = _empty_av_latent(width, height, length)
            if refpacks:
                refpacks = reference_window(refpacks, actual_length, compress_motion)
            batch_size = 1
        else:
            batch_size = length if length <= 4 else 1
            actual_length = 1
            if length > 4:
                fallback = f"Image mode selected: length {length} exceeds the 4-image limit; generating one image."
                log(fallback)
            if task == "h3_video":
                from comfy_extras.nodes_minimax_h3 import _av_latent
                latent = _av_latent(width, height, 1, 2, batch_size)
            else:
                import comfy.model_management
                latent = {"samples": torch.zeros([batch_size, 24, 1, height // 16, width // 16],
                                                 device=comfy.model_management.intermediate_device())}

        native = True
        try:
            from comfy.text_encoders.minimax import MiniMaxH3Tokenizer
            native = isinstance(clip.tokenizer, MiniMaxH3Tokenizer)
        except Exception:
            pass
        if not native and "minimax_ref_items" not in inspect.signature(clip.tokenize).parameters:
            raise ValueError("Connect an H3 CLIP (CLIPLoader type minimax).")

        g = gather(task, prompt, media, active, refpacks, vae=vae, audio_vae=audio_vae, ref_image_size=ref_image_size,
                   width=width, height=height, length=actual_length if intent == "h3_video" else max(5, length),
                   reference_fps=reference_fps, stack_pictures=stack_pictures, stack_pictures_n=stack_pictures_n,
                   voice_description_at_label=voice_description_at_label, native=native, prompt_mode=prompt_mode,
                   auto_outfit=auto_outfit, allow_raw_prompt=allow_raw_prompt)
        items, blocks, compiled = g["items"], g["blocks"], g["compiled"]
        if blocks:
            import comfy.model_management as mm
            mm.soft_empty_cache()

        if task == "h3_video":
            if g["captions"]:
                from ..refmod.encode_items import build_entries
                tokens = build_entries(clip.tokenizer, compiled, items)
            else:
                tokens = clip.tokenize(compiled, minimax_ref_items=items)
        else:
            tokens = clip.tokenize(compiled, images=[i["data"] for i in items], picture_label="Picture %d: ")
        positive = clip.encode_from_tokens_scheduled(tokens)
        if not positive or any("minimax_token_tags" not in c[1] for c in positive):
            raise ValueError("CLIP did not produce native H3 token tags. Load the H3 Qwen3-VL encoder with "
                             "CLIPLoader type minimax.")

        index = index_of(media, mods, refpacks, task)
        extra = []
        if g["report"]:
            extra += ["", "ROLES", g["report"]]
        if refpacks and intent == "h3_video":
            extra.append("Reference policy: " + ("Compress Motion — complete source clips" if compress_motion
                                                  else "native leading window, capped at output length"))
        duration = f" ({actual_length / 24.0:.3f} s at 24 fps)" if intent == "h3_video" else ""
        extra += ["", f"Generation mode: {generation_mode} · model: {task} · output: {intent} · batch {batch_size} · "
                      f"frames {actual_length}{duration} · canvas {width}x{height}",
                  "Prompt: " + ("compiled by the RefPack role compiler" if g["compiled_packs"] else "as written")]
        if fallback:
            extra.append(fallback)
        text_map = reference_map(index, warnings, prompt=compiled, extra=extra)
        text_json = reference_json(index, warnings=warnings, prompt=compiled)

        out = []
        for emb, meta in positive:
            d = dict(meta)
            if blocks:
                d["minimax_refs"] = list(d.get("minimax_refs", [])) + blocks
            if refpacks:
                d["bexplains_refpacks"] = {"version": PACKS_VERSION, "reference_map": g["report"], "prompt": compiled}
            d["ndh3rl"] = {"version": 1, "counts": index["counts"]}
            out.append([emb, d])
        if log_performance:
            if len(blocks) == len(items):
                for line in reference_stats(blocks, items, latent, out[0][0].shape[1]):
                    log(line)
            log(f"Reference Encode total: {time.perf_counter() - started:.3f}s")
            model = profile_model(model)
        if intent == "h3_image" and batch_size > 1:
            model = enable_image_batches(model)
        return model, out, latent, text_map, text_json


NODE_CLASS_MAPPINGS = {"NDH3RefEncode": NDH3RefEncode}
NODE_DISPLAY_NAME_MAPPINGS = {"NDH3RefEncode": "ND H3 Reference Encode"}
