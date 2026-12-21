<img src="desktop/resources/logo.svg" alt="2PixelHack logo" width="72" height="72">

# 2PixelHack

2PixelHack is a desktop studio for both **creating 100% original AI Explainer videos** (Tech, AI, Finance & Educational motion graphics) and **turning long videos into captioned vertical clips**, then reviewing and scheduling them to YouTube, Facebook, Instagram, and X.

## Explainer Studio (AI Motion-Graphics Videos)

Open **Explainer Studio** in the sidebar to produce original 9:16 Shorts/Reels or 16:9 YouTube explainers from a topic prompt—no stock-footage slop and no AI text hallucinations:

1. **Topic Research (`yt-viral`):** Click **Suggest trending topics** to scan niche breakout angles and hook formulas.
2. **Retention Script & 5-Hook Scoring (`yt-script` + `hookscore.py`):** Your installed local AI CLI drafts 5 hooks across the 21 viral formulas, scores each deterministically on 5 properties, and builds an editable scene storyboard across 10 motion-graphics templates (hero callouts, animated count-up stats, bar charts, SVG line charts, A-vs-B comparison splits, process flows, code terminals, timelines, quotes, and takeaways).
3. **Voiceover & Exact Word Sync:** Per-scene neural voices (`edge-tts` in English, Indian English, and Hindi/Hinglish, with offline fallback) mastered to `-14 LUFS` with millisecond word timestamps driving kinetic captions.
4. **HyperFrames HTML/GSAP Renderer (`heygen-com/hyperframes`):** Compiles editable HTML/GSAP compositions, runs `hyperframes check --json`, renders crisp MP4 video + a matching `1280×720` thumbnail PNG, and saves straight into the Library for Direct Browser or Zernio publishing.
5. **Explainer Autopilot:** In **Autopilot → New autopilot**, switch Production mode to **Create AI Explainers** (or pick the **AI & Tech** / **Finance** presets) to research topics, render original motion-graphics explainers, and schedule posts automatically.

See [docs/explainer-studio-plan.md](docs/explainer-studio-plan.md).

## Video Clipper & Repackager

You give it a YouTube link or a local video. A Python engine transcribes the speech, and an AI CLI you have installed (Claude Code, Codex, Gemini and others) picks the strongest moments. The engine then renders 720 × 1280 clips with Roman Hinglish captions. The Electron app groups clips by source video, lets you edit the publishing copy, and posts through Direct Browser, Direct API, or [Zernio](https://zernio.com).

Paste a YouTube link on the Library or choose **New clips** to open Generate. **Auto highlights** lets you choose the count and a duration range. **Manual timestamps** cuts the source at the times you enter. Choose how to frame the video, load a frame to preview your setup, and select a subtitle style before clicking **Generate clips**.

**Autopilot** does all of this on its own. A profile names a niche and the channels or searches to watch. Each run ranks new uploads by how far they beat their channel's usual views, cuts the best ones, writes the title, on-screen hook and description, and keeps the clips for review or schedules them through Zernio. Runs can repeat every 6, 12 or 24 hours. See [docs/autopilot.md](docs/autopilot.md).

The left sidebar contains **New clips**, **Library**, **Generate**, **Autopilot**, **Publishing**, **Jobs**, and **Settings**. Use the sidebar toggle to switch between labeled navigation and an icon rail. The app remembers your choice.

Submit another video as soon as the first one starts. Two jobs can run at once, and additional videos wait in submission order. Open **Jobs** from the sidebar, then use **Stop** on a running job or **Cancel** on a queued job. The queue lives in the current app session.

Open **Settings** to choose the default **Generation CLI** for highlights and subtitles, the **SEO CLI** for titles, descriptions, tags and X posts, the source language, and the clip length. Choose **Same as generation** to use one CLI for both. Open **Advanced** in Generate to change either CLI for a single run.

Use **Delete clip** in the clip preview or **Delete group** on its source page to move generated files to the system Trash. You can also delete a group from its Library card. The confirmation lists the Ready and Completed clips included in the deletion. To recover them, copy the videos and their metadata from the `2PixelHack deleted clips` folder in Trash to the corresponding `ready` and `completed` library folders. The app never deletes clips permanently. They stay in Trash until you empty it. Posts already sent to Zernio are not affected.

Deleting an Autopilot or removing a publishing profile only changes 2PixelHack's own settings. Clips stay in the Library, and your Zernio account and its scheduled posts are not affected. A publishing profile can't be removed while an Autopilot is running with it.

## Repository layout

```
.
├── desktop/                  Electron desktop app (Node.js)
│   ├── src/
│   │   ├── main/             Main process: window, IPC, engine runner, clip library, publishing
│   │   ├── preload/          Context-isolated bridge that exposes window.studio
│   │   └── renderer/         UI, bundled by Vite (no framework)
│   │       ├── core/         State, routing, IPC client, data layer
│   │       ├── views/        Library, Generate, Settings, source, clip sheet and Publishing
│   │       └── styles/       Design tokens and per-view stylesheets
│   ├── scripts/              Build helpers (icon font subsetting, app icon rendering)
│   ├── resources/            Logo (logo.svg) and app icon (icon.svg, icon.png, icon.ico)
│   ├── package.json
│   └── vite.config.mjs
├── engine/                   Python clip engine, run by the desktop app
│   ├── autoclipper.py        CLI entry point: source → transcript → highlights → rendered clips
│   ├── clip_ai.py            AI CLI discovery, highlight ranking, Hinglish copywriting
│   └── requirements.txt
├── docs/                     Architecture, development guide, UI design contract
├── package.json              Workspace scripts that forward to desktop/
└── .editorconfig, .gitignore
```

Local-only folders are ignored by Git: `desktop/node_modules`, `desktop/dist`, `desktop/release`, `engine/.venv` and `engine/output` (your clip library).

## Quick start

You need Node.js 22.12+, Python 3.10+, and FFmpeg with `ffmpeg` and `ffprobe` on your `PATH`.

```bash
# 1. Desktop dependencies
npm run setup

# 2. Engine environment (macOS / Linux)
python3 -m venv engine/.venv
engine/.venv/bin/python -m pip install -r engine/requirements.txt
#    Windows: py -m venv engine\.venv && engine\.venv\Scripts\python -m pip install -r engine\requirements.txt

# 3. Run the app
npm start
```

## Local AI CLIs

2PixelHack discovers supported local AI CLIs when you open **Settings** or **Generate clips**. The Settings page lists each CLI’s install status and terminal command. **Rescan** looks for new installs and each **Test CLI** button sends a small sample prompt to check sign-in and model access.

| Provider | Terminal command |
|---|---|
| Codex CLI | `codex` |
| Claude Code | `claude` |
| Gemini CLI | `gemini` |
| Grok Build | `grok` |
| Google Antigravity CLI | `agy` |
| Cursor Agent | `cursor-agent` |
| Muse Code | `muse` |

Each selected CLI uses its own account and model access to process the transcript. From `engine/`, run `python autoclipper.py --list-clis` to see the provider IDs or `python autoclipper.py --test-cli <provider-id>` to test one.

Open **AI Chat** in the sidebar to plan clips, draft titles and descriptions, or ask about a YouTube channel. Choose an installed CLI and send a message. Chat uses the selected CLI and keeps the conversation for the current app session. When you provide a YouTube video link, the assistant can offer to open a **Generate** draft for that video. It can also open **YouTube Studio** in your default browser for channel work.

## Scripts

Run these from the repository root.

| Command | What it does |
|---|---|
| `npm run setup` | Installs the locked desktop dependencies (`npm ci`) |
| `npm start` | Builds the UI and opens the app |
| `npm run build` | Builds the UI into `desktop/dist` |
| `npm run package` | Builds a Windows app folder in `desktop/release` |

## Documentation

- [docs/architecture.md](docs/architecture.md): how the processes fit together, data locations, packaging
- [docs/development.md](docs/development.md): setup details, conventions, troubleshooting
- [docs/autopilot.md](docs/autopilot.md): Autopilot profiles that find, clip and schedule on their own
- [docs/ui-rebuild-plan.md](docs/ui-rebuild-plan.md): UI design direction, data model and IPC contract
- [engine/README.md](engine/README.md): engine CLI and clip metadata format

## Credentials

Publishing goes through [Zernio](https://zernio.com). The first two connected social accounts are free.

1. Sign up at zernio.com and connect YouTube, Instagram, Facebook or X in its dashboard. For several YouTube channels, make one Zernio profile per channel.
2. Create an API key at [zernio.com/dashboard/api-keys](https://zernio.com/dashboard/api-keys).
3. Open **Publishing → Add profile**, enter a name, paste the key, and pick a Zernio profile if you have more than one.

The app verifies the connection, shows its linked destinations, and remembers your selection. Use the sidebar or the clip review screen to switch publishing profiles. Profiles saved by the earlier Ayrshare version keep their name and Autopilot settings and ask for a Zernio key before they can publish. Posting to X through Zernio is billed from a prepaid Zernio balance. See [docs/zernio-migration-plan.md](docs/zernio-migration-plan.md).

The app stores the keys with the operating system's encrypted storage in its user-data folder. Never commit credentials, `.env` files or `social_credentials.json`.
