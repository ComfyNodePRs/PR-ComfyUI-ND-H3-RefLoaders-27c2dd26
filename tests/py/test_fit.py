# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""Image Fit / Padding Color: byte parity with the fork, Keep, defaults."""
import pytest
import torch

from conftest import upstream, need_comfy
from helpers import picture, FakeH3VAE


@pytest.mark.parametrize("mode", ["Crop", "Pad", "Stretch"])
@pytest.mark.parametrize("color", ["#FFFFFF", "#00FF00"])
def test_fit_canvas_matches_fork(mode, color):
    fork = upstream("fantastic", "refmod_create")
    from ndh3rl.common import fit
    for h, w in ((300, 200), (200, 500), (256, 256)):
        img = picture(h, w, seed=h + w)
        assert torch.equal(fit._fit_canvas(img, 320, 192, mode, color), fork._fit_canvas(img, 320, 192, mode, color))
        assert torch.equal(fit._fit_canvas(img, 320, 192, mode, color, mask=True),
                           fork._fit_canvas(img, 320, 192, mode, color, mask=True))
    rect = {"x": 0.1, "y": 0.05, "w": 0.7, "h": 0.8}
    img = fit._fit_canvas(picture(300, 200), 320, 192, mode, color)
    assert torch.equal(fit._canvas_crop(img, rect), fork._canvas_crop(img, rect))


@pytest.mark.parametrize("mode", ["Crop", "Pad", "Stretch"])
def test_create_latent_matches_fork(mode):
    """Create RefMod with 3 differently shaped pictures: same latent as the fork."""
    fork = upstream("fantastic", "refmod_create")
    from ndh3rl.refmod import create_node as ours
    sources = [(picture(480, 320, 1), False), (picture(300, 600, 2), False), (picture(400, 400, 3), False)]
    items = [{}, {"fit_crop": {"x": 0.1, "y": 0.1, "w": 0.8, "h": 0.8}}, {}]
    kw = dict(mode="encode", ref_resolution=256, grid=16, latent_frames=22, steps=0, max_tokens=0,
              label="t", fit_mode=mode, pad_color="#00FF00")
    for its in (None, items):
        a, _ = ours.encode_look(FakeH3VAE(), sources, items=its, **kw)
        b, _ = fork.encode_look(FakeH3VAE(), sources, items=its, **kw)
        assert torch.equal(a, b)


def test_pad_color_checks():
    need_comfy()
    from ndh3rl.common import fit
    assert fit.check_pad_color("00ff00") == "#00FF00"
    for bad in ("#FFF", "red", "#GGGGGG", ""):
        with pytest.raises(ValueError, match="six-digit"):
            fit.check_pad_color(bad)


def test_modes_and_defaults():
    need_comfy()
    from ndh3rl.common import fit
    assert fit.REFMOD_DEFAULT == "Pad" and fit.REFPACK_DEFAULT == "Keep" and fit.PAD_DEFAULT == "#FFFFFF"
    with pytest.raises(ValueError, match="Keep is a RefPack fit mode"):
        fit.check_mode("Keep", "refmod")
    assert fit.check_mode("Keep", "refpack") == "Keep"
    from ndh3rl.refmod.create_node import NDH3RefModCreate
    from ndh3rl.refmod.edit_node import NDH3RefModEdit
    req = NDH3RefModCreate.INPUT_TYPES()
    spec = {**req["required"], **req.get("optional", {})}
    assert spec["fit_mode"][1]["default"] == "Pad" and spec["pad_color"][1]["default"] == "#FFFFFF"
    assert list(spec["fit_mode"][0]) == ["Crop", "Pad", "Stretch"]
    edit = NDH3RefModEdit.INPUT_TYPES()
    espec = {**edit["required"], **edit.get("optional", {})}
    assert espec["fit_mode"][1]["default"] == "as saved"


def test_edit_resolve_fit():
    need_comfy()
    from types import SimpleNamespace
    from ndh3rl.refmod.edit_node import resolve_fit
    assert resolve_fit(SimpleNamespace(fit_mode="", pad_color="")) == ("Pad", "#FFFFFF")
    assert resolve_fit(SimpleNamespace(fit_mode="Crop", pad_color="#112233")) == ("Crop", "#112233")
    assert resolve_fit(SimpleNamespace(fit_mode="Crop", pad_color=""), "Pad", "#00ff00") == ("Pad", "#00FF00")


def test_refpack_keep_and_pad():
    need_comfy()
    from ndh3rl.refpack.encode import fit_pictures
    pics = [picture(480, 320, 1), picture(300, 600, 2)]
    keep = fit_pictures(pics, 0.3, "Keep")
    assert keep[0].shape[1:3] != keep[1].shape[1:3]             # each its own shape
    pad = fit_pictures(pics, 0.3, "Pad", "#00FF00")
    assert pad[0].shape == pad[1].shape
    corner = pad[1][0, 0, 0]
    assert torch.allclose(corner, torch.tensor([0.0, 1.0, 0.0]))  # border in the padding colour
    stretch = fit_pictures(pics, 0.3, "Stretch")
    assert stretch[0].shape == stretch[1].shape
