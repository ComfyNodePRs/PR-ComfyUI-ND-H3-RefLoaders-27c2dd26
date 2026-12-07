# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""0.1.2 R2-1: everything ported from the Fantastic Prompt Builder is namespaced, so both packs can
be installed together (its CSS used .mml-* / .mmr-* / .mmh3-* and a <style id="mmr-css"> that the
first loader won)."""
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
WEB = os.path.join(ROOT, "web")
UPSTREAM = re.compile(r"(?<![A-Za-z0-9_-])(?:(?:mml|mmr|mmh3|mmfp|rp|rm)[-_](?=[a-z])|rp2\b)")
STORAGE = re.compile(r"localStorage\.(?:get|set|remove)Item\(\s*[\"'`]([^\"'`]+)")
KEYS = re.compile(r"_KEY\s*=\s*[\"'`]([^\"'`]+)")
EVENTS = re.compile(r"(?:new CustomEvent|addEventListener|removeEventListener)\(\s*[\"'`]([a-z]+-[a-z-]+)")
STYLE_IDS = re.compile(r"(?:injectStyle\(|getElementById\(|id:\s*)[\"'`]([^\"'`]+)")
EXT_NAMES = re.compile(r"registerExtension\(\{\s*name:\s*[\"'`]([^\"'`]+)")
ALLOWED_STRINGS = ("mmh3_subject",)   # a server output key of the (disabled) SAM node
# The common Neural Dreamer NSFW switch (D11.7) is ND-wide on purpose: the same key and event as the ND LoRA
# gallery, so one eye controls every ND window. Allowed only in web/lib/core/nsfw.js.
ND_SHARED = {"nd-nsfw-show", "nd-nsfw-change"}
ND_SHARED_FILE = os.path.join("web", "lib", "core", "nsfw.js")


def web_files():
    for d, _, files in os.walk(WEB):
        for f in files:
            if f.endswith(".js"):
                yield os.path.join(d, f)


def test_no_upstream_prefixes():
    bad = []
    for path in web_files():
        for n, line in enumerate(open(path, encoding="utf-8"), 1):
            for m in UPSTREAM.finditer(line):
                if any(a in line[m.start():m.start() + 20] for a in ALLOWED_STRINGS):
                    continue
                bad.append(f"{os.path.relpath(path, ROOT)}:{n}: {line.strip()[:100]}")
    assert not bad, "un-namespaced upstream prefix:\n" + "\n".join(bad[:20])


def test_keys_events_styles_extensions_are_ours():
    for path in web_files():
        text = open(path, encoding="utf-8").read()
        shared_ok = os.path.relpath(path, ROOT) == ND_SHARED_FILE
        for key in STORAGE.findall(text) + KEYS.findall(text):
            if shared_ok and key in ND_SHARED:
                continue
            assert key.startswith("ndh3rl."), f"{path}: localStorage key {key!r}"
        for ev in EVENTS.findall(text):
            if ev in ("pointerdown", "pointerup") or (shared_ok and ev in ND_SHARED):
                continue
            assert ev.startswith("ndh3rl-"), f"{path}: custom event {ev!r}"
        for sid in STYLE_IDS.findall(text):
            if sid.startswith("$") or not re.match(r"^[a-z][a-z0-9-]*$", sid):
                continue
            assert sid.startswith(("ndh3rl-", "ndm", "ndr")), f"{path}: style/element id {sid!r}"
        for name in EXT_NAMES.findall(text):
            assert name.startswith("ND.H3RefLoaders."), f"{path}: extension name {name!r}"


def test_nd_shared_names_stay_in_one_file():
    for path in web_files():
        if os.path.relpath(path, ROOT) == ND_SHARED_FILE:
            continue
        text = open(path, encoding="utf-8").read()
        for name in ND_SHARED:
            assert name not in text, f"{path}: use web/lib/core/nsfw.js for {name!r}"
