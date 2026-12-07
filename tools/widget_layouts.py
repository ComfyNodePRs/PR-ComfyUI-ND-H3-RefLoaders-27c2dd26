# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""Writes tests/fixtures/widget_layouts.json: every node's inputs as the frontend sees them
(widget or socket, forceInput) plus the DOM widgets our extensions add. tests/js/widget_values.test.mjs
replays the frontend's save -> migrateWidgetsValues -> restore on it (R2-15, D11.15).

    python tools/widget_layouts.py [--check]
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
from make_workflows import OURS, PRIMS  # noqa: E402

OUT = os.path.join(ROOT, "tests", "fixtures", "widget_layouts.json")
#: DOM widgets added by web/ext_*.js (never saved since 0.1.2).
DOM = {"NDH3MediaLoader": ["ndml_panel"], "NDH3RefModStack": ["ndmr_panel"], "NDH3RefPackStack": ["ndrp_panel"],
       "NDH3ReferenceMap": ["ndrm_panel"]}


def layouts():
    out = {}
    for name in sorted(OURS):
        it = OURS[name].INPUT_TYPES()
        inputs = []
        for sec in ("required", "optional"):
            for key, spec in it.get(sec, {}).items():
                typ, opts = spec[0], (spec[1] if len(spec) > 1 else {})
                combo = isinstance(typ, (list, tuple))
                inputs.append({"name": key, "widget": bool((combo or typ in PRIMS) and not opts.get("forceInput")),
                               "forceInput": bool(opts.get("forceInput")),
                               "control_after_generate": bool(opts.get("control_after_generate"))})
        out[name] = {"inputs": inputs, "dom": DOM.get(name, [])}
    return out


def render():
    return json.dumps(layouts(), indent=1, sort_keys=True) + "\n"


if __name__ == "__main__":
    text = render()
    if "--check" in sys.argv:
        with open(OUT, encoding="utf-8") as f:
            sys.exit(0 if f.read() == text else "widget_layouts.json is stale: run tools/widget_layouts.py")
    with open(OUT, "w", encoding="utf-8") as f:
        f.write(text)
    print("wrote", OUT)
