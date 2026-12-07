# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""RefMod files: ours open in the fork, the fork's open here, fit in the header."""
import json

import torch
from safetensors import safe_open

from conftest import upstream, need_comfy


def _mod(H3RefMod, **kw):
    g = torch.Generator().manual_seed(3)
    return H3RefMod(name="hero", kind="video", latent=torch.randn((1, 24, 3, 4, 6), generator=g).half(),
                    latent_h=4, latent_w=6, latent_t=3, mode="encode", source="stack", source_shape="1x4x6 +1x4x6 +1x4x6",
                    subject_name="Hero", concept_type="identity", **kw)


def test_ours_opens_in_fork(tmp_path):
    need_comfy()
    from ndh3rl.refmod.runtime import H3RefMod, load_cached
    from ndh3rl.refmod.create_node import save_mod
    fork = upstream("fantastic", "refmod_core")
    stem = str(tmp_path / "hero_visual")
    save_mod(_mod(H3RefMod, fit_mode="Pad", pad_color="#FFFFFF"), stem)
    with safe_open(stem + ".safetensors", framework="pt") as f:
        meta = json.loads(f.metadata()["refmod_meta"])
    assert meta["fit_mode"] == "Pad" and meta["pad_color"] == "#FFFFFF"
    theirs = fork.load_cached(stem)
    ours = load_cached(stem)
    assert torch.equal(theirs.latent, ours.latent) and theirs.subject_name == "Hero"
    assert (ours.fit_mode, ours.pad_color) == ("Pad", "#FFFFFF")


def test_fork_file_opens_here(tmp_path):
    need_comfy()
    from ndh3rl.refmod.runtime import load_cached
    fork_core = upstream("fantastic", "refmod_core")
    fork_create = upstream("fantastic", "refmod_create")
    stem = str(tmp_path / "old")
    fork_create.save_mod(_mod(fork_core.H3RefMod), stem)
    ours = load_cached(stem)
    assert ours.kind == "video" and ours.latent_t == 3
    assert ours.fit_mode == "" and ours.pad_color == ""      # no fit stored: Edit falls back to Pad / white


def test_bundle_rows_and_labels():
    need_comfy()
    from ndh3rl.refmod.runtime import H3RefMod
    from ndh3rl.refmod.library import label_lines
    from ndh3rl.refindex import number, describe
    a = _mod(H3RefMod)
    rows = [(a, 1.0), (a, 1.0), (a, 0.7)]
    assert label_lines(rows).startswith("<Video 1–3> = hero")
    ix = number(describe(mods=rows))
    assert [e["label"] for e in ix["entries"]] == ["<Video 1>", "<Video 2>", "<Video 3>"]
    assert ix["groups"][0]["first_copy"] == ["<Video 1>"]


def test_description_limit_is_600():
    """User request (0.1.1): appearance / voice / retained attributes up to 600 characters."""
    import pytest as _pytest
    from ndh3rl.refmod.library import clean_description, DESCRIPTION_LIMIT
    assert DESCRIPTION_LIMIT == 600
    assert clean_description("a" * 600) == "a" * 600
    with _pytest.raises(ValueError):
        clean_description("a" * 601)
    assert clean_description("two\nlines.") == "two lines"
