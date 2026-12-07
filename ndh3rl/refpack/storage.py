# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
# Portions adapted from ComfyUI-RefPacks (MIT, Copyright (c) 2026 Bjørn Furuknap),
# commit 8864c32, storage.py. Changes: imports; ND H3 fit settings in a separate metadata key.
"""Non-pickle, atomic, versioned reference containers."""
import json
import os
from pathlib import Path
import tempfile

from safetensors import safe_open
from safetensors.torch import save_file

from .set_core import FORMAT, VERSION, validate_pack, validate_references

META_KEY = "bexplains_refpack"
FIT_KEY = "ndh3rl_fit"   # ND H3: Image Fit settings of a pack; BExplains ignores unknown keys
META2_KEY = "ndh3rl_meta"  # ND H3 0.1.1: reference type and subject descriptions (refpack/meta.py)


def save_pack(pack, destination, overwrite=False, fit=None, meta=None):
    validate_pack(pack)
    destination = Path(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists() and not overwrite:
        raise ValueError(f"{destination.name} already exists. Enable overwrite or choose a different name.")
    tensors, manifest = {}, {k: v for k, v in pack.items() if k != "entries"}
    manifest["entries"] = []
    for i, e in enumerate(pack["entries"]):
        record = {k: v for k, v in e.items() if k not in ("latent", "vision", "audio_latent")}
        for field in ("latent", "vision", "audio_latent"):
            if field not in e:
                continue
            key = f"references.{i}.{field}"
            tensors[key] = e[field].detach().cpu().contiguous().clone()
            record[field + "_key"] = key
        manifest["entries"].append(record)
    metadata = {META_KEY: json.dumps(manifest, ensure_ascii=False)}
    if fit:
        metadata[FIT_KEY] = json.dumps(fit)
    if meta:
        metadata[META2_KEY] = json.dumps(meta, ensure_ascii=False)
    return _write_container(tensors, metadata, destination, overwrite)


def read_meta(source):
    """The ND H3 metadata saved with a pack (type, subject name, descriptions), or {}."""
    try:
        with safe_open(str(source), framework="pt", device="cpu") as f:
            raw = (f.metadata() or {}).get(META2_KEY)
        value = json.loads(raw) if raw else {}
        return value if isinstance(value, dict) else {}
    except Exception:
        return {}


def rewrite_meta(source, meta):
    """Replace a pack's ND H3 metadata in place (atomic; tensors and other keys kept)."""
    source = Path(source)
    with safe_open(str(source), framework="pt", device="cpu") as f:
        metadata = dict(f.metadata() or {})
        tensors = {k: f.get_tensor(k).clone() for k in f.keys()}   # no mmap kept open (Windows)
    if META_KEY not in metadata:
        raise ValueError("Not a RefPack.")
    if meta:
        metadata[META2_KEY] = json.dumps(meta, ensure_ascii=False)
    else:
        metadata.pop(META2_KEY, None)
    return _write_container(tensors, metadata, source, True)


def read_fit(source):
    """The ND H3 Image Fit settings saved with a pack, or {} (BExplains packs)."""
    try:
        with safe_open(str(source), framework="pt", device="cpu") as f:
            raw = (f.metadata() or {}).get(FIT_KEY)
        value = json.loads(raw) if raw else {}
        return value if isinstance(value, dict) else {}
    except Exception:
        return {}


def load_pack(source):
    with safe_open(str(source), framework="pt", device="cpu") as f:
        raw = (f.metadata() or {}).get(META_KEY)
        if raw is None:
            raise ValueError("This is not a BExplains RefPack. For an older RefMod, use Import H3 RefMod and save the converted pack once.")
        manifest = json.loads(raw)
        if manifest.get("format") != FORMAT or manifest.get("version") != VERSION:
            raise ValueError("Unsupported RefPack format or version.")
        entries = []
        for record in manifest.get("entries", []):
            e = dict(record)
            for field in ("latent", "vision", "audio_latent"):
                if field + "_key" not in e:
                    continue
                key = e.pop(field + "_key")
                e[field] = f.get_tensor(key).clone()
            entries.append(e)
    manifest["entries"] = entries
    return validate_pack(manifest)


REFERENCES_META_KEY = "bexplains_references"
REFERENCES_FORMAT = "bexplains.references"
REFERENCES_VERSION = 1
REFERENCES_SUFFIX = ".references.safetensors"
TENSOR_FIELDS = ("latent", "vision", "audio_latent")


def _write_container(tensors, metadata, destination, overwrite):
    destination = Path(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists() and not overwrite:
        raise ValueError(f"{destination.name} already exists. Enable overwrite or choose a different name.")
    fd, temporary = tempfile.mkstemp(prefix=".refpack-", suffix=".tmp", dir=destination.parent)
    os.close(fd)
    try:
        save_file(tensors, temporary, metadata=metadata)
        # Explicit overwrite is required; avoid silently replacing a concurrently saved file.
        if overwrite:
            os.replace(temporary, destination)
        else:
            os.link(temporary, destination)
            os.unlink(temporary)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
    return str(destination)


def save_references(references, destination, overwrite=False):
    """Embed the entire ordered reference set and tensors in one independent file."""
    validate_references(references)
    tensors = {}
    stored = {k: v for k, v in references.items() if k != "groups"}
    stored["groups"] = []
    for gi, group in enumerate(references["groups"]):
        saved_group = {k: v for k, v in group.items() if k != "entries"}
        saved_group["entries"] = []
        for ei, entry in enumerate(group["entries"]):
            record = {k: v for k, v in entry.items() if k not in TENSOR_FIELDS}
            for field in TENSOR_FIELDS:
                if field not in entry:
                    continue
                key = f"groups.{gi}.entries.{ei}.{field}"
                tensors[key] = entry[field].detach().cpu().contiguous().clone()
                record[field + "_key"] = key
            saved_group["entries"].append(record)
        stored["groups"].append(saved_group)
    manifest = {"format": REFERENCES_FORMAT, "version": REFERENCES_VERSION,
                "name": Path(destination).name.removesuffix(REFERENCES_SUFFIX), "references": stored}
    return _write_container(tensors, {REFERENCES_META_KEY: json.dumps(manifest, ensure_ascii=False)}, destination, overwrite)


def load_references(source):
    with safe_open(str(source), framework="pt", device="cpu") as f:
        raw = (f.metadata() or {}).get(REFERENCES_META_KEY)
        if raw is None:
            raise ValueError("This is not a saved RefPacks reference set. Use Load RefPack for individual packs.")
        manifest = json.loads(raw)
        if manifest.get("format") != REFERENCES_FORMAT or manifest.get("version") != REFERENCES_VERSION:
            raise ValueError("Unsupported RefPacks reference-set format or version.")
        stored = manifest.get("references")
        if not isinstance(stored, dict) or not isinstance(stored.get("groups"), list):
            raise ValueError("Invalid reference-set manifest.")
        for group in stored["groups"]:
            for entry in group.get("entries", []):
                for field in TENSOR_FIELDS:
                    key = entry.pop(field + "_key", None)
                    if key is not None:
                        entry[field] = f.get_tensor(key).clone()
    return validate_references(stored)
