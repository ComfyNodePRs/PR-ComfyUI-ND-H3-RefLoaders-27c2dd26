# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
# Portions adapted from ComfyUI-MiniMax-H3-RefPacks (MIT, Copyright (c) 2026 Bjørn Furuknap),
# commit 96e5822, diagnostics.py, plus ComfyUI-RefPacks 8864c32 diagnostics.py. Changes: merged, log prefix.
"""Sampling timings (from ComfyUI-RefPacks diagnostics.py) and H3 visual token accounting."""

import time


def log(message):
    print(f"[ND H3] {message}", flush=True)




class SamplingTimings:
    def __init__(self):
        self.loop_seconds = None

    def outer(self, executor, *args, **kwargs):
        self.loop_seconds = None
        started = time.perf_counter()
        succeeded = False
        log("Sampling entered: model preparation/loading, conditioning processing and denoising follow.")
        try:
            result = executor(*args, **kwargs)
            succeeded = True
            return result
        finally:
            elapsed = time.perf_counter() - started
            status = "finished" if succeeded else "interrupted/failed"
            log(f"Sampling {status}: {elapsed:.3f}s total wall time")
            if self.loop_seconds is not None:
                log(f"Breakdown: sampler loop {self.loop_seconds:.3f}s; other work inside sampling {max(0.0, elapsed-self.loop_seconds):.3f}s")

    def loop(self, executor, *args, **kwargs):
        started = time.perf_counter()
        log("Sampler loop starting.")
        try:
            return executor(*args, **kwargs)
        finally:
            self.loop_seconds = time.perf_counter() - started
            log(f"Sampler loop ended: {self.loop_seconds:.3f}s wall time")


def profile_model(model):
    import comfy.patcher_extension as ext
    timings = SamplingTimings()
    result = model.clone()
    ext.add_wrapper_with_key(ext.WrappersMP.OUTER_SAMPLE, "ND.H3RefLoaders.Timing", timings.outer, result.model_options, is_model_options=True)
    ext.add_wrapper_with_key(ext.WrappersMP.SAMPLER_SAMPLE, "ND.H3RefLoaders.Timing", timings.loop, result.model_options, is_model_options=True)
    return result

import math

def reference_stats(blocks, items, latent, text_tokens):
    samples = latent["samples"]
    if getattr(samples, "is_nested", False):
        video = samples.unbind()[0]
    elif isinstance(samples, (tuple, list)):
        video = samples[0]
    else:
        video = samples
    def tokens(z):
        return int(z.shape[2]) * math.ceil(z.shape[-2] / 2) * math.ceil(z.shape[-1] / 2)
    output_tokens = tokens(video)
    total = 0
    lines = []
    for index, (block, item) in enumerate(zip(blocks, items), 1):
        if block['kind'] == 'audio':
            lines.append(f"Reference block {index}: audio, latent {list(block['audio_latent'].shape)}, {block['ref_audio_t']} audio time steps (not included in visual token counts)")
            continue
        z = block["latent"]
        n = tokens(z)
        total += n
        lines.append(f"Reference block {index}: {block['kind']}, latent {list(z.shape)}, {n:,} visual tokens; {item['data'].shape[0]} cached vision frame(s)")
    lines.append(f"Output video grid: {list(video.shape)}; {output_tokens:,} visual tokens")
    lines.append(f"All references: {total:,} visual tokens; output + references: {output_tokens+total:,} (excludes audio/text)")
    lines.append(f"Positive text/vision conditioning: {text_tokens:,} tokens")
    return lines

