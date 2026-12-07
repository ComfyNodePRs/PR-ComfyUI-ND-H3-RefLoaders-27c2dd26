# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""Media Loader CSS rules that fixed visible bugs (D12.x): kept from silently going missing again."""
import os
import re

from conftest import ROOT

ML = open(os.path.join(ROOT, "web", "lib", "media", "loader_panel.js"), encoding="utf-8").read()


def rule(selector):
    """Every declaration block for `selector` (at a line start, alone or first in a list), joined: later
    rules override earlier ones, so a fix may live in a second block."""
    found = re.findall(r"(?m)^" + re.escape(selector) + r"(?:,[^{]*)?\{([^}]*)\}", ML)
    assert found, f"no rule for {selector}"
    return "\n".join(found)


def test_crop_shadow_cannot_dim_the_tile_footer():
    """D12.11: the thumbnail crop box clips the mark's 2000px shadow, and the footer bar sits above it."""
    assert "overflow:hidden" in rule(".ndml-cropfit .ndml-cropbox")
    assert "z-index:3" in rule(".ndml-picbar")
    assert "z-index:1" in rule(".ndml-cropmark")


def test_video_row_labels_share_a_line_and_thumb_is_bigger():
    """D12.10: the file-name line takes the switch's room; the clip thumbnail is 96x54 x Text size."""
    name = rule(".ndml-row > .ndml-meta .ndml-name")
    assert "margin-top:2px" in name and "min-height:calc(13.5px * var(--ndml-fs, 1) + 4px)" in name
    assert "calc(54px * var(--ndml-fs, 1))" in rule(".ndml-vthumbwrap") and "aspect-ratio:16 / 9" in rule(".ndml-vthumbwrap")


def test_no_spacer_under_the_audio_slots():
    """D12.9: the Audio column ends on the Pictures column's line."""
    assert "ndml-spacer" not in ML
