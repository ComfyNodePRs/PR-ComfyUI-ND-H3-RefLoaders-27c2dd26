# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""ND H3 Edit RefPack: remove, reorder, add pictures, replace a clip or a voice; save.

New in ND H3 (BExplains has no editor). Unchanged entries are written back
exactly as loaded, so a pack stays byte-identical where it was not edited.
Image fit defaults to the pack's `ndh3rl_fit`, else Keep (BExplains packs).
"""
import json
import os

from .. import CATEGORY
from ..common import fit as fitmod
from . import encode
from .create_node import (FRAME_POLICIES, parse_sources, pictures_from, clips_from, audios_from,
                          target_file, save_preview, preview_frame)
from .library import PACK_TYPE, pack_path
from .storage import save_pack, load_pack, read_fit, read_meta
from .meta import clean_meta
from .h3_core import validate_pack


def numbers(text, n, what):
    """'2,4' -> [1, 3] (0-based), checked against n entries."""
    out = []
    for part in str(text or "").replace(";", ",").split(","):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            a, b = part.split("-", 1)
            rng = range(int(a), int(b) + 1)
        else:
            rng = [int(part)]
        for k in rng:
            if not 1 <= k <= n:
                raise ValueError(f"{what}: entry {k} does not exist (the pack has {n}).")
            out.append(k - 1)
    return out


def resolve_fit(saved, fit_mode="as saved", pad_color=""):
    mode = fit_mode if fit_mode not in ("", "as saved", None) else (saved or {}).get("fit_mode") or fitmod.REFPACK_DEFAULT
    fitmod.check_mode(mode, "refpack")
    color = (pad_color or "").strip() or (saved or {}).get("pad_color") or fitmod.PAD_DEFAULT
    return mode, fitmod.check_pad_color(color)


def edit_entries(entries, remove="", order=""):
    n = len(entries)
    gone = set(numbers(remove, n, "remove"))
    keep = [i for i in range(n) if i not in gone]
    if str(order or "").strip():
        wanted = numbers(order, n, "order")
        if sorted(wanted) != sorted(keep):
            raise ValueError("'order' must list every kept entry once, by its original number.")
        keep = wanted
    return [entries[i] for i in keep]


def frame_of(entry):
    v = entry.get("vision")
    return (int(v.shape[2]), int(v.shape[1])) if v is not None and v.ndim == 4 else None


class NDH3RefPackEdit:
    CATEGORY = CATEGORY
    DESCRIPTION = ("Edit a saved RefPack: remove entries ('2,4'), reorder them ('3,1,2' by original "
                   "number), add pictures (Keep: in their own shape; otherwise fitted to the first entry's "
                   "frame), replace the clip or the voice. Saves to 'save_as' or over the same file.")
    OUTPUT_NODE = True
    RETURN_TYPES = (PACK_TYPE, "STRING")
    RETURN_NAMES = ("refpack", "saved")
    FUNCTION = "edit"

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "file": ("STRING", {"default": ""}),
                "remove": ("STRING", {"default": ""}),
                "order": ("STRING", {"default": ""}),
                "reference_megapixels": ("FLOAT", {"default": 0.3, "min": 0.05, "max": 4.0, "step": 0.05}),
                "fps": ("FLOAT", {"default": 24.0, "min": 1.0, "max": 240.0, "step": 0.5}),
                "frame_policy": (list(FRAME_POLICIES), {"default": "pad final frame"}),
                "fit_mode": (["as saved", *fitmod.REFPACK_MODES], {"default": "as saved",
                    "tooltip": "as saved: the pack's own fit (ndh3rl_fit), else Keep."}),
                "pad_color": ("STRING", {"default": "", "tooltip": "#RRGGBB for Pad; empty: as saved, else #FFFFFF."}),
                "save_as": ("STRING", {"default": ""}),
                "overwrite": ("BOOLEAN", {"default": False}),
            },
            "optional": {
                "images": ("IMAGE",), "frames": ("IMAGE",), "audio": ("AUDIO",),
                "vae": ("VAE",), "audio_vae": ("VAE",), "source": ("STRING", {"default": ""}),
                "write_preview": ("BOOLEAN", {"default": True}),
                "metadata": ("STRING", {"default": "", "tooltip": "JSON with ref_type, subject_name, appearance, "
                             "retained_attributes, voice_description, description; empty: keep the saved ones."}),
            },
        }

    def apply(self, pack, saved_fit, remove="", order="", reference_megapixels=0.3, fps=24.0,
              frame_policy="pad final frame", fit_mode="as saved", pad_color="", images=None, frames=None,
              audio=None, vae=None, audio_vae=None, source=""):
        mode, color = resolve_fit(saved_fit, fit_mode, pad_color)
        entries = edit_entries(pack["entries"], remove, order)
        kinds = {e["kind"] for e in pack["entries"]}
        items = parse_sources(source)
        new_pictures = pictures_from(items)
        if images is not None:
            new_pictures += [images[i:i + 1] for i in range(images.shape[0])]
        if new_pictures:
            if kinds != {"image"}:
                raise ValueError("Pictures can only be added to an image RefPack.")
            if vae is None:
                raise ValueError("Connect the H3 VAE to add pictures.")
            size = frame_of(entries[0]) if entries else None
            for p in new_pictures:
                if mode == "Keep" or size is None:
                    pixels = encode.resize_area(p, reference_megapixels, 2048)
                    size = size or (int(pixels.shape[2]), int(pixels.shape[1]))
                else:
                    pixels = fitmod._fit_canvas(p[..., :3], size[0], size[1], mode, color)
                entries.append(encode.make_entry("image", vae.encode(pixels), pixels))
        clips = clips_from(items) + ([(frames, float(fps))] if frames is not None else [])
        if clips:
            if kinds != {"video"}:
                raise ValueError("A clip can only replace the clip of a video RefPack.")
            if vae is None:
                raise ValueError("Connect the H3 video VAE to replace the clip.")
            at = next((i for i, e in enumerate(entries) if e["kind"] == "video"), None)
            size = frame_of(entries[at]) if at is not None else None
            size = None if mode == "Keep" else (size and [size[0], size[1]])
            new = encode.video_entry(vae, clips[0][0], clips[0][1], reference_megapixels, frame_policy,
                                     size, mode, color)
            if at is None:
                entries.append(new)
            else:
                entries[at] = new
        voices = audios_from([i for i in items if i.get("kind") == "audio"]) + ([audio] if audio is not None else [])
        if voices:
            if kinds != {"audio"}:
                raise ValueError("A voice can only replace the voice of an audio RefPack.")
            if audio_vae is None:
                raise ValueError("Connect the H3 audio VAE to replace the voice.")
            new = encode.audio_entry(audio_vae, voices[0])
            if entries:
                entries[0] = new
            else:
                entries.append(new)
        if not entries:
            raise ValueError("Nothing left in the RefPack: keep at least one entry.")
        out = dict(pack)
        out["entries"] = entries
        return validate_pack(out), {"fit_mode": mode, "pad_color": color}

    def edit(self, file, remove="", order="", reference_megapixels=0.3, fps=24.0, frame_policy="pad final frame",
             fit_mode="as saved", pad_color="", save_as="", overwrite=False, images=None, frames=None,
             audio=None, vae=None, audio_vae=None, source="", write_preview=True, metadata=""):
        src = pack_path(file)
        pack = load_pack(src)
        saved_fit = read_fit(src)
        meta = read_meta(src)
        if str(metadata or "").strip():
            try:
                meta = clean_meta({**meta, **json.loads(metadata)})
            except json.JSONDecodeError as exc:
                raise ValueError(f"metadata is not valid JSON: {exc}")
        result, fit = self.apply(pack, saved_fit, remove, order, reference_megapixels, fps, frame_policy,
                                 fit_mode, pad_color, images, frames, audio, vae, audio_vae, source)
        rel = target_file(os.path.splitext(os.path.basename(save_as))[0], os.path.dirname(save_as)) \
            if str(save_as or "").strip() else file
        same = os.path.abspath(pack_path(rel)) == os.path.abspath(src)
        if same and not overwrite:
            raise ValueError("Saving over the same RefPack: enable overwrite or give 'save_as'.")
        if not same:
            result["name"] = os.path.splitext(os.path.basename(rel))[0]
        path = pack_path(rel)
        has_pixels = any(e["kind"] in ("image", "video") for e in result["entries"])
        save_pack(result, path, overwrite=bool(overwrite) or same, fit=fit if has_pixels else None, meta=meta)
        if write_preview:
            frame = preview_frame(result)
            if frame is not None:
                save_preview(path, frame)
        print(f"[ND H3 Edit RefPack] saved {rel} ({len(result['entries'])} entries)")
        result["source_file"] = rel
        if meta:
            result["ndh3rl_meta"] = meta
        return {"ui": {"saved": [rel]}, "result": (result, rel)}


NODE_CLASS_MAPPINGS = {"NDH3RefPackEdit": NDH3RefPackEdit}
NODE_DISPLAY_NAME_MAPPINGS = {"NDH3RefPackEdit": "ND H3 Edit RefPack"}
