# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""@-mention fixtures (shared with tests/js/mentions.test.mjs)."""
import glob
import json
import os

import pytest

from conftest import FIXTURES
from ndh3rl.refindex import number, resolve, check_native_tags

CASES = sorted(glob.glob(os.path.join(FIXTURES, "mentions", "*.json")))


@pytest.mark.parametrize("path", CASES, ids=[os.path.basename(p)[:-5] for p in CASES])
def test_fixture(path):
    case = json.load(open(path, encoding="utf-8"))
    r = resolve(case["text"], number(case["description"]))
    exp = case["expected"]
    assert r["resolved"] == exp["resolved"]
    assert [[m["raw"], m["status"], m["out"]] for m in r["mentions"]] == exp["mentions"]
    assert len(r["warnings"]) == exp["warnings"]
    for m in r["mentions"]:
        assert case["text"][m["span"][0]:m["span"][1]] == m["raw"]


def _plan():
    return number(json.load(open(os.path.join(FIXTURES, "numbering", "01_plan_example.json"),
                                 encoding="utf-8"))["description"])


def test_mod_joins_first_copies():
    assert resolve("@Mod:Hero", _plan())["resolved"] == "<Picture 3> <Audio 3>"


def test_missing_is_plain_name_with_warning():
    r = resolve("hi @Pack:Bob!", _plan())
    assert r["resolved"] == "hi Bob!"
    assert r["mentions"][0]["status"] == "missing" and r["warnings"]


def test_email_and_escape():
    assert resolve("a@b.c @@Mod:Hero", _plan())["resolved"] == "a@b.c @Mod:Hero"


def test_native_tag_check():
    assert check_native_tags("<Picture 3> and <Picture 99>", _plan()) == ["<Picture 99> in the prompt has no reference"]
