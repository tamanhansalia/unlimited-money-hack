# Autopilot

Autopilot finds source videos, cuts them into vertical clips, writes the publishing copy, and either keeps the clips for review or schedules them through Zernio. Open **Autopilot**, create a profile, and press **Start**.

## Start a Hindi stand-up campaign

1. Open **Autopilot → New autopilot → Use Hindi stand-up preset**. It starts with a single review run, **Creative Commons only** on, vertical speaker framing (**Follow the speaker**), **Karaoke Mint** Roman Hinglish captions, one 5–25 minute source, and up to two 30–60 second clips. It ranks eligible uploads even when a small channel has no usable median.
2. Add your own or licensed creator channels. Leave **YouTube searches** blank to run within those channels. For broader research, try `Hindi stand up comedy` or `Hindi crowd work India` with **Keep for review**, and verify rights before using the results. A channel listed as a source and a channel linked as a publishing destination serve different purposes.
3. Use **Test CLI** to confirm the generation and SEO CLI can answer. Run once and check the joke’s setup and punchline, the captions, and the framing in the Library. The on-screen hook should give the viewer a reason to stay without giving away the punchline.
4. In **Publishing**, connect your destination YouTube channel through Zernio. Edit the Autopilot profile, choose **Schedule posts**, explicitly select the destination, and set **Run → Every day**. Start with one slot at **19:00** if the computer is on India time. Leave 2PixelHack running for new clips to be made. Zernio handles posts it has already accepted.

## Make original 3D shorts on a schedule

1. Open **Autopilot → New autopilot** and choose the **What If**, **AI & Tech** or **Finance** preset, or switch the content type to **Create AI Explainers**. The look is **Visual Study** and the voice is Heart.
2. Keep **Keep for review** on until you have watched a few videos. Then choose **Schedule posts**.
3. Leave one video per run. A 30-second study takes 20 to 40 minutes, a one-minute study or a 3D film an hour or more. Under **Format** a study is **30 seconds** or **1 minute**. Other jobs continue beside it.

Each run looks for topics that beat their own channel's usual views, skips subjects close to titles already in the Library, and makes the video as described in [Explainer Studio](explainer-studio-plan.md). If a study or film is interrupted because the app closed or the AI tool reached its usage limit, the next run finishes it before it looks for a new topic. It tries this up to three times.

## What one run does

| Step | What happens | Rules it follows |
|---|---|---|
| 1. Find | Reads the latest 30 uploads of each listed channel and checks up to 24 matching search results across queries. Estimates performance against each channel's median. **Breakout uploads only** requires 1.5× the median. **All eligible uploads, ranked** can also use lower-ranked uploads and uploads from small channels that lack a median. Both modes apply source length, age, availability, and processed-video filters. Each title is classified against the 21 hook formulas. When two or more breakout titles share a formula, the log names it. | `yt-viral` |
| 2. Plan | Picks the top videos for this run (Videos per run) and logs why: "4.61× its channel median". With **Best posting times from my channel** on, it reads the channel's YouTube history and moves a posting time when another hour clearly earns more. | `yt-plan` |
| 3. Cut | Reviews the start and end of each shortlisted highlight. The finished clip opens on a complete thought, contains a turn and ends on a strong line. Autopilot trims filler and shortens confirmed interior silence while preserving the configured minimum length. | `yt-shorts`, `yt-edit` |
| 4. Package | The SEO CLI writes up to ten titles, five opening overlays and three viewer searches alongside the description and tags. Autopilot checks title and overlay pairs, the spoken opening, and search coverage in the title and first two description sentences. One rewrite can repair a failed check. Clips with outstanding checks stay in the Library and Activity names the first issue. | `yt-script`, `yt-package`, `yt-seo`, `yt-viral` |
| 5. Render | With **Show the hook on screen** on, the hook is burned in at the top for the first 2.5 seconds. | `yt-shorts` |
| 6. Publish | **Keep for review** leaves the clips in the Library. **Schedule posts** gives each clip the next free posting time at least 20 minutes ahead and sends it to Zernio with a `scheduledFor` time, so Zernio posts it even when 2PixelHack is closed. | |
| 7. Audit | The **Insights** tab names one fix, up to three things that already work, and what not to change yet. | `yt-audit` |

The rules come from the [YouTube agent skills](https://github.com/jakeschincariol/youtube-agent-skill) by Jake Schincariol (MIT). The skills are written for a person in a chat, so the engine rewrites them as prompt rules and deterministic checks (`engine/playbook.py`, `engine/finder.py`, `engine/skills.py`). Posting times and insights are worked out in `desktop/src/main/timing.js` and `insights.js`. They work with every supported CLI and never stop to ask a question. [Autopilot and the YouTube agent skills](autopilot-skills-plan.md) maps every skill to its step, with the thresholds and the next phases.

## Profile settings

| Setting | Meaning |
|---|---|
| Name, Niche | The niche (for example "Hindi stand-up comedy") is added to every prompt. |
| Channels | One per line: `@handle`, a channel link, `/channel/UC…`, `/c/…` or `/user/…`. Up to 20. |
| YouTube searches | One per line, up to 10. Each search result is ranked against its own channel's median. Autopilot uses the niche as its query when both source fields are blank. |
| Search listed channels only | Use YouTube searches to find additional videos from the listed creators. Autopilot checks search matches against those channel identities. |
| Videos per run | 1–10. When **Fill daily schedule automatically** is on, acts as a minimum while Autopilot pulls up to 10 videos per run until the queue is full. |
| Shortest video, Longest video, Uploaded within, Video selection | The source length and upload age control what gets considered. The selection mode controls how strict the performance filter is. |
| Clips per video, Clip length, Subtitles, Framing, Spoken language | The same options as Generate. |
| Hook | Burns the on-screen hook into the first 2.5 seconds. |
| Generation CLI, SEO CLI | Installed CLIs, as in Settings. |
| New clips | Keep for review, or Schedule posts with a publishing profile, platforms, **Shorts per day** (1–8), **Keep queued ahead** (1–7 days), **Posting times** (**Auto (YouTube skills)** or **Custom times**), and **Fill daily schedule automatically** (clips across multiple source videos and spreads clips across slots/days until the queue window is full). |
| Best posting times / Auto timing | In **Auto (YouTube skills)** mode with YouTube, starts with evenly spaced times and learns posting hours from the channel's last 90 days of Shorts once 12 have settled views. An hour must earn 1.2× the time it replaces, learned times stay at least 2 hours apart, and one weakest slot explores untested prime hours to discover higher-earning slots automatically. |
| Auto-optimize settings | With Schedule posts, YouTube, and **Collect YouTube performance**, tests one setting at a time (on-screen hook, captions, or upgrading shorter/Auto clips to `30–60s` — never shortening `30–60s` to `15–30s`) on a 50/50 split, adopts clear winners (≥1.25× median 1-day views across ≥4 Shorts per arm), logs every decision on **Insights**, and supports 1-click **Revert**. |
| Run | Once, every 6 hours, every 12 hours or every day. |

## Behaviour worth knowing

- **Nothing asks for confirmation.** Start means the profile runs, cuts and (when scheduling) posts on its own.
- **Progress appears during research, download, transcription and highlight selection.** Autopilot uses a faster single-pass decoder with the same multilingual Whisper model and sends shorter sections of the transcript to the AI. Long recordings still require more local CPU time. **Run now** starts an enabled profile before its next scheduled run. **Stop** cancels discovery or the running generation job. An in-flight Zernio submission may complete after Stop.
- **Search checks run before scheduling.** Autopilot checks for three searches with different clip details, the primary topic in the title, and tags grounded in the clip, its opening copy, or the credited creator. For stand-up it also checks that the title and description identify the performer or format. Public YouTube search results can inform phrasing when available. If a rewrite still leaves issues, the clip stays in the Library for review.
- **Finished videos are skipped.** The next run can retry a video interrupted during generation and recover clips that reached the Library. If 2PixelHack closed while booking a clip, it resumes using the saved destination and can reuse the saved slot. An unavailable source is skipped. Network and CLI failures leave the video eligible for a later run.
- **Autopilots sharing a Zernio destination share posting times.** Scheduling stays within the next seven days. A disconnected or changed destination is reported before clipping begins. Accepted or unconfirmed submissions keep their booking for that destination, and the activity log directs you to the clip.
- **Autopilot runs while 2PixelHack is open.** Closing the window asks first, then pauses Autopilot. Profiles that were on resume when 2PixelHack opens again, starting with any run that came due while it was closed. Posts already scheduled in Zernio are not affected.
- **Direct Browser posts from one Chrome profile.** The publishing profile remembers which Chrome profile is signed in to the channel (**Publishing → Edit connection → Chrome profile folder**). If BrowserSkill is asleep in that profile, Autopilot opens a window there and connects again before it posts.
- **Rights and Content ID guards (4 layers).** Only clip videos you are allowed to use: your own channel, creators who gave you permission, or verified Creative Commons Attribution uploads.
  1. **Discovery (`engine/finder.py`)** automatically skips OTT originals, streaming specials, broadcast shows, and studio/record-label uploads (Netflix, Amazon Prime Video / MiniTV, Disney+ Hotstar / JioHotstar, JioCinema, SonyLIV, Zee5, MX Player, Voot, Apple TV+, HBO, Comedy Central, Comicstaan, Kapil Sharma Show, T-Series, YRF, Dharma, Sony/Zee Music, Saregama, movie trailers/BTS, etc.) across titles, channels, tags, and streaming promo links in descriptions, plus reaction uploads on non-reaction queries and unverified third-party Creative Commons re-uploaders in open search.
  2. **Clip engine (`engine/autoclipper.py`)** rejects protected OTT/studio YouTube sources before downloading whenever Autopilot or Creative Commons mode is active.
  3. **Pre-schedule guard (`desktop/src/main/automation.js`)** holds any clip from a protected OTT/studio source in Library instead of scheduling it.
  4. **Queue guard (`desktop/src/main/automation.js` + `publishing.js`)** checks upcoming scheduled posts on launch and before runs, automatically cancelling any future protected OTT/studio post in Zernio (using `DELETE /v1/posts/:id` or falling back to `POST /v1/posts/:id/unpublish` when Zernio already uploaded a scheduled YouTube video early as private) and freeing its posting slot.
  In **Fill daily schedule automatically** with **Auto** clips per video, Autopilot spreads clips across multiple sources instead of booking every slot from one video. Any pending scheduled post can also be rescheduled, published immediately, or cancelled from **Jobs**, **Autopilot → Clips**, or the clip preview sheet. Reposting other people's videos without rights can still lead to copyright claims, strikes, and demonetisation.

## Collect YouTube performance

In the Autopilot editor, choose **Schedule posts**, select the connected YouTube destination, then turn on **Collect YouTube performance**. Enable the Analytics add-on in Zernio if prompted. Use **Sync performance** on the campaign card to verify Analytics access before the first post or update existing samples. The app also checks hourly while it is open, even after a one-time campaign finishes. [Zernio analytics API](https://docs.zernio.com/core/analytics)

The app matches clips from this campaign to their local Zernio receipts and verifies the YouTube destination before saving a sample. It stores the published video ID, source range, clip and caption settings, actual publish time, views, likes, comments, and the time Zernio measured them.

The first sample from 24 to 72 hours after publication becomes the one-day checkpoint. The first sample from seven to 14 days becomes the seven-day checkpoint. If a window was missed while the app was closed, it can still show a later snapshot. The performance panel shows recent matched posts and links to YouTube.

After four days, Autopilot checks for settled audience retention through Zernio. The Performance tab shows early loss, sharp drops and gradual losses when YouTube has enough data. If the same issue appears across at least two recent Shorts and at least half of the recent reports, the next run uses it when choosing highlights. The YouTube connection needs Analytics access for these reads. [Zernio retention API](https://docs.zernio.com/analytics/get-youtube-video-retention)

### Next stages

| Stage | How it will work |
|---|---|
| Audit past Shorts | Import historical Shorts from the connected channel and extend retention checks to them. Autopilot currently tracks Shorts matched to this campaign's publishing receipts. |
| Improve the next batch | Compare clips in the same topic, length, and actual measurement-age ranges. Test one change at a time, such as opening on the crowd question versus the comic's first line. Keep the current settings until several comparable Shorts show a consistent improvement, and save each decision so it can be reverted. |
| Revisit an existing Short | Improve a title or description in place if the packaging is weak. If the cut itself needs work, use the authorized original recording to make a distinct edit and queue it as a new experiment. Keep the existing upload and its performance history. |

[Zernio YouTube publishing and analytics](https://docs.zernio.com/platforms/youtube) · [YouTube Analytics channel reports](https://developers.google.com/youtube/analytics/channel_reports) · [YouTube metadata updates](https://developers.google.com/youtube/data/reference/rest/v3/videos/update) · [YouTube monetization guidance](https://support.google.com/youtube/answer/2490020)

For research, generation, or analytics to run when the computer is asleep, move those jobs to an always-on worker. The desktop runner needs the app open and the computer awake. Zernio continues handling confirmed scheduled posts.

## How it fits together

```
renderer views/autopilot.js ── window.studio.autopilot* ──▶ main/automation.js
                                                               │
              ┌──────────────────────┬─────────────────────────┼──────────────────────┐
              ▼                      ▼                         ▼                      ▼
autoclipper.py --find-videos   generation queue          library.listClips()   publishing.publishClip
   (engine/finder.py)          (autoclipper.py job)       (clips by jobId)      (automated, scheduleDate)
```

`main/automation.js` owns the run loop, timers and history. Its dependencies are injected, so `desktop/test/autopilot.test.js` exercises the full loop without Electron, Python or the network. The main process pushes a snapshot to the renderer on the `studio:autopilot` channel whenever the state changes.

| IPC method | Purpose |
|---|---|
| `autopilotList()` | Profiles with their live state and recent activity |
| `autopilotSave(profile)` | Create or update a profile. The main process validates every field. |
| `autopilotStart(id)`, `autopilotStop(id)` | Turn a profile on (runs now) or off (cancels a running job) |
| `autopilotSyncLearning(id)` | Collect performance for an opted-in YouTube campaign |
| `autopilotRemove(id)` | Stop and delete a profile and its history |

Profiles, run history, booked posting times, performance samples, and the last 200 activity entries per profile are stored in `<userData>/autopilot.json`.

## Repair and verification plan

1. Pin the selected Zernio accounts. Verify that reordering accounts and reconnecting a profile leave the chosen destination stable, and an unavailable destination stops the run before rendering.
2. Check provider status before releasing a booking or resubmitting a clip. Cover partial acceptance, duplicate recovery, payment delays, shared destinations, and the seven-day cap with simulated Zernio responses.
3. Run `node --test desktop/test/*.test.js`, the engine suite, and the renderer build. Verify that Jobs distinguishes an AI timeout from a YouTube failure and the clipped count reflects actual output.
4. In a separate app profile, apply **Use Hindi stand-up preset**, add a test source or search, and choose **Once** and **Keep for review**. Check discovery, transcription, generation, and playback in the Library, including the captions and publishing copy.
