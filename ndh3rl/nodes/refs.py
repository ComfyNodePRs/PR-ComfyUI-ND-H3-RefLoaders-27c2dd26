# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""ND_H3_REFS: one bundle carrying the media, the RefMods and the RefPacks
with their shared index (numbered once, reused by Prompt, Map and Encode).

    {"version": 1, "media": H3_REFS | None, "mods": H3_REF_MODS | None,
     "refpacks": BEXPLAINS_REFERENCES | None, "index": RefIndex, "prompt": str | None}
"""
from ..refindex.adapters import describe
from ..refindex.numbering import number

REFS_TYPE = "ND_H3_REFS"
MEDIA_TYPE = "H3_REFS"
MODS_TYPE = "H3_REF_MODS"
PACKS_TYPE = "BEXPLAINS_REFERENCES"
MENTION_TYPE = "ND_H3_MENTION_TEXT"
#: Reference Prompt's single output (D11.11): the refs bundle with the resolved prompt and its map.
PROMPT_PACK_TYPE = "ND_H3_PROMPT_PACK"
#: Inputs that take a refs bundle also take a prompt pack (a pack is a refs bundle plus two keys).
REFS_OR_PACK = REFS_TYPE + "," + PROMPT_PACK_TYPE
PART = {"media": "Media", "mods": "RefMods", "refpacks": "RefPacks"}


def has_packs(refpacks):
    return isinstance(refpacks, dict) and bool(refpacks.get("groups"))


def index_of(media=None, mods=None, refpacks=None, task="h3_video"):
    return number(describe(media, mods, refpacks if has_packs(refpacks) else None, task))


def make_refs(media=None, mods=None, refpacks=None, task="h3_video", prompt=None):
    return {"version": 1, "media": media, "mods": mods, "refpacks": refpacks if has_packs(refpacks) else None,
            "index": index_of(media, mods, refpacks, task), "prompt": prompt}


def make_prompt_pack(bundle, prompt, reference_map_text):
    """A prompt pack is a refs bundle (so every refs input reads it as-is) marked as a pack."""
    pack = dict(bundle)
    pack.update({"prompt": prompt, "reference_map": reference_map_text, "prompt_pack": 1})
    return pack


def is_prompt_pack(value):
    return is_refs(value) and value.get("prompt_pack") == 1


def unpack(pack):
    """-> (prompt, refs, reference_map) of a prompt pack."""
    if not is_prompt_pack(pack):
        raise ValueError("'prompt_pack' is not an ND H3 prompt pack (connect a Reference Prompt).")
    refs = {k: v for k, v in pack.items() if k not in ("reference_map", "prompt_pack")}
    return pack.get("prompt") or "", refs, pack.get("reference_map") or ""


def is_refs(value):
    return isinstance(value, dict) and value.get("version") == 1 and "index" in value


def sources(refs=None, media=None, mods=None, refpacks=None):
    """The three parts, each from its own input when wired, else from `refs`.
    A wired input that replaces a non-empty part of `refs` gives a warning."""
    if refs is not None and not is_refs(refs):
        raise ValueError("'refs' is not an ND H3 references bundle (connect a Reference Collector or Reference Prompt).")
    out, warnings = {}, []
    given = {"media": media, "mods": mods, "refpacks": refpacks}
    for key, value in given.items():
        inherited = (refs or {}).get(key)
        if value is not None:
            if inherited:
                warnings.append(f"{PART[key]} input overrides the {PART[key].lower()} inside 'refs'.")
            out[key] = value
        else:
            out[key] = inherited
    if out["refpacks"] is not None and not has_packs(out["refpacks"]):
        out["refpacks"] = None
    return out["media"], out["mods"], out["refpacks"], warnings


def counts_of(items):
    out = {"image": 0, "video": 0, "audio": 0}
    for i in items:
        out[i["type"]] = out.get(i["type"], 0) + 1
    return out


def labels_of(counts):
    name = {"image": "Picture", "video": "Video", "audio": "Audio"}
    return [f"<{name[k]} {n}>" for k, c in counts.items() for n in range(1, c + 1)]
