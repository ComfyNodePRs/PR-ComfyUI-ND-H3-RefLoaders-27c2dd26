# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""One logging prefix for the whole pack."""
import logging

logger = logging.getLogger("nd_h3rl")


def log(message, *args, level=logging.INFO):
    text = message % args if args else message
    logger.log(level, "[ND H3] %s", text)
    if not logging.getLogger().handlers:
        print(f"[ND H3] {text}")


def warn(message, *args):
    log(message, *args, level=logging.WARNING)
