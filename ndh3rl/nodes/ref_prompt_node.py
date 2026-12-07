# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""ND H3 Reference Prompt: a prompt with @-mentions resolved to H3 tags."""
from .. import CATEGORY
from ..refindex.mentions import check_native_tags, resolve
from ..refindex.numbering import number
from ..refindex.model import empty_description
from ..refindex.render import reference_map
from .refs import MENTION_TYPE, PROMPT_PACK_TYPE, REFS_TYPE, is_refs, make_prompt_pack, unpack


def resolve_prompt(text, refs=None):
    """-> (prompt, warnings, index). Missing or disabled references become their plain name."""
    if refs is not None and not is_refs(refs):
        raise ValueError("'refs' is not an ND H3 references bundle (connect a Reference Collector).")
    index = refs["index"] if refs is not None else number(empty_description())
    res = resolve(text or "", index)
    warnings = list(res["warnings"]) + check_native_tags(res["resolved"], index)
    return res["resolved"], warnings, index, res


class NDH3RefPrompt:
    CATEGORY = CATEGORY
    DESCRIPTION = ("Write the prompt with @-mentions: type @ for a list of the references feeding 'refs' "
                   "(@Picture 2, @Mod:Hero, @Pack:Anna, @Mod:Hero.voice, @@ for a literal @). Mentions become "
                   "H3 tags: a RefMod gives the first copy of each of its slots joined by a space; a missing or "
                   "disabled reference becomes its plain name, with a warning in the map. One output, 'prompt_pack': "
                   "the references with the resolved prompt and its map. Wire it to Reference Encode or "
                   "Reference Map 'refs' as it is, or split it with ND H3 Prompt Pack Unpack.")
    RETURN_TYPES = (PROMPT_PACK_TYPE,)
    RETURN_NAMES = ("prompt_pack",)
    FUNCTION = "build"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"text": (MENTION_TYPE, {"multiline": True, "default": ""})},
                "optional": {"refs": (REFS_TYPE, {"tooltip": "From a Reference Collector."})}}

    def build(self, text, refs=None):
        prompt, warnings, index, _res = resolve_prompt(text, refs)
        bundle = dict(refs or {"version": 1, "media": None, "mods": None, "refpacks": None, "index": index})
        bundle.pop("reference_map", None)
        bundle.pop("prompt_pack", None)
        text_map = reference_map(index, warnings, prompt=prompt)
        return {"ui": {"text": [text_map]}, "result": (make_prompt_pack(bundle, prompt, text_map),)}


class NDH3PromptPackUnpack:
    CATEGORY = CATEGORY
    DESCRIPTION = ("Split a Reference Prompt's prompt_pack into the resolved prompt (STRING), the references "
                   "(refs, carrying that prompt) and the reference map text.")
    RETURN_TYPES = ("STRING", REFS_TYPE, "STRING")
    RETURN_NAMES = ("prompt", "refs", "reference_map")
    FUNCTION = "unpack"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"prompt_pack": (PROMPT_PACK_TYPE, {"tooltip": "From a Reference Prompt."})}}

    def unpack(self, prompt_pack):
        return unpack(prompt_pack)


NODE_CLASS_MAPPINGS = {"NDH3RefPrompt": NDH3RefPrompt, "NDH3PromptPackUnpack": NDH3PromptPackUnpack}
NODE_DISPLAY_NAME_MAPPINGS = {"NDH3RefPrompt": "ND H3 Reference Prompt",
                              "NDH3PromptPackUnpack": "ND H3 Prompt Pack Unpack"}
