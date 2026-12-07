# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""Stage 6: Collector, Reference Encode and Reference Map without H3 weights."""
import json
import types

import pytest
import torch

from conftest import upstream, need_comfy
from helpers import FakeH3VAE, image_entry, video_entry, audio_entry, pack


def _packs(add_pack):
    refs = add_pack(pack("Anna", [image_entry(seed=1), image_entry(seed=2)]), role="character")
    refs = add_pack(pack("jacket", [image_entry(seed=3)]), refs, role="outfit")
    refs = add_pack(pack("dance", [video_entry(frames=73)]), refs, role="motion")
    return refs


class MiniMaxH3:      # what model_target looks for in the model's class names
    pass


class FakeClip:
    def __init__(self):
        self.calls = []

    def tokenize(self, text, minimax_ref_items=None, images=None, picture_label=None):
        self.calls.append({"text": text, "items": minimax_ref_items, "images": images})
        return {"text": text}

    def encode_from_tokens_scheduled(self, tokens):
        return [[torch.zeros(1, 3, 8), {"minimax_token_tags": [0], "pooled_output": None}]]


def _media():
    # a Media Loader bundle: 2 pictures, 1 video with its soundtrack, 1 audio
    return {"pictures": ["P1", "P2"], "videos": ["V1"], "video_audios": ["VA1"], "audios": ["A1"],
            "uids": {"pictures": ["u1", "u2"], "videos": ["u3"], "audios": ["u4"]},
            "names": {"pictures": ["anna_face.png", "street.png"], "videos": ["walk.mp4"], "audios": ["rain.wav"]}}


def _fake_media_fn(media, *a):
    items = [{"type": "image"}, {"type": "image"}, {"type": "audio"}, {"type": "video"}, {"type": "audio"}]
    return items, [{"kind": i["type"], "media": True} for i in items]


def _mods():
    hero_look = types.SimpleNamespace(kind="image", name="hero", path="characters/hero_visual", token_count=10,
                                      ref_block=lambda s: None)
    hero_voice = types.SimpleNamespace(kind="audio", name="hero", path="characters/hero_audio", token_count=5,
                                       ref_block=lambda s: None)
    return [(hero_look, 1.0), (hero_look, 1.0), (hero_voice, 1.0)]


def _fake_mods_fn(active, *a):
    items = [{"type": getattr(m, "kind")} for m, _s in active]
    return items, [{"kind": i["type"], "refmod": True} for i in items], {}


def test_collector_bundle_and_overrides():
    need_comfy()
    from ndh3rl.nodes.collector_node import NDH3RefCollector
    from ndh3rl.nodes.refs import sources
    (refs,) = NDH3RefCollector().collect(media=_media(), mods=_mods())
    assert refs["version"] == 1 and refs["refpacks"] is None
    labels = [e["label"] for e in refs["index"]["entries"]]
    # media: 2 pictures, paired audio + video, audio; then Hero x2 look + voice
    assert labels == ["<Picture 1>", "<Picture 2>", "<Audio 1>", "<Video 1>", "<Audio 2>",
                      "<Picture 3>", "<Picture 4>", "<Audio 3>"]
    media, mods, packs, warnings = sources(refs, media={"pictures": ["X"]})
    assert media == {"pictures": ["X"]} and mods is refs["mods"] and warnings == [
        "Media input overrides the media inside 'refs'."]
    with pytest.raises(ValueError):
        sources({"pictures": []})


def test_mixed_offsets_and_character_alias():
    need_comfy()
    from ndh3rl.refpack import h3_core
    from ndh3rl.nodes.encoder_node import gather
    from ndh3rl.nodes.refs import index_of
    packs = _packs(h3_core.add_pack)
    g = gather("h3_video", "<Character 1> walks like <Motion 1> past <Picture 2>, voice <Audio 3>.",
               _media(), _mods(), packs, media_fn=_fake_media_fn, mods_fn=_fake_mods_fn)
    ix = index_of(_media(), _mods(), packs)
    pack_labels = [e["label"] for e in ix["entries"] if e["source"] == "refpack"]
    assert pack_labels == ["<Picture 5>", "<Picture 6>", "<Picture 7>", "<Video 2>"]
    assert "<Subject 1>" in g["compiled"] and "<Character 1>" not in g["compiled"]
    assert "<Picture 5> and <Picture 6>" in g["compiled"]          # Anna's definition after media + RefMods
    assert "<Video 2>" in g["compiled"] and "<Picture 2>" in g["compiled"]
    assert "<Character 1> -> <Subject 1>: Anna -> <Picture 5>, <Picture 6>" in g["report"]
    kinds = [i["type"] for i in g["items"]]
    assert kinds == ["image", "image", "audio", "video", "audio", "image", "image", "audio",
                     "image", "image", "image", "video"]
    assert g["compiled_packs"]


def test_pass_through_keeps_prompt_and_pack_items():
    need_comfy()
    from ndh3rl.refpack import h3_core
    from ndh3rl.nodes.encoder_node import gather, decide_compile
    packs = _packs(h3_core.add_pack)
    g = gather("h3_video", "<Picture 1> dances.", None, (), packs, prompt_mode="Pass-through")
    assert g["compiled"] == "<Picture 1> dances." and len(g["items"]) == 4 and not g["compiled_packs"]
    raw = "summary:\nA dance.\n\ndetailed_description:\nA dance."
    assert decide_compile("Auto", packs, raw) is False
    assert decide_compile("Auto", packs, "<Character 1> runs") is True
    assert decide_compile("Auto", None, "<Character 1> runs") is False


def test_refpacks_only_matches_bexplains_end_to_end():
    """Only RefPacks at weight 1: compiled prompt, blocks and latent equal BExplains RefPack to H3."""
    need_comfy()
    from ndh3rl.refpack import h3_core as ours
    from ndh3rl.nodes.collector_node import NDH3RefCollector
    from ndh3rl.nodes.encoder_node import NDH3RefEncode
    from comfy_extras.nodes_minimax_h3 import _empty_av_latent
    theirs = upstream("h3refpacks", "core")
    packs = _packs(ours.add_pack)
    prompt = "<Character 1> performs <Motion 1>."
    (refs,) = NDH3RefCollector().collect(refpacks=packs)
    clip = FakeClip()
    model = types.SimpleNamespace(model=MiniMaxH3())
    out = NDH3RefEncode().encode(model, clip, FakeH3VAE(), prompt, 768, 448, 73, refs=refs)
    _m, positive, latent, text_map, text_json = out
    windowed = theirs.reference_window(packs, 73, False)
    compiled, blocks, items, mapping = theirs.assemble(windowed, prompt, "h3_video", True)
    assert clip.calls[0]["text"] == compiled
    got = positive[0][1]["minimax_refs"]
    assert len(got) == len(blocks)
    for a, b in zip(got, blocks):
        assert a["kind"] == b["kind"] and torch.equal(a["latent"], b["latent"])
    assert all(torch.equal(a["data"], b["data"]) for a, b in zip(clip.calls[0]["items"], items))
    assert positive[0][1]["bexplains_refpacks"]["prompt"] == compiled
    ref_latent, _n = _empty_av_latent(768, 448, 73)
    assert [t.shape for t in latent["samples"].unbind()] == [t.shape for t in ref_latent["samples"].unbind()]
    assert "<Character 1> -> <Subject 1>" in text_map and json.loads(text_json)["counts"]["image"] == 3


def test_image_task_refuses_video_media():
    need_comfy()
    from ndh3rl.nodes.encoder_node import check_image_task
    with pytest.raises(ValueError, match="pictures only"):
        check_image_task(_media(), (), None)
    check_image_task({"pictures": ["P"]}, [(types.SimpleNamespace(kind="image"), 1.0)], None)


def test_reference_map_without_models():
    need_comfy()
    from ndh3rl.refpack import h3_core
    from ndh3rl.nodes.ref_map_node import NDH3ReferenceMap
    packs = _packs(h3_core.add_pack)
    packs = h3_core.add_pack(pack("rain", [audio_entry()]), packs, role="audio")
    node = NDH3ReferenceMap()
    assert NDH3ReferenceMap.OUTPUT_NODE
    res = node.inspect(media=_media(), mods=_mods(), refpacks=packs, prompt="<Character 1> dances like <Motion 1>.",
                       previews=True, llm_style="detailed")
    text, data, ctx, compiled, images, audio, refs = res["result"]
    assert res["ui"]["text"] == [text]
    assert "<Picture 5> = Anna · entry 1 (RefPack)" in text
    assert "<Subject 1>" in compiled and "PROMPT" in text
    assert "@Mod:hero -> <Picture 3> <Audio 3>" in text
    assert "- hero: <Picture 3> <Audio 3>" in ctx
    j = json.loads(data)
    assert j["counts"] == {"image": 7, "video": 2, "audio": 4}
    assert images[:3] == ["P1", "P2", "V1"] and audio[:2] == ["VA1", "A1"]
    assert len(images) == 3 + 4 and len(audio) == 2          # pack audio needs the audio VAE
    assert refs["index"]["counts"] == j["counts"]
    bad = node.inspect(refpacks=packs, prompt="<Item 3> waves.")
    assert "PROMPT PREVIEW ERROR" in bad["result"][0] and bad["result"][3] == ""


def test_duration_node():
    from ndh3rl.nodes.duration_node import NDH3Duration
    assert NDH3Duration().calculate(3.0) == (73,) and NDH3Duration().calculate(5.0) == (124,)


def test_encoder_inputs_after_round_two():
    """D11.10: no negative_prompt; ref_image_size is match/max, and old 'native' prompts still validate."""
    from ndh3rl.nodes.encoder_node import NDH3RefEncode, LEGACY_IMAGE_SIZES
    req = NDH3RefEncode.INPUT_TYPES()["required"]
    assert "negative_prompt" not in req
    assert list(req)[:5] == ["model", "clip", "vae", "prompt", "width"]
    assert NDH3RefEncode.RETURN_NAMES == ("model", "positive", "latent", "reference_map", "reference_json")
    assert NDH3RefEncode.INPUT_TYPES()["optional"]["ref_image_size"][0] == ["match", "max"]
    assert NDH3RefEncode.VALIDATE_INPUTS(ref_image_size="native") is True
    assert NDH3RefEncode.VALIDATE_INPUTS(ref_image_size="max") is True
    assert NDH3RefEncode.VALIDATE_INPUTS(ref_image_size="huge") is not True
    assert LEGACY_IMAGE_SIZES == {"native": "max"}


def test_gather_maps_legacy_native_to_max():
    from ndh3rl.nodes.encoder_node import gather
    seen = []

    def media_fn(media, vae, avae, size, *a):
        seen.append(size)
        return [], []
    for size in ("native", "max", "match"):
        gather("h3_video", "a cat", media={}, ref_image_size=size, media_fn=media_fn)
    assert seen == ["max", "max", "match"]
