# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""llm_context: the references described for a language model writing the
prompt (what each label is, and how to cite it)."""
META_FIELDS = (("concept_type", "Concept"), ("subject_name", "Subject name"), ("appearance", "Appearance"),
               ("voice_description", "Voice"), ("retained_attributes", "Keep"), ("description", "Description"))
# RefPack metadata (refpack/meta.py); the type is the role, already on the line
PACK_FIELDS = tuple(f for f in META_FIELDS if f[0] != "concept_type")


def meta_lines(meta, fields):
    out = []
    for key, title in fields:
        v = " ".join(str((meta or {}).get(key) or "").split())
        if v:
            out.append(f"    {title}: {v}")
    return out


def llm_context(index, style="compact"):
    lines = ["MiniMax H3 references. Cite them by these exact tags in the prompt."]
    for g in index["groups"]:
        if not g.get("labels"):
            continue
        if g["source"] == "refmod":
            tags = " ".join(g.get("first_copy") or [])
            lines.append(f"- {g['name']}: {tags}")
            if style == "detailed":
                lines.extend(meta_lines(g.get("meta"), META_FIELDS))
        else:
            tag = g.get("alias") or g.get("subject") or " ".join(g.get("first_copy") or [])
            lines.append(f"- {g['name']} ({g.get('role')}): {tag}"
                         + (f"  [{', '.join(g['labels'])}]" if style == "detailed" else ""))
            if style == "detailed":
                lines.extend(meta_lines(g.get("meta"), PACK_FIELDS))
    media = [e for e in index["entries"] if e["source"] == "media"]
    if media:
        lines.append("Media:")
        lines.extend(f"- {e['label']}: {e.get('name') or ''}".rstrip() for e in media)
    return "\n".join(lines)
