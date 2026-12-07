# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""common.soften matches the fork's RefMod weakening exactly; RefPack weight."""
import torch

from conftest import upstream, need_comfy
from helpers import image_entry, video_entry, audio_entry


def test_blur_and_soften_match_fork():
    fork = upstream("fantastic", "refmod_core")
    from ndh3rl.common import soften as ours
    g = torch.Generator().manual_seed(1)
    for z in (torch.randn((1, 24, 1, 20, 34), generator=g), torch.randn((1, 24, 7, 12, 20), generator=g),
              torch.randn((1, 32, 2, 160), generator=g)):
        assert torch.equal(ours._blur_latent(z), fork._blur_latent(z))
    frames = torch.rand((3, 64, 96, 3), generator=g)
    for s in (0.0, 0.3, 0.7, 1.0):
        assert torch.equal(ours.soften(frames, s, 4, 6), fork.soften(frames, s, 4, 6))


def test_soften_entry_shares_and_copies():
    need_comfy()
    from ndh3rl.common.soften import soften_entry
    e = image_entry()
    assert soften_entry(e, 1.0) is e
    weak = soften_entry(e, 0.5)
    assert weak is not e and weak["latent"] is not e["latent"] and weak["strength"] == 0.5
    assert float(weak["vision"].min()) >= 0 and float(weak["vision"].max()) <= 1
    a = audio_entry()
    assert soften_entry(a, 0.4)["audio_latent"].shape == a["audio_latent"].shape


def test_weighted_group_copy_major():
    need_comfy()
    from ndh3rl.refpack.weight import weighted_group
    e1, e2 = image_entry(seed=1), image_entry(seed=2)
    g = {"role": "character", "role_id": 1, "name": "Anna", "entries": [e1, e2]}
    out = weighted_group(g, 2.7)
    assert out["ndh3rl"]["strengths"] == [1.0, 1.0, 0.7] and out["ndh3rl"]["base_entries"] == 2
    es = out["entries"]
    assert len(es) == 6
    assert es[0] is e1 and es[1] is e2 and es[2] is e1 and es[3] is e2      # full copies share tensors
    assert es[4]["latent"] is not e1["latent"] and es[4]["strength"] == 0.7
    assert weighted_group(g, 0) is None
    again = weighted_group(out, 1.0)        # re-weighting starts from the base entries
    assert len(again["entries"]) == 2 and again["entries"][0] is e1


def test_soften_commutes_with_window():
    need_comfy()
    from ndh3rl.common.soften import soften_entry
    from ndh3rl.refpack.h3_core import reference_window
    v = video_entry(frames=73)
    refs = lambda e: {"target": "h3_video", "groups": [{"role": "video", "role_id": 1, "name": "c", "entries": [e]}]}
    a = reference_window(refs(soften_entry(v, 0.6)), 39)["groups"][0]["entries"][0]
    b = soften_entry(reference_window(refs(v), 39)["groups"][0]["entries"][0], 0.6)
    assert torch.allclose(a["latent"], b["latent"], atol=1e-6)
    assert torch.allclose(a["vision"], b["vision"], atol=1e-6)
