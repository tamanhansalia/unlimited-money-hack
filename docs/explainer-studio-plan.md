# 2PixelHack Explainer Studio v2 — Architecture & Creator Stack

2PixelHack includes a full **AI Explainer Video Studio** for original **Tech, AI, Finance, and Educational** Shorts (`9:16`) and YouTube videos (`16:9`), combining the existing clipper, Autopilot scheduler, Direct Browser / Zernio publishing, and performance learning loops with a modern living motion-graphics studio.

## Core Creator Stack (Inspired by Modern AI Studio Workflows)

1. **Multi-Source Last-30-Days Trend Scout (`engine/explainer_research.py`):**
   - Pulls live signals from **Hacker News**, **GitHub Trending**, **Reddit**, **YouTube Outliers (`yt-viral`)**, and **real viewer questions mined from YouTube comments** via `youtube-comment-downloader`, plus optional **Reference URL / X post analysis**.
   - Paired with the globally installed **`mvanhorn/last30days-skill`** agent skill.
2. **Humanized Script & 5-Hook Scoring (`engine/explainer_ai.py`, `engine/skills.py`):**
   - Combines `yt-script` (`hookscore.py` 5-property weakest-link scoring across 21 hook formulas) with **`blader/humanizer`** anti-AI-slop rules and a deterministic narration cleaner (`humanize_spoken_text`).
   - Strictly enforces **Shorts (`<= 56s`, 5–7 scenes)** and **Quick (`<= 34s`)** budgets and never silently overrides the user's chosen format.
3. **Studio Voice & Procedural Sound Design (`engine/explainer_tts.py`, `engine/explainer_sfx.py`):**
   - **#1 Primary: VoiceStudio (`debpalash/voicestudio`, `http://localhost:3900`)** — uses your saved, cloned, or designed local voices via `/v1/text-to-speech/{voice_id}/with-timestamps` and `/v1/audio/speech`, with auto-discovery in Explainer Studio and a 1-click **Open VoiceStudio** launcher.
   - **#2 Automatic Local Neural Engine: Kokoro-ONNX (`kokoro-v1.0.int8.onnx`)** — 100% local Apple Silicon neural voices (`Michael`, `Fenrir`, `Adam`, `Heart`, `Bella`, `George`, `Omega`, `Alpha`) whenever VoiceStudio isn't running.
   - **Procedural Studio SFX (`explainer_sfx.py`):** copyright-free transition whooshes, reveal pops, hook/outro chimes, and a warm ducked studio ambient bed mixed cleanly under `-14 LUFS / -1 dBTP` voiceover.
4. **Living Motion Engine v2 + Animated Explainer Guy (`engine/explainer_render.py`):**
   - **Animated Explainer Guy Host** (`explainer-guy`) with exact word-synced mouth lip-sync, natural eye blinks, chart-tracking eye gaze, mood eyebrows, and pointing/waving hand gestures — plus a **CoolerWave-inspired Studio Orb Bot** (`orb-bot`) and **Pure Motion** mode.
   - **5 Curated Studio Themes** led by **Studio Cream** (`#F6F3EA` warm ivory + multi-color kinetic accents), **Neo Cobalt Dark**, **Terminal Tech**, **Finance Ledger**, and **Paper Editorial**.
   - Continuous living motion on every frame: drifting dot-matrix backdrop, orbiting ambient auras, macOS studio chrome header, live typing step ticker, animated bottom scene dock, spring physics, and word-synced kinetic speech-bubble captions cleanly inside Shorts safe zones.
   - Resilient packaging fallback (never crashes a finished render if the secondary SEO CLI fails) + matching `1280×720` creator thumbnail featuring the Explainer Guy.

## Installed Agent Skills & Local Tools

- **VoiceStudio (`debpalash/voicestudio`)**: `/Applications/VoiceStudio.app` + `voicestudio` skill
- **Last30Days (`mvanhorn/last30days-skill`)**: `last30days` skill
- **Humanizer (`blader/humanizer`)**: `humanizer` skill
- **HyperFrames (`heygen-com/hyperframes`, Apache 2.0)**: `hyperframes`, `hyperframes-cli`, `hyperframes-registry`, `media-use`, `reverse-any-video`, `style-sampling`, `slideshow`, `figma`, `remotion-to-hyperframes`, `agent-wrapped`
- **Remotion (`remotion-dev/skills`)**: 16 official Remotion skills
- **YouTube Agent Skills**: `yt-viral`, `yt-plan`, `yt-script`, `yt-package`, `yt-seo`, `yt-chapters`, `yt-edit`, `yt-shorts`, `yt-comment`, `yt-audit`, `yt-retention`
- **Python Libraries (`engine/.venv`)**: `kokoro-onnx`, `soundfile`, `youtube-comment-downloader`, `edge-tts`, `faster-whisper`, `yt-dlp`
