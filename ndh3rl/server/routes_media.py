# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
# Portions adapted from Fantastic MiniMax H3 Prompt Builder (MIT, Copyright (c) 2026 Adudeguyman),
# neural-dreamer fork commit 1d6378c, web_api.py: the Media Loader routes (upload, the RefMod
# Create tab's upload sweep, extract_audio, bake, browse, mkdir, capabilities) and media presets.
# Changes: /nd_h3rl/ prefix and header via auth.guard; storage under input/nd_h3rl and
# <user>/nd_h3rl/media_presets; no prompt library, drafts, phrases, masks or edit files.
"""HTTP routes backing the ND H3 Media Loader's drag-drop, file picker,
clip editor and media presets."""

import asyncio
import filecmp
import hashlib
import json
import os
import re
import secrets
import time

from ..media import media_io
from .auth import PREFIX, guard, readonly

try:
    import folder_paths
except Exception:  # pragma: no cover
    folder_paths = None

SUBFOLDER = "nd_h3rl/media"
# The RefMod Create tab's own uploads: a RefMod holds all it needs once made,
# so they're deleted then, apart from the Media Loader's files.
REFMOD_UPLOADS = "nd_h3rl/refmod_uploads"
STORE = "nd_h3rl"

IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".tif", ".tiff"}


VIDEO_EXT = {".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v", ".mpg", ".mpeg"}


AUDIO_EXT = {".wav", ".mp3", ".flac", ".ogg", ".m4a", ".aac", ".opus"}


def kind_for(name):
    ext = os.path.splitext(name)[1].lower()
    if ext in IMAGE_EXT:
        return "picture"
    if ext in VIDEO_EXT:
        return "video"
    if ext in AUDIO_EXT:
        return "audio"
    return None


def _safe(name):
    name = os.path.basename(name or "")
    name = re.sub(r"[^A-Za-z0-9._-]+", "_", name).strip("._") or "upload"
    return name[:120]


def _target_dir(sub=SUBFOLDER):
    base = folder_paths.get_input_directory() if folder_paths else "input"
    path = os.path.join(base, sub)
    os.makedirs(path, exist_ok=True)
    return path


def _storage_base():
    """The user-data root every store hangs off: user dir, else output dir,
    else the pack dir (dev fallback — wiped on update, better than nothing)."""
    base = None
    if folder_paths is not None:
        for getter in ("get_user_directory", "get_output_directory"):
            fn = getattr(folder_paths, getter, None)
            if callable(fn):
                try:
                    base = fn()
                    break
                except Exception:
                    continue
    return base


def _preset_dir():
    """Presets live with the user's data so they survive extension updates."""
    base = _storage_base()
    if not base:
        base = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    path = os.path.join(base, STORE, "media_presets")
    os.makedirs(path, exist_ok=True)
    return path


def _pack_version():
    """Version from pyproject.toml, so the UI can report the running build.

    A bug report that says "1.5.4" is only useful if 1.5.4 means one thing;
    reading it from the file the registry publishes keeps them in step.
    """
    try:
        import tomllib
    except Exception:                       # Python < 3.11
        try:
            import tomli as tomllib
        except Exception:
            return "unknown"
    try:
        path = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
                            "pyproject.toml")
        with open(path, "rb") as fh:
            return str(tomllib.load(fh)["project"]["version"])
    except Exception:
        return "unknown"


def _slug(text):
    out = re.sub(r"[^A-Za-z0-9 ._-]+", "_", str(text or "")).strip(" ._-")
    return out[:80] or None


def _contained(path, directory):
    """True when `path` resolves to a file strictly inside `directory`.

    _slug() already strips separators, so these paths cannot escape today —
    but that guarantee lives two functions away from the os.remove that
    depends on it. Asserting it again where the path is minted (and once more
    beside each destructive call) keeps the property local and survivable
    through refactors.
    """
    real = os.path.realpath(path)
    root = os.path.realpath(directory)
    return real.startswith(root + os.sep)


def _canonical_items(items):
    """The comparable shape of a media set, order preserved because
    reference numbering is positional.

    Compares EFFECTIVE values, not literal ones. A field that is absent and
    a field that holds its default describe the same reference set, and the
    two turn up on opposite sides constantly: presets/load backfills
    audio_mode and probe data into items whose stored form never had them,
    so a freshly loaded preset would otherwise never match the file it came
    from — every load reported itself as edited."""
    out = []
    for it in items if isinstance(items, list) else []:
        if not isinstance(it, dict):
            continue
        row = {"kind": it.get("kind"), "file": it.get("file"),
               "name": it.get("name") or it.get("file")}
        # Absent means on; only "enabled": false switches an item off.
        row["enabled"] = it.get("enabled") is not False
        # nodes.py reads a missing audio_mode as "paired"; so must this.
        if it.get("kind") == "video":
            row["audio_mode"] = it.get("audio_mode") or "paired"
        # Empty edits are the same as no edits.
        for k in ("trim", "crop", "size"):
            v = it.get(k)
            if v:
                row[k] = v
        for k in ("rotate", "mirror"):
            v = it.get(k)
            if v:
                row[k] = v
        out.append(row)
    return out


def _set_digest(items):
    blob = json.dumps(_canonical_items(items), sort_keys=True,
                      separators=(",", ":"))
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()[:16]


def _write_json(path, record):
    """Write via a sibling tmp file: a crash mid-write must not corrupt the
    file, because the readers treat corrupt JSON as "no entry" and the prompt
    or preset silently vanishes from its list."""
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(record, fh, indent=1)
    os.replace(tmp, path)


def _read_prompt(path):
    try:
        with open(path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def _preset_path(name):
    safe = re.sub(r"[^A-Za-z0-9 ._-]+", "_", str(name or "")).strip(" ._-")
    if not safe:
        return None, None
    directory = _preset_dir()
    path = os.path.join(directory, safe[:80] + ".json")
    if not _contained(path, directory):
        return None, None
    return safe[:80], path


def _unique(directory, name):
    stem, ext = os.path.splitext(name)
    candidate = name
    if os.path.exists(os.path.join(directory, candidate)):
        candidate = f"{stem}_{int(time.time() * 1000) % 100000}{ext}"
    return candidate


def _same_file(directory, path, size, kind, wanted):
    """A file already in `directory` with exactly the bytes of `path`: the
    same media loaded again, under its own name or another. Only files of
    the same size are read. Of several copies, `wanted` (the name it would
    get) comes first, then the shortest name, so the original wins over the
    _12345 copies older versions made."""
    names = sorted((e.name for e in os.scandir(directory) if e.is_file() and not e.name.startswith(".")
                    and kind_for(e.name) == kind and e.stat().st_size == size),
                   key=lambda n: (n != wanted, len(n), n))
    return next((n for n in names if filecmp.cmp(os.path.join(directory, n), path, shallow=False)), None)



# --- 32 kHz audio (R3-1) -----------------------------------------------------
# MiniMax H3 takes 32 kHz audio. An uploaded audio file at any other rate is decoded, resampled once to
# 32 kHz (channels kept) and stored as a 16-bit WAV; the upload itself is not kept. INDEX maps the
# SHA-1 of the uploaded bytes to that WAV, so the same file dropped again reuses it.
INDEX = ".h3_32k.json"


def _pcm16(wave):
    """[1, C, N] / [C, N] float tensor -> (channels, interleaved little-endian int16 bytes, frames)."""
    import numpy as np
    arr = wave.detach().cpu().numpy() if hasattr(wave, "detach") else wave
    arr = np.asarray(arr, dtype=np.float32)
    while arr.ndim > 2:
        arr = arr[0]
    if arr.ndim == 1:
        arr = arr[None, :]
    peak = float(np.abs(arr).max()) if arr.size else 0.0
    if peak > 1.0:                      # a resampler can overshoot a full-scale clip slightly
        arr = arr / peak
    pcm = (np.clip(arr, -1.0, 1.0) * 32767.0).round().astype("<i2")
    return int(arr.shape[0]), pcm.T.reshape(-1).tobytes(), int(arr.shape[1])


def write_wav(path, wave, rate):
    import wave as wavemod
    ch, data, frames = _pcm16(wave)
    with wavemod.open(path, "wb") as fh:
        fh.setnchannels(ch)
        fh.setsampwidth(2)
        fh.setframerate(int(rate))
        fh.writeframes(data)
    return ch, frames


def audio_rate(path):
    """The first audio stream's sample rate, or 0 when unknown."""
    try:
        import av
        with av.open(path) as c:
            return int(c.streams.audio[0].rate or 0) if c.streams.audio else 0
    except Exception:
        return 0


def _index(directory):
    try:
        with open(os.path.join(directory, INDEX), encoding="utf-8") as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def store_32k(directory, part, original):
    """Store the uploaded audio `part` at 32 kHz. Returns (name, source rate) or (None, rate) when
    the file is already 32 kHz (or unreadable) and is stored as uploaded."""
    rate = audio_rate(part)
    if rate in (0, media_io.AUDIO_SR):
        return None, rate
    digest = hashlib.sha1()
    with open(part, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            digest.update(chunk)
    key = digest.hexdigest()
    index = _index(directory)
    known = index.get(key)
    if known and os.path.isfile(os.path.join(directory, known)):
        return known, rate
    from ..common.audio_rate import to_rate
    data = to_rate(media_io._audio_via_av(part), media_io.AUDIO_SR)
    name = _unique(directory, _safe(os.path.splitext(original)[0] + ".wav"))
    ch, frames = write_wav(os.path.join(directory, name), data["waveform"], media_io.AUDIO_SR)
    index[key] = name
    _write_json(os.path.join(directory, INDEX), index)
    print(f"[ND H3] {original}: {rate} Hz -> {media_io.AUDIO_SR} Hz, {ch} ch, "
          f"{frames / media_io.AUDIO_SR:.2f}s -> {name}")
    return name, rate


def register(routes):
    from aiohttp import web
    from server import PromptServer

    @routes.post(PREFIX + "/upload")
    @guard(json_only=False)
    async def upload(request):
        """Accept one file, store it under input/nd_h3rl/media (?for=refmod: the
        RefMod Create tab's own folder), return its metadata."""
        try:
            reader = await request.multipart()
        except Exception:
            return web.json_response({"error": "expected multipart form data"},
                                     status=400)
        field = await reader.next()
        while field is not None and field.name != "file":
            field = await reader.next()
        if field is None:
            return web.json_response({"error": "no file field in request"}, status=400)

        original = field.filename or "upload"
        kind = kind_for(original)
        if kind is None:
            return web.json_response(
                {"error": f"unsupported file type: {os.path.splitext(original)[1]}"},
                status=400)

        sub = REFMOD_UPLOADS if request.query.get("for") == "refmod" else SUBFOLDER
        directory = _target_dir(sub)
        part = os.path.join(directory, f".upload-{secrets.token_hex(8)}.part")
        size = 0
        try:
            with open(part, "wb") as fh:
                while True:
                    chunk = await field.read_chunk()
                    if not chunk:
                        break
                    size += len(chunk)
                    fh.write(chunk)
            # audio not at 32 kHz is stored converted (R3-1); the same upload again reuses it
            name, source_rate = (await asyncio.to_thread(store_32k, directory, part, original)
                                 if kind == "audio" else (None, 0))
            if name:
                os.remove(part)
            else:
                # the same media again keeps the one copy already here, like the input folder
                name = await asyncio.to_thread(_same_file, directory, part, size, kind, _safe(original))
            if name:
                if os.path.exists(part):
                    os.remove(part)
            else:
                name = _unique(directory, _safe(original))
                os.replace(part, os.path.join(directory, name))
        except Exception as exc:
            if os.path.exists(part):
                os.remove(part)
            return web.json_response({"error": f"write failed: {exc}"}, status=500)

        annotated = f"{sub}/{name} [input]"
        info = media_io.probe(annotated) if kind in ("video", "audio") else {}
        return web.json_response({
            "file": annotated,
            "name": name,
            "original": original,
            "kind": kind,
            "size": size,
            "duration": info.get("duration"),
            "has_audio": bool(info.get("has_audio")),
            "width": info.get("width"),
            "height": info.get("height"),
            "sample_rate": info.get("sample_rate"),
            "resampled_from": source_rate if kind == "audio" and source_rate not in (0, media_io.AUDIO_SR) else None,
        })

    @routes.post(PREFIX + "/refmod_uploads/sweep")
    @guard()
    async def refmod_uploads_sweep(request):
        """Delete the Create tab's uploads nothing needs now: with `files`, the
        ones a finished job (`prompt_id`) used; without, any left over a day.
        Files the tab still lists (`keep`) and any a queued or running prompt
        names stay."""
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"error": "expected JSON body"}, status=400)
        prefix = REFMOD_UPLOADS + "/"
        mine = lambda f: os.path.basename(str(f).split(" [")[0]) if str(f).startswith(prefix) else None
        folder = _target_dir(REFMOD_UPLOADS)
        files = body.get("files")
        if isinstance(files, list):
            names = {mine(f) for f in files} - {None}
        else:
            stale = time.time() - 86400
            names = {e.name for e in os.scandir(folder) if e.is_file() and e.stat().st_mtime < stale}
        running, pending = PromptServer.instance.prompt_queue.get_current_queue()
        queued = json.dumps([q[2] for q in running + pending if q[1] != body.get("prompt_id")], default=str)
        removed = 0
        for name in names - {mine(f) for f in body.get("keep") or []}:
            path = os.path.join(folder, name)
            if not name.startswith(".") and name not in queued and os.path.isfile(path):
                os.remove(path)
                removed += 1
        return web.json_response({"removed": removed})

    @routes.post(PREFIX + "/extract_audio")
    @guard()
    async def extract_audio_route(request):
        """Write the trimmed audio of an existing item out as its own WAV.

        Decoding goes through media_io, so this inherits the same channel and
        scale handling as every other audio path in the pack.
        """
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"error": "expected JSON body"}, status=400)

        annotated = str(body.get("file") or "")
        if not annotated:
            return web.json_response({"error": "no file given"}, status=400)
        try:
            start = float(body.get("start") or 0.0)
        except (TypeError, ValueError):
            start = 0.0
        end = body.get("end")
        try:
            end = float(end) if end is not None else None
        except (TypeError, ValueError):
            end = None

        kind = kind_for(annotated)
        try:
            if kind == "video":
                data = media_io.extract_audio(annotated, start=start, end=end)
            else:
                data = media_io.load_audio(annotated, start=start, end=end)
        except Exception as exc:
            return web.json_response(
                {"error": f"couldn't read audio from that clip: {exc}"}, status=400)

        wave = data.get("waveform")
        rate = int(data.get("sample_rate") or 0)
        if wave is None or not rate:
            return web.json_response({"error": "that clip has no audio"}, status=400)

        if wave.shape[-1] == 0:
            return web.json_response({"error": "that range is empty"}, status=400)
        base = os.path.splitext(os.path.basename(annotated.split(" [")[0]))[0]
        span = f"{start:.2f}".replace(".", "-")
        directory = _target_dir()
        name = _unique(directory, _safe(f"{base}_audio_{span}s.wav"))
        path = os.path.join(directory, name)
        try:
            # media_io already hands audio over at 32 kHz with its own channels (R3-1)
            channels, frames = write_wav(path, wave, rate)
        except Exception as exc:
            if os.path.exists(path):
                os.remove(path)
            return web.json_response({"error": f"write failed: {exc}"}, status=500)

        out = f"{SUBFOLDER}/{name} [input]"
        info = media_io.probe(out)
        print(f"[ND H3] extracted audio -> {name} "
              f"({channels}ch {rate}Hz {frames / rate:.2f}s)")
        return web.json_response({
            "file": out, "name": name, "original": name, "kind": "audio",
            "duration": info.get("duration"), "has_audio": True,
        })

    @routes.post(PREFIX + "/bake")
    @guard()
    async def bake(request):
        """Write a resized copy of a picture and hand back the new file.

        Explicit only: nothing calls this on upload or on render. The source
        file is left exactly as it was — the copy is a new entry in the input
        folder, so the original stays usable elsewhere.
        """
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"error": "expected JSON body"}, status=400)

        annotated = str(body.get("file") or "")
        try:
            cap = int(body.get("resize") or 0)
        except (TypeError, ValueError):
            cap = 0
        if not annotated:
            return web.json_response({"error": "no file given"}, status=400)
        has_edit = bool(body.get("crop") or body.get("mirror")
                        or int(body.get("rotate") or 0) % 360)
        if cap <= 0 and not has_edit:
            return web.json_response(
                {"error": "nothing to write: set a size, crop, rotation or "
                          "mirror first"}, status=400)

        try:
            from PIL import Image, ImageOps

            path = media_io.resolve(annotated)
            img = Image.open(path)
            img = ImageOps.exif_transpose(img).convert("RGB")
            was = img.size
            turn = int(body.get("rotate") or 0) % 360
            if turn in (90, 180, 270):
                img = img.rotate(-turn, expand=True)
            if body.get("mirror"):
                img = ImageOps.mirror(img)
            crop = body.get("crop")
            if isinstance(crop, dict):
                W, H = img.size
                x0 = max(0, min(W - 16, int(round(float(crop.get("x", 0)) * W))))
                y0 = max(0, min(H - 16, int(round(float(crop.get("y", 0)) * H))))
                x1 = min(W, max(x0 + 16,
                         int(round((float(crop.get("x", 0)) + float(crop.get("w", 1))) * W))))
                y1 = min(H, max(y0 + 16,
                         int(round((float(crop.get("y", 0)) + float(crop.get("h", 1))) * H))))
                if (x0, y0, x1, y1) != (0, 0, W, H):
                    img = img.crop((x0, y0, x1, y1))
            w, h = img.size
            # cap == 0 means "no size cap" — a crop-only copy. Without the
            # cap > 0 test the scale factor became 0 and every copy came out
            # as the 16px floor.
            if cap > 0 and max(w, h) > cap:
                k = cap / float(max(w, h))
                img = img.resize((max(16, int(round(w * k))),
                                  max(16, int(round(h * k)))), Image.LANCZOS)
        except Exception as exc:
            return web.json_response({"error": f"couldn't read that picture: {exc}"},
                                     status=400)

        base = os.path.splitext(os.path.basename(annotated.split(" [")[0]))[0]
        name = _unique(_target_dir(), _safe(f"{base}_{img.size[0]}x{img.size[1]}.png"))
        out_path = os.path.join(_target_dir(), name)
        try:
            img.save(out_path, "PNG")
        except Exception as exc:
            if os.path.exists(out_path):
                os.remove(out_path)
            return web.json_response({"error": f"couldn't write: {exc}"}, status=500)

        out = f"{SUBFOLDER}/{name} [input]"
        print(f"[ND H3] baked {was[0]}x{was[1]} -> {img.size[0]}x{img.size[1]} "
              f"as {name}")
        return web.json_response({
            "file": out, "name": name,
            "width": img.size[0], "height": img.size[1],
            "was": [was[0], was[1]],
        })

    def _output_root():
        if folder_paths is None:
            raise RuntimeError("folder_paths unavailable")
        return os.path.realpath(folder_paths.get_output_directory())

    def _safe_dir(rel):
        """Resolve a browser path, refusing anything outside the output dir."""
        root = _output_root()
        target = os.path.realpath(os.path.join(root, rel or ""))
        if target != root and not target.startswith(root + os.sep):
            return root, ""                     # escape attempt -> back to root
        if target == root:
            return root, ""
        return target, os.path.relpath(target, root).replace(os.sep, "/")

    @routes.get(PREFIX + "/browse")
    @readonly()
    async def browse(request):
        """List folders under the output directory, for the folder picker."""
        rel = request.query.get("path", "")
        try:
            target, rel = _safe_dir(rel)
        except Exception as exc:
            return web.json_response({"error": str(exc)}, status=500)
        dirs = []
        try:
            with os.scandir(target) as it:
                for entry in it:
                    if entry.is_dir() and not entry.name.startswith("."):
                        dirs.append(entry.name)
        except Exception as exc:
            return web.json_response({"error": f"unreadable: {exc}"}, status=500)
        dirs.sort(key=str.lower)
        return web.json_response({"path": "" if rel in (".", "") else rel,
                                  "dirs": dirs})

    @routes.post(PREFIX + "/mkdir")
    @guard()
    async def mkdir(request):
        """Create a folder from the picker, inside the output directory."""
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"error": "expected JSON body"}, status=400)
        name = re.sub(r"[^A-Za-z0-9 ._-]+", "_", str(body.get("name") or "")).strip()
        if not name:
            return web.json_response({"error": "give the folder a name"},
                                     status=400)
        try:
            parent, _ = _safe_dir(body.get("path", ""))
            path = os.path.realpath(os.path.join(parent, name))
            root = _output_root()
            if not path.startswith(root + os.sep):
                return web.json_response({"error": "outside the output folder"},
                                         status=400)
            os.makedirs(path, exist_ok=True)
        except Exception as exc:
            return web.json_response({"error": f"could not create: {exc}"},
                                     status=500)
        return web.json_response({"created": name})

    @routes.get(PREFIX + "/capabilities")
    @readonly()
    async def capabilities(request):
        caps = media_io.backends()
        caps["video"] = media_io.can_decode_video()
        caps["version"] = _pack_version()
        return web.json_response(caps)

    @routes.get(PREFIX + "/presets")
    @readonly()
    async def list_presets(request):
        """Presets with their categories.

        Categories are a VIEW over one flat namespace, never folders: a
        prompt links to a preset by name and the filename is the name, so
        two presets sharing a name in different categories would collide on
        disk and make the link ambiguous. Same rule the prompt library
        follows."""
        entries, categories = [], set()
        base = _preset_dir()
        try:
            names = [f[:-5] for f in os.listdir(base) if f.endswith(".json")]
        except Exception:
            names = []
        for n in sorted(names, key=str.lower):
            data = _read_prompt(os.path.join(base, n + ".json")) or {}
            cat = (data.get("category") or "").strip()
            if cat:
                categories.add(cat)
            items = [i for i in (data.get("items") or []) if isinstance(i, dict)]
            entries.append({
                "name": n,
                "category": cat,
                "count": len(items),
                "counts": {k: sum(1 for i in items
                                  if i.get("kind") == k
                                  and i.get("enabled") is not False)
                           for k in ("picture", "video", "audio")},
            })
        return web.json_response({
            "presets": entries,
            # Kept so an older client (or a stale browser cache) still gets
            # a usable list rather than an empty picker.
            "names": [e["name"] for e in entries],
            "categories": sorted(categories, key=str.lower),
        })

    @routes.post(PREFIX + "/presets/save")
    @guard()
    async def save_preset(request):
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"error": "expected JSON body"}, status=400)
        name, path = _preset_path(body.get("name"))
        if not path:
            return web.json_response({"error": "give the preset a name"}, status=400)
        items = body.get("items")
        if not isinstance(items, list):
            return web.json_response({"error": "items must be a list"}, status=400)
        previous = _read_prompt(path) or {}
        # Absent category means "leave it alone" — re-saving a set from the
        # loader shouldn't silently strip the category someone filed it under.
        category = body.get("category")
        if category is None:
            category = previous.get("category") or ""
        record = {"version": 1, "items": items,
                  "category": str(category).strip()}
        try:
            _write_json(path, record)
        except Exception as exc:
            return web.json_response({"error": f"save failed: {exc}"}, status=500)
        return web.json_response({"name": name, "count": len(items),
                                  "category": record["category"]})

    @routes.post(PREFIX + "/presets/meta")
    @guard()
    async def preset_meta(request):
        """Set one preset's category without touching its items.

        Without this the only way to file an existing preset is to load it
        and save it again, which is a lot of ceremony for a label — and it
        rewrites the items, so it can't be done safely from a picker."""
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"error": "expected JSON body"}, status=400)
        name, path = _preset_path(body.get("name"))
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

    @routes.post(PREFIX + "/presets/category")
    @guard()
    async def preset_category(request):
        """Rename a category across every preset, or clear it (to = "")."""
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"error": "expected JSON body"}, status=400)
        src_cat = (body.get("from") or "").strip()
        dst_cat = (body.get("to") or "").strip()
        if not src_cat:
            return web.json_response({"error": "missing category"}, status=400)
        base = _preset_dir()
        changed = 0
        try:
            names = [f[:-5] for f in os.listdir(base) if f.endswith(".json")]
        except Exception:
            names = []
        for n in names:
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

    @routes.post(PREFIX + "/presets/match")
    @guard()
    async def match_preset(request):
        """Which saved preset, if any, IS this media set?

        Asked server-side on purpose: the client would otherwise need its own
        digest implementation that has to agree with this one forever, and
        that kind of cross-language parity is where silent drift lives."""
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"error": "expected JSON body"}, status=400)
        items = body.get("items")
        if not isinstance(items, list):
            return web.json_response({"error": "items must be a list"}, status=400)
        want = _set_digest(items)
        base = _preset_dir()
        try:
            names = [f[:-5] for f in os.listdir(base) if f.endswith(".json")]
        except Exception:
            names = []
        for n in sorted(names, key=str.lower):
            data = _read_prompt(os.path.join(base, n + ".json")) or {}
            if _set_digest(data.get("items")) == want:
                return web.json_response({"name": n, "digest": want})
        return web.json_response({"name": None, "digest": want})

    @routes.post(PREFIX + "/presets/load")
    @guard()
    async def load_preset(request):
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"error": "expected JSON body"}, status=400)
        name, path = _preset_path(body.get("name"))
        if not path or not os.path.exists(path):
            return web.json_response({"error": "preset not found"}, status=404)
        try:
            with open(path, "r", encoding="utf-8") as fh:
                data = json.load(fh)
        except Exception as exc:
            return web.json_response({"error": f"unreadable preset: {exc}"},
                                     status=500)
        items = data.get("items") if isinstance(data, dict) else None
        if not isinstance(items, list):
            return web.json_response({"error": "preset has no item list"},
                                     status=500)
        # Report files that have since been deleted rather than failing later.
        kept, missing = [], []
        for item in items:
            target = item.get("file") if isinstance(item, dict) else None
            if not target:
                continue
            try:
                present = os.path.exists(media_io.resolve(target))
            except Exception:
                present = False     # resolve() now rejects out-of-bounds paths
            if present:
                kept.append(item)
            else:
                missing.append(item.get("name") or target)
        # Presets saved before dimensions/duration were stored carry items
        # with no width/height — the panel then shows thumbnails with no
        # aspect data and leans on per-image learners to fill the gaps.
        # Heal the data here instead: probe never raises, and items that
        # already carry their metadata cost nothing.
        for item in kept:
            kind = item.get("kind")
            needs = (not item.get("width") or not item.get("height")
                     or (kind in ("video", "audio") and not item.get("duration"))
                     or (kind == "video" and "has_audio" not in item))
            if needs:
                info = media_io.probe(item["file"])
                if not item.get("width") and info.get("width"):
                    item["width"] = info["width"]
                if not item.get("height") and info.get("height"):
                    item["height"] = info["height"]
                if not item.get("duration") and info.get("duration"):
                    item["duration"] = info["duration"]
                if kind == "video" and "has_audio" not in item:
                    item["has_audio"] = bool(info.get("has_audio"))
            # nodes.py treats a missing audio_mode as "paired"; make that
            # explicit so every client-side count agrees with what is sent.
            if kind == "video" and item.get("has_audio") \
                    and not item.get("audio_mode"):
                item["audio_mode"] = "paired"
        return web.json_response({"name": name, "items": kept,
                                 "missing": missing,
                                 "category": (data.get("category") or "").strip(),
                                 "digest": _set_digest(items)})

    @routes.post(PREFIX + "/presets/delete")
    @guard()
    async def delete_preset(request):
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"error": "expected JSON body"}, status=400)
        name, path = _preset_path(body.get("name"))
        if not path or not os.path.exists(path):
            return web.json_response({"error": "preset not found"}, status=404)
        # The guarantee _preset_path gives is re-asserted here, beside the
        # destructive call it protects, so no refactor can separate them.
        if not _contained(path, _preset_dir()):
            return web.json_response({"error": "refused"}, status=400)
        try:
            os.remove(path)
        except Exception as exc:
            return web.json_response({"error": f"delete failed: {exc}"}, status=500)
        return web.json_response({"deleted": name})
