"""HyperFrames Living Motion Engine v2 for 2PixelHack AI Explainer Studio.

Compiles a timed explainer storyboard into a Studio-editable HyperFrames HTML/SVG/GSAP project featuring:
- Animated "Explainer Guy" Studio Host (and @coolerwave-inspired Studio Bot Mascot) with real-time
  word-synced mouth lip-sync, natural eye blinks, gaze tracking, mood eyebrows & hand gestures
- Living motion canvas: drifting dot-matrix studio backdrop, orbiting color auras, studio window chrome,
  live typing ticker bar, and animated bottom scene-switcher dock
- 10 kinetic motion-graphics scene templates with spring physics, animated SVG connectors, radial gauges,
  traveling curve beacons, and continuous camera micro-motion (zero static slides!)
- Word-synced kinetic pop captions cleanly inside YouTube Shorts / Reels safe zones
- Matching 1280×720 creator thumbnail featuring the Explainer Guy character
"""

import html
import json
import math
import os
import re
import shutil
import subprocess
from pathlib import Path

PRESETS = json.loads(Path(__file__).with_name("explainer-presets.json").read_text(encoding="utf-8"))
FORMATS = PRESETS["formats"]
THEMES = PRESETS["themes"]
HYPERFRAMES_PIN = "0.10.58"


def _esc(value):
    return html.escape(str(value or ""), quote=True)


def _js_str(value):
    return json.dumps(str(value or ""), ensure_ascii=False).replace("</", "<\\/")


def _find_node():
    extra = ["/opt/homebrew/bin", "/usr/local/bin", str(Path.home() / ".volta/bin"), str(Path.home() / ".nvm/current/bin")]
    path_env = os.pathsep.join(dict.fromkeys([*os.get_exec_path(), *extra]))
    return shutil.which("node", path=path_env)


def _find_npx():
    extra = ["/opt/homebrew/bin", "/usr/local/bin", str(Path.home() / ".volta/bin")]
    path_env = os.pathsep.join(dict.fromkeys([*os.get_exec_path(), *extra]))
    return shutil.which("npx", path=path_env)


def resolve_hyperframes_cmd():
    """Return the argv prefix to invoke the HyperFrames CLI deterministically without prompts."""
    override = os.environ.get("HYPERFRAMES_BIN", "").strip()
    if override and Path(override).is_file():
        return [override]

    node = _find_node()
    repo_root = Path(__file__).resolve().parent.parent
    local_bins = [
        repo_root / "desktop" / "node_modules" / ".bin" / ("hyperframes.cmd" if os.name == "nt" else "hyperframes"),
        Path.home() / ".agents" / "skills" / "hyperframes" / "scripts" / "plugin-cli.mjs",
        Path.home() / ".claude" / "skills" / "hyperframes" / "scripts" / "plugin-cli.mjs",
    ]
    for candidate in local_bins:
        if candidate.is_file():
            if candidate.suffix == ".mjs":
                if node:
                    return [node, str(candidate)]
            else:
                return [str(candidate)]

    npx = _find_npx()
    if npx:
        return [npx, "--yes", f"hyperframes@{HYPERFRAMES_PIN}"]
    raise RuntimeError("Node.js / HyperFrames CLI was not found. Install Node.js 22+ and run `npx skills add heygen-com/hyperframes`.")


def _hf_env():
    env = dict(os.environ)
    extra = ["/opt/homebrew/bin", "/usr/local/bin", str(Path.home() / ".local/bin")]
    path_key = next((k for k in env if k.lower() == "path"), "PATH")
    parts = [p for p in env.get(path_key, "").split(os.pathsep) if p]
    env[path_key] = os.pathsep.join(dict.fromkeys([*parts, *extra]))
    env.setdefault("CI", "1")
    return env


def run_hyperframes(args, cwd, timeout=600, stream_progress=False):
    cmd = [*resolve_hyperframes_cmd(), *args]
    if not stream_progress:
        proc = subprocess.run(cmd, cwd=str(cwd), env=_hf_env(), capture_output=True, text=True, timeout=timeout, check=False)
        return proc.returncode, proc.stdout or "", proc.stderr or ""

    proc = subprocess.Popen(
        cmd, cwd=str(cwd), env=_hf_env(), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        text=True, encoding="utf-8", errors="replace", bufsize=1,
    )
    lines = []
    last_pct = -1
    assert proc.stdout is not None
    for line in proc.stdout:
        lines.append(line)
        match = re.search(r"(\d{1,3})%", line)
        if match:
            pct = max(0, min(100, int(match.group(1))))
            if pct != last_pct and (pct % 5 == 0 or pct == 100):
                last_pct = pct
                print(f"Render progress: {pct}%", flush=True)
    proc.wait(timeout=timeout)
    return proc.returncode, "".join(lines), ""


def doctor():
    """Return HyperFrames readiness info for Settings / Explainer Studio diagnostics."""
    try:
        code, stdout, stderr = run_hyperframes(["doctor", "--json"], cwd=Path(__file__).resolve().parent, timeout=45)
        match = re.search(r"\{.*\}", stdout, re.S)
        if match:
            data = json.loads(match.group(0))
            return {
                "ok": bool(data.get("ok")),
                "renderReady": bool(data.get("renderReady")),
                "version": (data.get("_meta") or {}).get("version") or "",
                "warnings": data.get("warnings") or [],
                "checks": [
                    {"name": c.get("name"), "ok": bool(c.get("ok")), "detail": c.get("detail", ""), "hint": c.get("hint", "")}
                    for c in (data.get("checks") or [])
                    if c.get("name") in ("Node.js", "FFmpeg", "FFprobe", "Chrome", "Version")
                ],
            }
        return {"ok": False, "renderReady": False, "error": (stderr or stdout).strip()[:240]}
    except Exception as err:
        return {"ok": False, "renderReady": False, "error": str(err)}


def _accent_color(theme, accent):
    if accent == "good":
        return theme["good"]
    if accent == "warn":
        return theme["warn"]
    if accent == "bad":
        return theme["bad"]
    return theme["accent"]


def _scene_accent_cycle(theme, index):
    palette = [theme["accent"], theme["secondary"], theme.get("tertiary", theme["warn"]), theme["good"], theme["bad"]]
    return palette[index % len(palette)]


# ──────────────────────────────────────────────────────────────────────────────
# Animated Explainer Guy & Studio Bot Character Rigs (Lip-Synced + Expressive!)
# ──────────────────────────────────────────────────────────────────────────────

def _build_explainer_guy_rig(sid, theme, accent, mood, scene_words, scene_start, dur):
    """Build an expressive, modern vector-illustrated Explainer Guy SVG + deterministic GSAP lip-sync/blink/gesture."""
    hoodie = theme.get("hostHoodie", accent)
    trim = theme.get("hostHoodieTrim", theme["secondary"])
    hair = theme.get("hostHair", "#18181B")
    skin = theme.get("hostSkin", "#F5C9A8")
    skin_shade = "#DFAA84"
    stroke_col = "#111318" if theme["mode"] == "light" else "#0B1020"
    halo_bg = theme["accentSoft"]

    # Mood-specific eyebrow transforms & prop icon
    brow_l_y, brow_r_y, brow_l_rot, brow_r_rot = 0, 0, -4, 4
    prop_svg = ""
    if mood == "excited":
        brow_l_y, brow_r_y, brow_l_rot, brow_r_rot = -4, -4, -8, 8
        prop_svg = (
            f'<g id="{sid}-prop" transform="translate(184, 34)">'
            f'<path d="M12 0 L15 9 L24 12 L15 15 L12 24 L9 15 L0 12 L9 9 Z" fill="{theme.get("tertiary", accent)}" />'
            f'<circle cx="28" cy="28" r="5" fill="{theme["secondary"]}" />'
            f'</g>'
        )
    elif mood == "mindblown":
        brow_l_y, brow_r_y, brow_l_rot, brow_r_rot = -7, -7, -10, 10
        prop_svg = (
            f'<g id="{sid}-prop" transform="translate(180, 22)">'
            f'<path d="M16 0 L6 16 L15 16 L11 32 L26 13 L17 13 Z" fill="{theme["warn"]}" stroke="{stroke_col}" stroke-width="1.5" stroke-linejoin="round" />'
            f'</g>'
        )
    elif mood == "thinking":
        brow_l_y, brow_r_y, brow_l_rot, brow_r_rot = 1, -5, 6, -8
        prop_svg = (
            f'<g id="{sid}-prop" transform="translate(178, 24)">'
            f'<circle cx="16" cy="16" r="14" fill="{theme["warn"]}" opacity="0.24" />'
            f'<path d="M16 6 C10.5 6 7 9.8 7 14.5 C7 17.8 9.2 20 11 22 L11 25 L21 25 L21 22 C22.8 20 25 17.8 25 14.5 C25 9.8 21.5 6 16 6 Z" fill="{theme["warn"]}" stroke="{stroke_col}" stroke-width="1.8" />'
            f'<line x1="12" y1="28" x2="20" y2="28" stroke="{stroke_col}" stroke-width="2.2" stroke-linecap="round" />'
            f'</g>'
        )
    elif mood == "curious":
        brow_l_y, brow_r_y, brow_l_rot, brow_r_rot = -5, 1, -10, 5
        prop_svg = (
            f'<g id="{sid}-prop" transform="translate(182, 26)">'
            f'<circle cx="14" cy="14" r="13" fill="{accent}" />'
            f'<text x="14" y="20" text-anchor="middle" fill="{theme["accentText"]}" font-family="{theme["monoFont"]}, monospace" font-size="18" font-weight="900">?</text>'
            f'</g>'
        )
    elif mood == "celebrating":
        brow_l_y, brow_r_y, brow_l_rot, brow_r_rot = -5, -5, -6, 6
        prop_svg = (
            f'<g id="{sid}-prop" transform="translate(176, 20)">'
            f'<path d="M14 0 L17 10 L27 13 L17 16 L14 26 L11 16 L1 13 L11 10 Z" fill="{theme["good"]}" />'
            f'<circle cx="32" cy="8" r="4.5" fill="{theme["warn"]}" />'
            f'<circle cx="6" cy="30" r="4" fill="{accent}" />'
            f'</g>'
        )
    else:  # pointing / presenting
        brow_l_y, brow_r_y, brow_l_rot, brow_r_rot = -2, -2, -5, 5
        prop_svg = (
            f'<g id="{sid}-prop" transform="translate(182, 26)">'
            f'<circle cx="14" cy="14" r="12" fill="{theme["secondary"]}" opacity="0.22" />'
            f'<path d="M14 6 L22 14 L14 22 L6 14 Z" fill="{theme["secondary"]}" />'
            f'</g>'
        )

    # Clean, unmistakable studio presenter hand gestures (open palm / angled index pointer)
    pointing_up = mood in ("pointing", "excited", "mindblown", "celebrating")
    arm_svg = (
        # Friendly angled pointing hand (index finger tilted diagonally up-left toward the visual + side thumb)
        f'<g id="{sid}-host-arm" style="transform-origin: 170px 186px;">'
        f'  <path d="M164 192 Q196 172 204 134" fill="none" stroke="{hoodie}" stroke-width="24" stroke-linecap="round" />'
        f'  <g transform="translate(204, 126) rotate(-26)">'
        f'    <rect x="-11" y="-10" width="22" height="22" rx="10" fill="{skin}" stroke="{stroke_col}" stroke-width="2.4" />'
        f'    <!-- Side thumb -->'
        f'    <path d="M-9 -2 L-19 -8" stroke="{skin}" stroke-width="8" stroke-linecap="round" />'
        f'    <path d="M-9 -2 L-19 -8" stroke="{stroke_col}" stroke-width="2.2" stroke-linecap="round" fill="none" />'
        f'    <!-- Index finger clearly on the left side of the palm pointing up-left -->'
        f'    <path d="M-6 -8 L-9 -28" stroke="{skin}" stroke-width="8.5" stroke-linecap="round" />'
        f'    <path d="M-6 -8 L-9 -28" stroke="{stroke_col}" stroke-width="2.2" stroke-linecap="round" fill="none" />'
        f'    <!-- Curled knuckles on right side so hand silhouette is unmistakably pointing -->'
        f'    <circle cx="4" cy="-7" r="4.2" fill="{skin}" stroke="{stroke_col}" stroke-width="1.8" />'
        f'    <circle cx="9" cy="-2" r="4" fill="{skin}" stroke="{stroke_col}" stroke-width="1.8" />'
        f'  </g>'
        f'</g>'
        if pointing_up else
        # Friendly open-palm presenter gesture
        f'<g id="{sid}-host-arm" style="transform-origin: 168px 190px;">'
        f'  <path d="M162 192 Q196 184 206 154" fill="none" stroke="{hoodie}" stroke-width="23" stroke-linecap="round" />'
        f'  <g transform="translate(208, 146) rotate(14)">'
        f'    <circle cx="0" cy="0" r="12" fill="{skin}" stroke="{stroke_col}" stroke-width="2.4" />'
        f'    <path d="M-8 -7 L-13 -18 M-2 -10 L-3 -21 M5 -9 L8 -19 M10 -4 L16 -12" stroke="{skin}" stroke-width="5.5" stroke-linecap="round" />'
        f'    <path d="M-8 -7 L-13 -18 M-2 -10 L-3 -21 M5 -9 L8 -19 M10 -4 L16 -12" stroke="{stroke_col}" stroke-width="1.8" stroke-linecap="round" fill="none" />'
        f'  </g>'
        f'</g>'
    )

    svg_html = f"""
      <div id="{sid}-presenter" class="presenter-wrap" data-layout-ignore>
        <svg class="presenter-svg" viewBox="0 0 240 240" width="220" height="220" role="img" aria-label="Animated Explainer Guy">
          <defs>
            <clipPath id="{sid}-ring-clip"><circle cx="116" cy="126" r="98" /></clipPath>
            <linearGradient id="{sid}-ring-grad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stop-color="{accent}" />
              <stop offset="100%" stop-color="{theme['secondary']}" />
            </linearGradient>
          </defs>
          <!-- Outer pulsing studio ring -->
          <circle id="{sid}-halo" cx="116" cy="126" r="104" fill="{halo_bg}" />
          <circle cx="116" cy="126" r="98" fill="{theme['surface']}" stroke="url(#{sid}-ring-grad)" stroke-width="4.5" />
          <!-- Subtle studio dot texture inside avatar medallion -->
          <circle cx="72" cy="70" r="3" fill="{accent}" opacity="0.35" />
          <circle cx="164" cy="78" r="2.5" fill="{theme['secondary']}" opacity="0.4" />
          <circle cx="56" cy="148" r="2.5" fill="{theme.get('tertiary', accent)}" opacity="0.35" />
          <!-- Clipped Character Body -->
          <g clip-path="url(#{sid}-ring-clip)">
            <g id="{sid}-host-body" style="transform-origin: 116px 220px;">
              <!-- Shoulders & Modern Studio Hoodie -->
              <path d="M36 238 C40 182 72 164 116 164 C160 164 192 182 196 238 Z" fill="{hoodie}" stroke="{stroke_col}" stroke-width="3" />
              <!-- Hoodie collar & drawstrings -->
              <path d="M84 166 Q116 190 148 166" fill="none" stroke="{trim}" stroke-width="6" stroke-linecap="round" />
              <line x1="103" y1="180" x2="101" y2="212" stroke="#FFFFFF" stroke-width="3.2" stroke-linecap="round" opacity="0.9" />
              <line x1="129" y1="180" x2="131" y2="212" stroke="#FFFFFF" stroke-width="3.2" stroke-linecap="round" opacity="0.9" />
              <!-- Neck -->
              <rect x="102" y="142" width="28" height="30" rx="12" fill="{skin_shade}" />
              <!-- Animated Head -->
              <g id="{sid}-host-head" style="transform-origin: 116px 146px;">
                <!-- Ears -->
                <circle cx="67" cy="108" r="11" fill="{skin_shade}" stroke="{stroke_col}" stroke-width="2.4" />
                <circle cx="165" cy="108" r="11" fill="{skin_shade}" stroke="{stroke_col}" stroke-width="2.4" />
                <!-- Face contour -->
                <rect x="70" y="54" width="92" height="102" rx="44" fill="{skin}" stroke="{stroke_col}" stroke-width="3" />
                <!-- Warm subtle cheeks -->
                <ellipse cx="86" cy="122" rx="8" ry="4.5" fill="#F43F5E" opacity="0.16" />
                <ellipse cx="146" cy="122" rx="8" ry="4.5" fill="#F43F5E" opacity="0.16" />
                <!-- Modern Styled Hair -->
                <path d="M68 94 C64 56 88 38 120 38 C148 38 170 54 166 94 C156 76 138 72 114 73 C94 74 78 80 68 94 Z" fill="{hair}" stroke="{stroke_col}" stroke-width="2.6" stroke-linejoin="round" />
                <path d="M96 42 C110 30 138 34 148 48" fill="none" stroke="{hair}" stroke-width="9" stroke-linecap="round" />
                <!-- Eyebrows -->
                <path id="{sid}-brow-l" d="M84 89 Q96 84 106 89" fill="none" stroke="{hair}" stroke-width="4.2" stroke-linecap="round" transform="translate(0,{brow_l_y}) rotate({brow_l_rot},95,88)" />
                <path id="{sid}-brow-r" d="M126 89 Q136 84 148 89" fill="none" stroke="{hair}" stroke-width="4.2" stroke-linecap="round" transform="translate(0,{brow_r_y}) rotate({brow_r_rot},137,88)" />
                <!-- Eyes (blinkable + gaze-tracking pupils) -->
                <g id="{sid}-eye-l" style="transform-origin: 96px 105px;">
                  <ellipse cx="96" cy="105" rx="9" ry="10.5" fill="#FFFFFF" stroke="{stroke_col}" stroke-width="2.2" />
                  <circle id="{sid}-pupil-l" cx="97" cy="104" r="4.6" fill="#111318" />
                  <circle cx="99" cy="102" r="1.7" fill="#FFFFFF" />
                </g>
                <g id="{sid}-eye-r" style="transform-origin: 136px 105px;">
                  <ellipse cx="136" cy="105" rx="9" ry="10.5" fill="#FFFFFF" stroke="{stroke_col}" stroke-width="2.2" />
                  <circle id="{sid}-pupil-r" cx="137" cy="104" r="4.6" fill="#111318" />
                  <circle cx="139" cy="102" r="1.7" fill="#FFFFFF" />
                </g>
                <!-- Modern Thin Editorial Glasses -->
                <rect x="81" y="92" width="30" height="25" rx="10" fill="rgba(255,255,255,0.12)" stroke="{stroke_col}" stroke-width="2.8" />
                <rect x="121" y="92" width="30" height="25" rx="10" fill="rgba(255,255,255,0.12)" stroke="{stroke_col}" stroke-width="2.8" />
                <line x1="111" y1="104" x2="121" y2="104" stroke="{stroke_col}" stroke-width="2.8" />
                <!-- Nose -->
                <path d="M116 108 L113 118 L119 119" fill="none" stroke="{skin_shade}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" />
                <!-- Word-Synced Multi-State Mouth -->
                <g id="{sid}-mouth-rest">
                  <path d="M103 132 Q116 140 129 132" fill="none" stroke="{stroke_col}" stroke-width="3.2" stroke-linecap="round" />
                </g>
                <g id="{sid}-mouth-open" style="opacity:0">
                  <ellipse cx="116" cy="134" rx="10" ry="6.5" fill="#7F1D1D" stroke="{stroke_col}" stroke-width="2.4" />
                  <rect x="109" y="128.5" width="14" height="3.6" rx="1.5" fill="#FFFFFF" />
                </g>
                <g id="{sid}-mouth-wide" style="opacity:0">
                  <ellipse cx="116" cy="135" rx="13" ry="10" fill="#7F1D1D" stroke="{stroke_col}" stroke-width="2.6" />
                  <rect x="107" y="126.5" width="18" height="4.5" rx="2" fill="#FFFFFF" />
                  <ellipse cx="116" cy="141" rx="7" ry="3.4" fill="#FB7185" />
                </g>
              </g>
            </g>
          </g>
          <!-- Gesture Arm (pops slightly outside medallion for 3D depth!) -->
          {arm_svg}
          <!-- Floating Mood Spark / Lightbulb Prop -->
          {prop_svg}
        </svg>
      </div>
    """

    # Build deterministic GSAP animations for Explainer Guy: entrance, breathing, blinks, gestures & exact lip-sync!
    tweens = [
        f'tl.fromTo("#{sid}-presenter", {{ opacity: 0, scale: 0.72, y: 26 }}, {{ opacity: 1, scale: 1, y: 0, duration: 0.45, ease: "back.out(1.65)" }}, 0.05);',
        # Gentle breathing & lively studio bob
        f'tl.to("#{sid}-host-body", {{ y: -4, duration: 1.15, repeat: {max(1, int(dur / 1.15))}, yoyo: true, ease: "sine.inOut" }}, 0.3);',
        # Expressive arm gesture pop + subtle sway
        f'tl.fromTo("#{sid}-host-arm", {{ rotation: 18, scale: 0.85, opacity: 0 }}, {{ rotation: 0, scale: 1, opacity: 1, duration: 0.45, ease: "back.out(1.8)" }}, 0.22);',
        f'tl.to("#{sid}-host-arm", {{ rotation: -6, duration: 1.3, repeat: {max(1, int(dur / 1.3))}, yoyo: true, ease: "sine.inOut" }}, 0.7);',
        # Outer halo pulse
        f'tl.to("#{sid}-halo", {{ scale: 1.07, opacity: 0.85, transformOrigin: "center center", duration: 1.4, repeat: {max(1, int(dur / 1.4))}, yoyo: true, ease: "sine.inOut" }}, 0.2);',
        # Prop float
        f'if (document.getElementById("{sid}-prop")) {{ tl.fromTo("#{sid}-prop", {{ scale: 0, opacity: 0 }}, {{ scale: 1, opacity: 1, duration: 0.4, ease: "back.out(2)" }}, 0.35); tl.to("#{sid}-prop", {{ y: -6, rotation: 8, duration: 1.4, repeat: {max(1, int(dur / 1.4))}, yoyo: true, ease: "sine.inOut" }}, 0.75); }}',
        # Pupils glance up toward the chart on the main reveal, then back at viewer
        f'tl.to(["#{sid}-pupil-l", "#{sid}-pupil-r"], {{ y: -2.4, x: 1.5, duration: 0.25, ease: "power2.out" }}, 0.45);',
        f'tl.to(["#{sid}-pupil-l", "#{sid}-pupil-r"], {{ y: 0, x: 0, duration: 0.3, ease: "power2.inOut" }}, {min(dur - 0.5, 1.85):.2f});',
    ]

    # Natural eye blinks every ~2.6s
    blink_t = 1.6
    while blink_t < dur - 0.4:
        tweens.append(
            f'tl.to(["#{sid}-eye-l", "#{sid}-eye-r"], {{ scaleY: 0.08, duration: 0.07, ease: "power2.in" }}, {blink_t:.2f});'
            f'tl.to(["#{sid}-eye-l", "#{sid}-eye-r"], {{ scaleY: 1, duration: 0.09, ease: "power2.out" }}, {blink_t + 0.08:.2f});'
        )
        blink_t += 2.75

    # Exact word-synced mouth lip-sync + micro head emphasis!
    head_tilt_dir = 1
    for w_idx, token in enumerate(scene_words or []):
        w_start = max(0.05, round(float(token.get("start", 0.0)) - scene_start, 3))
        w_end = min(round(dur - 0.06, 3), round(float(token.get("end", w_start + 0.16)) - scene_start, 3))
        if w_end <= w_start + 0.04 or w_start >= dur - 0.1:
            continue
        word_str = str(token.get("word") or "")
        wide = len(re.sub(r"[^\w]", "", word_str)) >= 5 or bool(re.search(r"\d|[!?]", word_str))
        open_id = f"#{sid}-mouth-wide" if wide else f"#{sid}-mouth-open"
        other_id = f"#{sid}-mouth-open" if wide else f"#{sid}-mouth-wide"
        tweens.append(
            f'tl.set("#{sid}-mouth-rest", {{ opacity: 0 }}, {w_start:.3f});'
            f'tl.set("{other_id}", {{ opacity: 0 }}, {w_start:.3f});'
            f'tl.set("{open_id}", {{ opacity: 1 }}, {w_start:.3f});'
            f'tl.set("{open_id}", {{ opacity: 0 }}, {w_end:.3f});'
            f'tl.set("#{sid}-mouth-rest", {{ opacity: 1 }}, {w_end:.3f});'
        )
        # Subtle head nod on every 3rd word for crisp human delivery
        if w_idx % 3 == 0:
            rot = 3.2 * head_tilt_dir
            head_tilt_dir *= -1
            tweens.append(
                f'tl.to("#{sid}-host-head", {{ rotation: {rot:.1f}, y: -2, duration: 0.16, ease: "power2.out" }}, {w_start:.3f});'
                f'tl.to("#{sid}-host-head", {{ rotation: 0, y: 0, duration: 0.22, ease: "power2.inOut" }}, {min(dur - 0.08, w_end + 0.08):.3f});'
            )

    return svg_html, "\n    ".join(tweens)


def _build_orb_bot_rig(sid, theme, accent, mood, scene_words, scene_start, dur):
    """Build the @coolerwave-inspired expressive floating Studio Orb Bot with blinking eyes, sparks & voice equalizer."""
    orb_fill = "#111318" if theme["mode"] == "light" else "#0F172A"
    orb_stroke = accent if theme["mode"] == "dark" else "#111318"
    eye_h = 26 if mood == "mindblown" else (18 if mood == "thinking" else 22)

    svg_html = f"""
      <div id="{sid}-presenter" class="presenter-wrap" data-layout-ignore>
        <svg class="presenter-svg" viewBox="0 0 240 240" width="210" height="210" role="img" aria-label="Animated Studio Bot">
          <defs>
            <radialGradient id="{sid}-orb-grad" cx="35%" cy="28%" r="70%">
              <stop offset="0%" stop-color="#334155" />
              <stop offset="45%" stop-color="{orb_fill}" />
              <stop offset="100%" stop-color="#05070B" />
            </radialGradient>
          </defs>
          <!-- Soft ground shadow -->
          <ellipse id="{sid}-bot-shadow" cx="120" cy="212" rx="52" ry="11" fill="rgba(0,0,0,0.2)" />
          <!-- Orbiting energy ring -->
          <ellipse id="{sid}-bot-orbit" cx="120" cy="118" rx="92" ry="34" fill="none" stroke="{accent}" stroke-width="2.5" stroke-dasharray="10 10" opacity="0.55" transform="rotate(-14, 120, 118)" />
          <!-- Floating cute satellite sparks -->
          <circle id="{sid}-sat-1" cx="34" cy="96" r="9" fill="{theme['secondary']}" />
          <circle id="{sid}-sat-2" cx="206" cy="134" r="7" fill="{theme.get('tertiary', theme['warn'])}" />
          <!-- Main Glossy Orb Character -->
          <g id="{sid}-bot-core" style="transform-origin: 120px 118px;">
            <circle cx="120" cy="118" r="68" fill="url(#{sid}-orb-grad)" stroke="{orb_stroke}" stroke-width="3.5" />
            <ellipse cx="96" cy="82" rx="22" ry="11" fill="#FFFFFF" opacity="0.12" transform="rotate(-24, 96, 82)" />
            <!-- Expressive Tall Blinking Pill Eyes -->
            <g id="{sid}-bot-eyes" style="transform-origin: 124px 112px;">
              <rect id="{sid}-eye-l" x="103" y="{112 - eye_h // 2}" width="13" height="{eye_h}" rx="6.5" fill="#FFFFFF" style="transform-origin: 109px 112px;" />
              <rect id="{sid}-eye-r" x="128" y="{112 - eye_h // 2}" width="13" height="{eye_h}" rx="6.5" fill="#FFFFFF" style="transform-origin: 134px 112px;" />
            </g>
            <!-- Voice-synced mini equalizer smile bar -->
            <g transform="translate(96, 146)">
              <rect id="{sid}-eq-0" x="0" y="6" width="8" height="8" rx="4" fill="{accent}" style="transform-origin: 4px 10px;" />
              <rect id="{sid}-eq-1" x="14" y="4" width="8" height="12" rx="4" fill="{theme['secondary']}" style="transform-origin: 18px 10px;" />
              <rect id="{sid}-eq-2" x="28" y="4" width="8" height="12" rx="4" fill="{accent}" style="transform-origin: 32px 10px;" />
              <rect id="{sid}-eq-3" x="42" y="6" width="8" height="8" rx="4" fill="{theme.get('tertiary', accent)}" style="transform-origin: 46px 10px;" />
            </g>
          </g>
        </svg>
      </div>
    """

    tweens = [
        f'tl.fromTo("#{sid}-presenter", {{ opacity: 0, scale: 0.55, y: 36 }}, {{ opacity: 1, scale: 1, y: 0, duration: 0.48, ease: "back.out(1.8)" }}, 0.05);',
        f'tl.to("#{sid}-bot-core", {{ y: -10, duration: 1.1, repeat: {max(1, int(dur / 1.1))}, yoyo: true, ease: "sine.inOut" }}, 0.2);',
        f'tl.to("#{sid}-bot-shadow", {{ scaleX: 0.84, opacity: 0.12, transformOrigin: "center center", duration: 1.1, repeat: {max(1, int(dur / 1.1))}, yoyo: true, ease: "sine.inOut" }}, 0.2);',
        f'tl.to("#{sid}-sat-1", {{ y: -14, x: 8, duration: 1.4, repeat: {max(1, int(dur / 1.4))}, yoyo: true, ease: "sine.inOut" }}, 0.1);',
        f'tl.to("#{sid}-sat-2", {{ y: 12, x: -10, duration: 1.6, repeat: {max(1, int(dur / 1.6))}, yoyo: true, ease: "sine.inOut" }}, 0.15);',
        f'tl.to("#{sid}-bot-eyes", {{ y: -5, x: 4, duration: 0.3, ease: "power2.out" }}, 0.42);',
        f'tl.to("#{sid}-bot-eyes", {{ y: 0, x: 0, duration: 0.35, ease: "power2.inOut" }}, {min(dur - 0.4, 1.8):.2f});',
    ]
    blink_t = 1.5
    while blink_t < dur - 0.4:
        tweens.append(
            f'tl.to(["#{sid}-eye-l", "#{sid}-eye-r"], {{ scaleY: 0.1, duration: 0.07 }}, {blink_t:.2f});'
            f'tl.to(["#{sid}-eye-l", "#{sid}-eye-r"], {{ scaleY: 1, duration: 0.09 }}, {blink_t + 0.08:.2f});'
        )
        blink_t += 2.6

    for w_idx, token in enumerate(scene_words or []):
        w_start = max(0.05, round(float(token.get("start", 0.0)) - scene_start, 3))
        w_end = min(round(dur - 0.06, 3), round(float(token.get("end", w_start + 0.15)) - scene_start, 3))
        if w_end <= w_start + 0.04 or w_start >= dur - 0.1:
            continue
        bar_a = f"#{sid}-eq-{w_idx % 4}"
        bar_b = f"#{sid}-eq-{(w_idx + 1) % 4}"
        tweens.append(
            f'tl.to(["{bar_a}", "{bar_b}"], {{ scaleY: 1.9, duration: 0.08, ease: "power2.out" }}, {w_start:.3f});'
            f'tl.to(["{bar_a}", "{bar_b}"], {{ scaleY: 0.9, duration: 0.1, ease: "power2.in" }}, {w_end:.3f});'
        )
    return svg_html, "\n    ".join(tweens)


# ──────────────────────────────────────────────────────────────────────────────
# Living Studio CSS & Visual Templates
# ──────────────────────────────────────────────────────────────────────────────

def _theme_css(theme, width, height, presenter="explainer-guy"):
    portrait = height > width
    has_host = presenter in ("explainer-guy", "orb-bot")
    is_light = theme["mode"] == "light"
    card_shadow = "0 20px 50px rgba(17, 24, 39, 0.08), 0 2px 8px rgba(17, 24, 39, 0.04)" if is_light else "0 26px 64px rgba(0, 0, 0, 0.44)"
    stage_top = "210px" if portrait else "102px"
    stage_bottom = ("740px" if has_host else "590px") if portrait else "178px"
    stage_left = "68px" if portrait else "64px"
    stage_right = "112px" if portrait else ("348px" if has_host else "64px")

    return f"""
      * {{ margin: 0; padding: 0; box-sizing: border-box; }}
      #root {{
        position: absolute;
        inset: 0;
        width: {width}px;
        height: {height}px;
        overflow: hidden;
        background: {theme['bg']};
        color: {theme['text']};
        font-family: '{theme['bodyFont']}', 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
        -webkit-font-smoothing: antialiased;
      }}
      .bg-layer {{
        position: absolute;
        inset: 0;
        background: linear-gradient(165deg, {theme['bg']} 0%, {theme['bgAlt']} 100%);
      }}
      .bg-orb {{
        position: absolute;
        border-radius: 999px;
        filter: blur({'96px' if portrait else '110px'});
        opacity: {'0.26' if is_light else '0.32'};
      }}
      .bg-orb-1 {{
        width: {'520px' if portrait else '640px'};
        height: {'520px' if portrait else '640px'};
        top: {'120px' if portrait else '-120px'};
        left: {'-140px' if portrait else '-80px'};
        background: {theme['accent']};
      }}
      .bg-orb-2 {{
        width: {'480px' if portrait else '560px'};
        height: {'480px' if portrait else '560px'};
        bottom: {'260px' if portrait else '-100px'};
        right: {'-140px' if portrait else '-60px'};
        background: {theme['secondary']};
      }}
      .bg-dots {{
        position: absolute;
        inset: -96px;
        background-image: radial-gradient({theme.get('dotColor', theme['grid'])} 2px, transparent 2px);
        background-size: {'34px 34px' if portrait else '38px 38px'};
      }}
      .studio-top {{
        position: absolute;
        left: {stage_left};
        right: {'112px' if portrait else '64px'};
        top: {'134px' if portrait else '28px'};
        height: 54px;
        padding: 0 18px;
        border-radius: 18px;
        background: {theme['surface']};
        border: 1.5px solid {theme['border']};
        box-shadow: {card_shadow};
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 14px;
      }}
      .studio-top-left {{
        display: flex;
        align-items: center;
        gap: 12px;
        min-width: 0;
      }}
      .mac-dots {{
        display: flex;
        align-items: center;
        gap: 7px;
      }}
      .mac-dot {{
        width: 11px;
        height: 11px;
        border-radius: 999px;
      }}
      .scene-chip {{
        display: inline-flex;
        align-items: center;
        gap: 9px;
        padding: 6px 14px;
        border-radius: 999px;
        background: {theme['surfaceAlt']};
        font-family: '{theme['monoFont']}', 'JetBrains Mono', monospace;
        font-size: {'17px' if portrait else '15px'};
        font-weight: 800;
        letter-spacing: 0.07em;
        text-transform: uppercase;
        color: {theme['text']};
        white-space: nowrap;
      }}
      .live-dot {{
        width: 9px;
        height: 9px;
        border-radius: 999px;
      }}
      .seg-prog {{
        display: flex;
        align-items: center;
        gap: 6px;
        flex: 0 1 {'220px' if portrait else '280px'};
      }}
      .seg-pill {{
        flex: 1;
        height: 7px;
        border-radius: 999px;
        background: {theme['surfaceAlt']};
        overflow: hidden;
      }}
      .seg-pill-fill {{
        height: 100%;
        width: 100%;
        border-radius: 999px;
        transform-origin: left center;
      }}
      .safe-frame {{
        position: absolute;
        left: {stage_left};
        right: {stage_right};
        top: {stage_top};
        bottom: {stage_bottom};
        display: flex;
        flex-direction: column;
        justify-content: center;
        gap: {'20px' if portrait else '20px'};
        transform-origin: center center;
      }}
      .kicker {{
        display: inline-flex;
        align-items: center;
        gap: 8px;
        align-self: flex-start;
        padding: 7px 16px;
        border-radius: 999px;
        background: {theme['accentSoft']};
        font-family: '{theme['monoFont']}', 'JetBrains Mono', monospace;
        font-size: {'19px' if portrait else '17px'};
        font-weight: 800;
        letter-spacing: 0.12em;
        text-transform: uppercase;
      }}
      .headline {{
        font-family: '{theme['displayFont']}', 'Inter', sans-serif;
        font-size: {'54px' if portrait else '56px'};
        font-weight: 900;
        line-height: 1.06;
        letter-spacing: -0.032em;
        color: {theme['text']};
      }}
      .subtext {{
        font-size: {'27px' if portrait else '25px'};
        font-weight: 500;
        line-height: 1.36;
        color: {theme['muted']};
      }}
      .card {{
        background: {theme['surface']};
        border: 2px solid {theme['border']};
        border-radius: 28px;
        padding: {'30px 32px' if portrait else '30px 36px'};
        box-shadow: {card_shadow};
        position: relative;
        overflow: hidden;
      }}
      .mono {{
        font-family: '{theme['monoFont']}', 'JetBrains Mono', monospace;
      }}
      .source-note {{
        font-family: '{theme['monoFont']}', 'JetBrains Mono', monospace;
        font-size: {'17px' if portrait else '16px'};
        color: {theme['muted']};
        margin-top: 14px;
      }}
      /* Presenter Stage (Explainer Guy / Studio Bot) */
      .presenter-stage {{
        position: absolute;
        {'left: 64px; bottom: 472px; width: 244px; height: 244px;' if portrait else 'right: 54px; bottom: 162px; width: 266px; height: 274px;'}
        display: flex;
        align-items: center;
        justify-content: center;
        pointer-events: none;
      }}
      .presenter-wrap {{
        display: flex;
        align-items: center;
        justify-content: center;
      }}
      .presenter-svg {{
        width: {'240px' if portrait else '256px'};
        height: {'240px' if portrait else '256px'};
        overflow: visible;
        filter: drop-shadow(0 18px 28px rgba(0, 0, 0, {'0.16' if is_light else '0.45'}));
      }}
      /* Bottom Studio Command Ticker + Scene Dock (CoolerWave-inspired!) */
      .studio-dock {{
        position: absolute;
        left: {stage_left};
        right: {'112px' if portrait else '64px'};
        bottom: {'348px' if portrait else '22px'};
        display: flex;
        flex-direction: column;
        gap: 12px;
      }}
      .ticker-bar {{
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 11px 16px;
        border-radius: 14px;
        background: {'#111318' if is_light else '#05080F'};
        border: 1.5px solid {theme['border']};
        color: #F8FAFC;
        font-family: '{theme['monoFont']}', 'JetBrains Mono', monospace;
        font-size: {'17px' if portrait else '16px'};
        font-weight: 700;
        overflow: hidden;
      }}
      .ticker-tag {{
        flex: none;
        padding: 4px 10px;
        border-radius: 8px;
        font-size: 14px;
        font-weight: 900;
        letter-spacing: 0.06em;
        text-transform: uppercase;
      }}
      .ticker-copy {{
        overflow: hidden;
        white-space: nowrap;
        flex: 1;
      }}
      .ticker-cursor {{
        display: inline-block;
        width: 9px;
        height: 18px;
        margin-left: 6px;
        vertical-align: middle;
        border-radius: 2px;
      }}
      .dock-pills {{
        display: flex;
        align-items: center;
        gap: 8px;
      }}
      .dock-item {{
        flex: 1;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 7px;
        padding: 8px 6px;
        border-radius: 12px;
        background: {theme['surface']};
        border: 1.5px solid {theme['border']};
        font-family: '{theme['monoFont']}', monospace;
        font-size: 14px;
        font-weight: 800;
        color: {theme['muted']};
      }}
      .dock-item.is-active {{
        color: {theme['text']};
        box-shadow: 0 8px 20px rgba(0, 0, 0, {'0.1' if is_light else '0.35'});
      }}
      .dock-dot {{
        width: 8px;
        height: 8px;
        border-radius: 999px;
      }}
    """


def _render_scene_body(scene, index, total_scenes, theme, width, height):
    """Return (extra_css, body_html, extra_gsap_js) for one kinetic motion-graphics scene."""
    sid = scene["id"]
    vtype = scene["visualType"]
    data = scene.get("data") or {}
    accent = _accent_color(theme, scene.get("accent", "primary"))
    if scene.get("accent", "primary") == "primary":
        accent = _scene_accent_cycle(theme, index)
    portrait = height > width
    dur = float(scene.get("durationSec") or 5.0)
    is_light = theme["mode"] == "light"

    if vtype == "hook_hero":
        badge = _esc(data.get("badge") or scene.get("kicker") or "EXPLAINED")
        metric = _esc(data.get("metric") or "")
        highlight = _esc(data.get("highlight") or "")
        headline_raw = str(scene.get("headline") or "")
        if highlight and highlight.lower() in _esc(headline_raw).lower():
            pattern = re.compile(re.escape(highlight), re.I)
            headline_html = pattern.sub(
                lambda m: f'<span id="{sid}-hl" class="hl-word">{m.group(0)}</span>',
                _esc(headline_raw),
                count=1,
            )
        else:
            headline_html = _esc(headline_raw)

        extra_css = f"""
          .hero-card {{
            padding: {'40px 36px' if portrait else '42px 46px'};
            display: flex; flex-direction: column; gap: {'26px' if portrait else '22px'}; align-items: flex-start;
            border-top: 6px solid {accent};
          }}
          .hero-badge {{
            display: inline-flex; align-items: center; gap: 10px;
            padding: 10px 22px; border-radius: 999px; background: {accent}; color: {theme['accentText']};
            font-family: '{theme['monoFont']}', monospace; font-size: {'20px' if portrait else '18px'};
            font-weight: 900; letter-spacing: 0.12em; text-transform: uppercase;
          }}
          .hero-title {{
            font-family: '{theme['displayFont']}', 'Inter', sans-serif;
            font-size: {'74px' if portrait else '76px'}; font-weight: 900; line-height: 1.02; letter-spacing: -0.04em;
          }}
          .hl-word {{
            display: inline-block; padding: 2px 16px; border-radius: 16px;
            background: {accent}; color: {theme['accentText']};
            transform-origin: center center;
          }}
          .hero-rule {{
            width: 240px; height: 8px; border-radius: 999px;
            background: linear-gradient(90deg, {accent}, {theme['secondary']});
            transform-origin: left center;
          }}
          .hero-metric {{
            display: flex; align-items: center; gap: 20px; width: 100%;
            padding: 20px 24px; border-radius: 22px;
            background: {theme['surfaceAlt']}; border: 2px solid {accent};
          }}
          .hero-metric-val {{
            font-family: '{theme['monoFont']}', monospace; font-size: {'54px' if portrait else '48px'};
            font-weight: 900; color: {accent}; line-height: 1; white-space: nowrap;
          }}
          .hero-metric-sub {{ font-size: {'24px' if portrait else '22px'}; color: {theme['text']}; font-weight: 700; line-height: 1.25; }}
          .hero-sparks {{ position: absolute; right: 26px; top: 24px; pointer-events: none; }}
        """
        metric_block = (
            f'<div id="{sid}-metric" class="hero-metric"><span class="hero-metric-val">{metric}</span>'
            f'<span class="hero-metric-sub">{_esc(scene.get("subtext") or "Watch how this works")}</span></div>'
            if metric else (f'<p id="{sid}-sub" class="subtext">{_esc(scene.get("subtext"))}</p>' if scene.get("subtext") else "")
        )
        body = f"""
          <div id="{sid}-card" class="card hero-card">
            <svg id="{sid}-sparks" class="hero-sparks" width="84" height="84" viewBox="0 0 84 84" data-layout-ignore>
              <circle cx="42" cy="42" r="32" fill="none" stroke="{accent}" stroke-width="2.5" stroke-dasharray="7 7" opacity="0.5" />
              <path d="M42 14 L46 34 L66 38 L46 42 L42 62 L38 42 L18 38 L38 34 Z" fill="{theme['secondary']}" opacity="0.9" />
            </svg>
            <div id="{sid}-badge" class="hero-badge">⚡ {badge}</div>
            <h1 id="{sid}-head" class="hero-title">{headline_html}</h1>
            <div id="{sid}-rule" class="hero-rule"></div>
            {metric_block}
          </div>
        """
        js = f"""
          tl.fromTo("#{sid}-card", {{ opacity: 0, y: 34, scale: 0.95 }}, {{ opacity: 1, y: 0, scale: 1, duration: 0.42, ease: "power4.out" }}, 0.04);
          tl.fromTo("#{sid}-badge", {{ opacity: 0, x: -24, scale: 0.9 }}, {{ opacity: 1, x: 0, scale: 1, duration: 0.34, ease: "back.out(1.7)" }}, 0.14);
          tl.fromTo("#{sid}-head", {{ opacity: 0, y: 30 }}, {{ opacity: 1, y: 0, duration: 0.44, ease: "power4.out" }}, 0.22);
          if (document.getElementById("{sid}-hl")) {{
            tl.fromTo("#{sid}-hl", {{ scale: 0.82, rotation: -3 }}, {{ scale: 1, rotation: 0, duration: 0.42, ease: "back.out(2)" }}, 0.38);
          }}
          tl.fromTo("#{sid}-rule", {{ scaleX: 0 }}, {{ scaleX: 1, duration: 0.55, ease: "power3.out" }}, 0.42);
          tl.to("#{sid}-sparks", {{ rotation: 90, duration: {dur:.2f}, ease: "none", transformOrigin: "center center" }}, 0);
          if (document.getElementById("{sid}-metric")) {{
            tl.fromTo("#{sid}-metric", {{ opacity: 0, y: 24, scale: 0.94 }}, {{ opacity: 1, y: 0, scale: 1, duration: 0.42, ease: "back.out(1.6)" }}, 0.56);
            tl.to("#{sid}-metric", {{ y: -4, duration: 1.4, repeat: {max(1, int(dur / 1.4))}, yoyo: true, ease: "sine.inOut" }}, 1.0);
          }} else if (document.getElementById("{sid}-sub")) {{
            tl.fromTo("#{sid}-sub", {{ opacity: 0, y: 18 }}, {{ opacity: 1, y: 0, duration: 0.38 }}, 0.56);
          }}
        """
        return extra_css, body, js

    if vtype == "stat_counter":
        val_str = str(data.get("value") or "10×")
        num_match = re.search(r"(-?\d+(?:[.,]\d+)?)", val_str)
        target_num = float(num_match.group(1).replace(",", "")) if num_match else None
        prefix = val_str[:num_match.start()] if num_match else ""
        suffix = val_str[num_match.end():] if num_match else ""
        decimals = len(num_match.group(1).split(".")[1]) if (num_match and "." in num_match.group(1)) else 0
        delta = _esc(data.get("delta") or "")
        delta_tone = _accent_color(theme, data.get("deltaTone", "good"))
        unit = _esc(data.get("unit") or "")
        label = _esc(data.get("label") or scene.get("subtext") or "")
        caption = _esc(data.get("caption") or "")

        extra_css = f"""
          .stat-card {{ display: flex; flex-direction: column; gap: 22px; }}
          .stat-top {{ display: flex; align-items: center; justify-content: space-between; gap: 20px; }}
          .stat-left {{ display: flex; flex-direction: column; gap: 12px; min-width: 0; }}
          .stat-num {{
            font-family: '{theme['monoFont']}', monospace; font-size: {'112px' if portrait else '128px'};
            font-weight: 900; line-height: 0.94; letter-spacing: -0.045em; color: {accent};
          }}
          .stat-unit {{ font-size: {'32px' if portrait else '32px'}; font-weight: 800; color: {theme['text']}; }}
          .stat-delta {{
            display: inline-flex; align-items: center; align-self: flex-start; padding: 9px 18px; border-radius: 999px;
            background: {theme['surfaceAlt']}; border: 2px solid {delta_tone}; color: {delta_tone};
            font-family: '{theme['monoFont']}', monospace; font-size: 22px; font-weight: 900;
          }}
          .stat-gauge {{ flex: none; }}
          #{sid}-ring {{ stroke-dasharray: 283; stroke-dashoffset: 283; transform: rotate(-90deg); transform-origin: 60px 60px; }}
          .stat-meter {{ width: 100%; height: 16px; border-radius: 999px; background: {theme['surfaceAlt']}; overflow: hidden; }}
          .stat-meter-fill {{ width: 100%; height: 100%; border-radius: 999px; background: linear-gradient(90deg, {accent}, {theme['secondary']}); transform-origin: left center; }}
        """
        body = f"""
          <p id="{sid}-kicker" class="kicker" style="color:{accent}">● {_esc(scene['kicker'])}</p>
          <h2 id="{sid}-head" class="headline">{_esc(scene['headline'])}</h2>
          <div id="{sid}-card" class="card stat-card">
            <div class="stat-top">
              <div class="stat-left">
                <span id="{sid}-num" class="stat-num">{_esc(val_str)}</span>
                {f'<span class="stat-unit">{unit}</span>' if unit else ''}
                {f'<span id="{sid}-delta" class="stat-delta">{delta}</span>' if delta else ''}
              </div>
              <svg class="stat-gauge" width="124" height="124" viewBox="0 0 120 120" data-layout-ignore>
                <circle cx="60" cy="60" r="45" fill="none" stroke="{theme['surfaceAlt']}" stroke-width="12" />
                <circle id="{sid}-ring" cx="60" cy="60" r="45" fill="none" stroke="{accent}" stroke-width="12" stroke-linecap="round" />
                <circle id="{sid}-pulse" cx="60" cy="60" r="24" fill="{theme['accentSoft']}" />
                <circle cx="60" cy="60" r="10" fill="{accent}" />
              </svg>
            </div>
            <div class="stat-meter"><div id="{sid}-bar" class="stat-meter-fill"></div></div>
            <p id="{sid}-label" class="subtext">{label}</p>
            {f'<p class="source-note">{caption}</p>' if caption else ''}
          </div>
        """
        counter_js = ""
        if target_num is not None:
            counter_js = f"""
          const numEl = document.getElementById("{sid}-num");
          const counter = {{ val: 0 }};
          tl.to(counter, {{
            val: {target_num},
            duration: {min(1.4, max(0.65, dur * 0.34)):.2f},
            ease: "power3.out",
            onUpdate: () => {{
              const formatted = {decimals} > 0 ? counter.val.toFixed({decimals}) : Math.round(counter.val).toLocaleString("en-US");
              numEl.textContent = {_js_str(prefix)} + formatted + {_js_str(suffix)};
            }}
          }}, 0.28);
            """
        js = f"""
          tl.fromTo("#{sid}-kicker", {{ opacity: 0, y: 14 }}, {{ opacity: 1, y: 0, duration: 0.25 }}, 0.05);
          tl.fromTo("#{sid}-head", {{ opacity: 0, y: 22 }}, {{ opacity: 1, y: 0, duration: 0.34, ease: "power3.out" }}, 0.12);
          tl.fromTo("#{sid}-card", {{ opacity: 0, y: 28, scale: 0.96 }}, {{ opacity: 1, y: 0, scale: 1, duration: 0.4, ease: "back.out(1.4)" }}, 0.22);
          tl.to("#{sid}-ring", {{ strokeDashoffset: 56, autoRound: false, duration: 1.2, ease: "power3.out" }}, 0.32);
          tl.to("#{sid}-pulse", {{ scale: 1.35, opacity: 0.35, transformOrigin: "center center", duration: 1.0, repeat: {max(1, int(dur))}, yoyo: true, ease: "sine.inOut" }}, 0.4);
          tl.fromTo("#{sid}-bar", {{ scaleX: 0 }}, {{ scaleX: 0.86, duration: 1.05, ease: "power3.out" }}, 0.38);
          if (document.getElementById("{sid}-delta")) {{
            tl.fromTo("#{sid}-delta", {{ opacity: 0, scale: 0.82 }}, {{ opacity: 1, scale: 1, duration: 0.36, ease: "back.out(1.9)" }}, 0.72);
          }}
          {counter_js}
        """
        return extra_css, body, js

    if vtype == "bar_chart":
        bars = data.get("bars") or []
        max_val = max((float(b.get("value") or 1) for b in bars), default=1.0)
        source_note = _esc(data.get("source") or "")
        extra_css = f"""
          .chart-list {{ display: flex; flex-direction: column; gap: {'22px' if portrait else '18px'}; }}
          .chart-row {{ display: flex; flex-direction: column; gap: 9px; }}
          .chart-meta {{ display: flex; justify-content: space-between; align-items: baseline; font-size: {'25px' if portrait else '22px'}; font-weight: 800; }}
          .chart-val {{ font-family: '{theme['monoFont']}', monospace; font-weight: 900; }}
          .chart-track {{ width: 100%; height: {'38px' if portrait else '32px'}; border-radius: 14px; background: {theme['surfaceAlt']}; overflow: hidden; padding: 4px; }}
          .chart-fill {{ height: 100%; border-radius: 10px; transform-origin: left center; }}
        """
        rows_html = []
        rows_js = []
        for idx, bar in enumerate(bars):
            pct = max(12.0, min(100.0, (float(bar.get("value") or 0) / max_val) * 100.0))
            hl = bool(bar.get("highlight"))
            bar_bg = f"linear-gradient(90deg, {accent}, {theme['secondary']})" if hl else (theme["muted"] if not is_light else "#94A3B8")
            val_color = accent if hl else theme["text"]
            badge_tag = f' <span style="font-size:15px;padding:3px 10px;border-radius:999px;background:{accent};color:{theme["accentText"]};margin-left:8px;">TOP</span>' if hl else ""
            rows_html.append(f"""
              <div id="{sid}-row-{idx}" class="chart-row">
                <div class="chart-meta">
                  <span>{_esc(bar.get('label'))}{badge_tag}</span>
                  <span class="chart-val" style="color:{val_color}">{_esc(bar.get('display'))}</span>
                </div>
                <div class="chart-track">
                  <div id="{sid}-fill-{idx}" class="chart-fill" style="width:{pct:.1f}%;background:{bar_bg}"></div>
                </div>
              </div>
            """)
            st = round(0.26 + idx * 0.2, 2)
            rows_js.append(f"""
              tl.fromTo("#{sid}-row-{idx}", {{ opacity: 0, x: -24 }}, {{ opacity: 1, x: 0, duration: 0.3, ease: "power3.out" }}, {st});
              tl.fromTo("#{sid}-fill-{idx}", {{ scaleX: 0 }}, {{ scaleX: 1, duration: 0.65, ease: "back.out(1.2)" }}, {round(st + 0.06, 2)});
            """)
        body = f"""
          <p id="{sid}-kicker" class="kicker" style="color:{accent}">● {_esc(scene['kicker'])}</p>
          <h2 id="{sid}-head" class="headline">{_esc(scene['headline'])}</h2>
          <div id="{sid}-card" class="card">
            <div class="chart-list">{''.join(rows_html)}</div>
            {f'<p class="source-note">{source_note}</p>' if source_note else ''}
          </div>
        """
        js = f"""
          tl.fromTo("#{sid}-kicker", {{ opacity: 0, y: 14 }}, {{ opacity: 1, y: 0, duration: 0.24 }}, 0.05);
          tl.fromTo("#{sid}-head", {{ opacity: 0, y: 20 }}, {{ opacity: 1, y: 0, duration: 0.34, ease: "power3.out" }}, 0.12);
          tl.fromTo("#{sid}-card", {{ opacity: 0, y: 24, scale: 0.97 }}, {{ opacity: 1, y: 0, scale: 1, duration: 0.36 }}, 0.2);
          {''.join(rows_js)}
        """
        return extra_css, body, js

    if vtype == "line_chart":
        pts = data.get("points") or []
        svg_w, svg_h = (820, 420) if portrait else (1280, 380)
        pad_l, pad_r, pad_t, pad_b = 58, 58, 68, 56
        plot_w = svg_w - pad_l - pad_r
        plot_h = svg_h - pad_t - pad_b
        vals = [float(p.get("value") or 0) for p in pts]
        lo, hi = min(vals, default=0.0), max(vals, default=100.0)
        if abs(hi - lo) < 1e-6:
            lo -= 1.0
            hi += 1.0
        lo = min(lo, 0.0) if lo > 0 and (hi - lo) > lo * 0.4 else lo - (hi - lo) * 0.14
        coords = []
        for idx, pt in enumerate(pts):
            x = pad_l + (plot_w * idx / max(1, len(pts) - 1))
            y = pad_t + plot_h - ((float(pt.get("value") or 0) - lo) / (hi - lo)) * plot_h
            coords.append((round(x, 1), round(y, 1), pt))
        poly_d = " ".join((f"M {x} {y}" if i == 0 else f"L {x} {y}") for i, (x, y, _) in enumerate(coords))
        area_d = f"{poly_d} L {coords[-1][0]} {pad_t + plot_h} L {coords[0][0]} {pad_t + plot_h} Z"
        grid_lines = "".join(
            f'<line x1="{pad_l}" y1="{pad_t + plot_h * g / 3:.1f}" x2="{svg_w - pad_r}" y2="{pad_t + plot_h * g / 3:.1f}" '
            f'stroke="{theme["border"]}" stroke-width="1.5" stroke-dasharray="6 6" />'
            for g in range(4)
        )
        dots_svg = "".join(
            f'<g id="{sid}-dot-{i}">'
            f'<circle cx="{x}" cy="{y}" r="10" fill="{theme["surface"]}" stroke="{accent}" stroke-width="5" />'
            f'<text x="{x}" y="{pad_t + plot_h + 38}" text-anchor="middle" fill="{theme["muted"]}" '
            f'font-family="{theme["monoFont"]}, monospace" font-size="20" font-weight="800">{_esc(pt.get("label"))}</text>'
            + (f'<text x="{x}" y="{max(30, y - 24)}" text-anchor="middle" fill="{theme["text"]}" '
               f'font-family="{theme["monoFont"]}, monospace" font-size="21" font-weight="900">{_esc(pt.get("display"))}</text>'
               if pt.get("display") and (i in (0, len(coords) - 1) or len(coords) <= 5) else "")
            + "</g>"
            for i, (x, y, pt) in enumerate(coords)
        )
        last_x, last_y, _ = coords[-1]
        callout = _esc(data.get("callout") or "")
        source_note = _esc(data.get("source") or "")
        extra_css = f"""
          .line-head {{ display: flex; justify-content: space-between; align-items: center; gap: 14px; flex-wrap: wrap; }}
          .line-callout {{
            padding: 10px 20px; border-radius: 999px; background: {accent}; color: {theme['accentText']};
            font-family: '{theme['monoFont']}', monospace; font-size: 22px; font-weight: 900;
          }}
          #{sid}-path {{ stroke-dasharray: 100 120; stroke-dashoffset: 110; }}
          .line-svg {{ width: 100%; height: auto; display: block; }}
        """
        body = f"""
          <p id="{sid}-kicker" class="kicker" style="color:{accent}">● {_esc(scene['kicker'])}</p>
          <div class="line-head">
            <h2 id="{sid}-head" class="headline">{_esc(scene['headline'])}</h2>
            {f'<span id="{sid}-callout" class="line-callout">{callout}</span>' if callout else ''}
          </div>
          <div id="{sid}-card" class="card">
            <svg class="line-svg" viewBox="0 0 {svg_w} {svg_h}" role="img" aria-label="Animated trend chart">
              <defs>
                <linearGradient id="{sid}-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="{accent}" stop-opacity="0.34" />
                  <stop offset="100%" stop-color="{accent}" stop-opacity="0.02" />
                </linearGradient>
              </defs>
              {grid_lines}
              <path id="{sid}-area" d="{area_d}" fill="url(#{sid}-grad)" />
              <path id="{sid}-path" d="{poly_d}" pathLength="100" fill="none" stroke="{accent}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" />
              {dots_svg}
              <circle id="{sid}-beacon" cx="{last_x}" cy="{last_y}" r="18" fill="none" stroke="{accent}" stroke-width="3.5" opacity="0" />
            </svg>
            {f'<p class="source-note">{source_note}</p>' if source_note else ''}
          </div>
        """
        dot_js = "".join(
            f'tl.fromTo("#{sid}-dot-{i}", {{ opacity: 0, scale: 0.6, transformOrigin: "center center" }}, {{ opacity: 1, scale: 1, duration: 0.28, ease: "back.out(1.7)" }}, {round(0.4 + i * (1.1 / max(1, len(coords))), 2)});'
            for i in range(len(coords))
        )
        js = f"""
          tl.fromTo("#{sid}-kicker", {{ opacity: 0, y: 14 }}, {{ opacity: 1, y: 0, duration: 0.24 }}, 0.05);
          tl.fromTo("#{sid}-head", {{ opacity: 0, y: 20 }}, {{ opacity: 1, y: 0, duration: 0.34, ease: "power3.out" }}, 0.12);
          tl.fromTo("#{sid}-card", {{ opacity: 0, y: 24 }}, {{ opacity: 1, y: 0, duration: 0.34 }}, 0.22);
          tl.to("#{sid}-path", {{ strokeDashoffset: 0, autoRound: false, duration: 1.35, ease: "power2.inOut" }}, 0.34);
          tl.fromTo("#{sid}-area", {{ opacity: 0 }}, {{ opacity: 1, duration: 0.75 }}, 0.75);
          {dot_js}
          tl.fromTo("#{sid}-beacon", {{ scale: 0.6, opacity: 0.9, transformOrigin: "{last_x}px {last_y}px" }}, {{ scale: 2.0, opacity: 0, duration: 1.1, repeat: {max(1, int(dur))}, ease: "power2.out" }}, 1.45);
          if (document.getElementById("{sid}-callout")) {{
            tl.fromTo("#{sid}-callout", {{ opacity: 0, scale: 0.8 }}, {{ opacity: 1, scale: 1, duration: 0.38, ease: "back.out(2)" }}, 0.95);
          }}
        """
        return extra_css, body, js

    if vtype == "comparison_split":
        left = data.get("left") or {}
        right = data.get("right") or {}
        l_col = _accent_color(theme, left.get("tone", "bad"))
        r_col = _accent_color(theme, right.get("tone", "good"))
        extra_css = f"""
          .cmp-wrap {{ position: relative; display: grid; grid-template-columns: {'1fr' if portrait else '1fr 1fr'}; gap: {'24px' if portrait else '28px'}; }}
          .cmp-card {{
            background: {theme['surface']}; border: 2.5px solid {theme['border']}; border-radius: 26px;
            padding: {'26px 30px' if portrait else '30px 34px'}; display: flex; flex-direction: column; gap: 14px;
            box-shadow: 0 18px 42px rgba(0, 0, 0, {'0.08' if is_light else '0.36'});
          }}
          .cmp-badge {{
            align-self: flex-start; padding: 7px 16px; border-radius: 999px;
            font-family: '{theme['monoFont']}', monospace; font-size: 17px; font-weight: 900; letter-spacing: 0.1em;
          }}
          .cmp-title {{ font-family: '{theme['displayFont']}', sans-serif; font-size: {'34px' if portrait else '32px'}; font-weight: 900; }}
          .cmp-list {{ list-style: none; display: flex; flex-direction: column; gap: 11px; }}
          .cmp-item {{ display: flex; align-items: flex-start; gap: 12px; font-size: {'24px' if portrait else '22px'}; line-height: 1.32; color: {theme['text']}; font-weight: 600; }}
          .cmp-mark {{ font-family: '{theme['monoFont']}', monospace; font-weight: 900; }}
          .vs-orb {{
            position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);
            width: 62px; height: 62px; border-radius: 999px;
            background: {theme['text']}; color: {theme['bg']};
            border: 4px solid {theme['bg']};
            display: flex; align-items: center; justify-content: center;
            font-family: '{theme['monoFont']}', monospace; font-size: 20px; font-weight: 900;
            z-index: 3;
          }}
        """
        l_items = "".join(f'<li class="cmp-item"><span class="cmp-mark" style="color:{l_col}">✕</span><span>{_esc(pt)}</span></li>' for pt in (left.get("points") or []))
        r_items = "".join(f'<li class="cmp-item"><span class="cmp-mark" style="color:{r_col}">✓</span><span>{_esc(pt)}</span></li>' for pt in (right.get("points") or []))
        body = f"""
          <p id="{sid}-kicker" class="kicker" style="color:{accent}">● {_esc(scene['kicker'])}</p>
          <h2 id="{sid}-head" class="headline">{_esc(scene['headline'])}</h2>
          <div class="cmp-wrap">
            <div id="{sid}-left" class="cmp-card" style="border-color:{l_col}">
              <span class="cmp-badge" style="background:{theme['surfaceAlt']};color:{l_col}">{_esc(left.get('badge'))}</span>
              <h3 class="cmp-title">{_esc(left.get('title'))}</h3>
              <ul class="cmp-list">{l_items}</ul>
            </div>
            <div id="{sid}-vs" class="vs-orb" data-layout-ignore>VS</div>
            <div id="{sid}-right" class="cmp-card" style="border-color:{r_col}">
              <span class="cmp-badge" style="background:{r_col};color:{theme['accentText']}">{_esc(right.get('badge'))}</span>
              <h3 class="cmp-title">{_esc(right.get('title'))}</h3>
              <ul class="cmp-list">{r_items}</ul>
            </div>
          </div>
        """
        js = f"""
          tl.fromTo("#{sid}-kicker", {{ opacity: 0, y: 14 }}, {{ opacity: 1, y: 0, duration: 0.24 }}, 0.05);
          tl.fromTo("#{sid}-head", {{ opacity: 0, y: 20 }}, {{ opacity: 1, y: 0, duration: 0.34, ease: "power3.out" }}, 0.12);
          tl.fromTo("#{sid}-left", {{ opacity: 0, x: -38, rotation: -1.5 }}, {{ opacity: 1, x: 0, rotation: 0, duration: 0.44, ease: "back.out(1.4)" }}, 0.26);
          tl.fromTo("#{sid}-vs", {{ scale: 0, rotation: -180 }}, {{ scale: 1, rotation: 0, duration: 0.42, ease: "back.out(2)" }}, 0.45);
          tl.fromTo("#{sid}-right", {{ opacity: 0, x: 38, rotation: 1.5 }}, {{ opacity: 1, x: 0, rotation: 0, duration: 0.44, ease: "back.out(1.4)" }}, 0.56);
        """
        return extra_css, body, js

    if vtype == "process_flow":
        steps = data.get("steps") or []
        extra_css = f"""
          .flow-wrap {{ display: flex; flex-direction: {'column' if portrait else 'row'}; align-items: stretch; gap: {'14px' if portrait else '16px'}; }}
          .flow-node {{
            flex: 1; background: {theme['surface']}; border: 2px solid {theme['border']};
            border-radius: 24px; padding: {'22px 26px' if portrait else '26px 24px'};
            display: flex; flex-direction: {'row' if portrait else 'column'}; align-items: {'center' if portrait else 'flex-start'}; gap: 16px;
            box-shadow: 0 16px 36px rgba(0, 0, 0, {'0.07' if is_light else '0.32'});
          }}
          .flow-tag {{
            width: 58px; height: 58px; flex-shrink: 0; border-radius: 18px;
            display: flex; align-items: center; justify-content: center;
            font-family: '{theme['monoFont']}', monospace; font-size: 22px; font-weight: 900;
          }}
          .flow-copy {{ display: flex; flex-direction: column; gap: 5px; }}
          .flow-title {{ font-size: {'28px' if portrait else '25px'}; font-weight: 900; color: {theme['text']}; }}
          .flow-detail {{ font-size: {'21px' if portrait else '19px'}; line-height: 1.32; color: {theme['muted']}; font-weight: 500; }}
          .flow-conn {{
            display: flex; align-items: center; justify-content: center;
            color: {accent}; font-family: '{theme['monoFont']}', monospace; font-size: 24px; font-weight: 900;
          }}
        """
        nodes_html = []
        nodes_js = []
        for idx, step in enumerate(steps):
            node_col = _scene_accent_cycle(theme, index + idx)
            if idx > 0:
                arrow = "↓" if portrait else "→"
                nodes_html.append(f'<div id="{sid}-arr-{idx}" class="flow-conn" data-layout-ignore>{arrow}</div>')
                nodes_js.append(f'tl.fromTo("#{sid}-arr-{idx}", {{ opacity: 0, scale: 0.5 }}, {{ opacity: 1, scale: 1, duration: 0.24, ease: "back.out(2)" }}, {round(0.26 + idx * 0.3, 2)});')
            nodes_html.append(f"""
              <div id="{sid}-node-{idx}" class="flow-node" style="border-color:{node_col}">
                <div class="flow-tag" style="background:{node_col};color:{theme['accentText']}">{_esc(step.get('tag'))}</div>
                <div class="flow-copy">
                  <div class="flow-title">{_esc(step.get('title'))}</div>
                  {f'<div class="flow-detail">{_esc(step.get("detail"))}</div>' if step.get("detail") else ''}
                </div>
              </div>
            """)
            st = round(0.24 + idx * 0.3, 2)
            nodes_js.append(
                f'tl.fromTo("#{sid}-node-{idx}", {{ opacity: 0, y: 24, scale: 0.94 }}, '
                f'{{ opacity: 1, y: 0, scale: 1, duration: 0.38, ease: "back.out(1.4)" }}, {st});'
            )
        body = f"""
          <p id="{sid}-kicker" class="kicker" style="color:{accent}">● {_esc(scene['kicker'])}</p>
          <h2 id="{sid}-head" class="headline">{_esc(scene['headline'])}</h2>
          <div class="flow-wrap">{''.join(nodes_html)}</div>
        """
        js = f"""
          tl.fromTo("#{sid}-kicker", {{ opacity: 0, y: 14 }}, {{ opacity: 1, y: 0, duration: 0.24 }}, 0.05);
          tl.fromTo("#{sid}-head", {{ opacity: 0, y: 20 }}, {{ opacity: 1, y: 0, duration: 0.34, ease: "power3.out" }}, 0.12);
          {''.join(nodes_js)}
        """
        return extra_css, body, js

    if vtype == "code_terminal":
        filename = _esc(data.get("filename") or "pipeline.ts")
        lines = data.get("lines") or []
        focus = int(data.get("highlightLine") or 0)
        extra_css = f"""
          .term {{
            background: #0B1019; border: 2px solid {accent}; border-radius: 26px; overflow: hidden;
            box-shadow: 0 24px 60px rgba(0, 0, 0, 0.36);
          }}
          .term-bar {{
            display: flex; align-items: center; gap: 10px; padding: 16px 22px;
            background: #131B29; border-bottom: 1px solid rgba(148, 163, 184, 0.2);
          }}
          .term-dot {{ width: 13px; height: 13px; border-radius: 999px; }}
          .term-file {{ margin-left: 10px; font-family: '{theme['monoFont']}', monospace; font-size: 19px; color: #94A3B8; font-weight: 700; }}
          .term-body {{ padding: {'26px 24px' if portrait else '28px 32px'}; display: flex; flex-direction: column; gap: 12px; }}
          .term-line {{
            display: flex; align-items: baseline; gap: 14px; padding: 10px 14px; border-radius: 12px;
            font-family: '{theme['monoFont']}', monospace; font-size: {'21px' if portrait else '23px'}; line-height: 1.35; color: #E2E8F0;
            overflow-wrap: anywhere;
          }}
          .term-line.is-focus {{ background: {theme['accentSoft']}; border-left: 4px solid {accent}; color: #FFFFFF; font-weight: 800; }}
          .term-num {{ color: #64748B; min-width: 24px; text-align: right; }}
          .term-cur {{ display: inline-block; width: 10px; height: 22px; background: {accent}; margin-left: 8px; vertical-align: middle; border-radius: 2px; }}
        """
        lines_html = []
        lines_js = []
        for idx, line in enumerate(lines):
            cls = "term-line is-focus" if idx == focus else "term-line"
            cur_el = f'<span id="{sid}-cur" class="term-cur"></span>' if idx == focus else ""
            lines_html.append(
                f'<div id="{sid}-ln-{idx}" class="{cls}"><span class="term-num">{idx + 1}</span><span>{_esc(line)}{cur_el}</span></div>'
            )
            st = round(0.28 + idx * 0.24, 2)
            lines_js.append(f'tl.fromTo("#{sid}-ln-{idx}", {{ opacity: 0, x: -20 }}, {{ opacity: 1, x: 0, duration: 0.26, ease: "power2.out" }}, {st});')
        body = f"""
          <p id="{sid}-kicker" class="kicker" style="color:{accent}">● {_esc(scene['kicker'])}</p>
          <h2 id="{sid}-head" class="headline">{_esc(scene['headline'])}</h2>
          <div id="{sid}-term" class="term">
            <div class="term-bar">
              <span class="term-dot" style="background:#FF5F56"></span>
              <span class="term-dot" style="background:#FFBD2E"></span>
              <span class="term-dot" style="background:#27C93F"></span>
              <span class="term-file">{filename}</span>
            </div>
            <div class="term-body">{''.join(lines_html)}</div>
          </div>
        """
        js = f"""
          tl.fromTo("#{sid}-kicker", {{ opacity: 0, y: 14 }}, {{ opacity: 1, y: 0, duration: 0.24 }}, 0.05);
          tl.fromTo("#{sid}-head", {{ opacity: 0, y: 20 }}, {{ opacity: 1, y: 0, duration: 0.34, ease: "power3.out" }}, 0.12);
          tl.fromTo("#{sid}-term", {{ opacity: 0, y: 26, scale: 0.96 }}, {{ opacity: 1, y: 0, scale: 1, duration: 0.36, ease: "back.out(1.3)" }}, 0.2);
          {''.join(lines_js)}
          if (document.getElementById("{sid}-cur")) {{
            tl.to("#{sid}-cur", {{ opacity: 0, duration: 0.42, repeat: {max(2, int(dur * 2))}, yoyo: true, ease: "steps(1)" }}, 0.5);
          }}
        """
        return extra_css, body, js

    if vtype == "timeline_steps":
        events = data.get("events") or []
        extra_css = f"""
          .tl-list {{ display: flex; flex-direction: column; gap: {'18px' if portrait else '16px'}; position: relative; padding-left: 38px; }}
          .tl-rail {{ position: absolute; left: 12px; top: 14px; bottom: 14px; width: 5px; border-radius: 999px; background: linear-gradient(180deg, {accent}, {theme['secondary']}); transform-origin: top center; }}
          .tl-item {{
            position: relative; background: {theme['surface']}; border: 2px solid {theme['border']};
            border-radius: 22px; padding: {'20px 24px' if portrait else '18px 24px'};
            display: flex; flex-direction: column; gap: 5px;
            box-shadow: 0 14px 32px rgba(0, 0, 0, {'0.07' if is_light else '0.3'});
          }}
          .tl-pin {{
            position: absolute; left: -34px; top: 28px; width: 18px; height: 18px; border-radius: 999px;
            border: 4px solid {theme['bg']};
          }}
          .tl-date {{ font-family: '{theme['monoFont']}', monospace; font-size: 18px; font-weight: 900; color: {accent}; text-transform: uppercase; }}
          .tl-title {{ font-size: {'28px' if portrait else '25px'}; font-weight: 900; color: {theme['text']}; }}
          .tl-detail {{ font-size: {'21px' if portrait else '19px'}; color: {theme['muted']}; line-height: 1.32; }}
        """
        items_html = []
        items_js = []
        for idx, ev in enumerate(events):
            ev_col = _scene_accent_cycle(theme, index + idx)
            items_html.append(f"""
              <div id="{sid}-ev-{idx}" class="tl-item">
                <span class="tl-pin" style="background:{ev_col}" data-layout-ignore></span>
                <span class="tl-date" style="color:{ev_col}">{_esc(ev.get('date'))}</span>
                <span class="tl-title">{_esc(ev.get('title'))}</span>
                {f'<span class="tl-detail">{_esc(ev.get("detail"))}</span>' if ev.get("detail") else ''}
              </div>
            """)
            st = round(0.28 + idx * 0.3, 2)
            items_js.append(f'tl.fromTo("#{sid}-ev-{idx}", {{ opacity: 0, x: 28 }}, {{ opacity: 1, x: 0, duration: 0.36, ease: "back.out(1.4)" }}, {st});')
        body = f"""
          <p id="{sid}-kicker" class="kicker" style="color:{accent}">● {_esc(scene['kicker'])}</p>
          <h2 id="{sid}-head" class="headline">{_esc(scene['headline'])}</h2>
          <div class="tl-list">
            <div id="{sid}-rail" class="tl-rail" data-layout-ignore></div>
            {''.join(items_html)}
          </div>
        """
        js = f"""
          tl.fromTo("#{sid}-kicker", {{ opacity: 0, y: 14 }}, {{ opacity: 1, y: 0, duration: 0.24 }}, 0.05);
          tl.fromTo("#{sid}-head", {{ opacity: 0, y: 20 }}, {{ opacity: 1, y: 0, duration: 0.34, ease: "power3.out" }}, 0.12);
          tl.fromTo("#{sid}-rail", {{ scaleY: 0 }}, {{ scaleY: 1, duration: 0.95, ease: "power2.out" }}, 0.22);
          {''.join(items_js)}
        """
        return extra_css, body, js

    if vtype == "quote_callout":
        quote_raw = _esc(data.get("quote") or scene.get("headline"))
        hl = _esc(data.get("highlight") or "")
        if hl and hl.lower() in quote_raw.lower():
            quote_html = re.compile(re.escape(hl), re.I).sub(
                lambda m: f'<span id="{sid}-qmark" class="q-mark">{m.group(0)}</span>', quote_raw, count=1
            )
        else:
            quote_html = quote_raw
        attr = _esc(data.get("attribution") or scene.get("subtext") or "")
        extra_css = f"""
          .q-card {{ border-left: 10px solid {accent}; padding: {'40px 36px' if portrait else '42px 48px'}; display: flex; flex-direction: column; gap: 22px; }}
          .q-text {{ font-family: '{theme['displayFont']}', serif; font-size: {'42px' if portrait else '48px'}; font-weight: 900; line-height: 1.18; }}
          .q-mark {{ display: inline-block; background: {accent}; color: {theme['accentText']}; padding: 2px 12px; border-radius: 10px; }}
          .q-attr {{ font-family: '{theme['monoFont']}', monospace; font-size: 20px; font-weight: 800; color: {theme['muted']}; text-transform: uppercase; letter-spacing: 0.08em; }}
        """
        body = f"""
          <p id="{sid}-kicker" class="kicker" style="color:{accent}">● {_esc(scene['kicker'])}</p>
          <div id="{sid}-card" class="card q-card">
            <blockquote id="{sid}-q" class="q-text">“{quote_html}”</blockquote>
            {f'<p id="{sid}-attr" class="q-attr">— {attr}</p>' if attr else ''}
          </div>
        """
        js = f"""
          tl.fromTo("#{sid}-kicker", {{ opacity: 0, y: 14 }}, {{ opacity: 1, y: 0, duration: 0.24 }}, 0.05);
          tl.fromTo("#{sid}-card", {{ opacity: 0, y: 28, scale: 0.96 }}, {{ opacity: 1, y: 0, scale: 1, duration: 0.4, ease: "back.out(1.4)" }}, 0.16);
          tl.fromTo("#{sid}-q", {{ opacity: 0, y: 16 }}, {{ opacity: 1, y: 0, duration: 0.42, ease: "power2.out" }}, 0.3);
          if (document.getElementById("{sid}-qmark")) {{
            tl.fromTo("#{sid}-qmark", {{ scale: 0.85 }}, {{ scale: 1, duration: 0.34, ease: "back.out(2)" }}, 0.55);
          }}
          if (document.getElementById("{sid}-attr")) {{
            tl.fromTo("#{sid}-attr", {{ opacity: 0 }}, {{ opacity: 1, duration: 0.32 }}, 0.65);
          }}
        """
        return extra_css, body, js

    # takeaway_close (default closing card)
    takeaway = _esc(data.get("takeaway") or scene.get("headline"))
    cta = _esc(data.get("cta") or scene.get("subtext") or "Follow for more breakdowns")
    extra_css = f"""
      .close-box {{
        width: 100%; border: 3px solid {accent}; background: {theme['surface']}; border-radius: 30px;
        padding: {'42px 36px' if portrait else '44px 48px'}; display: flex; flex-direction: column; gap: 26px;
        box-shadow: 0 24px 56px rgba(0, 0, 0, {'0.1' if is_light else '0.42'});
      }}
      .close-takeaway {{ font-family: '{theme['displayFont']}', sans-serif; font-size: {'48px' if portrait else '54px'}; font-weight: 900; line-height: 1.08; letter-spacing: -0.03em; }}
      .close-cta {{
        align-self: flex-start; padding: 15px 28px; border-radius: 999px;
        background: linear-gradient(90deg, {accent}, {theme['secondary']}); color: {theme['accentText']};
        font-family: '{theme['monoFont']}', monospace; font-size: {'22px' if portrait else '20px'}; font-weight: 900;
      }}
    """
    body = f"""
      <p id="{sid}-kicker" class="kicker" style="color:{accent}">★ {_esc(scene['kicker'] or 'THE TAKEAWAY')}</p>
      <div id="{sid}-box" class="close-box">
        <h2 id="{sid}-head" class="close-takeaway">{takeaway}</h2>
        <div id="{sid}-cta" class="close-cta">{cta} →</div>
      </div>
    """
    js = f"""
      tl.fromTo("#{sid}-kicker", {{ opacity: 0, y: 14 }}, {{ opacity: 1, y: 0, duration: 0.24 }}, 0.05);
      tl.fromTo("#{sid}-box", {{ opacity: 0, y: 28, scale: 0.94 }}, {{ opacity: 1, y: 0, scale: 1, duration: 0.44, ease: "back.out(1.5)" }}, 0.14);
      tl.fromTo("#{sid}-cta", {{ opacity: 0, scale: 0.85 }}, {{ opacity: 1, scale: 1, duration: 0.4, ease: "back.out(2)" }}, 0.48);
      tl.to("#{sid}-cta", {{ scale: 1.04, duration: 0.9, repeat: {max(1, int(dur / 0.9))}, yoyo: true, ease: "sine.inOut" }}, 0.95);
    """
    return extra_css, body, js


def _compile_scene_html(scene, index, total_scenes, theme, width, height, presenter="explainer-guy"):
    sid = scene["id"]
    accent = _accent_color(theme, scene.get("accent", "primary"))
    if scene.get("accent", "primary") == "primary":
        accent = _scene_accent_cycle(theme, index)
    dur = float(scene.get("durationSec") or 5.0)
    scene_start = float(scene.get("startSec") or 0.0)
    exit_at = max(0.7, round(dur - 0.24, 3))
    chapter_label = _esc(f"{index + 1:02d}/{total_scenes:02d} · {scene.get('chapter') or scene.get('kicker') or ''}")
    ticker_text = _esc(scene.get("ticker") or scene.get("subtext") or scene.get("headline") or "")
    mood = scene.get("mood") or "presenting"

    extra_css, body_html, body_js = _render_scene_body(scene, index, total_scenes, theme, width, height)

    # Segmented top progress pills
    seg_pills = []
    for i in range(total_scenes):
        if i < index:
            seg_pills.append(f'<div class="seg-pill"><div class="seg-pill-fill" style="background:{accent};transform:scaleX(1)"></div></div>')
        elif i == index:
            seg_pills.append(f'<div class="seg-pill"><div id="{sid}-prog" class="seg-pill-fill" style="background:{accent};transform:scaleX(0)"></div></div>')
        else:
            seg_pills.append('<div class="seg-pill"></div>')

    # Bottom CoolerWave-style animated scene dock
    dock_items = []
    for i in range(total_scenes):
        dot_c = _scene_accent_cycle(theme, i)
        active_cls = "dock-item is-active" if i == index else "dock-item"
        active_style = f' style="border-color:{dot_c}"' if i == index else ""
        dock_items.append(
            f'<div id="{sid}-dock-{i}" class="{active_cls}"{active_style}>'
            f'<span class="dock-dot" style="background:{dot_c}"></span><span>{i + 1:02d}</span></div>'
        )

    # Build Animated Presenter (Explainer Guy or Studio Orb Bot)
    presenter_html = ""
    presenter_js = ""
    if presenter == "explainer-guy":
        rig_html, rig_js = _build_explainer_guy_rig(sid, theme, accent, mood, scene.get("words") or [], scene_start, dur)
        presenter_html = f'<aside class="presenter-stage" data-layout-ignore>{rig_html}</aside>'
        presenter_js = rig_js
    elif presenter == "orb-bot":
        rig_html, rig_js = _build_orb_bot_rig(sid, theme, accent, mood, scene.get("words") or [], scene_start, dur)
        presenter_html = f'<aside class="presenter-stage" data-layout-ignore>{rig_html}</aside>'
        presenter_js = rig_js

    return f"""<template>
  <style>
    {_theme_css(theme, width, height, presenter=presenter)}
    {extra_css}
  </style>
  <div id="root" data-composition-id="{sid}" data-width="{width}" data-height="{height}">
    <div class="bg-layer" data-layout-ignore></div>
    <div id="{sid}-orb1" class="bg-orb bg-orb-1" data-layout-ignore></div>
    <div id="{sid}-orb2" class="bg-orb bg-orb-2" data-layout-ignore></div>
    <div id="{sid}-dots" class="bg-dots" data-layout-ignore></div>

    <header id="{sid}-top" class="studio-top">
      <div class="studio-top-left">
        <div class="mac-dots" data-layout-ignore>
          <span class="mac-dot" style="background:#FF5F56"></span>
          <span class="mac-dot" style="background:#FFBD2E"></span>
          <span class="mac-dot" style="background:#27C93F"></span>
        </div>
        <div class="scene-chip">
          <span id="{sid}-live" class="live-dot" style="background:{accent}"></span>
          <span>{chapter_label}</span>
        </div>
      </div>
      <div class="seg-prog" data-layout-ignore>{''.join(seg_pills)}</div>
    </header>

    <main id="{sid}-stage" class="safe-frame">
      {body_html}
    </main>

    {presenter_html}

    <footer id="{sid}-dock" class="studio-dock" data-layout-ignore>
      <div class="ticker-bar">
        <span class="ticker-tag" style="background:{accent};color:{theme['accentText']}">STEP {index + 1:02d}</span>
        <span id="{sid}-ticker" class="ticker-copy">{ticker_text}<span id="{sid}-tcur" class="ticker-cursor" style="background:{accent}"></span></span>
      </div>
      <div class="dock-pills">{''.join(dock_items)}</div>
    </footer>
  </div>
  <script>
    const tl = gsap.timeline({{ paused: true }});
    // Continuous living motion: drifting dot-matrix, orbiting auras & subtle stage push
    tl.fromTo("#{sid}-dots", {{ x: 0, y: 0 }}, {{ x: -32, y: -24, duration: {dur:.3f}, ease: "none" }}, 0);
    tl.fromTo("#{sid}-orb1", {{ x: -16, y: -10, scale: 0.96 }}, {{ x: 24, y: 18, scale: 1.06, duration: {dur:.3f}, ease: "sine.inOut" }}, 0);
    tl.fromTo("#{sid}-orb2", {{ x: 14, y: 12, scale: 1.04 }}, {{ x: -22, y: -16, scale: 0.95, duration: {dur:.3f}, ease: "sine.inOut" }}, 0);
    tl.fromTo("#{sid}-stage", {{ scale: 0.985 }}, {{ scale: 1.015, duration: {max(0.4, dur - 0.25):.3f}, ease: "none" }}, 0);
    tl.fromTo("#{sid}-prog", {{ scaleX: 0 }}, {{ scaleX: 1, duration: {max(0.2, dur - 0.1):.3f}, ease: "none" }}, 0);
    tl.to("#{sid}-live", {{ opacity: 0.35, duration: 0.65, repeat: {max(2, int(dur * 1.5))}, yoyo: true, ease: "sine.inOut" }}, 0);
    tl.to("#{sid}-tcur", {{ opacity: 0, duration: 0.45, repeat: {max(2, int(dur * 2))}, yoyo: true, ease: "steps(1)" }}, 0);
    tl.fromTo("#{sid}-dock-{index}", {{ y: 6, scale: 0.92 }}, {{ y: -3, scale: 1.04, duration: 0.34, ease: "back.out(2)" }}, 0.08);
    {body_js}
    {presenter_js}
    tl.to("#{sid}-stage", {{ opacity: 0, y: -18, scale: 0.97, duration: 0.22, ease: "power2.in" }}, {exit_at:.3f});
    window.__timelines["{sid}"] = tl;
    tl.seek(0);
  </script>
</template>
"""


def _group_caption_words(words, max_words=3):
    """Group timestamped words into snappy 2-3 word kinetic caption phrases breaking at punctuation or pauses."""
    groups = []
    buf = []
    for item in words or []:
        word = str(item.get("word") or "").strip()
        if not word:
            continue
        start = float(item.get("start") or 0.0)
        end = float(item.get("end") or start + 0.15)
        if buf and (start - buf[-1]["end"] >= 0.22 or len(buf) >= max_words):
            groups.append(buf)
            buf = []
        buf.append({"word": word, "start": start, "end": end})
        if re.search(r"[.!?।]$", word):
            groups.append(buf)
            buf = []
    if buf:
        groups.append(buf)
    return groups


def _compile_captions_html(words, total_duration, theme, width, height, style="kinetic", presenter="explainer-guy"):
    portrait = height > width
    has_host = presenter in ("explainer-guy", "orb-bot")
    max_words = 3 if portrait else 5
    groups = _group_caption_words(words, max_words=max_words)

    # In 9:16 portrait WITH Explainer Guy, place captions as a crisp speech bubble right beside the host's face!
    # Without host, center cleanly above the bottom studio dock.
    if portrait and has_host:
        band_css = "left: 320px; right: 108px; bottom: 512px; height: 162px;"
        group_justify = "flex-start"
        font_px = 38
    elif portrait:
        band_css = "left: 88px; right: 112px; bottom: 452px; height: 118px;"
        group_justify = "center"
        font_px = 42
    else:
        band_css = f"left: 120px; right: {'360px' if has_host else '120px'}; bottom: 112px; height: 96px;"
        group_justify = "center"
        font_px = 36

    is_light = theme["mode"] == "light"
    pill_bg = "#FFFFFF" if is_light else "rgba(11, 17, 32, 0.92)"
    pill_text = "#111318" if is_light else "#F8FAFC"
    active_bg = theme["accent"]
    active_text = theme["accentText"]

    groups_html = []
    tweens = []
    for g_idx, group in enumerate(groups):
        g_start = max(0.08, round(group[0]["start"], 3))
        g_end = min(round(total_duration - 0.04, 3), round(group[-1]["end"] + 0.08, 3))
        if g_end <= g_start + 0.08:
            continue
        spans = []
        for w_idx, token in enumerate(group):
            spans.append(f'<span id="cap-{g_idx}-w-{w_idx}" class="cap-w">{_esc(token["word"])}</span>')
            if style == "kinetic":
                w_st = max(g_start, round(token["start"], 3))
                w_en = min(g_end - 0.02, round(token["end"], 3))
                tweens.append(
                    f'tl.to("#cap-{g_idx}-w-{w_idx}", {{ backgroundColor: {_js_str(active_bg)}, color: {_js_str(active_text)}, scale: 1.08, duration: 0.06, ease: "back.out(2)" }}, {w_st:.3f});'
                )
                if w_en > w_st + 0.04:
                    tweens.append(
                        f'tl.to("#cap-{g_idx}-w-{w_idx}", {{ backgroundColor: "transparent", color: {_js_str(pill_text)}, scale: 1, duration: 0.08 }}, {w_en:.3f});'
                    )
        tail_html = '<span class="cap-tail" data-layout-ignore></span>' if (portrait and has_host) else ""
        groups_html.append(
            f'<div id="cap-g-{g_idx}" class="cap-group" data-layout-allow-caption-zone>'
            f'<div class="cap-pill">{tail_html}{"".join(spans)}</div></div>'
        )
        tweens.append(f'tl.set("#cap-g-{g_idx}", {{ visibility: "visible" }}, {g_start:.3f});')
        tweens.append(f'tl.fromTo("#cap-g-{g_idx}", {{ opacity: 0, y: 12, scale: 0.94 }}, {{ opacity: 1, y: 0, scale: 1, duration: 0.12, ease: "back.out(1.6)", immediateRender: false }}, {g_start:.3f});')
        fade_at = max(g_start + 0.05, round(g_end - 0.09, 3))
        tweens.append(f'tl.to("#cap-g-{g_idx}", {{ opacity: 0, y: -6, duration: 0.09, ease: "power2.in" }}, {fade_at:.3f});')
        tweens.append(f'tl.set("#cap-g-{g_idx}", {{ opacity: 0, visibility: "hidden" }}, {g_end:.3f});')

    return f"""<template>
  <style>
    * {{ margin: 0; padding: 0; box-sizing: border-box; }}
    #root {{
      position: absolute;
      inset: 0;
      width: {width}px;
      height: {height}px;
      overflow: visible;
      pointer-events: none;
      font-family: '{theme['displayFont']}', '{theme['bodyFont']}', sans-serif;
    }}
    .cap-band {{
      position: absolute;
      {band_css}
      overflow: visible;
    }}
    .cap-group {{
      position: absolute;
      left: 0;
      right: 0;
      top: 0;
      bottom: 0;
      display: flex;
      justify-content: {group_justify};
      align-items: center;
      opacity: 0;
      visibility: hidden;
    }}
    .cap-pill {{
      position: relative;
      display: inline-flex;
      justify-content: {group_justify};
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      max-width: 100%;
      padding: 16px 24px;
      border-radius: 24px;
      background: {pill_bg};
      border: 2.5px solid {theme['accent']};
      box-shadow: 0 18px 40px rgba(0, 0, 0, {'0.14' if is_light else '0.45'});
    }}
    .cap-tail {{
      position: absolute;
      left: -13px;
      top: 50%;
      width: 20px;
      height: 20px;
      margin-top: -10px;
      background: {pill_bg};
      border-left: 2.5px solid {theme['accent']};
      border-bottom: 2.5px solid {theme['accent']};
      transform: rotate(45deg);
    }}
    .cap-w {{
      display: inline-block;
      padding: 3px 10px;
      border-radius: 10px;
      font-size: {font_px}px;
      font-weight: 900;
      line-height: 1.15;
      letter-spacing: -0.02em;
      color: {pill_text};
      transform-origin: center center;
    }}
  </style>
  <div id="root" data-composition-id="captions" data-width="{width}" data-height="{height}">
    <div class="cap-band" data-layout-allow-caption-zone>
      {''.join(groups_html)}
    </div>
  </div>
  <script>
    const tl = gsap.timeline({{ paused: true }});
    {''.join(tweens)}
    window.__timelines["captions"] = tl;
    tl.seek(0);
  </script>
</template>
"""


def compile_hyperframes_project(project_dir, storyboard, timing, *, caption_style="kinetic"):
    """Write a complete, Studio-editable HyperFrames Living Motion v2 project for the timed storyboard."""
    project_dir = Path(project_dir)
    comp_dir = project_dir / "compositions"
    assets_dir = project_dir / "assets"
    comp_dir.mkdir(parents=True, exist_ok=True)
    assets_dir.mkdir(parents=True, exist_ok=True)

    fmt = FORMATS.get(storyboard["format"], FORMATS["short"])
    theme = THEMES.get(storyboard["theme"], THEMES.get("studio-cream", THEMES["editorial-dark"]))
    presenter = storyboard.get("presenter") or "explainer-guy"
    width, height, fps = int(fmt["width"]), int(fmt["height"]), int(fmt["fps"])
    total_dur = round(float(timing["totalDurationSec"]), 3)
    scenes = timing["scenes"]

    voice_dest = assets_dir / "voiceover.mp3"
    voice_src = Path(timing["audioFile"])
    if voice_src.resolve() != voice_dest.resolve():
        shutil.copy2(voice_src, voice_dest)

    scene_hosts = []
    for idx, scene in enumerate(scenes):
        sid = scene["id"]
        scene_html = _compile_scene_html(scene, idx, len(scenes), theme, width, height, presenter=presenter)
        (comp_dir / f"{sid}.html").write_text(scene_html, encoding="utf-8")
        scene_hosts.append(
            f'      <div id="{sid}" class="clip" data-composition-id="{sid}" '
            f'data-composition-src="compositions/{sid}.html" data-track-kind="graphics" '
            f'data-start="{float(scene["startSec"]):.3f}" data-duration="{float(scene["durationSec"]):.3f}" '
            f'data-track-index="0" data-width="{width}" data-height="{height}" style="z-index: 1"></div>'
        )

    captions_host = ""
    if caption_style != "off" and timing.get("words"):
        cap_html = _compile_captions_html(
            timing["words"], total_dur, theme, width, height, style=caption_style, presenter=presenter
        )
        (comp_dir / "captions.html").write_text(cap_html, encoding="utf-8")
        captions_host = (
            f'      <div id="captions" class="clip" data-composition-id="captions" '
            f'data-composition-src="compositions/captions.html" data-track-kind="captions" '
            f'data-start="0" data-duration="{total_dur:.3f}" data-track-index="1" '
            f'data-width="{width}" data-height="{height}" style="z-index: 5"></div>'
        )

    variables = json.dumps([
        {"id": "topic", "type": "string", "label": "Topic", "default": storyboard["topic"]},
        {"id": "accentColor", "type": "color", "label": "Accent color", "default": theme["accent"]},
        {"id": "presenter", "type": "string", "label": "Presenter", "default": presenter},
    ], ensure_ascii=False)

    index_html = f"""<!doctype html>
<html lang="{_esc(storyboard.get('language', 'en'))}" data-composition-variables='{_esc(variables)}'>
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width={width}, height={height}" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@700;800&family=Inter:wght@500;600;700;800;900&family=JetBrains+Mono:wght@700;800&family=Outfit:wght@700;800;900&family=Playfair+Display:wght@800;900&display=swap" rel="stylesheet" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <style>
      * {{ margin: 0; padding: 0; box-sizing: border-box; }}
      html, body {{
        margin: 0;
        width: {width}px;
        height: {height}px;
        overflow: hidden;
        background: {theme['bg']};
      }}
      #root {{
        position: relative;
        width: {width}px;
        height: {height}px;
        overflow: hidden;
        background: {theme['bg']};
      }}
    </style>
  </head>
  <body>
    <div
      id="root"
      data-composition-id="main"
      data-start="0"
      data-duration="{total_dur:.3f}"
      data-width="{width}"
      data-height="{height}"
      data-fps="{fps}"
    >
{chr(10).join(scene_hosts)}
{captions_host}
      <audio id="voiceover" class="clip" src="assets/voiceover.mp3" data-start="0" data-duration="{total_dur:.3f}" data-track-index="2" data-volume="1"></audio>
    </div>
    <script>
      const tl = gsap.timeline({{ paused: true }});
      window.__timelines["main"] = tl;
      tl.seek(0);
    </script>
  </body>
</html>
"""
    (project_dir / "index.html").write_text(index_html, encoding="utf-8")
    (project_dir / "hyperframes.json").write_text(json.dumps({
        "name": storyboard["topic"][:60],
        "width": width,
        "height": height,
        "fps": fps,
        "duration": total_dur,
    }, indent=2) + "\n", encoding="utf-8")
    (project_dir / "storyboard.json").write_text(json.dumps(storyboard, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return project_dir


def compile_thumbnail_project(thumb_dir, thumbnail_spec, theme_id, *, presenter="explainer-guy"):
    """Build a high-CTR 1280×720 creator thumbnail featuring our animated Explainer Guy character."""
    thumb_dir = Path(thumb_dir)
    thumb_dir.mkdir(parents=True, exist_ok=True)
    theme = THEMES.get(theme_id, THEMES.get("studio-cream", THEMES["editorial-dark"]))
    headline = _esc(thumbnail_spec.get("headline") or "EXPLAINED")
    subtext = _esc(thumbnail_spec.get("subtext") or "")
    badge = _esc(thumbnail_spec.get("badge") or "EXPLAINER")
    metric = _esc(thumbnail_spec.get("metric") or "")

    char_html = ""
    if presenter == "explainer-guy":
        char_html, _ = _build_explainer_guy_rig("thumb", theme, theme["accent"], "excited", [], 0.0, 2.0)
    elif presenter == "orb-bot":
        char_html, _ = _build_orb_bot_rig("thumb", theme, theme["accent"], "excited", [], 0.0, 2.0)

    html_doc = f"""<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1280, height=720" />
    <link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@800&family=Inter:wght@700;900&family=JetBrains+Mono:wght@800&display=swap" rel="stylesheet" />
    <style>
      * {{ margin: 0; padding: 0; box-sizing: border-box; }}
      html, body {{ width: 1280px; height: 720px; overflow: hidden; background: {theme['bg']}; }}
      #root {{
        position: relative; width: 1280px; height: 720px; overflow: hidden;
        background:
          radial-gradient(circle at 84% 34%, {theme['accentSoft']} 0%, transparent 50%),
          linear-gradient(145deg, {theme['bg']} 0%, {theme['bgAlt']} 100%);
        font-family: '{theme['bodyFont']}', 'Inter', sans-serif; color: {theme['text']};
        padding: 58px 70px; display: flex; flex-direction: column; justify-content: space-between;
      }}
      .dots {{
        position: absolute; inset: 0;
        background-image: radial-gradient({theme.get('dotColor', theme['grid'])} 2px, transparent 2px);
        background-size: 32px 32px;
      }}
      .top {{ position: relative; display: flex; justify-content: space-between; align-items: center; z-index: 2; }}
      .badge {{
        padding: 12px 24px; border-radius: 999px; background: {theme['accent']}; color: {theme['accentText']};
        font-family: '{theme['monoFont']}', monospace; font-size: 24px; font-weight: 900; letter-spacing: 0.12em; text-transform: uppercase;
      }}
      .metric {{
        padding: 14px 28px; border-radius: 20px; background: {theme['surface']}; border: 3px solid {theme['accent']};
        font-family: '{theme['monoFont']}', monospace; font-size: 44px; font-weight: 900; color: {theme['accent']};
      }}
      .main-row {{ position: relative; display: flex; align-items: center; justify-content: space-between; gap: 36px; z-index: 2; flex: 1; }}
      .mid {{ display: flex; flex-direction: column; gap: 20px; max-width: {'780px' if char_html else '1080px'}; }}
      .title {{
        font-family: '{theme['displayFont']}', 'Inter', sans-serif; font-size: {'98px' if char_html else '108px'}; font-weight: 900;
        line-height: 0.96; letter-spacing: -0.04em; text-transform: uppercase;
      }}
      .bar {{ width: 200px; height: 10px; border-radius: 999px; background: linear-gradient(90deg, {theme['accent']}, {theme['secondary']}); }}
      .sub {{ font-size: 32px; font-weight: 700; color: {theme['muted']}; }}
      .thumb-char {{ flex: none; display: flex; align-items: center; justify-content: center; }}
      .thumb-char .presenter-svg {{ width: 340px; height: 340px; }}
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="thumb" data-no-timeline data-start="0" data-duration="1" data-width="1280" data-height="720" data-fps="30">
      <div class="dots" data-layout-ignore></div>
      <div class="top">
        <span class="badge">⚡ {badge}</span>
        {f'<span class="metric">{metric}</span>' if metric else ''}
      </div>
      <div class="main-row">
        <div class="mid">
          <h1 class="title">{headline}</h1>
          <div class="bar"></div>
          {f'<p class="sub">{subtext}</p>' if subtext else ''}
        </div>
        {f'<div class="thumb-char">{char_html}</div>' if char_html else ''}
      </div>
    </div>
  </body>
</html>
"""
    (thumb_dir / "index.html").write_text(html_doc, encoding="utf-8")
    (thumb_dir / "hyperframes.json").write_text(json.dumps({"name": "thumbnail", "width": 1280, "height": 720, "fps": 30, "duration": 1}, indent=2) + "\n", encoding="utf-8")
    return thumb_dir


def check_project(project_dir):
    """Run `hyperframes check --json` and return parsed status + any errors/warnings."""
    code, stdout, stderr = run_hyperframes(["check", "--json"], cwd=project_dir, timeout=120)
    match = re.search(r"\{.*\}", stdout, re.S)
    parsed = {}
    if match:
        try:
            parsed = json.loads(match.group(0))
        except json.JSONDecodeError:
            parsed = {}
    return {"exitCode": code, "report": parsed, "raw": (stdout + "\n" + stderr).strip()}


def render_project(project_dir, output_mp4, *, quality="looks", fps=30):
    """Render a compiled HyperFrames project to MP4."""
    output_mp4 = Path(output_mp4).resolve()
    output_mp4.parent.mkdir(parents=True, exist_ok=True)
    quality = quality if quality in ("draft", "looks", "delivery") else "looks"
    code, output, _ = run_hyperframes(
        ["render", "--quality", quality, "--fps", str(int(fps)), "-o", str(output_mp4)],
        cwd=project_dir, timeout=900, stream_progress=True,
    )
    if code != 0 or not output_mp4.is_file() or output_mp4.stat().st_size == 0:
        tail = "\n".join(output.splitlines()[-12:])
        raise RuntimeError(f"HyperFrames render failed (exit {code}): {tail}")
    return output_mp4


def render_thumbnail(thumb_dir, output_png):
    """Render the 1280×720 thumbnail still via HyperFrames snapshot."""
    output_png = Path(output_png).resolve()
    output_png.parent.mkdir(parents=True, exist_ok=True)
    code, stdout, stderr = run_hyperframes(["snapshot", "--at", "0", "--json"], cwd=thumb_dir, timeout=90)
    if code != 0:
        return None
    snap_dir = Path(thumb_dir) / ".hyperframes" / "artifacts" / "snapshots"
    pngs = sorted(snap_dir.glob("**/*.png"), key=lambda p: p.stat().st_mtime, reverse=True) if snap_dir.is_dir() else []
    if not pngs:
        return None
    shutil.copy2(pngs[0], output_png)
    return output_png
