"""High-Velocity Documentary Sound Design for 2PixelHack AI Explainer Shorts (v2).

Generates crisp, copyright-free cinema/documentary SFX & a modern rhythmic tension bed:
- Frame-1 & twist sub-bass impact drops (115Hz -> 36Hz)
- High-velocity directional whip-whooshes on fast cuts
- Mechanical camera shutter / paper-slap transients for Vox cutouts & shutter reveals
- Tactile felt-tip marker highlighter swipes
- Rising tension sweeps leading into major reveals
- Subtle driving modern 116 BPM muted documentary pulse bed (ducked cleanly beneath narration)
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


def _add_bass_drop(buf, start_sec, duration=0.58, amp=0.34):
    """Punchy cinematic sub-bass impact hit for hook frame-1 & major plot twists."""
    start_idx = max(0, int(start_sec * SAMPLE_RATE))
    n = int(duration * SAMPLE_RATE)
    end_idx = min(len(buf), start_idx + n)
    if end_idx <= start_idx:
        return
    phase = 0.0
    for i in range(end_idx - start_idx):
        t = i / SAMPLE_RATE
        p = i / max(1, n - 1)
        freq = 128.0 * math.exp(-t * 6.5) + 34.0
        phase += 2.0 * math.pi * freq / SAMPLE_RATE
        attack = min(1.0, t / 0.008)
        env = attack * math.exp(-t * 5.2) * (1.0 - p * 0.25)
        punch = math.sin(phase) + 0.28 * math.sin(2.0 * phase) * math.exp(-t * 14.0)
        buf[start_idx + i] += amp * env * punch


def _add_whoosh(buf, start_sec, duration=0.22, amp=0.20, rng=None):
    """Crisp fast air whip-whoosh for 2-second visual cuts & whip pans."""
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
        env = math.sin(math.pi * p) ** 1.45
        alpha = 0.06 + 0.34 * (math.sin(math.pi * p) ** 1.2)
        noise = rng.uniform(-1.0, 1.0)
        lp = lp + alpha * (noise - lp)
        hp = lp - 0.84 * prev
        prev = lp
        swell = 0.16 * math.sin(2.0 * math.pi * (190.0 + 340.0 * p) * (i / SAMPLE_RATE))
        buf[start_idx + i] += amp * env * (hp * 1.75 + swell)


def _add_shutter(buf, start_sec, amp=0.20, rng=None):
    """Crisp mechanical camera shutter / paper card slap on twos."""
    rng = rng or random.Random(108)
    start_idx = max(0, int(start_sec * SAMPLE_RATE))
    n = int(0.055 * SAMPLE_RATE)
    end_idx = min(len(buf), start_idx + n)
    if end_idx <= start_idx:
        return
    lp = 0.0
    for i in range(end_idx - start_idx):
        t = i / SAMPLE_RATE
        # Two tight mechanical micro-transients (0ms + 18ms)
        e1 = math.exp(-t * 140.0)
        e2 = math.exp(-abs(t - 0.018) * 180.0) * 0.72 if t >= 0.016 else 0.0
        noise = rng.uniform(-1.0, 1.0)
        lp = lp + 0.55 * (noise - lp)
        click = math.sin(2.0 * math.pi * 1450.0 * t) * e1 + lp * 0.9 * (e1 + e2)
        buf[start_idx + i] += amp * click


def _add_marker_swipe(buf, start_sec, duration=0.26, amp=0.15, rng=None):
    """Tactile felt-tip highlighter sweep across archival paper."""
    rng = rng or random.Random(303)
    start_idx = max(0, int(start_sec * SAMPLE_RATE))
    n = int(duration * SAMPLE_RATE)
    end_idx = min(len(buf), start_idx + n)
    if end_idx <= start_idx:
        return
    lp = 0.0
    prev = 0.0
    for i in range(end_idx - start_idx):
        p = i / max(1, n - 1)
        env = math.sin(math.pi * p) ** 0.9
        noise = rng.uniform(-1.0, 1.0)
        lp = lp + 0.42 * (noise - lp)
        bp = lp - 0.92 * prev
        prev = lp
        squeak = 0.14 * math.sin(2.0 * math.pi * (920.0 + 380.0 * p) * (i / SAMPLE_RATE))
        buf[start_idx + i] += amp * env * (bp * 2.1 + squeak)


def _add_riser(buf, end_sec, duration=0.75, amp=0.17, rng=None):
    """Forward-momentum tension riser culminating cleanly into a big visual reveal."""
    rng = rng or random.Random(512)
    start_sec = max(0.0, end_sec - duration)
    start_idx = int(start_sec * SAMPLE_RATE)
    n = int(duration * SAMPLE_RATE)
    end_idx = min(len(buf), start_idx + n)
    if end_idx <= start_idx:
        return
    lp = 0.0
    phase = 0.0
    for i in range(end_idx - start_idx):
        p = i / max(1, n - 1)
        env = (p ** 2.1) * (1.0 if p < 0.94 else (1.0 - p) / 0.06)
        freq = 140.0 + 540.0 * (p ** 1.6)
        phase += 2.0 * math.pi * freq / SAMPLE_RATE
        noise = rng.uniform(-1.0, 1.0)
        lp = lp + (0.04 + 0.36 * p) * (noise - lp)
        buf[start_idx + i] += amp * env * (0.55 * math.sin(phase) + 0.85 * lp)


def _add_pop(buf, start_sec, base_freq=560.0, amp=0.14):
    """Short, tactile upward-pitching UI pop for chart & stat reveals."""
    start_idx = max(0, int(start_sec * SAMPLE_RATE))
    n = int(0.075 * SAMPLE_RATE)
    end_idx = min(len(buf), start_idx + n)
    if end_idx <= start_idx:
        return
    phase = 0.0
    for i in range(end_idx - start_idx):
        t = i / SAMPLE_RATE
        p = i / max(1, n - 1)
        env = math.sin(min(1.0, p * 9.0) * math.pi * 0.5) * math.exp(-t * 42.0)
        freq = base_freq * (1.0 + 0.62 * (1.0 - p))
        phase += 2.0 * math.pi * freq / SAMPLE_RATE
        sample = math.sin(phase) + 0.22 * math.sin(2.0 * phase)
        buf[start_idx + i] += amp * env * sample


def _add_chime(buf, start_sec, freqs=(523.25, 659.25, 783.99), amp=0.075, duration=0.62):
    """Warm crystalline harmonic lift for opening hook & closing takeaway."""
    start_idx = max(0, int(start_sec * SAMPLE_RATE))
    n = int(duration * SAMPLE_RATE)
    end_idx = min(len(buf), start_idx + n)
    if end_idx <= start_idx:
        return
    for i in range(end_idx - start_idx):
        t = i / SAMPLE_RATE
        attack = min(1.0, t / 0.014)
        decay = math.exp(-t * 5.6)
        val = sum(math.sin(2.0 * math.pi * f * t) for f in freqs) / max(1, len(freqs))
        buf[start_idx + i] += amp * attack * decay * val


def _add_documentary_pulse_bed(buf, total_duration, amp=0.052):
    """Modern dark-documentary rhythmic tension pulse (116 BPM muted sub + crisp hi-tick, zero elevator chords)."""
    total_samples = len(buf)
    # Dark modern tension progression (D minor -> Bb -> C -> A minor, low-passed warm bass + fifth)
    roots = [73.42, 58.27, 65.41, 55.00]
    beat_sec = 60.0 / 116.0  # 116 BPM crisp forward momentum
    bar_sec = beat_sec * 8.0
    fade_in = 0.55
    fade_out = 1.1
    rng = random.Random(77)
    for i in range(total_samples):
        t = i / SAMPLE_RATE
        bar_pos = t / bar_sec
        root = roots[int(bar_pos) % len(roots)]
        # Warm dark bass drone + open fifth (never bright/cheesy)
        drone = 0.45 * math.sin(2.0 * math.pi * root * t) + 0.22 * math.sin(2.0 * math.pi * (root * 1.5) * t)
        # Subtle 8th-note muted bass pulse
        sub_t = t % (beat_sec * 0.5)
        pulse = math.exp(-sub_t * 11.0)
        # Tight low kick thump on beats 1 & 3
        kick_t = t % (beat_sec * 2.0)
        kick = 0.42 * math.sin(2.0 * math.pi * (76.0 * math.exp(-kick_t * 18.0) + 38.0) * kick_t) * math.exp(-kick_t * 16.0)
        # Subtle crisp hi-tech clock tick on off-beats
        tick_t = (t + beat_sec * 0.5) % beat_sec
        tick = 0.09 * (rng.uniform(-1.0, 1.0)) * math.exp(-tick_t * 140.0) if tick_t < 0.025 else 0.0

        env = 1.0
        if t < fade_in:
            env = t / fade_in
        elif total_duration - t < fade_out:
            env = max(0.0, (total_duration - t) / fade_out)
        buf[i] += amp * env * (drone * (0.45 + 0.55 * pulse) + kick + tick)


def build_high_velocity_sfx(beat_cues, total_duration, out_wav, *, mode="studio"):
    """Render a 44.1kHz mono WAV with a modern documentary pulse bed + exact SFX cues on every 2s visual beat.

    beat_cues: list of dicts like {"time": 2.4, "kind": "whip|shutter|marker|bass_drop|riser|pop|chime"}
    """
    out_wav = Path(out_wav)
    out_wav.parent.mkdir(parents=True, exist_ok=True)
    total_duration = max(1.0, float(total_duration))
    total_samples = int(round(total_duration * SAMPLE_RATE))
    buf = [0.0] * total_samples
    rng = random.Random(2026)

    if mode == "studio":
        _add_documentary_pulse_bed(buf, total_duration, amp=0.052)

    if mode in ("studio", "sfx-only"):
        for idx, cue in enumerate(beat_cues or []):
            t = max(0.0, float(cue.get("time") or 0.0))
            kind = str(cue.get("kind") or "whip").lower()
            if kind == "coin":
                pitch = 1280 + rng.uniform(-80, 80)
                _add_chime(buf, t, freqs=(pitch, pitch * 1.48, pitch * 2.37), amp=0.075, duration=0.26)
                _add_shutter(buf, t, amp=0.08, rng=rng)
            elif kind == "click":
                _add_shutter(buf, t, amp=0.14, rng=rng)
            elif kind == "zip":
                # Each tooth makes a short impulse as the slider accelerates and brakes.
                for tooth in range(30):
                    dt = math.acos(1 - 2 * tooth / 29) / math.pi
                    _add_shutter(buf, t + dt * 0.78, amp=rng.uniform(0.03, 0.076), rng=rng)
                _add_whoosh(buf, t, duration=0.78, amp=0.055, rng=rng)
            elif kind == "bass_drop":
                _add_bass_drop(buf, t, duration=0.55, amp=0.34)
            elif kind == "shutter":
                _add_shutter(buf, t, amp=0.22, rng=rng)
            elif kind == "marker":
                _add_marker_swipe(buf, t, duration=0.26, amp=0.16, rng=rng)
            elif kind == "riser":
                _add_riser(buf, t, duration=0.72, amp=0.18, rng=rng)
            elif kind == "pop":
                _add_pop(buf, t, base_freq=520.0 + (idx % 4) * 65.0, amp=0.15)
            elif kind == "chime":
                _add_chime(buf, t, freqs=(587.33, 739.99, 880.0), amp=0.08, duration=0.65)
            else:
                _add_whoosh(buf, max(0.0, t - 0.05), duration=0.22, amp=0.20, rng=rng)

    pcm = array.array("h", (_clamp16(s) for s in buf))
    with wave.open(str(out_wav), "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(SAMPLE_RATE)
        wav.writeframes(pcm.tobytes())
    return out_wav


def build_sound_design_track(timed_scenes, total_duration, out_wav, *, mode="studio"):
    """Render a full-length 44.1kHz mono WAV synced to scene transitions & internal mid-scene beats."""
    cues = []
    scenes = list(timed_scenes or [])
    for idx, scene in enumerate(scenes):
        st = float(scene.get("startSec") or 0.0)
        dur = float(scene.get("durationSec") or 4.0)
        if "sound" in scene:
            for kind, offset in scene["sound"]:
                if 0 <= offset < dur:
                    cues.append({"time": st + offset, "kind": kind})
            continue
        vtype = scene.get("visualType") or ""
        if idx == 0:
            cues.append({"time": max(0.02, st), "kind": "bass_drop"})
        else:
            cues.append({"time": st, "kind": "shutter" if vtype == "quote_callout" else "whip"})
            cues.append({"time": st + 0.14, "kind": "pop"})
        if vtype == "quote_callout":
            cues.append({"time": st + 0.55, "kind": "marker"})
        elif dur >= 4.8:
            cues.append({"time": st + dur * 0.5, "kind": "pop"})
        if idx == len(scenes) - 1 and idx > 0:
            cues.append({"time": st + 0.2, "kind": "chime"})
    return build_high_velocity_sfx(cues, total_duration, out_wav, mode=mode)
