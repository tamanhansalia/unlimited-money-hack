"""Find and rank source videos for Autopilot.

Ranking follows the yt-viral skill (MIT, https://github.com/jakeschincariol/youtube-agent-skill): raw view
counts rank channel size, not ideas, so every video is scored as a multiple of its own channel's median views.
A median needs at least four videos with view counts; a channel with fewer is reported, not ranked on noise.
Only outliers are returned: videos at MIN_MULTIPLE or more of their channel's median, swipe.py's default line.
Each video's title is classified against the 21 hook formulas, and the formula most outliers share is returned
as `pattern`. It is a judgement about the wording, never a claim about why a video worked.

Public listings only. Nothing here signs in or uses the viewer's account.
"""

import base64
import re
import statistics
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from itertools import zip_longest
from urllib.parse import unquote, urlencode, urlparse

from skills import classify, shared_formula

VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")
HANDLE = re.compile(r"@[\w.\-]{3,100}")
CHANNEL_ID = re.compile(r"UC[\w-]{22}")
YOUTUBE_HOSTS = ("youtube.com", "www.youtube.com", "m.youtube.com")
MIN_MEDIAN_VIDEOS = 4
MIN_MULTIPLE = 1.5
# Ranking treats any channel median below this as this value, so a tiny channel's one lucky upload
# (e.g. 50K views over a 103-view median = 492x) cannot outrank proven comedians' breakouts.
MIN_RANK_MEDIAN = 10_000
MAX_RESULTS = 20
PATTERN_SAMPLE = 10  # yt-viral reads the top outliers as a set before naming what they share.
MAX_SEARCH_CHANNELS = 16
MAX_SEARCH_VIDEOS = 36
MAX_SEARCH_HITS_PER_CHANNEL = 2
WORKERS = 6
BLOCKED_AVAILABILITY = {"subscriber_only", "premium_only", "needs_auth", "private"}
BLOCKED_LIVE = {"is_live", "is_upcoming", "post_live"}
CC_BY_LICENSE = "https://creativecommons.org/licenses/by/3.0/"
MIN_UNLISTED_CC_VIEWS = 500
OTT_BRANDS = (
    r"netflix(?:\s+india)?"
    r"|amazon\s+prime(?:\s+video)?|prime\s+video(?:\s+india)?"
    r"|amazon\s+minitv|minitv"
    r"|disney\+?\s*hotstar|jiohotstar|hotstar|jiocinema|jiotv"
    r"|sonyliv|sony\s+liv|zee5|mx\s*player|voot|altbalaji|lionsgate\s+play"
    r"|apple\s+tv\+?|hbo(?:\s+max)?|comedy\s+central|paramount\+?|hulu|peacock|showtime"
    r"|eros\s+now|hoichoi|sun\s+nxt|discovery\+?|mubi"
)
STUDIO_NETWORKS = (
    r"the\s+great\s+indian\s+kapil\s+show|kapil\s+sharma\s+show|comedy\s+nights\s+with\s+kapil"
    r"|comedy\s+circus|laughter\s+chefs|comicstaan"
    r"|star\s+plus|star\s+bharat|colors\s+tv|colors\s+cineplex|set\s+india|sony\s+tv|sony\s+sab|sab\s+tv|zee\s+tv|dangal\s+tv|viacom18"
    r"|t-series|yrf|yash\s+raj|dharma\s+productions?|sony\s+music|zee\s+music|saregama"
    r"|tips\s+music|universal\s+music|warner\s+music|shemaroo|red\s+chillies"
    r"|balaji\s+telefilms|excel\s+entertainment|maddock\s+films"
    r"|official\s+trailer|official\s+teaser|full\s+movie|behind\s+the\s+scenes?|making\s+of"
)
OTT_PROMO = (
    r"(?:only|streaming(?:\s+now)?|now\s+streaming|exclusively"
    r"|watch(?:\s+the)?(?:\s+full)?(?:\s+(?:special|show|series|movie|episode))?|available|out\s+now)"
    rf"\s+on\s+(?:{OTT_BRANDS}|prime|amazon)"
)
OTT_STUDIO_RE = re.compile(rf"\b(?:{OTT_PROMO}|{OTT_BRANDS}|{STUDIO_NETWORKS})\b", re.I)
OTT_DESCRIPTION_RE = re.compile(
    rf"(?:\b(?:{OTT_PROMO})\b"
    r"|\b(?:netflix\.com|primevideo\.com|hotstar\.com|jiocinema\.com|sonyliv\.com|zee5\.com"
    r"|tv\.apple\.com|mxplayer\.in|voot\.com|lionsgateplay\.com)\b"
    rf"|(?:©|copyright)\s*(?:\d{{4}}\s*)?(?:{OTT_BRANDS}|{STUDIO_NETWORKS})\b)",
    re.I,
)
REACTION_RE = re.compile(r"\breact[a-z]*\b", re.I)
CREDIT_BY_RE = re.compile(
    r"(?:\b(?:by|ft\.?|feat\.?)\s+@?([A-Za-z][A-Za-z0-9_.'-]*(?:\s+[A-Za-z][A-Za-z0-9_.'-]*){0,2}))"
    r"|(?:^|[\s|:\-])([A-Za-z][A-Za-z0-9_.-]*(?:\s+[A-Za-z][A-Za-z0-9_.-]*)?)'s\b",
    re.I,
)
CREDIT_IGNORE = frozenset({
    "stand", "standup", "comedy", "comedian", "crowd", "crowdwork", "work", "hindi", "hinglish",
    "indian", "india", "official", "live", "special", "clean", "best", "part", "full", "funny",
    "viral", "shorts", "short", "clip", "clips", "video", "videos", "latest", "new", "top",
    "the", "and", "for", "with", "from", "episode", "ep", "reaction", "channel", "youtube",
    "hub", "station", "zone", "adda", "junction", "world", "factory", "jokes", "laughs", "laugh",
    "masti", "tadka", "entertainment", "nonstop", "compilation", "bestof", "unlimited", "daily",
    "point", "network", "media", "presents", "extra", "tv", "club",
})

BASE_OPTIONS = {
    "quiet": True, "noprogress": True, "skip_download": True, "noplaylist": True,
    "socket_timeout": 10, "extractor_retries": 1, "js_runtimes": {"deno": {}, "node": {}},
}
LISTING_OPTIONS = {
    **BASE_OPTIONS, "noplaylist": False, "extract_flat": "in_playlist",
    # Channel pages only show relative dates; this turns them into approximate timestamps.
    "extractor_args": {"youtubetab": {"approximate_date": [""]}},
}


def channel_page(value):
    """Normalise @handle, a channel link, /channel/UC…, /c/… or /user/… to the channel's base URL."""
    raw = str(value or "").strip()
    if HANDLE.fullmatch(raw):
        return f"https://www.youtube.com/{raw}"
    url = urlparse(raw if "://" in raw else "https://" + raw)
    parts = [unquote(part) for part in url.path.split("/") if part]
    if url.scheme in ("http", "https") and (url.hostname or "").lower() in YOUTUBE_HOSTS and parts:
        if HANDLE.fullmatch(parts[0]):
            return f"https://www.youtube.com/{parts[0]}"
        if len(parts) > 1 and parts[0] == "channel" and CHANNEL_ID.fullmatch(parts[1]):
            return f"https://www.youtube.com/channel/{parts[1]}"
        if len(parts) > 1 and parts[0] in ("c", "user") and re.fullmatch(r"[\w.\-]{1,100}", parts[1]):
            return f"https://www.youtube.com/{parts[0]}/{parts[1]}"
    raise ValueError(f"{raw[:80] or 'An empty line'} is not a YouTube channel. Use @handle or a channel link.")


def short_error(error):
    text = str(error).replace("\n", " ")
    text = re.sub(r"^(?:ERROR:\s*)?(?:\[[^\]]+\]\s*)?(?:[\w@.-]+:\s*)?", "", text).strip()
    return (text[:157] + "…") if len(text) > 160 else text or "YouTube did not answer."


def extract(url, options):
    from yt_dlp import YoutubeDL

    with YoutubeDL(options) as downloader:
        return downloader.extract_info(url, download=False, process="extract_flat" in options)


def count(value):
    return value if type(value) in (int, float) and value > 0 else None


def median_views(videos):
    views = [video["views"] for video in videos if video["views"]]
    return statistics.median(views) if len(views) >= MIN_MEDIAN_VIDEOS else None


def channel_uploads(page, recent, tab="videos"):
    info = extract(f"{page}/{tab}", {**LISTING_OPTIONS, "playlistend": recent})
    videos = [{
        "id": entry["id"], "title": entry.get("title") or "", "views": count(entry.get("view_count")),
        "duration": count(entry.get("duration")), "timestamp": count(entry.get("timestamp")),
        "live": entry.get("live_status"), "availability": entry.get("availability"),
    } for entry in info.get("entries") or [] if entry and VIDEO_ID.fullmatch(str(entry.get("id", "")))]
    return {
        "name": info.get("channel") or info.get("uploader") or info.get("title") or page,
        "channelId": info.get("channel_id"),
        "url": page, "followers": count(info.get("channel_follower_count")), "videos": videos,
        "median": median_views(videos),
    }


def youtube_search_sp(max_age_days=None, sort_by_views=False, creative_commons=False):
    """Build YouTube's protobuf `sp` search filter (videos only, optional upload window, view sort, CC)."""
    sub = bytearray()
    if max_age_days is not None:
        if max_age_days <= 1:
            sub += bytes([0x08, 2])      # Today
        elif max_age_days <= 7:
            sub += bytes([0x08, 3])      # This week
        elif max_age_days <= 31:
            sub += bytes([0x08, 4])      # This month
        elif max_age_days <= 366:
            sub += bytes([0x08, 5])      # This year
    sub += bytes([0x10, 1])              # Type: Video
    if creative_commons:
        sub += bytes([0x30, 1])          # Feature: Creative Commons
    msg = bytearray()
    if sort_by_views:
        msg += bytes([0x08, 3])          # Sort by view count
    if sub:
        msg += bytes([0x12, len(sub)]) + sub
    return base64.b64encode(bytes(msg)).decode("ascii")


def trending_age_days(max_age_days):
    """Cap high-view trending passes at This month for 8–90 day windows so recent breakouts beat older hits."""
    if max_age_days is not None and 8 <= max_age_days <= 90:
        return 30
    return max_age_days


def flat_channel_page(entry):
    channel_id = entry.get("channel_id") or ""
    raw = (f"https://www.youtube.com/channel/{channel_id}" if CHANNEL_ID.fullmatch(channel_id)
           else entry.get("channel_url") or entry.get("uploader_url") or "")
    if not raw:
        return ""
    try:
        return channel_page(raw)
    except ValueError:
        return ""


def has_search_details(entry, settings):
    if settings["creativeCommons"]:
        return False
    if not (entry.get("title") and entry.get("views") and entry.get("duration") and entry.get("channelPage")):
        return False
    if settings["maxAgeDays"] and not entry.get("timestamp"):
        return False
    return True


GENERIC_QUERY_WORDS = frozenset({
    "hindi", "english", "indian", "india", "full", "best", "latest",
    "viral", "trending", "video", "videos", "shorts", "new", "top",
})


def query_matches_title(query, title, channel=""):
    """Ensure search results match the search topic instead of a stray single word or language hit."""
    haystack = re.sub(r"[\s_-]+", "", f"{title} {channel}".casefold())
    if not haystack:
        return True
    words = [w for w in re.findall(r"[^\W_]+", query.casefold()) if len(w) >= 4]
    if not words:
        return True
    terms = [w for w in words if w not in GENERIC_QUERY_WORDS] or words
    needed = 2 if len(terms) >= 2 else 1
    return sum(1 for term in terms if term in haystack) >= needed


def is_protected_source(title, channel="", query="", description="", tags=None):
    """Skip OTT originals, broadcast clips, and studio/label uploads that trigger YouTube Content ID blocks.

    Checks title, channel/creator, and description promos/URLs/copyright lines. Ignores generic SEO tags
    because independent stand-up comics frequently tag keywords like "comedy central" or "comicstaan".
    Returns the matched OTT/studio indicator (truthy) or empty string (falsy).
    """
    primary = f"{title or ''} {channel or ''}"
    match = OTT_STUDIO_RE.search(primary)
    if match:
        if query and match.group(0).casefold() in query.casefold():
            return ""
        return match.group(0).strip()
    desc_match = OTT_DESCRIPTION_RE.search(description or "")
    if desc_match:
        if query and desc_match.group(0).casefold() in query.casefold():
            return ""
        return desc_match.group(0).strip()
    return ""


def is_reaction_video(title, query="", channel=""):
    text = f"{title or ''} {channel or ''}".strip()
    if not text or (query and REACTION_RE.search(query)):
        return False
    return bool(REACTION_RE.search(text))


def _name_tokens(value):
    spaced = re.sub(r"([a-z])([A-Z])", r"\1 \2", value or "")
    return {
        token.casefold()
        for token in re.findall(r"[A-Za-z]{3,}", spaced)
        if token.casefold() not in CREDIT_IGNORE
    }


def is_unverified_reupload(video, *, require_min_views=False):
    """Guard open YouTube discovery against third-party aggregator/re-upload channels."""
    if require_min_views and (video.get("views") or 0) < MIN_UNLISTED_CC_VIEWS:
        return True
    title = video.get("title") or ""
    channel_tokens = _name_tokens(video.get("channel") or "")
    if not channel_tokens:
        return True
    # If the uploader's own name appears in the title (e.g. a comic featuring guests), treat it as creator-owned.
    if channel_tokens & _name_tokens(title):
        return False
    for match in CREDIT_BY_RE.finditer(title):
        credited = match.group(1) or match.group(2) or ""
        credited_tokens = _name_tokens(credited)
        if credited_tokens and not (credited_tokens & channel_tokens):
            return True
    parts = [part.strip() for part in re.split(r"[|•·]", title) if part.strip()]
    if len(parts) >= 2:
        for part in parts[1:]:
            if re.fullmatch(r"[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2}", part):
                part_tokens = _name_tokens(part)
                if len(part_tokens) >= 2 and not (part_tokens & channel_tokens):
                    return True
    return False


def is_unverified_cc_reupload(video):
    """Guard open Creative Commons search against third-party re-uploaders laundering copyrighted sets."""
    return is_unverified_reupload(video, require_min_views=True)


def spread_by_channel(videos):
    """Interleave creators' best picks first so one creator cannot take every top slot in open discovery."""
    buckets = {}
    for video in videos:
        key = (video.get("channel") or "").strip().casefold() or video["id"]
        buckets.setdefault(key, []).append(video)
    return [video for row in zip_longest(*buckets.values()) for video in row if video is not None]


def search_results(query, limit, creative_commons=False, max_age_days=None, sort_by_views=False):
    sp = youtube_search_sp(max_age_days=max_age_days, sort_by_views=sort_by_views, creative_commons=creative_commons)
    url = "https://www.youtube.com/results?" + urlencode({"search_query": query, "sp": sp})
    info = extract(url, {**LISTING_OPTIONS, "playlistend": limit})
    return [{
        "id": entry["id"], "title": entry.get("title") or "", "views": count(entry.get("view_count")),
        "duration": count(entry.get("duration")), "timestamp": count(entry.get("timestamp")),
        "live": entry.get("live_status"), "availability": entry.get("availability"),
        "channel": entry.get("channel") or entry.get("uploader") or "",
        "channelPage": flat_channel_page(entry), "license": "",
    } for entry in info.get("entries") or [] if entry and VIDEO_ID.fullmatch(str(entry.get("id", "")))]


def seo_search_examples(source_id, title, creator):
    """Get competing titles for the public source's premise. Search results give wording, not demand."""
    from yt_dlp.utils import DownloadError

    premise = " ".join(title.split("|", 1)[0].split())
    if not VIDEO_ID.fullmatch(source_id or "") or not premise:
        return []
    query = premise if creator.casefold() in premise.casefold() else f"{premise} {creator}"
    limit = 5
    try:
        info = extract(f"ytsearch{limit}:{query[:120]}", {**LISTING_OPTIONS, "playlistend": limit,
                       "socket_timeout": 5, "retries": 0, "extractor_retries": 0, "no_warnings": True})
    except (DownloadError, OSError):
        return []
    titles = [" ".join(entry["title"].split())[:120] for entry in (info or {}).get("entries") or []
              if entry and VIDEO_ID.fullmatch(str(entry.get("id", ""))) and entry["id"] != source_id
              and isinstance(entry.get("title"), str) and entry["title"].strip()]
    return list(dict.fromkeys(titles))[:limit]


def reuse_license(info):
    label = str(info.get("license") or "").strip().casefold()
    if label in {"creative commons attribution license", "creative commons attribution license (reuse allowed)"}:
        return CC_BY_LICENSE
    return ""


def video_details(video_id):
    info = extract(f"https://www.youtube.com/watch?v={video_id}", BASE_OPTIONS)
    uploaded = info.get("upload_date") or ""
    timestamp = count(info.get("timestamp"))
    if not timestamp and re.fullmatch(r"\d{8}", uploaded):
        timestamp = datetime.strptime(uploaded, "%Y%m%d").replace(tzinfo=timezone.utc).timestamp()
    channel_id = info.get("channel_id") or ""
    channel = (f"https://www.youtube.com/channel/{channel_id}" if CHANNEL_ID.fullmatch(channel_id)
               else info.get("channel_url") or "")
    return {
        "id": video_id, "title": info.get("title") or "", "views": count(info.get("view_count")),
        "duration": count(info.get("duration")), "timestamp": timestamp, "live": info.get("live_status"),
        "availability": info.get("availability"), "channel": info.get("channel") or info.get("uploader") or "",
        "channelPage": channel_page(channel) if channel else "",
        "license": reuse_license(info),
        "description": (info.get("description") or "")[:4000],
        "tags": [tag for tag in (info.get("tags") or []) if isinstance(tag, str)][:40],
    }


def integer(options, key, default, low, high):
    value = options.get(key, default)
    if value is None and default is None:
        return None
    if type(value) is not int or not low <= value <= high:
        raise ValueError(f"{key} must be a whole number from {low} to {high}.")
    return value


def checked_options(options):
    if not isinstance(options, dict):
        raise ValueError("Invalid video search settings.")
    channels = options.get("channels", [])
    keywords = options.get("keywords", [])
    exclude = options.get("exclude", [])
    excluded_titles = options.get("excludeTitles", [])
    recent_channels = options.get("recentChannels", [])
    if not isinstance(channels, list) or len(channels) > 20:
        raise ValueError("List up to 20 channels.")
    if (not isinstance(keywords, list) or len(keywords) > 10
            or any(not isinstance(word, str) or not 1 <= len(word.strip()) <= 80 for word in keywords)):
        raise ValueError("List up to 10 searches of 1 to 80 characters.")
    if not isinstance(exclude, list) or len(exclude) > 20000 or any(
            not isinstance(item, str) or not VIDEO_ID.fullmatch(item) for item in exclude):
        raise ValueError("Invalid list of processed videos.")
    if not isinstance(excluded_titles, list) or len(excluded_titles) > 80 or any(
            not isinstance(title, str) or len(title) > 120 for title in excluded_titles):
        raise ValueError("Invalid list of processed video titles.")
    if not isinstance(recent_channels, list) or len(recent_channels) > 20 or any(
            not isinstance(name, str) or len(name) > 120 for name in recent_channels):
        raise ValueError("Invalid list of recent channels.")
    pages = list(dict.fromkeys(channel_page(channel) for channel in channels))
    searches = list(dict.fromkeys(" ".join(word.split()) for word in keywords))
    if not pages and not searches:
        raise ValueError("Add at least one channel or search.")
    settings = {
        "recent": integer(options, "recent", 30, 5, 60),
        "searchLimit": integer(options, "searchLimit", 12, 3, 25),
        "minDuration": integer(options, "minDuration", 180, 0, 36000),
        "maxDuration": integer(options, "maxDuration", 14400, 60, 43200),
        "maxAgeDays": integer(options, "maxAgeDays", None, 1, 3650),
    }
    if settings["minDuration"] >= settings["maxDuration"]:
        raise ValueError("The minimum video length must be shorter than the maximum.")
    settings["ranking"] = options.get("ranking", "outliers")
    settings["excludeTitles"] = {key for title in excluded_titles if (key := title_key(title))}
    settings["recentChannels"] = {name.strip().casefold() for name in recent_channels if name.strip()}
    settings["creativeCommons"] = options.get("creativeCommons") is True
    settings["listedChannelsOnly"] = options.get("listedChannelsOnly") is True
    if settings["listedChannelsOnly"] and not pages:
        raise ValueError("Add a channel to limit where Autopilot searches.")
    if settings["ranking"] not in ("outliers", "eligible"):
        raise ValueError("Choose how to rank the videos.")
    return pages, searches, set(exclude), settings


def eligible(video, settings, exclude, now):
    if video["id"] in exclude or not video["views"] or not video["duration"]:
        return False
    if video.get("live") in BLOCKED_LIVE or video.get("availability") in BLOCKED_AVAILABILITY:
        return False
    if not settings["minDuration"] <= video["duration"] <= settings["maxDuration"]:
        return False
    return is_recent(video, settings, now)


def is_recent(video, settings, now):
    age = settings["maxAgeDays"]
    return not (age and video.get("timestamp") and now - video["timestamp"] > age * 86400)


def candidate(video, channel, source, query=""):
    median = channel["median"] if channel else None
    published = video.get("timestamp")
    return {
        "id": video["id"], "url": f"https://www.youtube.com/watch?v={video['id']}", "title": video["title"],
        "channel": (channel or {}).get("name") or video.get("channel") or "", "views": int(video["views"]),
        "median": int(median) if median else None,
        "multiple": round(video["views"] / median, 2) if median else None,
        "duration": int(video["duration"]), "source": source, "query": query,
        "license": video.get("license", ""), "formula": classify(video["title"]),
        "publishedAt": datetime.fromtimestamp(published, timezone.utc).isoformat() if published else None,
    }


def summary(channel):
    return {"name": channel["name"], "url": channel["url"], "followers": channel["followers"],
            "scanned": len(channel["videos"]),
            "median": int(channel["median"]) if channel["median"] else None}


def ranked_multiple(item):
    """Views over the channel median, with the median floored at MIN_RANK_MEDIAN for ranking only."""
    median = item.get("median")
    if not item.get("multiple") or not median:
        return item.get("multiple") or 0
    return item["views"] / max(median, MIN_RANK_MEDIAN)


def rank_key(item):
    multiple = ranked_multiple(item)
    return multiple, item["views"] if multiple else 0, item["publishedAt"] or ""


def open_rank_key(item, recent_channels=()):
    """In open discovery, rotate recently clipped creators behind fresh unclipped creators."""
    channel_key = (item.get("channel") or "").strip().casefold()
    fresh_creator = 0 if (channel_key and channel_key in recent_channels) else 1
    return (fresh_creator, *rank_key(item))


def cc_rank_key(item, now, recent_channels=()):
    """For open Creative Commons discovery, rotate away from recently clipped creators and favor
    proven fresh/breakout rising comedians over unproven tiny uploads or old saturated hits."""
    published = item.get("publishedAt") or ""
    age_days = None
    if published:
        try:
            ts = datetime.fromisoformat(published.replace("Z", "+00:00")).timestamp()
            age_days = max(0.0, (now - ts) / 86400.0)
        except ValueError:
            age_days = None
    views = item.get("views") or 0
    multiple = item.get("multiple") or 0
    channel_key = (item.get("channel") or "").strip().casefold()
    fresh_creator = 0 if (channel_key and channel_key in recent_channels) else 1
    is_fresh = age_days is not None and age_days <= 365
    is_proven = views >= 10_000 or multiple >= 2.0
    if is_fresh and is_proven and views < 500_000:
        tier = 3  # Fresh proven rising / breakout upload (10K-500K or >=2x median)
    elif multiple >= 2.0 or (is_fresh and views >= 500_000):
        tier = 2  # Strong breakout outlier (any age) or fresh big hit
    elif is_proven:
        tier = 1  # Proven evergreen fallback (>=10K views)
    else:
        tier = 0  # Unproven low-view upload (<10K views and <2x median) - last resort
    return fresh_creator, tier, multiple, published, views


def title_key(title):
    # Long matches with hashtags stripped can be duplicate uploads and distort the niche's title sample.
    tokens = re.findall(r"[^\W_]+", re.sub(r"(?<!\w)#[\w-]+", "", title.casefold()))
    return " ".join(tokens) if len(tokens) >= 5 else ""


def find_videos(options, now=None, progress=lambda message: None):
    pages, searches, exclude, settings = checked_options(options)
    now = time.time() if now is None else now
    warnings = []
    channels = {}
    found = {}
    aliases = {}

    def read_channel(page):
        preferred = "shorts" if settings["maxDuration"] <= 180 else "videos"
        try:
            loaded = channel_uploads(page, settings["recent"], tab=preferred)
            if preferred == "shorts" and not loaded["median"]:
                try:
                    fallback = channel_uploads(page, settings["recent"], tab="videos")
                    if fallback["median"]:
                        return fallback
                except Exception:
                    pass
            return loaded
        except Exception as error:  # yt-dlp raises many types; one bad channel must not stop the run.
            return f"Could not read {page.rsplit('/', 1)[-1]}: {short_error(error)}"

    def read_search(task):
        query, sort_by_views, age_days = task
        try:
            return search_results(query, settings["searchLimit"], settings["creativeCommons"],
                                  max_age_days=age_days, sort_by_views=sort_by_views)
        except Exception as error:
            return f"Search “{query}” failed: {short_error(error)}"

    def read_video(video_id):
        try:
            return video_details(video_id)
        except Exception as error:
            return short_error(error)

    def collect(pool, inputs, reader, label):
        tasks = {pool.submit(reader, value): value for value in inputs}
        if tasks:
            progress(f"{label} · 0 of {len(tasks)}")
        results = {}
        for completed, task in enumerate(as_completed(tasks), 1):
            results[tasks[task]] = task.result()
            progress(f"{label} · {completed} of {len(tasks)}")
        return [results[value] for value in inputs]

    def remember_channel(channel):
        channels[channel["url"]] = channel
        if channel["channelId"]:
            aliases[f"https://www.youtube.com/channel/{channel['channelId']}"] = channel

    protected_skipped = []
    unverified_cc_skipped = 0

    with ThreadPoolExecutor(WORKERS) as pool:
        for channel in collect(pool, pages, read_channel, "Reading channel uploads"):
            if isinstance(channel, str):
                warnings.append(channel)
                continue
            remember_channel(channel)
            for video in channel["videos"]:
                if eligible(video, settings, exclude, now):
                    if is_protected_source(video["title"], channel["name"]):
                        protected_skipped.append(video["title"])
                        continue
                    found.setdefault(video["id"], candidate(video, channel, "channel"))

        listed_pages = {*pages, *channels, *aliases}
        if settings["creativeCommons"]:
            ranked_uploads = spread_by_channel(sorted(found.values(), key=rank_key, reverse=True))[:MAX_SEARCH_VIDEOS]
            licenses = collect(pool, [item["id"] for item in ranked_uploads], read_video, "Checking upload licenses")
            failures = [error for error in licenses if isinstance(error, str)]
            if failures:
                warnings.append(f"Could not verify the license of {len(failures)} uploads. {failures[0]}")
            found = {}
            for item, detail in zip(ranked_uploads, licenses):
                if isinstance(detail, dict) and detail["license"] and eligible(detail, settings, exclude, now):
                    if is_protected_source(detail["title"], detail.get("channel") or item["channel"],
                                           description=detail.get("description", ""), tags=detail.get("tags")):
                        if detail["title"] and detail["title"] not in protected_skipped:
                            protected_skipped.append(detail["title"])
                        continue
                    page = detail["channelPage"]
                    if settings["listedChannelsOnly"] and page not in listed_pages:
                        continue
                    channel = channels.get(page) or aliases.get(page) or {"name": item["channel"], "median": item["median"]}
                    found[item["id"]] = candidate(detail, channel, "channel")

        open_discovery = not settings["listedChannelsOnly"] and not settings["creativeCommons"]
        cc_open_discovery = not settings["listedChannelsOnly"] and settings["creativeCommons"]
        search_tasks = []
        for query in searches:
            search_tasks.append((query, False, settings["maxAgeDays"]))
            if open_discovery:
                search_tasks.append((query, True, trending_age_days(settings["maxAgeDays"])))
            elif cc_open_discovery:
                # Pair broad relevance search with a fresh-year (or view-sorted) CC pass so daily runs stay stocked.
                if settings["maxAgeDays"] is None or settings["maxAgeDays"] > 366:
                    search_tasks.append((query, False, 365))
                else:
                    search_tasks.append((query, True, settings["maxAgeDays"]))
        results = collect(pool, search_tasks, read_search, "Searching YouTube")
        groups = []
        for (query, sort_by_views, _age_days), result in zip(search_tasks, results):
            if isinstance(result, str):
                warnings.append(result)
            else:
                filtered = []
                for hit in result:
                    title = hit.get("title") or ""
                    channel_name = hit.get("channel") or ""
                    if is_protected_source(title, channel_name, query):
                        if title and title not in protected_skipped:
                            protected_skipped.append(title)
                        continue
                    if is_reaction_video(title, query, channel_name):
                        continue
                    if (sort_by_views or settings["creativeCommons"]) and not settings["listedChannelsOnly"] and title:
                        if not query_matches_title(query, title, channel_name):
                            continue
                    filtered.append(hit)
                groups.append([(query, hit) for hit in filtered])
        hits = {}
        hit_entries = {}
        hits_per_channel = {}
        for row in zip_longest(*groups):
            for query, result in filter(None, row):
                duration = result["duration"]
                if (result["id"] not in exclude and result["id"] not in found and result["id"] not in hits
                        and result.get("live") not in BLOCKED_LIVE and result.get("availability") not in BLOCKED_AVAILABILITY
                        and (not duration or settings["minDuration"] <= duration <= settings["maxDuration"])
                        and is_recent(result, settings, now)):
                    page = result.get("channelPage") or ""
                    if open_discovery and page and hits_per_channel.get(page, 0) >= MAX_SEARCH_HITS_PER_CHANNEL:
                        continue
                    hits[result["id"]] = query
                    hit_entries[result["id"]] = result
                    if page:
                        hits_per_channel[page] = hits_per_channel.get(page, 0) + 1
        if len(hits) > MAX_SEARCH_VIDEOS:
            warnings.append(f"Checked the top {MAX_SEARCH_VIDEOS} of {len(hits)} search matches. Use fewer or more specific searches for deeper coverage.")

        selected_ids = list(hits)[:MAX_SEARCH_VIDEOS]
        need_lookup = [vid for vid in selected_ids if not has_search_details(hit_entries[vid], settings)]
        lookups = collect(pool, need_lookup, read_video, "Checking matching videos") if need_lookup else []
        looked_up = dict(zip(need_lookup, lookups))
        details = []
        failed = []
        for vid in selected_ids:
            entry = looked_up[vid] if vid in looked_up else hit_entries[vid]
            if isinstance(entry, dict):
                details.append(entry)
            else:
                failed.append(entry)
        if failed:
            warnings.append(f"Could not read {len(failed)} search matches. {failed[0]}")
        eligible_details = []
        for video in details:
            if not eligible(video, settings, exclude, now):
                continue
            query = hits.get(video["id"], "")
            if is_protected_source(video["title"], video.get("channel", ""), query,
                                   description=video.get("description", ""), tags=video.get("tags")):
                if video["title"] and video["title"] not in protected_skipped:
                    protected_skipped.append(video["title"])
                continue
            if is_reaction_video(video["title"], query, video.get("channel", "")):
                continue
            if settings["creativeCommons"] and not video["license"]:
                continue
            if settings["listedChannelsOnly"]:
                if video["channelPage"] not in listed_pages:
                    continue
            elif video["channelPage"] not in listed_pages and is_unverified_reupload(
                video, require_min_views=settings["creativeCommons"]
            ):
                unverified_cc_skipped += 1
                continue
            eligible_details.append(video)
        details = eligible_details
        wanted = list(dict.fromkeys(video["channelPage"] for video in details
                                    if video["channelPage"] and video["channelPage"] not in channels
                                    and video["channelPage"] not in aliases))
        for channel in collect(pool, wanted[:MAX_SEARCH_CHANNELS], read_channel, "Comparing channel views"):
            if isinstance(channel, str):
                warnings.append(channel)
            else:
                remember_channel(channel)
    for video in details:
        page = video["channelPage"]
        found.setdefault(video["id"], candidate(video, channels.get(page) or aliases.get(page), "search", hits[video["id"]]))

    if not channels and not found and warnings and (not groups or (lookups and len(failed) == len(lookups))):
        raise RuntimeError(warnings[0])
    if protected_skipped:
        sample = protected_skipped[0][:64]
        noun = "upload" if len(protected_skipped) == 1 else "uploads"
        warnings.append(f"Skipped {len(protected_skipped)} streaming/studio-claimed {noun} to avoid Content ID blocks (e.g. “{sample}”).")
    if unverified_cc_skipped:
        noun = "re-upload" if unverified_cc_skipped == 1 else "re-uploads"
        qualifier = "Creative Commons " if settings["creativeCommons"] else ""
        warnings.append(f"Skipped {unverified_cc_skipped} unverified third-party {qualifier}{noun}.")
    # A video without a median can be used in eligible mode, in upload order after ranked videos.
    seen = set(settings["excludeTitles"])
    distinct = []
    recent_ch = settings["recentChannels"]
    if settings["creativeCommons"] and not settings["listedChannelsOnly"]:
        sort_fn = lambda item: cc_rank_key(item, now, recent_ch)
    elif not settings["listedChannelsOnly"] and recent_ch:
        sort_fn = lambda item: open_rank_key(item, recent_ch)
    else:
        sort_fn = rank_key
    for video in sorted(found.values(), key=sort_fn, reverse=True):
        identity = title_key(video["title"])
        if identity and identity in seen:
            continue
        if identity:
            seen.add(identity)
        distinct.append(video)
    ranked = distinct if settings["ranking"] == "eligible" else [
        video for video in distinct if (video["multiple"] or 0) >= MIN_MULTIPLE]
    if not settings["listedChannelsOnly"]:
        ranked = spread_by_channel(ranked)
    outliers = [video["title"] for video in ranked if (video["multiple"] or 0) >= MIN_MULTIPLE][:PATTERN_SAMPLE]
    pattern = shared_formula(outliers)
    if pattern:
        pattern["examples"] = [title[:100] for title in outliers if classify(title) == pattern["name"]][:3]
    return {"channels": [summary(channel) for channel in channels.values()],
            "videos": ranked[:MAX_RESULTS], "warnings": warnings,
            "considered": len(distinct), "minMultiple": MIN_MULTIPLE, "pattern": pattern}
