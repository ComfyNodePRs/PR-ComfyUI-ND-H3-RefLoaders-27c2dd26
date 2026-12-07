# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""partition() and hidden_items() agree with the JS panel on the shared fixture."""
import json
from pathlib import Path

from ndh3rl.media import state

FX = json.loads((Path(__file__).parent.parent / "fixtures" / "media" / "01_blocks.json").read_text())


def tags(items, blocks):
    pictures, videos, video_audios, audios = state.partition(items, blocks)
    out, a = [], 0
    out += [f"Picture {i + 1}:{p['name']}" for i, p in enumerate(pictures)]
    for i, (v, va) in enumerate(zip(videos, video_audios)):
        if va is not None:
            a += 1
            out.append(f"Audio {a}:{va['name']}")
        out.append(f"Video {i + 1}:{v['name']}")
    for x in audios:
        a += 1
        out.append(f"Audio {a}:{x['name']}")
    return out


def test_fixture_cases():
    for case in FX["cases"]:
        assert tags(FX["items"], case["blocks"]) == case["order"], case["blocks"]
        assert len(state.hidden_items(FX["items"], case["blocks"])) == case["hidden"]
