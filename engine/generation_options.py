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


def _detect_primary_face(gray, detectors):
    """Return (center_x, bottom_y) normalized to 0..1 for the largest foreground stage face, or None."""
    height, width = gray.shape[:2]
    best = None  # (area, center_x, bottom_y)
    for detector, flip in detectors:
        target = gray[:, ::-1] if flip else gray
        faces = detector.detectMultiScale(target, scaleFactor=1.1, minNeighbors=4, minSize=(18, 18))
        for x, y, w, h in faces:
            if w / width < 0.04:
                continue
            area = int(w) * int(h)
            cx = float((width - (x + w / 2)) / width if flip else (x + w / 2) / width)
            by = float((y + h) / height)
            if best is None or area > best[0]:
                best = (area, cx, by)
    return (best[1], best[2]) if best is not None else None


def _detect_primary_face_x(gray, detectors):
    """Return normalized horizontal center (0..1) of the largest foreground stage face, or None."""
    face = _detect_primary_face(gray, detectors)
    return face[0] if face is not None else None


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
    haar_dir = Path(cv2.data.haarcascades)
    detectors = []
    frontal = cv2.CascadeClassifier(str(haar_dir / "haarcascade_frontalface_default.xml"))
    if not frontal.empty():
        detectors.append((frontal, False))
    profile = cv2.CascadeClassifier(str(haar_dir / "haarcascade_profileface.xml"))
    if not profile.empty():
        detectors.append((profile, False))
        detectors.append((profile, True))
    if not detectors:
        return {"track": None, "letterbox": 0.0, "bottomCrop": 0.0}

    video = cv2.VideoCapture(str(path))
    samples = []
    face_bottoms = []
    letterboxes = []
    overlay_tops = []
    checked_frames = 0
    duration = max(0.0, end - start)
    fractions = (0.0, 0.05, 0.12, 0.22, 0.34, 0.46, 0.58, 0.70, 0.82, 0.94)
    lb_indices = {2, 5, 8}
    try:
        for idx, fraction in enumerate(fractions):
            seconds = duration * fraction
            video.set(cv2.CAP_PROP_POS_MSEC, 1000 * (start + seconds))
            ok, image = video.read()
            if not ok or image is None:
                continue
            checked_frames += 1
            height, width = image.shape[:2]
            resized = cv2.resize(image, (480, max(1, round(height * 480 / width))))
            gray = cv2.cvtColor(resized, cv2.COLOR_BGR2GRAY)
            if idx in lb_indices:
                letterboxes.append(_frame_letterbox_fraction(gray))
            face = _detect_primary_face(gray, detectors)
            cx = face[0] if face is not None else None
            if face is not None:
                samples.append((seconds, face[0]))
                face_bottoms.append(face[1])
            top_frac = _source_bottom_text_top(image, cx if cx is not None else 0.5)
            if top_frac is not None:
                overlay_tops.append(top_frac)
    finally:
        video.release()

    letterbox = min(letterboxes) if len(letterboxes) >= 2 and min(letterboxes) >= 0.05 else 0.0
    bottom_crop = 0.0
    if checked_frames and len(overlay_tops) / checked_frames >= OVERLAY_HOLD_RATIO:
        desired = round(1.0 - min(overlay_tops) + BOTTOM_CROP_MARGIN, 4)
        max_face_bottom = max(face_bottoms) if face_bottoms else 0.0
        if 0.04 <= desired <= MAX_BOTTOM_CROP and (1.0 - desired) >= max_face_bottom + 0.06:
            bottom_crop = desired
    track = None
    if len(samples) >= 2:
        med = median(center for _, center in samples)
        filtered = [(sec, center) for sec, center in samples if abs(center - med) <= 0.38]
        usable = filtered if len(filtered) >= 2 else samples
        centers = [center for _, center in usable]
        smoothed = [(float(seconds), float(median(centers[max(0, i - 1):i + 2]))) for i, (seconds, _) in enumerate(usable)]
        # Anchor t=0 to the earliest detected face position so frame 0 is never cropped off-center.
        if smoothed[0][0] > 0.05:
            smoothed.insert(0, (0.0, smoothed[0][1]))
        track = smoothed
    elif len(samples) == 1:
        track = [(0.0, samples[0][1]), (max(0.1, duration), samples[0][1])]
    return {"track": track, "letterbox": letterbox, "bottomCrop": bottom_crop}


def face_track(path, start, end):
    """Sample the horizontal position of the primary (largest) stage face, including t=0 and side profiles."""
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
