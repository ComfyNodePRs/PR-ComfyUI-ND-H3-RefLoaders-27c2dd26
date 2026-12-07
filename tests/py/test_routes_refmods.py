# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""RefMod library routes and stack presets: prefix, guards, preset round trip."""
import json
import sys
import types

import pytest

from ndh3rl.server import routes_media, routes_refmods
from test_routes_media import FakeRoutes, req, run


@pytest.fixture
def table(monkeypatch, tmp_path):
    srv = types.ModuleType("server")
    srv.PromptServer = types.SimpleNamespace(instance=None)
    monkeypatch.setitem(sys.modules, "server", srv)
    fp = types.SimpleNamespace(get_user_directory=lambda: str(tmp_path / "user"),
                               get_input_directory=lambda: str(tmp_path / "input"),
                               get_output_directory=lambda: str(tmp_path / "output"))
    monkeypatch.setattr(routes_media, "folder_paths", fp)
    r = FakeRoutes()
    routes_refmods.register(r)
    return r.table


def test_prefix_and_guards(table):
    paths = {p for _, p in table}
    for need in ("refmods", "refmods/preview", "refmods/rename", "refmods/meta", "refmods/delete",
                 "refmods/set_preview", "refmod_presets", "refmod_presets/save", "refmod_presets/load"):
        assert "/nd_h3rl/" + need in paths
    for (method, path), fn in table.items():
        if method == "POST":
            assert run(fn(req("POST", path, {}, token=False))).status == 403, path


def test_preset_round_trip(table, tmp_path):
    picks = [{"name": "hero", "uid": "x", "visual": {"file": "hero_visual.safetensors", "w": 2.7}}]
    r = run(table[("POST", "/nd_h3rl/refmod_presets/save")](
        req("POST", "/nd_h3rl/refmod_presets/save", {"name": "Cast", "picks": picks})))
    assert r.status == 200, r.body
    lst = json.loads(run(table[("GET", "/nd_h3rl/refmod_presets")](req("GET", "/nd_h3rl/refmod_presets"))).body)
    assert [p["name"] if isinstance(p, dict) else p for p in lst.get("presets", lst.get("names", []))] == ["Cast"]
    assert (tmp_path / "user" / "nd_h3rl" / "refmod_presets" / "Cast.json").exists()


def test_library_scan_runs(table, monkeypatch, tmp_path):
    """The library route actually runs (regression: a stale 'from . import refmods' broke it in ComfyUI)."""
    from ndh3rl.refmod import library
    monkeypatch.setattr(library, "scan_library", lambda: {"items": []})
    r = run(table[("GET", "/nd_h3rl/refmods")](req("GET", "/nd_h3rl/refmods")))
    assert r.status == 200, r.body


def test_marks_keep_other_keys(tmp_path):
    """The sidecar is shared with other ND tools: unmarking keeps their keys."""
    from ndh3rl.common import marks
    stem = tmp_path / "hero"
    (tmp_path / "hero.nd.json").write_text('{"rating": 5}')
    assert marks.set_nsfw(stem, True) is True and marks.read(stem) == {"rating": 5, "nsfw": True}
    assert marks.set_nsfw(stem, False) is False and marks.read(stem) == {"rating": 5}
    (tmp_path / "hero.nd.json").unlink()
    marks.set_nsfw(stem, True)
    marks.set_nsfw(stem, False)
    assert not (tmp_path / "hero.nd.json").exists()


def test_refmod_nsfw_route(table, monkeypatch, tmp_path):
    from ndh3rl.refmod import library
    d = tmp_path / "refmods" / "chars"
    d.mkdir(parents=True)
    (d / "hero_visual.safetensors").write_bytes(b"x")
    items = [{"name": "chars/hero", "visual": {"file": "chars/hero_visual"}}]
    monkeypatch.setattr(library, "scan_library", lambda: {"items": items})
    monkeypatch.setattr(library, "search_dirs", lambda: [str(tmp_path / "refmods")])
    r = run(table[("POST", "/nd_h3rl/refmods/nsfw")](req("POST", "/x", {"name": "chars/hero", "nsfw": True})))
    assert r.status == 200, r.body
    assert (d / "hero.nd.json").exists()
    data = json.loads(run(table[("GET", "/nd_h3rl/refmods")](req("GET", "/x"))).body)
    assert data["items"][0]["nsfw"] is True
    assert run(table[("POST", "/nd_h3rl/refmods/nsfw")](req("POST", "/x", {"name": "nope", "nsfw": True}))).status == 404
