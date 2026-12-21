"""Download stroke-order data for every character in data/vocab.json into static/strokes/.

Run again after adding words to vocab.json: python tools/fetch_strokes.py
"""
import json
import sys
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CDN = "https://cdn.jsdelivr.net/npm/hanzi-writer-data@2.0.1/"


def main():
    vocab = json.loads((ROOT / "data" / "vocab.json").read_text(encoding="utf-8"))
    chars = sorted({c for v in vocab for c in v["ch"] if "㐀" <= c <= "鿿"})
    out = ROOT / "static" / "strokes"
    out.mkdir(parents=True, exist_ok=True)
    fetched, missing = 0, []
    for ch in chars:
        target = out / f"{ord(ch):x}.json"
        if target.exists():
            continue
        try:
            with urllib.request.urlopen(CDN + urllib.parse.quote(ch) + ".json", timeout=20) as r:
                target.write_bytes(r.read())
            fetched += 1
        except Exception as e:
            missing.append(f"U+{ord(ch):04X} ({e})")
    print(f"{len(chars)} characters, {fetched} downloaded, {len(missing)} missing")
    for m in missing:
        print("  missing:", m)
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main())
