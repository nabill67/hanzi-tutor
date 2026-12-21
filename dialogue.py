"""Chapter 1 dialogues as playable scenes for the Talk game.

Each line of the four textbook dialogues is turned into:
- word tiles (Chinese + pinyin) that the student drags into order,
- one pinyin syllable per character, with the tones as written and as spoken
  (third-tone sandhi applied), so the tone checker can grade the spoken line.
"""
import re
from itertools import product

# People in the dialogues: id, Chinese name, pinyin, English name
PEOPLE = {
    "陆曼": {"id": "luqman", "name": "陆曼", "pinyin": "Lùmàn", "en": "Luqman"},
    "李慧欣": {"id": "huixin", "name": "李慧欣", "pinyin": "Lǐ Huì Xīn", "en": "Li Hui Xin"},
    "西华": {"id": "siva", "name": "西华", "pinyin": "Xīhuá", "en": "Siva"},
}
NAMES = {"陆曼": "Lù màn", "李慧欣": "Lǐ Huì Xīn", "慧欣": "Huì Xīn", "西华": "Xī huá"}
EXTRA_WORDS = {"回家"}   # kept as one tile; not in the vocabulary list on its own

SCENES = {   # background and English setting for each dialogue
    1: {"background": "campus", "place": "On campus, meeting for the first time"},
    2: {"background": "cafe", "place": "At the campus café"},
    3: {"background": "park", "place": "In the park, early in the morning"},
    4: {"background": "street", "place": "On the street in the evening, going home"},
}

LINE_RE = re.compile(r"^(\S+?):\s*(.+?)\s*\((.+)\s+—\s+(.+)\)\s*$")
HEADING_RE = re.compile(r"^## Dialogue (\d+) — (.+?) \((.+)\)\s*$")
CJK = re.compile(r"[㐀-鿿]")
PUNCT = "，。！？、；：,.!?;: "

TONE_MARKS = {
    "ā": 1, "á": 2, "ǎ": 3, "à": 4, "ē": 1, "é": 2, "ě": 3, "è": 4,
    "ī": 1, "í": 2, "ǐ": 3, "ì": 4, "ō": 1, "ó": 2, "ǒ": 3, "ò": 4,
    "ū": 1, "ú": 2, "ǔ": 3, "ù": 4, "ǖ": 1, "ǘ": 2, "ǚ": 3, "ǜ": 4,
}
PLAIN = {c: b for b, cs in {"a": "āáǎà", "e": "ēéěè", "i": "īíǐì", "o": "ōóǒò", "u": "ūúǔù", "v": "ǖǘǚǜü"}.items() for c in cs}

INITIALS = ["zh", "ch", "sh", "b", "p", "m", "f", "d", "t", "n", "l", "g", "k", "h", "j", "q", "x", "r", "z", "c", "s", "y", "w", ""]
FINALS = ["iang", "iong", "uang", "ueng", "uai", "uan", "ian", "iao", "ing", "ang", "eng", "ong", "van",
          "ai", "ei", "ao", "ou", "an", "en", "er", "in", "un", "ia", "ie", "iu", "ua", "uo", "ue", "ui", "ve", "vn",
          "a", "o", "e", "i", "u", "v"]
SYLLABLES = {i + f for i in INITIALS for f in FINALS}


def plain(text):
    """Lower-case pinyin without tone marks, same length as the input."""
    return "".join(PLAIN.get(c, c) for c in text.lower())


def tone_of(syl):
    return next((TONE_MARKS[c] for c in syl if c in TONE_MARKS), 0)


def splits(word):
    """All ways to cut one pinyin word into syllables, longest syllables first."""
    p = plain(word)
    if not p:
        yield []
        return
    for n in range(min(6, len(p)), 0, -1):
        if p[:n] in SYLLABLES and sum(c in TONE_MARKS for c in word[:n]) <= 1:
            for rest in splits(word[n:]):
                yield [word[:n]] + rest


def syllabify(pinyin, count):
    """Cuts a pinyin sentence into exactly `count` syllables (one per character)."""
    words = [w for w in re.split(r"[^A-Za-zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü]+", pinyin) if w]
    options = [list(splits(w))[:6] for w in words]
    for combo in product(*options):
        if sum(len(c) for c in combo) == count:
            return [s.lower() for part in combo for s in part]
    raise ValueError(f"can't split {pinyin!r} into {count} syllables")


def spoken(tones, breaks):
    """Third-tone sandhi inside each phrase: a 3rd tone before another 3rd is said as a 2nd."""
    out = list(tones)
    for i in range(len(out) - 1):
        if out[i] == 3 and out[i + 1] == 3 and i not in breaks:
            out[i] = 2
    return out


def segment(text, dictionary):
    """Longest-match word segmentation of one phrase (no punctuation)."""
    longest = max(len(w) for w in dictionary)
    out, i = [], 0
    while i < len(text):
        for n in range(min(longest, len(text) - i), 0, -1):
            if text[i:i + n] in dictionary or n == 1:
                out.append(text[i:i + n])
                i += n
                break
    return out


def parse_line(speaker, zh, pinyin, en, dictionary, vocab_by_ch):
    chars = [c for c in zh if CJK.match(c)]
    sylls = syllabify(pinyin, len(chars))
    # phrase breaks (commas etc.): sandhi doesn't cross them, and tiles don't either
    breaks, n = set(), 0
    phrases = [p for p in re.split(f"[{re.escape(PUNCT)}]+", zh) if p]
    tiles = []
    for phrase in phrases:
        for w in segment(phrase, dictionary):
            py = " ".join(sylls[n:n + len(w)])
            v = vocab_by_ch.get(w)
            tiles.append({"zh": w, "pinyin": py, "meaning": v["meaning"] if v else None,
                          "vocab": w in vocab_by_ch, "name": w in NAMES})
            n += len(w)
        breaks.add(n - 1)
    tones = [tone_of(s) for s in sylls]
    return {
        "speaker": PEOPLE[speaker]["id"],
        "zh": zh, "pinyin": pinyin, "en": en,
        "syllables": sylls,
        "tones": tones,
        "spoken_tones": spoken(tones, breaks),
        "tiles": tiles,
        "words": sorted({t["zh"] for t in tiles if t["vocab"]}, key=zh.find),
    }


def build_dialogues(chapter_text, vocab_by_ch):
    dictionary = set(vocab_by_ch) | set(NAMES) | EXTRA_WORDS
    scenes, current = [], None
    for raw in chapter_text.splitlines():
        line = raw.strip()
        m = HEADING_RE.match(line)
        if m:
            num = int(m.group(1))
            current = {"id": num, "title": m.group(2), "title_en": m.group(3), **SCENES.get(num, {}), "lines": []}
            scenes.append(current)
            continue
        if line.startswith("## "):
            current = None
            continue
        m = LINE_RE.match(line)
        if current is not None and m and m.group(1) in PEOPLE:
            current["lines"].append(parse_line(*m.groups(), dictionary, vocab_by_ch))
    for s in scenes:
        s["people"] = [p for p in PEOPLE.values() if any(l["speaker"] == p["id"] for l in s["lines"])]
        if s["id"] == 4:   # Siva is introduced in Dialogue 4 but has no lines
            s["extras"] = [PEOPLE["西华"]]
    return scenes
