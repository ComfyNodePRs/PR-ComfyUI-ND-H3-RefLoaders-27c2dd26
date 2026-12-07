# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""Keep every hard-coded tint in the web code on ONE blue: the hue of the Neural Dreamer accent
(#2f7de1, hue 214, saturation 0.75), as in ComfyUI-NeuralDreamer-Nodes.

0.1.1 mapped hues into a 196-232 range, which left azure/cyan tints (hue ~196-205) on frames and buttons.
0.1.2 (D11.2): every tint gets hue 214; strong tints (saturation >= 0.4) also get the accent's
saturation 0.75; lightness and alpha are kept, so light text tints stay light and dark frame tints stay
dark. Neutrals (greys, black, white) and reds (errors, warnings, delete, missing) are kept. The second
accent (purple) lives only in core/theme.js (skipped here), so it cannot leak into hard-coded colours.
Run: python tools/blue_palette.py [--check]
"""
import colorsys
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKIP = {"theme.js"}                     # tokens are edited by hand
HEX = re.compile(r"#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b")
RGBA = re.compile(r"rgba?\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)(\s*,\s*[\d.]+)?\)")


def is_red(h):
    return h < 16 or h > 330


HUE, SAT = 214.0, 0.75


def remap(r, g, b):
    h, l, s = colorsys.rgb_to_hls(r / 255, g / 255, b / 255)
    deg = h * 360
    if s < 0.15 or l < 0.06 or l > 0.97 or is_red(deg):   # neutral or red
        return None
    want_s = SAT if s >= 0.4 else s
    if abs(deg - HUE) <= 3 and abs(s - want_s) <= 0.04:  # already on the blue (8-bit rounding)
        return None
    r2, g2, b2 = colorsys.hls_to_rgb(HUE / 360, l, want_s)
    return round(r2 * 255), round(g2 * 255), round(b2 * 255)


def fix_hex(m):
    v = m.group(1)
    if len(v) == 3:
        v = "".join(c * 2 for c in v)
    out = remap(int(v[0:2], 16), int(v[2:4], 16), int(v[4:6], 16))
    return m.group(0) if out is None else "#%02x%02x%02x" % out


def fix_rgba(m):
    out = remap(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    if out is None:
        return m.group(0)
    a = m.group(4) or ""
    return f"rgba({out[0]},{out[1]},{out[2]}{a.replace(' ', '')})" if a else f"rgb({out[0]},{out[1]},{out[2]})"


def main(check=False):
    changed = 0
    for d, _dirs, files in os.walk(os.path.join(ROOT, "web")):
        for f in files:
            if not f.endswith(".js") or f in SKIP:
                continue
            p = os.path.join(d, f)
            src = open(p, encoding="utf-8").read()
            out = RGBA.sub(fix_rgba, HEX.sub(fix_hex, src))
            if out != src:
                changed += 1
                if not check:
                    open(p, "w", encoding="utf-8").write(out)
    print(("would change" if check else "changed"), changed, "files")
    return changed


if __name__ == "__main__":
    sys.exit(1 if main("--check" in sys.argv) and "--check" in sys.argv else 0)
