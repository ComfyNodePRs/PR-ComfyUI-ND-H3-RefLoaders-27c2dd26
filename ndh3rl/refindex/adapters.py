# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""Descriptions (refindex.model) from the real link values.

Pure attribute access: no torch import, so a stand-in object works in tests.
"""
import os
import re

META_KEYS = ("subject_name", "appearance", "voice_description", "retained_attributes", "concept_type",
             "description")
_PAIR = re.compile(r"(?i)_(visual|video|audio)$")


def mod_name(mod):
    """refmod_label without importing the library: file name minus the pair suffix."""
    path = getattr(mod, "path", "") or ""
    if path:
        return _PAIR.sub("", os.path.basename(path))
    return str(getattr(mod, "name", "?"))


def describe_media(bundle):
    if not isinstance(bundle, dict):
        return {"pictures": [], "videos": [], "audios": [], "hidden": 0}
    uids = bundle.get("uids") or {}
    names = bundle.get("names") or {}

    def pick(key, n, fallback):
        lst = uids.get(key) or []
        return lst[n] if n < len(lst) and lst[n] else fallback

    def nm(key, n, fallback):
        lst = names.get(key) or []
        return lst[n] if n < len(lst) and lst[n] else fallback

    pictures = [{"uid": pick("pictures", n, f"p{n + 1}"), "name": nm("pictures", n, f"picture {n + 1}")}
                for n, p in enumerate(bundle.get("pictures") or []) if p is not None]
    tracks = list(bundle.get("video_audios") or [])
    videos = [{"uid": pick("videos", n, f"v{n + 1}"), "name": nm("videos", n, f"video {n + 1}"),
               "paired_audio": n < len(tracks) and tracks[n] is not None}
              for n, v in enumerate(bundle.get("videos") or []) if v is not None]
    audios = [{"uid": pick("audios", n, f"a{n + 1}"), "name": nm("audios", n, f"audio {n + 1}")}
              for n, a in enumerate(bundle.get("audios") or []) if a is not None]
    hidden = 0
    blocks = bundle.get("blocks") or {}
    if blocks and bundle.get("items"):
        from ..media.state import hidden_items
        hidden = len(hidden_items(bundle["items"], blocks))
    return {"pictures": pictures, "videos": videos, "audios": audios, "hidden": hidden}


def describe_mods(rows):
    """H3_REF_MODS rows -> RefMod groups (a new group whenever the name changes)."""
    groups = []
    for mod, strength in rows or []:
        name = mod_name(mod)
        kind = getattr(mod, "kind", None)
        row = {"channel": "voice" if kind == "audio" else "look", "kind": kind, "strength": float(strength),
               "file": getattr(mod, "path", "") or ""}
        if groups and groups[-1]["name"] == name:
            groups[-1]["rows"].append(row)
            continue
        groups.append({"name": name, "file": getattr(mod, "path", "") or "", "enabled": True, "rows": [row],
                       "meta": {k: str(getattr(mod, k, "") or "") for k in META_KEYS if getattr(mod, k, "")}})
    return groups


def describe_refpacks(references):
    out = []
    for g in (references or {}).get("groups") or []:
        info = g.get("ndh3rl") or {}
        strengths = info.get("strengths") or [1.0]
        base = int(info.get("base_entries") or len(g.get("entries") or []))
        entries = [{"kind": e.get("kind")} for e in (g.get("entries") or [])[:base]]
        out.append({"name": g.get("name") or "?", "file": g.get("source_file") or "", "role": g.get("role"),
                    "role_id": g.get("role_id", 1), "subject_id": g.get("subject_id"), "enabled": True,
                    "strengths": [float(s) for s in strengths], "entries": entries,
                    **({"meta": dict(info["meta"])} if info.get("meta") else {})})
    return out


def describe(media=None, mods=None, refpacks=None, task="h3_video"):
    return {"task": task, "media": describe_media(media), "refmods": describe_mods(mods),
            "refpacks": describe_refpacks(refpacks)}
