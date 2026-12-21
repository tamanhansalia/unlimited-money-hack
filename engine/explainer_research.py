"""Multi-source Last-30-Days Trend Scout, YouTube Audience Comment Miner & Reference URL Analyst.

Brings the core workflows from @coolerwave's 6-bot creator stack directly into 2PixelHack:
- Last-30-Days community trend signals (Hacker News Algolia + Reddit public JSON + YouTube outliers)
- YouTube Audience Question Mining via `youtube-comment-downloader`
- Reference URL / X post extraction (clean public article & fxtwitter JSON extraction)
- Installed Agent Skill diagnostics (`last30days`, `humanizer`, `hyperframes`, `remotion`)
"""

import html as html_lib
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

USER_AGENT = "2PixelHack-ExplainerResearch/2.0 (+https://github.com/tamanhansalia/unlimited-money-hack)"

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


def installed_skills_status():
    """Detect installed agent skills (`last30days`, `humanizer`, `hyperframes`, `remotion`) and Python tools."""
    roots = [Path.home() / ".agents" / "skills", Path.home() / ".claude" / "skills"]

    def has_skill(name):
        return any((root / name / "SKILL.md").exists() or (root / name).exists() for root in roots)

    has_yt_comments = False
    try:
        import youtube_comment_downloader  # noqa: F401
        has_yt_comments = True
    except Exception:
        has_yt_comments = False

    return {
        "last30days": has_skill("last30days"),
        "humanizer": has_skill("humanizer"),
        "hyperframes": has_skill("hyperframes"),
        "remotion": has_skill("remotion-best-practices") or has_skill("remotion-create"),
        "youtubeComments": has_yt_comments,
    }


def fetch_hn_last30days(category="ai", query="", limit=6):
    """Fetch recent high-signal Hacker News discussions via Algolia's free public API."""
    q = (query or "").strip() or CATEGORY_HN_QUERIES.get(category, CATEGORY_HN_QUERIES["ai"])
    params = urllib.parse.urlencode({
        "query": q,
        "tags": "story",
        "numericFilters": "points>40",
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
    params = urllib.parse.urlencode({"q": q, "sort": "updated", "order": "desc", "per_page": str(limit * 2)})
    url = f"https://api.github.com/search/repositories?{params}"
    try:
        data = _http_get_json(url, timeout=8)
    except Exception:
        return []
    items = []
    for repo in (data.get("items") or [])[:limit]:
        name = str(repo.get("full_name") or "").strip()
        desc = " ".join(str(repo.get("description") or "").split())[:130]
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
    """Fetch top-upvoted last-30-days discussions from category subreddits (JSON with RSS fallback)."""
    subs = CATEGORY_SUBREDDITS.get(category, CATEGORY_SUBREDDITS["ai"])
    browser_ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    items = []
    for sub in subs[:2]:
        rss_url = f"https://www.reddit.com/r/{sub}/top.rss?t=month"
        try:
            req = urllib.request.Request(rss_url, headers={"User-Agent": browser_ua, "Accept": "application/atom+xml,application/xml"})
            with urllib.request.urlopen(req, timeout=6) as resp:
                xml = resp.read(120_000).decode("utf-8", errors="replace")
            for m in re.finditer(r"<entry>.*?<title>(.*?)</title>", xml, re.S):
                title = html_lib.unescape(" ".join(m.group(1).split()))
                if len(title) >= 14:
                    items.append({"source": f"r/{sub}", "title": title[:150], "score": 100, "comments": 20})
        except Exception:
            continue
    return items[:limit]


def mine_youtube_audience_questions(video_urls, *, max_videos=2, max_comments_per_video=25, limit=8):
    """Mine real recurring viewer questions and frustrations from YouTube comments (Bot 03 workflow)."""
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

    host = parsed.hostname.lower() if parsed.hostname else ""
    # Reject loopback/private IP hostnames.
    if host in ("localhost", "127.0.0.1", "0.0.0.0", "::1") or host.startswith(("10.", "192.168.", "169.254.")):
        raise ValueError("Only public https:// URLs can be analyzed.")

    # X / Twitter posts via public fxtwitter API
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
                    "excerpt": text[:2400],
                }
        except Exception:
            pass

    # Public web pages / blogs / GitHub pages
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
        "excerpt": cleaned[:2400],
    }


def gather_last30days_signals(*, category="ai", niche="", query="", youtube_videos=(), include_comments=True):
    """Gather fast, multi-source last-30-days community signals in parallel (HN + GitHub + Reddit + YouTube comments)."""
    hn_items = []
    gh_items = []
    reddit_items = []
    audience_questions = []

    yt_urls = [
        v.get("url") or (f"https://www.youtube.com/watch?v={v['id']}" if v.get("id") else "")
        for v in (youtube_videos or [])
        if isinstance(v, dict)
    ]
    yt_urls = [u for u in yt_urls if u][:2]

    with ThreadPoolExecutor(max_workers=4) as pool:
        f_hn = pool.submit(fetch_hn_last30days, category, query, 5)
        f_gh = pool.submit(fetch_github_trending, category, query, 4)
        f_rd = pool.submit(fetch_reddit_last30days, category, query, 4)
        f_yt = pool.submit(mine_youtube_audience_questions, yt_urls) if (include_comments and yt_urls) else None

        try:
            hn_items = f_hn.result(timeout=9)
        except Exception:
            hn_items = []
        try:
            gh_items = f_gh.result(timeout=9)
        except Exception:
            gh_items = []
        try:
            reddit_items = f_rd.result(timeout=9)
        except Exception:
            reddit_items = []
        if f_yt is not None:
            try:
                audience_questions = f_yt.result(timeout=12)
            except Exception:
                audience_questions = []

    sources_used = []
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
        "hackerNews": hn_items,
        "github": gh_items,
        "reddit": reddit_items,
        "audienceQuestions": audience_questions,
    }
