# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
# Portions adapted from Fantastic MiniMax H3 Prompt Builder (MIT, Copyright (c) 2026 Adudeguyman),
# neural-dreamer fork commit 1d6378c, refmods.py: expand_weight().
"""Stack weights as per-copy strengths; pure Python (no torch)."""
import math

MAX_WEIGHT = 10.0


def expand_strengths(weight, cap=MAX_WEIGHT):
    """A stack weight as per-copy strengths - exactly the RefMod rule
    (Fantastic ``expand_weight``): up to 1 one copy at that strength, above 1
    whole copies plus a weaker last one: 2.7 -> [1, 1, 0.7]; 0 -> []."""
    try:
        w = float(weight)
    except (TypeError, ValueError):
        return []
    if not (w > 0) or not math.isfinite(w):
        return []
    w = min(cap, w)
    whole = int(w + 1e-9)
    rem = round(w - whole, 4)
    out = [1.0] * whole
    if rem > 1e-6:
        out.append(rem)
    return out
