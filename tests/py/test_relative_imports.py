# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""Every relative import names something that exists (ComfyUI loads the pack under a path-like
package name, so a stale ``from . import x`` only fails at request time)."""
import ast
import os

from conftest import ROOT

PKG = os.path.join(ROOT, "ndh3rl")


def _resolve(path, level, module):
    base = os.path.dirname(path)
    for _ in range(level - 1):
        base = os.path.dirname(base)
    if module:
        base = os.path.join(base, *module.split("."))
    return base


def _has(base, name):
    if os.path.isdir(base):
        if os.path.isfile(os.path.join(base, name + ".py")) or os.path.isdir(os.path.join(base, name)):
            return True
        init = os.path.join(base, "__init__.py")
        src = open(init, encoding="utf-8").read() if os.path.isfile(init) else ""
    elif os.path.isfile(base + ".py"):
        src = open(base + ".py", encoding="utf-8").read()
    else:
        return False
    tree = ast.parse(src)
    names = set()
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            names.add(node.name)
        elif isinstance(node, ast.Assign):
            names.update(t.id for t in node.targets if isinstance(t, ast.Name))
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            names.update((a.asname or a.name).split(".")[0] for a in node.names)
    return name in names


def test_relative_imports_resolve():
    bad = []
    for d, _dirs, files in os.walk(PKG):
        for f in files:
            if not f.endswith(".py"):
                continue
            path = os.path.join(d, f)
            for node in ast.walk(ast.parse(open(path, encoding="utf-8").read())):
                if isinstance(node, ast.ImportFrom) and node.level:
                    base = _resolve(path, node.level, node.module)
                    for a in node.names:
                        if not _has(base, a.name):
                            bad.append(f"{os.path.relpath(path, ROOT)}:{node.lineno} from {'.' * node.level}"
                                       f"{node.module or ''} import {a.name}")
    assert not bad, "\n".join(bad)
