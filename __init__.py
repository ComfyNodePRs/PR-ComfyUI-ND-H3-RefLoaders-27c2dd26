# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""ComfyUI-ND-H3-RefLoaders: standalone MiniMax H3 reference loaders.

Each node group registers on its own: a failure in one group (a missing
optional dependency, an older ComfyUI without native H3) costs that group
only, never the whole pack.
"""
import importlib

NODE_CLASS_MAPPINGS = {}
NODE_DISPLAY_NAME_MAPPINGS = {}

_GROUPS = (
    "ndh3rl.media.loader_node",
    "ndh3rl.media.splitter_node",
    "ndh3rl.refmod.stack_node",
    "ndh3rl.refmod.create_node",
    "ndh3rl.refmod.edit_node",
    "ndh3rl.refmod.inspect_node",
    "ndh3rl.refpack.stack_node",
    "ndh3rl.refpack.create_node",
    "ndh3rl.refpack.edit_node",
    "ndh3rl.refpack.scene_nodes",
    "ndh3rl.nodes.collector_node",
    "ndh3rl.nodes.ref_prompt_node",
    "ndh3rl.nodes.ref_map_node",
    "ndh3rl.nodes.encoder_node",
    "ndh3rl.nodes.duration_node",
)

for _name in _GROUPS:
    try:
        _mod = importlib.import_module("." + _name, __name__)
    except ModuleNotFoundError as exc:  # a group that is not part of this build yet
        if _name.rsplit(".", 1)[-1] in str(exc):
            continue
        print(f"[ND H3] {_name} unavailable: {exc}")
        continue
    except Exception as exc:  # pragma: no cover - reported, never fatal
        print(f"[ND H3] {_name} unavailable: {exc}")
        continue
    NODE_CLASS_MAPPINGS.update(getattr(_mod, "NODE_CLASS_MAPPINGS", {}))
    NODE_DISPLAY_NAME_MAPPINGS.update(getattr(_mod, "NODE_DISPLAY_NAME_MAPPINGS", {}))

try:
    from .ndh3rl.server import routes  # noqa: F401  (registers /nd_h3rl/* when PromptServer exists)
except Exception as exc:  # pragma: no cover
    print(f"[ND H3] routes unavailable: {exc}")

WEB_DIRECTORY = "./web"

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
