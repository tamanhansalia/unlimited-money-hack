"""Validate generation options and resolve source intervals and FFmpeg layouts."""

import json
import math
import sys
from pathlib import Path
from statistics import median

from clip_ai import PRESETS, assert_source_can_fit, duration_range, length_spec, speech_bounds


FPS = 25
WIDTH, HEIGHT = 1080, 1920


def parse_options(options, length):
    if not isinstance(options, dict):
        raise ValueError("Invalid generation settings.")
    mode = options.get("mode", "auto")
    orientation = options.get("orientation", "auto")
    layout = options.get("layout", "fill")
    subtitles = options.get("subtitles", "classic")
    if mode not in ("auto", "manual") or orientation not in PRESETS["orientations"] or layout not in PRESETS["layouts"]:
        raise ValueError("Choose a clip mode, source orientation and layout.")
    if subtitles not in [style["id"] for style in PRESETS["subtitles"]]:
        raise ValueError("Choose a subtitle style.")
    length = length_spec(length)
    duration = options.get("duration")
    if mode == "auto" and duration is not None:
        if (not isinstance(duration, list) or len(duration) != 2
                or any(type(value) is not int for value in duration)
                or not 40 <= duration[0] <= duration[1] <= 300_000
                or math.ceil(duration[0] / 40) > math.floor(duration[1] / 40)):
            raise ValueError("Choose a duration range between 0.04 and 300 seconds that fits whole video frames.")
        length = duration_range(*(value / 1000 for value in duration))
    ranges = options.get("ranges", [])
    if mode == "manual":
        if (not isinstance(ranges, list) or not 1 <= len(ranges) <= 10
                or any(not isinstance(pair, list) or len(pair) != 2
                       or any(type(value) is not int for value in pair)
                       or not 0 <= pair[0] < pair[1] for pair in ranges)):
            raise ValueError("Enter 1 to 10 valid start and end times.")
        ranges = sorted(ranges)
        if any(first[1] > second[0] for first, second in zip(ranges, ranges[1:])):
            raise ValueError("Manual clip ranges must not overlap.")
    position = options.get("position", 0.5)
    if not unit_number(position):
        raise ValueError("Choose a crop position between 0 and 100 percent.")
    regions = options.get("regions")
    if layout == "split":
        if not isinstance(regions, list) or len(regions) != 2:
            raise ValueError("Choose camera and screen regions in the source frame.")
        for region in regions:
            if not isinstance(region, list) or len(region) != 4 or not all(map(unit_number, region)):
                raise ValueError("Choose camera and screen regions in the source frame.")
            x, y, w, h = region
            if min(w, h) < 0.02 or x + w > 1.000001 or y + h > 1.000001:
                raise ValueError("Each region needs at least 2% of the frame and must fit inside it.")
    return mode, length, ranges, orientation, layout, subtitles, position, regions


def content_options(options):
    """The niche the AI writes for and whether the on-screen hook is burned in. Both are optional."""
    niche = options.get("niche", "")
    hook = options.get("hook", False)
    if not isinstance(niche, str) or len(niche) > 80 or any(not character.isprintable() for character in niche):
        raise ValueError("Describe the niche in 80 characters or fewer.")
    if type(hook) is not bool:
        raise ValueError("Choose whether to show the on-screen hook.")
    return " ".join(niche.split()), hook


def trend_options(options):
    """yt-viral's shared formula among the niche's outliers, passed by Autopilot. Optional and advisory."""
    trend = options.get("trend")
    if trend is None:
        return None
    from skills import formula
    examples = trend.get("examples", []) if isinstance(trend, dict) else None
    if (not isinstance(trend, dict) or not isinstance(trend.get("formula"), str) or not formula(trend["formula"])
            or not isinstance(examples, list) or len(examples) > 3 or any(not isinstance(item, str) for item in examples)):
        raise ValueError("Invalid niche trend.")
    # The examples are other creators' titles. A hint must never fail a job, so unusable ones are dropped.
    cleaned = (" ".join("".join(char for char in item if char.isprintable() or char.isspace()).split()) for item in examples)
    return {"formula": trend["formula"], "examples": [item for item in cleaned if 1 <= len(item) <= 120]}


def unit_number(value):
    return type(value) in (int, float) and 0 <= value <= 1


def manual_intervals(ranges, duration):
    intervals = []
    for start, end in ranges:
        if end / 1000 > duration:
            raise ValueError("A manual clip ends after the source video.")
        first = math.ceil(start * FPS / 1000)
        last = math.floor(end * FPS / 1000)
        if last <= first:
            raise ValueError("Every manual clip must contain at least one full video frame.")
        intervals.append((first / FPS, last / FPS))
    return intervals


def auto_interval(speech, duration, length, earliest=0, latest=None):
    latest = duration if latest is None else min(duration, latest)
    start, end = speech[0][0], speech[-1][1]
    if earliest > start + 1e-8 or latest < end - 1e-8:
        return None
    minimum = max(1, math.ceil(max(length.minimum, end - start) * FPS - 1e-8))
    maximum = min(math.floor((latest - earliest) * FPS + 1e-8), math.floor(length.maximum * FPS + 1e-8))
    if minimum > maximum:
        return None
    padded = round((end - start + 0.55) * FPS)
    frame_count = min(maximum, max(minimum, padded))
    clip_duration = frame_count / FPS
    lead = min(0.25, max(0, (clip_duration - (end - start)) / 2))
    start = max(earliest, end - clip_duration, min(start - lead, latest - clip_duration))
    return start, start + clip_duration


def auto_clips(groups, duration, length, *, transcript=None):
    assert_source_can_fit(duration, length)
    positions = {segment: index for index, segment in enumerate(transcript or [])}
    start = 0
    for index, group in enumerate(groups):
        boundary = duration
        if index + 1 < len(groups):
            boundary = (group[-1][1] + groups[index + 1][0][0]) / 2
        earliest, latest = (speech_bounds(transcript, positions[group[0]], positions[group[-1]], duration)
                            if transcript is not None else (0, duration))
        interval = auto_interval(group, duration, length, max(start, earliest), min(boundary, latest))
        if interval:
            yield group, interval
            start = interval[1]


def spoken_groups(transcript, intervals):
    groups = []
    for start, end in intervals:
        group = [(max(start, a), min(end, b), text) for a, b, text in transcript if a < end and b > start]
        if not group:
            raise ValueError(f"No speech was detected in the manual clip from {start:g}s to {end:g}s.")
        groups.append(group)
    return groups


def resolve_layout(source, orientation, layout):
    if layout != "auto":
        return layout
    if orientation == "vertical" or (orientation == "auto" and source["height"] > source["width"]):
        return "fill"
    return "fit"


def _face_detectors(cv2):
    """Build tuned Haar face detectors (alt2 frontal, default frontal, left/right profile)."""
    haar_dir = Path(cv2.data.haarcascades)
    specs = [
        ("haarcascade_frontalface_alt2.xml", False, 5, 1.35),
        ("haarcascade_frontalface_default.xml", False, 6, 1.0),
        ("haarcascade_profileface.xml", False, 5, 1.05),
        ("haarcascade_profileface.xml", True, 5, 1.05),
    ]
    detectors = []
    for filename, flip, min_neighbors, weight in specs:
        cascade = cv2.CascadeClassifier(str(haar_dir / filename))
        if not cascade.empty():
            detectors.append((cascade, flip, min_neighbors, weight))
    return detectors


def _face_skin_and_luma(bgr, x, y, w, h):
    """Return (skin_ratio, luma_p85) inside the core 70% of a candidate face box to reject silhouettes/logos."""
    import cv2
    import numpy as np

    ix0 = max(0, x + int(w * 0.15))
    iy0 = max(0, y + int(h * 0.15))
    ix1 = min(bgr.shape[1], x + int(w * 0.85))
    iy1 = min(bgr.shape[0], y + int(h * 0.85))
    patch = bgr[iy0:iy1, ix0:ix1]
    if patch.size == 0:
        return 0.0, 0.0
    ycrcb = cv2.cvtColor(patch, cv2.COLOR_BGR2YCrCb)
    y_ch, cr_ch, cb_ch = ycrcb[:, :, 0], ycrcb[:, :, 1], ycrcb[:, :, 2]
    luma_p85 = float(np.percentile(y_ch, 85))
    skin = (y_ch >= 35) & (cr_ch >= 131) & (cr_ch <= 180) & (cb_ch >= 75) & (cb_ch <= 135)
    return float(np.mean(skin)), luma_p85


def _is_monochrome(bgr):
    import cv2
    import numpy as np

    small = cv2.resize(bgr, (48, 27))
    ycrcb = cv2.cvtColor(small, cv2.COLOR_BGR2YCrCb)
    chroma = np.abs(ycrcb[:, :, 1].astype(np.float32) - 128.0) + np.abs(ycrcb[:, :, 2].astype(np.float32) - 128.0)
    return float(np.percentile(chroma, 99)) < 6.0


def _detect_face_candidates(gray, detectors, bgr=None):
    """Detect stage-speaker face candidates, rejecting dark foreground audience heads and non-skin logos."""
    import numpy as np

    height, width = gray.shape[:2]
    check_skin = bgr is not None and not _is_monochrome(bgr)
    candidates = []
    for entry in detectors:
        if len(entry) == 4:
            detector, flip, min_neighbors, kind_weight = entry
        else:
            detector, flip = entry
            min_neighbors, kind_weight = 5, 1.0
        target = gray[:, ::-1] if flip else gray
        if hasattr(detector, "detectMultiScale3"):
            rects, _, weights = detector.detectMultiScale3(
                target, scaleFactor=1.1, minNeighbors=min_neighbors, minSize=(18, 18), outputRejectLevels=True
            )
            pairs = zip(rects, weights)
        else:
            rects = detector.detectMultiScale(target, scaleFactor=1.1, minNeighbors=min_neighbors, minSize=(18, 18))
            pairs = ((rect, 1.5) for rect in rects)
        for (x, y, w, h), raw_weight in pairs:
            if w / width < 0.035 or w / width > 0.45:
                continue
            rx = int(width - (x + w)) if flip else int(x)
            cx = float((rx + w / 2) / width)
            cy = float((y + h / 2) / height)
            by = float((y + h) / height)
            # Audience heads in stand-up/stage shots sit in the bottom third; keep real stage speaker faces.
            if cy < 0.04 or cy > 0.65:
                continue
            if bgr is not None:
                skin, luma_p85 = _face_skin_and_luma(bgr, rx, int(y), int(w), int(h))
                if luma_p85 < 48.0:
                    continue
                if check_skin and skin < 0.10:
                    continue
            else:
                patch = gray[max(0, int(y)):min(height, int(y + h)), max(0, rx):min(width, rx + int(w))]
                if patch.size == 0 or float(np.percentile(patch, 85)) < 48.0:
                    continue
                skin = 0.5
            stage_weight = 1.25 if 0.08 <= cy <= 0.48 else 0.85
            conf = max(0.2, min(4.0, float(raw_weight)))
            score = kind_weight * stage_weight * (0.4 + min(1.0, skin * 1.8)) * conf
            candidates.append({"cx": cx, "cy": cy, "by": by, "score": score})

    candidates.sort(key=lambda item: -item["score"])
    merged = []
    for cand in candidates:
        match = next(
            (item for item in merged if abs(cand["cx"] - item["cx"]) < 0.06 and abs(cand["cy"] - item["cy"]) < 0.08),
            None,
        )
        if match is not None:
            match["score"] += cand["score"] * 0.5
            continue
        merged.append(cand)
    merged.sort(key=lambda item: -item["score"])
    return merged


def _detect_primary_face(gray, detectors, bgr=None, prev_cx=None):
    """Return (center_x, bottom_y) normalized to 0..1 for the primary stage speaker face, or None."""
    candidates = _detect_face_candidates(gray, detectors, bgr=bgr)
    if not candidates:
        return None
    if prev_cx is not None and len(candidates) > 1:
        best = max(
            candidates,
            key=lambda item: item["score"] * (1.25 if abs(item["cx"] - prev_cx) <= 0.18 else 1.0),
        )
    else:
        best = candidates[0]
    return best["cx"], best["by"]


def _detect_primary_face_x(gray, detectors, bgr=None):
    """Return normalized horizontal center (0..1) of the primary stage speaker face, or None."""
    face = _detect_primary_face(gray, detectors, bgr=bgr)
    return face[0] if face is not None else None


def _rdp_track(points, epsilon):
    """Simplify a (t, cx) polyline by exact linear-interpolation error so walks and turns stay sharp."""
    if len(points) <= 2:
        return list(points)
    t0, x0 = points[0]
    t1, x1 = points[-1]
    span = t1 - t0
    best_idx = -1
    best_err = -1.0
    for idx in range(1, len(points) - 1):
        t, x = points[idx]
        expected = x0 + (x1 - x0) * ((t - t0) / span) if span > 1e-6 else x0
        err = abs(x - expected)
        if err > best_err:
            best_err = err
            best_idx = idx
    if best_err > epsilon and best_idx != -1:
        left = _rdp_track(points[:best_idx + 1], epsilon)
        right = _rdp_track(points[best_idx:], epsilon)
        return left[:-1] + right
    return [points[0], points[-1]]


def _clean_shot_samples(segment):
    """Remove isolated 1-frame spikes and damp micro-jitter inside a single continuous camera shot."""
    if len(segment) <= 1:
        return [(float(t), float(c)) for t, c in segment]

    cleaned = [segment[0]]
    for idx in range(1, len(segment) - 1):
        prev_c = cleaned[-1][1]
        cur_t, cur_c = segment[idx]
        next_c = segment[idx + 1][1]
        if abs(cur_c - prev_c) > 0.25 and abs(cur_c - next_c) > 0.25 and abs(prev_c - next_c) <= 0.16:
            continue
        cleaned.append((cur_t, cur_c))
    cleaned.append(segment[-1])
    if len(cleaned) == 1:
        return [(float(cleaned[0][0]), float(cleaned[0][1]))]

    xs = [center for _, center in cleaned]
    if max(xs) - min(xs) <= 0.04:
        stable = float(median(xs))
        return [(float(cleaned[0][0]), stable), (float(cleaned[-1][0]), stable)]

    smoothed = [(float(cleaned[0][0]), float(cleaned[0][1]))]
    for idx in range(1, len(cleaned) - 1):
        sec, cur = cleaned[idx]
        prev_c, next_c = cleaned[idx - 1][1], cleaned[idx + 1][1]
        if abs(cur - prev_c) <= 0.08 and abs(cur - next_c) <= 0.08:
            cur = 0.15 * prev_c + 0.70 * cur + 0.15 * next_c
        smoothed.append((float(sec), float(cur)))
    smoothed.append((float(cleaned[-1][0]), float(cleaned[-1][1])))
    return smoothed


def _smooth_face_track(samples, duration, cut_times=()):
    """Clean outliers, preserve hard camera-cut snaps, and simplify with RDP so walks never lag off-center."""
    if not samples:
        return None
    if len(samples) == 1:
        return [(0.0, float(samples[0][1])), (max(0.1, float(duration)), float(samples[0][1]))]

    cuts = sorted(float(c) for c in (cut_times or ()))
    segments = []
    seg_cuts = []
    current = [samples[0]]
    cut_ptr = 0
    for sample in samples[1:]:
        prev_t = current[-1][0]
        cur_t = sample[0]
        matched_cut = None
        while cut_ptr < len(cuts) and cuts[cut_ptr] <= prev_t:
            cut_ptr += 1
        while cut_ptr < len(cuts) and cuts[cut_ptr] <= cur_t:
            matched_cut = cuts[cut_ptr]
            cut_ptr += 1
        if matched_cut is not None:
            segments.append(current)
            seg_cuts.append(matched_cut)
            current = [sample]
        else:
            current.append(sample)
    segments.append(current)

    cleaned_segments = [_clean_shot_samples(seg) for seg in segments]

    def build(epsilon):
        out = []
        for idx, seg in enumerate(cleaned_segments):
            simplified = _rdp_track(seg, epsilon) if len(seg) > 2 else list(seg)
            if idx == 0:
                out.extend(simplified)
                continue
            cut_t = seg_cuts[idx - 1]
            prev_t, prev_x = out[-1]
            next_t, next_x = simplified[0]
            if abs(next_x - prev_x) >= 0.05 and next_t - prev_t > 0.08:
                # Hold the previous shot's framing up to the cut, then snap cleanly into the new camera angle.
                snap_end = min(next_t, max(prev_t + 0.06, cut_t))
                snap_hold = max(prev_t + 0.02, snap_end - 0.04)
                if snap_hold > prev_t + 1e-3:
                    out.append((round(snap_hold, 4), prev_x))
                if snap_end < next_t - 0.05 and snap_end > out[-1][0] + 1e-3:
                    out.append((round(snap_end, 4), next_x))
            out.extend(simplified)
        if out[0][0] > 0.05:
            out.insert(0, (0.0, out[0][1]))
        deduped = [out[0]]
        for t, x in out[1:]:
            if t > deduped[-1][0] + 1e-4:
                deduped.append((t, x))
        if len(deduped) == 1:
            deduped.append((max(0.1, float(duration)), deduped[0][1]))
        return deduped

    max_keys = 36
    result = build(0.015)
    for eps in (0.022, 0.032, 0.045, 0.065):
        if len(result) <= max_keys:
            break
        result = build(eps)
    if len(result) > max_keys:
        result = _rdp_track(result, 0.08)[:max_keys]
    return result


def _frame_scene_hist(bgr):
    """Compact normalized 16x16 Hue-Saturation histogram for detecting hard multi-cam cuts."""
    import cv2

    hsv = cv2.cvtColor(cv2.resize(bgr, (120, 68)), cv2.COLOR_BGR2HSV)
    hist = cv2.calcHist([hsv], [0, 1], None, [16, 16], [0, 180, 0, 256])
    cv2.normalize(hist, hist)
    return hist


SCENE_CUT_CORREL = 0.72


def _iter_framing_frames(video, start, duration, cv2):
    """Yield (relative_sec, bgr_image) pairs using fast sequential grab() (~0.5s) with seek fallback."""
    fps = float(video.get(cv2.CAP_PROP_FPS) or 0.0)
    use_sequential = 5.0 <= fps <= 120.0 and duration > 3.0
    yielded = 0
    if use_sequential:
        step_sec = max(0.5, duration / 120.0)
        stride = max(1, round(fps * step_sec))
        if start > 0.0:
            video.set(cv2.CAP_PROP_POS_MSEC, 1000.0 * start)
        ok, first_img = video.read()
        if ok and first_img is not None:
            pos_ms = float(video.get(cv2.CAP_PROP_POS_MSEC) or 0.0)
            pos_valid = start <= 0.0 or pos_ms > 0.0
            # Seeking lands on the preceding keyframe; advance cheaply with grab() until `start`.
            if pos_valid and start > 0.0 and pos_ms / 1000.0 < start - 0.04:
                max_skip = int(fps * 15)
                skipped = 0
                while skipped < max_skip:
                    if not video.grab():
                        ok = False
                        break
                    skipped += 1
                    pos_ms = float(video.get(cv2.CAP_PROP_POS_MSEC) or 0.0)
                    if pos_ms / 1000.0 >= start - 0.04:
                        ok, first_img = video.retrieve()
                        break
            if ok and first_img is not None:
                base_ms = pos_ms if pos_valid else 1000.0 * start
                rel_t = max(0.0, (pos_ms / 1000.0) - start) if pos_valid else 0.0
                if rel_t <= duration + 0.05:
                    yield rel_t, first_img
                    yielded += 1
                frame_offset = 0
                prev_pos_ms = pos_ms
                while True:
                    frame_offset += 1
                    est_t = frame_offset / fps
                    if est_t > duration + step_sec + 1.0:
                        break
                    if frame_offset % stride == 0:
                        ok, img = video.read()
                        if not ok or img is None:
                            break
                        cur_ms = float(video.get(cv2.CAP_PROP_POS_MSEC) or 0.0)
                        if pos_valid and cur_ms > prev_pos_ms + 1.0:
                            rel_t = max(0.0, (cur_ms - base_ms) / 1000.0) if start <= 0.0 else max(0.0, cur_ms / 1000.0 - start)
                            prev_pos_ms = cur_ms
                        else:
                            rel_t = est_t
                        if rel_t > duration + 0.05:
                            break
                        yield rel_t, img
                        yielded += 1
                    else:
                        if not video.grab():
                            break
    if yielded >= 2:
        return
    sample_count = max(10, min(36, int(round(duration / 1.0)) + 1))
    times = [duration * index / max(1, sample_count - 1) for index in range(sample_count)]
    for seconds in times:
        video.set(cv2.CAP_PROP_POS_MSEC, 1000.0 * (start + seconds))
        ok, image = video.read()
        if not ok or image is None:
            continue
        yield seconds, image


def _frame_letterbox_fraction(gray):
    """Detect symmetrical cinema black letterbox bars (including bars containing burned-in captions)."""
    import numpy as np

    h, w = gray.shape[:2]
    if h < 120 or w < 120:
        return 0.0
    max_bar = int(h * 0.20)
    min_bar = max(4, int(h * 0.05))
    sides = np.concatenate([gray[:, :w // 3], gray[:, 2 * w // 3:]], axis=1)
    top_bar = 0
    for y in range(max_bar):
        row = sides[y]
        if float(np.mean(row)) <= 3.0 and float(np.percentile(row, 98)) <= 10.0:
            top_bar = y + 1
        else:
            break
    if top_bar < min_bar:
        return 0.0
    # Require a crisp luminance step right below the top bar so dark stage backdrops are not misread.
    content_band = gray[top_bar:min(h, top_bar + max(6, int(h * 0.03)))]
    if content_band.size == 0 or float(np.mean(content_band)) < 8.0:
        return 0.0
    # Confirm the matching bottom band is predominantly pure black (allowing white burned-in subtitles inside it).
    bottom_band = gray[h - top_bar:h]
    black_ratio = float(np.mean(bottom_band <= 10))
    if black_ratio < 0.60:
        return 0.0
    return round(top_bar / h, 4)


def analyze_framing(path, start, end):
    """Track primary speaker horizontal position from t=0 onward, detect symmetrical letterbox bars,
    and measure bottom burned-in subtitles/watermarks so landscape sources can be cleanly bottom-cropped."""
    try:
        import cv2
    except ImportError:
        return {"track": None, "letterbox": 0.0, "bottomCrop": 0.0}
    detectors = _face_detectors(cv2)
    if not detectors:
        return {"track": None, "letterbox": 0.0, "bottomCrop": 0.0}

    video = cv2.VideoCapture(str(path))
    samples = []
    cut_times = []
    face_bottoms = []
    letterboxes = []
    overlay_tops = []
    checked_overlay = 0
    duration = max(0.0, end - start)
    lb_targets = [duration * f for f in (0.18, 0.50, 0.82)]
    lb_done = 0
    overlay_interval = max(0.25, duration / 10.0) if duration > 0 else 0.0
    next_overlay_t = 0.0
    prev_cx = None
    prev_hist = None
    try:
        for seconds, image in _iter_framing_frames(video, start, duration, cv2):
            height, width = image.shape[:2]
            resized = cv2.resize(image, (480, max(1, round(height * 480 / width))))
            gray = cv2.cvtColor(resized, cv2.COLOR_BGR2GRAY)
            hist = _frame_scene_hist(resized)
            if prev_hist is not None:
                correl = float(cv2.compareHist(prev_hist, hist, cv2.HISTCMP_CORREL))
                if correl < SCENE_CUT_CORREL:
                    cut_times.append(seconds)
                    prev_cx = None
            prev_hist = hist
            while lb_done < len(lb_targets) and seconds >= lb_targets[lb_done] - 0.05:
                letterboxes.append(_frame_letterbox_fraction(gray))
                lb_done += 1
            face = _detect_primary_face(gray, detectors, bgr=resized, prev_cx=prev_cx)
            cx = face[0] if face is not None else None
            if face is not None:
                samples.append((seconds, face[0]))
                face_bottoms.append(face[1])
                prev_cx = face[0]
            if checked_overlay < 10 and seconds >= next_overlay_t - 0.02:
                checked_overlay += 1
                next_overlay_t = seconds + overlay_interval
                top_frac = _source_bottom_text_top(image, cx if cx is not None else (prev_cx if prev_cx is not None else 0.5))
                if top_frac is not None:
                    overlay_tops.append(top_frac)
    finally:
        video.release()

    letterbox = min(letterboxes) if len(letterboxes) >= 2 and min(letterboxes) >= 0.05 else 0.0
    bottom_crop = 0.0
    if checked_overlay and len(overlay_tops) / checked_overlay >= OVERLAY_HOLD_RATIO:
        desired = round(1.0 - min(overlay_tops) + BOTTOM_CROP_MARGIN, 4)
        max_face_bottom = max(face_bottoms) if face_bottoms else 0.0
        if 0.04 <= desired <= MAX_BOTTOM_CROP and (1.0 - desired) >= max_face_bottom + 0.06:
            bottom_crop = desired
    track = _smooth_face_track(samples, duration, cut_times=cut_times)
    return {"track": track, "letterbox": letterbox, "bottomCrop": bottom_crop}


def face_track(path, start, end):
    """Sample the horizontal position of the primary stage face, including t=0 and side profiles."""
    return analyze_framing(path, start, end)["track"]


# Our captions sit above ~0.78 of the height in the standard layout, so text below this line came from the source.
OVERLAY_TOP, OVERLAY_BOTTOM = 0.82, 0.995
# Raw source frames have none of our captions yet, so scan slightly higher to catch 2-line source subtitles.
SOURCE_OVERLAY_TOP = 0.78
BOTTOM_CROP_MARGIN = 0.02
MAX_BOTTOM_CROP = 0.22
OVERLAY_SAMPLES = 10
# Share of sampled frames with source text in the bottom band before a clip is held for review.
# Calibrated on 24 rendered clips: watermark/burned-subtitle clips scored 0.8-1.0, clean clips 0.0-0.2.
OVERLAY_HOLD_RATIO = 0.4


def _bottom_text_lines(gray, *, top_fraction=OVERLAY_TOP):
    """Text lines in the bottom band of a 540px-wide grayscale frame: burned-in subtitles, watermarks, name cards.

    Overlay text is drawn as near-white glyphs with a near-black outline (or the reverse), so pixels where a very
    bright and a very dark pixel touch trace glyph edges while stage lighting, clothes and curtains rarely do."""
    import cv2
    import numpy as np

    height = gray.shape[0]
    band = gray[int(height * top_fraction):int(height * OVERLAY_BOTTOM)]
    band_height, band_width = band.shape[:2]
    if band_height < 8 or band_width < 120:
        return []
    kernel = np.ones((3, 3), np.uint8)
    bright = cv2.dilate((band >= 225).astype(np.uint8), kernel)
    dark = cv2.dilate((band <= 40).astype(np.uint8), kernel)
    edges = (bright & dark) * 255
    joined = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (31, 5)))
    count, _, stats, _ = cv2.connectedComponentsWithStats(joined)
    lines = []
    for x, y, width, line_height, _ in stats[1:count]:
        # A text line is wide, one glyph tall, and starts inside the band (not a garment crossing its top edge).
        if width < band_width * 0.25 or not (height * 0.012 <= line_height <= height * 0.16):
            continue
        if width / line_height < 2.2 or y == 0:
            continue
        box = edges[y:y + line_height, x:x + width] > 0
        middle = box[line_height // 4:line_height - line_height // 4]
        if not middle.size:
            continue
        density = float(np.mean(box))
        transitions = float(np.mean(np.sum(middle[:, 1:] != middle[:, :-1], axis=1))) / (width / 100)
        if density >= 0.06 and transitions >= 6:
            lines.append((int(x), int(y), int(width), int(line_height)))
    return lines


def _source_bottom_text_top(image, center_x=0.5):
    """Return the normalized top y (0..1) of burned-in bottom text inside the 9:16 crop window, or None."""
    import cv2

    height, width = image.shape[:2]
    if height < 120 or width < 120:
        return None
    if width > height:
        crop_w = min(width, max(1, round(height * 9 / 16)))
        x0 = max(0, min(width - crop_w, round(center_x * width - crop_w / 2)))
        target = image[:, x0:x0 + crop_w]
    else:
        target = image
    th, tw = target.shape[:2]
    scaled_h = max(1, round(th * 540 / tw))
    gray = cv2.cvtColor(cv2.resize(target, (540, scaled_h)), cv2.COLOR_BGR2GRAY)
    lines = _bottom_text_lines(gray, top_fraction=SOURCE_OVERLAY_TOP)
    if not lines:
        return None
    band_top = int(scaled_h * SOURCE_OVERLAY_TOP)
    return min((band_top + y) / scaled_h for _, y, _, _ in lines)


def bottom_overlay_ratio(path, samples=OVERLAY_SAMPLES):
    """Share of evenly spaced frames of a rendered vertical clip with source text in its bottom band."""
    try:
        import cv2
    except ImportError:
        return 0.0
    video = cv2.VideoCapture(str(path))
    frames = video.get(cv2.CAP_PROP_FRAME_COUNT) or 0
    checked = hits = 0
    try:
        for index in range(samples):
            if frames:
                video.set(cv2.CAP_PROP_POS_FRAMES, int(frames * (0.05 + 0.9 * index / max(1, samples - 1))))
            ok, image = video.read()
            if not ok or image is None:
                continue
            height, width = image.shape[:2]
            gray = cv2.cvtColor(cv2.resize(image, (540, max(1, round(height * 540 / width)))), cv2.COLOR_BGR2GRAY)
            checked += 1
            hits += bool(_bottom_text_lines(gray))
    finally:
        video.release()
    return round(hits / checked, 2) if checked else 0.0


def crop_expression(position):
    if isinstance(position, (int, float)):
        return f"{position:.6f}"
    expression = f"{position[-1][1]:.6f}"
    for (start, x), (end, next_x) in reversed(list(zip(position, position[1:]))):
        slope = (next_x - x) / (end - start)
        expression = f"if(lt(t,{end:.6f}),{x:.6f}+({slope:.6f})*max(0,t-{start:.6f}),{expression})"
    return expression


def video_filter(layout, position, regions=None, overlay="", *, letterbox=0.0, bottom_crop=0.0):
    cadence = f"fps={FPS}:start_time=0,tpad=stop_mode=clone:stop_duration=0.08"
    def fit(width, height):
        return (f"scale={width}:{height}:force_original_aspect_ratio=decrease:force_divisible_by=2,"
                f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1")

    if layout == "split":
        panels = []
        for index, (x, y, w, h) in enumerate(regions):
            panel = f"crop=trunc(iw*{w:.6f}/2)*2:trunc(ih*{h:.6f}/2)*2:iw*{x:.6f}:ih*{y:.6f}"
            panels.append(f"[in{index}]{panel},{fit(WIDTH, HEIGHT // 2)}[panel{index}]")
        return (f"[0:V:0]{cadence},split[in0][in1];" + ";".join(panels)
                + f";[panel0][panel1]vstack{overlay}[out]")
    output = fit(WIDTH, HEIGHT)
    if layout == "fill":
        vertical = position if isinstance(position, (int, float)) else 0.5
        pre_crop = ""
        top_crop = letterbox if isinstance(letterbox, (int, float)) and 0.04 <= letterbox <= 0.22 else 0.0
        bot_crop = bottom_crop if isinstance(bottom_crop, (int, float)) and 0.04 <= bottom_crop <= MAX_BOTTOM_CROP else 0.0
        bot_crop = max(top_crop, bot_crop)
        if top_crop > 0 or bot_crop > 0:
            keep = 1.0 - top_crop - bot_crop
            pre_crop = f"crop=iw:trunc(ih*{keep:.6f}/2)*2:0:trunc(ih*{top_crop:.6f}/2)*2,"
        output = (f"{pre_crop}scale={WIDTH}:{HEIGHT}:force_original_aspect_ratio=increase:force_divisible_by=2,"
                  f"crop={WIDTH}:{HEIGHT}:x='(iw-ow)*({crop_expression(position)})':y=(ih-oh)*{vertical:.6f},setsar=1")
    return f"[0:V:0]{cadence},{output}{overlay}[out]"


if __name__ == "__main__":
    # Face detection runs in its own process so OpenCV and Whisper can use their own FFmpeg libraries.
    args = sys.argv[1:]
    if args and args[0] == "--framing":
        source, start, end = args[1:]
        print(json.dumps(analyze_framing(source, float(start), float(end))))
    elif args and args[0] == "--overlay":
        print(json.dumps({"ratio": bottom_overlay_ratio(args[1])}))
    else:
        source, start, end = args
        print(json.dumps(face_track(source, float(start), float(end))))
