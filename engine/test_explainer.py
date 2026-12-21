"""Unit and integration tests for the 2PixelHack AI Explainer Studio engine."""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import explainer
import explainer_ai
import explainer_render
import explainer_tts
import skills


class ExplainerSkillsTests(unittest.TestCase):
    def test_hook_score_matches_installed_yt_script_hookscore(self):
        installed = Path.home() / ".claude" / "skills" / "yt-script" / "hookscore.py"
        if not installed.is_file():
            self.skipTest("yt-script hookscore.py not installed locally")
        samples = [
            "You are losing $12,400 every year by leaving idle cash in a 0.5% account — here is why.",
            "Hey guys welcome back to my amazing channel today we talk about AI.",
            "Why did 3 tiny open-source models beat a $100M proprietary API in 2026?",
        ]
        for text in samples:
            proc = subprocess.run(
                [sys.executable, str(installed), "--json", "--hook", text],
                capture_output=True, text=True, check=True,
            )
            expected = json.loads(proc.stdout)[0]
            actual = skills.hook_score(text)
            self.assertEqual(actual["verdict"], expected["verdict"])
            self.assertEqual(actual["band"], expected["band"])
            self.assertEqual(actual["properties"], expected["properties"])

    def test_pick_best_hook_ranks_concrete_stakes_over_filler(self):
        result = skills.pick_best_hook([
            "Hey guys today I have an amazing video about finance.",
            "Why are you wasting 14 hours and losing $2,400 every month before automating your workflow?",
            "Let us talk about productivity.",
        ])
        self.assertIsNotNone(result["winner"])
        self.assertIn("14 hours", result["winner"]["hook"])
        self.assertGreaterEqual(result["winner"]["verdict"], 72)
        self.assertEqual(result["winner"]["band"], "STRONG")

    def test_build_chapters_enforces_youtube_rules(self):
        valid = skills.build_chapters([
            {"title": "The Hidden Tax", "startSec": 0},
            {"title": "Compounding Math", "startSec": 28},
            {"title": "Real Portfolio Split", "startSec": 64},
            {"title": "What To Do Next", "startSec": 102},
        ], total_duration=135)
        self.assertTrue(valid["valid"])
        self.assertEqual(len(valid["chapters"]), 4)
        self.assertTrue(valid["block"].startswith("0:00 The Hidden Tax"))

        too_short = skills.build_chapters([
            {"title": "Intro", "startSec": 0},
            {"title": "Point 1", "startSec": 4},
            {"title": "End", "startSec": 8},
        ], total_duration=14)
        self.assertFalse(too_short["valid"])
        self.assertEqual(too_short["block"], "")


class ExplainerStoryboardAndRenderTests(unittest.TestCase):
    def test_normalize_storyboard_handles_all_visual_types_and_repairs_missing_fields(self):
        raw = {
            "topic": "How Compounding Works",
            "hookOptions": [
                "Hey guys finance is cool.",
                "Why does starting 5 years late cost you $420,000 before retirement?",
            ],
            "scenes": [
                {"visualType": vtype, "headline": f"Scene {i}", "narration": f"Spoken line for {vtype} number {i}.", "data": {}}
                for i, vtype in enumerate(explainer_ai.VISUAL_TYPES)
            ],
        }
        sb = explainer_ai.normalize_storyboard(raw, topic="How Compounding Works", category="finance", fmt="long")
        self.assertEqual(sb["theme"], "finance-ledger")
        self.assertEqual(len(sb["scenes"]), len(explainer_ai.VISUAL_TYPES))
        self.assertIn("$420,000", sb["scenes"][0]["narration"])
        for scene in sb["scenes"]:
            self.assertIn(scene["visualType"], explainer_ai.VISUAL_TYPES)
            self.assertIsInstance(scene["data"], dict)

    def test_compile_hyperframes_project_and_thumbnail(self):
        raw = {
            "topic": "Why AI Agents Beat Chatbots",
            "hookOptions": [
                "Why are you still copying prompts when an AI agent finishes the build in 90 seconds?"
            ],
            "scenes": [
                {"chapter": "Hook", "visualType": "hook_hero", "kicker": "AI AGENTS", "headline": "Chatbots vs Agents", "subtext": "The loop changes everything", "narration": "Why are you still copying prompts when an AI agent finishes the build in 90 seconds?", "data": {"badge": "AI", "highlight": "Agents", "metric": "10x"}},
                {"chapter": "Data", "visualType": "bar_chart", "kicker": "DATA", "headline": "Completion Rate", "narration": "Tool calling agents complete far more multi-step engineering tasks.", "data": {"bars": [{"label": "Chat", "value": 24, "display": "24%"}, {"label": "Agent", "value": 89, "display": "89%", "highlight": True}]}},
                {"chapter": "Close", "visualType": "takeaway_close", "kicker": "TAKEAWAY", "headline": "Wire Tools Not Prompts", "narration": "Wire your AI into deterministic verification loops.", "data": {"takeaway": "Wire AI into real verification loops.", "cta": "Follow for AI builds"}},
            ],
        }
        sb = explainer_ai.normalize_storyboard(raw, topic=raw["topic"], category="ai", fmt="quick", theme="editorial-dark")
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            dummy_audio = tmp_path / "voiceover.mp3"
            dummy_audio.write_bytes(b"ID3")
            timed_scenes = []
            words = []
            t = 0.0
            for idx, sc in enumerate(sb["scenes"]):
                sc_words = explainer_tts.proportional_word_timings(sc["narration"], 4.0, start_offset=t)
                words.extend(sc_words)
                timed_scenes.append({**sc, "startSec": t, "endSec": t + 4.2, "durationSec": 4.2, "words": sc_words})
                t += 4.2
            timing = {"audioFile": str(dummy_audio), "totalDurationSec": t, "scenes": timed_scenes, "words": words}

            proj = explainer_render.compile_hyperframes_project(tmp_path / "proj", sb, timing, caption_style="kinetic")
            index_html = (proj / "index.html").read_text(encoding="utf-8")
            self.assertIn('data-composition-id="main"', index_html)
            self.assertIn('data-composition-src="compositions/scene_01.html"', index_html)
            self.assertIn('data-composition-src="compositions/captions.html"', index_html)
            self.assertIn('id="voiceover"', index_html)
            for idx in range(1, 4):
                sc_html = (proj / "compositions" / f"scene_{idx:02d}.html").read_text(encoding="utf-8")
                self.assertIn(f'window.__timelines["scene_{idx:02d}"] = tl;', sc_html)
                self.assertIn("<template>", sc_html)

            thumb = explainer_render.compile_thumbnail_project(
                tmp_path / "thumb",
                {"headline": "AGENTS WIN", "subtext": "Why loops beat chat", "badge": "AI", "metric": "10x"},
                "editorial-dark",
            )
            thumb_html = (thumb / "index.html").read_text(encoding="utf-8")
            self.assertIn("data-no-timeline", thumb_html)
            self.assertIn("AGENTS WIN", thumb_html)

    def test_produce_explainer_atomic_install_with_mocks(self):
        with tempfile.TemporaryDirectory() as tmp:
            out_root = Path(tmp) / "output"
            storyboard = {
                "topic": "Index Funds vs Stock Picking",
                "hookOptions": ["Why do 88% of active stock pickers lose to one boring index fund over 15 years?"],
                "scenes": [
                    {"chapter": "Hook", "visualType": "hook_hero", "kicker": "FINANCE", "headline": "The 88% Trap", "narration": "Why do 88% of active stock pickers lose to one boring index fund over 15 years?", "data": {"badge": "FINANCE", "metric": "88%"}},
                    {"chapter": "Math", "visualType": "stat_counter", "kicker": "FEES", "headline": "Fee Drag Compounds", "narration": "A one percent annual fee quietly erases nearly a quarter of your lifetime gains.", "data": {"value": "24%", "label": "Gains lost to 1% fee drag"}},
                    {"chapter": "Close", "visualType": "takeaway_close", "kicker": "RULE", "headline": "Keep Costs Low", "narration": "Own the whole market cheaply and let time compound.", "data": {"takeaway": "Low fees compound just as hard as returns.", "cta": "Save this breakdown"}},
                ],
            }
            fake_package = {
                "title": "Why 88% of Stock Pickers Lose to Index Funds",
                "description": "Most active stock pickers underperform low-cost index funds over 15 years.",
                "xPost": "88% of active pickers lose to index funds over 15 years.",
                "tags": ["index funds", "stock picking", "investing"],
                "hookText": "The 88% trap",
                "searchQuery": "index funds vs stock picking math",
                "searchOptions": ["why active funds lose to index", "1 percent fee compounding drag"],
                "firstComment": "Do you hold index funds or pick individual stocks?",
                "packaging": {"titleScore": 92, "titleIssues": [], "formula": "Question", "alternatives": [], "reviewIssues": []},
                "thumbnail": {"headline": "THE 88% TRAP", "subtext": "Index funds vs stock picking", "badge": "FINANCE", "metric": "88%"},
                "chapters": {"valid": False, "chapters": [], "block": ""},
            }

            def fake_render(proj_dir, output_mp4, **kwargs):
                Path(output_mp4).write_bytes(b"\x00\x00\x00\x18ftypmp42")
                return Path(output_mp4)

            def fake_thumb(thumb_dir, output_png):
                Path(output_png).write_bytes(b"\x89PNG\r\n\x1a\n")
                return Path(output_png)

            with mock.patch.object(explainer_ai, "package_explainer", return_value=fake_package), \
                 mock.patch.object(explainer_render, "check_project", return_value={"exitCode": 0, "report": {"ok": True}}), \
                 mock.patch.object(explainer_render, "render_project", side_effect=fake_render), \
                 mock.patch.object(explainer_render, "render_thumbnail", side_effect=fake_thumb):
                result = explainer.produce_explainer(
                    topic=storyboard["topic"],
                    provider="codex",
                    category="finance",
                    fmt="quick",
                    theme="finance-ledger",
                    storyboard_override=storyboard,
                    job_id="a" * 32,
                    output_dir=out_root,
                    force_offline_tts=True,
                )

            self.assertTrue(Path(result["video"]).is_file())
            self.assertTrue(Path(result["meta"]).is_file())
            self.assertTrue(Path(result["thumbnail"]).is_file())
            meta = json.loads(Path(result["meta"]).read_text(encoding="utf-8"))
            self.assertEqual(meta["sourceKind"], "explainer")
            self.assertTrue(meta["sourceKey"].startswith("explainer:"))
            self.assertEqual(meta["explainer"]["category"], "finance")
            self.assertEqual(meta["explainer"]["theme"], "finance-ledger")


if __name__ == "__main__":
    unittest.main()
