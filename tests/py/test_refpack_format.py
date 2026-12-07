# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""RefPack files and scenes stay BExplains files; fit rides in its own key."""
import torch

from conftest import upstream, need_comfy
from helpers import image_entry, video_entry, audio_entry, pack


def test_pack_with_fit_opens_in_bexplains(tmp_path):
    need_comfy()
    from ndh3rl.refpack.storage import save_pack, read_fit, load_pack
    theirs = upstream("bexplains_refpacks", "storage")
    p = pack("anna", [image_entry(seed=1), image_entry(seed=2)])
    path = save_pack(p, tmp_path / "anna.safetensors", fit={"fit_mode": "Pad", "pad_color": "#FFFFFF"})
    a, b = load_pack(path), theirs.load_pack(path)
    assert torch.equal(a["entries"][1]["latent"], b["entries"][1]["latent"])
    assert read_fit(path) == {"fit_mode": "Pad", "pad_color": "#FFFFFF"}
    plain = theirs.save_pack(p, tmp_path / "plain.safetensors")
    assert read_fit(plain) == {}


def test_weighted_scene_round_trip(tmp_path):
    need_comfy()
    from ndh3rl.refpack.set_core import add_pack
    from ndh3rl.refpack.storage import save_references, load_references
    from ndh3rl.refpack.weight import weighted_group
    theirs = upstream("bexplains_refpacks", "storage")
    refs = add_pack(pack("anna", [image_entry(seed=1)]), role="character")
    refs = add_pack(pack("clip", [video_entry()]), refs, role="video")
    refs = add_pack(pack("song", [audio_entry()], target="h3_video"), refs, role="audio")
    refs["groups"] = [weighted_group(g, w) for g, w in zip(refs["groups"], (2.5, 1.0, 0.5))]
    path = save_references(refs, tmp_path / "scene.references.safetensors")
    back = theirs.load_references(path)                    # BExplains reads it
    assert len(back["groups"][0]["entries"]) == 3
    assert back["groups"][0]["ndh3rl"]["strengths"] == [1.0, 1.0, 0.5]
    ours = load_references(path)
    assert torch.equal(ours["groups"][2]["entries"][0]["audio_latent"], refs["groups"][2]["entries"][0]["audio_latent"])
