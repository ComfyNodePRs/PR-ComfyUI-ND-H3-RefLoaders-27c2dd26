# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
# Portions adapted from Fantastic MiniMax H3 Prompt Builder (MIT, Copyright (c) 2026 Adudeguyman),
# neural-dreamer fork commit 1d6378c, web_api.py: the session token, the cross-origin test and the
# route guard. Changes: own route prefix and header; usable without aiohttp for tests.
"""Session token (synchronizer-token pattern) and the guard every
state-changing /nd_h3rl/ route uses.

One random token per server process. The frontend reads it from a
same-origin GET and sends it back in X-NDH3RL-Token; a page on another
origin can POST but can never read that GET, so it cannot learn the token.
"""
import hmac
import secrets
import time

from ..common.log import log

PREFIX = "/nd_h3rl"
TOKEN_HEADER = "X-NDH3RL-Token"
_TOKEN = secrets.token_urlsafe(32)


def token():
    return _TOKEN


def host_port(value):
    """('host', port or None) from a Host header or an Origin's authority."""
    v = (value or "").strip().lower()
    if not v or "@" in v:
        return "", None
    if v.startswith("["):
        end = v.find("]")
        if end < 0:
            return "", None
        host, rest = v[1:end], v[end + 1:]
    else:
        host, sep, port = v.partition(":")
        rest = (":" + port) if sep else ""
    if not host:
        return "", None
    if not rest:
        return host, None
    if not rest.startswith(":") or not rest[1:].isdigit():
        return "", None
    return host, int(rest[1:])


def same_authority(origin, host_header):
    origin = (origin or "").strip()
    if not origin or origin.lower() == "null":
        return False
    scheme, sep, rest = origin.partition("://")
    if not sep:
        return False
    o_host, o_port = host_port(rest.split("/", 1)[0])
    h_host, h_port = host_port(host_header)
    if not o_host or not h_host or o_host != h_host:
        return False
    default = 443 if scheme.strip().lower() == "https" else 80
    return (o_port or default) == (h_port or default)


def cross_origin(headers):
    """Is this request provably from another web origin? Sec-Fetch-Site is
    authoritative when present (only same-origin and none pass); otherwise an
    Origin must name this host and port; no browser headers at all passes."""
    sfs = (headers.get("Sec-Fetch-Site") or "").strip().lower()
    if sfs:
        return sfs not in ("same-origin", "none")
    origin = (headers.get("Origin") or "").strip()
    if not origin:
        return False
    return not same_authority(origin, headers.get("Host"))


def check(method, headers, json_only=True):
    """None when the request may proceed, else (status, payload)."""
    if cross_origin(headers):
        return 403, {"error": "cross-origin request refused"}
    sent = headers.get(TOKEN_HEADER) or ""
    if not hmac.compare_digest(sent, _TOKEN):
        return 403, {"error": "missing or stale session token", "token_required": True}
    if json_only:
        ctype = (headers.get("Content-Type") or "").split(";")[0].strip().lower()
        if ctype != "application/json":
            return 415, {"error": "expected Content-Type: application/json"}
    return None


_REFUSAL_WINDOW = 60.0
_refusals = {}


def _log_refusal(request, reason):
    key = (request.method, request.path, reason)
    now = time.monotonic()
    last, quiet = _refusals.get(key, (None, 0))
    if last is not None and now - last < _REFUSAL_WINDOW:
        _refusals[key] = (last, quiet + 1)
        return
    _refusals[key] = (now, 0)
    more = f" ({quiet} more like it in the last minute)" if quiet else ""
    log(f"refused {request.method} {request.path}: {reason}{more}")


def guard(json_only=True):
    """aiohttp route decorator applying check()."""
    def wrap(handler):
        async def inner(request):
            from aiohttp import web
            bad = check(request.method, request.headers, json_only)
            if bad is not None:
                _log_refusal(request, bad[1]["error"])
                return web.json_response(bad[1], status=bad[0])
            return await handler(request)
        inner.__name__ = handler.__name__
        inner.__doc__ = handler.__doc__
        return inner
    return wrap


def readonly():
    """For GET routes: cross-origin requests refused, no token needed."""
    def wrap(handler):
        async def inner(request):
            from aiohttp import web
            if cross_origin(request.headers):
                _log_refusal(request, "cross-origin request refused")
                return web.json_response({"error": "cross-origin request refused"}, status=403)
            return await handler(request)
        inner.__name__ = handler.__name__
        inner.__doc__ = handler.__doc__
        return inner
    return wrap


def register(routes):
    from aiohttp import web

    @routes.get(PREFIX + "/token")
    @readonly()
    async def nd_token(request):
        return web.json_response({"token": _TOKEN}, headers={"Cache-Control": "no-store"})
