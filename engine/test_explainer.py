"""Unit and integration tests for the 2PixelHack AI Explainer Studio v3 engine."""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import explainer
import explainer_ai
import explainer_anim_skills
import explainer_director
import explainer_render
import explainer_research
import explainer_sfx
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

    def test_humanize_spoken_text_removes_ai_cliches(self):
        raw = "Hey guys, in today's fast-paced world, let's delve into how this game-changer is a testament to AI — seamlessly."
        cleaned = explainer_ai.humanize_spoken_text(raw)
        self.assertNotIn("delve", cleaned.lower())
        self.assertNotIn("game-changer", cleaned.lower())
        self.assertNotIn("testament", cleaned.lower())
        self.assertNotIn("hey guys", cleaned.lower())
        self.assertNotIn("—", cleaned)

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


class ExplainerTopicLockTests(unittest.TestCase):
    def test_normalize_storyboard_hard_locks_user_selected_topic(self):
        raw = {
            "topic": "How Does AI Learn From a Wrong Answer?",
            "hookOptions": ["Why did Nubank launch an MCP server for AI agents in Brazil?"],
            "scenes": [
                {"visualType": "hook_hero", "headline": "Nubank MCP Launch", "narration": "Why did Nubank launch an MCP server for AI agents in Brazil?", "data": {}},
                {"visualType": "takeaway_close", "headline": "Banking Meets MCP", "narration": "Nubank opened its API to agents with MCP.", "data": {}},
            ],
        }
        sb = explainer_ai.normalize_storyboard(raw, topic="Nubank MCP Server for AI Agents", category="ai", fmt="short")
        self.assertEqual(sb["topic"], "Nubank MCP Server for AI Agents")
        self.assertTrue(sb["topicAlignment"]["ok"])

    def test_verify_topic_alignment_detects_off_topic_drift_and_triggers_retry(self):
        off_topic_resp = {
            "topic": "How AI Learns",
            "hookOptions": ["Why did a neural network confuse a cat with a toaster?"],
            "scenes": [
                {"visualType": "hook_hero", "headline": "Cat vs Toaster", "narration": "Why did a neural network confuse a cat with a toaster?", "data": {}},
                {"visualType": "takeaway_close", "headline": "Adjust Weights", "narration": "Backpropagation updates weights after each guess.", "data": {}},
            ],
        }
        on_topic_resp = {
            "topic": "Nubank MCP Server for AI Agents",
            "hookOptions": ["Why is Brazil's biggest digital bank Nubank launching an MCP server for AI agents?"],
            "scenes": [
                {"visualType": "hook_hero", "headline": "Nubank MCP Server", "narration": "Why is Brazil's biggest digital bank Nubank launching an MCP server for AI agents?", "data": {}},
                {"visualType": "takeaway_close", "headline": "Agents Inside Banking", "narration": "Nubank's MCP server lets AI agents inspect accounts securely.", "data": {}},
            ],
        }
        calls = []

        def fake_ask(provider, prompt, timeout=240, **kwargs):
            calls.append(prompt)
            return off_topic_resp if len(calls) == 1 else on_topic_resp

        with mock.patch.object(explainer_ai.clip_ai, "ask", side_effect=fake_ask):
            sb = explainer_ai.generate_storyboard(
                "codex",
                "Nubank MCP Server for AI Agents",
                category="ai",
                fmt="short",
                research_context={"facts": ["Nubank announced an official MCP server for AI agents."]},
                auto_research=False,
            )
        self.assertEqual(len(calls), 2)
        self.assertIn("CORRECTION REQUIRED", calls[1])
        self.assertEqual(sb["topic"], "Nubank MCP Server for AI Agents")
        self.assertTrue(sb["topicAlignment"]["ok"])


class ExplainerVoiceAndSfxTests(unittest.TestCase):
    def test_alignment_chars_to_words_parses_voicestudio_timestamps(self):
        alignment = {
            "characters": list("Hi AI"),
            "character_start_times_seconds": [0.0, 0.1, 0.2, 0.3, 0.4],
            "character_end_times_seconds": [0.1, 0.2, 0.3, 0.4, 0.55],
        }
        words = explainer_tts._alignment_chars_to_words(alignment)
        self.assertEqual(len(words), 2)
        self.assertEqual(words[0]["word"], "Hi")
        self.assertEqual(words[1]["word"], "AI")
        self.assertAlmostEqual(words[1]["end"], 0.55, places=2)

    def test_procedural_sfx_builds_valid_wav(self):
        with tempfile.TemporaryDirectory() as tmp:
            out_wav = explainer_sfx.build_sound_design_track(
                [{"startSec": 0.0, "visualType": "hook_hero"}, {"startSec": 3.0, "visualType": "bar_chart"}],
                6.0,
                Path(tmp) / "sfx.wav",
                mode="studio",
            )
            self.assertTrue(out_wav.is_file())
            self.assertGreater(out_wav.stat().st_size, 100_000)


class ExplainerStylesAndDirectorTests(unittest.TestCase):
    def test_short_format_clamps_scene_count_and_words(self):
        raw = {
            "topic": "Too Long Draft",
            "hookOptions": ["Why did 6 tiny AI bots replace a $15,000 agency in 30 days?"],
            "scenes": [
                {
                    "visualType": "hook_hero" if i == 0 else ("takeaway_close" if i == 15 else "stat_counter"),
                    "headline": f"Beat {i}",
                    "narration": " ".join([f"word{j}" for j in range(36)]),
                    "data": {},
                }
                for i in range(16)
            ],
        }
        sb = explainer_ai.normalize_storyboard(raw, topic="Too Long Draft", category="ai", fmt="short")
        self.assertEqual(sb["format"], "short")
        self.assertLessEqual(len(sb["scenes"]), 12)
        self.assertEqual(sb["scenes"][0]["visualType"], "hook_hero")
        self.assertEqual(sb["scenes"][-1]["visualType"], "takeaway_close")
        self.assertLessEqual(sb["wordCount"], 275)

    def test_all_nine_youtube_styles_compile_cleanly(self):
        raw = {
            "topic": "Why AI Agents Beat Chatbots",
            "hookOptions": [
                "Why are you still copying prompts when an AI agent finishes the build in 90 seconds?"
            ],
            "scenes": [
                {"chapter": "Hook", "visualType": "hook_hero", "mood": "excited", "kicker": "AI AGENTS", "headline": "Chatbots vs Agents", "subtext": "The loop changes everything", "narration": "Why are you still copying prompts when an AI agent finishes the build in 90 seconds?", "data": {"badge": "AI", "highlight": "Agents", "metric": "10x"}},
                {"chapter": "Data", "visualType": "bar_chart", "mood": "pointing", "kicker": "DATA", "headline": "Completion Rate", "narration": "Tool calling agents complete far more multi-step engineering tasks.", "data": {"bars": [{"label": "Chat", "value": 24, "display": "24%"}, {"label": "Agent", "value": 89, "display": "89%", "highlight": True}]}},
                {"chapter": "Close", "visualType": "takeaway_close", "mood": "celebrating", "kicker": "TAKEAWAY", "headline": "Wire Tools Not Prompts", "narration": "Wire your AI into deterministic verification loops.", "data": {"takeaway": "Wire AI into real verification loops.", "cta": "Follow for AI builds"}},
            ],
        }
        all_styles = ("editorial-reel", "zach-3d", "stick-figure", "cinematic-board", "vox-collage", "kurzgesagt", "dan-koe", "fireship-tech", "3d-breakdown")
        for style_id in all_styles:
            sb = explainer_ai.normalize_storyboard(
                raw, topic=raw["topic"], category="ai", fmt="short", style=style_id
            )
            self.assertEqual(sb["style"], style_id)
            with tempfile.TemporaryDirectory() as tmp:
                tmp_path = Path(tmp)
                dummy_audio = tmp_path / "voiceover.mp3"
                dummy_audio.write_bytes(b"ID3")
                timed_scenes = []
                words = []
                t = 0.0
                for sc in sb["scenes"]:
                    sc_words = explainer_tts.proportional_word_timings(sc["narration"], 4.0, start_offset=t)
                    words.extend(sc_words)
                    timed_scenes.append({**sc, "startSec": t, "endSec": t + 4.2, "durationSec": 4.2, "words": sc_words})
                    t += 4.2
                timing = {"audioFile": str(dummy_audio), "totalDurationSec": t, "scenes": timed_scenes, "words": words}

                proj = explainer_render.compile_hyperframes_project(tmp_path / "proj", sb, timing, caption_style="kinetic")
                index_html = (proj / "index.html").read_text(encoding="utf-8")
                self.assertIn('data-width="1080"', index_html)
                self.assertIn('data-height="1920"', index_html)
                sc1 = (proj / "compositions" / "scene_01.html").read_text(encoding="utf-8")
                self.assertIn('window.__timelines["scene_01"] = tl;', sc1)
                self.assertIn("tl.seek(0);", sc1)

                thumb = explainer_render.compile_thumbnail_project(
                    tmp_path / "thumb",
                    {"headline": "AGENTS WIN", "subtext": "Why loops beat chat", "badge": "AI", "metric": "10x"},
                    style_id,
                )
                thumb_html = (thumb / "index.html").read_text(encoding="utf-8")
                self.assertIn("data-no-timeline", thumb_html)

    def test_director_static_validator_blocks_nondeterministic_code(self):
        bad_tpl = "<template><div id='root'></div><script>const x = Math.random(); window.__timelines['scene_01']=tl; tl.seek(0);</script></template>"
        ok, issues = explainer_director.validate_scene_template(bad_tpl, "scene_01")
        self.assertFalse(ok)
        self.assertTrue(any("Math.random" in msg for msg in issues))

    def test_produce_explainer_falls_back_when_seo_provider_fails(self):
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

            def fake_render(proj_dir, output_mp4, **kwargs):
                Path(output_mp4).write_bytes(b"\x00\x00\x00\x18ftypmp42")
                return Path(output_mp4)

            def fake_thumb(thumb_dir, output_png):
                Path(output_png).write_bytes(b"\x89PNG\r\n\x1a\n")
                return Path(output_png)

            with mock.patch.object(explainer_ai, "package_explainer", side_effect=RuntimeError("Grok Build failed")), \
                 mock.patch.object(explainer_render, "check_project", return_value={"exitCode": 0, "report": {"ok": True}}), \
                 mock.patch.object(explainer_render, "render_project", side_effect=fake_render), \
                 mock.patch.object(explainer_render, "render_thumbnail", side_effect=fake_thumb):
                result = explainer.produce_explainer(
                    topic=storyboard["topic"],
                    provider="codex",
                    seo_provider="grok",
                    category="finance",
                    fmt="short",
                    style="cinematic-board",
                    presenter="explainer-guy",
                    sound_design="studio",
                    storyboard_override=storyboard,
                    job_id="b" * 32,
                    output_dir=out_root,
                    force_offline_tts=True,
                )

            self.assertTrue(Path(result["video"]).is_file())
            self.assertTrue(Path(result["meta"]).is_file())
            meta = json.loads(Path(result["meta"]).read_text(encoding="utf-8"))
            self.assertEqual(meta["explainer"]["format"], "short")
            self.assertEqual(meta["explainer"]["style"], "cinematic-board")
            self.assertEqual(meta["explainer"]["theme"], "cinematic-board")

    def test_multi_skill_shot_planner_and_viral_ass_captions(self):
        storyboard = {
            "topic": "1ms Physics Trap",
            "category": "ai",
            "style": "editorial-reel",
            "scenes": [
                {"visualType": "hook_hero", "headline": "1ms Physics Trap", "subtext": "$10B chips", "durationSec": 4.5},
                {"visualType": "bar_chart", "headline": "Black Market Growth", "metricValue": "$10B", "durationSec": 4.2},
                {"visualType": "process_flow", "headline": "3nm Silicon Vault", "bullets": ["Coldplate: copper", "HBM3e: 141GB", "Die: 3nm"], "durationSec": 4.8},
                {"visualType": "timeline_steps", "headline": "Singapore Fiber", "durationSec": 4.4},
                {"visualType": "takeaway_close", "headline": "Einstein Enforces It", "durationSec": 4.1},
            ],
        }
        shots = explainer_anim_skills.build_skill_shots_from_storyboard(storyboard, {"scenes": storyboard["scenes"]})
        self.assertEqual(len(shots), 5)
        self.assertEqual(shots[0]["skill"], "vox")
        self.assertEqual(shots[1]["skill"], "graph")
        self.assertEqual(shots[2]["skill"], "breakdown")
        self.assertEqual(shots[3]["skill"], "map-route")
        self.assertEqual(shots[4]["skill"], "anthropic")

        # Verify distinct visual styles enforce single-world cohesion (zero template cross-contamination!)
        vox_shots = explainer_anim_skills.build_skill_shots_from_storyboard(
            {**storyboard, "style": "vox-collage"}, {"scenes": storyboard["scenes"]}
        )
        self.assertFalse(any(s["skill"] in ("breakdown", "dan-koe") for s in vox_shots))

        dk_shots = explainer_anim_skills.build_skill_shots_from_storyboard(
            {**storyboard, "style": "dan-koe"}, {"scenes": storyboard["scenes"]}
        )
        self.assertFalse(any(s["skill"] in ("vox", "breakdown", "map-route") for s in dk_shots))

        with tempfile.TemporaryDirectory() as tmp:
            ass_path = explainer_anim_skills.build_ass_viral_captions(
                [
                    {"word": "Smugglers", "start": 0.0, "end": 0.4},
                    {"word": "cannot", "start": 0.4, "end": 0.8},
                    {"word": "beat", "start": 0.8, "end": 1.1},
                    {"word": "light.", "start": 1.1, "end": 1.5},
                ],
                Path(tmp) / "captions.ass",
            )
            ass_text = ass_path.read_text(encoding="utf-8")
            self.assertIn("PlayResX: 1080", ass_text)
            self.assertIn("PlayResY: 1920", ass_text)
            self.assertIn("SMUGGLERS", ass_text)
            self.assertIn(r"\c&H0047E0FF&", ass_text)


if __name__ == "__main__":
    unittest.main()
