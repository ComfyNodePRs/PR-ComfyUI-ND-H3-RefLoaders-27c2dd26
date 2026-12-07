# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""R2-15 / D11.15: the widget layout fixture and the JS guard's node list follow the node definitions."""
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def test_layout_fixture_is_current():
    r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "widget_layouts.py"), "--check"],
                       cwd=ROOT, capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr


def test_guard_lists_every_node():
    sys.path.insert(0, os.path.join(ROOT, "tools"))
    from make_workflows import OURS
    src = open(os.path.join(ROOT, "web", "lib", "core", "widget_values.js"), encoding="utf-8").read()
    block = src[src.index("export const OUR_NODES"):]
    block = block[:block.index("];")]
    assert sorted(re.findall(r'"(NDH3\w+)"', block)) == sorted(OURS)


def test_panels_are_never_saved():
    for ext in ("ext_media_loader.js", "ext_refmod_stack.js", "ext_refpack_stack.js", "ext_ref_map.js"):
        src = open(os.path.join(ROOT, "web", ext), encoding="utf-8").read()
        assert src.count("addDOMWidget(") == len(re.findall(r"skipSave\(this\.addDOMWidget\(", src)) > 0, ext
