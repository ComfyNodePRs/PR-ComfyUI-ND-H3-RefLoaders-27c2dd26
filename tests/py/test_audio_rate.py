# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""R3-1 / D12.1: every audio reference reaches MiniMax H3 at 32 kHz, channels kept, resampled once."""
import math
import os
import wave

import pytest
import torch

from conftest import need_comfy
from ndh3rl.common.audio_rate import H3_SR, resample, to_rate


def tone(sr, seconds=1.0, channels=2, f=1000.0):
    t = torch.arange(int(sr * seconds), dtype=torch.float64) / sr
    rows = [torch.sin(2 * math.pi * f * t), 0.5 * torch.cos(2 * math.pi * f * t)][:channels]
    return torch.stack(rows).float()[None]


def snr_db(y, sr_out, channels, f=1000.0):
    m = y.shape[-1]
    ref = tone(sr_out, m / sr_out, channels, f).double()[..., :m]
    sl = slice(sr_out // 10, m - sr_out // 10)
    err = y.double()[..., sl] - ref[..., sl]
    return 10 * math.log10(float((ref[..., sl] ** 2).mean() / (err ** 2).mean()))


@pytest.mark.parametrize("sr", [8000, 16000, 22050, 44100, 48000, 96000])
def test_resample_is_clean_and_keeps_length_and_channels(sr):
    for ch in (1, 2):
        y = resample(tone(sr, 1.5, ch), sr, H3_SR)
        assert y.shape == (1, ch, math.ceil(1.5 * H3_SR))
        assert snr_db(y, H3_SR, ch) > 100


def test_band_limited():
    """A 20 kHz tone at 48 kHz is above 32 kHz's Nyquist: it must not fold back as an alias."""
    y = resample(tone(48000, 1.0, 1, 20000.0), 48000, H3_SR)
    assert float(y[..., 3200:-3200].pow(2).mean().sqrt()) < 0.01


def test_same_rate_untouched_no_double_resample():
    a = {"waveform": tone(H3_SR), "sample_rate": H3_SR}
    assert to_rate(a) is a
    b = to_rate({"waveform": tone(44100, channels=1), "sample_rate": 44100})
    assert b["sample_rate"] == H3_SR and b["waveform"].shape[1] == 1 and b["source_sample_rate"] == 44100
    assert to_rate(b) is b


def test_join_audio_keeps_mono():
    need_comfy()
    from ndh3rl.refmod.create_node import join_audio
    mono = join_audio([{"waveform": tone(44100, 0.5, 1), "sample_rate": 44100},
                       {"waveform": tone(48000, 0.5, 1), "sample_rate": 48000}])
    assert mono["sample_rate"] == H3_SR and mono["waveform"].shape[:2] == (1, 1)
    mixed = join_audio([{"waveform": tone(44100, 0.5, 1), "sample_rate": 44100},
                        {"waveform": tone(H3_SR, 0.5, 2), "sample_rate": H3_SR}])
    assert mixed["waveform"].shape[1] == 2


def write(path, sr, ch, seconds=0.5):
    from ndh3rl.server.routes_media import write_wav
    write_wav(str(path), tone(sr, seconds, ch), sr)


def test_upload_converts_once_and_reuses(tmp_path):
    from ndh3rl.server import routes_media
    d = tmp_path / "media"
    d.mkdir()
    part = tmp_path / "up.part"
    write(part, 44100, 1)
    name, rate = routes_media.store_32k(str(d), str(part), "voice.mp3")
    assert rate == 44100 and name == "voice.wav"
    with wave.open(str(d / name)) as fh:
        assert fh.getframerate() == H3_SR and fh.getnchannels() == 1
        assert abs(fh.getnframes() - H3_SR // 2) <= 1
    again, _ = routes_media.store_32k(str(d), str(part), "voice.mp3")
    assert again == name and sorted(os.listdir(d)) == [".h3_32k.json", "voice.wav"]
    ok = tmp_path / "ok.part"
    write(ok, H3_SR, 2)
    assert routes_media.store_32k(str(d), str(ok), "ok.wav") == (None, H3_SR)    # stored as uploaded


def test_media_io_hands_out_32k(tmp_path, monkeypatch):
    from ndh3rl.media import media_io
    p = tmp_path / "a.wav"
    write(p, 48000, 2, 1.0)
    monkeypatch.setattr(media_io, "resolve", lambda annotated: str(p))
    monkeypatch.setattr(media_io, "_audio_via_comfy", lambda *a: (_ for _ in ()).throw(RuntimeError("no")))
    d = media_io.load_audio("a.wav [input]", start=0.25, end=0.75)
    assert d["sample_rate"] == H3_SR and d["waveform"].shape[1] == 2
    assert abs(d["waveform"].shape[-1] - H3_SR // 2) <= 2
    assert media_io.probe("a.wav [input]")["sample_rate"] == 48000


def test_refpack_audio_entry_resamples_with_ours(monkeypatch):
    need_comfy()
    from ndh3rl.common import h3_native
    from ndh3rl.refpack import encode
    seen = {}

    def fake(vae, audio):
        seen["sr"], seen["ch"] = audio["sample_rate"], audio["waveform"].shape[1]
        return torch.zeros(1, 32, 2, 10), 10
    monkeypatch.setattr(h3_native, "encode_ref_audio", fake)
    monkeypatch.setattr(encode, "validate_audio_latent", lambda z: z)

    class VAE:
        audio_sample_rate = H3_SR
    e = encode.audio_entry(VAE(), {"waveform": tone(44100, 0.5, 1), "sample_rate": 44100})
    assert seen == {"sr": H3_SR, "ch": 1}
    assert e["source_sample_rate"] == 44100 and e["vae_sample_rate"] == H3_SR
