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
ACRONYMS = {
    "AI", "API", "LLM", "LLMS", "GPU", "GPUS", "CPU", "AWS", "UPI", "SIP",
    "CEO", "CTO", "CFO", "SEO", "CTR", "RPM", "CPM", "GDP", "USD", "INR",
    "NASA", "FBI", "CIA", "DIY", "PDF", "SQL", "CSS", "HTML", "JSON", "MCP",
    "ETF", "EMI", "IPO", "ROI", "AGI", "RTX", "RAM", "SSD", "USB", "VPN",
}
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
    return re.findall(r"(?:[^\W_]|[\u0900-\u097f])+(?:'(?:[^\W_]|[\u0900-\u097f])+)*", (text or "").lower())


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
    caps = []
    for raw_w in t.split():
        alpha = re.sub(r"[^A-Za-z]", "", raw_w)
        if len(alpha) > 2 and alpha.isupper() and alpha not in ACRONYMS:
            caps.append(alpha)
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
            issues.append(("thumb-length", f"{len(words(hook))} words on the thumbnail - four is the ceiling at feed size"))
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


# ── yt-script/hookscore.py (5-property weakest-link hook scorer) ──

HOOK_FILLER = {
    "basically", "actually", "literally", "just", "really", "very", "so", "kind", "sort", "like",
    "guys", "hey", "welcome", "today", "video", "subscribe", "channel",
}
HOOK_VAGUE = {
    "amazing", "incredible", "insane", "crazy", "huge", "massive", "game", "changer", "secret",
    "powerful", "ultimate", "best", "revolutionary", "mind", "blowing", "unbelievable",
}
HOOK_CONCRETE = re.compile(
    r"(?:[$₹€£]\s*\d[\d,.]*(?:\s*(?:k|m|b|t|thousand|million|billion|trillion|lakh|crore)\b)?"
    r"|\b\d[\d,.]*\s*(?:seconds?|minutes?|hours?|days?|weeks?|months?|years?)\b"
    r"|\b\d[\d,.]*\s*%"
    r"|\b\d[\d,.]*\s*(?:k|m|b|t|x|s|h)\b"
    r"|\b\d[\d,.]*\b)",
    re.I,
)
HOOK_YOU = re.compile(r"\b(you|your|you're|youre|yourself|aap|aapka|aapke|tum|tumhara)\b", re.I)
HOOK_STAKE = re.compile(
    r"\b(lose|losing|lost|wasting|waste|quit|fail|broke|cost|costs|risk|before|stop|never|die|dying|dead|"
    r"trap|crash|mistake|wrong|burn|burning|miss|missing|nuksaan|galat|barbaad)\b",
    re.I,
)
HOOK_CURIOSITY = re.compile(
    r"\b(why|how|what|which|until|before|but|nobody|almost|except|reason|actually|kyun|kaise|kya|lekin|asli)\b",
    re.I,
)
HOOK_FIX = {
    "SPECIFICITY": "swap one adjective for a number, a name or a date",
    "ADDRESS": "address the viewer ('you') in the first six words",
    "STAKES": "name what it costs them to keep doing it the current way",
    "CURIOSITY": "cut the half of the sentence that answers itself",
    "BREVITY": "aim for 9 to 24 words so the hook lands in under 10 seconds",
}


def _hook_words(text):
    return re.findall(r"(?:[^\W_]|[\u0900-\u097f]|['%$.₹€£])+", (text or "").lower())


def _proper_noun_count(text):
    tokens = (text or "").split()
    count = 0
    for idx in range(1, len(tokens)):
        prev = tokens[idx - 1]
        if prev.endswith((".", "!", "?", "।", "—", "-")):
            continue
        clean = re.sub(r"^[^A-Za-z]+|[^A-Za-z]+$", "", tokens[idx])
        if not clean or clean == "I":
            continue
        if (clean[0].isupper() and not clean.isupper()) or clean in ACRONYMS:
            count += 1
    return count


def _hook_specificity(text):
    tokens = _hook_words(text)
    if not tokens:
        return 0
    nums = len(HOOK_CONCRETE.findall(text))
    vague = sum(1 for w in tokens if w in HOOK_VAGUE)
    filler = sum(1 for w in tokens if w in HOOK_FILLER)
    score = 34 + nums * 22 - vague * 16 - filler * 5
    score += min(18, 6 * _proper_noun_count(text))
    return max(0, min(100, score))


def _hook_address(text):
    hits = len(HOOK_YOU.findall(text))
    early = 30 if HOOK_YOU.search(" ".join(text.split()[:6])) else 0
    return max(0, min(100, 26 + hits * 20 + early))


def _hook_stakes(text):
    hits = len(HOOK_STAKE.findall(text))
    return max(0, min(100, 22 + hits * 26 + (14 if HOOK_CONCRETE.search(text) else 0)))


def _hook_curiosity(text):
    hits = len(HOOK_CURIOSITY.findall(text))
    question = 18 if text.strip().endswith("?") else 0
    closed = -18 if re.search(r"\b(because|so that|which means)\b", text, re.I) else 0
    return max(0, min(100, 24 + hits * 17 + question + closed))


def _hook_brevity(text):
    count = len(_hook_words(text))
    if count == 0:
        return 0
    if 9 <= count <= 24:
        return 100
    if count < 9:
        return max(30, 100 - (9 - count) * 11)
    return max(10, 100 - (count - 24) * 7)


def hook_score(text):
    """yt-script/hookscore.py: score a spoken opening hook across 5 properties with 60/40 weakest-link weighting."""
    cleaned = " ".join(str(text or "").split())
    props = {
        "SPECIFICITY": _hook_specificity(cleaned),
        "ADDRESS": _hook_address(cleaned),
        "STAKES": _hook_stakes(cleaned),
        "CURIOSITY": _hook_curiosity(cleaned),
        "BREVITY": _hook_brevity(cleaned),
    }
    vals = list(props.values())
    verdict = round(0.6 * (sum(vals) / len(vals)) + 0.4 * min(vals))
    band = "STRONG" if verdict >= 72 else "WORKABLE" if verdict >= 55 else "WEAK"
    name = classify(cleaned)
    weakest = min(props, key=props.get)
    return {
        "hook": cleaned,
        "properties": props,
        "verdict": verdict,
        "band": band,
        "formula": name,
        "weakest": weakest,
        "fix": HOOK_FIX[weakest],
    }


def pick_best_hook(hooks):
    """Score candidate spoken hooks via hook_score() and return the winner plus ranked alternatives."""
    cleaned = list(dict.fromkeys(" ".join(str(item or "").split()) for item in (hooks or []) if str(item or "").strip()))
    if not cleaned:
        return {"winner": None, "ranked": []}
    ranked = sorted((hook_score(item) for item in cleaned), key=lambda row: (-row["verdict"], -row["properties"]["BREVITY"]))
    return {"winner": ranked[0], "ranked": ranked}


# ── yt-chapters/chapters.py (YouTube chapter validation & description formatter) ──

def format_timestamp(seconds):
    total = max(0, int(round(float(seconds or 0))))
    hours, rem = divmod(total, 3600)
    minutes, secs = divmod(rem, 60)
    return f"{hours}:{minutes:02d}:{secs:02d}" if hours else f"{minutes}:{secs:02d}"


def build_chapters(sections, total_duration):
    """Validate and format YouTube chapters (must start at 0:00, >=3 entries, each >=10s)."""
    min_len = 10.0
    try:
        total = max(0.0, float(total_duration or 0.0))
    except (TypeError, ValueError):
        total = 0.0
    raw = []
    for item in sections or []:
        if not isinstance(item, dict):
            continue
        title = " ".join(str(item.get("title") or item.get("chapter") or "").split())[:64]
        try:
            start = float(item.get("startSec", item.get("start", 0.0)) or 0.0)
        except (TypeError, ValueError):
            continue
        if not title:
            continue
        raw.append({"start": max(0.0, round(start, 2)), "title": title})
    if not raw:
        return {"valid": False, "chapters": [], "block": "", "reason": "No chapters provided."}

    raw.sort(key=lambda row: row["start"])
    # Snap a tiny intro drift (<=5s) to 0.0; larger offsets stay flagged as invalid per YouTube's 0:00 rule.
    if raw[0]["start"] <= 5.0:
        raw[0]["start"] = 0.0
    merged = [raw[0]]
    for entry in raw[1:]:
        prev = merged[-1]
        if entry["title"].lower() == prev["title"].lower():
            continue
        if entry["start"] - prev["start"] < min_len:
            continue
        if total and total - entry["start"] < min_len:
            continue
        merged.append(entry)

    chapters = []
    for idx, entry in enumerate(merged):
        end = merged[idx + 1]["start"] if idx + 1 < len(merged) else max(total, entry["start"])
        chapters.append({
            "start": round(entry["start"], 2),
            "label": format_timestamp(entry["start"]),
            "title": entry["title"],
            "seconds": round(max(0.0, end - entry["start"]), 2),
        })

    checked_durations = chapters if total > 0 else chapters[:-1]
    valid = (
        len(chapters) >= 3
        and chapters[0]["start"] == 0.0
        and all(ch["seconds"] >= min_len for ch in checked_durations)
    )
    block = "\n".join(f"{ch['label']} {ch['title']}" for ch in chapters) if valid else ""
    reason = "" if valid else "YouTube requires 3+ chapters starting at 0:00, each at least 10 seconds long."
    return {"valid": valid, "chapters": chapters, "block": block, "reason": reason}
