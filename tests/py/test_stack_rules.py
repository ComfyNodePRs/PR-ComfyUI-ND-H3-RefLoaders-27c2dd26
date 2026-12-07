# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""D12.4: the RefMod and the RefPack Stack share one set of grid, toolbar and card rules."""
import os
import re

from conftest import ROOT

RM = open(os.path.join(ROOT, "web", "lib", "refmod", "stack_panel.js"), encoding="utf-8").read()
RP = open(os.path.join(ROOT, "web", "lib", "refpack", "stack_panel.js"), encoding="utf-8").read()


def test_refpack_stack_has_no_own_grid_or_toolbar_rules():
    assert not re.search(r"\.ndrp2 \.ndmr-(slots|toolbar|slot\{|slothead|chrow)", RP)
    assert "ndrp2-chip" not in RP


def test_shared_rules_wrap_toolbar_and_size_rows_by_content():
    assert ".ndmr-toolbar{flex-wrap:wrap;" in RM
    assert ".ndmr-slots{grid-auto-rows:minmax(max-content, 1fr);}" in RM


def test_middle_part_sits_lower_in_both_stacks():
    """D12.3: one shared rule, scaled with Text size."""
    assert ".ndmr-slot:not(.empty) > .ndmr-slothead + *{margin-top:calc(4px * var(--ndmh3-fs, 1));}" in RM


def test_no_mask_wording_on_the_create_source_button():
    """D12.7: the pack has no masking; the RefMod Create source button and its tooltip do not offer it."""
    a = RM.index("function cropButton(")
    body = RM[a:RM.index("\n  }\n", a)]
    assert "mask" not in body.lower()
    assert '"Trim and crop…"' in body and '"Crop and rotate…"' in body
    assert "Crop and mask" not in RM
