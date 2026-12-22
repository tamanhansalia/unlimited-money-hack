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

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

ENGINE_DIR = Path(__file__).resolve().parent
SKILLS_ROOT = Path.home() / ".agents" / "external" / "claude-animation-skills"
KIT_DIR = SKILLS_ROOT / "kit"
RENDER_SCRIPT = ENGINE_DIR / "render_skill_reel.mjs"

THREE_SKILLS = {"vox", "breakdown", "map-route"}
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


def prepare_skill_shot(skill_name, spec, duration, work_dir, *, custom_template=None):
    """Prepare a standalone self-contained render directory for any installed animation skill."""
    work_dir = Path(work_dir)
    if work_dir.exists():
        shutil.rmtree(work_dir, ignore_errors=True)
    work_dir.mkdir(parents=True, exist_ok=True)

    defaults = _load_defaults(skill_name)
    merged = {**defaults, **(spec or {})}
    template_path = Path(custom_template) if custom_template else (SKILLS_ROOT / "skills" / skill_name / "template.html")
    html = template_path.read_text(encoding="utf-8")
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
    if custom_template and tex_src.is_dir():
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


def build_ass_viral_captions(words, out_ass, *, width=1080, height=1920, margin_v=230):
    """Generate crisp bold viral 2-3 word ASS captions synced to exact Whisper millisecond timestamps."""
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
        cur.append(w)
        txt = " ".join(str(x.get("word") or "") for x in cur)
        ends_p = txt.rstrip().endswith((".", "!", "?", ","))
        if len(cur) >= 3 or len(txt) >= 18 or ends_p:
            chunks.append(cur)
            cur = []
    if cur:
        chunks.append(cur)

    header = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Viral,Arial Black,62,&H00FFFFFF,&H0047E0FF,&H00090B10,&H80000000,-1,0,0,0,100,100,1,0,1,6,3,2,64,64,{margin_v},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    lines = [header]
    for ci, group in enumerate(chunks):
        g_start = float(group[0]["start"])
        next_start = float(chunks[ci + 1][0]["start"]) if ci + 1 < len(chunks) else float(group[-1]["end"]) + 0.35
        g_end = min(next_start, float(group[-1]["end"]) + 0.14)
        # Emit word-by-word highlight events so active spoken word turns bright electric gold!
        for wi, w in enumerate(group):
            w_s = float(w["start"])
            w_e = float(group[wi + 1]["start"]) if wi + 1 < len(group) else g_end
            if w_e <= w_s:
                w_e = w_s + 0.08
            parts = []
            for j, item in enumerate(group):
                tok = str(item.get("word") or "").upper().replace("{", "").replace("}", "")
                if j == wi:
                    parts.append(r"{\c&H0047E0FF&}" + tok + r"{\c&H00FFFFFF&}")
                else:
                    parts.append(tok)
            pop_fx = r"{\fscx88\fscy88\t(0,85,\fscx100\fscy100)}" if wi == 0 else ""
            lines.append(f"Dialogue: 0,{ts(w_s)},{ts(w_e)},Viral,,0,0,0,,{pop_fx}{' '.join(parts)}\n")

    out_ass.write_text("".join(lines), encoding="utf-8")
    return out_ass


def assemble_multi_skill_short(shot_mp4s, audio_mp3, words, out_mp4, *, work_dir, burn_captions=True, crf=19):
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
        ass_path = build_ass_viral_captions(words, work_dir / "captions.ass")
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
        "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-shortest",
        str(out_mp4),
    ], check=True)
    return out_mp4


TEMPLATES_DIR = ENGINE_DIR / "skill_templates"
DOORLESS_ROOT = Path.home() / ".agents" / "external" / "doorlessai-explainer-video"
CARTOON3D_ROOT = Path.home() / ".agents" / "external" / "claude-animated-shorts"
MULTI_SKILL_STYLES = {"vox-collage", "3d-breakdown", "editorial-reel", "kurzgesagt", "dan-koe"}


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


def _split_two_lines(text, max_chars=18):
    words = str(text or "").split()
    if not words:
        return ["Key Insight", "Explained"]
    l1, l2 = [], []
    for w in words:
        if not l2 and len(" ".join(l1 + [w])) <= max_chars:
            l1.append(w)
        else:
            l2.append(w)
    if not l1:
        l1 = [words[0]]
        l2 = words[1:]
    if not l2:
        mid = max(1, len(l1) // 2)
        l2 = l1[mid:]
        l1 = l1[:mid]
    return [" ".join(l1), " ".join(l2[:4]) or ""]


def _extract_numeric_series(scene):
    """Build a crisp ascending numeric series + prefix/suffix from any storyboard scene."""
    import re
    chart = scene.get("chartData") if isinstance(scene.get("chartData"), dict) else {}
    raw_vals = chart.get("values") or []
    vals = []
    for v in raw_vals:
        try:
            vals.append(float(v))
        except (TypeError, ValueError):
            pass
    if len(vals) >= 3:
        labels = [str(x)[:8] for x in (chart.get("labels") or [])][:len(vals)]
        unit = str(chart.get("unit") or "").strip()
        prefix = "$" if unit.startswith("$") else ""
        suffix = unit if not prefix else unit[1:]
        return vals, labels, prefix, suffix

    text = f"{scene.get('metricValue') or ''} {scene.get('headline') or ''} {scene.get('narration') or ''}"
    m = re.search(r"([$€£]?)(\d+(?:\.\d+)?)\s*(%|B|M|K|km²|km|ms|ft|MW|x)?", text, re.I)
    if m:
        pref = m.group(1) or ""
        end = max(1.0, float(m.group(2)))
        suf = (" " + m.group(3)) if m.group(3) and m.group(3) not in ("%", "B", "M", "K", "x") else (m.group(3) or "")
        steps = [round(end * f, 2 if end < 10 else 0) for f in (0.12, 0.28, 0.48, 0.68, 0.85, 1.0)]
        return steps, ["T1", "T2", "T3", "T4", "T5", "Now"], pref, suf
    return [12, 26, 44, 67, 86, 100], ["S1", "S2", "S3", "S4", "S5", "Peak"], "", "%"


def build_skill_shots_from_storyboard(storyboard, timing):
    """Map any 2PixelHack storyboard into a COHESIVE single-world shot plan matching its chosen style.

    Each style locks strictly to its own cohesive visual universe instead of mixing clashing templates:
    - `vox-collage`: Tactile warm archival Vox desk/map + ivory editorial graphs (zero dark phone boxes)
    - `3d-breakdown`: Dark obsidian PBR exploded hardware + dark telemetry curves + GLSL horizons
    - `kurzgesagt`: Deep-space flat-vector scale visuals + dark curves + orbital GLSL
    - `dan-koe`: Stark obsidian/ivory generative line-art trees + hopping steps + minimal graphs
    - `editorial-reel`: High-contrast modern documentary mix tailored cleanly per scene visualType
    """
    style = str(storyboard.get("style") or "editorial-reel").strip()
    category = str(storyboard.get("category") or "tech").strip().lower()
    scenes = list((timing or {}).get("scenes") or storyboard.get("scenes") or [])
    topic = str(storyboard.get("topic") or "Explainer").strip()

    breakdown_mode = "gpu" if category in ("ai", "tech") else ("cabin" if category == "finance" else "satellite")
    accent = "#00E5A0" if category == "ai" else ("#38D6FF" if category == "tech" else "#F06A00")
    worlds_cycle = [
        ["sea", "dune", "orbit"],
        ["steppe", "ice", "orbit"],
        ["orbit", "moon", "mars"],
    ]

    def mk_graph(sc, dark):
        vals, labels, pref, suf = _extract_numeric_series(sc)
        decimals = 1 if any(abs(v - round(v)) > 0.01 for v in vals) else 0
        return {
            "skill": "graph",
            "template": None,
            "spec": {
                "label": (str(sc.get("headline") or "Key Metric"))[:38],
                "values": vals, "labels": labels, "prefix": pref, "suffix": suf,
                "decimals": decimals, "dark": dark,
            },
        }

    def mk_breakdown(sc, idx):
        bullets = [str(b).strip() for b in (sc.get("bullets") or []) if str(b).strip()]
        sub = str(sc.get("subtext") or sc.get("metricLabel") or "").strip()
        layer_labels = []
        for li in range(6):
            lbl = bullets[li] if li < len(bullets) else f"Layer 0{li + 1}"
            parts = lbl.split(":", 1)
            layer_labels.append([parts[0].strip()[:20], (parts[1].strip()[:22] if len(parts) > 1 else sub[:22] or "architecture")])
        tmpl = TEMPLATES_DIR / "breakdown_hardware.html"
        return {
            "skill": "breakdown",
            "template": tmpl if tmpl.is_file() else None,
            "spec": {
                "mode": breakdown_mode,
                "title": str(sc.get("headline") or topic)[:22],
                "subtitle": (sub or "3D Architecture")[:28],
                "accent": accent,
                "labels": layer_labels,
            },
        }

    def mk_vox(sc):
        headline = str(sc.get("headline") or topic).strip()
        sub = str(sc.get("subtext") or sc.get("metricLabel") or "").strip()
        lines = _split_two_lines(headline, 15)
        hl = (lines[1].split()[-1] if lines[1] else lines[0].split()[-1])
        custom_vox = TEMPLATES_DIR / "vox_custom_map.html" if category in ("ai", "tech") else None
        spec = {
            "title": lines, "highlight": hl,
            "label": str(sc.get("metricValue") or sub or "Key Fact")[:18],
            "region": category.upper(), "accent": "#ffd800", "line": "#e0261c",
        }
        if custom_vox and custom_vox.is_file():
            spec.update({"popupMode": "barrier", "from": "ORIGIN", "to": "TARGET"})
        return {"skill": "vox", "template": custom_vox if (custom_vox and custom_vox.is_file()) else None, "spec": spec}

    shots = []
    for idx, sc in enumerate(scenes):
        dur = max(3.2, float(sc.get("durationSec") or 4.4))
        vtype = str(sc.get("visualType") or "").strip().lower()
        headline = str(sc.get("headline") or topic).strip()
        sub = str(sc.get("subtext") or sc.get("metricLabel") or "").strip()
        bullets = [str(b).strip() for b in (sc.get("bullets") or []) if str(b).strip()]

        if style == "vox-collage":
            # Cohesive light archival editorial world (Vox 3D map + ivory graphs + crisp light steps)
            if idx == 0 or idx == len(scenes) - 1:
                shot = mk_vox(sc)
            elif vtype in ("bar_chart", "line_chart", "stat_counter"):
                shot = mk_graph(sc, dark=False)
            elif vtype == "timeline_steps":
                shot = {"skill": "map-route", "template": None, "spec": {"destination": headline[:20], "minutes": max(1, 5 + idx * 3), "distance": round(2.0 + idx * 1.4, 1), "unit": "km", "accent": "#E0261C", "places": (bullets + ["Hub", "Core", "Relay", "Node", "Gate"])[:5], "seed": 7 + idx * 3}}
            else:
                l1, l2 = _split_two_lines(headline, 24)
                shot = {"skill": "minimalistic-graphics", "template": None, "spec": {"lines": [l1.lower() + ".", (l2 or sub or "the math explains why").lower() + "."], "steps": 5, "light": True}}
        elif style == "3d-breakdown":
            # Cohesive dark obsidian hardware cinema (3D PBR breakdown + dark graphs + GLSL horizons)
            if vtype in ("bar_chart", "line_chart", "stat_counter"):
                shot = mk_graph(sc, dark=True)
            elif idx == len(scenes) - 1 or vtype == "takeaway_close":
                shot = {"skill": "anthropic", "template": None, "spec": {"title": headline[:24], "worlds": worlds_cycle[idx % len(worlds_cycle)]}}
            else:
                shot = mk_breakdown(sc, idx)
        elif style == "kurzgesagt":
            # Cohesive deep-space flat-vector + cosmic horizon world
            if vtype in ("bar_chart", "line_chart", "stat_counter"):
                shot = mk_graph(sc, dark=True)
            elif idx == len(scenes) - 1:
                shot = {"skill": "anthropic", "template": None, "spec": {"title": headline[:24], "worlds": ["orbit", "moon", "mars"]}}
            else:
                tmpl = TEMPLATES_DIR / "kurzgesagt_space_radiator.html"
                shot = {"skill": "kurzgesagt", "template": tmpl if tmpl.is_file() else None, "spec": {"tag": headline[:28].upper(), "lines": ["", "", ""]}}
        elif style == "dan-koe":
            # Cohesive stark obsidian/ivory minimalist line-art world
            if vtype in ("bar_chart", "line_chart", "stat_counter"):
                shot = mk_graph(sc, dark=True)
            elif idx % 2 == 0:
                l1, l2 = _split_two_lines(headline, 24)
                shot = {"skill": "dan-koe", "template": None, "spec": {"lines": [l1.lower() + ".", (l2 or sub or "changes everything").lower() + "."], "depth": 9, "seed": 5 + idx, "light": False}}
            else:
                l1, l2 = _split_two_lines(headline, 24)
                shot = {"skill": "minimalistic-graphics", "template": None, "spec": {"lines": [l1.lower() + ".", (l2 or sub or "compounds over time").lower() + "."], "steps": 5, "light": False}}
        else:
            # `editorial-reel`: clean data-driven modern reel matched strictly to visualType
            if idx == 0:
                shot = mk_vox(sc)
            elif vtype in ("bar_chart", "line_chart", "stat_counter"):
                shot = mk_graph(sc, dark=(idx % 2 == 1))
            elif vtype in ("comparison_split", "code_terminal", "process_flow"):
                shot = mk_breakdown(sc, idx)
            elif vtype == "timeline_steps":
                shot = {"skill": "map-route", "template": None, "spec": {"destination": headline[:20], "minutes": max(1, min(59, 4 + idx * 3)), "distance": round(1.8 + idx * 1.4, 1), "unit": "km", "accent": accent, "places": (bullets + ["Hub", "Core", "Relay", "Node", "Gate"])[:5], "seed": 7 + idx * 3}}
            elif idx == len(scenes) - 1 or vtype == "takeaway_close":
                shot = {"skill": "anthropic", "template": None, "spec": {"title": headline[:24], "worlds": worlds_cycle[idx % len(worlds_cycle)]}}
            else:
                l1, l2 = _split_two_lines(headline, 24)
                shot = {"skill": "minimalistic-graphics", "template": None, "spec": {"lines": [l1.lower() + ".", (l2 or sub or "every single time").lower() + "."], "steps": 5, "light": (idx % 2 == 0)}}
        shot["duration"] = dur
        shots.append(shot)
    return shots


def render_storyboard_with_skills(project_dir, storyboard, timing, out_mp4, *, caption_style="viral-gold",
                                  fps=30, workers=4, thumb_png=None, on_progress=None):
    """Compile and render a full 2PixelHack storyboard using real 3D/GLSL/vector animation skills."""
    project_dir = Path(project_dir)
    project_dir.mkdir(parents=True, exist_ok=True)
    shots = build_skill_shots_from_storyboard(storyboard, timing)
    if not shots:
        raise RuntimeError("No storyboard shots available for multi-skill render.")

    anim_span = {"vox": 4.65, "breakdown": 4.55, "graph": 3.85, "kurzgesagt": 4.35}
    shot_mp4s = []
    for idx, sh in enumerate(shots):
        if on_progress:
            on_progress(f"Rendering skill shot {idx + 1}/{len(shots)} ({sh['skill']}, {sh['duration']:.1f}s)...")
        shot_dir = project_dir / f"shot_{idx + 1:02d}_{sh['skill']}"
        shot_mp4 = project_dir / f"shot_{idx + 1:02d}_{sh['skill']}.mp4"
        a_dur = anim_span.get(sh["skill"], 0.0)
        prepare_skill_shot(sh["skill"], sh["spec"], a_dur or sh["duration"], shot_dir, custom_template=sh["template"])
        render_skill_shot(shot_dir, sh["duration"], shot_mp4, fps=fps, workers=workers, width=1080, height=1920, anim_duration=a_dur)
        shot_mp4s.append(shot_mp4)
        if idx == 0 and thumb_png:
            snap_dir = project_dir / "thumb_snap"
            t_snap = min(max(0.5, sh["duration"] - 0.35), 3.35)
            snap_skill_shot(shot_dir, [t_snap], snap_dir, width=1080, height=1920)
            src_png = snap_dir / f"t_{t_snap:.2f}.png"
            if src_png.is_file():
                subprocess.run([
                    "ffmpeg", "-y", "-v", "error", "-i", str(src_png),
                    "-vf", "crop=1080:608:0:360,scale=1280:720:flags=lanczos",
                    str(thumb_png),
                ], check=True)

    burn = str(caption_style or "viral-gold").lower() != "none"
    return assemble_multi_skill_short(
        shot_mp4s,
        timing["audioFile"],
        timing.get("words") or [],
        out_mp4,
        work_dir=project_dir / "assemble",
        burn_captions=burn,
        crf=18,
    )
