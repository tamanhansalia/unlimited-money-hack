# 2PixelHack Explainer Studio — Architecture & Implementation Plan

2PixelHack evolves from a source-video clipper into a full **AI Explainer Video Studio** for original **Tech, AI, Finance, and Educational** videos (both 9:16 vertical Shorts/Reels and 16:9 YouTube explainers), while retaining the existing clipper, Autopilot scheduler, Direct Browser / Zernio publishing, and performance learning loops.

## Why This Architecture

- **Zero AI text/number hallucinations:** Instead of generative pixel-video models that mangle charts and equations, visuals are compiled as deterministic **HTML/CSS/SVG + GSAP timelines** rendered frame-by-frame by **HyperFrames (`heygen-com/hyperframes`, Apache 2.0)** + headless Chromium + FFmpeg.
- **Voice is the clock:** Every scene's voiceover is synthesized separately with word-level millisecond timestamps (`edge-tts` `WordBoundary`, with offline fallback). Visual animations, chart reveals, and kinetic captions lock to exact spoken timing.
- **Complete YouTube Agent Skills (`jakeschincariol/youtube-agent-skill`)**: Original creation unlocks `yt-script` (`hookscore.py` 5-property weakest-link scoring across 21 hook formulas) and `yt-chapters` (`chapters.py` YouTube chapter validation), alongside `yt-viral`, `yt-package`, `yt-seo`, `yt-comment`, `yt-plan`, and `yt-audit`.
- **Zero extra LLM API bills:** Scriptwriting, topic research, visual direction, and SEO packaging run through the user's already-installed local AI CLIs (`codex`, `claude`, `grok`, `agy`, `cursor-agent`, `muse`, `gemini`).
- **Editable output:** Every rendered explainer preserves its HyperFrames project directory (`index.html` + `compositions/*.html` + `assets/`), so scenes can be previewed or tweaked in HyperFrames Studio at any time.

## Installed Agent Skills

- **HyperFrames (`heygen-com/hyperframes`)**: `hyperframes`, `hyperframes-cli`, `hyperframes-registry`, `media-use`, `reverse-any-video`, `style-sampling`, `slideshow`, `figma`, `remotion-to-hyperframes`, `agent-wrapped`
- **Remotion (`remotion-dev/skills`)**: `remotion-best-practices`, `remotion-create`, `remotion-captions`, `remotion-maps`, `remotion-markup`, `remotion-render`, `remotion-studio`, and related skills
- **YouTube Agent Skills (`jakeschincariol/youtube-agent-skill`)**: `yt-viral`, `yt-plan`, `yt-script`, `yt-package`, `yt-seo`, `yt-chapters`, `yt-edit`, `yt-shorts`, `yt-comment`, `yt-audit`, `yt-retention`

## Pipeline Data Flow

```
Topic / Niche / Research (yt-viral)
  │
  ▼
explainer_ai.py (Local AI CLI + yt-script hookscore.py + yt-package + yt-seo)
  │  5 scored hooks → winning hook + typed scene storyboard JSON + SEO metadata
  ▼
explainer_tts.py (edge-tts WordBoundary + ffprobe + FFmpeg -14 LUFS mastering)
  │  per-scene narration audio + exact millisecond word timestamps + master audio
  ▼
explainer_render.py (HyperFrames Compiler + check --json + render + snapshot thumbnail)
  │  index.html + compositions/scene_*.html + compositions/captions.html
  │  10 typed motion-graphics templates (charts, stats, flows, code, comparisons, timelines)
  │  + 1280×720 thumbnail PNG + YouTube chapters block
  ▼
engine/output/clips/ready/<id>.mp4 + <id>_meta.json + <id>_thumb.png
  │
  ▼
2PixelHack Desktop (Library → Clip Sheet → Direct Browser / Zernio → Autopilot & Insights)
```

## Module Map

| Layer | File | Responsibility |
|---|---|---|
| Skills | `engine/skills.py` | Adds `hook_score`, `pick_best_hook`, and `build_chapters` from `yt-script` & `yt-chapters` |
| Presets | `engine/explainer-presets.json` | Single source of truth for categories, formats (`short`, `quick`, `long`), visual themes, voices, caption modes, and scene types |
| Voice & Timing | `engine/explainer_tts.py` | Per-scene neural TTS synthesis (`edge-tts` with offline fallback), word boundary alignment, silence padding, and `-14 LUFS` FFmpeg mastering |
| AI Director | `engine/explainer_ai.py` | Topic research (`yt-viral`), 5-hook script generation & scoring (`yt-script`), typed scene storyboard validation, SEO & chapters packaging |
| Motion Renderer | `engine/explainer_render.py` | Compiles storyboard + voice + captions into contract-compliant HyperFrames HTML/GSAP compositions, runs `hyperframes check` & `render`, renders `1280×720` thumbnail |
| CLI Entry Point | `engine/explainer.py` | Headless CLI invoked by Electron (`--doctor`, `--presets`, `--research-topics`, `--script-only`, full render, `--storyboard-file`) |
| Desktop Main | `desktop/src/main/index.js`, `library.js`, `automation.js` | IPC handlers, generation queue integration, `explainer:` source identity & thumbnail serving, Autopilot explainer mode |
| Desktop UI | `desktop/src/renderer/views/explainer.js`, `styles/explainer.css` | Dedicated **Explainer Studio** workspace with topic research, hook-score inspector, editable scene timeline, theme/voice pickers, and 1-click render |
| Verification | `engine/test_explainer.py`, `desktop/test/explainer.test.js` | Unit & integration tests covering hook scoring, chapter validation, storyboard normalization, HyperFrames compilation, IPC validation, and a live end-to-end sample MP4 render |
