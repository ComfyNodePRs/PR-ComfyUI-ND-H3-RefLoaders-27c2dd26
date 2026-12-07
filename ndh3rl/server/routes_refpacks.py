# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""HTTP routes backing the ND H3 RefPack library and RefPack Stack presets.

Listing reads only safetensors headers (no torch): kind, entry count and
shapes, Image fit, preview. Rename / delete move or remove a pack together
with its preview image. Presets are saved RefPack Stack rows.
"""
import json
import os
import struct
import time
from pathlib import Path

from ..common import marks
from .auth import PREFIX, guard, readonly
from .routes_media import STORE, _storage_base, _contained, _write_json, _read_prompt

META_KEY = "bexplains_refpack"
FIT_KEY = "ndh3rl_fit"
META2_KEY = "ndh3rl_meta"
SCENE_KEY = "bexplains_references"
SCENE_SUFFIX = ".references.safetensors"
ROLES_FOR = {
    "image": ["subject", "character", "item", "outfit", "location", "style", "reference"],
    "video": ["video", "motion", "reference"],
    "audio": ["audio", "reference"],
}


def roots():
    """(packs root, scenes root) under models/refpacks."""
    from ..refpack.library import ROOT, REFERENCES_ROOT
    return Path(ROOT), Path(REFERENCES_ROOT)


def read_header(path):
    with open(path, "rb") as fh:
        n = struct.unpack("<Q", fh.read(8))[0]
        if n > (64 << 20):
            raise ValueError("header too large")
        header = json.loads(fh.read(n))
    return header.get("__metadata__") or {}, header


def shape_of(header, key):
    t = header.get(key) or {}
    return t.get("shape")


def describe_pack(path, rel):
    meta, header = read_header(path)
    raw = meta.get(META_KEY)
    if raw is None:
        return None
    manifest = json.loads(raw)
    entries = []
    for e in manifest.get("entries", []):
        vis = shape_of(header, e.get("vision_key"))
        lat = shape_of(header, e.get("latent_key")) or shape_of(header, e.get("audio_latent_key"))
        entries.append({"kind": e.get("kind"), "vision": vis, "latent": lat,
                        "frames": e.get("frame_count"), "seconds": e.get("duration_seconds")})
    kinds = sorted({e["kind"] for e in entries})
    fit = {}
    try:
        fit = json.loads(meta.get(FIT_KEY) or "{}")
    except Exception:
        fit = {}
    try:
        extra = json.loads(meta.get(META2_KEY) or "{}")
    except Exception:
        extra = {}
    st = os.stat(path)
    stem = os.path.splitext(str(path))[0]
    return {"file": rel, "name": manifest.get("name") or Path(rel).stem, "type": "pack",
            "folder": os.path.dirname(rel), "kind": kinds[0] if len(kinds) == 1 else "mixed",
            "entries": entries, "count": len(entries), "fit": fit,
            "meta": extra if isinstance(extra, dict) else {}, "target": manifest.get("target"),
            "preview": os.path.isfile(stem + ".png"), "preview_v": preview_version(stem),
            "size": st.st_size, "mtime": st.st_mtime,
            "nsfw": marks.is_nsfw(stem),
            "roles": ROLES_FOR.get(kinds[0] if len(kinds) == 1 else "", ["reference"])}


def preview_version(stem):
    """The preview's mtime (0 without one): the library's cache key, so a replaced preview shows at once."""
    try:
        return int(os.stat(stem + ".png").st_mtime_ns // 1_000_000)
    except OSError:
        return 0


def save_preview(path, data):
    """Uploaded image bytes -> `<stem>.png` beside the pack or scene (R3-6), at most 512 px, like a
    RefMod's preview."""
    from PIL import Image
    import io
    im = Image.open(io.BytesIO(data))
    im = im.convert("RGB")
    im.thumbnail((512, 512))
    target = os.path.splitext(str(path))[0] + ".png"
    im.save(target, optimize=True)
    return target


def describe_scene(path, rel):
    meta, _ = read_header(path)
    raw = meta.get(SCENE_KEY)
    if raw is None:
        return None
    data = json.loads(raw)
    data = data.get("references") or data
    groups = [{"role": g.get("role"), "role_id": g.get("role_id"), "name": g.get("name"),
               "count": len(g.get("entries") or [])} for g in data.get("groups", [])]
    st = os.stat(path)
    return {"file": rel, "name": rel[:-len(SCENE_SUFFIX)], "type": "scene", "folder": os.path.dirname(rel),
            "groups": groups, "count": len(groups), "size": st.st_size, "mtime": st.st_mtime, "kind": "scene",
            "preview": os.path.isfile(os.path.splitext(str(path))[0] + ".png"),
            "preview_v": preview_version(os.path.splitext(str(path))[0]),
            "nsfw": marks.is_nsfw(os.path.splitext(str(path))[0])}


def scan():
    packs_root, scenes_root = roots()
    packs, scenes, folders = [], [], set()
    if packs_root.is_dir():
        for dirpath, dirnames, files in os.walk(packs_root):
            if Path(dirpath).resolve() == scenes_root.resolve() or Path(dirpath).resolve().is_relative_to(scenes_root.resolve()):
                dirnames[:] = []
                continue
            rel_dir = os.path.relpath(dirpath, packs_root).replace("\\", "/")
            if rel_dir != ".":
                folders.add(rel_dir)
            for f in sorted(files):
                if not f.endswith(".safetensors") or f.endswith(SCENE_SUFFIX):
                    continue
                rel = (f if rel_dir == "." else f"{rel_dir}/{f}")
                try:
                    d = describe_pack(os.path.join(dirpath, f), rel)
                except Exception as exc:
                    d = {"file": rel, "name": Path(f).stem, "type": "pack", "error": str(exc)}
                if d:
                    packs.append(d)
    if scenes_root.is_dir():
        for dirpath, _d, files in os.walk(scenes_root):
            rel_dir = os.path.relpath(dirpath, scenes_root).replace("\\", "/")
            for f in sorted(files):
                if f.endswith(SCENE_SUFFIX):
                    rel = (f if rel_dir == "." else f"{rel_dir}/{f}")
                    try:
                        d = describe_scene(os.path.join(dirpath, f), rel)
                    except Exception as exc:
                        d = {"file": rel, "name": f, "type": "scene", "error": str(exc)}
                    if d:
                        scenes.append(d)
    return {"packs": packs, "scenes": scenes, "folders": sorted(folders), "roles_for": ROLES_FOR}


def resolve(rel, scene=False):
    packs_root, scenes_root = roots()
    root = scenes_root if scene else packs_root
    rel = str(rel or "").replace("\\", "/")
    if not rel or rel.startswith("/") or ".." in rel.split("/"):
        return None
    path = (root / rel).resolve()
    return path if path.is_relative_to(root.resolve()) else None


def preset_dir():
    base = _storage_base() or os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    path = os.path.join(base, STORE, "refpack_presets")
    os.makedirs(path, exist_ok=True)
    return path


def preset_path(name):
    name = "".join(c for c in str(name or "").strip() if c.isalnum() or c in " ._-()+").strip(" .")[:80]
    if not name:
        return "", None
    path = os.path.join(preset_dir(), name + ".json")
    return (name, path) if _contained(path, preset_dir()) else ("", None)


def register(routes):
    from aiohttp import web

    def bad(msg, status=400):
        return web.json_response({"error": msg}, status=status)

    @routes.get(PREFIX + "/refpacks")
    @readonly()
    async def refpack_library(request):
        return web.json_response(scan(), headers={"Cache-Control": "no-store"})

    @routes.get(PREFIX + "/refpacks/preview")
    @readonly()
    async def refpack_preview(request):
        path = resolve(request.query.get("file"), request.query.get("type") == "scene")
        if path is None:
            return bad("bad file", 404)
        png = os.path.splitext(str(path))[0] + ".png"
        if not os.path.isfile(png):
            return bad("no preview", 404)
        return web.FileResponse(png, headers={"Cache-Control": "no-cache"})

    @routes.post(PREFIX + "/refpacks/set_preview")
    @guard(json_only=False)
    async def refpack_set_preview(request):
        """Multipart: `file` (the pack or scene, relative), `type`, `image` -> `<stem>.png` (R3-6)."""
        try:
            reader = await request.multipart()
        except Exception:
            return bad("expected multipart form data")
        rel, kind, data = "", "pack", None
        field = await reader.next()
        while field is not None:
            if field.name == "file":
                rel = (await field.text()).strip()
            elif field.name == "type":
                kind = (await field.text()).strip()
            elif field.name == "image":
                chunks, total = [], 0
                while True:
                    chunk = await field.read_chunk()
                    if not chunk:
                        break
                    total += len(chunk)
                    if total > 32 << 20:
                        return bad("image too large", 413)
                    chunks.append(chunk)
                data = b"".join(chunks)
            field = await reader.next()
        path = resolve(rel, kind == "scene")
        if path is None or not path.is_file():
            return bad("no such RefPack", 404)
        if not data:
            return bad("no image")
        try:
            save_preview(path, data)
        except Exception as exc:
            return bad(f"not an image: {exc}")
        return web.json_response({"ok": True, "preview_v": preview_version(os.path.splitext(str(path))[0])})

    @routes.post(PREFIX + "/refpacks/rename")
    @guard()
    async def refpack_rename(request):
        body = await request.json()
        scene = body.get("type") == "scene"
        src, dst = resolve(body.get("file"), scene), resolve(body.get("to"), scene)
        if src is None or dst is None or not src.is_file():
            return bad("pick an existing file and a new name inside models/refpacks")
        if not str(dst).endswith(SCENE_SUFFIX if scene else ".safetensors"):
            dst = Path(str(dst) + (SCENE_SUFFIX if scene else ".safetensors"))
        if dst.exists():
            return bad(f"{dst.name} already exists")
        dst.parent.mkdir(parents=True, exist_ok=True)
        os.replace(src, dst)
        for ext in (".png", marks.SUFFIX):
            a, b = os.path.splitext(str(src))[0] + ext, os.path.splitext(str(dst))[0] + ext
            if os.path.isfile(a):
                os.replace(a, b)
        return web.json_response({"ok": True})

    @routes.post(PREFIX + "/refpacks/meta")
    @guard()
    async def refpack_meta(request):
        body = await request.json()
        path = resolve(body.get("file"))
        if path is None or not path.is_file():
            return bad("no such file", 404)
        from ..refpack.meta import clean_meta
        from ..refpack.storage import rewrite_meta
        try:
            meta = clean_meta(body.get("meta") or {})
            kinds = {e["kind"] for e in (describe_pack(path, body.get("file")) or {}).get("entries", [])}
            kind = next(iter(kinds)) if len(kinds) == 1 else ""
            if meta.get("ref_type") and kind in ROLES_FOR and meta["ref_type"] not in ROLES_FOR[kind]:
                raise ValueError(f"type {meta['ref_type']} does not take {kind} references")
            rewrite_meta(path, meta)
        except ValueError as exc:
            return bad(str(exc))
        return web.json_response({"ok": True, "meta": meta})

    @routes.post(PREFIX + "/refpacks/delete")
    @guard()
    async def refpack_delete(request):
        body = await request.json()
        scene = body.get("type") == "scene"
        path = resolve(body.get("file"), scene)
        if path is None or not path.is_file():
            return bad("no such file", 404)
        os.remove(path)
        png = os.path.splitext(str(path))[0] + ".png"
        if os.path.isfile(png):
            os.remove(png)
        marks.drop(os.path.splitext(str(path))[0])
        return web.json_response({"ok": True})

    @routes.post(PREFIX + "/refpacks/nsfw")
    @guard()
    async def refpack_nsfw(request):
        """Mark or unmark a RefPack or scene NSFW: `<stem>.nd.json` beside it (R2-7)."""
        body = await request.json()
        path = resolve(body.get("file"), body.get("type") == "scene")
        if path is None or not path.is_file():
            return bad("no such file", 404)
        on = marks.set_nsfw(os.path.splitext(str(path))[0], bool(body.get("nsfw")))
        return web.json_response({"file": body.get("file"), "nsfw": on})

    # Presets (0.1.2, D11.6): the RefMod Stack's preset API — categories, filing, rename/clear a category.
    def preset_names():
        return sorted((f[:-5] for f in os.listdir(preset_dir()) if f.endswith(".json")), key=str.lower)

    @routes.get(PREFIX + "/refpack_presets")
    @readonly()
    async def refpack_presets(request):
        out, cats = [], set()
        for n in preset_names():
            data = _read_prompt(os.path.join(preset_dir(), n + ".json")) or {}
            rows = [r for r in (data.get("rows") or []) if isinstance(r, dict)]
            cat = str(data.get("category") or "").strip()
            if cat:
                cats.add(cat)
            out.append({"name": n, "category": cat, "count": len(rows), "on": sum(1 for r in rows if r.get("on") is not False)})
        return web.json_response({"presets": out, "names": [e["name"] for e in out],
                                  "categories": sorted(cats, key=str.lower)})

    @routes.post(PREFIX + "/refpack_presets/save")
    @guard()
    async def refpack_preset_save(request):
        body = await request.json()
        name, path = preset_path(body.get("name"))
        rows = body.get("rows")
        if not path or not isinstance(rows, list):
            return bad("give the preset a name and rows")
        rows = [{k: v for k, v in r.items() if k != "uid"} for r in rows if isinstance(r, dict)]
        category = body.get("category")
        if category is None:
            category = (_read_prompt(path) or {}).get("category", "") if os.path.isfile(path) else ""
        _write_json(path, {"name": name, "rows": rows, "category": str(category or "").strip(), "saved": time.time()})
        return web.json_response({"saved": name, "name": name, "count": len(rows)})

    @routes.post(PREFIX + "/refpack_presets/load")
    @guard()
    async def refpack_preset_load(request):
        body = await request.json()
        name, path = preset_path(body.get("name"))
        data = _read_prompt(path) if path and os.path.isfile(path) else None
        if not data:
            return bad("no such preset", 404)
        return web.json_response({"name": name, "rows": data.get("rows") or [],
                                  "category": str(data.get("category") or "").strip()})

    @routes.post(PREFIX + "/refpack_presets/meta")
    @guard()
    async def refpack_preset_meta(request):
        body = await request.json()
        name, path = preset_path(body.get("name"))
        data = _read_prompt(path) if path and os.path.isfile(path) else None
        if not data:
            return bad("no such preset", 404)
        data["category"] = str(body.get("category") or "").strip()
        _write_json(path, data)
        return web.json_response({"name": name, "category": data["category"]})

    @routes.post(PREFIX + "/refpack_presets/category")
    @guard()
    async def refpack_preset_category(request):
        body = await request.json()
        src, dst = str(body.get("from") or "").strip(), str(body.get("to") or "").strip()
        if not src:
            return bad("missing category")
        changed = 0
        for n in preset_names():
            p = os.path.join(preset_dir(), n + ".json")
            data = _read_prompt(p)
            if not data or str(data.get("category") or "").strip() != src:
                continue
            data["category"] = dst
            _write_json(p, data)
            changed += 1
        return web.json_response({"changed": changed})

    @routes.post(PREFIX + "/refpack_presets/delete")
    @guard()
    async def refpack_preset_delete(request):
        body = await request.json()
        name, path = preset_path(body.get("name"))
        if not path or not os.path.isfile(path):
            return bad("no such preset", 404)
        os.remove(path)
        return web.json_response({"ok": True, "deleted": name})
