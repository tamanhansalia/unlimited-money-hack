"""Studio narration: natural local voices, checked word by word and timed to the word.

narrate() turns script lines into one tight voice track. Every line is recorded in several takes,
Whisper listens to each one, and only a take with the right words is used. It works with every
voice engine; the best one, Caramel-2 (Apache-2.0, Apple Silicon), is set up by install().

  python studio_voice.py status
  python studio_voice.py install
  python studio_voice.py say "Text to speak" --voice caramel:female --out line.wav
"""

import argparse
import difflib
import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

import film_sound
from film_sound import RATE

HERE = Path(__file__).resolve().parent
HOME = Path(os.environ.get("STUDIO_VOICE_HOME") or Path.home() / ".cache" / "2pixelhack" / "caramel")
WORKER = HERE / "voices" / "caramel" / "caramel.py"
PACKAGES = ["mlx==0.32.5", "tokenizers==0.22.2", "numpy==2.2.6"]
SOURCE = "https://huggingface.co/naklecha/caramel-2/resolve/c9d3330b16626cbbf49339387c67386326aed792"
WEIGHTS = {
    "config.json": (4171, ""),
    "tokenizer.json": (3676772, ""),
    "voices.safetensors": (1789343, "d7d9b56e15e1a2be6a4200cfae415a86f3c91ef6122a85a1a35ff747dd6f76f1"),
    "vocoder.safetensors": (182957428, "ca9f684d651c06ce388a091300afac81675102c10a11b39f4454adc721fe1e73"),
    "model.safetensors": (2201743416, "8b450164f911c252e4bf3c6814acc4baf7c1c77d9c991fa0c129da07a87ff08a"),
}
VOICES = {"caramel:female": "caramel-2-female", "caramel:male": "caramel-2-male"}


# ---- setup ---------------------------------------------------------------------

def _python():
    return HOME / "venv" / "bin" / "python"


def status():
    if sys.platform != "darwin" or platform.machine() != "arm64":
        return {"ready": False, "supported": False, "reason": "The studio voices need a Mac with Apple Silicon."}
    missing = [name for name, (size, _) in WEIGHTS.items() if not (HOME / "weights" / name).is_file() or (HOME / "weights" / name).stat().st_size != size]
    if missing or not _python().is_file() or not (HOME / "ready.json").is_file():
        return {"ready": False, "supported": True, "reason": "The studio voices are not installed yet (2.6 GB download)."}
    return {"ready": True, "supported": True, "reason": ""}


def _download(name, size, digest, say):
    target, part = HOME / "weights" / name, HOME / "weights" / f"{name}.part"
    if not (target.is_file() and target.stat().st_size == size):
        have = part.stat().st_size if part.is_file() else 0
        request = urllib.request.Request(f"{SOURCE}/{name}", headers={"User-Agent": "film-kit/1.0", **({"Range": f"bytes={have}-"} if have else {})})
        with urllib.request.urlopen(request, timeout=60) as reply:
            if have and reply.status != 206:
                have = 0
            shown = -10
            with open(part, "ab" if have else "wb") as handle:
                while chunk := reply.read(1 << 20):
                    handle.write(chunk)
                    have += len(chunk)
                    if have * 100 // size >= shown + 10:
                        shown = have * 100 // size
                        say(f"Downloading voice {name} {shown}%")
        if have != size:
            raise RuntimeError(f"The download of {name} stopped early. Try again to continue it.")
        part.replace(target)
    if digest:
        check = hashlib.sha256()
        with open(target, "rb") as handle:
            while chunk := handle.read(1 << 22):
                check.update(chunk)
        if check.hexdigest() != digest:
            target.unlink()
            raise RuntimeError(f"{name} did not match its checksum and was removed. Try again.")


def install(say=print):
    """Create the voice's own Python and fetch its weights. Safe to run again."""
    state = status()
    if not state["supported"]:
        raise RuntimeError(state["reason"])
    if state["ready"]:
        return state
    (HOME / "weights").mkdir(parents=True, exist_ok=True)
    env = {**os.environ, "PATH": os.pathsep.join([str(Path.home() / ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin", os.environ.get("PATH", "")])}
    uv = shutil.which("uv", path=env["PATH"])
    say("Setting up the studio voice")
    if not _python().is_file():
        maker = [uv, "venv", "--python", "3.12", str(HOME / "venv")] if uv else [sys.executable, "-m", "venv", str(HOME / "venv")]
        subprocess.run(maker, env=env, check=True, capture_output=True, text=True)
    adder = [uv, "pip", "install", "--python", str(_python()), *PACKAGES] if uv else [str(_python()), "-m", "pip", "install", *PACKAGES]
    done = subprocess.run(adder, env=env, capture_output=True, text=True, check=False)
    if done.returncode:
        raise RuntimeError(f"The studio voice could not be installed: {done.stderr.strip()[-400:]}")
    for name, (size, digest) in WEIGHTS.items():
        _download(name, size, digest, say)
    (HOME / "ready.json").write_text(json.dumps({"source": SOURCE, "packages": PACKAGES}) + "\n", encoding="utf-8")
    return status()


# ---- numbers as words --------------------------------------------------------------

ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
TENS = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split()
SCALES = [(10 ** 12, "trillion"), (10 ** 9, "billion"), (10 ** 6, "million"), (1000, "thousand"), (100, "hundred")]
ORDINALS = {"one": "first", "two": "second", "three": "third", "five": "fifth", "eight": "eighth", "nine": "ninth", "twelve": "twelfth"}
UNITS = {"km/h": "kilometers an hour", "kph": "kilometers an hour", "mph": "miles an hour", "m/s": "meters a second", "km/s": "kilometers a second", "km": "kilometers", "m": "meters",
         "cm": "centimeters", "mm": "millimeters", "nm": "nanometers", "kg": "kilograms", "g": "grams", "mg": "milligrams", "lb": "pounds", "lbs": "pounds", "ft": "feet", "°c": "degrees Celsius",
         "°f": "degrees Fahrenheit", "°": "degrees", "kw": "kilowatts", "mw": "megawatts", "gw": "gigawatts", "kwh": "kilowatt hours", "gb": "gigabytes", "tb": "terabytes", "mb": "megabytes",
         "ghz": "gigahertz", "mhz": "megahertz", "hz": "hertz", "ms": "milliseconds", "l": "liters", "ml": "milliliters", "v": "volts", "w": "watts", "psi": "P S I", "sq": "square"}
MONEY = {"$": ("dollar", "dollars", "cent", "cents"), "€": ("euro", "euros", "cent", "cents"), "£": ("pound", "pounds", "penny", "pence"), "₹": ("rupee", "rupees", "paisa", "paise")}
SHORT = {"k": "thousand", "m": "million", "b": "billion", "bn": "billion", "t": "trillion"}
BIG = {"hundred", "thousand", "million", "billion", "trillion", "lakh", "crore"}


def number_words(n):
    n = int(n)
    if n < 0:
        return f"minus {number_words(-n)}"
    if n < 20:
        return ONES[n]
    if n < 100:
        return TENS[n // 10] + (f" {ONES[n % 10]}" if n % 10 else "")
    for size, name in SCALES:
        if n >= size:
            return f"{number_words(n // size)} {name}" + (f" {number_words(n % size)}" if n % size else "")


def _year(n):
    if 2000 <= n < 2010:
        return number_words(n)
    low = n % 100
    return f"{number_words(n // 100)} " + ("hundred" if not low else f"oh {ONES[low]}" if low < 10 else number_words(low))


def _decimal(whole, part):
    return number_words(whole) + (" point " + " ".join(ONES[int(d)] for d in part) if part else "")


NUMBER = re.compile(r"^([-−]?)([$€£₹]?)(\d{1,3}(?:,\d{2,3})+|\d+)(?:\.(\d+))?([A-Za-z°%²³×/]*)$")
FRACTIONS = {"1/2": "one half", "1/3": "one third", "2/3": "two thirds", "1/4": "one quarter", "3/4": "three quarters"}
MILLION_NOUNS = {"views", "dollars", "euros", "pounds", "rupees", "people", "users", "subscribers", "followers", "downloads", "copies", "years", "times"}
QUANTITY_NOUNS = {
    "meters", "metres", "feet", "miles", "inches", "yards", "km", "pounds", "kilograms", "grams", "tons", "tonnes",
    "liters", "litres", "gallons", "dollars", "euros", "rupees", "years", "months", "weeks", "days", "hours",
    "minutes", "seconds", "people", "users", "views", "times", "degrees", "volts", "watts", "bytes", "pixels",
    "frames", "steps", "floors", "stories", "rpm", "psi", "mph", "kph", "gb", "mb", "tb", "percent",
}


def _say_token(core, after):
    """Spoken words for one written token, or None to leave it as it is. `after` is the next written word."""
    if core in FRACTIONS:
        return FRACTIONS[core]
    if re.fullmatch(r"\d[\d,]*(?:\.\d+)?[–-]\d[\d,]*(?:\.\d+)?%?", core):
        a, b = re.split(r"[–-]", core)
        return f"{_say_token(a, '')} to {_say_token(b, after)}"
    if "-" in core[1:] and re.match(r"^\d", core):
        head, rest = core.split("-", 1)
        return f"{_say_token(head, '') or head} {rest.replace('-', ' ')}"
    if core == "24/7":
        return "twenty four seven"
    m = NUMBER.match(core)
    if not m:
        return UNITS.get(core.lower()) if "/" in core or core.startswith("°") else None
    minus, coin, digits, part, tail = m.groups()
    whole, low = int(digits.replace(",", "")), tail.lower()
    lead = "minus " if minus else ""
    if coin:
        one, many, small, smalls = MONEY[coin]
        if low in SHORT:
            return f"{lead}{_decimal(whole, part)} {SHORT[low]} {many}"
        if after.lower() in BIG:
            return lead + _decimal(whole, part)  # "$5 million": the unit follows the scale word
        if part and len(part) == 2:
            cents = int(part)
            tail_words = f"{number_words(cents)} {small if cents == 1 else smalls}" if cents else ""
            return lead + " and ".join(w for w in ((f"{number_words(whole)} {one if whole == 1 else many}" if whole or not cents else ""), tail_words) if w)
        return f"{lead}{_decimal(whole, part)} {one if whole == 1 and not part else many}"
    if low in ("st", "nd", "rd", "th"):
        words = number_words(whole).split()
        words[-1] = ORDINALS.get(words[-1], words[-1][:-1] + "ieth" if words[-1].endswith("y") else words[-1] + "th")
        return " ".join(words)
    if low == "s":
        words = (_year(whole) if 1100 <= whole < 2100 else number_words(whole)).split()
        words[-1] = words[-1][:-1] + "ies" if words[-1].endswith("y") else words[-1] + "s"
        return " ".join(words)
    if low == "%":
        return f"{lead}{_decimal(whole, part)} percent"
    if low in ("x", "×"):
        return f"{_decimal(whole, part)} times"
    if low in ("am", "pm") and not part and 1 <= whole <= 12:
        return f"{number_words(whole)} {'A M' if low == 'am' else 'P M'}"
    if low == "m" and after.lower() in MILLION_NOUNS:
        return f"{lead}{_decimal(whole, part)} million"
    if low in ("k", "bn"):
        return f"{lead}{_decimal(whole, part)} {SHORT[low]}"
    if low in UNITS:
        return f"{lead}{_decimal(whole, part)} {UNITS[low]}"
    if low:
        return None
    after_low = after.lower()
    if not part and "," not in digits and len(digits) == 4 and 1100 <= whole < 2100 and after_low not in QUANTITY_NOUNS and after_low not in UNITS:
        return _year(whole)
    return lead + _decimal(whole, part)


def spoken(text, language="en"):
    """[(written token, [spoken words])]. Captions keep the digits; the voice gets words."""
    tokens = str(text).split()
    out, money = [], None
    for i, token in enumerate(tokens):
        head, core, tail = re.match(r"^([\"'“‘(\[]*)(.*?)([.,!?;:…\"'”’)\]]*)$", token).groups()
        after = re.sub(r"[^\w]", "", tokens[i + 1]) if i + 1 < len(tokens) else ""
        words = None
        if language != "hi" and core:
            words = _say_token(core, after)
            prev_clean = re.sub(r"[^\w.]", "", tokens[i - 1]) if i else ""
            before_is_num = bool(re.search(r"\d", prev_clean)) or prev_clean.lower() in BIG
            if words is None and before_is_num and core.lower() in UNITS and (len(core) >= 2 or core in ("m", "g", "l", "L", "V", "W", "°")):
                words = UNITS[core.lower()]
            if words is not None and core[0] in MONEY and after.lower() in BIG:
                money = MONEY[core[0]][1]
            elif money and core.lower() in BIG:
                words, money = f"{core} {money}", None
        out.append((token, (head + words + tail).split() if words is not None else [token]))
    return out


# ---- listening ------------------------------------------------------------------------

_models = {}


def _whisper(language):
    from faster_whisper import WhisperModel
    for name in (["small.en", "tiny.en"] if language == "en" else ["small"]):
        if name not in _models:
            try:
                _models[name] = WhisperModel(name, device="cpu", compute_type="int8", local_files_only=True)
            except Exception:
                _models[name] = None
        if _models[name]:
            return _models[name]
    return None


def listen(wave, language="en"):
    """What Whisper hears: [{word, start, end}]."""
    model = _whisper(language)
    if model is None:
        return []
    samples = film_sound._spectrum(np.asarray(wave, dtype=np.float64), lambda f: np.clip((7600 - f) / 600, 0, 1))[::3].astype(np.float32)
    segments, _ = model.transcribe(samples, language=language, word_timestamps=True, beam_size=1, best_of=1, condition_on_previous_text=False, vad_filter=False)
    heard = []
    for segment in segments:
        for i, w in enumerate(segment.words or []):
            if not w.word.strip():
                continue
            if i and heard and not w.word.startswith(" "):  # "20" + ",000" is one word
                heard[-1].update(word=heard[-1]["word"] + w.word.strip(), end=float(w.end))
            else:
                heard.append({"word": w.word.strip(), "start": float(w.start), "end": float(w.end)})
    return heard


def _plain(words, language="en"):
    """Comparable form: numbers as words, no punctuation (preserving Devanagari/Unicode combining marks), one spelling."""
    joined = words if isinstance(words, str) else " ".join(words)
    flat = [w for _, group in spoken(joined, language) for w in group]
    text = unicodedata.normalize("NFKC", " ".join(flat)).lower().replace("’", "'").replace("-", " ")
    text = re.sub(r"\b(kilo|centi|milli)?metre", r"\1meter", text)
    text = "".join(ch for ch in text if ch.isspace() or unicodedata.category(ch)[0] in ("L", "M", "N"))
    return [w for w in text.split() if w not in ("and", "uh", "um")]


def accuracy(want, heard):
    if not want:
        return 0.0
    return difflib.SequenceMatcher(None, want, heard, autojunk=False).ratio()


# ---- editing ---------------------------------------------------------------------------

def _quiet_runs(wave, step=0.01, drop=29.0):
    """Pauses, breaths included, as [from, to) in samples."""
    size = int(step * RATE)
    level = 20 * np.log10(film_sound._blocks(wave, size)) if len(wave) >= size else np.array([-99.0])
    silent = level < max(-58.0, float(np.percentile(level, 95)) - drop)
    runs = []
    for i in np.flatnonzero(silent):
        if runs and i * size - runs[-1][1] <= 3 * size:  # a click inside a pause does not end it
            runs[-1][1] = min(len(wave), (i + 1) * size)
        else:
            runs.append([i * size, min(len(wave), (i + 1) * size)])
    return [tuple(run) for run in runs if run[1] - run[0] > 2 * size]


def tighten(wave, longest=0.24):
    """Trim both ends and shorten long pauses. Returns the audio and a function old seconds -> new seconds."""
    runs = _quiet_runs(wave)
    first = runs[0][1] if runs and runs[0][0] == 0 else 0
    last = runs[-1][0] if runs and runs[-1][1] >= len(wave) - RATE // 50 else len(wave)
    first, last = max(0, first - int(0.03 * RATE)), min(len(wave), last + int(0.07 * RATE))
    keep, at = [], first
    for a, b in runs:
        extra = (b - a) - int(longest * RATE)
        if a > first and b < last and extra > int(0.04 * RATE):
            cut = a + (b - a - extra) // 2
            keep.append((at, cut))
            at = cut + extra
    keep.append((at, last))
    fade = int(0.006 * RATE)
    parts = []
    for a, b in keep:
        piece = np.array(wave[a:b], dtype=np.float32)
        n = min(fade, len(piece) // 2)
        if n:
            piece[:n] *= np.linspace(0, 1, n, dtype=np.float32)
            piece[-n:] *= np.linspace(1, 0, n, dtype=np.float32)
        parts.append(piece)

    def moved(seconds):
        total = 0
        for a, b in keep:
            if seconds * RATE < b:
                return (total + max(0, seconds * RATE - a)) / RATE
            total += b - a
        return total / RATE
    return np.concatenate(parts), moved


# ---- engines -----------------------------------------------------------------------------

class Caramel:
    """One running voice model. Loading takes a second, so a session keeps it open."""

    def __init__(self):
        self.process = subprocess.Popen([str(_python()), "-I", str(WORKER), str(HOME / "weights")], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                        stderr=subprocess.DEVNULL, text=True, encoding="utf-8")
        self.lock = threading.Lock()
        if not self._read().get("ready"):
            raise RuntimeError("The studio voice did not start.")

    def _read(self):
        while line := self.process.stdout.readline():
            if line.startswith("{"):
                reply = json.loads(line)
                if reply.get("error"):
                    raise RuntimeError(f"The studio voice failed: {reply['error']}")
                return reply
        raise RuntimeError("The studio voice stopped unexpectedly.")

    def takes(self, text, voice, folder, *, tone="normal", seed=697, count=2, steps=10):
        with self.lock:
            out = str(Path(folder) / f"take-{seed}-{abs(hash(text)) % 10 ** 8}")
            self.process.stdin.write(json.dumps({"text": text, "voice": VOICES.get(voice, "caramel-2-female"), "tone": tone, "seed": seed, "takes": count, "steps": steps, "out": out}) + "\n")
            self.process.stdin.flush()
            waves = []
            for take in self._read()["takes"]:
                waves.append((np.fromfile(take["file"], dtype="<f4"), take["finished"]))
                Path(take["file"]).unlink(missing_ok=True)
            return waves

    def close(self):
        try:
            self.process.stdin.close()
            self.process.wait(timeout=5)
        except Exception:
            self.process.kill()


def _judge(wave, finished, want, language):
    """Score one take: right words first, then a natural pace."""
    heard = listen(wave, language)
    got = _plain([w["word"] for w in heard], language)
    right = accuracy(want, got)
    edges = (bool(got) and got[0] == want[0]) + (bool(got) and got[-1] == want[-1])
    seconds = max(0.1, len(tighten(wave)[0]) / RATE)
    pace = len(want) / seconds * 60
    score = right + 0.04 * edges + 0.05 * bool(finished) - 0.0006 * max(0, abs(pace - 195) - 20)
    return {"wave": wave, "heard": heard, "right": right, "perfect": right >= 0.985 and edges == 2, "score": score}


def _best(takes, want, language):
    return max((_judge(wave, finished, want, language) for wave, finished in takes), key=lambda t: t["score"])


def narrate(lines, out_path, *, voice_id="kokoro:af_heart", language="en", rate="+6%", tone="normal", on_progress=None, force_offline=False):
    """Record script lines into one WAV. Each line: {"text", "pause" (seconds after it, optional)}.

    Returns {duration, words: [{text, start, end}], beats: [{start, end, text}], engine, retakes, doubtful}.
    """
    import explainer_tts as tts
    voice_id = tts.normalize_voice_id(voice_id, language)
    say = on_progress or (lambda done, total: None)
    texts = [" ".join(str(line["text"]).split()) for line in lines]
    forms = [spoken(text, language) for text in texts]
    speech = [" ".join(w for _, words in form for w in words) for form in forms]
    wants = [_plain([line], language) for line in speech]
    results = [None] * len(lines)
    engine, retakes = "", 0
    use_caramel = str(voice_id) == "caramel:male" and language == "en" and status()["ready"] and not force_offline
    with tempfile.TemporaryDirectory(prefix="narration-") as folder:
        if use_caramel:
            engine, model = "caramel-2", Caramel()
            try:
                # Record ahead on the GPU while Whisper checks the previous line on the CPU.
                with ThreadPoolExecutor(1) as studio:
                    queue = [studio.submit(model.takes, text, voice_id, folder, tone=str(lines[i].get("tone") or tone), seed=697 + 7 * i) for i, text in enumerate(speech)]
                    for i, job in enumerate(queue):
                        results[i] = _best(job.result(), wants[i], language)
                        say(i + 1, len(lines))
                    for attempt in range(1, 4):
                        poor = [i for i, r in enumerate(results) if not r["perfect"]]
                        if not poor:
                            break
                        retakes += len(poor)
                        for i, job in [(i, studio.submit(model.takes, speech[i], voice_id, folder, tone=str(lines[i].get("tone") or tone), seed=5000 * attempt + 7 * i, steps=12)) for i in poor]:
                            results[i] = max(results[i], _best(job.result(), wants[i], language), key=lambda t: t["score"])
            finally:
                model.close()
        else:
            spec = tts.resolve_voice(tts.FILM_FALLBACK if str(voice_id).startswith("caramel:") else voice_id, language)
            online = False if force_offline else tts.voicestudio_status()["running"]
            for i, text in enumerate(speech):
                file = Path(folder) / f"line-{i}.mp3"
                made = tts.synthesize_scene(text, spec, rate, file, force_offline=force_offline, voicestudio_online=online, use_whisper=False)
                engine = made["engine"]
                wave = film_sound.read_audio(file)[:, 0]
                heard = [] if force_offline else listen(wave, language)
                results[i] = {"wave": wave, "heard": heard or made["words"], "right": accuracy(wants[i], _plain([w["word"] for w in heard], language)) if heard else 1.0}
                say(i + 1, len(lines))

    track, words, beats, clock = [], [], [], 0.0
    for i, (line, form, result) in enumerate(zip(lines, forms, results)):
        loud = film_sound.loudness(result["wave"])
        wave, moved = tighten(result["wave"] * float(film_sound.db(np.clip(film_sound.VOICE_LUFS - loud, -24, 24)) if loud > -70 else 1.0))
        flat = [(k, w) for k, (_, group) in enumerate(form) for w in group]
        timed = tts._align_script_tokens([w for _, w in flat], result["heard"]) if result["heard"] else []
        if len(timed) != len(flat):
            timed = tts.proportional_word_timings(" ".join(w for _, w in flat), len(wave) / RATE)
            moved = lambda seconds: seconds
        length = len(wave) / RATE
        for k, (token, _) in enumerate(form):
            mine = [t for (n, _), t in zip(flat, timed) if n == k]
            start, end = moved(mine[0]["start"]), moved(mine[-1]["end"])
            start = 0.03 if k == 0 else start
            end = max(start + 0.05, length - 0.05 if k == len(form) - 1 else end)
            words.append({"text": token, "start": round(clock + start, 3), "end": round(clock + min(length, end), 3)})
        beats.append({"start": round(clock, 3), "end": round(clock + length, 3), "text": texts[i]})
        rest = float(np.clip(line.get("pause") if line.get("pause") is not None else 0.1, 0, 1.2)) if i + 1 < len(lines) else 0.3
        track += [wave, np.zeros(int(rest * RATE), dtype=np.float32)]
        clock = sum(map(len, track)) / RATE
    for a, b in zip(words, words[1:]):  # keep word times in order
        b["start"] = max(b["start"], a["start"] + 0.02)
        a["end"] = min(a["end"], max(a["start"] + 0.03, b["start"]))
        b["end"] = max(b["end"], b["start"] + 0.03)
    import soundfile as sf
    sf.write(str(out_path), np.concatenate(track), RATE, subtype="PCM_24")
    return {"duration": round(clock, 3), "words": words, "beats": beats, "engine": engine, "voiceId": voice_id, "retakes": retakes,
            "doubtful": [texts[i] for i, r in enumerate(results) if r["right"] < 0.93]}


def main():
    parser = argparse.ArgumentParser(description="Studio narration voices")
    parser.add_argument("command", choices=["status", "install", "say"])
    parser.add_argument("text", nargs="?", default="")
    parser.add_argument("--voice", default="kokoro:af_heart")
    parser.add_argument("--tone", default="normal")
    parser.add_argument("--language", default="en")
    parser.add_argument("--out", default="narration.wav")
    args = parser.parse_args()
    if args.command == "status":
        print(json.dumps(status()))
    elif args.command == "install":
        print(json.dumps(install(lambda text: print(text, flush=True))))
    else:
        started = time.time()
        lines = [{"text": t} for t in args.text.split("\n") if t.strip()]
        result = narrate(lines, args.out, voice_id=args.voice, tone=args.tone, language=args.language)
        print(json.dumps({**result, "took": round(time.time() - started, 1)}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
