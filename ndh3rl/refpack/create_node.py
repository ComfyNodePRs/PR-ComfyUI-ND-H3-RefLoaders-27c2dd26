# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
# Portions adapted from ComfyUI-MiniMax-H3-RefPacks (MIT, BExplains): the Encode H3 Image / Video / Audio
# RefPack nodes and Import H3 RefMod, folded into one node. Changes: Image Fit / Padding Color
# (Keep by default, as BExplains); Media Loader items as sources; saving under models/refpacks with the
# fit recorded in `ndh3rl_fit`; a preview image beside the pack.
"""ND H3 Create RefPack: pictures, clips, voices or an existing RefMod into a saved RefPack."""
import json
import os

import torch
from safetensors import safe_open

from .. import CATEGORY
from ..common import fit as fitmod
from ..common.log import log
from . import encode
from .h3_core import validate_latent
from .library import PACK_TYPE, pack_path
from .meta import clean_meta
from .set_core import ROLES
from .storage import save_pack

KINDS = ("image", "video", "audio", "import refmod")
FRAME_POLICIES = ("pad final frame", "trim tail")


def safe_name(name):
    name = "".join(c if c.isalnum() or c in "._- ()+" else "_" for c in str(name or "").strip()).strip("._ ")
    if not name:
        raise ValueError("Give the RefPack a name.")
    return name[:120]


def target_file(name, subfolder=""):
    sub = "/".join(p for p in str(subfolder or "").replace("\\", "/").split("/") if p not in ("", ".", ".."))
    rel = (sub + "/" if sub else "") + safe_name(name)
    if not rel.endswith(".safetensors"):
        rel += ".safetensors"
    return rel


def save_preview(path, frame, max_edge=512):
    """`<pack>.png` beside the pack: the first entry's first frame."""
    try:
        import numpy as np
        from PIL import Image
        arr = (frame[..., :3].clamp(0, 1).cpu().numpy() * 255).round().astype(np.uint8)
        img = Image.fromarray(arr)
        img.thumbnail((max_edge, max_edge))
        img.save(os.path.splitext(str(path))[0] + ".png")
    except Exception as exc:  # pragma: no cover - a preview never fails the save
        log(f"preview not written: {exc}")


def waveform_frame(audio, w=512, h=256):
    """A picture of a voice for audio packs: the waveform drawn in the ND blue on dark grey."""
    try:
        wave = audio["waveform"]
        x = wave.reshape(-1, wave.shape[-1]).float().abs().mean(0) if wave.ndim > 1 else wave.float().abs()
        n = int(x.shape[0])
        if n == 0:
            return None
        cols = torch.zeros(w)
        for i in range(w):
            seg = x[i * n // w:max(i * n // w + 1, (i + 1) * n // w)]
            cols[i] = seg.max() if seg.numel() else 0
        cols = cols / max(float(cols.max()), 1e-6)
        img = torch.empty(h, w, 3)
        img[:] = torch.tensor([0x22, 0x22, 0x22]) / 255.0
        ys = torch.arange(h).float().unsqueeze(1)
        half = (cols * (h * 0.42)).unsqueeze(0)
        mask = (ys - h / 2).abs() <= half.clamp(min=1)
        img[mask] = torch.tensor([0x2f, 0x7d, 0xe1]) / 255.0
        return img
    except Exception as exc:  # pragma: no cover
        log(f"waveform preview not drawn: {exc}")
        return None


def preview_frame(pack):
    for e in pack["entries"]:
        v = e.get("vision")
        if isinstance(v, torch.Tensor) and v.ndim == 4 and v.shape[0]:
            return v[0]
    return None


def parse_sources(source):
    from ..refmod.create_node import parse_sources as _parse
    return _parse(source)


def pictures_from(items):
    from ..refmod.create_node import load_look
    out = []
    for it in items:
        if it.get("kind") == "picture":
            out.append(load_look(it)[0])
    return out


def clips_from(items):
    from ..refmod.create_node import load_look
    return [(load_look(it)[0], 24.0) for it in items if it.get("kind") == "video"]


def audios_from(items):
    from ..refmod.create_node import load_voice
    out = []
    for it in items:
        v = load_voice(it)
        if v is not None:
            out.append(v)
    return out


def import_refmod(file, vae, name, original=None):
    """A full-encode RefMod (image or video) as a RefPack, as BExplains Import H3 RefMod does;
    an image RefMod with several stacked pictures becomes one entry per picture."""
    from ..refmod.library import resolve_file
    path = resolve_file(file, (".safetensors",))
    if not path:
        raise FileNotFoundError(f"RefMod '{file}' was not found under models/refmods.")
    with safe_open(path, framework="pt", device="cpu") as f:
        raw = (f.metadata() or {}).get("refmod_meta")
        if raw is None:
            raise ValueError("Expected a standalone H3 RefMod with refmod_meta.")
        info = json.loads(raw)
        if info.get("mode") not in ("encode", "full") or info.get("kind") not in ("image", "video"):
            raise ValueError("Only full-encode image/video RefMods can be imported. "
                             "Recreate compressed RefMods and voices from the original media.")
        z = f.get_tensor("latent").clone()
    entries = []
    if info["kind"] == "image":
        for i in range(z.shape[2]):
            zi = validate_latent(z[:, :, i:i + 1], "image")
            pixels = original[i:i + 1] if original is not None and original.shape[0] > i else None
            if pixels is None:
                pixels = vae.decode(zi)
                if pixels.ndim == 5:
                    pixels = pixels.reshape(-1, *pixels.shape[-3:])
                pixels = pixels[:1]
            entries.append(encode.make_entry("image", zi, pixels))
    else:
        zv = validate_latent(z, "video")
        pixels = original if original is not None else vae.decode(zv)
        if pixels.ndim == 5:
            pixels = pixels.reshape(-1, *pixels.shape[-3:])
        n = pixels.shape[0]
        ix = list(range(0, n, 12))
        entries.append(encode.make_entry("video", zv, pixels[ix], [i / 24.0 for i in ix], frame_count=n, fps=24.0))
    pack = encode.make_pack(name, "h3" if info["kind"] == "image" else "h3_video", entries, vae)
    pack["refmod_metadata"] = info
    pack["vision_source"] = "original pixels" if original is not None else "VAE reconstruction (approximate)"
    return pack


def check_type(ref_type, kind):
    """A saved type must suit the pack's media (the same rule the stack applies to roles)."""
    from .stack_node import ROLES_FOR
    if ref_type and kind in ROLES_FOR and ref_type not in ROLES_FOR[kind]:
        raise ValueError(f"Reference type {ref_type!r} does not take {kind} references "
                         f"(pick one of {', '.join(ROLES_FOR[kind])}).")


class NDH3RefPackCreate:
    CATEGORY = CATEGORY
    DESCRIPTION = (
        "Encode pictures, clips or voices (or import a full-encode RefMod) into one RefPack and save it "
        "under models/refpacks. Image fit: Keep keeps every picture's own shape (BExplains); Crop, Pad and "
        "Stretch fit the others to the first one's frame. 'source' is written by the RefPack library.")
    OUTPUT_NODE = True
    RETURN_TYPES = (PACK_TYPE, "STRING")
    RETURN_NAMES = ("refpack", "saved")
    FUNCTION = "create"

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "kind": (list(KINDS), {"default": "image"}),
                "name": ("STRING", {"default": ""}),
                "subfolder": ("STRING", {"default": ""}),
                "overwrite": ("BOOLEAN", {"default": False}),
                "reference_megapixels": ("FLOAT", {"default": 0.3, "min": 0.05, "max": 4.0, "step": 0.05}),
                "fps": ("FLOAT", {"default": 24.0, "min": 1.0, "max": 240.0, "step": 0.5,
                                  "tooltip": "Frame rate of frames wired to 'frames'. Library sources are decoded at 24."}),
                "frame_policy": (list(FRAME_POLICIES), {"default": "pad final frame"}),
                "fit_mode": (list(fitmod.REFPACK_MODES), {"default": fitmod.REFPACK_DEFAULT,
                    "tooltip": "Keep: each picture keeps its shape (BExplains). Crop / Pad / Stretch: fit the "
                               "others to the first picture's frame."}),
                "pad_color": ("STRING", {"default": fitmod.PAD_DEFAULT, "tooltip": "Padding Color for Pad, #RRGGBB."}),
                "write_preview": ("BOOLEAN", {"default": True}),
                "source": ("STRING", {"default": "", "multiline": False}),
            },
            "optional": {
                "images": ("IMAGE",), "frames": ("IMAGE",), "audio": ("AUDIO",),
                "vae": ("VAE",), "audio_vae": ("VAE",),
                "refmod_file": ("STRING", {"default": ""}),
                "ref_type": (["auto"] + list(ROLES), {"default": "auto",
                    "tooltip": "The role the RefPack Stack picks when this pack is added (still changeable "
                               "there). auto: the kind's default role."}),
                "subject_name": ("STRING", {"default": ""}),
                "appearance": ("STRING", {"default": "", "multiline": True}),
                "retained_attributes": ("STRING", {"default": "", "multiline": True}),
                "voice_description": ("STRING", {"default": "", "multiline": True}),
                "description": ("STRING", {"default": "", "multiline": True}),
            },
        }

    @classmethod
    def VALIDATE_INPUTS(cls, fit_mode="Keep", pad_color="#FFFFFF", ref_type="auto"):
        try:
            fitmod.check_mode(fit_mode, "refpack")
            fitmod.check_pad_color(pad_color)
            clean_meta({"ref_type": ref_type})
        except ValueError as exc:
            return str(exc)
        return True

    def build(self, kind, name, reference_megapixels=0.3, fps=24.0, frame_policy="pad final frame",
              fit_mode="Keep", pad_color="#FFFFFF", source="", images=None, frames=None, audio=None,
              vae=None, audio_vae=None, refmod_file=""):
        fit_mode = fitmod.check_mode(fit_mode, "refpack") or fit_mode
        pad_color = fitmod.check_pad_color(pad_color)
        items = parse_sources(source)
        if kind == "image":
            pictures = pictures_from(items)
            if images is not None:
                pictures += [images[i:i + 1] for i in range(images.shape[0])]
            if not pictures:
                raise ValueError("Add pictures (library sources or the images input).")
            if vae is None:
                raise ValueError("Connect the H3 VAE.")
            return encode.encode_pictures(vae, pictures, name, reference_megapixels, fit_mode, pad_color)
        if kind == "video":
            clips = clips_from(items)
            if frames is not None:
                clips.append((frames, float(fps)))
            if not clips:
                raise ValueError("Add a clip (library sources or the frames input).")
            if vae is None:
                raise ValueError("Connect the H3 video VAE.")
            return encode.encode_videos(vae, clips, name, reference_megapixels, frame_policy, fit_mode, pad_color)
        if kind == "audio":
            audios = audios_from(items)
            if audio is not None:
                audios.append(audio)
            if not audios:
                raise ValueError("Add a voice (library sources or the audio input).")
            if audio_vae is None:
                raise ValueError("Connect the H3 audio VAE.")
            return encode.encode_audios(audio_vae, audios, name)
        if kind == "import refmod":
            if not refmod_file:
                raise ValueError("Pick the RefMod to import.")
            if vae is None:
                raise ValueError("Connect the H3 VAE (used to rebuild the pictures the RefPack keeps).")
            return import_refmod(refmod_file, vae, name, images if images is not None else frames)
        raise ValueError(f"Unknown kind {kind!r}.")

    def create(self, kind, name, subfolder="", overwrite=False, reference_megapixels=0.3, fps=24.0,
               frame_policy="pad final frame", fit_mode="Keep", pad_color="#FFFFFF", write_preview=True,
               source="", images=None, frames=None, audio=None, vae=None, audio_vae=None, refmod_file="",
               ref_type="auto", subject_name="", appearance="", retained_attributes="", voice_description="",
               description=""):
        rel = target_file(name, subfolder)
        meta = clean_meta({"ref_type": ref_type, "subject_name": subject_name, "appearance": appearance,
                           "retained_attributes": retained_attributes, "voice_description": voice_description,
                           "description": description})
        check_type(meta.get("ref_type"), "audio" if kind == "audio" else "video" if kind == "video" else "image"
                   if kind == "image" else None)
        display = os.path.splitext(os.path.basename(rel))[0]
        pack = self.build(kind, display, reference_megapixels, fps, frame_policy, fit_mode, pad_color, source,
                          images, frames, audio, vae, audio_vae, refmod_file)
        path = pack_path(rel)
        fit = {"fit_mode": fit_mode, "pad_color": fitmod.check_pad_color(pad_color)} if kind in ("image", "video") else None
        if kind == "import refmod":
            check_type(meta.get("ref_type"), next(iter({e["kind"] for e in pack["entries"]})))
        save_pack(pack, path, overwrite=bool(overwrite), fit=fit, meta=meta)
        if write_preview:
            frame = preview_frame(pack)
            if frame is None and kind == "audio":
                voices = audios_from(parse_sources(source)) + ([audio] if audio is not None else [])
                frame = waveform_frame(voices[0]) if voices else None
            if frame is not None:
                save_preview(path, frame)
        print(f"[ND H3 Create RefPack] saved {rel} ({len(pack['entries'])} entries, {kind}"
              + (f", fit {fit_mode}" if fit else "") + ")")
        pack["source_file"] = rel
        if fit:
            pack["ndh3rl_fit"] = fit
        if meta:
            pack["ndh3rl_meta"] = meta
        return {"ui": {"saved": [rel]}, "result": (pack, rel)}


NODE_CLASS_MAPPINGS = {"NDH3RefPackCreate": NDH3RefPackCreate}
NODE_DISPLAY_NAME_MAPPINGS = {"NDH3RefPackCreate": "ND H3 Create RefPack"}
