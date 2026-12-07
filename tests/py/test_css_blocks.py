# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""Every stylesheet in web/ is well formed: balanced braces, no rule body without a selector.
(0.1.2: removing a rule left its continuation lines behind, so the browser dropped the rest of a sheet.)"""
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TEMPLATE = re.compile(r"`((?:[^`\\]|\\.)*)`", re.S)
INTERP = re.compile(r"\$\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}")


def sheets():
    for d, _, files in os.walk(os.path.join(ROOT, "web")):
        for f in files:
            if not f.endswith(".js"):
                continue
            text = open(os.path.join(d, f), encoding="utf-8").read()
            for m in TEMPLATE.finditer(text):
                body = INTERP.sub("0", m.group(1))
                if re.search(r"^\s*[.#@:][^\n{]*\{", body, re.M) and body.count("{") >= 2:
                    yield f, text[:m.start()].count("\n") + 1, body


def test_css_is_well_formed():
    bad = []
    for f, line, css in sheets():
        css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
        depth = 0
        for i, ch in enumerate(css):
            if ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth < 0:
                    bad.append(f"{f}:{line}: stray '}}' near {css[max(0, i - 60):i + 1]!r}")
                    break
        else:
            if depth:
                bad.append(f"{f}:{line}: {depth} unclosed '{{'")
        # a declaration list right after a closing brace, with no selector: orphaned continuation lines
        for m in re.finditer(r"\}\s*\n\s*[a-z-]+:[^{}]*;\s*\}", css):
            bad.append(f"{f}:{line}: declarations without a selector: {m.group(0)[:80]!r}")
    assert not bad, "\n".join(bad)
