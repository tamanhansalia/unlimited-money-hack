"""Multi-source Last-30-Days Trend Scout, Topic Research Dossier Builder & Reference URL Analyst.

Integrates:
- Installed `mvanhorn/last30days-skill` (`last30days.py`) via Python 3.12 venv
- Live Hacker News Algolia (`search_by_date`), GitHub Trending, Reddit RSS, and YouTube Outliers
- Real viewer questions mined from YouTube comments (`youtube-comment-downloader`)
- Public article / X post (`fxtwitter`) extraction
- Grounded Topic Dossier builder so offline scriptwriting CLIs ALWAYS receive verified facts
  for the EXACT topic the user clicked or entered (never drifting into unrelated subjects).
"""

import datetime
import html as html_lib
import ipaddress
import json
import math
import re
import statistics
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

# Sent to every site the studio researches, so it must not identify the person using it.
USER_AGENT = "Mozilla/5.0 (compatible; ExplainerResearch/3.0)"

CATEGORY_SUBREDDITS = {
    "ai": ["LocalLLaMA", "MachineLearning", "artificial", "ClaudeAI"],
    "tech": ["programming", "technology", "webdev", "devops"],
    "finance": ["personalfinance", "investing", "stocks", "Economics"],
    "explainer": ["explainlikeimfive", "todayilearned", "science", "dataisbeautiful"],
}

CATEGORY_HN_QUERIES = {
    "ai": "AI",
    "tech": "software",
    "finance": "finance",
    "explainer": "science",
}

QUESTION_RE = re.compile(
    r"(\?|\bhow do(?:es)?\b|\bwhy do(?:es|n't)?\b|\bcan someone explain\b|\bwhat is the difference\b|"
    r"\bconfused about\b|\bhow much\b|\bworth it\b|\bactually work\b)",
    re.I,
)


def _http_get_json(url, timeout=8):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def _http_get_text(url, timeout=10, max_bytes=350_000):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "text/html,application/json,text/plain"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read(max_bytes).decode("utf-8", errors="replace")


def _find_last30days_script():
    for root in (Path.home() / ".agents" / "skills", Path.home() / ".claude" / "skills"):
        candidate = root / "last30days" / "scripts" / "last30days.py"
        if candidate.is_file():
            return candidate
    return None


def installed_skills_status():
    """Detect installed agent skills (YouTube skills, last30days, humanizer, hyperframes, remotion & motion packs)."""
    roots = [
        Path.home() / ".agents" / "skills",
        Path.home() / ".claude" / "skills",
        Path.home() / ".gemini" / "config" / "skills",
    ]

    def has_skill(name):
        return any((root / name / "SKILL.md").is_file() for root in roots)

    has_yt_comments = False
    try:
        import youtube_comment_downloader  # noqa: F401
        has_yt_comments = True
    except Exception:
        has_yt_comments = False

    yt_skills = [
        name for name in (
            "yt-viral", "yt-plan", "yt-script", "yt-package", "yt-seo",
            "yt-chapters", "yt-edit", "yt-shorts", "yt-comment", "yt-audit", "yt-retention",
        )
        if has_skill(name)
    ]

    motion_packs = [
        name for name in (
            "cinematic-film", "vox-explainer", "motion-brief-writer", "apple-launch-film", "milestone-reveal",
            "anim-stick-figure", "anim-vox", "anim-kurzgesagt", "anim-dan-koe", "anim-breakdown",
        )
        if has_skill(name)
    ]

    return {
        "last30days": has_skill("last30days"),
        "humanizer": has_skill("humanizer"),
        "hyperframes": has_skill("hyperframes"),
        "cinematicFilm": has_skill("cinematic-film"),
        "remotion": has_skill("remotion-best-practices") or has_skill("remotion-create"),
        "youtubeComments": has_yt_comments,
        "ytSkills": yt_skills,
        "ytSkillsCount": len(yt_skills),
        "motionSkills": motion_packs,
        "motionSkillsCount": len(motion_packs),
    }


def run_last30days_cli(query, *, timeout=26):
    """Run the installed `mvanhorn/last30days-skill` CLI in fast non-interactive mode and extract a compact brief."""
    script = _find_last30days_script()
    clean_q = " ".join(str(query or "").split())[:100]
    if not script or not clean_q:
        return ""
    try:
        proc = subprocess.run(
            [
                sys.executable, str(script), clean_q,
                "--search", "youtube,podcasts,devto,hackernews",
                "--quick", "--emit", "compact", "--auto-resolve", "--save-dir=",
                "--no-browser-cookies", "--no-verify-freshness",
                "--max-per-source", "4",
            ],
            capture_output=True, text=True, timeout=timeout, check=False,
        )
        out = (proc.stdout or "").strip()
        if proc.returncode == 0 and len(out) > 120:
            out = re.sub(r"\x1b\[[0-9;]*m", "", out)
            # Only pass retrieved evidence to the scriptwriter, never CLI
            # instructions, diagnostics or a zero-results badge.
            evidence = out.split("## Ranked Evidence Clusters", 1)[-1].split("## Stats", 1)[0]
            if "Nothing solid this window" in evidence or " - URL:" not in evidence:
                return ""
            return evidence.strip()[:2600]
    except Exception:
        return ""
    return ""


# ---- what a mass audience is watching ----------------------------------------------------

_SHORT = re.compile(r'"shortsLockupViewModel":\{"entityId":"shorts-shelf-item-([\w-]{11})","accessibilityText":"((?:[^"\\]|\\.)*)"')
_VIEWS = re.compile(r", ([\d.,]+) ?(thousand|million|billion)? views\b.*$")


def channel_shorts(handle):
    """A channel's newest Shorts (about 48) with view counts, from its public page."""
    request = urllib.request.Request(f"https://www.youtube.com/@{urllib.parse.quote(handle)}/shorts",
                                     headers={"User-Agent": "Mozilla/5.0 (compatible; ExplainerResearch/3.0) Chrome/140 Safari/537.36", "Accept-Language": "en-US,en;q=0.9"})
    with urllib.request.urlopen(request, timeout=12) as reply:
        page = reply.read(4_000_000).decode("utf-8", errors="replace")
    found = []
    for video, label in _SHORT.findall(page):
        text = json.loads(f'"{label}"')
        views = _VIEWS.search(text)
        if views:
            amount = float(views.group(1).replace(",", "")) * {"thousand": 1e3, "million": 1e6, "billion": 1e9}.get(views.group(2), 1)
            found.append({"id": video, "title": html_lib.unescape(text[:views.start()]).strip(), "views": int(amount)})
    return found


def proven_shorts(channels, *, limit=26, per_channel=5):
    """Shorts that beat their own channel's usual numbers, across the best channels of a category.

    A channel's median is its normal day; a multiple of it means the subject did the work, not the name.
    """
    def one(handle):
        try:
            shorts = channel_shorts(handle)
        except Exception:
            return []
        if len(shorts) < 8:
            return []
        usual = max(1, statistics.median(item["views"] for item in shorts))
        best = [{"title": item["title"][:110], "channel": handle, "views": item["views"], "ratio": round(item["views"] / usual, 1), "url": f"https://www.youtube.com/shorts/{item['id']}"}
                for item in shorts if item["views"] >= usual * 1.4 and item["views"] >= 150_000]
        return sorted(best, key=lambda item: -item["ratio"])[:per_channel]

    with ThreadPoolExecutor(max_workers=10) as pool:
        rows = [row for group in pool.map(one, list(dict.fromkeys(channels))) for row in group]
    rows.sort(key=lambda item: -(math.log10(item["views"]) + math.log10(item["ratio"])))
    return rows[:limit]


def _cutoff():
    return datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=30)


def fetch_hn_last30days(category="ai", query="", limit=6):
    """Fetch recent high-signal Hacker News discussions via Algolia's free public API."""
    q = (query or "").strip() or CATEGORY_HN_QUERIES.get(category, CATEGORY_HN_QUERIES["ai"])
    params = urllib.parse.urlencode({
        "query": q,
        "tags": "story",
        "numericFilters": f"points>35,created_at_i>{int(_cutoff().timestamp())}",
        "hitsPerPage": str(max(6, min(14, limit * 2))),
    })
    url = f"https://hn.algolia.com/api/v1/search_by_date?{params}"
    try:
        data = _http_get_json(url, timeout=8)
    except Exception:
        return []
    items = []
    for hit in (data.get("hits") or []):
        title = " ".join(str(hit.get("title") or "").split())
        if not title:
            continue
        items.append({
            "source": "hackernews",
            "title": title[:140],
            "points": int(hit.get("points") or 0),
            "comments": int(hit.get("num_comments") or 0),
            "url": hit.get("url") or f"https://news.ycombinator.com/item?id={hit.get('objectID', '')}",
        })
    items.sort(key=lambda x: x["points"] + x["comments"] * 2, reverse=True)
    return items[:limit]


def fetch_github_trending(category="ai", query="", limit=5):
    """Fetch fast-rising GitHub repos & projects for Tech/AI/Finance explainers."""
    q_map = {
        "ai": "AI agent OR LLM OR voice stars:>2000",
        "tech": "developer tool OR architecture OR runtime stars:>2000",
        "finance": "finance OR trading OR economics stars:>500",
        "explainer": "visualization OR explainer OR data stars:>1000",
    }
    q = (query or "").strip() or q_map.get(category, q_map["ai"])
    q += f" pushed:>={_cutoff().date().isoformat()}"
    params = urllib.parse.urlencode({"q": q, "sort": "updated", "order": "desc", "per_page": str(limit * 2)})
    url = f"https://api.github.com/search/repositories?{params}"
    try:
        data = _http_get_json(url, timeout=8)
    except Exception:
        return []
    items = []
    for repo in (data.get("items") or [])[:limit]:
        name = str(repo.get("full_name") or "").strip()
        desc = " ".join(str(repo.get("description") or "").split())[:140]
        if not name:
            continue
        items.append({
            "source": "github",
            "title": f"{name}: {desc}" if desc else name,
            "stars": int(repo.get("stargazers_count") or 0),
            "url": repo.get("html_url") or "",
        })
    return items[:limit]


def fetch_reddit_last30days(category="ai", query="", limit=6):
    """Fetch recent Reddit community posts via public Atom RSS."""
    subs = CATEGORY_SUBREDDITS.get(category, CATEGORY_SUBREDDITS["ai"])
    browser_ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    items = []
    for sub in subs[:2]:
        rss_url = f"https://www.reddit.com/r/{sub}/top.rss?t=month"
        if query:
            rss_url = f"https://www.reddit.com/r/{sub}/search.rss?" + urllib.parse.urlencode(
                {"q": query, "restrict_sr": "on", "sort": "top", "t": "month"}
            )
        try:
            req = urllib.request.Request(rss_url, headers={"User-Agent": browser_ua, "Accept": "application/atom+xml,application/xml"})
            with urllib.request.urlopen(req, timeout=6) as resp:
                xml = resp.read(120_000).decode("utf-8", errors="replace")
            for m in re.finditer(r"<entry>.*?<title>(.*?)</title>", xml, re.S):
                title = html_lib.unescape(" ".join(m.group(1).split()))
                if len(title) >= 14:
                    items.append({"source": f"r/{sub}", "title": title[:150]})
        except Exception:
            continue
    return items[:limit]


def mine_youtube_audience_questions(video_urls, *, max_videos=2, max_comments_per_video=25, limit=8):
    """Mine real recurring viewer questions and frustrations from YouTube comments."""
    if not video_urls:
        return []
    try:
        from youtube_comment_downloader import SORT_BY_POPULAR, YoutubeCommentDownloader
    except Exception:
        return []

    downloader = YoutubeCommentDownloader()
    questions = []
    seen = set()

    for url in list(video_urls)[:max_videos]:
        if not url:
            continue
        try:
            gen = downloader.get_comments_from_url(str(url), sort_by=SORT_BY_POPULAR)
            checked = 0
            for comment in gen:
                checked += 1
                if checked > max_comments_per_video:
                    break
                text = " ".join(str(comment.get("text") or "").split())
                if len(text) < 20 or len(text) > 260:
                    continue
                if not QUESTION_RE.search(text):
                    continue
                norm = text.lower()[:70]
                if norm in seen:
                    continue
                seen.add(norm)
                votes_raw = str(comment.get("votes") or "0").upper().replace(",", "").strip()
                votes = 0
                try:
                    if votes_raw.endswith("K"):
                        votes = int(float(votes_raw[:-1]) * 1000)
                    elif votes_raw.endswith("M"):
                        votes = int(float(votes_raw[:-1]) * 1_000_000)
                    else:
                        votes = int(re.sub(r"[^\d]", "", votes_raw) or 0)
                except ValueError:
                    votes = 0
                questions.append({"question": text[:200], "votes": votes})
        except Exception:
            continue

    questions.sort(key=lambda x: x["votes"], reverse=True)
    return questions[:limit]


def fetch_reference_url(url):
    """Fetch public article, GitHub README, or X post content so the explainer can break it down."""
    raw = str(url or "").strip()
    if not raw:
        return None
    parsed = urllib.parse.urlparse(raw)
    if parsed.scheme not in ("https", "http") or not parsed.netloc:
        raise ValueError("Reference URL must start with https://.")
    if parsed.username or parsed.password:
        raise ValueError("Reference URL must not contain credentials.")

    host = (parsed.hostname or "").lower().strip("[]")
    if host in ("localhost", "localhost.localdomain") or host.endswith(".local"):
        raise ValueError("Only public https:// URLs can be analyzed.")
    try:
        addr = ipaddress.ip_address(host)
        if addr.is_private or addr.is_loopback or addr.is_link_local or addr.is_reserved or addr.is_multicast:
            raise ValueError("Only public https:// URLs can be analyzed.")
    except ValueError as err:
        if "Only public" in str(err):
            raise

    x_match = re.match(r"^/([^/]+)/status/(\d+)", parsed.path)
    if host in ("x.com", "www.x.com", "twitter.com", "www.twitter.com") and x_match:
        handle, status_id = x_match.group(1), x_match.group(2)
        try:
            data = _http_get_json(f"https://api.fxtwitter.com/{handle}/status/{status_id}", timeout=10)
            tweet = data.get("tweet") or {}
            text = str(tweet.get("text") or "").strip()
            author = (tweet.get("author") or {}).get("screen_name") or handle
            if text:
                return {
                    "url": raw,
                    "source": f"X (@{author})",
                    "title": text.splitlines()[0][:110],
                    "excerpt": text[:2600],
                }
        except Exception:
            pass

    try:
        body = _http_get_text(raw, timeout=10)
    except Exception as err:
        raise RuntimeError(f"Could not read reference URL: {err}") from err

    title_match = re.search(r"<title[^>]*>(.*?)</title>", body, re.I | re.S)
    title = html_lib.unescape(" ".join((title_match.group(1) if title_match else "").split()))[:140]
    cleaned = re.sub(r"<(script|style|noscript|svg|nav|footer|header)[^>]*>.*?</\1>", " ", body, flags=re.I | re.S)
    cleaned = re.sub(r"<[^>]+>", " ", cleaned)
    cleaned = html_lib.unescape(" ".join(cleaned.split()))
    return {
        "url": raw,
        "source": host,
        "title": title or host,
        "excerpt": cleaned[:2600],
    }


def gather_last30days_signals(*, category="ai", niche="", query="", youtube_videos=(), include_comments=True,
                              include_last30days_cli=True):
    """Gather fast, multi-source last-30-days community signals in parallel (last30days CLI + HN + GitHub + Reddit + YT comments)."""
    hn_items = []
    gh_items = []
    reddit_items = []
    audience_questions = []
    last30_brief = ""

    yt_urls = [
        v.get("url") or (f"https://www.youtube.com/watch?v={v['id']}" if v.get("id") else "")
        for v in (youtube_videos or [])
        if isinstance(v, dict)
    ]
    yt_urls = [u for u in yt_urls if u][:2]
    cli_query = (query or "").strip() or (niche or "").strip() or CATEGORY_HN_QUERIES.get(category, "AI")

    with ThreadPoolExecutor(max_workers=5) as pool:
        f_hn = pool.submit(fetch_hn_last30days, category, query, 5)
        f_gh = pool.submit(fetch_github_trending, category, query, 4)
        f_rd = pool.submit(fetch_reddit_last30days, category, query, 4)
        f_yt = pool.submit(mine_youtube_audience_questions, yt_urls) if (include_comments and yt_urls) else None
        f_l30 = pool.submit(run_last30days_cli, cli_query, timeout=20) if include_last30days_cli else None

        for fut, target in ((f_hn, "hn"), (f_gh, "gh"), (f_rd, "rd")):
            try:
                val = fut.result(timeout=10)
            except Exception:
                val = []
            if target == "hn":
                hn_items = val
            elif target == "gh":
                gh_items = val
            else:
                reddit_items = val
        if f_yt is not None:
            try:
                audience_questions = f_yt.result(timeout=12)
            except Exception:
                audience_questions = []
        if f_l30 is not None:
            try:
                last30_brief = f_l30.result(timeout=22)
            except Exception:
                last30_brief = ""

    sources_used = []
    if last30_brief:
        sources_used.append("Last30Days CLI")
    if hn_items:
        sources_used.append("Hacker News")
    if gh_items:
        sources_used.append("GitHub Trending")
    if reddit_items:
        sources_used.append("Reddit (30d)")
    if youtube_videos:
        sources_used.append("YouTube Outliers")
    if audience_questions:
        sources_used.append("YouTube Comments")

    return {
        "sourcesUsed": sources_used,
        "last30daysBrief": last30_brief,
        "hackerNews": hn_items,
        "github": gh_items,
        "reddit": reddit_items,
        "audienceQuestions": audience_questions,
    }


def gather_topic_dossier(topic, *, category="ai", source_url=""):
    """Build a compact grounded research dossier for a specific topic so offline script CLIs never hallucinate."""
    clean_topic = " ".join(str(topic or "").split())[:140]
    facts = []
    sources = []

    if source_url and str(source_url).strip():
        try:
            ref = fetch_reference_url(source_url)
            if ref and ref.get("excerpt"):
                facts.append(f"[{ref['source']}] {ref['title']}: {ref['excerpt'][:1100]}")
                sources.append(ref["url"])
        except Exception:
            pass

    if clean_topic:
        # Extract 2-4 sharpest keywords for targeted HN + GitHub lookup
        stop = {"how", "why", "what", "when", "does", "the", "and", "for", "with", "that", "this", "from", "into", "your", "are", "you"}
        tokens = [w for w in re.findall(r"[A-Za-z0-9.+-]{3,}", clean_topic) if w.lower() not in stop]
        q = " ".join(tokens[:4]) or clean_topic[:60]

        with ThreadPoolExecutor(max_workers=3) as pool:
            f_hn = pool.submit(fetch_hn_last30days, category, q, 4)
            f_gh = pool.submit(fetch_github_trending, category, q, 3)
            f_l30 = pool.submit(run_last30days_cli, q, timeout=16)
            try:
                for item in f_hn.result(timeout=8):
                    facts.append(f"HN ({item['points']} pts, {item['comments']} comments): {item['title']}")
                    if item.get("url"):
                        sources.append(item["url"])
            except Exception:
                pass
            try:
                for item in f_gh.result(timeout=8):
                    facts.append(f"GitHub ({item['stars']:,}★): {item['title']}")
                    if item.get("url"):
                        sources.append(item["url"])
            except Exception:
                pass
            try:
                brief = f_l30.result(timeout=18)
                if brief:
                    facts.append(f"Last30Days brief:\n{brief[:1400]}")
            except Exception:
                pass

    return {
        "topic": clean_topic,
        "facts": facts[:10],
        "sources": list(dict.fromkeys(sources))[:8],
    }
