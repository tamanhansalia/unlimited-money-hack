import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import finder
from autoclipper import timed_caption_rows
from clip_ai import structured
from generation_options import content_options
from playbook import packaging_issues
from subtitle_render import write_caption_filter

GOOD = {"title": "Gaadi ka hisaab", "hookText": "Kitna kharcha hua", "searchQuery": "gaadi ka hisaab comedy",
        "description": "Gaadi ki baat mein twist hai.", "tags": ["gaadi"], "xPost": "Gaadi ka plan tha."}


class PackagingRuleTests(unittest.TestCase):
    def test_a_clean_pairing_passes(self):
        self.assertEqual(packaging_issues(GOOD), [])

    def test_each_yt_package_rule_reports_one_fix(self):
        cases = {
            "title": ("Is this the most insane and crazy joke ever told on any stage in India", ["Shorten", "vague"]),
            "hookText": ("", ["Add hookText"]),
            "searchQuery": ("", ["Add searchQuery"]),
        }
        for field, (value, expected) in cases.items():
            with self.subTest(field=field):
                issues = " ".join(packaging_issues({**GOOD, field: value}))
                for phrase in expected:
                    self.assertIn(phrase, issues)

    def test_hook_must_not_repeat_the_title(self):
        issues = packaging_issues({**GOOD, "hookText": "Gaadi ka hisaab dekho"})
        self.assertTrue(any("repeats the title on gaadi, hisaab" in issue for issue in issues))

    def test_search_query_words_must_appear_up_front(self):
        issues = packaging_issues({**GOOD, "searchQuery": "wedding roast"})
        self.assertTrue(any("searchQuery" in issue for issue in issues))

    def test_most_of_the_search_query_topic_words_must_appear(self):
        issues = " ".join(packaging_issues({**GOOD, "searchQuery": "gaadi wedding roast standup"}))
        self.assertIn("missing roast, wedding", issues)
        self.assertEqual(packaging_issues({**GOOD, "searchQuery": "gaadi hisaab twist standup"}), [])

    def test_creator_and_genre_cannot_substitute_for_the_clip_premise(self):
        source = {"channel": "Rajat Chauhan"}
        generic = {**GOOD, "title": "Rajat Chauhan Hindi Stand-up",
                   "description": "Rajat Chauhan ka Hindi stand-up comedy clip hai.",
                   "searchQuery": "Rajat Chauhan Hindi stand up comedy AC"}
        issues = " ".join(packaging_issues(generic, source=source))
        self.assertIn("specific premise in the title", issues)
        self.assertIn("missing ac", issues)
        no_topic = {**GOOD, "searchQuery": "Rajat Chauhan Hindi stand up comedy"}
        self.assertIn("specific premise in searchQuery", " ".join(packaging_issues(no_topic, source=source)))
        name_variant = {**no_topic, "searchQuery": "Rajat Chouhan Hindi stand-up"}
        self.assertIn("specific premise in searchQuery", " ".join(packaging_issues(name_variant, source=source)))
        grounded = {**GOOD, "title": "AC Pe Pati Patni Ka Rule",
                    "searchQuery": "Rajat Chauhan pati patni AC stand-up"}
        self.assertEqual(packaging_issues(grounded, source=source), [])

    def test_generic_opening_hooks_earn_a_rewrite(self):
        issues = " ".join(packaging_issues({**GOOD, "hookText": "End tak dekho!"}))
        self.assertIn("Replace the generic hookText", issues)

    def test_hook_is_at_most_four_words(self):
        self.assertEqual(packaging_issues({**GOOD, "hookText": "Papa ne bol diya"}), [])
        issues = " ".join(packaging_issues({**GOOD, "hookText": "Papa ne aaj bol diya"}))
        self.assertIn("2 to 4 words; it has 5", issues)

    def test_shouting_and_filler_openings_are_flagged(self):
        issues = " ".join(packaging_issues({**GOOD, "title": "YEH TOH KYA HUA BHAI"}))
        self.assertIn("all-caps", issues)
        issues = " ".join(packaging_issues({**GOOD, "title": "Ye to ka gaadi"}))
        self.assertIn("first three words", issues)


class ReviewRetryTests(unittest.TestCase):
    def test_review_issues_earn_one_rewrite(self):
        prompts = []

        def answer(provider, prompt):
            prompts.append(prompt)
            return {"value": len(prompts)}

        with patch("clip_ai.ask", side_effect=answer):
            result = structured("codex", "Return a value.", {}, lambda reply: reply["value"],
                                review=lambda value: ["Make it better."] if value == 1 else [])
        self.assertEqual(result, 2)
        self.assertIn("Make it better.", prompts[1])
        self.assertIn('{"value": 1}', prompts[1])

    def test_a_worse_rewrite_keeps_the_better_draft(self):
        issues = {1: ["Hook repeats the title."], 2: ["Hook is missing.", "Search query is missing."]}
        with patch("clip_ai.ask", side_effect=[{"value": 1}, {"value": 2}]):
            result = structured("codex", "Return a value.", {}, lambda reply: reply["value"], review=issues.get)
        self.assertEqual(result, 1)

    def test_a_usable_answer_survives_a_broken_rewrite(self):
        replies = iter([{"value": 1}, {"broken": True}])
        with patch("clip_ai.ask", side_effect=lambda *_: next(replies)):
            result = structured("codex", "Return a value.", {}, lambda reply: reply["value"],
                                review=lambda value: ["Make it better."])
        self.assertEqual(result, 1)

    def test_a_usable_answer_survives_a_rewrite_timeout(self):
        with patch("clip_ai.ask", side_effect=[{"value": 1}, RuntimeError("CLI timed out.")]):
            result = structured("codex", "Return a value.", {}, lambda reply: reply["value"],
                                review=lambda value: ["Make it better."])
        self.assertEqual(result, 1)


class ContentOptionTests(unittest.TestCase):
    def test_niche_and_hook_are_optional_and_checked(self):
        self.assertEqual(content_options({}), ("", False))
        self.assertEqual(content_options({"niche": "  Hindi   stand-up ", "hook": True}), ("Hindi stand-up", True))
        with self.assertRaisesRegex(ValueError, "niche"):
            content_options({"niche": "x" * 81})
        with self.assertRaisesRegex(ValueError, "hook"):
            content_options({"hook": "yes"})


class HookOverlayTests(unittest.TestCase):
    def test_hook_shows_for_the_first_seconds_at_the_top(self):
        with tempfile.TemporaryDirectory() as temp:
            workdir = Path(temp)
            write_caption_filter(workdir, [(10, 14, "Pehli line")], (10, 30), "fill", "classic", hook="Kitna kharcha hua")
            ass = (workdir / "captions.ass").read_text(encoding="utf-8")
        self.assertIn("Style: Hook,", ass)
        self.assertIn(",150,1\n", ass.split("Style: Hook,", 1)[1].split("\n", 1)[0] + "\n")
        self.assertIn("Dialogue: 0,0:00:00.00,0:00:02.50,Hook,,0,0,0,,{\\fad(120,220)}Kitna kharcha hua", ass)

    def test_no_hook_event_without_text(self):
        with tempfile.TemporaryDirectory() as temp:
            workdir = Path(temp)
            write_caption_filter(workdir, [(0, 2, "Line")], (0, 2), "fill", "classic")
            self.assertNotIn(",Hook,", (workdir / "captions.ass").read_text(encoding="utf-8"))


def listing(channel, videos, followers=1000):
    return {"channel": channel, "channel_follower_count": followers, "entries": [
        {"id": video_id, "title": title, "view_count": views, "duration": duration, "timestamp": stamp}
        for video_id, title, views, duration, stamp in videos]}


NOW = 1_800_000_000
DAY = 86400


class FinderTests(unittest.TestCase):
    def test_seo_search_examples_use_public_titles_and_exclude_the_source(self):
        from yt_dlp.utils import DownloadError

        entries = [{"id": "GInN-R82iEQ", "title": "Behan Ki Shaadi"},
                   {"id": "q4h7YTgG74Q", "title": "  Rajat Chauhan    behen ki shadi  "}, None,
                   {"id": "4FWDj617oBY", "title": "Rajat Chauhan behen ki shadi"},
                   {"id": "VDGDtyucw2c"}]
        with patch.object(finder, "extract", return_value={"entries": entries}) as extract:
            self.assertEqual(finder.seo_search_examples("GInN-R82iEQ", "Behan Ki Shaadi | Stand-up", "Rajat Chauhan"),
                             ["Rajat Chauhan behen ki shadi"])
            self.assertEqual(extract.call_args.args[0], "ytsearch5:Behan Ki Shaadi Rajat Chauhan")
        with patch.object(finder, "extract", side_effect=DownloadError("Offline")):
            self.assertEqual(finder.seo_search_examples("GInN-R82iEQ", "Behan Ki Shaadi", "Rajat Chauhan"), [])

    def test_creative_commons_checks_each_video_on_the_creator_channel(self):
        good = "licensedAAA"
        bad = "standardAAA"
        flat = listing("Comic", [(good, "Licensed", 50, 600, NOW), (bad, "Standard", 100, 600, NOW)])
        def extract(url, options):
            if url.endswith("/videos"):
                return flat
            return {"title": "Set", "view_count": 100, "duration": 600, "timestamp": NOW,
                    "channel_url": "https://www.youtube.com/@Comic",
                    "license": "Creative Commons Attribution license (reuse allowed)" if good in url else "Standard YouTube License"}
        with patch("finder.extract", side_effect=extract):
            result = finder.find_videos({"channels": ["@Comic"], "ranking": "eligible", "creativeCommons": True}, now=NOW)
        self.assertEqual([(video["id"], video["license"]) for video in result["videos"]], [(good, finder.CC_BY_LICENSE)])

    def test_timed_captions_preserve_absolute_times_and_skip_non_speech(self):
        data = {"events": [
            {"tStartMs": 4000, "dDurationMs": 1200, "segs": [{"utf8": "[music]"}]},
            {"tStartMs": 7200, "dDurationMs": 4000, "segs": [{"utf8": "[applause]\n"}, {"utf8": "Ek joke."}]},
            {"tStartMs": 10000, "dDurationMs": 4000, "segs": [{"utf8": "Doosra joke."}]}
        ]}
        self.assertEqual(timed_caption_rows(data, 12), [(7.2, 10, "Ek joke."), (10, 12, "Doosra joke.")])

    def test_speech_recognition_captions_keep_word_times_and_end_with_the_last_word(self):
        # Roll-up json3: every line lasts until the line after next, and each word has an offset.
        data = {"events": [
            {"tStartMs": 418589, "dDurationMs": 2531, "wWinId": 1, "aAppend": 1, "segs": [{"utf8": "\n"}]},
            {"tStartMs": 418599, "dDurationMs": 4401, "wWinId": 1, "segs": [
                {"utf8": "और"}, {"utf8": " मेरा", "tOffsetMs": 191}, {"utf8": " सवाल", "tOffsetMs": 640}]},
            {"tStartMs": 421110, "dDurationMs": 1890, "wWinId": 1, "aAppend": 1, "segs": [{"utf8": "\n"}]},
            {"tStartMs": 421120, "dDurationMs": 3919, "wWinId": 1, "segs": [
                {"utf8": "इतनी"}, {"utf8": " ज्यादा", "tOffsetMs": 320}]},
            {"tStartMs": 425039, "dDurationMs": 5720, "wWinId": 1, "segs": [{"utf8": "[संगीत]"}]},
        ]}
        words = {}
        rows = timed_caption_rows(data, 731, words)
        self.assertEqual([text for _, _, text in rows], ["और मेरा सवाल", "इतनी ज्यादा"])
        self.assertTrue(all(end <= following for (_, end, _), (following, _, _) in zip(rows, rows[1:])))
        first, second = rows
        self.assertEqual(first[0], 418.599)
        # The last word lasts about as long as the others, not through the pause after it.
        self.assertLess(first[1], 420.0)
        self.assertEqual([round(a, 3) for a, _, _ in words[first[:2]]], [418.599, 418.79, 419.239])
        self.assertEqual(words[second[:2]][-1][2], "ज्यादा")
        self.assertLessEqual(second[1], 425.039)

    def test_ranked_eligible_mode_can_use_a_small_channel_without_a_median(self):
        new = ("recentAAAAA", "New set", 20, 900, NOW - DAY)
        old = ("oldsetAAAAA", "Old set", 200, 900, NOW - 2 * DAY)
        long = ("longsetAAAA", "Long set", 1000, 3600, NOW)
        options = {"channels": ["@Small"], "minDuration": 300, "maxDuration": 1500}
        progress = []
        with patch("finder.extract", return_value=listing("Small", [old, new, long])):
            strict = finder.find_videos(options, now=NOW)
            relaxed = finder.find_videos({**options, "ranking": "eligible"}, now=NOW, progress=progress.append)
        self.assertEqual(strict["videos"], [])
        self.assertEqual([video["id"] for video in relaxed["videos"]], [new[0], old[0]])
        self.assertEqual(progress, ["Reading channel uploads · 0 of 1", "Reading channel uploads · 1 of 1"])

    def test_channel_links_are_normalised(self):
        self.assertEqual(finder.channel_page("@GauravKapoor"), "https://www.youtube.com/@GauravKapoor")
        self.assertEqual(finder.channel_page("youtube.com/@GauravKapoor/videos"), "https://www.youtube.com/@GauravKapoor")
        self.assertEqual(finder.channel_page("https://www.youtube.com/channel/UCkS7Vxu4PjM99w0Is6idjcg"),
                         "https://www.youtube.com/channel/UCkS7Vxu4PjM99w0Is6idjcg")
        with self.assertRaisesRegex(ValueError, "not a YouTube channel"):
            finder.channel_page("https://example.com/@someone")

    def test_videos_rank_by_multiple_of_their_own_channel_median(self):
        big = listing("Big", [
            ("bigAAAAAAAA", "Big normal", 1_000_000, 900, NOW - DAY),
            ("bigBBBBBBBB", "Big hit", 3_000_000, 900, NOW - 2 * DAY),
            ("bigCCCCCCCC", "Big other", 1_000_000, 900, NOW - 3 * DAY),
            ("bigDDDDDDDD", "Big short", 9_000_000, 50, NOW - 3 * DAY),
            ("bigEEEEEEEE", "Big old", 9_000_000, 900, NOW - 400 * DAY),
        ])
        small = listing("Small", [(f"small{i:06d}", f"Small {i}", 10_000, 900, NOW - DAY) for i in range(4)]
                        + [("smallHITXXX", "Small hit", 80_000, 900, NOW - DAY)])
        search = {"entries": [{"id": "searchAAAAA", "title": "Found", "duration": 1200},
                              {"id": "bigBBBBBBBB", "title": "Dup", "duration": 900}]}
        details = {"id": "searchAAAAA", "title": "Found", "view_count": 50_000, "duration": 1200,
                   "upload_date": "20270101", "channel": "Small", "channel_url": "https://www.youtube.com/@Small"}

        def extract(url, options):
            if "youtube.com/results?" in url:
                return search
            if "watch?v=" in url:
                return details
            if url == "https://www.youtube.com/@Big/videos":
                return big
            if url == "https://www.youtube.com/@Small/videos":
                return small
            raise RuntimeError("ERROR: [youtube:tab] @Broken: This channel does not exist.")

        with patch("finder.extract", side_effect=extract):
            result = finder.find_videos({"channels": ["@Big", "@Broken"], "keywords": ["comedy"],
                                         "maxAgeDays": 30, "minDuration": 180, "exclude": ["bigAAAAAAAA"]}, now=NOW)

        # Big hit (1.0×) and Big other (0.33×) are eligible but are not outliers, so they are not offered.
        ranked = [(video["id"], video["multiple"]) for video in result["videos"]]
        self.assertEqual(ranked, [("searchAAAAA", 5.0)])
        self.assertEqual((result["considered"], result["minMultiple"]), (3, 1.5))
        self.assertEqual(result["videos"][0]["source"], "search")
        self.assertEqual(result["videos"][0]["query"], "comedy")
        self.assertEqual(result["warnings"], ["Could not read @Broken: This channel does not exist."])
        self.assertEqual({channel["name"]: channel["median"] for channel in result["channels"]},
                         {"Big": 3_000_000, "Small": 10_000})

    def test_every_source_failing_is_an_error(self):
        with patch("finder.extract", side_effect=RuntimeError("Unable to download webpage")):
            with self.assertRaisesRegex(RuntimeError, "Unable to download webpage"):
                finder.find_videos({"channels": ["@Big"]}, now=NOW)

    def test_scoped_search_uses_the_listed_channel_id_and_ignores_other_uploaders(self):
        channel_id = "UC" + "a" * 22
        other_id = "UC" + "b" * 22
        own, reaction = "original001", "reaction001"

        def extract(url, options):
            if "youtube.com/results?" in url:
                return {"entries": [{"id": own, "duration": 600}, {"id": reaction, "duration": 600}]}
            if "watch?v=" in url:
                normal = url.endswith(own)
                return {"channel_id": channel_id if normal else other_id,
                        "channel": "Creator" if normal else "Reactions",
                        "title": "A comedy set" if normal else "A reaction video",
                        "duration": 600, "view_count": 1000}
            if url == "https://www.youtube.com/@Creator/videos":
                return {"channel": "Creator", "channel_id": channel_id, "entries": []}
            raise AssertionError(f"Unexpected channel lookup: {url}")

        with patch("finder.extract", side_effect=extract):
            result = finder.find_videos({"channels": ["@Creator"], "keywords": ["Hindi stand up"],
                                         "ranking": "eligible", "listedChannelsOnly": True}, now=NOW)
        self.assertEqual([video["id"] for video in result["videos"]], [own])

    def test_open_discovery_combines_trending_and_relevant_searches_and_spreads_creators(self):
        self.assertEqual(finder.youtube_search_sp(max_age_days=30), "EgQIBBAB")
        self.assertEqual(finder.youtube_search_sp(max_age_days=30, sort_by_views=True), "CAMSBAgEEAE=")
        self.assertEqual(finder.youtube_search_sp(max_age_days=90), "EgQIBRAB")
        self.assertEqual(finder.youtube_search_sp(max_age_days=30, creative_commons=True), "EgYIBBABMAE=")
        self.assertEqual(finder.trending_age_days(90), 30)
        self.assertEqual(finder.trending_age_days(7), 7)

        ch_a = "UC" + "A" * 22
        ch_b = "UC" + "B" * 22
        seen_urls = []

        def flat(vid, title, views, ch_id, ch_name):
            return {"id": vid, "title": title, "view_count": views, "duration": 900,
                    "timestamp": NOW - 5 * DAY, "channel": ch_name, "channel_id": ch_id}

        def extract(url, options):
            seen_urls.append(url)
            if "youtube.com/results?" in url:
                if "sp=CAMSBAgEEAE%3D" in url:
                    return {"entries": [
                        flat("offtopic001", "Unrelated rap battle episode", 9_000_000, "UC" + "Z" * 22, "Offtopic"),
                        flat("viralA00001", "Stand-up viral hit one", 800_000, ch_a, "Creator A"),
                        flat("viralA00002", "Stand-up viral hit two", 600_000, ch_a, "Creator A"),
                        flat("viralA00003", "Stand-up viral hit three", 500_000, ch_a, "Creator A"),
                    ]}
                return {"entries": [
                    flat("risingB0001", "Rising B breakout set", 90_000, ch_b, "Creator B"),
                ]}
            if url.endswith(f"/channel/{ch_a}/videos"):
                return {**listing("Creator A", [(f"normA{i:06d}", f"Norm A {i}", 100_000, 900, NOW - 10 * DAY) for i in range(4)]),
                        "channel_id": ch_a}
            if url.endswith(f"/channel/{ch_b}/videos"):
                return {**listing("Creator B", [(f"normB{i:06d}", f"Norm B {i}", 20_000, 900, NOW - 10 * DAY) for i in range(4)]),
                        "channel_id": ch_b}
            raise AssertionError(f"Should not need slow watch?v= lookup when flat details exist: {url}")

        with patch("finder.extract", side_effect=extract):
            result = finder.find_videos({"channels": [], "keywords": ["Hindi stand up"],
                                         "maxAgeDays": 90, "ranking": "outliers"}, now=NOW)
        self.assertTrue(any("sp=EgQIBRAB" in u for u in seen_urls), "uses recent relevance search")
        self.assertTrue(any("sp=CAMSBAgEEAE%3D" in u for u in seen_urls), "uses This-month view-sorted trending search")
        self.assertFalse(any("watch?v=" in u for u in seen_urls), "skips redundant watch?v= fetches")
        # Creator A capped at 2 search hits, and top picks spread across creators before Creator A's 2nd hit.
        self.assertEqual([v["id"] for v in result["videos"]], ["viralA00001", "risingB0001", "viralA00002"])
        self.assertEqual([v["multiple"] for v in result["videos"]], [8.0, 4.5, 6.0])

    def test_duplicate_upload_titles_count_once_and_respect_history(self):
        title = "Ravi Gupta on office life and overtime"
        first = "duplicate01"
        second = "duplicate02"
        other = "different01"
        upload_list = listing("Comedy", [
            (first, title, 80_000, 600, NOW - DAY),
            (second, "#comedy " + title.upper(), 40_000, 600, NOW - DAY),
            (other, "A different topic from a different set", 15_000, 600, NOW - DAY),
            ("different02", "Normal set", 15_000, 600, NOW - DAY)
        ])
        options = {"channels": ["@Comedy"], "ranking": "eligible"}
        with patch("finder.extract", return_value=upload_list):
            ranked = finder.find_videos(options, now=NOW)
            after = finder.find_videos({**options, "exclude": [first], "excludeTitles": [title]}, now=NOW)
        self.assertEqual([video["id"] for video in ranked["videos"]][:2], [first, other])
        self.assertNotIn(second, [video["id"] for video in after["videos"]])

    def test_options_are_checked(self):
        for options, message in [({}, "at least one channel"), ({"keywords": ["x" * 81]}, "searches"),
                                 ({"channels": ["@Big"], "exclude": ["bad"]}, "processed"),
                                 ({"channels": ["@Big"], "minDuration": 9000, "maxDuration": 600}, "shorter")]:
            with self.subTest(options=options):
                with self.assertRaisesRegex(ValueError, message):
                    finder.find_videos(options)


if __name__ == "__main__":
    unittest.main()
