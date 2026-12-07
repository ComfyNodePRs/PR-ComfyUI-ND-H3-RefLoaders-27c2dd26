# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""The plain description refindex numbers, shared with web/lib/index/*.js.

A description is JSON only (no tensors), so Python and the browser number
the same thing the same way; tests/fixtures/numbering/*.json hold pairs of
description and expected index::

    {
      "task": "h3_video" | "h3_image",
      "media": {
        "pictures": [{"uid": "u1", "name": "a.png"}],
        "videos":   [{"uid": "u2", "name": "b.mp4", "paired_audio": true}],
        "audios":   [{"uid": "u3", "name": "c.wav"}],
        "hidden": 0
      },
      "refmods": [                       # stack/bundle order
        {"name": "Hero", "file": "characters/hero_visual", "enabled": true,
         "rows": [{"channel": "look", "kind": "image", "strength": 1.0}, ...],
         "meta": {"subject_name": "Hero", ...}}
      ],
      "refpacks": [                      # BEXPLAINS_REFERENCES group order
        {"name": "Anna", "file": "chars/anna.safetensors", "role": "character", "role_id": 1,
         "subject_id": null, "enabled": true, "strengths": [1.0, 0.7],
         "entries": [{"kind": "image"}, {"kind": "image"}]}
      ]
    }

``rows`` are one per copy (H3_REF_MODS rows); ``strengths`` are a pack's
copies (soften rule: 2.7 -> [1, 1, 0.7]).
"""

KINDS = ("image", "video", "audio")
KIND_LABEL = {"image": "Picture", "video": "Video", "audio": "Audio"}
LABEL_KIND = {v: k for k, v in KIND_LABEL.items()}
ROLE_ALIAS = {"character": "Character", "item": "Item", "outfit": "Outfit", "location": "Location",
              "style": "Style", "motion": "Motion"}
SUBJECT_ROLES = ("subject", "character", "item")
VISUAL_CHANNELS = ("look",)
AUDIO_CHANNELS = ("voice",)


def label(kind, n):
    return f"<{KIND_LABEL[kind]} {n}>"


def empty_description(task="h3_video"):
    return {"task": task, "media": {"pictures": [], "videos": [], "audios": [], "hidden": 0},
            "refmods": [], "refpacks": []}


def normalize(desc):
    """Fill defaults so both implementations see the same shape."""
    d = empty_description(desc.get("task") or "h3_video")
    media = desc.get("media") or {}
    for key in ("pictures", "videos", "audios"):
        d["media"][key] = [dict(x) for x in (media.get(key) or [])]
    d["media"]["hidden"] = int(media.get("hidden") or 0)
    for mod in desc.get("refmods") or []:
        d["refmods"].append({"name": str(mod.get("name") or "?"), "file": mod.get("file") or "",
                             "enabled": mod.get("enabled") is not False,
                             "rows": [dict(r) for r in (mod.get("rows") or [])],
                             "meta": dict(mod.get("meta") or {})})
    for pack in desc.get("refpacks") or []:
        strengths = pack.get("strengths")
        d["refpacks"].append({"name": str(pack.get("name") or "?"), "file": pack.get("file") or "",
                              "role": pack.get("role") or "reference", "role_id": int(pack.get("role_id") or 1),
                              "subject_id": pack.get("subject_id"),
                              "enabled": pack.get("enabled") is not False,
                              "strengths": [float(s) for s in strengths] if strengths is not None else [1.0],
                              "entries": [dict(e) for e in (pack.get("entries") or [])],
                              **({"meta": dict(pack["meta"])} if pack.get("meta") else {})})
    return d
