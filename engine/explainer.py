#!/usr/bin/env python3
"""2PixelHack AI Explainer Studio CLI (v3).

End-to-end pipeline:
Topic / Reference URL → Last-30-Days Research Dossier (Last30Days CLI + HN + GitHub + YouTube Outliers + Comments)
→ Topic-Locked 5-Hook Humanized Script & Storyboard (yt-script + hookscore.py + Humanizer + alignment guard)
→ Studio Voiceover (VoiceStudio → Local Neural Kokoro-ONNX → Edge TTS) + local Whisper word alignment + Studio SFX
→ 7 Full-Bleed YouTube Motion Styles (Stick-Figure, Cinematic Evidence Wall, Vox Collage, Kurzgesagt, Dan Koe,
  Fireship Tech, 3D Isometric Breakdown) OR AI Motion Director bespoke coded scenes → MP4 + 1280×720 Thumbnail
→ Atomic Library install.
"""

import argparse
import datetime
import json
import re
import shutil
import sys
import uuid
from pathlib import Path

import explainer_ai
import explainer_anim_skills
import explainer_cinematic
import explainer_director
import explainer_render
import explainer_research
import explainer_tts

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
    job_id="",
    output_dir=None,
    recent_titles=(),
    recent_comments=(),
    force_offline_tts=False,
):
    """Run the complete explainer production pipeline and install into Library ready/."""
    out_root = Path(output_dir or (Path(__file__).resolve().parent / "output"))
    ready_dir = out_root / "clips" / "ready"
    projects_root = out_root / "explainers"
    ready_dir.mkdir(parents=True, exist_ok=True)
    projects_root.mkdir(parents=True, exist_ok=True)

    seo_provider = seo_provider or provider
    job_id = job_id or uuid.uuid4().hex
    clip_id = f"exp_{job_id[:16]}_01"
    fmt_spec = PRESETS["formats"].get(fmt, PRESETS["formats"]["short"])
    chosen_style = explainer_ai.resolve_style_id(style or theme, category=category)
    chosen_mode = "director" if render_mode == "director" else "fast"

    # 1. Storyboard & Script (Topic-Locked + Research Dossier + yt-script + Humanizer)
    if storyboard_override:
        print("Explainer stage: script", flush=True)
        print("Using approved storyboard draft...", flush=True)
        storyboard = explainer_ai.normalize_storyboard(
            {**storyboard_override, "userEdited": True},
            topic=topic or storyboard_override.get("topic", "Explainer"),
            category=category, fmt=fmt, style=chosen_style, theme=chosen_style, language=language,
            voice_id=voice_id, presenter=presenter, sound_design=sound_design, render_mode=chosen_mode,
        )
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

    print(f"Storyboard ready: {len(storyboard['scenes'])} scenes (~{storyboard['estimatedDurationSec']}s, {fmt_spec['width']}×{fmt_spec['height']})", flush=True)

    # 2. Studio Voiceover Synthesis + Whisper Millisecond Word Alignment + Studio SFX
    print("Explainer stage: voice", flush=True)
    work_dir = ready_dir / f".render-{job_id}-{clip_id}"
    project_dir = projects_root / clip_id
    if project_dir.exists():
        shutil.rmtree(project_dir, ignore_errors=True)
    work_dir.mkdir(parents=True, exist_ok=True)
    project_dir.mkdir(parents=True, exist_ok=True)

    try:
        max_dur = float(fmt_spec.get("maxSeconds") or 0) if fmt_spec["id"] in ("short", "quick") else 0.0
        timing = explainer_tts.synthesize_storyboard_audio(
            storyboard["scenes"],
            project_dir / "assets",
            voice_id=storyboard["voiceId"],
            language=storyboard["language"],
            speech_rate=fmt_spec.get("speechRate", "+6%"),
            music_path=music_path,
            sound_design=storyboard.get("soundDesign", sound_design),
            max_duration_sec=max_dur,
            force_offline=force_offline_tts,
            on_progress=lambda cur, total, sid: print(f"Synthesizing voiceover scene {cur} of {total} ({sid})...", flush=True),
        )
        print(f"Voiceover ready: {timing['totalDurationSec']:.1f}s ({', '.join(timing['engines'])}, {storyboard.get('soundDesign', sound_design)})", flush=True)

        # 3. Resilient YouTube Packaging, SEO & Chapters
        print("Explainer stage: package", flush=True)
        print(f"Packaging title, SEO, and chapters with {seo_provider}...", flush=True)
        if storyboard_override and isinstance(storyboard_override.get("packageOverride"), dict):
            packaged = storyboard_override["packageOverride"]
        else:
            packaged = None
            package_providers = [seo_provider]
            if provider and provider != seo_provider:
                package_providers.append(provider)
            for idx_p, pkg_provider in enumerate(package_providers):
                try:
                    if idx_p > 0:
                        print(f"SEO CLI fallback: retrying packaging with {pkg_provider}...", flush=True)
                    packaged = explainer_ai.package_explainer(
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
            not use_native_cinematic
            and fmt_spec["width"] == 1080
            and fmt_spec["height"] == 1920
            and storyboard["style"] in explainer_anim_skills.MULTI_SKILL_STYLES
            and chosen_mode == "fast"
            and explainer_anim_skills.is_available()
            and not force_offline_tts
        )
        director_info = None
        check_res = {"exitCode": 0, "report": {"ok": True, "engine": "cinematic-skill-skia" if use_native_cinematic else ("claude-animation-skills" if use_native_skills else "hyperframes")}}
        check_summary = check_res["report"]
        temp_mp4 = work_dir / f"{clip_id}.mp4"
        thumb_png_path = None

        if use_native_cinematic:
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
                caption_style=captions, fps=fmt_spec["fps"], workers=4,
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
                "director": director_info and {k: v for k, v in director_info.items() if k != "customScenes"},
                "presenter": storyboard.get("presenter", presenter),
                "soundDesign": storyboard.get("soundDesign", sound_design),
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
                "hyperframesCheck": {"exitCode": check_res["exitCode"], "ok": check_res["exitCode"] == 0, "summary": check_summary.get("summary") if isinstance(check_summary, dict) else None},
            },
        }
        final_meta.write_text(json.dumps(meta, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"Saved 1 explainer clip to {final_mp4.name}", flush=True)
        return {"clipId": clip_id, "video": str(final_mp4), "meta": str(final_meta), "thumbnail": str(final_thumb) if thumb_name else "", "projectDir": str(project_dir), "metadata": meta}
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description="2PixelHack AI Explainer Studio Engine")
    parser.add_argument("--doctor", action="store_true", help="Check HyperFrames, VoiceStudio, Kokoro, Whisper & installed skills")
    parser.add_argument("--presets", action="store_true", help="Print explainer presets JSON")
    parser.add_argument("--research-topics", action="store_true", help="Discover trending explainer topics with research dossiers")
    parser.add_argument("--script-only", action="store_true", help="Generate and score topic-locked script + storyboard JSON")
    parser.add_argument("--preview-voice", action="store_true", help="Synthesize a short voice preview audio data URL JSON")
    parser.add_argument("--preview-text", default="", help="Sample sentence for --preview-voice")
    parser.add_argument("--topic", default="", help="Topic or prompt for the explainer video")
    parser.add_argument("--provider", default="codex", help="AI CLI provider ID")
    parser.add_argument("--seo-provider", default="", help="SEO AI CLI provider ID")
    parser.add_argument("--category", default="ai", help="Category ID (tech|ai|finance|explainer)")
    parser.add_argument("--niche", default="", help="Custom niche label")
    parser.add_argument("--format", dest="fmt", default="short", help="Format ID (short|quick|long)")
    parser.add_argument("--style", default="", help="Visual production style ID (stick-figure|cinematic-board|vox-collage|kurzgesagt|dan-koe|fireship-tech|3d-breakdown)")
    parser.add_argument("--theme", default="", help="Legacy alias for --style")
    parser.add_argument("--render-mode", default="fast", choices=["fast", "director"], help="fast (Style Engine) or director (AI-coded scenes)")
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

    if args.preview_voice:
        sample = opts.get("text") or args.preview_text or (
            f"Wait until you see what happens with {topic}." if topic else
            "Most people miss the real reason behind this shift—here is how it actually works."
        )
        fmt_spec = PRESETS["formats"].get(fmt, PRESETS["formats"]["short"])
        preview = explainer_tts.synthesize_voice_preview(
            sample, voice_id=voice or "voicestudio:default", language=language, rate=fmt_spec.get("speechRate", "+5%")
        )
        print(json.dumps(preview, ensure_ascii=False))
        return 0

    if args.research_topics:
        result = explainer_ai.research_topics(
            provider, category=category, niche=niche, language=language, fmt=fmt,
            count=opts.get("count", args.count), use_youtube=not args.no_youtube_research,
        )
        print(json.dumps(result, ensure_ascii=False))
        return 0

    if args.script_only:
        if not str(topic or "").strip() and not str(source_url or "").strip():
            raise ValueError("Enter a topic or paste a source URL to draft an explainer script.")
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
    if not storyboard_override and not str(topic or "").strip() and not str(source_url or "").strip():
        raise ValueError("Enter a topic, source URL, or storyboard to render.")

    result = produce_explainer(
        topic=topic or "Article Breakdown",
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
        job_id=args.job_id,
        output_dir=args.output_dir or None,
        recent_titles=recent_titles,
        recent_comments=recent_comments,
        force_offline_tts=args.offline_tts,
    )
    print(f"Explainer result: {json.dumps({'clipId': result['clipId'], 'projectDir': result['projectDir']}, ensure_ascii=False)}", flush=True)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print(f"Explainer generation failed: {exc}", file=sys.stderr, flush=True)
        sys.exit(1)
