"""AI Director for original Tech, AI, Finance, and Educational explainer videos.

Uses the local AI CLIs already configured in 2PixelHack (via clip_ai.ask) together with the
YouTube Agent Skills ported in skills.py and playbook.py:
- yt-viral: niche topic & breakout angle discovery
- yt-script: 5-hook formula generation scored deterministically by hook_score()
- yt-package & yt-seo: 10 title options + 5 thumbnail/hook options + 3 distinct viewer searches
- yt-chapters: validated YouTube chapter timestamps for long-form videos
- yt-comment: grounded first comment tied to the explainer's specific angle
"""

import json
import re
from pathlib import Path

import clip_ai
import finder
from playbook import AUTOPILOT_PACKAGING_RULES, pick_title, sanitize_first_comment
from skills import FORMULAS, build_chapters, classify, hook_score, pick_best_hook

PRESETS = json.loads(Path(__file__).with_name("explainer-presets.json").read_text(encoding="utf-8"))
CATEGORIES = {item["id"]: item for item in PRESETS["categories"]}
FORMATS = PRESETS["formats"]
THEMES = PRESETS["themes"]
VISUAL_TYPES = tuple(PRESETS["visualTypes"])
ACCENTS = ("primary", "good", "warn", "bad")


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
        "Write spoken narration in crisp, high-signal conversational English (Fireship / Vox / MagnatesMedia style). "
        "Zero corporate fluff, zero 'Hey guys welcome back', zero filler."
    )


def _formula_menu():
    return "; ".join(f"{item['name']} ({item['shape']})" for item in FORMULAS[:12])


def research_topics(provider, *, category="ai", niche="", language="en", count=5, use_youtube=True):
    """Discover breakout Tech/AI/Finance explainer topics using yt-viral outlier signals + AI CLI."""
    cat = CATEGORIES.get(category, CATEGORIES["ai"])
    topic_niche = _clean_text(niche, 100) or cat["niche"]
    count = max(3, min(8, int(count or 5)))

    outliers = []
    shared_pattern = None
    if use_youtube:
        try:
            search_query = f"{topic_niche} explained"
            found = finder.find_videos({
                "niche": topic_niche,
                "keywords": [search_query],
                "minDuration": 60,
                "maxDuration": 1800,
                "maxAgeDays": 45,
                "selectionMode": "ranked",
                "limit": 8,
            })
            outliers = [
                {
                    "title": item.get("title", ""),
                    "channel": item.get("channel", ""),
                    "views": item.get("views", 0),
                    "ratio": item.get("ratio"),
                    "formula": item.get("formula", ""),
                }
                for item in (found.get("videos") or [])[:6]
            ]
            shared_pattern = found.get("pattern")
        except Exception:
            outliers = []

    prompt = (
        "You are a YouTube channel strategist running the yt-viral and yt-plan skills for original motion-graphics "
        "explainer videos (no clips from other creators—100% original data-driven explainers).\n\n"
        f"Category: {cat['label']}\n"
        f"Niche: {topic_niche}\n"
        f"{_language_rule(language)}\n"
        f"Return EXACTLY {count} distinct, high-retention explainer video ideas that shine with animated charts, "
        "diagrams, comparisons, timelines, or code/architecture visuals.\n"
        "Never copy any reference title verbatim; use outliers only as inspiration for structural hooks.\n"
        f"Available hook formulas: {_formula_menu()}.\n\n"
        "Respond with valid JSON ONLY matching:\n"
        '{"topics": [{"topic": "concise topic title (<= 80 chars)", "angle": "the surprising insight or worked example", '
        '"hook": "a 10-20 word spoken opening hook", "visualHook": "what chart/diagram/visual makes this click", '
        '"recommendedFormat": "short|quick|long", "formula": "hook formula name"}]}\n\n'
        f"DATA:\n{json.dumps({'outliers': outliers, 'sharedPattern': shared_pattern}, ensure_ascii=False)}"
    )
    raw = clip_ai.ask(provider, prompt, timeout=180)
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
        hook_text = _clean_text(entry.get("hook"), 220)
        scored = hook_score(hook_text) if hook_text else None
        fmt = str(entry.get("recommendedFormat") or "short").lower()
        if fmt not in FORMATS:
            fmt = "short"
        suggestions.append({
            "topic": topic_text,
            "angle": _clean_text(entry.get("angle"), 220),
            "hook": hook_text,
            "hookScore": scored["verdict"] if scored else 0,
            "hookBand": scored["band"] if scored else "WEAK",
            "visualHook": _clean_text(entry.get("visualHook"), 180),
            "recommendedFormat": fmt,
            "formula": _clean_text(entry.get("formula") or (scored["formula"] if scored else ""), 48),
        })
    if not suggestions:
        raise ValueError("No valid topic suggestions were returned.")
    return {"category": cat["id"], "niche": topic_niche, "pattern": shared_pattern, "outliers": outliers, "topics": suggestions}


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
        for idx, bar in enumerate(raw_bars[:6]):
            if not isinstance(bar, dict):
                continue
            label = _clean_text(bar.get("label") or f"Item {idx + 1}", 22)
            val = _clean_number(bar.get("value"), 10 * (idx + 1))
            display = _clean_text(bar.get("display") or (f"{val:g}" if val == int(val) else f"{val:.1f}"), 16)
            bars.append({"label": label, "value": max(0.1, val), "display": display, "highlight": bool(bar.get("highlight"))})
        if len(bars) < 2:
            bars = [
                {"label": "Old", "value": 28, "display": "28%", "highlight": False},
                {"label": "Average", "value": 54, "display": "54%", "highlight": False},
                {"label": "New", "value": 92, "display": "92%", "highlight": True},
            ]
        if not any(b["highlight"] for b in bars):
            max(bars, key=lambda b: b["value"])["highlight"] = True
        return {
            "bars": bars,
            "unit": _clean_text(d.get("unit") or "", 20),
            "source": _clean_text(d.get("source") or "", 64),
        }
    if visual_type == "line_chart":
        raw_pts = d.get("points") if isinstance(d.get("points"), list) else []
        points = []
        for idx, pt in enumerate(raw_pts[:8]):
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
        left_pts = [_clean_text(x, 60) for x in (left.get("points") or []) if _clean_text(x, 60)][:4]
        right_pts = [_clean_text(x, 60) for x in (right.get("points") or []) if _clean_text(x, 60)][:4]
        return {
            "left": {
                "title": _clean_text(left.get("title") or "Old Way", 30),
                "badge": _clean_text(left.get("badge") or "MYTH", 18),
                "tone": left.get("tone") if left.get("tone") in ("bad", "warn", "neutral") else "bad",
                "points": left_pts or ["Manual guesswork", "Slow feedback loop"],
            },
            "right": {
                "title": _clean_text(right.get("title") or "New Way", 30),
                "badge": _clean_text(right.get("badge") or "REALITY", 18),
                "tone": right.get("tone") if right.get("tone") in ("good", "primary") else "good",
                "points": right_pts or ["Systematic leverage", "Compounding edge"],
            },
        }
    if visual_type == "process_flow":
        raw_steps = d.get("steps") if isinstance(d.get("steps"), list) else []
        steps = []
        for idx, step in enumerate(raw_steps[:4]):
            if isinstance(step, str):
                steps.append({"tag": f"0{idx + 1}", "title": _clean_text(step, 34), "detail": ""})
            elif isinstance(step, dict):
                steps.append({
                    "tag": _clean_text(step.get("tag") or f"0{idx + 1}", 10),
                    "title": _clean_text(step.get("title") or f"Step {idx + 1}", 34),
                    "detail": _clean_text(step.get("detail") or "", 68),
                })
        if len(steps) < 3:
            steps = [
                {"tag": "01", "title": "Input", "detail": "Signal enters the system"},
                {"tag": "02", "title": "Engine", "detail": "Core mechanism processes it"},
                {"tag": "03", "title": "Output", "detail": "Measurable result ships"},
            ]
        return {"steps": steps}
    if visual_type == "code_terminal":
        raw_lines = d.get("lines") if isinstance(d.get("lines"), list) else []
        lines = [_clean_text(line, 64) for line in raw_lines if str(line or "").strip()][:8]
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
                "date": _clean_text(ev.get("date") or f"Step {idx + 1}", 18),
                "title": _clean_text(ev.get("title") or "Milestone", 38),
                "detail": _clean_text(ev.get("detail") or "", 68),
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
            "quote": _clean_text(d.get("quote") or headline, 160),
            "highlight": _clean_text(d.get("highlight") or "", 60),
            "attribution": _clean_text(d.get("attribution") or subtext or "Key Insight", 60),
        }
    if visual_type == "takeaway_close":
        return {
            "takeaway": _clean_text(d.get("takeaway") or headline, 110),
            "cta": _clean_text(d.get("cta") or subtext or "Follow for more breakdowns", 56),
        }
    # hook_hero default
    return {
        "highlight": _clean_text(d.get("highlight") or "", 42),
        "badge": _clean_text(d.get("badge") or "", 28),
        "metric": _clean_text(d.get("metric") or "", 24),
    }


def normalize_storyboard(raw, *, topic, category="ai", fmt="short", theme="", language="en", voice_id=""):
    """Validate and normalize an AI-generated or user-edited storyboard into a deterministic render schema."""
    cat = CATEGORIES.get(category, CATEGORIES["ai"])
    fmt_spec = FORMATS.get(fmt, FORMATS["short"])
    theme_id = theme if theme in THEMES else cat["defaultTheme"]
    if not isinstance(raw, dict):
        raise ValueError("Storyboard must be a JSON object.")

    hook_candidates = raw.get("hookOptions") if isinstance(raw.get("hookOptions"), list) else []
    raw_scenes = raw.get("scenes") if isinstance(raw.get("scenes"), list) else []
    if not raw_scenes:
        raise ValueError("Storyboard contains no scenes.")

    if not hook_candidates and isinstance(raw_scenes[0], dict) and raw_scenes[0].get("narration"):
        hook_candidates = [raw_scenes[0]["narration"]]
    hook_result = pick_best_hook(hook_candidates)
    winning_hook = hook_result["winner"]

    scenes = []
    for idx, entry in enumerate(raw_scenes[:20]):
        if not isinstance(entry, dict):
            continue
        narration = _clean_text(entry.get("narration"), 600)
        if not narration:
            continue
        if idx == 0 and winning_hook and raw.get("applyWinningHook", True):
            # Only swap in the winning hook if it wasn't explicitly manually edited already.
            if not raw.get("userEdited"):
                narration = winning_hook["hook"]
        vtype = str(entry.get("visualType") or "").strip().lower()
        if vtype not in VISUAL_TYPES:
            if idx == 0:
                vtype = "hook_hero"
            elif idx == len(raw_scenes) - 1:
                vtype = "takeaway_close"
            else:
                vtype = "stat_counter"
        headline = _clean_text(entry.get("headline") or topic, 72)
        subtext = _clean_text(entry.get("subtext") or "", 110)
        kicker = _clean_text(entry.get("kicker") or entry.get("chapter") or cat["label"], 36)
        chapter = _clean_text(entry.get("chapter") or kicker, 48)
        accent = entry.get("accent") if entry.get("accent") in ACCENTS else "primary"
        scenes.append({
            "id": f"scene_{len(scenes) + 1:02d}",
            "chapter": chapter,
            "visualType": vtype,
            "narration": narration,
            "kicker": kicker,
            "headline": headline,
            "subtext": subtext,
            "accent": accent,
            "data": _normalize_scene_data(vtype, entry.get("data"), headline, subtext),
        })

    if len(scenes) < 2:
        raise ValueError("Storyboard needs at least 2 valid scenes.")

    total_words = sum(len(re.findall(r"\S+", s["narration"])) for s in scenes)
    est_seconds = round(total_words / 2.55, 1)

    return {
        "topic": _clean_text(raw.get("topic") or topic, 140),
        "category": cat["id"],
        "niche": _clean_text(raw.get("niche") or cat["niche"], 100),
        "format": fmt_spec["id"],
        "theme": theme_id,
        "language": "hi" if language == "hi" else "en",
        "voiceId": voice_id or ("hi-in-madhur" if language == "hi" else "en-us-andrew"),
        "hookScore": winning_hook,
        "hookCandidates": hook_result["ranked"][:5],
        "estimatedDurationSec": est_seconds,
        "wordCount": total_words,
        "scenes": scenes,
    }


def generate_storyboard(provider, topic, *, category="ai", fmt="short", theme="", language="en", notes="",
                        voice_id="", niche=""):
    """Generate a retention-engineered script + 5 scored hooks + typed motion-graphics scene plan."""
    cat = CATEGORIES.get(category, CATEGORIES["ai"])
    fmt_spec = FORMATS.get(fmt, FORMATS["short"])
    theme_id = theme if theme in THEMES else cat["defaultTheme"]
    min_s, max_s = fmt_spec["minScenes"], fmt_spec["maxScenes"]
    min_w, max_w = fmt_spec["wordsPerScene"]
    extra_notes = _clean_text(notes, 500)

    prompt = (
        "You are an elite YouTube explainer director combining yt-script, HyperFrames motion design, and editorial "
        "storytelling (Fireship, Vox, MagnatesMedia).\n\n"
        f"TOPIC: {_clean_text(topic, 200)}\n"
        f"CATEGORY: {cat['label']} ({_clean_text(niche, 100) or cat['niche']})\n"
        f"FORMAT: {fmt_spec['label']} ({fmt_spec['width']}×{fmt_spec['height']}, target ~{fmt_spec['targetSeconds']}s, "
        f"{min_s} to {max_s} scenes, {min_w}–{max_w} spoken words per scene)\n"
        f"{_language_rule(language)}\n"
        + (f"CREATOR NOTES: {extra_notes}\n" if extra_notes else "")
        + "\nSTRICT RULES (yt-script + explainer.md):\n"
        "1. Write FIVE distinct spoken opening hooks in `hookOptions` using different hook formulas "
        f"({_formula_menu()}). Each hook MUST be 9–22 words, address 'you' early, include a concrete number/name/stake, "
        "and open a curiosity gap without answering itself. Zero 'hey guys', 'today we will', or vague hype.\n"
        "2. Ground the explainer in ONE concrete worked example, real numbers, or crisp mechanism—never generic fluff "
        "and never a slide of bullet points.\n"
        "3. On-screen text MUST complement narration—never copy the spoken sentence word for word! Keep `headline` <= 7 words.\n"
        "4. Vary `visualType` across consecutive scenes so the viewer sees a fresh visual device every beat! "
        "First scene MUST be `hook_hero`; last scene MUST be `takeaway_close` (one punchy takeaway + one focused CTA).\n"
        "5. Never invent fake citations; if illustrating a concept with round math (e.g. $10,000 invested at 12%), clearly label it illustrative.\n"
        "6. Give each scene a short `chapter` label (2–4 words). For widescreen 16:9 explainers, group adjacent scenes under 3–6 clear chapter names.\n\n"
        "ALLOWED `visualType` values and their required `data` objects:\n"
        '- "hook_hero": {"highlight": "2-4 key words", "badge": "CATEGORY TAG", "metric": "short stat e.g. $4.2B"}\n'
        '- "stat_counter": {"value": "94%", "unit": "of teams", "label": "short context", "delta": "+3.4× YoY", "deltaTone": "good|bad|warn", "caption": "footnote"}\n'
        '- "bar_chart": {"bars": [{"label": "A", "value": 24, "display": "24%", "highlight": false}, ... (3-5 bars)], "unit": "%", "source": "Illustrative model"}\n'
        '- "line_chart": {"points": [{"label": "2022", "value": 12, "display": "$12B"}, ... (4-6 points)], "callout": "5× jump", "source": "Trend"}\n'
        '- "comparison_split": {"left": {"title": "Old Model", "badge": "TRAP", "tone": "bad", "points": ["short pt 1", "short pt 2"]}, "right": {"title": "New Model", "badge": "EDGE", "tone": "good", "points": ["short pt 1", "short pt 2"]}}\n'
        '- "process_flow": {"steps": [{"tag": "01", "title": "Step", "detail": "<= 8 words"}, ... (3-4 steps)]}\n'
        '- "code_terminal": {"filename": "agent.py", "language": "py", "lines": ["line 1", "line 2", ... (3-6 short lines)], "highlightLine": 2}\n'
        '- "timeline_steps": {"events": [{"date": "2023", "title": "Short title", "detail": "<= 9 words"}, ... (3-4 events)]}\n'
        '- "quote_callout": {"quote": "crisp insight sentence", "highlight": "key phrase inside quote", "attribution": "Source or principle"}\n'
        '- "takeaway_close": {"takeaway": "one memorable rule in <= 12 words", "cta": "single focused ask"}\n\n'
        "Respond with valid JSON ONLY:\n"
        '{"topic": "...", "hookOptions": ["hook 1", "hook 2", "hook 3", "hook 4", "hook 5"], '
        '"scenes": [{"chapter": "...", "visualType": "...", "kicker": "2-3 words", "headline": "<= 7 words", '
        '"subtext": "<= 12 words", "accent": "primary|good|warn|bad", "narration": "spoken script for this scene", "data": {...}}]}'
    )
    raw = clip_ai.ask(provider, prompt, timeout=240)
    return normalize_storyboard(
        raw, topic=topic, category=category, fmt=fmt, theme=theme_id, language=language, voice_id=voice_id
    )


def package_explainer(provider, storyboard, *, timed_scenes=None, total_duration=0.0, recent_titles=(), recent_comments=()):
    """Run yt-package, yt-seo, yt-comment, and yt-chapters on the finished explainer storyboard."""
    full_speech = " ".join(scene["narration"] for scene in storyboard["scenes"])
    opening = storyboard["scenes"][0]["narration"] if storyboard["scenes"] else ""
    scenes_for_chapters = timed_scenes or storyboard["scenes"]
    chapter_info = build_chapters(
        [{"title": s.get("chapter") or s.get("kicker"), "startSec": s.get("startSec", idx * 12)}
         for idx, s in enumerate(scenes_for_chapters)],
        total_duration or storyboard.get("estimatedDurationSec") or 60.0,
    )

    prompt = (
        "You are a YouTube packaging & SEO director applying yt-package, yt-seo, and yt-comment to an original "
        f"{storyboard['niche']} explainer video.\n\n"
        f"{AUTOPILOT_PACKAGING_RULES}\n"
        "Also generate a `thumbnail` object for a crisp high-CTR 1280×720 thumbnail with 2–4 punchy words that "
        "COMPLEMENT (never repeat) the title, plus a bold `metric` pill (like '10×', '$0 → $1M', '3 STEPS') and `badge`.\n"
        f"{_language_rule(storyboard['language'])}\n\n"
        "Respond with valid JSON ONLY:\n"
        '{"title": "...", "titleOptions": ["9 distinct alternatives"], "hookText": "2-4 words", '
        '"hookOptions": ["4 distinct 2-4 word overlays"], "searchQuery": "primary viewer search", '
        '"searchOptions": ["second distinct search", "third distinct search"], '
        '"description": "2-3 crisp sentences with primary keywords upfront, no hashtags spam", '
        '"tags": ["up to 8 specific grounded tags"], "xPost": "tight X/Twitter post <= 240 chars", '
        '"firstComment": "specific engaging question <= 20 words", '
        '"thumbnail": {"headline": "2-4 bold words", "subtext": "short 3-6 word contrast", "badge": "EXPLAINED", "metric": "key number"}}\n\n'
        f"DATA:\n{json.dumps({'topic': storyboard['topic'], 'niche': storyboard['niche'], 'format': storyboard['format'], 'opening': opening, 'script': full_speech[:3500], 'recentTitles': list(recent_titles)[:12]}, ensure_ascii=False)}"
    )
    raw = clip_ai.ask(provider, prompt, timeout=180)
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
        "xPost": _clean_text(raw.get("xPost") or "", 260),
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
