"""Real Multi-Skill Animation Engine Bridge for 2PixelHack.

Drives the installed `artemnovitckii/claude-animation-skills` studio engines directly at 1080x1920 @ 30fps:
- `vox`                   — Real 3D WebGL folded relief map (Natural Earth + NOAA ETOPO1), PCSS paper shadows, 3D pop-up cutouts, animated highlighter marker & red yarn
- `breakdown`             — Real 3D WebGL exploded 6-layer metallic hardware/system teardown with projected leader lines
- `map-route`             — Real 3D white architectural city with self-drawing route, following camera & bouncing pin
- `anthropic`             — Real procedural GLSL photorealistic horizon match-cut worlds (savanna, steppe, sea, dune, ice, orbit, moon, mars)
- `kurzgesagt`            — Real Kurzgesagt twinkling flat-vector space explainer with glow halos & elastic pills
- `graph`                 — Real minimalist live-counting curve drawing smoothly with its hero number
- `dan-koe`               — Real generative obsidian/ivory binary branching tree with glowing crown sparks
- `minimalistic-graphics` — Real hopping hairline steps rising into glowing orbit sparks
- `stick-figure`          — Full multi-shot cartoon IK stick-figure engine with 9-pass horizontal whip motion blur

Renders each skill shot cleanly via `render_skill_reel.mjs` (4 parallel headless Chrome GPU workers),
stitches shots seamlessly, burns Whisper word-synced viral captions, and muxes Liora/Eve/Nova + High-Velocity Documentary SFX v2.
"""

import base64
import json
import math
import re
import os
import shutil
import subprocess
import sys
import tempfile
import unicodedata
from pathlib import Path

ENGINE_DIR = Path(__file__).resolve().parent
SKILLS_ROOT = Path.home() / ".agents" / "external" / "claude-animation-skills"
KIT_DIR = SKILLS_ROOT / "kit"
RENDER_SCRIPT = ENGINE_DIR / "render_skill_reel.mjs"

THREE_SKILLS = {"vox", "breakdown", "map-route", "study"}
SKILL_DEFAULT_DUR = {
    "vox": 4.5,
    "breakdown": 4.4,
    "map-route": 4.4,
    "anthropic": 4.2,
    "kurzgesagt": 4.2,
    "graph": 4.0,
    "dan-koe": 4.2,
    "minimalistic-graphics": 4.0,
}


def is_available():
    return (
        KIT_DIR.is_dir()
        and (KIT_DIR / "vendor" / "gsap.min.js").is_file()
        and (KIT_DIR / "node_modules" / "three" / "build" / "three.module.js").is_file()
        and RENDER_SCRIPT.is_file()
    )


def _node_bin():
    extra = ["/opt/homebrew/bin", "/usr/local/bin"]
    path_env = os.pathsep.join(dict.fromkeys([*os.get_exec_path(), *extra]))
    return shutil.which("node", path=path_env) or "node"


def _load_defaults(skill_name):
    if skill_name == "vox":
        world_path = SKILLS_ROOT / "skills" / "vox" / "world.json"
        return {
            "title": ["Why planes", "avoid Tibet"],
            "highlight": "Tibet",
            "label": "avg 14,800 ft",
            "region": "TIBET",
            "from": "EUROPE",
            "to": "EAST ASIA",
            "accent": "#ffd800",
            "line": "#e0261c",
            "world": json.loads(world_path.read_text(encoding="utf-8")),
        }
    if skill_name == "breakdown":
        return {
            "title": "System",
            "subtitle": "Exploded view",
            "labels": [
                ["Layer 01", "top surface"],
                ["Layer 02", "display module"],
                ["Layer 03", "structural frame"],
                ["Layer 04", "core processor"],
                ["Layer 05", "power module"],
                ["Layer 06", "base enclosure"],
            ],
            "time": "03:00",
            "date": "December 2026",
            "accent": "#F06A00",
        }
    if skill_name == "map-route":
        return {
            "destination": "Exchange Hub",
            "minutes": 9,
            "distance": 2.8,
            "unit": "km",
            "places": ["North Quay", "Central Park", "Trading Floor", "West Pier", "The River"],
            "accent": "#F06A00",
            "seed": 7,
        }
    if skill_name == "anthropic":
        return {"title": "Keep going", "worlds": ["sea", "dune", "orbit"], "grain": 1}
    if skill_name == "kurzgesagt":
        return {"lines": ["", "", ""], "tag": "Scale Check"}
    if skill_name == "graph":
        return {"label": "Metric", "values": [1, 3, 8, 20, 50, 100], "labels": [], "prefix": "", "suffix": "", "decimals": 0, "dark": True}
    if skill_name == "dan-koe":
        return {"lines": ["one choice.", "changes everything."], "depth": 9, "seed": 5, "light": False}
    if skill_name == "minimalistic-graphics":
        return {"lines": ["every step counts.", "until it compounds."], "steps": 5, "light": False}
    return {}


def prepare_skill_shot(skill_name, spec, duration, work_dir, *, custom_template=None, keep=False):
    """Prepare a standalone self-contained render directory for any installed animation skill. `keep` leaves other files in it alone."""
    work_dir = Path(work_dir)
    if work_dir.exists() and not keep:
        shutil.rmtree(work_dir, ignore_errors=True)
    work_dir.mkdir(parents=True, exist_ok=True)

    defaults = _load_defaults(skill_name)
    merged = {**defaults, **(spec or {})}
    template_path = Path(custom_template) if custom_template else (SKILLS_ROOT / "skills" / skill_name / "template.html")
    html = template_path.read_text(encoding="utf-8")
    if skill_name == "breakdown" and not custom_template:
        # The kit positions the sixth leader line directly in the caption band.
        html = html.replace("</head>", "<style>#root{transform:translate(-42px,-165px) scale(.94)}"
                            "#hd{top:395px}</style></head>")
    if skill_name == "graph" and not custom_template:
        # Show the true starting value and use straight segments between observations.
        # The kit's default spline can overshoot a local maximum or minimum.
        html = html.replace("st.p <= 0 ? 0 :", "st.p <= 0 ? V[0] :")
        html = html.replace("const t = 0.5 / 3;", "const t = 0;")
        html = html.replace("const s = fmt(FINAL);", "const s = fmt(vmax);")
        # Reserve a separate caption band below the axis.
        html = html.replace("</head>", "<style>svg{transform:translate(-34px,-160px)}#lab{top:370px}#num{top:428px}</style></head>")
    data = json.dumps(merged, ensure_ascii=False).replace("</", "<\\/")
    (work_dir / "index.html").write_text(
        html.replace("__SPEC__", data).replace("__DURATION__", f"{float(duration):.3f}"),
        encoding="utf-8",
    )

    for font_file in (KIT_DIR / "fonts").glob("*.woff2"):
        dst = work_dir / "fonts" / font_file.name
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(font_file, dst)

    (work_dir / "vendor").mkdir(parents=True, exist_ok=True)
    shutil.copy2(KIT_DIR / "vendor" / "gsap.min.js", work_dir / "vendor" / "gsap.min.js")

    tex_src = TEMPLATES_DIR / "textures"
    if custom_template and skill_name != "study" and tex_src.is_dir():
        shutil.copytree(tex_src, work_dir / "textures", dirs_exist_ok=True)

    if skill_name in THREE_SKILLS:
        three_src = KIT_DIR / "node_modules" / "three"
        three_dst = work_dir / "vendor" / "three"
        three_dst.mkdir(parents=True, exist_ok=True)
        shutil.copy2(three_src / "build" / "three.module.js", three_dst / "three.module.js")
        for rel in ("environments/RoomEnvironment.js", "geometries/RoundedBoxGeometry.js", "utils/BufferGeometryUtils.js"):
            dst = three_dst / "addons" / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(three_src / "examples" / "jsm" / rel, dst)

    return work_dir


def render_skill_shot(work_dir, duration, out_mp4, *, fps=30, workers=4, width=1080, height=1920, anim_duration=0.0):
    """Render a prepared skill directory to MP4 using 4 parallel Chrome GPU workers."""
    cmd = [
        _node_bin(), str(RENDER_SCRIPT),
        "video", str(work_dir), f"{float(duration):.3f}", str(int(fps)),
        str(out_mp4), str(int(workers)), str(int(width)), str(int(height)),
    ]
    if anim_duration and float(anim_duration) > 0:
        cmd.append(f"{float(anim_duration):.3f}")
    subprocess.run(cmd, check=True)
    return Path(out_mp4)


def snap_skill_shot(work_dir, times, out_dir, *, width=1080, height=1920):
    """Capture quick PNG stills of any prepared skill directory for visual inspection."""
    t_str = ",".join(f"{float(t):.2f}" for t in times)
    cmd = [_node_bin(), str(RENDER_SCRIPT), "stills", str(work_dir), t_str, str(out_dir), str(int(width)), str(int(height))]
    subprocess.run(cmd, check=True)
    return Path(out_dir)


def build_ass_viral_captions(words, out_ass, *, width=1080, height=1920, margin_v=520, kinetic=True):
    """Generate crisp bold viral 2-3 word ASS captions synced to exact Whisper millisecond timestamps (Shorts safe-zone aware)."""
    out_ass = Path(out_ass)
    out_ass.parent.mkdir(parents=True, exist_ok=True)

    def ts(sec):
        sec = max(0.0, float(sec))
        h = int(sec // 3600)
        m = int((sec % 3600) // 60)
        s = int(sec % 60)
        cs = int(round((sec - int(sec)) * 100))
        if cs >= 100:
            cs = 99
        return f"{h}:{m:02d}:{s:02d}.{cs:02d}"

    # Group words into crisp 2-3 word kinetic phrases
    chunks = []
    cur = []
    for w in (words or []):
        if cur and (w.get("sceneIndex") != cur[-1].get("sceneIndex") or w["start"] - cur[-1]["end"] > 0.38):
            chunks.append(cur)
            cur = []
        cur.append(w)
        txt = " ".join(str(x.get("word") or "") for x in cur)
        ends_p = txt.rstrip().endswith((".", "!", "?", ","))
        if len(cur) >= 3 or len(txt) >= 18 or ends_p:
            chunks.append(cur)
            cur = []
    if cur:
        chunks.append(cur)

    font_name = "Arial Black" if kinetic else "Helvetica Neue"
    font_size = 58 if kinetic else 50
    outline_w = 6 if kinetic else 4
    shadow_w = 3 if kinetic else 2
    header = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Viral,{font_name},{font_size},&H00FFFFFF,&H0047E0FF,&H00090B10,&H80000000,-1,0,0,0,100,100,1,0,1,{outline_w},{shadow_w},2,64,168,{margin_v},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    lines = [header]
    for ci, group in enumerate(chunks):
        g_start = float(group[0]["start"])
        next_start = float(chunks[ci + 1][0]["start"]) if ci + 1 < len(chunks) else float(group[-1]["end"]) + 0.35
        g_end = min(next_start, float(group[-1]["end"]) + 0.14)
        for wi, w in enumerate(group):
            w_s = float(w["start"])
            w_e = float(group[wi + 1]["start"]) if wi + 1 < len(group) else g_end
            if w_e <= w_s:
                w_e = w_s + 0.08
            parts = []
            for j, item in enumerate(group):
                raw_tok = str(item.get("word") or "").replace("{", "").replace("}", "")
                tok = raw_tok.upper() if kinetic else raw_tok
                if kinetic and j == wi:
                    parts.append(r"{\c&H0047E0FF&}" + tok + r"{\c&H00FFFFFF&}")
                else:
                    parts.append(tok)
            pop_fx = r"{\fscx88\fscy88\t(0,85,\fscx100\fscy100)}" if kinetic and wi == 0 else ""
            lines.append(f"Dialogue: 0,{ts(w_s)},{ts(w_e)},Viral,,0,0,0,,{pop_fx}{' '.join(parts)}\n")

    out_ass.write_text("".join(lines), encoding="utf-8")
    return out_ass


def assemble_multi_skill_short(shot_mp4s, audio_mp3, words, out_mp4, *, work_dir, burn_captions=True, kinetic=True, crf=19):
    """Concatenate rendered skill shots cleanly, burn Whisper word-synced viral captions, and mux mastered audio."""
    work_dir = Path(work_dir)
    work_dir.mkdir(parents=True, exist_ok=True)
    concat_txt = work_dir / "shots_concat.txt"
    concat_txt.write_text(
        "\n".join(f"file '{Path(p).resolve().as_posix()}'" for p in shot_mp4s) + "\n",
        encoding="utf-8",
    )
    merged_silent = work_dir / "merged_silent.mp4"
    subprocess.run([
        "ffmpeg", "-y", "-v", "error",
        "-f", "concat", "-safe", "0", "-i", str(concat_txt),
        "-c:v", "libx264", "-preset", "fast", "-crf", "17", "-pix_fmt", "yuv420p", "-r", "30",
        str(merged_silent),
    ], check=True)

    vf_args = []
    if burn_captions and words:
        ass_path = build_ass_viral_captions(words, work_dir / "captions.ass", kinetic=kinetic)
        escaped = str(ass_path).replace("\\", "/").replace(":", "\\:").replace("'", "\\'")
        vf_args = ["-vf", f"ass='{escaped}'"]

    out_mp4 = Path(out_mp4)
    out_mp4.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run([
        "ffmpeg", "-y", "-v", "error",
        "-i", str(merged_silent),
        "-i", str(audio_mp3),
        "-map", "0:v:0", "-map", "1:a:0",
        *vf_args,
        "-c:v", "libx264", "-preset", "medium", "-crf", str(int(crf)), "-pix_fmt", "yuv420p",
        "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
        "-c:a", "aac", "-ar", "48000", "-b:a", "192k", "-movflags", "+faststart", "-shortest",
        str(out_mp4),
    ], check=True)
    return out_mp4


TEMPLATES_DIR = ENGINE_DIR / "skill_templates"
DOORLESS_ROOT = Path.home() / ".agents" / "external" / "doorlessai-explainer-video"
CARTOON3D_ROOT = Path.home() / ".agents" / "external" / "claude-animated-shorts"
MULTI_SKILL_STYLES = {"zach-3d", "vox-collage", "3d-breakdown", "editorial-reel", "kurzgesagt", "dan-koe"}


def installed_cinema_libraries():
    """Report all installed open-source cinematic video skill libraries (for doctor & UI)."""
    doorless_styles = []
    styles_dir = DOORLESS_ROOT / "styles"
    if styles_dir.is_dir():
        doorless_styles = sorted(p.name for p in styles_dir.iterdir() if p.is_dir())
    return {
        "claudeAnimationSkills": is_available(),
        "doorlessExplainer": {
            "installed": len(doorless_styles) > 0,
            "path": str(DOORLESS_ROOT),
            "styleCount": len(doorless_styles),
            "sampleStyles": doorless_styles[:16],
        },
        "cartoon3dShorts": {
            "installed": (CARTOON3D_ROOT / "SKILL.md").is_file(),
            "path": str(CARTOON3D_ROOT),
        },
        "cinema3dTemplates": sorted(p.stem for p in TEMPLATES_DIR.glob("*.html")) if TEMPLATES_DIR.is_dir() else [],
    }


def _graph_spec(scene, dark):
    """Only a labeled series can use the installed nonnegative line skill."""
    data = scene.get("data") or {}
    points = data.get("points") or []
    if scene.get("visualType") != "line_chart" or len(points) < 2:
        return None
    try:
        values = [float(p["value"]) for p in points]
        labels = [str(p["label"]).strip() for p in points]
    except (KeyError, TypeError, ValueError, OverflowError):
        return None
    if not all(math.isfinite(v) and v >= 0 for v in values) or not all(labels) or not values[-1]:
        return None
    unit = data.get("unit") or ""
    displays = [str(p.get("display") or "") for p in points]
    # Custom display units (e.g. "$2B") need the literal labels in diagram.js.
    for value, display in zip(values, displays):
        if display and display not in (str(value), f"{value:g}"):
            return None
    if any(round(value, 6) != value for value in values):
        return None
    prefix = unit[:1] if unit[:1] in ("$", "£", "€", "₹") else ""
    return {"values": values, "labels": labels, "label": scene.get("headline", ""),
            "prefix": prefix, "suffix": unit[len(prefix):], "dark": dark,
            "decimals": max(len(f"{v:.6f}".rstrip("0").partition(".")[2]) for v in values)}


def _zipper_action(cue):
    """Match an individual beat, independent of the length of the draft."""
    for index, pattern in (
        (5, r"reverse|backwards|wedge|peels? apart"),
        (2, r"hidden|tunnel|channel|cover|cutaway"),
        (3, r"feed|two rows|enter|guide"),
        (4, r"interlock|gaps?|squeeze|one chain"),
        (1, r"down|unzip|opens?|separate"),
        (0, r"sideways|pull|hold|closed"),
    ):
        if re.search(pattern, cue, re.I):
            return index
    return 6


def build_skill_shots_from_storyboard(storyboard, timing):
    """Select by scene content. A style alone is never evidence for a map or a trend."""
    style = storyboard.get("style", "editorial-reel")
    scenes = timing.get("scenes") or storyboard.get("scenes") or []
    shots = []
    for idx, sc in enumerate(scenes):
        dur = max(1/30, float(sc.get("durationSec") or 4.4))
        cue = " ".join(str(sc.get(key) or "") for key in ("headline", "visualCue", "narration"))
        headline = sc.get("headline") or storyboard.get("topic") or ""
        data = sc.get("data") or {}
        dark = style not in ("vox-collage", "editorial-reel")
        graph = _graph_spec(sc, dark)
        if graph and max(map(len, graph["labels"])) <= 12 and len(headline) <= 38:
            skill, spec = "graph", graph
        elif style == "3d-breakdown" and not any(data.get(k) for k in ("steps", "points", "bars", "left", "quote", "lines", "events", "value", "parts", "metric")) and re.search(r"\b(?:phone|smartphone|iphone)\b", cue, re.I) and re.search(
                r"\b(?:teardown|layers|inside|exploded|components)\b", cue, re.I):
            skill = "breakdown"
            spec = {"title": "Phone", "subtitle": "Exploded view", "time": "", "date": "",
                    "labels": [[name, ""] for name in ("Cover glass", "Display", "Frame", "Logic board", "Battery", "Back")]}
        elif style == "dan-koe" and not (data.get("parts") or data.get("metric")) and sc.get("visualType") in ("hook_hero", "takeaway_close") and len(headline) <= 42:
            skill = "dan-koe" if idx == 0 else "minimalistic-graphics"
            words = headline.split()
            pos = (len(words)+1)//2
            spec = {"lines": [" ".join(words[:pos]), " ".join(words[pos:])], "light": False}
        elif style == "kurzgesagt" and not (data.get("parts") or data.get("metric")) and re.search(r"\b(space|star|planet|orbit|moon|solar)\b", cue, re.I) and sc.get(
                "visualType") in ("hook_hero", "takeaway_close"):
            skill, spec = "kurzgesagt", {"tag": headline, "lines": ["", "", ""]}
        else:
            skill = "study"
            spec = {"category": storyboard.get("category"), "style": style, "captions": "off",
                    "beats": [row.get("headline") or "" for row in scenes], "beat": idx,
                    "scenes": [{**sc, "headline": headline, "startSec": 0, "durationSec": dur, "data": data}]}
        # A matching mechanism may illustrate text-only shots. Never replace an
        # authored chart, process, comparison or quote with a generic prop.
        if (skill == "study" and sc.get("visualType") in ("hook_hero", "takeaway_close")
                and not (data.get("parts") or data.get("metric"))
                and re.search(r"\bzippers?\b", storyboard.get("topic", "") + " " + cue, re.I)
                and re.search(r"teeth|slider|wedge|interlock|zipper|channel|tunnel|sideways", cue, re.I)):
            spec["model"] = "zipper"
            spec["action"] = _zipper_action(cue)
        shots.append({"skill": skill, "spec": spec, "duration": dur, "template": None})
    return shots


def _prepare_planned_shot(shot, folder):
    skill = shot["skill"]
    span = {"vox": 4.65, "breakdown": 4.55, "graph": 3.85, "kurzgesagt": 4.35}.get(skill, 0.0)
    if skill == "study":
        _prepare_stage(shot["spec"].get("model", "diagram"), folder, shot["spec"], shot["duration"])
    else:
        prepare_skill_shot(skill, shot["spec"], span or shot["duration"], folder, custom_template=shot["template"])
    return span


def storyboard_frames(board):
    """Sample real shot templates before narration. No voice, packaging or library job."""
    study = board.get("study")
    if not is_available() or not (study or (board["style"] in MULTI_SKILL_STYLES and
            board["renderMode"] == "fast" and board["format"] in ("quick", "short"))):
        raise ValueError("Use the full video preview for this style.")
    with tempfile.TemporaryDirectory(prefix="explainer-frames-") as temp:
        root = Path(temp)
        frames = []

        if study:
            scenes = [dict(sc, durationSec=4, startSec=4*i) for i, sc in enumerate(board["scenes"])]
            stage = prepare_study(study, root, {"scenes": scenes, "totalDurationSec": 4*len(scenes)}, "off")
            times = [sc["startSec"] + 3.2 for sc in scenes]
            snap_skill_shot(stage, times, root / "frames")
            paths = [root / "frames" / f"t_{t:.2f}.png" for t in times]
        else:
            times = []
            for index, shot in enumerate(build_skill_shots_from_storyboard(board, {})):
                span = _prepare_planned_shot(shot, root / f"shot-{index}")
                times.append(.84 * (span or shot["duration"]))
            subprocess.run([_node_bin(), str(RENDER_SCRIPT), "storyboard", str(root),
                            ",".join(map(str, times))], check=True)
            paths = [root / f"{i}.png" for i in range(len(times))]
        for png in paths:
            jpg = subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(png),
                "-vf", "scale=450:800", "-q:v", "3", "-f", "mjpeg", "pipe:1"])
            frames.append("data:image/jpeg;base64," + base64.b64encode(jpg).decode("ascii"))
        return frames


def render_storyboard_with_skills(project_dir, storyboard, timing, out_mp4, *, caption_style="viral-gold",
                                  fps=30, workers=4, thumb_png=None, on_progress=None, quality="looks"):
    """Compile and render a full 2PixelHack storyboard using real 3D/GLSL/vector animation skills."""
    project_dir = Path(project_dir)
    project_dir.mkdir(parents=True, exist_ok=True)
    shots = build_skill_shots_from_storyboard(storyboard, timing)
    if not shots:
        raise RuntimeError("No storyboard shots available for multi-skill render.")

    shot_mp4s = []
    elapsed = 0.0
    frames = 0
    for idx, sh in enumerate(shots):
        if on_progress:
            on_progress(f"Rendering skill shot {idx + 1}/{len(shots)} ({sh['skill']}, {sh['duration']:.1f}s)...")
        shot_dir = project_dir / f"shot_{idx + 1:02d}_{sh['skill']}"
        shot_mp4 = project_dir / f"shot_{idx + 1:02d}_{sh['skill']}.mp4"
        a_dur = _prepare_planned_shot(sh, shot_dir)
        # Round cumulative boundaries, not each scene in isolation.
        elapsed += sh["duration"]
        count = max(1, round(elapsed * fps) - frames)
        frames += count
        render_skill_shot(shot_dir, count / fps, shot_mp4, fps=fps, workers=workers, width=1080, height=1920, anim_duration=a_dur)
        shot_mp4s.append(shot_mp4)
        if idx == 0 and thumb_png:
            snap_dir = project_dir / "thumb_snap"
            t_snap = min(max(0.5, sh["duration"] - 0.35), 3.35)
            snap_skill_shot(shot_dir, [t_snap], snap_dir, width=1080, height=1920)
            src_png = snap_dir / f"t_{t_snap:.2f}.png"
            if src_png.is_file():
                subprocess.run([
                    "ffmpeg", "-y", "-v", "error", "-i", str(src_png),
                    "-vf", "scale=720:1280:flags=lanczos",
                    str(thumb_png),
                ], check=True)

    burn = str(caption_style or "viral-gold").lower() not in ("off", "none")
    return assemble_multi_skill_short(
        shot_mp4s,
        timing["audioFile"],
        timing.get("words") or [],
        out_mp4,
        work_dir=project_dir / "assemble",
        burn_captions=burn,
        kinetic=caption_style != "clean",
        crf={"draft": 24, "looks": 18, "delivery": 16}[quality],
    )


# Continuous, seekable films use only bundled code. A storyboard can select a
# study by name, never supply an executable path or JavaScript.
STUDIES = ("night-sight", "rebound", "zipper", "gears", "moon-phases", "pixel-runs")


def prepare_study(name, project_dir, timing, captions):
    if name not in STUDIES or len(timing["scenes"]) != 7:
        raise ValueError("Expected a bundled seven-beat study.")
    return _prepare_stage(name, Path(project_dir) / "stage",
                          {"study": name, "scenes": timing["scenes"], "captions": captions},
                          timing["totalDurationSec"])


def _prepare_stage(name, destination, spec, duration):
    root = TEMPLATES_DIR / "studies"
    folder = prepare_skill_shot("study", spec, duration, destination, custom_template=root / "stage.html")
    shutil.copy2(root / "stage.js", folder / "stage.js")
    shutil.copy2(root / f"{name}.js", folder / "film.js")
    if name == "moon-phases":
        for asset in ("moon_albedo.jpg", "earth_day.jpg", "earth_clouds.png"):
            shutil.copy2(TEMPLATES_DIR / "textures" / asset, folder / asset)
    return folder


def render_cover(folder, at, thumb_png, title):
    """The moment `at` of a study with its question in place of headline and captions. False when the stage cannot do it."""
    plain = " ".join("".join(c for c in title if unicodedata.category(c) not in ("So", "Sk", "Cf", "Cn", "Me") and c != "\ufe0f").split())
    stage = folder / "stage.js"  # a stage from before covers existed would draw its headline
    if not stage.is_file() or "__cover" not in stage.read_text(encoding="utf-8"):
        return False
    done = subprocess.run([_node_bin(), str(RENDER_SCRIPT), "cover", str(folder), f"{at:.2f}", str(thumb_png), plain], capture_output=True, timeout=120, check=False) if plain else None
    return bool(done and done.returncode == 0 and Path(thumb_png).is_file())


def render_study(folder, timing, out_mp4, thumb_png, *, quality="delivery", cover=0.6, title=""):
    silent = folder.parent / "picture.mp4"
    render_skill_shot(folder, timing["totalDurationSec"], silent)
    subprocess.run([
        "ffmpeg", "-y", "-v", "error", "-i", str(silent), "-i", str(timing["audioFile"]),
        "-map", "0:v:0", "-map", "1:a:0", "-vf", "scale=in_color_matrix=bt601:out_color_matrix=bt709:out_range=tv,setsar=1",
        "-c:v", "libx264", "-profile:v", "high", "-crf", {"draft": "24", "looks": "19", "delivery": "17"}[quality], "-pix_fmt", "yuv420p",
        "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
        "-c:a", "aac", "-ar", "48000", "-b:a", "192k", "-movflags", "+faststart", str(out_mp4),
    ], check=True)
    if not (title and render_cover(folder, cover, thumb_png, title)):
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", f"{cover:.2f}", "-i", str(out_mp4),
                        "-frames:v", "1", str(thumb_png)], check=True)
    silent.unlink()
