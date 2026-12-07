# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""Every Python module imports inside ComfyUI (CPU), and every node class
has the attributes ComfyUI reads."""
import importlib
import pkgutil

import pytest

from conftest import need_comfy


def _modules():
    import ndh3rl
    for info in pkgutil.walk_packages(ndh3rl.__path__, "ndh3rl."):
        yield info.name


@pytest.mark.parametrize("name", sorted(_modules()))
def test_module_imports(name):
    if not name.startswith("ndh3rl.refindex") and not name.endswith(".state"):
        need_comfy()
    if name.startswith("ndh3rl.server.") and name != "ndh3rl.server":
        pytest.importorskip("aiohttp")
    importlib.import_module(name)


def test_node_classes_well_formed():
    need_comfy()
    from ndh3rl import CATEGORY
    for name in _modules():
        mod = importlib.import_module(name)
        for cls_name, cls in getattr(mod, "NODE_CLASS_MAPPINGS", {}).items():
            assert cls_name.startswith("NDH3"), cls_name
            assert cls.CATEGORY == CATEGORY, cls_name
            assert callable(getattr(cls, cls.FUNCTION)), cls_name
            types = cls.INPUT_TYPES()
            assert "required" in types or "optional" in types, cls_name
            assert mod.NODE_DISPLAY_NAME_MAPPINGS[cls_name].startswith("ND H3 "), cls_name
