"""Build the ASS overlay used by clip exports and subtitle samples."""

import re
import shutil
import unicodedata
from pathlib import Path

from clip_ai import PRESETS

# Keep the ASS script coordinate space at 720x1280 with ScaledBorderAndShadow: yes so libass
# vector-renders TrueType fonts, outlines, and margins natively at full 1080x1920 output resolution
# while staying 1:1 with the UI preview's subtitleMargins coordinate system.
ASS_WIDTH, ASS_HEIGHT = 720, 1280


ASS_HEADER = """[Script Info]
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
{caption_style}
Style: Credit,Geist,18,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,1,0,0,0,100,100,0,0,1,1.5,0.8,8,20,20,30,1
Style: Hook,Geist,50,&H00FFFFFF,&H000000FF,&H14111111,&H14111111,1,0,0,0,100,100,0,0,3,13,0,8,70,70,{hook_margin},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""

CAPTION_STYLES = {
    "classic": "Geist,39,&H0000FFFF,&H000000FF,&H00000000,&H80000000,1,0,0,0,100,100,0,0,1,3,1",
    "clean": "Geist,39,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,3,0",
    "box": "Geist,42,&H00FFFFFF,&H000000FF,&H1A111111,&H1A111111,1,0,0,0,100,100,0,0,3,8,0",
    "karaoke": "Geist,48,&H00FFFFFF,&H000000FF,&H0014100D,&H70000000,1,0,0,0,100,100,0,0,1,4,1",
    "punch": "Geist,56,&H0067DFFF,&H000000FF,&H00140D18,&H50000000,1,0,0,0,100,100,0,0,1,5,2",
    "spotlight": "Geist,50,&H00FFFFFF,&H000000FF,&H00CD4558,&H00CD4558,1,0,0,0,100,100,0,0,3,10,0",
}
MOTION_STYLES = {preset["id"] for preset in PRESETS["subtitles"] if preset.get("motion")}
ASS_LITERALS = str.maketrans({"\\": "＼", "{": "｛", "}": "｝"})
MINT = r"{\1c&HADFF76&}"
WHITE = r"{\1c&HFFFFFF&}"
# yt-shorts: on-screen text visible instantly at frame 0 (no fade-in delay) for the opening hook window.
HOOK_SECONDS = 3.5
HOOK_FADE = r"{\fad(0,220)}"

# Captions are rebuilt from one word stream per clip, so a sentence that crosses transcript
# segments still reads as one line, and exactly one caption is on screen at a time.
# Per style: most characters, most words, and the extra characters allowed to finish a sentence.
CHUNK_LIMITS = {
    "classic": (56, 14, 10), "clean": (56, 14, 10), "box": (48, 12, 8),
    "karaoke": (26, 4, 6), "punch": (19, 3, 4), "spotlight": (12, 1, 0),
}
SENTENCE_END = re.compile(r"[.?!…।]+[\"'”’)\]]*$")
CLAUSE_END = re.compile(r"[,;:–—]+[\"'”’)\]]*$")
PAUSE_SECONDS = 0.6         # a longer silence always starts a new caption
HOLD_SECONDS = 0.5          # bridge shorter gaps so captions don't flicker between phrases
LINGER_SECONDS = 0.3        # keep the last words readable after they are spoken
MIN_CAPTION_SECONDS = 0.7


def ass_time(centiseconds):
    minutes, remainder = divmod(centiseconds, 6000)
    hours, minutes = divmod(minutes, 60)
    secs, cents = divmod(remainder, 100)
    return f"{hours}:{minutes:02d}:{secs:02d}.{cents:02d}"


def dialogue(start, end, text, style="Caption"):
    return f"Dialogue: 0,{ass_time(start)},{ass_time(end)},{style},,0,0,0,,{text}\n"


def caption_text(text):
    return " ".join(text.split()).translate(ASS_LITERALS)


def spoken_key(text):
    normalized = unicodedata.normalize("NFKD", text).casefold()
    return "".join(character for character in normalized if character.isalnum())


def along(spans, fraction):
    """Map a fraction of the spoken time onto the clock, skipping pauses between words."""
    target = fraction * sum(b - a for a, b in spans)
    for a, b in spans:
        if target <= b - a:
            return a + target
        target -= b - a
    return spans[-1][1]


def timed_words(words, start, end, spoken):
    keys = [spoken_key(word) for word in words]
    source = [(max(start, min(a, end)), max(start, min(b, end)), key)
              for a, b, text in sorted(spoken) if (key := spoken_key(text))]
    if source and (len(source) == len(words) or (all(keys) and keys == [key for _, _, key in source])):
        # Same words, or a romanization that kept the word count: use each spoken word's own time.
        boundaries = [a for a, _, _ in source[1:]] + [end]
        matched = [(a, min(b, boundary), word) for (a, b, _), boundary, word in zip(source, boundaries, words)]
        if all(a < b for a, b, _ in matched):
            return matched

    # A translation may change word order or count. Pace its written words by length
    # through the time the speaker is actually talking, or through the segment.
    spans = [(a, b) for a, b, _ in source if a < b] or [(start, end)]
    weights = [max(2, len(key)) for key in keys]
    total = sum(weights)
    elapsed = 0
    timings = []
    for word, weight in zip(words, weights):
        timings.append((along(spans, elapsed / total), along(spans, (elapsed + weight) / total), word))
        elapsed += weight
    return timings


def caption_words(group, interval, word_times):
    """One time-ordered word stream for the clip. Each word is [start, end, text, ends_segment]."""
    clip_start, clip_end = interval
    spoken = sorted(word for words in (word_times or {}).values() for word in words
                    if word[1] > clip_start - 1 and word[0] < clip_end + 1)
    stream = []
    for start, end, text in group:
        words = text.split()
        if start >= clip_end or end <= clip_start or not words:
            continue
        # Look spoken words up by time, so segments trimmed to a manual range still find theirs.
        inside = [word for word in spoken if start <= (word[0] + word[1]) / 2 < end]
        timings = timed_words(words, start, end, inside)
        stream.extend([a, b, word, index == len(timings) - 1] for index, (a, b, word) in enumerate(timings))
    stream.sort(key=lambda word: word[0])
    # Overlapping source segments must never put two lines on screen at once.
    for word, following in zip(stream, stream[1:]):
        word[1] = min(word[1], following[0])
    words = []
    for a, b, text, boundary in stream:
        a, b = max(clip_start, a), min(clip_end, b)
        if a < clip_end and b > clip_start:
            words.append([a, max(a, b), text, boundary])
    return words


def text_size(words):
    return sum(len(word[2]) for word in words) + len(words) - 1


def ends_sentence(words, index):
    word = words[index]
    if SENTENCE_END.search(word[2]):
        return True
    # Captions may skip the full stop. A segment whose next line opens with a capital starts a new sentence.
    following = words[index + 1] if index + 1 < len(words) else None
    return bool(word[3] and following and following[2][:1].isupper() and not CLAUSE_END.search(word[2]))


def break_point(cue, max_chars):
    """Where to end a caption that is too long: a sentence or clause, then a transcript segment break."""
    shortest = max_chars * .35
    for wanted in (lambda cut: ends_sentence(cue, cut - 1) or CLAUSE_END.search(cue[cut - 1][2]),
                   lambda cut: cue[cut - 1][3]):
        for cut in range(len(cue), 0, -1):
            if wanted(cut) and text_size(cue[:cut]) >= shortest:
                return cut
    return len(cue)


def caption_chunks(words, max_chars, max_words, slack):
    """Group the word stream into readable captions that end at sentences and pauses."""
    def fits(cue, word, finishes_sentence):
        chars, count = text_size(cue) + 1 + len(word[2]), len(cue) + 1
        # Let a caption run a little long rather than strand the last word of a sentence.
        return (chars <= max_chars and count <= max_words) or bool(
            slack and finishes_sentence and chars <= max_chars + slack and count <= max_words + 1)

    cue = []
    for index, word in enumerate(words):
        sentence = ends_sentence(words, index)
        while cue and not fits(cue, word, sentence):
            cut = break_point(cue, max_chars)
            yield cue[:cut]
            cue = cue[cut:]
        cue.append(word)
        if index + 1 == len(words):
            yield cue
            break
        following = words[index + 1]
        # A pause ends the caption too, unless the next word completes the sentence after a beat.
        if sentence or (following[0] - word[1] >= PAUSE_SECONDS
                        and not (ends_sentence(words, index + 1) and fits(cue, following, True))):
            yield cue
            cue = []


def caption_windows(chunks, clip_end):
    """Give each caption a screen time that never reaches into the next one."""
    windows = []
    for index, cue in enumerate(chunks):
        start = cue[0][0]
        following = chunks[index + 1][0][0] if index + 1 < len(chunks) else clip_end
        end = max(cue[-1][1] + LINGER_SECONDS, start + MIN_CAPTION_SECONDS)
        if following - end < HOLD_SECONDS:
            end = following
        windows.append((start, min(end, following, clip_end), cue))
    return windows


def scale_for(words, limit):
    # ASS can wrap at spaces. Fit a long unbroken token within the same safe area.
    length = max(len(word) for word in words)
    return min(100, limit * 100 // length)


def caption_events(style, windows, emit):
    for start, end, cue in windows:
        if style == "spotlight":
            word = " ".join(word[2] for word in cue).upper()
            emit(start, end, rf"{{\fscx{scale_for([word], 12)}}}" + caption_text(word))
        elif style == "punch":
            words = [word[2].upper() for word in cue]
            scale = scale_for(words, 10)
            rise = min(80, round((end - start) * 500))
            settle = rise * 2
            pop = rf"{{\fscx{round(scale * .78)}\fscy78\t(0,{rise},\fscx{round(scale * 1.06)}\fscy106)\t({rise},{settle},\fscx{scale}\fscy100)}}"
            emit(start, end, pop + caption_text(" ".join(words)))
        elif style == "karaoke":
            words = [caption_text(word[2]) for word in cue]
            scale = rf"{{\fscx{scale_for(words, 13)}}}"
            # The spoken word stays lit until the next one starts, so the line never blinks.
            for index in range(len(cue)):
                lit = start if index == 0 else cue[index][0]
                until = cue[index + 1][0] if index + 1 < len(cue) else end
                highlighted = words[:]
                highlighted[index] = MINT + highlighted[index] + WHITE
                emit(lit, until, scale + " ".join(highlighted))
        else:
            emit(start, end, caption_text(" ".join(word[2] for word in cue)))


def write_caption_filter(workdir, group, interval, layout, style, *, creator="", word_times=None, hook=""):
    clip_start, clip_end = interval
    events = []

    def emit(start, end, text):
        first = round((max(clip_start, start) - clip_start) * 100)
        last = round((min(clip_end, end) - clip_start) * 100)
        if first < last:
            events.append(dialogue(first, last, text))

    if creator:
        events.append(dialogue(0, round((clip_end - clip_start) * 100), caption_text(f"Credit: {creator}"), "Credit"))
    hook = " ".join(str(hook or "").split())
    if hook:
        last = round(min(HOOK_SECONDS, clip_end - clip_start) * 100)
        events.append(dialogue(0, last, HOOK_FADE + caption_text(hook), "Hook"))
    if style != "off":
        words = caption_words(group, interval, word_times)
        chunks = list(caption_chunks(words, *CHUNK_LIMITS[style]))
        captions = []
        caption_events(style, caption_windows(chunks, clip_end),
                       lambda start, end, text: captions.append([start, end, text]))
        # Final guard: a caption always ends before the next one begins.
        for caption, following in zip(captions, captions[1:]):
            caption[1] = min(caption[1], following[0])
        for start, end, text in captions:
            emit(start, end, text)
    if not events:
        return ""

    margin = PRESETS["subtitleMargins"]["split" if layout == "split" else "standard"]
    face = CAPTION_STYLES["classic" if style == "off" else style]
    line = f"Style: Caption,{face},2,46,46,{margin},1"
    # In the camera + screen layout the top panel is the camera, so the hook sits lower over the seam.
    hook_margin = 560 if layout == "split" else 150
    (workdir / "captions.ass").write_text(
        ASS_HEADER.format(width=ASS_WIDTH, height=ASS_HEIGHT, caption_style=line, hook_margin=hook_margin)
        + "".join(events), encoding="utf-8")
    fonts = workdir / "fonts"
    source = Path(__file__).with_name("fonts")
    if source.is_dir() and not fonts.exists():
        shutil.copytree(source, fonts)
    return "ass=captions.ass" + (":fontsdir=fonts" if fonts.is_dir() else "")
