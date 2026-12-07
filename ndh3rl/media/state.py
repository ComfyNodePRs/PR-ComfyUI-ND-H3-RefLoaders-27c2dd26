# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
# Portions adapted from Fantastic MiniMax H3 Prompt Builder (MIT, Copyright (c) 2026 Adudeguyman),
# neural-dreamer fork commit 1d6378c, nodes.py: MiniMaxH3MediaLoader._partition() and limits.
# Changes: block visibility ("hidden: N"), per-item uids, mask fields of old states dropped.
"""The Media Loader's state, without ComfyUI: parse, clean, partition.

media_state is ``{"version": 1, "items": [...], "blocks": {"pictures": bool,
"video": bool, "audio": bool}}``; a bare list (a Fantastic state) is read
as items with every block shown.
"""
import json

PICTURES = 9
VIDEOS = 3
VIDEO_AUDIOS = 3
AUDIOS = 3
BLOCKS = ("pictures", "video", "audio")
# Fantastic's masked-edit fields: masks are out of scope here, dropped silently.
MASK_KEYS = ("edit", "mask", "mask_grow", "mask_feather", "mask_invert", "mask_crop", "mask_context",
             "mask_ref_strength", "mask_hide", "mask_blur", "keep_audio", "subject")


class StateError(ValueError):
    pass


def clean_item(item):
    out = {k: v for k, v in item.items() if k not in MASK_KEYS and not str(k).startswith("mask_")}
    return out


def parse_state(media_state):
    """-> (items, blocks). Raises StateError for something that is not a state."""
    raw = media_state
    if isinstance(raw, str):
        try:
            raw = json.loads(raw or "[]")
        except Exception as exc:
            raise StateError("Media Loader state is corrupt; clear the node and re-add media.") from exc
    if isinstance(raw, list):
        items, blocks = raw, {}
    elif isinstance(raw, dict):
        items, blocks = raw.get("items") or [], raw.get("blocks") or {}
    else:
        raise StateError("Media Loader state is corrupt; clear the node and re-add media.")
    if not isinstance(items, list) or not isinstance(blocks, dict):
        raise StateError("Media Loader state is corrupt; clear the node and re-add media.")
    items = [clean_item(i) for i in items if isinstance(i, dict)]
    shown = {b: blocks.get(b) is not False for b in BLOCKS}
    return items, shown


def block_of(item):
    return {"picture": "pictures", "video": "video", "audio": "audio"}.get(item.get("kind"))


def hidden_items(items, blocks):
    """Enabled items that a hidden block keeps from the model ("hidden: N")."""
    return [i for i in items if i.get("enabled") is not False and block_of(i)
            and not blocks.get(block_of(i), True)]


def partition(items, blocks=None):
    """Split items into the four native groups, preserving list order.

    Fantastic's rules: a video's soundtrack is paired (its <Audio N> just
    before its <Video N>) or standalone (with the audios). ND H3: items of a
    hidden block are not sent; a paired soundtrack follows its video's block,
    a standalone one the Audio block."""
    blocks = blocks or {}
    show = {b: blocks.get(b, True) is not False for b in BLOCKS}
    pictures, videos, video_audios, audios = [], [], [], []
    for item in items:
        if not isinstance(item, dict) or item.get("enabled") is False:
            continue
        kind = item.get("kind")
        if kind == "picture" and show["pictures"]:
            pictures.append(item)
        elif kind == "video":
            mode = item.get("audio_mode", "paired")
            has_audio = bool(item.get("has_audio"))
            if show["video"]:
                videos.append(item)
                video_audios.append(item if has_audio and mode == "paired" else None)
            if has_audio and mode == "standalone" and show["audio"]:
                audios.append(item)
        elif kind == "audio" and show["audio"]:
            audios.append(item)
    return pictures[:PICTURES], videos[:VIDEOS], video_audios[:VIDEO_AUDIOS], audios[:AUDIOS]


def check_limits(items, blocks=None):
    pics = sum(1 for i in items if i.get("kind") == "picture" and i.get("enabled") is not False)
    vids = sum(1 for i in items if i.get("kind") == "video" and i.get("enabled") is not False)
    if pics > PICTURES:
        return f"{pics} pictures loaded; H3 accepts {PICTURES}."
    if vids > VIDEOS:
        return f"{vids} videos loaded; H3 accepts {VIDEOS}."
    return True


def trim_of(item):
    t = item.get("trim") if isinstance(item, dict) else None
    if not isinstance(t, dict):
        return None, None

    def num(v):
        try:
            v = float(v)
            return v if v > 0 else None
        except (TypeError, ValueError):
            return None
    return num(t.get("start")), num(t.get("end"))


def uid_of(item, fallback):
    return str(item.get("uid") or item.get("file") or fallback)


def describe(items, blocks):
    """The media part of a refindex description (see refindex.model)."""
    pictures, videos, video_audios, audios = partition(items, blocks)
    return {
        "pictures": [{"uid": uid_of(i, f"p{n}"), "name": i.get("name") or i.get("file") or f"picture {n}"}
                     for n, i in enumerate(pictures, 1)],
        "videos": [{"uid": uid_of(i, f"v{n}"), "name": i.get("name") or i.get("file") or f"video {n}",
                    "paired_audio": video_audios[n - 1] is not None}
                   for n, i in enumerate(videos, 1)],
        "audios": [{"uid": uid_of(i, f"a{n}") + (":audio" if i.get("kind") == "video" else ""),
                    "name": (i.get("name") or i.get("file") or f"audio {n}")
                    + (" (soundtrack)" if i.get("kind") == "video" else "")}
                   for n, i in enumerate(audios, 1)],
        "hidden": len(hidden_items(items, blocks)),
    }
