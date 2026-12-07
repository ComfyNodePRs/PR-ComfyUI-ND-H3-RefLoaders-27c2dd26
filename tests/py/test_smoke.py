# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
import importlib.util
import os

from conftest import ROOT, need_comfy


def test_package_imports():
    import ndh3rl
    assert ndh3rl.CATEGORY == "ND/H3 RefLoaders"


def test_h3_native_helpers_present():
    need_comfy()
    from ndh3rl.common import h3_native
    mod = h3_native.native()
    for name in h3_native.REQUIRED:
        assert hasattr(mod, name)
    assert h3_native.temporal_shape(97)[0] % 17 == 5


def test_pack_registers_as_custom_node():
    need_comfy()
    spec = importlib.util.spec_from_file_location(
        "nd_h3_refloaders", os.path.join(ROOT, "__init__.py"),
        submodule_search_locations=[ROOT])
    mod = importlib.util.module_from_spec(spec)
    import sys
    sys.modules["nd_h3_refloaders"] = mod
    spec.loader.exec_module(mod)
    assert mod.WEB_DIRECTORY == "./web"
    for cls, name in mod.NODE_DISPLAY_NAME_MAPPINGS.items():
        assert cls in mod.NODE_CLASS_MAPPINGS
        assert name.startswith("ND H3 ")
        assert getattr(mod.NODE_CLASS_MAPPINGS[cls], "CATEGORY", "").startswith("ND/H3 RefLoaders")
