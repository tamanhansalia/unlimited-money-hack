"""AI Director for original Tech, AI, Finance, and Educational explainer videos (v3).

Solves the topic-to-script disconnect permanently:
1. `research_topics()` returns rich per-topic `dossier` objects (verified facts, metrics, sources,
   viewer questions) powered by Last30Days CLI + HN + GitHub + Reddit + YouTube Comments.
2. `generate_storyboard()` accepts the clicked topic's `research_context` (or runs an on-demand
   `gather_topic_dossier()` for custom topics) so even offline CLIs (`codex`, `claude`) ALWAYS have
   current grounded facts about the EXACT topic.
3. `normalize_storyboard()` hard-locks `storyboard["topic"]` to the user's selected topic and
   `verify_topic_alignment()` checks entity/keyword overlap—auto-retrying once if the LLM drifts.
"""

import json
import re
from pathlib import Path

import clip_ai
import explainer_research
import finder
from playbook import AUTOPILOT_PACKAGING_RULES, pick_title, sanitize_first_comment
from skills import FORMULAS, build_chapters, classify, hook_score, pick_best_hook

PRESETS = json.loads(Path(__file__).with_name("explainer-presets.json").read_text(encoding="utf-8"))
CATEGORIES = {item["id"]: item for item in PRESETS["categories"]}
FORMATS = PRESETS["formats"]
STYLES = {item["id"]: item for item in PRESETS.get("styles", [])}
THEMES = PRESETS["themes"]
PRESENTERS = {item["id"]: item for item in PRESETS.get("presenters", [])}
SOUND_DESIGNS = {item["id"]: item for item in PRESETS.get("soundDesigns", [])}
VISUAL_TYPES = tuple(PRESETS["visualTypes"])
ACCENTS = ("primary", "good", "warn", "bad")
MOODS = ("curious", "excited", "presenting", "thinking", "mindblown", "pointing", "celebrating")

LEGACY_THEME_TO_STYLE = {
    "studio-cream": "stick-figure",
    "paper-editorial": "vox-collage",
    "editorial-dark": "fireship-tech",
    "terminal-tech": "fireship-tech",
    "finance-ledger": "vox-collage",
}

DEFAULT_MOOD_BY_VISUAL = {
    "hook_hero": "excited",
    "stat_counter": "mindblown",
    "bar_chart": "pointing",
    "line_chart": "pointing",
    "comparison_split": "thinking",
    "process_flow": "presenting",
    "code_terminal": "curious",
    "timeline_steps": "presenting",
    "quote_callout": "thinking",
    "takeaway_close": "celebrating",
}

STOPWORDS = {
    "how", "why", "what", "when", "where", "who", "does", "did", "can", "will", "the", "and",
    "for", "with", "that", "this", "from", "into", "your", "you", "are", "was", "were", "have",
    "has", "about", "one", "two", "more", "than", "really", "actually", "explained", "video",
}

HUMANIZER_RULES = (
    "HUMANIZER VOICE RULES (blader/humanizer — zero AI slop):\n"
    "- Write like a sharp, slightly skeptical human creator talking to one smart friend across a desk.\n"
    "- NEVER use AI filler or cliché words: 'delve', 'tapestry', 'testament', 'game-changer', 'revolutionize', "
    "'unlock the power', 'landscape', 'seamless', 'in today\\'s fast-paced world', 'let\\'s dive in', 'hey guys', "
    "'buckle up', 'here\\'s the kicker', 'it\\'s not just X, it\\'s Y'.\n"
    "- Vary sentence length naturally: mix crisp 4-word punches with clear 12-word explanations. "
    "Use concrete numbers, real product/company names, and active verbs."
)

_AI_SLOP_REPLACEMENTS = (
    (re.compile(r"^\s*(?:hey guys|welcome back|in today['’]s fast[- ]paced world|let['’]s dive (?:right )?in)[,:.!\s—-]*", re.I), ""),
    (re.compile(r"\bdelve(?:s|d|ing)? into\b", re.I), "look at"),
    (re.compile(r"\bunlock the (?:true )?power of\b", re.I), "use"),
    (re.compile(r"\bgame[- ]changer\b", re.I), "major shift"),
    (re.compile(r"\btestament to\b", re.I), "proof of"),
    (re.compile(r"\btapestry of\b", re.I), "mix of"),
    (re.compile(r"\brevolutioniz(?:e|es|ed|ing)\b", re.I), "changing"),
    (re.compile(r"\butiliz(?:e|es|ed|ing)\b", re.I), "using"),
    (re.compile(r"\bseamlessly\b", re.I), "smoothly"),
    (re.compile(r"\s*—\s*", re.I), ", "),
)


def resolve_style_id(style_or_theme, category="ai"):
    """Resolve any modern style ID or legacy theme ID cleanly into one of the 6 YouTube production styles."""
    raw = str(style_or_theme or "").strip().lower()
    if raw in STYLES:
        return raw
    if raw in LEGACY_THEME_TO_STYLE:
        return LEGACY_THEME_TO_STYLE[raw]
    cat = CATEGORIES.get(category, CATEGORIES["ai"])
    return cat.get("defaultStyle", "stick-figure")


def humanize_spoken_text(text):
    """Deterministically strip common AI writing tells from spoken narration."""
    cleaned = " ".join(str(text or "").split())
    if not cleaned:
        return ""
    for pattern, repl in _AI_SLOP_REPLACEMENTS:
        cleaned = pattern.sub(repl, cleaned)
    cleaned = re.sub(r"\s+([,.;!?])", r"\1", cleaned)
    cleaned = re.sub(r",\s*,+", ",", cleaned)
    cleaned = " ".join(cleaned.split()).strip()
    if cleaned and cleaned[0].islower():
        cleaned = cleaned[0].upper() + cleaned[1:]
    return cleaned


def _clean_text(value, limit=240):
    return " ".join(str(value or "").split())[:limit]


def _clean_number(value, default=0.0):
    if isinstance(value, (int, float)):
        return float(value)
    match = re.search(r"-?\d+(?:\.\d+)?", str(value or "").replace(",", ""))
    return float(match.group(0)) if match else float(default)


def _language_rule(language):
    if language == "hi":
        return (
            "Write spoken narration in crisp, conversational Roman Hinglish or natural Hindi-English mix as used by top "
            "Indian tech & finance creators (like Warikoo, Think School, Fireship-in-Hinglish). Keep on-screen labels, "
            "numbers, metrics, and chart legends short, clean English so typography looks sharp."
        )
    return (
        "Write spoken narration in crisp, high-signal conversational English (Vox / Fireship / Casually Explained style). "
        "Zero corporate fluff, zero 'Hey guys welcome back', zero filler."
    )


def _formula_menu():
    return "; ".join(f"{item['name']} ({item['shape']})" for item in FORMULAS[:12])


def extract_topic_keywords(topic):
    """Return meaningful lowercase content keywords from a topic title for alignment verification."""
    tokens = re.findall(r"[A-Za-z0-9][A-Za-z0-9.+-]{1,}", str(topic or ""))
    keys = []
    seen = set()
    for tok in tokens:
        low = tok.lower()
        if low in STOPWORDS or len(low) < 3:
            continue
        if low not in seen:
            seen.add(low)
            keys.append(low)
    return keys


def verify_topic_alignment(topic, scenes):
    """Verify the generated script actually stays on the user's selected topic (prevents off-topic hallucination)."""
    keywords = extract_topic_keywords(topic)
    if not keywords:
        return {"ok": True, "score": 1.0, "matched": [], "missing": []}
    corpus = " ".join(
        f"{s.get('headline', '')} {s.get('subtext', '')} {s.get('narration', '')} {s.get('kicker', '')}"
        for s in (scenes or [])
    ).lower()
    matched = [k for k in keywords if k in corpus or (len(k) >= 5 and k[:5] in corpus)]
    missing = [k for k in keywords if k not in matched]
    ratio = len(matched) / max(1, len(keywords))
    # Require at least 1 strong keyword hit (and >= 34% of topic keywords when >= 3 keywords exist)
    ok = (len(matched) >= 1 and (len(keywords) <= 2 or ratio >= 0.34))
    return {"ok": ok, "score": round(ratio, 2), "matched": matched, "missing": missing}


def research_topics(provider, *, category="ai", niche="", language="en", fmt="short", count=5,
                    use_youtube=True, use_last30days=True):
    """Discover breakout Tech/AI/Finance explainer topics grounded in Last30Days + HN + GitHub + YouTube comments.

    Each returned suggestion includes a rich `dossier` (verified facts, real numbers, sources, viewer questions)
    so clicking a topic passes full context directly into scriptwriting without losing facts.
    """
    cat = CATEGORIES.get(category, CATEGORIES["ai"])
    fmt_spec = FORMATS.get(fmt, FORMATS["short"])
    topic_niche = _clean_text(niche, 100) or cat["niche"]
    count = max(3, min(8, int(count or 5)))

    outliers = []
    raw_yt_videos = []
    shared_pattern = None
    if use_youtube:
        try:
            search_query = f"{topic_niche} explained"
            found = finder.find_videos({
                "niche": topic_niche,
                "keywords": [search_query],
                "minDuration": 60,
                "maxDuration": 1800,
                "maxAgeDays": 30,
                "selectionMode": "ranked",
                "limit": 8,
            })
            raw_yt_videos = (found.get("videos") or [])[:6]
            outliers = [
                {
                    "title": item.get("title", ""),
                    "channel": item.get("channel", ""),
                    "views": item.get("views", 0),
                    "ratio": item.get("ratio"),
                    "formula": item.get("formula", ""),
                }
                for item in raw_yt_videos
            ]
            shared_pattern = found.get("pattern")
        except Exception:
            outliers = []
            raw_yt_videos = []

    social_signals = {
        "sourcesUsed": [], "last30daysBrief": "", "hackerNews": [],
        "github": [], "reddit": [], "audienceQuestions": [],
    }
    if use_last30days:
        try:
            social_signals = explainer_research.gather_last30days_signals(
                category=cat["id"],
                niche=topic_niche,
                query="",
                youtube_videos=raw_yt_videos,
                include_comments=use_youtube,
                include_last30days_cli=True,
            )
        except Exception:
            pass

    prompt = (
        "You are a viral YouTube & social trend scout combining /last30days community research (Last30Days brief, "
        "Hacker News, GitHub Trending, Reddit, YouTube outliers, and real viewer comment questions) with yt-viral "
        "strategy for original animated explainer videos.\n\n"
        f"Category: {cat['label']}\n"
        f"Niche: {topic_niche}\n"
        f"USER SELECTED TARGET FORMAT: {fmt_spec['id']} ({fmt_spec['label']} · {fmt_spec['hint']})\n"
        "IMPORTANT: Every single idea MUST be grounded in a REAL recent signal from the LAST 30 DAYS SIGNALS below "
        "(name the exact project, company, study, controversy, or viewer question!) and include 3–5 concrete `keyFacts` "
        "copied/distilled directly from those signals so the downstream scriptwriter has exact facts to build on!\n"
        f"{_language_rule(language)}\n"
        f"{HUMANIZER_RULES}\n\n"
        f"Return EXACTLY {count} distinct, high-retention explainer ideas tailored for `{fmt_spec['id']}`.\n"
        f"Available hook formulas: {_formula_menu()}.\n\n"
        "Respond with valid JSON ONLY matching:\n"
        '{"topics": [{"topic": "specific concrete topic title (<= 80 chars)", '
        '"angle": "the surprising insight or mechanism", '
        '"hook": "9-18 word human spoken opening hook with concrete stakes", '
        '"visualHook": "the signature animated visual metaphor for frame 1", '
        '"sourceSignal": "e.g. Hacker News + GitHub, Last30Days, YouTube Comments", '
        '"keyFacts": ["concrete fact/number 1 from signals", "concrete fact 2", "concrete fact 3"], '
        '"sources": ["source name or URL"], '
        f'"recommendedFormat": "{fmt_spec["id"]}", "formula": "hook formula name"}}]\n\n'
        f"LAST 30 DAYS SIGNALS:\n{json.dumps({'last30daysBrief': social_signals.get('last30daysBrief', '')[:2000], 'youtubeOutliers': outliers, 'sharedPattern': shared_pattern, 'hackerNews': social_signals.get('hackerNews', []), 'github': social_signals.get('github', []), 'reddit': social_signals.get('reddit', []), 'viewerQuestions': social_signals.get('audienceQuestions', [])}, ensure_ascii=False)}"
    )
    raw = clip_ai.ask(provider, prompt, timeout=180, effort="high")
    items = raw.get("topics") if isinstance(raw, dict) else raw
    if not isinstance(items, list) or not items:
        raise ValueError("The AI CLI did not return topic suggestions.")

    suggestions = []
    for entry in items[:count]:
        if not isinstance(entry, dict):
            continue
        topic_text = _clean_text(entry.get("topic"), 110)
        if not topic_text:
            continue
        hook_text = humanize_spoken_text(_clean_text(entry.get("hook"), 220))
        scored = hook_score(hook_text) if hook_text else None
        key_facts = [_clean_text(f, 220) for f in (entry.get("keyFacts") or []) if _clean_text(f, 220)][:6]
        sources = [_clean_text(s, 180) for s in (entry.get("sources") or []) if _clean_text(s, 180)][:4]
        angle = _clean_text(entry.get("angle"), 220)
        visual_hook = _clean_text(entry.get("visualHook"), 180)
        suggestions.append({
            "topic": topic_text,
            "angle": angle,
            "hook": hook_text,
            "hookScore": scored["verdict"] if scored else 0,
            "hookBand": scored["band"] if scored else "WEAK",
            "visualHook": visual_hook,
            "sourceSignal": _clean_text(entry.get("sourceSignal") or "", 48),
            "recommendedFormat": fmt_spec["id"],
            "formula": _clean_text(entry.get("formula") or (scored["formula"] if scored else ""), 48),
            "dossier": {
                "topic": topic_text,
                "angle": angle,
                "visualHook": visual_hook,
                "facts": key_facts or ([angle] if angle else []),
                "sources": sources,
                "viewerQuestions": [q["question"] for q in (social_signals.get("audienceQuestions") or [])[:3]],
            },
        })
    if not suggestions:
        raise ValueError("No valid topic suggestions were returned.")
    return {
        "category": cat["id"],
        "niche": topic_niche,
        "format": fmt_spec["id"],
        "pattern": shared_pattern,
        "sourcesUsed": social_signals["sourcesUsed"] or (["YouTube Outliers"] if outliers else []),
        "audienceQuestions": social_signals["audienceQuestions"],
        "outliers": outliers,
        "topics": suggestions,
    }


def _normalize_scene_data(visual_type, data, headline, subtext):
    d = data if isinstance(data, dict) else {}
    if visual_type == "stat_counter":
        return {
            "value": _clean_text(d.get("value") or "10×", 24),
            "unit": _clean_text(d.get("unit") or "", 24),
            "label": _clean_text(d.get("label") or subtext or headline, 80),
            "delta": _clean_text(d.get("delta") or "", 40),
            "deltaTone": d.get("deltaTone") if d.get("deltaTone") in ("good", "bad", "warn", "neutral") else "good",
            "caption": _clean_text(d.get("caption") or "", 90),
        }
    if visual_type == "bar_chart":
        raw_bars = d.get("bars") if isinstance(d.get("bars"), list) else []
        bars = []
        for idx, bar in enumerate(raw_bars[:5]):
            if not isinstance(bar, dict):
                continue
            label = _clean_text(bar.get("label") or f"Item {idx + 1}", 22)
            val = _clean_number(bar.get("value"), 10 * (idx + 1))
            display = _clean_text(bar.get("display") or (f"{val:g}" if val == int(val) else f"{val:.1f}"), 16)
            bars.append({"label": label, "value": max(0.1, val), "display": display, "highlight": bool(bar.get("highlight"))})
        if len(bars) < 2:
            bars = [
                {"label": "Before", "value": 28, "display": "28%", "highlight": False},
                {"label": "Average", "value": 54, "display": "54%", "highlight": False},
                {"label": "After", "value": 92, "display": "92%", "highlight": True},
            ]
        if not any(b["highlight"] for b in bars):
            max(bars, key=lambda b: b["value"])["highlight"] = True
        return {"bars": bars, "unit": _clean_text(d.get("unit") or "", 20), "source": _clean_text(d.get("source") or "", 64)}
    if visual_type == "line_chart":
        raw_pts = d.get("points") if isinstance(d.get("points"), list) else []
        points = []
        for idx, pt in enumerate(raw_pts[:7]):
            if not isinstance(pt, dict):
                continue
            points.append({
                "label": _clean_text(pt.get("label") or f"P{idx + 1}", 14),
                "value": _clean_number(pt.get("value"), (idx + 1) * 15),
                "display": _clean_text(pt.get("display") or "", 18),
            })
        if len(points) < 3:
            points = [
                {"label": "Y1", "value": 10, "display": "10"},
                {"label": "Y2", "value": 24, "display": "24"},
                {"label": "Y3", "value": 52, "display": "52"},
                {"label": "Y4", "value": 96, "display": "96"},
            ]
        return {
            "points": points,
            "callout": _clean_text(d.get("callout") or points[-1].get("display") or f"{points[-1]['value']:g}", 32),
            "source": _clean_text(d.get("source") or "", 64),
        }
    if visual_type == "comparison_split":
        left = d.get("left") if isinstance(d.get("left"), dict) else {}
        right = d.get("right") if isinstance(d.get("right"), dict) else {}
        left_pts = [_clean_text(x, 56) for x in (left.get("points") or []) if _clean_text(x, 56)][:3]
        right_pts = [_clean_text(x, 56) for x in (right.get("points") or []) if _clean_text(x, 56)][:3]
        return {
            "left": {
                "title": _clean_text(left.get("title") or "Old Way", 28),
                "badge": _clean_text(left.get("badge") or "MYTH", 16),
                "tone": left.get("tone") if left.get("tone") in ("bad", "warn", "neutral") else "bad",
                "points": left_pts or ["Manual guesswork", "Slow feedback loop"],
            },
            "right": {
                "title": _clean_text(right.get("title") or "New Way", 28),
                "badge": _clean_text(right.get("badge") or "REALITY", 16),
                "tone": right.get("tone") if right.get("tone") in ("good", "primary") else "good",
                "points": right_pts or ["Systematic leverage", "Compounding edge"],
            },
        }
    if visual_type == "process_flow":
        raw_steps = d.get("steps") if isinstance(d.get("steps"), list) else []
        steps = []
        for idx, step in enumerate(raw_steps[:4]):
            if isinstance(step, str):
                steps.append({"tag": f"0{idx + 1}", "title": _clean_text(step, 32), "detail": ""})
            elif isinstance(step, dict):
                steps.append({
                    "tag": _clean_text(step.get("tag") or f"0{idx + 1}", 10),
                    "title": _clean_text(step.get("title") or f"Step {idx + 1}", 32),
                    "detail": _clean_text(step.get("detail") or "", 60),
                })
        if len(steps) < 3:
            steps = [
                {"tag": "01", "title": "Signal", "detail": "Live input enters the loop"},
                {"tag": "02", "title": "Engine", "detail": "Core mechanism transforms it"},
                {"tag": "03", "title": "Output", "detail": "Measurable result ships"},
            ]
        return {"steps": steps}
    if visual_type == "code_terminal":
        raw_lines = d.get("lines") if isinstance(d.get("lines"), list) else []
        lines = [_clean_text(line, 58) for line in raw_lines if str(line or "").strip()][:6]
        if not lines:
            lines = ["$ analyze --target pipeline", "✓ latency: 42ms (-78%)", "✓ throughput: 12.4x"]
        focus = d.get("highlightLine")
        focus_idx = int(focus) if isinstance(focus, int) and 0 <= focus < len(lines) else len(lines) - 1
        return {
            "filename": _clean_text(d.get("filename") or "pipeline.ts", 34),
            "language": _clean_text(d.get("language") or "ts", 16),
            "lines": lines,
            "highlightLine": focus_idx,
        }
    if visual_type == "timeline_steps":
        raw_events = d.get("events") if isinstance(d.get("events"), list) else []
        events = []
        for idx, ev in enumerate(raw_events[:4]):
            if not isinstance(ev, dict):
                continue
            events.append({
                "date": _clean_text(ev.get("date") or f"Step {idx + 1}", 16),
                "title": _clean_text(ev.get("title") or "Milestone", 34),
                "detail": _clean_text(ev.get("detail") or "", 60),
            })
        if len(events) < 3:
            events = [
                {"date": "Phase 1", "title": "Trigger", "detail": "The inflection begins"},
                {"date": "Phase 2", "title": "Shift", "detail": "Economics flip fast"},
                {"date": "Phase 3", "title": "Outcome", "detail": "New equilibrium locks in"},
            ]
        return {"events": events}
    if visual_type == "quote_callout":
        return {
            "quote": _clean_text(d.get("quote") or headline, 145),
            "highlight": _clean_text(d.get("highlight") or "", 54),
            "attribution": _clean_text(d.get("attribution") or subtext or "Key Insight", 56),
        }
    if visual_type == "takeaway_close":
        return {
            "takeaway": _clean_text(d.get("takeaway") or headline, 100),
            "cta": _clean_text(d.get("cta") or subtext or "Follow for more breakdowns", 52),
        }
    return {
        "highlight": _clean_text(d.get("highlight") or "", 38),
        "badge": _clean_text(d.get("badge") or "", 26),
        "metric": _clean_text(d.get("metric") or "", 20),
    }


def _trim_narration_words(text, max_words):
    words = re.findall(r"\S+", str(text or "").strip())
    if len(words) <= max_words:
        return " ".join(words)
    candidate = " ".join(words[:max_words])
    sent = re.search(r"^(.+[.!?])(?:\s+[^.!?]*)?$", candidate)
    if sent and len(re.findall(r"\S+", sent.group(1))) >= max(6, max_words // 2):
        return sent.group(1).strip()
    return candidate.rstrip(",;:-") + "."


def normalize_storyboard(raw, *, topic, category="ai", fmt="short", theme="", style="", language="en",
                         voice_id="", presenter="explainer-guy", sound_design="studio", render_mode="fast"):
    """Validate, humanize, lock topic strictly, and enforce format budgets."""
    cat = CATEGORIES.get(category, CATEGORIES["ai"])
    fmt_spec = FORMATS.get(fmt, FORMATS["short"])
    style_id = resolve_style_id(style or theme or raw.get("style") or raw.get("theme"), category=cat["id"])
    presenter_id = presenter if presenter in PRESENTERS else "explainer-guy"
    sound_id = sound_design if sound_design in SOUND_DESIGNS else "studio"
    mode_id = "director" if render_mode == "director" else "fast"
    if not isinstance(raw, dict):
        raise ValueError("Storyboard must be a JSON object.")

    # HARD LOCK: Always prefer the explicit user-selected topic over whatever the LLM emitted.
    locked_topic = _clean_text(topic, 140) or _clean_text(raw.get("topic"), 140) or "Explainer"

    hook_candidates = raw.get("hookOptions") if isinstance(raw.get("hookOptions"), list) else []
    raw_scenes = raw.get("scenes") if isinstance(raw.get("scenes"), list) else []
    if not raw_scenes:
        raise ValueError("Storyboard contains no scenes.")

    if not hook_candidates and isinstance(raw_scenes[0], dict) and raw_scenes[0].get("narration"):
        hook_candidates = [raw_scenes[0]["narration"]]
    cleaned_hooks = [humanize_spoken_text(h) for h in hook_candidates if _clean_text(h, 240)]
    hook_result = pick_best_hook(cleaned_hooks)
    winning_hook = hook_result["winner"]

    user_edited = bool(raw.get("userEdited"))
    max_scenes = int(fmt_spec.get("maxScenes", 7)) if not user_edited else 20

    filtered_raw = [entry for entry in raw_scenes if isinstance(entry, dict) and _clean_text(entry.get("narration"), 600)]
    if len(filtered_raw) > max_scenes:
        filtered_raw = [*filtered_raw[:max_scenes - 1], filtered_raw[-1]]

    scenes = []
    max_words_per_scene = int(fmt_spec.get("wordsPerScene", [12, 20])[1]) + 6
    for idx, entry in enumerate(filtered_raw):
        narration = humanize_spoken_text(_clean_text(entry.get("narration"), 500))
        if not narration:
            continue
        if idx == 0 and winning_hook and raw.get("applyWinningHook", True) and not user_edited:
            narration = winning_hook["hook"]
        if not user_edited and fmt_spec["id"] in ("short", "quick"):
            narration = _trim_narration_words(narration, max_words_per_scene)

        vtype = str(entry.get("visualType") or "").strip().lower()
        if vtype not in VISUAL_TYPES:
            if idx == 0:
                vtype = "hook_hero"
            elif idx == len(filtered_raw) - 1:
                vtype = "takeaway_close"
            else:
                vtype = "stat_counter"
        headline = _clean_text(entry.get("headline") or locked_topic, 66)
        subtext = _clean_text(entry.get("subtext") or "", 100)
        kicker = _clean_text(entry.get("kicker") or entry.get("chapter") or cat["label"], 32)
        chapter = _clean_text(entry.get("chapter") or kicker, 42)
        accent = entry.get("accent") if entry.get("accent") in ACCENTS else "primary"
        mood = str(entry.get("mood") or "").strip().lower()
        if mood not in MOODS:
            mood = DEFAULT_MOOD_BY_VISUAL.get(vtype, "presenting")
        visual_cue = _clean_text(entry.get("visualCue") or entry.get("metaphor") or subtext or headline, 110)
        ticker = _clean_text(entry.get("ticker") or entry.get("promptBar") or subtext or headline, 76)
        scenes.append({
            "id": f"scene_{len(scenes) + 1:02d}",
            "chapter": chapter,
            "visualType": vtype,
            "mood": mood,
            "visualCue": visual_cue,
            "narration": narration,
            "kicker": kicker,
            "headline": headline,
            "subtext": subtext,
            "ticker": ticker,
            "accent": accent,
            "data": _normalize_scene_data(vtype, entry.get("data"), headline, subtext),
        })

    if len(scenes) < 2:
        raise ValueError("Storyboard needs at least 2 valid scenes.")

    max_total_words = int(fmt_spec.get("maxWords") or 500)
    if not user_edited and fmt_spec["id"] in ("short", "quick"):
        total_now = sum(len(re.findall(r"\S+", s["narration"])) for s in scenes)
        if total_now > max_total_words:
            per_cap = max(11, max_total_words // len(scenes))
            for sc in scenes:
                sc["narration"] = _trim_narration_words(sc["narration"], per_cap)

    total_words = sum(len(re.findall(r"\S+", s["narration"])) for s in scenes)
    wps = 2.85 if fmt_spec["id"] in ("short", "quick") else 2.55
    est_seconds = round(total_words / wps, 1)
    alignment = verify_topic_alignment(locked_topic, scenes)

    return {
        "topic": locked_topic,
        "category": cat["id"],
        "niche": _clean_text(raw.get("niche") or cat["niche"], 100),
        "format": fmt_spec["id"],
        "style": style_id,
        "theme": style_id,
        "renderMode": mode_id,
        "presenter": presenter_id,
        "soundDesign": sound_id,
        "language": "hi" if language == "hi" else "en",
        "voiceId": voice_id or ("kokoro:hm_omega" if language == "hi" else "kokoro:blend:liora"),
        "hookScore": winning_hook,
        "hookCandidates": hook_result["ranked"][:5],
        "topicAlignment": alignment,
        "estimatedDurationSec": est_seconds,
        "wordCount": total_words,
        "scenes": scenes,
    }


def _format_dossier_block(dossier):
    if not isinstance(dossier, dict):
        return ""
    lines = []
    if dossier.get("angle"):
        lines.append(f"Core Angle: {dossier['angle']}")
    if dossier.get("visualHook"):
        lines.append(f"Signature Visual Metaphor: {dossier['visualHook']}")
    facts = [str(f).strip() for f in (dossier.get("facts") or []) if str(f).strip()]
    if facts:
        lines.append("Grounded Facts & Signals (USE THESE — DO NOT CHANGE TOPIC):")
        for f in facts[:8]:
            lines.append(f"- {f[:380]}")
    qs = [str(q).strip() for q in (dossier.get("viewerQuestions") or []) if str(q).strip()]
    if qs:
        lines.append("Real Viewer Questions:")
        for q in qs[:3]:
            lines.append(f"- {q[:180]}")
    sources = [str(s).strip() for s in (dossier.get("sources") or []) if str(s).strip()]
    if sources:
        lines.append("Sources: " + ", ".join(sources[:5]))
    return "\n".join(lines)


def generate_storyboard(provider, topic, *, category="ai", fmt="short", theme="", style="", language="en", notes="",
                        voice_id="", niche="", presenter="explainer-guy", sound_design="studio", source_url="",
                        research_context=None, render_mode="fast", auto_research=True):
    """Generate a topic-locked, research-grounded, humanized script + 5 hooks + scene plan."""
    cat = CATEGORIES.get(category, CATEGORIES["ai"])
    fmt_spec = FORMATS.get(fmt, FORMATS["short"])
    style_id = resolve_style_id(style or theme, category=cat["id"])
    style_spec = STYLES.get(style_id, STYLES["stick-figure"])
    min_s, max_s = fmt_spec["minScenes"], fmt_spec["maxScenes"]
    min_w, max_w = fmt_spec["wordsPerScene"]
    extra_notes = _clean_text(notes, 600)
    clean_topic = _clean_text(topic, 200)

    # Carry through the clicked topic's Last30Days dossier, OR fetch a fresh dossier on-demand for custom topics!
    dossier = research_context if isinstance(research_context, dict) else {}
    has_facts = bool(dossier.get("facts"))
    if auto_research and (not has_facts or (source_url and str(source_url).strip())):
        try:
            fetched = explainer_research.gather_topic_dossier(clean_topic, category=cat["id"], source_url=source_url)
            merged_facts = [*(dossier.get("facts") or []), *(fetched.get("facts") or [])]
            merged_sources = [*(dossier.get("sources") or []), *(fetched.get("sources") or [])]
            dossier = {
                **dossier,
                "topic": clean_topic or fetched.get("topic") or dossier.get("topic", ""),
                "facts": list(dict.fromkeys(merged_facts))[:10],
                "sources": list(dict.fromkeys(merged_sources))[:6],
            }
        except Exception:
            pass

    dossier_block = _format_dossier_block(dossier)
    is_short = fmt_spec["id"] in ("short", "quick")
    short_pacing_rule = (
        f"CRITICAL HIGH-VELOCITY SHORTS RULE: This is a {fmt_spec['width']}×{fmt_spec['height']} VERTICAL SHORT! "
        f"Keep total spoken words between {min_s * min_w} and {fmt_spec.get('maxWords', 270)} words "
        f"(~{fmt_spec.get('targetSeconds', 78)}s target, <= {fmt_spec.get('maxSeconds', 118)} seconds total). "
        "NEVER let a visual stay static! Use causal narrative bridges ('which forced...', 'until physics...', 'except...') "
        "instead of flat periods, and split every beat into fast 2–3 second visual events (whip pans, zooms, paper highlighters, "
        "morphing charts, bold 3-word slams) with a seamless ending that loops back into the opening hook.\n"
        if is_short else
        f"This is a widescreen 16:9 YouTube explainer (~{fmt_spec['targetSeconds']}s, {min_s}–{max_s} scenes).\n"
    )

    base_prompt = (
        "You are an elite YouTube explainer director combining yt-script, Humanizer anti-AI writing, "
        f"and the '{style_spec['label']}' style ({style_spec['reference']}).\n\n"
        f"LOCKED TOPIC (NON-NEGOTIABLE — EVERY SCENE MUST BE ABOUT THIS EXACT TOPIC): {clean_topic}\n"
        f"CATEGORY: {cat['label']} ({_clean_text(niche, 100) or cat['niche']})\n"
        f"VISUAL PRODUCTION STYLE: {style_spec['label']} — {style_spec['hint']}\n"
        f"FORMAT: {fmt_spec['label']} ({fmt_spec['width']}×{fmt_spec['height']}, target ~{fmt_spec['targetSeconds']}s, "
        f"EXACTLY {min_s} to {max_s} scenes, {min_w}–{max_w} spoken words per scene)\n"
        f"{short_pacing_rule}"
        f"{_language_rule(language)}\n"
        f"{HUMANIZER_RULES}\n"
        + (f"\nCREATOR NOTES: {extra_notes}\n" if extra_notes else "")
        + (f"\nVERIFIED RESEARCH DOSSIER:\n{dossier_block}\n" if dossier_block else "")
        + "\nSTRICT RULES:\n"
        "1. NEVER drift to a different subject or generic textbook example! Every hook, headline, number, and scene MUST "
        "directly explain the LOCKED TOPIC above using the VERIFIED RESEARCH DOSSIER facts whenever supplied.\n"
        "2. Write FIVE distinct spoken opening hooks in `hookOptions` using different hook formulas "
        f"({_formula_menu()}). Each hook MUST be 9–18 words, explicitly name the LOCKED TOPIC's subject/entity, "
        "address 'you' early, include concrete stakes, and open a curiosity gap without answering itself.\n"
        "3. On-screen text MUST complement narration — NEVER copy the spoken sentence word for word! Keep `headline` <= 6 words.\n"
        "4. NEVER repeat the same `visualType` in adjacent scenes! Scene 1 = `hook_hero`, last scene = `takeaway_close`.\n"
        "5. Include a concrete `visualCue` per scene describing the exact animated visual metaphor or prop to draw "
        "(e.g. 'stick figure pointing at rising red cost curve', 'torn newspaper cutout of Nvidia chip with yellow highlight').\n"
        "6. Give every scene an expressive `mood`: `curious | excited | presenting | thinking | mindblown | pointing | celebrating`.\n\n"
        "ALLOWED `visualType` values and required `data` objects:\n"
        '- "hook_hero": {"highlight": "1-3 punchy words", "badge": "CATEGORY TAG", "metric": "short stat e.g. 10× or $4.2B"}\n'
        '- "stat_counter": {"value": "94%", "unit": "of teams", "label": "short context", "delta": "+3.4× YoY", "deltaTone": "good|bad|warn", "caption": "footnote"}\n'
        '- "bar_chart": {"bars": [{"label": "A", "value": 24, "display": "24%", "highlight": false}, ... (3-4 bars)], "unit": "%", "source": "Source"}\n'
        '- "line_chart": {"points": [{"label": "2022", "value": 12, "display": "$12B"}, ... (4-5 points)], "callout": "5× jump", "source": "Source"}\n'
        '- "comparison_split": {"left": {"title": "Old Way", "badge": "TRAP", "tone": "bad", "points": ["short pt 1", "short pt 2"]}, "right": {"title": "New Way", "badge": "EDGE", "tone": "good", "points": ["short pt 1", "short pt 2"]}}\n'
        '- "process_flow": {"steps": [{"tag": "01", "title": "Step", "detail": "<= 7 words"}, ... (3 steps)]}\n'
        '- "code_terminal": {"filename": "agent.ts", "language": "ts", "lines": ["line 1", "line 2", ... (3-5 short lines)], "highlightLine": 2}\n'
        '- "timeline_steps": {"events": [{"date": "Day 1", "title": "Short title", "detail": "<= 7 words"}, ... (3 events)]}\n'
        '- "quote_callout": {"quote": "crisp insight sentence", "highlight": "key phrase inside quote", "attribution": "Source"}\n'
        '- "takeaway_close": {"takeaway": "one memorable rule in <= 10 words", "cta": "single focused ask"}\n\n'
        "Respond with valid JSON ONLY:\n"
        '{"topic": "EXACT LOCKED TOPIC", "hookOptions": ["hook 1", "hook 2", "hook 3", "hook 4", "hook 5"], '
        '"scenes": [{"chapter": "...", "visualType": "...", "mood": "...", "visualCue": "concrete visual metaphor", '
        '"kicker": "2-3 words", "headline": "<= 6 words", "subtext": "<= 10 words", "ticker": "short live status line", '
        '"accent": "primary|good|warn|bad", "narration": "human spoken script for this scene", "data": {...}}]}'
    )

    best_sb = None
    correction = ""
    for attempt in range(2):
        raw = clip_ai.ask(provider, base_prompt + correction, timeout=240, effort="high")
        sb = normalize_storyboard(
            raw, topic=clean_topic, category=category, fmt=fmt, style=style_id,
            language=language, voice_id=voice_id, presenter=presenter,
            sound_design=sound_design, render_mode=render_mode,
        )
        sb["researchDossier"] = dossier
        if sb["topicAlignment"]["ok"] or attempt == 1:
            return sb
        best_sb = sb
        missing = ", ".join(sb["topicAlignment"]["missing"][:5])
        correction = (
            f"\n\nCORRECTION REQUIRED: Your previous draft drifted OFF-TOPIC! "
            f"You MUST write strictly about '{clean_topic}' and explicitly cover these missing topic terms: {missing}. "
            "Do NOT substitute any unrelated generic example."
        )
    return best_sb


def fallback_package(storyboard, *, timed_scenes=None, total_duration=0.0):
    """Deterministic local fallback package if all AI packaging CLIs fail."""
    topic = storyboard.get("topic") or "Explainer"
    scenes = timed_scenes or storyboard.get("scenes") or []
    opening = scenes[0]["narration"] if scenes else topic
    cat_label = CATEGORIES.get(storyboard.get("category", "ai"), {}).get("label", "EXPLAINED")
    chapter_info = build_chapters(
        [{"title": s.get("chapter") or s.get("kicker"), "startSec": s.get("startSec", idx * 10)}
         for idx, s in enumerate(scenes)],
        total_duration or storyboard.get("estimatedDurationSec") or 45.0,
    )
    hook_overlay = _clean_text(scenes[0].get("headline") if scenes else topic, 34)
    metric = ""
    if scenes and isinstance(scenes[0].get("data"), dict):
        metric = _clean_text(scenes[0]["data"].get("metric") or scenes[0]["data"].get("value") or "", 16)
    desc = f"{opening} {scenes[-1].get('narration', '') if len(scenes) > 1 else ''}".strip()
    if chapter_info["valid"] and storyboard.get("format") == "long":
        desc = (desc + "\n\nChapters:\n" + chapter_info["block"]).strip()
    words = [w.strip(".,!?:;\"'()").lower() for w in re.findall(r"[A-Za-z0-9+#-]{3,}", topic)]
    tags = list(dict.fromkeys([*words[:5], storyboard.get("category", "ai"), "explainer"]))[:8]
    return {
        "title": _clean_text(topic, 96),
        "description": desc[:1800],
        "xPost": _clean_text(opening, 240),
        "tags": tags,
        "hookText": hook_overlay,
        "searchQuery": _clean_text(f"{topic} explained", 96),
        "searchOptions": [_clean_text(topic, 96)],
        "firstComment": f"What part of {topic[:60]} surprised you most?",
        "packaging": {"titleScore": 72, "titleIssues": [], "formula": classify(topic), "alternatives": [], "reviewIssues": []},
        "thumbnail": {
            "headline": hook_overlay or _clean_text(topic, 30),
            "subtext": _clean_text(topic, 52),
            "badge": _clean_text(cat_label, 22),
            "metric": metric,
        },
        "chapters": chapter_info,
        "formula": classify(topic),
    }


def package_explainer(provider, storyboard, *, timed_scenes=None, total_duration=0.0, recent_titles=(), recent_comments=()):
    """Run yt-package, yt-seo, yt-comment, and yt-chapters on the finished explainer storyboard."""
    full_speech = " ".join(scene["narration"] for scene in storyboard["scenes"])
    opening = storyboard["scenes"][0]["narration"] if storyboard["scenes"] else ""
    scenes_for_chapters = timed_scenes or storyboard["scenes"]
    chapter_info = build_chapters(
        [{"title": s.get("chapter") or s.get("kicker"), "startSec": s.get("startSec", idx * 12)}
         for idx, s in enumerate(scenes_for_chapters)],
        total_duration or storyboard.get("estimatedDurationSec") or 45.0,
    )

    prompt = (
        "You are a YouTube packaging & SEO director applying yt-package, yt-seo, Humanizer, and yt-comment to an original "
        f"{storyboard['niche']} explainer video.\n\n"
        f"{AUTOPILOT_PACKAGING_RULES}\n"
        f"{HUMANIZER_RULES}\n"
        "Also generate a `thumbnail` object for a crisp high-CTR 1280×720 thumbnail with 2–4 punchy words that "
        "COMPLEMENT (never repeat) the title, plus a bold `metric` pill (like '10×', '$0 → $1M', '3 STEPS') and `badge`.\n"
        f"{_language_rule(storyboard['language'])}\n\n"
        "Respond with valid JSON ONLY:\n"
        '{"title": "...", "titleOptions": ["9 distinct alternatives"], "hookText": "2-4 words", '
        '"hookOptions": ["4 distinct 2-4 word overlays"], "searchQuery": "primary viewer search", '
        '"searchOptions": ["second distinct search", "third distinct search"], '
        '"description": "2-3 crisp human sentences with primary keywords upfront, no hashtags spam", '
        '"tags": ["up to 8 specific grounded tags"], "xPost": "tight human X/Twitter post <= 240 chars", '
        '"firstComment": "specific engaging question <= 20 words", '
        '"thumbnail": {"headline": "2-4 bold words", "subtext": "short 3-6 word contrast", "badge": "EXPLAINED", "metric": "key number"}}\n\n'
        f"DATA:\n{json.dumps({'topic': storyboard['topic'], 'niche': storyboard['niche'], 'format': storyboard['format'], 'opening': opening, 'script': full_speech[:3500], 'recentTitles': list(recent_titles)[:12]}, ensure_ascii=False)}"
    )
    raw = clip_ai.ask(provider, prompt, timeout=180, effort="high")
    if not isinstance(raw, dict):
        raise ValueError("SEO CLI returned invalid packaging JSON.")

    fields = {
        "title": _clean_text(raw.get("title") or storyboard["topic"], 100),
        "titleOptions": [_clean_text(t, 100) for t in (raw.get("titleOptions") or []) if _clean_text(t, 100)][:10],
        "hookText": _clean_text(raw.get("hookText") or "", 40),
        "hookOptions": [_clean_text(h, 40) for h in (raw.get("hookOptions") or []) if _clean_text(h, 40)][:5],
        "searchQuery": _clean_text(raw.get("searchQuery") or storyboard["topic"], 100),
        "searchOptions": [_clean_text(s, 100) for s in (raw.get("searchOptions") or []) if _clean_text(s, 100)][:3],
        "description": str(raw.get("description") or "").strip()[:1800],
        "tags": [_clean_text(tag, 40) for tag in (raw.get("tags") or []) if _clean_text(tag, 40)][:10],
        "xPost": humanize_spoken_text(_clean_text(raw.get("xPost") or "", 260)),
        "firstComment": _clean_text(raw.get("firstComment") or "", 180),
    }

    source_ctx = {"channel": "2PixelHack Explainer", "title": storyboard["topic"], "spokenLanguage": storyboard["language"]}
    chosen = pick_title(
        fields, source=source_ctx, niche=storyboard["niche"], speech=full_speech,
        full=True, require_hook=True, spoken_opening=opening,
        recent_titles=recent_titles, recent_comments=recent_comments,
    )
    chosen = sanitize_first_comment(chosen, source=source_ctx, speech=full_speech, recent_comments=recent_comments)

    if chapter_info["valid"] and storyboard["format"] == "long":
        chosen["description"] = (chosen["description"].rstrip() + "\n\nChapters:\n" + chapter_info["block"]).strip()

    thumb_raw = raw.get("thumbnail") if isinstance(raw.get("thumbnail"), dict) else {}
    chosen["thumbnail"] = {
        "headline": _clean_text(thumb_raw.get("headline") or chosen.get("hookText") or storyboard["topic"], 36),
        "subtext": _clean_text(thumb_raw.get("subtext") or storyboard["topic"], 56),
        "badge": _clean_text(thumb_raw.get("badge") or CATEGORIES.get(storyboard["category"], {}).get("label", "EXPLAINED"), 22),
        "metric": _clean_text(thumb_raw.get("metric") or "", 18),
    }
    chosen["chapters"] = chapter_info
    chosen["formula"] = classify(chosen["title"])
    return chosen
