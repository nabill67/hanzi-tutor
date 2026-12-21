"""Hanzi — AI Mandarin tutor for Chapter 1 (你好).

Run:  python app.py   then open http://127.0.0.1:5000
Set DEEPSEEK_API_KEY in a .env file (see .env.example) for the real AI tutor;
without it the app runs in offline mode with a rule-based tutor.
"""
import hashlib
import json
import os
import random
import re
import sqlite3
import unicodedata
from datetime import datetime, timedelta
from pathlib import Path

import requests
from dotenv import load_dotenv
from flask import Flask, abort, g, jsonify, render_template, request, send_file

import bkt
import dialogue
import rag

ROOT = Path(__file__).resolve().parent
load_dotenv(ROOT / ".env")

DEEPSEEK_API_KEY = os.getenv("DEEPSEEK_API_KEY", "").strip()
DEEPSEEK_MODEL = os.getenv("DEEPSEEK_MODEL", "deepseek-chat")
DEEPSEEK_BASE_URL = os.getenv("DEEPSEEK_BASE_URL", "https://api.deepseek.com").rstrip("/")
DB_PATH = Path(os.getenv("HANZI_DB", ROOT / "data" / "hanzi.db"))
TTS_CACHE = ROOT / "data" / "tts_cache"

app = Flask(__name__)

# ---------------------------------------------------------------- vocabulary

TONE_MARKS = {
    "ā": ("a", 1), "á": ("a", 2), "ǎ": ("a", 3), "à": ("a", 4),
    "ē": ("e", 1), "é": ("e", 2), "ě": ("e", 3), "è": ("e", 4),
    "ī": ("i", 1), "í": ("i", 2), "ǐ": ("i", 3), "ì": ("i", 4),
    "ō": ("o", 1), "ó": ("o", 2), "ǒ": ("o", 3), "ò": ("o", 4),
    "ū": ("u", 1), "ú": ("u", 2), "ǔ": ("u", 3), "ù": ("u", 4),
    "ǖ": ("ü", 1), "ǘ": ("ü", 2), "ǚ": ("ü", 3), "ǜ": ("ü", 4),
}


def syllable_tone(syl):
    for ch in syl:
        if ch in TONE_MARKS:
            return TONE_MARKS[ch][1]
    return 0  # neutral tone


def toneless(text):
    out = "".join(TONE_MARKS.get(c, (c,))[0] for c in text.lower())
    out = unicodedata.normalize("NFD", out)
    return "".join(c for c in out if not unicodedata.combining(c)).replace("ü", "v")


def spoken_tones(tones):
    """Apply third-tone sandhi: a 3rd tone before another 3rd tone is said as a 2nd."""
    spoken = list(tones)
    for i in range(len(spoken) - 1):
        if spoken[i] == 3 and spoken[i + 1] == 3:
            spoken[i] = 2
    return spoken


def load_vocab():
    vocab = json.loads((ROOT / "data" / "vocab.json").read_text(encoding="utf-8"))
    for v in vocab:
        v["syllables"] = v["pinyin"].split()
        v["tones"] = [syllable_tone(s) for s in v["syllables"]]
        v["spoken_tones"] = spoken_tones(v["tones"])
        v["plain"] = toneless(v["pinyin"]).replace(" ", "")
    return vocab


VOCAB = load_vocab()
VOCAB_BY_CH = {v["ch"]: v for v in VOCAB}
STROKE_CHARS = {chr(int(p.stem, 16)) for p in (ROOT / "static" / "strokes").glob("*.json")}
CHAPTER_TEXT = (ROOT / "data" / "chapter1.md").read_text(encoding="utf-8")
DIALOGUES = dialogue.build_dialogues(CHAPTER_TEXT, VOCAB_BY_CH)   # Talk game scenes
RAG_CHUNKS = rag.build_chunks(CHAPTER_TEXT, VOCAB)
RAG_INDEX = rag.BM25Index(RAG_CHUNKS)
RAG_TOP_K = 5

# ---------------------------------------------------------------- database


def db():
    if "db" not in g:
        g.db = sqlite3.connect(DB_PATH)
        g.db.row_factory = sqlite3.Row
    return g.db


@app.teardown_appcontext
def close_db(_exc):
    conn = g.pop("db", None)
    if conn is not None:
        conn.close()


def init_db():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(DB_PATH) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS students (
                id INTEGER PRIMARY KEY,
                name TEXT UNIQUE NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS events (
                id INTEGER PRIMARY KEY,
                student_id INTEGER NOT NULL REFERENCES students(id),
                kind TEXT NOT NULL,
                word TEXT,
                correct INTEGER,
                detail TEXT,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_events_student ON events(student_id, created_at);
            """
        )


def student_name():
    raw = (request.args.get("student") or (request.get_json(silent=True) or {}).get("student") or "").strip()
    return raw[:40] or "Student"


def student_id(name):
    conn = db()
    row = conn.execute("SELECT id FROM students WHERE name = ?", (name,)).fetchone()
    if row:
        return row["id"]
    cur = conn.execute(
        "INSERT INTO students (name, created_at) VALUES (?, ?)", (name, datetime.now().isoformat(timespec="seconds"))
    )
    conn.commit()
    return cur.lastrowid


def word_stats(sid):
    """Per-word attempts/correct counts per activity kind."""
    stats = {}
    rows = db().execute(
        "SELECT word, kind, COUNT(*) AS n, SUM(correct) AS c, MAX(created_at) AS last "
        "FROM events WHERE student_id = ? AND word IS NOT NULL AND correct IS NOT NULL GROUP BY word, kind",
        (sid,),
    ).fetchall()
    for r in rows:
        s = stats.setdefault(r["word"], {"attempts": 0, "correct": 0, "last": "", "by_kind": {}})
        s["attempts"] += r["n"]
        s["correct"] += r["c"] or 0
        s["last"] = max(s["last"], r["last"])
        s["by_kind"][r["kind"]] = {"attempts": r["n"], "correct": r["c"] or 0}
    return stats


def knowledge(sid):
    """Bayesian Knowledge Tracing over the student's whole history, oldest first."""
    rows = db().execute(
        "SELECT word, kind, correct, detail FROM events WHERE student_id = ? AND word IS NOT NULL ORDER BY id", (sid,)
    ).fetchall()

    def evidence_kind(r):
        # an answer chosen after opening the hint is easier to guess, so it is weaker evidence
        if r["kind"] == "quiz" and r["detail"] and '"hint": true' in r["detail"]:
            return "quiz_hint"
        return r["kind"]

    return bkt.trace((r["word"], evidence_kind(r), r["correct"]) for r in rows if r["word"] in VOCAB_BY_CH)


def weak_words(sid, limit=6, known=None):
    """Practised words the student most likely doesn't know yet (lowest P(known) first)."""
    known = known if known is not None else knowledge(sid)
    ranked = sorted((s["p"], w) for w, s in known.items() if s["attempts"] and s["p"] < bkt.MASTERY)
    return [w for _, w in ranked[:limit]]


# ---------------------------------------------------------------- DeepSeek


class AIUnavailable(Exception):
    pass


def deepseek_json(messages, temperature=0.7, max_tokens=900):
    if not DEEPSEEK_API_KEY:
        raise AIUnavailable("no DEEPSEEK_API_KEY set")
    try:
        r = requests.post(
            f"{DEEPSEEK_BASE_URL}/chat/completions",
            headers={"Authorization": f"Bearer {DEEPSEEK_API_KEY}", "Content-Type": "application/json"},
            json={
                "model": DEEPSEEK_MODEL,
                "messages": messages,
                "temperature": temperature,
                "max_tokens": max_tokens,
                "response_format": {"type": "json_object"},
            },
            timeout=45,
        )
    except requests.RequestException as e:
        raise AIUnavailable(f"network error: {e.__class__.__name__}") from e
    if r.status_code != 200:
        raise AIUnavailable(f"DeepSeek returned HTTP {r.status_code}")
    try:
        return json.loads(r.json()["choices"][0]["message"]["content"])
    except (KeyError, IndexError, ValueError) as e:
        raise AIUnavailable("DeepSeek reply was not valid JSON") from e


def vocab_table():
    return "\n".join(f"{v['ch']} | {v['pinyin']} | {v['meaning']} | {v['malay']}" for v in VOCAB)


def retrieve(message, history=()):
    """RAG step: find the Chapter 1 pieces most relevant to the question.

    The previous user turn is added so follow-ups ("and the second one?") still
    find the right material, and a vocabulary word recognised from English or
    pinyin is added as its characters.
    """
    previous = next((t.get("text", "") for t in reversed(history) if t.get("role") == "user"), "")
    word = find_word(message)
    query = " ".join([message, str(previous)[:200], word["ch"] if word else ""])
    return RAG_INDEX.search(query, k=RAG_TOP_K)


# ---------------------------------------------------------------- actions

ALLOWED_TABS = {"chatbot", "character", "quiz", "game", "progress"}


def clean_actions(actions):
    """Keep only the action types the page knows; the AI never gets anything destructive."""
    cleaned = []
    for a in actions if isinstance(actions, list) else []:
        if not isinstance(a, dict):
            continue
        t = a.get("type")
        text = str(a.get("text", ""))[:30]
        if t == "open_tab" and a.get("tab") in ALLOWED_TABS:
            cleaned.append({"type": "open_tab", "tab": a["tab"]})
        elif t in ("draw", "show_pinyin"):
            chars = "".join(c for c in text if c in STROKE_CHARS)[:6]
            if chars:
                cleaned.append({"type": t, "text": chars})
        elif t == "speak" and re.search(r"[㐀-鿿]", text):
            cleaned.append({"type": "speak", "text": text})
        elif t == "practice" and text in VOCAB_BY_CH:
            cleaned.append({"type": "practice", "text": text})
        elif t in ("start_quiz", "start_game"):
            cleaned.append({"type": t})
        if len(cleaned) >= 6:
            break
    return cleaned


def teach_actions(word):
    return [
        {"type": "open_tab", "tab": "character"},
        {"type": "draw", "text": word},
        {"type": "show_pinyin", "text": word},
        {"type": "speak", "text": word},
    ]


# ---------------------------------------------------------------- chat

CHAT_SYSTEM = """You are Hanzi, a warm, encouraging Mandarin tutor inside a web app for Malaysian university students studying Chapter 1 (你好) of "Comprehensive Modern Mandarin Language 1". Students write in English or Malay, sometimes in pinyin without tone marks.

Answer from the retrieved Chapter 1 sources below, which were selected for this question. If they don't cover the question, say so briefly and steer back to Chapter 1 — don't invent material. Always give Chinese with pinyin (tone marks) and English; add Malay when it helps. Keep replies under 120 words, friendly and concrete, with a short example sentence from the sources when teaching a word. Students may misspell pinyin (e.g. "xiaosheng"): work out the closest Chapter 1 word and gently correct the spelling.

The app has five tabs: chatbot, character (stroke-order whiteboard + pronunciation practice), quiz, game (drag-and-match), progress. An animated brush cursor performs your actions on screen. Respond ONLY with a JSON object:
{"reply": "<your message>", "actions": [<zero or more actions>], "sources": ["<ids of the sources you used, e.g. S1>"]}

Available actions (use none when just chatting):
- {"type": "open_tab", "tab": "chatbot|character|quiz|game|progress"}
- {"type": "draw", "text": "<Chinese characters from the vocabulary>"}   writes them stroke by stroke (opens the character tab itself)
- {"type": "show_pinyin", "text": "<same characters>"}   shows pinyin and meaning under drawn characters
- {"type": "speak", "text": "<Chinese text>"}   plays the pronunciation
- {"type": "practice", "text": "<one vocabulary word>"}   opens speaking practice so the student can record themselves and get tone feedback
- {"type": "start_quiz"}   opens a fresh quiz
- {"type": "start_game"}   opens the matching game
When teaching a word use draw + show_pinyin + speak. When the student wants to practise pronunciation or tones use practice. Never invent other action types. Words the app can draw, speak and practise: {words}

=== Retrieved Chapter 1 sources ===
{context}
"""


def mastery_note(sid):
    """Knowledge-tracing summary the tutor sees, so it can adapt to this student."""
    known = knowledge(sid)
    weak = weak_words(sid, known=known)
    mastered = [w for w, s in known.items() if s["p"] >= bkt.MASTERY]
    note = ""
    if weak:
        note += "\nThis student's least-known words (Bayesian Knowledge Tracing, P(known)): " + ", ".join(
            f"{w} {known[w]['p']:.0%}" for w in weak) + ". Revisit them when relevant."
    if mastered:
        note += "\nAlready mastered (no need to re-teach unless asked): " + ", ".join(mastered[:15]) + "."
    return note


def chat_with_deepseek(message, history, sid, hits):
    system = (CHAT_SYSTEM.replace("{words}", ", ".join(v["ch"] for v in VOCAB))
              .replace("{context}", rag.format_context(hits) or "(nothing relevant found)"))
    system += mastery_note(sid)
    messages = [{"role": "system", "content": system}]
    for turn in history[-10:]:
        role = "assistant" if turn.get("role") == "bot" else "user"
        content = str(turn.get("text", ""))[:1000]
        if content:
            messages.append({"role": role, "content": content})
    messages.append({"role": "user", "content": message})
    data = deepseek_json(messages)
    reply = str(data.get("reply", "")).strip() or "Sorry, I didn't catch that — could you rephrase?"
    cited = data.get("sources") if isinstance(data.get("sources"), list) else []
    used = []
    for ref in cited:
        m = re.fullmatch(r"\[?S(\d+)\]?", str(ref).strip())
        if m and 1 <= int(m.group(1)) <= len(hits) and hits[int(m.group(1)) - 1] not in used:
            used.append(hits[int(m.group(1)) - 1])
    return reply, clean_actions(data.get("actions", [])), used


def find_word(text):
    """Best Chapter 1 word mentioned in text, by characters, pinyin or English meaning."""
    hits = [v for v in VOCAB if v["ch"] in text]
    if hits:
        return max(hits, key=lambda v: len(v["ch"]))
    plain = toneless(text)
    letters = re.sub(r"[^a-zv]", "", plain)
    words = re.findall(r"[a-zv]+", plain)
    multi = [v for v in VOCAB if len(v["syllables"]) > 1 and v["plain"] in letters]
    if multi:
        return max(multi, key=lambda v: len(v["plain"]))
    single = [v for v in VOCAB if len(v["syllables"]) == 1 and v["plain"] in words]
    if single:
        return single[0]
    best, best_len = None, 0
    for v in VOCAB:
        for sense in re.split(r"[;()/]", v["meaning"].lower()):
            sense = sense.strip()
            if len(sense) > max(2, best_len) and re.search(rf"\b{re.escape(sense)}\b", text.lower()):
                best, best_len = v, len(sense)
    return best


def chat_offline(message):
    t = message.lower()
    word = find_word(message)
    if any(k in t for k in ("quiz", "test me", "kuiz")):
        return "Let's test what you remember from Chapter 1 — opening a fresh quiz.", [{"type": "start_quiz"}]
    if any(k in t for k in ("game", "play", "main")):
        return "Let's play! Drag each character onto its meaning.", [{"type": "start_game"}]
    if any(k in t for k in ("progress", "my score", "how am i doing", "kemajuan")):
        return "Here's your progress so far.", [{"type": "open_tab", "tab": "progress"}]
    if word and any(k in t for k in ("pronounce", "practice", "practise", "speak", "say it", "tone", "sebut")):
        return (
            f"Let's practise {word['ch']} ({word['pinyin']}). Press Listen, then Record and say it — I'll check your tones.",
            [{"type": "practice", "text": word["ch"]}],
        )
    phrase = max(re.findall(r"[㐀-鿿]+", message), key=len, default="")
    if len(phrase) > 1 and phrase not in VOCAB_BY_CH and all(c in STROKE_CHARS for c in phrase):
        parts = []
        for c in phrase:
            v = VOCAB_BY_CH.get(c)
            parts.append(f"{c} {v['pinyin']} = {v['meaning']}" if v else c)
        return f"{phrase} — " + "; ".join(parts) + ". Watch the whiteboard.", teach_actions(phrase)
    if word:
        reply = f"{word['ch']} ({word['pinyin']}) — “{word['meaning']}” (Malay: {word['malay']}). Watch the brush and listen."
        if word["spoken_tones"] != word["tones"]:
            reply += " Note the tone change: two 3rd tones in a row — the first is said as a 2nd tone."
        return reply, teach_actions(word["ch"])
    if any(k in t for k in ("hello", "hi", "hai", "helo")):
        return "你好 (nǐ hǎo)! I'm Hanzi, your Chapter 1 tutor. Ask me to teach a word, quiz you, or practise your tones.", []
    return (
        "I can help with any Chapter 1 word — try “teach me 你好吗”, “how do you say thank you”, “practise 谢谢”, or “quiz me”.",
        [],
    )


# ---------------------------------------------------------------- agent mode
# An observe-act loop: each call shows DeepSeek the goal, the steps taken so far
# and what is on screen now, and it chooses ONE next step. The page performs it
# with the brush cursor, reads the screen again and calls back, until "done".

AGENT_MAX_STEPS = 8
AGENT_SKILLS = {"draw", "speak", "show_pinyin"}

AGENT_SYSTEM = """You are Hanzi, a Mandarin tutor for Chapter 1 (你好), acting as an agent inside the tutor web app. You operate the app through its animated brush cursor, one step at a time, to do what the student asked. After every step you are shown the new screen, so read it before deciding.

Each turn, respond ONLY with JSON:
{"thought": "<why this step, max 20 words, shown to the student>", "action": <one action>}

Actions:
- {"type": "click", "id": <element id>}   click a tab or button from the screen's element list
- {"type": "select", "id": <element id>, "value": "<one of that element's options>"}   choose in a dropdown
- {"type": "skill", "skill": {"type": "draw" | "speak" | "show_pinyin", "text": "<Chinese>"}}   built-in skills, for phrases that are not in the word list (e.g. 你好吗)
- {"type": "done", "reply": "<final message to the student, under 100 words>"}

Write the reply in English, or in Malay if the student wrote in Malay. Use Chinese only for the words you teach, always with pinyin.

How the app works:
- Tabs: chatbot, character, quiz, game, progress. Opening a tab shows it on the right.
- Character tab: "Word to practise" dropdown chooses the word; "Write it" writes it stroke by stroke on the whiteboard; "Listen" / "Slow" play it.
- Progress tab: read the tiles, the Tones panel (accuracy per tone), "Words to review" and the word table. In "Words to review", "Teach" already writes the word, shows its pinyin and plays it; "Practise" already opens pronunciation practice and plays it. Don't repeat those afterwards.
- Quiz tab: "New quiz" makes questions targeting weak words.
- Game tab: "Match words" (drag characters to meanings) and "Talk" (cartoon role-play of the Chapter 1 dialogues). In Talk you may pick the role and press a scene's Start button; the student builds and speaks every reply themselves.
- The app has NO way to delete, clear or reset progress or data. If asked to, reply with done straight away saying it can't be done here — don't search for it.

Rules:
- Use only element ids from the CURRENT screen list. Read the screen text for facts (scores, weakest tone, words to review) instead of guessing.
- If the request needs no app action (a plain question), reply with done straight away, using the sources below.
- Don't click something that only repeats what the previous step already did.
- Use as few steps as possible and finish with done once the goal is reached. You have at most {max_steps} steps.
- Never answer quiz questions, play the matching game, or press Record for the student; set things up and tell them it is their turn.
- If a step failed or the screen is not what you expected, adapt instead of repeating it.

=== Retrieved Chapter 1 sources ===
{context}
"""


def agent_screen_text(screen):
    lines = [f"Open tab: {screen.get('tab') or 'chatbot only'}"]
    for e in screen.get("elements", [])[:80]:
        if not isinstance(e, dict):
            continue
        desc = f"[{e.get('id')}] {e.get('kind')} \"{str(e.get('label', ''))[:60]}\""
        if e.get("context"):
            desc += f" (in: {str(e['context'])[:80]})"
        if e.get("value"):
            desc += f" value={str(e['value'])[:20]}"
        if e.get("options"):
            desc += " options: " + ", ".join(str(o)[:12] for o in e["options"][:70])
        if e.get("active"):
            desc += " [current]"
        lines.append(desc)
    text = str(screen.get("text", ""))[:3500]
    return "\n".join(lines) + "\n\nVisible text:\n" + (text or "(none)")


def validate_agent_action(action, screen, step_no):
    if not isinstance(action, dict):
        return None, "the action was not an object"
    kind = action.get("type")
    elements = {str(e.get("id")): e for e in screen.get("elements", []) if isinstance(e, dict)}
    target = str(action.get("id", "")).strip("[] ")  # the model may write 12, "12" or "[12]"
    if kind == "done":
        reply = str(action.get("reply", "")).strip()[:1200]
        return {"type": "done", "reply": reply or "Done!"}, None
    if step_no > AGENT_MAX_STEPS:
        return {"type": "done", "reply": "I've used all my steps for this request — here's how far I got."}, None
    if kind == "click":
        el = elements.get(target)
        if not el:
            return None, f"element {action.get('id')} is not on the current screen"
        if el.get("kind") == "select":
            return None, f"element {el['id']} is a dropdown: use select with a value"
        return {"type": "click", "id": el["id"]}, None
    if kind == "select":
        el = elements.get(target)
        value = str(action.get("value", ""))
        if not el or el.get("kind") != "select":
            return None, f"element {action.get('id')} is not a dropdown on the current screen"
        if value not in [str(o) for o in el.get("options", [])]:
            return None, f"'{value}' is not one of that dropdown's options"
        return {"type": "select", "id": el["id"], "value": value}, None
    if kind == "skill":
        skill = action.get("skill") if isinstance(action.get("skill"), dict) else {}
        cleaned = clean_actions([skill]) if skill.get("type") in AGENT_SKILLS else []
        if not cleaned:
            return None, "skills are draw, speak or show_pinyin with Chapter 1 Chinese text"
        return {"type": "skill", "skill": cleaned[0]}, None
    return None, f"unknown action type '{kind}'"


@app.post("/api/agent/step")
def agent_step():
    body = request.get_json(silent=True) or {}
    goal = str(body.get("goal", "")).strip()[:500]
    screen = body.get("screen") if isinstance(body.get("screen"), dict) else {}
    steps = [s for s in body.get("steps", []) if isinstance(s, dict)][-AGENT_MAX_STEPS:] if isinstance(body.get("steps"), list) else []
    history = [t for t in body.get("history", []) if isinstance(t, dict)][-4:] if isinstance(body.get("history"), list) else []
    if not goal:
        return jsonify({"error": "empty goal"}), 400
    if not DEEPSEEK_API_KEY:
        return jsonify({"error": "Agent mode needs a DeepSeek key in .env"}), 503
    sid = student_id(student_name())

    hits = retrieve(goal, history)[:3]
    system = (AGENT_SYSTEM.replace("{max_steps}", str(AGENT_MAX_STEPS))
              .replace("{context}", rag.format_context(hits) or "(nothing relevant found)")) + mastery_note(sid)
    done_so_far = "\n".join(
        f"{i}. {str(s.get('thought', ''))[:120]} -> {json.dumps(s.get('action'), ensure_ascii=False)[:160]} -> {str(s.get('result', ''))[:200]}"
        for i, s in enumerate(steps, 1)) or "(none yet)"
    recent = "\n".join(f"{'Hanzi' if t.get('role') == 'bot' else 'Student'}: {str(t.get('text', ''))[:300]}" for t in history)
    user = (f"Recent chat:\n{recent or '(none)'}\n\nStudent's request: {goal}\n\n"
            f"Steps so far:\n{done_so_far}\n\nStep {len(steps) + 1} of at most {AGENT_MAX_STEPS}. Current screen:\n"
            + agent_screen_text(screen))
    try:
        data = deepseek_json([{"role": "system", "content": system}, {"role": "user", "content": user}],
                             temperature=0.2, max_tokens=500)
    except AIUnavailable as e:
        return jsonify({"error": str(e)}), 503
    action, error = validate_agent_action(data.get("action"), screen, len(steps) + 1)
    return jsonify({
        "thought": str(data.get("thought", "")).strip()[:200],
        "action": action,
        "error": error,
        "proposed": data.get("action") if error else None,
        "sources": [{"title": h["title"], "text": h["text"]} for h in hits] if action and action["type"] == "done" else [],
    })


# ---------------------------------------------------------------- quiz

TONE_LABELS = {1: "1st tone (high, flat)", 2: "2nd tone (rising)", 3: "3rd tone (dipping)", 4: "4th tone (falling)"}

QUIZ_SYSTEM = """You write multiple-choice quiz questions for students of Chapter 1 (你好) of a Mandarin course. Use only the Chapter 1 material below. Respond ONLY with JSON:
{"questions": [{"type": "meaning|pinyin|character|tone|fill_blank", "word": "<vocabulary word tested, exactly as listed>", "prompt": "<question in English>", "display": "<Chinese text to show large, or empty>", "display_pinyin": "<fill_blank only: the display sentence in pinyin with tone marks, ___ kept>", "options": ["<4 distinct options>"], "options_pinyin": ["<fill_blank only: pinyin of each option>"], "answer": "<copied exactly from options>", "hint": "<a clue for a beginner that helps without giving the answer away>", "explanation": "<one or two sentences: why, with pinyin and an example from the chapter>"}]}

Question types:
- meaning: show the Chinese, ask what it means (options in English).
- pinyin: show the Chinese, ask for the correct pinyin with tone marks (wrong options differ by tone or sound).
- character: give the English meaning, ask which Chinese is correct.
- tone: show a one-syllable word, ask which tone it has; options must be exactly: "1st tone (high, flat)", "2nd tone (rising)", "3rd tone (dipping)", "4th tone (falling)".
- fill_blank: a sentence from the chapter dialogues with the word replaced by ___, options in Chinese.
Mix the types. Distractors must be plausible Chapter 1 items. Exactly one option is correct.
Hints must never contain the answer or its pinyin: point to where the word appears in the dialogues, what situation it is used in, or what it sounds like.

=== Vocabulary (characters | pinyin | English | Malay) ===
{vocab}

=== Retrieved Chapter 1 material for these words ===
{context}
"""


def pick_quiz_words(sid, n):
    """Half the quiz targets the least-known words (BKT); the rest are words not yet mastered."""
    known = knowledge(sid)
    weak = weak_words(sid, limit=max(1, n // 2), known=known)
    rest = [v["ch"] for v in VOCAB if v["ch"] not in weak and known.get(v["ch"], {}).get("p", 0) < bkt.MASTERY]
    if len(rest) < n:
        rest += [v["ch"] for v in VOCAB if v["ch"] not in weak and v["ch"] not in rest]
    random.shuffle(rest)
    return weak + rest[: n - len(weak)]


def valid_question(q):
    if not isinstance(q, dict):
        return False
    opts = q.get("options")
    if not (isinstance(opts, list) and len(opts) == 4 and all(isinstance(o, str) and o.strip() for o in opts)):
        return False
    if len(set(opts)) != 4 or q.get("answer") not in opts or not str(q.get("prompt", "")).strip():
        return False
    v = VOCAB_BY_CH.get(q.get("word"))
    if not v:
        return False
    kind = q.get("type")
    if kind == "character" and q["answer"] != v["ch"]:
        return False
    if kind == "pinyin" and q["answer"].replace(" ", "") != v["pinyin"].replace(" ", ""):
        return False
    if kind == "tone":
        if len(v["tones"]) != 1 or v["tones"][0] == 0 or q["answer"] != TONE_LABELS[v["tones"][0]]:
            return False
    return kind in ("meaning", "pinyin", "character", "tone", "fill_blank")


def local_question(word):
    v = VOCAB_BY_CH[word]
    others = [o for o in VOCAB if o["ch"] != word]
    random.shuffle(others)
    kinds = ["meaning", "pinyin", "character"]
    if len(v["tones"]) == 1 and v["tones"][0]:
        kinds.append("tone")
    kind = random.choice(kinds)
    if kind == "tone":
        answer = TONE_LABELS[v["tones"][0]]
        return {
            "type": "tone", "word": word, "prompt": f"Which tone does {word} have?", "display": word,
            "options": list(TONE_LABELS.values()), "answer": answer,
            "explanation": f"{word} is {v['pinyin']} — {answer}. It means “{v['meaning']}”.",
        }
    field, prompt, display = {
        "meaning": ("meaning", f"What does {word} mean?", word),
        "pinyin": ("pinyin", f"How is {word} pronounced?", word),
        "character": ("ch", f"Which one means “{v['meaning']}”?", ""),
    }[kind]
    options = [v[field]]
    for o in others:
        if o[field] not in options:
            options.append(o[field])
        if len(options) == 4:
            break
    random.shuffle(options)
    return {
        "type": kind, "word": word, "prompt": prompt, "display": display, "options": options, "answer": v[field],
        "explanation": f"{word} ({v['pinyin']}) means “{v['meaning']}” — Malay: {v['malay']}.",
    }


def quiz_with_deepseek(words):
    hits, seen = [], set()
    for w in words:  # RAG: the dialogue lines and notes that use each quiz word
        for h in RAG_INDEX.search(w, k=3):
            if h["id"] not in seen and not h["id"].startswith("Word "):
                seen.add(h["id"])
                hits.append(h)
    system = QUIZ_SYSTEM.replace("{vocab}", vocab_table()).replace("{context}", rag.format_context(hits[:10]))
    ask = f"Write {len(words)} questions, one for each of these words, in this order: {', '.join(words)}."
    data = deepseek_json(
        [{"role": "system", "content": system}, {"role": "user", "content": ask}], temperature=0.9, max_tokens=2500
    )
    return [q for q in data.get("questions", []) if valid_question(q)]


# ---------------------------------------------------------------- routes


@app.route("/")
def index():
    return render_template("index.html", vocab=VOCAB)


@app.get("/api/status")
def status():
    return jsonify({"ai": bool(DEEPSEEK_API_KEY), "model": DEEPSEEK_MODEL if DEEPSEEK_API_KEY else None})


@app.post("/api/chat")
def chat():
    body = request.get_json(silent=True) or {}
    message = str(body.get("message", "")).strip()[:1000]
    if not message:
        return jsonify({"error": "empty message"}), 400
    history = [t for t in body.get("history", []) if isinstance(t, dict)] if isinstance(body.get("history"), list) else []
    sid = student_id(student_name())
    hits = retrieve(message, history)
    try:
        reply, actions, sources = chat_with_deepseek(message, history, sid, hits)
        source, note = "deepseek", None
    except AIUnavailable as e:
        if DEEPSEEK_API_KEY:
            app.logger.warning("DeepSeek unavailable, answered offline: %s", e)
        reply, actions = chat_offline(message)
        sources = hits[:2] if find_word(message) else []
        source, note = "offline", str(e)
    return jsonify({
        "reply": reply, "actions": actions, "source": source, "note": note,
        "sources": [{"title": h["title"], "text": h["text"]} for h in sources],
        "retrieved": [{"title": h["title"], "score": h["score"]} for h in hits],
    })


@app.get("/api/retrieve")
def retrieve_debug():
    """Shows what the RAG step finds for a question, e.g. /api/retrieve?q=how do I say thank you"""
    q = (request.args.get("q") or "").strip()[:300]
    return jsonify({"query": q, "chunks": len(RAG_CHUNKS), "results": retrieve(q) if q else []})


# Pinyin first: each question is shown according to how well the student knows
# that word (BKT P(known)): pinyin only, then pinyin + characters, then characters.
QUIZ_LEVELS = ((0.4, "pinyin"), (0.8, "both"), (1.01, "hanzi"))
TONE_WORDS = re.compile(r"\b(1st|2nd|3rd|4th|first|second|third|fourth|flat|rising|dipping|falling)\b", re.I)


def quiz_level(p):
    return next(name for limit, name in QUIZ_LEVELS if p < limit)


def initial_sound(pinyin):
    m = re.match(r"(zh|ch|sh|[bpmfdtnlgkhjqxrzcsyw])", toneless(pinyin))
    return m.group(1) if m else toneless(pinyin)[:1]


def dialogue_with(ch):
    return next((c.title.split(" (")[0] for c in RAG_CHUNKS if c.id.startswith("Dialogue") and ch in c.text), None)


def local_hint(q, v):
    kind, where = q["type"], dialogue_with(v["ch"])
    if kind == "meaning":
        hint = f"The English starts with “{v['meaning'][0].upper()}…”."
        return hint + (f" You'll find it in {where}." if where else "")
    if kind == "pinyin":
        return f"It has {len(v['syllables'])} syllable{'s' if len(v['syllables']) > 1 else ''}. Press ▶ Listen and follow the pitch of each one."
    if kind == "character":
        return (f"It has {len(v['syllables'])} syllable{'s' if len(v['syllables']) > 1 else ''} and starts with the sound "
                f"“{initial_sound(v['pinyin'])}…”.")
    if kind == "tone":
        return "Press ▶ Listen: does the voice stay high, rise, dip down and up, or fall?"
    return f"The missing word means “{v['meaning']}”."


def good_hint(hint, q, v):
    if not hint or len(hint) > 220:
        return False
    low, banned = hint.lower(), {str(q["answer"]).lower(), toneless(v["pinyin"]), v["pinyin"].lower()}
    if q["type"] != "meaning":
        banned.add(v["ch"])
    if q["type"] in ("tone", "pinyin") and TONE_WORDS.search(hint):
        return False
    return not any(b and b in low for b in banned)


def annotate_pinyin(text):
    """Adds pinyin after each Chapter 1 word in a hint, so pinyin-level learners can read it."""
    words = sorted(VOCAB_BY_CH, key=len, reverse=True)
    out, i = [], 0
    while i < len(text):
        w = next((w for w in words if text.startswith(w, i)), None)
        if w:
            after = text[i + len(w):i + len(w) + 2]
            out.append(w if after.startswith((" (", "(", "（")) else f"{w} ({VOCAB_BY_CH[w]['pinyin']})")
            i += len(w)
        else:
            out.append(text[i])
            i += 1
    return "".join(out)


def prepare_question(q, known):
    """Adds the pinyin forms, the student's script level for this word and a hint."""
    v = VOCAB_BY_CH[q["word"]]
    p = known.get(q["word"], {}).get("p", bkt.P_INIT)
    given = q.get("options_pinyin") if isinstance(q.get("options_pinyin"), list) and len(q.get("options_pinyin")) == 4 else []
    opts_py = []
    for i, o in enumerate(q["options"]):
        if o in VOCAB_BY_CH:
            opts_py.append(VOCAB_BY_CH[o]["pinyin"])
        elif re.search(r"[㐀-鿿]", o) and i < len(given):
            opts_py.append(str(given[i])[:40])
        else:
            opts_py.append(None)
    display = q.get("display") or ""
    if display == v["ch"]:
        display_py = v["pinyin"]
    elif q["type"] == "fill_blank" and q.get("display_pinyin"):
        display_py = str(q["display_pinyin"])[:200]
    else:
        display_py = None
    hint = str(q.get("hint", "")).strip()
    # tone questions always get the listening hint: AI hints there tend to name the tone
    hint = annotate_pinyin(hint) if q["type"] != "tone" and good_hint(hint, q, v) else local_hint(q, v)
    return {
        **q,
        "display_pinyin": display_py,
        "options_pinyin": opts_py,
        "word_pinyin": v["pinyin"],
        "meaning": v["meaning"],
        "level": quiz_level(p),
        "p_known": round(p, 3),
        "hint": hint,
    }


@app.get("/api/quiz")
def quiz():
    n = max(3, min(10, request.args.get("n", 5, type=int)))
    sid = student_id(student_name())
    words = pick_quiz_words(sid, n)
    questions, source, note = [], "offline", None
    try:
        questions = quiz_with_deepseek(words)
        source = "deepseek"
    except AIUnavailable as e:
        note = str(e)
    covered = {q["word"] for q in questions}
    for w in words:
        if len(questions) >= n:
            break
        if w not in covered:
            questions.append(local_question(w))
    random.shuffle(questions)
    known = knowledge(sid)
    return jsonify({"questions": [prepare_question(q, known) for q in questions[:n]], "source": source, "note": note})


@app.post("/api/events")
def add_event():
    body = request.get_json(silent=True) or {}
    kind = body.get("kind")
    if kind not in ("quiz", "game", "tone", "lesson", "talk"):
        return jsonify({"error": "unknown kind"}), 400
    word = body.get("word") if body.get("word") in VOCAB_BY_CH else None
    correct = body.get("correct")
    correct = None if correct is None else int(bool(correct))
    detail = json.dumps(body.get("detail"))[:2000] if body.get("detail") is not None else None
    sid = student_id(student_name())
    db().execute(
        "INSERT INTO events (student_id, kind, word, correct, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        (sid, kind, word, correct, detail, datetime.now().isoformat(timespec="seconds")),
    )
    db().commit()
    return jsonify({"ok": True})


@app.get("/api/progress")
def progress():
    name = student_name()
    sid = student_id(name)
    conn = db()
    totals = {
        r["kind"]: {"attempts": r["n"], "correct": r["c"] or 0}
        for r in conn.execute(
            "SELECT kind, COUNT(*) AS n, SUM(correct) AS c FROM events "
            "WHERE student_id = ? AND correct IS NOT NULL GROUP BY kind",
            (sid,),
        )
    }
    stats = word_stats(sid)
    known = knowledge(sid)
    words = []
    for v in VOCAB:
        s, k = stats.get(v["ch"]), known.get(v["ch"])
        p = k["p"] if k else bkt.P_INIT
        words.append({"ch": v["ch"], "pinyin": v["pinyin"], "meaning": v["meaning"], "status": bkt.status(k),
                      "p_known": round(p, 3), "p_next": round(bkt.p_correct(p), 3),
                      "history": k["history"] if k else [],
                      "attempts": s["attempts"] if s else 0, "correct": s["correct"] if s else 0,
                      "by_kind": s["by_kind"] if s else {}, "last": s["last"] if s else None})

    tone_by_expected = {t: {"attempts": 0, "correct": 0, "heard": {}} for t in (1, 2, 3, 4)}
    for r in conn.execute("SELECT detail FROM events WHERE student_id = ? AND kind = 'tone' AND detail IS NOT NULL", (sid,)):
        try:
            syllables = json.loads(r["detail"]).get("syllables", [])
        except (ValueError, AttributeError):
            continue
        for s in syllables:
            exp, heard = s.get("expected"), s.get("heard")
            if exp in tone_by_expected:
                bucket = tone_by_expected[exp]
                bucket["attempts"] += 1
                bucket["correct"] += int(exp == heard)
                if heard != exp and heard:
                    bucket["heard"][str(heard)] = bucket["heard"].get(str(heard), 0) + 1

    since = (datetime.now() - timedelta(days=13)).date().isoformat()
    per_day = {r["d"]: r["n"] for r in conn.execute(
        "SELECT substr(created_at, 1, 10) AS d, COUNT(*) AS n FROM events WHERE student_id = ? AND created_at >= ? GROUP BY d",
        (sid, since),
    )}
    days = [(datetime.now() - timedelta(days=i)).date().isoformat() for i in range(13, -1, -1)]
    recent = [dict(r) for r in conn.execute(
        "SELECT kind, word, correct, created_at FROM events WHERE student_id = ? ORDER BY id DESC LIMIT 12", (sid,)
    )]
    return jsonify({
        "student": name,
        "totals": totals,
        "words": words,
        "weak": weak_words(sid, known=known),
        "bkt": {"mastery": bkt.MASTERY, "p_init": bkt.P_INIT, "p_learn": bkt.P_LEARN,
                "evidence": {k: {"guess": g_, "slip": s_} for k, (g_, s_) in bkt.EVIDENCE.items()}},
        "tones": tone_by_expected,
        "activity": [{"day": d, "count": per_day.get(d, 0)} for d in days],
        "recent": recent,
    })


BOOK_AUDIO = ROOT / "data" / "book_audio"   # the textbook's dialogue recordings: dialogue1.mp3 … dialogue4.mp3


def book_audio_timings():
    """Start/end (seconds) of each line in the book recordings, from data/book_audio/timings.json."""
    path = BOOK_AUDIO / "timings.json"
    try:
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    except ValueError:
        app.logger.warning("data/book_audio/timings.json is not valid JSON; using the computer voice")
        return {}


@app.get("/api/dialogues")
def dialogues():
    """The four Chapter 1 dialogues as Talk game scenes (tiles, pinyin, tones per line).
    Scenes with a book recording and line timings play the real voices instead of text-to-speech."""
    timings = book_audio_timings()
    scenes = []
    for s in DIALOGUES:
        t = timings.get(str(s["id"]))
        has_audio = (BOOK_AUDIO / f"dialogue{s['id']}.mp3").exists()
        ok = has_audio and isinstance(t, list) and len(t) == len(s["lines"])
        scenes.append({**s, "book_audio": f"/api/book_audio/{s['id']}" if ok else None,
                       "lines": [{**line, "clip": t[i]} if ok else line for i, line in enumerate(s["lines"])]})
    return jsonify({"scenes": scenes})


@app.get("/api/book_audio/<int:n>")
def book_audio(n):
    path = BOOK_AUDIO / f"dialogue{n}.mp3"
    if not path.exists():
        abort(404)
    return send_file(path, mimetype="audio/mpeg", max_age=86400)


@app.get("/api/tts")
def tts():
    text = (request.args.get("text") or "").strip()
    if not text or len(text) > 40 or not re.search(r"[㐀-鿿]", text):
        abort(400)
    TTS_CACHE.mkdir(parents=True, exist_ok=True)
    slow = request.args.get("slow") == "1"
    key = hashlib.sha1(f"{text}|{slow}".encode("utf-8")).hexdigest()[:12]
    path = TTS_CACHE / f"{key}.mp3"
    if not path.exists():
        try:
            from gtts import gTTS

            gTTS(text, lang="zh-CN", slow=slow).save(str(path))
        except Exception as e:
            app.logger.warning("TTS failed for %r: %s", text, e)
            path.unlink(missing_ok=True)
            abort(503)
    return send_file(path, mimetype="audio/mpeg", max_age=86400)


init_db()

if __name__ == "__main__":
    mode = f"DeepSeek ({DEEPSEEK_MODEL})" if DEEPSEEK_API_KEY else "OFFLINE (no DEEPSEEK_API_KEY in .env)"
    port = int(os.getenv("PORT", 5000))
    print(f"Hanzi tutor — AI: {mode} · RAG over {len(RAG_CHUNKS)} Chapter 1 pieces\nOpen http://127.0.0.1:{port}")
    app.run(host="127.0.0.1", port=port, debug=False)
