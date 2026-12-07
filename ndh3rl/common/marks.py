# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""Per-file marks kept beside a RefMod or RefPack in `<stem>.nd.json` (R2-7, D11.7).

The same sidecar the Neural Dreamer LoRA gallery uses ({"nsfw": true}), so the mark travels with the
file and other keys written by other ND tools are kept. A file with no marks left is removed."""
import json
import os

SUFFIX = ".nd.json"


def path_for(stem):
    return str(stem) + SUFFIX


def read(stem):
    try:
        with open(path_for(stem), encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def is_nsfw(stem):
    return read(stem).get("nsfw") is True


def set_nsfw(stem, on):
    """Mark (on=True) or unmark a file. Returns the new flag."""
    data = read(stem)
    if on:
        data["nsfw"] = True
    else:
        data.pop("nsfw", None)
    target = path_for(stem)
    if not data:
        try:
            os.remove(target)
        except FileNotFoundError:
            pass
        return False
    tmp = target + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    os.replace(tmp, target)
    return data.get("nsfw") is True


def move(old_stem, new_stem):
    """Carry the marks along when a file is renamed or moved."""
    src = path_for(old_stem)
    if os.path.isfile(src):
        os.makedirs(os.path.dirname(path_for(new_stem)) or ".", exist_ok=True)
        os.replace(src, path_for(new_stem))


def drop(stem):
    try:
        os.remove(path_for(stem))
    except FileNotFoundError:
        pass
