"""Procedural studio sound design for AI Explainer videos (pure Python stdlib + WAV).

Generates crisp, copyright-free tactile SFX & an optional warm studio ambient bed:
- Soft air whoosh on scene transitions
- Tactile pop / marimba tap on visual reveals
- Subtle bright shimmer chime on opening hook and closing takeaway
- Gentle low-passed ambient studio pulse bed ducked cleanly under voiceover
"""

import array
import math
import random
import wave
from pathlib import Path

SAMPLE_RATE = 44100


def _clamp16(val):
    if val > 1.0:
        return 32767
    if val < -1.0:
        return -32768
    return int(val * 32767.0)


def _add_whoosh(buf, start_sec, duration=0.28, amp=0.17, rng=None):
    """Smooth band-shaped filtered air whoosh for snappy scene transitions."""
    rng = rng or random.Random(42)
    start_idx = max(0, int(start_sec * SAMPLE_RATE))
    n = int(duration * SAMPLE_RATE)
    end_idx = min(len(buf), start_idx + n)
    if end_idx <= start_idx:
        return
    lp = 0.0
    prev = 0.0
    for i in range(end_idx - start_idx):
        p = i / max(1, n - 1)
        env = math.sin(math.pi * p) ** 1.7
        # Sweep filter alpha upward then down for a crisp motion whoosh
        alpha = 0.04 + 0.24 * (math.sin(math.pi * p) ** 1.3)
        noise = rng.uniform(-1.0, 1.0)
        lp = lp + alpha * (noise - lp)
        hp = lp - 0.86 * prev
        prev = lp
        # Add subtle low tonal swell
        swell = 0.18 * math.sin(2.0 * math.pi * (160.0 + 260.0 * p) * (i / SAMPLE_RATE))
        buf[start_idx + i] += amp * env * (hp * 1.65 + swell)


def _add_pop(buf, start_sec, base_freq=520.0, amp=0.14):
    """Short, tactile upward-pitching UI pop for chart & card reveals."""
    start_idx = max(0, int(start_sec * SAMPLE_RATE))
    n = int(0.085 * SAMPLE_RATE)
    end_idx = min(len(buf), start_idx + n)
    if end_idx <= start_idx:
        return
    phase = 0.0
    for i in range(end_idx - start_idx):
        t = i / SAMPLE_RATE
        p = i / max(1, n - 1)
        env = math.sin(min(1.0, p * 8.0) * math.pi * 0.5) * math.exp(-t * 38.0)
        freq = base_freq * (1.0 + 0.55 * (1.0 - p))
        phase += 2.0 * math.pi * freq / SAMPLE_RATE
        sample = math.sin(phase) + 0.25 * math.sin(2.0 * phase)
        buf[start_idx + i] += amp * env * sample


def _add_chime(buf, start_sec, freqs=(523.25, 659.25, 783.99), amp=0.075, duration=0.65):
    """Subtle warm glass-marimba triad shimmer for opening hook & final takeaway."""
    start_idx = max(0, int(start_sec * SAMPLE_RATE))
    n = int(duration * SAMPLE_RATE)
    end_idx = min(len(buf), start_idx + n)
    if end_idx <= start_idx:
        return
    for i in range(end_idx - start_idx):
        t = i / SAMPLE_RATE
        attack = min(1.0, t / 0.018)
        decay = math.exp(-t * 5.2)
        val = sum(math.sin(2.0 * math.pi * f * t) for f in freqs) / max(1, len(freqs))
        buf[start_idx + i] += amp * attack * decay * val


def _add_ambient_bed(buf, total_duration, amp=0.048):
    """Warm minimalist modern studio ambient chord pulse (subtle, cleanly ducked under narration)."""
    total_samples = len(buf)
    chords = [
        (130.81, 196.00, 246.94, 329.63),  # Cmaj7
        (110.00, 164.81, 220.00, 261.63),  # Am7
        (87.31, 130.81, 174.61, 220.00),   # Fmaj7
        (98.00, 146.83, 196.00, 246.94),   # G6
    ]
    bar_sec = 4.0
    fade_in = 0.8
    fade_out = 1.4
    for i in range(total_samples):
        t = i / SAMPLE_RATE
        bar_pos = t / bar_sec
        chord_idx = int(bar_pos) % len(chords)
        next_idx = (chord_idx + 1) % len(chords)
        frac = bar_pos - int(bar_pos)
        # Smooth crossfade in the final 18% of each 4s bar
        blend = max(0.0, (frac - 0.82) / 0.18) if frac > 0.82 else 0.0
        c1 = chords[chord_idx]
        c2 = chords[next_idx]
        pad1 = sum(math.sin(2.0 * math.pi * f * t) for f in c1) * 0.25
        pad2 = sum(math.sin(2.0 * math.pi * f * t) for f in c2) * 0.25
        pad = pad1 * (1.0 - blend) + pad2 * blend
        # Gentle 120 BPM subtle pulse envelope (2 Hz)
        pulse = 0.78 + 0.22 * math.sin(2.0 * math.pi * 1.0 * t)
        # Soft sub-tick every 0.5s for forward momentum
        beat_t = t % 0.5
        tick = 0.18 * math.sin(2.0 * math.pi * 88.0 * beat_t) * math.exp(-beat_t * 32.0)
        env = 1.0
        if t < fade_in:
            env = t / fade_in
        elif total_duration - t < fade_out:
            env = max(0.0, (total_duration - t) / fade_out)
        buf[i] += amp * env * (pad * pulse + tick)


def build_sound_design_track(timed_scenes, total_duration, out_wav, *, mode="studio"):
    """Render a full-length 44.1kHz mono WAV containing synced transition SFX and optional ambient bed."""
    out_wav = Path(out_wav)
    out_wav.parent.mkdir(parents=True, exist_ok=True)
    total_duration = max(1.0, float(total_duration))
    total_samples = int(round(total_duration * SAMPLE_RATE))
    buf = [0.0] * total_samples
    rng = random.Random(2026)

    if mode == "studio":
        _add_ambient_bed(buf, total_duration, amp=0.044)

    if mode in ("studio", "sfx-only"):
        for idx, scene in enumerate(timed_scenes or []):
            st = float(scene.get("startSec") or 0.0)
            vtype = scene.get("visualType") or ""
            if idx == 0:
                _add_chime(buf, max(0.02, st + 0.06), freqs=(523.25, 659.25, 783.99), amp=0.075, duration=0.55)
            else:
                _add_whoosh(buf, max(0.0, st - 0.06), duration=0.24, amp=0.16, rng=rng)
                _add_pop(buf, st + 0.16, base_freq=460.0 + (idx % 3) * 65.0, amp=0.12)
            if vtype in ("stat_counter", "bar_chart", "line_chart", "comparison_split"):
                _add_pop(buf, st + 0.48, base_freq=620.0, amp=0.10)
            if idx == len(timed_scenes) - 1 and idx > 0:
                _add_chime(buf, st + 0.25, freqs=(587.33, 739.99, 880.0), amp=0.07, duration=0.65)

    pcm = array.array("h", (_clamp16(s) for s in buf))
    with wave.open(str(out_wav), "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(SAMPLE_RATE)
        wav.writeframes(pcm.tobytes())
    return out_wav
