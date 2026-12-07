# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
# Portions adapted from Fantastic MiniMax H3 Prompt Builder (MIT, Copyright (c) 2026 Adudeguyman),
# neural-dreamer fork commit 1d6378c, nodes.py: MiniMaxH3MediaLoader.load(). Changes: no Prompt
# Builder, Filename Prefix or masked edit; block visibility; per-tensor uids; ND H3 names.
"""ND H3 Media Loader: pictures, clips and audio by drag-and-drop."""
from .. import CATEGORY
from . import media_io
from .state import (PICTURES, VIDEOS, StateError, parse_state, partition, hidden_items, check_limits,
                    trim_of, uid_of)


def _brief(a):
    if a is None:
        return "None"
    if not (isinstance(a, dict) and "waveform" in a):
        return f"unexpected type {type(a).__name__}"
    try:
        w = a["waveform"]
        rms = float((w ** 2).mean() ** 0.5)
        return f"{list(w.shape)}@{a['sample_rate']}Hz rms={rms:.4f}"
    except Exception as exc:
        return f"unreadable ({exc})"


def build_bundle(items, blocks):
    """Load the media an H3_REFS bundle carries (Fantastic-compatible keys)."""
    pictures, videos, video_audios, audios = partition(items, blocks)
    pic_t = [media_io.load_image(i["file"], crop=i.get("crop"), mirror=bool(i.get("mirror")),
                                 rotate=i.get("rotate") or 0, resize=i.get("resize") or 0)
             for i in pictures]
    vid_t = [media_io.load_video_frames(i["file"], start=trim_of(i)[0], end=trim_of(i)[1], crop=i.get("crop"),
                                        mirror=bool(i.get("mirror")), resize=i.get("resize"))
             for i in videos]
    vaud_t = [media_io.extract_audio(i["file"], start=trim_of(i)[0], end=trim_of(i)[1]) if i else None
              for i in video_audios]
    aud_t = []
    for i in audios:
        if i.get("kind") == "video":
            aud_t.append(media_io.extract_audio(i["file"], start=trim_of(i)[0], end=trim_of(i)[1]))
        else:
            aud_t.append(media_io.load_audio(i["file"], start=trim_of(i)[0], end=trim_of(i)[1]))
    return {
        "pictures": pic_t,
        "videos": vid_t,
        "video_audios": vaud_t,
        "audios": aud_t,
        "items": items,
        "video_specs": [{k: i.get(k) for k in ("name", "file", "trim", "crop", "mirror", "resize", "audio_mode")}
                        | {"edit": False} for i in videos],
        "source": "ndh3rl",
        "uids": {
            "pictures": [uid_of(i, f"p{n}") for n, i in enumerate(pictures, 1)],
            "videos": [uid_of(i, f"v{n}") for n, i in enumerate(videos, 1)],
            "video_audios": [uid_of(i, f"v{n}") + ":audio" if i else None for n, i in enumerate(video_audios, 1)],
            "audios": [uid_of(i, f"a{n}") + (":audio" if i.get("kind") == "video" else "")
                       for n, i in enumerate(audios, 1)],
        },
        "names": {
            "pictures": [i.get("name") or i.get("file") for i in pictures],
            "videos": [i.get("name") or i.get("file") for i in videos],
            "audios": [i.get("name") or i.get("file") for i in audios],
        },
        "blocks": dict(blocks),
    }


class NDH3MediaLoader:
    CATEGORY = CATEGORY
    DESCRIPTION = ("Load MiniMax H3 reference media by drag-and-drop or the file picker: up to 9 pictures, "
                   "3 clips (trim, crop, rotate, mirror, resize, sound paired or standalone) and 3 audios. "
                   "A hidden block keeps its items but sends none of them. Wire 'media' to the Reference "
                   "Collector or the Reference Encode.")
    RETURN_TYPES = ("H3_REFS",)
    RETURN_NAMES = ("media",)
    FUNCTION = "load"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"media_state": ("STRING", {"multiline": False, "default": "{\"version\":1,\"items\":[]}"})}}

    @classmethod
    def IS_CHANGED(cls, media_state=""):
        return media_state

    @classmethod
    def VALIDATE_INPUTS(cls, media_state=""):
        try:
            items, _blocks = parse_state(media_state)
        except StateError as exc:
            return str(exc)
        return check_limits(items)

    def load(self, media_state=""):
        items, blocks = parse_state(media_state)
        bundle = build_bundle(items, blocks)
        hidden = hidden_items(items, blocks)
        print(f"[ND H3 Media Loader] {len(items)} item(s) -> {len(bundle['pictures'])} picture(s), "
              f"{len(bundle['videos'])} video(s), "
              f"{sum(1 for x in bundle['video_audios'] if x is not None)} soundtrack(s), "
              f"{len(bundle['audios'])} standalone audio" + (f"; hidden: {len(hidden)}" if hidden else ""))
        for i, a in enumerate(bundle["video_audios"]):
            if a is not None:
                print(f"[ND H3 Media Loader]   video_audio_{i + 1}: {_brief(a)}")
        for i, a in enumerate(bundle["audios"]):
            print(f"[ND H3 Media Loader]   audio_{i + 1}: {_brief(a)}")
        return {"ui": {"hidden": [len(hidden)]}, "result": (bundle,)}


NODE_CLASS_MAPPINGS = {"NDH3MediaLoader": NDH3MediaLoader}
NODE_DISPLAY_NAME_MAPPINGS = {"NDH3MediaLoader": "ND H3 Media Loader"}
