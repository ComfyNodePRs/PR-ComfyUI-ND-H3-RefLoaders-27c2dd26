# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""RefPack Stack / Create / Edit / scenes (Stage 5 acceptance, without H3 weights)."""
import json

import pytest
import torch

from conftest import upstream, need_comfy
from helpers import FakeH3VAE, picture, image_entry, video_entry, audio_entry, pack


@pytest.fixture
def packs():
    need_comfy()
    return {"anna.safetensors": pack("anna", [image_entry(seed=1), image_entry(seed=2)]),
            "clip.safetensors": pack("clip", [video_entry(seed=3)]),
            "song.safetensors": pack("song", [audio_entry(seed=4)], target="h3_video")}


def rows(*specs):
    return json.dumps({"version": 1, "rows": [dict(zip(("file", "role", "weight"), s), uid=f"u{i}", type="pack", on=True)
                                              for i, s in enumerate(specs)]})


def test_stack_weights_share_or_soften(packs):
    from ndh3rl.refpack import stack_node
    loader = lambda name: packs[name]
    r3 = stack_node.build(stack_node.parse_state(rows(("anna.safetensors", "character", 3.0))), loader=loader)
    e = r3["groups"][0]["entries"]
    assert len(e) == 6                                                   # 2 entries x 3 copies, copy-major
    assert e[0]["latent"] is e[2]["latent"] is e[4]["latent"]            # same tensor, no copies made
    r25 = stack_node.build(stack_node.parse_state(rows(("anna.safetensors", "character", 2.5))), loader=loader)
    e = r25["groups"][0]["entries"]
    assert len(e) == 6 and e[0]["latent"] is e[2]["latent"]
    assert e[4]["latent"] is not e[0]["latent"]                          # softened partial copy: a new tensor
    assert torch.isfinite(e[4]["latent"]).all() and 0 <= float(e[4]["vision"].min()) <= float(e[4]["vision"].max()) <= 1
    theirs = upstream("bexplains_refpacks", "core")
    theirs.validate_references(r25)                                      # accepted by BExplains


def test_role_rules(packs):
    from ndh3rl.refpack import stack_node
    loader = lambda name: packs[name]
    with pytest.raises(ValueError, match="takes pictures"):
        stack_node.build(stack_node.parse_state(rows(("clip.safetensors", "character", 1))), loader=loader)
    with pytest.raises(ValueError, match="videos"):
        stack_node.build(stack_node.parse_state(rows(("song.safetensors", "motion", 1))), loader=loader)
    ok = stack_node.build(stack_node.parse_state(rows(("anna.safetensors", "", 1), ("clip.safetensors", "", 1),
                                                     ("song.safetensors", "", 1))), loader=loader)
    assert [g["role"] for g in ok["groups"]] == ["character", "video", "audio"]
    off = json.loads(rows(("anna.safetensors", "character", 1)))
    off["rows"][0]["on"] = False
    assert stack_node.parse_state(json.dumps(off)) == []


def test_scene_round_trip(packs, tmp_path):
    from ndh3rl.refpack import stack_node
    from ndh3rl.refpack.storage import save_references, load_references
    loader = lambda name: packs[name]
    refs = stack_node.build(stack_node.parse_state(rows(("anna.safetensors", "character", 2.0),
                                                       ("clip.safetensors", "motion", 1))), loader=loader)
    path = save_references(refs, tmp_path / "s.references.safetensors")
    back = load_references(path)
    assert [(g["role"], g["role_id"], g["name"], len(g["entries"])) for g in back["groups"]] == \
           [(g["role"], g["role_id"], g["name"], len(g["entries"])) for g in refs["groups"]]
    scene_row = json.dumps({"rows": [{"type": "scene", "file": "s", "weight": 1, "uid": "s"}]})
    again = stack_node.build(stack_node.parse_state(scene_row), scene_loader=lambda n: load_references(path))
    assert [g["role"] for g in again["groups"]] == ["character", "motion"]


def test_create_keep_matches_bexplains():
    need_comfy()
    from ndh3rl.refpack.create_node import NDH3RefPackCreate
    theirs = upstream("h3refpacks", "nodes")
    vae = FakeH3VAE()
    pics = [picture(480, 320, 1), picture(300, 600, 2), picture(512, 512, 3)]
    from ndh3rl.refpack import encode
    assert NDH3RefPackCreate.INPUT_TYPES()["required"]["fit_mode"][1]["default"] == "Keep"
    ours = encode.encode_pictures(vae, pics, "x", 0.3, "Keep")
    for i, p in enumerate(pics):
        ref = theirs.BExplainsH3EncodeImages().encode(vae, p, "x", reference_megapixels=0.3)[0]["entries"][0]
        assert torch.equal(ours["entries"][i]["latent"], ref["latent"])
        assert torch.equal(ours["entries"][i]["vision"], ref["vision"])
    shapes = {tuple(e["vision"].shape) for e in ours["entries"]}
    assert len(shapes) == 3                                            # Keep: every picture its own shape


@pytest.mark.parametrize("mode,color", [("Crop", "#FFFFFF"), ("Pad", "#00FF00"), ("Stretch", "#FFFFFF")])
def test_create_fit_modes_save_fit(tmp_path, monkeypatch, mode, color):
    need_comfy()
    from ndh3rl.refpack import create_node
    from ndh3rl.refpack.storage import read_fit
    monkeypatch.setattr(create_node, "pack_path", lambda rel: tmp_path / rel)
    pics = torch.cat([picture(320, 320, 1)])
    node = create_node.NDH3RefPackCreate()
    vae = FakeH3VAE()
    # one IMAGE batch has one shape, so three shapes go through the helper the library sources use
    from ndh3rl.refpack import encode
    p = encode.encode_pictures(vae, [picture(480, 320, 1), picture(300, 600, 2), picture(512, 512, 3)], "x", 0.3, mode, color)
    assert len({tuple(e["vision"].shape) for e in p["entries"]}) == 1
    if mode == "Pad":
        assert torch.allclose(p["entries"][1]["vision"][0, 0, 0], torch.tensor([0.0, 1.0, 0.0]))
    out = node.create("image", "fit_" + mode, images=pics, vae=vae, fit_mode=mode, pad_color=color, write_preview=False)
    assert read_fit(tmp_path / out["result"][1]) == {"fit_mode": mode, "pad_color": color}
    upstream("bexplains_refpacks", "storage").load_pack(tmp_path / out["result"][1])


def test_edit_remove_reorder_add(tmp_path, monkeypatch):
    need_comfy()
    from ndh3rl.refpack import edit_node
    from ndh3rl.refpack.storage import save_pack, load_pack, read_fit
    monkeypatch.setattr(edit_node, "pack_path", lambda rel: tmp_path / rel)
    original = pack("anna", [image_entry(seed=1), image_entry(seed=2), image_entry(seed=3)])
    save_pack(original, tmp_path / "anna.safetensors")
    node = edit_node.NDH3RefPackEdit()
    out = node.edit("anna.safetensors", remove="2", order="3,1", save_as="anna2", write_preview=False)
    back = load_pack(tmp_path / out["result"][1])
    assert torch.equal(back["entries"][0]["latent"], original["entries"][2]["latent"])     # unchanged: identical
    assert torch.equal(back["entries"][1]["vision"], original["entries"][0]["vision"])
    assert read_fit(tmp_path / out["result"][1]) == {"fit_mode": "Keep", "pad_color": "#FFFFFF"}   # BExplains pack: Keep
    vae = FakeH3VAE()
    keep = node.edit("anna.safetensors", images=picture(300, 600, 9), vae=vae, save_as="k", write_preview=False)
    k = load_pack(tmp_path / keep["result"][1])
    assert k["entries"][-1]["vision"].shape[1:3] != k["entries"][0]["vision"].shape[1:3]   # Keep: own shape
    pad = node.edit("anna.safetensors", images=picture(300, 600, 9), vae=vae, fit_mode="Pad", pad_color="#FF0000",
                    save_as="p", write_preview=False)
    p = load_pack(tmp_path / pad["result"][1])
    assert p["entries"][-1]["vision"].shape == p["entries"][0]["vision"].shape
    assert torch.allclose(p["entries"][-1]["vision"][0, 0, 0], torch.tensor([1.0, 0.0, 0.0]))
    with pytest.raises(ValueError, match="overwrite"):
        node.edit("anna.safetensors", remove="1", write_preview=False)
