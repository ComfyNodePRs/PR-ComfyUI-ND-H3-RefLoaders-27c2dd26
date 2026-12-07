# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
# Portions adapted from Fantastic MiniMax H3 Prompt Builder (MIT, Copyright (c) 2026 Adudeguyman),
# neural-dreamer fork commit 1d6378c, nodes.py: MiniMaxH3ReferenceSplitter. Changes: ND H3 names.
"""Fan a media bundle out into the native node's slots."""
from .. import CATEGORY
from .state import PICTURES, VIDEOS, VIDEO_AUDIOS, AUDIOS


def _pad(seq, n):
    return list(seq or [])[:n] + [None] * (n - len(list(seq or [])[:n]))


def media_names():
    return ([f"picture_{i}" for i in range(1, PICTURES + 1)] + [f"video_{i}" for i in range(1, VIDEOS + 1)]
            + [f"video_audio_{i}" for i in range(1, VIDEO_AUDIOS + 1)] + [f"audio_{i}" for i in range(1, AUDIOS + 1)])


class NDH3MediaSplitter:
    CATEGORY = CATEGORY
    DESCRIPTION = ("Split an ND H3 Media Loader bundle into picture / video / video_audio / audio slots for "
                   "the native MiniMax H3 reference node. video_audio_N is the soundtrack of video_N.")
    RETURN_TYPES = ("IMAGE",) * (PICTURES + VIDEOS) + ("AUDIO",) * (VIDEO_AUDIOS + AUDIOS)
    RETURN_NAMES = tuple(media_names())
    FUNCTION = "split"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"media": ("H3_REFS",)}}

    def split(self, media=None):
        b = media or {}
        return (tuple(_pad(b.get("pictures"), PICTURES)) + tuple(_pad(b.get("videos"), VIDEOS))
                + tuple(_pad(b.get("video_audios"), VIDEO_AUDIOS)) + tuple(_pad(b.get("audios"), AUDIOS)))


NODE_CLASS_MAPPINGS = {"NDH3MediaSplitter": NDH3MediaSplitter}
NODE_DISPLAY_NAME_MAPPINGS = {"NDH3MediaSplitter": "ND H3 Media Splitter"}
