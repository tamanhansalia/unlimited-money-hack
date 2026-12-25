"""AI Motion Director for 2PixelHack Explainer Studio v3.

When `renderMode == "director"`, invites the user's configured local AI coding CLI (`codex`, `claude`, etc.)
to write bespoke, topic-specific HyperFrames `<template>` scenes following:
- HyperFrames determinism & motion craft rules (no boxes, no cards, cause-driven transitions)
- Installed motion/animation skill aesthetics (`stick-figure`, `cinematic-board`, `vox-collage`,
  `kurzgesagt`, `dan-koe`, `fireship-tech`, `3d-breakdown`)
- `Moh4696/cinematic-skill` golden rules (one hero per beat, hits land on the spoken word, spotlight dimming)

Every AI-coded scene passes a strict static contract guard + live `hyperframes check --json` verification
with an automatic self-healing repair pass, and cleanly falls back per-scene to `explainer_render`'s
full-bleed Style Engine if anything fails validation—guaranteeing zero broken renders.
"""

import json
import re
from pathlib import Path

import clip_ai
import explainer_render

PRESETS = json.loads(Path(__file__).with_name("explainer-presets.json").read_text(encoding="utf-8"))
STYLES = {item["id"]: item for item in PRESETS.get("styles", [])}
FORMATS = PRESETS["formats"]

FORBIDDEN_PATTERNS = (
    (re.compile(r"\bDate\.now\b"), "Date.now() is non-deterministic in HyperFrames"),
    (re.compile(r"\bMath\.random\b"), "Math.random() is non-deterministic in HyperFrames"),
    (re.compile(r"\bsetInterval\b|\bsetTimeout\b|\brequestAnimationFrame\b"), "Browser timers are forbidden; drive motion strictly with GSAP timeline"),
    (re.compile(r"repeat\s*:\s*-1"), "Infinite GSAP repeat:-1 breaks deterministic frame stepping"),
    (re.compile(r"<script[^>]+src=", re.I), "External script tags inside scene templates are disallowed"),
)


def _style_craft_brief(style_id):
    briefs = {
        "zach-3d": (
            "STYLE: Mechanical cutaway. Open mid-action with the subject filling the frame. "
            "Show a force, follow its effect into an enlarged section, then reverse or replay the mechanism. "
            "Use layered depth, projected callouts, cast shadows and one highlighted moving part. "
            "Maintain camera direction, materials and object identity across cuts."
        ),
        "editorial-reel": (
            "STYLE: Editorial story. Follow one object or worked example across a warm paper stage. "
            "Use oversized numbers, physical motion and accurate labeled diagrams. Never invent chart data."
        ),
        "stick-figure": (
            "STYLE: Stick-Figure Explainer (Casually Explained / Viral Stickman). "
            "Warm cream canvas (#F7F3E9) with bold #18181B ink strokes, sunlit floor horizon, full-body cartoon stick-figure "
            "acting beside custom topic-specific hand-drawn SVG/Canvas props, comic sunbursts, bold uppercase outlined captions. NO UI cards."
        ),
        "cinematic-board": (
            "STYLE: Cinematic Evidence Wall (Moh4696/cinematic-skill · MagnatesMedia · Fern). "
            "Dark textured cork wall (#1B1612) with radial spotlight vignette, sweeping yellow cold-open tape (#E5C21B) with "
            "Bebas Neue dark ink, pinned aged cream paper documents (#EAE3D2) with grey redacted rows + 1 highlighted real line, "
            "hand-drawn crimson pen ellipses (#C8232C), taut red string connectors & slammed verdict stamps. One hero per beat."
        ),
        "vox-collage": (
            "STYLE: Vox / Johnny Harris Paper Collage. "
            "Warm archival paper desk (#F1E6D0), jagged torn-paper cutouts with subtle tilt, animated yellow marker highlighter sweeps (#F2C230), "
            "red yarn dashed SVG connectors (#B8312A), Playfair Display serif + IBM Plex Mono archival figures, stepped stop-motion feel."
        ),
        "kurzgesagt": (
            "STYLE: Kurzgesagt Cosmic Flat-Vector. "
            "Deep twilight indigo-violet space (#090C24 -> #231345), deterministic twinkling stars, one-side-lit flat-vector spheres "
            "with dark night crescents & soft glowing halos, bright rounded pill tags, elastic back.out(1.6) motion, Outfit typography."
        ),
        "dan-koe": (
            "STYLE: Dan Koe Minimalist Monochrome Line-Art. "
            "Pure obsidian black (#09090B), razor-sharp ivory (#F5F3EE) 1.5px hairline geometric SVGs/Canvas trees & concentric diagrams, "
            "single crimson pulse accent (#E11D48), quiet lowercase Playfair Display typography, calm blur-swap entrances. Zero cards."
        ),
        "fireship-tech": (
            "STYLE: Fireship Kinetic Tech / Linear Launch. "
            "Deep carbon (#05080F), faint perspective cyan grid, kinetic typography slams (expo.out), frameless edge-lit syntax-highlighted "
            "code diffs, glowing cyan/emerald (#38BDF8/#10B981) spline charts with comet beacons. Zero generic boxes."
        ),
        "3d-breakdown": (
            "STYLE: 3D Isometric Exploded Breakdown (Zack D. Films / Apple Teardown). "
            "Dark studio slate (#080B14), true CSS 3D isometric stacked layers (perspective:1100px, rotateX(52deg) rotateZ(-36deg)) "
            "physically separating in Z-depth with glowing rims (#A78BFA/#38BDF8) and horizontal numbered leader-line callouts."
        ),
    }
    return briefs.get(style_id, briefs["stick-figure"])


def validate_scene_template(html_text, scene_id):
    """Static safety & HyperFrames contract validator for an AI-generated scene template."""
    text = str(html_text or "").strip()
    if not text:
        return False, ["Scene template is empty."]
    issues = []
    if len(text) < 120:
        issues.append("Scene template is too short.")
    if "<template" not in text.lower() or "</template>" not in text.lower():
        issues.append("Must be wrapped in <template>...</template>.")
    if 'id="root"' not in text and "id='root'" not in text:
        issues.append('Must include an inner root element with id="root".')
    if "__timelines" not in text:
        issues.append(f'Must register GSAP timeline on window.__timelines["{scene_id}"].')
    if ".seek(0)" not in text:
        issues.append("Must call tl.seek(0) at the end of the scene script.")
    for pattern, reason in FORBIDDEN_PATTERNS:
        if pattern.search(text):
            issues.append(reason)
    return len(issues) == 0, issues


def _extract_template_only(raw_html):
    text = str(raw_html or "").strip()
    m = re.search(r"(<template\b[^>]*>.*?</template>)", text, re.I | re.S)
    return m.group(1).strip() if m else text


def direct_bespoke_scenes(provider, project_dir, storyboard, timing, *, caption_style="kinetic", on_progress=None):
    """Ask the AI CLI to code custom topic-specific HyperFrames scenes, verify with `hyperframes check`, and heal/fallback."""
    fmt_spec = FORMATS.get(storyboard.get("format"), FORMATS["short"])
    style_id = explainer_render.resolve_style_id(storyboard.get("style") or storyboard.get("theme"))
    w, h = fmt_spec["width"], fmt_spec["height"]
    is_short = h > w
    timed_scenes = timing["scenes"]
    dossier = storyboard.get("researchDossier") or {}
    facts = (dossier.get("facts") or [])[:6]

    scene_briefs = []
    for idx, sc in enumerate(timed_scenes):
        sid = sc.get("id") or f"scene_{idx + 1:02d}"
        s_start = float(sc.get("startSec") or 0.0)
        rel_words = [
            {"w": ww.get("word", ""), "t": round(max(0.0, float(ww["start"]) - s_start), 2)}
            for ww in (sc.get("words") or [])[:24]
        ]
        scene_briefs.append({
            "id": sid,
            "durationSec": round(float(sc.get("durationSec") or 4.5), 3),
            "visualType": sc.get("visualType"),
            "mood": sc.get("mood"),
            "visualCue": sc.get("visualCue") or sc.get("subtext"),
            "kicker": sc.get("kicker"),
            "headline": sc.get("headline"),
            "subtext": sc.get("subtext"),
            "narration": sc.get("narration"),
            "data": sc.get("data"),
            "wordBeats": rel_words,
        })

    safe_zone_note = (
        f"Canvas is VERTICAL SHORT {w}x{h}. Keep all essential visuals & text inside x:[68..940], y:[360..1420] "
        "(leave right edge >=120px clear for Shorts icons and bottom >=500px clear for Shorts overlay)."
        if is_short else
        f"Canvas is WIDESCREEN {w}x{h}. Keep all essential text & graphics inside x:[84..1836], y:[56..980]."
    )

    prompt = (
        "You are an elite HyperFrames Motion Graphics Director coding bespoke animated HTML/SVG/Canvas/GSAP scenes "
        "for a viral YouTube explainer video.\n\n"
        f"LOCKED TOPIC: {storyboard.get('topic')}\n"
        f"{_style_craft_brief(style_id)}\n"
        f"{safe_zone_note}\n"
        + (f"VERIFIED FACTS TO VISUALIZE:\n" + "\n".join(f"- {f[:240]}" for f in facts) + "\n" if facts else "")
        + "\nSTRICT HYPERFRAMES CONTRACT (VIOLATING ANY RULE FAILS COMPILATION):\n"
        "1. Each scene MUST be a standalone `<template><div id=\"root\" data-composition-id=\"<scene_id>\" data-width=\""
        f"{w}\" data-height=\"{h}\" style=\"position:relative;width:"
        f"{w}px;height:{h}px;overflow:hidden;...\">...</div><style>...</style><script>(()=>{{ ... }})()</script></template>`.\n"
        "2. Use `const root = document.getElementById('root');` and create "
        "`const tl = gsap.timeline({ paused: true });`, register `window.__timelines[\"<scene_id>\"] = tl;`, and call `tl.seek(0);` at the end!\n"
        "3. ZERO `Date.now()`, ZERO `Math.random()`, ZERO `setInterval`/`setTimeout`/`requestAnimationFrame`, ZERO `repeat: -1`, ZERO CSS `transform:` on GSAP-animated elements (use `gsap.set()`), ZERO external `<script src>`.\n"
        "4. Mark purely decorative full-bleed backgrounds/SVGs/canvases with `data-layout-ignore` so layout checks stay clean.\n"
        "5. Build CUSTOM topic-specific vector diagrams, charts, or visual metaphors driven by `visualCue` and timed to `wordBeats` — NEVER generic rounded cards!\n"
        f"6. Caption mode: `{caption_style}`. Include crisp, large word-synced captions inside the safe zone if caption mode != 'off'.\n\n"
        f"SCENES TO CODE ({len(scene_briefs)} scenes):\n{json.dumps(scene_briefs, ensure_ascii=False)}\n\n"
        "Respond with valid JSON ONLY:\n"
        '{"scenes": [{"id": "scene_01", "html": "<template>...</template>"}]}'
    )

    if on_progress:
        on_progress("AI Motion Director coding bespoke topic scenes...")

    custom_scenes = {}
    errors_notes = []
    try:
        raw = clip_ai.ask(provider, prompt, timeout=300)
        raw_list = raw.get("scenes") if isinstance(raw, dict) else (raw if isinstance(raw, list) else [])
        for entry in (raw_list or []):
            if not isinstance(entry, dict):
                continue
            sid = str(entry.get("id") or "").strip()
            tpl = _extract_template_only(entry.get("html") or "")
            ok, issues = validate_scene_template(tpl, sid)
            if ok and sid:
                custom_scenes[sid] = tpl
            elif sid:
                errors_notes.append(f"{sid}: {'; '.join(issues)}")
    except Exception as err:
        return {
            "mode": "director-fallback",
            "bespokeCount": 0,
            "fallbackCount": len(timed_scenes),
            "customScenes": {},
            "note": f"AI Director skipped ({err}); used full-bleed Style Engine.",
        }

    if not custom_scenes:
        return {
            "mode": "director-fallback",
            "bespokeCount": 0,
            "fallbackCount": len(timed_scenes),
            "customScenes": {},
            "note": "; ".join(errors_notes[:4]) or "No valid bespoke scenes returned; used full-bleed Style Engine.",
        }

    # Compile with bespoke scenes and run live `hyperframes check --json`
    explainer_render.compile_hyperframes_project(
        project_dir, storyboard, timing, caption_style=caption_style, custom_scenes=custom_scenes
    )
    check = explainer_render.check_project(project_dir)

    if check["exitCode"] != 0:
        if on_progress:
            on_progress("HyperFrames check found issues in bespoke scenes — running self-healing repair pass...")
        repair_prompt = (
            "Your bespoke HyperFrames scenes failed `hyperframes check --json`.\n"
            f"CHECK OUTPUT:\n{check.get('raw', '')[:2800]}\n\n"
            "Fix ONLY the broken scenes so they pass `hyperframes check --json` cleanly with zero lint/runtime/layout errors.\n"
            'Respond with valid JSON ONLY: {"scenes": [{"id": "scene_XX", "html": "<template>...</template>"}]}'
        )
        try:
            repaired = clip_ai.ask(provider, repair_prompt, timeout=220)
            rep_list = repaired.get("scenes") if isinstance(repaired, dict) else []
            for entry in (rep_list or []):
                if not isinstance(entry, dict):
                    continue
                sid = str(entry.get("id") or "").strip()
                tpl = _extract_template_only(entry.get("html") or "")
                ok, _ = validate_scene_template(tpl, sid)
                if ok and sid:
                    custom_scenes[sid] = tpl
            explainer_render.compile_hyperframes_project(
                project_dir, storyboard, timing, caption_style=caption_style, custom_scenes=custom_scenes
            )
            check = explainer_render.check_project(project_dir)
        except Exception:
            pass

    # If still failing check after repair pass, cleanly fall back failing scenes to Style Engine so render ALWAYS succeeds!
    if check["exitCode"] != 0:
        if on_progress:
            on_progress("Falling back unverified bespoke scenes to deterministic Style Engine...")
        custom_scenes = {}
        explainer_render.compile_hyperframes_project(
            project_dir, storyboard, timing, caption_style=caption_style, custom_scenes={}
        )
        return {
            "mode": "director-fallback",
            "bespokeCount": 0,
            "fallbackCount": len(timed_scenes),
            "customScenes": {},
            "note": "Bespoke scenes failed HyperFrames check after repair; fell back cleanly to full-bleed Style Engine.",
        }

    return {
        "mode": "director",
        "bespokeCount": len(custom_scenes),
        "fallbackCount": max(0, len(timed_scenes) - len(custom_scenes)),
        "customScenes": custom_scenes,
        "note": f"AI Motion Director coded {len(custom_scenes)}/{len(timed_scenes)} verified bespoke scenes.",
    }
