# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""One map of every reference: numbering, @-mentions, rendering. Pure Python."""
from .numbering import number, offsets_before  # noqa: F401
from .mentions import resolve, find, check_native_tags  # noqa: F401
from .render import reference_map, reference_json  # noqa: F401
from .llm import llm_context  # noqa: F401
from .adapters import describe  # noqa: F401
