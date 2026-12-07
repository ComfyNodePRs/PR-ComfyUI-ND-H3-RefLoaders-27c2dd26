# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""Numbering fixtures (shared with tests/js/numbering.test.mjs)."""
import glob
import json
import os

import pytest

from conftest import FIXTURES
from ndh3rl.refindex import number, offsets_before
from ndh3rl.refindex.weights import expand_strengths

CASES = sorted(glob.glob(os.path.join(FIXTURES, "numbering", "*.json")))


@pytest.mark.parametrize("path", CASES, ids=[os.path.basename(p)[:-5] for p in CASES])
def test_fixture(path):
    case = json.load(open(path, encoding="utf-8"))
    ix = number(case["description"])
    exp = case["expected"]
    assert [[e["id"], e["label"]] for e in ix["entries"]] == exp["labels"]
    assert ix["counts"] == exp["counts"]
    got = [{k: g.get(k) for k in ("source", "name", "labels", "first_copy", "alias", "subject", "enabled") if k in g}
           for g in ix["groups"]]
    assert got == exp["groups"]


def test_plan_example_labels():
    case = json.load(open(os.path.join(FIXTURES, "numbering", "01_plan_example.json"), encoding="utf-8"))
    labels = dict(number(case["description"]) and [(e["id"], e["label"]) for e in number(case["description"])["entries"]])
    assert labels["m:vaud:u3"] == "<Audio 1>" and labels["m:vid:u3"] == "<Video 1>"
    assert labels["r:Hero:look:2"] == "<Picture 4>"
    assert labels["p:Anna:0:1"] == "<Picture 5>"


def test_offsets():
    case = json.load(open(os.path.join(FIXTURES, "numbering", "01_plan_example.json"), encoding="utf-8"))
    ix = number(case["description"])
    assert offsets_before(ix, "refmods") == {"image": 2, "video": 1, "audio": 2}
    assert offsets_before(ix, "refpacks") == {"image": 4, "video": 2, "audio": 3}


@pytest.mark.parametrize("w,expected", [(2.7, [1.0, 1.0, 0.7]), (1, [1.0]), (0.5, [0.5]), (0, []),
                                        (-1, []), (10, [1.0] * 10), (12, [1.0] * 10), ("x", [])])
def test_expand_strengths(w, expected):
    assert expand_strengths(w) == expected


def test_expand_matches_fork():
    from conftest import upstream
    fork = upstream("fantastic", "refmods")
    for w in (0, 0.05, 0.3, 1, 1.5, 2.7, 3.33, 9.99, 10):
        assert expand_strengths(w) == fork.expand_weight(w), w
