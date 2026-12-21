"""Compile a timed explainer storyboard into a HyperFrames HTML/GSAP project, verify with
`hyperframes check --json`, render MP4 via `hyperframes render`, and render a 1280×720 thumbnail.
"""

import html
import json
import math
import os
import re
import shutil
import subprocess
import sys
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


def _theme_css(theme, width, height):
    portrait = height > width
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
        font-family: '{theme['bodyFont']}', 'Inter', sans-serif;
        -webkit-font-smoothing: antialiased;
      }}
      .bg-layer {{
        position: absolute;
        inset: 0;
        background:
          radial-gradient(circle at 18% 16%, {theme['accentSoft']} 0%, transparent 46%),
          radial-gradient(circle at 86% 78%, {theme['accentSoft']} 0%, transparent 48%),
          linear-gradient(160deg, {theme['bg']} 0%, {theme['bgAlt']} 100%);
      }}
      .bg-grid {{
        position: absolute;
        inset: -80px;
        background-image:
          linear-gradient(to right, {theme['grid']} 1px, transparent 1px),
          linear-gradient(to bottom, {theme['grid']} 1px, transparent 1px);
        background-size: {'56px 56px' if portrait else '64px 64px'};
      }}
      .safe-frame {{
        position: absolute;
        left: {'124px' if portrait else '124px'};
        right: {'148px' if portrait else '124px'};
        top: {'296px' if portrait else '96px'};
        bottom: {'740px' if portrait else '184px'};
        display: flex;
        flex-direction: column;
        justify-content: center;
        gap: {'24px' if portrait else '24px'};
      }}
      .top-bar {{
        position: absolute;
        left: {'124px' if portrait else '124px'};
        right: {'148px' if portrait else '124px'};
        top: {'214px' if portrait else '44px'};
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 16px;
      }}
      .scene-pill {{
        display: inline-flex;
        align-items: center;
        gap: 10px;
        padding: {'10px 20px' if portrait else '8px 16px'};
        border-radius: 999px;
        background: {theme['surface']};
        border: 1.5px solid {theme['border']};
        font-family: '{theme['monoFont']}', 'JetBrains Mono', monospace;
        font-size: {'20px' if portrait else '17px'};
        font-weight: 700;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: {theme['muted']};
      }}
      .scene-dot {{
        width: 10px;
        height: 10px;
        border-radius: 999px;
      }}
      .progress-track {{
        flex: 1;
        max-width: {'340px' if portrait else '380px'};
        height: 6px;
        border-radius: 999px;
        background: {theme['surfaceAlt']};
        overflow: hidden;
      }}
      .progress-fill {{
        height: 100%;
        width: 100%;
        border-radius: 999px;
        transform-origin: left center;
      }}
      .kicker {{
        font-family: '{theme['monoFont']}', 'JetBrains Mono', monospace;
        font-size: {'23px' if portrait else '20px'};
        font-weight: 700;
        letter-spacing: 0.14em;
        text-transform: uppercase;
      }}
      .headline {{
        font-family: '{theme['displayFont']}', 'Inter', sans-serif;
        font-size: {'54px' if portrait else '60px'};
        font-weight: 900;
        line-height: 1.08;
        letter-spacing: -0.03em;
        color: {theme['text']};
      }}
      .subtext {{
        font-size: {'30px' if portrait else '27px'};
        font-weight: 500;
        line-height: 1.38;
        color: {theme['muted']};
        max-width: {'920px' if portrait else '1220px'};
      }}
      .card {{
        background: {theme['surface']};
        border: 1.5px solid {theme['border']};
        border-radius: 26px;
        padding: {'36px' if portrait else '34px 40px'};
        box-shadow: 0 24px 60px rgba(0, 0, 0, {'0.34' if theme['mode'] == 'dark' else '0.09'});
      }}
      .mono {{
        font-family: '{theme['monoFont']}', 'JetBrains Mono', monospace;
      }}
      .source-note {{
        font-family: '{theme['monoFont']}', 'JetBrains Mono', monospace;
        font-size: {'19px' if portrait else '17px'};
        color: {theme['muted']};
        margin-top: 14px;
      }}
    """


def _render_scene_body(scene, index, total_scenes, theme, width, height):
    """Return (extra_css, body_html, extra_gsap_js) for one typed motion-graphics scene."""
    sid = scene["id"]
    vtype = scene["visualType"]
    data = scene.get("data") or {}
    accent = _accent_color(theme, scene.get("accent", "primary"))
    portrait = height > width
    dur = float(scene.get("durationSec") or 5.0)
    exit_at = max(0.6, round(dur - 0.34, 3))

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
          .hero-wrap {{ display: flex; flex-direction: column; gap: {'28px' if portrait else '24px'}; align-items: flex-start; }}
          .hero-badge {{
            display: inline-flex; align-items: center; gap: 12px;
            padding: {'12px 24px' if portrait else '10px 20px'};
            border-radius: 999px; background: {accent}; color: {theme['accentText']};
            font-family: '{theme['monoFont']}', monospace; font-size: {'22px' if portrait else '19px'};
            font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase;
          }}
          .hero-title {{
            font-family: '{theme['displayFont']}', 'Inter', sans-serif;
            font-size: {'72px' if portrait else '84px'}; font-weight: 900; line-height: 1.04; letter-spacing: -0.035em;
          }}
          .hl-word {{
            display: inline-block; padding: 2px 14px; border-radius: 14px;
            background: {theme['accentSoft']}; color: {accent}; border: 1.5px solid {accent};
          }}
          .hero-rule {{ width: 220px; height: 7px; border-radius: 999px; background: {accent}; transform-origin: left center; }}
          .hero-metric {{
            display: inline-flex; align-items: baseline; gap: 16px;
            padding: {'18px 28px' if portrait else '16px 26px'}; border-radius: 20px;
            background: {theme['surface']}; border: 1.5px solid {theme['border']};
          }}
          .hero-metric-val {{ font-family: '{theme['monoFont']}', monospace; font-size: {'46px' if portrait else '44px'}; font-weight: 800; color: {accent}; }}
          .hero-metric-sub {{ font-size: {'24px' if portrait else '22px'}; color: {theme['muted']}; font-weight: 600; }}
        """
        metric_block = (
            f'<div id="{sid}-metric" class="hero-metric"><span class="hero-metric-val">{metric}</span>'
            f'<span class="hero-metric-sub">{_esc(scene.get("subtext"))}</span></div>'
            if metric else (f'<p id="{sid}-sub" class="subtext">{_esc(scene.get("subtext"))}</p>' if scene.get("subtext") else "")
        )
        body = f"""
          <div class="hero-wrap">
            <div id="{sid}-badge" class="hero-badge">{badge}</div>
            <h1 id="{sid}-head" class="hero-title">{headline_html}</h1>
            <div id="{sid}-rule" class="hero-rule"></div>
            {metric_block}
          </div>
        """
        js = f"""
          tl.fromTo("#{sid}-badge", {{ opacity: 0, y: 24 }}, {{ opacity: 1, y: 0, duration: 0.32, ease: "power3.out" }}, 0.08);
          tl.fromTo("#{sid}-head", {{ opacity: 0, y: 36 }}, {{ opacity: 1, y: 0, duration: 0.45, ease: "power4.out" }}, 0.22);
          tl.fromTo("#{sid}-rule", {{ scaleX: 0 }}, {{ scaleX: 1, duration: 0.55, ease: "power3.out" }}, 0.45);
          if (document.getElementById("{sid}-metric")) {{
            tl.fromTo("#{sid}-metric", {{ opacity: 0, y: 26, scale: 0.96 }}, {{ opacity: 1, y: 0, scale: 1, duration: 0.42, ease: "back.out(1.4)" }}, 0.65);
          }} else if (document.getElementById("{sid}-sub")) {{
            tl.fromTo("#{sid}-sub", {{ opacity: 0, y: 20 }}, {{ opacity: 1, y: 0, duration: 0.4, ease: "power2.out" }}, 0.62);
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
          .stat-card {{ display: flex; flex-direction: column; gap: {'24px' if portrait else '20px'}; }}
          .stat-row {{ display: flex; align-items: baseline; flex-wrap: wrap; gap: 20px; }}
          .stat-num {{
            font-family: '{theme['monoFont']}', monospace; font-size: {'108px' if portrait else '136px'};
            font-weight: 900; line-height: 0.98; letter-spacing: -0.04em; color: {accent};
          }}
          .stat-unit {{ font-size: {'38px' if portrait else '36px'}; font-weight: 700; color: {theme['text']}; }}
          .stat-delta {{
            display: inline-flex; align-items: center; padding: 10px 20px; border-radius: 999px;
            background: {theme['surfaceAlt']}; border: 1.5px solid {delta_tone}; color: {delta_tone};
            font-family: '{theme['monoFont']}', monospace; font-size: {'24px' if portrait else '22px'}; font-weight: 800;
          }}
          .stat-meter {{ width: 100%; height: 14px; border-radius: 999px; background: {theme['surfaceAlt']}; overflow: hidden; }}
          .stat-meter-fill {{ width: 100%; height: 100%; border-radius: 999px; background: linear-gradient(90deg, {accent}, {theme['secondary']}); transform-origin: left center; }}
        """
        body = f"""
          <p id="{sid}-kicker" class="kicker" style="color:{accent}">{_esc(scene['kicker'])}</p>
          <h2 id="{sid}-head" class="headline">{_esc(scene['headline'])}</h2>
          <div id="{sid}-card" class="card stat-card">
            <div class="stat-row">
              <span id="{sid}-num" class="stat-num">{_esc(val_str)}</span>
              {f'<span class="stat-unit">{unit}</span>' if unit else ''}
            </div>
            {f'<div><span id="{sid}-delta" class="stat-delta">{delta}</span></div>' if delta else ''}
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
            duration: {min(1.5, max(0.7, dur * 0.36)):.2f},
            ease: "power2.out",
            onUpdate: () => {{
              const formatted = {decimals} > 0 ? counter.val.toFixed({decimals}) : Math.round(counter.val).toLocaleString("en-US");
              numEl.textContent = {_js_str(prefix)} + formatted + {_js_str(suffix)};
            }}
          }}, 0.35);
            """
        js = f"""
          tl.fromTo("#{sid}-kicker", {{ opacity: 0, y: 16 }}, {{ opacity: 1, y: 0, duration: 0.28, ease: "power2.out" }}, 0.08);
          tl.fromTo("#{sid}-head", {{ opacity: 0, y: 24 }}, {{ opacity: 1, y: 0, duration: 0.38, ease: "power3.out" }}, 0.16);
          tl.fromTo("#{sid}-card", {{ opacity: 0, y: 30 }}, {{ opacity: 1, y: 0, duration: 0.42, ease: "power3.out" }}, 0.28);
          tl.fromTo("#{sid}-bar", {{ scaleX: 0 }}, {{ scaleX: 0.88, duration: 1.15, ease: "power3.out" }}, 0.42);
          if (document.getElementById("{sid}-delta")) {{
            tl.fromTo("#{sid}-delta", {{ opacity: 0, scale: 0.88 }}, {{ opacity: 1, scale: 1, duration: 0.35, ease: "back.out(1.6)" }}, 0.85);
          }}
          {counter_js}
        """
        return extra_css, body, js

    if vtype == "bar_chart":
        bars = data.get("bars") or []
        max_val = max((float(b.get("value") or 1) for b in bars), default=1.0)
        source_note = _esc(data.get("source") or "")
        extra_css = f"""
          .chart-list {{ display: flex; flex-direction: column; gap: {'24px' if portrait else '20px'}; margin-top: 8px; }}
          .chart-row {{ display: flex; flex-direction: column; gap: 10px; }}
          .chart-meta {{ display: flex; justify-content: space-between; align-items: baseline; font-size: {'26px' if portrait else '23px'}; font-weight: 700; }}
          .chart-val {{ font-family: '{theme['monoFont']}', monospace; font-weight: 800; }}
          .chart-track {{ width: 100%; height: {'34px' if portrait else '30px'}; border-radius: 12px; background: {theme['surfaceAlt']}; overflow: hidden; }}
          .chart-fill {{ height: 100%; border-radius: 12px; transform-origin: left center; }}
        """
        rows_html = []
        rows_js = []
        for idx, bar in enumerate(bars):
            pct = max(8.0, min(100.0, (float(bar.get("value") or 0) / max_val) * 100.0))
            hl = bool(bar.get("highlight"))
            bar_color = accent if hl else theme["muted"]
            val_color = accent if hl else theme["text"]
            rows_html.append(f"""
              <div id="{sid}-row-{idx}" class="chart-row">
                <div class="chart-meta">
                  <span>{_esc(bar.get('label'))}</span>
                  <span class="chart-val" style="color:{val_color}">{_esc(bar.get('display'))}</span>
                </div>
                <div class="chart-track">
                  <div id="{sid}-fill-{idx}" class="chart-fill" style="width:{pct:.1f}%;background:{bar_color}"></div>
                </div>
              </div>
            """)
            st = round(0.32 + idx * 0.22, 2)
            rows_js.append(f"""
              tl.fromTo("#{sid}-row-{idx}", {{ opacity: 0, x: -20 }}, {{ opacity: 1, x: 0, duration: 0.3, ease: "power2.out" }}, {st});
              tl.fromTo("#{sid}-fill-{idx}", {{ scaleX: 0 }}, {{ scaleX: 1, duration: 0.65, ease: "power3.out" }}, {round(st + 0.08, 2)});
            """)
        body = f"""
          <p id="{sid}-kicker" class="kicker" style="color:{accent}">{_esc(scene['kicker'])}</p>
          <h2 id="{sid}-head" class="headline">{_esc(scene['headline'])}</h2>
          <div id="{sid}-card" class="card">
            <div class="chart-list">{''.join(rows_html)}</div>
            {f'<p class="source-note">{source_note}</p>' if source_note else ''}
          </div>
        """
        js = f"""
          tl.fromTo("#{sid}-kicker", {{ opacity: 0, y: 14 }}, {{ opacity: 1, y: 0, duration: 0.26 }}, 0.06);
          tl.fromTo("#{sid}-head", {{ opacity: 0, y: 22 }}, {{ opacity: 1, y: 0, duration: 0.36, ease: "power3.out" }}, 0.14);
          tl.fromTo("#{sid}-card", {{ opacity: 0, y: 26 }}, {{ opacity: 1, y: 0, duration: 0.36, ease: "power2.out" }}, 0.24);
          {''.join(rows_js)}
        """
        return extra_css, body, js

    if vtype == "line_chart":
        pts = data.get("points") or []
        svg_w, svg_h = (840, 400) if portrait else (1360, 380)
        pad_l, pad_r, pad_t, pad_b = 58, 58, 64, 56
        plot_w = svg_w - pad_l - pad_r
        plot_h = svg_h - pad_t - pad_b
        vals = [float(p.get("value") or 0) for p in pts]
        lo, hi = min(vals, default=0.0), max(vals, default=100.0)
        if abs(hi - lo) < 1e-6:
            lo -= 1.0
            hi += 1.0
        lo = min(lo, 0.0) if lo > 0 and (hi - lo) > lo * 0.4 else lo - (hi - lo) * 0.12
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
            f'<circle cx="{x}" cy="{y}" r="9" fill="{theme["bg"]}" stroke="{accent}" stroke-width="4" />'
            f'<text x="{x}" y="{pad_t + plot_h + 38}" text-anchor="middle" fill="{theme["muted"]}" '
            f'font-family="{theme["monoFont"]}, monospace" font-size="20" font-weight="700">{_esc(pt.get("label"))}</text>'
            + (f'<text x="{x}" y="{max(28, y - 26)}" text-anchor="middle" fill="{theme["text"]}" '
               f'font-family="{theme["monoFont"]}, monospace" font-size="20" font-weight="800">{_esc(pt.get("display"))}</text>'
               if pt.get("display") and (i in (0, len(coords) - 1) or len(coords) <= 5) else "")
            + "</g>"
            for i, (x, y, pt) in enumerate(coords)
        )
        callout = _esc(data.get("callout") or "")
        source_note = _esc(data.get("source") or "")
        extra_css = f"""
          .line-head {{ display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap; }}
          .line-callout {{
            padding: 10px 20px; border-radius: 999px; background: {theme['accentSoft']};
            border: 1.5px solid {accent}; color: {accent};
            font-family: '{theme['monoFont']}', monospace; font-size: {'24px' if portrait else '22px'}; font-weight: 800;
          }}
          #{sid}-path {{ stroke-dasharray: 100 120; stroke-dashoffset: 110; }}
          .line-svg {{ width: 100%; height: auto; display: block; }}
        """
        body = f"""
          <p id="{sid}-kicker" class="kicker" style="color:{accent}">{_esc(scene['kicker'])}</p>
          <div class="line-head">
            <h2 id="{sid}-head" class="headline">{_esc(scene['headline'])}</h2>
            {f'<span id="{sid}-callout" class="line-callout">{callout}</span>' if callout else ''}
          </div>
          <div id="{sid}-card" class="card">
            <svg class="line-svg" viewBox="0 0 {svg_w} {svg_h}" role="img" aria-label="Trend chart">
              <defs>
                <linearGradient id="{sid}-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="{accent}" stop-opacity="0.34" />
                  <stop offset="100%" stop-color="{accent}" stop-opacity="0.01" />
                </linearGradient>
              </defs>
              {grid_lines}
              <path id="{sid}-area" d="{area_d}" fill="url(#{sid}-grad)" />
              <path id="{sid}-path" d="{poly_d}" pathLength="100" fill="none" stroke="{accent}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" />
              {dots_svg}
            </svg>
            {f'<p class="source-note">{source_note}</p>' if source_note else ''}
          </div>
        """
        dot_js = "".join(
            f'tl.fromTo("#{sid}-dot-{i}", {{ opacity: 0 }}, {{ opacity: 1, duration: 0.25 }}, {round(0.45 + i * (1.2 / max(1, len(coords))), 2)});'
            for i in range(len(coords))
        )
        js = f"""
          tl.fromTo("#{sid}-kicker", {{ opacity: 0, y: 14 }}, {{ opacity: 1, y: 0, duration: 0.25 }}, 0.06);
          tl.fromTo("#{sid}-head", {{ opacity: 0, y: 20 }}, {{ opacity: 1, y: 0, duration: 0.35, ease: "power3.out" }}, 0.14);
          tl.fromTo("#{sid}-card", {{ opacity: 0, y: 24 }}, {{ opacity: 1, y: 0, duration: 0.35 }}, 0.24);
          tl.to("#{sid}-path", {{ strokeDashoffset: 0, autoRound: false, duration: 1.45, ease: "power2.inOut" }}, 0.38);
          tl.fromTo("#{sid}-area", {{ opacity: 0 }}, {{ opacity: 1, duration: 0.8 }}, 0.85);
          {dot_js}
          if (document.getElementById("{sid}-callout")) {{
            tl.fromTo("#{sid}-callout", {{ opacity: 0, scale: 0.88 }}, {{ opacity: 1, scale: 1, duration: 0.35, ease: "back.out(1.6)" }}, 1.1);
          }}
        """
        return extra_css, body, js

    if vtype == "comparison_split":
        left = data.get("left") or {}
        right = data.get("right") or {}
        l_col = _accent_color(theme, left.get("tone", "bad"))
        r_col = _accent_color(theme, right.get("tone", "good"))
        extra_css = f"""
          .cmp-grid {{ display: grid; grid-template-columns: {'1fr' if portrait else '1fr 1fr'}; gap: {'24px' if portrait else '28px'}; }}
          .cmp-card {{
            background: {theme['surface']}; border: 2px solid {theme['border']}; border-radius: 24px;
            padding: {'28px 32px' if portrait else '32px 34px'}; display: flex; flex-direction: column; gap: 16px;
          }}
          .cmp-badge {{
            align-self: flex-start; padding: 7px 16px; border-radius: 999px;
            font-family: '{theme['monoFont']}', monospace; font-size: 18px; font-weight: 800; letter-spacing: 0.1em;
          }}
          .cmp-title {{ font-family: '{theme['displayFont']}', sans-serif; font-size: {'36px' if portrait else '34px'}; font-weight: 800; }}
          .cmp-list {{ list-style: none; display: flex; flex-direction: column; gap: 12px; }}
          .cmp-item {{ display: flex; align-items: flex-start; gap: 12px; font-size: {'25px' if portrait else '23px'}; line-height: 1.35; color: {theme['text']}; }}
          .cmp-mark {{ font-family: '{theme['monoFont']}', monospace; font-weight: 900; }}
        """
        l_items = "".join(f'<li class="cmp-item"><span class="cmp-mark" style="color:{l_col}">×</span><span>{_esc(pt)}</span></li>' for pt in (left.get("points") or []))
        r_items = "".join(f'<li class="cmp-item"><span class="cmp-mark" style="color:{r_col}">✓</span><span>{_esc(pt)}</span></li>' for pt in (right.get("points") or []))
        body = f"""
          <p id="{sid}-kicker" class="kicker" style="color:{accent}">{_esc(scene['kicker'])}</p>
          <h2 id="{sid}-head" class="headline">{_esc(scene['headline'])}</h2>
          <div class="cmp-grid">
            <div id="{sid}-left" class="cmp-card" style="border-color:{l_col}">
              <span class="cmp-badge" style="background:{theme['surfaceAlt']};color:{l_col}">{_esc(left.get('badge'))}</span>
              <h3 class="cmp-title">{_esc(left.get('title'))}</h3>
              <ul class="cmp-list">{l_items}</ul>
            </div>
            <div id="{sid}-right" class="cmp-card" style="border-color:{r_col}">
              <span class="cmp-badge" style="background:{r_col};color:{theme['accentText']}">{_esc(right.get('badge'))}</span>
              <h3 class="cmp-title">{_esc(right.get('title'))}</h3>
              <ul class="cmp-list">{r_items}</ul>
            </div>
          </div>
        """
        js = f"""
          tl.fromTo("#{sid}-kicker", {{ opacity: 0, y: 14 }}, {{ opacity: 1, y: 0, duration: 0.25 }}, 0.06);
          tl.fromTo("#{sid}-head", {{ opacity: 0, y: 20 }}, {{ opacity: 1, y: 0, duration: 0.34, ease: "power3.out" }}, 0.14);
          tl.fromTo("#{sid}-left", {{ opacity: 0, x: -34 }}, {{ opacity: 1, x: 0, duration: 0.45, ease: "power3.out" }}, 0.3);
          tl.fromTo("#{sid}-right", {{ opacity: 0, x: 34 }}, {{ opacity: 1, x: 0, duration: 0.45, ease: "power3.out" }}, 0.62);
        """
        return extra_css, body, js

    if vtype == "process_flow":
        steps = data.get("steps") or []
        extra_css = f"""
          .flow-wrap {{ display: flex; flex-direction: {'column' if portrait else 'row'}; align-items: stretch; gap: {'18px' if portrait else '20px'}; }}
          .flow-node {{
            flex: 1; background: {theme['surface']}; border: 1.5px solid {theme['border']};
            border-radius: 22px; padding: {'24px 28px' if portrait else '28px 24px'};
            display: flex; flex-direction: {'row' if portrait else 'column'}; align-items: {'center' if portrait else 'flex-start'}; gap: 16px;
          }}
          .flow-tag {{
            width: 56px; height: 56px; flex-shrink: 0; border-radius: 16px;
            display: flex; align-items: center; justify-content: center;
            background: {theme['accentSoft']}; border: 1.5px solid {accent}; color: {accent};
            font-family: '{theme['monoFont']}', monospace; font-size: 22px; font-weight: 900;
          }}
          .flow-copy {{ display: flex; flex-direction: column; gap: 6px; }}
          .flow-title {{ font-size: {'30px' if portrait else '26px'}; font-weight: 800; color: {theme['text']}; }}
          .flow-detail {{ font-size: {'22px' if portrait else '20px'}; line-height: 1.35; color: {theme['muted']}; }}
        """
        nodes_html = []
        nodes_js = []
        for idx, step in enumerate(steps):
            nodes_html.append(f"""
              <div id="{sid}-node-{idx}" class="flow-node">
                <div class="flow-tag">{_esc(step.get('tag'))}</div>
                <div class="flow-copy">
                  <div class="flow-title">{_esc(step.get('title'))}</div>
                  {f'<div class="flow-detail">{_esc(step.get("detail"))}</div>' if step.get("detail") else ''}
                </div>
              </div>
            """)
            st = round(0.28 + idx * 0.34, 2)
            nodes_js.append(
                f'tl.fromTo("#{sid}-node-{idx}", {{ opacity: 0, y: 24, scale: 0.96 }}, '
                f'{{ opacity: 1, y: 0, scale: 1, duration: 0.38, ease: "power3.out" }}, {st});'
            )
        body = f"""
          <p id="{sid}-kicker" class="kicker" style="color:{accent}">{_esc(scene['kicker'])}</p>
          <h2 id="{sid}-head" class="headline">{_esc(scene['headline'])}</h2>
          <div class="flow-wrap">{''.join(nodes_html)}</div>
        """
        js = f"""
          tl.fromTo("#{sid}-kicker", {{ opacity: 0, y: 14 }}, {{ opacity: 1, y: 0, duration: 0.25 }}, 0.06);
          tl.fromTo("#{sid}-head", {{ opacity: 0, y: 20 }}, {{ opacity: 1, y: 0, duration: 0.34, ease: "power3.out" }}, 0.14);
          {''.join(nodes_js)}
        """
        return extra_css, body, js

    if vtype == "code_terminal":
        filename = _esc(data.get("filename") or "pipeline.ts")
        lines = data.get("lines") or []
        focus = int(data.get("highlightLine") or 0)
        extra_css = f"""
          .term {{
            background: #0B1019; border: 1.5px solid rgba(148, 163, 184, 0.26); border-radius: 24px; overflow: hidden;
            box-shadow: 0 24px 60px rgba(0, 0, 0, 0.4);
          }}
          .term-bar {{
            display: flex; align-items: center; gap: 10px; padding: 18px 24px;
            background: #131B29; border-bottom: 1px solid rgba(148, 163, 184, 0.18);
          }}
          .term-dot {{ width: 14px; height: 14px; border-radius: 999px; }}
          .term-file {{ margin-left: 12px; font-family: '{theme['monoFont']}', monospace; font-size: 20px; color: #94A3B8; font-weight: 700; }}
          .term-body {{ padding: {'28px 26px' if portrait else '30px 34px'}; display: flex; flex-direction: column; gap: 12px; }}
          .term-line {{
            display: flex; align-items: baseline; gap: 16px; padding: 10px 14px; border-radius: 12px;
            font-family: '{theme['monoFont']}', monospace; font-size: {'21px' if portrait else '24px'}; line-height: 1.35; color: #E2E8F0;
            overflow-wrap: anywhere;
          }}
          .term-line.is-focus {{ background: {theme['accentSoft']}; border-left: 4px solid {accent}; color: #FFFFFF; font-weight: 700; }}
          .term-num {{ color: #64748B; min-width: 28px; text-align: right; }}
        """
        lines_html = []
        lines_js = []
        for idx, line in enumerate(lines):
            cls = "term-line is-focus" if idx == focus else "term-line"
            lines_html.append(
                f'<div id="{sid}-ln-{idx}" class="{cls}"><span class="term-num">{idx + 1}</span><span>{_esc(line)}</span></div>'
            )
            st = round(0.32 + idx * 0.24, 2)
            lines_js.append(f'tl.fromTo("#{sid}-ln-{idx}", {{ opacity: 0, x: -18 }}, {{ opacity: 1, x: 0, duration: 0.26, ease: "power2.out" }}, {st});')
        body = f"""
          <p id="{sid}-kicker" class="kicker" style="color:{accent}">{_esc(scene['kicker'])}</p>
          <h2 id="{sid}-head" class="headline">{_esc(scene['headline'])}</h2>
          <div id="{sid}-term" class="term">
            <div class="term-bar">
              <span class="term-dot" style="background:#EF4444"></span>
              <span class="term-dot" style="background:#F59E0B"></span>
              <span class="term-dot" style="background:#22C55E"></span>
              <span class="term-file">{filename}</span>
            </div>
            <div class="term-body">{''.join(lines_html)}</div>
          </div>
        """
        js = f"""
          tl.fromTo("#{sid}-kicker", {{ opacity: 0, y: 14 }}, {{ opacity: 1, y: 0, duration: 0.25 }}, 0.06);
          tl.fromTo("#{sid}-head", {{ opacity: 0, y: 20 }}, {{ opacity: 1, y: 0, duration: 0.34, ease: "power3.out" }}, 0.14);
          tl.fromTo("#{sid}-term", {{ opacity: 0, y: 26 }}, {{ opacity: 1, y: 0, duration: 0.36 }}, 0.22);
          {''.join(lines_js)}
        """
        return extra_css, body, js

    if vtype == "timeline_steps":
        events = data.get("events") or []
        extra_css = f"""
          .tl-list {{ display: flex; flex-direction: column; gap: {'22px' if portrait else '18px'}; position: relative; padding-left: 34px; }}
          .tl-rail {{ position: absolute; left: 10px; top: 10px; bottom: 10px; width: 4px; border-radius: 999px; background: {accent}; transform-origin: top center; }}
          .tl-item {{
            position: relative; background: {theme['surface']}; border: 1.5px solid {theme['border']};
            border-radius: 20px; padding: {'22px 26px' if portrait else '20px 26px'};
            display: flex; flex-direction: column; gap: 6px;
          }}
          .tl-date {{ font-family: '{theme['monoFont']}', monospace; font-size: 20px; font-weight: 800; color: {accent}; text-transform: uppercase; }}
          .tl-title {{ font-size: {'30px' if portrait else '27px'}; font-weight: 800; color: {theme['text']}; }}
          .tl-detail {{ font-size: {'23px' if portrait else '21px'}; color: {theme['muted']}; line-height: 1.35; }}
        """
        items_html = []
        items_js = []
        for idx, ev in enumerate(events):
            items_html.append(f"""
              <div id="{sid}-ev-{idx}" class="tl-item">
                <span class="tl-date">{_esc(ev.get('date'))}</span>
                <span class="tl-title">{_esc(ev.get('title'))}</span>
                {f'<span class="tl-detail">{_esc(ev.get("detail"))}</span>' if ev.get("detail") else ''}
              </div>
            """)
            st = round(0.32 + idx * 0.34, 2)
            items_js.append(f'tl.fromTo("#{sid}-ev-{idx}", {{ opacity: 0, x: 26 }}, {{ opacity: 1, x: 0, duration: 0.36, ease: "power3.out" }}, {st});')
        body = f"""
          <p id="{sid}-kicker" class="kicker" style="color:{accent}">{_esc(scene['kicker'])}</p>
          <h2 id="{sid}-head" class="headline">{_esc(scene['headline'])}</h2>
          <div class="tl-list">
            <div id="{sid}-rail" class="tl-rail"></div>
            {''.join(items_html)}
          </div>
        """
        js = f"""
          tl.fromTo("#{sid}-kicker", {{ opacity: 0, y: 14 }}, {{ opacity: 1, y: 0, duration: 0.25 }}, 0.06);
          tl.fromTo("#{sid}-head", {{ opacity: 0, y: 20 }}, {{ opacity: 1, y: 0, duration: 0.34, ease: "power3.out" }}, 0.14);
          tl.fromTo("#{sid}-rail", {{ scaleY: 0 }}, {{ scaleY: 1, duration: 1.0, ease: "power2.out" }}, 0.26);
          {''.join(items_js)}
        """
        return extra_css, body, js

    if vtype == "quote_callout":
        quote_raw = _esc(data.get("quote") or scene.get("headline"))
        hl = _esc(data.get("highlight") or "")
        if hl and hl.lower() in quote_raw.lower():
            quote_html = re.compile(re.escape(hl), re.I).sub(
                lambda m: f'<span class="q-mark">{m.group(0)}</span>', quote_raw, count=1
            )
        else:
            quote_html = quote_raw
        attr = _esc(data.get("attribution") or scene.get("subtext") or "")
        extra_css = f"""
          .q-card {{ border-left: 8px solid {accent}; padding: {'42px 38px' if portrait else '46px 52px'}; display: flex; flex-direction: column; gap: 24px; }}
          .q-text {{ font-family: '{theme['displayFont']}', serif; font-size: {'42px' if portrait else '50px'}; font-weight: 800; line-height: 1.22; }}
          .q-mark {{ background: {theme['accentSoft']}; color: {accent}; padding: 2px 10px; border-radius: 10px; }}
          .q-attr {{ font-family: '{theme['monoFont']}', monospace; font-size: 22px; font-weight: 700; color: {theme['muted']}; text-transform: uppercase; letter-spacing: 0.08em; }}
        """
        body = f"""
          <p id="{sid}-kicker" class="kicker" style="color:{accent}">{_esc(scene['kicker'])}</p>
          <div id="{sid}-card" class="card q-card">
            <blockquote id="{sid}-q" class="q-text">“{quote_html}”</blockquote>
            {f'<p id="{sid}-attr" class="q-attr">— {attr}</p>' if attr else ''}
          </div>
        """
        js = f"""
          tl.fromTo("#{sid}-kicker", {{ opacity: 0, y: 14 }}, {{ opacity: 1, y: 0, duration: 0.25 }}, 0.06);
          tl.fromTo("#{sid}-card", {{ opacity: 0, y: 28 }}, {{ opacity: 1, y: 0, duration: 0.42, ease: "power3.out" }}, 0.18);
          tl.fromTo("#{sid}-q", {{ opacity: 0, y: 18 }}, {{ opacity: 1, y: 0, duration: 0.44, ease: "power2.out" }}, 0.34);
          if (document.getElementById("{sid}-attr")) {{
            tl.fromTo("#{sid}-attr", {{ opacity: 0 }}, {{ opacity: 1, duration: 0.35 }}, 0.72);
          }}
        """
        return extra_css, body, js

    # takeaway_close (or fallback)
    takeaway = _esc(data.get("takeaway") or scene.get("headline"))
    cta = _esc(data.get("cta") or scene.get("subtext") or "Follow for more breakdowns")
    extra_css = f"""
      .close-wrap {{ display: flex; flex-direction: column; gap: 28px; align-items: flex-start; }}
      .close-box {{
        width: 100%; border: 2px solid {accent}; background: {theme['surface']}; border-radius: 28px;
        padding: {'44px 36px' if portrait else '46px 50px'}; display: flex; flex-direction: column; gap: 26px;
      }}
      .close-takeaway {{ font-family: '{theme['displayFont']}', sans-serif; font-size: {'46px' if portrait else '58px'}; font-weight: 900; line-height: 1.1; letter-spacing: -0.025em; }}
      .close-cta {{
        align-self: flex-start; padding: 14px 26px; border-radius: 999px;
        background: {accent}; color: {theme['accentText']};
        font-family: '{theme['monoFont']}', monospace; font-size: {'23px' if portrait else '21px'}; font-weight: 800;
      }}
    """
    body = f"""
      <div class="close-wrap">
        <p id="{sid}-kicker" class="kicker" style="color:{accent}">{_esc(scene['kicker'] or 'THE TAKEAWAY')}</p>
        <div id="{sid}-box" class="close-box">
          <h2 id="{sid}-head" class="close-takeaway">{takeaway}</h2>
          <div id="{sid}-cta" class="close-cta">{cta}</div>
        </div>
      </div>
    """
    js = f"""
      tl.fromTo("#{sid}-kicker", {{ opacity: 0, y: 14 }}, {{ opacity: 1, y: 0, duration: 0.25 }}, 0.06);
      tl.fromTo("#{sid}-box", {{ opacity: 0, y: 28, scale: 0.97 }}, {{ opacity: 1, y: 0, scale: 1, duration: 0.44, ease: "power3.out" }}, 0.16);
      tl.fromTo("#{sid}-cta", {{ opacity: 0, y: 16 }}, {{ opacity: 1, y: 0, duration: 0.36, ease: "back.out(1.4)" }}, 0.55);
    """
    return extra_css, body, js


def _compile_scene_html(scene, index, total_scenes, theme, width, height):
    sid = scene["id"]
    accent = _accent_color(theme, scene.get("accent", "primary"))
    dur = float(scene.get("durationSec") or 5.0)
    progress_start = index / max(1, total_scenes)
    progress_end = (index + 1) / max(1, total_scenes)
    extra_css, body_html, body_js = _render_scene_body(scene, index, total_scenes, theme, width, height)
    exit_at = max(0.7, round(dur - 0.28, 3))
    chapter_label = _esc(f"{index + 1:02d}/{total_scenes:02d} · {scene.get('chapter') or scene.get('kicker') or ''}")

    return f"""<template>
  <style>
    {_theme_css(theme, width, height)}
    {extra_css}
  </style>
  <div id="root" data-composition-id="{sid}" data-width="{width}" data-height="{height}">
    <div id="{sid}-bg" class="bg-layer" data-layout-ignore></div>
    <div id="{sid}-grid" class="bg-grid" data-layout-ignore></div>
    <header id="{sid}-top" class="top-bar">
      <div class="scene-pill">
        <span class="scene-dot" style="background:{accent}"></span>
        <span>{chapter_label}</span>
      </div>
      <div class="progress-track" data-layout-ignore>
        <div id="{sid}-prog" class="progress-fill" style="background:{accent}"></div>
      </div>
    </header>
    <main id="{sid}-stage" class="safe-frame">
      {body_html}
    </main>
  </div>
  <script>
    const tl = gsap.timeline({{ paused: true }});
    tl.fromTo("#{sid}-grid", {{ x: 0, y: 0 }}, {{ x: -24, y: -18, duration: {dur:.3f}, ease: "none" }}, 0);
    tl.fromTo("#{sid}-prog", {{ scaleX: {progress_start:.3f} }}, {{ scaleX: {progress_end:.3f}, duration: {max(0.2, dur - 0.1):.3f}, ease: "none" }}, 0);
    tl.fromTo("#{sid}-top", {{ opacity: 0 }}, {{ opacity: 1, duration: 0.24 }}, 0);
    {body_js}
    tl.to("#{sid}-stage", {{ opacity: 0, y: -14, duration: 0.24, ease: "power2.in" }}, {exit_at:.3f});
    window.__timelines["{sid}"] = tl;
    tl.seek(0);
  </script>
</template>
"""


def _group_caption_words(words, max_words=4):
    """Group timestamped words into crisp 2-4 word caption phrases breaking at punctuation or pauses."""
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


def _compile_captions_html(words, total_duration, theme, width, height, style="kinetic"):
    portrait = height > width
    max_words = 3 if portrait else 5
    groups = _group_caption_words(words, max_words=max_words)
    # Place captions cleanly inside safe zone: Portrait >= 672px from bottom, Landscape ~86px from bottom.
    bottom_px = 678 if portrait else 74
    font_px = 42 if portrait else 38
    pill_bg = "rgba(8, 11, 18, 0.86)" if theme["mode"] == "dark" else "rgba(17, 24, 39, 0.9)"
    pill_text = "#F8FAFC"
    active_bg = theme["accent"]
    active_text = theme["accentText"]

    groups_html = []
    tweens = []
    for g_idx, group in enumerate(groups):
        g_start = max(0.12, round(group[0]["start"], 3))
        g_end = min(round(total_duration - 0.05, 3), round(group[-1]["end"] + 0.08, 3))
        if g_end <= g_start + 0.1:
            continue
        spans = []
        for w_idx, token in enumerate(group):
            spans.append(f'<span id="cap-{g_idx}-w-{w_idx}" class="cap-w">{_esc(token["word"])}</span>')
            if style == "kinetic":
                w_st = max(g_start, round(token["start"], 3))
                w_en = min(g_end - 0.02, round(token["end"], 3))
                tweens.append(
                    f'tl.to("#cap-{g_idx}-w-{w_idx}", {{ backgroundColor: {_js_str(active_bg)}, color: {_js_str(active_text)}, duration: 0.06 }}, {w_st:.3f});'
                )
                if w_en > w_st + 0.05:
                    tweens.append(
                        f'tl.to("#cap-{g_idx}-w-{w_idx}", {{ backgroundColor: "transparent", color: {_js_str(pill_text)}, duration: 0.08 }}, {w_en:.3f});'
                    )
        groups_html.append(f'<div id="cap-g-{g_idx}" class="cap-group" data-layout-allow-caption-zone><div class="cap-pill">{"".join(spans)}</div></div>')
        tweens.append(f'tl.set("#cap-g-{g_idx}", {{ visibility: "visible" }}, {g_start:.3f});')
        tweens.append(f'tl.fromTo("#cap-g-{g_idx}", {{ opacity: 0, y: 12 }}, {{ opacity: 1, y: 0, duration: 0.12, ease: "power2.out", immediateRender: false }}, {g_start:.3f});')
        fade_at = max(g_start + 0.05, round(g_end - 0.1, 3))
        tweens.append(f'tl.to("#cap-g-{g_idx}", {{ opacity: 0, duration: 0.1, ease: "power2.in" }}, {fade_at:.3f});')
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
      font-family: '{theme['bodyFont']}', 'Inter', sans-serif;
    }}
    .cap-band {{
      position: absolute;
      left: {'120px' if portrait else '140px'};
      right: {'144px' if portrait else '140px'};
      bottom: {bottom_px}px;
      height: 112px;
      overflow: visible;
    }}
    .cap-group {{
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      display: flex;
      justify-content: center;
      align-items: center;
      opacity: 0;
      visibility: hidden;
      text-align: center;
    }}
    .cap-pill {{
      display: inline-flex;
      justify-content: center;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      max-width: 100%;
      padding: 14px 26px;
      border-radius: 22px;
      background: {pill_bg};
      border: 1.5px solid {theme['border']};
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.36);
    }}
    .cap-w {{
      display: inline-block;
      padding: 3px 10px;
      border-radius: 10px;
      font-size: {font_px}px;
      font-weight: 800;
      line-height: 1.18;
      letter-spacing: -0.015em;
      color: {pill_text};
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
    """Write a complete, Studio-editable HyperFrames project for the timed storyboard."""
    project_dir = Path(project_dir)
    comp_dir = project_dir / "compositions"
    assets_dir = project_dir / "assets"
    comp_dir.mkdir(parents=True, exist_ok=True)
    assets_dir.mkdir(parents=True, exist_ok=True)

    fmt = FORMATS.get(storyboard["format"], FORMATS["short"])
    theme = THEMES.get(storyboard["theme"], THEMES["editorial-dark"])
    width, height, fps = int(fmt["width"]), int(fmt["height"]), int(fmt["fps"])
    total_dur = round(float(timing["totalDurationSec"]), 3)
    scenes = timing["scenes"]

    # Copy voiceover asset into project's assets/ directory.
    voice_dest = assets_dir / "voiceover.mp3"
    voice_src = Path(timing["audioFile"])
    if voice_src.resolve() != voice_dest.resolve():
        shutil.copy2(voice_src, voice_dest)

    scene_hosts = []
    for idx, scene in enumerate(scenes):
        sid = scene["id"]
        scene_html = _compile_scene_html(scene, idx, len(scenes), theme, width, height)
        (comp_dir / f"{sid}.html").write_text(scene_html, encoding="utf-8")
        scene_hosts.append(
            f'      <div id="{sid}" class="clip" data-composition-id="{sid}" '
            f'data-composition-src="compositions/{sid}.html" data-track-kind="graphics" '
            f'data-start="{float(scene["startSec"]):.3f}" data-duration="{float(scene["durationSec"]):.3f}" '
            f'data-track-index="0" data-width="{width}" data-height="{height}" style="z-index: 1"></div>'
        )

    captions_host = ""
    if caption_style != "off" and timing.get("words"):
        cap_html = _compile_captions_html(timing["words"], total_dur, theme, width, height, style=caption_style)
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
    ], ensure_ascii=False)

    index_html = f"""<!doctype html>
<html lang="{_esc(storyboard.get('language', 'en'))}" data-composition-variables='{_esc(variables)}'>
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width={width}, height={height}" />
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


def compile_thumbnail_project(thumb_dir, thumbnail_spec, theme_id):
    """Build a crisp 1280×720 HyperFrames still composition (`data-no-timeline`) for YouTube thumbnails."""
    thumb_dir = Path(thumb_dir)
    thumb_dir.mkdir(parents=True, exist_ok=True)
    theme = THEMES.get(theme_id, THEMES["editorial-dark"])
    headline = _esc(thumbnail_spec.get("headline") or "EXPLAINED")
    subtext = _esc(thumbnail_spec.get("subtext") or "")
    badge = _esc(thumbnail_spec.get("badge") or "EXPLAINER")
    metric = _esc(thumbnail_spec.get("metric") or "")

    html_doc = f"""<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1280, height=720" />
    <style>
      * {{ margin: 0; padding: 0; box-sizing: border-box; }}
      html, body {{ width: 1280px; height: 720px; overflow: hidden; background: {theme['bg']}; }}
      #root {{
        position: relative; width: 1280px; height: 720px; overflow: hidden;
        background:
          radial-gradient(circle at 82% 24%, {theme['accentSoft']} 0%, transparent 52%),
          linear-gradient(135deg, {theme['bg']} 0%, {theme['bgAlt']} 100%);
        font-family: '{theme['bodyFont']}', 'Inter', sans-serif; color: {theme['text']};
        padding: 68px 78px; display: flex; flex-direction: column; justify-content: space-between;
      }}
      .grid {{
        position: absolute; inset: 0;
        background-image: linear-gradient(to right, {theme['grid']} 1px, transparent 1px),
                          linear-gradient(to bottom, {theme['grid']} 1px, transparent 1px);
        background-size: 48px 48px;
      }}
      .top {{ position: relative; display: flex; justify-content: space-between; align-items: center; }}
      .badge {{
        padding: 12px 24px; border-radius: 999px; background: {theme['accent']}; color: {theme['accentText']};
        font-family: '{theme['monoFont']}', monospace; font-size: 24px; font-weight: 900; letter-spacing: 0.12em; text-transform: uppercase;
      }}
      .metric {{
        padding: 14px 28px; border-radius: 18px; background: {theme['surface']}; border: 2px solid {theme['accent']};
        font-family: '{theme['monoFont']}', monospace; font-size: 42px; font-weight: 900; color: {theme['accent']};
      }}
      .mid {{ position: relative; display: flex; flex-direction: column; gap: 22px; max-width: 1060px; }}
      .title {{
        font-family: '{theme['displayFont']}', 'Inter', sans-serif; font-size: 108px; font-weight: 900;
        line-height: 0.98; letter-spacing: -0.04em; text-transform: uppercase;
      }}
      .bar {{ width: 200px; height: 10px; border-radius: 999px; background: {theme['accent']}; }}
      .sub {{ font-size: 34px; font-weight: 700; color: {theme['muted']}; }}
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="thumb" data-no-timeline data-start="0" data-duration="1" data-width="1280" data-height="720" data-fps="30">
      <div class="grid" data-layout-ignore></div>
      <div class="top">
        <span class="badge">{badge}</span>
        {f'<span class="metric">{metric}</span>' if metric else ''}
      </div>
      <div class="mid">
        <h1 class="title">{headline}</h1>
        <div class="bar"></div>
        {f'<p class="sub">{subtext}</p>' if subtext else ''}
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
