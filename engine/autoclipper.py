"""Render captioned vertical clips from a YouTube URL or a local video into the studio library."""

import argparse
import base64
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

from clip_ai import (AUTO_CLIPS, LENGTHS, MAX_CLIPS, PROVIDERS, assert_source_can_fit, available_clis, chat,
                     cli_path, command_for, highlights, test_cli, write_captions, write_clip, write_seo)
from finder import is_protected_source, reuse_license, seo_search_examples
from playbook import prune_unsupported_tags, sanitize_first_comment
from generation_options import (FPS, MAX_BOTTOM_CROP, OVERLAY_HOLD_RATIO, auto_clips, content_options, manual_intervals,
                                parse_options, trend_options, resolve_layout, spoken_groups, video_filter)
from subtitle_render import write_caption_filter


DEFAULT_OUTPUT = Path(__file__).resolve().parent / "output"
SOURCE_CACHE_TTL_SECONDS = 48 * 3600
SOURCE_CACHE_MAX_ENTRIES = 6


def _prune_source_cache(cache_root):
    if not cache_root or not cache_root.is_dir():
        return
    now = time.time()
    entries = []
    for item in cache_root.iterdir():
        if not item.is_dir() or item.name.startswith("."):
            continue
        try:
            mtime = item.stat().st_mtime
        except OSError:
            continue
        if now - mtime > SOURCE_CACHE_TTL_SECONDS:
            shutil.rmtree(item, ignore_errors=True)
        else:
            entries.append((mtime, item))
    entries.sort(key=lambda pair: pair[0], reverse=True)
    for _, stale in entries[SOURCE_CACHE_MAX_ENTRIES:]:
        shutil.rmtree(stale, ignore_errors=True)


def _read_cached_source(cache_root, video_id, workdir, *, creative_commons, skip_protected):
    if not cache_root:
        return None
    entry_dir = cache_root / video_id
    meta_file = entry_dir / "info.json"
    if not meta_file.is_file():
        return None
    try:
        if time.time() - meta_file.stat().st_mtime > SOURCE_CACHE_TTL_SECONDS:
            shutil.rmtree(entry_dir, ignore_errors=True)
            return None
        info = json.loads(meta_file.read_text(encoding="utf-8"))
        media_name = info.get("mediaFile") or ""
        cached_media = entry_dir / media_name
        if not media_name or not cached_media.is_file():
            return None
        if creative_commons and not info.get("license"):
            return None
        if skip_protected and is_protected_source(info.get("title") or "", info.get("creator") or ""):
            return None
        dest = workdir / f"source{cached_media.suffix or '.mkv'}"
        try:
            os.link(cached_media, dest)
        except OSError:
            shutil.copy2(cached_media, dest)
        os.utime(entry_dir, None)
        return {**info, "path": dest}
    except (OSError, ValueError, TypeError):
        return None


def _encode_word_times(word_times):
    if not isinstance(word_times, dict):
        return []
    encoded = []
    for key, words in word_times.items():
        if isinstance(key, (list, tuple)) and len(key) == 2 and isinstance(words, (list, tuple)):
            encoded.append([key[0], key[1], [list(w) for w in words if isinstance(w, (list, tuple))]])
    return encoded


def _decode_word_times(raw):
    decoded = {}
    if not isinstance(raw, list):
        return decoded
    for item in raw:
        if isinstance(item, (list, tuple)) and len(item) == 3 and isinstance(item[2], list):
            decoded[(item[0], item[1])] = [tuple(w) for w in item[2] if isinstance(w, (list, tuple))]
    return decoded


def _write_cached_source(cache_root, video_id, info):
    if not cache_root or not video_id:
        return
    try:
        cache_root.mkdir(parents=True, exist_ok=True)
        _prune_source_cache(cache_root)
        entry_dir = cache_root / video_id
        entry_dir.mkdir(parents=True, exist_ok=True)
        media_path = Path(info["path"])
        media_name = f"source{media_path.suffix or '.mkv'}"
        cached_media = entry_dir / media_name
        if not cached_media.is_file():
            tmp_media = entry_dir / f".{media_name}.{uuid4().hex}.tmp"
            try:
                os.link(media_path, tmp_media)
            except OSError:
                shutil.copy2(media_path, tmp_media)
            os.replace(tmp_media, cached_media)
        payload = {
            "mediaFile": media_name,
            "title": info.get("title") or "",
            "creator": info.get("creator") or "",
            "url": info.get("url") or "",
            "license": info.get("license") or "",
            "sourceTranscript": [list(r) for r in (info.get("sourceTranscript") or [])],
            "sourceWordTimes": _encode_word_times(info.get("sourceWordTimes")),
        }
        tmp_meta = entry_dir / f".info.{uuid4().hex}.tmp"
        tmp_meta.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp_meta, entry_dir / "info.json")
    except OSError:
        pass


def _transcript_cache_path(cache_root, video_id, language, fast):
    if not cache_root or not video_id:
        return None
    safe_lang = re.sub(r"[^a-z0-9_-]", "", str(language or "auto").lower()) or "auto"
    mode_tag = "fast" if fast else "full"
    return cache_root / video_id / f"transcript_{safe_lang}_{mode_tag}.json"


def run_tool(args, cwd=None):
    try:
        result = subprocess.run(
            args, cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace"
        )
    except FileNotFoundError as error:
        raise RuntimeError(f"{args[0]} is required. Install FFmpeg and add it to PATH.") from error
    if result.returncode:
        raise RuntimeError(result.stderr.strip() or f"{args[0]} exited with code {result.returncode}.")
    return result.stdout


def probe(path):
    info = json.loads(run_tool([
        "ffprobe", "-v", "error", "-show_entries",
        "format=duration:format_tags=title,artist,author:stream=codec_type,width,height,duration"
        ":stream_disposition=attached_pic:stream_side_data=rotation",
        "-of", "json", str(path),
    ]))
    streams = info.get("streams", [])
    video = next((stream for stream in streams if stream.get("codec_type") == "video"
                  and not stream.get("disposition", {}).get("attached_pic")), None)
    if video is None:
        raise ValueError("This file has no video track.")
    if not any(stream.get("codec_type") == "audio" for stream in streams):
        raise ValueError("This video has no audio track to transcribe.")
    duration = float(info.get("format", {}).get("duration") or 0)
    if not math.isfinite(duration) or duration <= 0:
        raise ValueError("Could not read the video duration.")
    width, height = video.get("width", 0), video.get("height", 0)
    rotation = next((data["rotation"] for data in video.get("side_data_list", []) if "rotation" in data), 0)
    if abs(rotation) % 180 == 90:
        width, height = height, width
    tags = info["format"].get("tags", {})
    return {
        "duration": duration, "video_duration": float(video["duration"]) if video.get("duration") not in (None, "N/A") else duration,
        "width": width, "height": height, "tags": {key.lower(): value for key, value in tags.items()},
    }


def youtube_id(source):
    url = urlparse(source)
    if url.scheme.lower() not in ("http", "https"):
        return ""
    host = (url.hostname or "").lower()
    parts = url.path.strip("/").split("/")
    video_id = ""
    if host == "youtu.be" and len(parts) == 1:
        video_id = parts[0]
    elif host in ("youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"):
        if parts == ["watch"]:
            video_id = parse_qs(url.query).get("v", [""])[0]
        elif len(parts) == 2 and parts[0] in ("shorts", "embed", "live"):
            video_id = parts[1]
    if not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
        raise ValueError("Choose a link to a single YouTube video or a local video file.")
    return video_id


def active_stream(info):
    return info.get("is_live") or info.get("live_status") in ("is_live", "is_upcoming")


def timed_caption_rows(data, duration, word_times=None):
    """Read a json3 caption track. Speech recognition tracks time every word, which fills `word_times`."""
    rows = []
    for event in data.get("events", []):
        stamp, span = event.get("tStartMs"), event.get("dDurationMs")
        if type(stamp) not in (int, float) or type(span) not in (int, float):
            continue
        start, end = max(0, stamp / 1000), min(duration, (stamp + span) / 1000)
        words, timed = [], True
        for item in event.get("segs") or []:
            tokens = re.sub(r"\[[^\]]*\]", "", item.get("utf8", "")).split()
            offset = item.get("tOffsetMs", 0)
            if tokens:
                timed = timed and len(tokens) == 1 and type(offset) in (int, float) and offset >= 0
                words.extend((start + offset / 1000, token) for token in tokens)
        if words and start < end:
            rows.append((start, end, words, timed))
    # YouTube's roll-up captions keep the old line onscreen after the next cue starts.
    # The portrait export has one caption area, so let the newest line replace the old one.
    rows.sort(key=lambda row: row[:2])
    transcript = []
    for index, (start, end, words, timed) in enumerate(rows):
        if index + 1 < len(rows):
            end = min(end, rows[index + 1][0])
        if start >= end:
            continue
        text = " ".join(token for _, token in words)
        starts = [min(max(start, at), end) for at, _ in words]
        if not timed or starts != sorted(starts):
            transcript.append((start, end, text))
            continue
        # The track only gives each word's start. A row ends with its last word, not at the next row,
        # so a pause after it shows no caption.
        steps = [b - a for a, b in zip(starts, starts[1:]) if b > a]
        last = min(end, starts[-1] + min(1, max(.3, sum(steps) / len(steps) if steps else .6)))
        spoken = [(a, b, token) for a, b, (_, token) in zip(starts, starts[1:] + [last], words)]
        start, end = starts[0], last
        if start < end:
            transcript.append((start, end, text))
            if word_times is not None:
                word_times[(start, end)] = spoken
    return transcript


def youtube_transcript(downloader, info, language):
    from yt_dlp.networking.exceptions import RequestError

    captions = info.get("subtitles") or {}
    automatic = info.get("automatic_captions") or {}
    tracks = captions.get(language) or automatic.get(f"{language}-orig") or []
    track = next((item for item in tracks if item.get("ext") == "json3"), None)
    if not track or not info.get("duration"):
        return [], {}
    url = urlparse(track.get("url") or "")
    if url.scheme != "https" or url.netloc != "www.youtube.com" or url.path != "/api/timedtext":
        return [], {}
    words = {}
    try:
        with downloader.urlopen(url.geturl()) as response:
            rows = timed_caption_rows(json.loads(response.read(2 * 1024 * 1024)), info["duration"], words)
    except (OSError, RequestError, ValueError, TypeError, AttributeError):
        return [], {}
    return (rows, words) if len(rows) >= 4 and rows[-1][1] >= info["duration"] / 2 else ([], {})


def youtube_source(video_id, workdir=None, preview=False, *, creative_commons=False, skip_protected=False, caption_language=None):
    from yt_dlp import YoutubeDL
    from yt_dlp.utils import DownloadError

    source = f"https://www.youtube.com/watch?v={video_id}"
    max_preview_bytes = 32 * 1024 * 1024

    def limit_preview(progress):
        if (progress.get("downloaded_bytes") or 0) > max_preview_bytes:
            raise DownloadError("The preview exceeds the download limit.")

    last_update = 0

    def download_progress(progress):
        nonlocal last_update
        current = time.monotonic()
        total = progress.get("total_bytes") or progress.get("total_bytes_estimate")
        downloaded = progress.get("downloaded_bytes")
        if progress["status"] == "downloading" and total and downloaded and current - last_update >= 5:
            percent = min(100, int(100 * downloaded / total))
            print(f"Download progress: {percent}%", flush=True)
            last_update = current

    options = {
        "format": "bv[height<=360]/b[height<=360]" if preview else
                  "bv[height<=1080]+ba/b[height<=1080]/b",
        "quiet": True, "noprogress": True, "noplaylist": True,
        "socket_timeout": 10, "extractor_retries": 1,
        "js_runtimes": {"deno": {}, "node": {}},
    }
    if preview:
        options.update({"max_filesize": max_preview_bytes, "progress_hooks": [limit_preview]})
    if workdir is None:
        options["ignore_no_formats_error"] = True
    if workdir is not None:
        def filter_source(info, *, incomplete):
            if active_stream(info):
                return "Live streams can be processed after the stream ends."
            if creative_commons and not incomplete and not reuse_license(info):
                return "This recording has no confirmed Creative Commons Attribution license."
            if skip_protected and not incomplete:
                reason = is_protected_source(
                    info.get("title") or "",
                    info.get("channel") or info.get("uploader") or "",
                    description=info.get("description") or "",
                    tags=info.get("tags") or [],
                )
                if reason:
                    return f"Skipped protected OTT/studio video (“{reason}”) to avoid a YouTube Content ID block."
            return None

        options.update({
            "outtmpl": str(workdir / "source.%(ext)s"), "merge_output_format": "mkv",
            "progress_hooks": [download_progress],
            "match_filter": filter_source,
        })
    try:
        with YoutubeDL(options) as downloader:
            info = downloader.extract_info(source, download=workdir is not None)
            if info and caption_language:
                info["studioTranscript"], info["studioWordTimes"] = youtube_transcript(downloader, info, caption_language)
    except DownloadError as error:
        raise RuntimeError(str(error)) from error
    if not info or info.get("_type") == "playlist":
        raise ValueError("Choose one recorded YouTube video.")
    return source, info


def local_source(source):
    path = Path(source).expanduser().resolve()
    if not path.is_file():
        raise ValueError("The selected video file could not be found.")
    return path


def inspect_source(source, preview_at=None):
    video_id = youtube_id(source)
    if video_id:
        _, info = youtube_source(video_id)
        width, height = info.get("width"), info.get("height")
        formats = info.get("requested_formats") or []
        if (not width or not height) and formats:
            width, height = formats[0].get("width"), formats[0].get("height")
        metadata = {"title": info.get("title"), "duration": info.get("duration"), "width": width,
                    "height": height, "active": bool(active_stream(info))}
    else:
        location = local_source(source)
        info = probe(location)
        metadata = {key: info[key] for key in ("duration", "width", "height")}
        metadata["title"] = info["tags"].get("title") or location.name
    if preview_at is None or metadata.get("active"):
        return metadata
    if not math.isfinite(preview_at) or preview_at < 0 or preview_at >= (metadata["duration"] or 0):
        raise ValueError("Choose a preview time inside the video.")
    with TemporaryDirectory(prefix="2pixelhack-preview-") as temp:
        directory = Path(temp)
        image = directory / "frame.jpg"
        if video_id:
            _, info = youtube_source(video_id, directory, preview=True)
            files = list(directory.glob("source.*"))
            if len(files) != 1:
                raise ValueError("A preview frame is unavailable within the 32 MB download limit.")
            location = files[0]
        run_tool([
            "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error",
            "-ss", str(preview_at), "-i", str(location), "-map", "0:V:0", "-frames:v", "1",
            "-vf", "scale=720:720:force_original_aspect_ratio=decrease", "-q:v", "3", str(image),
        ])
        metadata["frame"] = "data:image/jpeg;base64," + base64.b64encode(image.read_bytes()).decode("ascii")
    return metadata


def load_source(source, workdir, *, creative_commons=False, skip_protected=False, caption_language=None, cache_dir=None):
    video_id = youtube_id(source)
    source_url = ""
    title = creator = ""
    license_url, transcript, word_times = "", [], {}
    if video_id:
        cached = _read_cached_source(cache_dir, video_id, workdir,
                                     creative_commons=creative_commons, skip_protected=skip_protected)
        if cached:
            print("Reusing cached YouTube video...", flush=True)
            source_url = cached.get("url") or f"https://www.youtube.com/watch?v={video_id}"
            title = cached.get("title") or ""
            creator = cached.get("creator") or ""
            license_url = cached.get("license") or ""
            transcript = [tuple(row) for row in (cached.get("sourceTranscript") or []) if isinstance(row, (list, tuple)) and len(row) == 3]
            word_times = _decode_word_times(cached.get("sourceWordTimes"))
            path = cached["path"]
            identity = {"key": f"yt:{video_id}", "kind": "youtube", "id": video_id, "file": ""}
        else:
            print("Downloading the YouTube video...", flush=True)
            source_url, info = youtube_source(video_id, workdir, creative_commons=creative_commons,
                                              skip_protected=skip_protected, caption_language=caption_language)
            license_url = reuse_license(info)
            if creative_commons and not license_url:
                raise ValueError("This recording has no confirmed Creative Commons Attribution license.")
            if skip_protected:
                reason = is_protected_source(
                    info.get("title") or "",
                    info.get("channel") or info.get("uploader") or "",
                    description=info.get("description") or "",
                    tags=info.get("tags") or [],
                )
                if reason:
                    raise ValueError(f"Skipped protected OTT/studio video (“{reason}”) to avoid a YouTube Content ID block.")
            transcript = info.get("studioTranscript", [])
            word_times = info.get("studioWordTimes", {})
            files = list(workdir.glob("source.*"))
            if len(files) != 1:
                raise ValueError("Choose one recorded YouTube video.")
            path = files[0]
            title = info.get("title") or ""
            creator = info.get("uploader") or info.get("channel") or ""
            identity = {"key": f"yt:{video_id}", "kind": "youtube", "id": video_id, "file": ""}
    else:
        path = local_source(source)
        digest = hashlib.sha1(str(path).lower().encode("utf-8")).hexdigest()[:12]
        identity = {"key": f"file:{digest}", "kind": "file", "id": "", "file": path.name}
    media = probe(path)
    tags = media.pop("tags")
    result = {
        **media, "path": path, "title": title or tags.get("title") or path.stem,
        "creator": creator or tags.get("artist") or tags.get("author") or "",
        "url": source_url, "source": identity, "license": license_url, "sourceTranscript": transcript,
        "sourceWordTimes": word_times,
    }
    if video_id and cache_dir:
        _write_cached_source(cache_dir, video_id, result)
    return result


def transcribe(source, language, intervals=None, workdir=None, *, word_times=None, fast=False):
    from faster_whisper import WhisperModel

    print("Transcribing speech on this computer...", flush=True)
    model = WhisperModel("small", device="cpu", compute_type="int8")
    transcript = []
    last_progress = 0
    ranges = intervals or [(0, source["duration"])]
    total = sum(end - start for start, end in ranges)
    elapsed = 0
    # Stand-up can trigger several slow decode passes through laughter and applause.
    # Autopilot uses one pass, keeping the multilingual model and word timestamps.
    decoder = {"beam_size": 1, "best_of": 1, "temperature": 0.0} if fast else {}
    for index, (start, end) in enumerate(ranges):
        media = source["path"]
        if intervals:
            media = workdir / f"speech-{index}.wav"
            run_tool(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-ss", str(start), "-i", str(source["path"]),
                      "-t", f"{end - start:.6f}", "-map", "0:a:0", "-ac", "1", "-ar", "16000", str(media)])
        segments, _ = model.transcribe(str(media), task="transcribe",
                                       language=None if language == "auto" else language,
                                       vad_filter=True, condition_on_previous_text=False,
                                       word_timestamps=word_times is not None, **decoder)
        for segment in segments:
            now = time.monotonic()
            if now - last_progress >= 5:
                percent = min(99, int(100 * (elapsed + min(end - start, segment.end)) / total))
                print(f"Transcription progress: {percent}%", flush=True)
                last_progress = now
            first, last = start + max(0, segment.start), min(end, start + segment.end)
            if segment.text.strip() and last > first:
                transcript.append((first, last, segment.text.strip()))
                if word_times is not None and segment.words:
                    word_times[(first, last)] = [(start + word.start, start + word.end, word.word)
                                                 for word in segment.words]
        elapsed += end - start
    if not transcript:
        raise ValueError("No speech was detected. Choose a video with spoken audio.")
    return transcript


def detect_framing(path, start, end):
    try:
        result = subprocess.run([
            sys.executable, str(Path(__file__).resolve().with_name("generation_options.py")),
            "--framing", str(path), str(start), str(end),
        ], capture_output=True, encoding="utf-8", timeout=60, check=True)
        data = json.loads(result.stdout)
        if isinstance(data, dict):
            return data.get("track"), float(data.get("letterbox") or 0.0), float(data.get("bottomCrop") or 0.0)
        return data, 0.0, 0.0
    except (OSError, subprocess.SubprocessError, ValueError, TypeError):
        return None, 0.0, 0.0


def detect_face_track(path, start, end):
    track, _, _ = detect_framing(path, start, end)
    return track


OVERLAY_ISSUE = ("The source video has text burned into the bottom of the frame (a watermark, name card or its own "
                 "subtitles) that shows under the captions. Use a different source or crop it before posting.")


def detect_bottom_overlay(video):
    """Share of sampled frames of a rendered clip with source text in the bottom band (0.0 if the check fails)."""
    try:
        result = subprocess.run([
            sys.executable, str(Path(__file__).resolve().with_name("generation_options.py")), "--overlay", str(video),
        ], capture_output=True, encoding="utf-8", timeout=60, check=True)
        return float(json.loads(result.stdout).get("ratio") or 0.0)
    except (OSError, subprocess.SubprocessError, ValueError, TypeError, AttributeError):
        return 0.0


def pacing_sections(media, group, interval, minimum, workdir):
    """Shorten confirmed interior silence without removing speech, laughter, or the pause around the cut."""
    start, end = interval
    frames = round((end - start) * FPS)
    budget = min(frames - math.ceil(minimum * FPS), frames // 10)
    gaps = [(a - start, b - start) for (_, a, _), (b, _, _) in zip(group, group[1:]) if b - a >= 0.8]
    if budget < 5 or not gaps:
        return []
    try:
        markers = run_tool([
            "ffmpeg", "-nostdin", "-v", "error", "-ss", str(start), "-t", str(end - start), "-i", str(media),
            "-vn", "-af", "silencedetect=noise=-34dB:d=0.7,ametadata=mode=print:file=-", "-f", "null", "-"
        ], cwd=workdir)
    except RuntimeError:
        return []
    candidates = []
    silence = None
    for kind, value in re.findall(r"lavfi\.silence_(start|end)=([\d.]+)", markers):
        if kind == "start":
            silence = float(value)
            continue
        if silence is None:
            continue
        for left, right in gaps:
            first = math.ceil((max(silence, left, 2.5) + 0.25) * FPS)
            last = math.floor((min(float(value), right) - 0.25) * FPS)
            if last - first >= 5:
                candidates.append((first, last))
        silence = None
    cuts = []
    for first, last in sorted(candidates, key=lambda cut: cut[0] - cut[1])[:2]:
        removed = min(last - first, budget, FPS)
        if removed < 5:
            break
        middle = (first + last - removed) // 2
        cuts.append((middle, middle + removed))
        budget -= removed
    if not cuts:
        return []
    sections, cursor = [], 0
    for first, last in sorted(cuts):
        sections.append((cursor / FPS, first / FPS))
        cursor = last
    return [*sections, (cursor / FPS, frames / FPS)]


def pacing_filter(graph, sections):
    count = len(sections)
    video = "".join(f"[pv{i}]" for i in range(count))
    audio = "".join(f"[pa{i}]" for i in range(count))
    filters = [f"{graph};[out]split={count}{video};[0:a:0]asplit={count}{audio}"]
    joined = ""
    for index, (start, end) in enumerate(sections):
        filters.extend([
            f"[pv{index}]trim=start={start}:end={end},setpts=PTS-STARTPTS[v{index}]",
            f"[pa{index}]atrim=start={start}:end={end},asetpts=PTS-STARTPTS[a{index}]",
        ])
        joined += f"[v{index}][a{index}]"
    filters.append(f"{joined}concat=n={count}:v=1:a=1[paced][cat_a];[cat_a]loudnorm=I=-14:TP=-1.5:LRA=11[audio]")
    return ";".join(filters)


def render(source, group, fields, clip_id, workdir, job_id, provider, seo_provider,
           interval, layout, position, regions, subtitles, *, word_times=None, show_hook=False, minimum_duration=None):
    start, end = interval
    target = end - start
    existing_layout = layout
    letterbox = 0.0
    bottom_crop = 0.0
    face_tracked = False
    if layout == "reframe":
        track, letterbox, bottom_crop = (
            detect_framing(source["path"], start, end) if source["width"] > source["height"] else (None, 0.0, 0.0)
        )
        layout = "fill"
        if track:
            face_tracked = True
            top_crop = letterbox if 0.04 <= letterbox <= 0.22 else 0.0
            bot_crop = max(top_crop, bottom_crop if 0.04 <= bottom_crop <= MAX_BOTTOM_CROP else 0.0)
            active_height = source["height"] * (1.0 - top_crop - bot_crop)
            crop_fraction = active_height * 9 / (source["width"] * 16)
            if crop_fraction < 0.99:
                position = [(time, max(0, min(1, (center - crop_fraction / 2) / (1 - crop_fraction)))) for time, center in track]
    caption_filter = write_caption_filter(workdir, group, interval, layout, subtitles,
                                          creator=source["creator"], word_times=word_times,
                                          hook=fields.get("hookText", "") if show_hook else "")
    overlay = f",{caption_filter}" if caption_filter else ""
    graph = video_filter(layout, position, regions, overlay, letterbox=letterbox, bottom_crop=bottom_crop)
    video_stream, audio_stream = "[out]", "[audio]"
    sections = pacing_sections(source["path"], group, interval, minimum_duration, workdir) if minimum_duration is not None else []
    if sections:
        graph = pacing_filter(graph, sections)
        video_stream, audio_stream = "[paced]", "[audio]"
        target = sum(end - start for start, end in sections)
    else:
        graph = f"{graph};[0:a:0]loudnorm=I=-14:TP=-1.5:LRA=11[audio]"

    video = workdir / f"{clip_id}.mp4"
    run_tool([
        "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-n",
        "-ss", f"{start:.6f}", "-i", str(source["path"]), "-t", f"{target:.6f}",
        "-filter_complex", graph, "-map", video_stream, "-map", audio_stream,
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "fast", "-crf", "20",
        "-c:a", "aac", "-ar", "48000", "-b:a", "160k", "-movflags", "+faststart", str(video),
    ], cwd=workdir)
    measured = probe(video)
    duration = measured["video_duration"]
    if abs(duration - target) > 0.002:
        raise ValueError(f"Exported video is {duration:g}s, but the selected interval requires {target:.2f}s.")
    # Our captions stay above the bottom band only in the full-frame layout; split puts them there on purpose.
    source_overlay = detect_bottom_overlay(video) if layout == "fill" else 0.0
    if source_overlay >= OVERLAY_HOLD_RATIO:
        packaging = dict(fields.get("packaging") or {})
        packaging["reviewIssues"] = [*(packaging.get("reviewIssues") or []), OVERLAY_ISSUE]
        fields = {**fields, "packaging": packaging}
    if source["url"]:
        if source.get("license"):
            attribution = (f'Original: {source["title"]} by {source["creator"]}\n'
                           f'Source: {source["url"]}\n'
                           f'Creative Commons Attribution 3.0: {source["license"]}\n'
                           'Changes: shortened and reframed vertically.')
            if subtitles != "off":
                attribution += "\nRoman Hinglish captions added."
        else:
            # For non-CC clips, credit the comedian cleanly without pasting a competing YouTube link.
            creator = (source.get("creator") or "").strip()
            attribution = f"Credit: {creator}" if creator else ""
        if attribution:
            fields = {**fields, "description": fields["description"] + "\n\n" + attribution}
    meta = {
        "id": clip_id, "video": video.name, **fields, "creator": source["creator"],
        "durationSec": duration, "duration": f"{duration:.1f}s",
        "fileSize": f"{video.stat().st_size / (1024 * 1024):.2f} MB", "status": "ready",
        "hook": group[0][2], "hookShown": bool(show_hook and fields.get("hookText")),
        "captionLanguage": "" if subtitles == "off" else "hi-Latn",
        "aiProvider": provider, "seoProvider": seo_provider,
        "subtitleStyle": subtitles, "layout": layout, "requestedLayout": existing_layout,
        "faceTracked": face_tracked, "letterboxCropped": round(letterbox, 4), "bottomCropped": round(bottom_crop, 4),
        "sourceOverlay": source_overlay,
        "pausesShortened": max(0, len(sections) - 1),
        "sourceTitle": source["title"], "sourceUrl": source["url"], "sourceLicense": source.get("license", ""),
        "sourceStartSec": start, "sourceEndSec": end,
        "sourceKey": source["source"]["key"], "sourceKind": source["source"]["kind"],
        "sourceId": source["source"]["id"], "sourceFile": source["source"]["file"],
        "createdAt": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        "jobId": job_id,
    }
    metadata = workdir / f"{clip_id}_meta.json"
    metadata.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    return video, metadata


def install_file(source, destination):
    # Windows rename and POSIX hard links atomically fail if the name already exists.
    if os.name == "nt":
        source.rename(destination)
    else:
        os.link(source, destination)


def generate(source, count, output_dir, provider, language, job_id=None, *, seo_provider=None, length="auto", options=None):
    options = {} if options is None else options
    mode, length, ranges, orientation, layout, subtitles, position, regions = parse_options(options, length)
    niche, show_hook = content_options(options)
    trend = trend_options(options)
    fast = options.get("fastProcessing") is True
    creative_commons = options.get("creativeCommons") is True
    skip_protected = fast or creative_commons or options.get("skipProtected") is True
    seo_provider = seo_provider or provider
    label = PROVIDERS[provider].label
    seo_label = PROVIDERS[seo_provider].label
    for selected in dict.fromkeys((provider, seo_provider)):
        if not command_for(selected):
            raise ValueError(f"{PROVIDERS[selected].label} was not found. Install it, sign in, then rescan.")
    output_dir = Path(output_dir).resolve()
    ready = output_dir / "clips" / "ready"
    ready.mkdir(parents=True, exist_ok=True)
    cache_dir = output_dir / ".cache"
    job_id = job_id or uuid4().hex
    with TemporaryDirectory(prefix=f".render-{job_id}-", dir=ready) as job_dir:
        workdir = Path(job_dir)
        info = load_source(source, workdir, creative_commons=creative_commons, skip_protected=skip_protected,
                           caption_language=language if fast and mode == "auto" and language != "auto" else None,
                           cache_dir=cache_dir)
        seo_source = {"spokenLanguage": {"hi": "Hindi or Hinglish", "en": "English"}.get(language, "Auto-detected")}
        if info["url"]:
            seo_source.update(title=info["title"], channel=info["creator"])
        recent_titles = options.get("recentTitles")
        recent_titles = [title[:100] for title in recent_titles[:10] if isinstance(title, str)] if fast and isinstance(recent_titles, list) else []
        recent_comments = options.get("recentComments")
        recent_comments = [comment[:180] for comment in recent_comments[:10] if isinstance(comment, str)] if fast and isinstance(recent_comments, list) else []
        seo_options = {"source": seo_source, "trend": trend, "autopilot": fast, "show_hook": show_hook,
                       "recent_titles": recent_titles, "recent_comments": recent_comments}
        print(f"Source loaded: {info['title']}", flush=True)
        intervals = None
        if mode == "auto":
            assert_source_can_fit(info["duration"], length)
        else:
            intervals = manual_intervals(ranges, info["duration"])
        # Word times let every subtitle style split long lines at the moment each word is spoken.
        word_times = {} if subtitles != "off" else None
        transcript = info["sourceTranscript"]
        if transcript:
            print(f"Using {len(transcript)} timed captions from the original upload.", flush=True)
            word_times = info["sourceWordTimes"]
        else:
            src_vid = info["source"].get("id") if mode == "auto" and info["source"].get("kind") == "youtube" else ""
            t_cache = _transcript_cache_path(cache_dir, src_vid, language, fast) if src_vid else None
            loaded_cache = False
            if t_cache and t_cache.is_file():
                try:
                    cached_t = json.loads(t_cache.read_text(encoding="utf-8"))
                    rows = [tuple(r) for r in (cached_t.get("transcript") or []) if isinstance(r, list) and len(r) == 3]
                    if rows:
                        transcript = rows
                        if word_times is not None:
                            word_times.update(_decode_word_times(cached_t.get("wordTimes")))
                        loaded_cache = True
                        print(f"Reusing cached transcript ({len(transcript)} lines).", flush=True)
                except (OSError, ValueError, TypeError):
                    loaded_cache = False
            if not loaded_cache:
                transcript = transcribe(info, language, intervals, workdir, word_times=word_times, fast=fast)
                if t_cache and transcript:
                    try:
                        t_cache.parent.mkdir(parents=True, exist_ok=True)
                        tmp_t = t_cache.parent / f".{t_cache.name}.{uuid4().hex}.tmp"
                        tmp_t.write_text(json.dumps({
                            "transcript": [list(r) for r in transcript],
                            "wordTimes": _encode_word_times(word_times),
                        }, ensure_ascii=False), encoding="utf-8")
                        os.replace(tmp_t, t_cache)
                    except OSError:
                        pass
        layout = resolve_layout(info, orientation, layout)
        if mode == "auto":
            print(f"Selecting highlights with {label}...", flush=True)
            groups = highlights(provider, transcript, count, length, niche, source_duration=info["duration"], fast=fast,
                                retention=options.get("retention", "") if fast else "",
                                progress=lambda part, total: print(f"Analyzing transcript window {part} of {total}", flush=True))
            cuts = list(auto_clips(groups, info["duration"], length, transcript=transcript))
            print(f"Found {len(cuts)} highlight(s).", flush=True)
        else:
            groups = spoken_groups(transcript, intervals)
            count = len(groups)
            cuts = list(zip(groups, intervals))
            print(f"Prepared {count} manual clip(s).", flush=True)
        if fast and cuts and info["url"]:
            print("Checking related YouTube search results for SEO...", flush=True)
            seo_options["search_examples"] = seo_search_examples(youtube_id(info["url"]), info["title"], info["creator"])
        outputs = []
        for number, (group, interval) in enumerate(cuts, 1):
            if subtitles == "off":
                print(f"Writing SEO for clip {number} with {seo_label}...", flush=True)
                translated, fields = group, write_seo(seo_provider, group, niche, **seo_options)
            elif seo_provider == provider:
                print(f"Writing subtitles and SEO for clip {number} with {label}...", flush=True)
                translated, fields = write_clip(provider, group, niche, **seo_options)
            else:
                print(f"Writing subtitles for clip {number} with {label}...", flush=True)
                translated = write_captions(provider, group)
                print(f"Writing SEO for clip {number} with {seo_label}...", flush=True)
                fields = write_seo(seo_provider, group, niche, translated=translated, **seo_options)
            speech_text = " ".join(text for _, _, text in translated)
            fields = sanitize_first_comment(fields, seo_source, speech_text, recent_comments)
            if fast:
                fields = prune_unsupported_tags(fields, seo_source, speech_text)
                recent_titles.insert(0, fields["title"])
                del recent_titles[10:]
                if fields.get("firstComment"):
                    recent_comments.insert(0, fields["firstComment"])
                    del recent_comments[10:]
            print(f"Rendering clip {number} of {len(cuts)}...", flush=True)
            outputs.append(render(info, translated, fields, f"clip_{job_id}_{number:02d}", workdir, job_id,
                                  provider, seo_provider, interval, layout, position, regions, subtitles,
                                  word_times=word_times, show_hook=show_hook,
                                  minimum_duration=length.minimum if fast else None))

        installed = []
        try:
            for video, metadata in outputs:
                # The studio discovers MP4 files. Install metadata first so a clip is always complete.
                for file in (metadata, video):
                    destination = ready / file.name
                    install_file(file, destination)
                    installed.append(destination)
        except OSError:
            for destination in reversed(installed):
                destination.unlink(missing_ok=True)
            raise
    if count == AUTO_CLIPS:
        print(f"Saved {len(outputs)} clips to {ready}.", flush=True)
    else:
        print(f"Saved {len(outputs)} of {count} requested clips to {ready}.", flush=True)


def clip_count(value):
    if value == AUTO_CLIPS:
        return value
    try:
        count = int(value)
        if 1 <= count <= MAX_CLIPS:
            return count
    except ValueError:
        pass
    raise argparse.ArgumentTypeError(f"choose 'auto' or a whole number from 1 to {MAX_CLIPS}")


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")
    os.environ["PATH"] = cli_path()
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--list-clis", action="store_true")
    mode.add_argument("--inspect-source", action="store_true", help=argparse.SUPPRESS)
    mode.add_argument("--find-videos", action="store_true",
                      help="rank channel uploads and search results by views over their channel median (JSON in --options)")
    mode.add_argument("--test-cli", metavar="PROVIDER", choices=PROVIDERS)
    mode.add_argument("--chat", metavar="PROVIDER", choices=PROVIDERS, help=argparse.SUPPRESS)
    mode.add_argument("--provider", choices=PROVIDERS, help="AI CLI for highlights and subtitles")
    parser.add_argument("--seo-provider", choices=PROVIDERS,
                        help="AI CLI for titles, descriptions, tags and X posts (defaults to --provider)")
    parser.add_argument("--source-language", choices=["hi", "en", "auto"], default="hi")
    parser.add_argument("source", nargs="?", help="YouTube video URL or local video file")
    parser.add_argument("--clips", "--num-clips", type=clip_count, default=5, metavar="auto|1-10",
                        help="automatically select strong highlights, or set a maximum clip count (default: 5)")
    parser.add_argument("--length", choices=list(LENGTHS), default="auto",
                        help="clip length: auto (15-55s), 10-13, 15-30, 30 (about 30s), 30-60, 60-120, or 120-300")
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT, help="Studio output root")
    parser.add_argument("--preview-at", type=float, help=argparse.SUPPRESS)
    parser.add_argument("--options", type=json.loads, default={}, help=argparse.SUPPRESS)
    parser.add_argument("--job-id", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.find_videos:
        from finder import find_videos
        try:
            print(json.dumps(find_videos(args.options, progress=lambda message:
                                         print(f"Finder progress: {message}", file=sys.stderr, flush=True)), ensure_ascii=False))
        except (OSError, ValueError, RuntimeError, ImportError) as error:
            parser.exit(1, f"{error}\n")
        sys.exit(0)
    if args.list_clis:
        print(json.dumps(available_clis()))
        sys.exit(0)
    if args.test_cli:
        try:
            test_cli(args.test_cli)
        except RuntimeError as error:
            parser.exit(1, f"{error}\n")
        sys.exit(0)
    if args.chat:
        try:
            print(json.dumps(chat(args.chat, json.load(sys.stdin)), ensure_ascii=False))
        except (ValueError, RuntimeError) as error:
            parser.exit(1, f"{error}\n")
        sys.exit(0)
    if args.inspect_source and args.source:
        try:
            print(json.dumps(inspect_source(args.source, args.preview_at)))
        except (OSError, ValueError, RuntimeError, ImportError) as error:
            parser.exit(1, f"{error}\n")
        sys.exit(0)
    if not args.source or not args.provider:
        parser.error("Provide a source and select an AI CLI with --provider.")
    if args.job_id is not None and not re.fullmatch(r"[a-f0-9]{32}", args.job_id):
        parser.error("Invalid generation job ID.")
    try:
        generate(args.source, args.clips, args.output_dir, args.provider, args.source_language, args.job_id,
                 seo_provider=args.seo_provider, length=args.length, options=args.options)
    except (OSError, ValueError, RuntimeError, ImportError) as error:
        parser.exit(1, f"Clip generation failed: {error}\n")
