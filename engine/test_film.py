"""Tests for the 3D Film mode: script, narration, direction, packaging and the finished clip."""

import json
import stat
import subprocess
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

import numpy as np

import claude_agent
import clip_ai
import explainer
import explainer_ai
import explainer_film as films
import explainer_research
import film_sound
import studio_voice

LINES = [
    "A man just grabbed the emergency door handle at 35,000 feet.",
    "He pulls with everything he has, and nothing moves.",
    "The door is shaped like a bath plug, wider on the inside.",
    "The air in the cabin leans on it with 24,000 pounds.",
    "On the runway the same handle turns with one hand.",
]


def script(lines=LINES, words=220):
    """A script of about `words` words made from real sentences."""
    out = []
    while sum(len(line.split()) for line in out) < words:
        out.append(lines[len(out) % len(lines)])
    return {"title": "Why You Can't Open a Plane Door ✈️", "notes": "The door is a plug.", "lines": [{"text": text, "show": f"picture {i}"} for i, text in enumerate(out)],
            "facts": [{"claim": "Cabin air presses on the door.", "source": "https://www.faa.gov/doors; https://example.org/plug"}]}


def board(**changes):
    made = films.storyboard_from(films._clean_script(script(), 205, 260), topic="Why plane doors can't open in flight", category="explainer", fmt="short", language="en", voice_id="caramel:female", sound_design="studio")
    return {**made, **changes}


def voice(lines, *_, **__):
    """What studio_voice.narrate returns: half a second per word."""
    words, beats, clock = [], [], 0.0
    for line in lines:
        start = clock
        for word in line["text"].split():
            words.append({"text": word, "start": round(clock, 3), "end": round(clock + 0.4, 3)})
            clock += 0.5
        beats.append({"start": round(start, 3), "end": round(clock - 0.1, 3), "text": line["text"]})
        clock += line.get("pause", 0.1)
    return {"duration": round(clock, 3), "words": words, "beats": beats, "engine": "caramel-2", "voiceId": "caramel:female", "retakes": 1, "doubtful": []}


class ScriptTests(unittest.TestCase):
    def test_script_is_cleaned_and_length_is_enforced(self):
        raw = script()
        raw["lines"][0]["pause"] = 9
        raw["lines"][1] = {"text": "   ", "show": "nothing"}
        clean = films._clean_script(raw, 205, 260)
        self.assertEqual(clean["lines"][0]["pause"], 1.0)
        self.assertEqual(len(clean["lines"]), len(raw["lines"]) - 1)
        with self.assertRaisesRegex(ValueError, "too few lines"):
            films._clean_script({"lines": raw["lines"][:3]}, 205, 260)
        with self.assertRaisesRegex(ValueError, "words; it needs 205 to 260"):
            films._clean_script(script(words=400), 205, 260)

    def test_storyboard_lists_every_source_address(self):
        made = board()
        self.assertEqual(made["researchDossier"]["sources"], ["https://www.faa.gov/doors", "https://example.org/plug"])
        self.assertEqual((made["style"], made["renderMode"], made["presenter"]), ("film-3d", "film", "none"))
        self.assertTrue(all(scene["visualType"] == "film" and scene["show"] for scene in made["scenes"]))

    def test_edited_script_keeps_the_persons_words(self):
        mine = board()
        mine["scenes"] = [{"narration": "  My own   first line. ", "show": "my picture", "pause": 5}, {"narration": "Second."}, {"narration": "Third."}]
        story = films.edited(mine, topic="Plane doors", category="explainer")
        self.assertEqual([scene["narration"] for scene in story["scenes"]], ["My own first line.", "Second.", "Third."])
        self.assertEqual(story["scenes"][0]["pause"], 1.2)
        self.assertEqual(story["researchDossier"], mine["researchDossier"])
        self.assertTrue(story["userEdited"])

    def test_edited_script_explains_what_is_wrong(self):
        mine = board()
        for scenes, message in (([{"narration": "One."}, {"narration": ""}, {"narration": "Three."}], "Line 2 has no narration"),
                                ([{"narration": "One."}] * 2, "3 to 45 lines"), ([{"narration": "word " * 150}] * 3, "Keep it under 400")):
            with self.assertRaisesRegex(ValueError, message):
                films.edited({**mine, "scenes": scenes})

    def test_other_ai_tools_get_one_chance_to_fix_the_length(self):
        with mock.patch.object(clip_ai, "ask", side_effect=[script(words=60), script()]) as ask:
            made = films.write_script("codex", "Plane doors", say=lambda text: None)
        self.assertGreaterEqual(made["words"], 205)
        self.assertIn("refused", ask.call_args_list[1].args[1])

    def test_claude_draft_survives_a_bad_edit(self):
        answers = [{"data": script()}, {"data": {"lines": []}}]
        with mock.patch.object(films, "claude", side_effect=answers):
            self.assertGreaterEqual(films.write_script("claude", "Plane doors", say=lambda text: None)["words"], 205)


class PackageTests(unittest.TestCase):
    ANSWER = {"title": "Why Can't You Open a Plane Door Mid-Flight? ✈️", "titleOptions": ["What Holds a Plane Door Shut? 🚪", "What Holds a Plane Door Shut? 🚪"], "description": "How a plug door works.",
              "tags": ["plane door", "aviation"], "searchOptions": ["can you open a plane door"], "hookText": "It can't open", "xPost": "The door is a plug.", "firstComment": "Would you sit next to it?"}

    def test_package_has_the_studio_shape_and_the_sources(self):
        with mock.patch.object(clip_ai, "ask", return_value=dict(self.ANSWER)):
            made = films.package("claude", board())
        self.assertEqual(made["title"], self.ANSWER["title"])
        self.assertIn("Sources:\nhttps://www.faa.gov/doors", made["description"])
        self.assertEqual([set(item) for item in made["packaging"]["alternatives"]], [{"title", "score"}])
        self.assertEqual(made["searchQuery"], "can you open a plane door")

    def test_an_answer_without_a_title_is_refused(self):
        for answer in ({**self.ANSWER, "title": " "}, []):
            with mock.patch.object(clip_ai, "ask", return_value=answer), self.assertRaises((ValueError, AttributeError)):
                films.package("claude", board())


class RecordTests(unittest.TestCase):
    def test_a_recording_is_reused_until_the_words_change(self):
        with tempfile.TemporaryDirectory() as temp, mock.patch.object(Path, "home", return_value=Path(temp)), mock.patch.object(studio_voice, "narrate", side_effect=voice) as narrate:
            folder = Path(temp) / "film"
            narrate.side_effect = lambda lines, out, **kw: (Path(out).write_bytes(b"RIFF"), voice(lines))[1]
            timing = films.record(board(), temp, say=lambda text: None)
            (folder / "crew.json").write_text("{}")
            films.record(board(), temp, say=lambda text: None)
            self.assertEqual(narrate.call_count, 1)
            self.assertTrue((folder / "crew.json").is_file())
            changed = board()
            changed["scenes"][0]["narration"] = "Something else happens now."
            films.record(changed, temp, say=lambda text: None)
            self.assertEqual(narrate.call_count, 2)
            self.assertFalse((folder / "crew.json").exists(), "new narration needs new direction")

            data = json.loads((folder / "data.json").read_text())
            self.assertEqual(data["captions"], "bold")
            text = (folder / "script.md").read_text()
            self.assertIn("Picture idea: picture 1", text)
            self.assertIn("Get this right: The door is a plug.", text)
        self.assertEqual(sum(len(scene["words"]) for scene in timing["scenes"]), len(timing["words"]))
        self.assertAlmostEqual(timing["scenes"][-1]["endSec"], timing["totalDurationSec"], places=2)
        for a, b in zip(timing["scenes"], timing["scenes"][1:]):
            self.assertAlmostEqual(a["endSec"], b["startSec"], places=2)

    def test_films_take_turns_with_the_graphics_memory(self):
        said, order = [], []
        with tempfile.TemporaryDirectory() as temp, mock.patch.object(Path, "home", return_value=Path(temp)):
            def second():
                with films._one_at_a_time(said.append):
                    order.append("second")
            with films._one_at_a_time(lambda text: self.fail("the first film never waits")):
                worker = threading.Thread(target=second)
                worker.start()
                time.sleep(0.3)
                order.append("first")
            worker.join(timeout=5)
        self.assertEqual(order, ["first", "second"])
        self.assertEqual(said, ["Waiting for another film to finish this step"])


class DirectionTests(unittest.TestCase):
    """The crew without a real model or renderer."""

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name) / "film"
        self.folder.mkdir()
        self.said, self.asked = [], []
        self.checks = []  # answers of `film check`, last one repeats
        self.reviews = [{"score": 6, "verdict": "Good start.", "problems": [{"shot": 3, "problem": "too dark", "fix": "add a key light"}]}]
        self.lost = False

        def film(command, *_, **__):
            if command == "check":
                answer = self.checks.pop(0) if len(self.checks) > 1 else self.checks[0] if self.checks else {"problems": [], "shots": 40, "averageShot": 1.9}
                if isinstance(answer, Exception):
                    raise answer
                return answer
            return "CATALOG" if command == "catalog" else {"sheets": ["/x/sheet-1.jpg"], "shots": [{"shot": 1, "at": 0.0}]}

        def claude(prompt, *, session="", resume=False, schema=None, **_):
            if schema:
                return {"data": self.reviews.pop(0), "cost": 0.5, "turns": 2, "text": "", "session": ""}
            self.asked.append((prompt, resume, session))
            if resume and self.lost:
                self.lost = False
                raise claude_agent.SessionLost("gone")
            (self.folder / "film.js").write_text("export default k => k.shot('a')")
            return {"data": None, "cost": 2.0 * len(self.asked), "turns": 30,  # like the CLI: the whole session so far
                     "text": "Best: 1", "session": session}

        for name, fake in (("film", film), ("claude", claude)):
            patch = mock.patch.object(films, name, side_effect=fake)
            patch.start()
            self.addCleanup(patch.stop)

    def crew(self):
        return json.loads((self.folder / "crew.json").read_text())

    def test_first_cut_review_and_fix_in_one_conversation(self):
        made = films.direct("claude", self.folder, rounds=1, say=self.said.append)
        first, fix = self.asked
        self.assertTrue(first[0].startswith("You are the director"))
        self.assertFalse(first[1])
        self.assertIn("Shot 3: too dark Fix: add a key light", fix[0])
        self.assertTrue(fix[1])
        self.assertEqual(first[2], fix[2])
        self.assertEqual((made["cost"], made["turns"], made["shots"]), (4.0, 60, 40))
        self.assertEqual(made["reviews"][0]["score"], 6)
        self.assertIn("Viewer score: 6/10", self.said)
        # A job that starts again has nothing left to do.
        films.direct("claude", self.folder, rounds=1, say=self.said.append)
        self.assertEqual(len(self.asked), 2)

    def test_a_stopped_director_picks_up_the_same_conversation(self):
        (self.folder / "crew.json").write_text(json.dumps({"session": "abc", "started": True, "directed": False, "reviews": []}))
        (self.folder / "shots.md").write_text("plan")
        films.direct("claude", self.folder, rounds=0, say=self.said.append)
        self.assertEqual(self.asked[0], (films.CONTINUE, True, "abc"))
        self.assertIn("Picking up where it stopped", self.said)
        self.assertTrue(self.crew()["directed"])

    def test_a_film_stopped_while_fixing_still_works_off_the_review(self):
        (self.folder / "film.js").write_text("export default k => k.shot('a')")
        review = {"score": 6, "verdict": "Good start.", "open": True, "problems": [{"shot": 9, "problem": "empty", "fix": "fill it"}]}
        (self.folder / "crew.json").write_text(json.dumps({"session": "abc", "started": True, "directed": True, "reviews": [review]}))
        films.direct("claude", self.folder, rounds=1, say=self.said.append)
        self.assertEqual(len(self.asked), 1)
        self.assertIn("Shot 9: empty Fix: fill it", self.asked[0][0])
        self.assertNotIn("open", self.crew()["reviews"][0])
        self.assertNotIn("A first-time viewer is watching the film", self.said)
        films.direct("claude", self.folder, rounds=1, say=self.said.append)
        self.assertEqual(len(self.asked), 1, "nothing is fixed twice")

    def test_a_director_stopped_before_planning_starts_fresh(self):
        (self.folder / "crew.json").write_text(json.dumps({"session": "abc", "started": True}))
        films.direct("claude", self.folder, rounds=0, say=self.said.append)
        self.assertFalse(self.asked[0][1])
        self.assertNotEqual(self.asked[0][2], "abc")

    def test_changes_go_to_the_same_director_or_to_a_new_one_who_studies_the_film(self):
        films.direct("claude", self.folder, rounds=0, say=self.said.append)
        films.revise(self.folder, "Make shot 7 brighter", say=self.said.append)
        self.assertTrue(self.asked[-1][1])
        self.assertIn("Make shot 7 brighter", self.asked[-1][0])
        self.lost = True
        films.revise(self.folder, "Slower ending", say=self.said.append)
        prompt, resumed, session = self.asked[-1]
        self.assertTrue(prompt.startswith(films.TAKE_OVER) and "Slower ending" in prompt)
        self.assertFalse(resumed)
        self.assertEqual(self.crew()["session"], session)

    def test_the_check_is_repaired_and_a_broken_film_is_never_accepted(self):
        self.checks = [{"problems": ["Shot 2 is black"]}, {"problems": [], "shots": 40, "averageShot": 1.9}]
        films.direct("claude", self.folder, rounds=0, say=self.said.append)
        self.assertIn("- Shot 2 is black", self.asked[-1][0])
        self.checks = [RuntimeError("film.js: x is not defined")]
        with self.assertRaisesRegex(RuntimeError, "could not be finished: film.js: x is not defined"):
            films._checked(self.folder, lambda text: None, say=self.said.append)
        self.checks = [{"problems": ["Shot 9 is a little long"]}]
        self.assertEqual(films._checked(self.folder, lambda text: None, say=self.said.append)["problems"], ["Shot 9 is a little long"])

    def test_other_ai_tools_write_the_film_from_the_check_report(self):
        (self.folder / "script.md").write_text("script")
        (self.folder / "data.json").write_text('{"words": [{"text": "door"}]}')
        self.checks = [{"problems": ["Shot 2 is black"], "shots": 9, "averageShot": 2}, {"problems": [], "shots": 9, "averageShot": 2}]
        with mock.patch.object(clip_ai, "ask", side_effect=[{"film": ""}, {"film": "k.shot(1)"}, {"film": "k.shot(2)"}]) as ask:
            made = films.direct("codex", self.folder, say=self.said.append)
        self.assertEqual((made["model"], made["turns"], (self.folder / "film.js").read_text()), ("codex", 3, "k.shot(2)"))
        self.assertIn("Shot 2 is black", ask.call_args_list[2].args[1])


class ClaudeWorkerTests(unittest.TestCase):
    """claude_agent.claude against a small stand-in for the CLI."""

    def run_with(self, body, **options):
        with tempfile.TemporaryDirectory() as temp:
            cli = Path(temp) / "claude"
            cli.write_text("#!/usr/bin/env python3\nimport json, sys, time\nprompt = sys.stdin.read()\nsay = lambda **e: print(json.dumps(e), flush=True)\n" + body, encoding="utf-8")
            cli.chmod(cli.stat().st_mode | stat.S_IEXEC)
            with mock.patch.object(clip_ai, "command_for", return_value=[str(cli)]):
                return claude_agent.claude("hello", cwd=temp, **options)

    def test_answer_cost_and_progress(self):
        seen = []
        made = self.run_with("print('noise')\nsay(type='assistant', message={'content': [{'type': 'tool_use', 'name': 'Read', 'input': {'file_path': 'a'}}]})\n"
                             "say(type='result', subtype='success', result=prompt.upper(), structured_output={'ok': '--resume' in sys.argv}, session_id='s1', total_cost_usd=1.234, num_turns=4)",
                             session="s1", resume=True, on_event=lambda name, data: seen.append((name, data)))
        self.assertEqual(made, {"text": "HELLO", "data": {"ok": True}, "session": "s1", "cost": 1.23, "turns": 4})
        self.assertEqual(seen, [("Read", {"file_path": "a"})])

    def test_a_deleted_conversation_is_told_apart_from_a_failure(self):
        gone = "print('No conversation found with session ID: s1', file=sys.stderr)\nsys.exit(1)"
        with self.assertRaises(claude_agent.SessionLost):
            self.run_with(gone, session="s1", resume=True)
        with self.assertRaisesRegex(RuntimeError, "usage limit"):
            self.run_with("say(type='result', subtype='success', is_error=True, result=\"You've hit your limit · resets 3pm\")\nsys.exit(1)")

    def test_a_job_that_hangs_is_stopped(self):
        with self.assertRaisesRegex(RuntimeError, "timed out"):
            self.run_with("time.sleep(20)", timeout=0.5)

    def test_antigravity_worker_uses_gemini_neon_high_and_streams_tools(self):
        with tempfile.TemporaryDirectory() as temp:
            cli = Path(temp) / "agy"
            cli.write_text(
                "#!/usr/bin/env python3\nimport json, sys\n"
                "msg = json.loads(sys.stdin.readline())\n"
                "print(json.dumps({'event':'init','conversation_id':'conv-1'}), flush=True)\n"
                "print(json.dumps({'event':'step_update','step_update':{'step_type':'tool','state':'ACTIVE','tool_name':'run_command','tool_info':{'parameters':{'CommandLine':'film check .'}}}}), flush=True)\n"
                "print(json.dumps({'event':'result','result':{'conversation_id':'conv-1','status':'SUCCESS','response':'ok','structured_output':{'model':sys.argv[sys.argv.index('--model')+1],'effort':sys.argv[sys.argv.index('--effort')+1],'prompt':msg['message']['content']},'num_turns':2}}), flush=True)\n",
                encoding="utf-8",
            )
            cli.chmod(cli.stat().st_mode | stat.S_IEXEC)
            seen = []
            with mock.patch.object(clip_ai, "command_for", return_value=[str(cli)]):
                made = claude_agent.antigravity("hello", cwd=temp, schema={"type": "object"}, on_event=lambda n, d: seen.append((n, d)))
            self.assertEqual(made["session"], "conv-1")
            self.assertEqual(made["turns"], 2)
            self.assertEqual(made["data"], {"model": "gemini-4-neon-high", "effort": "high", "prompt": "hello"})
            self.assertEqual(seen, [("run_command", {"CommandLine": "film check ."})])

    def test_female_voice_is_locked_to_kokoro_af_heart(self):
        import explainer_tts
        self.assertEqual(films.default_voice("en"), "kokoro:af_heart")
        for old in ("caramel:female", "kokoro:blend:liora", "kokoro:blend:eve", "kokoro:blend:nova", "kokoro:af_bella", "kokoro:hf_alpha", ""):
            self.assertEqual(explainer_tts.normalize_voice_id(old, "en"), "kokoro:af_heart")
            self.assertEqual(explainer_tts.resolve_voice(old, "en")["id"], "kokoro:af_heart")


class PipelineTests(unittest.TestCase):
    """explainer.py with a film: from a script to a clip in the Library, continued and changed."""

    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.sample = Path(cls.temp.name) / "sample.mp4"
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=108x192:d=1", "-f", "lavfi", "-i", "anullsrc=r=48000", "-shortest", "-pix_fmt", "yuv420p", str(cls.sample)], check=True)

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def setUp(self):
        self.out = Path(tempfile.mkdtemp(dir=self.temp.name))
        self.finished = []

        def finish(folder, out_mp4, thumb_png=None, **options):
            self.finished.append((str(folder), options.get("quality")))
            Path(out_mp4).write_bytes(self.sample.read_bytes())
            Path(thumb_png).write_bytes(b"png")
            return {"renderSec": 60, "frames": 30, "shots": 41, "effects": 12}

        def record(storyboard, project_dir, **_):
            (Path(project_dir) / "film").mkdir(parents=True, exist_ok=True)
            (Path(project_dir) / "film" / "film.js").write_text("film")
            made = voice([{"text": scene["narration"]} for scene in storyboard["scenes"]])
            return {"engines": ["caramel-2"], "totalDurationSec": made["duration"], "scenes": storyboard["scenes"], "words": made["words"], "retakes": 0}

        patches = [mock.patch.object(films, "availability", return_value=(True, "")), mock.patch.object(films, "finish", side_effect=finish), mock.patch.object(films, "record", side_effect=record),
                   mock.patch.object(films, "direct", return_value={"model": "claude-opus-5-6", "shots": 41, "reviews": [{"score": 8}], "cost": 6.5}),
                   mock.patch.object(clip_ai, "ask", return_value=dict(PackageTests.ANSWER)), mock.patch("builtins.print")]
        self.print = [patch.start() for patch in patches][-1]
        for patch in patches:
            self.addCleanup(patch.stop)

    def make(self, job, **options):
        return explainer.produce_explainer(topic="Plane doors", provider="claude", category="explainer", render_mode="film", job_id=job, output_dir=self.out, **options)

    def test_a_script_becomes_a_clip_in_the_library(self):
        made = self.make("a" * 32, storyboard_override=board())
        meta = json.loads(Path(made["meta"]).read_text())
        self.assertTrue((self.out / "clips/ready" / meta["video"]).is_file() and (self.out / "clips/ready" / meta["thumbnail"]).is_file())
        self.assertEqual(meta["title"], PackageTests.ANSWER["title"])
        info = meta["explainer"]
        self.assertEqual((info["renderMode"], info["style"], info["renderEngine"], info["film"]["shots"]), ("film", "film-3d", "film-kit", 41))
        self.assertFalse(list((self.out / "clips/ready").glob(".render-*")))
        stages = [call.args[0] for call in self.print.call_args_list if str(call.args[0]).startswith("Explainer stage")]
        self.assertEqual(stages, [f"Explainer stage: {name}" for name in ("script", "voice", "package", "direct", "render")])

    def test_continuing_uses_the_stopped_films_folder(self):
        first = self.out / "explainers" / f"exp_{'b' * 16}_01"
        first.mkdir(parents=True)
        kept = board()
        kept["scenes"][0]["narration"] = "The stopped film's own first line."
        (first / "storyboard.json").write_text(json.dumps(kept))
        with mock.patch.object(films, "generate", side_effect=AssertionError("the script is already written")):
            made = self.make("c" * 32, resume_job="b" * 32)
        self.assertEqual(Path(made["projectDir"]), first)
        self.assertEqual(made["metadata"]["hook"], "The stopped film's own first line.")
        self.assertEqual(made["clipId"], f"exp_{'c' * 16}_01")

    def test_long_and_frame_checks_are_refused_for_films(self):
        with self.assertRaisesRegex(ValueError, "vertical shorts"):
            self.make("d" * 32, fmt="long", storyboard_override=board())
        with self.assertRaisesRegex(ValueError, "no frames before it is directed"):
            self.make("d" * 32, frames_only=True, storyboard_override=board())

    def test_a_finished_film_is_changed_in_place(self):
        made = self.make("e" * 32, storyboard_override=board(), quality="delivery")
        video = Path(made["video"])
        video.write_bytes(b"old")
        with mock.patch.object(films, "revise") as revise:
            explainer.revise_film(made["meta"], "  Make shot 7   brighter ", job_id="f" * 32)
        self.assertEqual(revise.call_args.args[1], "Make shot 7 brighter")
        self.assertEqual(video.read_bytes(), self.sample.read_bytes())
        meta = json.loads(Path(made["meta"]).read_text())
        self.assertEqual(meta["explainer"]["film"]["changes"], ["Make shot 7 brighter"])
        self.assertEqual(meta["explainer"]["film"]["reviews"], [{"score": 8}])
        self.assertIn("revisedAt", meta)
        self.assertEqual(self.finished[-1][1], "delivery")
        self.assertFalse(list(video.parent.glob(".render-*")))

    def test_only_films_can_be_changed(self):
        made = self.make("9" * 32, storyboard_override=board())
        with self.assertRaisesRegex(ValueError, "Say what should change"):
            explainer.revise_film(made["meta"], " ")
        meta = json.loads(Path(made["meta"]).read_text())
        meta["explainer"]["renderMode"] = "fast"
        Path(made["meta"]).write_text(json.dumps(meta))
        with self.assertRaisesRegex(ValueError, "Only 3D films"):
            explainer.revise_film(made["meta"], "Make it brighter")

    def test_a_quiet_director_keeps_the_job_alive(self):
        say = explainer.film_status(every=0.2)
        self.addCleanup(say.stop)
        say("Director is building the film")
        time.sleep(0.9)
        lines = [call.args[0] for call in self.print.call_args_list]
        self.assertGreaterEqual(lines.count("Explainer status: Director is building the film"), 3)


class SoundTests(unittest.TestCase):
    def test_the_mix_is_loud_enough_and_never_clips(self):
        import soundfile as sf
        rate = film_sound.RATE
        t = np.arange(4 * rate) / rate
        talk = 0.2 * np.sin(2 * np.pi * 180 * t) * (np.sin(2 * np.pi * 2.5 * t) > -0.3) + 0.02 * np.random.default_rng(1).standard_normal(len(t))
        name = film_sound.sound_names()[0]
        with tempfile.TemporaryDirectory() as temp:
            sf.write(f"{temp}/voice.wav", talk.astype(np.float32), rate)
            made = film_sound.mix(f"{temp}/voice.wav", f"{temp}/out.wav", duration=4.0, cues=[{"name": name, "at": 1.0}], music=[(0, next(iter(film_sound.moods())))])
            out, out_rate = sf.read(f"{temp}/out.wav")
        self.assertEqual((out.shape, out_rate), ((4 * rate, 2), rate))
        self.assertAlmostEqual(made["loudness"], -14, delta=1.5)
        self.assertLessEqual(made["peak"], -0.9)
        self.assertEqual(len(made["effects"]), 1)

    def test_a_sound_is_heard_where_it_happens(self):
        rate = film_sound.RATE
        side = lambda track: 10 * np.log10((track[:, 0] ** 2).mean() / (track[:, 1] ** 2).mean())
        left, _ = film_sound.effects([{"name": "metal", "at": 1.0, "pan": -0.7}], 3 * rate)
        self.assertGreater(side(left), 6)
        _, used = film_sound.effects([{"name": "metal", "at": 1.0}, {"name": "boom", "at": 1.0}], 3 * rate, [(0, 3, "wreck")])
        self.assertEqual([(u["name"], u.get("space", "")) for u in used], [("metal", "hull"), ("boom", "")])  # the score has no room
        tail = lambda places: (film_sound.effects([{"name": "metal", "at": 1.0}], 3 * rate, places)[0][int(1.6 * rate):int(2.2 * rate)] ** 2).mean()
        self.assertGreater(tail([(0, 3, "wreck")]), 5 * tail([]) + 1e-9)
        # Under water everything loses its top.
        bright = lambda track: (film_sound._spectrum(track, lambda f: (f > 4000) * 1.0) ** 2).mean() / (track ** 2).mean()
        sunk, _ = film_sound.effects([{"name": "metal", "at": 1.0}], 3 * rate, [(0, 3, "deep-water")])
        open_, _ = film_sound.effects([{"name": "metal", "at": 1.0}], 3 * rate)
        self.assertLess(bright(sunk), 0.4 * bright(open_))

    def test_a_repeated_sound_never_comes_back_the_same_and_heavy_hits_push(self):
        rate = film_sound.RATE
        knocks, _ = film_sound.effects([{"name": "splash-big", "at": 1.0 + 2 * n} for n in range(4)], 9 * rate)  # three recordings, so the fourth repeats the first
        first, fourth = knocks[int(0.95 * rate):int(1.6 * rate)], knocks[int(6.95 * rate):int(7.6 * rate)]
        self.assertGreater(np.abs(first - fourth).max(), 0.05 * np.abs(first).max())
        deep = lambda track: (film_sound._spectrum(track, lambda f: (f < 90) * 1.0) ** 2).sum()
        soft, _ = film_sound.effects([{"name": "iron", "at": 1.0, "gain": 0.5}], 3 * rate)
        hard, used = film_sound.effects([{"name": "iron", "at": 1.0}], 3 * rate)
        self.assertTrue(used[0]["heavy"])
        self.assertGreater(deep(hard), 20 * deep(soft))

    def test_the_place_and_the_music_step_back_for_the_voice_and_the_turn(self):
        import soundfile as sf
        rate, seconds = film_sound.RATE, 12
        t = np.arange(seconds * rate) / rate
        talk = 0.2 * np.sin(2 * np.pi * 200 * t) * ((t % 4) < 2)  # two seconds of voice, two of silence
        with tempfile.TemporaryDirectory() as temp:
            sf.write(f"{temp}/voice.wav", talk.astype(np.float32), rate)
            made = film_sound.mix(f"{temp}/voice.wav", f"{temp}/out.wav", duration=seconds, places=[(0, 12, "storm"), ("x",), (3, 4, "nowhere-at-all")], music=[(0, "suspense")], quiet=[(6.5, 7.0)], peak=7.0)
            out, _ = sf.read(f"{temp}/out.wav")
        self.assertEqual(made["places"], ["storm"])
        level = lambda a, b: 10 * np.log10((film_sound._spectrum(out, lambda f: (f > 500) * 1.0)[int(a * rate):int(b * rate)] ** 2).mean())
        self.assertGreater(level(2.8, 3.8), level(4.6, 5.8) + 2)
        self.assertGreater(level(7.3, 7.9), level(6.65, 6.95) + 3)

    def test_every_sound_and_place_is_there_and_credited(self):
        library, credits = film_sound.library(), (film_sound.SOUNDS / "CREDITS.md").read_text(encoding="utf-8")
        files = [f[0] for item in library["sounds"].values() for f in item["files"]] + [item["file"] for part in ("ambience", "music") for item in library[part].values()]
        self.assertEqual([key for key in files if not (film_sound.SOUNDS / f"{key}.ogg").is_file() or f"`{key}`" not in credits], [])
        self.assertTrue(all(item["space"] in ("", *film_sound.SPACES) for item in library["ambience"].values()))
        # Every place and every mood can be heard on a phone, which plays nothing below 250 Hz.
        heard = lambda key: 10 * np.log10((film_sound._spectrum(film_sound._bed(key), lambda f: (f > 250) * 1.0) ** 2).mean() + 1e-12)
        self.assertEqual([name for part in ("ambience", "music") for name, item in library[part].items() if heard(item["file"]) < -40], [])

    def test_holes_in_the_sound_are_named(self):
        beats = [(0, 4), (4, 4), (8, 4)]
        full = [(0.1 + 1.5 * n, name) for n, name in enumerate(["metal", "groan", "splash", "gasp", "creak", "chain", "swirl", "iron"])]
        self.assertEqual(film_sound.sparse(full, [(0, 12, "wreck")], beats, 12), [])
        notes = " ".join(film_sound.sparse([(2.0, "pop"), (3.0, "pop")], [(0, 5, "wreck")], beats, 12))
        for part in ("No sound in beat 2, 3", "Only 2 sounds", "3.0-12.0 s", "first sound comes at 2.0", "7.0 seconds have no place"):
            self.assertIn(part, notes)

    def test_numbers_are_spoken_as_words_and_shown_as_digits(self):
        said = {token: " ".join(words) for token, words in studio_voice.spoken("It fell 20,000 km/h for $5.12 in 1998, about 72% faster.")}
        self.assertEqual(said["20,000"], "twenty thousand")
        self.assertIn("kilometers", said["km/h"])
        self.assertIn("dollars", said["$5.12"])
        self.assertIn("nineteen", said["1998,"])
        self.assertIn("percent", said["72%"])


class KitTests(unittest.TestCase):
    """Draws a tiny film with the real kit, so a broken kit shows here and not half an hour into directing."""

    FILM = """import { film } from 'film-kit';
export default film(async (k) => {
  const day = await k.studio({ color: '#8fa3b5', floor: '#7d8790' }), night = await k.studio({ color: '#22304f', floor: '#2b3038' });
  const car = k.car({ kind: 'sedan', color: '#b5121b' }), van = k.car({ kind: 'van', color: '#e7b923' });
  const guy = await k.person('Male_Adult_08'), lady = await k.person('Female_Adult_02');
  const cam = { from: [4.6, 1.7, 5.4], to: [3.0, 1.4, 4.2], look: [0, 0.7, 0], fov: 60 }, sfx = [['whoosh', 0.1]];
  k.shot({ name: 'driver', at: 0, world: day, show: [car], camera: cam, sfx, draw(s) { car.drive(s.t * 3); car.sit(guy, 'driver', s.t); car.sit(lady, 'passenger', s.t); if (guy.spot('Head').y > 1.33) throw new Error('head through the roof'); } });
  k.shot({ name: 'crash', at: 1, world: night, show: [car], camera: cam, sfx, draw(s) { car.position.z = s.p; car.crash(s.p).lights(s.t, { head: 1 }); } });
  k.shot({ name: 'close', at: 2, world: day, show: [van], camera: cam, sfx, draw(s) { const p = van.spot('filler'); lady.at(p.x - 0.36, 0, p.z - 0.2).face(90).play('idle', s.t).touch('R', p, { palm: [1, 0, 0] }); } });
  k.shot({ name: 'far', at: 3, world: day, show: [van], camera: cam, sfx, draw(s) { const p = van.spot('filler'); lady.at(p.x - 1, 0, p.z - 0.2).face(90).play('idle', s.t).touch('R', p, { palm: [1, 0, 0] }); } });
  k.music('mystery');
});
"""

    def test_cars_people_and_hands(self):
        if not all((Path.home() / ".cache/2pixelhack/film/people" / f"{name}.glb").exists() for name in ("Male_Adult_08", "Female_Adult_02")):
            self.skipTest("the film kit has not been downloaded on this computer")
        with tempfile.TemporaryDirectory() as temp:
            Path(temp, "film.js").write_text(self.FILM)
            Path(temp, "data.json").write_text(json.dumps({"duration": 4.0, "captions": "off", "words": [{"text": "x", "start": 0.1, "end": 0.4}], "beats": []}))
            made = films.film("check", temp)
        self.assertEqual(made["shots"], 4)
        hands = [p for p in made["problems"] if "cm short" in p]
        self.assertEqual(len(hands), 1, made["problems"])
        self.assertIn("(far)", hands[0])
        self.assertFalse([p for p in made["problems"] + made["notes"] if "looks empty" in p or "Error" in p], made)

    XRAY = """import { film } from 'film-kit';
export default film(async (k) => {
  const lab = await k.studio({ color: '#1d3a5c', floor: '#22384f' }), sfx = [['whoosh', 0.1]];
  const guy = await k.person('Male_Adult_08'), lady = await k.person('Female_Adult_02');
  const x = k.ghost(guy), bones = k.skeleton(guy), hers = k.skeleton(lady), y = k.ghost(lady), near = (a, b, most, what) => { if (a.distanceTo(b) > most) throw new Error(`${what} is out of place by ${a.distanceTo(b).toFixed(2)} m`); };
  k.shot({ name: 'xray', at: 0, world: lab, sfx, camera: { from: [0.8, 1.4, 2.4], to: [0.4, 1.4, 2.0], look: [0, 1.2, 0], fov: 36 }, draw(s) { guy.at(0, 0, 0).face(0).play('walk', s.t); x.on = true; bones.on = true; bones.light('L shin').hide('skull'); const heart = bones.organ('heart'), brain = bones.organ('brain'); near(heart.getWorldPosition(k.v(0, 0, 0)), guy.spot('Spine2'), 0.12, 'the heart'); near(brain.getWorldPosition(k.v(0, 0, 0)), guy.spot('Head'), 0.2, 'the brain'); } });
  k.shot({ name: 'bones', at: 1, world: lab, sfx, camera: { from: [1.6, 1.3, 2.6], to: [1.2, 1.3, 2.2], look: [0, 1.0, 0], fov: 38 }, draw(s) { lady.at(0, 0, 0).face(20).play('run', s.t); hers.alone = true; if (hers.meshes.some((m) => !m.visible)) throw new Error('a bone is missing'); if (bones.on) throw new Error('bones stayed on'); } });
  k.music('mystery');
});
"""

    def test_skeleton_and_organs_follow_the_body(self):
        if not all((Path.home() / ".cache/2pixelhack/film/people" / f"{name}.glb").exists() for name in ("Male_Adult_08", "Female_Adult_02")):
            self.skipTest("the film kit has not been downloaded on this computer")
        with tempfile.TemporaryDirectory() as temp:
            Path(temp, "film.js").write_text(self.XRAY)
            Path(temp, "data.json").write_text(json.dumps({"duration": 2.0, "captions": "off", "words": [{"text": "x", "start": 0.1, "end": 0.4}], "beats": []}))
            made = films.film("check", temp)
        self.assertEqual(made["shots"], 2)
        self.assertFalse([p for p in made["problems"] + made["notes"] if "looks empty" in p or "Error" in p], made)

    TOWN = """import { film } from 'film-kit';
export default film(async (k) => {
  const street = await k.street({ length: 60, parked: 3 }), city = await k.city({ night: true, blocks: 5 }), sfx = [['whoosh', 0.1]];
  const car = k.car({ kind: 'taxi' }), row = [];
  for (const [i, kind] of ['shops', 'apartments', 'office', 'house', 'bank', 'warehouse', 'tower'].entries()) { const b = await k.building({ kind, seed: i, sign: 'TEST' }); if (!(b.size.height > 5)) throw new Error(`${kind} has no height`); b.position.set((i - 3) * 34, 0, -40); row.push(b); }
  const field = await k.outdoors({});
  k.shot({ name: 'street', at: 0, world: street, show: [car], sfx, camera: { from: [-6, 1.7, 14], to: [-5, 1.7, 12], look: [0, 2, -6], fov: 60 }, draw(s) { car.go([-1.7, 0, -16], [-1.7, 0, 4], s.t, { speed: 20, brake: 10 }); if (s.t > 0.9 && !(car.position.z > -2)) throw new Error('the car did not move'); } });
  k.shot({ name: 'city', at: 1, world: city, sfx, camera: { from: [60, 90, 190], to: [50, 80, 160], look: [0, 30, 0], fov: 60 }, draw(s) { city.update(s.t); } });
  k.shot({ name: 'row', at: 2, world: field, show: row, sfx, camera: { from: [0, 40, 130], to: [6, 40, 120], look: [0, 24, -40], fov: 74 }, draw() {} });
  k.music('mystery');
});
"""

    def test_streets_buildings_and_cities(self):
        cache = Path.home() / ".cache/2pixelhack/film"
        if not all((cache / part).exists() for part in ("surfaces/clean_asphalt", "props/fire_hydrant", "places/qwantani_moon_noon_puresky.hdr")):
            self.skipTest("the film kit has not been downloaded on this computer")
        with tempfile.TemporaryDirectory() as temp:
            Path(temp, "film.js").write_text(self.TOWN)
            Path(temp, "data.json").write_text(json.dumps({"duration": 3.0, "captions": "off", "words": [{"text": "x", "start": 0.1, "end": 0.4}], "beats": []}))
            made = films.film("check", temp)
        self.assertEqual(made["shots"], 3)
        self.assertFalse([p for p in made["problems"] + made["notes"] if "looks empty" in p or "Error" in p], made)


class ChannelPageTests(unittest.TestCase):
    def page(self, rows):
        return "".join(f'"shortsLockupViewModel":{{"entityId":"shorts-shelf-item-{vid}","accessibilityText":"{title}, {views} - play Short"}}' for vid, title, views in rows).encode()

    def test_views_and_titles_are_read_from_a_channel_page(self):
        reply = mock.MagicMock()
        reply.__enter__.return_value.read.return_value = self.page([("abcdefghijk", "How \\\"Dry\\\" Water Works \\u0026 Why, Really", "5.4 million views"), ("lmnopqrstuv", "What If", "12 thousand views"), ("wxyzabcdefg", "Old", "987 views")])
        with mock.patch("urllib.request.urlopen", return_value=reply):
            found = explainer_research.channel_shorts("zackdfilms")
        self.assertEqual(found, [{"id": "abcdefghijk", "title": 'How "Dry" Water Works & Why, Really', "views": 5_400_000}, {"id": "lmnopqrstuv", "title": "What If", "views": 12_000}, {"id": "wxyzabcdefg", "title": "Old", "views": 987}])

    def test_a_short_counts_as_proven_only_against_its_own_channel(self):
        shorts = {"big": [{"id": f"a{i}", "title": f"Usual {i}", "views": 1_000_000} for i in range(9)] + [{"id": "hit", "title": "The hit", "views": 9_000_000}],
                  "small": [{"id": f"b{i}", "title": f"Small {i}", "views": 100} for i in range(9)] + [{"id": "tiny", "title": "Tiny hit", "views": 5_000}]}
        with mock.patch.object(explainer_research, "channel_shorts", side_effect=lambda handle: shorts[handle]):
            found = explainer_research.proven_shorts(["big", "small", "missing"])
        self.assertEqual([(item["title"], item["ratio"]) for item in found], [("The hit", 9.0)])



class TopicTests(unittest.TestCase):
    """What the topic finder hands to the app and to the script writer."""

    def found(self, **changes):
        idea = {"topic": "Why a Broken Elevator Can Fall Up", "hook": "The doors close and the elevator falls up.", "pull": 78,
                "angle": "A hidden weight balances the car. " * 9 + "If the cables snap instead, a separate set of brakes bites the rails and holds the car in place for as long as it takes.",
                "visualHook": "A woman floats off the floor of a rising elevator car.", "why": "It follows a danger to its end like 'What Happens If You Jump Into Saturn?'.",
                "keyFacts": ["The counterweight equals the car plus about 45 percent of its full load. " * 8, "", "Seven people died in one of these."], "sources": ["https://example.org/lift"], **changes}
        no_news = {"sourcesUsed": [], "last30daysBrief": "", "hackerNews": [], "github": [], "reddit": [], "audienceQuestions": []}
        with mock.patch.object(explainer_research, "proven_shorts", return_value=[{"title": "What Happens If You Jump Into Saturn?", "channel": "@example", "views": 9_000_000, "ratio": 6.2, "url": "https://www.youtube.com/shorts/x"}]), \
             mock.patch.object(explainer_research, "gather_last30days_signals", return_value=no_news), \
             mock.patch.object(claude_agent, "claude", return_value={"data": {"topics": [{**idea, "topic": "Weaker idea", "pull": 60}, idea, {"topic": "  "}]}}) as asked:
            result = explainer_ai.research_topics("claude", category="explainer", recent_titles=["How a Bank Vault Locks"])
        return result, asked.call_args.args[0]

    def test_ideas_arrive_whole_with_their_facts(self):
        result, prompt = self.found()
        self.assertEqual([item["hookScore"] for item in result["topics"]], [78, 60], "strongest first, and an idea without a title is dropped")
        idea = result["topics"][0]
        self.assertTrue(idea["angle"].endswith("."), idea["angle"][-40:])
        self.assertLessEqual(len(idea["angle"]), 480)
        self.assertEqual(len(idea["dossier"]["facts"]), 2)
        self.assertTrue(all(fact.endswith(".") for fact in idea["dossier"]["facts"]))
        self.assertEqual((idea["hookScore"], idea["hookBand"]), (78, "STRONG"))
        self.assertEqual(result["sourcesUsed"], ["Proven Shorts"])
        self.assertIn("What Happens If You Jump Into Saturn?", prompt)
        self.assertIn("How a Bank Vault Locks", prompt, "titles already made on the channel are ruled out")

    def test_long_text_ends_at_a_sentence_or_at_a_word(self):
        cut = explainer_ai._whole_sentences
        self.assertEqual(cut("  Short   text. ", 40), "Short text.")
        self.assertEqual(cut("It weighs 1.5 tons. It falls very slowly to the ground.", 30), "It weighs 1.5 tons.")
        self.assertEqual(cut("He said \u201cstop.\u201d Then the whole building went dark at once.", 30), "He said \u201cstop.\u201d")
        self.assertEqual(cut("one two three four five six seven", 16), "one two three\u2026")


class FilmAuditRegressionTests(unittest.TestCase):
    def test_film_place_supports_both_hdri_and_ambience_without_overwrite(self):
        film_js = (Path(__file__).resolve().parent / "film" / "kit" / "film.js").read_text(encoding="utf-8")
        self.assertIn("ambience(from, to, name, volume = 1)", film_js)
        self.assertIn("if (typeof nameOrFrom === 'number')", film_js)
        self.assertEqual(film_js.count("async place("), 1)
        self.assertEqual(film_js.count("\n  place("), 0)

    def test_film_package_sanitizes_comment_and_scores_with_hook_text(self):
        answer = {
            "title": "Why 90% of Plane Doors Cannot Open Mid-Flight",
            "description": "Cabin air pressure seals the plug door tighter than ten cars.",
            "tags": ["aviation", "planes"],
            "firstComment": "Comment YES below if you knew this!!",
            "hookText": "Ten tons of air",
        }
        with mock.patch.object(clip_ai, "ask", return_value=answer):
            pkg = films.package("claude", board())
        self.assertNotIn("comment yes", pkg["firstComment"].lower())
        self.assertEqual(pkg["hookText"], "Ten tons of air")
        self.assertIsInstance(pkg["packaging"]["titleIssues"], list)


if __name__ == "__main__":
    unittest.main()
