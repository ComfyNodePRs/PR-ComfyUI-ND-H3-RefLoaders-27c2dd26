# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""ND H3 Reference Collector: media, RefMods and RefPacks in one ND_H3_REFS link."""
from .. import CATEGORY
from .refs import MEDIA_TYPE, MODS_TYPE, PACKS_TYPE, REFS_TYPE, make_refs


class NDH3RefCollector:
    CATEGORY = CATEGORY
    DESCRIPTION = ("Gather a Media Loader, RefMod Stacks and RefPack Stacks into one 'refs' link, numbered once in "
                   "encoder order: media, then RefMods, then RefPacks, one counter per kind. Feed it to Reference "
                   "Prompt, Reference Map or Reference Encode.")
    RETURN_TYPES = (REFS_TYPE,)
    RETURN_NAMES = ("refs",)
    FUNCTION = "collect"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {}, "optional": {
            "media": (MEDIA_TYPE, {"tooltip": "ND H3 Media Loader (or a Fantastic Media Loader / Prompt Builder bundle)."}),
            "mods": (MODS_TYPE, {"tooltip": "The last RefMod Stack of a chain."}),
            "refpacks": (PACKS_TYPE, {"tooltip": "The last RefPack Stack of a chain, or a scene."}),
        }}

    def collect(self, media=None, mods=None, refpacks=None):
        return (make_refs(media, mods, refpacks),)


NODE_CLASS_MAPPINGS = {"NDH3RefCollector": NDH3RefCollector}
NODE_DISPLAY_NAME_MAPPINGS = {"NDH3RefCollector": "ND H3 Reference Collector"}
