"""Sound for films and studies: a studio chain for the voice, places you can hear, effects that land on their frame,
and a score that grows toward the turn.

  voice      polished, always in front
  ambience   looped recordings of the place, with the echo of that place on every effect heard in it
  effects    placed by their loudest moment, left or right, with weight under heavy hits
  score      music that opens up toward the turn and leaves the room right before it

Everything works on 48 kHz float arrays with numpy, so a one-minute mix takes a few seconds.
Library files live in film/sounds and are described by sounds.json (see CREDITS.md there).
"""

import difflib
import json
import subprocess
import zlib
from functools import lru_cache
from pathlib import Path

import numpy as np
import soundfile as sf

RATE = 48000
SOUNDS = Path(__file__).resolve().parent / "film" / "sounds"
VOICE_LUFS = -16.0      # working level; the finished mix is raised to MASTER_LUFS
MASTER_LUFS = -14.0
PEAK_CEILING = -1.2     # dBTP
EFFECT_LEVEL = -20.0    # level every library file was matched to
MUSIC_UNDER_VOICE = -17.5
MUSIC_IN_GAPS = -11.0
PLACE_UNDER_VOICE = -8.5    # ambience, against the level it was matched to
PLACE_IN_GAPS = -3.5
EFFECTS_OVER_VOICE = 4.5    # a sound with gain -4.5 is as loud as the voice
PHONE_FLOOR = -36.0         # what a phone still plays clearly: loudest tenth of a second between 300 Hz and 9 kHz, at gain 1

# How a place answers a sound: seconds of echo, how much of it, and the highest tone that comes back.
# `dull` is what is left of the sound itself (under water everything loses its top).
SPACES = {
    "room": {"decay": 0.4, "wet": 0.14, "top": 6000},
    "lift": {"decay": 0.35, "wet": 0.22, "top": 4500},
    "hall": {"decay": 1.4, "wet": 0.20, "top": 5000},
    "cave": {"decay": 2.4, "wet": 0.42, "top": 3800},
    "hull": {"decay": 1.9, "wet": 0.42, "top": 3000},
    "water": {"decay": 1.2, "wet": 0.30, "top": 1500, "dull": 1700},
    "open": {"decay": 1.0, "wet": 0.07, "top": 2200},
}


def db(value):
    return 10.0 ** (np.asarray(value, dtype=np.float64) / 20.0)


@lru_cache(maxsize=1)
def library():
    return json.loads((SOUNDS / "sounds.json").read_text(encoding="utf-8"))


def sound_names():
    return list(library()["sounds"])


def moods():
    return {name: item["note"] for name, item in library()["music"].items()}


def places():
    return {name: item["note"] for name, item in library()["ambience"].items()}


def effects_for_guide():
    return ", ".join(f"{name} ({item['note']})" for name, item in library()["sounds"].items())


def places_for_guide():
    return ", ".join(f"{name} ({note})" for name, note in places().items())


def names_for_guide():
    """The sound list as the directing guide prints it."""
    music = ", ".join(f"{name} ({note})" for name, note in moods().items())
    return f"Effects: {effects_for_guide()}.\n\nPlaces: {places_for_guide()}.\n\nMusic moods: {music}."


def nearest(name, names=None):
    """Closest library sound (or one of `names`) for a name the director misspelled, or None."""
    names = list(names or sound_names())
    if name in names:
        return name
    match = difflib.get_close_matches(str(name).lower().replace("_", "-"), names, n=1, cutoff=0.6)
    return match[0] if match else None


# ---- files ---------------------------------------------------------------------

@lru_cache(maxsize=96)
def _read_library(key):
    data, rate = sf.read(SOUNDS / f"{key}.ogg", dtype="float32", always_2d=True)
    if rate != RATE:
        raise RuntimeError(f"Sound {key} is not {RATE} Hz")
    return np.repeat(data, 2, axis=1) if data.shape[1] == 1 else data[:, :2]


def read_audio(path, channels=1):
    """Decode any audio file to 48 kHz floats, shaped (samples, channels)."""
    proc = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-f", "f32le", "-ar", str(RATE), "-ac", str(channels), "-"],
                          capture_output=True, check=False)
    if proc.returncode or not proc.stdout:
        raise RuntimeError(f"Could not read {Path(path).name}: {proc.stderr.decode('utf-8', 'replace')[-300:]}")
    return np.frombuffer(proc.stdout, dtype="<f4").reshape(-1, channels).copy()


# ---- measuring -------------------------------------------------------------------

def _spectrum(x, shape):
    """Apply a gain curve (a function of frequency in Hz) without changing timing."""
    n = 1 << int(np.ceil(np.log2(len(x) + RATE // 2)))
    curve = shape(np.fft.rfftfreq(n, 1 / RATE))
    return np.fft.irfft(np.fft.rfft(x, n, axis=0) * (curve[:, None] if x.ndim > 1 else curve), n, axis=0)[: len(x)]


def _k_weight(freq):
    """Magnitude of the ITU-R BS.1770 loudness filter."""
    z = np.exp(-2j * np.pi * freq / RATE)
    shelf = (1.53512485958697 - 2.69169618940638 * z + 1.19839281085285 * z ** 2) / (1 - 1.69065929318241 * z + 0.73248077421585 * z ** 2)
    high = (1 - 2 * z + z ** 2) / (1 - 1.99004745483398 * z + 0.99007225036621 * z ** 2)
    return np.abs(shelf * high)


def loudness(x):
    """Integrated loudness in LUFS (mono counts as the same signal in both speakers)."""
    x = np.asarray(x, dtype=np.float64)
    stereo = x if x.ndim > 1 and x.shape[1] == 2 else np.repeat(x.reshape(-1, 1), 2, axis=1)
    power = np.sum(_spectrum(stereo, _k_weight) ** 2, axis=1)
    size, hop = int(0.4 * RATE), int(0.1 * RATE)
    if len(power) < size:
        power = np.pad(power, (0, size - len(power)))
    total = np.concatenate([[0.0], np.cumsum(power)])
    starts = np.arange(0, len(power) - size + 1, hop)
    blocks = (total[starts + size] - total[starts]) / size
    level = lambda p: -0.691 + 10 * np.log10(np.maximum(p, 1e-12))
    loud = blocks[level(blocks) > -70]
    if not len(loud):
        return -120.0
    gated = loud[level(loud) > level(loud.mean()) - 10]
    return float(level(gated.mean() if len(gated) else loud.mean()))


def _blocks(x, size):
    """RMS of consecutive blocks."""
    n = len(x) // size
    return np.sqrt(np.mean(np.asarray(x[: n * size], dtype=np.float64).reshape(n, size, -1) ** 2, axis=(1, 2)) + 1e-14)


def _follow(target_db, attack, release, step):
    """Smooth a gain curve in dB: falls with `attack`, recovers with `release` (seconds)."""
    down, up = np.exp(-step / attack), np.exp(-step / release)
    out, now = np.empty_like(target_db), 0.0
    for i, want in enumerate(target_db):
        k = down if want < now else up
        now = want + (now - want) * k
        out[i] = now
    return out


def _apply(x, gain_db, size):
    """Apply a per-block gain curve, interpolated so it never clicks."""
    t = (np.arange(len(gain_db)) + 0.5) * size
    curve = db(np.interp(np.arange(len(x)), t, gain_db))
    return x * (curve[:, None] if x.ndim > 1 else curve)


# ---- voice -----------------------------------------------------------------------

# Average level of natural speech in third-octave bands (Byrne et al., 1994), in dB.
SPEECH = {125: 57.7, 160: 56.8, 200: 60.2, 250: 60.3, 315: 59.0, 400: 62.1, 500: 62.1, 630: 60.5, 800: 56.8, 1000: 53.7, 1250: 53.0, 1600: 52.0,
          2000: 48.7, 2500: 48.1, 3150: 46.8, 4000: 45.6, 5000: 44.5, 6300: 44.3, 8000: 43.7, 10000: 43.4, 12500: 41.3}


def _balance(voice):
    """Tone curve that brings any voice, dull or hissy, close to natural speech on a phone speaker."""
    power = np.abs(np.fft.rfft(voice)) ** 2
    freq = np.fft.rfftfreq(len(voice), 1 / RATE)
    bands = np.array(list(SPEECH))
    have = np.array([10 * np.log10(power[(freq >= f / 1.122) & (freq < f * 1.122)].sum() + 1e-9) for f in bands])
    want = np.array(list(SPEECH.values())) + np.interp(np.log2(bands), np.log2([250, 1500, 3500, 12500]), [-1.0, 0.5, 2.5, 2.0])
    middle = (bands >= 250) & (bands <= 4000)
    gap = (want - want[middle].mean()) - (have - have[middle].mean())
    gap = np.convolve(np.pad(gap, 2, mode="edge"), [0.1, 0.25, 0.3, 0.25, 0.1], mode="valid")
    return bands, np.clip(0.7 * gap, -6, 6)


def polish_voice(voice):
    """Broadcast-style chain: rumble off, tone balanced, de-essed and evened out."""
    voice = np.asarray(voice, dtype=np.float64).reshape(-1)
    bands, tone = _balance(voice)
    y = _spectrum(voice, lambda f: (1 / np.sqrt(1 + (72 / np.maximum(f, 1)) ** 4)) * db(np.interp(np.log2(np.maximum(f, 1)), np.log2(bands), tone)))
    size = int(0.005 * RATE)
    # De-ess: hold back 5.5 to 10 kHz only when it jumps out of the voice.
    band = _spectrum(y, lambda f: np.clip((f - 4800) / 900, 0, 1) * np.clip((11000 - f) / 1500, 0, 1))
    whole, hiss = 20 * np.log10(_blocks(y, size)), 20 * np.log10(_blocks(band, size))
    over = np.where(whole > -45, np.maximum(0, hiss - (whole - 7.5)), 0)
    y = y + _apply(band, _follow(-np.minimum(over, 7), 0.002, 0.05, 0.005), size) - band
    # Compress: quiet words come up, shouted ones stay in place.
    y *= db(VOICE_LUFS - loudness(y))
    level = 20 * np.log10(_blocks(y, size))
    squeeze = -np.maximum(0, level - (VOICE_LUFS - 3)) * (1 - 1 / 2.6)
    y = _apply(y, _follow(squeeze, 0.006, 0.11, 0.005), size)
    return (y * db(VOICE_LUFS - loudness(y))).astype(np.float32)


# ---- music -----------------------------------------------------------------------

@lru_cache(maxsize=48)
def _bed(key):
    """A long recording, made for the small speaker it will be heard on: most phones play nothing below 250 Hz.
    Deep beds lose weight there and get overtones instead, then everything comes out equally loud on a phone."""
    x = _read_library(key).astype(np.float64)
    power = lambda y: 10 * np.log10(np.mean(y ** 2) + 1e-12)
    high = lambda y: _spectrum(y, lambda f: 1 / np.sqrt(1 + (250 / np.maximum(f, 1)) ** 8))
    top = high(x)
    gap = power(x) - power(top)
    if gap > 5:
        deep = x - top
        x = top + deep * db(-min(12.0, gap - 5))
        if gap > 9:
            hum = high(np.tanh(deep / (np.sqrt(np.mean(deep ** 2)) + 1e-9) * 1.6))
            x = x + hum * db(power(x) - power(hum) - 7)
    gain = min(-31.0 - power(high(x)), -19.0 - loudness(x), -1.5 - 20 * np.log10(np.abs(x).max() + 1e-9))
    return (x * db(gain)).astype(np.float32)


def _loop_array(track, length):
    """Repeat an already-loaded stereo array to `length` samples with crossfaded joins."""
    track = np.asarray(track, dtype=np.float32)
    if track.ndim == 1:
        track = np.repeat(track[:, None], 2, axis=1)
    if not len(track):
        return np.zeros((length, 2), dtype=np.float32)
    fade = min(int(1.5 * RATE), len(track) // 4)
    out = np.zeros((length, 2), dtype=np.float32)
    if fade <= 1:
        return np.tile(track, (int(np.ceil(length / len(track))), 1))[:length]
    ramp = np.sqrt(np.linspace(0, 1, fade, dtype=np.float32))[:, None]
    at = 0
    while at < length:
        part = track.copy()
        if at:
            part[:fade] *= ramp
        part[-fade:] *= ramp[::-1]
        end = min(length, at + len(part))
        out[at:end] += part[: end - at]
        at += len(part) - fade
    return out


def _loop(key, length, skip=0.0):
    """Repeat a track to `length` samples with crossfaded joins."""
    return _loop_array(_bed(key)[int(skip * RATE):], length)


def _silence(track, quiet, floor=0.0):
    """Fade a track down to `floor` during the quiet moments."""
    length = len(track)
    for a, b in quiet:
        a, b = int(max(0, a) * RATE), int(max(0, b) * RATE)
        if b <= a or a >= length:
            continue
        b = min(b, length)
        out, back = min(int(0.12 * RATE), b - a), min(int(0.05 * RATE), length - b)
        track[a:a + out] *= np.linspace(1, floor, out, dtype=np.float32)[:, None]
        track[a + out:b] *= floor
        track[b:b + back] *= np.linspace(floor, 1, back, dtype=np.float32)[:, None]
    return track


def _grow(bed, peak):
    """Tension you can hear: after the first seconds the music goes dark, then opens and rises until the turn."""
    t = np.arange(len(bed)) / RATE
    way = np.clip(t / max(1.0, peak), 0, 1)
    dark = _spectrum(bed, lambda f: 1 / (1 + (f / 1000) ** 4) ** 0.5)
    bright = np.where(t < peak, np.maximum(np.clip((3.6 - t) / 1.6, 0, 1), 0.3 + 0.7 * way ** 1.5), 1.0)[:, None]
    lift = db(np.interp(t, [0, 2, 4, max(4.1, peak), max(4.2, peak) + 1.0], [0, 0, -2.0, 2.0, 0]))[:, None]
    return ((dark + (bed - dark) * bright) * lift).astype(np.float32)


def score(plan, length, quiet=(), peak=None):
    """The music bed. plan: [(seconds, mood)], quiet: [(from, to)] moments of silence before a reveal, peak: the second it builds up to."""
    bed = np.zeros((length, 2), dtype=np.float32)
    plan = sorted((max(0.0, float(at)), mood) for at, mood in plan if mood in library()["music"])
    for i, (at, mood) in enumerate(plan):
        start = 0 if i == 0 else int(at * RATE)
        end = min(length, int(plan[i + 1][0] * RATE) + RATE // 2) if i + 1 < len(plan) else length
        if end - start < RATE // 2:
            continue
        part = _loop(library()["music"][mood]["file"], end - start)
        rise = min(len(part), int((0.25 if i == 0 else 0.5) * RATE))
        part[:rise] *= np.linspace(0, 1, rise, dtype=np.float32)[:, None]
        if i + 1 < len(plan):
            part[-RATE // 2:] *= np.linspace(1, 0, RATE // 2, dtype=np.float32)[:, None]
        bed[start:end] += part
    if peak and peak > 6 and plan:
        bed = _grow(bed, float(peak))
    _silence(bed, quiet)
    fade = min(length, int(0.35 * RATE))
    bed[length - fade:] *= np.linspace(1, 0, fade, dtype=np.float32)[:, None]
    return bed


# ---- places ----------------------------------------------------------------------

def _places(plan, length):
    """Ambience cues as [(from, to, name, gain)] with known names, inside the film."""
    out, seconds = [], length / RATE
    for item in plan or ():
        try:
            a, b, name, gain = max(0.0, float(item[0])), min(seconds, float(item[1])), nearest(item[2], places()), float(np.clip(item[3] if len(item) > 3 else 1, 0, 2))
        except (TypeError, ValueError, IndexError):
            continue
        if name and b - a >= 0.3 and gain > 0:
            out.append((a, b, name, gain))
    return out


def ambience(plan, length):
    """The sound of the places, looped without a seam. Recordings in one channel are spread around the listener."""
    track = np.zeros((length, 2), dtype=np.float32)
    spots = _places(plan, length)
    for a, b, name, gain in spots:
        item = library()["ambience"][name]
        crowd = sum(min(b, y) - max(a, x) for x, y, *_ in spots if min(b, y) > max(a, x)) / (b - a)
        gain *= max(1.0, crowd) ** -0.5  # several places at once share the room
        start, end = int(a * RATE), min(length, int((b + 0.35) * RATE))
        part = _loop(item["file"], end - start)
        if not item.get("near") and np.abs(part[:, 0] - part[:, 1]).max() < 1e-3:
            around = np.roll(part[:, 0], int(0.41 * item["seconds"] * RATE)) * 0.6  # vanishes again on a phone with one speaker
            part = np.stack([part[:, 0] + around, part[:, 0] - around], axis=1) * 0.86
        rise, fall = min(len(part) // 2, int((0.06 if a < 0.2 else 0.35) * RATE)), min(len(part) // 2, int(0.5 * RATE))
        part[:rise] *= np.linspace(0, 1, rise, dtype=np.float32)[:, None]
        part[-fall:] *= np.linspace(1, 0, fall, dtype=np.float32)[:, None]
        track[start:end] += part * float(db(VOICE_LUFS + PLACE_IN_GAPS + item["gain"] - EFFECT_LEVEL + (2 if item.get("near") else 0)) * gain)
    return track


def space_at(plan, seconds):
    """Where a sound is heard: the space of the last named place that covers this moment."""
    found = ""
    for a, b, name, _ in plan:
        if a - 0.05 <= seconds < b:
            found = library()["ambience"][name]["space"] or found
    return found


@lru_cache(maxsize=16)
def _answer(space):
    """The echo of a place as two channels of fading noise."""
    room = SPACES[space]
    n = int(room["decay"] * 1.2 * RATE)
    t = np.arange(n) / RATE
    noise = np.random.default_rng(zlib.crc32(space.encode())).standard_normal((n, 2)) * (np.exp(-6.9 * t / room["decay"]) * np.clip(t / 0.012, 0, 1))[:, None]
    noise = _spectrum(noise, lambda f: 1 / np.sqrt(1 + (f / room["top"]) ** 4) / np.sqrt(1 + (180 / np.maximum(f, 1)) ** 4))
    return noise / np.sqrt((noise ** 2).sum() / 2)


def in_space(track, space):
    """Put effects into the place where they happen."""
    if space not in SPACES or not np.any(track):
        return track
    room, echo = SPACES[space], _answer(space)
    n = 1 << int(np.ceil(np.log2(len(track) + len(echo))))
    wet = np.fft.irfft(np.fft.rfft(track.mean(axis=1), n)[:, None] * np.fft.rfft(echo, n, axis=0), n, axis=0)[: len(track)]
    dry = _spectrum(track, lambda f: 1 / np.sqrt(1 + (f / room["dull"]) ** 4)) * 1.35 if room.get("dull") else track
    return (dry + wet * room["wet"]).astype(np.float32)


# ---- effects ---------------------------------------------------------------------

def _loudest(x):
    """Level of the loudest tenth of a second, in dB."""
    n = RATE // 10
    power = np.pad(np.mean(np.asarray(x, dtype=np.float64) ** 2, axis=1), (0, max(0, n - len(x))))
    total = np.concatenate([[0], np.cumsum(power)])
    return 10 * np.log10(np.max(total[n:] - total[:-n]) / n + 1e-12)


def _phone(x):
    """What a small speaker plays of a sound."""
    return _spectrum(x, lambda f: 1 / np.sqrt(1 + (300 / np.maximum(f, 1)) ** 8) / np.sqrt(1 + (f / 9000) ** 8))


@lru_cache(maxsize=256)
def _effect(key):
    """A recording whose weight sits below 300 Hz (a thud, a step, a heartbeat, a boom) is only felt on headphones and is gone on a phone.
    Its own middle is lifted first; what is then still missing comes from overtones of the deep part, so it stays the same event."""
    x = _read_library(key).astype(np.float64)
    top = _phone(x)
    gap = _loudest(x) - _loudest(top)
    if gap <= 8:
        return x.astype(np.float32)
    lift = min(12.0, gap - 8)
    y = x + top * (db(lift) - 1)
    missing = _loudest(x) - 8 - _loudest(_phone(y))
    if missing > 1.5:
        deep = x - top
        drive = deep / (np.abs(deep).max() + 1e-9)
        body = _phone(np.tanh(9 * drive) - np.tanh(4 * np.abs(drive)) * 0.6)
        y = y + body * db(min(_loudest(x) - 9 - _loudest(body), 30.0))
    return (y * db(min(0.0, _loudest(x) - _loudest(y), -0.5 - 20 * np.log10(np.abs(y).max() + 1e-9)))).astype(np.float32)


@lru_cache(maxsize=256)
def _carry(key, gain):
    """Extra dB for a sound that would be lost on a phone at its usual level."""
    return float(np.clip(PHONE_FLOOR - (_loudest(_phone(_effect(key))) + gain), 0.0, 9.0))


DETUNE = (0.0, -1.1, 0.9, -0.5, 1.4)  # semitones: the same recording never sounds the same twice in a row


def _detuned(sound, semitones):
    if not semitones:
        return sound, 1.0
    speed = 2 ** (semitones / 12)
    at = np.arange(int(len(sound) / speed)) * speed
    where = np.arange(len(sound))
    return np.stack([np.interp(at, where, channel) for channel in sound.T], axis=1).astype(np.float32), speed


@lru_cache(maxsize=1)
def _weight():
    """The push in the chest under a heavy hit, with overtones so that a phone speaker carries some of it."""
    t = np.arange(int(0.55 * RATE)) / RATE
    tone = np.sin(2 * np.pi * np.cumsum(38 + 34 * np.exp(-t / 0.05)) / RATE) * np.exp(-t / 0.15) * np.clip(t / 0.004, 0, 1)
    tone = np.tanh(2.6 * tone) * np.clip((0.55 - t) / 0.1, 0, 1)
    return np.repeat((tone * 0.30)[:, None], 2, axis=1).astype(np.float32)


def _panned(piece, pan):
    pan = float(np.clip(pan, -0.85, 0.85))
    if not pan:
        return piece
    return piece * (np.array([1 - max(0.0, pan), 1 + min(0.0, pan)], dtype=np.float32) * (1 + 0.3 * abs(pan)))


def effects(cues, length, places=()):
    """Place library sounds so that their loudest moment meets the cue: {name, at, gain, pan}. Returns the track and a report.
    Sounds of the world get the echo of the place they happen in; sounds of the score stay dry."""
    plan = _places(places, length)
    tracks = {"": np.zeros((length, 2), dtype=np.float32)}
    used, turn, last, plays, pushed = [], {}, {}, {}, -9.0

    def put(space, piece, at):
        start = int(round(at * RATE))
        skip = max(0, -start)
        start = max(0, start)
        end = min(length, start + len(piece) - skip)
        if end <= start:
            return False
        part = piece[skip: skip + end - start].copy()
        if skip:
            ramp = min(len(part), 480)
            part[:ramp] *= np.linspace(0, 1, ramp, dtype=np.float32)[:, None]
        if end == length and end - start < len(piece) - skip:
            ramp = min(len(part), int(0.12 * RATE))
            part[-ramp:] *= np.linspace(1, 0, ramp, dtype=np.float32)[:, None]
        if space not in tracks:
            tracks[space] = np.zeros((length, 2), dtype=np.float32)
        tracks[space][start:end] += part
        return True

    for cue in sorted(cues, key=lambda c: c["at"]):
        name = nearest(cue["name"])
        at = float(cue["at"])
        if not name or at < -0.5 or at * RATE >= length:
            used.append({**cue, "skipped": "unknown sound" if not name else "outside the film"})
            continue
        # The same sound twice within a blink is a mistake, not a double hit.
        if at - last.get(name, -9) < 0.07:
            continue
        last[name] = at
        item = library()["sounds"][name]
        key, sync, _ = item["files"][turn.get(name, 0) % len(item["files"])]
        turn[name] = turn.get(name, 0) + 1
        gain = float(np.clip(cue.get("gain", 1), 0, 2))
        if gain <= 0:
            continue
        sound, speed = _detuned(_effect(key), 0 if item.get("score") else DETUNE[plays.get(key, 0) % len(DETUNE)])
        plays[key] = plays.get(key, 0) + 1
        space = "" if item.get("score") else space_at(plan, at)
        level = float(db(VOICE_LUFS + EFFECTS_OVER_VOICE + item["gain"] + _carry(key, item["gain"]) - EFFECT_LEVEL) * gain)
        if not put(space, _panned(sound * level, cue.get("pan") or 0), at - sync / speed):
            continue
        heavy = bool(item.get("heavy")) and gain >= 0.6
        if heavy and not item.get("score") and at - pushed > 0.3:
            put("", _weight() * min(1.2, gain), at)
            pushed = at
        used.append({"name": name, "at": round(at, 3), "file": key, **({"heavy": True} if heavy else {}), **({"space": space} if space else {})})
    return sum(in_space(track, space) for space, track in tracks.items()), used


def _carve(behind, talk, size):
    """Leave the tones that make words clear to the voice while somebody speaks. The place and the music stay, their middle steps back."""
    words = _spectrum(behind, lambda f: 1 / np.sqrt(1 + (700 / np.maximum(f, 1)) ** 4) / np.sqrt(1 + (f / 4500) ** 4))
    return behind + _apply(words, _follow(np.where(talk, -6.5, 0.0), 0.05, 0.2, size / RATE), size) - words


def _under_voice(track, talk, size, hits=()):
    """Long and loud sounds make room for the words; the first fifth of a second of every sound comes through."""
    level = 20 * np.log10(_blocks(track, size))
    over = np.maximum(0, level - np.where(talk, VOICE_LUFS - 4, VOICE_LUFS + 2))
    fresh = np.zeros(len(talk), dtype=bool)
    for at in hits:
        first = max(0, int(at * RATE / size))
        fresh[max(0, first - 2): first + 11] = True
    return _carve(_apply(track, _follow(-over * 0.6, 0.03, 0.2, size / RATE), size), talk & ~fresh, size)


# ---- mastering -------------------------------------------------------------------

def limit(x, ceiling=PEAK_CEILING):
    """Look-ahead peak limiter working on 4x oversampled peaks, so encoding cannot clip."""
    size = RATE // 2000
    n = int(np.ceil(len(x) / size))
    padded = np.pad(x, ((0, n * size - len(x)), (0, 0)))
    peaks = np.zeros(n)
    for channel in padded.T:
        for shift in (0, 0.25, 0.5, 0.75):
            wave = channel if not shift else _shift(channel, shift)
            peaks = np.maximum(peaks, np.abs(wave).reshape(n, size).max(axis=1))
    need = np.minimum(0.0, ceiling - 20 * np.log10(np.maximum(peaks, 1e-9)))
    if need.min() >= 0:
        return x
    # Hold each dip a little before and after its peak, then smooth inside that window:
    # the curve is always at or below what the peak needs.
    ahead, hold = 6, 8
    held = np.lib.stride_tricks.sliding_window_view(np.pad(need, (hold, ahead)), hold + ahead + 1).min(axis=1)
    kernel = np.hanning(2 * ahead + 1)[1:-1]
    smooth = np.convolve(np.pad(held, len(kernel) // 2, mode="edge"), kernel / kernel.sum(), mode="valid")
    curve = _follow(smooth, 1e-5, 0.06, size / RATE)
    return _apply(padded, curve, size)[: len(x)]


def _shift(x, fraction):
    """Delay by a fraction of a sample: what the speaker hears between two samples."""
    n = 1 << int(np.ceil(np.log2(len(x) + 64)))
    return np.fft.irfft(np.fft.rfft(x, n) * np.exp(2j * np.pi * np.arange(n // 2 + 1) / n * fraction), n)[: len(x)]


def master(x, target=MASTER_LUFS):
    y = np.asarray(x, dtype=np.float64)
    for _ in range(3):
        y = limit(y * db(target - loudness(y)))
        if abs(loudness(y) - target) < 0.25:
            break
    return y


def mix(voice_path, out_path, *, duration, cues=(), music=(), quiet=(), places=(), peak=None, sound_design="studio", music_path=""):
    """Voice + places + effects + score -> a finished stereo WAV. Returns what was placed and measured."""
    length = int(round(duration * RATE))
    voice = polish_voice(read_audio(voice_path))
    voice = np.pad(voice, (0, max(0, length - len(voice))))[:length]
    out = np.repeat(voice[:, None], 2, axis=1).astype(np.float64)
    size = int(0.02 * RATE)
    talk = 20 * np.log10(_blocks(voice, size)) > VOICE_LUFS - 22
    placed, dip, behind = [], np.zeros(len(talk)), np.zeros((length, 2))
    if sound_design in ("studio", "sfx-only"):
        track, placed = effects(cues, length, places)
        out += _under_voice(track, talk, size, [hit["at"] for hit in placed if "skipped" not in hit])
        for hit in placed:  # the world holds its breath under a heavy hit
            if hit.get("heavy"):
                at = int(hit["at"] * RATE / size)
                dip[max(0, at - 1): at + 14] = -7
        around = ambience(places, length)
        if np.any(around):
            _silence(around, quiet, floor=0.3)
            want = np.where(talk, PLACE_UNDER_VOICE - PLACE_IN_GAPS, 0.0) + dip
            behind += _apply(around, _follow(want, 0.05, 0.4, 0.02), size)
    own = bool(music_path) and Path(music_path).is_file()
    if own or (sound_design == "studio" and music):
        if own:
            tune = read_audio(music_path, 2)
            bed = _loop_array(tune, length) if len(tune) else np.zeros((length, 2), dtype=np.float32)
            if len(bed):
                rise = min(len(bed), int(0.45 * RATE))
                bed[:rise] *= np.linspace(0, 1, rise, dtype=np.float32)[:, None]
                if peak and peak > 6:
                    bed = _grow(bed, float(peak))
                _silence(bed, quiet)
                fade = min(len(bed), int(0.55 * RATE))
                bed[len(bed) - fade:] *= np.linspace(1, 0, fade, dtype=np.float32)[:, None]
        else:
            bed = score(music, length, quiet, peak)
        level = loudness(bed)
        if level > -70:
            # Duck under speech and heavy hits, breathe in the pauses.
            want = np.where(talk, MUSIC_UNDER_VOICE - MUSIC_IN_GAPS, 0.0) + dip
            behind += _apply(bed * db(VOICE_LUFS + MUSIC_IN_GAPS - level), _follow(want, 0.05, 0.35, 0.02), size)
    y = master(out + _carve(behind, talk, size))
    sf.write(str(out_path), y.astype(np.float32), RATE, subtype="PCM_24")
    return {"loudness": round(loudness(y), 1), "peak": round(float(20 * np.log10(np.abs(y).max() + 1e-9)), 1),
            "effects": [p for p in placed if "skipped" not in p], "skipped": [p for p in placed if "skipped" in p], "places": [name for _, _, name, _ in _places(places, length)]}


# ---- what a listener would miss ----------------------------------------------------

def sparse(cues, plan, beats, seconds):
    """What is still missing in a sound design. cues: [(at, name)], plan: ambience, beats: [(start, length)]. Returns plain sentences."""
    notes = []
    times = sorted(at for at, _ in cues)
    silent = [str(i + 1) for i, (start, long) in enumerate(beats) if not any(start - 0.15 <= at < start + long for at in times)]
    if silent:
        notes.append(f"No sound in beat {', '.join(silent)}. Every beat has something that can be heard.")
    if len(times) < 2 * len(beats):
        notes.append(f"Only {len(times)} sounds in {seconds:.0f} seconds. A film like this lives from {2 * len(beats)} to {4 * len(beats)}: the hit itself, what moves before it, what falls after it.")
    gaps = [(a, b) for a, b in zip([0.0, *times], [*times, seconds]) if b - a > 3.6]
    if gaps:
        notes.append("Nothing happens for the ear at " + ", ".join(f"{a:.1f}-{b:.1f} s" for a, b in gaps[:5]) + ".")
    if times and times[0] > 0.45:
        notes.append(f"The first sound comes at {times[0]:.1f} s. The first picture needs its sound within 0.3 s.")
    many = [name for name in {n for _, n in cues} if sum(n == name for _, n in cues) > max(5, len(times) // 4) and not name.startswith("step")]
    if many:
        notes.append(f"\"{sorted(many)[0]}\" is used {sum(n == sorted(many)[0] for _, n in cues)} times. Take the sound of the real thing instead of the same one again.")
    covered = sorted((max(0.0, a), min(seconds, b)) for a, b, *_ in plan)
    at, bare = 0.0, 0.0
    for a, b in covered:
        bare += max(0.0, a - at)
        at = max(at, b)
    bare += max(0.0, seconds - at)
    if not covered:
        notes.append("There is no `ambience`. Say where we are: export const ambience = [[from, to, 'place'], ...] over the whole film.")
    elif bare > 0.12 * seconds:
        notes.append(f"{bare:.1f} seconds have no place under them. Let `ambience` cover the film from the first to the last second.")
    return notes
