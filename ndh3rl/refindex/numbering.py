# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""One numbering for the whole encoder: media, then RefMods, then RefPacks,
one counter per kind running across all three (plan, "Нумерация").

- Media (Fantastic order): pictures; per video its paired soundtrack, then
  the video; then standalone audios.
- RefMods (Fantastic order): bundle order, every copy numbered, strength > 0.
- RefPacks (BExplains order): by kind (image, video, audio), then group, then
  copy, then entry. Copies are copy-major: copy 1's entries, then copy 2's.

Mirrored line for line by web/lib/index/numbering.js.
"""
from .weights import expand_strengths  # noqa: F401  (re-export)
from .model import KINDS, ROLE_ALIAS, SUBJECT_ROLES, label, normalize


def subject_numbers(packs):
    """BExplains subject_numbers over enabled pack descriptions."""
    numbers, used = {}, set()
    for gi, g in enumerate(packs):
        if g["role"] not in SUBJECT_ROLES:
            continue
        number = g.get("subject_id")
        if number is None and g["role"] == "subject":
            number = g["role_id"]
        if number is None:
            continue
        if not isinstance(number, int) or number < 1 or number in used:
            raise ValueError("Subject IDs must be positive and unique across subjects, characters and items.")
        numbers[gi] = number
        used.add(number)
    for gi, g in enumerate(packs):
        if g["role"] in SUBJECT_ROLES and gi not in numbers:
            number = next(i for i in range(1, len(used) + 2) if i not in used)
            numbers[gi] = number
            used.add(number)
    return numbers


def number(desc):
    d = normalize(desc)
    counters = {k: 0 for k in KINDS}
    entries, groups = [], []

    def take(kind):
        counters[kind] += 1
        return counters[kind]

    # 1. media
    m = d["media"]
    for p in m["pictures"]:
        n = take("image")
        entries.append({"id": f"m:pic:{p.get('uid')}", "label": label("image", n), "kind": "image", "n": n,
                        "source": "media", "name": p.get("name") or "", "channel": "picture",
                        "uid": p.get("uid"), "copy": 1, "copies": 1})
    for v in m["videos"]:
        if v.get("paired_audio"):
            n = take("audio")
            entries.append({"id": f"m:vaud:{v.get('uid')}", "label": label("audio", n), "kind": "audio", "n": n,
                            "source": "media", "name": (v.get("name") or "") + " (soundtrack)",
                            "channel": "soundtrack", "uid": f"{v.get('uid')}:audio", "copy": 1, "copies": 1})
        n = take("video")
        entries.append({"id": f"m:vid:{v.get('uid')}", "label": label("video", n), "kind": "video", "n": n,
                        "source": "media", "name": v.get("name") or "", "channel": "video",
                        "uid": v.get("uid"), "copy": 1, "copies": 1})
    for a in m["audios"]:
        n = take("audio")
        entries.append({"id": f"m:aud:{a.get('uid')}", "label": label("audio", n), "kind": "audio", "n": n,
                        "source": "media", "name": a.get("name") or "", "channel": "audio",
                        "uid": a.get("uid"), "copy": 1, "copies": 1})

    # 2. RefMods
    for mod in d["refmods"]:
        g = {"source": "refmod", "name": mod["name"], "key": mod["name"], "file": mod["file"],
             "enabled": mod["enabled"], "labels": [], "first_copy": [], "channels": {}, "meta": mod["meta"]}
        rows = [r for r in mod["rows"] if float(r.get("strength", 1.0)) > 0] if mod["enabled"] else []
        totals = {}
        for r in rows:
            totals[r.get("channel") or r["kind"]] = totals.get(r.get("channel") or r["kind"], 0) + 1
        seen = {}
        for r in rows:
            kind = r["kind"]
            if kind not in counters:
                continue
            ch = r.get("channel") or ("voice" if kind == "audio" else "look")
            seen[ch] = seen.get(ch, 0) + 1
            n = take(kind)
            lab = label(kind, n)
            entries.append({"id": f"r:{mod['name']}:{ch}:{seen[ch]}", "label": lab, "kind": kind, "n": n,
                            "source": "refmod", "name": mod["name"], "file": r.get("file") or mod["file"],
                            "channel": ch, "copy": seen[ch], "copies": totals[ch],
                            "strength": float(r.get("strength", 1.0))})
            g["labels"].append(lab)
            g["channels"].setdefault(ch, []).append(lab)
            if seen[ch] == 1:
                g["first_copy"].append(lab)
        groups.append(g)

    # 3. RefPacks
    packs = d["refpacks"]
    live = [p for p in packs if p["enabled"] and p["strengths"]]
    subjects = subject_numbers(live)
    pack_groups = []
    for p in packs:
        g = {"source": "refpack", "name": p["name"], "key": p["name"], "file": p["file"], "role": p["role"],
             "role_id": p["role_id"], "enabled": p["enabled"] and bool(p["strengths"]),
             "labels": [], "first_copy": [], "kinds": {}}
        if p.get("meta"):
            g["meta"] = dict(p["meta"])
        alias = ROLE_ALIAS.get(p["role"])
        if alias:
            g["alias"] = f"<{alias} {p['role_id']}>"
        if g["enabled"]:
            li = live.index(p)
            if li in subjects:
                g["subject"] = f"<Subject {subjects[li]}>"
        pack_groups.append(g)
    for kind in KINDS:
        for p, g in zip(packs, pack_groups):
            if not g["enabled"]:
                continue
            copies = len(p["strengths"])
            for c in range(copies):
                for ei, e in enumerate(p["entries"]):
                    if e.get("kind") != kind:
                        continue
                    n = take(kind)
                    lab = label(kind, n)
                    entries.append({"id": f"p:{p['name']}:{ei}:{c + 1}", "label": lab, "kind": kind, "n": n,
                                    "source": "refpack", "name": p["name"], "file": p["file"],
                                    "entry": ei, "copy": c + 1, "copies": copies,
                                    "strength": p["strengths"][c]})
                    g["labels"].append(lab)
                    g["kinds"].setdefault(kind, []).append(lab)
                    if c == 0:
                        g["first_copy"].append(lab)
    groups.extend(pack_groups)
    return {"version": 1, "order": ["media", "refmods", "refpacks"], "task": d["task"],
            "counts": dict(counters), "hidden": d["media"]["hidden"], "entries": entries, "groups": groups}


def offsets_before(index, source):
    """Counters used before `source` ("refmods" or "refpacks") starts."""
    order = ["media", "refmod", "refpack"]
    before = set(order[:order.index(source.rstrip("s"))])
    out = {k: 0 for k in KINDS}
    for e in index["entries"]:
        if e["source"] in before:
            out[e["kind"]] = max(out[e["kind"]], e["n"])
    return out
