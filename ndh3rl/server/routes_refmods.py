# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
# Portions adapted from Fantastic MiniMax H3 Prompt Builder (MIT, Copyright (c) 2026 Adudeguyman),
# neural-dreamer fork commit 1d6378c, web_api.py: the RefMod library routes (list, preview, rename,
# meta, delete, set_preview) and RefMod Stack presets. Changes: /nd_h3rl/ prefix and header via
# auth.guard; presets under <user>/nd_h3rl/refmod_presets.
"""HTTP routes backing the ND H3 RefMod library and RefMod Stack presets."""

import hashlib
import json
import os
import re

from ..common import marks
from ..refmod import library as refmods
from .auth import PREFIX, guard, readonly
from .routes_media import STORE, _storage_base, _contained, _write_json, _read_prompt

def _refmod_preset_dir():
    """Saved RefMod stacks (picks with their weights), beside the media presets."""
    base = _storage_base()
    if not base:
        base = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    path = os.path.join(base, STORE, "refmod_presets")
    os.makedirs(path, exist_ok=True)
    return path


def _refmod_preset_path(name):
    safe = re.sub(r"[^A-Za-z0-9 ._-]+", "_", str(name or "")).strip(" ._-")
    if not safe:
        return None, None
    directory = _refmod_preset_dir()
    path = os.path.join(directory, safe[:80] + ".json")
    if not _contained(path, directory):
        return None, None
    return safe[:80], path


def _clean_picks(picks):
    """The parts of a RefMod stack a preset keeps: what the Prompt Builder
    and the stack node read. Previews and ids are re-derived on load."""
    out = []
    for p in picks if isinstance(picks, list) else []:
        if not isinstance(p, dict):
            continue
        item = {"name": str(p.get("name") or "")[:300], "label": str(p.get("label") or "")[:200],
                "on": p.get("on") is not False}
        for key in ("visual", "audio"):
            ch = p.get(key)
            if not isinstance(ch, dict) or not ch.get("file"):
                continue
            keep = {"file": str(ch["file"])[:300], "kind": str(ch.get("kind") or "")[:16],
                    "mode": "sc" if ch.get("mode") == "sc" else "weight"}
            for k in ("w", "s", "c", "tokens", "seconds"):
                if ch.get(k) is not None:
                    try:
                        keep[k] = float(ch[k])
                    except (TypeError, ValueError):
                        pass
            item[key] = keep
        if "visual" in item or "audio" in item:
            out.append(item)
    return out


def _picks_digest(picks):
    """What the model would receive: files and strengths in send order."""
    canon = [refmods.pick_channels(p) for p in _clean_picks(picks) if p.get("on") is not False]
    blob = json.dumps(canon, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()[:16]


def register(routes):
    from aiohttp import web

    @routes.get(PREFIX + "/refmods")
    @readonly()
    async def refmod_library(request):
        """Every RefMod on disk, paired and costed, for the stack's browser."""
        try:
            data = refmods.with_marks(refmods.scan_library())
            data["pack_installed"] = refmods.origin_module() is not None
            return web.json_response(data, headers={"Cache-Control": "no-store"})
        except Exception as exc:
            return web.json_response({"error": f"scan failed: {exc}"}, status=500)

    @routes.get(PREFIX + "/refmods/preview")
    @readonly()
    async def refmod_preview(request):
        """The image saved beside a RefMod, for its thumbnail."""
        path = refmods.resolve_file(request.query.get("name", ""),
                                    refmods.PREVIEW_EXT)
        if not path:
            return web.json_response({"error": "no preview"}, status=404)
        return web.FileResponse(path, headers={"Cache-Control": "max-age=60"})

    @routes.post(PREFIX + "/refmods/rename")
    @guard()
    async def refmod_rename(request):
        """Move an item (its files, pair suffixes kept) to a new name/folder."""
        try:
            body = await request.json()
            old_name = str(body.get("name") or "")
            old_stem = refmods.item_stem(old_name) if old_name else None
            moved = refmods.rename_item(body.get("files"), body.get("preview"),
                                        body.get("new_name", ""))
            # The marks follow the files: <search dir>/<old name> -> <search dir>/<new name>.
            if old_stem and old_stem.replace("\\", "/").endswith(old_name):
                root = old_stem[:len(old_stem) - len(old_name)]
                marks.move(old_stem, root + refmods.sanitize_name(body.get("new_name", ""), folder=True))
            return web.json_response({"moved": moved})
        except (ValueError, FileNotFoundError, FileExistsError) as exc:
            return web.json_response({"error": str(exc)}, status=400)
        except Exception as exc:
            return web.json_response({"error": f"rename failed: {exc}"}, status=500)

    @routes.post(PREFIX + "/refmods/meta")
    @guard()
    async def refmod_meta(request):
        """Rewrite description / concept_type in each file's header."""
        try:
            body = await request.json()
            fields = {}
            if "description" in body:
                fields["description"] = str(body.get("description") or "")[:2000]
            if "concept_type" in body:
                fields["concept_type"] = str(body.get("concept_type") or "generic")[:40]
            if "subject_name" in body:
                fields["subject_name"] = refmods.clean_subject_name(body.get("subject_name"))
            for key in ("appearance", "voice_description", "retained_attributes"):
                if key in body:
                    fields[key] = refmods.clean_description(body.get(key), key.replace("_", " "))
            refmods.rewrite_meta(body.get("files"), **fields)
            return web.json_response({"ok": True})
        except (ValueError, FileNotFoundError) as exc:
            return web.json_response({"error": str(exc)}, status=400)
        except Exception as exc:
            return web.json_response({"error": f"update failed: {exc}"}, status=500)

    @routes.post(PREFIX + "/refmods/delete")
    @guard()
    async def refmod_delete(request):
        try:
            body = await request.json()
            stem = refmods.item_stem(str(body.get("name") or "")) if body.get("name") else None
            removed = refmods.delete_item(body.get("files"), body.get("preview"))
            if stem:
                marks.drop(stem)
            return web.json_response({"removed": removed})
        except (ValueError, FileNotFoundError) as exc:
            return web.json_response({"error": str(exc)}, status=400)
        except Exception as exc:
            return web.json_response({"error": f"delete failed: {exc}"}, status=500)

    @routes.post(PREFIX + "/refmods/nsfw")
    @guard()
    async def refmod_nsfw(request):
        """Mark or unmark a RefMod NSFW: `<name>.nd.json` beside its files (R2-7)."""
        try:
            body = await request.json()
            stem = refmods.item_stem(str(body.get("name") or ""))
            if not stem:
                return web.json_response({"error": "no such RefMod"}, status=404)
            return web.json_response({"name": body.get("name"), "nsfw": marks.set_nsfw(stem, bool(body.get("nsfw")))})
        except Exception as exc:
            return web.json_response({"error": f"mark failed: {exc}"}, status=500)

    @routes.post(PREFIX + "/refmods/set_preview")
    @guard(json_only=False)
    async def refmod_set_preview(request):
        """Multipart: `stem` (relative name) + `file` (an image) -> <stem>.png."""
        try:
            reader = await request.multipart()
            stem, data = "", None
            field = await reader.next()
            while field is not None:
                if field.name == "stem":
                    stem = (await field.text()).strip()
                elif field.name == "file":
                    chunks = []
                    total = 0
                    while True:
                        chunk = await field.read_chunk()
                        if not chunk:
                            break
                        total += len(chunk)
                        if total > 32 << 20:
                            return web.json_response({"error": "image too large"}, status=413)
                        chunks.append(chunk)
                    data = b"".join(chunks)
                field = await reader.next()
            if not data:
                return web.json_response({"error": "no image"}, status=400)
            saved = refmods.set_preview(stem, data)
            return web.json_response({"preview": saved})
        except (ValueError, FileNotFoundError) as exc:
            return web.json_response({"error": str(exc)}, status=400)
        except Exception as exc:
            return web.json_response({"error": f"preview failed: {exc}"}, status=500)

    def _refmod_names():
        base = _refmod_preset_dir()
        try:
            return sorted((f[:-5] for f in os.listdir(base) if f.endswith(".json")), key=str.lower)
        except Exception:
            return []

    @routes.get(PREFIX + "/refmod_presets")
    @readonly()
    async def list_refmod_presets(request):
        entries, categories = [], set()
        base = _refmod_preset_dir()
        for n in _refmod_names():
            data = _read_prompt(os.path.join(base, n + ".json")) or {}
            cat = (data.get("category") or "").strip()
            if cat:
                categories.add(cat)
            picks = [p for p in (data.get("picks") or []) if isinstance(p, dict)]
            entries.append({"name": n, "category": cat, "count": len(picks),
                            "on": sum(1 for p in picks if p.get("on") is not False)})
        return web.json_response({"presets": entries, "categories": sorted(categories, key=str.lower)})

    @routes.post(PREFIX + "/refmod_presets/save")
    @guard()
    async def save_refmod_preset(request):
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"error": "expected JSON body"}, status=400)
        name, path = _refmod_preset_path(body.get("name"))
        if not path:
            return web.json_response({"error": "give the preset a name"}, status=400)
        if not isinstance(body.get("picks"), list):
            return web.json_response({"error": "picks must be a list"}, status=400)
        picks = _clean_picks(body["picks"])
        previous = _read_prompt(path) or {}
        category = body.get("category")
        if category is None:
            category = previous.get("category") or ""
        record = {"version": 1, "picks": picks, "category": str(category).strip()}
        try:
            _write_json(path, record)
        except Exception as exc:
            return web.json_response({"error": f"save failed: {exc}"}, status=500)
        return web.json_response({"name": name, "count": len(picks), "category": record["category"],
                                  "digest": _picks_digest(picks)})

    @routes.post(PREFIX + "/refmod_presets/meta")
    @guard()
    async def refmod_preset_meta(request):
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"error": "expected JSON body"}, status=400)
        name, path = _refmod_preset_path(body.get("name"))
        if not path or not os.path.exists(path):
            return web.json_response({"error": "preset not found"}, status=404)
        data = _read_prompt(path)
        if not data:
            return web.json_response({"error": "preset unreadable"}, status=500)
        data["category"] = str(body.get("category") or "").strip()
        try:
            _write_json(path, data)
        except Exception as exc:
            return web.json_response({"error": f"save failed: {exc}"}, status=500)
        return web.json_response({"name": name, "category": data["category"]})

    @routes.post(PREFIX + "/refmod_presets/category")
    @guard()
    async def refmod_preset_category(request):
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"error": "expected JSON body"}, status=400)
        src_cat = (body.get("from") or "").strip()
        dst_cat = (body.get("to") or "").strip()
        if not src_cat:
            return web.json_response({"error": "missing category"}, status=400)
        base = _refmod_preset_dir()
        changed = 0
        for n in _refmod_names():
            p = os.path.join(base, n + ".json")
            data = _read_prompt(p)
            if not data or (data.get("category") or "").strip() != src_cat:
                continue
            data["category"] = dst_cat
            try:
                _write_json(p, data)
                changed += 1
            except Exception:
                pass
        return web.json_response({"changed": changed})

    @routes.post(PREFIX + "/refmod_presets/match")
    @guard()
    async def match_refmod_preset(request):
        """Which saved preset, if any, IS this stack? Compared on what the
        model receives, so weights count and switched-off picks don't."""
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"error": "expected JSON body"}, status=400)
        if not isinstance(body.get("picks"), list):
            return web.json_response({"error": "picks must be a list"}, status=400)
        want = _picks_digest(body["picks"])
        base = _refmod_preset_dir()
        for n in _refmod_names():
            data = _read_prompt(os.path.join(base, n + ".json")) or {}
            if _picks_digest(data.get("picks")) == want:
                return web.json_response({"name": n, "digest": want})
        return web.json_response({"name": None, "digest": want})

    @routes.post(PREFIX + "/refmod_presets/load")
    @guard()
    async def load_refmod_preset(request):
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"error": "expected JSON body"}, status=400)
        name, path = _refmod_preset_path(body.get("name"))
        if not path or not os.path.exists(path):
            return web.json_response({"error": "preset not found"}, status=404)
        data = _read_prompt(path)
        picks = data.get("picks") if isinstance(data, dict) else None
        if not isinstance(picks, list):
            return web.json_response({"error": "preset has no picks"}, status=500)
        # Previews and token costs come from the library as it stands now;
        # files that have gone are reported rather than failing at queue time.
        library = {}
        try:
            for it in refmods.scan_library()["items"]:
                for k in ("visual", "audio"):
                    if it.get(k):
                        library[it[k]["file"]] = (it, it[k])
        except Exception:
            library = {}
        kept, missing = [], []
        for p in _clean_picks(picks):
            gone = []
            for k in ("visual", "audio"):
                ch = p.get(k)
                if not ch:
                    continue
                hit = library.get(ch["file"])
                if hit:
                    it, lc = hit
                    ch["kind"] = lc.get("kind") or ch.get("kind")
                    ch["tokens"] = lc.get("tokens", 0)
                    if lc.get("seconds") is not None:
                        ch["seconds"] = lc["seconds"]
                    p["preview"] = it.get("preview")
                elif not refmods.resolve_file(ch["file"], (".safetensors",)):
                    gone.append(ch["file"])
            if gone:
                missing.extend(gone)
                p["missing"] = gone
            kept.append(p)
        return web.json_response({"name": name, "picks": kept, "missing": missing,
                                 "category": (data.get("category") or "").strip(),
                                 "digest": _picks_digest(picks)})

    @routes.post(PREFIX + "/refmod_presets/delete")
    @guard()
    async def delete_refmod_preset(request):
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"error": "expected JSON body"}, status=400)
        name, path = _refmod_preset_path(body.get("name"))
        if not path or not os.path.exists(path):
            return web.json_response({"error": "preset not found"}, status=404)
        if not _contained(path, _refmod_preset_dir()):
            return web.json_response({"error": "refused"}, status=400)
        try:
            os.remove(path)
        except Exception as exc:
            return web.json_response({"error": f"delete failed: {exc}"}, status=500)
        return web.json_response({"deleted": name})
