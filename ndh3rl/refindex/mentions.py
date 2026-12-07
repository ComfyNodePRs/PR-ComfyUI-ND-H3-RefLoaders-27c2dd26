# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""@-mentions: find them in a prompt and resolve them against an index.

Grammar (plan, "Синтаксис @-упоминаний")::

    mention := "@" ( media | mod | pack )   ; after start, whitespace or one of ([{"'«—,;:
    media   := ("Picture" | "Video" | "Audio") " " int
    mod     := "Mod:"  name [ "#" int ] [ "." mchannel ]
    pack    := "Pack:" name [ "#" int ] [ "." pchannel ]
    name    := bare | "[" any-but-"]" "]"
    "@@"    := a literal "@"

Fixed behaviour (no node settings): ``@Mod:Name`` is the first copy of each of
its channels joined by a space; a missing or disabled reference becomes its
plain name and a warning. Mirrored by web/lib/index/mentions.js.
"""
import re

from .model import KIND_LABEL

LEFT_OK = set("([{\"'«—,;:")
# A bare name stops at whitespace, '.', '@', '#', brackets and trailing punctuation.
BARE = r"[^\s.@#\[\]<>,;:!?()\{\}\"'«»]+"
NAME = r"(?:\[(?P<xb>[^\]]*)\]|(?P<xn>" + BARE + r"))"
MOD_CHANNELS = {"look": "look", "voice": "voice", "picture": "image", "video": "video", "audio": "audio"}
PACK_CHANNELS = {"picture": "image", "video": "video", "audio": "audio"}
MEDIA = {"picture": "image", "video": "video", "audio": "audio"}

_TOKEN = re.compile(
    r"@@"
    r"|@(?P<media>Picture|Video|Audio) (?P<num>\d+)"
    r"|@(?P<src>Mod|Pack):" + NAME +
    r"(?:#(?P<k>\d+))?(?:\.(?P<ch>[A-Za-z]+)\b)?")


def _left_ok(text, i):
    return i == 0 or text[i - 1].isspace() or text[i - 1] in LEFT_OK


def find(text):
    """[(start, end, match-dict)] for every mention; '@@' as kind 'escape'."""
    out = []
    for m in _TOKEN.finditer(text or ""):
        i = m.start()
        raw = m.group(0)
        if raw == "@@":
            out.append((i, m.end(), {"type": "escape"}))
            continue
        if not _left_ok(text, i):
            continue
        if m.group("media"):
            out.append((i, m.end(), {"type": "media", "kind": MEDIA[m.group("media").lower()],
                                     "n": int(m.group("num"))}))
            continue
        name = m.group("xb") if m.group("xb") is not None else m.group("xn")
        ch = m.group("ch")
        end = m.end()
        src = m.group("src").lower()
        table = MOD_CHANNELS if src == "mod" else PACK_CHANNELS
        if ch is not None and ch.lower() not in table:
            # not a channel: the dot is ordinary text ("@Mod:Hero.")
            end = m.start("ch") - 1
            ch = None
        out.append((i, end, {"type": src, "name": name, "k": int(m.group("k")) if m.group("k") else None,
                             "channel": ch.lower() if ch else None}))
    return out


def _plain(info):
    if info["type"] == "media":
        return f"{KIND_LABEL[info['kind']]} {info['n']}"
    return info["name"]


def _pick_group(index, source, name, k):
    exact = [g for g in index["groups"] if g["source"] == source and g["name"] == name]
    if not exact:
        exact = [g for g in index["groups"] if g["source"] == source and g["name"].lower() == name.lower()]
    if not exact:
        return None, "missing"
    if k is not None:
        return (exact[k - 1], "ok") if 1 <= k <= len(exact) else (None, "missing")
    return exact[0], ("ambiguous" if len(exact) > 1 else "ok")


def _first_of(index, group, source, channel=None, kind=None):
    out = []
    for e in index["entries"]:
        if e["source"] != source or e["name"] != group["name"] or e.get("copy") != 1:
            continue
        if channel and e.get("channel") != channel:
            continue
        if kind and e["kind"] != kind:
            continue
        out.append(e["label"])
    return out


def resolve_one(index, info):
    """-> (out_text, status, target_labels)."""
    t = info["type"]
    if t == "media":
        lab = f"<{KIND_LABEL[info['kind']]} {info['n']}>"
        if any(e["label"] == lab for e in index["entries"]):
            return lab, "ok", [lab]
        return _plain(info), "missing", []
    source = "refmod" if t == "mod" else "refpack"
    group, status = _pick_group(index, source, info["name"], info["k"])
    if group is None:
        return _plain(info), "missing", []
    if not group.get("enabled", True) or not group.get("labels"):
        return _plain(info), "disabled", []
    ch = info.get("channel")
    if source == "refmod":
        if ch is None:
            labels = list(group["first_copy"])
        elif ch in ("look", "voice"):
            labels = (group["channels"].get(ch) or [])[:1]
        else:
            labels = [lab for lab in group["first_copy"]
                      if any(e["label"] == lab and e["kind"] == MOD_CHANNELS[ch] and e.get("channel") == "look"
                             for e in index["entries"])][:1]
    else:
        if ch is None:
            if group.get("alias"):
                labels = [group["alias"]]
            elif group.get("role") == "subject" and group.get("subject"):
                labels = [group["subject"]]
            else:
                labels = list(group["first_copy"])
        else:
            kind = PACK_CHANNELS[ch]
            labels = [lab for lab in group["first_copy"] if lab.startswith(f"<{KIND_LABEL[kind]} ")]
    if not labels:
        return _plain(info), "missing", []
    return " ".join(labels), status, labels


def _warning(raw, status, info):
    what = {"media": "reference", "mod": "RefMod", "pack": "RefPack"}[info["type"]]
    if status == "missing":
        return f"{raw}: {what} not found or disabled; inserted the plain name without a tag"
    if status == "disabled":
        return f"{raw}: {what} is disabled or has weight 0; inserted the plain name without a tag"
    if status == "ambiguous":
        return f"{raw}: several {what}s share this name; used the first (write #2, #3 to pick another)"
    return None


def resolve(text, index):
    """-> {"input", "resolved", "mentions": [...], "warnings": [...]}"""
    text = text or ""
    parts, mentions, warnings = [], [], []
    pos = 0
    for start, end, info in find(text):
        parts.append(text[pos:start])
        pos = end
        if info["type"] == "escape":
            parts.append("@")
            continue
        raw = text[start:end]
        out, status, labels = resolve_one(index, info)
        parts.append(out)
        mentions.append({"raw": raw, "span": [start, end], "status": status, "out": out})
        w = _warning(raw, status, info)
        if w:
            warnings.append(w)
    parts.append(text[pos:])
    return {"input": text, "resolved": "".join(parts), "mentions": mentions, "warnings": warnings}


NATIVE_TAG = re.compile(r"<(Picture|Video|Audio) (\d+)>")


def check_native_tags(text, index):
    """Hand-typed <Picture n> tags that point at nothing."""
    have = {e["label"] for e in index["entries"]}
    out = []
    for m in NATIVE_TAG.finditer(text or ""):
        if m.group(0) not in have:
            out.append(f"{m.group(0)} in the prompt has no reference")
    return list(dict.fromkeys(out))
