"""Morphological analysis for the Femida sidecar.

Dictionary-based morphology of Russian (pymorphy3, OpenCorpora dictionaries).
Tokenization is a plain regex: Cyrillic/Latin words (with hyphens), digit
numbers, single punctuation marks. No network access anywhere here.
"""

from __future__ import annotations

import re
from functools import lru_cache
from typing import Any

_analyzer: Any = None

# pymorphy3 (OpenCorpora) gramemes, grouped the way the Femida solver reads them.
_TAG_GROUPS: tuple[tuple[str, frozenset[str]], ...] = (
    ("gender", frozenset({"masc", "femn", "neut"})),
    ("number", frozenset({"sing", "plur"})),
    ("case", frozenset({"nomn", "gent", "datv", "accs", "ablt", "loct", "voct"})),
    ("animacy", frozenset({"anim", "inan"})),
    ("aspect", frozenset({"impf", "perf"})),
    ("tense", frozenset({"pres", "past", "futr"})),
    ("person", frozenset({"1per", "2per", "3per"})),
)

_CYR_RE = re.compile(r"[а-яё]", re.IGNORECASE)
_TOKEN_RE = re.compile(
    # Cyrillic word (hyphen inside is fine), Latin word (digits inside are
    # fine), a number (comma or dot as decimal separator), any other
    # non-space character as a punctuation mark.
    r"[а-яё](?:[а-яё-]*[а-яё])?"
    r"|[A-Za-z](?:[A-Za-z0-9-]*[A-Za-z0-9])?"
    r"|\d+(?:[.,]\d+)?"
    r"|\S",
    re.IGNORECASE,
)

_ALT_LIMIT = 2


def init() -> bool:
    """Load the pymorphy3 dictionary (about a second, local files only)."""
    global _analyzer
    if _analyzer is None:
        from pymorphy3 import MorphAnalyzer

        _analyzer = MorphAnalyzer()
    return True


def available() -> bool:
    return _analyzer is not None


def analyze(text: str) -> list[dict[str, Any]]:
    """Split text into tokens and annotate every one of them."""
    init()
    tokens: list[dict[str, Any]] = []
    for match in _TOKEN_RE.finditer(text):
        raw = match.group(0)
        if _CYR_RE.search(raw):
            # Word parses are memoized: real questions share vocabulary, and
            # the cached tuple holds plain (JSON-safe) values.
            lemma, pos, tags, score, alts = _parse_cached(raw)
            tokens.append(
                {
                    "token": raw,
                    "lemma": lemma,
                    "pos": pos,
                    "tags": tags,
                    "score": score,
                    "alt": alts,
                }
            )
            continue
        head = raw[0]
        lower = raw.lower()
        if head.isascii() and head.isalpha():
            tokens.append(_plain(raw, lower, "LATN"))
        elif head.isdigit():
            tokens.append(_plain(raw, lower, "NUM"))
        else:
            tokens.append(_plain(raw, lower, "PNCT"))
    return tokens


@lru_cache(maxsize=65536)
def _parse_cached(raw: str) -> tuple[str, str, dict[str, str], float, tuple[dict[str, Any], ...]]:
    """Parse one Cyrillic word; returns the top entry plus distinct-POS alts.

    The returned dicts are shared between requests and must stay read-only.
    """
    parses = _analyzer.parse(raw)
    if not parses:
        return (raw.lower(), "UNKN", {}, 0.0, ())
    best = _entry(parses[0])
    seen_pos = {best["pos"]}
    alts: list[dict[str, Any]] = []
    for parse in parses[1:]:
        entry = _entry(parse)
        if entry["pos"] in seen_pos:
            continue
        seen_pos.add(entry["pos"])
        alts.append(entry)
        if len(alts) == _ALT_LIMIT:
            break
    return (
        best["lemma"],
        best["pos"],
        best["tags"],
        best["score"],
        tuple(alts),
    )


def _plain(raw: str, lower: str, pos: str) -> dict[str, Any]:
    return {
        "token": raw,
        "lemma": lower,
        "pos": pos,
        "tags": {},
        "score": 1.0,
        "alt": [],
    }


def _entry(parse: Any) -> dict[str, Any]:
    tags: dict[str, str] = {}
    # pymorphy3 gramemes are validating string subclasses: freeze them into
    # plain str so JSON clients can compare values without surprises.
    gramemes = {str(grameme) for grameme in parse.tag.grammemes}
    for key, values in _TAG_GROUPS:
        for grameme in gramemes:
            if grameme in values:
                tags[key] = grameme
                break
    pos_raw = parse.tag.POS
    return {
        "lemma": str(parse.normal_form),
        "pos": str(pos_raw) if pos_raw else "UNKN",
        "tags": tags,
        "score": round(parse.score, 4),
    }
