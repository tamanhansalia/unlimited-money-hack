"""Neural voiceover synthesis, word-level timing extraction, and broadcast loudness mastering."""

import asyncio
import json
import math
import os
import re
import shutil
import subprocess
import sys
import wave
from pathlib import Path

PRESETS = json.loads(Path(__file__).with_name("explainer-presets.json").read_text(encoding="utf-8"))
VOICES_BY_ID = {voice["id"]: voice for voice in PRESETS["voices"]}
MIN_SCENE_DURATION = 2.6
INTER_SCENE_PAUSE = 0.24
FINAL_TAIL_PAUSE = 0.45


def resolve_voice(voice_id, language="en"):
    if voice_id in VOICES_BY_ID:
        return VOICES_BY_ID[voice_id]
    if language == "hi":
        return VOICES_BY_ID["hi-in-madhur"]
    return VOICES_BY_ID["en-us-andrew"]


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
    """Fallback word timestamps distributed proportionally by character weight."""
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


def _offline_say_scene(text, say_voice, out_mp3):
    """Offline fallback on macOS using `say` + FFmpeg, or silent paced audio when no TTS binary exists."""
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

    # Last-resort deterministic paced silent WAV -> MP3 (useful in air-gapped CI/tests).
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


def synthesize_scene(text, voice_spec, rate, out_mp3, *, allow_offline_fallback=True, force_offline=False):
    cleaned = " ".join(str(text or "").split())
    if not cleaned:
        cleaned = " "
    words = []
    engine = "edge-tts"
    if not force_offline:
        try:
            words = asyncio.run(_edge_tts_scene(cleaned, voice_spec["edgeVoice"], rate, out_mp3))
        except Exception as err:
            if not allow_offline_fallback:
                raise RuntimeError(f"Voiceover synthesis failed: {err}") from err
            engine = "offline-fallback"
            words = _offline_say_scene(cleaned, voice_spec.get("sayVoice", ""), out_mp3)
    else:
        engine = "offline-fallback"
        words = _offline_say_scene(cleaned, voice_spec.get("sayVoice", ""), out_mp3)

    duration = ffprobe_duration(out_mp3)
    if duration <= 0:
        raise RuntimeError(f"Could not read synthesized audio duration for {out_mp3}.")
    if not words:
        words = proportional_word_timings(cleaned, duration)
    return {"path": str(out_mp3), "durationSec": round(duration, 3), "words": words, "engine": engine}


def synthesize_storyboard_audio(scenes, out_dir, *, voice_id="en-us-andrew", language="en", speech_rate="+2%",
                                music_path="", force_offline=False, on_progress=None):
    """Synthesize every scene's narration, align exact timelines, and master a -14 LUFS voiceover track."""
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    parts_dir = out_dir / "voice_parts"
    parts_dir.mkdir(parents=True, exist_ok=True)
    voice_spec = resolve_voice(voice_id, language)

    timed_scenes = []
    global_words = []
    concat_entries = []
    cursor = 0.0
    engines_used = set()

    for idx, scene in enumerate(scenes):
        if on_progress:
            on_progress(idx + 1, len(scenes), scene.get("id") or f"scene_{idx + 1:02d}")
        narration = " ".join(str(scene.get("narration") or "").split())
        scene_mp3 = parts_dir / f"scene_{idx + 1:02d}.mp3"
        scene_wav = parts_dir / f"scene_{idx + 1:02d}.wav"
        result = synthesize_scene(
            narration, voice_spec, speech_rate, scene_mp3,
            allow_offline_fallback=True, force_offline=force_offline,
        )
        engines_used.add(result["engine"])

        # Decode scene MP3 into uniform 44.1kHz mono PCM WAV for sample-accurate concatenation.
        subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-i", str(scene_mp3), "-ar", "44100", "-ac", "1", "-c:a", "pcm_s16le", str(scene_wav)],
            capture_output=True, text=True, check=True,
        )
        speech_dur = ffprobe_duration(scene_wav) or result["durationSec"]
        trailing_pause = FINAL_TAIL_PAUSE if idx == len(scenes) - 1 else INTER_SCENE_PAUSE
        slot_dur = max(MIN_SCENE_DURATION, round(speech_dur + trailing_pause, 3))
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

    master_mp3 = out_dir / "voiceover.mp3"
    # Broadcast social loudness normalization (-14 LUFS, -1.0 dBTP true peak) + light high-pass cleanup.
    filter_chain = "highpass=f=70,loudnorm=I=-14:TP=-1.0:LRA=11"
    if music_path and Path(music_path).is_file():
        total_dur = max(1.0, cursor)
        fade_out_start = max(0.0, total_dur - 1.8)
        subprocess.run(
            [
                "ffmpeg", "-y", "-v", "error",
                "-i", str(raw_master),
                "-stream_loop", "-1", "-i", str(music_path),
                "-filter_complex",
                f"[0:a]{filter_chain}[v];"
                f"[1:a]atrim=0:{total_dur:.3f},volume=0.14,afade=t=in:st=0:d=1.2,afade=t=out:st={fade_out_start:.3f}:d=1.8[m];"
                f"[v][m]amix=inputs=2:duration=first:normalize=0[a]",
                "-map", "[a]", "-ar", "44100", "-ac", "2", "-b:a", "192k", str(master_mp3),
            ],
            capture_output=True, text=True, check=True,
        )
    else:
        subprocess.run(
            [
                "ffmpeg", "-y", "-v", "error", "-i", str(raw_master),
                "-af", filter_chain, "-ar", "44100", "-ac", "2", "-b:a", "192k", str(master_mp3),
            ],
            capture_output=True, text=True, check=True,
        )

    master_dur = ffprobe_duration(master_mp3) or cursor
    # Keep total duration aligned cleanly to actual encoded MP3 length.
    total_duration = round(max(cursor, master_dur), 3)
    if timed_scenes and total_duration > timed_scenes[-1]["endSec"]:
        delta = round(total_duration - timed_scenes[-1]["endSec"], 3)
        timed_scenes[-1]["durationSec"] = round(timed_scenes[-1]["durationSec"] + delta, 3)
        timed_scenes[-1]["endSec"] = total_duration

    timing_payload = {
        "voiceId": voice_spec["id"],
        "edgeVoice": voice_spec["edgeVoice"],
        "engines": sorted(engines_used),
        "audioFile": str(master_mp3),
        "totalDurationSec": total_duration,
        "scenes": timed_scenes,
        "words": global_words,
    }
    (out_dir / "voiceover_timing.json").write_text(json.dumps(timing_payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return timing_payload
