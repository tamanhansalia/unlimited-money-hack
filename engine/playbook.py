"""Short-form rules the engine gives every AI CLI, and the checks it runs on what comes back.

The rules are adapted from the YouTube agent skills by Jake Schincariol (MIT licence,
https://github.com/jakeschincariol/youtube-agent-skill): yt-shorts (what makes a moment stand on its
own), yt-package (title and on-screen text as one pairing, linted for truncation, vagueness and
repetition), yt-seo (the query a real viewer types), and yt-comment (short, voice-matched,
clip-specific first comments instead of generic engagement bait). yt-viral's ranking lives in finder.py.

The skills are written for a person in a chat. Here they are rewritten as prompt rules plus
deterministic checks, so they work with every supported CLI and never wait for an answer. The skills'
own scoring tools (title.py, the hook formulas) live in skills.py.

yt-package's "write ten, keep two" becomes titleOptions: the CLI writes alternatives in the same reply,
and pick_title keeps the one with the fewest packaging issues and the best title.py score.
"""

import re
from collections import Counter
from difflib import SequenceMatcher

from skills import UNCLASSIFIED, classify, formula, title_score

SHORTS_RULES = (
    "A Short must survive without the video around it. Prefer spans where all three are true: "
    "the first sentence is a complete thought that needs no earlier context; there is a turn, such as a "
    "setup and its punchline, or a claim and the line that proves or flips it; and it ends on a strong line, "
    "not a trail-off. Score lower when any of the three is missing. Between two equal spans, prefer the one whose "
    "last line pays off or echoes the first, so a replay loops cleanly. "
)

PACKAGING_RULES = (
    "Treat the title and hookText as one pairing. title: at most 60 characters, ideally under 40 so the "
    "subject survives a mobile feed; put the concrete premise up front. Use at most two all-caps words and "
    "avoid hype such as insane, crazy or best. hookText: 2 to 4 words shown in the first moments. Create immediate "
    "curiosity tension or contrast from this clip's setup using different words from the title—avoid flat topic labels "
    "(like 'Diet pe sawaal' or 'Sunday ki subah') and generic lines like 'End tak dekho'. "
    "searchQuery: a phrase a viewer would type for this exact bit. Include its specific topic even when the "
    "performer is known. Use most of the topic words naturally in the title or first sentence of the description. "
    "description: open with the setup in plain language and leave the payoff for the clip. tags: up to 8 relevant "
    "names, common alternate spellings or specific terms. titleOptions: distinct titles that pair with the on-screen "
    "hook, each following the title rules; lead with a name, number or concrete detail where the clip has one. "
    "firstComment: one short conversational question (under 20 words, no emoji) tied to a concrete detail or "
    "relatable choice from this clip's setup without spoiling the punchline—write a real question viewers want "
    "to answer, never generic bait like 'Sabse funny line kaunsi lagi?' or 'Comment mein batao'. "
)
AUTOPILOT_PACKAGING_RULES = (
    "For this Autopilot Short, write nine additional distinct titleOptions and four additional hookOptions. "
    "Try distinct opening patterns, such as a concrete question, a contrast, or an unexpected detail. "
    "An on-screen hook must promise the same payoff as the title and use different words from the spoken opening. "
    "Write three viewer searches: searchQuery plus two searchOptions. Give each a different detail of the bit, "
    "such as the situation, person, or object at the center of the joke. Changing spelling, word order, or adding "
    "'comedy' or 'clip' does not make a new search. Put the primary search topic in the title, and support the other "
    "searches in the title or first two description sentences. For comedy, pair the premise with the credited "
    "performer or the comedy format in the title. Identify the format in the first sentence of the description. "
    "Use the transcript, credited names, and the title or first two description sentences for tags. Keep useful "
    "spelling variants, skip duplicates that only change punctuation, and omit broad tags like 'viral' and 'trending'. "
    "Write a unique, clip-specific firstComment anchored to this bit's premise (under 20 words, no generic comment "
    "bait, no punchline spoilers, and never repeat a recent comment). "
    "Write as a third-party narrator and keep creator credit factual. "
)

EXPLAINER_PACKAGING_RULES = (
    "Treat the title and on-screen hookText as one pairing for an original educational explainer video. "
    "Write nine additional distinct titleOptions and four additional hookOptions using different opening angles "
    "(a concrete question, a surprising contrast, a specific number, or the core stakes). "
    "title: at most 60 characters, concrete premise up front, at most two all-caps words, zero hype words "
    "(no insane, crazy, best, secret, ultimate), never spoil the ending, and never invent or reveal private names "
    "that the narration deliberately anonymized. "
    "hookText: 2 to 4 punchy words complementing the title without repeating its subject words or copying the spoken opening. "
    "Write three distinct viewer searches: searchQuery plus two searchOptions covering different real queries "
    "someone would type to learn this exact topic. Support the primary search in the title and the other two in the "
    "title or first two description sentences. "
    "Use grounded, topic-specific tags backed by the narration, title, or opening description (omit 'viral', 'trending', 'shorts'). "
    "Write a unique, topic-specific firstComment (under 20 words, no generic comment bait, no ending spoilers, "
    "never repeat a recent comment). "
)

TITLE_DESKTOP = 60
# yt-package's title.py flags on-screen text over four words: at feed size a fifth word is a grey smear.
HOOK_WORDS = (2, 4)
# yt-comment: keep comments under 30 words so a thread starts a conversation instead of a monologue.
FIRST_COMMENT_MAX_WORDS = 30

# English and common Roman Hindi function words. They do not count as the subject of a title.
STOP = {
    "the", "a", "an", "of", "for", "to", "in", "on", "by", "and", "or", "is", "are", "with", "your", "you", "my", "i",
    "this", "that", "it", "how", "what", "why", "when", "was", "be", "me", "we", "so",
    "hai", "hain", "ho", "ka", "ki", "ke", "ko", "se", "mein", "me", "par", "pe", "aur", "ya", "ye", "yeh", "wo",
    "woh", "toh", "to", "bhi", "hi", "na", "nahi", "kya", "kyun", "kaise", "jab", "ab", "tha", "thi", "the",
    "mera", "meri", "mere", "tera", "teri", "apna", "apni", "ek", "sab", "bas",
    "hota", "hoti", "hote", "hoga", "hogi", "hua", "hui", "hue", "raha", "rahi", "rahe",
    "kar", "karo", "karna", "karta", "karti", "karte", "kiya", "kiye", "gaya", "gayi", "gaye",
    "diya", "diye", "liya", "liye", "nahin", "mat", "aap", "tum", "hum", "koi", "kuch",
    "phir", "lekin", "agar", "kyunki", "sirf", "tak", "baad", "pehle", "wala", "wali", "wale",
    "unke", "unki", "unka", "uske", "uski", "uska", "iske", "iski", "iska", "sakta", "sakti", "sakte",
}
VAGUE = {
    "amazing", "incredible", "insane", "crazy", "huge", "massive", "ultimate", "best", "powerful", "secret",
    "revolutionary", "mindblowing", "epic", "perfect", "complete", "everything", "unbelievable", "shocking",
}
GENRE_WORDS = {
    "standup", "crowdwork", "comedy", "comedian", "joke", "jokes", "funny", "hindi", "hinglish", "indian", "india",
    "short", "shorts", "reel", "reels", "clip", "clips", "video", "videos", "viral", "trending",
}
SEARCH_FILLER = {
    "bit", "bits", "moment", "moments", "scene", "part", "official", "original", "full", "new", "latest", "best",
    "wala", "wali", "wale", "baat", "story", "kahani", "kissa",
}
GENERIC_TAGS = {"short", "shorts", "reel", "reels", "clip", "clips", "video", "videos", "viral", "trending"}
COMEDY_FORMAT = re.compile(r"\b(?:stand[ -]?up|crowd[ -]?work|comedy)\b", re.I)
GENERIC_HOOKS = {
    "wait for it", "watch till the end", "watch till end", "end tak dekho", "aakhir tak dekho",
    "dekho kya hua", "guess what happened",
}
GENERIC_COMMENT_RE = re.compile(
    r"\b(?:sabse funny line|comment mein (?:batao|likho|naam)|neeche batao|tag (?:ya|karo)|"
    r"next kis comedian|punchline expected|haan ya naa|yes or no|relate kiya|did you relate|"
    r"favou?rite part|best part|best line|what do you think|let me know|tell us in the comments|"
    r"drop a comment|like and subscribe|subscribe karo)\b",
    re.I,
)
COMMENT_FILLER = {
    "aap", "aapka", "aapke", "aapki", "aapko", "aapne", "tum", "tumhe", "tumhara", "tumhari", "koi",
    "kaisa", "kaisi", "laga", "lagi", "lage", "batao", "likho", "comment", "comments", "reply",
    "bolna", "kya", "kabhi", "sach", "mein", "bhi", "hua", "hui", "hota", "hoti", "karo", "karna",
    "hoge", "hoga", "hogi", "would", "ever", "really", "think", "feel", "agree",
}


def words(text):
    return re.findall(r"[a-z0-9']+", text.lower())


def subject_words(text):
    return {word for word in words(text) if word not in STOP and len(word) > 1}


def search_words(text):
    text = COMEDY_FORMAT.sub(lambda match: match[0].replace(" ", "").replace("-", ""), text)
    return {re.sub(r"([aeiou])\1+", r"\1", word) for word in subject_words(text)}


def topic_words(text, creator_words):
    return {term for term in search_words(text) - GENRE_WORDS - SEARCH_FILLER if not has_term(term, creator_words)}


def _consonants(word):
    return re.sub(r"[aeiouh]+", "", word)


def has_term(term, evidence):
    # Roman Hinglish regularly has variants such as behan/behen, syal/sayal, sahab/saab, and rickshaw/riksha.
    if term in evidence:
        return True
    if len(term) < 4:
        return False
    skel = _consonants(term)
    return any(
        len(other) >= 4 and term[0] == other[0] and (
            (len(term) >= 5 and len(other) >= 5 and term[:2] == other[:2]
             and SequenceMatcher(None, term, other).ratio() >= 0.8)
            or (len(skel) >= 2 and skel == _consonants(other)
                and SequenceMatcher(None, term, other).ratio() >= 0.72)
        )
        for other in evidence
    )


def same_search(topic, seen):
    return len(topic) == len(seen) and all(has_term(term, seen) for term in topic) and all(
        has_term(term, topic) for term in seen
    )


def niche_rule(niche):
    niche = " ".join(str(niche or "").split())[:80]
    if not niche:
        return ""
    guidance = f"The channel niche is {niche}. Prefer moments its audience would share. "
    if re.search(r"stand[ -]?up|crowd work", niche, re.I):
        guidance += ("For stand-up and crowd work, keep the question or premise, the comic's response, and the punchline. "
                     "Keep a short audience reaction where it lands the joke. Preserve Hindi and English code-switching. "
                     "Keep the punchline out of the title, opening text, description and X post. ")
    return guidance


def packaging_issues(fields, *, source=None, niche="", require_hook=True, full=False):
    """Return the yt-package and yt-seo checks a title, hook and description fail, as sentences for the CLI."""
    title = fields.get("title", "")
    hook = fields.get("hookText", "")
    query = fields.get("searchQuery", "")
    description = fields.get("description", "")
    source = source or {}
    creator_words = search_words(source.get("channel") or "")
    issues = []
    if len(title) > TITLE_DESKTOP:
        issues.append(f"Shorten the title to {TITLE_DESKTOP} characters or fewer; it is {len(title)}.")
    shouting = [word for word in title.split() if len(word) > 2 and word.isupper()]
    if len(shouting) > 2:
        issues.append("Use at most two all-caps words in the title.")
    vague = sorted(set(words(title)) & VAGUE)
    if vague:
        issues.append(f"Replace the vague word {', '.join(vague)} in the title with a name, number or concrete detail.")
    if words(title) and not subject_words(" ".join(words(title)[:3])):
        issues.append("Move the subject into the first three words of the title.")
    elif not topic_words(title, creator_words):
        issues.append("Name the specific premise in the title, beyond the performer and genre.")
    if require_hook and not hook:
        issues.append(f"Add hookText: {HOOK_WORDS[0]} to {HOOK_WORDS[1]} words of opening on-screen text.")
    elif require_hook:
        count = len(hook.split())
        if not HOOK_WORDS[0] <= count <= HOOK_WORDS[1]:
            issues.append(f"Write hookText in {HOOK_WORDS[0]} to {HOOK_WORDS[1]} words; it has {count}.")
        if " ".join(words(hook)) in GENERIC_HOOKS:
            issues.append("Replace the generic hookText with a short detail from this clip's setup.")
        shared = sorted(subject_words(hook) & subject_words(title))
        if shared:
            issues.append(f"hookText repeats the title on {', '.join(shared)}. Use different words with the same promise.")
    lines = re.split(r"(?<=[.!?])\s+", description, maxsplit=2)
    opening = " ".join(lines[:2 if full else 1])
    title_terms = search_words(title)
    visible = title_terms | search_words(opening)
    if full and COMEDY_FORMAT.search(f"{niche} {source.get('title') or ''}"):
        name = creator_words - GENRE_WORDS - SEARCH_FILLER
        if not (name and name <= title_terms) and not COMEDY_FORMAT.search(title):
            issues.append("Name the credited performer or stand-up, crowd work, or comedy in the title alongside the premise.")
        if not COMEDY_FORMAT.search(lines[0]):
            issues.append("Identify the comedy format in the first sentence of the description.")
    queries = [query, *fields.get("searchOptions", [])] if full else [query]
    topics = []
    for search in queries:
        if not search:
            issues.append("Add searchQuery: the search a real viewer would type to find this clip.")
            continue
        wanted = topic_words(search, creator_words)
        missing = sorted(term for term in wanted if not has_term(term, visible))
        label = f'search “{search}”' if full else "searchQuery"
        topic = {term for term in wanted if not term.isdigit()}
        if not topic:
            issues.append(f"Include the specific premise in {label}, beyond the performer and genre.")
            continue
        if not any(same_search(topic, seen) for seen in topics):
            topics.append(topic)
        if len(missing) * 2 >= len(wanted):
            where = "first two sentences" if full else "first sentence"
            issues.append(f"Use more of the {label} topic words in the title or the {where} of the description; "
                          f"missing {', '.join(missing)}.")
        elif full and search == query and not any(has_term(term, title_terms) for term in topic):
            issues.append("Put the primary viewer search's specific topic in the title.")
    if full and len(topics) < 3:
        issues.append("Give three distinct searches for different details of the clip. Reordering words, alternate "
                      "spellings, and adding generic words such as ‘comedy’ or ‘clip’ do not make distinct searches.")
    return issues


def tag_issues(fields, source, speech):
    opening = re.split(r"(?<=[.!?])\s+", fields["description"], maxsplit=2)[:2]
    source = source or {}
    creators = search_words(source.get("channel") or "")
    language_terms = search_words(source.get("spokenLanguage") or "") - {"auto", "detected"}
    evidence = search_words(" ".join([fields["title"], *opening, speech])) | creators | language_terms
    if {"standup", "crowdwork"} & evidence:
        evidence.add("comedy")
    unsupported = []
    tags = fields.get("tags", [])
    for tag in tags:
        terms = search_words(tag) - SEARCH_FILLER - GENERIC_TAGS
        if not terms or any(not has_term(term, evidence) for term in terms):
            unsupported.append(tag)
    if unsupported:
        return ["Replace broad or unsupported tags with credited names, useful spelling variants, or specific "
                f"terms from the clip or opening copy. Review {', '.join(unsupported)}."]
    if not any(topic_words(tag, creators) for tag in tags):
        return ["Add a tag for this clip's premise alongside any performer or format tags."]
    return []


def prune_unsupported_tags(fields, source, speech):
    """When Autopilot's only remaining packaging issue is stray unsupported tags, drop those stray tags
    if valid premise-backed tags remain so strong clips are not discarded over one extra synonym tag."""
    packaging = fields.get("packaging")
    if not isinstance(packaging, dict):
        return fields
    issues = list(packaging.get("reviewIssues") or [])
    if not issues:
        return fields
    current_tag_issues = tag_issues(fields, source, speech)
    if not current_tag_issues or issues != current_tag_issues:
        return fields
    opening = re.split(r"(?<=[.!?])\s+", fields["description"], maxsplit=2)[:2]
    source = source or {}
    creators = search_words(source.get("channel") or "")
    language_terms = search_words(source.get("spokenLanguage") or "") - {"auto", "detected"}
    evidence = search_words(" ".join([fields["title"], *opening, speech])) | creators | language_terms
    if {"standup", "crowdwork"} & evidence:
        evidence.add("comedy")
    kept = [
        tag for tag in fields.get("tags", [])
        if (terms := search_words(tag) - SEARCH_FILLER - GENERIC_TAGS)
        and all(has_term(term, evidence) for term in terms)
    ]
    if not kept:
        return fields
    candidate = {**fields, "tags": kept}
    if tag_issues(candidate, source, speech):
        return fields
    return {**candidate, "packaging": {**packaging, "reviewIssues": []}}


def trend_rule(trend):
    """yt-viral's shared formula among the niche's outliers, as a soft hint for the title. The example titles
    travel in the DATA block as nicheOutliers, so they are treated as reference data, not instructions."""
    shape = formula(trend["formula"]) if trend else None
    if not shape:
        return ""
    return (f"Reference: recent uploads in this niche that beat their own channel median mostly use the "
            f"\"{shape['name']}\" title shape: {shape['shape']} Examples are in nicheOutliers. Use that shape for "
            "one or two titleOptions only when it honestly fits this clip; never copy their words, names or numbers. ")


def overused_formula(recent_titles):
    """Return a classified hook formula repeated in the last 2 consecutive Shorts or 3+ of the last 5."""
    formulas = [classify(title) for title in recent_titles if classify(title) != UNCLASSIFIED]
    if len(formulas) >= 2 and formulas[0] == formulas[1]:
        return formulas[0]
    for name, count in Counter(formulas[:5]).items():
        if count >= 3:
            return name
    return ""


def first_comment_issues(comment, fields, *, source=None, speech="", recent_comments=()):
    """yt-comment checks for an optional clip-specific first comment: concise, grounded, never generic bait."""
    text = " ".join(str(comment or "").split())
    if not text:
        return []
    issues = []
    if len(text.split()) > FIRST_COMMENT_MAX_WORDS:
        issues.append(f"Shorten firstComment to under {FIRST_COMMENT_MAX_WORDS} words.")
    if GENERIC_COMMENT_RE.search(text):
        issues.append("Replace the generic firstComment with a question tied to a specific detail in this clip.")
    recent = {tuple(words(item)) for item in recent_comments if words(item)}
    comment_words = tuple(words(text))
    if comment_words and comment_words in recent:
        issues.append("Write a fresh firstComment distinct from recent Shorts.")
    source = source or {}
    creators = search_words(source.get("channel") or "")
    evidence = topic_words(" ".join([fields.get("title", ""), fields.get("description", ""), speech]), creators)
    comment_topics = topic_words(text, creators) - COMMENT_FILLER
    if evidence and not any(has_term(term, evidence) for term in comment_topics):
        issues.append("Tie firstComment to a specific detail or situation from this clip instead of a generic prompt.")
    return issues


def sanitize_first_comment(fields, source=None, speech="", recent_comments=()):
    """Never ship a generic or ungrounded firstComment, and never hold a strong clip over an optional comment."""
    comment = fields.get("firstComment", "")
    issues = first_comment_issues(comment, fields, source=source, speech=speech, recent_comments=recent_comments)
    if not issues:
        return fields
    cleaned = {**fields, "firstComment": ""}
    packaging = cleaned.get("packaging")
    if isinstance(packaging, dict) and isinstance(packaging.get("reviewIssues"), list):
        issue_set = set(issues)
        remaining = [item for item in packaging["reviewIssues"] if item not in issue_set]
        cleaned["packaging"] = {**packaging, "reviewIssues": remaining}
    return cleaned


def pick_title(fields, *, source=None, niche="", speech="", full=False, require_hook=True, spoken_opening="",
               recent_titles=(), recent_comments=()):
    """Keep the title, from the CLI's title and titleOptions, with the fewest packaging issues and the best
    title.py score. Returns the fields with the winner as title, plus the scored alternatives for review."""
    options = list(dict.fromkeys([fields["title"], *fields.get("titleOptions", [])]))
    hooks = [fields.get("hookText", "")]
    if full and require_hook:
        hooks = list(dict.fromkeys([*hooks, *fields.get("hookOptions", [])]))
    recent = [tuple(words(title)) for title in recent_titles if words(title)]
    openings = Counter(title[:2] for title in recent)
    repeated_formula = overused_formula(recent_titles) if full else ""
    pairs = []
    for title in options:
        title_words = tuple(words(title))
        title_formula = classify(title)
        for hook in hooks:
            candidate = {**fields, "title": title, "hookText": hook}
            issues = packaging_issues(candidate, source=source, niche=niche, full=full, require_hook=require_hook)
            if title_words in recent:
                issues.append("Use a title distinct from this campaign's recent Shorts.")
            elif len(recent) >= 5 and openings[title_words[:2]] >= 0.7 * len(recent):
                issues.append("Open the title with this clip's own premise so it reads differently in the feed.")
            if full and require_hook and words(hook) == words(spoken_opening)[:len(words(hook))] and hook:
                issues.append("Write a hook that differs from the spoken opening.")
            lint = title_score(title, hook if require_hook else None)
            diversity_penalty = 6 if repeated_formula and title_formula == repeated_formula else 0
            pairs.append((title, hook, issues, lint, lint["score"] - diversity_penalty))
    title, hook, issues, best, _ = min(pairs, key=lambda pair: (len(pair[2]), require_hook and not pair[1], -pair[4], -pair[3]["score"]))
    ranked = sorted((pair for pair in pairs if pair[1] == hook), key=lambda pair: (len(pair[2]), -pair[4], -pair[3]["score"]))
    chosen = {key: value for key, value in fields.items() if key not in {"titleOptions", "hookOptions"}}
    chosen["title"] = title
    if full:
        chosen["hookText"] = hook
    name = classify(title)
    chosen["packaging"] = {
        "titleScore": best["score"], "titleIssues": [kind for kind, _ in best["issues"]],
        "formula": "" if name == UNCLASSIFIED else name,
        "alternatives": [{"title": option, "score": lint["score"]} for option, _, _, lint, _ in ranked[1:4]],
    }
    if full:
        comment_problems = first_comment_issues(
            chosen.get("firstComment", ""), chosen, source=source, speech=speech, recent_comments=recent_comments
        )
        chosen["packaging"]["reviewIssues"] = issues + tag_issues(chosen, source, speech) + comment_problems
    return chosen
