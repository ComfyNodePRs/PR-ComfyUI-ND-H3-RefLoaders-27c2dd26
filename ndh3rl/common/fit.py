# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
# Portions adapted from Fantastic MiniMax H3 Prompt Builder (MIT, Copyright (c) 2026 Adudeguyman),
# neural-dreamer fork commit 1d6378c, refmod_create.py: _cover(), _fit_canvas(), _canvas_crop().
# Changes: shared by RefMods and RefPacks; Keep mode (RefPacks only); defaults per kind;
# validation helpers.
"""Image Fit and Padding Color.

How extra pictures/clips take the first source's frame:
- Crop: scale to cover and centre-crop (lanczos);
- Pad: fit whole, centred, borders filled with ``pad_color``;
- Stretch: scale to exactly the frame, proportions not kept;
- Keep (RefPacks only): every picture keeps its own shape (original BExplains behaviour).

Defaults (plan decision): RefMods Pad / #FFFFFF (the fork's default is Crop);
RefPacks Keep / #FFFFFF.
"""
import re

import comfy.utils

REFMOD_MODES = ("Crop", "Pad", "Stretch")
REFPACK_MODES = ("Keep", "Crop", "Pad", "Stretch")
REFMOD_DEFAULT = "Pad"
REFPACK_DEFAULT = "Keep"
PAD_DEFAULT = "#FFFFFF"
_HEX = re.compile(r"^#?[0-9a-fA-F]{6}$")


def check_pad_color(pad_color):
    """The colour as '#RRGGBB'; anything else is refused with the fork's message."""
    color = str(pad_color or "").strip()
    if not _HEX.match(color):
        raise ValueError("Pad color must be a six-digit RGB hex value, e.g. #FFFFFF")
    return "#" + color.lstrip("#").upper()


def check_mode(fit_mode, kind="refmod"):
    modes = REFPACK_MODES if kind == "refpack" else REFMOD_MODES
    if fit_mode not in modes:
        if fit_mode == "Keep":
            raise ValueError("Keep is a RefPack fit mode: a RefMod joins its sources into one latent, "
                             "so they must share one frame. Use Crop, Pad or Stretch.")
        raise ValueError(f"Unknown {'RefPack' if kind == 'refpack' else 'RefMod'} fit mode: {fit_mode}")
    return fit_mode


def canvas_32(w0, h0, short_edge=None, scale=None):
    """The frame the first source sets: scaled down (never up), each side a
    multiple of 32, at least 32."""
    if scale is None:
        scale = min(1.0, short_edge / min(h0, w0))
    return (max(32, round(w0 * scale / 32) * 32), max(32, round(h0 * scale / 32) * 32))


def _cover(image, tw, th):
    """Scale and centre-crop to exactly tw x th."""
    samples = image[..., :3].movedim(-1, 1)
    samples = comfy.utils.common_upscale(samples, tw, th, "lanczos", "center")
    return samples.movedim(1, -1)



def _fit_canvas(image, tw, th, fit_mode="Crop", pad_color="#FFFFFF", mask=False):
    """Fit NHWC frames to the first source's canvas; retain all image content in Pad mode."""
    if fit_mode == "Crop":
        return _cover(image, tw, th)
    if fit_mode not in ("Pad", "Stretch"):
        raise ValueError(f"Unknown RefMod fit mode: {fit_mode}")
    if fit_mode == "Stretch":
        samples = comfy.utils.common_upscale(image[..., :3].movedim(-1, 1), tw, th,
                                             "lanczos", "disabled")
        return samples.movedim(1, -1)
    color = str(pad_color).lstrip("#")
    if len(color) != 6 or any(c not in "0123456789abcdefABCDEF" for c in color):
        raise ValueError("Pad color must be a six-digit RGB hex value, e.g. #FFFFFF")
    rgb = (0., 0., 0.) if mask else tuple(int(color[j:j+2], 16) / 255 for j in (0, 2, 4))
    n, h, w = image.shape[:3]
    scale = min(tw / w, th / h)
    nw, nh = max(1, min(tw, round(w * scale))), max(1, min(th, round(h * scale)))
    samples = comfy.utils.common_upscale(image[..., :3].movedim(-1, 1), nw, nh,
                                         "lanczos", "disabled").movedim(1, -1)
    output = image.new_empty((n, th, tw, 3))
    output[:] = image.new_tensor(rgb)
    y, x = (th - nh) // 2, (tw - nw) // 2
    output[:, y:y+nh, x:x+nw] = samples
    return output



def _canvas_crop(image, rect):
    """Reframe an already fitted canvas, including padding, without changing its size."""
    if not rect:
        return image
    n, h, w, channels = image.shape
    try:
        x, y, cw, ch = (float(rect[k]) for k in ("x", "y", "w", "h"))
    except (KeyError, TypeError, ValueError) as exc:
        raise ValueError("Invalid RefMod canvas crop") from exc
    if not (0 <= x < 1 and 0 <= y < 1 and 0 < cw <= 1 and 0 < ch <= 1):
        raise ValueError("Invalid RefMod canvas crop bounds")
    x0, y0 = round(x * w), round(y * h)
    x1, y1 = round(min(1, x + cw) * w), round(min(1, y + ch) * h)
    if x1 <= x0 or y1 <= y0:
        raise ValueError("RefMod canvas crop is empty")
    cropped = image[:, y0:y1, x0:x1, :]
    return comfy.utils.common_upscale(cropped.movedim(-1, 1), w, h,
                                     "lanczos", "disabled").movedim(1, -1)


