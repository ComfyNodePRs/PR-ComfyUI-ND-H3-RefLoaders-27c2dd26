# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""reference_map / llm_context on the numbering fixtures; the same expected text
is checked by tests/js/render.test.mjs (Python and the node preview agree).
Regenerate with NDH3RL_REGEN=1."""
import glob
import json
import os

from conftest import FIXTURES
from ndh3rl.refindex.numbering import number
from ndh3rl.refindex.render import reference_map
from ndh3rl.refindex.llm import llm_context

OUT = os.path.join(FIXTURES, "render")


def _cases():
    for path in sorted(glob.glob(os.path.join(FIXTURES, "numbering", "*.json"))):
        with open(path, encoding="utf-8") as f:
            yield os.path.basename(path), json.load(f)["description"]


def test_render_fixtures():
    for name, desc in _cases():
        ix = number(desc)
        got = {"description": desc, "map": reference_map(ix, ["one warning"]),
               "llm_compact": llm_context(ix), "llm_detailed": llm_context(ix, "detailed")}
        path = os.path.join(OUT, name)
        if os.environ.get("NDH3RL_REGEN") or not os.path.exists(path):
            with open(path, "w", encoding="utf-8") as f:
                json.dump(got, f, ensure_ascii=False, indent=1)
        with open(path, encoding="utf-8") as f:
            want = json.load(f)
        assert got == want, name
