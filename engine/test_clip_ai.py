import json
import subprocess
import unittest
from pathlib import Path
from unittest.mock import patch

from clip_ai import (AUTO_CLIPS, PROVIDERS, ask, assert_source_can_fit, highlights, test_cli as check_cli,
                     validate_seo, write_captions, write_clip, write_seo)


class CliAdapterTests(unittest.TestCase):
    def test_headless_transports_round_trip_unicode_json(self):
        prompt = 'DATA\n' + 'एक वाक्य "quoted" \\ text\n' * 1500
        reply = '{"ok":true}'
        agy_events = [
            {"event": "init"},
            {"event": "step_update", "step_update": {"text_delta": "partial"}},
            {"event": "result", "result": {"status": "SUCCESS", "response": reply}},
        ]
        outputs = {
            "gemini": json.dumps({"response": reply}),
            "antigravity": "\n".join(map(json.dumps, agy_events)),
            "cursor": json.dumps({"type": "result", "is_error": False, "result": reply}),
        }

        for provider in PROVIDERS:
            with self.subTest(provider=provider):
                def run(args, *, input, cwd, **kwargs):
                    self.assertNotIn(prompt, args)
                    self.assertNotIn("shell", kwargs)
                    if provider in {"grok", "muse"}:
                        prompt_file = Path(args[args.index("--prompt-file") + 1])
                        self.assertEqual(prompt_file.parent, Path(cwd))
                        self.assertEqual(prompt_file.read_text(encoding="utf-8"), prompt)
                    elif provider == "antigravity":
                        self.assertEqual(json.loads(input)["message"]["content"], prompt)
                        self.assertEqual(args[args.index("--model") + 1], "gemini-4-neon-xhigh")
                        self.assertEqual(args[args.index("--effort") + 1], "xhigh")
                    else:
                        self.assertEqual(input, prompt)
                    return subprocess.CompletedProcess(args, 0, outputs.get(provider, reply), "")

                with patch("clip_ai.command_for", return_value=["cli"]), patch("clip_ai.subprocess.run", side_effect=run):
                    self.assertEqual(ask(provider, prompt), {"ok": True})

    def test_report_missing_or_malformed_cli_in_connection_check(self):
        with patch("clip_ai.command_for", return_value=None):
            with self.assertRaisesRegex(RuntimeError, "Cursor Agent was not found"):
                check_cli("cursor")
        bad_reply = subprocess.CompletedProcess(["agy"], 0, '{"event":"init"}', "")
        with patch("clip_ai.command_for", return_value=["agy"]), patch("clip_ai.subprocess.run", return_value=bad_reply):
            with self.assertRaisesRegex(RuntimeError, r"Antigravity CLI.*responded without valid JSON"):
                check_cli("antigravity")


class HighlightSelectionTests(unittest.TestCase):
    def test_fixed_count_autopilot_reviews_boundaries_and_drops_a_weak_pick(self):
        segments = [(0, 10, "The first line."), (10, 24, "It sets up a turn."), (24, 32, "The punchline.")]
        draft = {"clips": [{"first": 0, "last": 2, "score": 85}]}
        reviewed = {"clips": [{"first": 0, "last": 2, "score": 64}]}
        with patch("clip_ai.ask", side_effect=[draft, reviewed]) as ask:
            self.assertEqual(highlights("codex", segments, 1, "30-60", fast=True, source_duration=35), [])
        self.assertIn("scoring 75 or higher", ask.call_args_list[0].args[1])
        self.assertIn("Review the proposed clips", ask.call_args_list[1].args[1])

    def test_autopilot_bounds_each_request_even_with_a_fixed_clip_count(self):
        segments = [(index * 40, index * 40 + 20, f"Speech {index}") for index in range(15)]
        windows = []

        def answer(_provider, prompt):
            rows = json.loads(prompt.split("\nDATA\n", 1)[1])
            windows.append([row["id"] for row in rows])
            first = rows[0]["id"]
            return {"clips": [{"first": first, "last": first, "score": 75 + first}]}

        with patch("clip_ai.ask", side_effect=answer):
            selected = highlights("codex", segments, 2, fast=True)
        self.assertEqual(windows, [list(range(6)), list(range(4, 10)), list(range(8, 14)), [12, 13, 14]])
        self.assertEqual(selected, [[segments[8]], [segments[12]]])

    def test_auto_uses_the_full_source_and_does_not_pad_with_weak_clips(self):
        segments = [(i * 40, i * 40 + 20, f"Speech {i}") for i in range(14)]
        windows = []

        def answer(provider, prompt):
            rows = json.loads(prompt.split("\nDATA\n", 1)[1])
            windows.append([row["id"] for row in rows])
            scores = {0: 74, 11: 93}
            return {"clips": [{"first": row["id"], "last": row["id"], "score": scores.get(row["id"], 78)}
                              for row in rows if row["id"] not in (9, 10)]}

        with patch("clip_ai.ask", side_effect=answer):
            selected = highlights("codex", segments, AUTO_CLIPS)

        self.assertEqual(windows, [list(range(12)), [10, 11, 12, 13]])
        self.assertEqual(selected, [[segments[i]] for i in [*range(1, 9), 11, 12, 13]])

    def test_auto_accepts_no_highlights(self):
        with patch("clip_ai.ask", return_value={"clips": []}):
            self.assertEqual(highlights("codex", [(0, 5, "An incomplete setup")], AUTO_CLIPS), [])

    def test_fixed_count_can_keep_a_lower_scoring_clip(self):
        segment = (0, 5, "A short story")
        with patch("clip_ai.ask", return_value={"clips": [{"first": 0, "last": 0, "score": 65}]}):
            self.assertEqual(highlights("codex", [segment], 1), [[segment]])

    def test_auto_prompt_keeps_the_existing_range(self):
        seen = []

        def answer(provider, prompt):
            seen.append(prompt)
            return {"clips": []}

        with patch("clip_ai.ask", side_effect=answer):
            highlights("codex", [(0, 20, "A complete joke")], AUTO_CLIPS)
        self.assertIn("Aim for 15-55 seconds, maximum 65 seconds", seen[0])

    def test_thirty_to_sixty_prompt_prefers_forty_to_fifty_seconds(self):
        seen = []

        def answer(provider, prompt):
            seen.append(prompt)
            return {"clips": [{"first": 0, "last": 0, "score": 88}]}

        segment = (0, 34, "A complete joke inside 30 to 60 seconds")
        with patch("clip_ai.ask", side_effect=answer):
            self.assertEqual(highlights("codex", [segment], 1, "30-60"), [[segment]])
        self.assertIn("Every exported clip must last 30 to 60 seconds", seen[0])
        self.assertIn("Prefer 40 to 50 seconds", seen[0])

    def test_length_keeps_a_clip_inside_the_range(self):
        segment = (0, 12, "A tight joke")
        with patch("clip_ai.ask", return_value={"clips": [{"first": 0, "last": 0, "score": 88}]}):
            self.assertEqual(highlights("codex", [segment], 1, "10-13"), [[segment]])

    def test_about_thirty_seconds_can_end_on_a_sentence(self):
        segments = [(0, 14, "Setup"), (14, 31, "Payoff")]
        with patch("clip_ai.ask", return_value={"clips": [{"first": 0, "last": 1, "score": 86}]}):
            self.assertEqual(highlights("codex", segments, 1, "30"), [segments])

    def test_length_rejects_a_clip_outside_the_range(self):
        segments = [(0, 8, "Too short"), (10, 22, "Fits the range")]
        with patch("clip_ai.ask", return_value={"clips": [{"first": 0, "last": 0, "score": 90}]}):
            with self.assertRaisesRegex(RuntimeError, "at least 8.5"):
                highlights("codex", segments, 1, "10-13")

    def test_auto_uses_an_audience_pause_to_reach_the_minimum_duration(self):
        joke = (215.36, 244.36, "A complete setup and punchline.")
        preceding = (204.82, 208.82, "The previous joke.")
        later = (252.66, 253.66, "The next joke.")
        reply = {"clips": [{"first": 1, "last": 1, "score": 94}]}
        with patch("clip_ai.ask", return_value=reply) as ask:
            clips = highlights("antigravity", [preceding, joke, later], AUTO_CLIPS, "30-60", source_duration=438)
            self.assertEqual(clips, [[joke]])
            prompt = ask.call_args_list[0].args[1]
            rows = json.loads(prompt.split("\nDATA\n", 1)[1])
            self.assertEqual(rows[1]["allowedLast"], [1, 2])
            with self.assertRaisesRegex(RuntimeError, "adjacent pauses"):
                highlights("antigravity", [(204.82, 215.1, "Previous"), joke, (244.6, 253.66, "Next")],
                           AUTO_CLIPS, "30-60", source_duration=438)

    def test_automatic_boundary_review_keeps_the_closing_reply(self):
        segments = [(0, 13, "The setup."), (15, 34, "One character asks a question."),
                    (35, 38, "The final punchline is the answer."), (45, 48, "A new joke.")]
        replies = [{"clips": [{"first": 0, "last": 1, "score": 90}]},
                   {"clips": [{"first": 0, "last": 2, "score": 90}]}]
        with patch("clip_ai.ask", side_effect=replies) as ask:
            self.assertEqual(highlights("antigravity", segments, AUTO_CLIPS, "30-60", source_duration=48),
                             [segments[:3]])
        review = json.loads(ask.call_args.args[1].split("\nDATA\n", 1)[1])
        self.assertEqual(review["segments"][2]["text"], segments[2][2])

    def test_filler_lines_at_the_edges_are_trimmed(self):
        # yt-edit: a cue that is only filler is cut, so the clip opens on a real line and ends on one.
        segments = [(0, 2, "Toh, um..."), (2, 14, "Meri shaadi mein ek uncle aaye."), (14, 27, "Unhone poocha salary kitni hai."),
                    (27, 29, "Haan."), (40, 45, "A new joke.")]
        with patch("clip_ai.ask", return_value={"clips": [{"first": 0, "last": 3, "score": 90}]}):
            self.assertEqual(highlights("codex", segments, 1, "15-30"), [segments[1:3]])

    def test_short_speech_rejects_a_long_range_before_the_model(self):
        with patch("clip_ai.ask") as ask:
            with self.assertRaisesRegex(ValueError, "at least 120"):
                highlights("codex", [(0, 20, "Too short")], 1, "120-300")
            ask.assert_not_called()

    def test_unknown_length_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "clip length"):
            highlights("codex", [(0, 30, "A story")], 1, "nope")

    def test_source_duration_must_fit_the_range(self):
        assert_source_can_fit(30, "10-13")
        assert_source_can_fit(400, "120-300")
        assert_source_can_fit(12, "auto")
        with self.assertRaisesRegex(ValueError, "at least 120"):
            assert_source_can_fit(90, "120-300")


class ClipCopyTests(unittest.TestCase):
    group = [(1, 4, "Mujhe laga it was easy.")]
    captions = {"captions": [{"id": 0, "text": "Mujhe laga it was easy."}]}
    metadata = {"title": "Gaadi ka hisaab", "description": "Gaadi ki baat mein twist hai.",
                "tags": ["gaadi"], "xPost": "Gaadi ka plan tha.",
                "hookText": "Kitna kharcha hua", "searchQuery": "Gaadi ka hisaab"}

    def test_autopilot_revises_each_search_and_selects_a_hook_that_differs_from_the_opening(self):
        draft = {**self.metadata, "hookText": "Mujhe laga",
                 "hookOptions": ["Kitna kharcha hua"], "searchOptions": ["gaadi ka rent", "gaadi ka budget"]}
        revised = {**draft, "description": "Gaadi ka hisaab hai. Rent ka budget bhi badha."}
        with patch("clip_ai.ask", side_effect=[draft, revised]) as ask:
            fields = write_seo("codex", self.group, autopilot=True)
        self.assertIn("gaadi ka rent", ask.call_args_list[1].args[1])
        self.assertEqual(fields["hookText"], "Kitna kharcha hua")
        self.assertEqual(fields["packaging"]["reviewIssues"], [])
        self.assertEqual(len(fields["searchOptions"]), 2)

    def test_autopilot_keeps_a_report_when_rewriting_cannot_fix_the_copy(self):
        with patch("clip_ai.ask", return_value=self.metadata) as ask:
            fields = write_seo("codex", self.group, autopilot=True)
        self.assertEqual(ask.call_count, 2)
        self.assertTrue(any("three distinct searches" in issue for issue in fields["packaging"]["reviewIssues"]))

    def test_autopilot_revises_the_wedding_shorts_search_copy_and_tags(self):
        source = {"title": "Behan Ki Shaadi | Standup Comedy by Rajat Chauhan", "channel": "Rajat Chauhan"}
        draft = {**self.metadata, "title": "20 se 25 km door shaadi kyun?",
                 "description": "Rajat Chauhan kehte hain ki ghar se 20 se 25 km door shaadi karna.",
                 "searchQuery": "shaadi", "searchOptions": ["shaadi clip", "shaadi comedy"], "tags": ["football"]}
        revised = {**draft, "title": "Behen Ki Shaadi Ka 20–25 km Rule | Rajat Chauhan",
                   "description": "Behen ki shaadi aur rishta dhoondhne par Rajat Chauhan ka Hindi stand-up bit.",
                   "searchQuery": "Rajat Chauhan behen ki shaadi",
                   "searchOptions": ["shaadi ka 20 25 km rule", "rishta dhoondhne ka stand-up"],
                   "tags": ["Rajat Chauhan stand up", "behan ki shadi", "shaadi stand-up comedy"]}
        results = ["Behan Ki Shaadi | Hindi Stand-up"]
        with patch("clip_ai.ask", side_effect=[draft, revised]) as ask:
            fields = write_seo("codex", self.group, source=source, autopilot=True, show_hook=False,
                               search_examples=results)
        research = json.loads(ask.call_args_list[0].args[1].split("\nDATA\n", 1)[1])
        self.assertEqual(research["youtubeSearchResults"], results)
        retry = ask.call_args_list[1].args[1]
        self.assertIn("three distinct searches", retry)
        self.assertIn("credited performer", retry)
        self.assertIn("comedy format in the first sentence", retry)
        self.assertIn("unsupported tags", retry)
        self.assertEqual(fields["packaging"]["reviewIssues"], [])
        self.assertEqual(fields["tags"], revised["tags"])

    def test_autopilot_rejects_unrelated_tags_even_when_the_search_copy_passes(self):
        draft = {**self.metadata, "description": "Gaadi ka hisaab hai. Rent ka budget bhi badha.",
                 "searchOptions": ["gaadi ka rent", "gaadi ka budget"], "tags": ["gaadi football", "viral"]}
        with patch("clip_ai.ask", return_value=draft):
            fields = write_seo("codex", self.group, autopilot=True)
        issues, = fields["packaging"]["reviewIssues"]
        self.assertIn("gaadi football, viral", issues)
        creator_only = {**draft, "tags": ["Rajat Chauhan"]}
        with patch("clip_ai.ask", return_value=creator_only):
            fields = write_seo("codex", self.group, source={"channel": "Rajat Chauhan"}, autopilot=True)
        self.assertEqual(fields["packaging"]["reviewIssues"],
                         ["Add a tag for this clip's premise alongside any performer or format tags."])
        hindi_standup = {**draft, "description": "Rajat Chauhan apne stand-up mein gaadi ka hisaab aur rent ka budget batate hain.",
                         "tags": ["Rajat Chauhan", "gaadi ka hisaab", "Hindi stand-up"]}
        with patch("clip_ai.ask", return_value=hindi_standup):
            fields = write_seo("codex", self.group,
                               source={"channel": "Rajat Chauhan", "spokenLanguage": "Hindi or Hinglish"}, autopilot=True)
        self.assertEqual(fields["packaging"]["reviewIssues"], [])

    def test_autopilot_avoids_the_campaigns_repeated_title_opening(self):
        draft = {**self.metadata, "titleOptions": ["Kharcha dekha toh gaadi ka hisaab badla"],
                 "hookText": "Papa ne kaha", "searchOptions": ["gaadi ka twist", "gaadi ka kharcha"]}
        history = ["Gaadi ka bill", "Gaadi ka intezaar", "Gaadi ka naya plan", "Gaadi ka sawaal", "Driving ka lesson"]
        with patch("clip_ai.ask", return_value=draft):
            fields = write_seo("codex", self.group, autopilot=True, recent_titles=history)
        self.assertEqual(fields["title"], draft["titleOptions"][0])
        self.assertEqual(fields["packaging"]["reviewIssues"], [])

    def test_autopilot_catches_hook_repeating_devanagari_spoken_opening_after_romanization(self):
        hindi_group = [(1, 10, "मुझे लगा यह आसान होगा।")]
        hindi_captions = {"captions": [{"id": 0, "text": "Mujhe laga yeh aasaan hoga."}]}
        draft = {**self.metadata, **hindi_captions, "hookText": "Mujhe laga",
                 "hookOptions": ["Papa ne roka"], "searchOptions": ["gaadi ka twist", "gaadi ki baat"]}
        with patch("clip_ai.ask", return_value=draft):
            _, fields = write_clip("codex", hindi_group, autopilot=True)
        self.assertEqual(fields["hookText"], "Papa ne roka")
        self.assertEqual(fields["packaging"]["reviewIssues"], [])
        no_alt = {**draft, "hookOptions": []}
        with patch("clip_ai.ask", side_effect=[no_alt, no_alt]):
            _, unresolved = write_clip("codex", hindi_group, autopilot=True)
        self.assertTrue(any("differs from the spoken opening" in issue for issue in unresolved["packaging"]["reviewIssues"]))

    def test_autopilot_prefers_non_empty_hook_option_when_primary_hook_is_missing(self):
        draft = {**self.metadata, "hookText": "",
                 "hookOptions": ["Papa ne aaj yeh bol diya"],
                 "searchOptions": ["gaadi ka twist", "gaadi ka kharcha"]}
        with patch("clip_ai.ask", side_effect=[draft, draft]):
            fields = write_seo("codex", self.group, autopilot=True)
        self.assertEqual(fields["hookText"], "Papa ne aaj yeh bol diya")

    def test_separate_providers_get_separate_tasks(self):
        with patch("clip_ai.ask", side_effect=[self.captions, self.metadata]) as ask:
            self.assertEqual(write_captions("antigravity", self.group), self.group)
            source = {"title": "Driving stories", "channel": "Example creator"}
            fields = write_seo("codex", self.group, source=source)
            self.assertEqual(fields.pop("packaging")["titleIssues"], ["no-number"])
            self.assertEqual(fields, self.metadata)

        (generation_cli, generation_prompt), (seo_cli, seo_prompt) = [call.args for call in ask.call_args_list]
        self.assertEqual((generation_cli, seo_cli), ("antigravity", "codex"))
        self.assertIn('"captions"', generation_prompt)
        self.assertNotIn('"title"', generation_prompt)
        self.assertIn('"title"', seo_prompt)
        self.assertNotIn('"captions"', seo_prompt)
        self.assertEqual(json.loads(seo_prompt.split("\nDATA\n", 1)[1])["source"], source)

    def test_one_provider_can_write_captions_and_seo_in_one_request(self):
        with patch("clip_ai.ask", return_value={**self.captions, **self.metadata}) as ask:
            captions, fields = write_clip("codex", self.group)
        self.assertEqual(captions, self.group)
        self.assertIn("titleScore", fields.pop("packaging"))
        self.assertEqual(fields, self.metadata)
        ask.assert_called_once()

    def test_the_title_with_the_fewest_packaging_issues_wins(self):
        # yt-package: write several, lint them all, keep the best. The vague, over-long first draft loses.
        reply = {**self.metadata, "title": "Sabse insane aur crazy gaadi wala joke jo aapne kabhi nahi suna hoga",
                 "titleOptions": ["Gaadi ka hisaab", "Gaadi ka 3 lakh ka hisaab", "#bad title"]}
        with patch("clip_ai.ask", return_value=reply):
            fields = write_seo("codex", self.group)
        self.assertEqual(fields["title"], "Gaadi ka 3 lakh ka hisaab")
        self.assertNotIn("titleOptions", fields)
        packaging = fields["packaging"]
        self.assertEqual(packaging["titleIssues"], [])
        self.assertEqual([item["title"] for item in packaging["alternatives"]][0], "Gaadi ka hisaab")
        self.assertEqual(len(packaging["alternatives"]), 2, "an option that breaks the format is dropped")

    def test_niche_outliers_travel_as_data_and_name_the_formula(self):
        trend = {"formula": "The Mistake", "examples": ["Stop doing this at weddings"]}
        with patch("clip_ai.ask", return_value=self.metadata) as ask:
            write_seo("codex", self.group, trend=trend)
        instructions, data = ask.call_args.args[1].split("\nDATA\n", 1)
        self.assertIn('"The Mistake" title shape', instructions)
        self.assertNotIn("weddings", instructions)
        self.assertEqual(json.loads(data)["nicheOutliers"], trend["examples"])

    def test_youtube_tag_limit_includes_commas_and_quotes_around_multiword_tags(self):
        tags = [f"{number:02d} " + "x" * 37 for number in range(11)]
        at_limit = [*tags, "12 " + "x" * 22]
        self.assertEqual(validate_seo({**self.metadata, "tags": at_limit})["tags"], at_limit)
        with self.assertRaisesRegex(ValueError, "500-character limit"):
            validate_seo({**self.metadata, "tags": [*tags, at_limit[-1] + "x"]})
        variants = ["e-rickshaw", "E Rickshaw", "e riksha", "C++", "C"]
        self.assertEqual(validate_seo({**self.metadata, "tags": variants})["tags"],
                         ["e-rickshaw", "e riksha", "C++", "C"])

    def test_autopilot_varies_title_formula_after_consecutive_repeats(self):
        # Two consecutive "The Mistake" titles trigger a diversity tie-breaker favoring a fresh strong formula.
        draft = {
            **self.metadata,
            "title": "Stop making this 1 gaadi mistake",
            "titleOptions": ["Gaadi ka 3 lakh hisaab"],
            "description": "Gaadi ka hisaab aur twist sun kar sab has pade. Gaadi ka kharcha bhi badh gaya.",
            "hookText": "Papa ne roka",
            "searchOptions": ["gaadi ka twist", "gaadi ka kharcha"],
        }
        history = ["Stop doing this at shaadi", "Stop making this metro mistake"]
        with patch("clip_ai.ask", return_value=draft) as ask:
            fields = write_seo("codex", self.group, autopilot=True, recent_titles=history)
        instructions = ask.call_args.args[1].split("\nDATA\n", 1)[0]
        self.assertIn("vary the title formula", instructions)
        self.assertEqual(fields["title"], "Gaadi ka 3 lakh hisaab")
        self.assertEqual(fields["packaging"]["reviewIssues"], [])

    def test_first_comment_rewrites_generic_bait_and_sanitizes_unfixed_spam(self):
        from playbook import sanitize_first_comment

        draft = {
            **self.metadata,
            "description": "Gaadi ka hisaab aur twist sun kar sab has pade. Gaadi ka kharcha bhi badh gaya.",
            "hookText": "Papa ne roka",
            "searchOptions": ["gaadi ka twist", "gaadi ka kharcha"],
            "firstComment": "Sabse funny line kaunsi lagi? Comment mein batao!",
        }
        revised = {
            **draft,
            "firstComment": "Gaadi ka kharcha dekh kar aap bhi plan badal dete kya?",
        }
        with patch("clip_ai.ask", side_effect=[draft, revised]) as ask:
            fields = write_seo("codex", self.group, autopilot=True,
                               recent_comments=["Old comment on another clip"])
        self.assertEqual(ask.call_count, 2)
        self.assertIn("Replace the generic firstComment", ask.call_args_list[1].args[1])
        self.assertEqual(fields["firstComment"], revised["firstComment"])
        self.assertEqual(fields["packaging"]["reviewIssues"], [])

        # If a generic or duplicate firstComment still survives retry, sanitize_first_comment drops it instead of posting spam or holding the clip.
        with patch("clip_ai.ask", side_effect=[draft, draft]):
            stuck = write_seo("codex", self.group, autopilot=True)
        self.assertTrue(any("firstComment" in issue for issue in stuck["packaging"]["reviewIssues"]))
        cleaned = sanitize_first_comment(stuck, speech="Mujhe laga it was easy.")
        self.assertEqual(cleaned["firstComment"], "")
        self.assertEqual(cleaned["packaging"]["reviewIssues"], [])

        # Repeating a recent pinned comment is also flagged and rewritten.
        dup = {**revised}
        fresh = {**revised, "firstComment": "Gaadi lene se pehle itna hisaab kaun lagata hai?"}
        with patch("clip_ai.ask", side_effect=[dup, fresh]) as ask:
            fields = write_seo("codex", self.group, autopilot=True, recent_comments=[revised["firstComment"]])
        self.assertIn("distinct from recent Shorts", ask.call_args_list[1].args[1])
        self.assertEqual(fields["firstComment"], fresh["firstComment"])


if __name__ == "__main__":
    unittest.main()
