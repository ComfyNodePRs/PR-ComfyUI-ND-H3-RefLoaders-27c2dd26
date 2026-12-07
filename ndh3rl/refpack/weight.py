# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""RefPack weight: the RefMod rule for packs (plan, "Вес RefPack").

A stack row's weight 0.05-10 becomes per-copy strengths (2.7 -> [1, 1, 0.7]).
Copies are laid out copy-major in the group's ``entries``: copy 1's entries,
then copy 2's. Full copies share the pack's tensors; a weaker copy gets new
latent/vision tensors mixed toward a low-pass copy (common.soften).

The visual blur is per frame (time is kept), so softening commutes with
h3_core.reference_window; it is applied once, when the set is assembled.
"""
from ..common.soften import soften_entry, expand_strengths

ALLOW_PARTIAL = True    # plan fallback: one flag turns weights below 1 into whole copies only


def strengths_for(weight):
    s = expand_strengths(weight)
    if not ALLOW_PARTIAL:
        s = [1.0] * max(1, round(sum(s))) if s else []
    return s


def weighted_entries(entries, strengths):
    out = []
    for s in strengths:
        out.extend(soften_entry(e, s) for e in entries)
    return out


def weighted_group(group, weight, uid=None):
    """A references group with its copies laid out; None when the weight is 0."""
    info = dict(group.get("ndh3rl") or {})
    base_n = int(info.get("base_entries") or len(group["entries"]))
    base = list(group["entries"][:base_n])
    strengths = strengths_for(weight)
    if not strengths:
        return None
    out = dict(group)
    out["entries"] = weighted_entries(base, strengths)
    info.update(base_entries=base_n, strengths=strengths, weight=float(weight))
    if uid is not None:
        info["uid"] = uid
    out["ndh3rl"] = info
    return out
