# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
# Portions adapted from Fantastic MiniMax H3 Prompt Builder (MIT, Copyright (c) 2026 Adudeguyman),
# neural-dreamer fork commit 1d6378c: object_mask.py (read_mask, turn, unturn, drop_subject_masks,
# _stamp, load_mask, subject_mask) and video_edit.py (grow_mask, gaussian_blur, blur_outside).
# Changes: only the tensor helpers the RefMod Create/Edit subject blur needs; no SAM, no mask
# editor, no masked video regeneration (masks are out of scope for this pack).
"""Subject masks for the RefMod background blur: hand-painted brush strokes,
or a mask file saved earlier. Pure tensor work - no segmentation model."""
import math
import os

import numpy as np
import torch
import torch.nn.functional as F

import comfy.model_management as mm

from ..media import media_io
from . import latent_cache

DECODE_CAP = 1008
CHUNK = 16


def _separable(fn, x, px):
    k = 2 * px + 1
    x = fn(x, (1, k), stride=1, padding=(0, px))
    return fn(x, (k, 1), stride=1, padding=(px, 0))


def _box(x, k, stride, padding):
    return F.avg_pool2d(x, k, stride=stride, padding=padding, count_include_pad=False)


def grow_mask(mask, px):
    """Widen [N, H, W] by px pixels (a square dilation), as two 1-D passes on the
    GPU — the same result as one (2px+1)^2 pass at a fraction of the work."""
    if px <= 0:
        return mask
    dev = mm.get_torch_device()
    out = torch.empty_like(mask)
    for i in range(0, mask.shape[0], CHUNK):
        m = mask[i:i + CHUNK].to(dev, torch.float32)[:, None]
        out[i:i + CHUNK] = _separable(F.max_pool2d, m, px)[:, 0].to(out.device)
    return out


def gaussian_blur(f, sigma):
    """[n, 3, h, w] through an exact separable Gaussian of `sigma` pixels; the
    edges are extended rather than darkened."""
    r = max(1, math.ceil(3 * sigma))
    k = torch.exp(-0.5 * (torch.arange(-r, r + 1, device=f.device, dtype=torch.float32) / sigma) ** 2)
    k = (k / k.sum()).repeat(3, 1, 1, 1)
    f = F.conv2d(F.pad(f, (r, r, 0, 0), mode="replicate"), k.view(3, 1, 1, -1), groups=3)
    return F.conv2d(F.pad(f, (0, 0, r, r), mode="replicate"), k.view(3, 1, -1, 1), groups=3)


def blur_outside(frames, keep, radius, grow, edge):
    """`frames` [n, h, w, 3] with everything but the subject blurred by a
    Gaussian of `radius` pixels, for a RefMod picture or clip before it's
    encoded. `keep` [n or 1, h, w] is the subject at the frames' size; it is
    widened by `grow` pixels so hair and edges stay sharp, and its edge
    softened over `edge` pixels so the blur fades in. Returns new frames."""
    n = frames.shape[0]
    dev = mm.get_torch_device()
    out = torch.empty_like(frames)
    for i in range(0, n, CHUNK):
        m = (keep[i:i + CHUNK] if keep.shape[0] > 1 else keep).to(dev, torch.float32)[:, None]
        if grow > 0:
            m = _separable(F.max_pool2d, m, grow)
        if edge > 0:
            m = _separable(_box, m, edge)
        f = frames[i:i + CHUNK].to(dev, torch.float32).movedim(-1, 1)
        out[i:i + CHUNK] = torch.lerp(gaussian_blur(f, radius), f, m.clamp(0, 1)).movedim(1, -1).to(out.device, out.dtype)
    return out


def read_mask(annotated):
    """(metadata, bool [n, h, w]) for a saved mask, packed or older one-byte."""
    from safetensors import safe_open
    path = media_io.resolve(annotated)
    if not os.path.isfile(path):
        raise ValueError(f"The clip's mask file is missing ({str(annotated).split(' [')[0]}). Mask the clip "
                         "again, or clear its mask in the Media Loader.")
    with safe_open(path, framework="pt") as fh:
        meta = fh.metadata() or {}
        stored = fh.get_tensor("mask")
    if meta.get("format") == "packed1":
        w = int(meta["width"])
        return meta, torch.from_numpy(np.unpackbits(stored.numpy(), axis=-1, count=w).view(bool))
    return meta, stored > 0


def turn(masks, rotate, mirror):
    """[n, h, w] the way the editor shows its picture: turned `rotate`
    degrees clockwise, then mirrored (load_image's order)."""
    k = (int(rotate or 0) % 360) // 90
    if k:
        masks = torch.rot90(masks, -k, dims=(1, 2))
    return masks.flip(2) if mirror else masks


def unturn(masks, rotate, mirror):
    """turn() undone: back to the file's own orientation, where masks are kept
    so a later turn or mirror still lines up."""
    if mirror:
        masks = masks.flip(2)
    k = (int(rotate or 0) % 360) // 90
    return torch.rot90(masks, k, dims=(1, 2)) if k else masks


def drop_subject_masks(files):
    """Delete the Create tab's subject masks, with their sprites, once the
    RefMod they were for is saved. Only those: anything else is left alone."""
    folder = os.path.realpath(latent_cache.folder())
    for annotated in files:
        if not annotated:
            continue
        path = os.path.realpath(media_io.resolve(annotated))
        if os.path.dirname(path) != folder or not os.path.basename(path).startswith("subject_"):
            continue
        for p in (path, os.path.splitext(path)[0] + ".png"):
            if os.path.isfile(p):
                os.remove(p)


def _stamp(stroke, h, w):
    """One brush stroke as bool [h, w]: disks along its path."""
    r = max(1.0, float(stroke.get("r", 0.02)) * h)
    pts = [(float(p["x"]) * (w - 1), float(p["y"]) * (h - 1)) for p in stroke.get("points") or []
           if isinstance(p, dict) and "x" in p and "y" in p]
    out = np.zeros((h, w), dtype=bool)
    if not pts:
        return out
    path = [pts[0]]
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        steps = max(1, int(math.hypot(x1 - x0, y1 - y0) / max(1.0, r / 2)))
        path += [(x0 + (x1 - x0) * t / steps, y0 + (y1 - y0) * t / steps) for t in range(1, steps + 1)]
    for x, y in path:
        x0, x1 = max(0, int(x - r)), min(w, int(x + r) + 1)
        y0, y1 = max(0, int(y - r)), min(h, int(y + r) + 1)
        if x0 >= x1 or y0 >= y1:
            continue
        yy, xx = np.ogrid[y0:y1, x0:x1]
        out[y0:y1, x0:x1] |= (xx - x) ** 2 + (yy - y) ** 2 <= r * r
    return out


def load_mask(annotated, n, start=None, mirror=False, crop=None, rotate=0):
    """A saved mask cut and framed the way the Media Loader sends its clip: the
    trim's `n` frames, turned (pictures only), mirrored then cropped. It stays
    at the resolution it was saved at; callers bring it to the size they work
    at. Frames it doesn't cover (the trim was widened after masking) come out
    empty, so they are kept as filmed. Returns [n, h, w] float."""
    meta, stored = read_mask(annotated)
    at = round(float(start or 0) * media_io.FPS) - int(meta.get("start_frame", 0))
    idx = torch.arange(at, at + n)
    inside = (idx >= 0) & (idx < stored.shape[0])
    m = torch.zeros(n, *stored.shape[1:])
    m[inside] = stored[idx[inside]].float()
    if not bool(inside.all()):
        print(f"[ND H3 subject] the mask covers {int(inside.sum())} of the {n} frames sent; the rest "
              "stay as filmed. Mask the clip again to cover the new trim.")
    return media_io._apply_crop(turn(m, rotate, mirror)[..., None], crop)[..., 0]


def subject_mask(spec, n, start=None, mirror=False, crop=None, rotate=0, size=None):
    """The RefMod Create tab's subject mask, framed as load_mask frames a saved
    one: SAM's mask, or an empty one `size` (w, h) for a subject painted by
    hand, with its brush strokes painted in or erased on every frame. The
    strokes are kept the file's way round, like the mask."""
    if spec.get("mask"):
        m = load_mask(spec["mask"], n, start)
    else:
        w, h = media_io._scaled_size(*size, DECODE_CAP) or size
        m = torch.zeros(n, int(h), int(w))
    for stroke in spec.get("strokes") or []:
        m[:, torch.from_numpy(_stamp(stroke, m.shape[1], m.shape[2]))] = 0.0 if stroke.get("erase") else 1.0
    return media_io._apply_crop(turn(m, rotate, mirror)[..., None], crop)[..., 0]
