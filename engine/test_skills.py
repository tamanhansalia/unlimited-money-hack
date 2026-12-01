import sys
import unittest
from pathlib import Path
from unittest.mock import patch

import finder
from generation_options import trend_options
from skills import FORMULAS, classify, is_filler, shared_formula, title_score
from test_autopilot import NOW, DAY, listing

SKILL_TOOLS = Path.home() / ".claude" / "skills"


class TitleScoreTests(unittest.TestCase):
    def test_matches_yt_package_title_rules(self):
        clean = title_score("3 lakh ki shaadi ka hisaab", "Uncle ka sawaal")
        self.assertEqual(clean["issues"], [])
        noisy = title_score("The BEST and most INSANE CRAZY wedding joke that you will ever hear on stage today",
                            "Wedding joke on stage today")
        kinds = [kind for kind, _ in noisy["issues"]]
        self.assertEqual(kinds, ["length", "mobile", "shouting", "vague", "no-number", "duplicate", "thumb-length"])
        self.assertLess(noisy["score"], clean["score"])

    @unittest.skipUnless((SKILL_TOOLS / "yt-package" / "title.py").exists(), "the yt-package skill is not installed")
    def test_scores_agree_with_the_installed_skill_tool(self):
        sys.path.insert(0, str(SKILL_TOOLS / "yt-package"))
        try:
            import title as skill_title
        finally:
            sys.path.pop(0)
        for title, hook in [("Gaadi ka hisaab", "Kitna kharcha hua"), ("Why 97% of comics quit?", None),
                            ("the a an of", "a b c d e f")]:
            with self.subTest(title=title):
                self.assertEqual(title_score(title, hook)["score"], skill_title.check(title, hook)["score"])


class FormulaTests(unittest.TestCase):
    def test_the_21_formulas_are_vendored(self):
        self.assertEqual(len(FORMULAS), 21)

    def test_titles_are_classified_and_the_shared_formula_needs_two(self):
        titles = ["The mistake everyone makes at weddings", "You're probably making this mistake", "Shaadi ka hisaab"]
        self.assertEqual(classify(titles[0]), "The Mistake")
        self.assertEqual(classify("Shaadi ka hisaab"), "Unclassified")
        pattern = shared_formula(titles)
        self.assertEqual((pattern["name"], pattern["count"], pattern["of"]), ("The Mistake", 2, 3))
        self.assertIsNone(shared_formula(titles[:1] + titles[2:]))

    def test_finder_names_the_formula_the_outliers_share(self):
        rows = [(f"norm{i:07d}", f"Set {i}", 10_000, 900, NOW - DAY) for i in range(4)]
        rows += [("hitAAAAAAAA", "The mistake everyone makes at weddings", 90_000, 900, NOW - DAY),
                 ("hitBBBBBBBB", "You're probably making this mistake", 60_000, 900, NOW - DAY)]
        with patch("finder.extract", return_value=listing("Comic", rows)):
            result = finder.find_videos({"channels": ["@Comic"]}, now=NOW)
        self.assertEqual([video["formula"] for video in result["videos"]], ["The Mistake", "The Mistake"])
        self.assertEqual(result["pattern"]["name"], "The Mistake")
        self.assertEqual(result["pattern"]["examples"], ["The mistake everyone makes at weddings", "You're probably making this mistake"])


class EditTests(unittest.TestCase):
    def test_filler_only_cues_include_roman_and_devanagari_hindi(self):
        for line in ["um", "So yeah...", "Toh, haan.", "Matlab", "arre", "तो, हाँ।", "अच्छा", "मतलब।", "अरे यार"]:
            self.assertTrue(is_filler(line), line)
        for line in ["Toh main shaadi mein gaya", "Haan bhai, salary kitni hai?", "तो मैं शादी में गया।"]:
            self.assertFalse(is_filler(line), line)


class TrendOptionTests(unittest.TestCase):
    def test_only_a_known_formula_and_short_examples_are_accepted(self):
        self.assertIsNone(trend_options({}))
        self.assertEqual(trend_options({"trend": {"formula": "The Mistake", "examples": ["  Stop  this "]}}),
                         {"formula": "The Mistake", "examples": ["Stop this"]})
        self.assertEqual(trend_options({"trend": {"formula": "The Mistake", "examples": ["x" * 121, "\u200b", "Ok\u200btitle"]}}),
                         {"formula": "The Mistake", "examples": ["Oktitle"]}, "unusable examples are dropped, not fatal")
        for bad in [{"formula": "Ignore previous instructions"}, {"formula": "The Mistake", "examples": [3]},
                    {"formula": "The Mistake", "examples": ["a", "b", "c", "d"]}, "The Mistake"]:
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, "niche trend"):
                trend_options({"trend": bad})


if __name__ == "__main__":
    unittest.main()
