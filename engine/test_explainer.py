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

    def test_a_subject_that_needs_a_lesson_first_ranks_below_one_that_needs_none(self):
        idea = lambda topic, pull, lessons: {"topic": topic, "hook": "He grabs the rope and it snaps in his hand.", "angle": "a", "visualHook": "v", "stake": "s", "secret": "x",
                                             "mustExplain": lessons, "why": "w", "pull": pull, "keyFacts": ["f"], "sources": []}
        answer = {"topics": [idea("Why forty phones died at once", 84, ["cooling", "vent", "chip", "cover"]), idea("How one photo gave him away", 78, [])]}
        with mock.patch.object(explainer_ai.clip_ai, "ask", return_value=answer):
            found = explainer_ai.research_topics("codex", category="tech", use_youtube=False, use_last30days=False)["topics"]
        self.assertEqual([t["topic"] for t in found], ["How one photo gave him away", "Why forty phones died at once"])
        self.assertEqual([t["hookScore"] for t in found], [78, 60])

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

    def test_plan_uses_supplied_series_and_explicit_phone_cue(self):
        points = [{"label": "Start", "value": 100}, {"label": "Loss", "value": 50},
                  {"label": "Gain", "value": 75}]
        scenes = [
            {"visualType": "process_flow", "headline": "Inside a phone", "durationSec": 1.2},
            {"visualType": "line_chart", "headline": "Balance", "data": {"points": points, "unit": "$"}},
            {"visualType": "bar_chart", "headline": "No figures supplied"},
        ]
        shots = explainer_anim_skills.build_skill_shots_from_storyboard(
            {"style": "3d-breakdown"}, {"scenes": scenes})
        self.assertEqual([shot["skill"] for shot in shots], ["breakdown", "graph", "study"])
        self.assertEqual(shots[0]["duration"], 1.2)
        self.assertEqual(shots[1]["spec"]["values"], [100, 50, 75])
        self.assertEqual(shots[1]["spec"]["prefix"], "$")
        self.assertEqual(shots[2]["spec"]["scenes"][0]["data"], {})
        points[-1]["display"] = "$75B"
        self.assertIsNone(explainer_anim_skills._graph_spec(scenes[1], True))

    def test_missing_or_partial_data_never_creates_a_sample_claim(self):
        for kind in ("comparison_split", "process_flow", "timeline_steps", "code_terminal",
                     "bar_chart", "line_chart", "stat_counter"):
            sb = explainer_ai.normalize_storyboard(
                {"scenes": [{"narration": "Where does it go?", "visualType": kind},
                            {"narration": "Follow the path back to its source."}]},
                topic="Where does it go?", category="ai", fmt="short")
            self.assertEqual(sb["scenes"][0]["visualType"], "hook_hero", kind)
        normalize = explainer_ai._normalize_scene_data
        self.assertEqual(normalize("stat_counter", {"value": 0}, "Title", "")["value"], "0")
        first = {"label": "A", "value": 0}
        for invalid in ([], [first], [first, {}], [first, {"label": "B", "value": "NaN"}],
                        [first, {"label": "B", "value": float("inf")}], [first, {"value": 5}]):
            self.assertEqual(normalize("line_chart", {"points": invalid}, "Title", ""), {})
        data = normalize("line_chart", {"points": [first, {"label":"B", "value": -5}]}, "Title", "")
        self.assertEqual([p["value"] for p in data["points"]], [0, -5])
        self.assertIsNone(explainer_anim_skills._graph_spec({"visualType":"line_chart","data":data}, False))

    def test_bar_layout_keeps_zero_and_small_values_proportional(self):
        for values, expected in [
            ([0, 0], [(0, 0), (0, 0)]),
            ([1, 100], [(0, 1), (0, 100)]),
            ([-50, 0, 50], [(0, 50), (50, 0), (50, 50)]),
        ]:
            layout = explainer_render._bar_layout([{"value": x} for x in values])
            self.assertEqual([(x, w) for _, x, w in layout], expected)

    def test_alignment_preserves_script_and_following_word_after_number(self):
        words = [{"word": "$25", "start": 0, "end": .8}, {"word": "left", "start": .8, "end": 1}]
        tokens = "twenty five dollars left.".split()
        aligned = explainer_tts._align_script_tokens(tokens, words)
        self.assertEqual([w["word"] for w in aligned], tokens)
        self.assertEqual(aligned[-1]["start"], .8)
        aligned = explainer_tts._align_script_tokens(["just", "$25", "left"], words)
        self.assertTrue(all(a["end"] <= b["start"] for a, b in zip(aligned, aligned[1:])))
        self.assertEqual(words[0]["start"], 0)

    def test_bundled_studies_have_matching_stages_and_sources(self):
        for name in explainer_anim_skills.STUDIES:
            root = Path(__file__).parent
            study = json.loads((root / "studies" / f"{name}.json").read_text())
            self.assertEqual(len(study["scenes"]), 7)
            self.assertTrue(study["source"].startswith("https://"))
            self.assertTrue((root / "skill_templates" / "studies" / f"{name}.js").is_file())
        with self.assertRaises(ValueError):
            explainer_anim_skills.prepare_study("../other", None, {}, "off")

    def test_zipper_actions_track_the_script_and_keep_supplied_diagrams(self):
        scenes = [{"headline": title, "visualType": "hook_hero"} for title in
                  ("Pull the teeth sideways", "Slide the slider down", "Reveal the hidden channel",
                   "Interlocking teeth", "Reverse the wedge")]
        scenes.append({"headline": "Slider teeth", "visualType": "process_flow",
                       "data": {"steps": [{"title": "Enter"}, {"title": "Lock"}]}})
        shots = explainer_anim_skills.build_skill_shots_from_storyboard(
            {"topic": "How a zipper works", "style": "zach-3d", "scenes": scenes}, {})
        self.assertEqual([s["spec"].get("action") for s in shots], [0, 1, 2, 4, 5, None])
        self.assertEqual(shots[-1]["spec"]["scenes"][0]["data"], scenes[-1]["data"])

    def test_user_authored_scene_types_and_narration_survive_normalization(self):
        examples = {
            "hook_hero": {"parts": ["Read", "Count"]},
            "stat_counter": {"value": 0},
            "line_chart": {"points": [{"label": "First", "value": 0}, {"label": "Next", "value": 7}]},
            "bar_chart": {"bars": [{"label": "First", "value": -1}, {"label": "Next", "value": 7}]},
            "comparison_split": {"left": {"title": "A", "points": ["A1"]}, "right": {"title": "B", "points": ["B1"]}},
            "process_flow": {"steps": [{"title": "Start"}, {"title": "Finish"}]},
            "timeline_steps": {"events": [{"date": "Mon", "title": "First"}, {"date": "Tue", "title": "Next"}]},
            "code_terminal": {"lines": ["print(12)"]}, "quote_callout": {"quote": "Here"},
            "takeaway_close": {"takeaway": "Done"},
        }
        narration = "Hey guys, this is my exact line."
        raw = {"userEdited": True, "scenes": [
            {"visualType": key, "headline": "Data", "narration": narration, "data": data}
            for key, data in examples.items()]}
        board = explainer_ai.normalize_storyboard(raw, topic="Data", fmt="quick")
        self.assertEqual([s["visualType"] for s in board["scenes"]], list(examples))
        self.assertEqual(board["scenes"][0]["narration"], narration)
        self.assertEqual(board["scenes"][0]["data"]["parts"], ["Read", "Count"])
        self.assertEqual(board["scenes"][1]["data"]["value"], "0")
        raw["scenes"][3]["data"]["bars"].pop()
        with self.assertRaisesRegex(ValueError, "Scene 4 needs valid bar_chart"):
            explainer.produce_explainer(topic="Data", provider="local", storyboard_override=raw, frames_only=True)

    def test_still_review_uses_approved_text_and_bundled_cues_without_creating_a_clip(self):
        study = json.loads((Path(__file__).parent / "studies/gears.json").read_text())
        study["scenes"][0].update(narration="Look at these two marks.", sound=[])
        with tempfile.TemporaryDirectory() as tmp, \
                mock.patch.object(explainer_anim_skills, "is_available", return_value=True), \
                mock.patch.object(explainer_anim_skills, "storyboard_frames", return_value=["frame"]) as frames, \
                mock.patch.object(explainer_tts, "synthesize_storyboard_audio") as speak:
            result = explainer.produce_explainer(topic="", provider="local", storyboard_override=study,
                                                frames_only=True, output_dir=tmp)
            self.assertEqual(result, ["frame"])
            first = frames.call_args.args[0]["scenes"][0]
            self.assertEqual(first["narration"], "Look at these two marks.")
            self.assertTrue(first["sound"])
            speak.assert_not_called()
            self.assertFalse(list(Path(tmp).iterdir()))
            study["scenes"].pop()
            with self.assertRaisesRegex(ValueError, "all seven"):
                explainer.produce_explainer(topic="", provider="local", storyboard_override=study, frames_only=True)

    def test_quick_scout_includes_short_clips_and_handles_no_results(self):
        with mock.patch.object(explainer_ai.finder, "find_videos", return_value={"videos": []}) as find, \
                mock.patch.object(explainer_ai.explainer_research, "proven_shorts", return_value=[]), \
                mock.patch.object(explainer_ai.clip_ai, "ask") as ask:
            result = explainer_ai.research_topics("test", fmt="quick", use_last30days=False)
        options = find.call_args.args[0]
        self.assertLessEqual(options["minDuration"], 24)
        self.assertLessEqual(options["maxDuration"], 60)
        self.assertEqual(options["maxAgeDays"], 30)
        self.assertEqual(result["topics"], [])
        ask.assert_not_called()

    def test_last30days_extracts_evidence_only(self):
        header = "## Ranked Evidence Clusters\n"
        data = "Source from this month\n   - URL: [example](https://example.com/)\n"
        with mock.patch.object(explainer_research, "_find_last30days_script", return_value="skill.py"), \
                mock.patch.object(subprocess, "run") as run:
            run.return_value = subprocess.CompletedProcess([], 0, stdout=header + data + "## Stats\n" + "x"*100)
            self.assertEqual(explainer_research.run_last30days_cli("AI"), data.strip())
            self.assertIn("--auto-resolve", run.call_args.args[0])
            run.return_value = subprocess.CompletedProcess([], 0, stdout=header + "Nothing solid this window"+"x"*150)
            self.assertEqual(explainer_research.run_last30days_cli("AI"), "")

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
        self.assertEqual([shot["skill"] for shot in shots], ["study"] * 5)
        self.assertEqual(shots[1]["spec"]["scenes"][0]["metricValue"], "$10B")
        self.assertNotIn("values", shots[1]["spec"])
        self.assertNotIn("Tibet", json.dumps(shots))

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


class AuditRegressionTests(unittest.TestCase):
    def test_title_score_handles_acronyms_and_devanagari(self):
        acro = skills.title_score("How NASA Built an AI! API for LLM in 2026", "New chip inside")
        self.assertFalse(any(k == "shouting" for k, _ in acro["issues"]))
        hi = skills.title_score("भारत में 5 पैसे बचाने के नियम", "भारत पैसे")
        self.assertTrue(any(k == "duplicate" for k, _ in hi["issues"]))
        too_many = skills.title_score("Why 5 bridges fell", "one two three four five")
        msg = dict(too_many["issues"]).get("thumb-length", "")
        self.assertIn("four is the ceiling", msg)

    def test_hook_score_concrete_currency_duration_and_proper_nouns(self):
        rich = skills.hook_score("You lose $2B in 20 seconds when 50% drops — why?")
        self.assertGreaterEqual(rich["properties"]["SPECIFICITY"], 90)
        shouting = skills.hook_score("stop now. Here I go THIS IS LOUD")
        self.assertEqual(shouting["properties"]["SPECIFICITY"], 34)

    def test_build_chapters_guards_bad_start_and_zero_duration(self):
        res = skills.build_chapters([
            {"title": "Start", "startSec": 0},
            {"title": "Broken", "startSec": "not-a-number"},
            {"title": "Middle", "startSec": 25},
            {"title": "End", "startSec": 60},
        ], total_duration=0)
        self.assertTrue(res["valid"])
        self.assertEqual(len(res["chapters"]), 3)

        bad_offset = skills.build_chapters([
            {"title": "Late Start", "startSec": 20},
            {"title": "Middle", "startSec": 45},
            {"title": "End", "startSec": 70},
        ], total_duration=100)
        self.assertFalse(bad_offset["valid"])

    def test_studio_voice_spoken_units_ranges_and_devanagari(self):
        import studio_voice
        say = lambda text: " ".join(w for _, ws in studio_voice.spoken(text) for w in ws)
        self.assertIn("miles an hour", say("671 million mph"))
        self.assertIn("gigabytes", say("500 GB"))
        self.assertIn("megawatts", say("100 MW"))
        self.assertIn("to", say("1,000-2,000"))
        self.assertIn("two thousand fifty meters", say("2050 meters"))
        self.assertIn("forty times", say("40×"))
        self.assertIn("five p m", say("5pm").lower())
        self.assertIn("one half", say("1/2"))
        self.assertEqual(studio_voice._plain(["भारत", "में", "पैसा"]), ["भारत", "में", "पैसा"])

    def test_claude_agent_antigravity_sandboxes_tools_and_forwards_effort(self):
        import claude_agent
        deny_all = json.loads(claude_agent._agy_settings(""))
        self.assertIn("command(*)", deny_all["permissions"]["deny"])
        self.assertIn("read_file(*)", deny_all["permissions"]["deny"])
        self.assertIn("write_file(*)", deny_all["permissions"]["deny"])
        read_only = json.loads(claude_agent._agy_settings("Read"))
        self.assertNotIn("read_file(*)", read_only["permissions"]["deny"])
        self.assertIn("write_file(*)", read_only["permissions"]["deny"])
        self.assertIn("command(*)", read_only["permissions"]["deny"])
        self.assertEqual(claude_agent._agy_settings("Read,Edit,Write,Bash"), "")

    def test_explainer_research_detects_yt_skills_and_blocks_private_ips(self):
        status = explainer_research.installed_skills_status()
        self.assertEqual(status["ytSkillsCount"], 11)
        for blocked in ("http://127.0.0.1/secret", "https://127.0.0.1/secret", "https://169.254.169.254/latest/meta-data/"):
            with self.assertRaises(ValueError):
                explainer_research.fetch_reference_url(blocked)

    def test_finder_scans_shorts_tab_for_short_max_duration(self):
        import finder
        seen_tabs = []
        def fake_uploads(url, recent, tab="videos"):
            seen_tabs.append(tab)
            return {"name": "Demo", "channelId": None, "url": url, "followers": 0, "videos": [], "median": 0}
        with mock.patch.object(finder, "channel_uploads", side_effect=fake_uploads):
            finder.find_videos({"channels": ["@Demo"], "minDuration": 15, "maxDuration": 120})
        self.assertEqual(seen_tabs, ["shorts", "videos"])


if __name__ == "__main__":
    unittest.main()
