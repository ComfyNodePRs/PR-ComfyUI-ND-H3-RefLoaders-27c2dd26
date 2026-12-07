# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""Stage 7: Reference Prompt resolves @-mentions against the Collector's index."""
import glob
import json
import os
import types

from conftest import FIXTURES, need_comfy


def _hero(weight_copies=2):
    look = types.SimpleNamespace(kind="image", name="hero", path="chars/Hero_visual", token_count=1, ref_block=None)
    voice = types.SimpleNamespace(kind="audio", name="hero", path="chars/Hero_audio", token_count=1, ref_block=None)
    return [(look, 1.0)] * weight_copies + [(voice, 1.0)] * weight_copies


def test_mod_mention_weight_two():
    need_comfy()
    from ndh3rl.nodes.collector_node import NDH3RefCollector
    from ndh3rl.nodes.ref_prompt_node import NDH3RefPrompt
    media = {"pictures": ["P1", "P2"], "uids": {"pictures": ["a", "b"]}}
    (refs,) = NDH3RefCollector().collect(media=media, mods=_hero())
    out = NDH3RefPrompt().build("@Mod:Hero sings over @Picture 1, @Mod:Ghost waves, mail a@b.c", refs)
    (pack,) = out["result"]
    from ndh3rl.nodes.ref_prompt_node import NDH3PromptPackUnpack
    prompt, bundle, text_map = NDH3PromptPackUnpack().unpack(pack)
    assert prompt == "<Picture 3> <Audio 1> sings over <Picture 1>, Ghost waves, mail a@b.c"
    assert bundle["prompt"] == prompt and bundle["mods"] is refs["mods"]
    assert "WARNING: @Mod:Ghost: RefMod not found" in text_map


def test_without_refs_everything_is_plain():
    from ndh3rl.nodes.ref_prompt_node import resolve_prompt
    prompt, warnings, _ix, _r = resolve_prompt("@Picture 2 and <Video 1>")
    assert prompt == "Picture 2 and <Video 1>"
    assert any("<Video 1> in the prompt has no reference" in w for w in warnings)


def test_fixtures_through_node_helper():
    """The node resolves exactly as the fixtures (shared with JS) say."""
    from ndh3rl.nodes.ref_prompt_node import resolve_prompt
    from ndh3rl.refindex.numbering import number
    for path in sorted(glob.glob(os.path.join(FIXTURES, "mentions", "*.json"))):
        with open(path, encoding="utf-8") as f:
            case = json.load(f)
        refs = {"version": 1, "index": number(case["description"])}
        prompt, _w, _ix, res = resolve_prompt(case["text"], refs)
        assert prompt == case["expected"]["resolved"], path


def test_prompt_pack_shape_and_unpack():
    """D11.11: one output; the pack is a refs bundle plus prompt / reference_map, so refs inputs read it."""
    from ndh3rl.nodes.ref_prompt_node import NDH3RefPrompt, NDH3PromptPackUnpack
    from ndh3rl.nodes.refs import PROMPT_PACK_TYPE, REFS_TYPE, is_prompt_pack, is_refs, sources
    assert NDH3RefPrompt.RETURN_TYPES == (PROMPT_PACK_TYPE,) and NDH3RefPrompt.RETURN_NAMES == ("prompt_pack",)
    assert list(NDH3RefPrompt.INPUT_TYPES()["optional"]) == ["refs"]
    assert NDH3PromptPackUnpack.RETURN_NAMES == ("prompt", "refs", "reference_map")
    assert NDH3PromptPackUnpack.RETURN_TYPES == ("STRING", REFS_TYPE, "STRING")
    (pack,) = NDH3RefPrompt().build("a cat @Picture 1")["result"]
    assert is_refs(pack) and is_prompt_pack(pack)
    assert pack["prompt"] == "a cat Picture 1" and "Picture 1" in pack["reference_map"]
    prompt, refs, text_map = NDH3PromptPackUnpack().unpack(pack)
    assert prompt == pack["prompt"] and refs["prompt"] == prompt and text_map == pack["reference_map"]
    assert not is_prompt_pack(refs) and "reference_map" not in refs
    assert sources(pack)[3] == []                     # a pack is accepted wherever refs are
    import pytest
    with pytest.raises(ValueError):
        NDH3PromptPackUnpack().unpack(refs)


def test_refs_inputs_take_a_prompt_pack():
    from ndh3rl.nodes.encoder_node import NDH3RefEncode, pick_prompt
    from ndh3rl.nodes.ref_map_node import NDH3ReferenceMap
    from ndh3rl.nodes.refs import REFS_OR_PACK, make_prompt_pack
    assert REFS_OR_PACK == "ND_H3_REFS,ND_H3_PROMPT_PACK"
    assert NDH3RefEncode.INPUT_TYPES()["optional"]["refs"][0] == REFS_OR_PACK
    assert NDH3ReferenceMap.INPUT_TYPES()["optional"]["refs"][0] == REFS_OR_PACK
    pack = make_prompt_pack({"version": 1, "index": {}, "prompt": None}, "from pack", "map")
    w = []
    assert pick_prompt("", pack, w) == "from pack" and not w
    assert pick_prompt("own", pack, w) == "own" and len(w) == 1
    assert pick_prompt("", None, []) == ""
    assert pick_prompt("", {"version": 1, "index": {}, "prompt": "carried"}, []) == "carried"
