# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""The RefPack compiler: zero offsets give exactly the original; offsets shift."""
import torch

from conftest import upstream, need_comfy
from helpers import image_entry, video_entry, pack


def _refs(add_pack):
    refs = add_pack(pack("anna", [image_entry(seed=1), image_entry(seed=2)]), role="character")
    refs = add_pack(pack("jacket", [image_entry(seed=3)]), refs, role="outfit")
    refs = add_pack(pack("dance", [video_entry()]), refs, role="motion")
    return refs


PROMPT = "<Character 1> wears <Outfit 1> and performs <Motion 1>."


def test_zero_offsets_equal_original():
    need_comfy()
    from ndh3rl.refpack import h3_core as ours
    theirs = upstream("h3refpacks", "core")
    refs = _refs(ours.add_pack)
    for task in ("h3_video",):
        a = ours.assemble(refs, PROMPT, task)
        b = theirs.assemble(refs, PROMPT, task)
        assert a[0] == b[0] and a[3] == b[3]
        assert len(a[1]) == len(b[1]) and all(torch.equal(x["latent"], y["latent"]) for x, y in zip(a[1], b[1])
                                              if "latent" in x)


def test_offsets_shift_labels_and_accept_known():
    need_comfy()
    from ndh3rl.refpack import h3_core as ours
    refs = _refs(ours.add_pack)
    labels = [lab for *_x, lab in ours.reference_layout(refs, {"image": 4, "video": 2})]
    assert labels == ["<Picture 5>", "<Picture 6>", "<Picture 7>", "<Video 3>"]
    compiled, _b, _i, mapping = ours.assemble(refs, PROMPT + " Background <Picture 1>.", "h3_video",
                                             offsets={"image": 4, "video": 2},
                                             known_labels=["<Picture 1>", "<Picture 2>"])
    assert "<Picture 5>" in compiled and "<Picture 1>" in compiled
    assert "<Picture 5>" in mapping


def test_index_matches_layout():
    """refindex numbers RefPacks exactly as the compiler does."""
    need_comfy()
    from ndh3rl.refpack import h3_core as ours
    from ndh3rl.refindex import number, describe
    refs = _refs(ours.add_pack)
    ix = number(describe(refpacks=refs))
    assert [e["label"] for e in ix["entries"]] == [lab for *_x, lab in ours.reference_layout(refs)]
