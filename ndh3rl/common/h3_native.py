# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""Every import from ComfyUI's native MiniMax H3 support, in one place.

The native helpers are private (underscore) functions of
``comfy_extras.nodes_minimax_h3``; when a ComfyUI update renames one, this is
the only file to touch, and the user gets one clear message instead of a
traceback from deep inside an encoder.
"""
REQUIRED = ("_resize", "_encode_ref_audio", "_empty_av_latent", "_av_latent", "temporal_shape")
UPDATE_HINT = ("ComfyUI-ND-H3-RefLoaders needs ComfyUI with native MiniMax H3 support "
               "(comfy_extras/nodes_minimax_h3.py, tested with ComfyUI 0.46.0). Update ComfyUI.")

_cache = {}


class H3Unavailable(RuntimeError):
    pass


def native():
    """The native module, with all REQUIRED helpers present."""
    if "mod" in _cache:
        return _cache["mod"]
    try:
        import comfy_extras.nodes_minimax_h3 as mod
    except Exception as exc:  # ImportError or a broken install
        raise H3Unavailable(f"{UPDATE_HINT} ({exc})") from exc
    missing = [name for name in REQUIRED if not hasattr(mod, name)]
    if missing:
        raise H3Unavailable(f"{UPDATE_HINT} Missing: {', '.join(missing)}")
    _cache["mod"] = mod
    return mod


def available():
    try:
        native()
        return True
    except H3Unavailable:
        return False


def resize(image, width, height, crop="disabled"):
    return native()._resize(image, width, height, crop)


def encode_ref_audio(audio_vae, audio):
    return native()._encode_ref_audio(audio_vae, audio)


def empty_av_latent(width, height, length, batch_size=1):
    return native()._empty_av_latent(width, height, length, batch_size)


def av_latent(width, height, latent_t, audio_t, batch_size=1):
    return native()._av_latent(width, height, latent_t, audio_t, batch_size)


def temporal_shape(length):
    return native().temporal_shape(length)
