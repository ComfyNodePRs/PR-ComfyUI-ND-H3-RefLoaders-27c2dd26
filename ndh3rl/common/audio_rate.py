# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""One sample rate for every audio reference: MiniMax H3's audio VAE works at 32 kHz (R3-1, D12.1).

`to_rate()` is the single place audio changes rate. It is a band-limited windowed-sinc resampler
(Kaiser window, 64 zero crossings per side, roll-off 0.9476, beta 14.77: the usual "best" settings),
written in plain torch so it needs neither torchaudio (often missing from ComfyUI installs) nor a
particular ComfyUI version. Channels are never mixed: mono stays mono, stereo stays stereo. A clip
already at the target rate is returned untouched, so audio converted once (on upload, on load) is
never resampled again further down.
"""
import math

import torch

H3_SR = 32000
WIDTH = 64                       # zero crossings of the sinc on each side
ROLLOFF = 0.9475937167399596     # cutoff as a fraction of the lower Nyquist frequency
BETA = 14.769656459379492        # Kaiser window shape

_KERNELS = {}


def _kernel(orig, new, device):
    """Polyphase filter bank [new, 1, taps] in float32 and its left padding."""
    key = (orig, new, str(device))
    if key in _KERNELS:
        return _KERNELS[key]
    cutoff = min(orig, new) * ROLLOFF                  # in units of the reduced rates
    half = math.ceil(WIDTH * orig / cutoff)            # input samples on each side of an output sample
    taps = torch.arange(-half, half + orig, dtype=torch.float64) / orig
    phase = -torch.arange(new, dtype=torch.float64)[:, None] / new
    x = ((phase + taps[None, :]) * cutoff).clamp(-WIDTH, WIDTH)
    window = torch.special.i0(BETA * torch.sqrt((1 - (x / WIDTH) ** 2).clamp(min=0))) / torch.special.i0(
        torch.tensor(BETA, dtype=torch.float64))
    px = x * math.pi
    sinc = torch.where(px == 0, torch.ones_like(px), torch.sin(px) / torch.where(px == 0, torch.ones_like(px), px))
    k = (sinc * window * (cutoff / orig)).to(torch.float32)[:, None, :].to(device)
    _KERNELS.clear() if len(_KERNELS) > 16 else None
    _KERNELS[key] = (k, half)
    return k, half


def resample(waveform, orig_sr, new_sr):
    """`waveform` [..., samples] from `orig_sr` to `new_sr` (integers). Same tensor if equal."""
    orig_sr, new_sr = int(orig_sr), int(new_sr)
    if orig_sr <= 0 or new_sr <= 0:
        raise ValueError("sample rates must be positive")
    if orig_sr == new_sr:
        return waveform
    g = math.gcd(orig_sr, new_sr)
    orig, new = orig_sr // g, new_sr // g
    shape = waveform.shape
    length = shape[-1]
    dtype = waveform.dtype if waveform.is_floating_point() else torch.float32
    x = waveform.reshape(-1, 1, length).to(torch.float32)
    k, half = _kernel(orig, new, x.device)
    x = torch.nn.functional.pad(x, (half, half + orig))
    y = torch.nn.functional.conv1d(x, k, stride=orig)            # [B, new, frames]
    y = y.transpose(1, 2).reshape(x.shape[0], -1)
    target = math.ceil(new * length / orig)
    return y[:, :target].reshape(*shape[:-1], target).to(dtype)


def rate_of(audio):
    return int(audio.get("sample_rate") or 0)


def to_rate(audio, sr=H3_SR):
    """An AUDIO dict at `sr` (the same dict when it already is). Channel count kept."""
    if not isinstance(audio, dict) or audio.get("waveform") is None:
        return audio
    src = rate_of(audio)
    if src == int(sr) or src <= 0:
        return audio
    out = dict(audio)
    out["waveform"] = resample(audio["waveform"], src, sr)
    out["sample_rate"] = int(sr)
    out.setdefault("source_sample_rate", src)
    return out


def vae_rate(audio_vae):
    """The audio VAE's rate (H3: 32000)."""
    return int(getattr(audio_vae, "audio_sample_rate", H3_SR) or H3_SR)
