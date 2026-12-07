# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
# Portions adapted from Fantastic MiniMax H3 Prompt Builder (MIT, Copyright (c) 2026 Adudeguyman),
# neural-dreamer fork commit 1d6378c, refmod_nodes.py: media_refs, encoder_view, stack_picks,
# person_name, label_caption, build_entries, refmod_metadata_lines and the body of the Text Encode
# (now refmod_items). Changes: no masked-edit clip (masks are out of scope); the nodes themselves are
# replaced by the unified ND H3 Reference Encode.
"""RefMod consumers: put a bundle into H3 conditioning.

Two ways in, mirroring ComfyUI-MiniMaxH3Mod's pair (MIT, Luisa /
luisacaotica) so a graph works without that pack installed:

* Text Encode — presents each reference to H3's native text/vision encoder
  during tokenization, so the prompt can cite <Picture n> / <Video n> /
  <Audio n>. This is the path the model was trained on.
* Apply — appends the reference blocks to conditioning that was encoded
  elsewhere. No labels; the model sees the references but the prompt
  cannot name them.

Both accept any bundle that follows the shared (mod, strength) contract,
so ComfyUI-MiniMaxH3Mod's loaders feed these nodes and our stack feeds its.
"""

import hashlib
import inspect
import math
import time

import torch

import comfy.model_management as mm

from .runtime import (check_bundle, decode_for_encoder, pack_frames, unpack_frames, stored_record)
from ..common.soften import soften
from .library import KIND_LABEL, PAIR_SUFFIX, read_meta, refmod_label
from ..common import latent_cache
from ..common.audio_rate import to_rate, vae_rate

REF_TOKEN_WARN = 30000      # a cited clip being edited past this many tokens gets a warning

MEDIA_LABEL = {"pictures": "picture", "videos": "video", "video_audios": "video_audio", "audios": "audio"}



def _budget(rows, limit):
    total = sum(m.token_count for m, s in rows if s > 0)
    if limit and total > limit:
        raise ValueError(
            f"RefMods require {total} tokens after copies; the limit is {limit}. "
            "Lower a weight, drop a pick, or raise the limit.")
    return total


def media_refs(references, vae, audio_vae, ref_image_size, width, height, length):
    """Loader media as the encoder's items and the DiT's reference blocks,
    prepared exactly as core's MiniMax H3 Reference to Video prepares its own
    inputs (its helpers do the sizing and the audio encode). The bundle is a
    Media Loader's / Prompt Builder's: pictures, videos, index-paired
    video_audios, standalone audios, in that node's order: a video's
    soundtrack comes just before it, as reference_lines labels them."""
    try:
        from comfy_extras.nodes_minimax_h3 import (_resize, _encode_ref_audio, adapt_canvas,
                                                   temporal_shape, CANVAS_MULTIPLE, FPS,
                                                   REF_IMAGE_SHORT_EDGE)
    except Exception as exc:
        raise RuntimeError("This ComfyUI has no native MiniMax H3 support; update it.") from exc
    if not isinstance(references, dict):
        raise ValueError("'references' is not a Media Loader bundle.")
    frame_count, _t, _a = temporal_shape(length)
    items, blocks = [], []
    tokens_of = lambda b: int(b.get("latent_t", 1)) * ((b["latent_h"] + 1) // 2) * ((b["latent_w"] + 1) // 2)
    seq = lambda key: [v for v in (references.get(key) or []) if v is not None] if key != "video_audios" else list(references.get(key) or [])

    for n, img in enumerate(seq("pictures"), 1):
        h, w = img.shape[1], img.shape[2]
        if ref_image_size == "match":
            scale = min(1.0, math.sqrt((width * height) / (w * h)))
        else:
            scale = min(1.0, REF_IMAGE_SHORT_EDGE / min(w, h))
        tw = max(CANVAS_MULTIPLE, round(w * scale / CANVAS_MULTIPLE) * CANVAS_MULTIPLE)
        th = max(CANVAS_MULTIPLE, round(h * scale / CANVAS_MULTIPLE) * CANVAS_MULTIPLE)
        resized = _resize(img[:1], tw, th, "disabled")
        items.append({"type": "image", "data": resized})
        if vae is not None:
            t0 = time.perf_counter()
            z = vae.encode(resized)
            blocks.append({"kind": "image", "latent_h": th // 16, "latent_w": tw // 16, "latent": z})
            print(f"[ND H3 Encode] media picture {n}: {tw}x{th} -> "
                  f"{tokens_of(blocks[-1])} reference tokens ({time.perf_counter() - t0:.1f}s)")

    tracks = seq("video_audios")
    videos = references.get("videos") or []
    specs = references.get("video_specs") or []
    for n, frames in enumerate(videos, 1):
        if frames is None:
            continue
        soundtrack = tracks[n - 1] if n - 1 < len(tracks) else None
        spec = specs[n - 1] if n - 1 < len(specs) else None
        source_shape = list(frames.shape)
        vh, vw = frames.shape[1], frames.shape[2]
        box = None
        cw, ch = adapt_canvas(vw, vh)
        if vw * vh < cw * ch:
            cw = max(CANVAS_MULTIPLE, round(vw / CANVAS_MULTIPLE) * CANVAS_MULTIPLE)
            ch = max(CANVAS_MULTIPLE, round(vh / CANVAS_MULTIPLE) * CANVAS_MULTIPLE)
        frames = _resize(frames, cw, ch, "disabled")
        if frames.shape[0] > frame_count:
            frames = frames[:frame_count]
        k = frames.shape[0]
        if k < 5:
            raise ValueError(f"Reference video {n} needs at least 5 frames (~0.2 s at 24 fps).")
        while k % 17 != 5:
            k -= 1
        frames = frames[:k]
        if soundtrack is not None:
            items.append({"type": "audio"})
        sample_idx = list(range(0, frames.shape[0], FPS // 2))
        items.append({"type": "video", "data": frames[sample_idx],
                      "timestamps": [i / 2.0 for i in range(len(sample_idx))]})
        if vae is None:
            continue
        t0 = time.perf_counter()
        # A loader clip's encode is saved under its settings: the prompt
        # changes far more often than the clip does.
        with_audio = soundtrack is not None and audio_vae is not None
        path = None
        if spec and spec.get("file"):
            try:
                path = latent_cache.path_for("ref", {
                    "v": 1, "clip": latent_cache.file_stamp(spec["file"]), "trim": spec.get("trim"),
                    "crop": spec.get("crop"), "mirror": bool(spec.get("mirror")), "resize": spec.get("resize"),
                    "audio_mode": spec.get("audio_mode"), "shape": source_shape, "box": box, "size": [cw, ch, k],
                    "audio": with_audio, "vae": latent_cache.vae_tag(vae),
                    "audio_vae": latent_cache.vae_tag(audio_vae) if with_audio else None})
            except (OSError, ValueError):
                path = None
        saved = latent_cache.load(path) if path else None
        if saved is not None:
            z = saved["video"].to(mm.intermediate_device())
            audio_latent = saved.get("audio")
            ref_audio_t = audio_latent.shape[-1] if audio_latent is not None else 0
        else:
            z = vae.encode(frames)
            audio_latent, ref_audio_t = None, 0
            if with_audio:
                audio_latent, ref_audio_t = _encode_ref_audio(audio_vae, to_rate(soundtrack, vae_rate(audio_vae)))
            if path:
                latent_cache.save(path, {"video": z, "audio": audio_latent})
        blocks.append({"kind": "video_audio" if ref_audio_t else "video",
                       "latent_t": z.shape[2], "latent_h": ch // 16, "latent_w": cw // 16,
                       "ref_audio_t": ref_audio_t, "latent": z, "audio_latent": audio_latent})
        # A long clip is the single most expensive reference there is: every
        # one of its tokens rides through every sampling step. Say so.
        print(f"[ND H3 Encode] media video {n}: {k} frames at {cw}x{ch} -> "
              f"{tokens_of(blocks[-1])} reference tokens"
              + (f" + {2 * ref_audio_t} audio" if ref_audio_t else "")
              + (f" (loaded the saved encode, {time.perf_counter() - t0:.1f}s)" if saved is not None
                 else f" ({time.perf_counter() - t0:.1f}s to encode)")
              + ("; trim the clip in the Media Loader if only a moment of it is the reference"
                 if tokens_of(blocks[-1]) > 12000 else ""))
    for audio in seq("audios"):
        items.append({"type": "audio"})
        if audio_vae is not None:
            audio_latent, ref_audio_t = _encode_ref_audio(audio_vae, to_rate(audio, vae_rate(audio_vae)))
            blocks.append({"kind": "audio", "ref_audio_t": ref_audio_t, "audio_latent": audio_latent})
    return items, blocks


def reference_lines(references, active, captions=None):
    """reference_map's lines from the bundles alone: the media in the order
    media_refs presents them (a clip's soundtrack just before it), then the
    RefMods in bundle order, numbered on per kind. `active` holds the
    (mod, strength) pairs that send something; `captions` maps id(mod) to
    what the Text Encode wrote at that RefMod's label."""
    counters = {"image": 0, "video": 0, "audio": 0}
    lines = []

    def add(kind, what):
        counters[kind] += 1
        lines.append(f"<{KIND_LABEL[kind]} {counters[kind]}> = {what}")

    if references is not None:
        for n, _ in enumerate([p for p in references.get("pictures") or [] if p is not None], 1):
            add("image", f"picture {n} (media)")
        tracks = list(references.get("video_audios") or [])
        for n, frames in enumerate(references.get("videos") or [], 1):
            if frames is None:
                continue
            if n - 1 < len(tracks) and tracks[n - 1] is not None:
                add("audio", f"soundtrack of video {n} (media)")
            add("video", f"video {n} (media)")
        for n, _ in enumerate([a for a in references.get("audios") or [] if a is not None], 1):
            add("audio", f"audio {n} (media)")
    for mod, _strength in active:
        if mod.kind not in counters:
            raise ValueError(f"Reference '{mod.name}' has kind '{mod.kind}', which can't be labelled "
                             "(expected image, video or audio).")
        caption = (captions or {}).get(id(mod), "")
        add(mod.kind, refmod_label(mod) + (f" \u00b7 at label: {caption}" if caption else ""))
    return lines


def encoder_view(mod, vae, fps):
    """A visual RefMod's frames for H3's text encoder, at full strength, with
    their timestamps and where they came from: stored in the RefMod when it
    has them, else decoded once and kept in the cache, so no RefMod is
    decoded on every run."""
    rate = None if mod.source == "stack" else fps     # a stack's pictures don't depend on the rate
    if mod.enc_times and (rate is None or abs(mod.enc_fps - rate) < 1e-6):
        packed, times, _fps = stored_record(mod)
        return unpack_frames(packed), times, "stored in the RefMod"
    key = {"v": 1, "latent": hashlib.sha1(mod.latent.detach().cpu().contiguous().view(torch.uint8).numpy()).hexdigest(),
           "shape": list(mod.latent.shape), "kind": mod.kind, "fps": rate, "vae": latent_cache.vae_tag(vae)}
    path = latent_cache.path_for("encframes", key)
    saved = latent_cache.load(path)
    how = "cached"
    if saved is None:
        frames, times = decode_for_encoder(mod, vae, fps)
        saved = {**pack_frames(frames), "times": torch.tensor(times, dtype=torch.float64)}
        latent_cache.save(path, saved)
        how = "decoded once, now cached"
    # every run is shown the same frames: the kept copy, not this run's decode
    return unpack_frames(saved), saved["times"].tolist(), how


STACK_PICTURES = ("every 4th", "up to N", "all")


def stack_picks(n, mode, count):
    """Which of a stack's n pictures the encoder is shown, by stack_pictures;
    `count` is the N of "up to N", spread from the first picture to the last."""
    if mode == "every 4th":
        return list(range(0, n, 4))
    if mode == "up to N" and n > count:
        return [round(i * (n - 1) / (count - 1)) for i in range(count)] if count > 1 else [0]
    return list(range(n))


def person_name(mod):
    """A voice RefMod's subject name when the RefMod is a person: its look,
    saved beside it, is set to identity. Create gives a pair's voice a voice
    concept, so the look's header decides; a voice alone answers for itself."""
    name = str(getattr(mod, "subject_name", "") or "").strip()
    if not name:
        return ""
    concept = getattr(mod, "concept_type", "")
    path = str(getattr(mod, "path", "") or "")
    for suffix, role in PAIR_SUFFIX.items():
        if role == "audio" and path.endswith(suffix):
            looks = (read_meta(path[:-len(suffix)] + s)[0] for s, r in PAIR_SUFFIX.items() if r == "visual")
            look = next((m for m in looks if m), None)
            if look:
                concept = look.get("concept_type", concept)
            break
    return name if concept == "identity" else ""


def label_caption(mod):
    """What voice_description_at_label writes after a voice's <Audio N>:
    label: its saved Voice description, led by whose voice it is when the
    RefMod is a named person."""
    desc = " ".join(str(getattr(mod, "voice_description", "") or "").split())
    name = person_name(mod)
    if not name:
        return desc
    desc = desc.rstrip(" .")
    return f"It is {name}'s voice: {desc}." if desc else f"It is {name}'s voice."


def build_entries(tokenizer, prompt, items):
    """H3's token stream, built exactly as core's MiniMaxH3Tokenizer builds it
    (comfy/text_encoders/minimax.py), plus one thing: an audio item may carry
    a `caption`, written right after its "<Audio j>: " label. Used for
    voice_description_at_label; with no captions the stream is core's to the token."""
    from comfy.text_encoders.minimax import MiniMaxH3Tokenizer, VISION_START, VISION_END
    import torch
    if not isinstance(tokenizer, MiniMaxH3Tokenizer):
        raise ValueError("Connect an H3 CLIP.")
    sub = tokenizer.qwen3vl_32b
    entries = []

    def add_text(text):
        if not text:
            return
        batches = sub.tokenize_with_weights(text, return_word_ids=False, disable_weights=True)
        if len(batches) != 1:
            raise ValueError("MiniMax H3 text segment exceeds the supported prompt length.")
        entries.extend(batches[0])

    def add_vision(data, video_block=False):
        entries.append((VISION_START, 1.0))
        entries.append((tokenizer._vision_entry(data, video_block), 1.0))
        entries.append((VISION_END, 1.0))

    counters = {"image": 0, "audio": 0, "video": 0}
    for item in items:
        kind = item["type"]
        if kind == "image":
            counters["image"] += 1
            add_text("<Picture %d>: " % counters["image"])
            add_vision(item["data"])
        elif kind == "audio":
            counters["audio"] += 1
            add_text("<Audio %d>: " % counters["audio"])
            cap = " ".join(str(item.get("caption") or "").split())
            if cap:
                add_text(f"{cap} ")
        elif kind == "video":
            frames = item["data"]
            timestamps = item.get("timestamps")
            if timestamps is None:
                timestamps = [i / 2.0 for i in range(frames.shape[0])]
            if frames.shape[0] % 2 == 1:
                frames = torch.cat([frames, frames[-1:]], dim=0)
                timestamps = list(timestamps) + [timestamps[-1]]
            counters["video"] += 1
            add_text("<Video %d>: " % counters["video"])
            for i in range(0, frames.shape[0], 2):
                add_text("<%.1f seconds>" % ((timestamps[i] + timestamps[i + 1]) / 2.0))
                add_vision(frames[i:i + 2], video_block=True)
        else:
            raise ValueError(f"Unknown reference kind {kind!r}.")
    add_text(prompt)
    if not entries:
        entries.append((151643, 1.0))
    return {"qwen3vl_32b": [entries]}


def refmod_metadata_lines(references, active):
    """Describe the active RefMods with precisely the Text Encode's label numbering.

    Count Media Loader entries first, using reference_lines itself.  No
    metadata is invented for media (it has no saved RefMod fields).
    """
    import re

    counters = {"image": 0, "video": 0, "audio": 0}
    by_label = {"Picture": "image", "Video": "video", "Audio": "audio"}
    for line in reference_lines(references, []):
        match = re.match(r"^<(Picture|Video|Audio) (\d+)>", line)
        if match:
            kind = by_label[match.group(1)]
            counters[kind] = int(match.group(2))

    fields = (
        ("Concept type", "concept_type"),
        ("Description", "description"),
        ("Subject name", "subject_name"),
        ("Appearance", "appearance"),
        ("Voice description", "voice_description"),
        ("Retained attributes", "retained_attributes"),
    )
    groups = []
    for mod, _strength in active:
        kind = mod.kind
        if kind not in counters:
            raise ValueError(f"Unsupported RefMod kind: {kind!r}")
        counters[kind] += 1
        label = f"<{KIND_LABEL[kind]} {counters[kind]}>"
        name = refmod_label(mod)
        lines = [f"{label} = {name}"]
        for title, attr in fields:
            value = getattr(mod, attr, None)
            if value is not None and str(value).strip():
                lines.append(f"{title}: {str(value).strip()}")
        groups.append("\n".join(lines))
    return "\n\n".join(groups) or "No active RefMods."




def refmod_items(active, vae, reference_fps=24.0, stack_pictures="every 4th", stack_pictures_n=8,
                 voice_description_at_label=False, native=True):
    """The RefMod bundle as encoder items and DiT blocks, as the Fantastic
    Text Encode built them. Returns (items, blocks, captions)."""
    items, blocks, captions, shown = [], [], {}, {}
    for mod, strength in active:
        block = mod.ref_block(strength)
        if block is None:
            continue
        block["refmod"] = True          # lets a step-curve wrapper find it
        kind = block["kind"]
        if kind not in KIND_LABEL:
            raise ValueError(f"Reference '{mod.name}' has kind '{kind}', which this "
                             "node cannot label (expected image, video or audio).")
        item = {"type": kind}
        caption = label_caption(mod) if kind == "audio" and voice_description_at_label and native else ""
        if caption:
            item["caption"] = caption
            captions[id(mod)] = caption
        if kind != "audio":
            first = id(mod) not in shown
            if first:
                t0 = time.perf_counter()
                shown[id(mod)] = encoder_view(mod, vae, reference_fps)
            frames, times, how = shown[id(mod)]
            frames = soften(frames, strength, mod.latent_h, mod.latent_w)
            if kind == "image":
                item["data"] = frames[:1].clone()
                what = "1 picture"
            elif mod.source == "stack":
                idx = stack_picks(frames.shape[0], stack_pictures, stack_pictures_n)
                if stack_pictures == "every 4th":
                    item["data"], item["timestamps"] = frames[idx], [i / 2 for i in range(len(idx))]
                else:
                    item["data"] = frames[idx].repeat_interleave(2, dim=0)
                    item["timestamps"] = [k + d for k in range(len(idx)) for d in (0.0, 0.5)]
                what = f"{len(idx)} of {frames.shape[0]} pictures"
            else:
                item["data"] = frames.clone()
                item["timestamps"] = times
                what = f"{frames.shape[0]} frame{'s' if frames.shape[0] != 1 else ''}"
            if first:
                print(f"[ND H3 Encode] {refmod_label(mod)} for the encoder: {what}, {how} "
                      f"({time.perf_counter() - t0:.1f}s)")
        items.append(item)
        blocks.append(block)
    return items, blocks, captions
