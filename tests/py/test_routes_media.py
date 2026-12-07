# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""Media Loader routes: prefix, guards, presets round trip (no ComfyUI server)."""
import asyncio
import json
import sys
import types

import pytest
from aiohttp.test_utils import make_mocked_request

from ndh3rl.server import auth, routes_media


class FakeRoutes:
    def __init__(self):
        self.table = {}

    def _add(self, method, path):
        def deco(fn):
            self.table[(method, path)] = fn
            return fn
        return deco

    def get(self, path):
        return self._add("GET", path)

    def post(self, path):
        return self._add("POST", path)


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
    routes_media.register(r)
    return r.table


def req(method, path, body=None, token=True):
    headers = {"Content-Type": "application/json", "Host": "127.0.0.1:8188"}
    if token:
        headers[auth.TOKEN_HEADER] = auth.token()
    m = make_mocked_request(method, path, headers=headers)
    if body is not None:
        async def _json():
            return body
        m.json = _json
    return m


def run(coro):
    return asyncio.new_event_loop().run_until_complete(coro)


def test_routes_prefixed_and_complete(table):
    paths = {p for _, p in table}
    assert all(p.startswith("/nd_h3rl/") for p in paths)
    for need in ("upload", "extract_audio", "bake", "browse", "mkdir", "capabilities", "presets",
                 "presets/save", "presets/load", "presets/delete", "refmod_uploads/sweep"):
        assert "/nd_h3rl/" + need in paths
    assert not any("mask" in p or "edit_files" in p for p in paths)


def test_posts_need_the_token(table):
    for (method, path), fn in table.items():
        if method != "POST":
            continue
        resp = run(fn(req("POST", path, {}, token=False)))
        assert resp.status == 403, path
        assert json.loads(resp.body)["token_required"]


def test_preset_round_trip(table, tmp_path):
    items = [{"kind": "picture", "file": "nd_h3rl/media/a.png [input]", "name": "a.png", "uid": "u1"}]
    r = run(table[("POST", "/nd_h3rl/presets/save")](req("POST", "/nd_h3rl/presets/save",
                                                         {"name": "Set A", "items": items})))
    assert r.status == 200, r.body
    lst = json.loads(run(table[("GET", "/nd_h3rl/presets")](req("GET", "/nd_h3rl/presets"))).body)
    assert lst["names"] == ["Set A"]
    assert (tmp_path / "user" / "nd_h3rl" / "media_presets" / "Set A.json").exists()


def test_helpers():
    assert routes_media.kind_for("x.MP4") == "video"
    assert routes_media.kind_for("x.txt") is None
    assert routes_media._safe("../../evil name.png") == "evil_name.png"
