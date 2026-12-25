"""Visual Study mode: one gripping story on one main object, as a short of about 30 seconds (seven beats) or about a minute (twelve).

  story      a writer with web search; then a listener who hears the words once and says where they got lost
  voice      explainer_tts with Heart and exact word times
  direction  an AI director writes film.js on stage.js, measures it with `study check` and looks at its pictures;
             a viewer who has never seen it names what is still weak, and the director fixes that
  sound      the place we are in, the director's effects on what happens in the picture, and music that grows toward the turn

The bar is the two studies the channel owner loves: skill_templates/studies/night-sight.js and pixel-runs.js.

  python explainer_study.py make --topic "Why does ice float?" --dir work/ice --provider claude
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import claude_agent
import clip_ai
import explainer_ai
import explainer_anim_skills
import explainer_film
import explainer_research
import explainer_sfx
import explainer_tts
import film_sound
import skills

HERE = Path(__file__).resolve().parent
STUDIES_TPL = HERE / "skill_templates" / "studies"
PROJECTS = HERE / "output" / "explainers"
STYLE = "visual-study"

# How long a study can be. Words are what Heart says in that time; the turn is always the beat before the last.
LENGTHS = {
    "quick": {"beats": 7, "words": (78, 106), "spoken": "about 30 seconds", "seconds": "25 to 35", "numbers": "two", "patience": 2700, "points": 10},
    "short": {"beats": 12, "words": (165, 200), "spoken": "about one minute", "seconds": "52 to 65", "numbers": "three", "patience": 5400, "points": 14},
}
SPEECH_RATE = "+7%"
LISTENS = 4  # how often a story is heard and repaired before the best version is taken
REVIEW_ROUNDS = {"draft": 0, "looks": 1, "delivery": 2}

# The colours live in stage.js; the writer picks one of these by name.
LOOKS = {
    "night": "deep blue and magenta night, cyan accent: light, cameras, screens, space",
    "ember": "dark warm red and amber: heat, engines, food, fire, the body",
    "lagoon": "dark green and teal, mint accent: water, nature, radio, batteries",
    "graphite": "dark neutral studio, yellow accent: machines, metal, money, tools",
    "paper": "cream paper, navy ink, blue and orange: counting, codes, maps, rules",
    "sky": "bright daylight blue, white: weather, flight, sound, everyday objects outdoors",
    "mint": "pale green paper, dark green ink, red accent: money, shopping, health, plants",
    "peach": "warm peach daylight, dark plum ink, pink and blue: kitchen, home, people, toys",
}
OLD_LOOKS = {"dark": "night", "light": "paper"}
LIGHT_LOOKS = {"paper", "sky", "mint", "peach"}


def length_of(beats):
    """The length a storyboard has, from its number of beats: "quick", "short", or "" if it is no study."""
    return next((name for name, spec in LENGTHS.items() if spec["beats"] == beats), "")


def _spec(scenes):
    return LENGTHS[length_of(len(scenes)) or "quick"]


# ---- story -------------------------------------------------------------------------------

MUSIC = {
    "suspense": "starts almost silent and keeps growing: trapped, time runs out", "dread": "a low drone that crawls: something is very wrong", "chase": "fast strings and drums: hunted, falling, seconds left",
    "tense": "steady dark pulse: money, machines, tech", "mystery": "dark pad: crimes, secrets", "drive": "fast electronic: speed, races", "epic": "strings that grow: huge forces, history",
    "wonder": "warm: nature, body", "space": "weightless: sky, sea", "light": "only for a funny trick",
}
ENDINGS = {
    "same": "the same music goes on", "hope": "piano and strings that rise: rescue, it worked", "aftermath": "slow strings: what it cost, what remains", "sorrow": "quiet piano: loss", "dread": "it is not over", "epic": "a huge change",
}


def _story_schema(beats):
    return {
        "type": "object",
        "properties": {
            "who": {"type": "string"},
            "stake": {"type": "string"},
            "secret": {"type": "string"},
            "openings": {"type": "array", "minItems": 5, "items": {"type": "string"}},
            "question": {"type": "string"},
            "answer": {"type": "string"},
            "object": {"type": "string"},
            "title": {"type": "string"},
            "kicker": {"type": "string"},
            "look": {"type": "string", "enum": list(LOOKS)},
            "music": {"type": "string", "enum": list(MUSIC)},
            "musicEnd": {"type": "string", "enum": list(ENDINGS)},
            "scenes": {"type": "array", "minItems": beats, "maxItems": beats, "items": {"type": "object", "properties": {
                "narration": {"type": "string"}, "headline": {"type": "string"}, "subhead": {"type": "string"}, "visual": {"type": "string"}, "hear": {"type": "string"}},
                "required": ["narration", "headline", "visual", "hear"]}},
            "facts": {"type": "array", "items": {"type": "object", "properties": {"claim": {"type": "string"}, "source": {"type": "string"}}, "required": ["claim", "source"]}},
        },
        "required": ["who", "stake", "secret", "openings", "question", "answer", "object", "title", "kicker", "look", "music", "musicEnd", "scenes", "facts"],
    }


CRAFT = """THE KIND OF STORY
A short of {spoken} that nobody leaves before the last word. Something is at stake from the first second, it gets worse, and what the viewer is waiting for comes at the very end. It is told in words a ten-year-old knows, so that somebody tired follows all of it at first hearing. Gripping and easy, always both.

WHAT THE MOST WATCHED SCRIPTS OF THIS KIND DO (measured word by word)
- Not one opens with a question. All open in the middle of an act: a hand is already doing something strange or dangerous. The viewer asks the question himself, and stays for the answer.
- Somebody wants something and can lose something. He is hiding, falling, stealing, being hunted, running out of air. "He", "she", "they" or "you" stands in nearly every sentence.
- Each sentence happens because of the one before it: but, so, then, until, because, when, meaning. Never "next fact".
- How it works is never a lesson. It comes as the thing that saves him or catches him, at the moment he needs it.
- The last sentence pays off what the first one started.

THE SAME FACTS, TOLD TWICE
Flat. Clear, but nobody stayed: "Run your thumb around a coin like this. Why does it have these little ridges? Long ago, coins like this were silver. So a thief cuts a little off the edge and keeps it. From the front, it still looks whole. Then coin makers press ridges all around the edge."
Gripping:
1. He shaves a thin strip of silver off this coin, and if anyone catches him, he hangs.
2. But nobody does, because from the front, the coin still looks whole.
3. So he spends it at full price, keeps the silver, and starts on the next one.
4. Soon thousands of people are doing it, and the money of a whole country is shrinking.
5. Then the mint sets a trap, right on the edge of the coin. Tiny ridges, all the way around.
6. Now a single cut wipes them away, and any shopkeeper can feel it with a thumb.
7. The silver is long gone, but the trap is still there. It's on the coin in your pocket.

And one with "you" in danger:
1. The last cable above your elevator just snapped, and you're on the fortieth floor.
2. The ground drops away under your feet, and you fall faster every second.
3. But far above you, a small wheel is spinning along with the car, and now it spins too fast.
4. So two weights inside it swing out and jam it.
5. That yanks a second rope, and under your floor, steel jaws bite into the rails.
6. Sparks fly, the whole car shakes, and it stops dead between two floors.
7. That wheel never lifted you once. It was only ever waiting for this.

{example}HOW TO BUILD ONE
- Settle this before the first line. "who": the person in it: "you", a true person, or the typical thief, diver, pilot, guard. "stake": what they lose if it goes wrong: their life, their money, their freedom, a body part. "secret": the one thing you hold back until beat {turn} or {last}. "openings": five different first lines, each starting at another moment of the story; the strongest becomes beat 1.
- Beat 1 is a statement of 9 to 18 words: the strangest or most dangerous moment, already happening. We see what, and not yet why or how it ends. No question, no greeting, no "imagine", no "did you know", no year, no place name unless it is the point.
{middle}
- Plant it before it goes off. The thing that decides the story, the timer, the wheel, the loose screw, is seen before the hit, so that nothing has to be explained after it. Waiting is worst when the viewer knows what the person does not: "A timer is running inside his bag, and he has no idea."
- Beat {turn} is the turn: the hit, or the thing nobody saw coming.
- Beat {last} is what it cost or what remains, never how it worked: "He got away with every dollar, and he can't spend one of them." The hardest or the funniest thing stands in the last words. Best of all, it reaches the viewer: something they hold, ride or carry every day. No moral, no summary, no advice.
- Tell less than you know. One event per beat, one step of how it works {steps}. A story with one step fewer that everybody follows beats a complete one. Leave out second causes, exceptions, side characters and what happened later.
- Count what a stranger has to be taught before the ending makes sense, and get it down to one, said with something they have touched. Four lessons, and everybody is lost: "Liquid helium cools the scanner's magnet, and a bad vent leaks it inside. A beating chip lets phones wake. Apple covers it with thin silicon." One lesson: "Behind the wall, a new scanner is leaking the gas from party balloons, so fine that it creeps right into a phone and stops its clock." A false lead gets one beat at most, and only if somebody in the story falls for it.
- Stop after any beat before the last: would it bother a stranger not to know the rest? If not, that beat is wrong. Never give the ending away early, neither in the words nor in a headline.
- If the topic is only interesting, find where it hurts: who tried to cheat it, what happens to you when it fails, how few seconds are left. If nothing is at stake even then, tell the true story of somebody for whom it was.
- One main object or place carries the whole story, and every beat does something to it that a camera could film.{sets}

HOW IT SOUNDS
- {low} to {high} words in all, one or two sentences per beat. Most sentences run 8 to 20 words from the cause into its consequence. Then a short one hits. It must sound like somebody telling it to a friend who cannot wait, not like a list. Choppy: "The bank calls. They want the money. He is scared." Told: "But the next morning the bank calls, and they want every dollar back." Read it aloud: every line must flow in one breath.
- One new thing per sentence, in words a ten-year-old uses. If a special word is needed, show the thing first and name it once. Always clear who "he" and "it" are.
- At most {numbers} numbers in the whole story, words not digits, and only those that raise the stakes: the fortieth floor, ten seconds, a million dollars. No percentages, versions, formulas, abbreviations.
- Present tense, hard verbs: grabs, snaps, slams, locks, burns, leaks. The tension comes from what happens, never from adjectives or announcements: no insane, shocking, terrifying, deadly secret, "but it gets worse", "little did he know", "you won't believe", "here's the thing", "turns out", "secretly", "it's not X, it's Y". No slogans, no lists of three, no dashes, brackets or semicolons.

TRUE
Look the story up before you write and give the page that supports each claim. A typical person may stand for many if people really did it that way. Of a real person or event tell only what is documented, with no invented thoughts, words or endings. Make a danger exactly as big as it is. If the popular version is false, tell the true one. No blood, wounds or bodies, no names of private people, also not of convicted ones, and no nicknames that explain nothing ("both prints match one man", never his name), and nothing somebody could use as instructions for a crime or for hurting themselves."""

MIDDLE = {
    "quick": """- Beats 2 and 3 make it worse. The viewer believes he knows what comes, and is wrong.
- Beats 4 and 5: the way out is blocked, or the clock is running. Here belongs the one step of how it works, as something that happens to them.""",
    "short": """- Beats 2 and 3 make it worse: now we know what they can lose, and that nobody is coming.
- Beat 4 gives them one way to hold on. Beat 5 shows its price: it is running out, or it will not hold.
- Beat 6 is the second hook. Halfway through, half the viewers are ready to leave, so here the story turns around: a new danger, a new sound, a new person, a fact that makes everything before it look different. Tell it as hard as beat 1.
- Beats 7, 8 and 9: the clock runs, and each beat takes one more thing away from them. Never the same trouble twice; every beat is worse in a new way, shorter and closer than the one before.
- Beat 10 is the lowest point. It looks lost. Say it in very few words and let it stand.
- A minute is not a longer list. It has room for what makes a story hurt: what it feels like in there, what they hear in the dark, the one thing they try that fails. Leave the background, the dates and the technology out just the same.""",
}
# The second example is only for the long form: it shows how a minute keeps pulling.
EXAMPLES = {"quick": "", "short": """And one that lasts a minute, twelve beats:
1. The snow under your skis cracks, and the whole mountain starts to slide with you on it.
2. You try to outrun it, but it's faster than a car, and it takes your legs first.
3. Now you're tumbling inside it, and you can't tell up from down.
4. Then it stops, and in one second the snow around you sets as hard as concrete.
5. You can't move a finger. You're buried deeper than a grave, and nobody saw you go under.
6. But there is air, a small pocket in front of your mouth, because your hands went up in the last second.
7. Every breath melts a little snow, then it freezes, and the ice closes the pocket from inside.
8. Dig you out in fifteen minutes, and you'll probably live. That was ten minutes ago.
9. You hear their boots above you, so you scream, but snow swallows sound.
10. The boots walk away.
11. Then a thin pole stabs down through the snow, misses your shoulder, comes down again, and stops on your back.
12. They never heard your voice. They followed the beep of a little box in your jacket, the one you almost left in the car.

"""}
SETS = {"quick": "", "short": " A minute may move between two or three places, no more, and it comes back to the first one."}

SHAPE = """WHAT TO RETURN
- "who", "stake", "secret", "openings": as described above, one short sentence each.
- "question": what the viewer is dying to know after beat 1. "answer": what they know at the end, in one plain sentence.
- "object": the main thing or place on screen: what exactly it is, its material and colours, what is around it.
- "title": at most 60 characters. The strange or dangerous thing itself in the words people use, without the ending: a plain statement, or How, Why, What. One fitting emoji at the end.
- "kicker": one or two plain words naming the subject, in capitals.
- "look": {looks}
{used}- "music": {music}. It grows until beat {turn} and stops for a moment right before it.
- "musicEnd": what is heard from beat {turn} on: {endings}.
- "scenes": exactly {last} beats, each with
  "narration": the spoken words;
  "headline": 1 to 4 plain words, at most 22 characters, that keep a viewer without sound hooked ("He keeps the silver", "The rope is gone") and never tell more than the voice has; "subhead": optional, at most 24 characters, completes it; both read like something a person would say, with no word missing ("Look closer at the glass", never "Look closer at glass");
  "visual": 2 to 4 sentences for the director: what we see at the start, what one thing happens and on which word, how it looks at the end. The next beat starts from there. Everything is drawn and animated by code in 2D and 3D: objects, machines, cutaways, zooms, falls, breaks, sparks, smoke, water. People appear only as a hand, a glove, a boot, a shadow or a simple figure seen from behind or far away, never with a face. Never ask for text on screen;
  "hear": in one short line, what a microphone in this scene would pick up: where we are, what makes the sound, and what goes quiet ("water dripping in the dark hull, metal groans far away, his breath stops"). Tell a story that can be heard.
- "facts": every checkable claim with the address of the page that supports it."""

def _listener_schema(beats):
    return {
        "type": "object",
        "properties": {
            "retold": {"type": "string"},
            "lost": {"type": "array", "items": {"type": "object", "properties": {"beat": {"type": "integer"}, "why": {"type": "string"}}, "required": ["beat", "why"]}},
            "hard_words": {"type": "array", "items": {"type": "string"}},
            "dull": {"type": "array", "items": {"type": "integer"}},
            "stop": {"type": "integer", "minimum": 1, "maximum": 10},
            "pull": {"type": "array", "minItems": beats, "maxItems": beats, "items": {"type": "integer", "minimum": 1, "maximum": 10}},
            "guessed": {"type": "integer", "minimum": 0, "maximum": beats},
            "score": {"type": "integer", "minimum": 1, "maximum": 10},
            "advice": {"type": "string"},
        },
        "required": ["retold", "lost", "hard_words", "dull", "stop", "pull", "guessed", "score", "advice"],
    }


LISTEN = """You are scrolling through short videos on your phone in the evening, with your thumb on the glass. You have seen forty today, and most of them were gone after a second. You are no expert in anything technical, English is not your first language although you watch it every day, and you are a little tired. This one starts to play. You hear the voice once, at normal speed, with a simple animation of {object}:

{lines}

Go through it line by line, as it reaches you, without knowing what follows. Then answer as that viewer, honestly and without politeness. Most videos deserve a 5.
- "stop": how hard the first line stopped your thumb. 10: you had to know what happens. 5: a video like many. 2: a school lesson.
- "pull": one number for each line, 1 to 10: how much you wanted the next one right after it. For the last line: how much the ending was worth the wait.
- "guessed": the line at which you knew how it would end, or 0 if the ending came as a surprise.
- "retold": tell a friend in one or two sentences what happened and why. Use only what you really understood from hearing it once.
- "lost": only the lines where you really lost the thread: a step was missing, you pictured the wrong thing, or you did not know who or what "he", "it" or "they" meant, and the next line did not clear it up. Say why. A short "wait, what?" that makes you listen closer is not lost, it is good. Leave it empty if you followed the story.
- "hard_words": words you do not understand, or numbers you could not picture.
- "dull": lines where your thumb started to move.
- "score": 10 means you watched it twice and sent it to a friend, 7 means you watched it to the end and forgot it, 4 means you scrolled away.
- "advice": the one change that would help most."""


def _words(scenes):
    return sum(len(str(scene.get("narration") or "").split()) for scene in scenes)


def study_look(name):
    name = str(name or "").strip().lower()
    return OLD_LOOKS.get(name, name if name in LOOKS else "night")


def _recent_looks(count=3):
    """The looks of the newest studies, so that the next one gets another."""
    looks = []
    boards = sorted(PROJECTS.glob("*/storyboard.json"), key=lambda f: f.stat().st_mtime, reverse=True) if PROJECTS.is_dir() else []
    for file in boards[:12]:
        try:
            board = json.loads(file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if board.get("renderMode") == "study" and board.get("studyLook"):
            looks.append(study_look(board["studyLook"]))
    return list(dict.fromkeys(looks))[:count]


def _normalize_sounds(raw_sounds):
    """Sounds kept with a beat as [name, seconds after its start]. The director replaces them with better placed ones."""
    out = []
    for item in (raw_sounds or [])[:4]:
        if isinstance(item, dict):
            item = (item.get("name"), item.get("at", 0.1))
        if not isinstance(item, (list, tuple)) or len(item) < 2:
            continue
        try:
            out.append([film_sound.nearest(str(item[0] or "").strip()) or "pop", round(max(0.0, min(6.0, float(item[1]))), 2)])
        except (TypeError, ValueError):
            continue
    return out or [["pop", 0.12]]


def make_scene(index, item, kicker):
    """One beat in the form the voice, the Library and the editor of the app expect."""
    headline = " ".join(str(item.get("headline") or f"Beat {index + 1}").split())[:42]
    return {
        "id": f"scene_{index + 1:02d}", "chapter": headline, "mood": "presenting", "accent": "primary", "data": {},
        "visualType": "study",
        "visualCue": " ".join(str(item.get("visual") or item.get("visualCue") or headline).split())[:900],
        "kicker": kicker, "headline": headline, "ticker": headline,
        "subtext": " ".join(str(item.get("subhead") or item.get("subtext") or "").split())[:36],
        "narration": " ".join(str(item.get("narration") or "").split()),
        **({"hear": " ".join(str(item["hear"]).split())[:300]} if str(item.get("hear") or "").strip() else {}),
        "sound": _normalize_sounds(item.get("sound")),
    }


def _clean_story(raw, topic, length="quick"):
    spec = LENGTHS[length]
    if not isinstance(raw, dict):
        raise ValueError("The story must be one JSON object.")
    beats = [b for b in raw.get("scenes") or [] if isinstance(b, dict)]
    if len(beats) != spec["beats"]:
        raise ValueError(f"The story needs exactly {spec['beats']} beats; it has {len(beats)}.")
    kicker = " ".join(str(raw.get("kicker") or "HOW IT WORKS").split()).upper()[:28]
    scenes = []
    for index, beat in enumerate(beats):
        beat = {**beat, "narration": explainer_ai.humanize_spoken_text(str(beat.get("narration") or ""))}
        if not beat["narration"] or not str(beat.get("headline") or "").strip():
            raise ValueError(f"Beat {index + 1} needs a headline and narration.")
        scenes.append(make_scene(index, beat, kicker))
    words = _words(scenes)
    low, high = spec["words"]
    if not low - 12 <= words <= high + 15:
        raise ValueError(f"The story has {words} words; it needs {low} to {high}.")
    text = lambda key, length: " ".join(str(raw.get(key) or "").split())[:length]
    openings = list(dict.fromkeys(
        explainer_ai.humanize_spoken_text(str(item or ""))
        for item in (raw.get("openings") or [])
        if str(item or "").strip()
    ))[:5]
    return {
        "title": text("title", 90) or topic, "kicker": kicker, "look": study_look(raw.get("look")), "question": text("question", 200), "answer": text("answer", 300),
        "object": text("object", 600), "who": text("who", 200), "stake": text("stake", 240), "secret": text("secret", 300), "openings": openings, "music": raw.get("music") if raw.get("music") in MUSIC else "suspense", "musicEnd": raw.get("musicEnd") if raw.get("musicEnd") in ENDINGS else "same", "scenes": scenes, "words": words,
        "facts": [{"claim": str(f.get("claim") or "")[:280], "source": str(f.get("source") or "")[:280]} for f in raw.get("facts") or [] if isinstance(f, dict) and str(f.get("claim") or "").strip()][:12],
    }


def listen(provider, story):
    """What someone understands who hears the narration once and knows nothing about it."""
    lines = "\n".join(f"{i + 1}. {scene['narration']}" for i, scene in enumerate(story["scenes"]))
    beats = len(story["scenes"])
    prompt = LISTEN.format(object=(story.get("object") or "the thing it talks about").rstrip("."), lines=lines)
    if provider in claude_agent.AGENT_PROVIDERS:
        with tempfile.TemporaryDirectory(prefix="study-listener-") as desk:
            heard = claude_agent.run(provider, prompt, cwd=desk, schema=_listener_schema(beats), effort="medium", timeout=300)["data"]
    else:
        heard = clip_ai.ask(provider, prompt + f'\n\nReply with JSON only: {{"stop", "pull": [{beats} numbers],' + ' "guessed", "retold", "lost": [{"beat", "why"}], "hard_words": [], "dull": [], "score", "advice"}', timeout=300, effort="medium")
    if not isinstance(heard, dict) or not isinstance(heard.get("score"), (int, float)):
        raise ValueError("The listener gave no answer.")
    lost = [b for b in heard.get("lost") or [] if isinstance(b, dict) and str(b.get("why") or "").strip()]
    grade = lambda value, other: max(1, min(10, int(value))) if isinstance(value, (int, float)) else other
    score = grade(heard["score"], 1)
    pull = [grade(value, score) for value in (heard.get("pull") if isinstance(heard.get("pull"), list) else [])][:beats]
    return {"score": score, "stop": grade(heard.get("stop"), score), "pull": pull + [score] * (beats - len(pull)), "guessed": heard["guessed"] if heard.get("guessed") in range(1, beats) else 0,
            "retold": str(heard.get("retold") or "")[:500], "lost": lost[:beats],
            "hard_words": [str(w)[:60] for w in heard.get("hard_words") or []][:10], "dull": [b for b in heard.get("dull") or [] if isinstance(b, int)][:beats], "advice": str(heard.get("advice") or "")[:500]}


def _heard_well(heard):
    """Followed from the first word to the last, never wanted to leave, and didn't guess the ending early."""
    guessed_early = 0 < heard.get("guessed", 0) < len(heard["pull"]) - 1
    return heard["score"] >= 8 and heard["stop"] >= 8 and min(heard["pull"]) >= 7 and not heard["lost"] and not guessed_early and len(heard["hard_words"]) <= 1


def _worth(heard):
    guessed_early = 1 if 0 < heard.get("guessed", 0) < len(heard["pull"]) - 1 else 0
    return (heard["score"] + 0.6 * heard["stop"] + 0.6 * sum(heard["pull"]) / len(heard["pull"]) + 0.4 * min(heard["pull"])
            - 1.5 * len(heard["lost"]) - 0.5 * len(heard["hard_words"]) - 0.5 * len(heard["dull"]) - 0.8 * guessed_early)


LAST_CUT = """This is the last version, the one that gets recorded. Lay all your versions side by side and take the strongest telling of every beat. Bring back any fact that made it hurt more and got lost on the way, as long as it can be followed. Put the cause where it is seen before the hit, never as an explanation in the middle of the danger. Then read it aloud from the first word to the last, as one breathless story, and smooth every place where it stumbles or sounds like a list. """


def _complaints(heard, again=False, last=False):
    parts = [f"Someone who heard your story once, knowing nothing about it, gave it {heard['score']} out of 10. They retold it like this: \"{heard['retold']}\"",
             f"- The first line stopped their thumb {heard['stop']} out of 10. How much they wanted the next line, beat by beat: {', '.join(map(str, heard['pull']))}."]
    if min(heard["pull"]) < 7:
        parts.append(f"- They were closest to leaving at beat {heard['pull'].index(min(heard['pull'])) + 1}.")
    if 0 < heard["guessed"] < len(heard["pull"]) - 1:
        parts.append(f"- They knew the ending at beat {heard['guessed']}. Hold it back longer.")
    parts += [f"- Lost at beat {b.get('beat')}: {b['why']}" for b in heard["lost"]]
    if heard["hard_words"]:
        parts.append(f"- Words they did not know or could not picture: {', '.join(heard['hard_words'])}")
    if heard["dull"]:
        parts.append(f"- They nearly scrolled away at beat {', '.join(map(str, heard['dull']))}.")
    if heard["advice"]:
        parts.append(f"- Their advice: {heard['advice']}")
    tense = heard["stop"] >= 8 and min(heard["pull"]) >= 7
    return ("\n".join(parts) + "\n\nIf the retelling is wrong or misses the point, the story is wrong, not the listener. Repair it: give a missing step its own beat, drop what is not needed, say it plainer. Do not add explanations or words. "
            + ("They were lost before as well. So do not explain that part once more: take the complication out of the story and tell less. Write down every single thing a stranger has to be taught before your ending makes sense, keep one of them, and say it with something they have touched. " if again else "")
            + ("" if tense else "Where they wanted the next line less than 7, nothing was open or nothing was at risk. Do not add drama words. Start later in the action, make what they can lose visible sooner, let something go wrong in that beat, or move an explanation to the moment somebody needs it. If the story stays flat, tell it through another person or from another moment. ")
            + (LAST_CUT if last else "Repair with a better order and better words. Never pay for clarity with the strongest fact of the story, and never chop it into short flat sentences. ")
            + "Keep what works, stay true, and return the whole story again.")


def craft(length="quick"):
    """The writer's rules for a story of this length."""
    spec = LENGTHS[length]
    return CRAFT.format(low=spec["words"][0], high=spec["words"][1], spoken=spec["spoken"], numbers=spec["numbers"], middle=MIDDLE[length], example=EXAMPLES[length], sets=SETS[length],
                        steps="in the whole story" if length == "quick" else "in each half of it", last=spec["beats"], turn=spec["beats"] - 1)


def write_story(provider, topic, *, length="quick", category="tech", language="en", notes="", source_url="", research_context=None, say=print):
    """Research, write, let somebody listen, repair. Returns the cleaned story with what the last listener said."""
    spec = LENGTHS[length]
    beats = {"last": spec["beats"], "turn": spec["beats"] - 1}
    dossier = research_context if isinstance(research_context, dict) else {}
    if not dossier.get("facts"):
        try:
            say("Collecting facts")
            dossier = explainer_research.gather_topic_dossier(topic, category=category, source_url=source_url)
        except Exception:
            dossier = {}
    brief = explainer_film._brief(topic, notes, dossier)
    tongue = ("Write the narration in simple spoken Hinglish in Latin letters, the way young Indians talk; headlines in plain English." if language == "hi" else "Write in plain spoken English.")
    used = _recent_looks()
    note = lambda items: ", ".join(f"{name} ({what})" for name, what in items.items())
    shape = SHAPE.format(**beats, music=note(MUSIC), endings=note(ENDINGS), looks="; ".join(f"{name} ({note})" for name, note in LOOKS.items()) + ". Choose what suits the object.",
                         used=f"  The last videos used {', '.join(used)}; take another one if it suits as well.\n" if used else "")
    prompt = (f"You write the stories for a channel of short vertical videos.\n\n{brief}\n\n{craft(length)}\n\n{shape}\n\n{tongue}\n\n"
              "If the topic is broad, find the one moment inside it where somebody has the most to lose. Think of three possible stories first and tell the one a stranger could least walk away from, as long as it can be shown and followed.")

    if provider in claude_agent.AGENT_PROVIDERS:
        def progress(name, _):
            if name in ("WebSearch", "WebFetch", "search_web"):
                say("Checking the facts")
        with tempfile.TemporaryDirectory(prefix="study-writer-") as desk:
            writer = claude_agent.Crew(desk, provider, tools="WebSearch,WebFetch", allow=("WebSearch", "WebFetch"), schema=_story_schema(spec["beats"]), effort="high", on_event=progress)
            return _story_rounds(provider, topic, prompt, lambda text: writer.talk(text, timeout=1200)["data"], say, length)
    schema_hint = '\n\nReply with JSON only: {"who", "stake", "secret", "openings": [5 first lines], "question", "answer", "object", "title", "kicker", "look", "music", "musicEnd", "scenes": [{"narration", "headline", "subhead", "visual", "hear"}], "facts": [{"claim", "source"}]}'
    history = []

    def ask(text):  # stateless CLIs have no memory, so carry recent drafts so LAST_CUT can compare versions
        if text == prompt:
            full = text + schema_hint
        else:
            prior = "\n\n".join(f"--- Draft {idx + 1} ---\n{draft}" for idx, draft in enumerate(history[-3:]))
            full = f"{prompt}\n\nYOUR STORY SO FAR\n{prior}\n\n{text}{schema_hint}"
        answer = clip_ai.ask(provider, full, timeout=600, effort="high")
        history.append(json.dumps(answer, ensure_ascii=False))
        return answer
    return _story_rounds(provider, topic, prompt, ask, say, length)


def _story_rounds(provider, topic, prompt, ask, say, length="quick"):
    say("Writing the story")
    raw = ask(prompt)
    best = None
    for turn in range(LISTENS):
        try:
            story = _clean_story(raw, topic, length)
        except ValueError as problem:
            if turn == LISTENS - 1:
                if best:
                    break
                raise
            say("Tightening the story")
            raw = ask(f"This cannot be used: {problem} Return the whole story again, corrected.")
            continue
        try:
            say("A first-time listener hears it")
            heard = listen(provider, story)
        except Exception as err:
            say(f"Listener unavailable ({err}); keeping draft")
            return best or {**story, "heard": None}
        story["heard"] = heard
        if best is None or _worth(heard) > _worth(best["heard"]):
            best = story
        say(f"Listener: {heard['score']}/10, first line {heard['stop']}/10" + (f", lost {len(heard['lost'])} time{'s' if len(heard['lost']) > 1 else ''}" if heard["lost"] else ", followed everything"))
        if _heard_well(heard) or turn == LISTENS - 1:
            break
        say("Making the story stronger")
        raw = ask(_complaints(heard, again=turn > 0 and bool(heard["lost"]), last=turn == LISTENS - 2))
    return best


def generate_study_storyboard(provider, topic, *, length="quick", category="tech", language="en", notes="", voice_id="", sound_design="studio", niche="", source_url="", research_context=None, say=print):
    """Write the storyboard for a topic: seven beats, or twelve for a minute."""
    length = length if length in LENGTHS else "quick"
    clean_topic = " ".join(str(topic or "").split())[:200]
    cat = explainer_ai.CATEGORIES.get(category, explainer_ai.CATEGORIES["tech"])
    story = write_story(provider, clean_topic, length=length, category=cat["id"], language=language, notes=notes, source_url=source_url, research_context=research_context, say=say)
    hook_pool = [story["scenes"][0]["narration"], *(story.get("openings") or [])]
    hook = skills.pick_best_hook(hook_pool)
    given = (research_context or {}).get("sources") if isinstance(research_context, dict) else None
    sources = [url for f in story["facts"] for url in re.findall(r"https?://[^\s;,<>\"']+", f["source"])] + [s if isinstance(s, str) else s.get("url", "") for s in given or [] if s]
    return {
        "topic": clean_topic, "workingTitle": story["title"], "category": cat["id"], "niche": niche or cat["niche"], "format": length, "style": STYLE, "theme": STYLE, "renderMode": "study",
        "studyLook": story["look"], "studyKicker": story["kicker"], "studyObject": story["object"], "studyQuestion": story["question"], "studyAnswer": story["answer"], "studyWho": story["who"], "studyStake": story["stake"], "studySecret": story["secret"], "studyOpenings": story.get("openings") or [], "studyMusic": story["music"], "studyMusicEnd": story["musicEnd"], "listener": story.get("heard"),
        "presenter": "none", "soundDesign": sound_design, "language": "hi" if language == "hi" else "en", "voiceId": explainer_tts.normalize_voice_id(voice_id, language),
        "hookScore": hook["winner"], "hookCandidates": hook["ranked"][:5], "topicAlignment": explainer_ai.verify_topic_alignment(clean_topic, story["scenes"]),
        "estimatedDurationSec": round(story["words"] / 3.3, 1), "wordCount": story["words"], "scenes": story["scenes"], "facts": story["facts"],
        "researchDossier": {"topic": clean_topic, "summary": story["answer"], "facts": [f["claim"] for f in story["facts"]], "sources": [s for s in dict.fromkeys(sources) if s][:10]},
    }


def record(storyboard, project_dir, **options):
    """Narrate the storyboard. A continued job keeps the voice it already has, because the animation is timed to it."""
    saved = Path(project_dir) / "assets" / "voiceover_timing.json"
    if saved.is_file():
        old = json.loads(saved.read_text(encoding="utf-8"))
        same_voice = old.get("voiceId") == storyboard["voiceId"] and Path(old["audioFile"]).is_file()
        same_lines = [s["narration"] for s in old["scenes"]] == [s["narration"] for s in storyboard["scenes"]]
        same_sound = ("soundDesign" not in old) or (options.get("sound_design") is None) or (old.get("soundDesign") == options.get("sound_design"))
        same_lang = ("language" not in old) or (old.get("language") == storyboard.get("language"))
        same_rate = ("speechRate" not in old) or (options.get("speech_rate") is None) or (old.get("speechRate") == options.get("speech_rate"))
        if same_voice and same_lines and same_sound and same_lang and same_rate:
            return {**old, "scenes": [{**heard, **scene} for heard, scene in zip(old["scenes"], storyboard["scenes"])]}
    # Visual Study mixes its real film_sound track in place_sounds(), so skip building the unused procedural sfx_bed.
    return explainer_tts.synthesize_storyboard_audio(storyboard["scenes"], Path(project_dir) / "assets", voice_id=storyboard["voiceId"], language=storyboard["language"], skip_sfx_bed=True, **options)


# ---- stage and tools ---------------------------------------------------------------------

TAKE_SHORT = "**One take.** Every beat begins with the picture the last one ended with, then moves on: the object turns, opens, splits, fills, zooms in. No jumps to an unrelated picture. A viewer must always know where they are."
TAKE_LONG = ("**Few places, built well.** A minute has room for two or three places, not for twelve. Build each one properly, light it differently, and come back to it from a new side. Inside a place every beat begins with the picture the last one ended with. "
             "A change of place is an event of its own: the camera sinks through the hull, a wall is cut open, a light goes out and comes on somewhere else, a door slams. A viewer must always know where they are, and no two beats may look alike.")


def prepare_stage(project_dir, storyboard, timing, captions="kinetic"):
    """The director's folder: the stage with its libraries, the guide, the beats with their word times and the two references."""
    stage = Path(project_dir) / "stage"
    look = study_look(storyboard.get("studyLook"))
    spec = {"study": "custom", "look": look, "light": look in LIGHT_LOOKS, "kicker": storyboard.get("studyKicker") or "HOW IT WORKS", "captions": captions,
            "scenes": [{k: scene.get(k) for k in ("headline", "subtext", "narration", "startSec", "durationSec", "words")} for scene in timing["scenes"]]}
    explainer_anim_skills.prepare_skill_shot("study", spec, timing["totalDurationSec"], stage, custom_template=STUDIES_TPL / "stage.html", keep=True)  # a continued study has its film and its director's notes in here
    shutil.copy2(STUDIES_TPL / "stage.js", stage / "stage.js")
    loaders = stage / "vendor" / "three" / "addons" / "loaders"
    loaders.mkdir(parents=True, exist_ok=True)
    kit_jsm = explainer_anim_skills.KIT_DIR / "node_modules/three/examples/jsm"
    shutil.copy2(kit_jsm / "loaders/GLTFLoader.js", loaders / "GLTFLoader.js")
    if (kit_jsm / "loaders/DRACOLoader.js").is_file():
        shutil.copy2(kit_jsm / "loaders/DRACOLoader.js", loaders / "DRACOLoader.js")
    libs_dst = stage / "vendor" / "three" / "addons" / "libs"
    if (kit_jsm / "libs/draco/gltf").is_dir():
        shutil.copytree(kit_jsm / "libs/draco/gltf", libs_dst / "draco/gltf", dirs_exist_ok=True)
    if (kit_jsm / "libs/meshopt_decoder.module.js").is_file():
        libs_dst.mkdir(parents=True, exist_ok=True)
        shutil.copy2(kit_jsm / "libs/meshopt_decoder.module.js", libs_dst / "meshopt_decoder.module.js")
    reference = stage / "reference"
    shutil.copytree(STUDIES_TPL / "reference", reference, dirs_exist_ok=True)
    for name in ("night-sight.js", "pixel-runs.js"):
        shutil.copy2(STUDIES_TPL / name, reference / name)
    guide, spec = (STUDIES_TPL / "GUIDE.md").read_text(encoding="utf-8"), _spec(timing["scenes"])
    long = spec["beats"] > 7
    for mark, text in {"@SOUNDS@": film_sound.effects_for_guide() + ".", "@PLACES@": film_sound.places_for_guide() + ".", "@SECONDS@": spec["seconds"], "@LAST@": str(spec["beats"]), "@LASTI@": str(spec["beats"] - 1), "@TURN@": str(spec["beats"] - 1),
                       "@TAKE@": TAKE_LONG if long else TAKE_SHORT, "@SOME@": f"{2 * spec['beats']} to {4 * spec['beats']}"}.items():
        guide = guide.replace(mark, text)
    (stage / "GUIDE.md").write_text(guide, encoding="utf-8")
    (stage / "BEATS.md").write_text(_beats_text(storyboard, timing, look), encoding="utf-8")
    return stage


def _beats_text(storyboard, timing, look):
    head = [f"# {storyboard.get('workingTitle') or storyboard['topic']}", f"Question: {storyboard.get('studyQuestion') or storyboard['topic']}"]
    if storyboard.get("studyAnswer"):
        head.append(f"What the viewer knows at the end: {storyboard['studyAnswer']}")
    if storyboard.get("studyStake"):
        head.append(f"What is at stake: {storyboard['studyStake']}")
    if storyboard.get("studySecret"):
        head.append(f"The secret, which no picture gives away before the voice does: {storyboard['studySecret']}")
    if storyboard.get("studyObject"):
        head.append(f"The object: {storyboard['studyObject']}")
    head.append(f"Look: {look} ({LOOKS[look]}). Length: {timing['totalDurationSec']:.2f} seconds.")
    beats = []
    for i, scene in enumerate(timing["scenes"]):
        words = " ".join(f"{w['word']}@{w['start'] - scene['startSec']:.2f}" for w in scene.get("words") or [])
        beats.append(f"## Beat {i} (i = {i}), {scene['startSec']:.2f} to {scene['startSec'] + scene['durationSec']:.2f} s\nHeadline: {scene['headline']}" + (f" / {scene['subtext']}" if scene.get("subtext") else "")
                     + f"\nVoice: \"{scene['narration']}\"\nPicture: {scene.get('visualCue') or scene['headline']}" + (f"\nTo be heard: {scene['hear']}" if scene.get("hear") else "") + f"\nWords at (seconds within the beat): {words}")
    return "\n\n".join(["\n\n".join(head), *beats]) + "\n"


def _node(*arguments, timeout=240):
    done = subprocess.run([explainer_anim_skills._node_bin(), str(explainer_anim_skills.RENDER_SCRIPT), *map(str, arguments)], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout, check=False)
    if done.returncode:
        lines = [line.strip() for line in (done.stderr or done.stdout).splitlines() if line.strip() and "node_modules" not in line and not line.startswith("Node.js")]
        raise RuntimeError(" ".join(lines[:9])[:900] or "The stage did not start.")
    return done.stdout.strip().splitlines()[-1]


def check(stage):
    """Run the film once: {problems, motion, seconds, sounds, cover, sheets}. Raises if it does not run."""
    stage = Path(stage)
    if not (stage / "film.js").is_file():
        raise RuntimeError("There is no film.js yet.")
    report = json.loads(_node("audit", stage, stage / "check"))
    sounds = [s for s in report["sounds"] if isinstance(s, list) and len(s) >= 2 and isinstance(s[0], (int, float)) and isinstance(s[1], str)]
    for at, name, *_ in sounds:
        if name not in film_sound.sound_names():
            near = film_sound.nearest(name)
            report["problems"].append(f"Sound \"{name}\" does not exist" + (f"; the nearest is \"{near}\"." if near else "."))
        if not 0 <= at < report["seconds"]:
            report["problems"].append(f"Sound \"{name}\" at {at} s lies outside the film.")
    ambience = []
    for item in report.get("ambience") or []:
        if not (isinstance(item, list) and len(item) >= 3 and all(isinstance(v, (int, float)) for v in item[:2]) and isinstance(item[2], str)):
            report["problems"].append("Each entry of `ambience` is [from, to, 'place'] or [from, to, 'place', volume], with absolute seconds.")
            continue
        if item[2] not in film_sound.places():
            near = film_sound.nearest(item[2], film_sound.places())
            report["problems"].append(f"Place \"{item[2]}\" does not exist" + (f"; the nearest is \"{near}\"." if near else "."))
        ambience.append(item)
    report["problems"] += film_sound.sparse([(s[0], s[1]) for s in sounds], ambience, report.get("beats") or [], report["seconds"])
    report["sounds"], report["ambience"] = sounds, ambience
    return report


def props(query=""):
    """Names and notes of the CC0 objects that match, one per line."""
    items = json.loads((explainer_film.FILM / "assets.json").read_text(encoding="utf-8"))["props"]
    words = [w for w in re.split(r"\W+", query.lower()) if w]
    return [f"{name}: {item['note']}" for name, item in items.items() if not words or any(w in f"{name} {item['note']}".lower() for w in words)]


def add_prop(stage, name):
    explainer_film.film("fetch", None, f"props/{name}")
    cache = Path.home() / ".cache/2pixelhack/film/props" / name
    if not cache.is_dir():
        raise RuntimeError(f"Could not fetch {name}.")
    target = Path(stage) / "props" / name
    shutil.copytree(cache, target, dirs_exist_ok=True)
    if (target / f"{name}.glb").is_file():
        return f"props/{name}/{name}.glb"
    return f"props/{name}/{name}.gltf"


def _study_command(bin_dir, stage):
    """The director's only tool besides its files."""
    bin_dir = Path(bin_dir)
    bin_dir.mkdir(parents=True, exist_ok=True)
    script = bin_dir / "study"
    script.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{Path(__file__).resolve()}" tool "{Path(stage).resolve()}" "$@"\n', encoding="utf-8")
    script.chmod(0o755)
    return bin_dir


def tool(stage, command="", *rest):
    """`study check`, `study look 3.2,4.5`, `study props cup`, `study add jug_01`."""
    stage = Path(stage).resolve()
    if command == "check":
        report = check(stage)
        print(f"{report['seconds']} seconds, {len(report['sounds'])} sounds, places: {', '.join(dict.fromkeys(a[2] for a in report['ambience'])) or 'none'}. Movement per beat: {', '.join(map(str, report['motion']))}")
        print("\n".join(f"- {p}" for p in report["problems"]) or "No problems found by measuring. Now look at every picture.")
        print("Pictures: " + " ".join(str(Path(s).resolve().relative_to(stage)) for s in report["sheets"]))
    elif command == "look" and rest:
        _node("look", stage, ",".join(rest), stage / "check" / "look.jpg")
        print("Picture: check/look.jpg")
    elif command == "props":
        found = props(" ".join(rest))
        print("\n".join(found) or "Nothing matches. Build it yourself, or try another word.")
    elif command == "add" and rest:
        for name in rest:
            print(f"Ready: await prop('{name}', {{ size: 3 }})   ({add_prop(stage, name)})")
    else:
        print("Use: study check | study look 3.2,4.5 | study props <words> | study add <name>")


# ---- direction ---------------------------------------------------------------------------

DIRECT = """You are the director and animator of a channel of short vertical studies. You are known for one thing: people who do not care about a subject cannot look away from your pictures, understand the story from them alone, and remember how beautiful they were.

Read GUIDE.md and BEATS.md completely. Open reference/night.jpg and reference/paper.jpg and look at them carefully, then read stage.js and the reference code that is closer to your subject.

Then work like this:

1. Write plan.md, at most 35 lines. First the object: how you will build it so that it looks real and beautiful, its size and place in the frame. Then for each beat one line each: the picture at its start, the one change and the word it lands on, the picture at its end. Check that every beat starts where the last one ended, that the pictures alone tell the story, that they get tenser from beat to beat, that none gives the secret away early, and that everything shown is true: right numbers, directions, order, proportions.
2. Write film.js. Spend your effort on the object itself. In 3D: rounded edges, believable materials, a key light with shadows, a rim light. In 2D: volume, light and texture painted into off-screen canvases, not flat shapes with outlines. Let the camera carry the tension: it closes in as the danger grows, holds its breath just before the hit, and shakes or falls with it. What the person can lose is always in the picture.
3. Make the sound with the same care, as told under "Sound" in GUIDE.md: the place we are in from the first to the last second, then every event at the frame where it happens, with what leads up to it and what falls after it. Go through the film second by second with your eyes closed: is it clear where we are, does every hit land, is there a silence that hurts?
4. Run `study check`, open every sheet, and judge each picture as a stranger would. Is it clear within half a second what this is? Is the object large? Does the picture show what the voice says at that moment? Does it look as good as the references? Use `study look` for doubtful moments. Fix, and check again. Do this at least twice, and until nothing is left that you would be ashamed of.

The spoken words and headlines are final; do not change them. Work only in this folder. When you are done, answer in three short lines: what the viewer sees, the weakest moment that remains, and the second of the best still."""

CONTINUE = "You were interrupted. Read plan.md and film.js as they are now, run `study check`, look at the sheets, and finish the film as you were asked. Answer in three short lines as before."

TAKE_OVER = "You are the director of a short vertical study that somebody else started in this folder. First read GUIDE.md, BEATS.md and stage.js completely, and plan.md and film.js as far as they exist. If film.js runs, use `study check` and look at every sheet, so that you know the film as well as its maker did. Then do this:"

REVIEW = {
    "type": "object",
    "properties": {
        "seen": {"type": "string"},
        "score": {"type": "integer", "minimum": 1, "maximum": 10},
        "verdict": {"type": "string"},
        "problems": {"type": "array", "maxItems": 14, "items": {"type": "object", "properties": {
            "beat": {"type": "integer"}, "problem": {"type": "string"}, "fix": {"type": "string"}}, "required": ["beat", "problem", "fix"]}},
    },
    "required": ["seen", "score", "verdict", "problems"],
}

CRITIC = """You are the toughest viewer of a channel of short vertical animations. You see this film, {seconds} seconds long, for the first time, as contact sheets: {sheets}. Open every one with your file-reading tool (`Read` / `read_file`). Each beat is shown near its beginning, in its middle and at its end, with the beat number and the second above it.

First go through the pictures alone, without reading anything else, and write in "seen" what they tell you, beat by beat, in plain words. Only then read BEATS.md, which holds the narration and the plan, and compare.

For comparison open reference/night.jpg and reference/paper.jpg: two studies of this channel that the owner loves. This film has to stand next to them.

- Understood: did the pictures alone tell the story? Do you always know what you are looking at? Does each beat show the thing being said, at that moment?
- True: is anything wrong: count, direction, order, size, a part that is missing, something floating, passing through something else or cut off?
- Large and clear: is the object big and in the middle? Is there one thing to look at? Any small label, extra text, badge or decoration that could go?
- Beautiful: does the object look real and well lit, with volume and material, or like clip art, plain boxes, flat shapes, an empty background? Do the colours belong together?
- Connected: does each beat start where the last one ended? Does something clearly change in every beat, or do neighbouring pictures look the same?
- Not the same again: go through the sheets once more and compare neighbours. Name every two beats that show the same view from the same side.
- Tense: can you see what is at stake, and that it gets worse? Does each hit land, with speed, weight and a camera that feels it, or does everything just glide? Does a picture give the ending away too early?
- The first picture: would it stop your thumb? The last: is it the best one?

Score the film from 1 (would scroll away at once) to 10 (better than both references). Then list the problems that cost it the most, worst first, at most {points}: the beat as numbered on the sheets, exactly what is wrong, and one concrete fix the animator can carry out. No matters of taste, nothing invented to fill the list."""

FIX = """A viewer who had never seen the film went through your contact sheets and gave it {score} out of 10. "{verdict}"

What the pictures told them without sound: {seen}

{problems}

Beats are counted from 1 here, as on the sheets. Fix every point. If one is mistaken, leave it and say why in one sentence. A picture that keeps failing needs a new idea, not another tweak. Then run `study check`, look at every sheet again, and correct what the changes broke. Answer in three short lines as before."""


def _watch(say):
    """Turns the director's tool calls into progress a person understands."""
    seen = {"checks": 0, "edits": 0, "plans": 0}

    def on_event(name, data):
        target = str(data.get("file_path") or data.get("Path") or "")
        command = str(data.get("command") or data.get("CommandLine") or "")
        if name in ("Write", "write_file") and target.endswith("plan.md"):
            seen["plans"] += 1
            say("Planning the fixes" if seen["edits"] or seen["plans"] > 1 else "Planning the pictures")
        elif name in ("Write", "write_file") and target.endswith("film.js"):
            say("Building the animation")
        elif name in ("Edit", "edit_file") and target.endswith("film.js"):
            seen["edits"] += 1
            if seen["edits"] % 5 == 1:
                say(f"Refining the animation ({seen['edits']} changes)")
        elif name in ("Bash", "run_command") and ("study check" in command or "study look" in command):
            seen["checks"] += 1
            say(f"Looking at the pictures ({seen['checks']})")
        elif name in ("Bash", "run_command") and "study add" in command:
            say("Fetching real objects")
    return on_event


class _Director(claude_agent.Crew):
    take_over = TAKE_OVER

    def __init__(self, stage, provider="claude", say=print, patience=2700):
        self.patience = patience
        cap = int(os.environ.get("STUDY_MAX_TURNS") or 60)
        super().__init__(stage, provider, allow=("Bash(study *)",), bin_dir=_study_command(Path(stage).parent / "bin", stage), on_event=_watch(say),
                         effort="high", max_turns=cap)

    def talk(self, text, timeout=0):
        return super().talk(text, timeout=timeout or self.patience)


def _checked(stage, talk, rounds=2, say=print):
    """Measure the film and have the director repair what is found. Raises only if it does not run at all."""
    for turn in range(rounds + 1):
        try:
            report = check(stage)
            problems, broken = report["problems"], False
        except RuntimeError as error:
            report, problems, broken = None, [str(error)], True
        if not problems:
            return report
        if turn == rounds:
            if broken:
                raise RuntimeError(f"The study could not be finished: {problems[0]}")
            say(f"Accepted with {len(problems)} small note{'s' if len(problems) > 1 else ''}")
            return report
        say(f"Fixing {len(problems)} point{'s' if len(problems) > 1 else ''} found by measuring")
        talk("`study check` reports:\n\n" + "\n".join(f"- {p}" for p in problems[:25]) + "\n\nFix these, run it again until it is clean, and look at every beat you changed. If a point is intended and really better for a viewer on a phone, leave it.")


def criticise(stage, provider="claude", say=print):
    """A first-time viewer's verdict on the current film."""
    say("A first-time viewer is watching")
    stage = Path(stage).resolve()
    seen = check(stage)
    sheets = seen["sheets"]
    prompt = CRITIC.format(seconds=round(seen["seconds"]), points=14 if seen["seconds"] > 40 else 10, sheets=", ".join(str(Path(s).resolve().relative_to(stage)) for s in sheets))
    review = claude_agent.run(provider, prompt, cwd=stage, tools="Read", schema=REVIEW, effort="high", timeout=1200)["data"]
    if not isinstance(review, dict) or not isinstance(review.get("score"), int):
        raise RuntimeError("The viewer gave no answer.")
    say(f"Viewer: {review['score']}/10")
    return review


def direct_study_stage(provider, project_dir, storyboard, timing, *, captions="kinetic", quality="looks", sound_design="studio", music_path="", say=print):
    """Have the study animated, reviewed and its sound placed. Returns (stage folder, what happened)."""
    project_dir = Path(project_dir)
    stage = prepare_stage(project_dir, storyboard, timing, captions)
    if provider not in claude_agent.AGENT_PROVIDERS:
        report, crew = _direct_in_one(provider, stage, say), {}
    else:
        director = _Director(stage, provider, say, _spec(timing["scenes"])["patience"])
        crew = director.notes
        if not (crew.get("directed") and (stage / "film.js").is_file()):
            if crew.get("started") and (stage / "plan.md").is_file():
                say("Picking up where it stopped")
                director.talk(CONTINUE)
            else:
                director.save(started=False, directed=False, reviews=[], provider=provider)
                say("The director reads the story")
                director.talk(DIRECT)
            if not (stage / "film.js").is_file():
                director.talk("There is no film.js in this folder yet. Finish the film: write film.js, check it, look at it and fix it.")
            director.save(directed=True)
        report = _checked(stage, director.talk, say=say)
        while True:
            reviews = crew.get("reviews") or []
            review = next((r for r in reviews if r.get("open")), None)  # stays open until its points are worked off
            if review is None:
                if len(reviews) >= REVIEW_ROUNDS.get(quality, 1):
                    break
                try:
                    review = criticise(stage, provider, say)
                except RuntimeError as error:  # the film is good without the second opinion
                    say(f"No second opinion this time ({error})")
                    break
                if review["problems"] and review["score"] < 9:
                    review["open"] = True
                reviews = [*reviews, review]
                director.save(reviews=reviews)
                if not review.get("open"):
                    break
            top_problems = review["problems"][:6]
            say(f"Fixing {len(top_problems)} highest-impact points from the viewer")
            director.talk(FIX.format(score=review["score"], verdict=review["verdict"], seen=review["seen"], problems="\n".join(f"- Beat {p['beat']}: {p['problem']} Fix: {p['fix']}" for p in top_problems)))
            review.pop("open", None)
            director.save(reviews=reviews)
            report = _checked(stage, director.talk, say=say)
    place_sounds(project_dir, timing, report["sounds"], sound_design, storyboard.get("studyMusic") or "", ambience=report["ambience"], music_end=storyboard.get("studyMusicEnd") or "", music_path=music_path)
    model = {"antigravity": claude_agent.ANTIGRAVITY_MODEL, "claude": claude_agent.MODEL}.get(provider, provider)
    return stage, {"model": model, "look": study_look(storyboard.get("studyLook")), "cover": _cover(report), "notes": report["problems"], "motion": report["motion"], "sounds": len(report["sounds"]), "places": list(dict.fromkeys(a[2] for a in report["ambience"])), "listener": storyboard.get("listener"),
                   "reviews": crew.get("reviews") or [], "cost": crew.get("cost", 0), "turns": crew.get("turns", 0), "word": crew.get("word", "")}


def _cover(report):
    at = report.get("cover")
    return round(at, 2) if isinstance(at, (int, float)) and 0 <= at < report["seconds"] - 0.1 else 0.6


def revise(project_dir, notes, *, provider="", say=print):
    """Change a finished study the way a person asked for. Returns the new check report."""
    stage = Path(project_dir) / "stage"
    crew = stage / "crew.json"
    provider = provider or (json.loads(crew.read_text(encoding="utf-8")).get("provider") if crew.is_file() else "") or "claude"
    beats = (stage / "BEATS.md").read_text(encoding="utf-8").count("\n## Beat ") if (stage / "BEATS.md").is_file() else 7
    director = _Director(stage, provider, say, LENGTHS[length_of(beats) or "quick"]["patience"])
    if not director.notes.get("started"):
        director.save(started=True)  # made before crews were kept: the new director takes over
    say("The director reads your notes")
    director.talk(f"The channel owner watched the finished film and asks for these changes:\n\n{notes}\n\nMake them. The spoken words stay as they are. Then run `study check` until it is clean, look at every sheet, and fix what the changes broke. Answer in three short lines: what you changed, the weakest moment that remains, and the second of the best still.")
    return _checked(stage, director.talk, say=say)


def _direct_in_one(provider, stage, say=print):
    """For AI tools that cannot look at pictures here: the whole film in one answer, repaired from the check."""
    say(f"Animating with {provider}")
    read = lambda name: (stage / name).read_text(encoding="utf-8")
    base = ("You are the animator of a short vertical study. Write its complete film.js, following the guide. You cannot run commands; the check report will be sent to you.\n\n"
            f"# GUIDE\n{read('GUIDE.md')}\n\n# BEATS\n{read('BEATS.md')}\n\n# stage.js\n{read('stage.js')}\n\n# An example you must not copy: pixel-runs.js\n{read('reference/pixel-runs.js')}\n\n")
    code, problems, report = "", [], None
    for turn in range(4):
        repair = f"# YOUR CURRENT film.js\n{code}\n\n# PROBLEMS TO FIX\n" + "\n".join(f"- {p}" for p in problems[:25]) + "\n\n" if code else ""
        answer = clip_ai.ask(provider, base + repair + 'Reply with JSON only: {"film": "the complete source of film.js"}', timeout=1200, effort="high") or {}
        code = str(answer.get("film") or answer.get("code") or "")
        fenced = re.search(r"```(?:js|javascript)?\s*(.*?)\s*```", code, re.S)
        code = fenced.group(1) if fenced else code
        if "function frame" not in code:
            problems, report = ["The answer contained no film. Return the complete film.js with `export function frame`."], None
            continue
        (stage / "film.js").write_text(code, encoding="utf-8")
        try:
            report = check(stage)
            problems = report["problems"]
        except RuntimeError as error:
            problems, report = [str(error)], None
        if not problems:
            break
        say(f"Fixing {len(problems)} problems (round {turn + 1})")
    if report is None:
        raise RuntimeError(f"{provider} could not finish the study: {problems[0] if problems else 'no film was written'}")
    return report


# ---- sound -------------------------------------------------------------------------------

def _cue(sound):
    """[second, name], with volume and side (-1 left, 1 right) if the director gave them."""
    number = lambda index, other: sound[index] if len(sound) > index and isinstance(sound[index], (int, float)) else other
    return {"at": sound[0], "name": sound[1], "gain": number(2, 1), "pan": number(3, 0)}


def place_sounds(project_dir, timing, sounds, sound_design="studio", music="", *, ambience=(), music_end="", music_path=""):
    """Mix the voice again, now with the places, the director's effects on the moments they belong to, and the story's music."""
    raw = Path(project_dir) / "assets" / "voice_parts" / "master_raw.wav"
    paced = raw.with_name("master_paced.wav")
    raw = paced if timing.get("tempoApplied", 1) != 1 and paced.is_file() else raw
    moods = film_sound.library()["music"]
    has_custom_music = bool(music_path) and Path(music_path).is_file()
    has_mood = sound_design == "studio" and music in moods
    if sound_design == "voice-only" or not raw.is_file() or not (sounds or ambience or has_mood or has_custom_music):
        return []
    seconds = float(timing["totalDurationSec"])
    cues = [_cue(s) for s in (sounds or [])]
    scenes = timing.get("scenes") or []
    turn = float(scenes[-2]["startSec"]) if len(scenes) >= 2 and scenes[-2].get("startSec") is not None else 0.0
    plan = ([(0, music)] + ([(turn, music_end)] if music_end in moods and music_end != music and turn > 1 else [])) if has_mood else []
    quiet = [(turn - 0.45, turn + 0.05)] if (has_mood or has_custom_music) and turn > 1 else []
    peak = turn if (has_mood or has_custom_music) and turn > 1 else None
    mixed = raw.with_name("mixed.wav")
    res = film_sound.mix(
        raw, mixed, duration=seconds, music=plan, quiet=quiet, peak=peak,
        places=ambience, cues=cues, sound_design=sound_design,
        music_path=music_path if has_custom_music else "",
    )
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(mixed), "-ar", "44100", "-ac", "2", "-b:a", "192k", str(timing["audioFile"])], capture_output=True, text=True, check=True)
    if has_mood or has_custom_music:
        return res["effects"]
    return sorted([*res["effects"], *res["skipped"]], key=lambda item: float(item.get("at") or 0.0))


# ---- command line ------------------------------------------------------------------------

def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv[:1] == ["tool"]:
        try:
            tool(*argv[1:])
        except (RuntimeError, OSError, subprocess.TimeoutExpired) as error:
            print(f"It does not run: {error}")
            return 1
        return 0
    parser = argparse.ArgumentParser(description="Visual Study mode")
    parser.add_argument("command", choices=["story", "make", "direct", "review", "revise", "render"])
    parser.add_argument("--dir", required=True)
    parser.add_argument("--topic", default="")
    parser.add_argument("--provider", default="claude")
    parser.add_argument("--category", default="explainer")
    parser.add_argument("--notes", default="")
    parser.add_argument("--length", default="quick", choices=list(LENGTHS))
    parser.add_argument("--quality", default="looks", choices=list(REVIEW_ROUNDS))
    args = parser.parse_args(argv)
    project = Path(args.dir).resolve()
    project.mkdir(parents=True, exist_ok=True)
    started = time.time()
    say = lambda text: print(f"[{time.time() - started:5.0f}s] {text}", flush=True)
    board = project / "storyboard.json"
    if args.command in ("story", "make") and not board.is_file():
        story = generate_study_storyboard(args.provider, args.topic, length=args.length, category=args.category, notes=args.notes, say=say)
        board.write_text(json.dumps(story, indent=1, ensure_ascii=False), encoding="utf-8")
        say(f"{story['workingTitle']} ({story['wordCount']} words, {story['studyLook']})\n" + "\n".join(f"  {i + 1}. {s['narration']}" for i, s in enumerate(story["scenes"])))
    if args.command == "story":
        return 0
    story = json.loads(board.read_text(encoding="utf-8"))
    timing = record(story, project, speech_rate=SPEECH_RATE)
    if args.command == "review":
        print(json.dumps(criticise(project / "stage", args.provider, say), indent=1, ensure_ascii=False))
        return 0
    cover = 0.6
    if args.command in ("make", "direct"):
        _, made = direct_study_stage(args.provider, project, story, timing, quality=args.quality, say=say)
        cover = made["cover"]
        say(json.dumps({k: made[k] for k in ("notes", "cost", "turns", "word")}, ensure_ascii=False))
    elif args.command == "revise":
        report = revise(project, args.notes, provider=args.provider, say=say)
    elif args.command == "render":
        report = check(project / "stage")
    if args.command in ("revise", "render"):
        place_sounds(project, timing, report["sounds"], music=story.get("studyMusic") or "", ambience=report["ambience"], music_end=story.get("studyMusicEnd") or "")
        cover = _cover(report)
    out = project / "study.mp4"
    explainer_anim_skills.render_study(project / "stage", timing, out, out.with_suffix(".png"), quality=args.quality, cover=cover, title=story.get("workingTitle") or "")
    say(f"Finished: {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
