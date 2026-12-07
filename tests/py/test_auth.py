# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""The route guard: same-origin + token + JSON."""
from ndh3rl.server import auth


def H(**kw):
    return {k.replace("_", "-"): v for k, v in kw.items()}


def test_cross_origin_rules():
    assert not auth.cross_origin({})
    assert not auth.cross_origin({"Sec-Fetch-Site": "same-origin"})
    assert auth.cross_origin({"Sec-Fetch-Site": "same-site"})
    assert auth.cross_origin({"Sec-Fetch-Site": "cross-site"})
    assert not auth.cross_origin({"Origin": "http://127.0.0.1:8188", "Host": "127.0.0.1:8188"})
    assert auth.cross_origin({"Origin": "http://evil.example", "Host": "127.0.0.1:8188"})
    assert not auth.cross_origin({"Origin": "http://host", "Host": "host:80"})
    assert auth.cross_origin({"Origin": "null", "Host": "host"})


def test_check():
    ok = {auth.TOKEN_HEADER: auth.token(), "Content-Type": "application/json"}
    assert auth.check("POST", ok) is None
    assert auth.check("POST", {**ok, auth.TOKEN_HEADER: "nope"})[1]["token_required"]
    assert auth.check("POST", {**ok, "Content-Type": "text/plain"})[0] == 415
    assert auth.check("POST", {**ok, "Content-Type": "text/plain"}, json_only=False) is None
    assert auth.check("POST", {**ok, "Sec-Fetch-Site": "cross-site"})[0] == 403
