# 2PixelHack Explainer Studio

## Visual Studies

**Visual Study** is the default: a gripping story on one main object, read by the Heart voice. It comes in two lengths: **30 seconds** (7 beats, 78 to 106 words) and **1 minute** (12 beats, 165 to 200 words). The two studies "What happens after you tap Night Sight?" and "How 12 Pixels Fit in 4 Bytes" set the bar, and the director sees both while it works.

### How a study is made

| Stage | What happens | Code |
| --- | --- | --- |
| Story | A writer settles who is in the story, what they can lose and which secret is held back, tries five first lines, and tells it in 7 or 12 beats of plain speech. The one-minute story also needs a middle: something fails halfway, and hope comes and goes once before the end. A first-time listener hears it once, rates the first line and how much they wanted each next line, retells it and marks where they got lost. The writer fixes that, up to three times. A story passes with 8 out of 10, a first line of 8, no beat under 7 and nobody lost. | `explainer_study.write_story`, `listen` |
| Why these rules | Measured on 14 scripts of Zack D. Films (December 2026): none opens with a question, all start in the middle of an act, 7.5 of 100 words are "he", "she" or "they", 7.4 of 100 are links such as "but", "so", "until". The calm studies made before had 4 of 4 questions, 1.1 and 4.0. | `CRAFT`, `LISTEN`, `explainer_ai.TOPIC_RULES` |
| One lesson at most | The topic finder lists everything a stranger must be taught before the ending makes sense (`mustExplain`). Every lesson after the first costs 8 points of pull, so a person in trouble ranks above a clever mechanism. The writer cuts its story down to one lesson as well. Found in a test with Gemini: a story with four lessons lost its listener twice; the version taken of the next one, with one lesson, lost nobody. | `explainer_ai.research_topics`, `CRAFT` |
| Voice | Heart (Kokoro, on this computer) with the exact time of every word. | `explainer_study.record` |
| Animation | The director plans the object and one change per line in `plan.md` and writes `film.js` with the helpers of `stage.js`. | `direct_study_stage`, `skill_templates/studies/GUIDE.md` |
| Measuring | `study check` plays the film and reports text that is too small, covered or outside the frame, too many words, and moments where nothing moves. | `render_skill_reel.mjs audit` |
| Review | Somebody who has never seen it says what each beat shows and scores it. **Draft** has no review, **Standard** one, **Best** two. | `explainer_study.criticise` |
| Sound | The writer says what is to be heard in every beat. The director names the places (`ambience`) and the effects, each with a side and a volume, and the check names holes: no place, long stretches without an effect, the same sound too often. Custom `--music` files loop cleanly via crossfade inside `film_sound.py`. | `film_sound.py`, `skill_templates/studies/GUIDE.md` |
| Picture and mix | Chrome renders 1080 × 1920 at 30 fps. Voice, places, effects and music are mixed to -14 LUFS. | `render_study`, `place_sounds` |

### The sound

Studies and 3D films share one sound engine (`engine/film_sound.py`) and one library (`engine/film/sounds`: effects, places and music, every file credited in `CREDITS.md`).

| Layer | What it does |
| --- | --- |
| Places | 34 recorded surroundings, such as a wreck, a cave, a cabin or a storm. They run under everything, swell in the gaps of the voice and cross-fade when the story moves. |
| Effects | Real recordings from the left, the middle or the right. Each takes on the echo of the place it happens in. Heavy ones get weight below and push everything else down for a moment. |
| Music | 13 moods. The music starts dark, opens towards the turn, falls silent where the story holds its breath and can change mood for the ending. |
| Voice | Always on top. The range of the voice that carries the words is cut out of the other layers while Heart speaks. |

Everything is also checked for the small speaker of a phone, where deep sounds are lost: deep recordings get audible overtones.

Everything stays in `engine/output/explainers/<clip id>`: `storyboard.json` with the story, the listener's answer and the facts, and `stage/` with the plan, the film and the check pictures. A stopped study continues there, and **Change** in the clip preview talks to the same director.

### Without the app

```sh
cd engine
.venv/bin/python explainer_study.py story --topic "Why does the plate in a microwave turn?" --dir work/plate --provider claude  # --length short for a minute
.venv/bin/python explainer_study.py make --dir work/plate --provider claude --quality looks
.venv/bin/python explainer_study.py revise --dir work/plate --provider claude --notes "The plate is too dark in step 4"
```

`test_study.py` covers the story rules, the listener, the voice, the director's tools, the review, continuing and the finished clip without a model. Run it from `engine` with `.venv/bin/python -m unittest test_study`.

## 3D films

**3D Film** is the longer look: a narrated vertical short with realistic people and places, a new shot every one or two seconds and one clear story. It follows what works for Zack D. Films and similar channels. The action starts before the explanation, one event causes the next, every sentence is shown while it is spoken, and the last line leads back into the first.

### How a film is made

| Stage | What happens | Code |
| --- | --- | --- |
| Topic | Shorts that beat their own channel's median, plus 30 days of news and discussion, become ideas. Claude checks each one on the web. | `explainer_ai.research_topics`, `explainer_research.proven_shorts` |
| Script | A writer researches and writes 205 to 260 words. An editor who has not seen the draft checks the facts and rewrites weak lines. | `explainer_film.write_script` |
| Voice | Each line is recorded with Caramel-2, compared with what Whisper hears and retaken when a word is wrong. Numbers are spoken as words and shown as digits. | `studio_voice.py` |
| Direction | Claude plans every shot in `shots.md`, writes `film.js` with the film kit (bounded by `FILM_MAX_TURNS` / `STUDY_MAX_TURNS`, using `k.place` for HDRI worlds and `k.ambience` for room tone), looks at contact sheets of its own film and fixes them. | `explainer_film.direct`, `film/GUIDE.md` |
| Review | A viewer who has never seen the film scores the contact sheets and lists problems. The director fixes them. **Draft** has no review, **Standard** one, **Best** two. | `explainer_film.criticise` |
| Picture and sound | Chrome renders 1080 × 1920 at 30 fps with real motion blur. Effects, music and voice are mixed to -14 LUFS. | `film/render_film.mjs`, `film_sound.py` |

Everything stays in `engine/output/explainers/<clip id>`. A stopped film continues there: the script, the recording and the director's conversation are kept. **Change film** in the clip preview talks to the same director. Claude deletes its conversations after about a month, so an older film gets a new director who first reads the script and looks at every picture.

### What a film can show

The film kit (`engine/film/kit`) builds these to real size, so the director only places and films them:

| | |
| --- | --- |
| People | 111 characters with faces, 100 motions, hands that grip what they touch, seats in cars |
| Places | More than 120 photographed locations and skies, rooms, studios, open land, a sliced-open ground |
| Towns | `k.street` with shops, lamps, trees and parked cars, `k.city` to the horizon, `k.building` (shops, flats, offices, towers, houses, banks, warehouses), by day or at night |
| Vehicles | `k.car`: six kinds that drive, brake, blink and crumple |
| Inside the body | `k.ghost` turns a person to glass, `k.skeleton` adds a complete skeleton and organs that follow every pose, plus cells, viruses and nerves |
| Machines, money, space | phones that come apart, coins and cash, planets, Earth cut open, smoke, fire, water |

### Without the app

```sh
cd engine
.venv/bin/python explainer_film.py make --topic "What happens if every elevator cable snaps?" --dir work/elevator
.venv/bin/python explainer_film.py revise --dir work/elevator --notes "Shot 7 is too dark"
.venv/bin/python explainer_film.py render --dir work/elevator --quality delivery
```

### Requirements

- Claude Code, signed in. Other AI tools can write a film too, but they cannot look at their own pictures, so expect a weaker result.
- Node.js 20, Google Chrome, FFmpeg, and the `claude-animation-skills` kit for Three.js and Playwright.
- The studio voice: Apple Silicon and a one-time download of 2.6 GB, started from step 2. Without it, films use Kokoro.
- People, places and props are downloaded when a film first uses them and kept in `~/.cache/2pixelhack`.
- Licences are listed in `engine/film/LICENSES.md`. All of it may be used in videos that earn money.

### Checks

`test_film.py` covers the script rules, recording, direction, continuing, packaging and the finished clip without a model. Its `KitTests` draw small films with the real kit when the people have been downloaded: cars, hands, skeletons, streets and buildings. Run it from `engine` with `.venv/bin/python -m unittest test_film`. `film check <folder>` runs a finished film and reports errors, black or empty shots, captions that cover something, hands that do not reach what they should touch, and shots that are too long.

## The other looks

Choose **Quick** for a vertical short with 4–7 scenes, an 88-word draft budget and a 34-second limit. **Short** allows up to 118 seconds. **YouTube** uses a landscape frame. The latest three short explainers appear under the topic form and open their Library entries.

1. Enter a topic or choose **Find topics**. Review each claim against its source, especially when the input is a title or comment.
2. Draft and edit the script. Make the first shot show the puzzle, follow one example through the explanation and end when the answer is visible. Check the pronunciation of names and numbers in the voice preview.
3. Choose a style and renderer. **Fast** uses reusable scenes. With the local animation kit, supported portrait styles can use Three.js objects, a layered phone teardown or diagrams based on supplied values. A single number cannot establish a trend. **AI Motion Director** requests custom HyperFrames scenes from the selected CLI. Review the result for accuracy and legibility.
4. Generate and watch the clip in **Ready**. Check the first frame muted, play the narration through the reveal, then check captions against the lower edge and right-side platform controls. Publishing is a separate action.

## Reproduce the three directed examples

From the repository root on the configured Mac, each command produces a separate Ready clip and thumbnail. It also retains a seekable project with narration timings under `engine/output/explainers`. The scripts and titles are bundled, so no writing CLI is called.

```sh
engine/.venv/bin/python engine/explainer.py --study night-sight --provider local --quality delivery
engine/.venv/bin/python engine/explainer.py --study rebound --provider local --quality delivery
engine/.venv/bin/python engine/explainer.py --study zipper --provider local --quality delivery
```

| Example | What to watch | Source |
| --- | --- | --- |
| Night Sight | The tower stays fixed as the frames align and noise fades. | [Google Research](https://research.google/pubs/handheld-mobile-photography-in-very-low-light/) |
| Rebound | Each coin represents $25. The second 50% applies to the smaller balance. | [Schwab](https://workplace.schwab.com/story/stable-value-funds-101-beginners-guide) |
| Zipper | The slider cover lifts so the Y-shaped channel is visible in both directions. | [YKK](https://www.ykk.com/english/ykk/tech/01.html) |

The three examples have purpose-built geometry and seven scripted beats apiece. The JSON files in `engine/studies` control narration, sources, audio cues and packaging. The matching modules under `engine/skill_templates/studies` control the action. Keep the two in sync when editing. A new topic in the desktop form gets its own study, see above. To add a bundled example, supply both files and register the name in `explainer_anim_skills.STUDIES`.

## Local requirements and checks

- Run `engine/.venv/bin/python engine/explainer.py --doctor` to inspect local tools. Directed examples require the animation kit under `~/.agents/external/claude-animation-skills/kit`, its fonts, Three.js and Playwright dependencies, Node, Chrome and FFmpeg. The desktop package carries the project templates. The external kit remains a local dependency.
- The examples use local Kokoro English voices. Whisper word alignment retains the script spelling when the recognizer contracts spoken amounts. The renderer mixes procedural effects under narration. Use `--captions clean` or `--captions off` to change the caption treatment.
- The directed output is H.264 at 1080 × 1920, 30 fps with BT.709 color and stereo AAC. Clip metadata identifies the renderer and includes a HyperFrames check only when HyperFrames ran.
- Run the engine tests from `engine` with `.venv/bin/python -m unittest test_explainer`. From `desktop`, run `npm run build` and `node --test test/*.test.js`.

## Installed Agent Skills & Local Tools

- **VoiceStudio (`debpalash/voicestudio`)**: `/Applications/VoiceStudio.app` + `voicestudio` skill. Its OmniVoice weights are [CC-BY-NC](https://huggingface.co/k2-fsa/OmniVoice), so voices made with them are not for videos that earn money. 3D films use Caramel-2 (Apache 2.0) instead.
- **Last30Days (`mvanhorn/last30days-skill`)**: `last30days` skill
- **Humanizer (`blader/humanizer`)**: `humanizer` skill
- **HyperFrames (`heygen-com/hyperframes`, Apache 2.0)**: `hyperframes`, `hyperframes-cli`, `hyperframes-registry`, `media-use`, `reverse-any-video`, `style-sampling`, `slideshow`, `figma`, `remotion-to-hyperframes`, `agent-wrapped`
- **Remotion (`remotion-dev/skills`)**: 16 official Remotion skills
- **YouTube Agent Skills**: `yt-viral`, `yt-plan`, `yt-script`, `yt-package`, `yt-seo`, `yt-chapters`, `yt-edit`, `yt-shorts`, `yt-comment`, `yt-audit`, `yt-retention` (synced across `~/.claude/skills`, `~/.agents/skills`, and `~/.gemini/config/skills`, with `~/.claude/youtube/voice.md` channel voice profile; `explainer.py --doctor` verifies all 11)
- **Python Libraries (`engine/.venv`)**: `kokoro-onnx`, `soundfile`, `youtube-comment-downloader`, `edge-tts`, `faster-whisper`, `yt-dlp`
