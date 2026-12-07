# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""Registers every /nd_h3rl/* route group when ComfyUI's PromptServer exists."""
import importlib

from ..common.log import warn

GROUPS = ("auth", "routes_media", "routes_refmods", "routes_refpacks", "routes_presets", "routes_index")

try:
    from server import PromptServer  # only inside ComfyUI
    _routes = PromptServer.instance.routes
except Exception:  # pragma: no cover - tests and offline use
    _routes = None

if _routes is not None:
    for _g in GROUPS:
        try:
            importlib.import_module("." + _g, __package__).register(_routes)
        except ModuleNotFoundError as exc:
            if exc.name != f"{__package__}.{_g}":
                warn("route group %s unavailable: %s", _g, exc)
        except Exception as exc:  # pragma: no cover
            warn("route group %s unavailable: %s", _g, exc)
