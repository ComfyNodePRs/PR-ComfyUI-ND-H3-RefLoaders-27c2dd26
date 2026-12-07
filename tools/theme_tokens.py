# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""One-off porting helper: the fork's hard-coded dark palette -> --rl-* theme tokens
(property-aware; semantic colours such as warnings and channel tints are kept)."""
import re
import sys

M = {}
for c in "#0d1015 #101217 #12151b #0f1115 #111318".split(): M[("bg", c)] = "var(--rl-field-bg)"
for c in "#141820 #16191e #161a21 #171a20 #191c22 #15171c #181b21".split(): M[("bg", c)] = "var(--rl-bg)"
for c in "#1d2027 #1e222a #1f232b #1c1f26 #20242c".split(): M[("bg", c)] = "var(--rl-s1)"
for c in "#2a2f3a #2b3140 #232a35 #232a38 #262b35 #252a33 #272c36".split(): M[("bg", c)] = "var(--rl-s2)"
for c in "#333b4d #343b4c #353c4a #303642".split(): M[("bg", c)] = "var(--rl-s3)"
for c in "#23272f #262b35 #2a2f3a #2b313d #2e3440 #303642 #2c313b".split(): M[("bd", c)] = "var(--rl-border)"
for c in "#3a4252 #4a5568 #59637a #5a6478 #3d4554".split(): M[("bd", c)] = "var(--rl-border-strong)"
for c in "#d7dbe2 #dde2ea #c9cfda #c3c9d3 #e6e9ef #cfd5df".split(): M[("fg", c)] = "var(--rl-text)"
for c in "#8a93a3 #9aa3b2 #8b93a1".split(): M[("fg", c)] = "var(--rl-muted)"
for c in "#6b7484 #5c6472 #4a5568 #707a8a".split(): M[("fg", c)] = "var(--rl-faint)"
for c in "#4d6ea6 #6f86b8".split():
    for k in ("bg", "bd", "fg", "ac"):
        M[(k, c)] = "var(--rl-accent)"


def kind(prop):
    if prop.startswith("background"):
        return "bg"
    if prop.startswith("border") or prop.startswith("outline") or prop == "box-shadow":
        return "bd"
    return {"color": "fg", "accent-color": "ac"}.get(prop)


def convert(text):
    count = 0

    def decl(m):
        nonlocal count
        prop, val = m.group(1), m.group(2)
        k = kind(prop)
        if not k:
            return m.group(0)

        def col(mm):
            nonlocal count
            r = M.get((k, mm.group(0).lower()))
            if r:
                count += 1
                return r
            return mm.group(0)
        return prop + ":" + re.sub(r"#[0-9a-fA-F]{6}\b", col, val)
    out = re.sub(r"(?<![\w-])((?:background(?:-color)?|border(?:-[a-z]+)?|outline|box-shadow|color|accent-color))\s*:"
                 r"([^;{}\"`]*)", decl, text)
    return out, count


if __name__ == "__main__":
    for path in sys.argv[1:]:
        with open(path, encoding="utf-8", errors="surrogateescape") as f:
            src = f.read()
        out, n = convert(src)
        with open(path, "w", encoding="utf-8", errors="surrogateescape") as f:
            f.write(out)
        print(path, n)
