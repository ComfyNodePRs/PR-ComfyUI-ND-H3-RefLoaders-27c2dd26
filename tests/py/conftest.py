# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""Test setup: the repo root on sys.path (``import ndh3rl``) and, when found,
a ComfyUI checkout (COMFYUI_PATH, default ../comfyui-ref) for ``comfy.*``.
Tests that need ComfyUI skip themselves when it is absent."""
import os
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, ROOT)

COMFY = os.environ.get("COMFYUI_PATH") or os.path.join(os.path.dirname(ROOT), "comfyui-ref")
HAVE_COMFY = os.path.isdir(os.path.join(COMFY, "comfy"))
if HAVE_COMFY:
    sys.path.insert(1, COMFY)
    _argv = sys.argv
    sys.argv = [sys.argv[0], "--cpu"]
    try:
        import comfy.options
        comfy.options.enable_args_parsing()
        import folder_paths
        _models = tempfile.mkdtemp(prefix="ndh3rl-models-")
        folder_paths.models_dir = _models
        folder_paths.set_temp_directory(tempfile.mkdtemp(prefix="ndh3rl-temp-"))
        folder_paths.set_input_directory(tempfile.mkdtemp(prefix="ndh3rl-input-"))
        folder_paths.set_output_directory(tempfile.mkdtemp(prefix="ndh3rl-output-"))
    finally:
        sys.argv = _argv

import pytest  # noqa: E402

FIXTURES = os.path.join(ROOT, "tests", "fixtures")


def need_comfy():
    if not HAVE_COMFY:
        pytest.skip("ComfyUI checkout not found (set COMFYUI_PATH)")


@pytest.fixture
def comfy():
    need_comfy()


@pytest.fixture
def models_dir(tmp_path, monkeypatch):
    need_comfy()
    import folder_paths
    monkeypatch.setattr(folder_paths, "models_dir", str(tmp_path))
    return tmp_path


def pytest_collection_modifyitems(config, items):
    if os.environ.get("NDH3RL_H3"):
        return
    skip = pytest.mark.skip(reason="needs MiniMax H3 weights (set NDH3RL_H3=1 on a test bench)")
    for item in items:
        if "h3" in item.keywords:
            item.add_marker(skip)


# --------------------------------------------------------------------------
# Upstream clones for parity tests (skipped when absent).
#   NDH3RL_UPSTREAMS: folder holding the clones (default ../cmp next to the repo)
# --------------------------------------------------------------------------
UPSTREAMS = os.environ.get("NDH3RL_UPSTREAMS") or os.path.join(os.path.dirname(ROOT), "cmp")
UPSTREAM_DIRS = {
    "fantastic": "ComfyUI-Fantastic-MiniMaxH3-PromptBuilder",
    "h3refpacks": "ComfyUI-MiniMax-H3-RefPacks",
    "bexplains_refpacks": "shared",
}


def upstream(alias, module):
    """Import `module` from an upstream clone as package `alias`, without
    running the clone's __init__ (no node registration, no routes)."""
    import importlib
    import types
    need_comfy()
    path = os.path.join(UPSTREAMS, UPSTREAM_DIRS[alias])
    if not os.path.isdir(path):
        pytest.skip(f"upstream clone {UPSTREAM_DIRS[alias]} not found (set NDH3RL_UPSTREAMS)")
    if alias not in sys.modules:
        pkg = types.ModuleType(alias)
        pkg.__path__ = [path]
        sys.modules[alias] = pkg
    if alias == "h3refpacks":
        upstream("bexplains_refpacks", "core")
    return importlib.import_module(f"{alias}.{module}")
