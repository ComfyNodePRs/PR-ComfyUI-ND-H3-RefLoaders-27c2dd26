# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
# Portions adapted from Fantastic MiniMax H3 Prompt Builder (MIT, Copyright (c) 2026 Adudeguyman),
# neural-dreamer fork commit 1d6378c, refmod_core.py: _blur_latent(), soften(); which in turn adapt
# ComfyUI-MiniMaxH3Mod (MIT, Copyright (c) 2026 Luisa (luisacaotica)).
# Changes: moved to a shared module so RefMods and RefPacks weaken references the same way;
# added the RefPack entry helpers (soften_entry, expand_strengths).
"""Weakening a reference: mix it toward a heavy low-pass copy of itself.

Mixing toward a blurred copy stays on the latent manifold - it reads as a
softer reference, where mixing toward noise reads as garbled texture.
"""
import math

import torch
import torch.nn.functional as F


def _blur_latent(z: torch.Tensor, factor: int = 8) -> torch.Tensor:
    """Heavy low-pass (down then up). 4D audio [b,c,stereo,t] along time,
    5D visual [b,c,t,h,w] over space."""
    if z.dim() == 4:
        b, c, stereo, t = z.shape
        if t <= 1:
            return z
        flat = z.reshape(b * c * stereo, 1, t).float()
        down = F.adaptive_avg_pool1d(flat, max(1, t // factor))
        return F.interpolate(down, size=t, mode="linear",
                             align_corners=False).reshape_as(z).to(z.dtype)
    if z.dim() != 5:
        raise ValueError(f"Unsupported reference latent shape: {tuple(z.shape)}")
    t, h, w = z.shape[2], z.shape[3], z.shape[4]
    sh, sw = max(1, h // factor), max(1, w // factor)
    down = F.adaptive_avg_pool3d(z.float(), (t, sh, sw))
    up = F.interpolate(down, size=(t, h, w), mode="trilinear", align_corners=False)
    return up.to(z.dtype)


blur_latent = _blur_latent


def soften(frames, strength, latent_h, latent_w):
    """Encoder frames [N,H,W,3] weakened the way a latent is: mixed toward
    the same heavy low-pass, _blur_latent's cells taken in pixels."""
    if strength >= 1.0:
        return frames
    x = frames.movedim(-1, 1).float()
    down = F.adaptive_avg_pool2d(x, (max(1, latent_h // 8), max(1, latent_w // 8)))
    up = F.interpolate(down, size=x.shape[-2:], mode="bilinear", align_corners=False)
    return (strength * x + (1.0 - strength) * up).movedim(1, -1)


def soften_latent(z, strength):
    """``s*z + (1-s)*blur(z)``; the same tensor back at full strength."""
    if strength >= 1.0:
        return z
    return strength * z + (1.0 - strength) * _blur_latent(z)


from ..refindex.weights import expand_strengths  # noqa: E402,F401  (pure; shared with refindex)


def soften_entry(entry, strength):
    """A RefPack entry at `strength`: the same dict object at full strength
    (tensors shared), otherwise a shallow copy with new ``latent`` /
    ``vision`` (or ``audio_latent``) tensors. Stored files never change."""
    if strength >= 1.0:
        return entry
    out = dict(entry)
    if entry.get("kind") == "audio":
        out["audio_latent"] = soften_latent(entry["audio_latent"], strength).contiguous()
    else:
        z = entry["latent"]
        out["latent"] = soften_latent(z, strength).contiguous()
        v = entry.get("vision")
        if v is not None:
            out["vision"] = soften(v, strength, z.shape[-2], z.shape[-1]).clamp(0, 1).contiguous()
    out["strength"] = float(strength)
    return out
