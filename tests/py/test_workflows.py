# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""The example workflows are consistent: links match their sockets, our nodes carry exactly the
widgets their INPUT_TYPES declare, and nothing needs Fantastic or BExplains."""
import glob
import json
import os

from conftest import ROOT, need_comfy

CORE = {"UNETLoader", "CLIPLoader", "VAELoader", "KSampler", "VAEDecode", "VAEDecodeAudio", "CreateVideo",
        "SaveVideo", "SaveImage", "PreviewImage", "PreviewAny", "MarkdownNote"}
PRIMS = {"INT", "FLOAT", "STRING", "BOOLEAN", "ND_H3_MENTION_TEXT"}


def _ours():
    import importlib.util
    import sys
    if "ndpack_wf" not in sys.modules:
        spec = importlib.util.spec_from_file_location("ndpack_wf", os.path.join(ROOT, "__init__.py"),
                                                      submodule_search_locations=[ROOT])
        m = importlib.util.module_from_spec(spec)
        sys.modules["ndpack_wf"] = m
        spec.loader.exec_module(m)
    return sys.modules["ndpack_wf"].NODE_CLASS_MAPPINGS


def _widget_count(cls):
    n = 0
    for sec in ("required", "optional"):
        for _name, spec in cls.INPUT_TYPES().get(sec, {}).items():
            typ, opts = spec[0], (spec[1] if len(spec) > 1 else {})
            if (isinstance(typ, (list, tuple)) or typ in PRIMS) and not opts.get("forceInput"):
                n += 1
    return n


def _check_graph(nodes, links, ours, known_ids, where):
    by_id = {n["id"]: n for n in nodes}
    for n in nodes:
        t = n["type"]
        assert t in ours or t in CORE or t in known_ids, f"{where}: unknown node type {t}"
        assert not t.startswith(("BExplains", "MiniMaxH3Fantastic", "MMH3")), where
        if t in ours:
            assert len(n["widgets_values"]) == _widget_count(ours[t]), f"{where}: {t} widgets"
    for link in links:
        if isinstance(link, dict):
            lid, a, ao, b, bi = link["id"], link["origin_id"], link["origin_slot"], link["target_id"], link["target_slot"]
        else:
            lid, a, ao, b, bi = link[:5]
        if a >= 0:
            assert lid in by_id[a]["outputs"][ao]["links"], f"{where}: link {lid} origin"
        if b >= 0:
            assert by_id[b]["inputs"][bi]["link"] == lid, f"{where}: link {lid} target"
        if a >= 0 and b >= 0:
            out_t = by_id[a]["outputs"][ao]["type"]
            in_t = by_id[b]["inputs"][bi]["type"]
            assert in_t == "*" or out_t in in_t.split(",") or (in_t == "COMBO" and out_t == "COMBO"), \
                f"{where}: link {lid} {out_t} -> {in_t}"


def test_examples():
    need_comfy()
    ours = _ours()
    files = sorted(glob.glob(os.path.join(ROOT, "workflows", "*.json")))
    assert [os.path.basename(f)[:2] for f in files] == ["01", "02", "03", "04", "05", "06", "07"]
    for path in files:
        with open(path, encoding="utf-8") as f:
            wf = json.load(f)
        subs = (wf.get("definitions") or {}).get("subgraphs") or []
        ids = {s["id"] for s in subs}
        _check_graph(wf["nodes"], wf["links"], ours, ids, os.path.basename(path))
        for s in subs:
            _check_graph(s["nodes"], s["links"], ours, ids, os.path.basename(path) + ":" + s["name"])
