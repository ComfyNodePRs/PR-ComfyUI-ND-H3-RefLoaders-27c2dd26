# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""Synthetic tensors and a stand-in H3 VAE for unit tests (no weights)."""
import torch
import torch.nn.functional as F


def picture(h, w, seed=0):
    g = torch.Generator().manual_seed(seed)
    return torch.rand((1, h, w, 3), generator=g)


class FakeH3VAE:
    """encode(): 16x16 average pool, 3 channels repeated to 24, one latent
    frame per picture; isinstance(first_stage_model, MiniMaxH3VideoVAE)."""

    def __init__(self):
        try:
            from comfy.ldm.minimax.vae import MiniMaxH3VideoVAE
            self.first_stage_model = MiniMaxH3VideoVAE.__new__(MiniMaxH3VideoVAE)
        except Exception:
            self.first_stage_model = object()

    def encode(self, x):
        x = x[..., :3].movedim(-1, 1).float()               # [N,3,H,W]
        z = F.avg_pool2d(x, 16)                              # [N,3,H/16,W/16]
        z = z.repeat(1, 8, 1, 1)                             # [N,24,h,w]
        return z.movedim(0, 1).unsqueeze(0)                  # [1,24,N,h,w]

    def decode(self, z):
        x = z[0, :3].movedim(0, -1)                          # [T,h,w,3]
        return F.interpolate(x.movedim(-1, 1), scale_factor=16).movedim(1, -1).clamp(0, 1)


def image_entry(h=4, w=6, seed=0):
    g = torch.Generator().manual_seed(seed)
    return {"kind": "image", "latent": torch.randn((1, 24, 1, h, w), generator=g),
            "vision": torch.rand((1, h * 16, w * 16, 3), generator=g)}


def video_entry(frames=39, h=4, w=6, seed=0):
    g = torch.Generator().manual_seed(seed)
    t = 2 + ((frames - 5) // 17) * 5
    idx = list(range(0, frames, 12))
    return {"kind": "video", "latent": torch.randn((1, 24, t, h, w), generator=g),
            "vision": torch.rand((len(idx), h * 16, w * 16, 3), generator=g),
            "timestamps": [i / 24.0 for i in idx], "frame_count": frames, "fps": 24.0}


def audio_entry(t=40, seed=0):
    g = torch.Generator().manual_seed(seed)
    return {"kind": "audio", "audio_latent": torch.randn((1, 32, 2, t), generator=g), "ref_audio_t": t}


def pack(name, entries, target=None):
    kinds = {e["kind"] for e in entries}
    return {"format": "bexplains.refpack", "version": 1, "name": name,
            "target": target or ("h3" if kinds == {"image"} else "h3_video"),
            "source_target": "h3_video", "encoder_class": "test", "entries": entries}
