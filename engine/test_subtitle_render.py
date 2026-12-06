import json
import re
import shutil
import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from autoclipper import load_source, render, run_tool
from generation_options import parse_options
from subtitle_render import PRESETS, timed_words, write_caption_filter


def caption_rows(script):
    """(start, end, visible text) for every Caption event, in file order."""
    return [(start, end, re.sub(r"\{[^}]*\}", "", text)) for start, end, text in
            re.findall(r"^Dialogue: 0,(.*?),(.*?),Caption,,0,0,0,,(.*)$", script, re.MULTILINE)]


def render_script(group, interval, style, word_times=None):
    with TemporaryDirectory() as directory:
        write_caption_filter(Path(directory), group, interval, "fit", style, word_times=word_times)
        return (Path(directory) / "captions.ass").read_text(encoding="utf-8")


class CaptionTimingTests(unittest.TestCase):
    def test_matching_words_use_whisper_boundaries_and_rewrites_follow_the_speech(self):
        spoken = [(2.10, 2.18, "Yeh,"), (2.25, 2.60, " toh"), (2.90, 3.14, " achha!")]
        matched = timed_words(["Yeh", "toh", "achha."], 2, 3, spoken)
        self.assertEqual(matched, [(2.10, 2.18, "Yeh"), (2.25, 2.60, "toh"), (2.90, 3, "achha.")])
        # A romanization with the same word count keeps each spoken word's time.
        romanized = timed_words(["Ye", "to", "accha"], 2, 3, spoken)
        self.assertEqual([(a, b) for a, b, _ in romanized], [(2.10, 2.18), (2.25, 2.60), (2.90, 3)])
        # A rewrite with other words is paced through the time the speaker is talking.
        rewritten = timed_words(["Bahut", "badhiya!"], 2, 3, spoken)
        self.assertEqual(rewritten[0][0], 2.10)
        self.assertEqual(rewritten[0][1], rewritten[1][0])
        self.assertAlmostEqual(rewritten[1][1], 3)
        self.assertEqual(timed_words(["Bahut", "badhiya!"], 2, 3, [])[0][0], 2)

    def test_one_caption_at_a_time_even_when_source_segments_overlap(self):
        # YouTube roll-up captions: each line stays up until the line after next.
        group = [(0, 4.4, "Aur mera aap logon se ek sawaal hai ki agar aapko"),
                 (2.5, 6.4, "itni zyada gaali dene ka mann karta hai"),
                 (4.4, 8.0, "gaadi ke andar baithe-baithe, toh aap gaadi ka")]
        for style in ("classic", "box", "karaoke", "punch", "spotlight"):
            with self.subTest(style=style):
                rows = caption_rows(render_script(group, (0, 8), style))
                self.assertTrue(rows)
                self.assertTrue(all(start < end for start, end, _ in rows))
                self.assertTrue(all(end <= following for (_, end, _), (following, _, _) in zip(rows, rows[1:])))

    def test_captions_follow_sentences_across_transcript_segments(self):
        words = {}
        group = [(0, 2.5, "Aur mera aap logon se ek sawaal hai ki agar aapko"),
                 (2.5, 4.2, "itni zyada gaali dene ka mann karta hai"),
                 (4.4, 6.4, "gaadi ke andar baithe-baithe, toh aap gaadi ka"),
                 (6.4, 7.6, "kaanch band kyun karte"),
                 (8.4, 12.2, "ho? Mujh tak toh baat pahunch nahi rahi thi. Maine"),
                 (12.2, 13.9, "kaha, bhaiya, Dumb Charades khel rahe hain kya hum log?"),
                 (14.6, 16.2, "Hindi, English, kya karun main? Aap batao"),
                 (16.2, 17.3, "Mujhe aap pe bharosa hai.")]
        texts = [text for _, _, text in caption_rows(render_script(group, (0, 18), "classic", words))]
        self.assertEqual(texts, [
            "Aur mera aap logon se ek sawaal hai ki agar aapko",
            "itni zyada gaali dene ka mann karta hai",
            "gaadi ke andar baithe-baithe,",
            # The pause before "ho?" doesn't strand the last word of the question.
            "toh aap gaadi ka kaanch band kyun karte ho?",
            "Mujh tak toh baat pahunch nahi rahi thi.",
            "Maine kaha, bhaiya, Dumb Charades khel rahe hain kya hum log?",
            "Hindi, English, kya karun main?",
            # A capitalized segment start is a new sentence even without a full stop.
            "Aap batao",
            "Mujhe aap pe bharosa hai.",
        ])

    def test_karaoke_phrases_end_with_the_sentence(self):
        words = {(0, 3): [(0, .3, "saare"), (.3, .6, "naye"), (.6, 1.4, "professions"), (1.4, 1.6, "aa"),
                          (1.6, 2.0, "gaye."), (2.2, 2.5, "Ek"), (2.5, 2.7, "ye"), (2.7, 2.8, "suna"), (2.8, 3, "hai?")]}
        group = [(0, 3, "saare naye professions aa gaye. Ek ye suna hai?")]
        phrases = []
        for _, _, text in caption_rows(render_script(group, (0, 3.5), "karaoke", words)):
            if not phrases or phrases[-1] != text:
                phrases.append(text)
        self.assertEqual(phrases, ["saare naye professions aa gaye.", "Ek ye suna hai?"])

    def test_pauses_end_captions_and_short_gaps_do_not_blink(self):
        group = [(0, 1, "Pehli line."), (1.2, 2, "Doosri line."), (4, 5, "Teesri line.")]
        rows = caption_rows(render_script(group, (0, 6), "clean"))
        self.assertEqual([(start, end) for start, end, _ in rows],
                         [("0:00:00.00", "0:00:01.20"), ("0:00:01.20", "0:00:02.30"), ("0:00:04.00", "0:00:05.30")])

    def test_motion_is_rebased_at_clip_boundaries_and_preserves_literal_text(self):
        with TemporaryDirectory() as directory:
            workdir = Path(directory)
            group = [(1, 5, r"Yeh {\pos(0,0)} toh achha hai.")]
            overlay = write_caption_filter(workdir, group, (2, 4), "split", "karaoke")
            script = (workdir / "captions.ass").read_text(encoding="utf-8")
        self.assertTrue(overlay.startswith("ass="))
        self.assertIn(",2,46,46,115,1", script)
        self.assertIn("｛＼pos(0,0)｝", script)
        self.assertNotIn(r"{\pos(0,0)}", script)
        timings = re.findall(r"^Dialogue: 0,(.*?),(.*?),Caption", script, re.MULTILINE)
        self.assertEqual(timings[0][0], "0:00:00.00")
        self.assertEqual(timings[-1][1], "0:00:02.00")
        self.assertTrue(all(start < end for start, end in timings))


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg and FFprobe are required")
class CaptionExportTests(unittest.TestCase):
    def test_all_styles_burn_expected_colors_and_off_keeps_credit(self):
        with TemporaryDirectory() as directory:
            workdir = Path(directory)
            media = workdir / "source.mp4"
            run_tool([
                "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=#202020:s=180x320:r=25",
                "-f", "lavfi", "-i", "sine=frequency=440", "-t", "1.2",
                "-c:v", "libx264", "-c:a", "aac", "-metadata", "artist=Fixture", str(media),
            ])
            source = load_source(str(media), workdir)
            group = [(0, 1, "Alag baat hai.")]
            words = {(0, 1): [(0, .28, "Alag"), (.36, .68, "baat"), (.72, 1, "hai.")]}
            match_colors = {
                "classic": (255, 255, 0), "clean": (255, 255, 255), "box": (255, 255, 255),
                "karaoke": (118, 255, 173), "punch": (255, 223, 103), "spotlight": (88, 69, 205),
            }
            for preset in PRESETS["subtitles"]:
                style = preset["id"]
                with self.subTest(style=style):
                    self.assertEqual(parse_options({"subtitles": style}, "auto")[5], style)
                    video, metadata = render(
                        source, group, {"description": ""}, style, workdir, "test", "codex", "codex",
                        (0, 1.12), "fill", 0.5, None, style, word_times=words)
                    self.assertEqual(json.loads(metadata.read_text())["subtitleStyle"], style)
                    pixels = self.frame(video, "0.40", "crop=1080:165:0:1245")
                    if style == "off":
                        self.assertFalse(any(max(rgb) > 50 for rgb in pixels))
                        credit = self.frame(video, "0.40", "crop=1080:112:0:0")
                        self.assertTrue(any(min(rgb) > 210 for rgb in credit))
                    else:
                        self.assertGreater(len(self.color_pixels(pixels, match_colors[style])), 90)
                    if style == "karaoke":
                        previous = self.frame(video, "0.16", "crop=1080:165:0:1245")
                        previous_x = min(self.color_pixels(previous, match_colors[style])) % 1080
                        current_x = min(self.color_pixels(pixels, match_colors[style])) % 1080
                        self.assertGreater(current_x, previous_x + 45)
                    if style == "punch":
                        first = self.frame(video, "0", "crop=1080:165:0:1245")
                        pop = self.frame(video, "0.08", "crop=1080:165:0:1245")
                        self.assertGreater(len(self.color_pixels(pop, match_colors[style])),
                                           len(self.color_pixels(first, match_colors[style])) * 1.3)

    @staticmethod
    def frame(video, time, crop):
        raw = subprocess.check_output([
            "ffmpeg", "-v", "error", "-ss", time, "-i", str(video), "-frames:v", "1",
            "-vf", crop, "-pix_fmt", "rgb24", "-f", "rawvideo", "-",
        ])
        return list(zip(raw[0::3], raw[1::3], raw[2::3]))

    @staticmethod
    def color_pixels(pixels, color):
        return [index for index, rgb in enumerate(pixels)
                if all(abs(a - b) <= 25 for a, b in zip(rgb, color))]


if __name__ == "__main__":
    unittest.main()
