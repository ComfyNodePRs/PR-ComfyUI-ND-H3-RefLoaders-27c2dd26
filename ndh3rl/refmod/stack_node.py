# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
# Portions adapted from Fantastic MiniMax H3 Prompt Builder (MIT, Copyright (c) 2026 Adudeguyman),
# neural-dreamer fork commit 1d6378c, refmods.py (MiniMaxH3RefModStack). Changes: ND H3 names and
# category; the runtime is ndh3rl.refmod.runtime.
"""ND H3 RefMod Stack: saved RefMods picked in the panel, emitted as one H3_REF_MODS bundle."""
import json
import os

from .. import CATEGORY
from .library import parse_state, pick_channels, resolve_file, split_member, refmod_label


class NDH3RefModStack:
    CATEGORY = CATEGORY
    DESCRIPTION = (
        "Pick saved RefMods from a thumbnail library and send them as one "
        "bundle. Each pick has a weight per channel (look and voice): up to 1 "
        "is strength, above 1 adds copies. Wire 'mods' to ND H3 Ref Encode, a Collector, "
        "or Fantastic / ComfyUI-MiniMaxH3Mod nodes (same bundle type). The panel shows the <Picture n> / <Video n> / <Audio n> "
        "names Text Encode will assign. RefMod files are created with "
        "ComfyUI-MiniMaxH3Mod."
    )
    RETURN_TYPES = ("H3_REF_MODS",)
    RETURN_NAMES = ("mods",)
    FUNCTION = "load"

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                # JSON written by the node's panel. Single-line for the same
                # reason as the Media Loader's media_state.
                "stack_state": ("STRING", {"multiline": False, "default": "{}"}),
            },
            "optional": {
                "mods": ("H3_REF_MODS", {
                    "tooltip": "Another stack or loader to append to. Its "
                               "entries come first, so their labels keep "
                               "their numbers."}),
            },
        }

    @classmethod
    def VALIDATE_INPUTS(cls, stack_state="{}"):
        # Named parameter only: a **kwargs validator switches off ComfyUI's
        # own min/max checks for the node's other inputs.
        try:
            picks, _budget = parse_state(stack_state)
        except ValueError as exc:
            return str(exc)
        for pick in picks:
            for file, _s in pick_channels(pick):
                if resolve_file(file, (".safetensors",)) is None:
                    return (f"RefMod '{file}' was not found under models/refmods. "
                            "Open the library and pick it again.")
        return True

    @classmethod
    def IS_CHANGED(cls, stack_state="{}", **kwargs):
        # Re-run when a pick changes or a picked file is rewritten on disk.
        stamps = [stack_state]
        try:
            picks, _b = parse_state(stack_state)
            for pick in picks:
                for file, _s in pick_channels(pick):
                    path = resolve_file(file, (".safetensors",))
                    try:
                        st = os.stat(path) if path else None
                        stamps.append((file, st.st_size, st.st_mtime_ns) if st else (file, None))
                    except OSError:
                        stamps.append((file, None))
        except Exception:
            pass
        return json.dumps(stamps, default=str)

    def load(self, stack_state="{}", mods=None):
        from .runtime import load_cached, check_bundle
        picks, budget = parse_state(stack_state)

        rows = list(check_bundle(mods, "RefMod Stack"))
        summary = []
        for pick in picks:
            for file, strengths in pick_channels(pick):
                path = resolve_file(file, (".safetensors",))
                if not path:
                    raise FileNotFoundError(
                        f"RefMod '{file}' was not found under models/refmods. "
                        "Open the library and pick it again.")
                mod = load_cached(path[:-len(".safetensors")], split_member(file)[1])
                rows.extend((mod, s) for s in strengths)
                whole = sum(1 for s in strengths if s >= 1.0)
                tail = [s for s in strengths if s < 1.0]
                shape = (f"x{whole}" if whole else "") + \
                        (f"{' + ' if whole else ''}{tail[0]:.2f}" if tail else "")
                summary.append(f"{refmod_label(mod)}@{shape}")

        total = sum(getattr(m, "token_count", 0) for m, s in rows if s > 0)
        if budget and total > budget:
            raise ValueError(
                f"RefMods require {total} tokens after copies; the stack's limit is "
                f"{budget}. Lower a weight, drop a pick, or raise the limit.")

        upstream = len(mods) if mods else 0
        print("[ND H3 RefMod Stack] " + (", ".join(summary) or "nothing picked")
              + f" ({total} tokens total"
              + (f", {upstream} upstream entries first)" if upstream else ")"))
        return (rows,)


NODE_CLASS_MAPPINGS = {"NDH3RefModStack": NDH3RefModStack}
NODE_DISPLAY_NAME_MAPPINGS = {"NDH3RefModStack": "ND H3 RefMod Stack"}


