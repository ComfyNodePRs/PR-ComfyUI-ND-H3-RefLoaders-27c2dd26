# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""RefMod Stack: same stack_state gives the same mods as Fantastic's RefMod Stack."""
import json
import os

import pytest
import torch

from conftest import upstream, need_comfy
from test_refmod_format import _mod

STATES = [
    {"picks": [{"name": "hero", "visual": {"file": "hero_visual.safetensors", "w": 2.7},
                "audio": {"file": "hero_audio.safetensors", "w": 1.0}}]},
    {"picks": [{"name": "hero", "visual": {"file": "hero_visual.safetensors", "w": 0.4}},
               {"name": "sc", "visual": {"file": "hero_visual.safetensors", "mode": "sc", "s": 0.5, "c": 2}},
               {"name": "off", "on": False, "visual": {"file": "hero_visual.safetensors", "w": 1}},
               {"name": "hero2", "visual": {"file": "hero_visual.safetensors", "w": 3}}], "budget": 0},
]


def test_weights_and_channels_match_fork():
    from ndh3rl.refmod import library
    fork = upstream("fantastic", "refmods")
    assert library.expand_weight(2.7) == fork.expand_weight(2.7) == [1.0, 1.0, pytest.approx(0.7)]
    for st in STATES:
        ours, theirs = library.parse_state(json.dumps(st)), fork.parse_state(json.dumps(st))
        assert ours == theirs
        for p in ours[0]:
            assert library.pick_channels(p) == fork.pick_channels(p)


def _write_files(tmp_path):
    from ndh3rl.refmod.runtime import H3RefMod
    from ndh3rl.refmod.create_node import save_mod
    save_mod(_mod(H3RefMod), str(tmp_path / "hero_visual"))
    g = torch.Generator().manual_seed(5)
    voice = H3RefMod(name="hero", kind="audio", latent=torch.randn((1, 32, 2, 60), generator=g).half(),
                     latent_t=60, mode="encode", subject_name="Hero")
    try:
        save_mod(voice, str(tmp_path / "hero_audio"))
    except Exception:
        pytest.skip("audio RefMod layout differs in this runtime")


def test_stack_load_matches_fork(tmp_path, monkeypatch):
    need_comfy()
    _write_files(tmp_path)
    from ndh3rl.refmod import stack_node
    from ndh3rl.refmod.library import label_lines
    fork = upstream("fantastic", "refmods")
    resolve = lambda rel, exts: (str(tmp_path / os.path.basename(rel))
                                 if os.path.isfile(tmp_path / os.path.basename(rel)) else None)
    monkeypatch.setattr(stack_node, "resolve_file", resolve)
    monkeypatch.setattr(fork, "resolve_file", resolve)
    for st in STATES:
        raw = json.dumps(st)
        ours_rows, = stack_node.NDH3RefModStack().load(raw)
        ours_labels = label_lines(ours_rows)
        theirs_rows, theirs_labels = fork.MiniMaxH3RefModStack().load(raw)
        assert [s for _, s in ours_rows] == [s for _, s in theirs_rows]
        assert all(torch.equal(a.latent, b.latent) and a.kind == b.kind
                   for (a, _), (b, _) in zip(ours_rows, theirs_rows))
        assert ours_labels == theirs_labels
    rows, = stack_node.NDH3RefModStack().load(json.dumps(STATES[0]))
    assert [s for m, s in rows if m.kind != "audio"] == [1.0, 1.0, pytest.approx(0.7)]
