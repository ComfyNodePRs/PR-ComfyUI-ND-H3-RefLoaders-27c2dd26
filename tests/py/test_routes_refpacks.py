# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""RefPack library routes: header-only listing, rename/delete, presets."""
import json
import sys
import types

import pytest

from conftest import need_comfy
from helpers import pack, image_entry, video_entry
from ndh3rl.server import routes_media, routes_refpacks
from test_routes_media import FakeRoutes, req, run


@pytest.fixture
def table(monkeypatch, tmp_path):
    need_comfy()
    srv = types.ModuleType("server")
    srv.PromptServer = types.SimpleNamespace(instance=None)
    monkeypatch.setitem(sys.modules, "server", srv)
    fp = types.SimpleNamespace(get_user_directory=lambda: str(tmp_path / "user"),
                               get_input_directory=lambda: str(tmp_path / "input"),
                               get_output_directory=lambda: str(tmp_path / "output"))
    monkeypatch.setattr(routes_media, "folder_paths", fp)
    (tmp_path / "refpacks" / "references").mkdir(parents=True)
    monkeypatch.setattr(routes_refpacks, "roots", lambda: (tmp_path / "refpacks", tmp_path / "refpacks" / "references"))
    r = FakeRoutes()
    routes_refpacks.register(r)
    return r.table


def test_listing_and_rename(table, tmp_path):
    from ndh3rl.refpack.storage import save_pack, save_references
    from ndh3rl.refpack.set_core import add_pack
    root = tmp_path / "refpacks"
    save_pack(pack("anna", [image_entry(seed=1), image_entry(seed=2)]), root / "cast" / "anna.safetensors",
              fit={"fit_mode": "Pad", "pad_color": "#FFFFFF"})
    save_pack(pack("clip", [video_entry()]), root / "clip.safetensors")
    save_references(add_pack(pack("anna", [image_entry()]), role="character"), root / "references" / "s.references.safetensors")
    data = json.loads(run(table[("GET", "/nd_h3rl/refpacks")](req("GET", "/nd_h3rl/refpacks"))).body)
    by = {p["file"]: p for p in data["packs"]}
    assert by["cast/anna.safetensors"]["kind"] == "image" and by["cast/anna.safetensors"]["count"] == 2
    assert by["cast/anna.safetensors"]["fit"] == {"fit_mode": "Pad", "pad_color": "#FFFFFF"}
    assert "motion" in by["clip.safetensors"]["roles"] and "character" not in by["clip.safetensors"]["roles"]
    assert data["scenes"][0]["groups"][0]["role"] == "character"
    assert data["folders"] == ["cast"]
    r = run(table[("POST", "/nd_h3rl/refpacks/rename")](req("POST", "/x", {"file": "clip.safetensors", "to": "cast/clip2"})))
    assert r.status == 200 and (root / "cast" / "clip2.safetensors").exists()
    r = run(table[("POST", "/nd_h3rl/refpacks/rename")](req("POST", "/x", {"file": "clip.safetensors", "to": "../evil"})))
    assert r.status == 400
    for (m, p), fn in table.items():
        if m == "POST":
            assert run(fn(req("POST", p, {}, token=False))).status == 403


def test_presets(table):
    save = table[("POST", "/nd_h3rl/refpack_presets/save")]
    assert run(save(req("POST", "/x", {"name": "Scene A", "rows": [{"file": "a.safetensors"}]}))).status == 200
    lst = json.loads(run(table[("GET", "/nd_h3rl/refpack_presets")](req("GET", "/x"))).body)
    assert lst["names"] == ["Scene A"]
    got = json.loads(run(table[("POST", "/nd_h3rl/refpack_presets/load")](req("POST", "/x", {"name": "Scene A"}))).body)
    assert got["rows"] == [{"file": "a.safetensors"}]
    # 0.1.2 (R2-6): the RefMod Stack's preset API — categories, filing, rename / clear, delete
    assert run(save(req("POST", "/x", {"name": "B", "rows": [{"file": "b.safetensors", "uid": "x", "on": False}],
                                       "category": "cast"}))).status == 200
    lst = json.loads(run(table[("GET", "/nd_h3rl/refpack_presets")](req("GET", "/x"))).body)
    assert lst["categories"] == ["cast"] and {p["name"]: (p["count"], p["on"]) for p in lst["presets"]} == {"B": (1, 0), "Scene A": (1, 1)}
    got = json.loads(run(table[("POST", "/nd_h3rl/refpack_presets/load")](req("POST", "/x", {"name": "B"}))).body)
    assert got["rows"] == [{"file": "b.safetensors", "on": False}] and got["category"] == "cast"   # uids are not stored
    run(save(req("POST", "/x", {"name": "B", "rows": []})))                  # a re-save without category keeps it
    assert json.loads(run(table[("POST", "/nd_h3rl/refpack_presets/load")](req("POST", "/x", {"name": "B"}))).body)["category"] == "cast"
    run(table[("POST", "/nd_h3rl/refpack_presets/meta")](req("POST", "/x", {"name": "Scene A", "category": "cast"})))
    r = json.loads(run(table[("POST", "/nd_h3rl/refpack_presets/category")](req("POST", "/x", {"from": "cast", "to": "people"}))).body)
    assert r["changed"] == 2
    lst = json.loads(run(table[("GET", "/nd_h3rl/refpack_presets")](req("GET", "/x"))).body)
    assert lst["categories"] == ["people"]
    r = json.loads(run(table[("POST", "/nd_h3rl/refpack_presets/delete")](req("POST", "/x", {"name": "B"}))).body)
    assert r["deleted"] == "B"
    assert run(table[("POST", "/nd_h3rl/refpack_presets/delete")](req("POST", "/x", {"name": "B"}))).status == 404


def test_meta_route(table, tmp_path):
    from ndh3rl.refpack.storage import save_pack, read_meta
    root = tmp_path / "refpacks"
    save_pack(pack("anna", [image_entry(seed=1)]), root / "anna.safetensors")
    post = table[("POST", "/nd_h3rl/refpacks/meta")]
    r = run(post(req("POST", "/x", {"file": "anna.safetensors", "meta": {"ref_type": "outfit", "appearance": "coat"}})))
    assert r.status == 200 and read_meta(root / "anna.safetensors") == {"ref_type": "outfit", "appearance": "coat"}
    r = run(post(req("POST", "/x", {"file": "anna.safetensors", "meta": {"ref_type": "audio"}})))
    assert r.status == 400                                     # an image pack cannot be an audio reference
    data = json.loads(run(table[("GET", "/nd_h3rl/refpacks")](req("GET", "/nd_h3rl/refpacks"))).body)
    assert data["packs"][0]["meta"]["ref_type"] == "outfit"


def test_nsfw_mark(table, tmp_path):
    """R2-7 / D11.7: the mark lives in <stem>.nd.json, shows in the listing, follows a rename, goes on delete."""
    from ndh3rl.refpack.storage import save_pack
    root = tmp_path / "refpacks"
    save_pack(pack("anna", [image_entry(seed=1)]), root / "anna.safetensors")
    mark = table[("POST", "/nd_h3rl/refpacks/nsfw")]
    listing = lambda: json.loads(run(table[("GET", "/nd_h3rl/refpacks")](req("GET", "/x"))).body)["packs"]
    assert listing()[0]["nsfw"] is False
    r = run(mark(req("POST", "/x", {"file": "anna.safetensors", "nsfw": True})))
    assert r.status == 200 and json.loads(r.body)["nsfw"] is True
    assert json.loads((root / "anna.nd.json").read_text()) == {"nsfw": True}
    assert listing()[0]["nsfw"] is True
    run(table[("POST", "/nd_h3rl/refpacks/rename")](req("POST", "/x", {"file": "anna.safetensors", "to": "cast/anna"})))
    assert (root / "cast" / "anna.nd.json").exists() and not (root / "anna.nd.json").exists()
    assert listing()[0]["nsfw"] is True
    run(mark(req("POST", "/x", {"file": "cast/anna.safetensors", "nsfw": False})))
    assert not (root / "cast" / "anna.nd.json").exists() and listing()[0]["nsfw"] is False
    run(mark(req("POST", "/x", {"file": "cast/anna.safetensors", "nsfw": True})))
    run(table[("POST", "/nd_h3rl/refpacks/delete")](req("POST", "/x", {"file": "cast/anna.safetensors"})))
    assert not (root / "cast" / "anna.nd.json").exists()
    assert run(mark(req("POST", "/x", {"file": "missing.safetensors", "nsfw": True}))).status == 404


class _Field:
    def __init__(self, name, data):
        self.name, self._data, self._sent = name, data if isinstance(data, bytes) else data.encode(), False

    async def text(self):
        return self._data.decode()

    async def read_chunk(self):
        if self._sent:
            return b""
        self._sent = True
        return self._data


def multipart_req(fields):
    m = req("POST", "/x")
    items = [_Field(k, v) for k, v in fields.items()]

    class Reader:
        async def next(self):
            return items.pop(0) if items else None

    async def _multipart():
        return Reader()
    m.multipart = _multipart
    return m


def test_set_preview_for_packs_and_scenes(table, tmp_path):
    """R3-6 / D12.6: Replace preview writes <stem>.png beside a pack or a scene; the listing's preview_v changes."""
    import io
    from PIL import Image
    from ndh3rl.refpack.storage import save_pack, save_references
    from ndh3rl.refpack.set_core import add_pack
    root = tmp_path / "refpacks"
    save_pack(pack("anna", [image_entry(seed=1)]), root / "anna.safetensors")
    save_references(add_pack(pack("anna", [image_entry()]), role="character"), root / "references" / "s.references.safetensors")
    buf = io.BytesIO()
    Image.new("RGB", (1200, 600), (200, 30, 30)).save(buf, "PNG")
    setp = table[("POST", "/nd_h3rl/refpacks/set_preview")]
    listing = lambda: json.loads(run(table[("GET", "/nd_h3rl/refpacks")](req("GET", "/x"))).body)
    assert listing()["packs"][0]["preview"] is False
    r = run(setp(multipart_req({"file": "anna.safetensors", "type": "pack", "image": buf.getvalue()})))
    assert r.status == 200, r.body
    with Image.open(root / "anna.png") as im:
        assert max(im.size) == 512
    pk = listing()["packs"][0]
    assert pk["preview"] is True and pk["preview_v"] > 0
    r = run(setp(multipart_req({"file": "s.references.safetensors", "type": "scene", "image": buf.getvalue()})))
    assert r.status == 200 and (root / "references" / "s.references.png").exists()
    assert listing()["scenes"][0]["preview"] is True
    from aiohttp.test_utils import make_mocked_request
    got = run(table[("GET", "/nd_h3rl/refpacks/preview")](make_mocked_request(
        "GET", "/x?file=s.references.safetensors&type=scene", headers={"Host": "127.0.0.1:8188"})))
    assert got.status == 200
    assert run(setp(multipart_req({"file": "nope.safetensors", "type": "pack", "image": buf.getvalue()}))).status == 404
    assert run(setp(multipart_req({"file": "anna.safetensors", "type": "pack", "image": b"not an image"}))).status == 400
