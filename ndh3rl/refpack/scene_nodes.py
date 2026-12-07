# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
# Portions adapted from ComfyUI-RefPacks (MIT, BExplains): Save / Load RefPacks References.
# Changes: ND H3 names; scenes live in models/refpacks/references.
"""Save and load a whole references set (a "scene") as one .references.safetensors file."""
from .. import CATEGORY
from .library import SET_TYPE, references_path, reference_files, load_scene
from .storage import save_references, REFERENCES_SUFFIX


def scene_file(filename):
    name = str(filename or "").strip().replace("\\", "/")
    if not name:
        raise ValueError("Give the scene a file name.")
    if not name.endswith(REFERENCES_SUFFIX):
        name = name.removesuffix(".safetensors") + REFERENCES_SUFFIX
    return name


class NDH3RefPackSceneSave:
    CATEGORY = CATEGORY
    DESCRIPTION = "Save a RefPack Stack's whole set (roles, ids, weights already applied) as a scene."
    OUTPUT_NODE = True
    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("saved",)
    FUNCTION = "save"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"refpacks": (SET_TYPE,), "filename": ("STRING", {"default": "scene"}),
                             "overwrite": ("BOOLEAN", {"default": False})}}

    def save(self, refpacks, filename, overwrite=False):
        name = scene_file(filename)
        save_references(refpacks, references_path(name), overwrite=bool(overwrite))
        print(f"[ND H3 RefPack Scene] saved {name} ({len(refpacks['groups'])} groups)")
        return {"ui": {"saved": [name]}, "result": (name,)}


class NDH3RefPackSceneLoad:
    CATEGORY = CATEGORY
    DESCRIPTION = "Load a saved scene (.references.safetensors from models/refpacks/references)."
    RETURN_TYPES = (SET_TYPE,)
    RETURN_NAMES = ("refpacks",)
    FUNCTION = "load"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"filename": (reference_files() or [""],)}}

    def load(self, filename):
        return (load_scene(filename),)


NODE_CLASS_MAPPINGS = {"NDH3RefPackSceneSave": NDH3RefPackSceneSave, "NDH3RefPackSceneLoad": NDH3RefPackSceneLoad}
NODE_DISPLAY_NAME_MAPPINGS = {"NDH3RefPackSceneSave": "ND H3 Save RefPack Scene",
                              "NDH3RefPackSceneLoad": "ND H3 Load RefPack Scene"}
