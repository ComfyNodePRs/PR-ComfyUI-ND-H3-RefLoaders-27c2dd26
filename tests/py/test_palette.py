# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""The web code keeps to the blue palette (0.1.1): no hard-coded tint outside blue, neutrals and reds."""
import importlib.util
import os

from conftest import ROOT


def test_web_colours_are_blue_neutral_or_red():
    spec = importlib.util.spec_from_file_location("blue_palette", os.path.join(ROOT, "tools", "blue_palette.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert mod.main(check=True) == 0, "run python tools/blue_palette.py"


def test_purple_only_on_the_selected_card():
    """D11.8: the second accent marks only the selected library card."""
    import re as _re
    hits = []
    for d, _, files in os.walk(os.path.join(ROOT, "web")):
        for f in files:
            if f.endswith(".js") and f != "theme.js":
                for line in open(os.path.join(d, f), encoding="utf-8"):
                    if "var(--rl-accent2" in line:
                        hits.append(line.strip())
    assert hits and all(_re.match(r"^\.ndmr-card\.selected\{", h) for h in hits), hits
