import json
import shutil
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from autoclipper import load_source, probe, render, run_tool
from clip_ai import length_spec
from generation_options import (OVERLAY_HOLD_RATIO, _bottom_text_lines, _detect_face_candidates,
                                _detect_primary_face, _frame_letterbox_fraction, _smooth_face_track,
                                analyze_framing, auto_clips, bottom_overlay_ratio, crop_expression,
                                manual_intervals, parse_options, video_filter)


class CutTests(unittest.TestCase):
    def test_padding_respects_the_clip_cap_and_keeps_adjacent_clips_separate(self):
        groups = [[(1, 14, "First")], [(14, 27, "Second")]]
        cuts = list(auto_clips(groups, 30, length_spec("10-13")))
        self.assertEqual([end - start for _, (start, end) in cuts], [13, 13])
        self.assertLessEqual(cuts[0][1][1], cuts[1][1][0])

    def test_manual_boundaries_snap_inward_and_reject_marks_past_the_source(self):
        self.assertEqual(manual_intervals([[421, 1921]], 2), [(0.44, 1.92)])
        with self.assertRaisesRegex(ValueError, "after the source"):
            manual_intervals([[0, 2001]], 2)

    def test_custom_duration_must_fit_whole_frames(self):
        with self.assertRaisesRegex(ValueError, "whole video frames"):
            parse_options({"duration": [1501, 1501]}, "auto")

    def test_custom_fixed_length_pads_a_slightly_shorter_speech_span(self):
        _, length, *_ = parse_options({"duration": [30000, 30000]}, "auto")
        (_, (start, end)), = auto_clips([[(2, 31, "A complete story")]], 40, length)
        self.assertEqual(end - start, 30)
        self.assertLessEqual(start, 2)
        self.assertGreaterEqual(end, 31)

    def test_automatic_cut_keeps_the_whole_joke_and_uses_the_audience_pause(self):
        joke = (215.36, 244.36, "Setup and punchline")
        transcript = [(204.82, 208.82, "Previous joke"), joke, (252.66, 253.66, "Next joke")]
        (_, (start, end)), = auto_clips([[joke]], 438, length_spec("30-60"), transcript=transcript)
        self.assertEqual(end - start, 30)
        self.assertLessEqual(start, joke[0])
        self.assertGreaterEqual(end, joke[1])
        self.assertGreaterEqual(start, transcript[0][1])
        self.assertLessEqual(end, transcript[2][0])

    def test_automatic_cut_moves_the_padding_to_the_uninterrupted_side(self):
        joke = (2, 31.99, "A nearly 30-second joke")
        transcript = [joke, (31.99, 38, "Next joke")]
        (_, (start, end)), = auto_clips([[joke]], 40, length_spec("30-60"), transcript=transcript)
        self.assertGreaterEqual(end, joke[1])
        self.assertLessEqual(end, transcript[1][0])
        self.assertLessEqual(start, joke[0])


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg and FFprobe are required")
class ExportTests(unittest.TestCase):
    def test_autopilot_shortens_a_confirmed_pause_and_preserves_the_minimum_length(self):
        with TemporaryDirectory() as temp:
            workdir = Path(temp)
            media = workdir / "source.mp4"
            run_tool([
                "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=red:s=80x90:r=25",
                "-f", "lavfi", "-i", "aevalsrc=if(between(t\\,5\\,8)\\,0\\,0.25*sin(440*2*PI*t)):s=48000",
                "-t", "12", "-c:v", "libx264", "-c:a", "aac", str(media),
            ])
            source = load_source(str(media), workdir)
            group = [(1, 5, "Ek test line hai."), (8, 11, "Aur yeh punchline hai.")]
            output, meta = render(source, group, {"description": ""}, "paced", workdir, "test", "codex", "codex",
                                  (1, 11), "fit", 0.5, None, "classic", minimum_duration=9.5)
            self.assertEqual(probe(output)["video_duration"], 9.52)
            self.assertEqual(json.loads(meta.read_text())["pausesShortened"], 1)

    def test_real_export_respects_padding_limit_and_renders_both_split_panels(self):
        with TemporaryDirectory() as temp:
            workdir = Path(temp)
            media = workdir / "source.mp4"
            run_tool([
                "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=red:s=80x90:r=30",
                "-f", "lavfi", "-i", "color=blue:s=80x90:r=30", "-f", "lavfi", "-i", "sine=frequency=440",
                "-filter_complex", "[0:v][1:v]hstack[v]", "-map", "[v]", "-map", "2:a",
                "-t", "15", "-c:v", "libx264", "-c:a", "aac", str(media),
            ])
            source = load_source(str(media), workdir)
            group, interval = next(auto_clips([[(1, 14, "Ek test line.")]], source["duration"], length_spec("10-13")))
            output, _ = render(source, group, {"description": ""}, "clip-test", workdir, "test", "codex", "codex",
                               interval, "split", 0.5, [[0, 0, 0.5, 1], [0.5, 0, 0.5, 1]], "box")
            info = probe(output)
            self.assertEqual(info["video_duration"], 13)
            self.assertEqual((info["width"], info["height"]), (1080, 1920))
            frame = workdir / "frame.rgb"
            run_tool(["ffmpeg", "-v", "error", "-i", str(output), "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", str(frame)])
            pixels = frame.read_bytes()
            top = (480 * 1080 + 540) * 3
            bottom = (1440 * 1080 + 540) * 3
            self.assertGreater(pixels[top], 220)
            self.assertGreater(pixels[bottom + 2], 220)

            moving, _ = render(source, group, {"description": ""}, "moving-test", workdir, "test", "codex", "codex",
                               (1, 3), "fill", [(0.1, 0), (1.9, 1)], None, "off")
            colors = []
            for time in (0, 1.96):
                frame.unlink()
                run_tool(["ffmpeg", "-v", "error", "-ss", str(time), "-i", str(moving), "-frames:v", "1",
                          "-pix_fmt", "rgb24", "-f", "rawvideo", str(frame)])
                colors.append(frame.read_bytes()[top:top + 3])
            self.assertGreater(colors[0][0], 220)
            self.assertGreater(colors[1][2], 220)

    def test_letterbox_detection_catches_bars_with_burned_in_subs_and_ignores_dark_stages(self):
        import numpy as np

        # Symmetrical 8% pure-black cinema bars with bright scene + white text burned into bottom bar.
        frame = np.full((360, 640), 75, dtype=np.uint8)
        bar = 29  # ~8.06%
        frame[:bar, :] = 0
        frame[-bar:, :] = 0
        frame[-20:-8, 160:480] = 250  # burned-in white subtitle inside bottom black bar
        frac = _frame_letterbox_fraction(frame)
        self.assertGreaterEqual(frac, 0.075)
        self.assertLessEqual(frac, 0.085)
        graph = video_filter("fill", 0.5, letterbox=frac)
        self.assertIn("crop=iw:trunc(ih*", graph)

        # Dark stage backdrop with lit floor/jeans at the bottom must NOT trigger letterbox crop.
        dark_stage = np.full((360, 640), 5, dtype=np.uint8)
        dark_stage[:40, :] = 0
        dark_stage[260:, :] = 55
        self.assertEqual(_frame_letterbox_fraction(dark_stage), 0.0)

    def test_bottom_overlay_detection_catches_burned_subtitles_and_watermarks_but_not_stage_detail(self):
        import cv2
        import numpy as np

        def stage():
            frame = np.full((960, 540), 70, dtype=np.uint8)
            frame[600:, 180:360] = 120  # lit jeans
            cv2.line(frame, (270, 500), (270, 960), 20, 3)  # mic stand
            return frame

        def outlined(frame, text, y, scale, fill, outline, thickness):
            cv2.putText(frame, text, (10, y), cv2.FONT_HERSHEY_SIMPLEX, scale, outline, thickness + 6, cv2.LINE_AA)
            cv2.putText(frame, text, (10, y), cv2.FONT_HERSHEY_SIMPLEX, scale, fill, thickness, cv2.LINE_AA)
            return frame

        # Source's own white subtitle with a black outline near the bottom (the Priyansh Kaushik case).
        subtitles = outlined(stage(), "toh iska matlab kharcha bhi", 900, 1.0, 255, 0, 2)
        self.assertTrue(_bottom_text_lines(subtitles))
        # Huge black Instagram handle with a white outline cut off by the crop (the @harshpathak0 case).
        watermark = outlined(stage(), "arshpathak0", 880, 2.6, 0, 255, 8)
        self.assertTrue(_bottom_text_lines(watermark))
        # Our own captions sit higher (~72% of the height) and must not count.
        own_caption = outlined(stage(), "Main apne boss se", 690, 1.0, 255, 0, 2)
        self.assertEqual(_bottom_text_lines(own_caption), [])
        self.assertEqual(_bottom_text_lines(stage()), [])
        # A busy high-contrast shirt pattern crossing into the band is not a text line.
        shirt = stage()
        rng = np.random.default_rng(7)
        shirt[700:960, 150:390] = np.where(rng.random((260, 240)) > 0.6, 250, 15).astype(np.uint8)
        self.assertEqual(_bottom_text_lines(shirt), [])

    def test_bottom_overlay_ratio_reads_a_rendered_clip(self):
        import cv2
        import numpy as np

        with TemporaryDirectory() as temp:
            paths = {}
            for name, text in (("clean", ""), ("subbed", "kaha haan iss underwear mein")):
                path = Path(temp) / f"{name}.mp4"
                writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), 10, (540, 960))
                for index in range(30):
                    frame = np.full((960, 540, 3), 70, dtype=np.uint8)
                    frame[600:, 180 + index:360 + index] = 120
                    if text:
                        cv2.putText(frame, text, (10, 900), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (0, 0, 0), 8, cv2.LINE_AA)
                        cv2.putText(frame, text, (10, 900), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (255, 255, 255), 2, cv2.LINE_AA)
                    writer.write(frame)
                writer.release()
                paths[name] = path
            self.assertEqual(bottom_overlay_ratio(paths["clean"]), 0.0)
            self.assertGreaterEqual(bottom_overlay_ratio(paths["subbed"]), OVERLAY_HOLD_RATIO)

    def test_video_filter_supports_asymmetric_bottom_crop_and_combined_letterbox(self):
        # Pure bottom crop preserves top headroom (y=0) and trims only the bottom burned-in subtitle band.
        graph = video_filter("fill", 0.5, bottom_crop=0.14)
        self.assertIn("crop=iw:trunc(ih*0.860000/2)*2:0:trunc(ih*0.000000/2)*2,", graph)
        # Combined letterbox (top 0.07) + deeper bottom crop (0.15) keeps 0.78 starting at y=0.07.
        combined = video_filter("fill", 0.5, letterbox=0.07, bottom_crop=0.15)
        self.assertIn("crop=iw:trunc(ih*0.780000/2)*2:0:trunc(ih*0.070000/2)*2,", combined)
        # Pure letterbox stays symmetrical (backwards compatible).
        sym = video_filter("fill", 0.5, letterbox=0.08)
        self.assertIn("crop=iw:trunc(ih*0.840000/2)*2:0:trunc(ih*0.080000/2)*2,", sym)

    def test_analyze_framing_auto_crops_bottom_burned_subtitles_from_landscape_source(self):
        import cv2
        import numpy as np

        with TemporaryDirectory() as temp:
            for name, text in (("clean", ""), ("subbed", "You are under digital arrest sir")):
                path = Path(temp) / f"{name}.mp4"
                writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), 10, (1280, 720))
                for _ in range(25):
                    frame = np.full((720, 1280, 3), 70, dtype=np.uint8)
                    frame[420:, 520:760] = 120
                    if text:
                        cv2.putText(frame, text, (340, 675), cv2.FONT_HERSHEY_SIMPLEX, 1.1, (0, 0, 0), 8, cv2.LINE_AA)
                        cv2.putText(frame, text, (340, 675), cv2.FONT_HERSHEY_SIMPLEX, 1.1, (255, 255, 255), 2, cv2.LINE_AA)
                    writer.write(frame)
                writer.release()
                framing = analyze_framing(path, 0.0, 2.5)
                if text:
                    self.assertGreaterEqual(framing["bottomCrop"], 0.08)
                    self.assertLessEqual(framing["bottomCrop"], 0.22)
                else:
                    self.assertEqual(framing["bottomCrop"], 0.0)

    def test_face_candidate_filter_rejects_audience_heads_and_non_skin_logos(self):
        import numpy as np

        class FakeDetector:
            def __init__(self, rects):
                self.rects = rects

            def detectMultiScale3(self, image, **_kwargs):
                return self.rects, [1] * len(self.rects), [2.5] * len(self.rects)

        # 480x270 BGR frame: dark audience silhouette at bottom-left, gray logo at upper-left, warm skin stage face at right.
        bgr = np.full((270, 480, 3), (45, 45, 45), dtype=np.uint8)
        bgr[200:265, 30:110] = (12, 12, 12)       # dark audience head (cy > 0.65 and low luma)
        bgr[40:100, 60:120] = (190, 190, 190)     # bright neutral-gray wall logo (no skin chroma)
        bgr[40:100, 310:370] = (125, 155, 205)    # lit stage speaker face (warm BGR skin tone)
        gray = bgr[:, :, 1].copy()

        detector = FakeDetector([
            (30, 200, 80, 65),   # audience head
            (60, 40, 60, 60),    # bright non-skin logo
            (310, 40, 60, 60),   # real stage speaker face (cx = 340/480 = 0.7083)
        ])
        cands = _detect_face_candidates(gray, [(detector, False, 5, 1.35)], bgr=bgr)
        self.assertEqual(len(cands), 1)
        self.assertAlmostEqual(cands[0]["cx"], 340 / 480, places=3)
        face = _detect_primary_face(gray, [(detector, False, 5, 1.35)], bgr=bgr)
        self.assertIsNotNone(face)
        self.assertAlmostEqual(face[0], 340 / 480, places=3)

    def test_smooth_face_track_drops_spikes_preserves_walks_and_snaps_across_scene_cuts(self):
        # Single-frame outlier spike is dropped and stationary jitter collapses to median.
        jitter = [(0.0, 0.50), (0.5, 0.51), (1.0, 0.12), (1.5, 0.50), (2.0, 0.52)]
        locked = _smooth_face_track(jitter, 2.0)
        self.assertEqual(len(locked), 2)
        self.assertAlmostEqual(locked[0][1], 0.505, places=3)
        self.assertAlmostEqual(locked[1][1], 0.505, places=3)

        # Fast stage walk turnpoint is preserved by RDP simplification instead of smoothed away.
        walk = [(0.0, 0.35), (1.0, 0.35), (2.0, 0.36), (3.0, 0.58), (4.0, 0.59), (5.0, 0.34)]
        tracked = _smooth_face_track(walk, 5.0)
        self.assertTrue(any(abs(t - 3.0) < 0.01 and x >= 0.56 for t, x in tracked), tracked)

        # Hard camera cut holds the previous shot position right up to the cut, then snaps cleanly.
        two_shot = [(0.0, 0.40), (1.0, 0.41), (2.0, 0.40), (2.5, 0.68), (3.5, 0.67), (4.5, 0.68)]
        snapped = _smooth_face_track(two_shot, 4.5, cut_times=[2.5])
        self.assertTrue(all(b[0] > a[0] for a, b in zip(snapped, snapped[1:])))
        # Immediately before the cut (2.46s) stays near 0.40, then at 2.50s snaps to ~0.68.
        pre_cut = [x for t, x in snapped if 2.3 < t < 2.5]
        at_cut = [x for t, x in snapped if abs(t - 2.5) < 0.02]
        self.assertTrue(pre_cut and pre_cut[-1] < 0.45, snapped)
        self.assertTrue(at_cut and at_cut[0] > 0.64, snapped)
        # Valid strictly-increasing crop expression compiles cleanly.
        self.assertIn("if(lt(t,", crop_expression(snapped))

    def test_render_credits_non_cc_without_competing_url_and_preserves_cc_attribution(self):
        with TemporaryDirectory() as temp:
            workdir = Path(temp)
            media = workdir / "source.mp4"
            run_tool([
                "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=blue:s=80x90:r=25",
                "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
                "-t", "4", "-c:v", "libx264", "-c:a", "aac", str(media),
            ])
            base_source = load_source(str(media), workdir)
            group = [(0.5, 2.5, "Ek test line hai.")]

            non_cc = {**base_source, "url": "https://www.youtube.com/watch?v=WZxkkRsVuIw",
                      "title": "CTC nahi badh raha", "creator": "Rajat Chauhan", "license": ""}
            _, non_cc_meta = render(non_cc, group, {"description": "Salary ki baat.", "firstComment": "Aapka kya scene hai?"},
                                    "noncc", workdir, "test", "codex", "codex", (0.5, 2.5), "fit", 0.5, None, "off")
            non_cc_data = json.loads(non_cc_meta.read_text(encoding="utf-8"))
            self.assertIn("Credit: Rajat Chauhan", non_cc_data["description"])
            self.assertNotIn("youtube.com/watch", non_cc_data["description"])
            self.assertEqual(non_cc_data["sourceUrl"], non_cc["url"])
            self.assertEqual(non_cc_data["firstComment"], "Aapka kya scene hai?")

            cc = {**non_cc, "license": "https://creativecommons.org/licenses/by/3.0/"}
            _, cc_meta = render(cc, group, {"description": "Salary ki baat."},
                                "cc", workdir, "test", "codex", "codex", (0.5, 2.5), "fit", 0.5, None, "classic")
            cc_data = json.loads(cc_meta.read_text(encoding="utf-8"))
            self.assertIn("Source: https://www.youtube.com/watch?v=WZxkkRsVuIw", cc_data["description"])
            self.assertIn("Creative Commons Attribution 3.0:", cc_data["description"])




