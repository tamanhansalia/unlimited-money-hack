# Autopilot and the YouTube agent skills

Autopilot runs the [YouTube agent skills](https://github.com/jakeschincariol/youtube-agent-skill) (MIT) without a chat. Each skill becomes a prompt rule, a deterministic check, or a decision made from the channel's own data. Nothing stops to ask a question, and nothing posts unless the profile says **Schedule posts**.

## Principles

1. **Evidence from your own channel.** Hours, titles and clip styles are judged against the channel's own median, as `yt-viral` judges videos. Raw view counts are never compared directly.
2. **Keep your settings until the evidence is clear.** A learned change needs a minimum sample and a clear margin. Every change is logged with its numbers and reverts when you edit the setting.
3. **One fix at a time.** `yt-audit` names one fix. It never names twenty.
4. **The skill tools, synced.** `title.py`, `hookscore.py`, the 21 hook formulas, `swipe.py`'s formula match, `chapters.py`'s validation rules, and `deadair.py`'s filler rule are ported into `engine/skills.py`. Both title scores and hook scores are tested against the installed `~/.claude/skills/yt-*` tools.

## The pipeline

| # | Stage | Skill | What happens automatically | Status |
|---|---|---|---|---|
| 1 | Find sources | `yt-viral` | Searches the niche when channels and queries are blank (using `/shorts` tab when `maxDuration <= 180`). Ranks uploads by their own channel's median, drops matching long titles even when upload IDs differ, and identifies the formula shared by breakout titles. | Automatic |
| 2 | Choose posting times | `yt-plan`, `yt-audit` | Reads the channel's last 90 days of YouTube posts via Zernio, Direct API, or public browser history, then moves the weakest posting time to an hour that clearly earns more. Times stay at least 2 hours apart. | Automatic |
| 3 | Cut clips | `yt-shorts` | Ranks complete moments, then reviews their boundaries even when a fixed clip count is set. Autopilot treats that count as a maximum and keeps strong moments that stand on their own. | Automatic |
| 4 | Tighten the edit | `yt-edit` | Trims filler at the edges and shortens interior gaps only when the transcript and audio both indicate silence. Keeps a breath on either side and respects the configured minimum length. | Automatic |
| 5 | Write the package | `yt-package`, `yt-script` | Proposes multiple titles and opening overlays, scores pairs via `title_score`, checks spoken hooks via `hook_score` / `pick_best_hook` (Explainer Studio & Visual Study), and retains the strongest non-duplicate pair. | Automatic |
| 6 | Use what works in the niche | `yt-viral` → `yt-package` | When at least two breakout titles share a formula, its shape goes into the prompt. The titles themselves go in as reference data and are never copied. | Automatic |
| 7 | Search text | `yt-seo` | Tests three searches against the title and first two sentences. Clips with unresolved publishing checks go to the Library for review. | Automatic |
| 8 | On-screen hook | `yt-package`, `yt-shorts` | 2–4 words, different from the title, shown for the first 2.5 seconds inside the Shorts safe zone. | Automatic |
| 9 | Schedule | — | Books the next free learned slot via Zernio, YouTube Direct API (with long-form custom thumbnail upload and deferred first comment), or Direct Browser. | Automatic |
| 10 | Measure | — | Records 1-day and 7-day YouTube views, likes and comments. | Automatic |
| 11 | Audit | `yt-audit` | **Insights** tab: one fix, up to three things that work, and what not to change yet. | Automatic |
| 12 | Retention | `yt-retention` | Reads Zernio retention curves for confirmed campaign Shorts. Recurring opening or pacing problems inform the next run's highlight selection. | Requires YouTube Analytics access |
| 13 | Hook scoring | `yt-script` | The 21 formulas drive steps 1 and 6, and `hook_score` / `pick_best_hook` rank candidate spoken hooks in Explainer Studio (`explainer_ai`, `explainer_study`). Clip Autopilot does not re-score source speech because it cannot re-record a clip's opening. | Automatic (Explainers) |
| 14 | Chapters | `yt-chapters` | `build_chapters()` validates and formats `0:00` description chapters (3+ entries, >=10s each) for landscape/long-form explainer videos. Omitted on Shorts. | Automatic (Long Explainers) |
| — | Comments | `yt-comment` | Explainer packaging generates a sanitized, non-bait `firstComment` posted on publish (or queued until scheduled Direct API videos go live). Reply automation remains out of scope without approval. | First comment only |

## Posting times (`desktop/src/main/timing.js`)

Turn on **Best posting times from my channel** in the editor. It needs **Schedule posts**, a YouTube destination, and Zernio Analytics. It is on by default for new autopilots. Existing autopilots stay off until you turn it on.

1. Once a day (every 6 hours after a failed read), Autopilot reads up to 200 YouTube posts from the last 90 days with `GET /v1/analytics?platform=youtube&source=all`. The list includes videos published outside Zernio.
2. It keeps Shorts (180 seconds or less, or of unknown length) that are at least 48 hours old, so their views have settled.
3. Each Short is scored as its views divided by the median of the 10 Shorts published closest to it. This removes channel growth and keeps one viral hit from deciding an hour.
4. Shorts are grouped by the local hour they went out. An hour counts once it has 3 Shorts. Learning starts at 12 settled Shorts.
5. Starting with the best hour, it replaces your weakest time if the new hour earns at least **1.2×** as much. An hour with no history counts as the channel median. A replacement must stay 2 hours from your other times.
6. The activity log records each move, for example: "09:00 moved to 19:00 (2.6× the channel median vs 1×, 18 Shorts)". The row shows "(learned)". If you edit your times, they are learned again from your new times. If the history cannot be read, your own times are used and the reason is logged.

## Insights (`desktop/src/main/insights.js`)

The Insights tab follows `yt-audit`'s order. It names the first problem it finds as the fix:

1. **Titles as a set.** It checks the last 10 titles. A packaging issue in most of them is the fix when the average score is under 70. The issue can be length, mobile cut, all caps, hype words, filler opening, hook repeating the title, or a hook over four words. A missing digit alone never sets the fix, because stand-up premises rarely have one. If 70% or more of the titles open with the same two words, that is a format problem.
2. **On-screen hook.** It is the fix when most clips have none.
3. **Rhythm.** It is the fix when a repeating schedule has nothing booked in the next 36 hours.

**What works** is measured, never praise. It can list the campaign's best Short as a multiple of the campaign median. It can compare ≤30-second clips with longer ones, and clips with an on-screen hook with clips without one, when each group has at least 3 Shorts. It can also list the best learned hour. **Not yet** blocks changes until 5 Shorts have a 1-day result. After that it advises one change at a time.

New clips use the campaign's recent titles to avoid duplicate titles and repeated openings. The audit also reports recurring retention issues that the next run uses to improve its cuts.

## Data flow

```
finder.py ── videos + pattern ──▶ automation.js ── trend ──▶ autoclipper.py ─▶ clip_ai.write_seo / write_clip
   (yt-viral)                         │                                          │ titleOptions → pick_title (yt-package)
                                      │                                          ▼
                                      │                                  clip _meta.json  packaging: {titleScore, titleIssues, formula}
                                      ├── youtubeHistory (Zernio) ─▶ timing.js ─▶ learned times ─▶ nextSlot ─▶ Zernio schedule
                                      └── listClips + learning ─▶ insights.js ─▶ snapshot.state.insights ─▶ Insights tab
```

## Phases

**Phase 1: this change**
- `engine/skills.py`, `engine/hook-formulas.json`: the ported skill tools.
- `engine/finder.py`: a formula for each candidate and the shared `pattern`.
- `engine/playbook.py`, `engine/clip_ai.py`: `titleOptions`, `pick_title`, `trend_rule`, the loop-ending rule, and filler trimming.
- `engine/generation_options.py`: the validated `trend` option.
- `desktop/src/main/timing.js`, `insights.js`, and `publishing.youtubeHistory`.
- `automation.js`: `publish.smartTimes`, learned times for each run, the niche trend for each video, and insights after each run and sync.
- Renderer: the smart-times switch, "(learned)" in the row summary, and the Insights tab.

**Phase 2: next**
- Spread one run's clips across days so one source does not take every slot in a row.
- Weekday rhythm: skip the channel's weakest weekday when it is clearly below the median.
- Packaging experiments, one at a time, such as the hook on screen against no hook. Keep a change only after several comparable Shorts improve, and save each decision so it can be reverted.

**Phase 3: needs new connections**
- `yt-retention`: match each drop to what was said on screen and extend the audit to older Shorts. [Zernio retention API](https://docs.zernio.com/analytics/get-youtube-video-retention)
- `yt-comment`: sort new comments into questions, corrections, praise and bait. Write replies of under 30 words for review, and suggest the comment to pin. Never post without approval. This needs a comments source, such as the Zernio inbox or the YouTube Data API.

## Verification

```
cd engine && python3 -m unittest test_skills test_autopilot test_clip_ai test_generation_options test_subtitle_render
node --test desktop/test/*.test.js
npm run build
```

- `test_skills.py`: title scores match the installed `yt-package/title.py`, the 21 formulas load, the finder names the shared formula, the Hinglish filler rule works, and the trend option is validated.
- `test_clip_ai.py`: the best of the alternative titles wins, a broken alternative is dropped, outlier titles travel only as data, and filler at clip edges is trimmed.
- `timing.test.js`: the weakest time moves to the favoured hour. It covers too little history, long and unsettled videos, the 1.2× margin and the 2-hour spacing.
- `insights.test.js`: one fix in priority order, a missing digit is never the fix on its own, the same-shape check, measured "what works" items, and the five-sample wait.
- `autopilot.test.js`: a post is booked at the learned hour, the trend reaches generation without control characters, the history is cached daily and relearned after the times change, and a failed read falls back to your times.
- `publishing-profiles.test.js`: the history parser keeps only verified, published YouTube posts.
