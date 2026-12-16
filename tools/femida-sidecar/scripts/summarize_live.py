"""Summarize live-check responses into a report-friendly digest."""

from __future__ import annotations

import json
import math
import os
import tempfile
from pathlib import Path

TMP = Path(os.environ.get("TMP") or os.environ.get("TEMP") or tempfile.gettempdir())

analyze = json.loads((TMP / "analyze-final.json").read_text(encoding="utf-8"))
print("=== /analyze: token count per phrase, key tokens ===")
for i, tokens in enumerate(analyze["results"], 1):
    digest = [
        f"{t['token']}->{t['lemma']}/{t['pos']}"
        + ("".join(f".{k}={v}" for k, v in t["tags"].items()))
        for t in tokens
    ]
    print(f"[{i}] ({len(tokens)} tokens): " + " | ".join(digest))

def cosine(a, b):
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(x * x for x in b))
    return dot / (na * nb)

print("=== /embed cosines (query role) ===")
for name, (a, b), (a2, c) in [
    ("pair1", ("грязь в воздухе", "загрязнение воздуха"), ("грязь в воздухе", "курс валюты")),
    ("pair2", ("цены на свет", "тариф на электричество"), ("цены на свет", "землетрясение")),
]:
    data = json.loads((TMP / f"embed-final{name[-1]}.json").read_text(encoding="utf-8"))
    vecs = data["vectors"]
    sim = cosine(vecs[0], vecs[1])
    other = cosine(vecs[0], vecs[2])
    print(f"{name}: cos({a!r}, {b!r}) = {sim:.4f}  >  cos({a2!r}, {c!r}) = {other:.4f}  -> {sim > other}")

bad = json.loads((TMP / "embed-badrole.json").read_text(encoding="utf-8"))
print("=== /embed bad role ===")
print(json.dumps(bad, ensure_ascii=False))
