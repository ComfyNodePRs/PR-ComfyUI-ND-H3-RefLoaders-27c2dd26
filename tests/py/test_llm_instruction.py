# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""docs/llm_instruction.md (D12.12): both languages, and its example matches the code."""
import re
from pathlib import Path

from ndh3rl.refindex.llm import llm_context
from ndh3rl.refindex.numbering import number

DOC = (Path(__file__).resolve().parents[2] / "docs" / "llm_instruction.md").read_text(encoding="utf-8")
EXAMPLE = {"task": "h3_video",
           "media": {"pictures": [{"uid": "a", "name": "street.png"}],
                     "videos": [{"uid": "v", "name": "dance.mp4", "paired_audio": True}],
                     "audios": [{"uid": "s", "name": "song.wav"}], "hidden": 0},
           "refmods": [{"name": "Hero", "file": "chars/hero", "enabled": True,
                        "rows": [{"channel": "look", "kind": "image", "strength": 1.0},
                                 {"channel": "look", "kind": "image", "strength": 0.7},
                                 {"channel": "voice", "kind": "audio", "strength": 1.0}],
                        "meta": {"concept_type": "character", "subject_name": "Hero",
                                 "appearance": "tall man, red jacket", "voice_description": "low calm baritone"}}],
           "refpacks": [{"name": "Anna", "file": "cast/anna", "role": "character", "role_id": 1, "enabled": True,
                         "strengths": [1.0], "entries": [{"kind": "image"}, {"kind": "image"}],
                         "meta": {"subject_name": "Anna", "appearance": "woman, short black hair"}},
                        {"name": "Coat", "file": "cast/coat", "role": "outfit", "role_id": 1, "enabled": True,
                         "strengths": [1.0], "entries": [{"kind": "image"}]}]}


def blocks():
    return re.findall(r"```(?:text)?\n(.*?)```", DOC, re.S)


def test_both_languages_present():
    assert "## English (system prompt)" in DOC and "## Русский" in DOC
    en, ru = blocks()[1], blocks()[2]
    assert "Output only the finished instruction" in en
    assert "Выводи только готовую инструкцию" in ru


def test_example_context_is_what_the_code_prints():
    context = llm_context(number(EXAMPLE), "detailed")
    assert context.strip() in DOC


def test_example_answer_cites_only_listed_first_copy_tags():
    context = llm_context(number(EXAMPLE), "detailed")
    answer = blocks()[-1]
    tags = set(re.findall(r"<[A-Z][a-z]+ \d+>", answer))
    first_line_tags = set()
    for line in context.splitlines():
        if line.startswith("- "):
            first_line_tags |= set(re.findall(r"<[A-Z][a-z]+ \d+>", line.split("[")[0]))
    assert tags and tags <= first_line_tags
