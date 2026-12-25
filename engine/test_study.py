import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import claude_agent
import clip_ai
import explainer
import explainer_anim_skills
import explainer_study as study
import explainer_tts
import film_sound

LINES = ["You heat some cheesy nachos, and round they go. Why can't the plate sit still?", "Stop the plate and watch. Some cheese melts, but some stays cold.",
         "The oven heats food with invisible waves. They bounce from wall to wall.", "Where waves team up, cheese melts. Where they fight, it stays cold.",
         "Those hot spots stay put. So the plate carries the nachos through them.", "But the middle nacho only spins in place, so it can stay cold.",
         "So leave the middle empty, and every nacho gets a ride through the heat."]


def story(lines=LINES, **changes):
    return {"question": "Why does the plate turn?", "answer": "It carries food through fixed hot spots.", "object": "A plate of nachos in an open microwave.", "title": "Why the Plate Turns 🧀",
            "kicker": "microwave", "look": "ember", "facts": [{"claim": "Hot spots stay in place.", "source": "https://example.org/oven"}],
            "scenes": [{"headline": f"Step {i + 1}", "subhead": "", "narration": line, "visual": "The plate turns."} for i, line in enumerate(lines)], **changes}


def heard(score=9, lost=0, **changes):
    return {"retold": "The plate moves food through hot places.", "lost": [{"beat": i + 2, "why": "too quick"} for i in range(lost)], "hard_words": [], "dull": [], "stop": 9, "pull": [9, 8, 8, 8, 8, 9, 9], "guessed": 0, "score": score, "advice": "Slow down.", **changes}


def timing(seconds=4.0, beats=7):
    words = lambda at: [{"word": w, "start": at + 0.3 * i, "end": at + 0.3 * i + 0.25} for i, w in enumerate(["The", "plate", "turns."])]
    return {"totalDurationSec": seconds * beats, "tempoApplied": 1.0, "scenes": [{"headline": f"Step {i + 1}", "subtext": "", "narration": "The plate turns.", "startSec": i * seconds, "durationSec": seconds, "words": words(i * seconds)} for i in range(beats)]}


class StoryTests(unittest.TestCase):
    """The writer and the listener, without a real model."""

    def write(self, answers, listeners, provider="claude"):
        self.asked, self.said = [], []
        answers, listeners = iter(answers), iter(listeners)

        def run(_, prompt, *, schema=None, **options):
            self.asked.append((prompt, options))
            data = next(listeners if "pull" in schema["properties"] else answers)
            if isinstance(data, Exception):
                raise data
            return {"text": "", "data": data, "session": "s", "cost": 0.1, "turns": 1}
        with mock.patch.object(claude_agent, "run", side_effect=run), mock.patch.object(study.explainer_research, "gather_topic_dossier", return_value={}), mock.patch.object(study, "_recent_looks", return_value=["night"]):
            return study.generate_study_storyboard(provider, "Why does the plate in a microwave turn?", voice_id="caramel:female", say=self.said.append)

    def test_a_clear_story_is_taken_at_once_and_always_read_by_heart(self):
        board = self.write([story()], [heard()])
        self.assertEqual(len(self.asked), 2)
        self.assertEqual((board["renderMode"], board["style"], board["format"], board["voiceId"], board["studyLook"]), ("study", "visual-study", "quick", "kokoro:af_heart", "ember"))
        self.assertEqual([len(board["scenes"]), board["studyKicker"], board["listener"]["score"]], [7, "MICROWAVE", 9])
        self.assertEqual(board["scenes"][0]["visualType"], "study")
        self.assertIn("The last videos used night", self.asked[0][0])
        # The listener hears only the words, never the plan or the title.
        self.assertIn(LINES[3], self.asked[1][0])
        self.assertNotIn("Why the Plate Turns", self.asked[1][0])

    def test_what_the_listener_missed_is_rewritten_and_the_clearest_version_wins(self):
        better = [*LINES[:3], "Where waves meet, cheese melts. Where they miss, it stays cold.", *LINES[4:]]
        board = self.write([story(), story(better), story(), story()], [heard(6, 3), heard(8, 1), heard(7, 2), heard(5, 4)])
        self.assertEqual(board["scenes"][3]["narration"], better[3])
        self.assertEqual(board["listener"]["score"], 8)
        first, second = self.asked[2][0], self.asked[4][0]
        self.assertIn("Lost at beat 2: too quick", first)
        self.assertNotIn("take the complication out", first)
        self.assertIn("take the complication out", second)
        self.assertEqual(len(self.asked), 2 * study.LISTENS)
        # The last round is a final cut from all versions, not one more repair.
        self.assertEqual(["the one that gets recorded" in self.asked[i][0] for i in (2, 4, 6)], [False, False, True])

    def test_a_clear_story_without_tension_goes_back_until_nobody_wants_to_leave(self):
        flat = heard(8, stop=5, pull=[6, 7, 4, 7, 8, 8, 8], guessed=3)
        gripping = ["He turns the plate off, and now one corner of the food starts to burn.", *LINES[1:]]
        board = self.write([story(), story(gripping, who="a cook", stake="his dinner", secret="the plate moves the food", music="mystery")], [flat, heard()])
        back = self.asked[2][0]
        for part in ("first line stopped their thumb 5 out of 10", "closest to leaving at beat 3", "knew the ending at beat 3", "Do not add drama words"):
            self.assertIn(part, back)
        self.assertEqual([board["scenes"][0]["narration"], board["studyStake"], board["studyMusic"], board["listener"]["stop"]], [gripping[0], "his dinner", "mystery", 9])
        # Of two versions that are equally clear, the one that holds people wins.
        self.assertGreater(study._worth(heard(8)), study._worth(flat))

    def test_the_rules_ask_for_stakes_and_never_for_a_calm_question(self):
        rules = study.craft()
        for part in ("Not one opens with a question", "stake", "secret", "words a ten-year-old", "78 to 106 words"):
            self.assertIn(part, rules)
        self.assertNotIn("calm", rules.lower())
        self.assertIn("The secret, which no picture gives away", study._beats_text({"topic": "Coins", "studySecret": "the edge"}, timing(), "night"))

    def test_a_story_that_cannot_be_used_goes_back_with_the_reason(self):
        board = self.write([story(LINES[:5]), story([line + " It is a very long story that never ends at all." for line in LINES]), story()], [heard()])
        self.assertIn("needs exactly 7 beats; it has 5", self.asked[1][0])
        self.assertIn("words; it needs 78 to 106", self.asked[2][0])
        self.assertEqual(len(board["scenes"]), 7)
        with self.assertRaisesRegex(ValueError, "exactly 7 beats"):
            self.write([story(LINES[:5])] * 4, [])

    def test_a_silent_listener_does_not_lose_the_story(self):
        board = self.write([story()], [clip_ai.CliError("limit") if hasattr(clip_ai, "CliError") else RuntimeError("limit")])
        self.assertEqual(board["wordCount"], sum(len(line.split()) for line in LINES))
        self.assertIsNone(board["listener"])

    def test_other_ai_tools_get_the_story_back_with_every_round(self):
        with mock.patch.object(clip_ai, "ask", side_effect=[story(), heard(6, 2), story(), heard()]) as ask, mock.patch.object(study.explainer_research, "gather_topic_dossier", return_value={}):
            board = study.generate_study_storyboard("codex", "Why does the plate in a microwave turn?")
        self.assertEqual(board["listener"]["score"], 9)
        self.assertIn("YOUR STORY SO FAR", ask.call_args_list[2].args[1])

    def test_a_minute_has_twelve_beats_and_a_second_hook(self):
        beats = [{"narration": "The water climbs up the wall until it reaches his chin and stays there now.", "headline": "Higher", "visual": "The water rises.", "hear": "Water laps in the dark."}] * 12
        long = {**story(), "scenes": beats, "music": "suspense", "musicEnd": "hope"}
        pulls = {**heard(), "pull": [9] * 12}
        with mock.patch.object(clip_ai, "ask", side_effect=[story(), long, pulls]) as ask, mock.patch.object(study.explainer_research, "gather_topic_dossier", return_value={}):
            board = study.generate_study_storyboard("codex", "Trapped in a wreck", length="short")
        first, repair = (call.args[1] for call in ask.call_args_list[:2])
        for part in ("exactly 12 beats", "about one minute", "Beat 6 is the second hook", "Beat 11 is the turn", "165 to 200 words", "stabs down through the snow"):
            self.assertIn(part, first)
        self.assertIn("exactly 12 beats; it has 7", repair)
        self.assertEqual((board["format"], len(board["scenes"]), board["studyMusicEnd"], board["scenes"][3]["hear"], len(board["listener"]["pull"])), ("short", 12, "hope", "Water laps in the dark.", 12))
        self.assertEqual([study.length_of(n) for n in (7, 12, 9)], ["quick", "short", ""])

    def test_old_looks_and_loose_sounds_still_work(self):
        self.assertEqual([study.study_look(name) for name in ("dark", "light", "Lagoon", "", None)], ["night", "paper", "lagoon", "night", "night"])
        self.assertEqual(study._normalize_sounds([{"name": "shutter", "at": "0.5"}, ["whoosh", -2], ["pop"], None]), [["shutter", 0.5], ["whoosh", 0.0]])
        self.assertEqual(study._normalize_sounds(None), [["pop", 0.12]])


class DirectionTests(unittest.TestCase):
    """The director, the measuring and the first-time viewer, without a model or browser."""

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.project = Path(temp.name)
        self.stage = self.project / "stage"
        self.stage.mkdir()
        self.asked, self.said, self.checks = [], [], []
        self.review = {"seen": "a plate", "score": 6, "verdict": "Small.", "problems": [{"beat": 3, "problem": "too small", "fix": "double it"}]}
        self.lost = False

        def run(_, prompt, *, schema=None, session="", resume=False, **options):
            if schema:
                return {"text": "", "data": dict(self.review), "session": "", "cost": 0.2, "turns": 2}
            self.asked.append((prompt, resume, options))
            if resume and self.lost:
                self.lost = False
                raise claude_agent.SessionLost("gone")
            (self.stage / "film.js").write_text("export function frame() {}")
            return {"text": "Done", "data": None, "session": session, "cost": 1.0 * len(self.asked), "turns": 9}  # like the CLI: the whole session so far

        def check(_):
            found = self.checks.pop(0) if self.checks else []
            if isinstance(found, Exception):
                raise found
            return {"problems": found, "motion": [0.1] * 7, "seconds": 28.0, "sounds": [[1, "pop"]], "ambience": [], "cover": 20, "sheets": [str(self.stage / "check/sheet_1.jpg")]}
        for target, name, fake in ((claude_agent, "run", run), (study, "check", check), (study, "prepare_stage", lambda *_: self.stage), (study, "place_sounds", lambda *_, **__: [])):
            patch = mock.patch.object(target, name, side_effect=fake)
            patch.start()
            self.addCleanup(patch.stop)

    def direct(self, quality="looks", provider="claude"):
        return study.direct_study_stage(provider, self.project, {"studyLook": "ember", "listener": heard()}, timing(), quality=quality, say=self.said.append)

    def test_built_measured_reviewed_and_fixed_in_one_conversation(self):
        self.checks = [["Beat 2: \"x\" is too small."]]
        stage, made = self.direct()
        prompts = [prompt for prompt, *_ in self.asked]
        self.assertEqual(prompts[0], study.DIRECT)
        self.assertIn("is too small", prompts[1])
        self.assertIn("Beat 3: too small Fix: double it", prompts[2])
        self.assertEqual([resume for _, resume, _ in self.asked], [False, True, True])
        self.assertEqual((stage, made["cover"], made["cost"], made["reviews"][0]["score"]), (self.stage, 20, 3.0, 6))
        self.assertNotIn("open", made["reviews"][0])
        self.assertEqual(self.asked[0][2]["allow"], ("Bash(study *)",))
        self.assertTrue((self.project / "bin/study").is_file())

    def test_quality_decides_how_often_a_viewer_sends_it_back(self):
        self.assertEqual(self.direct("draft")[1]["reviews"], [])
        shutil.rmtree(self.stage)
        self.stage.mkdir()
        self.assertEqual(len(self.direct("delivery")[1]["reviews"]), 2)

    def test_a_stopped_study_continues_instead_of_starting_over(self):
        (self.stage / "crew.json").write_text(json.dumps({"session": "abc", "started": True, "provider": "claude"}))
        (self.stage / "plan.md").write_text("plan")
        self.direct("draft")
        self.assertEqual(self.asked[0][:2], (study.CONTINUE, True))
        self.direct("draft")
        self.assertEqual(len(self.asked), 1, "a finished film is not animated twice")

    def test_a_film_that_does_not_run_is_never_accepted(self):
        self.checks = [RuntimeError("film.js: x is not defined")] * 3
        with self.assertRaisesRegex(RuntimeError, "could not be finished: film.js: x is not defined"):
            self.direct("draft")

    def test_changes_go_to_the_same_director_or_to_one_who_studies_the_film_first(self):
        self.direct("draft")
        study.revise(self.project, "Bigger plate", say=self.said.append)
        self.assertTrue(self.asked[-1][1] and "Bigger plate" in self.asked[-1][0])
        self.lost = True
        study.revise(self.project, "Warmer light", say=self.said.append)
        self.assertTrue(self.asked[-1][0].startswith(study.TAKE_OVER) and "Warmer light" in self.asked[-1][0])

    def test_the_library_video_is_replaced_by_the_changed_one(self):
        (self.stage / "film.js").write_text("x")
        (self.project / "assets").mkdir()
        (self.project / "assets/voiceover_timing.json").write_text(json.dumps(timing()))
        meta = self.project / "exp_1_meta.json"
        meta.write_text(json.dumps({"id": "exp_1", "video": "exp_1.mp4", "explainer": {"renderMode": "study", "projectDir": str(self.project), "quality": "looks", "visualStudy": {"look": "ember"}}}))
        (self.project / "exp_1.mp4").write_text("old")

        def render(_, __, video, still, **options):
            self.assertEqual(options["cover"], 20)
            Path(video).write_text("new")
            Path(still).write_text("still")
        with mock.patch.object(explainer_anim_skills, "render_study", side_effect=render), mock.patch.object(explainer_tts, "ffprobe_duration", return_value=28.0), mock.patch("builtins.print"):
            explainer.revise_film(meta, "Bigger plate please")
        saved = json.loads(meta.read_text())
        self.assertEqual((self.project / "exp_1.mp4").read_text(), "new")
        self.assertEqual((saved["thumbnail"], saved["explainer"]["visualStudy"]["changes"], saved["explainer"]["visualStudy"]["look"]), ("exp_1_thumb.png", ["Bigger plate please"], "ember"))
        self.assertFalse(list(self.project.glob(".render-*")))


class SoundTests(unittest.TestCase):
    def test_effects_are_laid_under_the_recorded_voice(self):
        with tempfile.TemporaryDirectory() as temp:
            parts = Path(temp) / "assets/voice_parts"
            parts.mkdir(parents=True)
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "sine=220:duration=4", "-af", "volume=0.3", "-ar", "44100", str(parts / "master_raw.wav")], check=True)
            out = Path(temp) / "assets/voiceover.mp3"
            clock = {"totalDurationSec": 4.0, "audioFile": str(out), "tempoApplied": 1.0}
            placed = study.place_sounds(temp, clock, [[1.0, "pop"], [2.5, "whoosh", 0.5], [9, "pop"]])
            self.assertEqual([(p["name"], "skipped" in p) for p in placed], [("pop", False), ("whoosh", False), ("pop", True)])
            self.assertAlmostEqual(explainer_tts.ffprobe_duration(out), 4.0, delta=0.1)
            self.assertAlmostEqual(film_sound.loudness(film_sound.read_audio(out, 2)), -14, delta=2)
            self.assertEqual(study.place_sounds(temp, clock, [[1.0, "pop"]], "voice-only"), [])
            # A tense story gets its music, and silence right before the turn.
            clock["scenes"] = [{"startSec": at} for at in (0, 1, 2.5, 3.2)]
            with mock.patch.object(study.film_sound, "mix", wraps=study.film_sound.mix) as mixed:
                self.assertEqual([p["name"] for p in study.place_sounds(temp, clock, [[1.0, "pop"]], music="tense")], ["pop"])
            self.assertEqual((mixed.call_args.kwargs["music"], mixed.call_args.kwargs["quiet"]), ([(0, "tense")], [(2.05, 2.55)]))
            self.assertAlmostEqual(film_sound.loudness(film_sound.read_audio(out, 2)), -14, delta=2)
            # The director's places, volume and side reach the mix; the ending gets its own music.
            with mock.patch.object(study.film_sound, "mix", wraps=study.film_sound.mix) as mixed:
                study.place_sounds(temp, clock, [[1.0, "metal", 0.7, -0.5]], music="suspense", ambience=[[0, 4, "wreck"]], music_end="hope")
            given = mixed.call_args.kwargs
            self.assertEqual((given["music"], given["places"], given["peak"], given["cues"]), ([(0, "suspense"), (2.5, "hope")], [[0, 4, "wreck"]], 2.5, [{"at": 1.0, "name": "metal", "gain": 0.7, "pan": -0.5}]))

    def test_a_continued_study_keeps_its_voice(self):
        with tempfile.TemporaryDirectory() as temp:
            assets = Path(temp) / "assets"
            assets.mkdir()
            (assets / "voiceover.mp3").write_text("voice")
            (assets / "voiceover_timing.json").write_text(json.dumps({**timing(), "voiceId": "kokoro:af_heart", "audioFile": str(assets / "voiceover.mp3")}))
            board = {"voiceId": "kokoro:af_heart", "language": "en", "scenes": [{"narration": "The plate turns.", "headline": "New words"}] * 7}
            with mock.patch.object(explainer_tts, "synthesize_storyboard_audio", return_value="recorded") as record:
                again = study.record(board, temp)
                self.assertEqual((again["scenes"][2]["startSec"], again["scenes"][2]["headline"]), (8.0, "New words"))
                record.assert_not_called()
                board["scenes"] = [{"narration": "Something else.", "headline": "x"}] * 7
                self.assertEqual(study.record(board, temp), "recorded")


@unittest.skipUnless(explainer_anim_skills.is_available(), "needs the animation kit")
class StageTests(unittest.TestCase):
    """The real stage in the real browser."""

    def test_the_cover_asks_the_question(self):
        with tempfile.TemporaryDirectory() as temporary:
            folder, picture = Path(temporary), Path(temporary) / "cover.png"
            (folder / "stage.js").write_text("if (window.__cover) coverTitle()")
            asked = []

            def run(command, **_):
                asked.append(command)
                picture.write_bytes(b"png")
                return subprocess.CompletedProcess(command, 0)

            with mock.patch.object(explainer_anim_skills.subprocess, "run", side_effect=run):
                self.assertTrue(explainer_anim_skills.render_cover(folder, 28.9, picture, "Why Does the Plate Turn? 🧀"))
                self.assertEqual(asked[0][2:], ["cover", str(folder), "28.90", str(picture), "Why Does the Plate Turn?"])
                self.assertFalse(explainer_anim_skills.render_cover(folder, 1, picture, "🧀"))
                (folder / "stage.js").write_text("an older stage")
                self.assertFalse(explainer_anim_skills.render_cover(folder, 1, picture, "Why?"))
            self.assertEqual(len(asked), 1)

    def test_preparing_again_keeps_the_directors_work(self):
        with tempfile.TemporaryDirectory() as temp:
            board = {"topic": "Plate", "studyLook": "ember"}
            stage = study.prepare_stage(temp, board, timing(2.0))
            for name in ("film.js", "plan.md", "crew.json"):
                (stage / name).write_text("mine")
            study.prepare_stage(temp, {**board, "studyLook": "mint"}, timing(2.0))
            self.assertEqual([(stage / name).read_text() for name in ("film.js", "plan.md", "crew.json")], ["mine"] * 3)
            self.assertIn("Look: mint", (stage / "BEATS.md").read_text())

    def check(self, code, look="lagoon"):
        with tempfile.TemporaryDirectory() as temp:
            stage = study.prepare_stage(temp, {"topic": "Plate", "studyLook": look, "studyKicker": "PLATE"}, timing(2.0))
            self.assertIn("Look: " + look, (stage / "BEATS.md").read_text())
            self.assertNotIn("@SOUNDS@", (stage / "GUIDE.md").read_text())
            (stage / "film.js").write_text(code)
            report = study.check(stage)
            self.assertTrue(all(Path(sheet).stat().st_size > 10_000 for sheet in report["sheets"]))
            return report

    def test_a_clean_film_passes_and_every_helper_works(self):
        report = self.check("""
import { ctx, look, backdrop, header, chip, arrow, cue, ease, fit, box, metal, light, view, shadowFloor, screen, disk } from './stage.js';
const plate = box(undefined, 2, 1.4, 0.4, 0.1, metal(look.accent)); light('#fff', 3, 3, 5, 5, true); shadowFloor(-1.2);
export const sounds = Array.from({ length: 16 }, (_, n) => [0.2 + n * 0.85, ['metal', 'cloth', 'latch', 'tap'][n % 4], 1, n % 2 ? 0.5 : -0.5]); export const cover = 3;
export const ambience = [[0, 6, 'machines'], [6, 14, 'vent', 0.8]];
export function frame(t, i, p, u, s) {
  backdrop(); header(s, p); view(0, 1, 9); plate.rotation.y = t * 2;
  if (fit('A very long line of words that cannot fit', 96) >= 96) throw new Error('fit');
  const [x, y] = screen(plate); arrow([200, 700], [x, y], { k: ease(0, 1, u), bend: 30 }); chip('hot', 500, 1180, { k: ease(cue(s, 'plate'), cue(s, 'turns') + 0.2, u) });
}""".replace("box(undefined", "box(group()").replace("import { ctx,", "import { ctx, group,"))
        self.assertEqual(report["problems"], [])
        self.assertEqual((report["cover"], len(report["sounds"]), len(report["motion"]), len(report["beats"]), report["ambience"][1]), (3, 16, 7, 7, [6, 14, "vent", 0.8]))

    def test_small_labels_frozen_pictures_and_wrong_sounds_are_reported(self):
        report = self.check("""
import { backdrop, header, label } from './stage.js';
export const sounds = [[1, 'shuter'], [99, 'pop']]; export const ambience = [[0, 5, 'cavee'], ['x']];
export function frame(t, i, p, u, s) { backdrop(); header(s, p); label('PEAK LEVEL', 500, 800, 18); label('one', 500, 1000, 60); label('two', 505, 1002, 60); label('low', 500, 1350, 50); }""", "sky")
        text = "\n".join(report["problems"])
        for part in ('"PEAK LEVEL" (18 px)', "nothing visible moves", '"one" and "two" are drawn over each other', '"low" sits in the caption band', 'the nearest is "shutter"', "lies outside the film", "Only 2 sounds", "No sound in beat 2, 3", 'the nearest is "cave"', "Each entry of `ambience`", "seconds have no place under them"):
            self.assertIn(part, text)

    def test_a_missing_word_names_the_words_there_are(self):
        with self.assertRaisesRegex(RuntimeError, 'does not say "cheese".*The plate turns'):
            self.check("import { cue } from './stage.js';\nexport function frame(t, i, p, u, s) { cue(s, 'cheese'); }")

    def test_early_guessed_ending_penalizes_story_acceptance(self):
        not_guessed = {"score": 9, "stop": 9, "pull": [9] * 7, "lost": [], "hard_words": [], "dull": [], "guessed": 0}
        spoiled_early = dict(not_guessed, guessed=2)
        self.assertTrue(study._heard_well(not_guessed))
        self.assertFalse(study._heard_well(spoiled_early))
        self.assertGreater(study._worth(not_guessed), study._worth(spoiled_early))

    def test_clean_story_preserves_openings_and_picks_strongest_hook(self):
        lines = [
            "Hey guys today we talk about why your microwave food stays cold inside the bowl.",
            "Inside the metal box, microwaves bounce off every wall and crash back into themselves constantly.",
            "At the dead zones where two waves cancel out, your food receives almost zero heating energy.",
            "Just two inches away where the crests double up, the sauce starts boiling in seconds flat.",
            "Without motion one bite burns your tongue while the middle of your dinner stays frozen solid.",
            "So engineers wired a tiny motor underneath to spin the glass turntable across every hot band.",
            "Now every corner slides through the peaks until the entire plate finishes evenly heated.",
        ]
        cleaned = study._clean_story({
            "question": "Why does a microwave plate spin?",
            "answer": "Standing waves leave cold spots.",
            "object": "microwave",
            "title": "Why Microwave Plates Spin",
            "kicker": "PHYSICS",
            "look": "dark",
            "music": "tense",
            "musicEnd": "still",
            "who": "a hungry student",
            "stake": "frozen dinner",
            "secret": "standing wave dead zones",
            "openings": [
                "Hey guys today we talk about microwaves.",
                "Why is your food still freezing cold after 2 minutes in a 1000W microwave?",
            ],
            "scenes": [
                {"narration": line, "headline": f"Step {i+1}", "visual": "plate spins", "hear": "hum"}
                for i, line in enumerate(lines)
            ],
            "facts": [{"claim": "Standing waves have cold nodes.", "source": "Physics"}],
        }, "Why does a microwave plate spin?")
        self.assertEqual(len(cleaned["openings"]), 2)
        self.assertIn("1000W", cleaned["openings"][1])

    def test_place_sounds_loops_custom_music_path(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = Path(tmp)
            voice_dir = project / "assets" / "voice_parts"
            voice_dir.mkdir(parents=True)
            voice = voice_dir / "master_raw.wav"
            music = project / "custom.wav"
            out = project / "voiceover.mp3"
            import numpy as np
            import soundfile as sf
            sr = 48000
            sf.write(str(voice), np.zeros((sr * 5, 1), dtype=np.float32), sr)
            # 1-second tone must loop cleanly to cover 5-second voice track
            tone = (0.1 * np.sin(2 * np.pi * 220 * np.arange(sr) / sr)).astype(np.float32)
            sf.write(str(music), tone, sr)
            timing = {"totalDurationSec": 5.0, "audioFile": str(out), "scenes": [{"startSec": 0.0}, {"startSec": 3.0}]}
            study.place_sounds(project, timing, [], music_path=str(music))
            self.assertTrue(out.is_file())
            self.assertGreater(out.stat().st_size, 10000)


if __name__ == "__main__":
    unittest.main()
