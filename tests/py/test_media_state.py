# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""Media Loader state: blocks and "hidden: N", sound modes, old Fantastic states."""
import json

from ndh3rl.media.state import parse_state, partition, hidden_items, describe, check_limits
from ndh3rl.refindex import number

ITEMS = [
    {"kind": "picture", "file": "a.png", "uid": "a"},
    {"kind": "video", "file": "talk.mp4", "uid": "v1", "has_audio": True, "audio_mode": "paired"},
    {"kind": "video", "file": "music.mp4", "uid": "v2", "has_audio": True, "audio_mode": "standalone"},
    {"kind": "audio", "file": "rain.wav", "uid": "r"},
    {"kind": "audio", "file": "off.wav", "uid": "o", "enabled": False},
    {"kind": "picture", "file": "b.png", "uid": "b"},
]


def test_fantastic_list_state_and_masks_dropped():
    old = [dict(ITEMS[1], edit=True, mask="m.png", mask_grow=16, keep_audio=False)]
    items, blocks = parse_state(json.dumps(old))
    assert blocks == {"pictures": True, "video": True, "audio": True}
    assert "edit" not in items[0] and "mask" not in items[0] and "keep_audio" not in items[0]
    assert items[0]["file"] == "talk.mp4"


def test_partition_orders_like_fantastic():
    p, v, va, a = partition(ITEMS)
    assert [i["uid"] for i in p] == ["a", "b"]
    assert [i["uid"] for i in v] == ["v1", "v2"]
    assert [i and i["uid"] for i in va] == ["v1", None]
    assert [i["uid"] for i in a] == ["v2", "r"]


def test_hidden_audio_block():
    state = json.dumps({"version": 1, "items": ITEMS, "blocks": {"audio": False}})
    items, blocks = parse_state(state)
    p, v, va, a = partition(items, blocks)
    assert a == [] and [i and i["uid"] for i in va] == ["v1", None]   # paired sound follows its video
    assert len(hidden_items(items, blocks)) == 1                       # rain.wav (off.wav is disabled anyway)
    ix = number({"media": describe(items, blocks)})
    assert [e["label"] for e in ix["entries"]] == ["<Picture 1>", "<Picture 2>", "<Audio 1>", "<Video 1>", "<Video 2>"]
    assert ix["hidden"] == 1


def test_hidden_video_block():
    items, blocks = parse_state({"items": ITEMS, "blocks": {"video": False}})
    p, v, va, a = partition(items, blocks)
    assert v == [] and va == [] and [i["uid"] for i in a] == ["v2", "r"]
    assert len(hidden_items(items, blocks)) == 2


def test_limits():
    assert check_limits([{"kind": "picture"}] * 10).startswith("10 pictures")
    assert check_limits(ITEMS) is True
