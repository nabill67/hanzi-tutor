# Hanzi — AI Mandarin Tutor (CSC649)

A Flask web app that tutors Chapter 1 (你好) of *Comprehensive Modern Mandarin Language 1*. A DeepSeek-powered chatbot answers in English, Malay or pinyin, and drives an animated brush cursor that opens tabs, writes characters stroke by stroke and plays pronunciation.

## Run it

```
pip install -r requirements.txt
copy .env.example .env        # then paste your DeepSeek key into .env
python app.py
```

Open http://127.0.0.1:5000 in Chrome or Edge (needed for microphone recording). Without a key the app still runs in offline mode with a rule-based tutor.

## Features

| Tab | What it does |
|---|---|
| Chatbot | RAG tutor: retrieves the relevant Chapter 1 pieces for each question, answers from them with DeepSeek and cites its sources. Replies come with on-screen actions the brush performs. |
| Character | Stroke-order whiteboard for every Chapter 1 character, plus pronunciation practice: Listen, Record, and per-syllable tone feedback. |
| Quiz | DeepSeek writes five questions (meaning, pinyin, character, tone, fill-in-the-blank) from retrieved material, targeting the student's least-known words. Every AI question is checked server-side before it is shown. |
| Game | Drag each character onto its meaning. |
| Progress | Per-student data saved in SQLite: Bayesian Knowledge Tracing estimate for every word, accuracy by activity, activity per day, accuracy per tone, words to review. |

## Retrieval-augmented generation (`rag.py`)

1. **Chunk.** `data/chapter1.md` and `data/vocab.json` are split into 84 pieces: 4 dialogues, 5 sentence patterns, 6 grammar notes, the summary, classroom expressions, an overview, and one piece per vocabulary word (with a dialogue line that uses it).
2. **Index.** Each piece is indexed with **BM25**. The tokens cover how students actually type: English words, pinyin with or without tone marks (`xiexie`, `xiè xie`), Chinese characters and character pairs, and common Malay words mapped to the chapter's terms (`terima kasih` → 谢谢).
3. **Retrieve.** For each question the top 5 pieces are found. The query includes the previous question, for follow-ups, and any Chapter 1 word recognised in the message.
4. **Generate.** Only those pieces go to DeepSeek as numbered sources `[S1]…[S5]`. It must answer from them and return which ones it used, and they appear as **Sources** chips under the reply; click one to read it.

To see the retrieval step on its own, open `http://127.0.0.1:5000/api/retrieve?q=how do I say thank you`.

## Knowledge tracing (`bkt.py`)

Each vocabulary word is a skill. **Bayesian Knowledge Tracing** keeps P(known) for every student and word, starting at 15%. After each quiz answer, game match or tone recording it applies Bayes' rule with a guess rate G and slip rate S, then a 15% chance of learning from the attempt. Watching Hanzi teach the word gives a 10% chance of learning.

| Evidence | Guess G | Slip S | Why |
|---|---|---|---|
| Quiz | 0.25 | 0.10 | four options |
| Game | 0.20 | 0.10 | match among five |
| Tone recording | 0.10 | 0.20 | hard to fake a tone; the checker can mishear |

A word is **mastered** at P(known) ≥ 95%, which takes about four correct quiz answers in a row. The estimate drives the app:
- The Progress tab shows each word's P(known) and its history.
- "Words to review" lists the practised words with the lowest P(known).
- Half of every quiz targets those words.
- The chatbot is told which words the student is weak on and which are already mastered.

## Quiz: pinyin first, then characters, with hints

New learners read pinyin before characters, so each question is shown according to how well the student knows **that word** (its BKT P(known)):

| P(known) | Shown as | Example |
|---|---|---|
| below 40% | **Pinyin** only | gāo xìng |
| 40–80% | **Pinyin + 汉字** (pinyin under the characters) | 高兴 / gāo xìng |
| 80% and above | **汉字** only | 高兴 |

So one quiz can mix levels: new words in pinyin, familiar words in characters. The small tag on each question shows its level. The **Show** switch on the Quiz tab can fix the level instead (Pinyin, Pinyin + 汉字, or 汉字 only); the default is *Auto (by progress)*.
Pinyin and tone questions never show the pinyin that would give the answer away (tone questions show it without tone marks).

**💡 Hint:** every question has a hint button.
- DeepSeek writes the hint together with the question. The server rejects any hint that contains the answer or its pinyin, or that names a tone on a tone or pinyin question, and uses a built-in hint instead. Chinese words in hints get their pinyin added.
- A correct answer after opening the hint is weaker evidence that the word is known, so knowledge tracing uses guess 0.50 instead of 0.25 for it (`quiz_hint` in `bkt.py`). From 15%, a correct answer raises P(known) to 48% without a hint and to 36% with one.

## Talk game: cartoon role-play (`dialogue.py`, `static/talk.js`, `static/cartoon.js`)

**Game → 💬 Talk** turns the four Chapter 1 dialogues into cartoon scenes:

| Dialogue | Scene |
|---|---|
| 1 你叫什么名字? | Campus, meeting for the first time |
| 2 很高兴认识你 | Campus café |
| 3 你好吗? | Park, early morning |
| 4 他是谁? | Evening street, going home (Siva appears) |

1. The student chooses to play **陆曼 Luqman** or **李慧欣 Hui Xin**. The cartoon plays the other person.
2. The cartoon says its line with audio, a speech bubble and a moving mouth. Luqman and Siva use the same recording played lower and slower.
3. **Build the reply:** the student sees the English meaning ("Say: *What is your name?*") and drags word tiles into order, with mouse or touch. Tapping a tile also moves it. The tiles include 1–3 words that don't belong. **Check** marks tiles in the right place green, and **💡 Hint** places the next correct word.
4. **Say it:** the student hears the line, presses 🎤 and says it.
   - **Words:** the browser's speech recognition (Chrome or Edge, online) checks which word tiles were heard. Names aren't strictly checked, because recognition often writes them with other characters.
   - **Tones:** the tone checker from the Character tab grades every syllable against the textbook tone (with tone changes such as 你好 → ní hǎo) or the native audio's shape. Whole sentences are harder to judge than single words: on the native audio it agrees with the textbook on 78% of syllables, against over 90% for single words. So sentence tones are shown as a guide (≈).
5. At the end the scene gets 1–3 stars, which are saved, and the student can switch roles or move to the next dialogue.

**Textbook audio:** when `data/book_audio/dialogue1.mp3` … `dialogue4.mp3` are present, the cartoon speaks with the book's own recordings instead of the computer voice (🎧 book audio on the scene). Each recording holds a whole dialogue, so `data/book_audio/timings.json` gives the start and end of every line. These timings were found from the pauses between speakers, and each clip was checked to start and end in silence. **Slow** plays the clip at 70% speed with the same pitch. The tone checker still uses the computer voice as its model, because the pitch tracker reads it more reliably (78% vs 56% agreement with the textbook tones). Without the files, the game uses the computer voice. *The recordings belong to the textbook's publisher: include them in a submission only if allowed.*

`dialogue.py` reads the dialogues from `data/chapter1.md`. It splits each line into words (longest match against the vocabulary list and the names), splits the pinyin into one syllable per character, and applies third-tone sandhi within each phrase. The result is served at `GET /api/dialogues`. Each spoken attempt is saved as a `talk` event.

## Agent mode (`static/agent.js`, `/api/agent/step`)

The switch under the chat box chooses how Hanzi works:

| | ⚡ Fast (default) | 🧠 Agent |
|---|---|---|
| How | One DeepSeek call plans a list of actions (tool calling); the brush plays them | An **observe → decide → act** loop: DeepSeek chooses one step at a time |
| Sees the screen | No | Yes. After every step the page sends the list of tabs, buttons and dropdowns, plus the visible text |
| DeepSeek calls | 1 per message | 1 per step (most tasks take 1–6) |

**Each step of the loop:**
1. **Observe.** `observeScreen()` lists the allowed elements on screen with numbered ids, plus the visible text, such as the Progress tab's statistics.
2. **Decide.** `/api/agent/step` sends DeepSeek the goal, the steps so far and the current screen. It returns one action (`click`, `select`, a built-in `skill` such as stroke drawing, or `done`) and a short reason.
3. **Validate.** The server rejects any element that isn't on screen and any option that doesn't exist. A rejected step is reported back so the agent can correct itself.
4. **Act.** The brush flies to the element and clicks it. The page waits until drawing, audio or loading finishes, then observes again.

Every step and its reason show live under the reply.

**Safety:**
- The agent can only use approved elements. It can never use the chat box, quiz answers, the matching game, the student name, or the **Record** button (the microphone stays the student's choice).
- Anything labelled delete, clear, reset or remove is never offered. The app has no such action at all, and the agent is told to refuse those requests.
- Runs are limited to 8 steps, and **Stop** (or Esc) ends a run at once.

Example: *"Which tone am I worst at? Give me a word to practise it."* The agent opens Progress, reads "1st tone 40%" from the Tones panel, opens Character, selects 老师 (a review word with a 1st tone), writes it and plays it, then hands over to the student to record.

## How the tone check works

1. The browser records the student and tracks pitch every 10 ms (YIN algorithm, `static/tone.js`).
2. The recording is split into syllables by voicing and loudness.
3. Each syllable's pitch curve, in semitones relative to the speaker's own average, is classified as tone 1–4 by its shape and height.
4. The expected tones come from the pinyin, with third-tone sandhi applied (你好 is said ní hǎo). A syllable counts as correct if it matches the textbook tone or the shape the native recording used.
5. The student's curve is drawn over the native speaker's curve from the TTS audio.

On the native recordings of all 66 words, the classifier matches the textbook tone for 84 of 90 tonal syllables. It is a heuristic and has not yet been tested on learner recordings.

## Layout

```
app.py              Flask routes, DeepSeek calls, offline tutor, quiz validation, SQLite
rag.py              Chunking, BM25 index and retrieval for the chatbot and quiz
dialogue.py         Chapter 1 dialogues as Talk game scenes (word tiles, pinyin, tones)
data/book_audio/    Textbook dialogue recordings + timings.json (line start/end times)
bkt.py              Bayesian Knowledge Tracing per student and word
data/vocab.json     Chapter 1 vocabulary (characters, pinyin, English, Malay)
data/chapter1.md    Dialogues, sentence patterns and grammar notes used to ground the AI
static/             app.js (cursor, actions, whiteboard, chat, quiz, game), agent.js (agent mode), talk.js + cartoon.js (Talk game), tone.js, progress.js, style.css
static/strokes/     Stroke-order data (hanzi-writer-data); refresh with tools/fetch_strokes.py
```

Pronunciation audio uses Google TTS through `gTTS` and needs internet; the browser's Chinese voice is the fallback.
