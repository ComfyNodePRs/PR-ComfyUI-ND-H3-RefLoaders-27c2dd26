# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""reference_map (text) and reference_json from an index."""
import json

SOURCE_NAME = {"media": "media", "refmod": "RefMod", "refpack": "RefPack"}


def entry_line(e):
    what = e.get("name") or "?"
    if e["source"] == "refmod":
        what += f" · {e.get('channel')}"
    elif e["source"] == "refpack":
        what += f" · entry {e.get('entry', 0) + 1}"
    extra = []
    if e.get("copies", 1) > 1:
        extra.append(f"copy {e['copy']} of {e['copies']}")
    s = e.get("strength")
    if s is not None and s < 1.0:
        extra.append(f"strength {s:.2f}")
    tail = f", {', '.join(extra)}" if extra else ""
    return f"{e['label']} = {what} ({SOURCE_NAME[e['source']]}{tail})"


def group_line(g):
    labels = ", ".join(g.get("labels") or []) or "nothing sent"
    if g["source"] == "refmod":
        return f"@Mod:{g['name']} -> {' '.join(g.get('first_copy') or []) or '-'}  [{labels}]"
    head = g.get("alias") or g.get("subject") or g.get("role", "reference")
    if g.get("alias") and g.get("subject"):
        head = f"{g['alias']} -> {g['subject']}"
    return f"@Pack:{g['name']} ({g.get('role')} {g.get('role_id')}): {head} -> {labels}"


def reference_map(index, warnings=(), prompt=None, extra=()):
    lines = []
    for e in index["entries"]:
        lines.append(entry_line(e))
    if not lines:
        lines.append("No references.")
    if index.get("hidden"):
        lines.append(f"Media Loader: {index['hidden']} item(s) in hidden blocks, not sent.")
    groups = [g for g in index["groups"]]
    if groups:
        lines.append("")
        for g in groups:
            if not g.get("enabled", True) or not g.get("labels"):
                kind = "RefMod" if g["source"] == "refmod" else "RefPack"
                lines.append(f"{kind} {g['name']}: disabled or weight 0, not sent")
            else:
                lines.append(group_line(g))
    lines.extend(extra)
    if warnings:
        lines.append("")
        lines.extend(f"WARNING: {w}" for w in warnings)
    if prompt:
        lines += ["", "PROMPT", prompt]
    return "\n".join(lines)


def reference_json(index, resolved=None, warnings=(), prompt=None):
    data = dict(index)
    data["mentions"] = list((resolved or {}).get("mentions") or [])
    data["warnings"] = list(warnings)
    if prompt is not None:
        data["prompt"] = prompt
    return json.dumps(data, ensure_ascii=False, indent=1)
