# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
# Portions adapted from ComfyUI-MiniMax-H3-RefPacks (MIT, Copyright (c) 2026 Bjørn Furuknap),
# commit 96e5822, nodes.py: _vae_target(), _pack(), _resize_area(), _entry() and the bodies of
# Encode H3 Image / Video / Audio Refpack. Changes: plain functions used by ND H3 Create/Edit
# RefPack; Image Fit (Keep/Crop/Pad/Stretch) and Padding Color for pictures.
"""Encode pictures, clips and audio into BExplains-format RefPacks."""
import math

import torch

from .h3_core import FORMAT, VERSION, validate_latent, validate_audio_latent, validate_pack
from ..common import fit as fitmod


def _target(value):
    return {"H3 Video": "h3_video", "H3 Image": "h3_image"}[value]


def vae_target(vae, legacy_target=None):
    names = {cls.__name__ for cls in type(getattr(vae, "first_stage_model", None)).__mro__}
    if names & {"PH3ImageVAE", "MiniMaxH3ImageVAE"}:
        return "h3_image"
    if "MiniMaxH3VideoVAE" in names:
        return ("h3_image" if getattr(vae.first_stage_model, "still_frame", None) is not None
                or getattr(vae, "not_video", False) else "h3_video")
    if legacy_target is not None:
        return _target(legacy_target)
    raise ValueError("Cannot identify this VAE as MiniMax H3. Connect the native H3 Image or Video VAE.")


def make_pack(name, target, entries, vae=None):
    encoder = getattr(vae, "first_stage_model", None)
    shared_image = all(e["kind"] == "image" for e in entries)
    return validate_pack({"format": FORMAT, "version": VERSION, "name": name,
                          "target": "h3" if shared_image else target, "source_target": target,
                          "encoder_class": (type(encoder).__module__ + "." + type(encoder).__name__)
                          if encoder is not None else "unspecified",
                          "entries": entries})


def area_size(w, h, megapixels, short_edge=None):
    """The original RefPacks sizing: down to `megapixels`, sides multiples of 32."""
    scale = min(1.0, math.sqrt(megapixels * 1_000_000 / (w * h)))
    if short_edge is not None:
        scale = min(scale, short_edge / min(w, h))
    return [max(32, round(side * scale / 32) * 32) for side in (w, h)]


def resize_area(frames, megapixels, short_edge=None):
    from ..common.h3_native import resize
    h, w = frames.shape[1:3]
    tw, th = area_size(w, h, megapixels, short_edge)
    return resize(frames[..., :3], tw, th, "disabled")


def make_entry(kind, latent, vision, timestamps=None, **details):
    return {"kind": kind, "latent": validate_latent(latent, kind).detach().cpu().contiguous(),
            "vision": vision[..., :3].detach().cpu().float().contiguous(),
            **({"timestamps": list(timestamps)} if timestamps is not None else {}), **details}


def fit_pictures(pictures, megapixels=0.3, fit_mode="Keep", pad_color="#FFFFFF", short_edge=2048):
    """Each picture (a list of [1,H,W,C] tensors) sized for the pack.

    Keep: each on its own, exactly as BExplains does. Crop/Pad/Stretch: the
    first picture sets the frame (its BExplains size), the others take it the
    way RefMods do."""
    fitmod.check_mode(fit_mode, "refpack")
    pad_color = fitmod.check_pad_color(pad_color)
    if not pictures:
        return []
    if fit_mode == "Keep" or len(pictures) < 2:
        return [resize_area(p, megapixels, short_edge) for p in pictures]
    h0, w0 = pictures[0].shape[1:3]
    tw, th = area_size(w0, h0, megapixels, short_edge)
    out = [resize_area(pictures[0], megapixels, short_edge)]
    for p in pictures[1:]:
        out.append(fitmod._fit_canvas(p[..., :3], tw, th, fit_mode, pad_color))
    return out


def encode_pictures(vae, pictures, name, megapixels=0.3, fit_mode="Keep", pad_color="#FFFFFF"):
    """Pictures -> one image RefPack, one entry per picture."""
    task = vae_target(vae)
    if task == "h3_image" and fit_mode == "Keep":
        from comfy_extras.nodes_minimax_h3 import _image_refs, _size_short_edge
        refs = {f"image_{i + 1}": p for i, p in enumerate(pictures)}
        _, visions, blocks = _image_refs(refs, vae, lambda w, h: _size_short_edge(w, h, 1024, 1024),
                                         lambda w, h: _size_short_edge(w, h, 1024, 2048))
        entries = [make_entry("image", b["latent"], v) for b, v in zip(blocks, visions)]
    else:
        entries = []
        for pixels in fit_pictures(pictures, megapixels, fit_mode, pad_color):
            entries.append(make_entry("image", vae.encode(pixels), pixels))
    return make_pack(name, task, entries, vae)


def align_video(frames, fps, frame_policy="pad final frame"):
    """Resample to 24 fps and align to 17n+5 frames (BExplains)."""
    if frames.shape[0] < 2:
        raise ValueError("Provide decoded video frames, not a single still image.")
    n = max(5, round(frames.shape[0] * 24.0 / fps))
    indices = (torch.arange(n, device=frames.device) * fps / 24.0).floor().long().clamp(max=frames.shape[0] - 1)
    frames = frames[indices]
    original = n
    if frame_policy == "pad final frame":
        while n % 17 != 5:
            n += 1
        if n > frames.shape[0]:
            frames = torch.cat([frames, frames[-1:].expand(n - frames.shape[0], -1, -1, -1)], dim=0)
    else:
        while n % 17 != 5:
            n -= 1
        frames = frames[:n]
    return frames, n, original


def video_entry(vae, frames, fps, megapixels=0.3, frame_policy="pad final frame", size=None,
                fit_mode="Keep", pad_color="#FFFFFF"):
    frames, n, original = align_video(frames, fps, frame_policy)
    if size is not None and fit_mode != "Keep":
        pixels = fitmod._fit_canvas(frames[..., :3], size[0], size[1], fit_mode, pad_color)
    else:
        pixels = resize_area(frames, megapixels)
    indices = list(range(0, n, 12))
    return make_entry("video", vae.encode(pixels), pixels[indices], [i / 24.0 for i in indices],
                      frame_count=n, fps=24.0, original_resampled_frames=original, frame_policy=frame_policy)


def encode_videos(vae, clips, name, megapixels=0.3, frame_policy="pad final frame",
                  fit_mode="Keep", pad_color="#FFFFFF"):
    """Clips ([(frames, fps)]) -> one video RefPack. With a fit mode other
    than Keep the first clip sets every clip's frame."""
    fitmod.check_mode(fit_mode, "refpack")
    pad_color = fitmod.check_pad_color(pad_color)
    size = None
    if clips and fit_mode != "Keep" and len(clips) > 1:
        h0, w0 = clips[0][0].shape[1:3]
        size = area_size(w0, h0, megapixels)
    entries = [video_entry(vae, f, fps, megapixels, frame_policy, size if i else None, fit_mode, pad_color)
               for i, (f, fps) in enumerate(clips)]
    return make_pack(name, "h3_video", entries, vae)


def audio_entry(audio_vae, audio):
    waveform = audio.get("waveform")
    sr = audio.get("sample_rate")
    if not isinstance(waveform, torch.Tensor) or waveform.ndim != 3 or waveform.shape[0] != 1 or min(waveform.shape[1:]) < 1:
        raise ValueError("Provide one audio clip as waveform [1,channels,samples].")
    if (not waveform.is_floating_point() or not torch.isfinite(waveform).all()
            or not isinstance(sr, (int, float)) or sr <= 0 or not math.isfinite(sr)):
        raise ValueError("Audio needs a positive sample rate and finite floating-point samples.")
    from ..common.h3_native import encode_ref_audio
    from ..common.audio_rate import to_rate, vae_rate
    # R3-1: our resampler, once; the native encoder then sees the VAE's rate and leaves it alone.
    z, length = encode_ref_audio(audio_vae, to_rate(audio, vae_rate(audio_vae)))
    z = validate_audio_latent(z).detach().cpu().contiguous()
    return {"kind": "audio", "audio_latent": z, "ref_audio_t": int(length),
            "duration_seconds": waveform.shape[-1] / sr,
            "source_sample_rate": int(audio.get("source_sample_rate") or sr),
            "vae_sample_rate": getattr(audio_vae, "audio_sample_rate", 32000)}


def encode_audios(audio_vae, audios, name):
    return make_pack(name, "h3_video", [audio_entry(audio_vae, a) for a in audios], audio_vae)
