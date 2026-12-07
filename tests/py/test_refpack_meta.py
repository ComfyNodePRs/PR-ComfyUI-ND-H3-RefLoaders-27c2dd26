# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""0.1.1: RefPack type and metadata (Create / Edit / library / stack / Reference Map / encoder)."""
import json

import pytest
import torch

from conftest import need_comfy, upstream
from helpers import FakeH3VAE, picture, image_entry, audio_entry, pack


def test_clean_meta_rules():
    need_comfy()
    from ndh3rl.refpack.meta import clean_meta, voice_caption
    assert clean_meta({"ref_type": "auto", "subject_name": "  ", "appearance": ""}) == {}
    m = clean_meta({"ref_type": "outfit", "subject_name": "Anna", "appearance": "red coat", "junk": 1})
    assert m == {"ref_type": "outfit", "subject_name": "Anna", "appearance": "red coat"}
    with pytest.raises(ValueError, match="Unknown reference type"):
        clean_meta({"ref_type": "hat"})
    with pytest.raises(ValueError):
        clean_meta({"appearance": "x" * 601})
    assert clean_meta({"appearance": "x" * 600})["appearance"] == "x" * 600
    assert voice_caption({"subject_name": "Anna", "voice_description": "warm alto."}) == "It is Anna's voice: warm alto."
    assert voice_caption({"voice_description": "warm  alto"}) == "warm alto"


def test_create_saves_meta_and_stack_uses_type(tmp_path, monkeypatch):
    need_comfy()
    from ndh3rl.refpack import create_node, stack_node
    from ndh3rl.refpack.storage import read_meta, load_pack
    monkeypatch.setattr(create_node, "pack_path", lambda rel: tmp_path / rel)
    node = create_node.NDH3RefPackCreate()
    out = node.create("image", "coat", images=picture(320, 320, 1), vae=FakeH3VAE(), write_preview=True,
                      ref_type="outfit", subject_name="Coat", appearance="long red coat")
    path = tmp_path / out["result"][1]
    assert read_meta(path) == {"ref_type": "outfit", "subject_name": "Coat", "appearance": "long red coat"}
    assert (tmp_path / "coat.png").exists()
    upstream("bexplains_refpacks", "storage").load_pack(path)            # BExplains still reads it
    with pytest.raises(ValueError, match="does not take image"):
        node.create("image", "bad", images=picture(320, 320, 1), vae=FakeH3VAE(), write_preview=False, ref_type="audio")
    p = load_pack(path)
    p["ndh3rl_meta"] = read_meta(path)
    refs = stack_node.build(stack_node.parse_state(json.dumps({"rows": [{"file": "coat.safetensors", "uid": "u",
                                                                        "type": "pack", "role": "", "weight": 1}]})),
                            loader=lambda name: p)
    g = refs["groups"][0]
    assert g["role"] == "outfit"                                          # saved type, auto role
    assert g["ndh3rl"]["meta"]["appearance"] == "long red coat"
    refs2 = stack_node.build(stack_node.parse_state(json.dumps({"rows": [{"file": "coat.safetensors", "uid": "u",
                                                                         "type": "pack", "role": "style", "weight": 1}]})),
                             loader=lambda name: p)
    assert refs2["groups"][0]["role"] == "style"                          # still changeable


def test_audio_preview_and_edit_keeps_meta(tmp_path, monkeypatch):
    need_comfy()
    from ndh3rl.refpack import create_node, edit_node
    from ndh3rl.refpack.storage import save_pack, read_meta
    frame = create_node.waveform_frame({"waveform": torch.sin(torch.linspace(0, 100, 48000)).reshape(1, 1, -1),
                                        "sample_rate": 48000})
    assert frame.shape == (256, 512, 3) and float(frame.max()) <= 1
    monkeypatch.setattr(edit_node, "pack_path", lambda rel: tmp_path / rel)
    save_pack(pack("anna", [image_entry(seed=1), image_entry(seed=2)]), tmp_path / "anna.safetensors",
              meta={"ref_type": "character", "subject_name": "Anna"})
    node = edit_node.NDH3RefPackEdit()
    out = node.edit("anna.safetensors", remove="2", save_as="a2", write_preview=False)
    assert read_meta(tmp_path / out["result"][1]) == {"ref_type": "character", "subject_name": "Anna"}
    out = node.edit("anna.safetensors", save_as="a3", write_preview=False, metadata='{"appearance": "freckles"}')
    assert read_meta(tmp_path / out["result"][1])["appearance"] == "freckles"


def test_rewrite_meta_and_listing(tmp_path):
    need_comfy()
    from ndh3rl.refpack.storage import save_pack, rewrite_meta, read_meta, load_pack
    from ndh3rl.server.routes_refpacks import describe_pack
    path = tmp_path / "anna.safetensors"
    original = pack("anna", [image_entry(seed=1)])
    save_pack(original, path, fit={"fit_mode": "Keep", "pad_color": "#FFFFFF"})
    rewrite_meta(path, {"ref_type": "item", "description": "a lamp"})
    assert read_meta(path) == {"ref_type": "item", "description": "a lamp"}
    assert torch.equal(load_pack(path)["entries"][0]["latent"], original["entries"][0]["latent"])
    d = describe_pack(path, "anna.safetensors")
    assert d["meta"]["ref_type"] == "item" and d["fit"]["fit_mode"] == "Keep"


def test_llm_context_and_encoder_caption():
    need_comfy()
    from ndh3rl.refpack import h3_core
    from ndh3rl.refpack.weight import weighted_group
    from ndh3rl.refindex import number, describe
    from ndh3rl.refindex.llm import llm_context
    from ndh3rl.nodes.encoder_node import gather
    refs = h3_core.add_pack(pack("Anna", [image_entry(seed=1)]), role="character")
    refs = h3_core.add_pack(pack("voice", [audio_entry(seed=2)], target="h3_video"), refs, role="audio")
    for g, meta in zip(refs["groups"], ({"subject_name": "Anna", "appearance": "red hair\nfreckles"},
                                        {"subject_name": "Anna", "voice_description": "warm alto"})):
        g.update(weighted_group(g, 1.0))
        g["ndh3rl"]["meta"] = meta
    index = number(describe(refpacks=refs))
    text = llm_context(index, "detailed")
    assert "    Subject name: Anna" in text and "    Appearance: red hair freckles" in text
    assert "    Voice: warm alto" in text
    assert "Appearance" not in llm_context(index, "compact")
    g = gather("h3_video", "<Character 1> sings.", None, (), refs, voice_description_at_label=True)
    audio = [i for i in g["items"] if i["type"] == "audio"]
    assert audio[0]["caption"] == "It is Anna's voice: warm alto." and g["captions"]
    g2 = gather("h3_video", "<Character 1> sings.", None, (), refs, voice_description_at_label=False)
    assert all("caption" not in i for i in g2["items"])
