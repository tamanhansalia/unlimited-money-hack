"""Native Moh4696/cinematic-skill Continuous-Camera Skia Renderer for 2PixelHack.

Turns any 2PixelHack explainer storyboard + Whisper-timed narration into a true continuous-camera
documentary film on ONE giant spatial evidence wall (cork / slate / night / paper / blueprint):
- Continuous gliding camera (Fritsch-Carlson spline + organic handheld float + 8x motion blur)
- Radial spotlight dimming everything outside the active hero exhibit
- Red string (StringLine) drawing pin-to-pin between exhibits as the camera travels across the wall
- Sweeping yellow cold-open tape (BigText), pinned PaperDoc with grey redacted lines & yellow
  highlighter sweeps, rolling Counters, hand-drawn PenMark ellipses/underlines, and slamming
  crimson rubber Stamps with physical camera shake
- Procedural cinematic SFX (build_sfx.py) + two-pass -15 LUFS mastering (mix_soundtrack.py)
- Safe-zone word-synced burned captions (portrait 1080x1920 Shorts & widescreen 1920x1080 YouTube)
"""

import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

BOARD_CACHE_DIR = Path.home() / ".cache" / "2pixelhack" / "cinematic_boards"


def find_skill_scripts():
    for root in (Path.home() / ".agents" / "skills", Path.home() / ".claude" / "skills"):
        scripts = root / "cinematic-film" / "scripts"
        if (scripts / "engine.py").is_file() and (scripts / "render.py").is_file():
            return scripts
    return None


def is_available():
    if find_skill_scripts() is None:
        return False
    try:
        import PIL  # noqa: F401
        import skia  # noqa: F401
        return True
    except Exception:
        return False


def _ensure_board_textures(scripts_dir, proj_dir):
    """Generate Skia board textures once into ~/.cache/2pixelhack/cinematic_boards and link/copy into project."""
    BOARD_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    needed = ("cork_dark.png", "slate.png", "charcoal.png", "paper.png", "studio.png", "night.png", "blueprint.png")
    if not all((BOARD_CACHE_DIR / name).is_file() for name in needed):
        tmp_proj = BOARD_CACHE_DIR / "_gen"
        tmp_proj.mkdir(parents=True, exist_ok=True)
        (tmp_proj / "photos.json").write_text('{"grade":"natural","photos":[]}\n', encoding="utf-8")
        subprocess.run(
            [sys.executable, str(scripts_dir / "prep_assets.py"), "--project", str(tmp_proj)],
            capture_output=True, text=True, check=True,
        )
        gen_prep = tmp_proj / "assets" / "prep"
        for png in gen_prep.glob("*.png"):
            shutil.copy2(png, BOARD_CACHE_DIR / png.name)
        shutil.rmtree(tmp_proj, ignore_errors=True)

    prep_dir = Path(proj_dir) / "assets" / "prep"
    (prep_dir / "photos").mkdir(parents=True, exist_ok=True)
    (prep_dir / "photos" / "meta.json").write_text("{}\n", encoding="utf-8")
    for png in BOARD_CACHE_DIR.glob("*.png"):
        dst = prep_dir / png.name
        if not dst.exists():
            try:
                os.symlink(png, dst)
            except OSError:
                shutil.copy2(png, dst)


def _parse_counter_value(raw_str):
    s = str(raw_str or "10").strip()
    m = re.match(r"^([^0-9-]*)(-?\d+(?:,\d{3})*(?:\.\d+)?)(.*)$", s)
    if not m:
        return "", 10, s
    prefix = m.group(1).strip()
    num_raw = m.group(2).replace(",", "")
    suffix = m.group(3).strip()
    val = float(num_raw) if "." in num_raw else int(num_raw)
    return prefix, val, suffix


def _build_scene_py(storyboard, timing, *, width, height, look="wall"):
    """Generate a deterministic, non-overlapping continuous-camera scene.py for Moh4696/cinematic-skill."""
    is_short = height > width
    scenes = timing["scenes"]
    n = len(scenes)
    # Spatial layout on ONE giant wall:
    # Arrange scenes in a clean 2-row zigzag documentary wall so red strings connect cleanly
    # and the final camera pull-back reveals the ENTIRE board!
    step_x = 5600 if is_short else 5800
    row_y = 4600 if is_short else 3600
    positions = []
    for i in range(n):
        col = i % 3
        row = i // 3
        x = (col - 1) * step_x + (1200 if row % 2 == 1 else 0)
        y = row * row_y + ((-450 if i % 2 == 0 else 450) if n > 2 else 0)
        positions.append((x, y))

    # Zoom tuned so every exhibit fills ~82% of width on BOTH 9:16 portrait and 16:9 widescreen!
    base_zoom = 0.88 if is_short else 0.72
    wide_zoom = 0.24 if is_short else 0.26
    mid_x = round(sum(p[0] for p in positions) / max(1, n))
    mid_y = round(sum(p[1] for p in positions) / max(1, n))

    scene_data_js = json.dumps({
        "topic": storyboard.get("topic") or "Explainer",
        "look": look,
        "isShort": is_short,
        "baseZoom": base_zoom,
        "wideZoom": wide_zoom,
        "midX": mid_x,
        "midY": mid_y,
        "positions": positions,
        "scenes": [
            {
                "id": i + 1,
                "visualType": sc.get("visualType") or "stat_counter",
                "kicker": (sc.get("kicker") or f"EXHIBIT 0{i + 1}").upper()[:28],
                "headline": (sc.get("headline") or "")[:48],
                "subtext": (sc.get("subtext") or "")[:72],
                "narration": sc.get("narration") or "",
                "data": sc.get("data") or {},
                "start": float(sc.get("startSec") or 0.0),
                "end": float(sc.get("endSec") or 4.0),
                "counter": _parse_counter_value((sc.get("data") or {}).get("value") or (sc.get("data") or {}).get("metric") or ""),
            }
            for i, sc in enumerate(scenes)
        ],
    }, ensure_ascii=False, indent=2)

    return f'''"""Auto-generated continuous-camera documentary scene for 2PixelHack (Moh4696/cinematic-skill)."""
import json
from engine import (
    CREAM, HILITE, INK, MUSTARD, RED, RUST, WHITE,
    BigText, Card, Counter, Film, PaperDoc, PenMark, Route, Stamp, StringLine,
)

SPEC = json.loads({json.dumps(scene_data_js)})


def _trim_words(text, limit):
    s = " ".join(str(text or "").split())
    if len(s) <= limit:
        return s
    cut = s[:limit].rsplit(" ", 1)[0].rstrip(",;:-")
    return cut if len(cut) >= limit // 2 else s[:limit]


def _wrap_short(text, limit=34):
    words = str(text or "").split()
    out, cur = [], ""
    for w in words:
        nxt = (cur + " " + w).strip()
        if len(nxt) > limit and cur:
            out.append(cur)
            cur = w
        else:
            cur = nxt
    if cur:
        out.append(cur)
    return out[:3] or [""]


def build_film(doc):
    L, E = doc.L, doc.E
    res = doc.res()
    look = SPEC["look"]
    is_light = look in ("paper", "studio")
    fg = INK if is_light else WHITE
    sub_col = (80, 74, 68) if is_light else (206, 196, 180)
    card_bg = (248, 245, 238) if is_light else (238, 231, 214)

    film = Film(doc.duration, fps=30, look=look)
    film.fade_in = 0.45
    film.fade_out = 1.15
    scenes = SPEC["scenes"]
    positions = SPEC["positions"]
    z0 = SPEC["baseZoom"]
    is_short = SPEC["isShort"]
    # Keep hero slightly above center on 9:16 Shorts so captions sit cleanly in the lower band!
    cam_y_bias = 420 if is_short else 160

    pin_anchors = []
    for idx, sc in enumerate(scenes):
        sid = sc["id"]
        t0 = L(sid)
        t1 = E(sid)
        span = max(1.2, t1 - t0)
        x, y = positions[idx]
        vt = sc["visualType"]
        d = sc["data"]
        rot = -1.4 if idx % 2 == 0 else 1.3
        pin_anchors.append((x, y - 1480))

        # Red string connecting previous exhibit on the wall to this exhibit!
        if idx > 0:
            film.add(StringLine(pin_anchors[idx - 1], pin_anchors[idx], t_in=max(0.0, t0 - 0.35),
                                dur=0.7, sag=0.04, width=16, persist=True))

        # Kicker label above every exhibit
        film.add(BigText(sc["kicker"], x, y - 1220, 150, max(0.0, t0 - 0.1), rgb=HILITE if not is_light else RED,
                         shadow=not is_light, grunge=False, hit=None))

        if idx == 0 or vt == "hook_hero":
            # Iconic cinematic-skill Cold-Open: sweeping full yellow tape ribbon + dark condensed type + slammed stamp!
            hl = sc["headline"].upper() or SPEC["topic"][:32].upper()
            hl_lines = _wrap_short(hl, 20 if is_short else 28)
            hl_size = 380 if len(hl_lines) == 1 and len(hl_lines[0]) <= 18 else (300 if len(hl_lines) == 1 else 270)
            for li, hline in enumerate(hl_lines[:2]):
                ly = y - 280 + li * (hl_size + 55)
                film.add(BigText(hline, x, ly, hl_size, max(0.0, t0 - 0.05 + li * 0.12),
                                 type_on=0.5, bar=HILITE, bar_h=0.92, rgb=(22, 18, 15), shadow=False, grunge=True))
            if sc["subtext"]:
                film.add(BigText(_trim_words(sc["subtext"].upper(), 40), x, y + (360 if len(hl_lines) == 1 else 460), 140, t0 + 0.35,
                                 rgb=sub_col, shadow=not is_light, grunge=False, hit=None))
            badge = _trim_words(str(d.get("metric") or d.get("highlight") or d.get("badge") or "VERIFIED").upper(), 18)
            film.add(Stamp(badge, x + 220, y + 780, size=230, rot=-8.0, t_in=t0 + min(0.9, span * 0.35),
                           rgb=RED, shake=True))
            film.cue("boom", max(0.0, t0 + 0.05), 0.52)

        elif vt == "stat_counter":
            pref, val, suff = sc["counter"]
            film.add(BigText(sc["headline"].upper(), x, y - 820, 260, t0, rgb=fg, shadow=not is_light, hit=None))
            film.add(Counter(x, y + 80, 640, val, t0 + 0.15, dur=min(1.15, span * 0.42),
                             prefix=pref, suffix=suff,
                             caption=str(d.get("label") or d.get("unit") or sc["subtext"]).upper()[:38],
                             rgb=fg))
            film.add(PenMark("ellipse", x, y - 60, 2500, 1020, t_in=t0 + min(1.0, span * 0.48),
                             dur=0.65, width=26, seed=idx + 5, rot=-2.0, rgb=RED))
            delta = str(d.get("delta") or "").upper()[:22]
            if delta:
                film.add(Stamp(delta, x + 360, y + 720, size=185, rot=-6.0, t_in=t0 + min(1.3, span * 0.62), rgb=RED, shake=True))

        elif vt in ("quote_callout", "code_terminal"):
            doc_title = str(d.get("filename") or d.get("attribution") or sc["kicker"]).upper()[:32]
            real_sent = str(
                d.get("quote")
                or (d.get("lines") or [""])[min(int(d.get("highlightLine") or 0), max(0, len(d.get("lines") or [""]) - 1))]
                or sc["headline"]
            )[:125]
            pdoc = film.add(PaperDoc(
                x, y, 2750, 2100, rot=rot, t_in=t0, rows=12, sentence_row=5, sentence_size=92,
                header=((doc_title, 128, "cond"), (sc["headline"].upper()[:42], 78, "mono")),
                sentence=real_sent,
            ))
            # Sweep bright yellow highlighter across the real sentence on the archival document!
            spans = pdoc.phrase_spans(res, real_sent[:48])
            for k_i, ((hx, hy), hw) in enumerate(spans[:2]):
                film.add(PenMark("highlight", hx, hy - 22, hw + 60, 0,
                                 t_in=t0 + 0.45 + 0.25 * k_i, dur=0.45, width=108, rot=rot, seed=10 + idx + k_i))

        elif vt == "comparison_split":
            L_side = d.get("left") or {{"title": "Old Way", "points": ["Manual friction"]}}
            R_side = d.get("right") or {{"title": "New Way", "points": ["Compounding edge"]}}
            film.add(BigText(sc["headline"].upper(), x, y - 920, 250, t0, rgb=fg, shadow=not is_light, hit=None))
            dx = 960
            film.add(Card(x - dx, y + 120, 1680, 1380, t0 + 0.08,
                          title=str(L_side.get("title") or "MYTH").upper()[:20],
                          lines=[str(p)[:34] for p in (L_side.get("points") or [])[:3]],
                          rgb=card_bg, text_rgb=INK, accent=RED, title_size=195, body_size=105))
            film.add(Card(x + dx, y + 120, 1680, 1380, t0 + min(0.55, span * 0.28),
                          title=str(R_side.get("title") or "REALITY").upper()[:20],
                          lines=[str(p)[:34] for p in (R_side.get("points") or [])[:3]],
                          rgb=card_bg, text_rgb=INK, accent=(36, 138, 86), title_size=195, body_size=105))
            film.add(Route((x - dx + 860, y + 120), (x + dx - 860, y + 120),
                           t_in=t0 + min(0.4, span * 0.22), dur=0.45, bend=-0.35, width=24, rgb=HILITE))
            film.add(Stamp(str(R_side.get("badge") or "WINNER").upper()[:16], x + dx + 80, y + 660,
                           size=175, rot=-7.0, t_in=t0 + min(1.05, span * 0.55), rgb=(30, 132, 82), shake=True))

        elif vt == "bar_chart":
            bars = (d.get("bars") or [])[:4]
            lines = [f"{{b.get('label', '')}}  —  {{b.get('display', b.get('value', ''))}}" for b in bars]
            film.add(Card(x, y, 2900, 1780, t0, title=sc["headline"].upper()[:28], lines=lines,
                          rgb=card_bg, text_rgb=INK, accent=RED, title_size=220, body_size=128))
            win = next((b for b in bars if b.get("highlight")), bars[-1] if bars else None)
            if win:
                film.add(Stamp(f"{{win.get('label', 'TOP')}}: {{win.get('display', '')}}".upper()[:20],
                               x + 360, y + 680, size=180, rot=-6.0, t_in=t0 + min(0.9, span * 0.45), rgb=RED, shake=True))

        elif vt == "line_chart":
            pts = (d.get("points") or [])[:5]
            lines = [f"{{p.get('label', '')}}:  {{p.get('display') or p.get('value', '')}}" for p in pts]
            film.add(Card(x, y, 2900, 1840, t0, title=sc["headline"].upper()[:28], lines=lines,
                          rgb=card_bg, text_rgb=INK, accent=RUST, title_size=220, body_size=122))
            callout = str(d.get("callout") or "").upper()[:20]
            if callout:
                film.add(BigText(callout, x, y + 1060, 260, t0 + min(0.75, span * 0.4),
                                 bar=HILITE, bar_h=0.9, rgb=(22, 18, 15), shadow=False))

        elif vt in ("process_flow", "timeline_steps"):
            raw_items = d.get("events") if vt == "timeline_steps" else d.get("steps")
            items = (raw_items or [])[:3]
            lines = [f"{{it.get('date') or it.get('tag') or ''}} · {{it.get('title', '')}} — {{it.get('detail', '')}}"[:48] for it in items]
            film.add(Card(x, y, 3000, 1840, t0, title=sc["headline"].upper()[:28], lines=lines,
                          rgb=card_bg, text_rgb=INK, accent=MUSTARD, title_size=220, body_size=112))
            film.add(PenMark("underline", x, y - 540, 2200, 50, t_in=t0 + 0.4, dur=0.5, width=24, rgb=RED))

        else:
            # takeaway_close — wrap safely into 1-2 lines so text NEVER clips portrait edges!
            take = _trim_words(str(d.get("takeaway") or sc["headline"]).upper(), 56)
            take_lines = _wrap_short(take, 20 if is_short else 28)[:2]
            t_size = 270 if len(take_lines) == 1 else 230
            for li, tline in enumerate(take_lines):
                film.add(BigText(tline, x, y - 340 + li * (t_size + 40), t_size, t0 + li * 0.15,
                                 rgb=fg, shadow=not is_light, type_on=0.45))
            film.add(PenMark("ellipse", x, y - 240 + (85 if len(take_lines) > 1 else 0), 3050, 960 if len(take_lines) > 1 else 720,
                             t_in=t0 + 0.55, dur=0.7, width=26, seed=29, rot=-1.5, rgb=RED))
            cta = _trim_words(str(d.get("cta") or sc["subtext"] or "FOLLOW FOR MORE").upper(), 36)
            cta_size = 155 if len(cta) <= 24 else 128
            film.add(BigText(cta, x, y + 480, cta_size, t0 + min(0.9, span * 0.45),
                             bar=HILITE, bar_h=0.92, rgb=(22, 18, 15), shadow=False))
            film.cue("boom", t0 + 0.1, 0.48)

        # Smooth camera arrival + gentle drift across each exhibit with spotlight locked on it!
        arrive = max(0.0, t0 + 0.45) if idx > 0 else 0.0
        film.shot(arrive, x, y + cam_y_bias, z0, rot=rot * 0.45, radius=2400, strength=0.6)
        drift_t = max(arrive + 0.35, t1 - 0.15)
        film.shot(drift_t, x + (140 if idx % 2 == 0 else -140), y + cam_y_bias - 90, z0 * 1.05, rot=rot * 0.2, radius=2500, strength=0.58)
        if idx > 0:
            film.cue("riser", max(0.0, t0 - 0.7), 0.36, dur=0.65)

    # Grand documentary pull-back revealing the ENTIRE connected evidence wall at the very end!
    film.shot(max(0.5, doc.duration - 0.45), SPEC["midX"], SPEC["midY"] + (300 if is_short else 0),
              SPEC["wideZoom"], rot=0.0, radius=18000, strength=0.14)
    return film
'''


def _burn_safe_captions(scripts_dir, proj_dir, raw_mp4, audio_m4a, out_mp4, *, width, height, style="highlighter"):
    """Burn crisp Whisper word-synced Skia captions cleanly into BOTH 9:16 portrait Shorts & 16:9 YouTube widescreen."""
    is_portrait = height > width
    sys.path.insert(0, str(scripts_dir))
    import numpy as np
    import skia
    from engine import HILITE, Res, draw_text, ease_out_cubic, paint, ramp, text_width

    timing = json.loads((Path(proj_dir) / "audio" / "timing.json").read_text(encoding="utf-8"))
    words = []
    for seg in timing.get("segments") or []:
        ws = seg.get("words") or []
        if ws:
            for item in ws:
                words.append((str(item["word"]), float(item["start"]), float(item["end"])))
        else:
            toks = str(seg.get("caption") or "").split()
            if not toks:
                continue
            dt = (float(seg["end"]) - float(seg["start"])) / len(toks)
            for j, tok in enumerate(toks):
                words.append((tok, float(seg["start"]) + j * dt, float(seg["start"]) + (j + 1) * dt))

    max_words = 3 if is_portrait else 6
    chunks = []
    buf = []
    for tok, st, en in words:
        buf.append((tok, st, en))
        if len(buf) >= max_words or (tok and tok[-1] in ".?!;:" and len(buf) >= max(2, max_words // 2)):
            chunks.append({"words": buf, "t0": buf[0][1], "t1": buf[-1][2] + 0.06})
            buf = []
    if buf:
        chunks.append({"words": buf, "t0": buf[0][1], "t1": buf[-1][2] + 0.12})
    for a, b in zip(chunks, chunks[1:]):
        a["t1"] = min(a["t1"], max(a["t0"] + 0.1, b["t0"] - 0.02))

    res = Res(width / 3840.0, None, None)
    surf = skia.Surface.MakeRaster(skia.ImageInfo.Make(width, height, skia.ColorType.kRGBA_8888_ColorType, skia.AlphaType.kPremul_AlphaType))
    fps = 30
    dur = float(timing.get("total_duration") or 10.0)
    total_frames = int(round(dur * fps))

    dec = subprocess.Popen(
        ["ffmpeg", "-v", "error", "-i", str(raw_mp4), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        stdout=subprocess.PIPE,
    )
    enc = subprocess.Popen(
        [
            "ffmpeg", "-v", "error", "-y",
            "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{width}x{height}", "-r", str(fps), "-i", "-",
            "-i", str(audio_m4a),
            "-map", "0:v:0", "-map", "1:a:0",
            "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart",
            str(out_mp4),
        ],
        stdin=subprocess.PIPE,
    )
    frame_bytes = width * height * 3
    y_center = int(height * (0.70 if is_portrait else 0.885))
    y_band_top = max(0, y_center - 115)
    y_band_bot = min(height, y_center + 115)
    base_size = 62.0 if is_portrait else 58.0
    is_clean = style == "clean"

    for n in range(total_frames + 12):
        buf_raw = dec.stdout.read(frame_bytes)
        if len(buf_raw) < frame_bytes:
            break
        t = n / fps
        active = next((c for c in chunks if c["t0"] - 0.02 <= t < c["t1"]), None)
        if active is not None:
            frame = np.frombuffer(buf_raw, np.uint8).reshape(height, width, 3).copy()
            with surf as cv:
                cv.clear(skia.Color(0, 0, 0, 0))
                size = base_size
                w_texts = [w[0] if is_clean else w[0].upper() for w in active["words"]]
                gap = 20.0
                widths = [text_width(res, wt, size, "cond", 0.03) for wt in w_texts]
                tot_w = sum(widths) + gap * (len(w_texts) - 1)
                max_w = width - (240 if is_portrait else 280)
                if tot_w > max_w:
                    scale_f = max_w / max(1.0, tot_w)
                    size *= scale_f
                    gap *= scale_f
                    widths = [text_width(res, wt, size, "cond", 0.03) for wt in w_texts]
                    tot_w = sum(widths) + gap * (len(w_texts) - 1)
                # Shift slightly left on portrait Shorts so captions clear the right-side action rail (x > 920).
                center_x = (width * 0.455) if is_portrait else (width * 0.5)
                x0 = max(64.0, center_x - tot_w / 2.0)
                pad_x, pad_y = 26.0, 22.0
                cv.drawRoundRect(
                    skia.Rect.MakeXYWH(x0 - pad_x, y_center - size * 0.72 - pad_y * 0.5, tot_w + pad_x * 2, size * 1.18 + pad_y),
                    8, 8, paint((12, 10, 8), 0.78 if is_clean else 0.88),
                )
                if not is_clean:
                    cv.drawRect(
                        skia.Rect.MakeXYWH(x0 - pad_x, y_center + size * 0.46 + pad_y * 0.35, tot_w + pad_x * 2, 6),
                        paint(HILITE, 0.96),
                    )
                cur_x = x0
                for (wt, ws_t, we_t), ww in zip(active["words"], widths):
                    shown = wt if is_clean else wt.upper()
                    is_now = ws_t <= t <= we_t + 0.08
                    if is_now and not is_clean:
                        swipe = ease_out_cubic(ramp(t, ws_t - 0.02, 0.12))
                        cv.drawRect(
                            skia.Rect.MakeXYWH(cur_x - 8, y_center - size * 0.68, (ww + 16) * max(0.2, swipe), size * 1.05),
                            paint(HILITE, 0.96),
                        )
                        draw_text(cv, res, shown, cur_x, y_center + size * 0.16, size, "cond", (18, 14, 11), 1.0, 0.03, "left")
                    else:
                        rgb = HILITE if (is_now and is_clean) else (246, 242, 232)
                        draw_text(cv, res, shown, cur_x, y_center + size * 0.16, size, "cond", rgb, 0.96, 0.03, "left")
                    cur_x += ww + gap
            layer = surf.makeImageSnapshot().toarray(colorType=skia.ColorType.kRGBA_8888_ColorType)
            a = layer[y_band_top:y_band_bot, :, 3:4].astype(np.float32) * (1.0 / 255.0)
            frame[y_band_top:y_band_bot] = np.clip(
                frame[y_band_top:y_band_bot].astype(np.float32) * (1.0 - a) + layer[y_band_top:y_band_bot, :, :3],
                0, 255,
            ).astype(np.uint8)
            enc.stdin.write(frame.tobytes())
        else:
            enc.stdin.write(buf_raw)
    enc.stdin.close()
    enc.wait()
    dec.wait()
    if enc.returncode != 0:
        raise RuntimeError("Cinematic caption burn failed.")


def render_cinematic_project(project_dir, storyboard, timing, output_mp4, *, caption_style="kinetic",
                             quality="looks", look="wall", thumb_png=None):
    """Compile and render a full Moh4696/cinematic-skill continuous-camera film from a 2PixelHack storyboard."""
    scripts_dir = find_skill_scripts()
    if not scripts_dir:
        raise RuntimeError("cinematic-film skill scripts were not found.")

    proj_dir = Path(project_dir) / "cinematic"
    audio_dir = proj_dir / "audio"
    out_dir = proj_dir / "out"
    audio_dir.mkdir(parents=True, exist_ok=True)
    out_dir.mkdir(parents=True, exist_ok=True)

    _ensure_board_textures(scripts_dir, proj_dir)

    # Convert our mastered voiceover into audio/narration.m4a for cinematic-skill's mixer
    narr_m4a = audio_dir / "narration.m4a"
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-i", str(timing["audioFile"]), "-ar", "48000", "-ac", "1", "-c:a", "aac", "-b:a", "192k", str(narr_m4a)],
        capture_output=True, text=True, check=True,
    )

    total_dur = round(float(timing["totalDurationSec"]) + 0.9, 3)
    cin_timing = {
        "total_duration": total_dur,
        "lead_in": 0.0,
        "tail_out": 0.9,
        "tempo": 1.0,
        "segments": [
            {
                "id": idx + 1,
                "scene": sc.get("chapter") or sc.get("kicker") or f"Scene {idx + 1}",
                "caption": sc.get("narration") or "",
                "vo": sc.get("narration") or "",
                "start": round(float(sc["startSec"]), 3),
                "end": round(float(sc["endSec"]), 3),
                "duration": round(float(sc["durationSec"]), 3),
                "words": sc.get("words") or [],
            }
            for idx, sc in enumerate(timing["scenes"])
        ],
    }
    (audio_dir / "timing.json").write_text(json.dumps(cin_timing, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    fmt_map = {"short": (1080, 1920), "quick": (1080, 1920), "long": (1920, 1080)}
    width, height = fmt_map.get(storyboard.get("format"), (1080, 1920))

    scene_code = _build_scene_py(storyboard, timing, width=width, height=height, look=look)
    (proj_dir / "scene.py").write_text(scene_code, encoding="utf-8")

    # 1. Extract SFX cues & synthesize documentary sound effects (boom, stamp, whoosh, riser, pen, paper)
    print("Render progress: 15%", flush=True)
    subprocess.run([sys.executable, str(scripts_dir / "render.py"), "--project", str(proj_dir), "--cues"],
                   capture_output=True, text=True, check=True)
    mix_m4a = audio_dir / "mix.m4a"
    try:
        subprocess.run([sys.executable, str(scripts_dir / "build_sfx.py"), "--project", str(proj_dir)],
                       capture_output=True, text=True, check=True)
        subprocess.run(
            [sys.executable, str(scripts_dir / "mix_soundtrack.py"), "--project", str(proj_dir),
             "--voice", str(narr_m4a), "--sfx", str(audio_dir / "sfx.wav"), "--out", str(mix_m4a), "--sfx-db", "-6"],
            capture_output=True, text=True, check=True,
        )
    except Exception:
        shutil.copy2(narr_m4a, mix_m4a)

    # 2. Parallel Skia continuous-camera render!
    print("Render progress: 35%", flush=True)
    raw_mp4 = out_dir / "raw.mp4"
    crf = "20" if quality == "draft" else ("18" if quality == "looks" else "15")
    workers = str(min(6, max(2, (os.cpu_count() or 4) - 1)))
    proc = subprocess.run(
        [
            sys.executable, str(scripts_dir / "render.py"),
            "--project", str(proj_dir),
            "--size", f"{width}x{height}",
            "--workers", workers,
            "--crf", crf,
            "--out", str(raw_mp4),
            "--audio", str(mix_m4a),
        ],
        capture_output=True, text=True, check=False,
    )
    if proc.returncode != 0 or not raw_mp4.is_file():
        raise RuntimeError(f"Cinematic Skia render failed: {(proc.stderr or proc.stdout)[-800:]}")

    print("Render progress: 80%", flush=True)
    output_mp4 = Path(output_mp4).resolve()
    output_mp4.parent.mkdir(parents=True, exist_ok=True)
    if caption_style != "off":
        cap_mode = "clean" if caption_style == "clean" else "highlighter"
        _burn_safe_captions(scripts_dir, proj_dir, raw_mp4, mix_m4a, output_mp4, width=width, height=height, style=cap_mode)
    else:
        shutil.copy2(raw_mp4, output_mp4)

    # 3. Extract a crisp cover/thumbnail matching the video's orientation (9:16 for Shorts, 16:9 for YouTube).
    if thumb_png:
        try:
            thumb_size = "720x1280" if height > width else "1280x720"
            subprocess.run(
                [sys.executable, str(scripts_dir / "render.py"), "--project", str(proj_dir),
                 "--probe", "1.4", "--size", thumb_size],
                capture_output=True, text=True, check=True,
            )
            probes = sorted((proj_dir / "out" / "probe").glob("*.png"))
            if probes:
                Path(thumb_png).parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(probes[0], thumb_png)
        except Exception:
            pass

    print("Render progress: 100%", flush=True)
    return output_mp4
