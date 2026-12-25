"""Narration for the studio's looks, and the voice preview. 3D films record through studio_voice.py directly.

Each voice names its engine; when that one is not available the next in line speaks:
- caramel       studio_voice.py: Caramel-2 on this computer, every line checked with Whisper and retaken when a word is wrong
- voicestudio   VoiceStudio (https://github.com/debpalash/voicestudio) at http://127.0.0.1:3900, with its saved, cloned or designed voices
- kokoro        Kokoro-ONNX (82M) on this computer
- edge          Edge neural voices online, with retries and a voice of the same language
- offline       the operating system's voice, for tests and computers without a connection

Word times: when an engine does not report them, faster-whisper (tiny.en or small, cached) finds the word
boundaries in the recording, so captions, acting and chart reveals land on the spoken word.
"""

import asyncio
import difflib
import base64
import json
import math
import os
import re
import shutil
import subprocess
import tempfile
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import wave
from pathlib import Path

import explainer_sfx

PRESETS = json.loads(Path(__file__).with_name("explainer-presets.json").read_text(encoding="utf-8"))
VOICES_BY_ID = {voice["id"]: voice for voice in PRESETS["voices"]}
LEGACY_VOICE_MAP = {
    "en-us-andrew": "kokoro:am_michael",
    "en-us-brian": "kokoro:am_fenrir",
    "en-us-ava": "kokoro:af_heart",
    "en-in-neerja": "kokoro:af_heart",
    "hi-in-swara": "kokoro:af_heart",
    "caramel:female": "kokoro:af_heart",
    "kokoro:blend:liora": "kokoro:af_heart",
    "kokoro:blend:eve": "kokoro:af_heart",
    "kokoro:blend:nova": "kokoro:af_heart",
    "kokoro:af_bella": "kokoro:af_heart",
    "kokoro:hf_alpha": "kokoro:af_heart",
}
DEFAULT_FEMALE_VOICE = "kokoro:af_heart"


def normalize_voice_id(voice_id, language="en"):
    vid = str(voice_id or "").strip()
    if vid in LEGACY_VOICE_MAP:
        return LEGACY_VOICE_MAP[vid]
    if not vid:
        return "kokoro:hm_omega" if language == "hi" else DEFAULT_FEMALE_VOICE
    return vid
VOICESTUDIO_DEFAULT_URL = os.environ.get("VOICESTUDIO_URL", "http://127.0.0.1:3900").rstrip("/")
KOKORO_CACHE_DIR = Path(os.environ.get("PIXELHACK_KOKORO_DIR", str(Path.home() / ".cache" / "2pixelhack" / "kokoro")))
# Narrates 3D films when the studio voice is not installed.
FILM_FALLBACK = "kokoro:af_heart"
MIN_SCENE_DURATION = 2.4
INTER_SCENE_PAUSE = 0.18
FINAL_TAIL_PAUSE = 0.42

_kokoro_singleton = None
_whisper_models = {}

# True 256-dim Kokoro neural style-vector blends tuned for warm, expressive human delivery
# modeled after Grok's Liora / Eve voices (zero shrill robotic AI slop!)
KOKORO_VOICE_BLENDS = {
    "blend:liora": (("af_nicole", 0.58), ("af_heart", 0.42)),
    "blend:eve": (("bf_emma", 0.55), ("af_nicole", 0.30), ("af_heart", 0.15)),
    "blend:nova": (("af_bella", 0.60), ("af_sky", 0.40)),
}


def _resolve_kokoro_voice(kokoro, voice_name):
    if voice_name in KOKORO_VOICE_BLENDS:
        vec = None
        for part_name, weight in KOKORO_VOICE_BLENDS[voice_name]:
            part = kokoro.get_voice_style(part_name)
            vec = part * float(weight) if vec is None else (vec + part * float(weight))
        return vec
    return voice_name


def _http_json(url, *, method="GET", payload=None, timeout=4.0, headers=None):
    hdrs = {"Accept": "application/json"}
    if headers:
        hdrs.update(headers)
    data = None
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        hdrs["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace")), dict(resp.headers.items())


def _http_bytes(url, *, method="POST", payload=None, timeout=60.0, headers=None):
    hdrs = {"Accept": "*/*"}
    if headers:
        hdrs.update(headers)
    data = None
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        hdrs["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read(), dict(resp.headers.items())


def _voicestudio_app_installed():
    if shutil.which("voicestudio"):
        return True
    if sys.platform == "darwin":
        return Path("/Applications/VoiceStudio.app").exists() or (Path.home() / "Applications" / "VoiceStudio.app").exists()
    return False


def voicestudio_status(base_url=None):
    """Probe local VoiceStudio backend (`http://127.0.0.1:3900`) and discover saved/cloned voices."""
    url = (base_url or os.environ.get("VOICESTUDIO_URL") or VOICESTUDIO_DEFAULT_URL).rstrip("/")
    installed = _voicestudio_app_installed()
    result = {"installed": installed, "running": False, "url": url, "engine": "", "voices": []}
    try:
        health, _ = _http_json(f"{url}/health", timeout=2.2)
        if isinstance(health, dict):
            result["running"] = True
            result["engine"] = str(health.get("engine") or health.get("active_engine") or health.get("status") or "ready")
    except Exception:
        return result

    raw_voices = []
    for endpoint in ("/v1/voices", "/v1/audio/voices"):
        try:
            body, _ = _http_json(f"{url}{endpoint}", timeout=3.0)
            if isinstance(body, dict) and isinstance(body.get("voices"), list):
                raw_voices = body["voices"]
                break
            if isinstance(body, list):
                raw_voices = body
                break
        except Exception:
            continue

    voices = []
    seen = set()
    for item in raw_voices:
        if not isinstance(item, dict):
            continue
        vid = str(item.get("voice_id") or item.get("id") or "").strip()
        if not vid or vid in seen:
            continue
        seen.add(vid)
        name = str(item.get("name") or vid).strip()
        category = str(item.get("category") or "").strip()
        labels = item.get("labels") if isinstance(item.get("labels"), dict) else {}
        lang = str(labels.get("language") or item.get("language") or "en").lower()[:2]
        suffix = f" · {category}" if category else ""
        voices.append({
            "id": f"voicestudio:{vid}",
            "engine": "voicestudio",
            "voicestudioVoice": vid,
            "label": f"VoiceStudio · {name}{suffix}",
            "language": "hi" if lang == "hi" else "en",
        })
    result["voices"] = voices
    return result


def kokoro_status():
    """Check whether local Kokoro-ONNX package and model weights are ready."""
    model_candidates = [
        KOKORO_CACHE_DIR / "kokoro-v1.0.onnx",
        KOKORO_CACHE_DIR / "kokoro-v1.0.int8.onnx",
    ]
    model_path = next((p for p in model_candidates if p.is_file() and p.stat().st_size > 1_000_000), None)
    voices_path = KOKORO_CACHE_DIR / "voices-v1.0.bin"
    has_pkg = False
    try:
        import kokoro_onnx  # noqa: F401
        import soundfile  # noqa: F401
        has_pkg = True
    except Exception:
        has_pkg = False
    ready = bool(has_pkg and model_path and voices_path.is_file() and voices_path.stat().st_size > 100_000)
    return {
        "ready": ready,
        "packageInstalled": has_pkg,
        "modelPath": str(model_path) if model_path else "",
        "voicesPath": str(voices_path) if voices_path.is_file() else "",
    }


def _get_kokoro():
    global _kokoro_singleton
    if _kokoro_singleton is not None:
        return _kokoro_singleton
    st = kokoro_status()
    if not st["ready"]:
        raise RuntimeError("Kokoro-ONNX model weights are not installed.")
    from kokoro_onnx import Kokoro
    _kokoro_singleton = Kokoro(st["modelPath"], st["voicesPath"])
    return _kokoro_singleton


def _get_whisper_aligner(language="en"):
    """Load an already-cached local faster-whisper model without triggering downloads (prefers small.en then tiny.en)."""
    candidates = ("small.en", "tiny.en") if language == "en" else ("small",)
    for model_name in candidates:
        if model_name in _whisper_models:
            if _whisper_models[model_name] is not None:
                return _whisper_models[model_name]
            continue
        try:
            from faster_whisper import WhisperModel
            model = WhisperModel(model_name, device="cpu", compute_type="int8", local_files_only=True)
            _whisper_models[model_name] = model
            return model
        except Exception:
            _whisper_models[model_name] = None
    return None


def _align_script_tokens(tokens, heard):
    """Anchor matching words, then divide only the mismatched intervals.

    Speech recognition often contracts numbers (twenty five dollars -> $25).
    Preserve script spelling and Devanagari combining marks without shifting words after numbers.
    """
    def norm(word):
        cleaned = "".join(ch for ch in unicodedata.normalize("NFKC", word).casefold() if unicodedata.category(ch)[0] in ("L", "M", "N"))
        return cleaned or word

    heard = [dict(w) for w in heard]
    matcher = difflib.SequenceMatcher(None, [norm(w) for w in tokens],
                                      [norm(w["word"]) for w in heard], autojunk=False)
    result = []
    for op, i, j, a, b in matcher.get_opcodes():
        if op == "equal":
            result.extend({**w, "word": token} for token, w in zip(tokens[i:j], heard[a:b]))
        elif j > i:
            start = heard[a]["start"] if a < b else (result[-1]["end"] if result else 0)
            end = heard[b-1]["end"] if a < b else (heard[b]["start"] if b < len(heard) else start)
            if end - start < .04 * (j-i):
                # An omitted word with no measured gap shares the adjacent word.
                if result:
                    start = (result[-1]["start"] + result[-1]["end"]) / 2
                    result[-1]["end"] = start
                elif b < len(heard):
                    end = (heard[b]["start"] + heard[b]["end"]) / 2
                    heard[b]["start"] = end
            span = max(0, end - start)
            total = sum(map(len, tokens[i:j]))
            for word in tokens[i:j]:
                stop = start + span * len(word) / total
                result.append({"word": word, "start": round(start, 3), "end": round(stop, 3)})
                start = stop
    return result


def align_words_with_whisper(audio_path, expected_text, *, language="en", duration_sec=0.0):
    """Extract real millisecond word timestamps using cached faster-whisper, mapping back to clean script spelling."""
    expected_tokens = re.findall(r"\S+", str(expected_text or "").strip())
    if not expected_tokens:
        return []
    model = _get_whisper_aligner(language)
    if model is None:
        return []
    try:
        segments, _ = model.transcribe(
            str(audio_path),
            language="hi" if language == "hi" else "en",
            word_timestamps=True,
            vad_filter=False,
            beam_size=1,
            best_of=1,
        )
        raw_words = []
        for seg in segments:
            for w in (seg.words or []):
                tok = str(w.word or "").strip()
                if not tok:
                    continue
                st = max(0.0, round(float(w.start), 3))
                en = max(st + 0.05, round(float(w.end), 3))
                raw_words.append({"word": tok, "start": st, "end": en})
        if not raw_words:
            return []
        return _align_script_tokens(expected_tokens, raw_words)
    except Exception:
        return []


def resolve_voice(voice_id, language="en"):
    vid = str(voice_id or "").strip()
    if vid.startswith("voicestudio:"):
        raw_vs = vid.split(":", 1)[1] or "default"
        return {
            "id": vid,
            "engine": "voicestudio",
            "voicestudioVoice": raw_vs,
            "kokoroVoice": "hm_omega" if language == "hi" else "am_michael",
            "kokoroLang": "hi" if language == "hi" else "en-us",
            "edgeVoice": "hi-IN-MadhurNeural" if language == "hi" else "en-US-AndrewMultilingualNeural",
            "fallbackEdgeVoice": "en-IN-PrabhatNeural" if language == "hi" else "en-US-GuyNeural",
            "language": "hi" if language == "hi" else "en",
            "sayVoice": "Rishi" if language == "hi" else "Daniel",
        }
    if vid in LEGACY_VOICE_MAP:
        vid = LEGACY_VOICE_MAP[vid]
    if vid in VOICES_BY_ID:
        return VOICES_BY_ID[vid]
    if language == "hi":
        return VOICES_BY_ID.get("kokoro:hm_omega", PRESETS["voices"][0])
    return VOICES_BY_ID.get(DEFAULT_FEMALE_VOICE, PRESETS["voices"][0])


def _rate_to_speed(rate_str):
    match = re.search(r"([+-]?\d+(?:\.\d+)?)%", str(rate_str or "0%"))
    if not match:
        return 1.04
    pct = float(match.group(1))
    return max(0.75, min(1.35, round(1.0 + pct / 100.0, 3)))


def ffprobe_duration(audio_path):
    cmd = [
        "ffprobe", "-v", "error", "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1", str(audio_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        return 0.0
    try:
        value = float((proc.stdout or "").strip())
        return value if math.isfinite(value) and value > 0 else 0.0
    except ValueError:
        return 0.0


def proportional_word_timings(text, duration_sec, start_offset=0.0):
    """Fallback word timestamps distributed proportionally by syllable/character & punctuation weight."""
    tokens = re.findall(r"\S+", str(text or "").strip())
    if not tokens or duration_sec <= 0:
        return []
    usable = max(0.2, duration_sec - 0.12)
    weights = [max(2, len(re.sub(r"[^\w]", "", tok)) + (2 if re.search(r"[.!?,;:]$", tok) else 0)) for tok in tokens]
    total_weight = sum(weights) or 1
    cursor = start_offset + 0.05
    result = []
    for tok, weight in zip(tokens, weights):
        span = usable * (weight / total_weight)
        result.append({
            "word": tok,
            "start": round(cursor, 3),
            "end": round(cursor + max(0.08, span - 0.015), 3),
        })
        cursor += span
    return result


def _alignment_chars_to_words(alignment):
    """Convert ElevenLabs / VoiceStudio character-level alignment arrays into word timestamps."""
    if not isinstance(alignment, dict):
        return []
    chars = alignment.get("characters") or []
    starts = alignment.get("character_start_times_seconds") or []
    ends = alignment.get("character_end_times_seconds") or []
    n = min(len(chars), len(starts), len(ends))
    if n == 0:
        return []
    words = []
    buf = []
    w_start = None
    w_end = None
    for i in range(n):
        ch = str(chars[i])
        if ch.isspace():
            if buf:
                words.append({"word": "".join(buf), "start": round(float(w_start), 3), "end": round(max(float(w_start) + 0.05, float(w_end)), 3)})
                buf = []
                w_start = None
                w_end = None
        else:
            if w_start is None:
                w_start = float(starts[i])
            w_end = float(ends[i])
            buf.append(ch)
    if buf and w_start is not None:
        words.append({"word": "".join(buf), "start": round(float(w_start), 3), "end": round(max(float(w_start) + 0.05, float(w_end)), 3)})
    return words


def _voicestudio_scene(text, voice_spec, speed, out_mp3, base_url=None):
    """Synthesize one scene via local VoiceStudio (https://github.com/debpalash/voicestudio)."""
    url = (base_url or os.environ.get("VOICESTUDIO_URL") or VOICESTUDIO_DEFAULT_URL).rstrip("/")
    vs_voice = voice_spec.get("voicestudioVoice") or "default"
    lang = voice_spec.get("language") or "en"
    encoded_voice = urllib.parse.quote(vs_voice, safe="")
    temp_wav = Path(out_mp3).with_suffix(".vs.wav")
    words = []
    recognized = False

    try:
        body, resp_headers = _http_json(
            f"{url}/v1/text-to-speech/{encoded_voice}/with-timestamps",
            method="POST",
            payload={
                "text": text,
                "model_id": "eleven_multilingual_v2",
                "language_code": lang,
                "output_format": "wav_44100",
                "voice_settings": {"speed": speed},
            },
            timeout=90.0,
        )
        audio_b64 = body.get("audio_base64") if isinstance(body, dict) else ""
        if audio_b64:
            temp_wav.write_bytes(base64.b64decode(audio_b64))
            align = body.get("normalized_alignment") or body.get("alignment")
            words = _alignment_chars_to_words(align)
            align_hdr = (resp_headers.get("X-OmniVoice-Alignment") or resp_headers.get("x-omnivoice-alignment") or "").lower()
            recognized = align_hdr == "recognized"
    except Exception:
        temp_wav.unlink(missing_ok=True)

    if not temp_wav.is_file() or temp_wav.stat().st_size < 1000:
        audio_bytes, headers = _http_bytes(
            f"{url}/v1/audio/speech",
            method="POST",
            payload={
                "model": "tts-1-hd",
                "voice": vs_voice,
                "input": text,
                "speed": speed,
                "response_format": "wav",
            },
            timeout=90.0,
        )
        ctype = (headers.get("Content-Type") or headers.get("content-type") or "").lower()
        if "json" in ctype or len(audio_bytes) < 1000:
            raise RuntimeError(f"VoiceStudio returned invalid audio payload ({len(audio_bytes)} bytes).")
        temp_wav.write_bytes(audio_bytes)

    try:
        subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-i", str(temp_wav), "-ar", "44100", "-ac", "1", "-b:a", "192k", str(out_mp3)],
            capture_output=True, text=True, check=True,
        )
    finally:
        temp_wav.unlink(missing_ok=True)

    dur = ffprobe_duration(out_mp3)
    if dur <= 0:
        raise RuntimeError("VoiceStudio produced unreadable audio.")
    if not recognized:
        whisper_words = align_words_with_whisper(out_mp3, text, language=lang, duration_sec=dur)
        if whisper_words:
            words = whisper_words
    return words or proportional_word_timings(text, dur)


def _kokoro_scene(text, voice_spec, speed, out_mp3, *, use_whisper=True):
    """Synthesize one scene 100% locally via Kokoro-ONNX neural TTS (including blended female voices) + Whisper alignment."""
    import soundfile as sf

    kokoro = _get_kokoro()
    k_voice_name = voice_spec.get("kokoroVoice") or ("hm_omega" if voice_spec.get("language") == "hi" else "af_heart")
    k_lang = voice_spec.get("kokoroLang") or ("hi" if voice_spec.get("language") == "hi" else "en-us")
    k_voice = _resolve_kokoro_voice(kokoro, k_voice_name)
    # Slightly unhurried natural pacing for Grok-style warm female voices so delivery feels conversational, never rushed
    if k_voice_name == "blend:liora":
        speed = min(speed, 0.99)
    elif k_voice_name == "blend:eve":
        speed = min(speed, 1.01)
    samples, sample_rate = kokoro.create(text, voice=k_voice, speed=speed, lang=k_lang)
    temp_wav = Path(out_mp3).with_suffix(".kokoro.wav")
    try:
        sf.write(str(temp_wav), samples, int(sample_rate))
        # Warm studio vocal polish (gentle low-mid warmth + subtle air, tame harsh 6.5k sibilance)
        vocal_eq = "highpass=f=70,equalizer=f=190:t=q:w=1.2:g=1.8,equalizer=f=3200:t=q:w=1.5:g=1.2,equalizer=f=6800:t=q:w=2.0:g=-1.6"
        subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-i", str(temp_wav), "-af", vocal_eq, "-ar", "44100", "-ac", "1", "-b:a", "192k", str(out_mp3)],
            capture_output=True, text=True, check=True,
        )
    finally:
        temp_wav.unlink(missing_ok=True)
    dur = ffprobe_duration(out_mp3)
    if dur <= 0:
        raise RuntimeError("Kokoro-ONNX produced empty audio.")
    if use_whisper:
        whisper_words = align_words_with_whisper(out_mp3, text, language=voice_spec.get("language", "en"), duration_sec=dur)
        if whisper_words:
            return whisper_words
    return proportional_word_timings(text, dur)


async def _edge_tts_scene(text, edge_voice, rate, out_mp3):
    import edge_tts

    communicator = edge_tts.Communicate(text=text, voice=edge_voice, rate=rate, boundary="WordBoundary")
    words = []
    audio_bytes = 0
    with open(out_mp3, "wb") as handle:
        async for chunk in communicator.stream():
            kind = chunk.get("type")
            if kind == "audio":
                data = chunk.get("data") or b""
                handle.write(data)
                audio_bytes += len(data)
            elif kind == "WordBoundary":
                word = str(chunk.get("text") or "").strip()
                if not word:
                    continue
                start = round(float(chunk.get("offset", 0)) / 10_000_000.0, 3)
                dur = round(float(chunk.get("duration", 0)) / 10_000_000.0, 3)
                words.append({"word": word, "start": start, "end": round(start + max(0.05, dur), 3)})
    if audio_bytes == 0:
        raise RuntimeError("Edge TTS returned empty audio.")
    return words


def _edge_tts_with_retries(text, voice_spec, rate, out_mp3):
    candidates = [voice_spec["edgeVoice"]]
    backup = voice_spec.get("fallbackEdgeVoice")
    if backup and backup not in candidates:
        candidates.append(backup)
    last_err = None
    for voice_name in candidates:
        for attempt in range(3):
            try:
                return asyncio.run(asyncio.wait_for(_edge_tts_scene(text, voice_name, rate, out_mp3), timeout=28))
            except Exception as err:
                last_err = err
                if attempt < 2:
                    time.sleep(0.5 * (attempt + 1))
    raise RuntimeError(f"Edge TTS failed after retries: {last_err}") from last_err


def _offline_say_scene(text, say_voice, out_mp3):
    """Last-resort offline fallback (only for air-gapped tests when no neural engine is available)."""
    temp_aiff = Path(out_mp3).with_suffix(".aiff")
    say_bin = shutil.which("say") if sys.platform == "darwin" else None
    if say_bin:
        cmd = [say_bin, "-o", str(temp_aiff)]
        if say_voice:
            cmd.extend(["-v", say_voice])
        cmd.append(text)
        proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
        if proc.returncode == 0 and temp_aiff.is_file() and temp_aiff.stat().st_size > 0:
            conv = subprocess.run(
                ["ffmpeg", "-y", "-v", "error", "-i", str(temp_aiff), "-ar", "44100", "-ac", "1", "-b:a", "192k", str(out_mp3)],
                capture_output=True, text=True, check=False,
            )
            temp_aiff.unlink(missing_ok=True)
            if conv.returncode == 0 and Path(out_mp3).is_file():
                dur = ffprobe_duration(out_mp3)
                return proportional_word_timings(text, dur)
        temp_aiff.unlink(missing_ok=True)

    word_count = max(4, len(re.findall(r"\S+", text)))
    duration = max(MIN_SCENE_DURATION, round(word_count / 2.6, 2))
    _write_silence_wav(temp_aiff.with_suffix(".wav"), duration)
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-i", str(temp_aiff.with_suffix(".wav")), "-b:a", "128k", str(out_mp3)],
        capture_output=True, text=True, check=True,
    )
    temp_aiff.with_suffix(".wav").unlink(missing_ok=True)
    return proportional_word_timings(text, duration)


def _write_silence_wav(path, duration_sec, sample_rate=44100):
    frames = max(1, int(round(duration_sec * sample_rate)))
    with wave.open(str(path), "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        wav.writeframes(b"\x00\x00" * frames)


def _caramel_scenes(texts, voice_spec, out_files, on_progress=None):
    """Record lines with the studio voice, all in one session because loading it takes longer than speaking."""
    import studio_voice
    ready = studio_voice.status()
    if not ready["ready"]:
        raise RuntimeError(ready["reason"])
    with tempfile.TemporaryDirectory(prefix="studio-lines-") as folder:
        track = Path(folder) / "voice.wav"
        voice = studio_voice.narrate([{"text": text, "pause": 0.3} for text in texts], track, voice_id=voice_spec["id"], on_progress=on_progress)
        scenes = []
        for beat, target in zip(voice["beats"], out_files):
            subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", str(beat["start"]), "-to", str(beat["end"]), "-i", str(track), "-b:a", "192k", str(target)], capture_output=True, text=True, check=True)
            words = [{"word": w["text"], "start": round(w["start"] - beat["start"], 3), "end": round(w["end"] - beat["start"], 3)} for w in voice["words"] if beat["start"] - 0.01 <= w["start"] < beat["end"]]
            scenes.append({"path": str(target), "durationSec": round(ffprobe_duration(target), 3), "words": words, "engine": voice["engine"]})
    return scenes


def synthesize_scene(text, voice_spec, rate, out_mp3, *, allow_offline_fallback=True, force_offline=False,
                     voicestudio_online=None, use_whisper=True):
    cleaned = " ".join(str(text or "").split()) or " "
    speed = _rate_to_speed(rate)
    preferred = voice_spec.get("engine") or "voicestudio"

    if force_offline:
        words = _offline_say_scene(cleaned, voice_spec.get("sayVoice", ""), out_mp3)
        duration = ffprobe_duration(out_mp3)
        return {"path": str(out_mp3), "durationSec": round(duration, 3), "words": words or proportional_word_timings(cleaned, duration), "engine": "offline-fallback"}

    if voicestudio_online is None:
        voicestudio_online = voicestudio_status()["running"]

    attempts = []
    if preferred == "voicestudio":
        if voicestudio_online:
            attempts.append("voicestudio")
        attempts.extend(["kokoro", "edge"])
    elif preferred == "kokoro":
        attempts.append("kokoro")
        if voicestudio_online:
            attempts.append("voicestudio")
        attempts.append("edge")
    elif preferred == "caramel":
        attempts.extend(["caramel", "kokoro", "edge"])
    else:
        attempts.append("edge")
        if voicestudio_online:
            attempts.append("voicestudio")
        attempts.append("kokoro")

    words = []
    engine = ""
    last_err = None
    for backend in attempts:
        try:
            if backend == "caramel":
                scene = _caramel_scenes([cleaned], voice_spec, [out_mp3])[0]
                words, engine = scene["words"], scene["engine"]
                break
            if backend == "voicestudio":
                words = _voicestudio_scene(cleaned, voice_spec, speed, out_mp3)
                engine = "voicestudio"
                break
            if backend == "kokoro":
                if not kokoro_status()["ready"]:
                    continue
                words = _kokoro_scene(cleaned, voice_spec, speed, out_mp3, use_whisper=use_whisper)
                engine = "kokoro-onnx"
                break
            if backend == "edge":
                words = _edge_tts_with_retries(cleaned, voice_spec, rate, out_mp3)
                engine = "edge-tts"
                break
        except Exception as err:
            last_err = err
            continue

    if not engine:
        if not allow_offline_fallback:
            raise RuntimeError(f"Voiceover synthesis failed: {last_err}") from last_err
        engine = "offline-fallback"
        words = _offline_say_scene(cleaned, voice_spec.get("sayVoice", ""), out_mp3)

    duration = ffprobe_duration(out_mp3)
    if duration <= 0:
        raise RuntimeError(f"Could not read synthesized audio duration for {out_mp3}.")
    if not words:
        words = proportional_word_timings(cleaned, duration)
    return {"path": str(out_mp3), "durationSec": round(duration, 3), "words": words, "engine": engine}


def synthesize_voice_preview(text, *, voice_id="kokoro:af_heart", language="en", rate="+5%", out_mp3=None):
    """Generate a quick playable MP3 audio preview (returns base64 data URL + engine info) for Explainer Studio."""
    sample = " ".join(str(text or "").split())[:260]
    if not sample:
        sample = "Here is how your explainer narration sounds in 2PixelHack Studio."
    voice_spec = resolve_voice(voice_id, language)
    out_path = Path(out_mp3) if out_mp3 else (Path("/tmp") / f"2pixelhack-preview-{os.getpid()}.mp3")
    res = synthesize_scene(sample, voice_spec, rate, out_path, use_whisper=False)
    audio_b64 = base64.b64encode(out_path.read_bytes()).decode("ascii")
    if out_mp3 is None:
        out_path.unlink(missing_ok=True)
    return {
        "engine": res["engine"],
        "voiceId": voice_spec["id"],
        "durationSec": res["durationSec"],
        "audioDataUrl": f"data:audio/mpeg;base64,{audio_b64}",
    }


VOICE_PREP = "highpass=f=75,acompressor=threshold=-18dB:ratio=2.4:attack=8:release=90"
VOICE_CHAIN = f"{VOICE_PREP},loudnorm=I=-14:TP=-1.0:LRA=11"


def mix_voiceover(voice_wav, effects_wav, out_mp3, *, effects_gain=0.88):
    """Mix voice and effects, then master the combined stereo output to -14 LUFS / -1.0 dBTP."""
    effects = effects_wav and Path(effects_wav).is_file()
    if effects:
        chain = (
            f"[0:a]{VOICE_PREP},loudnorm=I=-15:TP=-1.5:LRA=11[v];"
            f"[1:a]volume={effects_gain}[s];"
            f"[v][s]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-14:TP=-1.0:LRA=11[a]"
        )
    else:
        chain = f"[0:a]{VOICE_CHAIN}[a]"
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-i", str(voice_wav), *(["-i", str(effects_wav)] if effects else []),
         "-filter_complex", chain, "-map", "[a]", "-ar", "44100", "-ac", "2", "-b:a", "192k", str(out_mp3)],
        capture_output=True, text=True, check=True,
    )


def synthesize_storyboard_audio(scenes, out_dir, *, voice_id="kokoro:af_heart", language="en", speech_rate="+5%",
                                music_path="", sound_design="studio", max_duration_sec=0.0,
                                force_offline=False, on_progress=None, skip_sfx_bed=False):
    """Synthesize every scene's narration, align exact Whisper word timings, mix studio SFX, and master to -14 LUFS."""
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    parts_dir = out_dir / "voice_parts"
    parts_dir.mkdir(parents=True, exist_ok=True)
    voice_spec = resolve_voice(voice_id, language)
    vs_online = False if force_offline else voicestudio_status()["running"]

    timed_scenes = []
    global_words = []
    concat_entries = []
    cursor = 0.0
    engines_used = set()
    recorded = []
    narrations = [" ".join(str(scene.get("narration") or "").split()) for scene in scenes]
    if voice_spec.get("engine") == "caramel" and not force_offline and all(narrations):
        try:
            recorded = _caramel_scenes(narrations, voice_spec, [parts_dir / f"scene_{i + 1:02d}.mp3" for i in range(len(scenes))])
        except Exception:
            recorded = []  # the scene loop below falls back voice by voice

    for idx, scene in enumerate(scenes):
        if on_progress:
            on_progress(idx + 1, len(scenes), scene.get("id") or f"scene_{idx + 1:02d}")
        narration = " ".join(str(scene.get("narration") or "").split())
        scene_mp3 = parts_dir / f"scene_{idx + 1:02d}.mp3"
        scene_wav = parts_dir / f"scene_{idx + 1:02d}.wav"
        result = recorded[idx] if recorded else synthesize_scene(
            narration, voice_spec, speech_rate, scene_mp3,
            allow_offline_fallback=True, force_offline=force_offline, voicestudio_online=vs_online,
            use_whisper=not force_offline,
        )
        engines_used.add(result["engine"])

        subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-i", str(scene_mp3), "-ar", "44100", "-ac", "1", "-c:a", "pcm_s16le", str(scene_wav)],
            capture_output=True, text=True, check=True,
        )
        speech_dur = ffprobe_duration(scene_wav) or result["durationSec"]
        trailing_pause = FINAL_TAIL_PAUSE if idx == len(scenes) - 1 else INTER_SCENE_PAUSE
        # Visual Study beats can intentionally be punchy 3-4 word drops (e.g. Beat 10); avoid padding dead air to 2.4s.
        min_slot = 1.1 if scene.get("visualType") == "study" else MIN_SCENE_DURATION
        slot_dur = max(min_slot, round(speech_dur + trailing_pause, 3))
        pad_dur = max(0.05, round(slot_dur - speech_dur, 3))
        pad_wav = parts_dir / f"pad_{idx + 1:02d}.wav"
        _write_silence_wav(pad_wav, pad_dur)

        concat_entries.append(scene_wav)
        concat_entries.append(pad_wav)

        scene_words = []
        for entry in result["words"]:
            w_start = round(cursor + entry["start"], 3)
            w_end = round(min(cursor + slot_dur - 0.04, cursor + entry["end"]), 3)
            item = {"word": entry["word"], "start": w_start, "end": max(w_start + 0.04, w_end), "sceneIndex": idx}
            scene_words.append(item)
            global_words.append(item)

        timed_scenes.append({
            **scene,
            "startSec": round(cursor, 3),
            "endSec": round(cursor + slot_dur, 3),
            "durationSec": round(slot_dur, 3),
            "speechDurationSec": round(speech_dur, 3),
            "words": scene_words,
        })
        cursor = round(cursor + slot_dur, 3)

    concat_list = parts_dir / "concat.txt"
    concat_lines = [f"file '{str(p.resolve()).replace(chr(39), chr(39) + chr(92) + chr(39) + chr(39))}'" for p in concat_entries]
    concat_list.write_text("\n".join(concat_lines) + "\n", encoding="utf-8")

    raw_master = parts_dir / "master_raw.wav"
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", str(concat_list), "-c", "copy", str(raw_master)],
        capture_output=True, text=True, check=True,
    )

    tempo = 1.0
    if max_duration_sec and cursor > max_duration_sec:
        tempo = min(1.22, round((cursor / max_duration_sec) + 0.015, 3))
        paced_master = parts_dir / "master_paced.wav"
        subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-i", str(raw_master), "-af", f"atempo={tempo:.3f}", "-ar", "44100", "-ac", "1", "-c:a", "pcm_s16le", str(paced_master)],
            capture_output=True, text=True, check=True,
        )
        raw_master = paced_master
        scale = 1.0 / tempo
        for sc in timed_scenes:
            sc["startSec"] = round(sc["startSec"] * scale, 3)
            sc["endSec"] = round(sc["endSec"] * scale, 3)
            sc["durationSec"] = round(max(0.6, sc["endSec"] - sc["startSec"]), 3)
            sc["speechDurationSec"] = round(sc["speechDurationSec"] * scale, 3)
            for w in sc["words"]:
                w["start"] = round(w["start"] * scale, 3)
                w["end"] = round(max(w["start"] + 0.04, w["end"] * scale), 3)
        cursor = timed_scenes[-1]["endSec"] if timed_scenes else round(cursor * scale, 3)

    master_mp3 = out_dir / "voiceover.mp3"

    sfx_wav = None
    if not skip_sfx_bed and sound_design in ("studio", "sfx-only") and not (music_path and Path(music_path).is_file()):
        sfx_wav = explainer_sfx.build_sound_design_track(
            timed_scenes, cursor, parts_dir / "sfx_bed.wav", mode=sound_design
        )

    if music_path and Path(music_path).is_file():
        total_dur = max(1.0, cursor)
        fade_out_start = max(0.0, total_dur - 1.8)
        subprocess.run(
            [
                "ffmpeg", "-y", "-v", "error",
                "-i", str(raw_master),
                "-stream_loop", "-1", "-i", str(music_path),
                "-filter_complex",
                f"[0:a]{VOICE_CHAIN}[v];"
                f"[1:a]atrim=0:{total_dur:.3f},volume=0.14,afade=t=in:st=0:d=1.2,afade=t=out:st={fade_out_start:.3f}:d=1.8[m];"
                f"[v][m]amix=inputs=2:duration=first:normalize=0[a]",
                "-map", "[a]", "-ar", "44100", "-ac", "2", "-b:a", "192k", str(master_mp3),
            ],
            capture_output=True, text=True, check=True,
        )
    else:
        mix_voiceover(raw_master, sfx_wav, master_mp3)

    master_dur = ffprobe_duration(master_mp3) or cursor
    total_duration = round(max(cursor, master_dur), 3)
    if timed_scenes and total_duration > timed_scenes[-1]["endSec"]:
        delta = round(total_duration - timed_scenes[-1]["endSec"], 3)
        timed_scenes[-1]["durationSec"] = round(timed_scenes[-1]["durationSec"] + delta, 3)
        timed_scenes[-1]["endSec"] = total_duration

    timing_payload = {
        "voiceId": voice_spec["id"],
        "language": "hi" if language == "hi" else "en",
        "speechRate": speech_rate,
        "edgeVoice": voice_spec.get("edgeVoice", ""),
        "engines": sorted(engines_used),
        "soundDesign": sound_design,
        "tempoApplied": tempo,
        "audioFile": str(master_mp3),
        "totalDurationSec": total_duration,
        "scenes": timed_scenes,
        "words": global_words,
    }
    (out_dir / "voiceover_timing.json").write_text(json.dumps(timing_payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return timing_payload
