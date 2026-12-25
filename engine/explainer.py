#!/usr/bin/env python3
"""2PixelHack AI Explainer Studio CLI (v3).

End-to-end pipeline:
Topic / Reference URL → Last-30-Days Research Dossier (Last30Days CLI + HN + GitHub + YouTube Outliers + Comments)
→ Topic-Locked 5-Hook Humanized Script & Storyboard (yt-script + hookscore.py + Humanizer + alignment guard)
→ Studio Voiceover (VoiceStudio → Local Neural Kokoro-ONNX → Edge TTS) + local Whisper word alignment + Studio SFX
→ 3D Film (explainer_film: an AI director stages a photoreal film shot by shot, a critic reviews it), or
  7 Full-Bleed YouTube Motion Styles (Stick-Figure, Cinematic Evidence Wall, Vox Collage, Kurzgesagt, Dan Koe,
  Fireship Tech, 3D Isometric Breakdown) OR AI Motion Director bespoke coded scenes → MP4 + 1280×720 Thumbnail
→ Atomic Library install.
"""

import argparse
import datetime
import json
import re
import shutil
import sys
import threading
import time
import uuid
from pathlib import Path

import explainer_ai
import explainer_anim_skills
import explainer_cinematic
import explainer_director
import explainer_film
import explainer_render
import explainer_research
import explainer_study
import explainer_tts
import studio_voice

PRESETS = json.loads(Path(__file__).with_name("explainer-presets.json").read_text(encoding="utf-8"))


def slugify(text, limit=48):
    slug = re.sub(r"[^a-z0-9]+", "-", str(text or "").lower()).strip("-")
    return (slug[:limit].strip("-") or "explainer")


def format_size(num_bytes):
    if num_bytes >= 1024 * 1024:
        return f"{num_bytes / (1024 * 1024):.2f} MB"
    return f"{num_bytes / 1024:.1f} KB"


def produce_explainer(
    *,
    topic,
    provider,
    seo_provider="",
    category="ai",
    fmt="short",
    style="",
    theme="",
    render_mode="fast",
    language="en",
    voice_id="",
    presenter="explainer-guy",
    sound_design="studio",
    captions="kinetic",
    quality="looks",
    notes="",
    niche="",
    source_url="",
    research_context=None,
    music_path="",
    storyboard_override=None,
    study="",
    job_id="",
    output_dir=None,
    recent_titles=(),
    recent_comments=(),
    preview=False,
    frames_only=False,
    force_offline_tts=False,
    resume_job="",
):
    """Run the complete explainer production pipeline and install into Library ready/."""
    if storyboard_override and storyboard_override.get("study"):
        study = storyboard_override["study"]
    if study:
        if study not in explainer_anim_skills.STUDIES:
            raise ValueError("Unknown study")
        if not explainer_anim_skills.is_available():
            raise RuntimeError("The animation skills kit is required for a study.")
        original = json.loads((Path(__file__).parent / "studies" / f"{study}.json").read_text(encoding="utf-8"))
        # The module and animation cues are trusted, fixed assets. Only text is editable.
        if storyboard_override:
            edits = storyboard_override.get("scenes") or []
            if len(edits) != len(original["scenes"]):
                raise ValueError("The directed project requires all seven scenes.")
            for sc, user in zip(original["scenes"], edits):
                for key in ("headline", "narration"):
                    if not str(user.get(key, "")).strip():
                        raise ValueError("Each shot needs a headline and narration.")
                    sc[key] = user[key]
        storyboard_override = original
        topic, category, style = (storyboard_override[k] for k in ("topic", "category", "style"))
        voice_id = voice_id or storyboard_override["voiceId"]
        source_url = storyboard_override["source"]
        research_context = {"sources": [{"title": topic, "url": source_url}]}
        fmt, presenter, render_mode, language = "quick", "none", "fast", "en"
    visual_study = not study and (render_mode == "study" or style == explainer_study.STYLE)
    if visual_study:
        if not explainer_anim_skills.is_available():
            raise RuntimeError("The animation skills kit is required for Visual Study mode.")
        if frames_only:
            raise ValueError("Visual Study frames are rendered after narration and direction.")
        given = (storyboard_override or {}).get("scenes")
        fmt = (explainer_study.length_of(len(given)) if isinstance(given, list) else "") or (fmt if fmt in explainer_study.LENGTHS else "quick")
        style, presenter = explainer_study.STYLE, "none"
    film = not study and not visual_study and (render_mode == "film" or style == explainer_film.STYLE)
    if film:
        able, why = explainer_film.availability()
        if not able:
            raise RuntimeError(why)
        if fmt == "long":
            raise ValueError("3D films are vertical shorts. Choose Short or Quick.")
        if frames_only:
            raise ValueError("A 3D film has no frames before it is directed. Generate it, then ask for changes.")
        style, presenter = explainer_film.STYLE, "none"
    if frames_only and not storyboard_override:
        raise ValueError("Draft your scenes before checking their frames.")
    out_root = Path(output_dir or (Path(__file__).resolve().parent / "output"))
    job_id = job_id or uuid.uuid4().hex
    if preview and not re.fullmatch(r"[a-f0-9]{32}", job_id):
        raise ValueError("Invalid preview ID.")
    ready_dir = out_root / "previews" / job_id if preview else out_root / "clips" / "ready"
    projects_root = out_root / "explainers"

    seo_provider = seo_provider or provider
    clip_id = f"exp_{job_id[:16]}_01"
    fmt_spec = PRESETS["formats"].get(fmt, PRESETS["formats"]["short"])
    chosen_style = explainer_study.STYLE if visual_study else explainer_ai.resolve_style_id(style or theme, category=category)
    chosen_mode = "study" if visual_study else "film" if film else "director" if render_mode == "director" else "fast"
    status = film_status() if film or visual_study else print
    project_dir = projects_root / clip_id
    resuming = bool((film or visual_study) and re.fullmatch(r"[a-f0-9]{32}", resume_job or ""))
    if resuming:
        # A stopped film or study keeps its script, voice and pictures. Its director's session belongs to
        # that folder, so the new job works there instead of starting over.
        project_dir = projects_root / f"exp_{resume_job[:16]}_01"

    # 1. Storyboard & Script (Topic-Locked + Research Dossier + yt-script + Humanizer)
    if visual_study:
        print("Explainer stage: script", flush=True)
        saved_board = project_dir / "storyboard.json"
        beats = (storyboard_override or {}).get("scenes")
        if saved_board.is_file():
            status("Continuing the stopped study")
            storyboard = json.loads(saved_board.read_text(encoding="utf-8"))
        elif isinstance(beats, list) and explainer_study.length_of(len(beats)):
            print("Using approved Visual Study storyboard...", flush=True)
            kicker = str(storyboard_override.get("studyKicker") or "HOW IT WORKS")
            scenes = [explainer_study.make_scene(idx, sc, kicker) for idx, sc in enumerate(beats)]
            if any(not sc["narration"] for sc in scenes):
                raise ValueError("Every beat needs narration.")
            words = sum(len(sc["narration"].split()) for sc in scenes)
            storyboard = {
                **storyboard_override,
                "topic": topic or storyboard_override.get("topic") or "Explainer",
                "category": category,
                "niche": niche or explainer_ai.CATEGORIES.get(category, explainer_ai.CATEGORIES["tech"])["niche"],
                "format": fmt,
                "style": explainer_study.STYLE,
                "theme": explainer_study.STYLE,
                "renderMode": "study",
                "studyLook": explainer_study.study_look(storyboard_override.get("studyLook")),
                "studyKicker": kicker,
                "presenter": "none",
                "soundDesign": sound_design,
                "language": "hi" if language == "hi" else "en",
                "voiceId": explainer_tts.normalize_voice_id(voice_id or storyboard_override.get("voiceId"), language),
                "wordCount": words,
                "estimatedDurationSec": round(words / 3.1, 1),
                "scenes": scenes,
            }
        else:
            storyboard = explainer_study.generate_study_storyboard(
                provider, topic, length=fmt, category=category, language=language, notes=notes,
                voice_id=voice_id, sound_design=sound_design, niche=niche,
                source_url=source_url, research_context=research_context, say=status,
            )
    elif film:
        print("Explainer stage: script", flush=True)
        saved_board = project_dir / "storyboard.json"
        if saved_board.is_file():
            status("Continuing the stopped film")
            storyboard = json.loads(saved_board.read_text(encoding="utf-8"))
        elif storyboard_override:
            storyboard = explainer_film.edited(storyboard_override, topic=topic, category=category, fmt=fmt, language=language, voice_id=voice_id, sound_design=sound_design)
        else:
            storyboard = explainer_film.generate(provider, topic, category=category, fmt=fmt, language=language, notes=notes, voice_id=voice_id, sound_design=sound_design,
                                                 niche=niche, source_url=source_url, research_context=research_context, recent_titles=recent_titles, say=status)
    elif storyboard_override:
        print("Explainer stage: script", flush=True)
        print("Using approved storyboard draft...", flush=True)
        storyboard = explainer_ai.normalize_storyboard(
            {**storyboard_override, "userEdited": True},
            topic=topic or storyboard_override.get("topic", "Explainer"),
            category=category, fmt=fmt, style=chosen_style, theme=chosen_style, language=language,
            voice_id=voice_id, presenter=presenter, sound_design=sound_design, render_mode=chosen_mode,
        )
        if not study and storyboard_override.get("userEdited"):
            for idx, requested in enumerate(storyboard_override["scenes"]):
                if idx >= len(storyboard["scenes"]) or not str(requested.get("narration") or "").strip():
                    raise ValueError(f"Scene {idx + 1} needs narration.")
                kind = requested.get("visualType")
                if kind and kind != storyboard["scenes"][idx]["visualType"]:
                    raise ValueError(f"Scene {idx + 1} needs valid {kind} data. Edit the scene or select a headline.")
        if research_context and isinstance(research_context, dict):
            storyboard["researchDossier"] = research_context
    else:
        print("Explainer stage: script", flush=True)
        print(f"Writing topic-locked script ({chosen_style}, {fmt_spec['label']}) with {provider}...", flush=True)
        storyboard = explainer_ai.generate_storyboard(
            provider, topic, category=category, fmt=fmt, style=chosen_style, theme=chosen_style,
            language=language, notes=notes, voice_id=voice_id, niche=niche,
            presenter=presenter, sound_design=sound_design, source_url=source_url,
            research_context=research_context, render_mode=chosen_mode,
        )
        hs = storyboard.get("hookScore") or {}
        if hs:
            print(f"Hook score: {hs.get('verdict', 0)}/100 ({hs.get('band', '')}) · {hs.get('formula', '')}", flush=True)
        align = storyboard.get("topicAlignment") or {}
        if align:
            print(f"Topic alignment: {'locked' if align.get('ok') else 'best-effort'} ({int(round(float(align.get('score', 1.0)) * 100))}%)", flush=True)

    if study:
        for sc, raw in zip(storyboard["scenes"], storyboard_override["scenes"]):
            sc["sound"] = raw["sound"]
            sc["chapter"] = sc["headline"]
        storyboard["study"] = study

    if frames_only:
        return explainer_anim_skills.storyboard_frames(storyboard)

    ready_dir.mkdir(parents=True, exist_ok=True)
    projects_root.mkdir(parents=True, exist_ok=True)
    print(f"Storyboard ready: {len(storyboard['scenes'])} scenes (~{storyboard['estimatedDurationSec']}s, {fmt_spec['width']}×{fmt_spec['height']})", flush=True)

    # 2. Studio Voiceover Synthesis + Whisper Millisecond Word Alignment + Studio SFX
    print("Explainer stage: voice", flush=True)
    work_dir = ready_dir / f".render-{job_id}-{clip_id}"
    if project_dir.exists() and not film and not resuming:
        shutil.rmtree(project_dir, ignore_errors=True)
    work_dir.mkdir(parents=True, exist_ok=True)
    project_dir.mkdir(parents=True, exist_ok=True)

    try:
        (project_dir / "storyboard.json").write_text(json.dumps(storyboard, indent=2, ensure_ascii=False), encoding="utf-8")
        max_dur = float(fmt_spec.get("maxSeconds") or 0) if fmt_spec["id"] in ("short", "quick") else 0.0
        if film:
            timing = explainer_film.record(storyboard, project_dir, captions=captions, force_offline=force_offline_tts, say=status)
        else:
            voice_options = {
                "speech_rate": explainer_study.SPEECH_RATE if visual_study else fmt_spec.get("speechRate", "+6%"),
                "music_path": music_path,
                "sound_design": storyboard.get("soundDesign", sound_design),
                "max_duration_sec": max_dur,
                "force_offline": force_offline_tts,
                "on_progress": lambda cur, total, sid: print(f"Synthesizing voiceover scene {cur} of {total} ({sid})...", flush=True),
            }
            timing = explainer_study.record(storyboard, project_dir, **voice_options) if visual_study else explainer_tts.synthesize_storyboard_audio(
                storyboard["scenes"], project_dir / "assets", voice_id=storyboard["voiceId"], language=storyboard["language"], **voice_options)
        print(f"Voiceover ready: {timing['totalDurationSec']:.1f}s ({', '.join(timing['engines'])}, {storyboard.get('soundDesign', sound_design)})", flush=True)

        # 3. Resilient YouTube Packaging, SEO & Chapters
        print("Explainer stage: package", flush=True)
        print(f"Packaging title, SEO, and chapters with {seo_provider}...", flush=True)
        if storyboard_override and isinstance(storyboard_override.get("packageOverride"), dict):
            packaged = storyboard_override["packageOverride"]
        elif provider == "local":
            packaged = explainer_ai.fallback_package(storyboard, timed_scenes=timing["scenes"], total_duration=timing["totalDurationSec"])
        else:
            packaged = None
            package_providers = [seo_provider]
            if provider and provider != seo_provider:
                package_providers.append(provider)
            for idx_p, pkg_provider in enumerate(package_providers):
                try:
                    if idx_p > 0:
                        print(f"SEO CLI fallback: retrying packaging with {pkg_provider}...", flush=True)
                    packaged = explainer_film.package(pkg_provider, storyboard, recent_titles=recent_titles, recent_comments=recent_comments) if film else explainer_ai.package_explainer(
                        pkg_provider, storyboard,
                        timed_scenes=timing["scenes"],
                        total_duration=timing["totalDurationSec"],
                        recent_titles=recent_titles,
                        recent_comments=recent_comments,
                    )
                    break
                except Exception as pkg_err:
                    print(f"Packaging with {pkg_provider} failed ({pkg_err}); trying fallback...", flush=True)
            if packaged is None:
                print("Using deterministic local packaging fallback.", flush=True)
                packaged = explainer_ai.fallback_package(
                    storyboard, timed_scenes=timing["scenes"], total_duration=timing["totalDurationSec"]
                )

        # 4 & 5. Render via:
        #   a) Native Moh4696/cinematic-skill Skia Engine (for `cinematic-board`)
        #   b) Native Multi-Skill 3D/GLSL/Vector Studio Engine (`claude-animation-skills`: Vox 3D map, PBR Breakdown,
        #      Map-Route, Anthropic GLSL, Kurzgesagt, Graph, Dan Koe, Minimalistic Graphics) for 9:16 portrait reels
        #   c) HyperFrames fallback / 16:9 widescreen / AI Motion Director
        use_native_cinematic = (
            storyboard["style"] == "cinematic-board"
            and chosen_mode == "fast"
            and explainer_cinematic.is_available()
            and not force_offline_tts
        )
        use_native_skills = (
            not visual_study
            and not use_native_cinematic
            and fmt_spec["width"] == 1080
            and fmt_spec["height"] == 1920
            and storyboard["style"] in explainer_anim_skills.MULTI_SKILL_STYLES
            and chosen_mode == "fast"
            and explainer_anim_skills.is_available()
            and not force_offline_tts
        )
        director_info = film_info = study_info = None
        render_engine = ("visual-study" if visual_study else "film-kit" if film else "study" if study else "cinematic-skill-skia" if use_native_cinematic
                         else "claude-animation-skills" if use_native_skills else "hyperframes")
        check_res = None
        temp_mp4 = work_dir / f"{clip_id}.mp4"
        thumb_png_path = None

        if visual_study:
            print("Explainer stage: compile", flush=True)
            folder, study_info = explainer_study.direct_study_stage(
                provider, project_dir, storyboard, timing, captions=captions, quality=quality,
                sound_design=storyboard["soundDesign"], music_path=music_path, say=status,
            )
            print("Explainer stage: render", flush=True)
            status("Drawing every frame")
            thumb_png_path = work_dir / f"{clip_id}_thumb.png"
            explainer_anim_skills.render_study(folder, timing, temp_mp4, thumb_png_path, quality=quality, cover=study_info["cover"], title=storyboard.get("workingTitle") or storyboard["topic"])
        elif film:
            candidate_thumb = work_dir / f"{clip_id}_thumb.png"
            film_info = explainer_film.make_film(
                provider, project_dir, storyboard, timing, temp_mp4, candidate_thumb, quality=quality,
                sound_design=storyboard["soundDesign"], music_path=music_path, say=status,
                stage=lambda name: print(f"Explainer stage: {name}", flush=True),
            )
            thumb_png_path = candidate_thumb if candidate_thumb.is_file() else None
        elif study:
            print("Explainer stage: compile", flush=True)
            folder = explainer_anim_skills.prepare_study(study, project_dir, timing, captions)
            print("Explainer stage: render", flush=True)
            thumb_png_path = work_dir / f"{clip_id}_thumb.png"
            explainer_anim_skills.render_study(folder, timing, temp_mp4, thumb_png_path, quality=quality)
        elif use_native_cinematic:
            print("Explainer stage: compile", flush=True)
            print("Building native Moh4696/cinematic-skill continuous-camera Skia scene...", flush=True)
            print("Explainer stage: render", flush=True)
            cin_look = "slate" if storyboard["category"] == "tech" else "wall"
            print(f"Rendering continuous-camera Skia film ({fmt_spec['width']}×{fmt_spec['height']}, look={cin_look}, {quality})...", flush=True)
            candidate_thumb = work_dir / f"{clip_id}_thumb.png"
            explainer_cinematic.render_cinematic_project(
                project_dir, storyboard, timing, temp_mp4,
                caption_style=captions, quality=quality, look=cin_look, thumb_png=candidate_thumb,
            )
            if candidate_thumb.is_file():
                thumb_png_path = candidate_thumb
        elif use_native_skills:
            print("Explainer stage: compile", flush=True)
            print(f"Building native Multi-Skill 3D/GLSL/Vector studio reel ({storyboard['style']})...", flush=True)
            print("Explainer stage: render", flush=True)
            candidate_thumb = work_dir / f"{clip_id}_thumb.png"
            explainer_anim_skills.render_storyboard_with_skills(
                project_dir, storyboard, timing, temp_mp4,
                caption_style=captions, fps=fmt_spec["fps"], workers=4, quality=quality,
                thumb_png=candidate_thumb,
                on_progress=lambda msg: print(msg, flush=True),
            )
            if candidate_thumb.is_file():
                thumb_png_path = candidate_thumb
        else:
            print("Explainer stage: compile", flush=True)
            if chosen_mode == "director":
                print(f"Running AI Motion Director ({storyboard['style']}) with {provider}...", flush=True)
                director_info = explainer_director.direct_bespoke_scenes(
                    provider, project_dir, storyboard, timing, caption_style=captions,
                    on_progress=lambda msg: print(msg, flush=True),
                )
                print(director_info["note"], flush=True)
            else:
                print(f"Compiling full-bleed '{storyboard['style']}' motion scenes...", flush=True)
                explainer_render.compile_hyperframes_project(project_dir, storyboard, timing, caption_style=captions)

            check_res = explainer_render.check_project(project_dir)
            check_summary = check_res.get("report") or {}
            if check_res["exitCode"] != 0:
                print(f"HyperFrames check reported notes (exit {check_res['exitCode']}); proceeding to render.", flush=True)
            else:
                print("HyperFrames check passed cleanly.", flush=True)

            print("Explainer stage: render", flush=True)
            print(f"Rendering explainer video ({fmt_spec['width']}×{fmt_spec['height']}, {storyboard['style']}, {quality})...", flush=True)
            explainer_render.render_project(project_dir, temp_mp4, quality=quality, fps=fmt_spec["fps"])

            try:
                thumb_proj = explainer_render.compile_thumbnail_project(
                    project_dir / "thumbnail",
                    packaged.get("thumbnail") or {},
                    storyboard["style"],
                    presenter=storyboard.get("presenter", presenter),
                )
                rendered_thumb = explainer_render.render_thumbnail(thumb_proj, work_dir / f"{clip_id}_thumb.png")
                if rendered_thumb and rendered_thumb.is_file():
                    thumb_png_path = rendered_thumb
            except Exception as thumb_err:
                print(f"Thumbnail render skipped: {thumb_err}", flush=True)

        # 6. Atomic install into Library ready/
        actual_dur = explainer_tts.ffprobe_duration(temp_mp4) or timing["totalDurationSec"]
        file_bytes = temp_mp4.stat().st_size
        final_mp4 = ready_dir / f"{clip_id}.mp4"
        final_meta = ready_dir / f"{clip_id}_meta.json"
        final_thumb = ready_dir / f"{clip_id}_thumb.png"

        shutil.move(str(temp_mp4), str(final_mp4))
        thumb_name = ""
        if thumb_png_path and thumb_png_path.is_file():
            shutil.move(str(thumb_png_path), str(final_thumb))
            thumb_name = final_thumb.name

        slug = slugify(storyboard["topic"])
        dossier_sources = ((storyboard.get("researchDossier") or {}).get("sources") or [])[:6]
        meta = {
            "id": clip_id,
            "video": final_mp4.name,
            "thumbnail": thumb_name,
            "title": packaged.get("title") or storyboard["topic"],
            "description": packaged.get("description") or storyboard["topic"],
            "xPost": packaged.get("xPost") or "",
            "tags": packaged.get("tags") or [],
            "hookText": packaged.get("hookText") or "",
            "searchQuery": packaged.get("searchQuery") or storyboard["topic"],
            "searchOptions": packaged.get("searchOptions") or [],
            "firstComment": packaged.get("firstComment") or "",
            "packaging": packaged.get("packaging"),
            "creator": "2PixelHack Explainer Studio",
            "durationSec": round(actual_dur, 2),
            "duration": f"{actual_dur:.1f}s",
            "fileSize": format_size(file_bytes),
            "status": "ready",
            "hook": storyboard["scenes"][0]["narration"],
            "hookShown": True,
            "captionLanguage": storyboard["language"],
            "aiProvider": provider,
            "seoProvider": seo_provider,
            "subtitleStyle": captions,
            "layout": fmt_spec["id"],
            "sourceTitle": storyboard["topic"],
            "sourceUrl": str(source_url or "").strip(),
            "sourceLicense": "Original AI Explainer",
            "sourceStartSec": 0,
            "sourceEndSec": round(actual_dur, 2),
            "sourceKey": f"explainer:{slug}",
            "sourceKind": "explainer",
            "sourceId": slug,
            "sourceFile": "",
            "createdAt": datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z"),
            "jobId": job_id,
            "explainer": {
                "topic": storyboard["topic"],
                "category": storyboard["category"],
                "niche": storyboard["niche"],
                "format": storyboard["format"],
                "style": storyboard["style"],
                "theme": storyboard["style"],
                "renderMode": chosen_mode,
                **({"study": study} if study else {}),
                "director": director_info and {k: v for k, v in director_info.items() if k != "customScenes"},
                **({"film": film_info} if film_info else {}),
                **({"visualStudy": study_info} if study_info else {}),
                "presenter": storyboard.get("presenter", presenter),
                "soundDesign": storyboard.get("soundDesign", sound_design),
                **({"musicPath": str(music_path)} if music_path and Path(music_path).is_file() else {}),
                "voiceId": storyboard["voiceId"],
                "voiceEngines": timing.get("engines") or [],
                "quality": quality,
                "sceneCount": len(timing["scenes"]),
                "wordCount": storyboard["wordCount"],
                "hookScore": storyboard.get("hookScore"),
                "topicAlignment": storyboard.get("topicAlignment"),
                "researchSources": dossier_sources,
                "chapters": packaged.get("chapters"),
                "projectDir": str(project_dir),
                "renderEngine": render_engine,
                "hyperframesCheck": {
                    "exitCode": check_res["exitCode"], "ok": check_res["exitCode"] == 0,
                    "summary": check_summary.get("summary") if isinstance(check_summary, dict) else None,
                } if check_res else None,
            },
        }
        final_meta.write_text(json.dumps(meta, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"Saved 1 explainer clip to {final_mp4.name}", flush=True)
        return {"clipId": clip_id, "video": str(final_mp4), "meta": str(final_meta), "thumbnail": str(final_thumb) if thumb_name else "", "projectDir": str(project_dir), "metadata": meta}
    finally:
        if hasattr(status, "stop"):
            status.stop()
        shutil.rmtree(work_dir, ignore_errors=True)


def film_status(every=300):
    """Progress lines for the app. A long silence repeats the last one, because the app stops a job after 30 quiet minutes."""
    last, over = {"text": "Working", "at": time.monotonic()}, threading.Event()

    def say(text):
        last.update(text=text, at=time.monotonic())
        print(f"Explainer status: {text}", flush=True)

    def beat():
        while not over.wait(min(30, every)):
            if time.monotonic() - last["at"] >= every:
                say(last["text"])

    say.stop = over.set
    threading.Thread(target=beat, daemon=True).start()
    return say


def revise_film(meta_file, notes, *, job_id="", quality=""):
    """Have the director of a finished 3D film or Visual Study change it, then replace its video in the Library."""
    meta_file = Path(meta_file).resolve()
    meta = json.loads(meta_file.read_text(encoding="utf-8"))
    info = meta.get("explainer") or {}
    project = Path(info.get("projectDir") or "")
    study = info.get("renderMode") == "study"
    if not (project / ("stage" if study else "film") / "film.js").is_file() or info.get("renderMode") not in ("film", "study"):
        raise ValueError("Only 3D films and Visual Studies made in this studio can be changed this way.")
    notes = " ".join(str(notes or "").split())
    if len(notes) < 4:
        raise ValueError("Say what should change.")
    status = film_status()
    quality = quality or info.get("quality") or "looks"
    print(f"Explainer stage: {'compile' if study else 'direct'}", flush=True)
    if study:
        report = explainer_study.revise(project, notes, say=status)
    else:
        explainer_film.revise(project / "film", notes, say=status)
    print("Explainer stage: render", flush=True)
    work = meta_file.parent / f".render-{job_id or uuid.uuid4().hex}-{meta['id']}"
    work.mkdir(parents=True, exist_ok=True)
    saved_music = str(info.get("musicPath") or "")
    try:
        video, cover = work / meta["video"], work / f"{meta['id']}_thumb.png"
        if study:
            timing = json.loads((project / "assets" / "voiceover_timing.json").read_text(encoding="utf-8"))
            board = project / "storyboard.json"
            story = json.loads(board.read_text(encoding="utf-8")) if board.is_file() else {}
            question = story.get("workingTitle") or ""
            explainer_study.place_sounds(project, timing, report["sounds"], info.get("soundDesign") or "studio", story.get("studyMusic") or "",
                                         ambience=report["ambience"], music_end=story.get("studyMusicEnd") or "", music_path=saved_music)
            explainer_anim_skills.render_study(project / "stage", timing, video, cover, quality=quality, cover=explainer_study._cover(report), title=question or meta.get("title") or "")
            made = {"notes": report["problems"], "motion": report["motion"], "sounds": len(report["sounds"])}
        else:
            made = explainer_film.finish(project / "film", video, cover, quality=quality, sound_design=info.get("soundDesign") or "studio", music_path=saved_music, say=status)
        length = explainer_tts.ffprobe_duration(video)
        meta.update(durationSec=round(length, 2), duration=f"{length:.1f}s", fileSize=format_size(video.stat().st_size), sourceEndSec=round(length, 2), thumbnail=f"{meta['id']}_thumb.png",
                    revisedAt=datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z"))
        kind = "visualStudy" if study else "film"
        info[kind] = {**(info.get(kind) or {}), **made, "changes": [*((info.get(kind) or {}).get("changes") or []), notes[:600]][-12:]}
        fresh = work / meta_file.name
        fresh.write_text(json.dumps(meta, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        for file in (cover, video, fresh):  # same disk, so each one swaps in a single step
            file.replace(meta_file.parent / file.name)
    finally:
        if hasattr(status, "stop"):
            status.stop()
        shutil.rmtree(work, ignore_errors=True)
    print("Saved 1 explainer clip", flush=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description="2PixelHack AI Explainer Studio Engine")
    parser.add_argument("--doctor", action="store_true", help="Check HyperFrames, VoiceStudio, Kokoro, Whisper & installed skills")
    parser.add_argument("--presets", action="store_true", help="Print explainer presets JSON")
    parser.add_argument("--research-topics", action="store_true", help="Discover trending explainer topics with research dossiers")
    parser.add_argument("--script-only", action="store_true", help="Generate and score topic-locked script + storyboard JSON")
    parser.add_argument("--preview-render", action="store_true")
    parser.add_argument("--frames-only", action="store_true")
    parser.add_argument("--score-hook", action="store_true")
    parser.add_argument("--install-voice", action="store_true", help="Download the studio narration voices (2.6 GB, once)")
    parser.add_argument("--revise", default="", metavar="CLIP_META", help="Change a finished 3D film or Visual Study: path of its _meta.json; put the wishes in --notes")
    parser.add_argument("--preview-voice", action="store_true", help="Synthesize a short voice preview audio data URL JSON")
    parser.add_argument("--preview-text", default="", help="Sample sentence for --preview-voice")
    parser.add_argument("--study", choices=explainer_anim_skills.STUDIES, help="Render a bundled, narrated 3D short")
    parser.add_argument("--topic", default="", help="Topic or prompt for the explainer video")
    parser.add_argument("--provider", default="antigravity", help="AI CLI provider ID")
    parser.add_argument("--seo-provider", default="", help="SEO AI CLI provider ID")
    parser.add_argument("--category", default="ai", help="Category ID (tech|ai|finance|explainer)")
    parser.add_argument("--niche", default="", help="Custom niche label")
    parser.add_argument("--format", dest="fmt", default="short", help="Format ID (short|quick|long)")
    parser.add_argument("--style", default="", help="Visual production style ID (stick-figure|cinematic-board|vox-collage|kurzgesagt|dan-koe|fireship-tech|3d-breakdown)")
    parser.add_argument("--theme", default="", help="Legacy alias for --style")
    parser.add_argument("--render-mode", default="fast", choices=["study", "film", "fast", "director"], help="study (Visual Study), film (3D Film), fast (Style Engine) or director (AI-coded scenes)")
    parser.add_argument("--presenter", default="explainer-guy", help="Animated host style (explainer-guy|orb-bot|none)")
    parser.add_argument("--sound-design", default="studio", help="Sound design mode (studio|sfx-only|voice-only)")
    parser.add_argument("--language", default="en", choices=["en", "hi"], help="Spoken language")
    parser.add_argument("--voice", default="", help="Voice preset ID")
    parser.add_argument("--captions", default="kinetic", choices=["kinetic", "clean", "off"], help="Caption style")
    parser.add_argument("--quality", default="looks", choices=["draft", "looks", "delivery"], help="HyperFrames render quality")
    parser.add_argument("--notes", default="", help="Optional creator notes / facts to include")
    parser.add_argument("--source-url", default="", help="Optional public article or X post URL to explain")
    parser.add_argument("--music", default="", help="Optional path to background music MP3/WAV")
    parser.add_argument("--storyboard-file", default="", help="Path to a pre-generated/edited storyboard JSON file")
    parser.add_argument("--options", default="", help="Optional JSON payload overriding arguments")
    parser.add_argument("--job-id", default="", help="32-char hex job ID assigned by the desktop app")
    parser.add_argument("--output-dir", default="", help="Output directory root (defaults to engine/output)")
    parser.add_argument("--count", type=int, default=5, help="Topic suggestion count")
    parser.add_argument("--no-youtube-research", action="store_true", help="Skip live YouTube outlier search")
    parser.add_argument("--offline-tts", action="store_true", help="Use offline TTS fallback")
    args = parser.parse_args(argv)

    if args.presets:
        print(json.dumps(PRESETS, ensure_ascii=False))
        return 0

    if args.doctor:
        info = explainer_render.doctor()
        try:
            import edge_tts  # noqa: F401
            info["edgeTts"] = True
        except Exception:
            info["edgeTts"] = False
        info["voicestudio"] = explainer_tts.voicestudio_status()
        info["kokoro"] = explainer_tts.kokoro_status()
        info["skills"] = explainer_research.installed_skills_status()
        info["cinemaLibraries"] = explainer_anim_skills.installed_cinema_libraries()
        ready, reason = explainer_film.availability()
        info["film"] = {"ready": ready, "reason": reason, "model": explainer_film.ANTIGRAVITY_MODEL, "claudeModel": explainer_film.MODEL}
        info["studioVoice"] = studio_voice.status()
        print(json.dumps(info, ensure_ascii=False))
        return 0

    opts = {}
    if args.options:
        opts = json.loads(args.options)
        if not isinstance(opts, dict):
            raise ValueError("--options must be a JSON object.")

    topic = opts.get("topic", args.topic)
    category = opts.get("category", args.category)
    niche = opts.get("niche", args.niche)
    fmt = opts.get("format", args.fmt)
    style = opts.get("style", args.style) or opts.get("theme", args.theme)
    render_mode = opts.get("renderMode", args.render_mode)
    presenter = opts.get("presenter", args.presenter)
    sound_design = opts.get("soundDesign", args.sound_design)
    language = opts.get("language", args.language)
    voice = opts.get("voiceId", opts.get("voice", args.voice))
    captions = opts.get("captions", args.captions)
    quality = opts.get("quality", args.quality)
    notes = opts.get("notes", args.notes)
    source_url = opts.get("sourceUrl", args.source_url)
    research_context = opts.get("researchContext")
    music = opts.get("music", args.music)
    provider = opts.get("provider", args.provider)
    seo_provider = opts.get("seoProvider", args.seo_provider) or provider
    recent_titles = opts.get("recentTitles") or ()
    recent_comments = opts.get("recentComments") or ()

    if args.install_voice:
        print(json.dumps(studio_voice.install(lambda text: print(f"Explainer status: {text}", file=sys.stderr, flush=True))))
        return 0

    if args.revise:
        revise_film(args.revise, notes, job_id=args.job_id, quality=opts.get("quality", ""))
        return 0

    if args.score_hook:
        print(json.dumps(explainer_ai.hook_score(opts.get("text") or ""), ensure_ascii=False))
        return 0

    if args.preview_voice:
        sample = opts.get("text") or args.preview_text or (
            f"Wait until you see what happens with {topic}." if topic else
            "Most people miss the real reason behind this shift—here is how it actually works."
        )
        fmt_spec = PRESETS["formats"].get(fmt, PRESETS["formats"]["short"])
        preview = explainer_tts.synthesize_voice_preview(
            sample, voice_id=voice or "kokoro:af_heart", language=language, rate=fmt_spec.get("speechRate", "+5%")
        )
        print(json.dumps(preview, ensure_ascii=False))
        return 0

    if args.research_topics:
        result = explainer_ai.research_topics(
            provider, category=category, niche=niche, language=language, fmt=fmt,
            count=opts.get("count", args.count), use_youtube=not args.no_youtube_research,
            recent_titles=recent_titles,
        )
        print(json.dumps(result, ensure_ascii=False))
        return 0

    if args.script_only:
        if not str(topic or "").strip() and not str(source_url or "").strip():
            raise ValueError("Enter a topic or paste a source URL to draft an explainer script.")
        if render_mode == "study" or style == explainer_study.STYLE:
            print(json.dumps(explainer_study.generate_study_storyboard(
                provider, topic or "Article Breakdown", length=fmt, category=category, language=language, notes=notes,
                voice_id=voice, sound_design=sound_design, niche=niche, source_url=source_url,
                research_context=research_context,
                say=lambda text: print(f"Explainer status: {text}", file=sys.stderr, flush=True),
            ), ensure_ascii=False))
            return 0
        if render_mode == "film" or style == explainer_film.STYLE:
            # Standard output carries the finished script, so progress goes to standard error.
            print(json.dumps(explainer_film.generate(
                provider, topic or "Article Breakdown", category=category, fmt=fmt, language=language, notes=notes, voice_id=voice, sound_design=sound_design, niche=niche,
                source_url=source_url, research_context=research_context, recent_titles=recent_titles, say=lambda text: print(f"Explainer status: {text}", file=sys.stderr, flush=True),
            ), ensure_ascii=False))
            return 0
        storyboard = explainer_ai.generate_storyboard(
            provider, topic or "Article Breakdown", category=category, fmt=fmt, style=style, theme=style,
            language=language, notes=notes, voice_id=voice, niche=niche,
            presenter=presenter, sound_design=sound_design, source_url=source_url,
            research_context=research_context, render_mode=render_mode,
        )
        print(json.dumps(storyboard, ensure_ascii=False))
        return 0

    storyboard_override = opts.get("storyboard")
    if args.storyboard_file:
        storyboard_override = json.loads(Path(args.storyboard_file).read_text(encoding="utf-8"))
    if not args.study and not storyboard_override and not str(topic or "").strip() and not str(source_url or "").strip():
        raise ValueError("Enter a topic, source URL, or storyboard to render.")

    result = produce_explainer(
        topic=topic or (storyboard_override or {}).get("topic") or "Article Breakdown",
        provider=provider,
        seo_provider=seo_provider,
        category=category,
        fmt=fmt,
        style=style,
        theme=style,
        render_mode=render_mode,
        presenter=presenter,
        sound_design=sound_design,
        language=language,
        voice_id=voice,
        captions=captions,
        quality=quality,
        notes=notes,
        niche=niche,
        source_url=source_url,
        research_context=research_context,
        music_path=music,
        storyboard_override=storyboard_override,
        study=args.study,
        preview=args.preview_render,
        frames_only=args.frames_only,
        job_id=args.job_id,
        output_dir=args.output_dir or None,
        recent_titles=recent_titles,
        recent_comments=recent_comments,
        force_offline_tts=args.offline_tts,
        resume_job=str(opts.get("resumeJob") or ""),
    )
    if args.frames_only:
        print(json.dumps(result))
        return 0
    print(f"Explainer result: {json.dumps({'clipId': result['clipId'], 'projectDir': result['projectDir']}, ensure_ascii=False)}", flush=True)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print(f"Explainer generation failed: {exc}", file=sys.stderr, flush=True)
        sys.exit(1)
