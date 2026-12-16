"""Live benchmarks against the running sidecar (127.0.0.1:4010).

- /analyze throughput: tokens per second over a repeated batch.
- /embed latency: 16 short texts on a warmed model (best of repeated calls).

Measured with urllib: on this machine httpx adds 300-800 ms per call in its
own client stack, which has nothing to do with the service.

Run with the project venv: <FEMIDA_HOME>/venv/Scripts/python.exe scripts/bench.py
"""

from __future__ import annotations

import json
import statistics
import sys
import time
import urllib.request

BASE = "http://127.0.0.1:4010"

PHRASES = [
    "упал ли курс франка за неделю",
    "доля дров в генерации",
    "норвежской кроны",
    "покажи из архива температуру на завтра",
    "ввп на жителя",
]

EMBED_TEXTS = [
    "грязь в воздухе",
    "загрязнение воздуха",
    "курс валюты",
    "цены на свет",
    "тариф на электричество",
    "землетрясение",
    "доля дров в генерации",
    "курс норвежской кроны",
    "температура на завтра",
    "ввп на жителя",
    "упал курс франка за неделю",
    "архив погоды",
    "загрязнение воздуха",
    "тариф на электричество",
    "курс валюты",
    "землетрясение",
]


def post_json(path: str, payload: dict) -> dict:
    request = urllib.request.Request(
        BASE + path,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=300) as response:
        return json.loads(response.read().decode("utf-8"))


def analyze_throughput(repeats: int) -> dict[str, float]:
    # repeats >= 400 keeps the batch at the 512-text request limit.
    texts = (PHRASES * repeats)[:512]
    started = time.perf_counter()
    body = post_json("/analyze", {"texts": texts})
    elapsed = time.perf_counter() - started
    tokens = sum(len(row) for row in body["results"])
    return {
        "texts": len(texts),
        "tokens": tokens,
        "seconds": round(elapsed, 3),
        "tokens_per_second": round(tokens / elapsed, 1),
    }


def embed_latency(calls: int = 5) -> dict[str, float]:
    timings: list[float] = []
    body = {}
    for _ in range(calls):
        started = time.perf_counter()
        body = post_json("/embed", {"texts": EMBED_TEXTS, "role": "query"})
        timings.append(time.perf_counter() - started)
    return {
        "texts": len(EMBED_TEXTS),
        "dim": len(body["vectors"][0]),
        "roundtrips_ms": [round(t * 1000, 1) for t in timings],
        "median_ms": round(statistics.median(timings) * 1000, 1),
        "best_ms": round(min(timings) * 1000, 1),
    }


def main() -> int:
    request = urllib.request.Request(BASE + "/health")
    with urllib.request.urlopen(request, timeout=30.0) as response:
        health = json.loads(response.read().decode("utf-8"))
    print(json.dumps({"health": health}, ensure_ascii=False))
    post_json("/analyze", {"texts": PHRASES})  # warm the word cache
    print(json.dumps({"analyze": analyze_throughput(repeats=400)}, ensure_ascii=False))
    print(json.dumps({"embed": embed_latency()}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
