"""HyperFrames Full-Bleed Motion Graphics Engine v3 for 2PixelHack AI Explainer Studio.

Replaces generic card-on-dots slides with 6 genuinely distinct, full-bleed YouTube production styles:
1. `stick-figure`  — Full-body animated `<canvas>` Stick-Figure host (grounded feet, contact shadow,
                     bean torso, 2-segment IK arms pointing at live hand-drawn props/charts/screens,
                     shaded cartoon head, blinking eyes, Whisper word-synced lip-sync, whip cuts,
                     thick-outlined 1-2 word viral captions).
2. `vox-collage`   — Warm archival paper desk (#F1E6D0), SVG fractal grain + halftone print, torn-paper
                     cutout strips, animated yellow marker highlighter sweeps (#F2C230), red yarn dashed
                     SVG connectors (#B8312A) with push-pins, stepped stop-motion & Playfair Display serif.
3. `kurzgesagt`    — Deep twilight cosmic gradients, twinkling stars & 4-point sparkles, one-side-lit
                     flat-vector orbs with night crescents & glow halos, elastic `back.out(1.6)` motion,
                     and floating leader-line pill tags.
4. `dan-koe`       — Stark obsidian & ivory hairline `<canvas>` geometry: single luminous dot growing
                     into a recursive binary branching tree with glowing tips & drifting sparks, hairline
                     concentric rings & graphs, quiet lowercase editorial typography, blur-swap transitions.
5. `fireship-tech` — Deep carbon kinetic typography slams, frameless edge-lit syntax-highlighted code
                     diffs, glowing neon curves with blazing comet tracers, `data-motion-blur="on"`.
6. `3d-breakdown`  — True CSS 3D isometric exploded slabs (`rotateX(52deg) rotateZ(-36deg)`) physically
                     separating in Z-depth with glowing rims and animated horizontal numbered leader pins.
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
STYLES = {item["id"]: item for item in PRESETS.get("styles", [])}
HYPERFRAMES_PIN = "0.10.70"

LEGACY_STYLE_MAP = {
    "studio-cream": "stick-figure",
    "paper-editorial": "vox-collage",
    "editorial-dark": "fireship-tech",
    "terminal-tech": "fireship-tech",
    "finance-ledger": "vox-collage",
}

MOTION_BLUR_STYLES = {"editorial-reel", "zach-3d", "stick-figure", "cinematic-board", "fireship-tech", "3d-breakdown"}


def _bar_layout(bars):
    """Position every HTML bar relative to the same zero on a signed scale."""
    values = [float(b["value"]) for b in bars]
    low, high = min([0, *values]), max([0, *values])
    span = high - low or 1
    for bar, value in zip(bars, values):
        left = (min(0, value) - low) / span * 100
        width = abs(value) / span * 100
        yield bar, round(left, 5), round(width, 5)


def _esc(value):
    return html.escape(str(value or ""), quote=True)


def _js(value):
    return json.dumps(value, ensure_ascii=False).replace("</", "<\\/")


def resolve_style_id(style_or_theme):
    raw = str(style_or_theme or "").strip().lower()
    if raw in STYLES:
        return raw
    if raw in LEGACY_STYLE_MAP:
        return LEGACY_STYLE_MAP[raw]
    return "stick-figure"


def _find_node():
    extra = ["/opt/homebrew/bin", "/usr/local/bin", str(Path.home() / ".volta/bin"), str(Path.home() / ".nvm/current/bin")]
    path_env = os.pathsep.join(dict.fromkeys([*os.get_exec_path(), *extra]))
    return shutil.which("node", path=path_env)


def _find_npx():
    extra = ["/opt/homebrew/bin", "/usr/local/bin", str(Path.home() / ".volta/bin")]
    path_env = os.pathsep.join(dict.fromkeys([*os.get_exec_path(), *extra]))
    return shutil.which("npx", path=path_env)


def resolve_hyperframes_cmd():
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


def _chunk_captions(words, scene_start, style_id, caption_style):
    """Group Whisper millisecond words into tight punchy caption cues matched to the style."""
    if caption_style == "off" or not words:
        return []
    per_chunk = 2 if (caption_style == "kinetic" and style_id in ("stick-figure", "fireship-tech", "zach-3d")) else (
        5 if style_id == "editorial-reel" else (4 if style_id == "dan-koe" else 3)
    )
    chunks = []
    idx = 0
    while idx < len(words):
        group = words[idx:idx + per_chunk]
        start = max(0.0, round(float(group[0]["start"]) - scene_start, 3))
        end = max(start + 0.14, round(float(group[-1]["end"]) - scene_start, 3))
        chunks.append({
            "start": start,
            "end": end,
            "words": [
                {
                    "text": str(w.get("word") or ""),
                    "start": max(0.0, round(float(w["start"]) - scene_start, 3)),
                    "end": max(0.05, round(float(w["end"]) - scene_start, 3)),
                }
                for w in group
            ],
        })
        idx += per_chunk
    return chunks


def _caption_dom_and_js(sid, style_id, caption_style, words, scene_start, dur, theme, is_short):
    """Build style-native word-synced captions inside YouTube Shorts & 16:9 safe zones (no clunky boxes)."""
    chunks = _chunk_captions(words, scene_start, style_id, caption_style)
    if not chunks:
        return "", ""

    cap_html = f'<div id="{sid}-cap-layer" class="cap-layer cap-{style_id}" data-layout-ignore></div>'
    chunks_js = _js(chunks)
    if style_id == "editorial-reel":
        accent_hi = "#FFFFFF"
        base_col = "rgba(255,255,255,0.88)"
    elif style_id == "zach-3d":
        accent_hi = "#FFE047"
        base_col = "#FFFFFF"
    elif style_id == "stick-figure":
        accent_hi = "#FFE047"
        base_col = "#FFFFFF"
    elif style_id == "cinematic-board":
        accent_hi = "#E5C21B"
        base_col = "#F5EFE4"
    elif style_id == "vox-collage":
        accent_hi = "#F2C230"
        base_col = "#14213D"
    elif style_id == "dan-koe":
        accent_hi = "#FFFFFF"
        base_col = "rgba(245,243,238,0.68)"
    elif style_id == "fireship-tech":
        accent_hi = "#38BDF8"
        base_col = "#FFFFFF"
    elif style_id == "kurzgesagt":
        accent_hi = "#FBBF24"
        base_col = "#FFFFFF"
    else:
        accent_hi = "#A78BFA"
        base_col = "#F8FAFC"

    js = f"""
  const capLayer = root.querySelector('#{sid}-cap-layer');
  const capChunks = {chunks_js};
  if (capLayer && capChunks.length) {{
    capChunks.forEach((chunk, ci) => {{
      const line = document.createElement('div');
      line.className = 'cap-line';
      const spans = chunk.words.map((w) => {{
        const sp = document.createElement('span');
        sp.className = 'cap-word';
        sp.textContent = {("w.text.toLowerCase()" if style_id == "dan-koe" else "w.text")};
        line.appendChild(sp);
        return {{ el: sp, w }};
      }});
      capLayer.appendChild(line);
      gsap.set(line, {{ opacity: 0, y: 12, scale: 0.94 }});
      const nextStart = ci + 1 < capChunks.length ? capChunks[ci + 1].start : {dur:.3f} - 0.04;
      const showAt = Math.max(0, chunk.start);
      const maxEnd = Math.max(showAt + 0.12, nextStart - 0.05);
      const hideAt = Math.min(maxEnd, Math.max(chunk.end + 0.02, showAt + 0.16));
      tl.to(line, {{ opacity: 1, y: 0, scale: 1, duration: 0.09, ease: 'back.out(1.6)' }}, showAt);
      spans.forEach((item) => {{
        const wt = Math.max(showAt, item.w.start);
        tl.to(item.el, {{ color: {_js(accent_hi)}, scale: {("1.04" if style_id == "dan-koe" else "1.08")}, duration: 0.06, ease: 'power2.out' }}, wt);
        if (item.w.end < hideAt - 0.03) {{
          tl.to(item.el, {{ color: {_js(base_col)}, scale: 1, duration: 0.06, ease: 'power1.out' }}, item.w.end);
        }}
      }});
      if (ci < capChunks.length - 1 || hideAt < {dur:.3f} - 0.12) {{
        tl.to(line, {{ opacity: 0, y: -8, scale: 0.96, duration: 0.045, ease: 'power2.in' }}, hideAt);
      }}
    }});
  }}
"""
    return cap_html, js


# ──────────────────────────────────────────────────────────────────────────────
# STYLE 1: STICK-FIGURE EXPLAINER (Full-Body Animated Canvas Host + Hand-Drawn Props)
# ──────────────────────────────────────────────────────────────────────────────

def _build_stick_figure_scene(sid, scene, index, total, theme, fmt_spec, caption_style, presenter):
    w, h = fmt_spec["width"], fmt_spec["height"]
    is_short = h > w
    dur = max(1.5, float(scene.get("durationSec") or 4.5))
    scene_start = float(scene.get("startSec") or 0.0)
    vtype = scene.get("visualType") or "hook_hero"
    accent = _accent_color(theme, scene.get("accent"))
    mood = scene.get("mood") or "presenting"
    kicker = _esc(scene.get("kicker") or f"PART {index + 1}")
    headline = _esc(scene.get("headline") or "")
    subtext = _esc(scene.get("subtext") or "")
    words = scene.get("words") or []
    rel_words = [
        {
            "s": max(0.0, round(float(ww["start"]) - scene_start, 3)),
            "e": max(0.05, round(float(ww["end"]) - scene_start, 3)),
        }
        for ww in words
    ]

    cap_html, cap_js = _caption_dom_and_js(sid, "stick-figure", caption_style, words, scene_start, dur, theme, is_short)
    payload = _js({
        "w": w, "h": h, "isShort": is_short, "dur": dur, "index": index, "total": total,
        "vtype": vtype, "mood": mood, "presenter": presenter, "accent": accent,
        "secondary": theme["secondary"], "tertiary": theme["tertiary"],
        "good": theme["good"], "bad": theme["bad"],
        "headline": scene.get("headline") or "", "subtext": scene.get("subtext") or "",
        "data": scene.get("data") or {}, "words": rel_words,
    })

    # Header sits cleanly in top safe zone; canvas draws illustrated world + full-body stickman + hand-drawn stage prop
    return f"""<template>
<div id="root" data-composition-id="{sid}" data-width="{w}" data-height="{h}">
  <canvas id="{sid}-canvas" class="sf-canvas" width="{w}" height="{h}" data-layout-ignore></canvas>
  <div id="{sid}-hdr" class="sf-header">
    <div class="sf-kicker">
      <span class="sf-kicker-dot" style="background:{accent};"></span>
      <span>{kicker}</span>
      <span class="sf-step">{index + 1:02d}/{total:02d}</span>
    </div>
    <h1 class="sf-title">{headline}</h1>
    {f'<p class="sf-sub">{subtext}</p>' if subtext else ''}
  </div>
  {cap_html}
</div>
<style>
  #root {{
    position: relative; width: {w}px; height: {h}px; overflow: hidden;
    background: #F7F3E9; color: #18181B;
    font-family: 'Inter', -apple-system, sans-serif;
  }}
  .sf-canvas {{ position: absolute; inset: 0; width: {w}px; height: {h}px; display: block; }}
  .sf-header {{
    position: absolute;
    top: {230 if is_short else 54}px;
    left: {68 if is_short else 84}px;
    right: {165 if is_short else 84}px;
    z-index: 4; display: flex; flex-direction: column; gap: {12 if is_short else 10}px;
  }}
  .sf-kicker {{
    display: inline-flex; align-items: center; gap: 10px; align-self: flex-start;
    padding: 8px 18px; border-radius: 999px;
    background: #FFFFFF; border: 3px solid #18181B; box-shadow: 4px 4px 0 #18181B;
    font-family: 'JetBrains Mono', monospace; font-size: {20 if is_short else 18}px;
    font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: #18181B;
  }}
  .sf-kicker-dot {{ width: 12px; height: 12px; border-radius: 50%; border: 2px solid #18181B; }}
  .sf-step {{ opacity: 0.55; margin-left: 4px; }}
  .sf-title {{
    margin: 0; font-family: 'Bricolage Grotesque', 'Inter', sans-serif;
    font-size: {68 if is_short else 62}px; font-weight: 900; line-height: 1.02;
    letter-spacing: -0.03em; color: #18181B;
    text-shadow: 0 3px 0 rgba(255,255,255,0.9);
  }}
  .sf-sub {{
    margin: 0; font-size: {28 if is_short else 25}px; font-weight: 700; line-height: 1.3;
    color: #3F3F46; max-width: {880 if is_short else 1180}px;
  }}
  .cap-layer.cap-stick-figure {{
    position: absolute; left: {64 if is_short else 160}px; right: {165 if is_short else 160}px;
    bottom: {530 if is_short else 52}px; height: 130px; z-index: 8;
    display: flex; align-items: center; justify-content: center; pointer-events: none;
  }}
  .cap-stick-figure .cap-line {{
    position: absolute; display: flex; gap: 26px; align-items: center; justify-content: center;
    flex-wrap: nowrap; white-space: nowrap;
  }}
  .cap-stick-figure .cap-word {{
    display: inline-block; font-family: 'Bricolage Grotesque', 'Inter', sans-serif;
    font-size: {68 if is_short else 56}px; font-weight: 900; text-transform: uppercase;
    letter-spacing: -0.02em; color: #FFFFFF;
    -webkit-text-stroke: 4px #18181B; paint-order: stroke fill;
    text-shadow: 0 7px 0 #18181B, 0 12px 24px rgba(0,0,0,0.28);
  }}
</style>
<script>
(() => {{
  const root = document.getElementById('root');
  const canvas = document.getElementById('{sid}-canvas');
  const ctx = canvas.getContext('2d');
  const P = {payload};
  const INK = '#18181B', HEAD = '#F8F4EC', HEAD_SH = '#DDD4C5';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * clamp(t, 0, 1);
  const easeOut = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
  const easeBack = (t) => {{
    const x = clamp(t, 0, 1);
    const c1 = 1.70158, c3 = c1 + 1;
    return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
  }};

  function circle(x, y, r) {{ ctx.beginPath(); ctx.arc(x, y, Math.max(0.0001, r), 0, Math.PI * 2); }}
  function ellipse(x, y, rx, ry, rot = 0) {{ ctx.beginPath(); ctx.ellipse(x, y, Math.max(0.0001, rx), Math.max(0.0001, ry), rot, 0, Math.PI * 2); }}
  function rrect(x, y, w, h, r) {{ ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }}
  function fillStroke(fill, lw) {{
    if (fill) {{ ctx.fillStyle = fill; ctx.fill(); }}
    if (lw) {{ ctx.lineWidth = lw; ctx.strokeStyle = INK; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke(); }}
  }}
  function limbPts(ox, oy, side, a1, a2, l1, l2) {{
    const ex = ox + side * Math.sin(a1) * l1, ey = oy + Math.cos(a1) * l1;
    const b = a1 + a2;
    return [[ox, oy], [ex, ey], [ex + side * Math.sin(b) * l2, ey + Math.cos(b) * l2], b];
  }}
  function ik(side, sx, sy, tx, ty, l1, l2, bend = 1) {{
    let vx = tx - sx, vy = ty - sy, d = Math.hypot(vx, vy);
    const md = (l1 + l2) * 0.998;
    if (d > md) d = md;
    d = Math.max(d, Math.abs(l1 - l2) + 1e-4);
    const at = Math.atan2(side * vx, vy);
    const al = Math.acos(clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
    const be = Math.acos(clamp((l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2), -1, 1));
    return [at + bend * al, -bend * (Math.PI - be)];
  }}
  function wrapLines(text, maxW, font) {{
    ctx.font = font;
    const words = String(text || '').split(/\\s+/).filter(Boolean);
    const lines = [];
    let cur = '';
    for (const wd of words) {{
      const nxt = cur ? cur + ' ' + wd : wd;
      if (ctx.measureText(nxt).width > maxW && cur) {{ lines.push(cur); cur = wd; }}
      else cur = nxt;
    }}
    if (cur) lines.push(cur);
    return lines;
  }}

  function isSpeaking(t) {{
    for (let i = 0; i < P.words.length; i++) {{
      if (t >= P.words[i].s && t <= P.words[i].e) return true;
    }}
    return false;
  }}

  function drawStickMan(x, y, s, t, opts) {{
    const flip = opts.flip || 1;
    const speaking = isSpeaking(t);
    const bob = Math.sin(t * 4.4) * 0.012 + (speaking ? Math.abs(Math.sin(t * 14)) * -0.008 : 0);
    const blinkPhase = (t + 0.9 + P.index * 0.7) % 3.4;
    const blink = (blinkPhase > 3.24) ? Math.sin(((blinkPhase - 3.24) / 0.16) * Math.PI) : 0;
    const lw = 0.019, limbW = 0.032;

    ctx.save();
    ctx.translate(x, y);
    // Ground contact shadow
    ctx.save();
    ctx.scale(s, s);
    ellipse(0, 0.01, 0.22, 0.042);
    ctx.fillStyle = 'rgba(24,24,27,0.18)';
    ctx.fill();
    ctx.restore();

    const squash = 1 + (opts.squash || 0);
    ctx.scale(s * flip / Math.sqrt(squash), s * squash);
    ctx.rotate(opts.lean || 0);
    ctx.translate(0, bob);

    const hipY = -0.31, shY = -0.55;
    const walk = opts.walk || 0;
    const legs = {{
      L: [0.14 + Math.sin(walk) * 0.26, -0.05],
      R: [0.14 - Math.sin(walk) * 0.26, -0.05],
    }};
    for (const [k, side] of [['L', -1], ['R', 1]]) {{
      const [a1, a2] = legs[k];
      const p = limbPts(side * 0.055, hipY, side, a1, a2, 0.16, 0.16);
      ctx.beginPath(); ctx.moveTo(...p[0]); ctx.lineTo(...p[1]); ctx.lineTo(...p[2]);
      ctx.lineWidth = limbW; ctx.strokeStyle = INK; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
      ellipse(p[2][0] + side * 0.025, p[2][1] + 0.005, 0.046, 0.023);
      ctx.fillStyle = INK; ctx.fill();
    }}

    // Rounded cartoon bean torso with bold comic shirt color + collar
    const tw = 0.255, tTop = -0.635, tBot = -0.275;
    const shirt = opts.shirt || P.accent;
    rrect(-tw / 2, tTop, tw, tBot - tTop, [0.105, 0.105, 0.12, 0.12]);
    ctx.fillStyle = shirt; ctx.fill();
    ctx.save();
    rrect(-tw / 2, tTop, tw, tBot - tTop, [0.105, 0.105, 0.12, 0.12]);
    ctx.clip();
    // Side comic highlight & shadow
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(-tw / 2, tTop, tw * 0.28, tBot - tTop);
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    ctx.fillRect(tw * 0.22, tTop, tw * 0.35, tBot - tTop);
    // Clean belt
    ctx.fillStyle = '#27272A';
    ctx.fillRect(-tw, -0.345, tw * 2, 0.036);
    ctx.fillStyle = '#F2B52A';
    ctx.fillRect(-0.024, -0.348, 0.048, 0.042);
    ctx.restore();
    rrect(-tw / 2, tTop, tw, tBot - tTop, [0.105, 0.105, 0.12, 0.12]);
    fillStroke(null, lw);

    // Articulated 2-segment arms (IK target points directly at stage prop!)
    const arms = opts.arms || {{ L: [0.32, -0.14], R: {{ ik: [0.34, -0.84], bend: -1 }} }};
    for (const [k, side] of [['L', -1], ['R', 1]]) {{
      let a1, a2;
      if (arms[k] && arms[k].ik) {{
        [a1, a2] = ik(side, side * 0.105, shY, arms[k].ik[0], arms[k].ik[1], 0.155, 0.145, arms[k].bend || 1);
      }} else {{
        [a1, a2] = arms[k] || [0.3, -0.1];
      }}
      const p = limbPts(side * 0.105, shY, side, a1, a2, 0.155, 0.145);
      ctx.beginPath(); ctx.moveTo(...p[0]); ctx.lineTo(...p[1]); ctx.lineTo(...p[2]);
      ctx.lineWidth = limbW; ctx.strokeStyle = INK; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
      circle(p[2][0], p[2][1], 0.032);
      ctx.fillStyle = HEAD; ctx.fill();
      fillStroke(null, 0.015);
    }}

    // Expressive shaded white cartoon head
    const hr = 0.195, hx = 0, hy = -0.78;
    ctx.save();
    ctx.translate(hx, hy);
    ctx.rotate((opts.headTilt || 0) + Math.sin(t * 2.4) * 0.035);
    ctx.translate(-hx, -hy);
    circle(hx, hy, hr); ctx.fillStyle = HEAD; ctx.fill();
    ctx.save();
    circle(hx, hy, hr); ctx.clip();
    ctx.beginPath();
    ctx.arc(hx, hy, hr + 0.01, 0, Math.PI * 2);
    ctx.arc(hx - 0.045, hy - 0.04, hr * 1.0, 0, Math.PI * 2, true);
    ctx.fillStyle = HEAD_SH; ctx.fill();
    ctx.restore();
    circle(hx, hy, hr); fillStroke(null, lw);

    // Eyes with gaze tracking + blinks
    const ex = 0.072, ey = hy - 0.008, er = (P.mood === 'mindblown' || P.mood === 'excited') ? 0.05 : 0.044;
    const lookX = opts.lookX != null ? opts.lookX : 0.45;
    const lookY = opts.lookY != null ? opts.lookY : -0.25;
    for (const side of [-1, 1]) {{
      const cx = hx + side * ex;
      ctx.save();
      ellipse(cx, ey, er, er * (1 - blink * 0.9));
      ctx.fillStyle = '#FFFFFF'; ctx.fill();
      ctx.lineWidth = 0.014; ctx.strokeStyle = INK; ctx.stroke();
      ellipse(cx, ey, er, er * (1 - blink * 0.9));
      ctx.clip();
      const pr = er * 0.46;
      circle(cx + lookX * er * 0.42, ey + lookY * er * 0.42, pr);
      ctx.fillStyle = INK; ctx.fill();
      circle(cx + lookX * er * 0.42 - pr * 0.35, ey + lookY * er * 0.42 - pr * 0.35, pr * 0.32);
      ctx.fillStyle = '#FFFFFF'; ctx.fill();
      ctx.restore();
    }}

    // Mood eyebrows
    const browY = ey - 0.072 - (P.mood === 'mindblown' ? 0.026 : P.mood === 'excited' ? 0.018 : 0);
    for (const side of [-1, 1]) {{
      const cx = hx + side * ex;
      const tilt = P.mood === 'thinking' ? (side < 0 ? 0.25 : -0.3) : (P.mood === 'curious' ? side * -0.18 : side * -0.1);
      ctx.save(); ctx.translate(cx, browY); ctx.rotate(tilt);
      ctx.beginPath(); ctx.moveTo(-0.032, 0.006); ctx.quadraticCurveTo(0, -0.012, 0.032, 0.006);
      ctx.lineWidth = 0.016; ctx.strokeStyle = INK; ctx.lineCap = 'round'; ctx.stroke();
      ctx.restore();
    }}

    // Whisper-synced animated mouth!
    const mx = hx + 0.012, my = hy + 0.088;
    ctx.lineWidth = 0.015; ctx.strokeStyle = INK; ctx.lineCap = 'round';
    if (speaking) {{
      const open = 0.018 + Math.abs(Math.sin(t * 21.0)) * 0.028;
      const mw = 0.044 + Math.abs(Math.cos(t * 15.0)) * 0.014;
      ellipse(mx, my + 0.006, mw, open);
      ctx.fillStyle = '#7A2630'; ctx.fill();
      ctx.stroke();
      // Tongue hint
      ellipse(mx, my + 0.006 + open * 0.45, mw * 0.55, open * 0.38);
      ctx.fillStyle = '#E8707A'; ctx.fill();
    }} else if (P.mood === 'mindblown') {{
      ellipse(mx, my + 0.008, 0.024, 0.032);
      fillStroke('#5A1E24', 0.014);
    }} else if (P.mood === 'thinking') {{
      ctx.beginPath(); ctx.moveTo(mx - 0.032, my + 0.006); ctx.quadraticCurveTo(mx + 0.005, my - 0.006, mx + 0.038, my + 0.004); ctx.stroke();
    }} else {{
      ctx.beginPath(); ctx.arc(mx, my - 0.038, 0.046, 0.45, Math.PI - 0.45); ctx.stroke();
    }}
    ctx.restore();

    // Comic exclamation / idea spark beside head
    if (P.mood === 'mindblown' || P.mood === 'excited' || P.mood === 'curious') {{
      const pulse = 1 + Math.sin(t * 7) * 0.08;
      ctx.save(); ctx.translate(0.24, -0.96); ctx.scale(pulse, pulse);
      if (P.mood === 'curious') {{
        ctx.font = '900 0.14px "Bricolage Grotesque", sans-serif';
        ctx.fillStyle = P.accent; ctx.textAlign = 'center';
        ctx.fillText('?', 0, 0.05);
      }} else {{
        ctx.fillStyle = '#F2B52A'; ctx.strokeStyle = INK; ctx.lineWidth = 0.014;
        ctx.beginPath();
        ctx.moveTo(0, -0.09); ctx.lineTo(0.026, -0.026); ctx.lineTo(0.09, 0);
        ctx.lineTo(0.026, 0.026); ctx.lineTo(0, 0.09); ctx.lineTo(-0.026, 0.026);
        ctx.lineTo(-0.09, 0); ctx.lineTo(-0.026, -0.026); ctx.closePath();
        ctx.fill(); ctx.stroke();
      }}
      ctx.restore();
    }}
    ctx.restore();
  }}

  function drawWorld(t) {{
    // Warm sunlit cream backdrop with soft radial glow + comic horizon floor (NO boxes!)
    const g = ctx.createLinearGradient(0, 0, 0, P.h);
    g.addColorStop(0, '#FCF8EE');
    g.addColorStop(0.68, '#F5ECD8');
    g.addColorStop(1, '#E9DDC2');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, P.w, P.h);

    // Subtle sunlit studio aura behind stage
    const rad = ctx.createRadialGradient(P.w * 0.56, P.h * 0.46, 40, P.w * 0.56, P.h * 0.46, P.w * 0.65);
    rad.addColorStop(0, 'rgba(242, 181, 42, 0.14)');
    rad.addColorStop(1, 'rgba(242, 181, 42, 0)');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, P.w, P.h);

    // Soft hand-drawn notebook grid lines at low opacity
    ctx.strokeStyle = 'rgba(24, 24, 27, 0.055)';
    ctx.lineWidth = 2;
    const step = 64;
    const drift = (t * 10) % step;
    for (let x = -step + drift; x < P.w + step; x += step) {{
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, P.h); ctx.stroke();
    }}
    for (let y = 0; y < P.h; y += step) {{
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(P.w, y); ctx.stroke();
    }}

    // Illustrated floor plane so the Stick-Figure is physically grounded!
    const floorY = P.isShort ? 1356 : 870;
    ctx.fillStyle = '#E5D8BC';
    ctx.fillRect(0, floorY, P.w, P.h - floorY);
    ctx.beginPath();
    ctx.moveTo(0, floorY);
    ctx.lineTo(P.w, floorY);
    ctx.lineWidth = 5;
    ctx.strokeStyle = INK;
    ctx.stroke();
  }}

  function drawStageProp(t) {{
    const d = P.data || {{}};
    const floorY = P.isShort ? 1356 : 870;
    const hasChar = P.presenter !== 'none';
    // Prop bounding box cleanly positioned beside or above Stick-Figure
    const px = P.isShort ? 74 : (hasChar ? 520 : 120);
    const pw = P.isShort ? 856 : (hasChar ? 1260 : 1680);
    const py = P.isShort ? 470 : 250;
    const ph = P.isShort ? 530 : 540;
    const p1 = easeBack(t / 0.55);

    ctx.save();
    if (P.vtype === 'hook_hero') {{
      // Giant comic impact burst + hero metric stamp floating dynamically above Stick-Figure
      const cx = px + pw * 0.52, cy = py + ph * 0.46;
      const sc = easeBack((t - 0.08) / 0.5);
      ctx.save(); ctx.translate(cx, cy); ctx.scale(sc, sc);
      ctx.rotate(Math.sin(t * 2.2) * 0.03);
      // 16-point comic sunburst
      ctx.beginPath();
      const spikes = 16;
      for (let i = 0; i < spikes * 2; i++) {{
        const ang = (i * Math.PI) / spikes + t * 0.14;
        const rad = (i % 2 === 0) ? (P.isShort ? 265 : 235) : (P.isShort ? 205 : 180);
        const xx = Math.cos(ang) * rad, yy = Math.sin(ang) * rad * 0.72;
        i === 0 ? ctx.moveTo(xx, yy) : ctx.lineTo(xx, yy);
      }}
      ctx.closePath();
      ctx.fillStyle = '#FFE047'; ctx.fill();
      ctx.lineWidth = 6; ctx.strokeStyle = INK; ctx.stroke();

      const heroTxt = d.metric || d.highlight || d.badge || 'WATCH THIS';
      ctx.fillStyle = INK;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `900 ${{heroTxt.length > 9 ? 54 : 84}}px "Bricolage Grotesque", sans-serif`;
      ctx.fillText(heroTxt.toUpperCase(), 0, -10);
      if (d.highlight && d.highlight !== heroTxt) {{
        rrect(-190, 48, 380, 54, 14);
        fillStroke(P.accent, 4);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '800 26px "JetBrains Mono", monospace';
        ctx.fillText(String(d.highlight).toUpperCase().slice(0, 22), 0, 76);
      }}
      ctx.restore();
    }} else if (P.vtype === 'stat_counter') {{
      // Giant animated ink odometer / comic speed-lines stat
      const cx = px + pw * 0.52, cy = py + ph * 0.46;
      const valStr = String(d.value || '10×');
      const m = valStr.match(/^([^0-9-]*)(-?\\d+(?:\\.\\d+)?)(.*)$/);
      let shown = valStr;
      if (m) {{
        const target = parseFloat(m[2]);
        const cur = target * easeOut(t / 1.05);
        const dec = m[2].includes('.') ? 1 : 0;
        shown = `${{m[1]}}${{dec ? cur.toFixed(1) : Math.round(cur)}}${{m[3]}}`;
      }}
      // Radial comic speed lines
      ctx.save(); ctx.translate(cx, cy);
      for (let i = 0; i < 18; i++) {{
        const a = (i / 18) * Math.PI * 2 + t * 0.08;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 190, Math.sin(a) * 135);
        ctx.lineTo(Math.cos(a) * 285, Math.sin(a) * 205);
        ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(24,24,27,0.16)'; ctx.stroke();
      }}
      // Giant outlined number with drop shadow
      ctx.font = '900 156px "Bricolage Grotesque", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = INK; ctx.fillText(shown, 8, -14);
      ctx.fillStyle = P.accent; ctx.fillText(shown, 0, -22);
      ctx.lineWidth = 5; ctx.strokeStyle = INK; ctx.strokeText(shown, 0, -22);
      if (d.unit || d.label) {{
        ctx.fillStyle = INK;
        ctx.font = '800 34px "Inter", sans-serif';
        ctx.fillText(String(d.unit || d.label).slice(0, 34), 0, 82);
      }}
      if (d.delta) {{
        const ds = easeBack((t - 0.55) / 0.4);
        ctx.scale(ds, ds);
        rrect(-135, 114, 270, 56, 28);
        fillStroke(d.deltaTone === 'bad' ? P.bad : P.good, 4);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '900 28px "JetBrains Mono", monospace';
        ctx.fillText(String(d.delta), 0, 143);
      }}
      ctx.restore();
    }} else if (P.vtype === 'bar_chart') {{
      const bars = Array.isArray(d.bars) && d.bars.length ? d.bars.slice(0, 4) : [
        {{ label: 'Old', value: 25, display: '25%' }}, {{ label: 'New', value: 92, display: '92%', highlight: true }}
      ];
      const maxV = Math.max(...bars.map(b => Number(b.value) || 1), 1);
      const baseY = py + ph - 52;
      const chartH = ph - 120;
      const colW = pw / bars.length;
      // Baseline axis
      ctx.beginPath(); ctx.moveTo(px, baseY); ctx.lineTo(px + pw, baseY);
      ctx.lineWidth = 5; ctx.strokeStyle = INK; ctx.stroke();
      bars.forEach((b, i) => {{
        const prog = easeBack((t - i * 0.14) / 0.65);
        const bh = Math.max(24, (Number(b.value) / maxV) * chartH * clamp(prog, 0, 1.05));
        const bw = Math.min(130, colW * 0.56);
        const bx = px + i * colW + (colW - bw) / 2;
        const by = baseY - bh;
        // Comic shadow
        rrect(bx + 8, by + 8, bw, bh, [14, 14, 4, 4]);
        ctx.fillStyle = 'rgba(24,24,27,0.16)'; ctx.fill();
        rrect(bx, by, bw, bh, [14, 14, 4, 4]);
        fillStroke(b.highlight ? P.accent : P.secondary, 5);
        // Display value above bar
        ctx.fillStyle = INK; ctx.textAlign = 'center';
        ctx.font = '900 32px "JetBrains Mono", monospace';
        ctx.fillText(String(b.display || b.value), bx + bw / 2, by - 16);
        ctx.font = '800 24px "Inter", sans-serif';
        ctx.fillText(String(b.label || '').slice(0, 14), bx + bw / 2, baseY + 34);
      }});
    }} else if (P.vtype === 'line_chart') {{
      const pts = Array.isArray(d.points) && d.points.length >= 2 ? d.points.slice(0, 6) : [
        {{ label: 'T1', value: 10 }}, {{ label: 'T2', value: 35 }}, {{ label: 'T3', value: 90 }}
      ];
      const vals = pts.map(p => Number(p.value) || 0);
      const minV = Math.min(...vals), maxV = Math.max(...vals, minV + 1);
      const x0 = px + 44, x1 = px + pw - 44, y0 = py + 70, y1 = py + ph - 74;
      const coords = pts.map((pt, i) => ({{
        x: x0 + (i / Math.max(1, pts.length - 1)) * (x1 - x0),
        y: y1 - ((vals[i] - minV) / (maxV - minV)) * (y1 - y0),
        label: pt.label, display: pt.display || String(pt.value),
      }}));
      // Sketchy axes
      ctx.beginPath(); ctx.moveTo(x0, y0 - 20); ctx.lineTo(x0, y1); ctx.lineTo(x1 + 20, y1);
      ctx.lineWidth = 5; ctx.strokeStyle = INK; ctx.lineCap = 'round'; ctx.stroke();
      // Progressive curve draw
      const drawP = easeOut(t / 1.25);
      const totalSegs = coords.length - 1;
      const exactPos = drawP * totalSegs;
      ctx.beginPath(); ctx.moveTo(coords[0].x, coords[0].y);
      let tipX = coords[0].x, tipY = coords[0].y;
      for (let i = 0; i < totalSegs; i++) {{
        const segT = clamp(exactPos - i, 0, 1);
        if (segT <= 0) break;
        const nx = lerp(coords[i].x, coords[i + 1].x, segT);
        const ny = lerp(coords[i].y, coords[i + 1].y, segT);
        ctx.lineTo(nx, ny);
        tipX = nx; tipY = ny;
      }}
      ctx.lineWidth = 9; ctx.strokeStyle = P.accent; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
      // Nodes + labels
      coords.forEach((c, i) => {{
        const hit = exactPos >= i - 0.05;
        ctx.fillStyle = INK; ctx.textAlign = 'center';
        ctx.font = '800 24px "JetBrains Mono", monospace';
        ctx.fillText(String(c.label), c.x, y1 + 36);
        if (hit) {{
          circle(c.x, c.y, i === coords.length - 1 ? 15 : 10);
          fillStroke(i === coords.length - 1 ? '#FFE047' : '#FFFFFF', 4);
          if (i === 0 || i === coords.length - 1) {{
            ctx.fillStyle = INK;
            ctx.font = '900 28px "JetBrains Mono", monospace';
            ctx.fillText(String(c.display), c.x, c.y - 26);
          }}
        }}
      }});
      // Beacon ring on moving tip
      circle(tipX, tipY, 24 + Math.sin(t * 10) * 4);
      ctx.lineWidth = 3; ctx.strokeStyle = P.accent; ctx.stroke();
    }} else if (P.vtype === 'comparison_split') {{
      const L = d.left || {{ title: 'Myth', points: ['Slow', 'Manual'] }};
      const R = d.right || {{ title: 'Reality', points: ['Fast', 'Automatic'] }};
      const midX = px + pw * 0.5;
      const sL = easeBack(t / 0.5), sR = easeBack((t - 0.22) / 0.5);
      // Left panel (tilted sticky board, comic border)
      ctx.save(); ctx.translate(px + pw * 0.24, py + ph * 0.48); ctx.rotate(-0.03); ctx.scale(sL, sL);
      rrect(-pw * 0.22, -ph * 0.42, pw * 0.44, ph * 0.84, 22);
      ctx.fillStyle = 'rgba(24,24,27,0.12)'; ctx.fill();
      ctx.translate(-7, -7);
      rrect(-pw * 0.22, -ph * 0.42, pw * 0.44, ph * 0.84, 22);
      fillStroke('#FFF5F5', 5);
      ctx.fillStyle = P.bad; ctx.font = '900 32px "Bricolage Grotesque", sans-serif'; ctx.textAlign = 'left';
      ctx.fillText('✕ ' + String(L.title || 'OLD').slice(0, 18), -pw * 0.19, -ph * 0.26);
      ctx.fillStyle = INK; ctx.font = '700 24px "Inter", sans-serif';
      (L.points || []).slice(0, 3).forEach((pt, idx) => {{
        wrapLines('• ' + pt, pw * 0.37, '700 23px "Inter", sans-serif').slice(0, 2).forEach((ln, li) => {{
          ctx.fillText(ln, -pw * 0.19, -ph * 0.12 + idx * 88 + li * 30);
        }});
      }});
      ctx.restore();
      // Right panel (winner, green tint)
      ctx.save(); ctx.translate(px + pw * 0.76, py + ph * 0.48); ctx.rotate(0.025); ctx.scale(sR, sR);
      rrect(-pw * 0.22, -ph * 0.42, pw * 0.44, ph * 0.84, 22);
      ctx.fillStyle = 'rgba(24,24,27,0.14)'; ctx.fill();
      ctx.translate(-7, -7);
      rrect(-pw * 0.22, -ph * 0.42, pw * 0.44, ph * 0.84, 22);
      fillStroke('#ECFDF5', 5);
      ctx.fillStyle = P.good; ctx.font = '900 32px "Bricolage Grotesque", sans-serif'; ctx.textAlign = 'left';
      ctx.fillText('✓ ' + String(R.title || 'NEW').slice(0, 18), -pw * 0.19, -ph * 0.26);
      ctx.fillStyle = INK; ctx.font = '700 24px "Inter", sans-serif';
      (R.points || []).slice(0, 3).forEach((pt, idx) => {{
        wrapLines('• ' + pt, pw * 0.37, '700 23px "Inter", sans-serif').slice(0, 2).forEach((ln, li) => {{
          ctx.fillText(ln, -pw * 0.19, -ph * 0.12 + idx * 88 + li * 30);
        }});
      }});
      ctx.restore();
      // VS comic badge in center
      circle(midX, py + ph * 0.48, 38 * p1);
      fillStroke('#FFE047', 5);
      ctx.fillStyle = INK; ctx.font = '900 30px "Bricolage Grotesque", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('VS', midX, py + ph * 0.48);
    }} else if (P.vtype === 'code_terminal') {{
      // Hand-drawn cartoon desktop monitor standing in scene!
      const mx = px + 26, my = py + 24, mw = pw - 52, mh = ph - 86;
      rrect(mx + 10, my + 10, mw, mh, 24); ctx.fillStyle = 'rgba(24,24,27,0.16)'; ctx.fill();
      rrect(mx, my, mw, mh, 24); fillStroke('#141923', 6);
      ctx.fillStyle = '#38BDF8'; ctx.font = '800 22px "JetBrains Mono", monospace'; ctx.textAlign = 'left';
      ctx.fillText('// ' + String(d.filename || 'demo.ts'), mx + 32, my + 48);
      const lines = Array.isArray(d.lines) ? d.lines.slice(0, 5) : ['$ run'];
      const hi = Number(d.highlightLine || 0);
      lines.forEach((ln, i) => {{
        const prog = clamp((t - i * 0.22) / 0.35, 0, 1);
        if (prog <= 0) return;
        const shown = String(ln).slice(0, Math.ceil(String(ln).length * prog));
        const ly = my + 106 + i * 64;
        if (i === hi) {{
          rrect(mx + 22, ly - 32, mw - 44, 48, 10);
          ctx.fillStyle = 'rgba(56, 189, 248, 0.22)'; ctx.fill();
        }}
        ctx.fillStyle = i === hi ? '#FFE047' : '#E2E8F0';
        ctx.font = '700 26px "JetBrains Mono", monospace';
        ctx.fillText(shown, mx + 36, ly);
      }});
    }} else if (P.vtype === 'quote_callout') {{
      // Giant comic speech board with animated yellow highlighter sweep
      const bx = px + 20, by = py + 48, bw = pw - 40, bh = ph - 110;
      rrect(bx + 10, by + 10, bw, bh, 28); ctx.fillStyle = 'rgba(24,24,27,0.15)'; ctx.fill();
      rrect(bx, by, bw, bh, 28); fillStroke('#FFFFFF', 6);
      // Yellow marker swipe across top line
      const swipeW = (bw - 96) * easeOut((t - 0.25) / 0.7);
      ctx.fillStyle = '#FFE047';
      ctx.fillRect(bx + 48, by + 98, swipeW, 44);
      const lines = wrapLines('“' + String(d.quote || P.headline) + '”', bw - 96, '900 38px "Bricolage Grotesque", sans-serif');
      ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.font = '900 38px "Bricolage Grotesque", sans-serif';
      lines.slice(0, 4).forEach((ln, i) => ctx.fillText(ln, bx + 48, by + 132 + i * 54));
      if (d.attribution) {{
        ctx.fillStyle = P.accent; ctx.font = '800 24px "JetBrains Mono", monospace';
        ctx.fillText('— ' + String(d.attribution), bx + 48, by + bh - 34);
      }}
    }} else if (P.vtype === 'takeaway_close') {{
      const cx = px + pw * 0.52, cy = py + ph * 0.44;
      const lines = wrapLines(String(d.takeaway || P.headline), pw - 100, '900 54px "Bricolage Grotesque", sans-serif');
      ctx.fillStyle = INK; ctx.textAlign = 'center'; ctx.font = '900 54px "Bricolage Grotesque", sans-serif';
      lines.slice(0, 3).forEach((ln, i) => ctx.fillText(ln, cx, cy - 40 + i * 66));
      // Animated red marker underline
      const uw = 460 * easeOut((t - 0.3) / 0.55);
      ctx.beginPath(); ctx.moveTo(cx - uw / 2, cy + 120); ctx.lineTo(cx + uw / 2, cy + 114);
      ctx.lineWidth = 12; ctx.strokeStyle = P.accent; ctx.lineCap = 'round'; ctx.stroke();
      if (d.cta) {{
        const cs = easeBack((t - 0.55) / 0.45);
        ctx.save(); ctx.translate(cx, cy + 190); ctx.scale(cs, cs);
        rrect(-250, -34, 500, 68, 34); fillStroke(P.accent, 5);
        ctx.fillStyle = '#FFFFFF'; ctx.font = '900 28px "Inter", sans-serif'; ctx.textBaseline = 'middle';
        ctx.fillText(String(d.cta).slice(0, 34), 0, 2);
        ctx.restore();
      }}
    }} else {{
      // process_flow OR timeline_steps: numbered comic stepping stones with drawn ink arrows!
      const rawItems = P.vtype === 'timeline_steps'
        ? (d.events || []).map((e, i) => ({{ tag: e.date || `0${{i+1}}`, title: e.title, detail: e.detail }}))
        : (d.steps || []).map((s, i) => ({{ tag: s.tag || `0${{i+1}}`, title: s.title, detail: s.detail }}));
      const items = rawItems.slice(0, 3);
      const rowH = (ph - 36) / Math.max(1, items.length);
      items.forEach((it, i) => {{
        const sc = easeBack((t - i * 0.22) / 0.48);
        const y = py + 24 + i * rowH;
        const active = (t / P.dur) >= (i / items.length);
        ctx.save();
        ctx.translate(px + 20, y);
        ctx.globalAlpha = clamp(sc, 0, 1);
        ctx.translate((1 - clamp(sc, 0, 1)) * 45, 0);
        // Circle tag + connecting arrow
        circle(44, 56, 36);
        fillStroke(active ? P.accent : '#FFFFFF', 5);
        ctx.fillStyle = active ? '#FFFFFF' : INK;
        ctx.font = '900 24px "JetBrains Mono", monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(it.tag).slice(0, 7), 44, 56);
        if (i < items.length - 1) {{
          ctx.beginPath(); ctx.moveTo(44, 96); ctx.lineTo(44, rowH - 8);
          ctx.lineWidth = 5; ctx.strokeStyle = INK; ctx.setLineDash([8, 8]); ctx.stroke(); ctx.setLineDash([]);
        }}
        // Clean hand-drawn pill strip
        rrect(104, 12, pw - 134, rowH - 36, 18);
        fillStroke(active ? '#FFFFFF' : '#FBF7ED', 5);
        ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
        ctx.font = '900 32px "Bricolage Grotesque", sans-serif';
        ctx.fillText(String(it.title || '').slice(0, 28), 130, 56);
        if (it.detail) {{
          ctx.fillStyle = '#52525B'; ctx.font = '700 23px "Inter", sans-serif';
          ctx.fillText(String(it.detail).slice(0, 46), 130, 92);
        }}
        ctx.restore();
      }});
    }}
    ctx.restore();
  }}

  function draw(t) {{
    ctx.clearRect(0, 0, P.w, P.h);
    drawWorld(t);
    drawStageProp(t);
    if (P.presenter !== 'none') {{
      const floorY = P.isShort ? 1356 : 870;
      const enterP = easeBack(t / 0.55);
      const baseX = P.isShort ? 260 : 265;
      const charX = lerp(baseX - 180, baseX, enterP);
      const charScale = P.isShort ? 360 : 410;
      const wave = Math.sin(t * 4.5) * 0.04;
      const arms = P.mood === 'celebrating'
        ? {{ L: [2.45 + wave, 0.25], R: [2.45 - wave, 0.25] }}
        : P.mood === 'thinking'
        ? {{ L: [0.35, -0.15], R: {{ ik: [0.11, -0.68], bend: 1 }} }}
        : {{ L: [0.34, -0.14], R: {{ ik: [0.38, -0.84 + wave], bend: -1 }} }};
      drawStickMan(charX, floorY, charScale, t, {{
        shirt: P.index % 2 === 0 ? P.accent : P.secondary,
        arms,
        lean: (1 - enterP) * 0.14 + Math.sin(t * 2.1) * 0.02,
        squash: Math.abs(Math.sin(t * 5.2)) * 0.02,
        walk: (1 - clamp(enterP, 0, 1)) * 8,
        lookX: 0.55,
        lookY: P.isShort ? -0.45 : -0.15,
      }});
    }}
  }}

  const tl = gsap.timeline({{ paused: true }});
  const anim = {{ t: 0 }};
  tl.to(anim, {{ t: P.dur, duration: P.dur, ease: 'none', onUpdate: () => draw(anim.t) }}, 0);

  // Snappy whip-pan entry & exit on header
  const hdr = root.querySelector('#{sid}-hdr');
  gsap.set(hdr, {{ opacity: 0, x: 70 }});
  tl.to(hdr, {{ opacity: 1, x: 0, duration: 0.36, ease: 'power3.out' }}, 0.02);
  if (P.index < P.total - 1 && P.dur > 1.2) {{
    tl.to(hdr, {{ opacity: 0, x: -90, duration: 0.22, ease: 'power2.in' }}, P.dur - 0.24);
  }}
  {cap_js}

  draw(0);
  tl.seek(0);
  window.__timelines = window.__timelines || {{}};
  window.__timelines["{sid}"] = tl;
}})();
</script>
</template>"""


# ──────────────────────────────────────────────────────────────────────────────
# STYLE 2: VOX / JOHNNY HARRIS PAPER COLLAGE + YELLOW HIGHLIGHTER + RED YARN
# ──────────────────────────────────────────────────────────────────────────────

def _build_vox_collage_scene(sid, scene, index, total, theme, fmt_spec, caption_style, presenter):
    w, h = fmt_spec["width"], fmt_spec["height"]
    is_short = h > w
    dur = max(1.5, float(scene.get("durationSec") or 4.5))
    scene_start = float(scene.get("startSec") or 0.0)
    vtype = scene.get("visualType") or "hook_hero"
    data = scene.get("data") or {}
    accent = _accent_color(theme, scene.get("accent"))
    kicker = _esc(scene.get("kicker") or f"ARCHIVE {index + 1:02d}")
    headline = _esc(scene.get("headline") or "")
    subtext = _esc(scene.get("subtext") or "")
    words = scene.get("words") or []
    cap_html, cap_js = _caption_dom_and_js(sid, "vox-collage", caption_style, words, scene_start, dur, theme, is_short)

    # Build authentic torn-paper / red-yarn documentary visual body
    body_html = ""
    extra_js = ""
    if vtype == "stat_counter":
        val = _esc(data.get("value") or "10×")
        unit = _esc(data.get("unit") or data.get("label") or "")
        delta = _esc(data.get("delta") or "")
        body_html = f"""
        <div class="vox-cutout vox-tilt-l" id="{sid}-main">
          <div class="vox-pin"></div>
          <div class="vox-fig">FIG. {index + 1:02d} · METRIC</div>
          <div class="vox-mega-num">{val}</div>
          <div class="vox-highlight-wrap"><span class="vox-hl-bar" id="{sid}-hl"></span><span class="vox-unit">{unit}</span></div>
          {f'<div class="vox-stamp">{delta}</div>' if delta else ''}
        </div>"""
    elif vtype == "bar_chart":
        bars = (data.get("bars") or [])[:4]
        rows = []
        for bi, (b, left, pct) in enumerate(_bar_layout(bars)):
            hi = "vox-bar-hi" if b.get("highlight") else ""
            rows.append(
                f'<div class="vox-bar-row">'
                f'  <div class="vox-bar-top"><span>{_esc(b.get("label"))}</span><strong>{_esc(b.get("display"))}</strong></div>'
                f'  <div class="vox-bar-track"><div class="vox-bar-fill {hi}" data-w="{pct}" style="margin-left:{left}%;width:0%;"></div></div>'
                f'</div>'
            )
        body_html = f'<div class="vox-cutout vox-tilt-r" id="{sid}-main"><div class="vox-pin"></div><div class="vox-fig">FIG. {index + 1:02d} · DATA COMPARISON</div>{"".join(rows)}</div>'
        extra_js = f"""
        root.querySelectorAll('.vox-bar-fill').forEach((el, i) => {{
          tl.to(el, {{ width: el.dataset.w + '%', duration: 0.65, ease: 'power3.out' }}, 0.25 + i * 0.14);
        }});"""
    elif vtype == "line_chart":
        pts = (data.get("points") or [])[:6]
        vals = [float(p.get("value") or 0) for p in pts] or [10, 40, 90]
        lo, hi = min(vals), max(vals)
        span = max(1.0, hi - lo)
        svg_w, svg_h = 760, 320
        coords = []
        for i, v in enumerate(vals):
            cx = 46 + (i / max(1, len(vals) - 1)) * (svg_w - 92)
            cy = (svg_h - 54) - ((v - lo) / span) * (svg_h - 108)
            coords.append((round(cx, 1), round(cy, 1), pts[i]))
        path_d = " ".join(f"{'M' if i == 0 else 'L'} {c[0]} {c[1]}" for i, c in enumerate(coords))
        pins = "".join(
            f'<circle cx="{c[0]}" cy="{c[1]}" r="9" fill="#B8312A" stroke="#FBF7EE" stroke-width="3" />'
            f'<text x="{c[0]}" y="{svg_h - 16}" text-anchor="middle" fill="#14213D" font-family="IBM Plex Mono, monospace" font-size="18" font-weight="700">{_esc(c[2].get("label"))}</text>'
            for c in coords
        )
        callout = _esc(data.get("callout") or "")
        body_html = f"""
        <div class="vox-cutout vox-tilt-l" id="{sid}-main">
          <div class="vox-pin"></div>
          <div class="vox-fig">FIG. {index + 1:02d} · TREND CURVE {f'· {callout}' if callout else ''}</div>
          <svg viewBox="0 0 {svg_w} {svg_h}" class="vox-svg">
            <line x1="36" y1="{svg_h - 46}" x2="{svg_w - 28}" y2="{svg_h - 46}" stroke="#14213D" stroke-width="3" />
            <path id="{sid}-yarn" d="{path_d}" fill="none" stroke="#B8312A" stroke-width="6" stroke-dasharray="1400" stroke-dashoffset="1400" stroke-linecap="round" stroke-linejoin="round" />
            {pins}
          </svg>
        </div>"""
        extra_js = f"tl.to('#{sid}-yarn', {{ strokeDashoffset: 0, duration: 1.15, ease: 'power2.out' }}, 0.22);"
    elif vtype == "comparison_split":
        L = data.get("left") or {}
        R = data.get("right") or {}
        l_pts = "".join(f"<li>{_esc(p)}</li>" for p in (L.get("points") or [])[:3])
        r_pts = "".join(f"<li>{_esc(p)}</li>" for p in (R.get("points") or [])[:3])
        body_html = f"""
        <div class="vox-split" id="{sid}-main">
          <div class="vox-cutout vox-tilt-l vox-half">
            <div class="vox-pin"></div>
            <div class="vox-tag-bad">{_esc(L.get('badge') or 'BEFORE')}</div>
            <h3>{_esc(L.get('title') or 'Old Model')}</h3>
            <ul>{l_pts}</ul>
          </div>
          <div class="vox-cutout vox-tilt-r vox-half vox-half-win">
            <div class="vox-pin"></div>
            <div class="vox-tag-good">{_esc(R.get('badge') or 'AFTER')}</div>
            <h3>{_esc(R.get('title') or 'New Model')}</h3>
            <ul>{r_pts}</ul>
          </div>
        </div>"""
    elif vtype == "code_terminal":
        lines = (data.get("lines") or ["$ analyze"])[:5]
        hi = int(data.get("highlightLine") or 0)
        code_rows = "".join(
            f'<div class="vox-code-ln {"is-hi" if i == hi else ""}">{_esc(ln)}</div>'
            for i, ln in enumerate(lines)
        )
        body_html = f"""
        <div class="vox-cutout vox-tilt-r vox-code-slip" id="{sid}-main">
          <div class="vox-pin"></div>
          <div class="vox-fig">EXHIBIT · {_esc(data.get('filename') or 'source.ts')}</div>
          {code_rows}
        </div>"""
    elif vtype == "quote_callout":
        body_html = f"""
        <div class="vox-cutout vox-tilt-l" id="{sid}-main">
          <div class="vox-pin"></div>
          <div class="vox-fig">SOURCE EXCERPT</div>
          <blockquote class="vox-quote"><span class="vox-hl-inline" id="{sid}-hl">“{_esc(data.get('quote') or scene.get('headline'))}”</span></blockquote>
          <div class="vox-attr">— {_esc(data.get('attribution') or 'Primary Source')}</div>
        </div>"""
    elif vtype in ("process_flow", "timeline_steps"):
        raw_items = data.get("events") if vtype == "timeline_steps" else data.get("steps")
        items = (raw_items or [])[:3]
        cards = []
        for idx_i, it in enumerate(items):
            tag = _esc(it.get("date") or it.get("tag") or f"0{idx_i + 1}")
            cards.append(
                f'<div class="vox-step-slip" id="{sid}-st-{idx_i}">'
                f'  <span class="vox-step-num">{tag}</span>'
                f'  <div><strong>{_esc(it.get("title"))}</strong><p>{_esc(it.get("detail"))}</p></div>'
                f'</div>'
            )
        body_html = f'<div class="vox-chain" id="{sid}-main"><div class="vox-yarn-line" id="{sid}-vline"></div>{"".join(cards)}</div>'
        extra_js = f"""
        gsap.set('#{sid}-vline', {{ scaleY: 0, transformOrigin: 'top center' }});
        tl.to('#{sid}-vline', {{ scaleY: 1, duration: 0.9, ease: 'power2.out' }}, 0.18);
        root.querySelectorAll('.vox-step-slip').forEach((el, i) => {{
          gsap.set(el, {{ opacity: 0, x: -34 }});
          tl.to(el, {{ opacity: 1, x: 0, duration: 0.35, ease: 'steps(5)' }}, 0.18 + i * 0.22);
        }});"""
    else:
        # hook_hero / takeaway_close: editorial newspaper headline clipping + highlighter sweep + red stamp
        hero_badge = _esc(data.get("metric") or data.get("highlight") or data.get("cta") or "INVESTIGATION")
        body_html = f"""
        <div class="vox-cutout vox-tilt-l" id="{sid}-main">
          <div class="vox-pin"></div>
          <div class="vox-fig">DOSSIER #{index + 1:02d} · FIELD BRIEF</div>
          <div class="vox-highlight-wrap"><span class="vox-hl-bar" id="{sid}-hl"></span><span class="vox-hero-call">{_esc(data.get('takeaway') or scene.get('headline'))}</span></div>
          <div class="vox-stamp">{hero_badge}</div>
        </div>"""

    return f"""<template>
<div id="root" data-composition-id="{sid}" data-width="{w}" data-height="{h}">
  <!-- Archival paper SVG fractal grain + halftone overlay -->
  <svg class="vox-grain" width="{w}" height="{h}" data-layout-ignore>
    <filter id="{sid}-noise"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="3" stitchTiles="stitch"/></filter>
    <rect width="100%" height="100%" filter="url(#{sid}-noise)" opacity="0.065"/>
  </svg>
  <div class="vox-camera" id="{sid}-cam">
    <div class="vox-topbar">
      <span class="vox-issue">● {kicker}</span>
      <span class="vox-folio">PAGE {index + 1:02d} / {total:02d}</span>
    </div>
    <h1 class="vox-title">{headline}</h1>
    {f'<p class="vox-sub">{subtext}</p>' if subtext else ''}
    <div class="vox-stage">{body_html}</div>
  </div>
  {cap_html}
</div>
<style>
  #root {{
    position: relative; width: {w}px; height: {h}px; overflow: hidden;
    background: radial-gradient(circle at 22% 18%, #F6EEDD 0%, #EFE2C8 56%, #E3D2B2 100%);
    color: #14213D; font-family: 'Inter', sans-serif;
  }}
  .vox-grain {{ position: absolute; inset: 0; pointer-events: none; z-index: 1; }}
  .vox-camera {{
    position: relative; z-index: 2; width: 100%; height: 100%;
    padding: {116 if is_short else 60}px {110 if is_short else 96}px {340 if is_short else 140}px {68 if is_short else 96}px;
    display: flex; flex-direction: column; gap: {22 if is_short else 18}px;
  }}
  .vox-topbar {{
    display: flex; justify-content: space-between; align-items: center;
    padding-bottom: 14px; border-bottom: 3px solid #14213D;
    font-family: 'IBM Plex Mono', monospace; font-size: {22 if is_short else 19}px;
    font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase;
  }}
  .vox-issue {{ color: #B8312A; }}
  .vox-title {{
    margin: 0; font-family: 'Playfair Display', Georgia, serif;
    font-size: {74 if is_short else 64}px; font-weight: 900; line-height: 1.03;
    letter-spacing: -0.02em; color: #14213D;
  }}
  .vox-sub {{ margin: 0; font-size: {29 if is_short else 25}px; font-weight: 600; color: #3B465E; line-height: 1.32; }}
  .vox-stage {{ flex: 1; display: flex; flex-direction: column; justify-content: center; }}
  .vox-cutout {{
    position: relative; background: #FBF7EE; padding: {44 if is_short else 38}px {42 if is_short else 44}px;
    border: 2px solid rgba(20,33,61,0.22);
    box-shadow: 10px 14px 0 rgba(20,33,61,0.14);
    clip-path: polygon(0% 1%, 4% 0%, 12% 1.4%, 25% 0%, 42% 1.2%, 64% 0%, 82% 1.3%, 96% 0%, 100% 2%, 99.3% 98%, 92% 100%, 76% 98.7%, 54% 100%, 30% 98.8%, 11% 100%, 0.6% 98.5%);
  }}
  .vox-pin {{
    position: absolute; top: 14px; left: 50%; margin-left: -11px; width: 22px; height: 22px;
    border-radius: 50%; background: #B8312A; border: 3px solid #FBF7EE;
    box-shadow: 0 3px 6px rgba(0,0,0,0.3);
  }}
  .vox-fig {{
    font-family: 'IBM Plex Mono', monospace; font-size: 18px; font-weight: 700;
    letter-spacing: 0.12em; color: #B8312A; margin-bottom: 18px; text-transform: uppercase;
  }}
  .vox-mega-num {{
    font-family: 'Playfair Display', Georgia, serif; font-size: {142 if is_short else 128}px;
    font-weight: 900; line-height: 0.96; color: #14213D; margin-bottom: 16px;
  }}
  .vox-highlight-wrap {{ position: relative; display: inline-block; padding: 6px 14px; }}
  .vox-hl-bar {{
    position: absolute; inset: 4px 0; background: #F2C230; z-index: 0;
  }}
  .vox-unit, .vox-hero-call {{
    position: relative; z-index: 1; font-family: 'Playfair Display', Georgia, serif;
    font-size: {44 if is_short else 42}px; font-weight: 800; color: #14213D; line-height: 1.15;
  }}
  .vox-stamp {{
    display: inline-block; margin-top: 24px; padding: 10px 22px;
    border: 4px solid #B8312A; color: #B8312A;
    font-family: 'IBM Plex Mono', monospace; font-size: 26px; font-weight: 800;
    letter-spacing: 0.1em; text-transform: uppercase;
  }}
  .vox-bar-row {{ margin-bottom: 22px; }}
  .vox-bar-top {{ display: flex; justify-content: space-between; font-size: 26px; font-weight: 800; margin-bottom: 8px; }}
  .vox-bar-track {{ height: 30px; background: #E7DAC0; border: 2px solid #14213D; }}
  .vox-bar-fill {{ height: 100%; background: #14213D; }}
  .vox-bar-fill.vox-bar-hi {{ background: #B8312A; }}
  .vox-svg {{ width: 100%; height: auto; display: block; }}
  .vox-split {{ display: flex; flex-direction: {'column' if is_short else 'row'}; gap: 24px; }}
  .vox-half {{ flex: 1; }}
  .vox-half h3 {{ margin: 10px 0 14px; font-family: 'Playfair Display', serif; font-size: 38px; }}
  .vox-half ul {{ margin: 0; padding-left: 24px; font-size: 25px; line-height: 1.45; font-weight: 600; }}
  .vox-tag-bad {{ display: inline-block; background: #B8312A; color: #FBF7EE; padding: 4px 12px; font-family: 'IBM Plex Mono', monospace; font-size: 18px; font-weight: 700; }}
  .vox-tag-good {{ display: inline-block; background: #1E7F4F; color: #FBF7EE; padding: 4px 12px; font-family: 'IBM Plex Mono', monospace; font-size: 18px; font-weight: 700; }}
  .vox-code-slip {{ background: #161E2E; color: #F1E6D0; }}
  .vox-code-slip .vox-fig {{ color: #F2C230; }}
  .vox-code-ln {{ font-family: 'IBM Plex Mono', monospace; font-size: 25px; padding: 10px 14px; border-left: 4px solid transparent; }}
  .vox-code-ln.is-hi {{ background: rgba(242,194,48,0.18); border-left-color: #F2C230; color: #F2C230; font-weight: 700; }}
  .vox-quote {{ margin: 0 0 20px; font-family: 'Playfair Display', serif; font-size: {42 if is_short else 38}px; font-weight: 800; line-height: 1.24; }}
  .vox-hl-inline {{ background: linear-gradient(transparent 52%, #F2C230 52%); padding: 0 6px; }}
  .vox-attr {{ font-family: 'IBM Plex Mono', monospace; font-size: 22px; font-weight: 700; color: #B8312A; }}
  .vox-chain {{ position: relative; display: flex; flex-direction: column; gap: 22px; padding-left: 34px; }}
  .vox-yarn-line {{ position: absolute; left: 10px; top: 20px; bottom: 20px; width: 6px; background: repeating-linear-gradient(to bottom, #B8312A 0 14px, transparent 14px 22px); }}
  .vox-step-slip {{
    display: flex; gap: 22px; align-items: flex-start; background: #FBF7EE; padding: 24px 28px;
    border: 2px solid rgba(20,33,61,0.22); box-shadow: 8px 10px 0 rgba(20,33,61,0.12);
  }}
  .vox-step-num {{
    flex: none; padding: 6px 14px; background: #B8312A; color: #FBF7EE;
    font-family: 'IBM Plex Mono', monospace; font-size: 22px; font-weight: 800;
  }}
  .vox-step-slip strong {{ display: block; font-family: 'Playfair Display', serif; font-size: 34px; margin-bottom: 4px; }}
  .vox-step-slip p {{ margin: 0; font-size: 24px; color: #4A5568; font-weight: 600; }}
  .cap-layer.cap-vox-collage {{
    position: absolute; left: {64 if is_short else 180}px; right: {165 if is_short else 180}px;
    bottom: {530 if is_short else 44}px; height: 110px; z-index: 8;
    display: flex; align-items: center; justify-content: center;
  }}
  .cap-vox-collage .cap-line {{
    position: absolute; display: inline-flex; gap: 14px; padding: 14px 28px;
    background: #14213D; box-shadow: 6px 6px 0 #B8312A;
  }}
  .cap-vox-collage .cap-word {{
    display: inline-block; font-family: 'Inter', sans-serif;
    font-size: {42 if is_short else 36}px; font-weight: 900; color: #FBF7EE;
  }}
</style>
<script>
(() => {{
  const root = document.getElementById('root');
  const tl = gsap.timeline({{ paused: true }});
  const cam = root.querySelector('#{sid}-cam');
  const main = root.querySelector('#{sid}-main');
  const hl = root.querySelector('#{sid}-hl');
  gsap.set(cam, {{ scale: 1.0 }});
  tl.to(cam, {{ scale: 1.035, duration: {dur:.3f}, ease: 'none' }}, 0);
  if (main) {{
    gsap.set(main, {{ opacity: 0, y: 36, rotation: {(-1.3 if index % 2 == 0 else 1.2)} }});
    tl.to(main, {{ opacity: 1, y: 0, duration: 0.42, ease: 'steps(5)' }}, 0.1);
  }}
  if (hl && hl.classList.contains('vox-hl-bar')) {{
    gsap.set(hl, {{ scaleX: 0, transformOrigin: 'left center' }});
    tl.to(hl, {{ scaleX: 1, duration: 0.55, ease: 'power3.out' }}, 0.32);
  }}
  {extra_js}
  {cap_js}
  tl.seek(0);
  window.__timelines = window.__timelines || {{}};
  window.__timelines["{sid}"] = tl;
}})();
</script>
</template>"""


# ──────────────────────────────────────────────────────────────────────────────
# STYLE 2B: CINEMATIC EVIDENCE WALL (Moh4696/cinematic-skill · MagnatesMedia · Fern)
# ──────────────────────────────────────────────────────────────────────────────

def _build_cinematic_board_scene(sid, scene, index, total, theme, fmt_spec, caption_style, presenter):
    w, h = fmt_spec["width"], fmt_spec["height"]
    is_short = h > w
    dur = max(1.5, float(scene.get("durationSec") or 4.5))
    scene_start = float(scene.get("startSec") or 0.0)
    vtype = scene.get("visualType") or "hook_hero"
    data = scene.get("data") or {}
    kicker = _esc(scene.get("kicker") or f"CASE FILE 0{index + 1}")
    headline = _esc(scene.get("headline") or "")
    subtext = _esc(scene.get("subtext") or "")
    words = scene.get("words") or []
    cap_html, cap_js = _caption_dom_and_js(sid, "cinematic-board", caption_style, words, scene_start, dur, theme, is_short)

    extra_js = ""
    if vtype == "hook_hero":
        # Iconic cinematic-skill Cold-Open: sweeping full-width yellow highlight tape ribbon + dark Bebas Neue + red stamp!
        metric = _esc(data.get("metric") or data.get("highlight") or data.get("badge") or "VERIFIED")
        body_html = f"""
        <div class="cb-coldopen" id="{sid}-main">
          <div class="cb-tape-band" id="{sid}-tape">
            <div class="cb-tape-text">{headline}</div>
          </div>
          {f'<p class="cb-cold-sub">{subtext}</p>' if subtext else ''}
          <div class="cb-stamp" id="{sid}-stamp">{metric}</div>
        </div>"""
        extra_js = f"""
        gsap.set('#{sid}-tape', {{ scaleX: 0, transformOrigin: 'left center' }});
        tl.to('#{sid}-tape', {{ scaleX: 1, duration: 0.42, ease: 'expo.out' }}, 0.08);
        gsap.set('#{sid}-stamp', {{ opacity: 0, scale: 2.2, rotation: -14 }});
        tl.to('#{sid}-stamp', {{ opacity: 1, scale: 1, rotation: -6, duration: 0.22, ease: 'power4.in' }}, 0.46);
        tl.to('#{sid}-tape', {{ x: 8, duration: 0.04 }}, 0.68);
        tl.to('#{sid}-tape', {{ x: -6, duration: 0.04 }}, 0.72);
        tl.to('#{sid}-tape', {{ x: 0, duration: 0.05 }}, 0.76);"""
    elif vtype in ("stat_counter", "takeaway_close"):
        # Huge condensed cream figure on dark cork with animated hand-drawn wobbly crimson pen ellipse circling it!
        big = _esc(data.get("value") or data.get("takeaway") or headline)
        label = _esc(data.get("label") or data.get("unit") or data.get("cta") or subtext)
        stamp = _esc(data.get("delta") or data.get("cta") or "")
        body_html = f"""
        <div class="cb-circle-stage" id="{sid}-main">
          <div class="cb-num-wrap">
            <svg class="cb-pen-ellipse" viewBox="0 0 640 240" preserveAspectRatio="none">
              <path id="{sid}-pen" d="M 320 22 C 495 16, 616 58, 612 122 C 608 188, 470 224, 312 220 C 138 216, 26 178, 28 118 C 30 56, 152 16, 336 26"
                    fill="none" stroke="#C8232C" stroke-width="8" stroke-linecap="round"
                    stroke-dasharray="1700" stroke-dashoffset="1700" />
            </svg>
            <div class="cb-big-num">{big}</div>
          </div>
          {f'<div class="cb-num-label">{label}</div>' if label else ''}
          {f'<div class="cb-red-bar">{stamp}</div>' if stamp else ''}
        </div>"""
        extra_js = f"tl.to('#{sid}-pen', {{ strokeDashoffset: 0, duration: 0.85, ease: 'power2.out' }}, 0.25);"
    elif vtype in ("quote_callout", "code_terminal"):
        # Authentic cinematic-skill PaperDoc: aged cream sheet, red pin, grey redacted body lines + 1 highlighted real line!
        doc_title = _esc(data.get("filename") or data.get("attribution") or kicker)
        real_line = _esc(
            data.get("quote")
            or (data.get("lines") or [""])[min(int(data.get("highlightLine") or 0), max(0, len(data.get("lines") or [""]) - 1))]
            or headline
        )
        body_html = f"""
        <div class="cb-paperdoc" id="{sid}-main">
          <div class="cb-pushpin"></div>
          <div class="cb-doc-hdr">{doc_title}</div>
          <div class="cb-grey-line w90"></div>
          <div class="cb-grey-line w76"></div>
          <div class="cb-doc-real">
            <span class="cb-doc-hl" id="{sid}-hl"></span>
            <span class="cb-doc-txt">{real_line}</span>
          </div>
          <div class="cb-grey-line w84"></div>
          <div class="cb-grey-line w62"></div>
          <div class="cb-red-tag">EXHIBIT {index + 1:02d}</div>
        </div>"""
        extra_js = f"""
        gsap.set('#{sid}-hl', {{ scaleX: 0, transformOrigin: 'left center' }});
        tl.to('#{sid}-hl', {{ scaleX: 1, duration: 0.6, ease: 'power3.out' }}, 0.3);"""
    elif vtype == "bar_chart":
        bars = (data.get("bars") or [])[:4]
        rows = []
        for bi, (b, left, pct) in enumerate(_bar_layout(bars)):
            hi = "is-hi" if b.get("highlight") else ""
            rows.append(
                f'<div class="cb-bar-item">'
                f'  <div class="cb-bar-lbl"><span>{_esc(b.get("label"))}</span><strong>{_esc(b.get("display"))}</strong></div>'
                f'  <div class="cb-bar-track"><div class="cb-bar-fill {hi}" data-w="{pct}" style="margin-left:{left}%;width:0%;"></div></div>'
                f'</div>'
            )
        body_html = f'<div class="cb-board-panel" id="{sid}-main"><div class="cb-pushpin"></div>{"".join(rows)}</div>'
        extra_js = "root.querySelectorAll('.cb-bar-fill').forEach((el,i)=>tl.to(el,{width:el.dataset.w+'%',duration:0.65,ease:'power3.out'},0.2+i*0.14));"
    elif vtype == "comparison_split":
        L, R = data.get("left") or {}, data.get("right") or {}
        body_html = f"""
        <div class="cb-split" id="{sid}-main">
          <div class="cb-exhibit cb-rot-l">
            <div class="cb-pushpin"></div>
            <div class="cb-red-tag">{_esc(L.get('badge') or 'CLAIM')}</div>
            <h3>{_esc(L.get('title'))}</h3>
            {"".join(f'<p>• {_esc(p)}</p>' for p in (L.get('points') or [])[:3])}
          </div>
          <div class="cb-exhibit cb-rot-r cb-exhibit-win">
            <div class="cb-pushpin"></div>
            <div class="cb-yellow-tag">{_esc(R.get('badge') or 'PROOF')}</div>
            <h3>{_esc(R.get('title'))}</h3>
            {"".join(f'<p>• {_esc(p)}</p>' for p in (R.get('points') or [])[:3])}
          </div>
        </div>"""
    else:
        # line_chart / process_flow / timeline_steps: pinned exhibits linked by taut red string!
        if vtype == "line_chart":
            items = [{"tag": p.get("label"), "title": p.get("display") or str(p.get("value")), "detail": ""} for p in (data.get("points") or [])[:4]]
        elif vtype == "timeline_steps":
            items = [{"tag": e.get("date"), "title": e.get("title"), "detail": e.get("detail")} for e in (data.get("events") or [])[:3]]
        else:
            items = [{"tag": s.get("tag"), "title": s.get("title"), "detail": s.get("detail")} for s in (data.get("steps") or [])[:3]]
        cards = "".join(
            f'<div class="cb-string-card" id="{sid}-sc-{i}">'
            f'  <div class="cb-pushpin"></div>'
            f'  <span class="cb-red-tag">{_esc(it.get("tag") or f"0{i+1}")}</span>'
            f'  <strong>{_esc(it.get("title"))}</strong>'
            f'  {f"<p>{_esc(it.get("detail"))}</p>" if it.get("detail") else ""}'
            f'</div>'
            for i, it in enumerate(items)
        )
        body_html = f'<div class="cb-string-board" id="{sid}-main"><div class="cb-red-string" id="{sid}-str"></div>{cards}</div>'
        extra_js = f"""
        gsap.set('#{sid}-str', {{ scaleY: 0, transformOrigin: 'top center' }});
        tl.to('#{sid}-str', {{ scaleY: 1, duration: 0.9, ease: 'power2.out' }}, 0.16);
        root.querySelectorAll('.cb-string-card').forEach((el,i)=>{{gsap.set(el,{{opacity:0,y:28}});tl.to(el,{{opacity:1,y:0,duration:0.38,ease:'power3.out'}},0.16+i*0.2);}});"""

    return f"""<template>
<div id="root" data-composition-id="{sid}" data-width="{w}" data-height="{h}">
  <!-- Textured dark cork film grain + moving radial spotlight vignette -->
  <svg class="cb-grain" width="{w}" height="{h}" data-layout-ignore>
    <filter id="{sid}-cork"><feTurbulence type="fractalNoise" baseFrequency="0.92" numOctaves="3" stitchTiles="stitch"/></filter>
    <rect width="100%" height="100%" filter="url(#{sid}-cork)" opacity="0.14"/>
  </svg>
  <div class="cb-vignette" data-layout-ignore></div>
  <div class="cb-camera" id="{sid}-cam">
    <div class="cb-top">
      <span class="cb-case">● {kicker}</span>
      <span class="cb-idx">REEL {index + 1:02d} / {total:02d}</span>
    </div>
    {'' if vtype == 'hook_hero' else f'<h1 class="cb-title">{headline}</h1>' + (f'<p class="cb-sub">{subtext}</p>' if subtext else '')}
    <div class="cb-stage">{body_html}</div>
  </div>
  {cap_html}
</div>
<style>
  #root {{
    position: relative; width: {w}px; height: {h}px; overflow: hidden;
    background: radial-gradient(circle at 50% 46%, #2C241E 0%, #191410 56%, #0B0907 100%);
    color: #F5EFE4; font-family: 'Inter', sans-serif;
  }}
  .cb-grain {{ position: absolute; inset: 0; pointer-events: none; z-index: 1; }}
  .cb-vignette {{
    position: absolute; inset: 0; pointer-events: none; z-index: 3;
    background: radial-gradient(circle at 50% 45%, transparent 38%, rgba(0,0,0,0.68) 100%);
  }}
  .cb-camera {{
    position: relative; z-index: 2; width: 100%; height: 100%;
    padding: {118 if is_short else 58}px {106 if is_short else 94}px {340 if is_short else 136}px {68 if is_short else 94}px;
    display: flex; flex-direction: column; gap: 22px;
  }}
  .cb-top {{
    display: flex; justify-content: space-between; font-family: 'IBM Plex Mono', monospace;
    font-size: 20px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase;
    color: #C8BCAE; border-bottom: 2px solid rgba(245,239,228,0.18); padding-bottom: 12px;
  }}
  .cb-case {{ color: #E5C21B; }}
  .cb-title {{
    margin: 0; font-family: 'Bebas Neue', 'Bricolage Grotesque', sans-serif;
    font-size: {88 if is_short else 76}px; line-height: 0.96; letter-spacing: 0.03em; color: #F5EFE4;
  }}
  .cb-sub {{ margin: 0; font-size: {27 if is_short else 24}px; color: #C8BCAE; font-weight: 600; }}
  .cb-stage {{ flex: 1; display: flex; align-items: center; justify-content: center; }}
  .cb-coldopen {{ width: 100%; display: flex; flex-direction: column; align-items: center; gap: 36px; }}
  .cb-tape-band {{
    width: 100%; background: #E5C21B; padding: 28px 36px;
    box-shadow: 0 18px 46px rgba(0,0,0,0.65);
  }}
  .cb-tape-text {{
    font-family: 'Bebas Neue', sans-serif; font-size: {104 if is_short else 96}px;
    line-height: 0.94; letter-spacing: 0.03em; color: #15110E; text-transform: uppercase;
  }}
  .cb-cold-sub {{ margin: 0; font-size: 32px; font-weight: 700; color: #EAE3D2; text-align: center; max-width: 820px; }}
  .cb-stamp {{
    padding: 14px 36px; border: 7px solid #C8232C; color: #C8232C;
    font-family: 'Bebas Neue', sans-serif; font-size: 62px; letter-spacing: 0.1em;
    text-transform: uppercase; background: rgba(200,35,44,0.12);
  }}
  .cb-circle-stage {{ display: flex; flex-direction: column; align-items: center; gap: 26px; width: 100%; }}
  .cb-num-wrap {{ position: relative; padding: 48px 80px; display: flex; align-items: center; justify-content: center; }}
  .cb-pen-ellipse {{ position: absolute; inset: -16px -34px; width: calc(100% + 68px); height: calc(100% + 32px); }}
  .cb-big-num {{
    position: relative; z-index: 2; font-family: 'Bebas Neue', sans-serif;
    font-size: {148 if is_short else 134}px; line-height: 0.94; color: #F5EFE4; text-align: center;
    letter-spacing: 0.03em;
  }}
  .cb-num-label {{ font-family: 'IBM Plex Mono', monospace; font-size: 28px; color: #C8BCAE; text-transform: uppercase; text-align: center; }}
  .cb-red-bar {{
    padding: 10px 28px; background: #C8232C; color: #F5EFE4;
    font-family: 'Bebas Neue', sans-serif; font-size: 40px; letter-spacing: 0.08em;
  }}
  .cb-paperdoc {{
    position: relative; width: 100%; background: #EAE3D2; color: #1B1612;
    padding: 50px 46px 42px; box-shadow: 0 24px 60px rgba(0,0,0,0.65);
    display: flex; flex-direction: column; gap: 18px;
  }}
  .cb-pushpin {{
    position: absolute; top: 14px; left: 50%; margin-left: -12px; width: 24px; height: 24px;
    border-radius: 50%; background: radial-gradient(circle at 35% 35%, #FF6B6B, #C8232C 65%, #7A1118);
    box-shadow: 0 5px 10px rgba(0,0,0,0.55);
  }}
  .cb-doc-hdr {{
    font-family: 'Bebas Neue', sans-serif; font-size: 44px; letter-spacing: 0.06em;
    border-bottom: 3px solid #1B1612; padding-bottom: 8px;
  }}
  .cb-grey-line {{ height: 14px; background: rgba(27,22,18,0.16); border-radius: 2px; }}
  .cb-grey-line.w90 {{ width: 92%; }} .cb-grey-line.w84 {{ width: 84%; }}
  .cb-grey-line.w76 {{ width: 76%; }} .cb-grey-line.w62 {{ width: 62%; }}
  .cb-doc-real {{ position: relative; padding: 14px 18px; margin: 10px 0; }}
  .cb-doc-hl {{ position: absolute; inset: 0; background: #E5C21B; z-index: 0; }}
  .cb-doc-txt {{
    position: relative; z-index: 1; font-family: 'Playfair Display', Georgia, serif;
    font-size: 36px; font-weight: 800; color: #14100D; line-height: 1.25;
  }}
  .cb-red-tag {{
    display: inline-block; align-self: flex-start; padding: 6px 16px; background: #C8232C; color: #F5EFE4;
    font-family: 'Bebas Neue', sans-serif; font-size: 28px; letter-spacing: 0.08em;
  }}
  .cb-yellow-tag {{
    display: inline-block; align-self: flex-start; padding: 6px 16px; background: #E5C21B; color: #15110E;
    font-family: 'Bebas Neue', sans-serif; font-size: 28px; letter-spacing: 0.08em;
  }}
  .cb-board-panel {{
    position: relative; width: 100%; background: #EAE3D2; color: #1B1612;
    padding: 52px 42px 36px; box-shadow: 0 24px 60px rgba(0,0,0,0.65);
    display: flex; flex-direction: column; gap: 22px;
  }}
  .cb-bar-lbl {{ display: flex; justify-content: space-between; font-size: 28px; font-weight: 800; margin-bottom: 8px; }}
  .cb-bar-track {{ height: 28px; background: rgba(27,22,18,0.14); }}
  .cb-bar-fill {{ height: 100%; background: #2D2621; }}
  .cb-bar-fill.is-hi {{ background: #C8232C; }}
  .cb-split {{ width: 100%; display: flex; flex-direction: {'column' if is_short else 'row'}; gap: 28px; }}
  .cb-exhibit {{
    position: relative; flex: 1; background: #EAE3D2; color: #1B1612;
    padding: 46px 34px 32px; box-shadow: 0 20px 50px rgba(0,0,0,0.6);
  }}
  .cb-exhibit h3 {{ margin: 12px 0; font-family: 'Bebas Neue', sans-serif; font-size: 46px; letter-spacing: 0.03em; }}
  .cb-exhibit p {{ margin: 8px 0; font-size: 25px; font-weight: 700; color: #362E28; }}
  .cb-string-board {{ position: relative; width: 100%; display: flex; flex-direction: column; gap: 24px; padding-left: 34px; }}
  .cb-red-string {{ position: absolute; left: 10px; top: 24px; bottom: 24px; width: 5px; background: #C8232C; box-shadow: 0 0 12px rgba(200,35,44,0.65); }}
  .cb-string-card {{
    position: relative; background: #EAE3D2; color: #1B1612; padding: 30px 30px 24px;
    box-shadow: 0 18px 44px rgba(0,0,0,0.58); display: flex; flex-direction: column; gap: 8px;
  }}
  .cb-string-card strong {{ font-family: 'Bebas Neue', sans-serif; font-size: 44px; letter-spacing: 0.03em; }}
  .cb-string-card p {{ margin: 0; font-size: 24px; font-weight: 600; color: #3E352E; }}
  .cap-layer.cap-cinematic-board {{
    position: absolute; left: {64 if is_short else 160}px; right: {165 if is_short else 160}px;
    bottom: {530 if is_short else 48}px; height: 110px; z-index: 8;
    display: flex; align-items: center; justify-content: center;
  }}
  .cap-cinematic-board .cap-line {{
    position: absolute; display: inline-flex; gap: 14px; padding: 10px 24px;
    background: rgba(11,9,7,0.88); border-bottom: 4px solid #E5C21B;
  }}
  .cap-cinematic-board .cap-word {{
    display: inline-block; font-family: 'Bebas Neue', sans-serif; font-size: {54 if is_short else 44}px;
    letter-spacing: 0.04em; color: #F5EFE4;
  }}
</style>
<script>
(() => {{
  const root = document.getElementById('root');
  const tl = gsap.timeline({{ paused: true }});
  const cam = root.querySelector('#{sid}-cam');
  const main = root.querySelector('#{sid}-main');
  // Continuous smooth documentary board camera glide!
  gsap.set(cam, {{ scale: 1.0, x: 0, y: 0 }});
  tl.to(cam, {{ scale: 1.04, y: -12, duration: {dur:.3f}, ease: 'none' }}, 0);
  if (main) {{
    gsap.set(main, {{ opacity: 0, y: 30 }});
    tl.to(main, {{ opacity: 1, y: 0, duration: 0.42, ease: 'power3.out' }}, 0.06);
  }}
  {extra_js}
  {cap_js}
  tl.seek(0);
  window.__timelines = window.__timelines || {{}};
  window.__timelines["{sid}"] = tl;
}})();
</script>
</template>"""


# ──────────────────────────────────────────────────────────────────────────────
# STYLE 3: KURZGESAGT COSMIC FLAT-VECTOR WORLDS
# ──────────────────────────────────────────────────────────────────────────────

def _build_kurzgesagt_scene(sid, scene, index, total, theme, fmt_spec, caption_style, presenter):
    w, h = fmt_spec["width"], fmt_spec["height"]
    is_short = h > w
    dur = max(1.5, float(scene.get("durationSec") or 4.5))
    scene_start = float(scene.get("startSec") or 0.0)
    vtype = scene.get("visualType") or "hook_hero"
    data = scene.get("data") or {}
    accent = _accent_color(theme, scene.get("accent"))
    kicker = _esc(scene.get("kicker") or "IN A NUTSHELL")
    headline = _esc(scene.get("headline") or "")
    subtext = _esc(scene.get("subtext") or "")
    words = scene.get("words") or []
    cap_html, cap_js = _caption_dom_and_js(sid, "kurzgesagt", caption_style, words, scene_start, dur, theme, is_short)

    # Deterministic starfield dots
    stars = []
    for si in range(36):
        sx = int(((si * 197 + index * 73) % 94) + 3)
        sy = int(((si * 313 + index * 41) % 92) + 4)
        sr = 3 if si % 4 == 0 else 2
        col = "#FFFFFF" if si % 3 else "#A78BFA"
        stars.append(f'<circle cx="{sx}%" cy="{sy}%" r="{sr}" fill="{col}" opacity="{0.35 + (si % 5) * 0.14:.2f}" />')

    # Build flat-vector planetary / glowing orb visual for every visualType
    extra_js = ""
    if vtype == "bar_chart":
        bars = (data.get("bars") or [])[:4]
        orb_cols = ["#38BDF8", "#F472B6", "#FBBF24", "#34D399"]
        rows = []
        for bi, (b, left, pct) in enumerate(_bar_layout(bars)):
            c = "#FBBF24" if b.get("highlight") else orb_cols[bi % len(orb_cols)]
            rows.append(
                f'<div class="kz-bar-item">'
                f'  <div class="kz-bar-meta"><span class="kz-pill" style="background:{c};color:#090D24;">{_esc(b.get("label"))}</span><strong>{_esc(b.get("display"))}</strong></div>'
                f'  <div class="kz-bar-bg"><div class="kz-bar-glow" data-w="{pct}" style="margin-left:{left}%;background:linear-gradient(90deg,{c},#FFFFFF);width:0%;"></div></div>'
                f'</div>'
            )
        visual_html = f'<div class="kz-bars" id="{sid}-vis">{"".join(rows)}</div>'
        extra_js = "root.querySelectorAll('.kz-bar-glow').forEach((el,i)=>tl.to(el,{width:el.dataset.w+'%',duration:0.7,ease:'back.out(1.4)'},0.22+i*0.14));"
    elif vtype == "comparison_split":
        L = data.get("left") or {}
        R = data.get("right") or {}
        visual_html = f"""
        <div class="kz-orbs-split" id="{sid}-vis">
          <div class="kz-orb-col">
            <div class="kz-planet kz-p-rose"><span>{_esc(L.get('badge') or 'A')}</span></div>
            <h3>{_esc(L.get('title'))}</h3>
            {"".join(f'<p>• {_esc(p)}</p>' for p in (L.get('points') or [])[:3])}
          </div>
          <div class="kz-orb-col">
            <div class="kz-planet kz-p-cyan"><span>{_esc(R.get('badge') or 'B')}</span></div>
            <h3>{_esc(R.get('title'))}</h3>
            {"".join(f'<p>• {_esc(p)}</p>' for p in (R.get('points') or [])[:3])}
          </div>
        </div>"""
    elif vtype in ("process_flow", "timeline_steps"):
        raw_items = data.get("events") if vtype == "timeline_steps" else data.get("steps")
        items = (raw_items or [])[:3]
        p_cols = ["kz-p-cyan", "kz-p-rose", "kz-p-gold"]
        nodes = []
        for idx_i, it in enumerate(items):
            tag = _esc(it.get("date") or it.get("tag") or f"0{idx_i + 1}")
            nodes.append(
                f'<div class="kz-node" id="{sid}-n-{idx_i}">'
                f'  <div class="kz-planet-sm {p_cols[idx_i % 3]}">{tag}</div>'
                f'  <div class="kz-node-txt"><strong>{_esc(it.get("title"))}</strong><span>{_esc(it.get("detail"))}</span></div>'
                f'</div>'
            )
        visual_html = f'<div class="kz-orbit-list" id="{sid}-vis">{"".join(nodes)}</div>'
        extra_js = "root.querySelectorAll('.kz-node').forEach((el,i)=>{gsap.set(el,{opacity:0,x:-48,scale:0.9});tl.to(el,{opacity:1,x:0,scale:1,duration:0.45,ease:'back.out(1.6)'},0.18+i*0.2);});"
    else:
        # Glowing flat-vector planet + orbital rings + crisp floating pill readout
        big_val = _esc(data.get("value") or data.get("metric") or data.get("callout") or data.get("highlight") or "★")
        big_sub = _esc(data.get("label") or data.get("quote") or data.get("takeaway") or (data.get("lines") or [""])[0] or subtext)
        cta = _esc(data.get("delta") or data.get("cta") or data.get("attribution") or "")
        visual_html = f"""
        <div class="kz-hero-cosmos" id="{sid}-vis">
          <div class="kz-ring kz-ring-1"></div>
          <div class="kz-ring kz-ring-2"></div>
          <div class="kz-big-planet">
            <div class="kz-crescent"></div>
            <div class="kz-big-val">{big_val}</div>
          </div>
          {f'<div class="kz-hero-tag">{cta}</div>' if cta else ''}
          {f'<p class="kz-hero-note">{big_sub}</p>' if big_sub else ''}
        </div>"""

    return f"""<template>
<div id="root" data-composition-id="{sid}" data-width="{w}" data-height="{h}">
  <svg class="kz-stars" viewBox="0 0 {w} {h}" preserveAspectRatio="none" data-layout-ignore>{"".join(stars)}</svg>
  <div class="kz-wrap">
    <div class="kz-hdr" id="{sid}-hdr">
      <span class="kz-kicker">{kicker} · {index + 1:02d}/{total:02d}</span>
      <h1 class="kz-title">{headline}</h1>
      {f'<p class="kz-sub">{subtext}</p>' if subtext else ''}
    </div>
    <div class="kz-stage">{visual_html}</div>
  </div>
  {cap_html}
</div>
<style>
  #root {{
    position: relative; width: {w}px; height: {h}px; overflow: hidden;
    background: linear-gradient(180deg, #090C24 0%, #141944 55%, #231345 100%);
    color: #F8FAFC; font-family: 'Inter', sans-serif;
  }}
  .kz-stars {{ position: absolute; inset: 0; width: 100%; height: 100%; }}
  .kz-wrap {{
    position: relative; z-index: 2; width: 100%; height: 100%;
    padding: {116 if is_short else 58}px {110 if is_short else 96}px {340 if is_short else 136}px {68 if is_short else 96}px;
    display: flex; flex-direction: column; gap: 24px;
  }}
  .kz-kicker {{
    display: inline-block; padding: 8px 20px; border-radius: 999px;
    background: rgba(56,189,248,0.18); border: 2px solid #38BDF8; color: #7DD3FC;
    font-family: 'JetBrains Mono', monospace; font-size: 20px; font-weight: 800; letter-spacing: 0.1em;
  }}
  .kz-title {{
    margin: 14px 0 0; font-family: 'Outfit', 'Inter', sans-serif;
    font-size: {72 if is_short else 62}px; font-weight: 900; line-height: 1.04; letter-spacing: -0.02em;
  }}
  .kz-sub {{ margin: 10px 0 0; font-size: {28 if is_short else 24}px; color: #C7D2FE; font-weight: 600; }}
  .kz-stage {{ flex: 1; display: flex; align-items: center; justify-content: center; }}
  .kz-hero-cosmos {{ position: relative; display: flex; flex-direction: column; align-items: center; gap: 28px; width: 100%; }}
  .kz-ring {{
    position: absolute; top: 50%; left: 50%; border-radius: 50%; pointer-events: none;
    border: 3px dashed rgba(125,211,252,0.28);
  }}
  .kz-ring-1 {{ width: 470px; height: 470px; margin: -265px 0 0 -235px; }}
  .kz-ring-2 {{ width: 610px; height: 610px; margin: -335px 0 0 -305px; border-color: rgba(244,114,182,0.22); }}
  .kz-big-planet {{
    position: relative; width: 340px; height: 340px; border-radius: 50%; overflow: hidden;
    background: radial-gradient(circle at 72% 30%, #7DD3FC 0%, #38BDF8 45%, #2563EB 100%);
    box-shadow: 0 0 90px rgba(56,189,248,0.45);
    display: flex; align-items: center; justify-content: center;
  }}
  .kz-crescent {{
    position: absolute; inset: 0; border-radius: 50%;
    box-shadow: inset 62px -28px 0 rgba(9,12,36,0.34);
  }}
  .kz-big-val {{
    position: relative; z-index: 2; font-family: 'Outfit', sans-serif; font-size: 76px;
    font-weight: 900; color: #FFFFFF; text-align: center; padding: 0 20px;
    text-shadow: 0 4px 18px rgba(9,12,36,0.45);
  }}
  .kz-hero-tag {{
    padding: 12px 30px; border-radius: 999px; background: #FBBF24; color: #090C24;
    font-family: 'Outfit', sans-serif; font-size: 28px; font-weight: 900;
    box-shadow: 0 0 40px rgba(251,191,36,0.4);
  }}
  .kz-hero-note {{ margin: 0; font-size: 32px; font-weight: 700; text-align: center; max-width: 780px; color: #E0E7FF; }}
  .kz-bars {{ width: 100%; display: flex; flex-direction: column; gap: 30px; }}
  .kz-bar-meta {{ display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; font-size: 32px; font-weight: 900; }}
  .kz-pill {{ padding: 6px 20px; border-radius: 999px; font-size: 22px; font-weight: 900; }}
  .kz-bar-bg {{ height: 34px; border-radius: 999px; background: rgba(255,255,255,0.1); overflow: hidden; }}
  .kz-bar-glow {{ height: 100%; border-radius: 999px; box-shadow: 0 0 24px rgba(56,189,248,0.5); }}
  .kz-orbs-split {{ width: 100%; display: flex; flex-direction: {'column' if is_short else 'row'}; gap: 36px; justify-content: space-around; }}
  .kz-orb-col {{ flex: 1; display: flex; flex-direction: column; align-items: center; text-align: center; gap: 14px; }}
  .kz-planet {{
    width: 170px; height: 170px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
    font-family: 'Outfit', sans-serif; font-size: 28px; font-weight: 900; color: #090C24;
    box-shadow: inset 32px -14px 0 rgba(9,12,36,0.28), 0 0 55px rgba(56,189,248,0.35);
  }}
  .kz-p-rose {{ background: linear-gradient(135deg, #FB7185, #F43F5E); color: #FFF; }}
  .kz-p-cyan {{ background: linear-gradient(135deg, #38BDF8, #34D399); }}
  .kz-p-gold {{ background: linear-gradient(135deg, #FDE047, #F59E0B); }}
  .kz-orb-col h3 {{ margin: 0; font-family: 'Outfit', sans-serif; font-size: 38px; }}
  .kz-orb-col p {{ margin: 0; font-size: 25px; color: #C7D2FE; font-weight: 600; }}
  .kz-orbit-list {{ width: 100%; display: flex; flex-direction: column; gap: 30px; }}
  .kz-node {{ display: flex; align-items: center; gap: 28px; }}
  .kz-planet-sm {{
    flex: none; width: 112px; height: 112px; border-radius: 50%;
    display: flex; align-items: center; justify-content: center;
    font-family: 'JetBrains Mono', monospace; font-size: 24px; font-weight: 900; color: #090C24;
    box-shadow: inset 20px -10px 0 rgba(9,12,36,0.25), 0 0 36px rgba(56,189,248,0.32);
  }}
  .kz-node-txt strong {{ display: block; font-family: 'Outfit', sans-serif; font-size: 38px; margin-bottom: 4px; }}
  .kz-node-txt span {{ font-size: 25px; color: #C7D2FE; font-weight: 600; }}
  .cap-layer.cap-kurzgesagt {{
    position: absolute; left: {64 if is_short else 160}px; right: {165 if is_short else 160}px;
    bottom: {530 if is_short else 48}px; height: 110px; z-index: 8;
    display: flex; align-items: center; justify-content: center;
  }}
  .cap-kurzgesagt .cap-line {{ position: absolute; display: inline-flex; gap: 14px; }}
  .cap-kurzgesagt .cap-word {{
    display: inline-block; font-family: 'Outfit', sans-serif; font-size: {48 if is_short else 40}px;
    font-weight: 900; color: #FFFFFF; text-shadow: 0 4px 18px rgba(9,12,36,0.85);
  }}
</style>
<script>
(() => {{
  const root = document.getElementById('root');
  const tl = gsap.timeline({{ paused: true }});
  const hdr = root.querySelector('#{sid}-hdr');
  const vis = root.querySelector('#{sid}-vis');
  gsap.set(hdr, {{ opacity: 0, y: -26 }});
  tl.to(hdr, {{ opacity: 1, y: 0, duration: 0.4, ease: 'back.out(1.4)' }}, 0.04);
  if (vis) {{
    gsap.set(vis, {{ opacity: 0, scale: 0.86 }});
    tl.to(vis, {{ opacity: 1, scale: 1, duration: 0.55, ease: 'back.out(1.6)' }}, 0.12);
  }}
  root.querySelectorAll('.kz-ring').forEach((r, i) => {{
    tl.to(r, {{ rotation: i === 0 ? 40 : -30, duration: {dur:.3f}, ease: 'none' }}, 0);
  }});
  {extra_js}
  {cap_js}
  tl.seek(0);
  window.__timelines = window.__timelines || {{}};
  window.__timelines["{sid}"] = tl;
}})();
</script>
</template>"""


# ──────────────────────────────────────────────────────────────────────────────
# STYLE 4: DAN KOE MINIMALIST MONOCHROME LINE-ART (Branching Tree + Hairlines)
# ──────────────────────────────────────────────────────────────────────────────

def _build_dan_koe_scene(sid, scene, index, total, theme, fmt_spec, caption_style, presenter):
    w, h = fmt_spec["width"], fmt_spec["height"]
    is_short = h > w
    dur = max(1.5, float(scene.get("durationSec") or 4.5))
    scene_start = float(scene.get("startSec") or 0.0)
    vtype = scene.get("visualType") or "hook_hero"
    headline = _esc((scene.get("headline") or "").lower().rstrip(".") + ".")
    subtext = _esc((scene.get("subtext") or "").lower())
    words = scene.get("words") or []
    cap_html, cap_js = _caption_dom_and_js(sid, "dan-koe", caption_style, words, scene_start, dur, theme, is_short)
    payload = _js({
        "w": w, "h": h, "isShort": is_short, "dur": dur, "seed": index * 13 + 7,
        "vtype": vtype, "data": scene.get("data") or {}, "accent": "#E11D48",
    })

    return f"""<template>
<div id="root" data-composition-id="{sid}" data-width="{w}" data-height="{h}">
  <canvas id="{sid}-canvas" class="dk-canvas" width="{w}" height="{h}" data-layout-ignore></canvas>
  <div class="dk-header" id="{sid}-hdr">
    <div class="dk-index">{index + 1:02d} / {total:02d}</div>
    <h1 class="dk-title">{headline}</h1>
    {f'<p class="dk-sub">{subtext}</p>' if subtext else ''}
  </div>
  {cap_html}
</div>
<style>
  #root {{
    position: relative; width: {w}px; height: {h}px; overflow: hidden;
    background: #09090B; color: #F5F3EE; font-family: 'Inter', sans-serif;
  }}
  .dk-canvas {{ position: absolute; inset: 0; width: {w}px; height: {h}px; display: block; }}
  .dk-header {{
    position: absolute; top: {230 if is_short else 72}px; left: {76 if is_short else 120}px;
    right: {165 if is_short else 120}px; z-index: 4; text-align: center;
  }}
  .dk-index {{
    font-family: 'JetBrains Mono', monospace; font-size: 18px; letter-spacing: 0.24em;
    color: rgba(245,243,238,0.45); margin-bottom: 18px;
  }}
  .dk-title {{
    margin: 0; font-family: 'Playfair Display', Georgia, serif;
    font-size: {64 if is_short else 56}px; font-weight: 500; line-height: 1.12;
    letter-spacing: -0.015em; color: #F5F3EE;
  }}
  .dk-sub {{
    margin: 16px auto 0; font-size: {26 if is_short else 23}px; font-weight: 400;
    color: rgba(245,243,238,0.62); max-width: 780px;
  }}
  .cap-layer.cap-dan-koe {{
    position: absolute; left: 72px; right: {165 if is_short else 100}px; bottom: {530 if is_short else 58}px;
    height: 90px; z-index: 8; display: flex; align-items: center; justify-content: center;
  }}
  .cap-dan-koe .cap-line {{ position: absolute; display: inline-flex; gap: 12px; }}
  .cap-dan-koe .cap-word {{
    display: inline-block; font-family: 'Inter', sans-serif; font-size: {34 if is_short else 30}px;
    font-weight: 400; letter-spacing: 0.02em; color: rgba(245,243,238,0.72);
  }}
</style>
<script>
(() => {{
  const root = document.getElementById('root');
  const canvas = document.getElementById('{sid}-canvas');
  const ctx = canvas.getContext('2d');
  const P = {payload};
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const easeOut = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);

  function mulberry32(a) {{
    return function() {{
      let t = a += 0x6D2B79F5;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }};
  }}

  // Precompute deterministic recursive binary branching tree (Dan Koe signature motif!)
  const rng = mulberry32(P.seed);
  const branches = [];
  const rootX = P.w * 0.5, rootY = P.isShort ? 1320 : 880;
  function grow(x, y, ang, len, depth) {{
    const nx = x + Math.cos(ang) * len, ny = y + Math.sin(ang) * len;
    branches.push({{ x1: x, y1: y, x2: nx, y2: ny, depth }});
    if (depth >= 7) return;
    const spread = 0.28 + rng() * 0.14;
    const shrink = 0.75 + rng() * 0.06;
    grow(nx, ny, ang - spread, len * shrink, depth + 1);
    grow(nx, ny, ang + spread, len * shrink, depth + 1);
  }}
  grow(rootX, rootY, -Math.PI / 2, P.isShort ? 210 : 145, 0);

  function draw(t) {{
    ctx.fillStyle = '#09090B';
    ctx.fillRect(0, 0, P.w, P.h);
    const prog = easeOut(t / Math.min(2.4, P.dur * 0.72));
    const d = P.data || {{}};

    if (P.vtype === 'bar_chart' && Array.isArray(d.bars) && d.bars.length) {{
      const bars = d.bars.slice(0, 4);
      const maxV = Math.max(...bars.map(b => Number(b.value) || 1), 1);
      const x0 = P.w * 0.16, bw = P.w * 0.68, baseY = P.isShort ? 1240 : 810, maxH = P.isShort ? 520 : 380;
      ctx.strokeStyle = 'rgba(245,243,238,0.22)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x0, baseY); ctx.lineTo(x0 + bw, baseY); ctx.stroke();
      bars.forEach((b, i) => {{
        const cx = x0 + ((i + 0.5) / bars.length) * bw;
        const hBar = (Number(b.value) / maxV) * maxH * easeOut((t - i * 0.15) / 0.8);
        ctx.strokeStyle = b.highlight ? '#FFFFFF' : 'rgba(245,243,238,0.45)';
        ctx.lineWidth = b.highlight ? 3 : 1.5;
        ctx.beginPath(); ctx.moveTo(cx, baseY); ctx.lineTo(cx, baseY - hBar); ctx.stroke();
        ctx.beginPath(); ctx.arc(cx, baseY - hBar, b.highlight ? 9 : 5, 0, Math.PI * 2);
        ctx.fillStyle = b.highlight ? P.accent : '#F5F3EE'; ctx.fill();
        ctx.fillStyle = '#F5F3EE'; ctx.textAlign = 'center';
        ctx.font = '500 28px "JetBrains Mono", monospace';
        ctx.fillText(String(b.display || b.value), cx, baseY - hBar - 26);
        ctx.fillStyle = 'rgba(245,243,238,0.55)'; ctx.font = '400 22px "Inter", sans-serif';
        ctx.fillText(String(b.label || '').toLowerCase(), cx, baseY + 38);
      }});
      return;
    }}

    if (P.vtype === 'stat_counter') {{
      const cx = P.w * 0.5, cy = P.isShort ? 920 : 590;
      for (let i = 1; i <= 5; i++) {{
        ctx.beginPath();
        ctx.arc(cx, cy, (70 + i * 58) * prog, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(245,243,238,${{0.28 - i * 0.045}})`;
        ctx.lineWidth = 1.5; ctx.stroke();
      }}
      ctx.fillStyle = '#F5F3EE'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '500 132px "Playfair Display", Georgia, serif';
      ctx.fillText(String(d.value || '10×'), cx, cy - 12);
      ctx.fillStyle = 'rgba(245,243,238,0.6)'; ctx.font = '400 28px "Inter", sans-serif';
      ctx.fillText(String(d.label || d.unit || '').toLowerCase(), cx, cy + 78);
      return;
    }}

    // Default signature Dan Koe branching hairline tree + glowing tips + pulse ring
    const maxDepth = prog * 7.8;
    for (const br of branches) {{
      const local = clamp(maxDepth - br.depth, 0, 1);
      if (local <= 0) continue;
      const ex = br.x1 + (br.x2 - br.x1) * local;
      const ey = br.y1 + (br.y2 - br.y1) * local;
      ctx.beginPath(); ctx.moveTo(br.x1, br.y1); ctx.lineTo(ex, ey);
      ctx.strokeStyle = `rgba(245,243,238,${{Math.max(0.16, 0.88 - br.depth * 0.09)}})`;
      ctx.lineWidth = Math.max(0.9, 2.6 - br.depth * 0.26);
      ctx.stroke();
      if (br.depth === 7 && local > 0.85) {{
        ctx.beginPath(); ctx.arc(ex, ey, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = '#FFFFFF'; ctx.fill();
      }}
    }}
    // Luminous root dot + expanding pulse ring
    ctx.beginPath(); ctx.arc(rootX, rootY, 7, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF'; ctx.fill();
    const ringR = 16 + ((t * 55) % 95);
    ctx.beginPath(); ctx.arc(rootX, rootY, ringR, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(225,29,72,${{Math.max(0, 0.65 - ringR / 150)}})`;
    ctx.lineWidth = 2; ctx.stroke();

    // If process/timeline/comparison/quote/code, render crisp hairline text readout cleanly below headline
    const lines = [];
    if (d.steps) d.steps.slice(0, 3).forEach(s => lines.push(`${{s.tag || '·'}}  ${{(s.title || '').toLowerCase()}}`));
    else if (d.events) d.events.slice(0, 3).forEach(e => lines.push(`${{e.date || '·'}}  ${{(e.title || '').toLowerCase()}}`));
    else if (d.left && d.right) {{ lines.push(`before — ${{(d.left.title || '').toLowerCase()}}`); lines.push(`after  — ${{(d.right.title || '').toLowerCase()}}`); }}
    else if (d.lines) d.lines.slice(0, 3).forEach(l => lines.push(l));
    else if (d.quote) lines.push(`“${{String(d.quote).toLowerCase().slice(0, 68)}}”`);
    if (lines.length) {{
      ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(245,243,238,0.88)';
      ctx.font = '400 28px "JetBrains Mono", monospace';
      lines.forEach((ln, i) => ctx.fillText(ln, P.w * 0.5, (P.isShort ? 530 : 310) + i * 54));
    }}
  }}

  const tl = gsap.timeline({{ paused: true }});
  const anim = {{ t: 0 }};
  tl.to(anim, {{ t: P.dur, duration: P.dur, ease: 'none', onUpdate: () => draw(anim.t) }}, 0);
  const hdr = root.querySelector('#{sid}-hdr');
  gsap.set(hdr, {{ opacity: 0, filter: 'blur(10px)' }});
  tl.to(hdr, {{ opacity: 1, filter: 'blur(0px)', duration: 0.65, ease: 'power2.out' }}, 0.08);
  {cap_js}
  draw(0);
  tl.seek(0);
  window.__timelines = window.__timelines || {{}};
  window.__timelines["{sid}"] = tl;
}})();
</script>
</template>"""


# ──────────────────────────────────────────────────────────────────────────────
# STYLE 5: FIRESHIP KINETIC TECH (Motion Blur + Syntax Code + Glowing Curves)
# ──────────────────────────────────────────────────────────────────────────────

def _build_fireship_tech_scene(sid, scene, index, total, theme, fmt_spec, caption_style, presenter):
    w, h = fmt_spec["width"], fmt_spec["height"]
    is_short = h > w
    dur = max(1.5, float(scene.get("durationSec") or 4.5))
    scene_start = float(scene.get("startSec") or 0.0)
    vtype = scene.get("visualType") or "hook_hero"
    data = scene.get("data") or {}
    accent = _accent_color(theme, scene.get("accent"))
    kicker = _esc(scene.get("kicker") or "SYSTEMS")
    headline = _esc(scene.get("headline") or "")
    subtext = _esc(scene.get("subtext") or "")
    words = scene.get("words") or []
    cap_html, cap_js = _caption_dom_and_js(sid, "fireship-tech", caption_style, words, scene_start, dur, theme, is_short)

    extra_js = ""
    if vtype == "code_terminal":
        lines = (data.get("lines") or ["$ deploy --fast"])[:6]
        hi = int(data.get("highlightLine") or 0)
        rows = "".join(
            f'<div class="fs-code-ln {"is-hi" if i == hi else ""}" id="{sid}-cl-{i}">'
            f'<span class="fs-lno">{i + 1:02d}</span><span>{_esc(ln)}</span></div>'
            for i, ln in enumerate(lines)
        )
        vis_html = f"""
        <div class="fs-code" id="{sid}-vis">
          <div class="fs-code-hdr">{_esc(data.get('filename') or 'engine.ts')} <span>● LIVE</span></div>
          {rows}
        </div>"""
        extra_js = """
        root.querySelectorAll('.fs-code-ln').forEach((el, i) => {
          gsap.set(el, { opacity: 0, x: -24 });
          tl.to(el, { opacity: 1, x: 0, duration: 0.24, ease: 'power3.out' }, 0.14 + i * 0.14);
        });"""
    elif vtype == "bar_chart":
        bars = (data.get("bars") or [])[:4]
        items = []
        for bi, (b, left, pct) in enumerate(_bar_layout(bars)):
            hi = "is-hi" if b.get("highlight") else ""
            items.append(
                f'<div class="fs-bar-row">'
                f'  <div class="fs-bar-lbl"><span>{_esc(b.get("label"))}</span><strong class="{hi}">{_esc(b.get("display"))}</strong></div>'
                f'  <div class="fs-bar-rail"><div class="fs-bar-beam {hi}" data-w="{pct}" style="margin-left:{left}%;width:0%;"></div></div>'
                f'</div>'
            )
        vis_html = f'<div class="fs-bars" id="{sid}-vis">{"".join(items)}</div>'
        extra_js = "root.querySelectorAll('.fs-bar-beam').forEach((el,i)=>tl.to(el,{width:el.dataset.w+'%',duration:0.55,ease:'expo.out'},0.18+i*0.12));"
    elif vtype == "line_chart":
        pts = (data.get("points") or [])[:6]
        vals = [float(p.get("value") or 0) for p in pts] or [10, 45, 95]
        lo, hi = min(vals), max(vals)
        span = max(1.0, hi - lo)
        svg_w, svg_h = 840, 380
        coords = [
            (round(44 + (i / max(1, len(vals) - 1)) * (svg_w - 88), 1),
             round((svg_h - 60) - ((v - lo) / span) * (svg_h - 110), 1), pts[i])
            for i, v in enumerate(vals)
        ]
        path_d = " ".join(f"{'M' if i == 0 else 'L'} {c[0]} {c[1]}" for i, c in enumerate(coords))
        area_d = f"{path_d} L {coords[-1][0]} {svg_h - 54} L {coords[0][0]} {svg_h - 54} Z"
        labels = "".join(
            f'<text x="{c[0]}" y="{svg_h - 16}" text-anchor="middle" fill="#94A3B8" font-family="JetBrains Mono, monospace" font-size="20" font-weight="700">{_esc(c[2].get("label"))}</text>'
            for c in coords
        )
        vis_html = f"""
        <div class="fs-chart" id="{sid}-vis">
          <div class="fs-callout">{_esc(data.get('callout') or '')}</div>
          <svg viewBox="0 0 {svg_w} {svg_h}" class="fs-svg">
            <defs>
              <linearGradient id="{sid}-g" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#38BDF8" stop-opacity="0.42"/><stop offset="100%" stop-color="#38BDF8" stop-opacity="0"/>
              </linearGradient>
            </defs>
            <path d="{area_d}" fill="url(#{sid}-g)" />
            <path id="{sid}-curve" d="{path_d}" fill="none" stroke="#38BDF8" stroke-width="7" stroke-dasharray="1600" stroke-dashoffset="1600" stroke-linecap="round" stroke-linejoin="round" />
            <circle cx="{coords[-1][0]}" cy="{coords[-1][1]}" r="12" fill="#10B981" stroke="#FFFFFF" stroke-width="4" />
            {labels}
          </svg>
        </div>"""
        extra_js = f"tl.to('#{sid}-curve', {{ strokeDashoffset: 0, duration: 1.0, ease: 'expo.out' }}, 0.16);"
    elif vtype == "comparison_split":
        L = data.get("left") or {}
        R = data.get("right") or {}
        vis_html = f"""
        <div class="fs-split" id="{sid}-vis">
          <div class="fs-col fs-col-bad">
            <div class="fs-tag">{_esc(L.get('badge') or 'OLD')}</div>
            <h3>{_esc(L.get('title'))}</h3>
            {"".join(f'<p>— {_esc(p)}</p>' for p in (L.get('points') or [])[:3])}
          </div>
          <div class="fs-col fs-col-good">
            <div class="fs-tag">{_esc(R.get('badge') or 'NEW')}</div>
            <h3>{_esc(R.get('title'))}</h3>
            {"".join(f'<p>+ {_esc(p)}</p>' for p in (R.get('points') or [])[:3])}
          </div>
        </div>"""
    elif vtype in ("process_flow", "timeline_steps"):
        raw_items = data.get("events") if vtype == "timeline_steps" else data.get("steps")
        items = (raw_items or [])[:3]
        vis_html = '<div class="fs-flow" id="{sid}-vis">' + "".join(
            f'<div class="fs-step"><span class="fs-step-id">{_esc(it.get("date") or it.get("tag") or f"0{i+1}")}</span>'
            f'<div><strong>{_esc(it.get("title"))}</strong><p>{_esc(it.get("detail"))}</p></div></div>'
            for i, it in enumerate(items)
        ) + "</div>"
        vis_html = vis_html.replace("{sid}", sid)
        extra_js = "root.querySelectorAll('.fs-step').forEach((el,i)=>{gsap.set(el,{opacity:0,x:-36});tl.to(el,{opacity:1,x:0,duration:0.3,ease:'expo.out'},0.15+i*0.18);});"
    else:
        mega = _esc(data.get("value") or data.get("metric") or data.get("highlight") or "01")
        note = _esc(data.get("label") or data.get("quote") or data.get("takeaway") or subtext)
        pill = _esc(data.get("delta") or data.get("cta") or data.get("attribution") or "")
        vis_html = f"""
        <div class="fs-kinetic" id="{sid}-vis">
          <div class="fs-mega">{mega}</div>
          {f'<div class="fs-pill">{pill}</div>' if pill else ''}
          {f'<p class="fs-note">{note}</p>' if note else ''}
        </div>"""

    return f"""<template>
<div id="root" data-composition-id="{sid}" data-width="{w}" data-height="{h}">
  <div class="fs-grid" data-layout-ignore></div>
  <div class="fs-glow" data-layout-ignore></div>
  <div class="fs-wrap">
    <div class="fs-hdr" id="{sid}-hdr">
      <div class="fs-kicker"><span>// {kicker}</span><span>{index + 1:02d}/{total:02d}</span></div>
      <h1 class="fs-title">{headline}</h1>
      {f'<p class="fs-sub">{subtext}</p>' if subtext else ''}
    </div>
    <div class="fs-stage">{vis_html}</div>
  </div>
  {cap_html}
</div>
<style>
  #root {{
    position: relative; width: {w}px; height: {h}px; overflow: hidden;
    background: #05080F; color: #F8FAFC; font-family: 'Inter', sans-serif;
  }}
  .fs-grid {{
    position: absolute; inset: 0;
    background-image: linear-gradient(rgba(56,189,248,0.08) 1px, transparent 1px), linear-gradient(90deg, rgba(56,189,248,0.08) 1px, transparent 1px);
    background-size: 64px 64px;
    mask-image: radial-gradient(circle at 50% 45%, #000 30%, transparent 82%);
  }}
  .fs-glow {{
    position: absolute; top: 18%; left: 50%; width: 780px; height: 780px; margin-left: -390px; border-radius: 50%;
    background: radial-gradient(circle, rgba(56,189,248,0.22) 0%, rgba(16,185,129,0.08) 45%, transparent 72%);
  }}
  .fs-wrap {{
    position: relative; z-index: 2; width: 100%; height: 100%;
    padding: {118 if is_short else 58}px {110 if is_short else 96}px {340 if is_short else 136}px {68 if is_short else 96}px;
    display: flex; flex-direction: column; gap: 26px;
  }}
  .fs-kicker {{
    display: flex; justify-content: space-between; font-family: 'JetBrains Mono', monospace;
    font-size: 20px; font-weight: 800; letter-spacing: 0.14em; color: #38BDF8; text-transform: uppercase;
  }}
  .fs-title {{
    margin: 12px 0 0; font-family: 'Bricolage Grotesque', 'Inter', sans-serif;
    font-size: {76 if is_short else 66}px; font-weight: 900; line-height: 0.98; letter-spacing: -0.035em;
    background: linear-gradient(180deg, #FFFFFF 35%, #94A3B8 100%);
    -webkit-background-clip: text; -webkit-text-fill-color: transparent;
  }}
  .fs-sub {{ margin: 12px 0 0; font-size: {28 if is_short else 24}px; color: #94A3B8; font-weight: 600; }}
  .fs-stage {{ flex: 1; display: flex; align-items: center; justify-content: center; }}
  .fs-kinetic {{ display: flex; flex-direction: column; align-items: center; text-align: center; gap: 22px; }}
  .fs-mega {{
    font-family: 'Bricolage Grotesque', sans-serif; font-size: {164 if is_short else 150}px;
    font-weight: 900; line-height: 0.94; letter-spacing: -0.04em; color: #38BDF8;
    text-shadow: 0 0 60px rgba(56,189,248,0.55);
  }}
  .fs-pill {{
    padding: 10px 26px; border-radius: 999px; background: rgba(16,185,129,0.16);
    border: 2px solid #10B981; color: #34D399; font-family: 'JetBrains Mono', monospace;
    font-size: 26px; font-weight: 800;
  }}
  .fs-note {{ margin: 0; font-size: 34px; font-weight: 700; color: #E2E8F0; max-width: 820px; }}
  .fs-code {{
    width: 100%; border-left: 4px solid #38BDF8; padding: 12px 0 12px 26px;
    background: linear-gradient(90deg, rgba(14,23,41,0.85), rgba(14,23,41,0.25));
  }}
  .fs-code-hdr {{
    display: flex; justify-content: space-between; font-family: 'JetBrains Mono', monospace;
    font-size: 20px; color: #64748B; margin-bottom: 18px;
  }}
  .fs-code-hdr span {{ color: #10B981; }}
  .fs-code-ln {{
    display: flex; gap: 20px; font-family: 'JetBrains Mono', monospace; font-size: 27px;
    padding: 12px 16px; color: #CBD5E1;
  }}
  .fs-code-ln.is-hi {{ background: rgba(56,189,248,0.16); color: #38BDF8; font-weight: 800; }}
  .fs-lno {{ color: #475569; }}
  .fs-bars {{ width: 100%; display: flex; flex-direction: column; gap: 28px; }}
  .fs-bar-lbl {{ display: flex; justify-content: space-between; font-size: 30px; font-weight: 800; margin-bottom: 10px; }}
  .fs-bar-lbl strong.is-hi {{ color: #38BDF8; }}
  .fs-bar-rail {{ height: 22px; background: rgba(148,163,184,0.14); overflow: hidden; }}
  .fs-bar-beam {{ height: 100%; background: #475569; }}
  .fs-bar-beam.is-hi {{ background: linear-gradient(90deg, #38BDF8, #10B981); box-shadow: 0 0 28px rgba(56,189,248,0.7); }}
  .fs-chart {{ width: 100%; }}
  .fs-callout {{ font-family: 'JetBrains Mono', monospace; font-size: 36px; font-weight: 900; color: #10B981; margin-bottom: 12px; }}
  .fs-svg {{ width: 100%; height: auto; display: block; }}
  .fs-split {{ width: 100%; display: flex; flex-direction: {'column' if is_short else 'row'}; gap: 28px; }}
  .fs-col {{ flex: 1; padding: 26px 30px; border-left: 5px solid #F43F5E; background: rgba(244,63,94,0.06); }}
  .fs-col-good {{ border-left-color: #10B981; background: rgba(16,185,129,0.08); }}
  .fs-tag {{ font-family: 'JetBrains Mono', monospace; font-size: 18px; font-weight: 800; color: #94A3B8; letter-spacing: 0.14em; }}
  .fs-col h3 {{ margin: 8px 0 14px; font-size: 40px; font-family: 'Bricolage Grotesque', sans-serif; }}
  .fs-col p {{ margin: 8px 0; font-size: 26px; color: #E2E8F0; font-weight: 600; }}
  .fs-flow {{ width: 100%; display: flex; flex-direction: column; gap: 24px; }}
  .fs-step {{
    display: flex; align-items: center; gap: 26px; padding: 22px 26px;
    border-left: 4px solid #38BDF8; background: linear-gradient(90deg, rgba(56,189,248,0.12), transparent);
  }}
  .fs-step-id {{ font-family: 'JetBrains Mono', monospace; font-size: 30px; font-weight: 900; color: #38BDF8; }}
  .fs-step strong {{ display: block; font-size: 36px; font-family: 'Bricolage Grotesque', sans-serif; }}
  .fs-step p {{ margin: 4px 0 0; font-size: 24px; color: #94A3B8; }}
  .cap-layer.cap-fireship-tech {{
    position: absolute; left: {64 if is_short else 160}px; right: {165 if is_short else 160}px;
    bottom: {530 if is_short else 48}px; height: 120px; z-index: 8;
    display: flex; align-items: center; justify-content: center;
  }}
  .cap-fireship-tech .cap-line {{ position: absolute; display: inline-flex; gap: 26px; }}
  .cap-fireship-tech .cap-word {{
    display: inline-block; font-family: 'Bricolage Grotesque', sans-serif;
    font-size: {64 if is_short else 52}px; font-weight: 900; text-transform: uppercase;
    color: #FFFFFF; -webkit-text-stroke: 3px #05080F; paint-order: stroke fill;
    text-shadow: 0 6px 24px rgba(56,189,248,0.45);
  }}
</style>
<script>
(() => {{
  const root = document.getElementById('root');
  const tl = gsap.timeline({{ paused: true }});
  const hdr = root.querySelector('#{sid}-hdr');
  const vis = root.querySelector('#{sid}-vis');
  gsap.set(hdr, {{ opacity: 0, scale: 1.14 }});
  tl.to(hdr, {{ opacity: 1, scale: 1, duration: 0.32, ease: 'expo.out' }}, 0.02);
  if (vis) {{
    gsap.set(vis, {{ opacity: 0, y: 36, scale: 0.94 }});
    tl.to(vis, {{ opacity: 1, y: 0, scale: 1, duration: 0.42, ease: 'expo.out' }}, 0.1);
  }}
  {extra_js}
  {cap_js}
  tl.seek(0);
  window.__timelines = window.__timelines || {{}};
  window.__timelines["{sid}"] = tl;
}})();
</script>
</template>"""


# ──────────────────────────────────────────────────────────────────────────────
# STYLE 6: 3D ISOMETRIC EXPLODED BREAKDOWN (True CSS 3D Stacked Layers + Pins)
# ──────────────────────────────────────────────────────────────────────────────

def _build_3d_breakdown_scene(sid, scene, index, total, theme, fmt_spec, caption_style, presenter):
    w, h = fmt_spec["width"], fmt_spec["height"]
    is_short = h > w
    dur = max(1.5, float(scene.get("durationSec") or 4.5))
    scene_start = float(scene.get("startSec") or 0.0)
    vtype = scene.get("visualType") or "hook_hero"
    data = scene.get("data") or {}
    kicker = _esc(scene.get("kicker") or "EXPLODED VIEW")
    headline = _esc(scene.get("headline") or "")
    subtext = _esc(scene.get("subtext") or "")
    words = scene.get("words") or []
    cap_html, cap_js = _caption_dom_and_js(sid, "3d-breakdown", caption_style, words, scene_start, dur, theme, is_short)

    # Extract 3-4 concrete exploded layers from ANY visualType so every scene becomes a tactile 3D stack!
    layers = []
    if vtype == "bar_chart" and data.get("bars"):
        for b in data["bars"][:4]:
            layers.append((str(b.get("label") or "Layer"), str(b.get("display") or b.get("value")), bool(b.get("highlight"))))
    elif vtype == "line_chart" and data.get("points"):
        for pt in data["points"][:4]:
            layers.append((str(pt.get("label") or "Stage"), str(pt.get("display") or pt.get("value")), False))
        if layers:
            layers[-1] = (layers[-1][0], layers[-1][1], True)
    elif vtype == "comparison_split":
        L, R = data.get("left") or {}, data.get("right") or {}
        layers = [
            (str(L.get("title") or "Legacy Layer"), ", ".join((L.get("points") or [])[:2])[:42], False),
            ("Bottleneck", "Latency & friction boundary", False),
            (str(R.get("title") or "Next-Gen Layer"), ", ".join((R.get("points") or [])[:2])[:42], True),
        ]
    elif vtype == "process_flow" and data.get("steps"):
        for i, s in enumerate(data["steps"][:4]):
            layers.append((str(s.get("title") or f"Layer {i+1}"), str(s.get("detail") or s.get("tag") or ""), i == len(data["steps"][:4]) - 1))
    elif vtype == "timeline_steps" and data.get("events"):
        for i, e in enumerate(data["events"][:4]):
            layers.append((f"{e.get('date', '')} · {e.get('title', '')}".strip(" ·"), str(e.get("detail") or ""), i == len(data["events"][:4]) - 1))
    elif vtype == "code_terminal" and data.get("lines"):
        hi = int(data.get("highlightLine") or 0)
        for i, ln in enumerate(data["lines"][:4]):
            layers.append((f"LINE 0{i+1}", str(ln)[:40], i == hi))
    else:
        val = str(data.get("value") or data.get("metric") or data.get("highlight") or "CORE")
        lbl = str(data.get("label") or data.get("quote") or data.get("takeaway") or subtext or headline)
        delta = str(data.get("delta") or data.get("cta") or data.get("attribution") or "Active Layer")
        layers = [
            ("SURFACE", headline[:34], False),
            (val[:22], lbl[:44], True),
            ("OUTPUT", delta[:40], False),
        ]

    slab_colors = [
        ("rgba(167,139,250,0.22)", "#A78BFA"),
        ("rgba(56,189,248,0.22)", "#38BDF8"),
        ("rgba(52,211,153,0.22)", "#34D399"),
        ("rgba(245,158,11,0.22)", "#F59E0B"),
    ]
    slabs_html = []
    callouts_html = []
    for li, (title, note, is_hi) in enumerate(layers):
        bg_c, rim_c = ("rgba(167,139,250,0.34)", "#C4B5FD") if is_hi else slab_colors[li % len(slab_colors)]
        slabs_html.append(
            f'<div class="iso-slab" id="{sid}-slab-{li}" style="background:{bg_c};border-color:{rim_c};">'
            f'  <span class="iso-slab-idx" style="color:{rim_c};">0{li + 1}</span>'
            f'  <span class="iso-slab-name">{_esc(title[:22])}</span>'
            f'</div>'
        )
        callouts_html.append(
            f'<div class="iso-callout" id="{sid}-co-{li}">'
            f'  <span class="iso-pin" style="background:{rim_c};"></span>'
            f'  <span class="iso-line" style="background:{rim_c};"></span>'
            f'  <div class="iso-meta">'
            f'    <strong style="color:{rim_c};">0{li + 1} · {_esc(title[:30])}</strong>'
            f'    <span>{_esc(note[:48])}</span>'
            f'  </div>'
            f'</div>'
        )

    return f"""<template>
<div id="root" data-composition-id="{sid}" data-width="{w}" data-height="{h}">
  <div class="iso-bg-grid" data-layout-ignore></div>
  <div class="iso-wrap">
    <div class="iso-hdr" id="{sid}-hdr">
      <div class="iso-kicker">{kicker} · ISOMETRIC SPEC {index + 1:02d}/{total:02d}</div>
      <h1 class="iso-title">{headline}</h1>
      {f'<p class="iso-sub">{subtext}</p>' if subtext else ''}
    </div>
    <div class="iso-stage">
      <div class="iso-scene" data-layout-ignore>
        <div class="iso-stack" id="{sid}-stack">
          {"".join(slabs_html)}
        </div>
      </div>
      <div class="iso-callouts">
        {"".join(callouts_html)}
      </div>
    </div>
  </div>
  {cap_html}
</div>
<style>
  #root {{
    position: relative; width: {w}px; height: {h}px; overflow: hidden;
    background: radial-gradient(circle at 38% 42%, #151E36 0%, #080B14 72%);
    color: #F8FAFC; font-family: 'Inter', sans-serif;
  }}
  .iso-bg-grid {{
    position: absolute; inset: 0;
    background-image: radial-gradient(rgba(167,139,250,0.16) 1.5px, transparent 1.5px);
    background-size: 40px 40px;
  }}
  .iso-wrap {{
    position: relative; z-index: 2; width: 100%; height: 100%;
    padding: {116 if is_short else 58}px {106 if is_short else 92}px {340 if is_short else 136}px {68 if is_short else 92}px;
    display: flex; flex-direction: column; gap: 20px;
  }}
  .iso-kicker {{
    font-family: 'JetBrains Mono', monospace; font-size: 20px; font-weight: 800;
    letter-spacing: 0.14em; color: #A78BFA; text-transform: uppercase;
  }}
  .iso-title {{
    margin: 10px 0 0; font-family: 'Outfit', sans-serif;
    font-size: {68 if is_short else 60}px; font-weight: 900; line-height: 1.04; letter-spacing: -0.025em;
  }}
  .iso-sub {{ margin: 8px 0 0; font-size: {26 if is_short else 23}px; color: #94A3B8; font-weight: 600; }}
  .iso-stage {{
    flex: 1; display: flex; flex-direction: {'column' if is_short else 'row'};
    align-items: center; justify-content: center; gap: {24 if is_short else 48}px;
  }}
  .iso-scene {{
    width: {520 if is_short else 620}px; height: {420 if is_short else 480}px;
    perspective: 1100px; display: flex; align-items: center; justify-content: center;
  }}
  .iso-stack {{
    position: relative; width: {340 if is_short else 380}px; height: {220 if is_short else 240}px;
    transform-style: preserve-3d;
  }}
  .iso-slab {{
    position: absolute; inset: 0; border-radius: 24px; border: 3px solid #A78BFA;
    box-shadow: 0 22px 45px rgba(0,0,0,0.52), inset 0 0 28px rgba(255,255,255,0.08);
    display: flex; flex-direction: column; justify-content: space-between; padding: 24px 28px;
    backdrop-filter: blur(4px);
  }}
  .iso-slab-idx {{ font-family: 'JetBrains Mono', monospace; font-size: 22px; font-weight: 900; }}
  .iso-slab-name {{ font-family: 'Outfit', sans-serif; font-size: 30px; font-weight: 900; color: #FFFFFF; }}
  .iso-callouts {{ flex: 1; width: 100%; display: flex; flex-direction: column; gap: 20px; }}
  .iso-callout {{ display: flex; align-items: center; gap: 14px; }}
  .iso-pin {{ width: 14px; height: 14px; border-radius: 50%; flex: none; }}
  .iso-line {{ width: 42px; height: 3px; flex: none; }}
  .iso-meta strong {{ display: block; font-family: 'JetBrains Mono', monospace; font-size: 26px; font-weight: 800; }}
  .iso-meta span {{ display: block; font-size: 22px; color: #CBD5E1; margin-top: 2px; }}
  .cap-layer.cap-3d-breakdown {{
    position: absolute; left: {64 if is_short else 160}px; right: {165 if is_short else 160}px;
    bottom: {530 if is_short else 48}px; height: 110px; z-index: 8;
    display: flex; align-items: center; justify-content: center;
  }}
  .cap-3d-breakdown .cap-line {{ position: absolute; display: inline-flex; gap: 14px; }}
  .cap-3d-breakdown .cap-word {{
    display: inline-block; font-family: 'Outfit', sans-serif; font-size: {48 if is_short else 40}px;
    font-weight: 900; color: #F8FAFC; text-shadow: 0 4px 18px rgba(0,0,0,0.85);
  }}
</style>
<script>
(() => {{
  const root = document.getElementById('root');
  const tl = gsap.timeline({{ paused: true }});
  const stack = root.querySelector('#{sid}-stack');
  const hdr = root.querySelector('#{sid}-hdr');
  gsap.set(hdr, {{ opacity: 0, y: -20 }});
  tl.to(hdr, {{ opacity: 1, y: 0, duration: 0.35, ease: 'power3.out' }}, 0.02);

  // Orbiting 3D isometric camera sweep + Z-depth slab explosion!
  gsap.set(stack, {{ rotateX: 56, rotateZ: -42 }});
  tl.to(stack, {{ rotateX: 50, rotateZ: -28, duration: {dur:.3f}, ease: 'none' }}, 0);
  const slabs = root.querySelectorAll('.iso-slab');
  const gap = {76 if is_short else 92};
  const mid = (slabs.length - 1) / 2;
  slabs.forEach((el, i) => {{
    const targetZ = (mid - i) * gap;
    gsap.set(el, {{ z: 0, opacity: 0.2 }});
    tl.to(el, {{ z: targetZ, opacity: 1, duration: 0.85, ease: 'back.out(1.4)' }}, 0.12 + i * 0.1);
  }});
  root.querySelectorAll('.iso-callout').forEach((el, i) => {{
    gsap.set(el, {{ opacity: 0, x: 34 }});
    tl.to(el, {{ opacity: 1, x: 0, duration: 0.38, ease: 'power3.out' }}, 0.35 + i * 0.14);
  }});
  {cap_js}
  tl.seek(0);
  window.__timelines = window.__timelines || {{}};
  window.__timelines["{sid}"] = tl;
}})();
</script>
</template>"""


# ──────────────────────────────────────────────────────────────────────────────
# STYLE 8: EDITORIAL STORY REEL (DfiUf4-sfTR — Zero Chrome, Full-Bleed Beige/Dark Cuts)
# ──────────────────────────────────────────────────────────────────────────────

def _build_editorial_reel_scene(sid, scene, index, total, theme, fmt_spec, caption_style, presenter):
    """Full-bleed modern editorial story reel (warm beige #E4DFD3 giant pie/article sweeps + dark #0D0E12 studio visuals)."""
    w, h = fmt_spec["width"], fmt_spec["height"]
    is_short = h > w
    dur = max(1.5, float(scene.get("durationSec") or 5.5))
    scene_start = float(scene.get("startSec") or 0.0)
    vtype = scene.get("visualType") or "hook_hero"
    headline = _esc(scene.get("headline") or "")
    subtext = _esc(scene.get("subtext") or "")
    words = scene.get("words") or []
    data = scene.get("data") or {}
    cap_html, cap_js = _caption_dom_and_js(sid, "editorial-reel", caption_style, words, scene_start, dur, theme, is_short)

    is_dark = vtype in ("hook_hero", "code_terminal", "process_flow", "takeaway_close")
    bg_hex = "#0D0E12" if is_dark else "#E4DFD3"
    accent_hex = theme.get("accent") or "#F06A00"
    is_custom_dark = theme.get("mode") == "dark"
    if is_custom_dark:
        is_dark = True
        bg_hex = theme.get("bg") or "#0B1020"
    fg_hex = "#F5F3EE" if is_dark else "#17191E"
    muted_hex = "rgba(245,243,238,0.68)" if is_dark else "rgba(23,25,30,0.62)"

    # Build clean full-bleed center stage honoring structured scene data
    if vtype == "quote_callout":
        quote_txt = _esc(data.get("quote") or scene.get("narration") or headline)
        hl_txt = _esc(data.get("highlight") or headline)
        attr = _esc(data.get("attribution") or subtext or "REPORT")
        stage_html = f"""
  <div class="er-paper" id="{sid}-stage">
    <div class="er-paper-meta">{attr}</div>
    <h1 class="er-paper-head">{headline}</h1>
    <div class="er-paper-body">
      <p class="er-paper-copy">{quote_txt}</p>
      <div class="er-hl-wrap"><span class="er-hl-bar" id="{sid}-hl"></span><span class="er-hl-txt">{hl_txt}</span></div>
    </div>
  </div>"""
    elif vtype in ("stat_counter", "bar_chart", "line_chart"):
        rows = data.get("bars") or data.get("points") or [{}]
        raw_val = str(data.get("value") or rows[-1].get("display") or "")
        unit = data.get("unit") or ""
        if unit and unit not in raw_val:
            raw_val = unit + raw_val if unit in ("$", "€", "£", "₹") else raw_val + unit
        match = re.fullmatch(r"(\d+(?:\.\d+)?)\s*%", raw_val.strip())
        ring = ""
        if match and float(match[1]) <= 100:
            circum = 2 * math.pi * 210
            dash_len = circum * float(match[1]) / 100
            ring = f"""
    <svg class="er-pie-svg" viewBox="0 0 640 640" width="{540 if is_short else 480}" height="{540 if is_short else 480}">
      <circle cx="320" cy="320" r="210" fill="none" stroke="#1D2430" stroke-width="195"/>
      <circle id="{sid}-slice" cx="320" cy="320" r="210" fill="none" stroke="{accent_hex}" stroke-width="195"
              stroke-dasharray="{dash_len:.1f} {circum:.1f}" stroke-dashoffset="{dash_len:.1f}" transform="rotate(-90 320 320)"/>
    </svg>
"""
        elif vtype in ("bar_chart", "line_chart") and len(rows) >= 2:
            max_v = max((abs(float(r.get("value") or 0)) for r in rows), default=1.0) or 1.0
            bar_items = []
            for r in rows[:5]:
                pct = max(8, min(100, round(abs(float(r.get("value") or 0)) / max_v * 100)))
                lbl = _esc(r.get("label") or "")
                disp = _esc(r.get("display") or r.get("value") or "")
                hi = " is-hi" if r.get("highlight") else ""
                bar_items.append(f'<div class="er-bar-row{hi}"><span class="er-bar-lbl">{lbl}</span><div class="er-bar-track"><div class="er-bar-fill" style="width:{pct}%"></div></div><strong class="er-bar-val">{disp}</strong></div>')
            ring = f'<div class="er-bars">{"".join(bar_items)}</div>'
        stage_html = f"""
  <div class="er-pie-stage" id="{sid}-stage">
    {ring}
    <div class="er-pie-caption">
      <div class="er-big-num">{_esc(raw_val)}</div>
      <div class="er-big-lbl">{headline}</div>
      {f'<div class="er-big-sub">{subtext}</div>' if subtext else ''}
    </div>
  </div>"""
    elif vtype == "comparison_split" and data.get("left") and data.get("right"):
        left, right = data["left"], data["right"]
        l_pts = "".join(f"<li>{_esc(pt)}</li>" for pt in (left.get("points") or [])[:3])
        r_pts = "".join(f"<li>{_esc(pt)}</li>" for pt in (right.get("points") or [])[:3])
        stage_html = f"""
  <div class="er-list-stage" id="{sid}-stage">
    <div class="er-big-lbl">{headline}</div>
    <div class="er-split-grid">
      <div class="er-split-card er-split-bad"><strong>{_esc(left.get('title') or 'Before')}</strong><ul>{l_pts}</ul></div>
      <div class="er-split-card er-split-good"><strong>{_esc(right.get('title') or 'After')}</strong><ul>{r_pts}</ul></div>
    </div>
  </div>"""
    elif vtype in ("process_flow", "timeline_steps") and (data.get("steps") or data.get("events")):
        items = (data.get("events") if vtype == "timeline_steps" else data.get("steps")) or []
        cards = "".join(
            f'<div class="er-flow-row"><span class="er-flow-tag">{_esc(it.get("date") or it.get("tag") or f"0{i+1}")}</span>'
            f'<div><strong>{_esc(it.get("title") or "")}</strong>{f"<p>{_esc(it.get("detail"))}</p>" if it.get("detail") else ""}</div></div>'
            for i, it in enumerate(items[:4])
        )
        stage_html = f"""
  <div class="er-list-stage" id="{sid}-stage">
    <div class="er-big-lbl">{headline}</div>
    <div class="er-flow-list">{cards}</div>
  </div>"""
    else:
        # Stepped bold Swiss typography around an animated focal emblem using the active theme accent
        words_h = (scene.get("headline") or "THE SHIFT").split()
        mid = max(1, len(words_h) // 2)
        top_line = _esc(" ".join(words_h[:mid]))
        bot_line = _esc(" ".join(words_h[mid:]) or subtext)
        stage_html = f"""
  <div class="er-step-stage" id="{sid}-stage">
    <div class="er-step-top">{top_line}</div>
    <div class="er-emblem" id="{sid}-emblem">
      <svg viewBox="0 0 180 180" width="160" height="160">
        <defs><linearGradient id="{sid}-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="{accent_hex}"/><stop offset="100%" stop-color="{theme.get('secondary') or '#FF9A3D'}"/></linearGradient></defs>
        <rect x="24" y="24" width="132" height="132" rx="34" fill="url(#{sid}-g)"/>
        <path d="M58 96 L84 62 L94 86 L122 86 L96 120 L86 96 Z" fill="#FFFFFF"/>
      </svg>
    </div>
    <div class="er-step-bot">{bot_line}</div>
    {f'<div class="er-step-sub">{subtext}</div>' if subtext and bot_line != subtext else ''}
  </div>"""

    return f"""<template>
<div id="root" data-composition-id="{sid}" data-width="{w}" data-height="{h}">
  <div class="er-bg"></div>
  {stage_html}
  {cap_html}
</div>
<style>
  #root {{
    position: relative; width: {w}px; height: {h}px; overflow: hidden;
    background: {bg_hex}; color: {fg_hex};
    font-family: 'Inter', -apple-system, sans-serif;
  }}
  .er-bg {{
    position: absolute; inset: 0;
    background: {"radial-gradient(circle at 50% 42%, rgba(56,189,248,0.18) 0%, rgba(11,16,32,0) 64%)" if is_custom_dark else ("radial-gradient(circle at 50% 44%, rgba(240,106,0,0.16) 0%, rgba(13,14,18,0) 64%)" if is_dark else "radial-gradient(circle at 50% 42%, rgba(255,255,255,0.45) 0%, rgba(228,223,211,0) 68%)")};
  }}
  .er-paper {{
    position: absolute; inset: {240 if is_short else 120}px {165 if is_short else 180}px {660 if is_short else 160}px {76 if is_short else 180}px;
    background: #F6F3EC; color: #16181D; padding: 54px 48px; border-radius: 10px;
    box-shadow: 0 36px 90px rgba(0,0,0,0.18); display: flex; flex-direction: column; justify-content: center; gap: 24px;
  }}
  .er-paper-meta {{ font-family: 'JetBrains Mono', monospace; font-size: 22px; font-weight: 800; letter-spacing: 0.14em; text-transform: uppercase; color: {accent_hex}; }}
  .er-paper-head {{ margin: 0; font-size: {56 if is_short else 52}px; font-weight: 900; line-height: 1.04; letter-spacing: -0.03em; }}
  .er-paper-copy {{ margin: 0 0 20px; font-size: {30 if is_short else 28}px; line-height: 1.42; color: #363B45; font-weight: 500; }}
  .er-hl-wrap {{ position: relative; display: inline-block; padding: 10px 18px; align-self: flex-start; }}
  .er-hl-bar {{ position: absolute; inset: 0; background: {accent_hex}; transform-origin: left center; transform: scaleX(0); border-radius: 4px; }}
  .er-hl-txt {{ position: relative; z-index: 2; color: #FFFFFF; font-size: {34 if is_short else 32}px; font-weight: 800; letter-spacing: -0.02em; }}
  .er-pie-stage {{
    position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 36px; padding: {230 if is_short else 110}px {165 if is_short else 72}px {660 if is_short else 180}px {72 if is_short else 72}px;
  }}
  .er-bars {{ width: 100%; max-width: 780px; display: flex; flex-direction: column; gap: 18px; }}
  .er-bar-row {{ display: grid; grid-template-columns: 160px 1fr 110px; align-items: center; gap: 14px; font-size: 24px; font-weight: 700; }}
  .er-bar-track {{ height: 28px; border-radius: 999px; background: rgba(128,128,140,0.22); overflow: hidden; }}
  .er-bar-fill {{ height: 100%; border-radius: 999px; background: {accent_hex}; }}
  .er-bar-row.is-hi .er-bar-fill {{ background: {theme.get('secondary') or accent_hex}; }}
  .er-bar-val {{ text-align: right; color: {accent_hex}; }}
  .er-list-stage {{
    position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 30px;
    padding: {230 if is_short else 110}px {165 if is_short else 120}px {660 if is_short else 180}px {76 if is_short else 120}px;
  }}
  .er-split-grid {{ width: 100%; display: grid; grid-template-columns: { '1fr' if is_short else '1fr 1fr' }; gap: 20px; }}
  .er-split-card {{ padding: 26px 28px; border-radius: 14px; background: rgba(255,255,255,0.08); border: 2px solid rgba(128,128,140,0.28); text-align: left; }}
  .er-split-card strong {{ display: block; font-size: 32px; margin-bottom: 10px; color: {accent_hex}; }}
  .er-split-card ul {{ margin: 0; padding-left: 22px; font-size: 25px; line-height: 1.45; }}
  .er-flow-list {{ width: 100%; display: flex; flex-direction: column; gap: 18px; }}
  .er-flow-row {{ display: flex; align-items: flex-start; gap: 18px; padding: 20px 24px; border-radius: 12px; background: rgba(255,255,255,0.08); border-left: 5px solid {accent_hex}; text-align: left; }}
  .er-flow-tag {{ font-family: 'JetBrains Mono', monospace; font-size: 22px; font-weight: 800; color: {accent_hex}; min-width: 72px; }}
  .er-flow-row strong {{ display: block; font-size: 30px; }}
  .er-flow-row p {{ margin: 4px 0 0; font-size: 23px; color: {muted_hex}; }}
  .er-pie-caption {{ text-align: center; display: flex; flex-direction: column; gap: 14px; max-width: 820px; }}
  .er-big-num {{ font-size: {104 if is_short else 92}px; font-weight: 900; letter-spacing: -0.04em; line-height: 0.95; color: {accent_hex}; }}
  .er-big-lbl {{ font-size: {50 if is_short else 46}px; font-weight: 800; letter-spacing: -0.03em; line-height: 1.08; color: {fg_hex}; text-align: center; }}
  .er-big-sub {{ font-size: {28 if is_short else 26}px; font-weight: 600; color: {muted_hex}; }}
  .er-step-stage {{
    position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 32px;
    padding: {230 if is_short else 120}px {165 if is_short else 84}px {660 if is_short else 200}px {76 if is_short else 84}px; text-align: center;
  }}
  .er-step-top, .er-step-bot {{
    font-size: {82 if is_short else 78}px; font-weight: 900; letter-spacing: -0.04em; line-height: 0.98; color: {fg_hex};
  }}
  .er-step-sub {{ font-size: {30 if is_short else 28}px; font-weight: 600; color: {muted_hex}; max-width: 780px; }}
  .er-emblem {{ filter: drop-shadow(0 22px 44px rgba(0,0,0,0.34)); }}
  .cap-layer.cap-editorial-reel {{
    position: absolute; left: {64 if is_short else 72}px; right: {165 if is_short else 72}px; bottom: {530 if is_short else 54}px;
    display: flex; justify-content: center; pointer-events: none; z-index: 12;
  }}
  .cap-layer.cap-editorial-reel .cap-line {{
    position: absolute; bottom: 0; display: inline-flex; flex-wrap: wrap; justify-content: center; gap: 9px;
    padding: 10px 22px; border-radius: 8px; background: rgba(20,22,26,0.74); backdrop-filter: blur(8px);
    font-size: {30 if is_short else 26}px; font-weight: 600; letter-spacing: -0.01em; color: rgba(255,255,255,0.92);
  }}
  .cap-layer.cap-editorial-reel .cap-word {{ display: inline-block; }}
</style>
<script>
(() => {{
  const root = document.currentScript.closest('[data-composition-id]');
  const tl = gsap.timeline({{ paused: true }});
  const stage = root.querySelector('#{sid}-stage');
  const hl = root.querySelector('#{sid}-hl');
  const slice = root.querySelector('#{sid}-slice');
  const emblem = root.querySelector('#{sid}-emblem');
  if (stage) {{
    tl.fromTo(stage, {{ opacity: 0, scale: 0.94, y: 24 }}, {{ opacity: 1, scale: 1, y: 0, duration: 0.42, ease: 'power3.out' }}, 0);
    tl.to(stage, {{ scale: 1.03, duration: {dur:.3f}, ease: 'none' }}, 0);
  }}
  if (hl) tl.to(hl, {{ scaleX: 1, duration: 0.55, ease: 'power2.out' }}, 0.35);
  if (slice) tl.to(slice, {{ attr: {{ 'stroke-dashoffset': 0 }}, duration: 1.05, ease: 'power3.out' }}, 0.18);
  if (emblem) tl.fromTo(emblem, {{ scale: 0.5, rotation: -14 }}, {{ scale: 1, rotation: 0, duration: 0.58, ease: 'back.out(1.7)' }}, 0.14);
  {cap_js}
  window.__timelines = window.__timelines || {{}};
  window.__timelines["{sid}"] = tl;
  tl.seek(0);
}})();
</script>
</template>"""


def _build_zach_3d_scene(sid, scene, index, total, theme, fmt_spec, caption_style, presenter):
    """3D What-If studio canvas preview style (vibrant blue/space backdrop, bold 3D shaded emblem, clean outlined captions)."""
    return _build_editorial_reel_scene(
        sid, scene, index, total,
        {**theme, "mode": "dark", "bg": "#0B1020", "accent": "#38BDF8", "secondary": "#EF4444"},
        fmt_spec, caption_style, presenter,
    )


# ──────────────────────────────────────────────────────────────────────────────
# PUBLIC COMPILER API
# ──────────────────────────────────────────────────────────────────────────────

def compile_single_scene_html(scene, index, total, style_id, fmt_spec, caption_style="kinetic", presenter="explainer-guy"):
    """Compile one scene `<template>` HTML string using the selected YouTube Style Engine."""
    sid = scene.get("id") or f"scene_{index + 1:02d}"
    resolved = resolve_style_id(style_id)
    theme = THEMES.get(resolved, THEMES["stick-figure"])
    builders = {
        "editorial-reel": _build_editorial_reel_scene,
        "zach-3d": _build_zach_3d_scene,
        "stick-figure": _build_stick_figure_scene,
        "cinematic-board": _build_cinematic_board_scene,
        "vox-collage": _build_vox_collage_scene,
        "kurzgesagt": _build_kurzgesagt_scene,
        "dan-koe": _build_dan_koe_scene,
        "fireship-tech": _build_fireship_tech_scene,
        "3d-breakdown": _build_3d_breakdown_scene,
    }
    fn = builders.get(resolved, _build_stick_figure_scene)
    return fn(sid, scene, index, total, theme, fmt_spec, caption_style, presenter)


def compile_hyperframes_project(project_dir, storyboard, timing, *, caption_style="kinetic", custom_scenes=None):
    """Compile a full HyperFrames project (optionally injecting AI-Director bespoke scene HTMLs)."""
    project_dir = Path(project_dir)
    comp_dir = project_dir / "compositions"
    assets_dir = project_dir / "assets"
    comp_dir.mkdir(parents=True, exist_ok=True)
    assets_dir.mkdir(parents=True, exist_ok=True)
    custom_scenes = custom_scenes if isinstance(custom_scenes, dict) else {}

    fmt_spec = FORMATS.get(storyboard.get("format"), FORMATS["short"])
    style_id = resolve_style_id(storyboard.get("style") or storyboard.get("theme"))
    theme = THEMES.get(style_id, THEMES["stick-figure"])
    presenter = storyboard.get("presenter") or "explainer-guy"
    width, height, fps = int(fmt_spec["width"]), int(fmt_spec["height"]), int(fmt_spec["fps"])
    timed_scenes = timing["scenes"]
    total_dur = round(float(timing["totalDurationSec"]), 3)
    use_motion_blur = style_id in MOTION_BLUR_STYLES

    voice_dest = assets_dir / "voiceover.mp3"
    voice_src = Path(timing["audioFile"])
    if voice_src.is_file() and voice_src.resolve() != voice_dest.resolve():
        shutil.copy2(voice_src, voice_dest)

    scene_hosts = []
    for idx, scene in enumerate(timed_scenes):
        sid = scene.get("id") or f"scene_{idx + 1:02d}"
        scene_html = custom_scenes.get(sid) or compile_single_scene_html(
            scene, idx, len(timed_scenes), style_id, fmt_spec, caption_style=caption_style, presenter=presenter
        )
        (comp_dir / f"{sid}.html").write_text(scene_html, encoding="utf-8")
        scene_hosts.append(
            f'      <div id="{sid}" class="clip" data-composition-id="{sid}" '
            f'data-composition-src="compositions/{sid}.html" data-track-kind="graphics" '
            f'data-start="{float(scene["startSec"]):.3f}" data-duration="{float(scene["durationSec"]):.3f}" '
            f'data-track-index="0" data-width="{width}" data-height="{height}" style="z-index: 1"></div>'
        )

    variables = json.dumps([
        {"id": "topic", "type": "string", "label": "Topic", "default": str(storyboard.get("topic") or "Explainer")},
        {"id": "style", "type": "string", "label": "Style", "default": style_id},
        {"id": "presenter", "type": "string", "label": "Presenter", "default": presenter},
    ], ensure_ascii=False)
    # Prefer locally bundled GSAP from animation kit when available so renders work offline.
    gsap_src = "https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"
    local_gsap = Path.home() / ".agents/external/claude-animation-skills/kit/node_modules/gsap/dist/gsap.min.js"
    if local_gsap.is_file():
        vendor_dir = project_dir / "vendor"
        vendor_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(local_gsap, vendor_dir / "gsap.min.js")
        gsap_src = "vendor/gsap.min.js"
    blur_attr = ' data-motion-blur="on"' if use_motion_blur else ""
    index_html = f"""<!doctype html>
<html lang="{_esc(storyboard.get('language', 'en'))}" data-composition-variables='{_esc(variables)}'>
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width={width}, height={height}" />
    <title>{_esc(storyboard.get('topic') or 'Explainer')}</title>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Bricolage+Grotesque:wght@700;800&family=IBM+Plex+Mono:wght@600;700&family=Inter:wght@400;600;700;800;900&family=JetBrains+Mono:wght@600;700;800&family=Outfit:wght@700;800;900&family=Playfair+Display:wght@500;700;800;900&display=swap" rel="stylesheet" />
    <script src="{gsap_src}"></script>
    <style>
      * {{ margin: 0; padding: 0; box-sizing: border-box; }}
      html, body {{ width: {width}px; height: {height}px; overflow: hidden; background: {theme['bg']}; }}
      #root {{ position: relative; width: {width}px; height: {height}px; overflow: hidden; background: {theme['bg']}; }}
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="{total_dur:.3f}" data-width="{width}" data-height="{height}" data-fps="{fps}"{blur_attr}>
{chr(10).join(scene_hosts)}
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
        "name": str(storyboard.get("topic") or "Explainer")[:60],
        "style": style_id,
        "width": width,
        "height": height,
        "fps": fps,
        "duration": total_dur,
    }, indent=2) + "\n", encoding="utf-8")
    (project_dir / "storyboard.json").write_text(json.dumps(storyboard, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return project_dir


def compile_thumbnail_project(thumb_dir, thumbnail_spec, theme_id, *, presenter="explainer-guy"):
    """Build a style-matched high-CTR 1280×720 creator thumbnail."""
    thumb_dir = Path(thumb_dir)
    thumb_dir.mkdir(parents=True, exist_ok=True)
    style_id = resolve_style_id(theme_id)
    theme = THEMES.get(style_id, THEMES["stick-figure"])
    headline = _esc(thumbnail_spec.get("headline") or "EXPLAINED")
    subtext = _esc(thumbnail_spec.get("subtext") or "")
    badge = _esc(thumbnail_spec.get("badge") or "EXPLAINER")
    metric = _esc(thumbnail_spec.get("metric") or "")

    is_light = theme.get("mode") == "light"
    bg_css = (
        "radial-gradient(circle at 46% 44%, #2C241E 0%, #14100D 68%, #090706 100%)" if style_id == "cinematic-board" else
        "linear-gradient(145deg, #FCF8EE 0%, #EFE2C8 100%)" if style_id == "vox-collage" else
        "linear-gradient(155deg, #FCF8EE 0%, #EFE6D2 100%)" if style_id == "stick-figure" else
        "linear-gradient(145deg, #090C24 0%, #231345 100%)" if style_id == "kurzgesagt" else
        "#09090B" if style_id == "dan-koe" else
        f"radial-gradient(circle at 80% 30%, {theme['accentSoft']} 0%, transparent 55%), linear-gradient(145deg, {theme['bg']} 0%, {theme['bgAlt']} 100%)"
    )

    # Style-appropriate focal graphic on right side of thumbnail
    if style_id == "stick-figure" and presenter != "none":
        right_svg = """
        <svg viewBox="0 0 320 380" width="320" height="380" aria-label="Stick Figure">
          <ellipse cx="160" cy="356" rx="74" ry="14" fill="rgba(24,24,27,0.18)"/>
          <path d="M138 250 L122 346 M182 250 L198 346" stroke="#18181B" stroke-width="14" stroke-linecap="round"/>
          <rect x="112" y="148" width="96" height="114" rx="44" fill="#E0392F" stroke="#18181B" stroke-width="8"/>
          <path d="M116 176 L58 134 M204 176 L266 106" stroke="#18181B" stroke-width="14" stroke-linecap="round"/>
          <circle cx="58" cy="134" r="14" fill="#F8F4EC" stroke="#18181B" stroke-width="6"/>
          <circle cx="266" cy="106" r="14" fill="#F8F4EC" stroke="#18181B" stroke-width="6"/>
          <circle cx="160" cy="86" r="68" fill="#F8F4EC" stroke="#18181B" stroke-width="8"/>
          <circle cx="136" cy="82" r="15" fill="#FFF" stroke="#18181B" stroke-width="5"/><circle cx="140" cy="80" r="7" fill="#18181B"/>
          <circle cx="184" cy="82" r="15" fill="#FFF" stroke="#18181B" stroke-width="5"/><circle cx="188" cy="80" r="7" fill="#18181B"/>
          <ellipse cx="160" cy="116" rx="18" ry="13" fill="#7A2630" stroke="#18181B" stroke-width="5"/>
        </svg>"""
    elif style_id == "kurzgesagt":
        right_svg = """
        <svg viewBox="0 0 340 340" width="340" height="340">
          <circle cx="170" cy="170" r="145" fill="none" stroke="rgba(125,211,252,0.35)" stroke-width="4" stroke-dasharray="10 10"/>
          <circle cx="170" cy="170" r="105" fill="#38BDF8"/>
          <path d="M145 68 A105 105 0 0 0 145 272 A82 105 0 0 1 145 68 Z" fill="rgba(9,12,36,0.34)"/>
          <circle cx="272" cy="96" r="24" fill="#FBBF24"/>
        </svg>"""
    else:
        right_svg = ""

    hl_bg = "#F2C230" if style_id == "vox-collage" else theme["accent"]
    badge_txt = "#14213D" if style_id == "vox-collage" else theme["accentText"]
    border_style = "4px solid #18181B" if is_light else f"3px solid {theme['accent']}"

    html_doc = f"""<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1280, height=720" />
    <link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Bricolage+Grotesque:wght@800&family=Inter:wght@700;900&family=JetBrains+Mono:wght@800&family=Outfit:wght@900&family=Playfair+Display:wght@900&display=swap" rel="stylesheet" />
    <style>
      * {{ margin: 0; padding: 0; box-sizing: border-box; }}
      html, body {{ width: 1280px; height: 720px; overflow: hidden; background: {theme['bg']}; }}
      #root {{
        position: relative; width: 1280px; height: 720px; overflow: hidden;
        background: {bg_css}; color: {theme['text']};
        font-family: '{theme['bodyFont']}', 'Inter', sans-serif;
        padding: 58px 72px; display: flex; flex-direction: column; justify-content: space-between;
      }}
      .top {{ display: flex; justify-content: space-between; align-items: center; }}
      .badge {{
        padding: 12px 24px; border-radius: {6 if style_id == 'vox-collage' else 999}px;
        background: {hl_bg}; color: {badge_txt}; border: {border_style};
        font-family: '{theme['monoFont']}', monospace; font-size: 24px; font-weight: 900; letter-spacing: 0.1em; text-transform: uppercase;
      }}
      .metric {{
        padding: 14px 28px; border-radius: 14px; background: {theme['surface']}; border: {border_style};
        font-family: '{theme['monoFont']}', monospace; font-size: 46px; font-weight: 900; color: {theme['accent']};
      }}
      .main-row {{ display: flex; align-items: center; justify-content: space-between; gap: 40px; flex: 1; }}
      .mid {{ display: flex; flex-direction: column; gap: 22px; max-width: {'780px' if right_svg else '1100px'}; }}
      .title {{
        font-family: '{theme['displayFont']}', 'Inter', sans-serif; font-size: {'98px' if right_svg else '112px'};
        font-weight: 900; line-height: 0.96; letter-spacing: -0.03em;
      }}
      .bar {{ width: 220px; height: 12px; background: {hl_bg}; }}
      .sub {{ font-size: 32px; font-weight: 700; color: {theme['muted']}; }}
      .art {{ flex: none; display: flex; align-items: center; justify-content: center; }}
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="thumb" data-no-timeline data-start="0" data-duration="1" data-width="1280" data-height="720" data-fps="30">
      <div class="top">
        <span class="badge">{badge}</span>
        {f'<span class="metric">{metric}</span>' if metric else ''}
      </div>
      <div class="main-row">
        <div class="mid">
          <h1 class="title">{headline}</h1>
          <div class="bar"></div>
          {f'<p class="sub">{subtext}</p>' if subtext else ''}
        </div>
        {f'<div class="art">{right_svg}</div>' if right_svg else ''}
      </div>
    </div>
  </body>
</html>
"""
    (thumb_dir / "index.html").write_text(html_doc, encoding="utf-8")
    (thumb_dir / "hyperframes.json").write_text(json.dumps({"name": "thumbnail", "width": 1280, "height": 720, "fps": 30, "duration": 1}, indent=2) + "\n", encoding="utf-8")
    return thumb_dir


def check_project(project_dir):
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
