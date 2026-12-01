"""The scoring tools from the YouTube agent skills, ported so Autopilot can run them without a chat.

Source: https://github.com/jakeschincariol/youtube-agent-skill (MIT licence, Jake Schincariol).

- title_score:  yt-package/title.py, which lints a title and its on-screen text as one pairing.
- classify:     yt-viral/swipe.py's formula match, which classifies a title against the 21 hook
                formulas in yt-script/hooks.json (vendored here as hook-formulas.json).
- shared_formula: yt-viral's "the ONE structural thing they share" among the outliers.
- is_filler:    yt-edit/deadair.py's FILLER rule, used to trim filler lines at the edges of a clip.

The checks are unchanged except two adaptations: Roman Hindi function words count as filler like their
English equivalents, and the results are dictionaries instead of printed reports. A formula label judges a title's wording. It does not explain why a video worked.
"""

import json
import re
from collections import Counter
from pathlib import Path

FORMULA_FILE = Path(__file__).with_name("hook-formulas.json")
FORMULAS = json.loads(FORMULA_FILE.read_text(encoding="utf-8"))["hooks"]
UNCLASSIFIED = "Unclassified"

DESKTOP, MOBILE, HARD = 60, 40, 100
VAGUE = {"amazing", "incredible", "insane", "crazy", "huge", "massive", "ultimate", "best", "powerful",
         "secret", "revolutionary", "mindblowing", "epic", "perfect", "complete", "everything"}
STOP = {"the", "a", "an", "of", "for", "to", "in", "on", "and", "or", "is", "are", "with", "your", "you", "my", "i",
        "this", "that", "it", "how", "what", "why"}
# Roman Hindi function words. Without them every Hinglish title and hook "repeat" each other on ka or ki.
STOP |= {"ka", "ki", "ke", "ko", "se", "mein", "me", "par", "pe", "aur", "ya", "hai", "hain", "ho", "toh", "bhi",
         "hi", "na", "nahi", "kya", "ek", "ye", "yeh", "wo", "woh"}

# deadair.py's filler cue, plus the Roman and Devanagari Hindi fillers that open and close Hinglish stand-up lines.
FILLER_ONLY = re.compile(
    r"^[\s,.!?।-]*((um+|uh+|er+|ah+|hmm+|so|okay|ok|right|yeah|like|anyway|basically|actually|you know|i mean|"
    r"let me see|hold on|toh|haan|haa|acha|accha|achha|matlab|arey|are yaar|arre|bas|chalo|"
    r"उम+|उह+|हम्म+|आह+|अह+|तो|हाँ|हां|अच्छा|मतलब|अरे|अरे यार|बस|चलो|ओके|ठीक)[\s,.!?।-]*)+$", re.I)


def words(text):
    return re.findall(r"[a-z0-9']+", text.lower())


def title_score(title, hook=None):
    """yt-package/title.py `check`: a score out of 100 and the issues by kind."""
    t = " ".join(str(title or "").split())
    n = len(t)
    issues, good = [], []
    if n > HARD:
        issues.append(("length", f"{n} characters - YouTube's hard limit is {HARD}"))
    elif n > DESKTOP:
        issues.append(("length", f"{n} characters - desktop search cuts near {DESKTOP}"))
    else:
        good.append(f"{n} characters, inside the {DESKTOP}-character desktop cut")
    if n > MOBILE:
        head = t[:MOBILE].rsplit(" ", 1)[0]
        issues.append(("mobile", f'a mobile feed shows about "{head}..." - check the subject survives'))
    caps = [w for w in t.split() if len(w) > 2 and w.isupper()]
    if len(caps) > 2:
        issues.append(("shouting", f"{len(caps)} all-caps words - two is the ceiling before it reads as spam"))
    elif caps:
        good.append(f"{len(caps)} all-caps word for emphasis")
    vague = [w for w in words(t) if w in VAGUE]
    if vague:
        issues.append(("vague", f"{', '.join(sorted(set(vague)))} - swap for a number, a name or a date"))
    numbers = re.findall(r"\d[\d,.]*%?", t)
    if numbers:
        good.append(f"carries a concrete figure ({', '.join(numbers[:3])})")
    else:
        issues.append(("no-number", "no number, date or name - the most reliable single fix"))
    if t.endswith("?"):
        good.append("open question in the title")
    if not [w for w in words(t)[:3] if w not in STOP]:
        issues.append(("front-load", "the first three words are all filler - move the subject forward"))
    if hook:
        shared = (set(words(t)) - STOP) & (set(words(hook)) - STOP)
        if shared:
            issues.append(("duplicate", f"thumbnail repeats the title on {', '.join(sorted(shared))} - "
                                        "the thumbnail should say what the title does not"))
        else:
            good.append("thumbnail and title carry different words")
        if len(words(hook)) > 4:
            issues.append(("thumb-length", f"{len(words(hook))} words on the thumbnail - three is the ceiling at feed size"))
    score = max(0, min(100, 100 - 14 * len(issues) + 4 * len(good)))
    return {"title": t, "chars": n, "score": score, "issues": issues, "good": good}


def classify(title):
    """swipe.py `classify`: the formula whose patterns the title matches most often."""
    scored = []
    for formula in FORMULAS:
        hits = sum(1 for pattern in formula["match"] if re.search(pattern, title or "", re.I))
        if hits:
            scored.append((hits, formula["name"]))
    scored.sort(reverse=True)
    return scored[0][1] if scored else UNCLASSIFIED


def formula(name):
    return next((item for item in FORMULAS if item["name"] == name), None)


def shared_formula(titles, minimum=2):
    """The formula most of the outliers use, when at least `minimum` of them share it."""
    counts = Counter(name for name in map(classify, titles) if name != UNCLASSIFIED)
    if not counts:
        return None
    name, count = max(counts.items(), key=lambda item: (item[1], item[0]))
    if count < minimum:
        return None
    return {"name": name, "count": count, "of": len(titles), "shape": formula(name)["shape"]}


def is_filler(text):
    return bool(FILLER_ONLY.match(text or ""))
