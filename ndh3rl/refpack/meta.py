# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""RefPack metadata (0.1.1): the reference type the pack was made for (the role the RefPack Stack
picks when the pack is added) and the same subject fields RefMods carry. Saved in the pack's
`ndh3rl_meta` key; BExplains ignores it."""
from ..refmod.library import clean_description, clean_subject_name
from .set_core import ROLES

TEXT_FIELDS = ("appearance", "retained_attributes", "voice_description", "description")
FIELDS = ("ref_type", "subject_name") + TEXT_FIELDS
TITLES = {"ref_type": "Type", "subject_name": "Subject name", "appearance": "Appearance",
          "retained_attributes": "Retained attributes", "voice_description": "Voice", "description": "Description"}


def clean_meta(values):
    """Validated metadata: unknown keys dropped, empty values left out. Raises ValueError."""
    values = values or {}
    out = {}
    t = str(values.get("ref_type") or "").strip()
    if t and t != "auto":
        if t not in ROLES:
            raise ValueError(f"Unknown reference type {t!r} (one of {', '.join(ROLES)}).")
        out["ref_type"] = t
    name = clean_subject_name(values.get("subject_name"))
    if name:
        out["subject_name"] = name
    for key in TEXT_FIELDS:
        v = clean_description(values.get(key), TITLES[key].lower())
        if v:
            out[key] = v
    return out


def voice_caption(meta):
    """What voice_description_at_label writes after a pack's <Audio N>, as for RefMods."""
    desc = " ".join(str((meta or {}).get("voice_description") or "").split()).rstrip(" .")
    name = str((meta or {}).get("subject_name") or "").strip()
    if not name:
        return desc
    return f"It is {name}'s voice: {desc}." if desc else f"It is {name}'s voice."
