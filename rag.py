"""Retrieval-augmented generation (RAG) over the Chapter 1 material.

1. Chunk   - data/chapter1.md is split into small pieces (each dialogue, each
             sentence pattern, each grammar note, ...) and every vocabulary
             word becomes its own piece, enriched with a dialogue line that uses it.
2. Index   - every piece is tokenised and indexed with BM25, the ranking
             function used by classic search engines. Tokens cover all three
             ways students write: English/Malay words, pinyin with or without
             tone marks ("xiexie", "xiè xie"), and Chinese characters
             (single characters plus two-character pairs).
3. Retrieve - for each question the top-k pieces are found and only those are
             given to DeepSeek, which must cite the ones it used.
"""
import math
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass, field

CJK = re.compile(r"[㐀-鿿]+")
LATIN = re.compile(r"[a-z]+")
STOPWORDS = {
    "the", "a", "an", "and", "or", "of", "to", "in", "on", "is", "are", "am", "be", "it", "its", "this", "that",
    "what", "how", "do", "does", "did", "you", "your", "me", "my", "i", "can", "could", "please", "say", "mean",
    "means", "tell", "about", "with", "for", "at", "as", "by", "from", "teach", "explain", "word", "chinese",
    "mandarin", "when", "where", "why", "which", "who's", "use", "using", "used", "should", "would", "will",
    "there", "here", "some", "any", "know", "want", "need", "like", "get", "give", "make", "difference",
    "between", "apa", "itu", "dan", "yang", "saya", "awak", "macam", "mana", "dalam", "untuk", "boleh",
}


def toneless(text):
    """'Nǐ hǎo' -> 'ni hao' (strip tone marks; ü -> v as typed on keyboards)."""
    decomposed = unicodedata.normalize("NFD", text.lower().replace("ü", "v"))
    return "".join(c for c in decomposed if not unicodedata.combining(c)).replace("ü", "v")


# Common Malay question words, mapped to the English used in the material,
# so Malaysian students can search in Malay too.
MALAY = {
    "khabar": "好吗 fine", "nama": "name 名字", "terima": "thank 谢谢", "kasih": "thank 谢谢", "selamat": "good",
    "pagi": "morning 早上", "petang": "afternoon 下午", "malam": "evening night 晚上", "tengah": "noon 中午",
    "hari": "day", "siapa": "who 谁", "maaf": "sorry 对不起", "jumpa": "goodbye meet 再见", "kawan": "friend 朋友",
    "cikgu": "teacher 老师", "guru": "teacher 老师", "gembira": "happy 高兴", "kenal": "meet 认识", "rumah": "home 家",
    "balik": "go home 回家",
    "lelaki": "male man", "perempuan": "female woman", "ayah": "father", "bapa": "father", "ibu": "mother",
    "emak": "mother", "kami": "we", "kita": "we", "mereka": "they", "dia": "he she", "juga": "also",
    "sangat": "very", "nombor": "number", "sebutan": "tone pronounce", "nada": "tone", "soalan": "question",
}


def tokenize(text):
    lowered = toneless(text)
    text = text + " " + " ".join(MALAY[w] for w in LATIN.findall(lowered) if w in MALAY)
    tokens = []
    for run in CJK.findall(text):
        tokens.extend(run)                                        # single characters
        tokens.extend(run[i:i + 2] for i in range(len(run) - 1))  # character pairs, e.g. 谢谢, 老师
    for word in LATIN.findall(toneless(text)):
        if len(word) > 1 and word not in STOPWORDS:
            tokens.append(word)
    return tokens


@dataclass
class Chunk:
    id: str
    title: str
    text: str
    extra: str = ""          # searchable but not shown (e.g. joined pinyin "xiexie")
    tokens: list = field(default_factory=list)


def build_chunks(chapter_md, vocab):
    chunks = []
    section, lines = None, []

    def flush():
        if not section or not lines:
            return
        title = section.split(" (")[0].strip()
        if section.startswith(("Sentence patterns", "Grammar notes")):
            # one chunk per numbered pattern / bullet note: they answer different questions
            for i, line in enumerate(lines, 1):
                short = re.sub(r"^(\d+\.|-)\s*", "", line)
                label = short.split(":")[0][:40] if section.startswith("Sentence") else short[:40]
                chunks.append(Chunk(f"{title} {i}", f"{title.rstrip('s')}: {label}", short))
        else:
            chunks.append(Chunk(title, section, "\n".join(lines)))

    for raw in chapter_md.splitlines():
        line = raw.strip()
        if line.startswith("## "):
            flush()
            section, lines = line[3:].strip(), []
        elif line.startswith("# "):
            section, lines = "Chapter overview", []
        elif line:
            lines.append(line)
    flush()

    dialogue_lines = [l.strip() for c in chunks if c.id.startswith("Dialogue") for l in c.text.splitlines()]
    for v in vocab:
        example = next((l for l in dialogue_lines if v["ch"] in l.split("(")[0]), "")
        text = f"{v['ch']} ({v['pinyin']}) — {v['meaning']}. Malay: {v['malay']}. From the {v['list']} list."
        if example:
            text += f" Example: {example}"
        chunks.append(Chunk(f"Word {v['ch']}", f"Vocabulary: {v['ch']} {v['pinyin']}", text,
                            extra=toneless(v["pinyin"]).replace(" ", "")))

    for c in chunks:
        c.tokens = tokenize(f"{c.title} {c.text} {c.extra}")
    return chunks


class BM25Index:
    def __init__(self, chunks, k1=1.5, b=0.75):
        self.chunks, self.k1, self.b = chunks, k1, b
        self.tf = [Counter(c.tokens) for c in chunks]
        self.avg_len = sum(len(c.tokens) for c in chunks) / max(1, len(chunks))
        df = Counter(t for counts in self.tf for t in counts)
        n = len(chunks)
        self.idf = {t: math.log(1 + (n - d + 0.5) / (d + 0.5)) for t, d in df.items()}

    def search(self, query, k=5):
        q = tokenize(query)
        scored = []
        for chunk, counts in zip(self.chunks, self.tf):
            length_norm = self.k1 * (1 - self.b + self.b * len(chunk.tokens) / self.avg_len)
            score = sum(
                self.idf[t] * counts[t] * (self.k1 + 1) / (counts[t] + length_norm)
                for t in set(q) if t in counts
            )
            if score > 0:
                scored.append((score, chunk))
        scored.sort(key=lambda x: -x[0])
        return [{"id": c.id, "title": c.title, "text": c.text, "score": round(s, 2)} for s, c in scored[:k]]


def format_context(hits):
    """Retrieved pieces as numbered sources [S1], [S2]... for the prompt."""
    return "\n\n".join(f"[S{i}] {h['title']}\n{h['text']}" for i, h in enumerate(hits, 1))
