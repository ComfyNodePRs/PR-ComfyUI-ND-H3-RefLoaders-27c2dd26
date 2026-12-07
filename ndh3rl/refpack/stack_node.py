# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
# Built on ComfyUI-RefPacks / ComfyUI-MiniMax-H3-RefPacks (MIT, BExplains): Load RefPack, Add RefPack,
# Load RefPacks References and Merge RefPack Bundles, folded into one stack. New in ND H3: per-row
# weight (strength up to 1, copies above, a softened partial copy), on/off, scene rows, chaining.
"""ND H3 RefPack Stack: saved RefPacks and scenes picked in the panel, emitted as one BEXPLAINS_REFERENCES."""
import json

from .. import CATEGORY
from .library import SET_TYPE, load_named, load_scene, pack_path, references_path, file_stamp
from .set_core import ROLES, add_pack, empty_set, merge_bundles, validate_references
from .weight import weighted_group

# Which roles each pack kind may take (BExplains add_pack rules), for the panel and early errors.
ROLES_FOR = {
    "image": ("subject", "character", "item", "outfit", "location", "style", "reference"),
    "video": ("video", "motion", "reference"),
    "audio": ("audio", "reference"),
}
DEFAULT_ROLE = {"image": "character", "video": "video", "audio": "audio"}


def parse_state(stack_state):
    try:
        state = json.loads(stack_state or "{}")
    except Exception:
        raise ValueError("RefPack Stack state is corrupt; clear the node and pick again.")
    if isinstance(state, list):
        state = {"rows": state}
    if not isinstance(state, dict) or not isinstance(state.get("rows", []), list):
        raise ValueError("RefPack Stack state is corrupt; clear the node and pick again.")
    rows = []
    for r in state.get("rows") or []:
        if not isinstance(r, dict) or not r.get("file") or r.get("on") is False:
            continue
        try:
            w = float(r.get("weight", 1.0))
        except (TypeError, ValueError):
            w = 1.0
        if not w > 0:
            continue
        rows.append({"uid": r.get("uid"), "type": r.get("type") or "pack", "file": str(r["file"]),
                     "role": r.get("role") or "", "role_id": int(r.get("role_id") or 0), "weight": min(10.0, w)})
    return rows


def pack_kind(pack):
    kinds = {e["kind"] for e in pack["entries"]}
    return next(iter(kinds)) if len(kinds) == 1 else "mixed"


def add_row(references, row, pack):
    kind = pack_kind(pack)
    meta = pack.get("ndh3rl_meta") or {}
    saved = meta.get("ref_type")
    if saved and kind in ROLES_FOR and saved not in ROLES_FOR[kind]:
        saved = None
    role = row["role"] or saved or DEFAULT_ROLE.get(kind, "reference")
    if role not in ROLES:
        raise ValueError(f"Unknown role {role!r} for RefPack {row['file']}.")
    if kind in ROLES_FOR and role not in ROLES_FOR[kind]:
        raise ValueError(f"RefPack {row['file']} holds {kind} references; the {role} role takes "
                         + ("pictures." if role in ROLES_FOR["image"] else "videos." if role in ("video", "motion")
                            else "audio."))
    out = add_pack(pack, references, role, row["role_id"])
    group = weighted_group(out["groups"][-1], row["weight"], row["uid"])
    if group is not None and meta:
        group["ndh3rl"]["meta"] = dict(meta)
    out["groups"][-1] = group
    return out


def build(rows, references=None, loader=load_named, scene_loader=load_scene):
    refs = references if references is not None else empty_set()
    for row in rows:
        if row["type"] == "scene":
            scene = scene_loader(row["file"])
            if row["weight"] != 1.0:
                scene = dict(scene)
                scene["groups"] = [g2 for g2 in (weighted_group(g, row["weight"], row["uid"]) for g in scene["groups"])
                                   if g2 is not None]
            refs = scene if not refs["groups"] else merge_bundles([refs, scene])
        else:
            refs = add_row(refs, row, loader(row["file"]))
    return validate_references(refs) if refs["groups"] else refs


class NDH3RefPackStack:
    CATEGORY = CATEGORY
    DESCRIPTION = (
        "Pick saved RefPacks (and saved scenes) from a library and send them as one BExplains references "
        "set. Each row has a role, a role id (auto or fixed) and a weight: up to 1 is strength, above 1 "
        "adds copies, a fraction softens the last copy. Wire 'refpacks' to ND H3 Ref Encode, a Collector "
        "or BExplains nodes.")
    RETURN_TYPES = (SET_TYPE,)
    RETURN_NAMES = ("refpacks",)
    FUNCTION = "load"

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {"stack_state": ("STRING", {"multiline": False, "default": "{}"})},
            "optional": {"refpacks": (SET_TYPE, {"tooltip": "Another stack to append to; its groups come first."})},
        }

    @classmethod
    def VALIDATE_INPUTS(cls, stack_state="{}"):
        try:
            rows = parse_state(stack_state)
            for r in rows:
                path = references_path(r["file"]) if r["type"] == "scene" else pack_path(r["file"])
                if not path.exists():
                    return f"RefPack '{r['file']}' was not found under models/refpacks. Pick it again."
        except ValueError as exc:
            return str(exc)
        return True

    @classmethod
    def IS_CHANGED(cls, stack_state="{}", **kwargs):
        stamps = [stack_state]
        try:
            for r in parse_state(stack_state):
                path = references_path(r["file"]) if r["type"] == "scene" else pack_path(r["file"])
                stamps.append((r["file"], file_stamp(path)))
        except Exception:
            pass
        return json.dumps(stamps, default=str)

    def load(self, stack_state="{}", refpacks=None):
        rows = parse_state(stack_state)
        refs = build(rows, refpacks)
        summary = ", ".join(f"{r['file']}@{r['weight']:g}" for r in rows) or "nothing picked"
        print(f"[ND H3 RefPack Stack] {summary}"
              + (f" ({len(refpacks['groups'])} upstream groups first)" if refpacks else ""))
        return (refs,)


NODE_CLASS_MAPPINGS = {"NDH3RefPackStack": NDH3RefPackStack}
NODE_DISPLAY_NAME_MAPPINGS = {"NDH3RefPackStack": "ND H3 RefPack Stack"}
