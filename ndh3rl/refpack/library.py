# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
# Portions adapted from ComfyUI-RefPacks (MIT, Copyright (c) 2026 Bjørn Furuknap), commit 8864c32,
# nodes.py: the models/refpacks folder, path checks and listings. The nodes themselves are replaced
# by ND H3 RefPack Stack / Create / Edit.
"""Where RefPacks live: models/refpacks (the same folder BExplains uses, so
packs are shared both ways) and models/refpacks/references for scenes."""
import time
from pathlib import Path

import folder_paths

from .storage import load_pack, load_references, read_fit, read_meta, REFERENCES_SUFFIX
from ..common.log import log

PACK_TYPE = "BEXPLAINS_REFPACK"
SET_TYPE = "BEXPLAINS_REFERENCES"
FOLDER = "nd_h3rl_refpacks"
REFERENCES_FOLDER = "nd_h3rl_refpacks_references"

ROOT = Path(folder_paths.models_dir) / "refpacks"
REFERENCES_ROOT = ROOT / "references"
try:
    REFERENCES_ROOT.mkdir(parents=True, exist_ok=True)
except OSError:  # read-only models dir: listings are simply empty
    pass
folder_paths.add_model_folder_path(FOLDER, str(ROOT))
folder_paths.add_model_folder_path(REFERENCES_FOLDER, str(REFERENCES_ROOT))


def _inside(root, name, what):
    if not name or Path(name).is_absolute():
        raise ValueError(f"Select a relative file name inside {what}.")
    candidate = (root / name).resolve()
    if not candidate.is_relative_to(root.resolve()):
        raise ValueError(f"Paths must remain inside {what}.")
    return candidate


def pack_path(name):
    return _inside(ROOT, name, "models/refpacks")


def references_path(name):
    return _inside(REFERENCES_ROOT, name, "models/refpacks/references")


def pack_files():
    try:
        names = folder_paths.get_filename_list(FOLDER)
    except Exception:
        names = []
    return sorted({f.replace("\\", "/") for f in names
                   if f.endswith(".safetensors") and not f.endswith(REFERENCES_SUFFIX)
                   and not f.replace("\\", "/").startswith("references/")})


def reference_files():
    try:
        names = folder_paths.get_filename_list(REFERENCES_FOLDER)
    except Exception:
        names = []
    return sorted({f.replace("\\", "/") for f in names if f.endswith(REFERENCES_SUFFIX)})


def load_named(name):
    """A saved pack by its library name, tagged with where it came from."""
    started = time.perf_counter()
    path = pack_path(name)
    pack = load_pack(path)
    pack["source_file"] = name
    fit = read_fit(path)
    if fit:
        pack["ndh3rl_fit"] = fit
    meta = read_meta(path)
    if meta:
        pack["ndh3rl_meta"] = meta
    log(f"loaded RefPack {name}: {time.perf_counter() - started:.3f}s")
    return pack


def load_scene(name):
    return load_references(references_path(name))


def file_stamp(path):
    p = Path(path)
    if not p.exists():
        return "missing"
    s = p.stat()
    return f"{s.st_mtime_ns}:{s.st_size}"
