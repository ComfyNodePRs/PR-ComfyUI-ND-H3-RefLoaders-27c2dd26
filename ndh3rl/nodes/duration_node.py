# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
# Portions adapted from ComfyUI-MiniMax-H3-RefPacks (MIT, Copyright (c) 2026 Bjørn Furuknap), nodes.py:
# BExplainsH3Duration. Changes: name and category.
"""ND H3 Duration: seconds -> H3 frame count (17n+5 at 24 fps)."""
from .. import CATEGORY
from ..common.duration import h3_duration_frames


class NDH3Duration:
    CATEGORY = CATEGORY
    DESCRIPTION = ("Convert a duration in seconds to an H3 frame count at 24 fps, rounded up to 17n+5 "
                   "(3 s -> 73 frames, 5 s -> 124). Connect 'length' to Reference Encode.")
    RETURN_TYPES = ("INT",)
    RETURN_NAMES = ("length",)
    FUNCTION = "calculate"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"seconds": ("FLOAT", {"default": 5.0, "min": 0.01, "max": 170.0, "step": 0.01,
            "tooltip": "Video duration at H3's native 24 fps. Rounds up to 17n+5 frames (minimum 5); "
                       "170 s stays within the 4096-frame limit."})}}

    def calculate(self, seconds):
        return (h3_duration_frames(seconds),)


NODE_CLASS_MAPPINGS = {"NDH3Duration": NDH3Duration}
NODE_DISPLAY_NAME_MAPPINGS = {"NDH3Duration": "ND H3 Duration"}
